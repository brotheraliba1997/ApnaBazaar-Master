// Routes for courier money, accounts, expenses, reports, Profit & Loss, storefront content (CMS) and admin product editing.
// Registered from api.js. Admin-only unless a route says otherwise; vendors only ever get reports about their own data.
const { q, q1, run, tx, now } = require('./db');
const C = require('./core');
const F = require('./finance');
const Reports = require('./reports');
const Cms = require('./cms');

const { bad } = C;
const dateOr = (s) => (/^\d{4}-\d{2}-\d{2}$/.test(String(s || '')) ? s : null);

// A snapshot of what the business owns and owes right now.
function overview() {
  const sum = (sql) => Number((q1(sql) || {}).v) || 0, r2 = F.r2;
  const courier = sum("SELECT COALESCE(SUM(cod_amount-charges),0) v FROM courier_dues WHERE status='pending'");
  const payable = sum("SELECT COALESCE(SUM(amount),0) v FROM transactions WHERE payout_id IS NULL AND channel='marketplace'"), processing = sum("SELECT COALESCE(SUM(amount),0) v FROM payouts WHERE kind='payout' AND status='pending'");
  const held = sum(`SELECT COALESCE(SUM(t.amount),0) v FROM transactions t WHERE t.payout_id IS NULL AND t.channel='marketplace' AND t.type IN ('sale','commission','payment_fee','fee_tax','delivery_charge')
    AND EXISTS (SELECT 1 FROM courier_dues d WHERE d.order_id=t.order_id AND d.kind='cod' AND d.status='pending')`);
  const commission = -sum("SELECT COALESCE(SUM(amount),0) v FROM transactions WHERE payout_id IS NULL AND channel='self'"), invoices = sum("SELECT COALESCE(SUM(amount),0) v FROM payouts WHERE kind='invoice' AND status<>'paid'");
  const bills = sum("SELECT COALESCE(SUM(total),0) v FROM expenses WHERE status='unpaid'"), accounts = F.accounts(), cash = accounts.filter((a) => a.active).reduce((s, a) => s + a.balance, 0);
  const owns = r2(cash + courier + commission + invoices), owes = r2(payable + processing + bills);
  return { cash: r2(cash), courier_receivable: r2(courier), vendor_receivable: r2(commission + invoices), vendor_payable: r2(payable + processing), held_for_couriers: r2(held), bills_payable: r2(bills), owns, owes, net_position: r2(owns - owes) };
}

module.exports = function register({ R, need, num, saveImage, productBody, PRODUCT_COLS, Rank }) {
  F.ensureDefaults(); Cms.ensureDefaults();

  /* ---------- courier money ---------- */
  R('GET', '/api/admin/courier-money', 'admin', () => ({ couriers: F.courierMoney(), settlements: F.settlementList(null), accounts: F.accounts() }));
  R('GET', '/api/admin/courier-money/:id/dues', 'admin', ({ params }) => F.dueLines(params.id));
  R('POST', '/api/admin/courier-money/:id/settle', 'admin', ({ params, body }) => F.createSettlement({ ...body, courier_id: params.id }));
  R('GET', '/api/admin/courier-settlements/:id', 'admin', ({ params }) => F.settlementDetail(params.id));
  R('PUT', '/api/admin/couriers/:id/rates', 'admin', ({ params, body }) => F.saveRates(params.id, body));

  /* ---------- accounts and cash book ---------- */
  R('GET', '/api/admin/accounts', 'admin', () => ({ accounts: F.accounts(), overview: overview() }));
  R('POST', '/api/admin/accounts', 'admin', ({ body }) => F.saveAccount(body));
  R('PUT', '/api/admin/accounts/:id', 'admin', ({ params, body }) => F.saveAccount(body, params.id));
  R('GET', '/api/admin/accounts/ledger', 'admin', ({ query }) => F.ledgerEntries(Number(query.account) || null, dateOr(query.from), dateOr(query.to)));
  R('POST', '/api/admin/accounts/entry', 'admin', ({ body }) => F.manualEntry({ ...body, account_id: Number(body.account_id), to_account_id: Number(body.to_account_id) }));

  /* ---------- expenses ---------- */
  R('GET', '/api/admin/expenses', 'admin', ({ query }) => ({ ...F.listExpenses({ from: dateOr(query.from), to: dateOr(query.to), category: query.category, status: query.status, q: query.q }),
    categories: F.expenseCategories(), accounts: F.accounts().filter((a) => a.active), couriers: q('SELECT id,name FROM couriers ORDER BY name') }));
  R('POST', '/api/admin/expenses', 'admin', ({ body }) => F.saveExpense(body));
  R('PUT', '/api/admin/expenses/:id', 'admin', ({ params, body }) => F.saveExpense(body, params.id));
  R('POST', '/api/admin/expenses/:id/delete', 'admin', ({ params }) => F.deleteExpense(params.id));
  R('POST', '/api/admin/expenses/:id/pay', 'admin', ({ params, body }) => F.payExpense(params.id, body));
  R('POST', '/api/admin/expense-categories', 'admin', ({ body }) => F.saveCategory(body));
  R('PUT', '/api/admin/expense-categories/:id', 'admin', ({ params, body }) => F.saveCategory(body, params.id));

  /* ---------- reports ---------- */
  R('GET', '/api/admin/reports', 'admin', () => ({ reports: Reports.list('admin'), vendors: q('SELECT id, shop_name FROM sellers ORDER BY shop_name') }));
  R('GET', '/api/admin/reports/:key', 'admin', ({ params, query }) => Reports.run(params.key, 'admin', query));
  R('GET', '/api/admin/pnl', 'admin', ({ query }) => Reports.pnlMatrix(query));
  R('GET', '/api/seller/reports', 'seller', () => ({ reports: Reports.list('seller') }));
  R('GET', '/api/seller/reports/:key', 'seller', ({ seller, params, query }) => Reports.run(params.key, 'seller', query, seller.id));

  /* ---------- storefront content (CMS) ---------- */
  R('GET', '/api/pages/:slug', null, ({ params }) => Cms.publicPage(params.slug));
  R('GET', '/api/admin/cms/banners', 'admin', () => ({ banners: Cms.banners(), themes: Cms.THEMES }));
  R('POST', '/api/admin/cms/banners', 'admin', ({ body }) => Cms.saveBanner(body));
  R('PUT', '/api/admin/cms/banners/:id', 'admin', ({ params, body }) => Cms.saveBanner(body, params.id));
  R('POST', '/api/admin/cms/banners/:id/toggle', 'admin', ({ params }) => { run('UPDATE cms_banners SET active=1-active WHERE id=?', Number(params.id)); return { ok: true }; });
  R('POST', '/api/admin/cms/banners/:id/move', 'admin', ({ params, body }) => Cms.moveBanner(params.id, body.dir));
  R('POST', '/api/admin/cms/banners/:id/delete', 'admin', ({ params }) => { run('DELETE FROM cms_banners WHERE id=?', Number(params.id)); return { ok: true }; });
  R('GET', '/api/admin/cms/pages', 'admin', () => Cms.pages());
  R('GET', '/api/admin/cms/pages/:id', 'admin', ({ params }) => q1('SELECT * FROM cms_pages WHERE id=?', Number(params.id)) || bad('Page not found', 404));
  R('POST', '/api/admin/cms/pages', 'admin', ({ body }) => Cms.savePage(body));
  R('PUT', '/api/admin/cms/pages/:id', 'admin', ({ params, body }) => Cms.savePage(body, params.id));
  R('POST', '/api/admin/cms/pages/:id/delete', 'admin', ({ params }) => { run('DELETE FROM cms_pages WHERE id=?', Number(params.id)); return { ok: true }; });
  R('GET', '/api/admin/cms/content', 'admin', () => Cms.content());
  R('PUT', '/api/admin/cms/content', 'admin', ({ body }) => Cms.saveContent(body));
  R('POST', '/api/admin/upload', 'admin', ({ body }) => ({ url: '/uploads/' + saveImage(body.data) }));

  /* ---------- the admin can add and edit products too (for any vendor) ---------- */
  R('POST', '/api/admin/products', 'admin', ({ body }) => tx(() => {
    const seller = q1('SELECT id FROM sellers WHERE id=?', Number(body.seller_id)) || bad('Choose a vendor');
    const d = productBody(body), stock = Math.round(num(body.stock || 0, 'Stock'));
    if (q1('SELECT 1 FROM products WHERE seller_id=? AND sku=?', seller.id, d.sku)) bad('This vendor already has a product with this SKU');
    if (!d.image) bad('Add at least one product photo'); if (!d.description.trim()) bad('Description is required');
    const status = ['active', 'inactive', 'pending'].includes(body.status) ? body.status : 'active';
    const { id } = run(`INSERT INTO products(seller_id,status,created_at,stock,${PRODUCT_COLS.join(',')}) VALUES(?,?,?,0,${PRODUCT_COLS.map(() => '?').join(',')})`, seller.id, status, now(), ...PRODUCT_COLS.map((c) => d[c]));
    if (stock) C.moveStock(id, stock, 'Opening stock (added by admin)'); Rank.invalidate(); return { id };
  }));
  R('PUT', '/api/admin/products/:id', 'admin', ({ params, body }) => {
    const p = q1('SELECT * FROM products WHERE id=?', Number(params.id)) || bad('Product not found', 404), d = productBody(body);
    if (q1('SELECT 1 FROM products WHERE seller_id=? AND sku=? AND id<>?', p.seller_id, d.sku, p.id)) bad('This vendor already has a product with this SKU');
    if (!d.image) bad('A product needs at least one photo');
    const status = ['active', 'inactive', 'pending', 'rejected'].includes(body.status) ? body.status : p.status;
    run(`UPDATE products SET ${PRODUCT_COLS.map((c) => c + '=?').join(',')}, status=? WHERE id=?`, ...PRODUCT_COLS.map((c) => d[c]), status, p.id);
    Rank.invalidate(); return { ok: true };
  });
  R('POST', '/api/admin/products/:id/stock', 'admin', ({ params, body }) => tx(() => {
    const p = q1('SELECT * FROM products WHERE id=?', Number(params.id)) || bad('Product not found', 404);
    const change = body.mode === 'set' ? Math.round(num(body.qty, 'Quantity')) - p.stock : Math.round(Number(body.qty));
    if (!Number.isFinite(change) || !change) bad('Enter a quantity that changes the stock');
    if (p.stock + change < 0) bad(`Cannot remove more than the ${p.stock} units in stock`);
    C.moveStock(p.id, change, body.reason || 'Stock change by admin'); Rank.invalidate(); return { stock: p.stock + change };
  }));
};
module.exports.overview = overview;
