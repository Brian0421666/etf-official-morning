import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const here = (path) => new URL(path, import.meta.url);
const read = (path) => readFile(here(path), 'utf8');
const catalog = JSON.parse(await read('source/worker/catalog.json'));
const seed = JSON.parse(await read('source/worker/seed.json'));
const expected = Object.keys(catalog.funds);
const issuers = [...new Set(Object.values(catalog.funds).map(row => row[0]))];
assert.equal(expected.length, 60);
assert.equal(catalog.watch.length, 152);
assert.equal(new Set(catalog.watch.map(([code,,stock]) => `${code}/${stock}`)).size, 152);
assert.deepEqual(expected.slice(0, 8), ['00713','00850','0053','0050','00861','006203','0056','00940']);
assert.deepEqual(issuers.slice(0, 2), ['元大','國泰']);
assert.deepEqual([...new Set(catalog.watch.map(([,company,code]) => `${company}/${code}`))],
  ['台灣大/3045','中華電信/2412','遠傳/4904','精誠/6214']);

const csvQuote = (item) => `"${String(item).replaceAll('"', '""')}"`;
const csvRows = [['順序','ETF','名稱','標的','標的代號','投信'], ...catalog.watch.map(([code, company, stock], index) =>
  [index + 1, code, catalog.funds[code][1], company, stock, catalog.funds[code][0]])];
const csv = '\uFEFF' + csvRows.map(row => row.map(csvQuote).join(',')).join('\r\n') + '\r\n';
const csvPath = here('reference/追蹤名單.csv');
if (process.argv.includes('--generate-reference')) await writeFile(csvPath, csv);
else assert.equal(await readFile(csvPath, 'utf8'), csv);

execFileSync(process.execPath, [fileURLToPath(here('source/build.mjs'))]);
const moduleFrom = (source) => import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
const worker = await moduleFrom(await read('source/dist/server/index.js'));
const env = { BUCKET: { get: async () => null, list: async () => ({objects:[],truncated:false}) } };
const get = (path) => worker.handle(new Request('https://example.test' + path), env);
const days = Object.keys(seed.reports).sort().reverse();
for (const day of days) {
  const html = await (await get('/?day=' + day)).text();
  const snapshot = JSON.parse(html.match(/<script type="application\/json" id="snapshot">([^]*?)<\/script>/)[1]);
  assert.deepEqual(snapshot.days, days);
  assert.equal(snapshot.report.day, day);
  assert.deepEqual(snapshot.report.rows.map(row => [row.code,row.company,row.stock]), catalog.watch);
  for (const title of ['持股快照','重大異動說明','ETF 每日數據','匯出 Excel','資料覆蓋']) assert.ok(html.includes(title));
}
const daily = await (await get('/api/metrics?day=' + days[0])).json();
assert.deepEqual(daily.rows.map(row => row.code), ['00713','00878','0050','006208','00881','0056','00940']);
assert.equal((await get('/api/status')).status, 200);
assert.equal((await worker.handle(new Request('https://example.test/api/refresh?part=1', {method:'POST'}),env)).status, 403);

const { exportWorkbook, exportHeaders } = await moduleFrom(await read('source/worker/xlsx.js') + '\nexport {exportWorkbook, exportHeaders};');
assert.deepEqual(exportHeaders, ['ETF','名稱','標的','投信','持有張數','佔基金淨值比重','增減張數','來源','來源網址','目標日','比較日']);
const report = {day:'2026-12-03', previous:'2026-12-02'};
function sample(code, company, pct, lots, delta, actual = report.day) {
  return {code, name:catalog.funds[code][1], company, tab:catalog.funds[code][0], pct, lots, delta, actual,
    source:'合成驗收範例', url:'https://example.com/etf-test/' + code};
}
const rows = [sample('00713','台灣大',.003,1000,45), sample('00878','中華電信',.0244,1300,250.25),
  sample('0050','台灣大',.004,150,3,report.previous), sample('00850','遠傳',0,0,0)];
const workbook = Buffer.from(await exportWorkbook(rows,report,issuers).arrayBuffer());
const xlsxPath = here('reference/Excel-格式驗收範例.xlsx');
if (process.argv.includes('--generate-reference')) await writeFile(xlsxPath, workbook);
else assert.deepEqual(await readFile(xlsxPath), workbook);

function workbookEntries(bytes) {
  const files = new Map();
  let pos = 0;
  while (bytes.readUInt32LE(pos) === 0x04034b50) {
    const compressed = bytes.readUInt16LE(pos + 8);
    const size = bytes.readUInt32LE(pos + 18);
    const nameLength = bytes.readUInt16LE(pos + 26);
    const nameStart = pos + 30;
    const start = nameStart + nameLength + bytes.readUInt16LE(pos + 28);
    assert.equal(compressed, 0);
    files.set(bytes.toString('utf8', nameStart, nameStart + nameLength), bytes.toString('utf8', start, start + size));
    pos = start + size;
  }
  return files;
}
const files = workbookEntries(workbook);
const sheet = files.get('xl/worksheets/sheet1.xml');
assert.match(sheet, /<c r="A2" s="0" t="inlineStr"><is><t xml:space="preserve">00713<\/t>/);
assert.match(sheet, /<c r="F2" s="2"><v>0\.003<\/v>/);
assert.match(sheet, /<c r="F3" s="2"><v>0\.0244<\/v>/);
assert.doesNotMatch(sheet, /<c r="[E-I]4"/);
assert.match(sheet, /<c r="F5" s="2"><v>0<\/v>/);
assert.match(sheet, /<c r="D2" s="5"/);
assert.match(sheet, /<c r="D3" s="6"/);
assert.match(sheet, /<c r="D5" s="5"/);
assert.match(sheet, /<c r="J2" s="3"><v>\d+<\/v>/);
assert.match(sheet, /<hyperlink ref="I2"/);
assert.match(sheet, /<autoFilter ref="A1:K5"/);
assert.match(files.get('xl/styles.xml'), /formatCode="0\.00####%"/);
console.log('驗證通過：60 檔、152 列順序、兩天頁面、七檔每日數據、Excel 型別與樣式。');
