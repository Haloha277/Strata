# Zero-Cost Cloudflare Deployment Guide (StrataVault)

StrataVault runs 100% on the **Cloudflare Free Tier** ($0/month) with **no Firebase, no Supabase, no paid databases, and no external API keys**:

- **Cloudflare Pages**: Static React/Vite frontend (`dist/`) + SPA redirects (`public/_redirects`)
- **Cloudflare Pages Functions**: Backend API (`/functions/api/[[path]].ts` -> `/worker/*`)
- **Cloudflare D1**: SQLite relational database (`migrations/0001_init.sql`)
- **Cloudflare R2**: Object storage bucket (`VAULT_BUCKET`)
- **Zero-Cost Protection**: Hard 9 GiB (`9,663,676,416` bytes) global storage cap, 500 MiB max file size, 5 MiB R2 multipart chunks, 48 MiB / 50-file bounded `fflate` ZIP export, and D1-backed API/auth/unlock rate limiting.

---

## 1. Free-Tier Limits & Guardrails

| Resource | Cloudflare Free Plan | App Guardrail (`wrangler.toml` / `worker/limits.ts`) |
| --- | --- | --- |
| R2 Storage | 10 GB / month | Hard cap at **9 GiB** (`STORAGE_LIMIT_BYTES`) with reservation tracking |
| Workers Request Body | 100 MB | Direct upload `<= 10 MiB`; `> 10 MiB` uses 5 MiB R2 multipart chunks |
| Workers CPU / RAM | 10 ms CPU / 128 MB RAM | ZIP exports capped at 50 files / 48 MiB using store mode (`level: 0`) |
| D1 Storage / Rows | 5 GB / 5M reads/day | Indexed queries + per-IP rate limiting (`300 req/min`) |
| Workers Requests | 100,000 / day | Rate-limited auth, uploads, and public password unlock attempts |

> **Billing note**: Never enable Workers Paid, R2 excess storage over 10 GB, or automatic upgrades if you want strict $0 operation. Keep `STORAGE_LIMIT_BYTES` at `9663676416` (9 GiB) or lower.

---

## 2. Provision Cloudflare Resources (CLI)

1. Authenticate Wrangler with your Cloudflare account:
   ```bash
   npx wrangler login
   ```

2. Create the D1 database and copy the returned `database_id` into `wrangler.toml`:
   ```bash
   npx wrangler d1 create stratavault-db
   ```
   Update `wrangler.toml`:
   ```toml
   [[d1_databases]]
   binding = "DB"
   database_name = "stratavault-db"
   database_id = "<YOUR_D1_DATABASE_ID>"
   migrations_dir = "migrations"
   ```

3. Apply the D1 schema migration to production:
   ```bash
   npx wrangler d1 migrations apply stratavault-db --remote
   ```

4. Create the R2 bucket:
   ```bash
   npx wrangler r2 bucket create stratavault-vault
   ```

---

## 3. GitHub-Connected Cloudflare Pages Setup

1. Push this repository to GitHub (`.gitignore` already excludes `storage_vault/`, `.wrangler/`, `.env*`, and `node_modules/`).
2. In **Cloudflare Dashboard → Workers & Pages → Create → Pages → Connect to Git**:
   - **Build command**: `npm run build`
   - **Build output directory**: `dist`
3. Configure **Settings → Bindings** on your Pages project (for both Production and Preview):
   - **D1 database binding**: Variable name `DB` -> `stratavault-db`
   - **R2 bucket binding**: Variable name `VAULT_BUCKET` -> `stratavault-vault`
4. Configure **Settings → Environment variables / Secrets**:
   - Add **Secret** `SESSION_SECRET` (generate with `openssl rand -hex 32`), or run:
     ```bash
     npx wrangler pages secret put SESSION_SECRET --project-name stratavault
     ```
   - To enable **Continue with Google** sign-in, also add these server-side secrets (from Google Cloud Console → APIs & Services → Credentials):
     - **Variable / Secret** `GOOGLE_CLIENT_ID`
     - **Secret** `GOOGLE_CLIENT_SECRET`
     - Add Authorized Redirect URI in Google Cloud Console: `https://<your-pages-domain>/api/auth/google/callback`
   - Optional plain vars (already set in `wrangler.toml`):
     - `STORAGE_LIMIT_BYTES = 9663676416`
     - `MAX_FILE_SIZE_BYTES = 524288000`
     - `MAX_DIRECT_UPLOAD_BYTES = 99614720`

---

## 4. Hosting on Vercel Free Tier (Optional Alternative)

If you host on Vercel (e.g. `https://strata-iota-rouge.vercel.app`), `/api/[...path].ts` and `vercel.json` connect `/api/*` directly to your Cloudflare D1 database (`stratavault-db`) over the Cloudflare D1 REST API:

1. In **Vercel Project → Settings → Environment Variables**, add:
   - `CLOUDFLARE_ACCOUNT_ID`
   - `CLOUDFLARE_API_TOKEN` (Cloudflare API token with **D1:Edit** permission)
   - `CLOUDFLARE_D1_DATABASE_ID` (`c6ca4521-f1e0-42b7-a50e-cb4a75222852`)
   - `SESSION_SECRET` (random 64-char hex string)
   - `GOOGLE_CLIENT_ID`
   - `GOOGLE_CLIENT_SECRET`
2. In **Google Cloud Console → Credentials → OAuth 2.0 Client ID → Authorized redirect URIs**, add:
   - `https://strata-iota-rouge.vercel.app/api/auth/google/callback`
3. Redeploy in Vercel so `/api/[...path].ts` picks up the new environment variables.

---

## 5. Legacy Local Vault Inspection / Migration

Pre-migration local files (if any existed in `storage_vault/_blobs.json` before migrating to D1) are **not deleted** automatically. You can inspect legacy entries safely with:

```bash
node scripts/migrate-legacy-vault.mjs
```
