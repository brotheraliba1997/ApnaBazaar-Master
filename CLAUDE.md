# Apna Bazaar: multi-vendor marketplace (handover notes for any developer or Claude session)

A complete marketplace in one folder: **storefront** (`/`), **Seller Centre** (`/seller`), **Admin panel** (`/admin`).
Node.js 24+ only. **No npm packages, no build step.** Database is SQLite through Node's built-in `node:sqlite`. Front-ends are plain JavaScript single-page apps.

## Run, test, deploy
- Start: `node server/server.js` (Windows: double-click `Start Marketplace.bat`). Site on http://localhost:3000.
- Data lives in `data/` (database, `uploads/` photos, `private/` CNIC scans, `secret.key`). **Back it up before changing anything**: `node server/backup.js`. Env vars: `.env.example`. Deploy guide: `DEPLOY.md`.
- Demo data is created when `data/` is empty (`MP_DEMO=0` for a clean install). Sample products and photos: `samples/` (`node server/samples.js`).
- Tests: `node tests/run-all.js` (about 2 minutes, uses throwaway databases and fake courier servers, never your real data). Run it after touching money logic, couriers, reports or the CMS. All suites must pass.
- Demo logins: `admin@demo.pk` / `admin123`, `seller@demo.pk` / `seller123` (also seller2, seller4-7), `customer@demo.pk` / `customer123`.

## Where things are
| File | What it does |
|---|---|
| `server/server.js` | HTTP server, static files (ETag, gzip), cookies, sync timers |
| `server/db.js` | Schema (`CREATE TABLE IF NOT EXISTS`) and upgrades (`addCol`, default settings). **Databases upgrade themselves on start**: only ever add columns/tables, never drop. |
| `server/core.js` | Order lifecycle (`setOrderStatus`), stock, the seller ledger (`transactions`), payout/invoice generation, settlement documents |
| `server/finance.js` | Courier money (dues, rate cards, settlements), accounts and cash book, expenses, recurring expenses, backfill |
| `server/reports.js` | Report registry (admin + vendor scope) and Profit & Loss |
| `server/couriers.js`, `server/courier-presets.js`, `server/secrets.js` | Courier integration engine: Manual / Sandbox / Custom API, ready-made Leopards and PostEx connectors, encrypted credentials |
| `server/ranking.js` | Storefront product ranking, search, recommendations |
| `server/cms.js` | Banners, information pages, announcement, homepage sections, contact/footer |
| `server/bulk.js`, `server/routes-bulk.js`, `server/csv.js`, `server/zip.js` | Bulk product import (CSV, keyed by `sku` per vendor, dry-run check first, photos from https links), exports (products for bulk editing, orders, sellers, customers), sample file, seller backup ZIP. Generated files are returned as `{__download:{name,type,body}}`. |
| `public/js/bulk-ui.js`, `seller-bulk.js`, `admin-bulk.js` | The "Import, export & backup" screens (`/bulk` in Seller Centre and Admin) |
| `server/api.js`, `server/routes-extra.js` | All routes: `R(method, path, role, handler)`. `role` is `null` (public), `customer`, `seller` or `admin`; the cookie `sid_<role>` decides. |
| `public/js/lib.js` | Shared UI toolkit: `api()`, router (`route`), `actions` / `forms` / `changes` (event hooks by `data-act` / `data-form` / `data-change`), `modal`, `ask`, tables, reports table, CSV, markdown |
| `public/js/admin*.js`, `seller*.js`, `store.js` | The three apps. Admin is split by topic (`admin-couriers`, `-money`, `-reports`, `-cms`). |

## Rules this code follows (keep them)
- **Escape everything** put into HTML with `esc()`. Pages are strings; there is no framework.
- **Money moves only through the ledger** (`transactions` rows, types listed in `core.js` and `finance.js`). Never edit balances directly. Use `tx()` for multi-step writes.
- Money model: marketplace-delivered orders (`fulfillment='marketplace'`): the courier collects COD, we credit the seller on delivery, the seller is paid out **after the courier has paid us** (setting `payout_requires_courier`). Self-delivered orders (`'self'`): the seller keeps the cash and is invoiced our commission (+ tax). Courier charges, return charges and tax are configurable (Admin > Settings).
- Courier credentials are secrets: stored encrypted, shown masked, never sent to sellers. Courier URLs must be public https (SSRF guard).
- Admin-only features must be on `admin` routes. Vendors only ever get their own data (`seller` routes / `Reports.run(..., 'seller', ..., seller.id)`).
- SQL in reports interpolates only validated dates and integers; everything else is bound parameters.

## Known limits and honest caveats
- **Ready-made courier connectors (Leopards, PostEx) were built from open-source integration code, not the couriers' official guides, and only tested against mock servers.** Verify with a real account (Admin > Couriers > Connect, then "Preview booking request" and one real order). Other couriers need the Custom API form with the courier's own guide.
- No online payment gateways (cash on delivery only), no email/SMS, no password reset by email.
- One server + one SQLite file: fine for a small or medium marketplace.
- The accounting is an operational "ERP-lite" (courier receivables, payouts, expenses, cash book, P&L, tax summary), not a full double-entry general ledger.
- Product photos in `samples/` are DummyJSON placeholder test images; real sellers must upload their own.

## Working with an AI assistant on this folder
Open the folder in Claude Code (or any assistant that can read files and run commands). It will pick up this file. Ask it to read `README.txt`, `DEPLOY.md` and this file first, take a backup (`node server/backup.js`), make the change, then run `node tests/run-all.js`.
