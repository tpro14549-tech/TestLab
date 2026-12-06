# PinDock

Unified saved-bookmarks hub across 7 platforms (YouTube, Reddit, X, Instagram, TikTok, Facebook, Pinterest) using:
- **Cloudflare Worker + D1 + R2** (`worker/`)
- **Cloudflare Pages Dashboard UI** (`dashboard/`)
- **Manifest V3 Chrome Extension** (`extension/`)

## 1. Cloudflare Worker (`worker/`)

```bash
cd worker
npm install
npx wrangler d1 create pindock-db
# Copy the returned database_id into worker/wrangler.toml
npx wrangler r2 bucket create pindock-thumbs
npx wrangler d1 execute pindock-db --remote --file=./schema.sql
npx wrangler secret put SYNC_SECRET
npx wrangler deploy
```

For local development:
```bash
cd worker
npx wrangler d1 execute pindock-db --local --file=./schema.sql
npx wrangler dev
```

## 2. Dashboard (`dashboard/`)

Deploy `dashboard/` as a static site on Cloudflare Pages (no build step required), or open `dashboard/index.html` locally.
Enter your Worker URL in the top-right input and click **Connect** (or update `DEFAULT_WORKER_URL` in `dashboard/index.html`).

## 3. Chrome Extension (`extension/`)

1. Open `chrome://extensions` and enable **Developer mode**.
2. Click **Load unpacked** and select the `extension/` folder.
3. Open the extension popup, click **Settings**, and enter your **Worker URL** and **Sync Secret** (`SYNC_SECRET`).
4. Click **Test Connection**, then **Save Settings**.
5. Make sure you are logged into the platforms in Chrome, then click **Sync** per platform or **Sync All Platforms**.
