import { createHash } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';

const retryable = new Set([408, 425, 429, 500, 502, 503, 504]);
const validDay = (value) => /^\d{4}-\d{2}-\d{2}$/.test(value ?? '');
const validTime = (value) => typeof value === 'string' && Number.isFinite(Date.parse(value));

async function main() {
  const token = process.env.ETF_SITE_SERVICE_TOKEN;
  let origin;
  try {
    const url = new URL(process.env.ETF_SITE_URL);
    if (url.protocol === 'https:' && !url.username && !url.password &&
        url.pathname === '/' && !url.search && !url.hash) origin = url.origin;
  } catch { /* Report a configuration error without echoing the input. */ }
  if (!origin || !token) throw new Error('請先設定站點 HTTPS 網址和服務憑證。');

  const proof = createHash('sha256').update('etf-refresh:v1:' + token, 'utf8').digest('hex');
  async function call(path, method) {
    for (let attempt = 0; attempt < 2; attempt++) {
      let response;
      try {
        const headers = { Accept: 'application/json', 'OAI-Sites-Authorization': 'Bearer ' + token };
        if (method === 'POST') headers['X-ETF-Refresh-Proof'] = proof;
        response = await fetch(origin + path, {
          method, redirect: 'manual', signal: AbortSignal.timeout(100_000), headers,
        });
      } catch {
        if (attempt === 0) { await delay(2_000); continue; }
        throw new Error(`${method} ${path} 網路請求失敗。`);
      }
      if (response.ok) {
        try { return await response.json(); }
        catch { throw new Error(`${method} ${path} 未回傳可核對的 JSON。`); }
      }
      await response.body?.cancel();
      if (attempt === 0 && retryable.has(response.status)) { await delay(2_000); continue; }
      throw new Error(`${method} ${path} 回傳 HTTP ${response.status}。`);
    }
  }

  let target;
  let previous;
  for (let part = 1; part <= 6; part++) {
    const batch = await call('/api/refresh?part=' + part, 'POST');
    target ??= batch.day;
    previous ??= batch.previous;
    if (!validDay(target) || !validDay(previous) || previous >= target || batch.part !== part ||
        batch.batches !== 6 || batch.funds !== 10 || batch.day !== target || batch.previous !== previous ||
        !validTime(batch.checkedAt)) throw new Error(`第 ${part} 批資料與本輪日期或名單不一致。`);
    console.log(`第 ${part}/6 批已完成。`);
  }
  const finalized = await call('/api/refresh?part=finalize', 'POST');
  const status = await call('/api/status', 'GET');
  const counts = ['official', 'public', 'pending', 'comparable'];
  if (status.day !== target || status.previous !== previous || !validTime(status.checkedAt) ||
      finalized.day !== target || finalized.previous !== previous || status.checkedAt !== finalized.checkedAt ||
      status.funds !== 60 || status.listed !== 152 ||
      counts.some(key => !Number.isInteger(status[key]) || status[key] < 0 || status[key] > status.listed) ||
      status.official + status.public + status.pending !== status.listed ||
      status.comparable > status.official + status.public || status.daily?.day !== target ||
      !validTime(status.daily?.checkedAt) || status.daily?.funds !== 7 ||
      ['nav','close','ranks'].some(key => !Number.isInteger(status.daily[key]) || status.daily[key] < 0 || status.daily[key] > 7)) {
    throw new Error('合併回應與站點狀態的日期、時間或覆蓋筆數不一致。');
  }
  console.log(JSON.stringify({
    day: target, previous, checkedAt: status.checkedAt, funds: status.funds, listed: status.listed,
    official: status.official, public: status.public, pending: status.pending, comparable: status.comparable,
    daily: { funds: 7, nav: status.daily.nav, close: status.daily.close, ranks: status.daily.ranks },
  }));
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
