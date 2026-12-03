// Database layer: SQLite via Node's built-in node:sqlite (no npm packages needed).
const { DatabaseSync } = require('node:sqlite');
const fs = require('node:fs');
const path = require('node:path');

const dataDir = process.env.MP_DATA_DIR || path.join(__dirname, '..', 'data');
fs.mkdirSync(path.join(dataDir, 'uploads'), { recursive: true });
const db = new DatabaseSync(path.join(dataDir, 'marketplace.db'));
db.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;');

db.exec(`
CREATE TABLE IF NOT EXISTS users(
  id INTEGER PRIMARY KEY, role TEXT NOT NULL, name TEXT NOT NULL, email TEXT NOT NULL,
  phone TEXT, pass_hash TEXT NOT NULL, created_at TEXT NOT NULL, UNIQUE(email, role));
CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY, user_id INTEGER NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sellers(
  id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL UNIQUE, shop_name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending', phone TEXT, city TEXT, warehouse_address TEXT, return_address TEXT,
  cnic TEXT, bank_name TEXT, bank_title TEXT, bank_account TEXT, holiday_mode INTEGER NOT NULL DEFAULT 0,
  logo TEXT, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS categories(id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, commission_pct REAL NOT NULL DEFAULT 10, icon TEXT);
CREATE TABLE IF NOT EXISTS products(
  id INTEGER PRIMARY KEY, seller_id INTEGER NOT NULL, category_id INTEGER NOT NULL, name TEXT NOT NULL,
  description TEXT, brand TEXT, sku TEXT NOT NULL, price REAL NOT NULL, sale_price REAL,
  stock INTEGER NOT NULL DEFAULT 0, low_stock_at INTEGER NOT NULL DEFAULT 5, image TEXT, weight_kg REAL DEFAULT 0.5,
  status TEXT NOT NULL DEFAULT 'pending', reject_reason TEXT, created_at TEXT NOT NULL, UNIQUE(seller_id, sku));
CREATE TABLE IF NOT EXISTS stock_moves(
  id INTEGER PRIMARY KEY, product_id INTEGER NOT NULL, change INTEGER NOT NULL, balance INTEGER NOT NULL,
  reason TEXT NOT NULL, ref TEXT, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS couriers(id INTEGER PRIMARY KEY, name TEXT NOT NULL, code TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS orders(
  id INTEGER PRIMARY KEY, order_no TEXT, customer_id INTEGER NOT NULL, seller_id INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending', subtotal REAL NOT NULL, shipping_fee REAL NOT NULL DEFAULT 0,
  discount REAL NOT NULL DEFAULT 0, total REAL NOT NULL, payment_method TEXT NOT NULL DEFAULT 'COD', voucher_code TEXT,
  ship_name TEXT, ship_phone TEXT, ship_address TEXT, ship_city TEXT,
  courier_id INTEGER, tracking_no TEXT, cancel_reason TEXT, cancelled_by TEXT,
  created_at TEXT NOT NULL, sla_at TEXT, rts_at TEXT, shipped_at TEXT, delivered_at TEXT);
CREATE TABLE IF NOT EXISTS order_items(
  id INTEGER PRIMARY KEY, order_id INTEGER NOT NULL, product_id INTEGER NOT NULL, name TEXT NOT NULL, sku TEXT,
  image TEXT, price REAL NOT NULL, qty INTEGER NOT NULL, commission_pct REAL NOT NULL);
CREATE TABLE IF NOT EXISTS shipment_events(id INTEGER PRIMARY KEY, order_id INTEGER NOT NULL, status TEXT NOT NULL, note TEXT, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS transactions(
  id INTEGER PRIMARY KEY, seller_id INTEGER NOT NULL, order_id INTEGER, type TEXT NOT NULL, amount REAL NOT NULL,
  note TEXT, payout_id INTEGER, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS payouts(
  id INTEGER PRIMARY KEY, seller_id INTEGER NOT NULL, period_from TEXT, period_to TEXT, amount REAL NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending', reference TEXT, created_at TEXT NOT NULL, paid_at TEXT);
CREATE TABLE IF NOT EXISTS returns(
  id INTEGER PRIMARY KEY, order_id INTEGER NOT NULL UNIQUE, reason TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'requested',
  admin_note TEXT, created_at TEXT NOT NULL, decided_at TEXT);
CREATE TABLE IF NOT EXISTS reviews(
  id INTEGER PRIMARY KEY, product_id INTEGER NOT NULL, customer_id INTEGER NOT NULL, order_id INTEGER NOT NULL,
  rating INTEGER NOT NULL, comment TEXT, reply TEXT, created_at TEXT NOT NULL, UNIQUE(product_id, order_id));
CREATE TABLE IF NOT EXISTS vouchers(
  id INTEGER PRIMARY KEY, seller_id INTEGER NOT NULL, code TEXT NOT NULL UNIQUE, type TEXT NOT NULL, value REAL NOT NULL,
  min_spend REAL NOT NULL DEFAULT 0, usage_limit INTEGER NOT NULL DEFAULT 100, used INTEGER NOT NULL DEFAULT 0,
  ends_at TEXT, active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS shipments(
  id INTEGER PRIMARY KEY, order_id INTEGER NOT NULL, courier_id INTEGER NOT NULL, account TEXT NOT NULL DEFAULT 'platform', seller_courier_id INTEGER,
  tracking_no TEXT NOT NULL, label_url TEXT, status TEXT NOT NULL DEFAULT 'booked', last_status_text TEXT, last_checked_at TEXT, last_error TEXT,
  booked_at TEXT NOT NULL, cancelled_at TEXT);
CREATE TABLE IF NOT EXISTS seller_couriers(
  id INTEGER PRIMARY KEY, seller_id INTEGER NOT NULL, courier_id INTEGER NOT NULL, label TEXT, secrets TEXT, active INTEGER NOT NULL DEFAULT 1,
  last_test_at TEXT, last_test_ok INTEGER, last_test_msg TEXT, created_at TEXT NOT NULL, UNIQUE(seller_id, courier_id));
-- Courier money: the cash a courier collects for us (COD) and what it charges, per order, and the payments we receive from it.
CREATE TABLE IF NOT EXISTS courier_dues(
  id INTEGER PRIMARY KEY, order_id INTEGER NOT NULL UNIQUE, courier_id INTEGER NOT NULL, seller_id INTEGER NOT NULL, tracking_no TEXT,
  kind TEXT NOT NULL DEFAULT 'cod', cod_amount REAL NOT NULL DEFAULT 0, freight REAL NOT NULL DEFAULT 0, fuel REAL NOT NULL DEFAULT 0, cod_fee REAL NOT NULL DEFAULT 0,
  tax REAL NOT NULL DEFAULT 0, return_charge REAL NOT NULL DEFAULT 0, charges REAL NOT NULL DEFAULT 0, estimated INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'pending', settlement_id INTEGER, event_at TEXT NOT NULL, settled_at TEXT);
CREATE TABLE IF NOT EXISTS courier_settlements(
  id INTEGER PRIMARY KEY, courier_id INTEGER NOT NULL, ref TEXT, received_on TEXT NOT NULL, account_id INTEGER, amount_received REAL NOT NULL DEFAULT 0,
  gross_cod REAL NOT NULL DEFAULT 0, charges REAL NOT NULL DEFAULT 0, expected_net REAL NOT NULL DEFAULT 0, difference REAL NOT NULL DEFAULT 0,
  orders_count INTEGER NOT NULL DEFAULT 0, note TEXT, created_at TEXT NOT NULL);
-- Bank / cash accounts and every movement of money through them.
CREATE TABLE IF NOT EXISTS finance_accounts(id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, type TEXT NOT NULL DEFAULT 'bank', opening_balance REAL NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS cash_ledger(
  id INTEGER PRIMARY KEY, account_id INTEGER NOT NULL, at TEXT NOT NULL, amount REAL NOT NULL, kind TEXT NOT NULL, ref_type TEXT, ref_id INTEGER, memo TEXT, created_at TEXT NOT NULL);
-- Operating expenses (the ERP side).
CREATE TABLE IF NOT EXISTS expense_categories(id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, grp TEXT NOT NULL DEFAULT 'Operating');
CREATE TABLE IF NOT EXISTS expenses(
  id INTEGER PRIMARY KEY, date TEXT NOT NULL, category_id INTEGER NOT NULL, payee TEXT, description TEXT, amount REAL NOT NULL, tax_amount REAL NOT NULL DEFAULT 0, total REAL NOT NULL,
  status TEXT NOT NULL DEFAULT 'paid', account_id INTEGER, method TEXT, reference TEXT, due_date TEXT, paid_on TEXT, courier_id INTEGER, order_id INTEGER,
  recurring TEXT NOT NULL DEFAULT 'none', recur_next TEXT, created_at TEXT NOT NULL);
-- Storefront content management.
CREATE TABLE IF NOT EXISTS cms_banners(
  id INTEGER PRIMARY KEY, title TEXT NOT NULL, subtitle TEXT, button_text TEXT, link TEXT, image TEXT, theme TEXT NOT NULL DEFAULT 'violet', sort INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1, starts_on TEXT, ends_on TEXT, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS cms_pages(
  id INTEGER PRIMARY KEY, slug TEXT NOT NULL UNIQUE, title TEXT NOT NULL, body TEXT NOT NULL DEFAULT '', published INTEGER NOT NULL DEFAULT 1, in_footer INTEGER NOT NULL DEFAULT 1,
  sort INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS ix_dues_status ON courier_dues(courier_id, status);
CREATE INDEX IF NOT EXISTS ix_cash_account ON cash_ledger(account_id, at);
CREATE INDEX IF NOT EXISTS ix_exp_date ON expenses(date);
CREATE INDEX IF NOT EXISTS ix_ship_order ON shipments(order_id);
CREATE INDEX IF NOT EXISTS ix_ship_track ON shipments(courier_id, tracking_no);
CREATE INDEX IF NOT EXISTS ix_orders_seller ON orders(seller_id, status);
CREATE INDEX IF NOT EXISTS ix_orders_customer ON orders(customer_id);
CREATE INDEX IF NOT EXISTS ix_txn_seller ON transactions(seller_id, payout_id);
CREATE INDEX IF NOT EXISTS ix_products_seller ON products(seller_id);
`);

// Upgrades for databases created by an earlier version (adds columns only, keeps all data).
const addCol = (t, col, def) => { if (!db.prepare(`PRAGMA table_info(${t})`).all().some((c) => c.name === col)) db.exec(`ALTER TABLE ${t} ADD COLUMN ${col} ${def}`); };
addCol('sellers', 'fulfillment', "TEXT NOT NULL DEFAULT 'marketplace'"); // 'marketplace' = our logistics, 'self' = seller's own logistics
addCol('sellers', 'commission_pct', 'REAL');                              // vendor-wise rate; NULL = use category rates
addCol('orders', 'fulfillment', "TEXT NOT NULL DEFAULT 'marketplace'");
addCol('transactions', 'channel', "TEXT NOT NULL DEFAULT 'marketplace'");
addCol('payouts', 'kind', "TEXT NOT NULL DEFAULT 'payout'");              // 'payout' = we pay seller, 'invoice' = seller pays us
addCol('payouts', 'doc_no', 'TEXT');
addCol('payouts', 'seller_ref', 'TEXT');
addCol('payouts', 'submitted_at', 'TEXT');
// Seller onboarding (KYC) and richer product listings
for (const c of ['seller_type', 'legal_name', 'cnic_front', 'cnic_back', 'bank_branch', 'cheque_image', 'reject_reason']) addCol('sellers', c, 'TEXT');
addCol('sellers', 'main_category_id', 'INTEGER');
addCol('products', 'views', 'INTEGER NOT NULL DEFAULT 0'); // product page views, used by the ranking engine
// Courier integration: 'manual' (tracking typed in by hand), 'sandbox' (built-in simulator) or 'api' (the courier's own API).
addCol('couriers', 'integration', "TEXT NOT NULL DEFAULT 'manual'");
for (const c of ['config', 'secrets', 'last_test_at', 'last_test_msg']) addCol('couriers', c, 'TEXT');
addCol('couriers', 'last_test_ok', 'INTEGER');
addCol('couriers', 'rate_card', 'TEXT');   // what the courier charges us: delivery rate, fuel %, COD fee %, tax %, return %
addCol('payouts', 'account_id', 'INTEGER');
for (const c of ['images', 'highlights', 'warranty', 'box_contents', 'dimensions']) addCol('products', c, 'TEXT');
fs.mkdirSync(path.join(dataDir, 'private'), { recursive: true }); // CNIC / cheque scans: never served publicly
db.exec("UPDATE payouts SET doc_no = 'PAY-' || printf('%05d', id) WHERE doc_no IS NULL");

const clean = (p) => p.map((v) => (v === undefined ? null : v === true ? 1 : v === false ? 0 : v));
const q = (sql, ...p) => db.prepare(sql).all(...clean(p));
const q1 = (sql, ...p) => db.prepare(sql).get(...clean(p));
const run = (sql, ...p) => {
  const r = db.prepare(sql).run(...clean(p));
  return { changes: Number(r.changes), id: Number(r.lastInsertRowid) };
};
let depth = 0;
const tx = (fn) => {
  if (depth) return fn();
  db.exec('BEGIN'); depth++;
  try { const r = fn(); db.exec('COMMIT'); return r; }
  catch (e) { db.exec('ROLLBACK'); throw e; }
  finally { depth--; }
};
const now = () => new Date().toISOString();
const setting = (key) => (q1('SELECT value FROM settings WHERE key=?', key) || {}).value;
// Defaults for settings added after a database was created (never overwrites a value the admin already set).
for (const [k, v] of Object.entries({ fee_tax_pct: '0', delivery_charge_bearer: 'marketplace', return_charge_bearer: 'marketplace', payout_requires_courier: '1',
  contact_email: '', contact_phone: '', contact_address: '', announcement: '', announcement_link: '', social_facebook: '', social_instagram: '', social_whatsapp: '', seo_title: '', seo_description: '',
  home_sections: '{"flash":1,"categories":1,"trending":1,"best":1,"top_rated":1,"shops":1,"picks":1,"fresh":1}', logo_emoji: '🛍', footer_text: '' }))
  db.prepare('INSERT OR IGNORE INTO settings(key,value) VALUES(?,?)').run(k, v);

module.exports = { db, q, q1, run, tx, now, setting, dataDir };
