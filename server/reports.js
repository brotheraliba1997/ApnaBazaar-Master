// Reports and Profit & Loss. One registry serves the admin (whole marketplace) and each vendor (own data only).
// Every report returns { columns, rows, totals } so the screens can show it and export it as CSV the same way.
const { q, q1, setting } = require('./db');
const C = require('./core');
const F = require('./finance');

const { bad } = C;
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ''));
const iso = (d) => d.toISOString().slice(0, 10);

// Validated date range (the values are interpolated into SQL, so they must be strict YYYY-MM-DD) and an optional vendor.
function context(query, forcedSeller) {
  const to = isDate(query.to) ? query.to : iso(new Date()), from = isDate(query.from) ? query.from : iso(new Date(Date.now() - 29 * 864e5));
  if (from > to) bad('The start date is after the end date');
  const sellerId = forcedSeller || (Number(query.seller) > 0 ? Math.floor(Number(query.seller)) : null);
  return { from, to, f: `${from}T00:00:00.000Z`, t: `${to}T23:59:59.999Z`, sellerId, vendorSql: sellerId ? ` AND o.seller_id=${sellerId}` : '', ledgerSql: sellerId ? ` AND t.seller_id=${sellerId}` : '' };
}
const col = (key, label, type = 'text', sum = false) => ({ key, label, type, sum });
const REG = {};
const def = (key, title, group, desc, scope, columns, run, opts = {}) => { REG[key] = { key, title, group, desc, scope, columns, run, snapshot: !!opts.snapshot }; };
const inRange = (c, field) => `${field}>='${c.f}' AND ${field}<='${c.t}'`;
const sumRow = (cols, rows) => { const t = {}; for (const c of cols) if (c.sum) t[c.key] = r2(rows.reduce((a, r) => a + (Number(r[c.key]) || 0), 0)); return t; };

/* ---------------- sales ---------------- */
def('sales_daily', 'Daily sales', 'Sales', 'Orders and sales for every day.', ['admin', 'seller'],
  [col('date', 'Date', 'date'), col('orders', 'Orders', 'int', 1), col('units', 'Units', 'int', 1), col('gross', 'Item sales', 'money', 1), col('discount', 'Vouchers', 'money', 1), col('shipping', 'Shipping fees', 'money', 1),
    col('total', 'Customer total', 'money', 1), col('delivered', 'Delivered', 'int', 1), col('lost', 'Cancelled / failed / returned', 'int', 1)],
  (c) => q(`SELECT substr(o.created_at,1,10) date, COUNT(*) orders, SUM((SELECT COALESCE(SUM(qty),0) FROM order_items WHERE order_id=o.id)) units, ROUND(SUM(o.subtotal),2) gross, ROUND(SUM(o.discount),2) discount,
      ROUND(SUM(o.shipping_fee),2) shipping, ROUND(SUM(o.total),2) total, SUM(o.status='delivered') delivered, SUM(o.status IN ('cancelled','failed_delivery','returned')) lost
    FROM orders o WHERE ${inRange(c, 'o.created_at')}${c.vendorSql} GROUP BY date ORDER BY date`));
def('sales_by_vendor', 'Sales by vendor', 'Sales', 'How each vendor is selling, and what the marketplace earns from them.', ['admin'],
  [col('vendor', 'Vendor'), col('orders', 'Orders', 'int', 1), col('total', 'Order value', 'money', 1), col('delivered', 'Delivered', 'int', 1), col('delivered_sales', 'Delivered sales', 'money', 1), col('lost_pct', 'Cancelled / failed %', 'pct'),
    col('return_pct', 'Returned %', 'pct'), col('commission', 'Commission earned', 'money', 1), col('fees', 'Payment fees', 'money', 1), col('tax', 'Tax on fees', 'money', 1)],
  (c) => q(`SELECT s.shop_name vendor, COUNT(o.id) orders, ROUND(SUM(o.total),2) total, SUM(o.status='delivered') delivered, ROUND(SUM(CASE WHEN o.status='delivered' THEN o.subtotal-o.discount ELSE 0 END),2) delivered_sales,
      ROUND(100.0*SUM(o.status IN ('cancelled','failed_delivery'))/COUNT(o.id),1) lost_pct, ROUND(100.0*SUM(o.status='returned')/COUNT(o.id),1) return_pct,
      (SELECT ROUND(-COALESCE(SUM(t.amount),0),2) FROM transactions t WHERE t.seller_id=s.id AND t.type IN ('commission','commission_refund') AND ${inRange(c, 't.created_at')}) commission,
      (SELECT ROUND(-COALESCE(SUM(t.amount),0),2) FROM transactions t WHERE t.seller_id=s.id AND t.type IN ('payment_fee','fee_refund') AND ${inRange(c, 't.created_at')}) fees,
      (SELECT ROUND(-COALESCE(SUM(t.amount),0),2) FROM transactions t WHERE t.seller_id=s.id AND t.type IN ('fee_tax','fee_tax_refund') AND ${inRange(c, 't.created_at')}) tax
    FROM orders o JOIN sellers s ON s.id=o.seller_id WHERE ${inRange(c, 'o.created_at')} GROUP BY s.id ORDER BY delivered_sales DESC`));
def('sales_by_category', 'Sales by category', 'Sales', 'Units and revenue for each product category.', ['admin', 'seller'],
  [col('category', 'Category'), col('orders', 'Orders', 'int', 1), col('units', 'Units', 'int', 1), col('revenue', 'Revenue', 'money', 1), col('share', 'Share of sales', 'pct')],
  (c) => { const rows = q(`SELECT cat.name category, COUNT(DISTINCT o.id) orders, SUM(i.qty) units, ROUND(SUM(i.price*i.qty),2) revenue FROM order_items i JOIN orders o ON o.id=i.order_id
      JOIN products p ON p.id=i.product_id JOIN categories cat ON cat.id=p.category_id WHERE ${inRange(c, 'o.created_at')} AND o.status<>'cancelled'${c.vendorSql} GROUP BY cat.id ORDER BY revenue DESC`);
    const tot = rows.reduce((a, r) => a + r.revenue, 0) || 1; return rows.map((r) => ({ ...r, share: r2(100 * r.revenue / tot) })); });
def('top_products', 'Product performance', 'Sales', 'Best and worst selling products with stock levels.', ['admin', 'seller'],
  [col('product', 'Product'), col('vendor', 'Vendor'), col('orders', 'Orders', 'int', 1), col('units', 'Units sold', 'int', 1), col('revenue', 'Revenue', 'money', 1), col('returned', 'Returned units', 'int', 1), col('stock', 'In stock', 'int')],
  (c) => q(`SELECT p.name product, s.shop_name vendor, COUNT(DISTINCT o.id) orders, SUM(i.qty) units, ROUND(SUM(i.price*i.qty),2) revenue, SUM(CASE WHEN o.status='returned' THEN i.qty ELSE 0 END) returned, p.stock stock
    FROM order_items i JOIN orders o ON o.id=i.order_id JOIN products p ON p.id=i.product_id JOIN sellers s ON s.id=p.seller_id WHERE ${inRange(c, 'o.created_at')} AND o.status<>'cancelled'${c.vendorSql}
    GROUP BY p.id ORDER BY revenue DESC LIMIT 300`));
def('orders_list', 'Orders list', 'Sales', 'Every order in the period with its status and courier.', ['admin', 'seller'],
  [col('date', 'Date', 'date'), col('order_no', 'Order'), col('vendor', 'Vendor'), col('customer', 'Customer'), col('city', 'City'), col('status', 'Status'), col('total', 'Total', 'money', 1), col('courier', 'Courier'), col('tracking_no', 'Tracking no')],
  (c) => q(`SELECT substr(o.created_at,1,10) date, o.order_no, s.shop_name vendor, u.name customer, o.ship_city city, o.status, o.total, cr.name courier, o.tracking_no
    FROM orders o JOIN sellers s ON s.id=o.seller_id JOIN users u ON u.id=o.customer_id LEFT JOIN couriers cr ON cr.id=o.courier_id WHERE ${inRange(c, 'o.created_at')}${c.vendorSql} ORDER BY o.id DESC LIMIT 3000`));
def('returns', 'Returns', 'Sales', 'Customer return requests and what happened to them.', ['admin', 'seller'],
  [col('date', 'Requested', 'date'), col('order_no', 'Order'), col('vendor', 'Vendor'), col('customer', 'Customer'), col('reason', 'Reason'), col('status', 'Status'), col('value', 'Order value', 'money', 1)],
  (c) => q(`SELECT substr(r.created_at,1,10) date, o.order_no, s.shop_name vendor, u.name customer, r.reason, r.status, o.total value FROM returns r JOIN orders o ON o.id=r.order_id
    JOIN sellers s ON s.id=o.seller_id JOIN users u ON u.id=o.customer_id WHERE ${inRange(c, 'r.created_at')}${c.vendorSql} ORDER BY r.id DESC`));
def('cancellations', 'Cancellations and failed deliveries', 'Sales', 'Orders that were cancelled or could not be delivered, and why.', ['admin', 'seller'],
  [col('date', 'Date', 'date'), col('order_no', 'Order'), col('vendor', 'Vendor'), col('status', 'Status'), col('by', 'Cancelled by'), col('reason', 'Reason'), col('total', 'Order value', 'money', 1)],
  (c) => q(`SELECT substr(o.created_at,1,10) date, o.order_no, s.shop_name vendor, o.status, COALESCE(o.cancelled_by,'') by, COALESCE(o.cancel_reason,'') reason, o.total
    FROM orders o JOIN sellers s ON s.id=o.seller_id WHERE ${inRange(c, 'o.created_at')} AND o.status IN ('cancelled','failed_delivery')${c.vendorSql} ORDER BY o.id DESC`));
def('customers', 'Customers', 'Sales', 'Your best customers by spending.', ['admin'],
  [col('customer', 'Customer'), col('email', 'Email'), col('orders', 'Orders', 'int', 1), col('delivered', 'Delivered', 'int', 1), col('spent', 'Spent (delivered)', 'money', 1), col('avg', 'Average order', 'money'), col('last', 'Last order', 'date')],
  (c) => q(`SELECT u.name customer, u.email, COUNT(o.id) orders, SUM(o.status='delivered') delivered, ROUND(SUM(CASE WHEN o.status='delivered' THEN o.total ELSE 0 END),2) spent,
      ROUND(AVG(o.total),2) avg, substr(MAX(o.created_at),1,10) last FROM orders o JOIN users u ON u.id=o.customer_id WHERE ${inRange(c, 'o.created_at')} GROUP BY u.id ORDER BY spent DESC LIMIT 300`));

/* ---------------- vendor money ---------------- */
def('earnings', 'Earnings by order', 'Vendor money', 'For every delivered order: item value, commission, fees, tax, delivery charges, refunds and the net amount.', ['admin', 'seller'],
  [col('date', 'Date', 'date'), col('order_no', 'Order'), col('vendor', 'Vendor'), col('sale', 'Item value', 'money', 1), col('commission', 'Commission', 'money', 1), col('fees', 'Payment fee', 'money', 1), col('tax', 'Tax on fees', 'money', 1),
    col('charges', 'Delivery / return charges', 'money', 1), col('refunds', 'Refunds', 'money', 1), col('net', 'Net', 'money', 1)],
  (c) => { const s = (types) => `ROUND(SUM(CASE WHEN t.type IN (${types}) THEN t.amount ELSE 0 END),2)`;
    return q(`SELECT substr(MAX(t.created_at),1,10) date, o.order_no, s.shop_name vendor, ${s("'sale'")} sale, ${s("'commission','commission_refund'")} commission, ${s("'payment_fee','fee_refund'")} fees, ${s("'fee_tax','fee_tax_refund'")} tax,
        ${s("'delivery_charge','return_charge'")} charges, ${s("'refund'")} refunds, ROUND(SUM(t.amount),2) net FROM transactions t JOIN orders o ON o.id=t.order_id JOIN sellers s ON s.id=t.seller_id
      WHERE ${inRange(c, 't.created_at')}${c.ledgerSql} GROUP BY t.order_id ORDER BY MAX(t.created_at) DESC LIMIT 3000`); });
def('payouts', 'Payouts and invoices', 'Vendor money', 'Payout statements and commission invoices created in the period.', ['admin', 'seller'],
  [col('date', 'Created', 'date'), col('doc_no', 'Document'), col('vendor', 'Vendor'), col('kind', 'Type'), col('amount', 'Amount', 'money', 1), col('status', 'Status'), col('paid_on', 'Paid / received', 'date'), col('reference', 'Reference')],
  (c) => q(`SELECT substr(p.created_at,1,10) date, p.doc_no, s.shop_name vendor, CASE p.kind WHEN 'invoice' THEN 'Commission invoice' ELSE 'Payout' END kind, p.amount, p.status, substr(COALESCE(p.paid_at,''),1,10) paid_on, COALESCE(p.reference,'') reference
    FROM payouts p JOIN sellers s ON s.id=p.seller_id WHERE ${inRange(c, 'p.created_at')}${c.sellerId ? ` AND p.seller_id=${c.sellerId}` : ''} ORDER BY p.id DESC`));
def('vendor_balances', 'Vendor balances now', 'Vendor money', 'What the marketplace owes each vendor, what is held until couriers pay, and what vendors owe in commission.', ['admin'],
  [col('vendor', 'Vendor'), col('payable', 'Owed to vendor', 'money', 1), col('held', 'Held (courier has not paid)', 'money', 1), col('ready', 'Ready for payout', 'money', 1), col('processing', 'Payout being processed', 'money', 1),
    col('commission_due', 'Commission not yet invoiced', 'money', 1), col('invoices_open', 'Invoices unpaid', 'money', 1)],
  () => q(`SELECT s.shop_name vendor,
      ROUND(COALESCE((SELECT SUM(t.amount) FROM transactions t WHERE t.seller_id=s.id AND t.payout_id IS NULL AND t.channel='marketplace'),0),2) payable,
      ROUND(COALESCE((SELECT SUM(t.amount) FROM transactions t WHERE t.seller_id=s.id AND t.payout_id IS NULL AND t.channel='marketplace' AND t.type IN ('sale','commission','payment_fee','fee_tax','delivery_charge')
        AND EXISTS (SELECT 1 FROM courier_dues d WHERE d.order_id=t.order_id AND d.kind='cod' AND d.status='pending')),0),2) held,
      0 ready, ROUND(COALESCE((SELECT SUM(amount) FROM payouts WHERE seller_id=s.id AND kind='payout' AND status='pending'),0),2) processing,
      ROUND(COALESCE((SELECT -SUM(t.amount) FROM transactions t WHERE t.seller_id=s.id AND t.payout_id IS NULL AND t.channel='self'),0),2) commission_due,
      ROUND(COALESCE((SELECT SUM(amount) FROM payouts WHERE seller_id=s.id AND kind='invoice' AND status<>'paid'),0),2) invoices_open
    FROM sellers s WHERE s.status='active' ORDER BY payable DESC`).map((r) => ({ ...r, ready: r2(r.payable - r.held) })), { snapshot: true });

/* ---------------- couriers ---------------- */
def('courier_performance', 'Courier performance', 'Couriers', 'Delivery success, speed and cost for each courier.', ['admin'],
  [col('courier', 'Courier'), col('shipments', 'Parcels', 'int', 1), col('delivered', 'Delivered', 'int', 1), col('failed', 'Failed', 'int', 1), col('in_transit', 'On the way', 'int', 1), col('success_pct', 'Delivery success', 'pct'),
    col('avg_days', 'Average days to deliver', 'num'), col('charges', 'Courier charges', 'money', 1), col('per_parcel', 'Charge per parcel', 'money')],
  (c) => q(`SELECT cr.name courier, COUNT(*) shipments, SUM(o.status='delivered') delivered, SUM(o.status='failed_delivery') failed, SUM(o.status IN ('ready_to_ship','shipped')) in_transit,
      ROUND(100.0*SUM(o.status='delivered')/NULLIF(SUM(o.status IN ('delivered','failed_delivery','returned')),0),1) success_pct,
      ROUND(AVG(CASE WHEN o.delivered_at IS NOT NULL AND o.shipped_at IS NOT NULL THEN julianday(o.delivered_at)-julianday(o.shipped_at) END),1) avg_days,
      ROUND(COALESCE((SELECT SUM(d.charges) FROM courier_dues d WHERE d.courier_id=cr.id AND ${inRange(c, 'd.event_at')}),0),2) charges
    FROM orders o JOIN couriers cr ON cr.id=o.courier_id WHERE ${inRange(c, 'o.rts_at')} GROUP BY cr.id ORDER BY shipments DESC`).map((r) => ({ ...r, per_parcel: r.shipments ? r2(r.charges / r.shipments) : 0 })));
def('courier_cod', 'Cash with couriers (ageing)', 'Couriers', 'COD cash that couriers hold and have not paid yet, by how long it has been waiting.', ['admin'],
  [col('courier', 'Courier'), col('orders', 'Orders', 'int', 1), col('cod', 'COD held', 'money', 1), col('charges', 'Courier charges', 'money', 1), col('net', 'Expected payment', 'money', 1), col('b0', '0-3 days', 'money', 1),
    col('b1', '4-7 days', 'money', 1), col('b2', '8-15 days', 'money', 1), col('b3', 'Over 15 days', 'money', 1)],
  () => { const age = (lo, hi) => `ROUND(SUM(CASE WHEN julianday('now')-julianday(d.event_at) >= ${lo} AND julianday('now')-julianday(d.event_at) < ${hi} THEN d.cod_amount-d.charges ELSE 0 END),2)`;
    return q(`SELECT cr.name courier, COUNT(*) orders, ROUND(SUM(d.cod_amount),2) cod, ROUND(SUM(d.charges),2) charges, ROUND(SUM(d.cod_amount-d.charges),2) net, ${age(0, 4)} b0, ${age(4, 8)} b1, ${age(8, 16)} b2, ${age(16, 99999)} b3
      FROM courier_dues d JOIN couriers cr ON cr.id=d.courier_id WHERE d.status='pending' GROUP BY cr.id ORDER BY net DESC`); }, { snapshot: true });
def('courier_charges', 'Courier charges', 'Couriers', 'What couriers charged: delivery, fuel, COD fee, returns and tax.', ['admin'],
  [col('courier', 'Courier'), col('parcels', 'Parcels', 'int', 1), col('freight', 'Delivery', 'money', 1), col('fuel', 'Fuel', 'money', 1), col('cod_fee', 'COD fee', 'money', 1), col('return_charge', 'Returns', 'money', 1), col('tax', 'Tax', 'money', 1),
    col('total', 'Total charges', 'money', 1), col('estimated', 'Still estimated', 'int', 1)],
  (c) => q(`SELECT cr.name courier, COUNT(*) parcels, ROUND(SUM(d.freight),2) freight, ROUND(SUM(d.fuel),2) fuel, ROUND(SUM(d.cod_fee),2) cod_fee, ROUND(SUM(d.return_charge),2) return_charge, ROUND(SUM(d.tax),2) tax,
      ROUND(SUM(d.charges),2) total, SUM(d.estimated) estimated FROM courier_dues d JOIN couriers cr ON cr.id=d.courier_id WHERE ${inRange(c, 'd.event_at')} GROUP BY cr.id ORDER BY total DESC`));
def('courier_settlements', 'Courier payments received', 'Couriers', 'Payments received from couriers and any difference from what was expected.', ['admin'],
  [col('date', 'Received on', 'date'), col('courier', 'Courier'), col('ref', 'Reference'), col('orders_count', 'Orders', 'int', 1), col('gross_cod', 'COD covered', 'money', 1), col('charges', 'Charges', 'money', 1),
    col('expected_net', 'Expected', 'money', 1), col('amount_received', 'Received', 'money', 1), col('difference', 'Difference', 'money', 1)],
  (c) => q(`SELECT s.received_on date, cr.name courier, s.ref, s.orders_count, s.gross_cod, s.charges, s.expected_net, s.amount_received, s.difference FROM courier_settlements s JOIN couriers cr ON cr.id=s.courier_id
    WHERE s.received_on>='${c.from}' AND s.received_on<='${c.to}' ORDER BY s.received_on DESC, s.id DESC`));

/* ---------------- stock, tax, expenses, cash ---------------- */
def('inventory', 'Stock and stock value', 'Inventory', 'Stock on hand with its value, lowest stock first.', ['admin', 'seller'],
  [col('product', 'Product'), col('sku', 'SKU'), col('vendor', 'Vendor'), col('stock', 'In stock', 'int', 1), col('price', 'Price', 'money'), col('value', 'Stock value', 'money', 1), col('level', 'Level')],
  (c) => q(`SELECT p.name product, p.sku, s.shop_name vendor, p.stock, COALESCE(p.sale_price,p.price) price, ROUND(p.stock*COALESCE(p.sale_price,p.price),2) value,
      CASE WHEN p.stock=0 THEN 'Out of stock' WHEN p.stock<=p.low_stock_at THEN 'Low' ELSE 'OK' END level FROM products p JOIN sellers s ON s.id=p.seller_id
    WHERE p.status IN ('active','inactive')${c.sellerId ? ` AND p.seller_id=${c.sellerId}` : ''} ORDER BY p.stock LIMIT 2000`), { snapshot: true });
def('tax_summary', 'Tax summary', 'Accounts', 'Tax the marketplace charged on its fees, and tax it paid on courier charges and expenses.', ['admin'],
  [col('item', 'Item'), col('base', 'Taxable amount', 'money'), col('tax', 'Tax', 'money')],
  (c) => { const fee = r2(-q1(`SELECT COALESCE(SUM(t.amount),0) v FROM transactions t WHERE t.type IN ('fee_tax','fee_tax_refund') AND ${inRange(c, 't.created_at')}`).v),
      cour = r2(q1(`SELECT COALESCE(SUM(d.tax),0) v FROM courier_dues d WHERE ${inRange(c, 'd.event_at')}`).v), courBase = r2(q1(`SELECT COALESCE(SUM(d.charges-d.tax),0) v FROM courier_dues d WHERE ${inRange(c, 'd.event_at')}`).v),
      exp = r2(q1(`SELECT COALESCE(SUM(tax_amount),0) v FROM expenses WHERE date>='${c.from}' AND date<='${c.to}'`).v), expBase = r2(q1(`SELECT COALESCE(SUM(amount),0) v FROM expenses WHERE date>='${c.from}' AND date<='${c.to}' AND tax_amount>0`).v),
      feeBase = r2(-q1(`SELECT COALESCE(SUM(t.amount),0) v FROM transactions t WHERE t.type IN ('commission','commission_refund','payment_fee','fee_refund') AND ${inRange(c, 't.created_at')}`).v);
    return [{ item: 'Tax charged to vendors on marketplace fees (collected)', base: feeBase, tax: fee }, { item: 'Tax paid to couriers on delivery charges', base: courBase, tax: -cour }, { item: 'Tax paid on expenses', base: expBase, tax: -exp },
      { item: 'Net tax payable (collected minus paid)', base: 0, tax: r2(fee - cour - exp) }]; });
def('expenses_by_category', 'Expenses by category', 'Accounts', 'Operating expenses grouped by category.', ['admin'],
  [col('grp', 'Group'), col('category', 'Category'), col('count', 'Entries', 'int', 1), col('amount', 'Amount', 'money', 1), col('tax', 'Tax', 'money', 1), col('total', 'Total', 'money', 1), col('share', 'Share', 'pct')],
  (c) => { const rows = q(`SELECT cat.grp, cat.name category, COUNT(*) count, ROUND(SUM(e.amount),2) amount, ROUND(SUM(e.tax_amount),2) tax, ROUND(SUM(e.total),2) total FROM expenses e JOIN expense_categories cat ON cat.id=e.category_id
      WHERE e.date>='${c.from}' AND e.date<='${c.to}' GROUP BY cat.id ORDER BY total DESC`); const t = rows.reduce((a, r) => a + r.total, 0) || 1; return rows.map((r) => ({ ...r, share: r2(100 * r.total / t) })); });
def('expenses_list', 'Expense register', 'Accounts', 'Every expense in the period.', ['admin'],
  [col('date', 'Date', 'date'), col('category', 'Category'), col('payee', 'Paid to'), col('description', 'Description'), col('status', 'Status'), col('amount', 'Amount', 'money', 1), col('tax_amount', 'Tax', 'money', 1), col('total', 'Total', 'money', 1)],
  (c) => q(`SELECT e.date, cat.name category, e.payee, e.description, e.status, e.amount, e.tax_amount, e.total FROM expenses e JOIN expense_categories cat ON cat.id=e.category_id
    WHERE e.date>='${c.from}' AND e.date<='${c.to}' ORDER BY e.date DESC, e.id DESC`));
def('cash_book', 'Cash and bank movements', 'Accounts', 'Opening balance, money in, money out and closing balance of each account.', ['admin'],
  [col('account', 'Account'), col('opening', 'Opening', 'money', 1), col('money_in', 'Money in', 'money', 1), col('money_out', 'Money out', 'money', 1), col('closing', 'Closing', 'money', 1)],
  (c) => q('SELECT * FROM finance_accounts ORDER BY id').map((a) => {
    const before = q1(`SELECT COALESCE(SUM(amount),0) v FROM cash_ledger WHERE account_id=? AND at<?`, a.id, c.from).v, inn = q1(`SELECT COALESCE(SUM(amount),0) v FROM cash_ledger WHERE account_id=? AND at>=? AND at<=? AND amount>0`, a.id, c.from, c.to).v,
      out = q1(`SELECT COALESCE(SUM(amount),0) v FROM cash_ledger WHERE account_id=? AND at>=? AND at<=? AND amount<0`, a.id, c.from, c.to).v, opening = a.opening_balance + before;
    return { account: a.name, opening: r2(opening), money_in: r2(inn), money_out: r2(-out), closing: r2(opening + inn + out) }; }));

/* ---------------- running a report ---------------- */
const list = (scope) => Object.values(REG).filter((r) => r.scope.includes(scope)).map((r) => ({ key: r.key, title: r.title, group: r.group, desc: r.desc, snapshot: r.snapshot }));
function run(key, scope, query, forcedSeller) {
  const rep = REG[key]; if (!rep || !rep.scope.includes(scope)) bad('Report not found', 404);
  const ctx = context(query, forcedSeller);
  let columns = rep.columns; if (scope === 'seller') columns = columns.filter((c) => c.key !== 'vendor');         // a vendor does not need its own name on every row
  const rows = rep.run(ctx);
  return { key, title: rep.title, desc: rep.desc, snapshot: rep.snapshot, from: ctx.from, to: ctx.to, columns, rows, totals: sumRow(columns, rows) };
}

/* ---------------- Profit & Loss ---------------- */
function pnl(from, to) {
  const f = `${from}T00:00:00.000Z`, t = `${to}T23:59:59.999Z`, L = (types) => q1(`SELECT COALESCE(SUM(amount),0) v FROM transactions WHERE type IN (${types}) AND created_at>='${f}' AND created_at<='${t}'`).v;
  const shipping = q1(`SELECT COALESCE(SUM(shipping_fee),0) v FROM orders WHERE status='delivered' AND fulfillment='marketplace' AND delivered_at>='${f}' AND delivered_at<='${t}'`).v;
  const diff = q1(`SELECT COALESCE(SUM(difference),0) v FROM courier_settlements WHERE received_on>='${from}' AND received_on<='${to}'`).v;
  const income = [['Commission earned', -L("'commission','commission_refund'")], ['Payment handling fees', -L("'payment_fee','fee_refund'")], ['Shipping fees collected from customers', shipping],
    ['Delivery and return charges billed to vendors', -L("'delivery_charge','return_charge'")], ['Penalties and adjustments charged to vendors (net)', -L("'adjustment'")], ['Courier payment differences (over / short)', diff]].map(([label, amount]) => ({ label, amount: r2(amount) }));
  const cc = q1(`SELECT COALESCE(SUM(freight),0) fr, COALESCE(SUM(fuel),0) fu, COALESCE(SUM(cod_fee),0) cf, COALESCE(SUM(return_charge),0) rc, COALESCE(SUM(tax),0) tx FROM courier_dues WHERE event_at>='${f}' AND event_at<='${t}'`);
  const courier = [['Courier delivery charges', cc.fr], ['Courier fuel surcharge', cc.fu], ['Courier COD handling fees', cc.cf], ['Courier return charges', cc.rc], ['Tax on courier charges', cc.tx]].map(([label, amount]) => ({ label, amount: r2(amount) }));
  const expenses = q(`SELECT cat.name label, cat.grp, ROUND(SUM(e.total),2) amount FROM expenses e JOIN expense_categories cat ON cat.id=e.category_id WHERE e.date>='${from}' AND e.date<='${to}' GROUP BY cat.id ORDER BY cat.grp, amount DESC`);
  const sum = (a) => r2(a.reduce((x, y) => x + y.amount, 0)), incomeTotal = sum(income), courierTotal = sum(courier), gross = r2(incomeTotal - courierTotal), expTotal = sum(expenses);
  const gmv = q1(`SELECT COALESCE(SUM(total),0) v, COUNT(*) n FROM orders WHERE status='delivered' AND delivered_at>='${f}' AND delivered_at<='${t}'`);
  return { from, to, income, income_total: incomeTotal, courier, courier_total: courierTotal, gross_profit: gross, expenses, expenses_total: expTotal, net_profit: r2(gross - expTotal),
    margin_pct: incomeTotal ? r2(100 * (gross - expTotal) / incomeTotal) : 0, delivered_orders: gmv.n, delivered_value: r2(gmv.v) };
}
// The P&L for the whole period, plus one column per month when the period spans months.
function pnlMatrix(query) {
  const c = context(query), months = [];
  for (let d = new Date(c.from + 'T00:00:00Z'); iso(d) <= c.to && months.length < 24; d = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1))) {
    const first = iso(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1))), last = iso(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)));
    months.push({ key: first.slice(0, 7), from: first < c.from ? c.from : first, to: last > c.to ? c.to : last });
  }
  const total = pnl(c.from, c.to), per = months.length > 1 ? months.map((m) => pnl(m.from, m.to)) : [];
  const rows = [], at = (arr, label) => arr.map((p) => { const x = [...p.income, ...p.courier, ...p.expenses].find((i) => i.label === label); return x ? x.amount : 0; });
  const section = (title, items, getList) => { rows.push({ type: 'head', label: title }); for (const label of [...new Set(items.map((i) => i.label))]) rows.push({ type: 'line', label, total: (items.find((i) => i.label === label) || {}).amount || 0, months: at(per, label) }); };
  const mk = (label, key, type = 'sum') => rows.push({ type, label, total: total[key], months: per.map((p) => p[key]) });
  section('Income', total.income);
  mk('Total income', 'income_total', 'sum');
  const courierLabels = [...new Set(total.courier.map((i) => i.label))]; rows.push({ type: 'head', label: 'Courier costs' });
  for (const l of courierLabels) rows.push({ type: 'line', label: l, total: total.courier.find((i) => i.label === l).amount, months: at(per, l) });
  mk('Total courier costs', 'courier_total', 'sum'); mk('Gross profit', 'gross_profit', 'key');
  const catLabels = [...new Set([...total.expenses, ...per.flatMap((p) => p.expenses)].map((i) => i.label))]; rows.push({ type: 'head', label: 'Operating expenses' });
  for (const l of catLabels) rows.push({ type: 'line', label: l, total: (total.expenses.find((i) => i.label === l) || {}).amount || 0, months: at(per, l) });
  mk('Total operating expenses', 'expenses_total', 'sum'); mk('Net profit', 'net_profit', 'key');
  return { from: c.from, to: c.to, months: months.map((m) => m.key), rows, summary: { income: total.income_total, courier: total.courier_total, gross_profit: total.gross_profit, expenses: total.expenses_total, net_profit: total.net_profit,
    margin_pct: total.margin_pct, delivered_orders: total.delivered_orders, delivered_value: total.delivered_value } };
}

module.exports = { list, run, pnl, pnlMatrix, context };
