# ETF 官方持股晨報｜獨立部署與排程設定指南

本套件已保留原版 `source/`（60 檔 ETF、152 列固定順序、繁體中文版面、七檔每日數據與真百分比 Excel 匯出），並預先建置 `source/dist/server/index.js`，同時補齊 Cloudflare Worker 設定與每日 08:00（Asia/Taipei）外部排程範本。

## 1. 本地基準驗證

```bash
node verify.mjs
# 如需重編 Worker：
cd source && node build.mjs
```

## 2. 建立獨立 Cloudflare Worker 與 R2 耐久儲存

1. 登入 Wrangler（不影響任何既有正式站）：
   ```bash
   npx wrangler login
   ```
2. 建立新的獨立 R2 bucket（名稱須與 `wrangler.toml` 一致，或自行調整）：
   ```bash
   npx wrangler r2 bucket create etf-official-morning-bucket
   ```
3. 產生全新的服務憑證（`ETF_SITE_SERVICE_TOKEN`）與對應雜湊（`ETF_REFRESH_PROOF`），**切勿寫入程式、Git 或日誌**：
   ```bash
   # 產生隨機 32 bytes hex 憑證（請妥善保存於排程端 Secret）
   TOKEN=$(openssl rand -hex 32)

   # 計算 Worker 端驗證用的 SHA-256 小寫十六進位雜湊
   printf '%s' "etf-refresh:v1:${TOKEN}" | shasum -a 256 | awk '{print $1}'
   ```
4. 將上一步算出的雜湊值寫入 Worker Secret：
   ```bash
   npx wrangler secret put ETF_REFRESH_PROOF
   ```
5. 部署獨立 Worker：
   ```bash
   npx wrangler deploy
   ```
   部署完成後會取得新站 HTTPS 網址（例如 `https://etf-official-morning.<your-subdomain>.workers.dev`）。

## 3. 設定每日 08:00（Asia/Taipei）外部排程

### 方案 A：GitHub Actions（推薦，已附 `.github/workflows/etf-daily-refresh.yml`）
1. 將本套件推送至獨立 GitHub 儲存庫。
2. 於儲存庫 **Settings → Secrets and variables → Actions** 新增兩個 Repository Secrets：
   - `ETF_SITE_URL`：新站根網址（僅 `https://...`，不含結尾路徑或 query）
   - `ETF_SITE_SERVICE_TOKEN`：步驟 2 產生的原始憑證（非雜湊值）
3. 排程已設為 `0 0 * * *`（UTC 00:00 = 台北時間 08:00），並以 `concurrency` 確保單一實例不重疊執行。

### 方案 B：Linux 主機（systemd timer 或 cron）
1. 建立環境檔 `/etc/etf-official-morning/refresh.env`（權限 `600`）：
   ```ini
   ETF_SITE_URL=https://etf-official-morning.<your-subdomain>.workers.dev
   ETF_SITE_SERVICE_TOKEN=<步驟 2 產生的原始憑證>
   ```
2. 參考 `scheduler/etf-refresh.service` + `scheduler/etf-refresh.timer`，或 `scheduler/crontab.example`（含 `flock` 防重疊）。

## 4. 首次實測與上線驗收

1. 手動觸發一次完整 6 批更新與合併：
   ```bash
   ETF_SITE_URL="https://etf-official-morning.<your-subdomain>.workers.dev" \
   ETF_SITE_SERVICE_TOKEN="<原始憑證>" \
   node refresh.mjs
   ```
2. 檢查 `/api/status` 與 `/api/metrics?day=YYYY-MM-DD`，確認 `funds: 60`、`listed: 152`、`official + public + pending === 152` 及七檔每日數據覆蓋。
3. 開啟新站首頁，切換至少兩個交易日快照，測試篩選、分頁、重大異動複製、明細來源連結，並下載 `ETF持股明細_YYYYMMDD.xlsx` 確認 F 欄百分比與 J/K 欄日期格式。
4. 同日重跑一次 `node refresh.mjs`，確認相同快照自動去重且不覆蓋已成功資料。
