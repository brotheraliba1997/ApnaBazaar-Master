// Business rules shared by all APIs: pricing, order lifecycle, stock, seller ledger.
const crypto = require('node:crypto');
const { q, q1, run, tx, now, setting } = require('./db');

class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }
const bad = (msg, status = 400) => { throw new HttpError(status, msg); };
const r2 = (n) => Math.round(n * 100) / 100;

const hashPw = (pw, salt = crypto.randomBytes(16).toString('hex')) =>
  salt + ':' + crypto.scryptSync(String(pw), salt, 32).toString('hex');
const verifyPw = (pw, stored) => {
  const [salt, h] = String(stored).split(':');
  return crypto.timingSafeEqual(Buffer.from(h, 'hex'), crypto.scryptSync(String(pw), salt, 32));
};

const addEvent = (orderId, status, note, at) =>
  run('INSERT INTO shipment_events(order_id,status,note,created_at) VALUES(?,?,?,?)', orderId, status, note || '', at || now());

function moveStock(productId, change, reason, ref, at) {
  run('UPDATE products SET stock = MAX(0, stock + ?) WHERE id=?', change, productId);
  const bal = q1('SELECT stock FROM products WHERE id=?', productId).stock;
  run('INSERT INTO stock_moves(product_id,change,balance,reason,ref,created_at) VALUES(?,?,?,?,?,?)',
    productId, change, bal, reason, ref || '', at || now());
}

// Price a cart: splits by seller, validates stock, applies voucher and shipping.
function priceCart(items, voucherCode) {
  if (!Array.isArray(items) || !items.length) bad('Cart is empty');
  const groups = new Map();
  for (const it of items) {
    const qty = Math.max(1, parseInt(it.qty, 10) || 1);
    // Commission: the vendor's own rate wins when set, otherwise the category rate applies.
    const p = q1(`SELECT p.*, s.shop_name, s.status seller_status, s.holiday_mode, s.fulfillment, COALESCE(s.commission_pct, c.commission_pct) commission_pct
      FROM products p JOIN sellers s ON s.id=p.seller_id JOIN categories c ON c.id=p.category_id WHERE p.id=?`, it.product_id);
    if (!p || p.status !== 'active' || p.seller_status !== 'active') bad('A product in your cart is no longer available');
    if (p.holiday_mode) bad(`${p.shop_name} is on holiday and not accepting orders right now`);
    if (p.stock < qty) bad(p.stock ? `Only ${p.stock} left of "${p.name}"` : `"${p.name}" is out of stock`);
    const price = p.sale_price && p.sale_price < p.price ? p.sale_price : p.price;
    if (!groups.has(p.seller_id)) groups.set(p.seller_id, { seller_id: p.seller_id, shop_name: p.shop_name, fulfillment: p.fulfillment, lines: [], subtotal: 0, discount: 0 });
    const g = groups.get(p.seller_id);
    g.lines.push({ product_id: p.id, name: p.name, sku: p.sku, image: p.image, price, qty, commission_pct: p.commission_pct, line_total: r2(price * qty) });
    g.subtotal = r2(g.subtotal + price * qty);
  }
  let voucher = null;
  if (voucherCode) {
    const v = q1('SELECT * FROM vouchers WHERE code=? AND active=1', String(voucherCode).trim().toUpperCase());
    if (!v) bad('Voucher code is not valid');
    if (v.ends_at && v.ends_at < now()) bad('Voucher has expired');
    if (v.used >= v.usage_limit) bad('Voucher has been fully used');
    const g = groups.get(v.seller_id);
    if (!g) bad('Voucher does not apply to the items in your cart');
    if (g.subtotal < v.min_spend) bad(`Voucher needs a minimum spend of Rs. ${v.min_spend} from ${g.shop_name}`);
    g.discount = r2(Math.min(g.subtotal, v.type === 'percent' ? g.subtotal * v.value / 100 : v.value));
    g.voucher_code = v.code;
    voucher = { code: v.code, id: v.id };
  }
  const fee = Number(setting('shipping_fee') || 0), freeOver = Number(setting('free_shipping_over') || 0);
  const out = { groups: [...groups.values()], subtotal: 0, shipping: 0, discount: 0, total: 0, voucher };
  for (const g of out.groups) {
    g.shipping_fee = freeOver > 0 && g.subtotal >= freeOver ? 0 : fee;
    g.total = r2(g.subtotal - g.discount + g.shipping_fee);
    out.subtotal = r2(out.subtotal + g.subtotal); out.shipping = r2(out.shipping + g.shipping_fee);
    out.discount = r2(out.discount + g.discount); out.total = r2(out.total + g.total);
  }
  return out;
}

// Creates one order per seller. `at` lets the seed script back-date orders.
function placeOrder(customerId, { items, voucher, name, phone, address, city }, at) {
  for (const [k, v] of Object.entries({ name, phone, address, city })) if (!String(v || '').trim()) bad(`Delivery ${k} is required`);
  return tx(() => {
    const cart = priceCart(items, voucher);
    const created = at || now();
    const sla = new Date(new Date(created).getTime() + Number(setting('sla_hours') || 48) * 3600e3).toISOString();
    const ids = [];
    for (const g of cart.groups) {
      const { id } = run(`INSERT INTO orders(fulfillment,customer_id,seller_id,subtotal,shipping_fee,discount,total,voucher_code,
        ship_name,ship_phone,ship_address,ship_city,created_at,sla_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        g.fulfillment, customerId, g.seller_id, g.subtotal, g.shipping_fee, g.discount, g.total, g.voucher_code || null,
        name.trim(), phone.trim(), address.trim(), city.trim(), created, sla);
      const orderNo = 'MP' + created.slice(2, 10).replace(/-/g, '') + String(id).padStart(5, '0');
      run('UPDATE orders SET order_no=? WHERE id=?', orderNo, id);
      for (const l of g.lines) {
        run('INSERT INTO order_items(order_id,product_id,name,sku,image,price,qty,commission_pct) VALUES(?,?,?,?,?,?,?,?)',
          id, l.product_id, l.name, l.sku, l.image, l.price, l.qty, l.commission_pct);
        moveStock(l.product_id, -l.qty, 'Order placed', orderNo, created);
      }
      addEvent(id, 'pending', 'Order placed by customer', created);
      ids.push(id);
    }
    if (cart.voucher) run('UPDATE vouchers SET used=used+1 WHERE id=?', cart.voucher.id);
    return ids;
  });
}

const restoreStock = (order, reason, at) => {
  for (const it of q('SELECT * FROM order_items WHERE order_id=?', order.id)) moveStock(it.product_id, it.qty, reason, order.order_no, at);
};
const addTxn = (order, type, amount, note, at) => {
  if (!amount) return;
  run('INSERT INTO transactions(seller_id,order_id,type,amount,note,channel,created_at) VALUES(?,?,?,?,?,?,?)',
    order.seller_id, order.id, type, r2(amount), note, order.fulfillment || 'marketplace', at || now());
};

// Money moves to the seller ledger only when an order is delivered.
//  - Our logistics ('marketplace'): we collected the cash, so we credit the sale and deduct commission + fee -> payout to seller.
//  - Seller's own logistics ('self'): the seller collected the cash, so only our commission is booked -> invoice to seller.
// Tax on the marketplace's own fees (commission + payment fee) is charged to the seller when `fee_tax_pct` is set.
function settleOrder(order, at) {
  const net = r2(order.subtotal - order.discount), taxPct = Number(setting('fee_tax_pct') || 0);
  const ratio = order.subtotal ? net / order.subtotal : 0;
  let commission = 0;
  for (const it of q('SELECT * FROM order_items WHERE order_id=?', order.id)) commission += it.price * it.qty * it.commission_pct / 100;
  commission *= ratio;
  if (order.fulfillment === 'self') {
    addTxn(order, 'commission', -commission, `Commission due - ${order.order_no}`, at);
    return addTxn(order, 'fee_tax', -commission * taxPct / 100, `Tax on commission (${taxPct}%) - ${order.order_no}`, at);
  }
  const payFee = net * Number(setting('payment_fee_pct') || 0) / 100;
  addTxn(order, 'sale', net, `Item price credit - ${order.order_no}`, at);
  addTxn(order, 'commission', -commission, `Marketplace commission - ${order.order_no}`, at);
  addTxn(order, 'payment_fee', -payFee, `Payment handling fee - ${order.order_no}`, at);
  addTxn(order, 'fee_tax', -(commission + payFee) * taxPct / 100, `Tax on fees (${taxPct}%) - ${order.order_no}`, at);
  require('./finance').onDelivered(order, at);                 // courier owes us the COD; delivery charge may be billed to the seller
}
function reverseOrder(order, at) {
  const label = { sale: ['refund', 'Refund to customer'], commission: ['commission_refund', 'Commission reversal'], payment_fee: ['fee_refund', 'Payment fee reversal'], fee_tax: ['fee_tax_refund', 'Tax reversal'] };
  for (const t of q("SELECT * FROM transactions WHERE order_id=? AND type IN ('sale','commission','payment_fee','fee_tax')", order.id))
    addTxn(order, label[t.type][0], -t.amount, `${label[t.type][1]} - ${order.order_no}`, at);
}

const FLOW = {
  ready_to_ship: ['pending'], shipped: ['ready_to_ship'], delivered: ['shipped'],
  failed_delivery: ['shipped'], cancelled: ['pending', 'ready_to_ship'], returned: ['delivered'],
};
const NOTES = {
  ready_to_ship: 'Packed by seller, ready for courier pickup', shipped: 'Handed over to courier, in transit',
  delivered: 'Delivered to customer', failed_delivery: 'Delivery failed, parcel returning to seller',
  cancelled: 'Order cancelled', returned: 'Return approved and refunded',
};
function setOrderStatus(orderId, status, opts = {}) {
  return tx(() => {
    const o = q1('SELECT * FROM orders WHERE id=?', orderId);
    if (!o) bad('Order not found', 404);
    if (!FLOW[status] || !FLOW[status].includes(o.status)) bad(`Order is "${o.status.replace(/_/g, ' ')}" and cannot be moved to "${status.replace(/_/g, ' ')}"`);
    const at = opts.at || now();
    if (status === 'ready_to_ship') {
      const c = q1('SELECT * FROM couriers WHERE id=? AND active=1', opts.courier_id);
      if (!c) bad('Please choose a courier');
      const tracking = String(opts.tracking_no || '').trim() || c.code + Date.now().toString().slice(-8) + String(o.id).padStart(3, '0');
      run('UPDATE orders SET status=?, courier_id=?, tracking_no=?, rts_at=? WHERE id=?', status, c.id, tracking, at, o.id);
    } else if (status === 'shipped') run('UPDATE orders SET status=?, shipped_at=? WHERE id=?', status, at, o.id);
    else if (status === 'delivered') { run('UPDATE orders SET status=?, delivered_at=? WHERE id=?', status, at, o.id); settleOrder(o, at); }
    else if (status === 'cancelled') {
      run('UPDATE orders SET status=?, cancel_reason=?, cancelled_by=? WHERE id=?', status, opts.reason || '', opts.by || 'admin', o.id);
      restoreStock(o, 'Order cancelled', at);
    } else if (status === 'failed_delivery') { run('UPDATE orders SET status=? WHERE id=?', status, o.id); restoreStock(o, 'Failed delivery returned', at); require('./finance').onFailed(o, at); }
    else if (status === 'returned') { run('UPDATE orders SET status=? WHERE id=?', status, o.id); reverseOrder(o, at); restoreStock(o, 'Customer return', at); }
    addEvent(o.id, status, opts.note || (status === 'cancelled' && opts.reason ? `Cancelled by ${opts.by}: ${opts.reason}` : NOTES[status]), at);
    return q1('SELECT * FROM orders WHERE id=?', o.id);
  });
}

// One-click settlement. Bundles every unsettled ledger entry of each seller into one document:
//   kind 'payout'  -> orders delivered by OUR logistics: amount we pay the seller (sales - commission - fees)
//   kind 'invoice' -> orders delivered by the SELLER's logistics: commission the seller pays us, listed order by order
// Payout rule: while `payout_requires_courier` is on, money for an order is held until the courier has paid us the COD for it.
const HELD_TYPES = "'sale','commission','payment_fee','fee_tax','delivery_charge'";
const heldSql = (kind) => (kind === 'payout' && setting('payout_requires_courier') !== '0'
  ? ` AND NOT (t.type IN (${HELD_TYPES}) AND EXISTS (SELECT 1 FROM courier_dues d WHERE d.order_id=t.order_id AND d.kind='cod' AND d.status='pending'))` : '');
function generateSettlements(kind, at, sellerId) {
  const channel = kind === 'invoice' ? 'self' : 'marketplace', sign = kind === 'invoice' ? -1 : 1, held = heldSql(kind);
  return tx(() => {
    const made = [];
    for (const s of q(`SELECT t.seller_id, ROUND(SUM(t.amount),2) amt, MIN(t.created_at) f, MAX(t.created_at) t2
        FROM transactions t WHERE t.payout_id IS NULL AND t.channel=? AND (? IS NULL OR t.seller_id=?)${held} GROUP BY t.seller_id HAVING amt * ? > 0`, channel, sellerId || null, sellerId || null, sign)) {
      const { id } = run('INSERT INTO payouts(seller_id,kind,period_from,period_to,amount,created_at) VALUES(?,?,?,?,?,?)', s.seller_id, kind, s.f, s.t2, r2(s.amt * sign), at || now());
      run('UPDATE payouts SET doc_no=? WHERE id=?', (kind === 'invoice' ? 'INV-' : 'PAY-') + String(id).padStart(5, '0'), id);
      run(`UPDATE transactions SET payout_id=? WHERE id IN (SELECT t.id FROM transactions t WHERE t.seller_id=? AND t.channel=? AND t.payout_id IS NULL${held})`, id, s.seller_id, channel);
      made.push(id);
    }
    return made;
  });
}

// A payout statement or commission invoice with its order-by-order lines (shown in both portals).
function settlementDoc(id, sellerId) {
  const doc = q1(`SELECT p.*, s.shop_name, s.city, s.warehouse_address, s.phone, s.cnic, s.bank_name, s.bank_title, s.bank_account
    FROM payouts p JOIN sellers s ON s.id=p.seller_id WHERE p.id=? AND (? IS NULL OR p.seller_id=?)`, id, sellerId || null, sellerId || null);
  if (!doc) bad('Document not found', 404);
  const sum = (types) => `ROUND(SUM(CASE WHEN t.type IN (${types}) THEN t.amount ELSE 0 END),2)`;
  doc.lines = q(`SELECT t.order_id, o.order_no, o.delivered_at, o.ship_name, o.tracking_no, ROUND(o.subtotal-o.discount,2) order_value,
      (SELECT MAX(commission_pct) FROM order_items WHERE order_id=o.id) rate, MAX(t.note) note,
      ${sum("'sale'")} sale, ${sum("'commission','commission_refund'")} commission, ${sum("'payment_fee','fee_refund'")} fees,
      ${sum("'fee_tax','fee_tax_refund'")} tax, ${sum("'delivery_charge','return_charge'")} charges,
      ${sum("'refund'")} refunds, ${sum("'adjustment'")} adjustments, ROUND(SUM(t.amount),2) net
    FROM transactions t LEFT JOIN orders o ON o.id=t.order_id WHERE t.payout_id=? GROUP BY t.order_id ORDER BY o.delivered_at, t.order_id`, id);
  doc.site_name = setting('site_name');
  return doc;
}

function orderDetail(where, ...p) {
  const o = q1(`SELECT o.*, s.shop_name, c.name courier_name, u.name customer_name, u.email customer_email,
      r.status return_status, r.reason return_reason
    FROM orders o JOIN sellers s ON s.id=o.seller_id JOIN users u ON u.id=o.customer_id
    LEFT JOIN couriers c ON c.id=o.courier_id LEFT JOIN returns r ON r.order_id=o.id WHERE ${where}`, ...p);
  if (!o) bad('Order not found', 404);
  o.items = q(`SELECT i.*, (SELECT rating FROM reviews r WHERE r.order_id=i.order_id AND r.product_id=i.product_id) my_rating
    FROM order_items i WHERE order_id=?`, o.id);
  o.events = q('SELECT * FROM shipment_events WHERE order_id=? ORDER BY created_at DESC, id DESC', o.id);
  o.transactions = q('SELECT * FROM transactions WHERE order_id=? ORDER BY id', o.id);
  return o;
}

// Daily series for charts: fills missing days with zero.
function dailySeries(rows, days) {
  const map = Object.fromEntries(rows.map((r) => [r.d, r]));
  const out = [];
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(Date.now() - i * 864e5).toISOString().slice(0, 10);
    out.push({ d, orders: map[d] ? map[d].orders : 0, revenue: map[d] ? map[d].revenue : 0 });
  }
  return out;
}

module.exports = { HttpError, bad, r2, hashPw, verifyPw, addEvent, moveStock, priceCart, placeOrder, setOrderStatus, generateSettlements, settlementDoc, orderDetail, dailySeries };
