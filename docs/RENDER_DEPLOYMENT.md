# Deploying CafeFlow to Render

Complete guide for deploying **CafeFlow** (`client/` + `server/`) from GitHub (`PranavDDabade/CafeFlow-Customer-App`) to **Render**.

---

## What Was Already Prepared in Code

The repository already includes the production adjustments needed for Render:

1. **`render.yaml` Blueprint (Repo Root):** Defines both `cafeflow-server` (Node Web Service, `rootDir: server`, `/api/health`) and `cafeflow-client` (Static Site, `rootDir: client`, `staticPublishPath: ./dist`, SPA rewrite `/* -> /index.html`).
2. **Proxy IP Support ([server/src/app.js](file:///d:/PROJECTS/cafeflow-customer-app/server/src/app.js)):** `app.set('trust proxy', 1)` is enabled so rate limiting reads real client IPs behind Render's reverse proxy.
3. **Automatic Backend Host Wiring ([client/src/services/apiClient.js](file:///d:/PROJECTS/cafeflow-customer-app/client/src/services/apiClient.js)):** Supports `VITE_API_HOST` injected automatically by `render.yaml` (`fromService`) as `https://<backend-host>/api`, and [socketClient.js](file:///d:/PROJECTS/cafeflow-customer-app/client/src/services/socketClient.js) derives the Socket.IO URL from it automatically.

---

## Option A: Fast 1-Click Blueprint Deployment (Recommended)

### Step 1 — Push Latest Changes to GitHub
Make sure `render.yaml` and your latest edits are committed and pushed to `main` on GitHub (`git add .`, `git commit`, `git push -u origin main`).

### Step 2 — Create Blueprint on Render
1. Sign in to [Render Dashboard](https://dashboard.render.com/).
2. Click **New +** → **Blueprint**.
3. Connect the GitHub repository **`PranavDDabade/CafeFlow-Customer-App`** (branch `main`).
4. Render will detect `render.yaml` and prompt you to fill in the secret environment variables for **`cafeflow-server`**:

   | Variable | Value to Enter |
   |---|---|
   | `DATABASE_URL` | Your PostgreSQL connection string (`postgresql://...`), or auto-wired from the Render Postgres database in `render.yaml` |
   | `CORS_ORIGIN` | Temporarily `http://localhost:5174` (you will update this in Step 3 once `cafeflow-client` gets its `.onrender.com` URL) |
   | `TOKEN_ENCRYPTION_KEY` | A 64-character hex key (generate one locally with `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`) |
   | `RAZORPAY_KEY_ID` | Your Razorpay key ID (or `rzp_test_replace_with_your_key_id` if testing counter-only) |
   | `RAZORPAY_KEY_SECRET` | Your Razorpay key secret (or `replace_with_your_razorpay_key_secret` if testing counter-only) |
   | `RAZORPAY_WEBHOOK_SECRET` | Your Razorpay webhook secret (or `replace_with_your_razorpay_webhook_secret` if testing counter-only) |

   *(Note: `JWT_SECRET`, `NODE_ENV`, `JWT_EXPIRES_IN`, `RAZORPAY_CURRENCY`, `GUEST_ONLINE_PAYMENTS` (`off`), and `VITE_API_HOST` are configured automatically by `render.yaml`.)*

5. Click **Apply** and wait for both `cafeflow-server` and `cafeflow-client` to finish deploying.

### Step 3 — Update `CORS_ORIGIN` to Your Live Frontend URL
1. Open **`cafeflow-client`** in Render and copy its live URL (e.g. `https://cafeflow-client.onrender.com`).
2. Open **`cafeflow-server`** → **Environment** → edit `CORS_ORIGIN` to that exact URL (no trailing slash):
   ```text
   https://cafeflow-client.onrender.com
   ```
3. Save changes (Render restarts `cafeflow-server` automatically).

---

## Option B: Manual Service Setup (Without Blueprint)

### 1. Backend Web Service (`server/`)
- **Root Directory:** `server`
- **Build Command:** `npm install && npx prisma generate && npx prisma migrate deploy`
- **Start Command:** `npm start`
- **Health Check Path:** `/api/health`
- **Environment Variables:** `NODE_ENV=production`, `DATABASE_URL`, `CORS_ORIGIN`, `JWT_SECRET` (32+ chars), `JWT_EXPIRES_IN=7d`, `TOKEN_ENCRYPTION_KEY` (64 hex chars), `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, `RAZORPAY_CURRENCY=INR`, `PUBLIC_APP_URL` (the frontend URL, used in email links), and for emails `RESEND_API_KEY`, `EMAIL_FROM` (see [EMAIL.md](EMAIL.md)).

### 2. Frontend Static Site (`client/`)
- **Root Directory:** `client`
- **Build Command:** `npm install && npm run build`
- **Publish Directory:** `dist`
- **Redirects/Rewrites:** Source `/*` → Destination `/index.html` → Action `Rewrite`
- **Environment Variables:**
  - `VITE_API_BASE_URL=https://<your-backend>.onrender.com/api`
  - `VITE_SOCKET_URL=https://<your-backend>.onrender.com`

---

## Required External Settings & Verification

1. **PostgreSQL Network & SSL:** If using an external managed PostgreSQL database (Neon, Supabase, RDS, Render Postgres), ensure network access allows Render connections and include `?sslmode=require` if required by the provider.
2. **Razorpay Webhook (for subscriptions, and for guests if `GUEST_ONLINE_PAYMENTS=on`):** Point your Razorpay webhook URL to `https://<your-backend>.onrender.com/api/webhooks/razorpay` using the same `RAZORPAY_WEBHOOK_SECRET`. Cafe subscriptions use this webhook too: tick `payment.authorized`, `payment.captured`, `payment.failed`, `order.paid` and `refund.processed` ([details](SUBSCRIPTIONS.md#razorpay-setup)).
3. **Verify Backend:** Open `https://<your-backend>.onrender.com/api/health` and confirm `"ok": true` and `"dbState": "connected"`.
4. **Emails (password reset, staff invites):** add `RESEND_API_KEY` and `EMAIL_FROM` to `cafeflow-server`, and set `PUBLIC_APP_URL` to the frontend URL so links in emails open the right site. Step by step: [EMAIL.md](EMAIL.md).
5. **Verify Mobile Table QR:** Log into `https://<your-frontend>.onrender.com/admin/qr-codes`, generate/regenerate a table QR, and scan it with your phone camera (no localhost or Wi-Fi IP needed).

---

## Speed: Where Things Run Matters Most
- **Put your PostgreSQL database in the same region as the Render server** (for India: Render *Singapore* + database in *Singapore* or *Mumbai ap-south-1*). Every database query crosses that distance. A server in Oregon talking to a database in Mumbai adds roughly a quarter of a second to *each* query.
- Prisma migrations (`npx prisma migrate deploy`) apply schema tables and indexes during deploy.
- On the free plan the server sleeps when idle (below). The first visitor after a quiet spell waits 30–60 seconds: that is the server waking up, not slow code. A paid instance (Starter) stays awake.

## Free Tier Notes
- Render Free Web Services sleep after 15 minutes of inactivity (first request after idle takes ~30–60s).
- While the server sleeps, subscription reminders wait too. Access still ends on time, because every request checks the end date.
- **Before the first deploy with subscriptions:** every existing cafe’s 7-day trial starts when the new server first runs, so tell your cafes beforehand or extend them in Platform → Subscriptions.
- `server/src/middleware/rateLimit.js` stores counters in memory and resets on restart/redeploy.
