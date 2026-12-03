// All HTTP API routes: public/customer, seller centre (/api/seller) and admin (/api/admin).
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { q, q1, run, tx, now, setting, dataDir } = require('./db');
const C = require('./core');
const Rank = require('./ranking');
const Couriers = require('./couriers');
const Cms = require('./cms');
const Fin = require('./finance');
const { bad, r2 } = C;

const routes = [];
const R = (method, pattern, role, handler) => {
  const keys = [];
  const re = new RegExp('^' + pattern.replace(/:(\w+)/g, (_, k) => { keys.push(k); return '([^/]+)'; }) + '$');
  routes.push({ method, re, keys, role, handler });
};
const need = (body, ...fields) => { for (const f of fields) if (body[f] === undefined || body[f] === null || String(body[f]).trim() === '') bad(`${f.replace(/_/g, ' ')} is required`); };
const num = (v, name, min = 0) => { const n = Number(v); if (!Number.isFinite(n) || n < min) bad(`${name} must be a number of at least ${min}`); return n; };
const ORDER_LIST = `SELECT o.*, u.name customer_name, s.shop_name, c.name courier_name,
  (SELECT SUM(qty) FROM order_items WHERE order_id=o.id) item_count,
  (SELECT GROUP_CONCAT(name, ', ') FROM order_items WHERE order_id=o.id) item_names,
  (SELECT image FROM order_items WHERE order_id=o.id LIMIT 1) image
  FROM orders o JOIN users u ON u.id=o.customer_id JOIN sellers s ON s.id=o.seller_id LEFT JOIN couriers c ON c.id=o.courier_id`;
const statusCounts = (where, ...p) => Object.fromEntries(q(`SELECT status, COUNT(*) n FROM orders ${where} GROUP BY status`, ...p).map((r) => [r.status, r.n]));

/* ---------------- Auth ---------------- */
// Slows down password guessing: 10 wrong tries from one address locks sign-in for 15 minutes.
const fails = new Map();
R('POST', '/api/auth/login', null, ({ body, setCookie, ip }) => {
  need(body, 'email', 'password', 'role');
  if (!['customer', 'seller', 'admin'].includes(body.role)) bad('Unknown role');
  const f = fails.get(ip);
  if (f && f.n >= 10 && Date.now() - f.t < 15 * 60e3) bad('Too many wrong attempts. Please wait 15 minutes and try again.', 429);
  const u = q1('SELECT * FROM users WHERE email=? AND role=?', String(body.email).trim().toLowerCase(), body.role);
  if (!u || !C.verifyPw(body.password, u.pass_hash)) {
    fails.set(ip, { n: f && Date.now() - f.t < 15 * 60e3 ? f.n + 1 : 1, t: Date.now() });
    bad('Wrong email or password', 401);
  }
  fails.delete(ip);
  const token = crypto.randomBytes(32).toString('hex');
  run('INSERT INTO sessions(token,user_id,created_at) VALUES(?,?,?)', token, u.id, now());
  setCookie('sid_' + u.role, token);
  return { id: u.id, name: u.name, email: u.email, role: u.role };
});
R('POST', '/api/auth/logout', null, ({ body, cookies, setCookie }) => {
  const name = 'sid_' + (body.role || 'customer');
  if (cookies[name]) run('DELETE FROM sessions WHERE token=?', cookies[name]);
  setCookie(name, '', 0);
  return { ok: true };
});
const createUser = (role, b) => {
  need(b, 'name', 'email', 'password');
  if (String(b.password).length < 6) bad('Password must be at least 6 characters');
  const email = String(b.email).trim().toLowerCase();
  if (!/^\S+@\S+\.\S+$/.test(email)) bad('Email address is not valid');
  if (q1('SELECT 1 FROM users WHERE email=? AND role=?', email, role)) bad('An account with this email already exists');
  return run('INSERT INTO users(role,name,email,phone,pass_hash,created_at) VALUES(?,?,?,?,?,?)', role, b.name.trim(), email, b.phone || '', C.hashPw(b.password), now()).id;
};
R('POST', '/api/auth/register', null, ({ body }) => ({ id: createUser('customer', body) }));
function saveImage(data, folder = 'uploads') {
  const m = /^data:image\/(png|jpeg|webp|gif);base64,(.+)$/.exec(data || '');
  if (!m) bad('Please choose a PNG, JPG, WEBP or GIF image');
  const buf = Buffer.from(m[2], 'base64');
  if (buf.length > 3e6) bad('Each image must be smaller than 3 MB');
  const name = crypto.randomBytes(12).toString('hex') + '.' + (m[1] === 'jpeg' ? 'jpg' : m[1]);
  fs.writeFileSync(path.join(dataDir, folder, name), buf);
  return name;
}
// Business, address and bank details every seller must give (registration and later edits).
const SELLER_DOCS = { cnic_front: 'CNIC front photo', cnic_back: 'CNIC back photo', cheque_image: 'Cheque leaf photo' };
function sellerDetails(b, selfId) {
  need(b, 'shop_name', 'seller_type', 'legal_name', 'cnic', 'phone', 'city', 'warehouse_address', 'main_category_id', 'bank_name', 'bank_title', 'bank_account');
  if (!['individual', 'business'].includes(b.seller_type)) bad('Choose a seller type');
  const digits = String(b.cnic).replace(/\D/g, '');
  if (b.seller_type === 'individual' ? digits.length !== 13 : digits.length < 7) bad(b.seller_type === 'individual' ? 'CNIC must have 13 digits' : 'Enter a valid NTN / registration number');
  if (String(b.phone).replace(/\D/g, '').length < 10) bad('Enter a valid mobile number');
  const account = String(b.bank_account).replace(/\s/g, '').toUpperCase();
  if (account.length < 8) bad('Enter a valid IBAN or account number');
  if (!q1('SELECT 1 FROM categories WHERE id=?', Number(b.main_category_id))) bad('Choose your main category');
  if (q1('SELECT 1 FROM sellers WHERE lower(shop_name)=lower(?) AND id<>?', b.shop_name.trim(), selfId || 0)) bad('This shop name is already taken');
  return { shop_name: b.shop_name.trim(), seller_type: b.seller_type, legal_name: b.legal_name.trim(), cnic: String(b.cnic).trim(), phone: String(b.phone).trim(), city: b.city.trim(),
    warehouse_address: b.warehouse_address.trim(), return_address: (b.return_address || b.warehouse_address).trim(), main_category_id: Number(b.main_category_id),
    bank_name: b.bank_name.trim(), bank_title: b.bank_title.trim(), bank_account: account, bank_branch: (b.bank_branch || '').trim() };
}
R('POST', '/api/auth/seller-signup', null, ({ body }) => tx(() => {
  const d = sellerDetails(body);
  for (const [k, text] of Object.entries(SELLER_DOCS)) if (!body[k]) bad(`${text} is required`);
  const uid = createUser('seller', body);
  for (const k of Object.keys(SELLER_DOCS)) d[k] = saveImage(body[k], 'private');
  const cols = Object.keys(d);
  run(`INSERT INTO sellers(user_id,created_at,${cols.join(',')}) VALUES(?,?,${cols.map(() => '?').join(',')})`, uid, now(), ...cols.map((c) => d[c]));
  return { ok: true };
}));
// Change own password (admin, seller or customer). Signs out every other session of that account.
const changePassword = ({ user, body, cookies }) => {
  need(body, 'current', 'password');
  if (!C.verifyPw(body.current, user.pass_hash)) bad('Current password is wrong');
  if (String(body.password).length < 8) bad('New password must be at least 8 characters');
  run('UPDATE users SET pass_hash=? WHERE id=?', C.hashPw(body.password), user.id);
  run('DELETE FROM sessions WHERE user_id=? AND token<>?', user.id, cookies['sid_' + user.role] || '');
  return { ok: true };
};
R('POST', '/api/password', 'customer', changePassword);
R('POST', '/api/seller/password', 'seller', changePassword);
R('POST', '/api/admin/password', 'admin', changePassword);
R('GET', '/api/me', 'customer', ({ user }) => ({ id: user.id, name: user.name, email: user.email, phone: user.phone }));

/* ---------------- Storefront ---------------- */
const SHOPS = `SELECT s.id, s.shop_name, s.city, s.created_at, c.name main_category, c.icon,
  (SELECT COUNT(*) FROM products WHERE seller_id=s.id AND status='active') products,
  (SELECT ROUND(AVG(r.rating),1) FROM reviews r JOIN products p ON p.id=r.product_id WHERE p.seller_id=s.id) rating,
  (SELECT COUNT(*) FROM orders WHERE seller_id=s.id AND status='delivered') sold
  FROM sellers s LEFT JOIN categories c ON c.id=s.main_category_id WHERE s.status='active'`;
R('GET', '/api/site', null, () => ({
  demo: setting('demo_mode') !== '0', // demo logins are only hinted on login pages while demo data is in use
  ...Cms.siteInfo(),                  // logo, announcement, contact, footer pages, homepage sections (edited in Admin > Storefront)
  name: setting('site_name'), shipping_fee: Number(setting('shipping_fee')), free_shipping_over: Number(setting('free_shipping_over')), return_days: Number(setting('return_days') || 7),
  // Categories with live products, busiest first.
  categories: q(`SELECT c.id, c.name, c.icon, COUNT(p.id) products FROM categories c LEFT JOIN products p ON p.category_id=c.id AND p.status='active'
    GROUP BY c.id ORDER BY (SELECT COALESCE(SUM(i.qty),0) FROM order_items i JOIN products p2 ON p2.id=i.product_id WHERE p2.category_id=c.id) DESC, c.name`),
}));
R('GET', '/api/home', null, () => ({
  ...Rank.home(), banners: Cms.liveBanners(),
  shops: q(SHOPS + ' ORDER BY sold DESC, rating DESC LIMIT 6'),
  // Social proof ticker: first name and city only.
  recent: q(`SELECT substr(o.ship_name, 1, instr(o.ship_name || ' ', ' ') - 1) name, o.ship_city city, i.name product, i.product_id, o.created_at
    FROM orders o JOIN order_items i ON i.order_id=o.id WHERE o.status<>'cancelled' GROUP BY o.id ORDER BY o.id DESC LIMIT 10`),
}));
R('GET', '/api/shops/:id', null, ({ params }) => q1(SHOPS + ' AND s.id=?', Number(params.id)) || bad('Shop not found', 404));
R('GET', '/api/products', null, ({ query }) => Rank.list(query));
R('GET', '/api/suggest', null, ({ query }) => Rank.suggest(query.q));
R('GET', '/api/recommended', null, ({ query }) => Rank.recommended(String(query.viewed || '').split(',').map(Number).filter(Boolean).slice(0, 20)));
R('GET', '/api/products/:id', null, ({ params }) => {
  const p = Rank.find(params.id);
  if (!p) bad('Product not found', 404);
  run('UPDATE products SET views = COALESCE(views,0) + 1 WHERE id=?', p.id);     // feeds the conversion signal
  const { factors, score, rank, bayes, views, ...pub } = p;
  return { ...pub,
    reviews: q('SELECT r.rating,r.comment,r.reply,r.created_at,u.name FROM reviews r JOIN users u ON u.id=r.customer_id WHERE product_id=? ORDER BY r.id DESC', p.id),
    similar: Rank.similar(p), also_bought: Rank.alsoBought(p), more_from_shop: Rank.moreFromShop(p) };
});
R('POST', '/api/cart/quote', null, ({ body }) => C.priceCart(body.items, body.voucher));
R('POST', '/api/orders', 'customer', ({ body, user }) => ({ order_ids: C.placeOrder(user.id, body) }));
R('GET', '/api/orders', 'customer', ({ user }) => q(ORDER_LIST + ' WHERE o.customer_id=? ORDER BY o.id DESC', user.id));
R('GET', '/api/orders/:id', 'customer', ({ params, user }) => C.orderDetail('o.id=? AND o.customer_id=?', Number(params.id), user.id));
const myOrder = (id, user) => q1('SELECT * FROM orders WHERE id=? AND customer_id=?', Number(id), user.id) || bad('Order not found', 404);
R('POST', '/api/orders/:id/cancel', 'customer', ({ params, user, body }) => {
  const o = myOrder(params.id, user);
  if (o.status !== 'pending') bad('This order is already being processed and cannot be cancelled');
  return C.setOrderStatus(o.id, 'cancelled', { by: 'customer', reason: body.reason || 'Changed my mind' });
});
R('POST', '/api/orders/:id/return', 'customer', ({ params, user, body }) => {
  const o = myOrder(params.id, user); need(body, 'reason');
  if (o.status !== 'delivered') bad('Only delivered orders can be returned');
  const days = Number(setting('return_days') || 7);
  if (Date.now() - new Date(o.delivered_at).getTime() > days * 864e5) bad(`The ${days}-day return window has passed`);
  if (q1('SELECT 1 FROM returns WHERE order_id=?', o.id)) bad('A return request already exists for this order');
  run('INSERT INTO returns(order_id,reason,created_at) VALUES(?,?,?)', o.id, body.reason, now());
  C.addEvent(o.id, 'return_requested', 'Customer requested a return: ' + body.reason);
  return { ok: true };
});
R('POST', '/api/orders/:id/review', 'customer', ({ params, user, body }) => {
  const o = myOrder(params.id, user);
  if (o.status !== 'delivered') bad('You can review after the order is delivered');
  const rating = Math.round(num(body.rating, 'rating', 1)); if (rating > 5) bad('Rating is 1 to 5');
  if (!q1('SELECT 1 FROM order_items WHERE order_id=? AND product_id=?', o.id, Number(body.product_id))) bad('Product is not in this order');
  if (q1('SELECT 1 FROM reviews WHERE order_id=? AND product_id=?', o.id, Number(body.product_id))) bad('You already reviewed this item');
  run('INSERT INTO reviews(product_id,customer_id,order_id,rating,comment,created_at) VALUES(?,?,?,?,?,?)', Number(body.product_id), user.id, o.id, rating, body.comment || '', now());
  return { ok: true };
});

/* ---------------- Seller Centre ---------------- */
R('GET', '/api/seller/me', 'seller', ({ user, seller }) => ({ name: user.name, email: user.email, seller }));
R('GET', '/api/seller/dashboard', 'seller', ({ seller }) => {
  const id = seller.id, today = now().slice(0, 10), since = (d) => new Date(Date.now() - d * 864e5).toISOString();
  const live = "status NOT IN ('cancelled','failed_delivery','returned')";
  const agg = (extra, ...p) => q1(`SELECT COUNT(*) orders, COALESCE(SUM(subtotal-discount),0) revenue FROM orders WHERE seller_id=? AND ${live} ${extra}`, id, ...p);
  const total = q1('SELECT COUNT(*) n FROM orders WHERE seller_id=?', id).n || 1;
  const processed = q1('SELECT COUNT(*) n, SUM(rts_at <= sla_at) ontime FROM orders WHERE seller_id=? AND rts_at IS NOT NULL', id);
  return {
    today: agg('AND substr(created_at,1,10)=?', today), week: agg('AND created_at>=?', since(7)), month: agg('AND created_at>=?', since(30)),
    counts: statusCounts('WHERE seller_id=?', id),
    overdue: q1("SELECT COUNT(*) n FROM orders WHERE seller_id=? AND status='pending' AND sla_at < ?", id, now()).n,
    products: q1(`SELECT COUNT(*) total, COALESCE(SUM(status='active'),0) active, COALESCE(SUM(status='pending'),0) pending,
      COALESCE(SUM(stock=0),0) out_of_stock, COALESCE(SUM(stock>0 AND stock<=low_stock_at),0) low_stock FROM products WHERE seller_id=?`, id),
    balance: q1("SELECT COALESCE(ROUND(SUM(amount),2),0) v FROM transactions WHERE seller_id=? AND payout_id IS NULL AND channel='marketplace'", id).v,
    invoices_due: q1("SELECT COUNT(*) n, COALESCE(SUM(amount),0) v FROM payouts WHERE seller_id=? AND kind='invoice' AND status='pending'", id),
    rating: q1('SELECT ROUND(AVG(r.rating),1) v, COUNT(*) n FROM reviews r JOIN products p ON p.id=r.product_id WHERE p.seller_id=?', id),
    cancel_rate: r2(q1("SELECT COUNT(*) n FROM orders WHERE seller_id=? AND status='cancelled' AND cancelled_by='seller'", id).n * 100 / total),
    return_rate: r2(q1("SELECT COUNT(*) n FROM orders WHERE seller_id=? AND status='returned'", id).n * 100 / total),
    ontime_rate: processed.n ? r2(processed.ontime * 100 / processed.n) : 100,
    pending_returns: q1("SELECT COUNT(*) n FROM returns r JOIN orders o ON o.id=r.order_id WHERE o.seller_id=? AND r.status='requested'", id).n,
    series: C.dailySeries(q(`SELECT substr(created_at,1,10) d, COUNT(*) orders, SUM(subtotal-discount) revenue FROM orders WHERE seller_id=? AND ${live} AND created_at>=? GROUP BY d`, id, since(14)), 14),
    top: q(`SELECT i.name, SUM(i.qty) qty, SUM(i.qty*i.price) revenue FROM order_items i JOIN orders o ON o.id=i.order_id
      WHERE o.seller_id=? AND o.${live} GROUP BY i.product_id ORDER BY qty DESC LIMIT 5`, id),
  };
});

const productBody = (b) => {
  need(b, 'name', 'sku', 'category_id', 'price');
  const price = num(b.price, 'Price', 1);
  const sale = b.sale_price === '' || b.sale_price == null ? null : num(b.sale_price, 'Sale price', 1);
  if (sale !== null && sale >= price) bad('Sale price must be lower than the regular price');
  if (!q1('SELECT 1 FROM categories WHERE id=?', Number(b.category_id))) bad('Choose a category');
  let images = b.images; if (typeof images === 'string') { try { images = JSON.parse(images); } catch { images = []; } }
  images = (Array.isArray(images) ? images : []).filter((u) => /^\/uploads\/[a-f0-9]+\.(png|jpg|webp|gif)$/.test(u)).slice(0, 8);
  return { name: b.name.trim(), sku: String(b.sku).trim(), category_id: Number(b.category_id), price, sale_price: sale, brand: b.brand || '',
    description: b.description || '', image: images[0] || '', images: JSON.stringify(images), highlights: b.highlights || '', warranty: b.warranty || '',
    box_contents: b.box_contents || '', dimensions: b.dimensions || '', weight_kg: Number(b.weight_kg) || 0.5, low_stock_at: Math.round(Number(b.low_stock_at) || 5) };
};
const PRODUCT_COLS = ['category_id', 'name', 'description', 'brand', 'sku', 'price', 'sale_price', 'low_stock_at', 'image', 'images', 'highlights', 'warranty', 'box_contents', 'dimensions', 'weight_kg'];
R('GET', '/api/seller/products', 'seller', ({ seller, query }) => {
  let sql = `SELECT p.*, c.name category, COALESCE((SELECT commission_pct FROM sellers WHERE id=p.seller_id), c.commission_pct) commission_pct,
    (SELECT COALESCE(SUM(i.qty),0) FROM order_items i JOIN orders o ON o.id=i.order_id WHERE i.product_id=p.id AND o.status NOT IN ('cancelled','failed_delivery')) sold
    FROM products p JOIN categories c ON c.id=p.category_id WHERE p.seller_id=?`; const p = [seller.id];
  if (query.status) { sql += ' AND p.status=?'; p.push(query.status); }
  if (query.q) { sql += ' AND (p.name LIKE ? OR p.sku LIKE ?)'; p.push(`%${query.q}%`, `%${query.q}%`); }
  return { products: q(sql + ' ORDER BY p.id DESC', ...p), categories: q('SELECT * FROM categories ORDER BY name'),
    counts: Object.fromEntries(q('SELECT status, COUNT(*) n FROM products WHERE seller_id=? GROUP BY status', seller.id).map((r) => [r.status, r.n])) };
});
R('POST', '/api/seller/products', 'seller', ({ seller, body }) => tx(() => {
  const d = productBody(body), stock = Math.round(num(body.stock || 0, 'Stock'));
  if (q1('SELECT 1 FROM products WHERE seller_id=? AND sku=?', seller.id, d.sku)) bad('You already have a product with this SKU');
  const status = setting('auto_approve_products') === '1' ? 'active' : 'pending';
  if (!d.image) bad('Add at least one product photo');
  if (!d.description.trim()) bad('Description is required');
  const { id } = run(`INSERT INTO products(seller_id,status,created_at,stock,${PRODUCT_COLS.join(',')}) VALUES(?,?,?,0,${PRODUCT_COLS.map(() => '?').join(',')})`,
    seller.id, status, now(), ...PRODUCT_COLS.map((c) => d[c]));
  if (stock) C.moveStock(id, stock, 'Opening stock');
  return { id, status };
}));
const myProduct = (id, seller) => q1('SELECT * FROM products WHERE id=? AND seller_id=?', Number(id), seller.id) || bad('Product not found', 404);
R('PUT', '/api/seller/products/:id', 'seller', ({ seller, params, body }) => {
  const p = myProduct(params.id, seller), d = productBody(body);
  if (q1('SELECT 1 FROM products WHERE seller_id=? AND sku=? AND id<>?', seller.id, d.sku, p.id)) bad('You already have a product with this SKU');
  const status = p.status === 'rejected' ? 'pending' : p.status; // edited rejected products go back to review
  run(`UPDATE products SET ${PRODUCT_COLS.map((c) => c + '=?').join(',')},status=?,reject_reason=NULL WHERE id=?`, ...PRODUCT_COLS.map((c) => d[c]), status, p.id);
  return { ok: true, status };
});
R('POST', '/api/seller/products/:id/toggle', 'seller', ({ seller, params }) => {
  const p = myProduct(params.id, seller);
  if (!['active', 'inactive'].includes(p.status)) bad('Only approved products can be switched on or off');
  run('UPDATE products SET status=? WHERE id=?', p.status === 'active' ? 'inactive' : 'active', p.id);
  return { ok: true };
});
R('POST', '/api/seller/inventory/adjust', 'seller', ({ seller, params, body }) => tx(() => {
  const p = myProduct(body.product_id, seller);
  const change = body.mode === 'set' ? Math.round(num(body.qty, 'Quantity')) - p.stock : Math.round(Number(body.qty));
  if (!Number.isFinite(change) || !change) bad('Enter a quantity that changes the stock');
  if (p.stock + change < 0) bad(`Cannot remove more than the ${p.stock} units in stock`);
  C.moveStock(p.id, change, body.reason || 'Manual adjustment');
  return { stock: p.stock + change };
}));
R('GET', '/api/seller/inventory/moves', 'seller', ({ seller, query }) => {
  let sql = 'SELECT m.*, p.name, p.sku FROM stock_moves m JOIN products p ON p.id=m.product_id WHERE p.seller_id=?'; const p = [seller.id];
  if (query.product_id) { sql += ' AND p.id=?'; p.push(Number(query.product_id)); }
  return q(sql + ' ORDER BY m.id DESC LIMIT 200', ...p);
});
R('POST', '/api/seller/upload', 'seller', ({ body }) => ({ url: '/uploads/' + saveImage(body.data) }));
// CNIC and cheque scans are private: only the owning seller and the admin can open them.
const docFile = (name) => { if (!/^[a-f0-9]{24}\.(png|jpg|webp|gif)$/.test(name)) bad('Not found', 404); return { __file: path.join(dataDir, 'private', name) }; };
R('GET', '/api/seller/docs/:name', 'seller', ({ seller, params }) => { if (!Object.keys(SELLER_DOCS).some((k) => seller[k] === params.name)) bad('Not found', 404); return docFile(params.name); });
R('GET', '/api/admin/docs/:name', 'admin', ({ params }) => docFile(params.name));

R('GET', '/api/seller/orders', 'seller', ({ seller, query }) => {
  let sql = ORDER_LIST + ' WHERE o.seller_id=?'; const p = [seller.id];
  if (query.status) { sql += ' AND o.status=?'; p.push(query.status); }
  if (query.q) { sql += ' AND (o.order_no LIKE ? OR o.tracking_no LIKE ? OR u.name LIKE ?)'; const l = `%${query.q}%`; p.push(l, l, l); }
  return { orders: q(sql + ' ORDER BY o.id DESC LIMIT 300', ...p), counts: statusCounts('WHERE seller_id=?', seller.id), couriers: Couriers.optionsFor(seller) };
});
R('GET', '/api/seller/orders/:id', 'seller', ({ seller, params }) => ({
  ...C.orderDetail('o.id=? AND o.seller_id=?', Number(params.id), seller.id), seller, couriers: Couriers.optionsFor(seller), shipment: Couriers.shipmentView(Number(params.id)),
}));
const sellerOrder = (id, seller) => q1('SELECT * FROM orders WHERE id=? AND seller_id=?', Number(id), seller.id) || bad('Order not found', 404);
// Packing an order. With an integrated courier the parcel is booked automatically and the tracking number comes from the courier;
// with a manual courier the seller may type one (or one is generated).
R('POST', '/api/seller/orders/:id/rts', 'seller', async ({ seller, params, body }) => {
  const o = sellerOrder(params.id, seller);
  if (o.status !== 'pending') bad(`Order is "${o.status.replace(/_/g, ' ')}" and cannot be packed`);
  const courier = q1('SELECT * FROM couriers WHERE id=? AND active=1', Number(body.courier_id)) || bad('Please choose a courier');
  if (Couriers.activeShipment(o.id)) bad('This order already has a courier booking');
  const booking = await Couriers.book(o, courier);             // null for a manual courier
  try {
    return tx(() => {
      const upd = C.setOrderStatus(o.id, 'ready_to_ship', { courier_id: courier.id, tracking_no: booking ? booking.tracking_no : body.tracking_no });
      if (booking) Couriers.saveShipment(o, courier, booking);
      return upd;
    });
  } catch (e) {                                                // the order changed while booking: do not leave a parcel booked at the courier
    if (booking) { Couriers.saveShipment(o, courier, booking); await Couriers.cancelForOrder(o.id).catch(() => {}); }
    throw e;
  }
});
R('POST', '/api/seller/orders/:id/sync', 'seller', async ({ seller, params }) => ({ shipment: await Couriers.syncOrder(sellerOrder(params.id, seller).id) }));
// Read-only: how each courier is connected for this seller (credentials are set up by the marketplace admin only).
R('GET', '/api/seller/courier-connections', 'seller', ({ seller }) => ({ fulfillment: seller.fulfillment, couriers: Couriers.optionsFor(seller) }));
R('POST', '/api/seller/orders/:id/handover', 'seller', ({ seller, params }) => C.setOrderStatus(sellerOrder(params.id, seller).id, 'shipped'));
// Sellers who deliver with their own logistics record the delivery result themselves.
const ownDelivery = (status) => ({ seller, params }) => {
  const o = sellerOrder(params.id, seller);
  if (o.fulfillment !== 'self') bad('This order is delivered by marketplace logistics; the marketplace records the delivery result');
  return C.setOrderStatus(o.id, status, { note: status === 'delivered' ? 'Delivered to customer by seller logistics' : 'Delivery failed (seller logistics)' });
};
R('POST', '/api/seller/orders/:id/delivered', 'seller', ownDelivery('delivered'));
R('POST', '/api/seller/orders/:id/failed', 'seller', ownDelivery('failed_delivery'));
R('POST', '/api/seller/orders/:id/cancel', 'seller', async ({ seller, params, body }) => {
  need(body, 'reason');
  const o = sellerOrder(params.id, seller), r = C.setOrderStatus(o.id, 'cancelled', { by: 'seller', reason: body.reason });
  await Couriers.cancelForOrder(o.id).catch(() => {});        // also cancel the booking at the courier, if there is one
  return r;
});
R('GET', '/api/seller/returns', 'seller', ({ seller }) =>
  q(`SELECT r.*, o.order_no, o.total, o.subtotal, o.discount, u.name customer_name, (SELECT GROUP_CONCAT(name, ', ') FROM order_items WHERE order_id=o.id) item_names
    FROM returns r JOIN orders o ON o.id=r.order_id JOIN users u ON u.id=o.customer_id WHERE o.seller_id=? ORDER BY r.id DESC`, seller.id));

R('GET', '/api/seller/finance', 'seller', ({ seller, query }) => {
  const id = seller.id;
  let sql = 'SELECT t.*, o.order_no FROM transactions t LEFT JOIN orders o ON o.id=t.order_id WHERE t.seller_id=?'; const p = [id];
  if (query.type) { sql += ' AND t.type=?'; p.push(query.type); }
  if (query.from) { sql += ' AND t.created_at>=?'; p.push(query.from); }
  if (query.to) { sql += ' AND t.created_at<=?'; p.push(query.to + 'T23:59:59'); }
  if (query.payout_id) { sql += ' AND t.payout_id=?'; p.push(Number(query.payout_id)); }
  const sum = (w) => q1(`SELECT COALESCE(ROUND(SUM(amount),2),0) v FROM transactions WHERE seller_id=? AND ${w}`, id).v;
  const docs = (kind, w) => q1(`SELECT COALESCE(SUM(amount),0) v FROM payouts WHERE seller_id=? AND kind=? AND ${w}`, id, kind).v;
  return {
    fulfillment: seller.fulfillment, commission_pct: seller.commission_pct,
    balance: sum("payout_id IS NULL AND channel='marketplace'"),
    pending_payout: docs('payout', "status='pending'"), paid_out: docs('payout', "status='paid'"),
    commission_uninvoiced: -sum("payout_id IS NULL AND channel='self'"),
    invoices_unpaid: docs('invoice', "status='pending'"), invoices_submitted: docs('invoice', "status='submitted'"), invoices_paid: docs('invoice', "status='paid'"),
    self_sales: q1("SELECT COALESCE(SUM(subtotal-discount),0) v FROM orders WHERE seller_id=? AND fulfillment='self' AND status='delivered'", id).v,
    in_transit: q1("SELECT COALESCE(SUM(subtotal-discount),0) v FROM orders WHERE seller_id=? AND status IN ('pending','ready_to_ship','shipped')", id).v,
    totals: { sales: sum("type='sale'"), commission: sum("type IN ('commission','commission_refund')"), fees: sum("type IN ('payment_fee','fee_refund')"),
      tax: sum("type IN ('fee_tax','fee_tax_refund')"), charges: sum("type IN ('delivery_charge','return_charge')"), refunds: sum("type='refund'"), adjustments: sum("type='adjustment'") },
    transactions: q(sql + ' ORDER BY t.id DESC LIMIT 500', ...p),
    // Weekly account statements (Monday to Sunday)
    statements: q(`SELECT date(created_at, '-6 days', 'weekday 1') week_start,
        ROUND(SUM(CASE WHEN type='sale' THEN amount ELSE 0 END),2) sales,
        ROUND(SUM(CASE WHEN type IN ('commission','commission_refund','payment_fee','fee_refund','fee_tax','fee_tax_refund','delivery_charge','return_charge') THEN amount ELSE 0 END),2) fees,
        ROUND(SUM(CASE WHEN type='refund' THEN amount ELSE 0 END),2) refunds,
        ROUND(SUM(CASE WHEN type='adjustment' THEN amount ELSE 0 END),2) adjustments,
        ROUND(SUM(amount),2) net, COUNT(DISTINCT order_id) orders, SUM(payout_id IS NULL) unpaid
      FROM transactions WHERE seller_id=? GROUP BY week_start ORDER BY week_start DESC`, id),
    payouts: q("SELECT * FROM payouts WHERE seller_id=? AND kind='payout' ORDER BY id DESC", id),
    invoices: q("SELECT p.*, (SELECT COUNT(DISTINCT order_id) FROM transactions WHERE payout_id=p.id) orders FROM payouts p WHERE seller_id=? AND kind='invoice' ORDER BY id DESC", id),
    bank: { bank_name: seller.bank_name, bank_title: seller.bank_title, bank_account: seller.bank_account },
  };
});
R('GET', '/api/seller/settlements/:id', 'seller', ({ seller, params }) => C.settlementDoc(Number(params.id), seller.id));
// Seller tells us they have paid a commission invoice; admin then confirms the money arrived.
R('POST', '/api/seller/invoices/:id/submit', 'seller', ({ seller, params, body }) => {
  need(body, 'reference');
  const r = run("UPDATE payouts SET status='submitted', seller_ref=?, submitted_at=? WHERE id=? AND seller_id=? AND kind='invoice' AND status='pending'", body.reference, now(), Number(params.id), seller.id);
  if (!r.changes) bad('This invoice is already paid or payment was already submitted');
  return { ok: true };
});
R('GET', '/api/seller/reviews', 'seller', ({ seller }) =>
  q(`SELECT r.*, p.name product, p.image, u.name customer FROM reviews r JOIN products p ON p.id=r.product_id JOIN users u ON u.id=r.customer_id
    WHERE p.seller_id=? ORDER BY r.id DESC`, seller.id));
R('POST', '/api/seller/reviews/:id/reply', 'seller', ({ seller, params, body }) => {
  need(body, 'reply');
  const r = run('UPDATE reviews SET reply=? WHERE id=? AND product_id IN (SELECT id FROM products WHERE seller_id=?)', body.reply, Number(params.id), seller.id);
  if (!r.changes) bad('Review not found', 404);
  return { ok: true };
});
R('GET', '/api/seller/vouchers', 'seller', ({ seller }) => q('SELECT * FROM vouchers WHERE seller_id=? ORDER BY id DESC', seller.id));
R('POST', '/api/seller/vouchers', 'seller', ({ seller, body }) => {
  need(body, 'code', 'type', 'value');
  const code = String(body.code).trim().toUpperCase();
  if (!/^[A-Z0-9]{3,20}$/.test(code)) bad('Code must be 3-20 letters or digits');
  if (!['percent', 'fixed'].includes(body.type)) bad('Choose a voucher type');
  const value = num(body.value, 'Value', 1);
  if (body.type === 'percent' && value > 90) bad('Percent discount cannot be more than 90');
  if (q1('SELECT 1 FROM vouchers WHERE code=?', code)) bad('This voucher code is already taken');
  run('INSERT INTO vouchers(seller_id,code,type,value,min_spend,usage_limit,ends_at,created_at) VALUES(?,?,?,?,?,?,?,?)',
    seller.id, code, body.type, value, Number(body.min_spend) || 0, Math.round(Number(body.usage_limit)) || 100, body.ends_at ? body.ends_at + 'T23:59:59.000Z' : null, now());
  return { ok: true };
});
R('POST', '/api/seller/vouchers/:id/toggle', 'seller', ({ seller, params }) => {
  run('UPDATE vouchers SET active=1-active WHERE id=? AND seller_id=?', Number(params.id), seller.id); return { ok: true };
});
R('PUT', '/api/seller/profile', 'seller', ({ seller, body }) => {
  const d = sellerDetails(body, seller.id);
  for (const k of Object.keys(SELLER_DOCS)) if (body[k]) d[k] = saveImage(body[k], 'private'); // only replaced when a new photo is sent
  d.holiday_mode = body.holiday_mode ? 1 : 0;
  if (seller.status === 'rejected') { d.status = 'pending'; d.reject_reason = null; }          // corrected application goes back for review
  const cols = Object.keys(d);
  run(`UPDATE sellers SET ${cols.map((c) => c + '=?').join(',')} WHERE id=?`, ...cols.map((c) => d[c]), seller.id);
  return { ok: true, status: d.status || seller.status };
});

/* ---------------- Admin ---------------- */
R('GET', '/api/admin/me', 'admin', ({ user }) => ({ name: user.name, email: user.email }));
R('GET', '/api/admin/dashboard', 'admin', () => {
  const since = (d) => new Date(Date.now() - d * 864e5).toISOString();
  const live = "status NOT IN ('cancelled','failed_delivery','returned')";
  const sum = (w) => q1(`SELECT COALESCE(ROUND(SUM(amount),2),0) v FROM transactions WHERE ${w}`).v;
  return {
    gmv: q1(`SELECT COALESCE(SUM(total),0) v, COUNT(*) n FROM orders WHERE ${live}`),
    gmv30: q1(`SELECT COALESCE(SUM(total),0) v, COUNT(*) n FROM orders WHERE ${live} AND created_at>=?`, since(30)),
    commission: -sum("type IN ('commission','commission_refund')"), fees: -sum("type IN ('payment_fee','fee_refund')"),
    owed: sum("payout_id IS NULL AND channel='marketplace'"),
    receivable: -sum("payout_id IS NULL AND channel='self'") + q1("SELECT COALESCE(SUM(amount),0) v FROM payouts WHERE kind='invoice' AND status<>'paid'").v,
    invoices_to_confirm: q1("SELECT COUNT(*) n FROM payouts WHERE kind='invoice' AND status='submitted'").n,
    counts: statusCounts(''),
    sellers: Object.fromEntries(q('SELECT status, COUNT(*) n FROM sellers GROUP BY status').map((r) => [r.status, r.n])),
    customers: q1("SELECT COUNT(*) n FROM users WHERE role='customer'").n,
    pending_products: q1("SELECT COUNT(*) n FROM products WHERE status='pending'").n,
    pending_returns: q1("SELECT COUNT(*) n FROM returns WHERE status='requested'").n,
    pending_payouts: q1("SELECT COUNT(*) n, COALESCE(SUM(amount),0) v FROM payouts WHERE kind='payout' AND status='pending'"),
    series: C.dailySeries(q(`SELECT substr(created_at,1,10) d, COUNT(*) orders, SUM(total) revenue FROM orders WHERE ${live} AND created_at>=? GROUP BY d`, since(14)), 14),
    top_sellers: q(`SELECT s.shop_name, COUNT(*) orders, SUM(o.total) revenue FROM orders o JOIN sellers s ON s.id=o.seller_id WHERE o.${live} GROUP BY s.id ORDER BY revenue DESC LIMIT 5`),
  };
});
R('GET', '/api/admin/sellers', 'admin', () =>
  q(`SELECT s.*, u.name owner, u.email,
    (SELECT COUNT(*) FROM products WHERE seller_id=s.id) products,
    (SELECT COUNT(*) FROM orders WHERE seller_id=s.id) orders,
    (SELECT COALESCE(SUM(total),0) FROM orders WHERE seller_id=s.id AND status='delivered') revenue,
    (SELECT COALESCE(ROUND(SUM(amount),2),0) FROM transactions WHERE seller_id=s.id AND payout_id IS NULL AND channel='marketplace') balance,
    (SELECT COALESCE(ROUND(-SUM(amount),2),0) FROM transactions WHERE seller_id=s.id AND payout_id IS NULL AND channel='self') commission_due
    FROM sellers s JOIN users u ON u.id=s.user_id ORDER BY s.id DESC`));
// Commercial terms per vendor: who delivers (decides payout vs invoice) and an optional vendor-wise commission rate.
R('POST', '/api/admin/sellers/:id/terms', 'admin', ({ params, body }) => {
  if (!['marketplace', 'self'].includes(body.fulfillment)) bad('Choose who delivers the orders');
  const blank = body.commission_pct === '' || body.commission_pct == null;
  const pct = blank ? null : num(body.commission_pct, 'Commission %');
  if (pct !== null && pct > 50) bad('Commission cannot be more than 50%');
  const r = run('UPDATE sellers SET fulfillment=?, commission_pct=? WHERE id=?', body.fulfillment, pct, Number(params.id));
  if (!r.changes) bad('Seller not found', 404);
  return { ok: true };
});
R('POST', '/api/admin/sellers/:id/status', 'admin', ({ params, body }) => {
  if (!['active', 'suspended', 'pending', 'rejected'].includes(body.status)) bad('Unknown status');
  if (body.status === 'rejected') need(body, 'reason');
  run('UPDATE sellers SET status=?, reject_reason=? WHERE id=?', body.status, body.status === 'rejected' ? body.reason : null, Number(params.id)); return { ok: true };
});
R('GET', '/api/admin/sellers/:id', 'admin', ({ params }) => {
  const s = q1(`SELECT s.*, u.name owner, u.email, c.name main_category,
      (SELECT COUNT(*) FROM products WHERE seller_id=s.id) products, (SELECT COUNT(*) FROM orders WHERE seller_id=s.id) orders,
      (SELECT COALESCE(SUM(total),0) FROM orders WHERE seller_id=s.id AND status='delivered') revenue
    FROM sellers s JOIN users u ON u.id=s.user_id LEFT JOIN categories c ON c.id=s.main_category_id WHERE s.id=?`, Number(params.id));
  return s || bad('Seller not found', 404);
});
// Adds the storefront ranking position and its score breakdown, so the admin can see why a product ranks where it does.
const rankInfo = (p) => { const r = Rank.find(p.id); p.ranking = r ? { rank: r.rank, of: Rank.catalog().length, score: r.score, factors: r.factors, views: r.views, sold: r.sold, sold30: r.sold30, sold7: r.sold7 } : null; return p; };
R('GET', '/api/admin/products/:id', 'admin', ({ params }) => rankInfo(q1(`SELECT p.*, s.shop_name, s.status seller_status, s.city seller_city, c.name category, COALESCE(s.commission_pct, c.commission_pct) commission_pct
  FROM products p JOIN sellers s ON s.id=p.seller_id JOIN categories c ON c.id=p.category_id WHERE p.id=?`, Number(params.id)) || bad('Product not found', 404)));
R('GET', '/api/admin/products', 'admin', ({ query }) => {
  let sql = 'SELECT p.*, s.shop_name, c.name category FROM products p JOIN sellers s ON s.id=p.seller_id JOIN categories c ON c.id=p.category_id WHERE 1=1'; const p = [];
  if (query.status) { sql += ' AND p.status=?'; p.push(query.status); }
  if (query.q) { sql += ' AND (p.name LIKE ? OR p.sku LIKE ? OR s.shop_name LIKE ?)'; const l = `%${query.q}%`; p.push(l, l, l); }
  return { products: q(sql + ' ORDER BY p.id DESC LIMIT 300', ...p), counts: Object.fromEntries(q('SELECT status, COUNT(*) n FROM products GROUP BY status').map((r) => [r.status, r.n])) };
});
R('POST', '/api/admin/products/:id/review', 'admin', ({ params, body }) => {
  if (!body.approve) need(body, 'reason');
  const r = run('UPDATE products SET status=?, reject_reason=? WHERE id=?', body.approve ? 'active' : 'rejected', body.approve ? null : body.reason, Number(params.id));
  if (!r.changes) bad('Product not found', 404);
  return { ok: true };
});
R('GET', '/api/admin/orders', 'admin', ({ query }) => {
  let sql = ORDER_LIST + ' WHERE 1=1'; const p = [];
  if (query.status) { sql += ' AND o.status=?'; p.push(query.status); }
  if (query.q) { sql += ' AND (o.order_no LIKE ? OR o.tracking_no LIKE ? OR u.name LIKE ? OR s.shop_name LIKE ?)'; const l = `%${query.q}%`; p.push(l, l, l, l); }
  return { orders: q(sql + ' ORDER BY o.id DESC LIMIT 300', ...p), counts: statusCounts('') };
});
R('GET', '/api/admin/orders/:id', 'admin', ({ params }) => ({ ...C.orderDetail('o.id=?', Number(params.id)), shipment: Couriers.shipmentView(Number(params.id)) }));
R('POST', '/api/admin/orders/:id/status', 'admin', async ({ params, body }) => {
  if (!['shipped', 'delivered', 'failed_delivery', 'cancelled'].includes(body.status)) bad('Unknown status');
  const r = C.setOrderStatus(Number(params.id), body.status, { by: 'admin', reason: body.reason, note: body.note });
  if (body.status === 'cancelled') await Couriers.cancelForOrder(Number(params.id)).catch(() => {});
  return r;
});
R('POST', '/api/admin/orders/:id/sync', 'admin', async ({ params }) => ({ shipment: await Couriers.syncOrder(Number(params.id)) }));
R('GET', '/api/admin/returns', 'admin', () =>
  q(`SELECT r.*, o.order_no, o.total, o.delivered_at, s.shop_name, u.name customer_name, (SELECT GROUP_CONCAT(name, ', ') FROM order_items WHERE order_id=o.id) item_names
    FROM returns r JOIN orders o ON o.id=r.order_id JOIN sellers s ON s.id=o.seller_id JOIN users u ON u.id=o.customer_id ORDER BY r.status='requested' DESC, r.id DESC`));
R('POST', '/api/admin/returns/:id/decide', 'admin', ({ params, body }) => tx(() => {
  const r = q1('SELECT * FROM returns WHERE id=?', Number(params.id));
  if (!r || r.status !== 'requested') bad('This return has already been decided');
  if (body.approve) C.setOrderStatus(r.order_id, 'returned');
  else C.addEvent(r.order_id, 'return_rejected', 'Return request rejected' + (body.note ? ': ' + body.note : ''));
  run('UPDATE returns SET status=?, admin_note=?, decided_at=? WHERE id=?', body.approve ? 'refunded' : 'rejected', body.note || '', now(), r.id);
  return { ok: true };
}));
R('GET', '/api/admin/categories', 'admin', () => q('SELECT c.*, (SELECT COUNT(*) FROM products WHERE category_id=c.id) products FROM categories c ORDER BY name'));
const catBody = (b) => { need(b, 'name'); const pct = num(b.commission_pct, 'Commission %'); if (pct > 50) bad('Commission cannot be more than 50%'); return [b.name.trim(), pct, b.icon || '📦']; };
R('POST', '/api/admin/categories', 'admin', ({ body }) => {
  const d = catBody(body); if (q1('SELECT 1 FROM categories WHERE name=?', d[0])) bad('Category already exists');
  return run('INSERT INTO categories(name,commission_pct,icon) VALUES(?,?,?)', ...d);
});
R('PUT', '/api/admin/categories/:id', 'admin', ({ params, body }) => { run('UPDATE categories SET name=?,commission_pct=?,icon=? WHERE id=?', ...catBody(body), Number(params.id)); return { ok: true }; });
/* ---- Couriers and courier integrations: admin only. Sellers can never see or change courier credentials. ---- */
R('GET', '/api/admin/couriers', 'admin', () => Couriers.adminList());
R('GET', '/api/admin/couriers/:id', 'admin', ({ params }) => Couriers.adminDetail(params.id));
R('POST', '/api/admin/couriers', 'admin', ({ body }) => {
  need(body, 'name', 'code');
  const code = String(body.code).trim().toUpperCase();
  if (!/^[A-Z0-9]{2,8}$/.test(code)) bad('Tracking prefix must be 2-8 letters or digits');
  if (q1('SELECT 1 FROM couriers WHERE upper(code)=?', code)) bad('A courier with this code already exists');
  return run('INSERT INTO couriers(name,code) VALUES(?,?)', body.name.trim(), code);
});
R('POST', '/api/admin/couriers/:id/toggle', 'admin', ({ params }) => { run('UPDATE couriers SET active=1-active WHERE id=?', Number(params.id)); return { ok: true }; });
R('PUT', '/api/admin/couriers/:id/integration', 'admin', ({ params, body }) => Couriers.saveIntegration(params.id, body));
R('POST', '/api/admin/couriers/:id/connect', 'admin', async ({ params, body }) => Couriers.connectPreset(params.id, body.preset, body.values || {}, !!body.force));
R('POST', '/api/admin/couriers/:id/test', 'admin', async ({ params }) => Couriers.testConnection(params.id));
R('POST', '/api/admin/couriers/:id/preview', 'admin', async ({ params, body }) => Couriers.previewBooking(params.id, body.order_id));
R('POST', '/api/admin/couriers/:id/webhook-secret', 'admin', ({ params, body }) => Couriers.webhookSecret(params.id, !!body.regenerate));
R('POST', '/api/admin/courier-sync', 'admin', async () => Couriers.syncAll({ force: true }));
// A vendor who delivers with their own logistics can also have their own courier account connected, by the admin.
R('GET', '/api/admin/vendor-couriers', 'admin', () => Couriers.vendorList());
R('POST', '/api/admin/vendor-couriers', 'admin', ({ body }) => Couriers.saveVendorAccount(body));
R('POST', '/api/admin/vendor-couriers/:id/test', 'admin', async ({ params }) => Couriers.testVendorAccount(params.id));
R('POST', '/api/admin/vendor-couriers/:id/toggle', 'admin', ({ params }) => Couriers.toggleVendorAccount(params.id));
R('POST', '/api/admin/vendor-couriers/:id/remove', 'admin', ({ params }) => Couriers.removeVendorAccount(params.id));
// Status pushes from a courier. Needs the courier's webhook secret (?secret=... or X-Webhook-Secret header).
R('POST', '/api/courier-webhook/:code', null, ({ params, query, headers, body }) => Couriers.handleWebhook(params.code, query.secret || headers['x-webhook-secret'], body));
R('GET', '/api/admin/finance', 'admin', () => {
  const sum = (w) => q1(`SELECT COALESCE(ROUND(SUM(amount),2),0) v FROM transactions WHERE ${w}`).v;
  return {
    commission: -sum("type IN ('commission','commission_refund')"), fees: -sum("type IN ('payment_fee','fee_refund')"),
    sales: sum("type='sale'"), refunds: -sum("type='refund'"), owed: sum("payout_id IS NULL AND channel='marketplace'"),
    uninvoiced: -sum("payout_id IS NULL AND channel='self'"),
    paid: q1("SELECT COALESCE(SUM(amount),0) v FROM payouts WHERE kind='payout' AND status='paid'").v,
    invoices_open: q1("SELECT COALESCE(SUM(amount),0) v FROM payouts WHERE kind='invoice' AND status<>'paid'").v,
    invoices_received: q1("SELECT COALESCE(SUM(amount),0) v FROM payouts WHERE kind='invoice' AND status='paid'").v,
    // Unsettled delivered orders, split by who delivered them.
    balances: q(`SELECT s.id, s.shop_name, s.bank_name, s.bank_account, t.channel, ROUND(SUM(t.amount),2) balance, COUNT(DISTINCT t.order_id) orders
      FROM transactions t JOIN sellers s ON s.id=t.seller_id WHERE t.payout_id IS NULL GROUP BY s.id, t.channel ORDER BY ABS(SUM(t.amount)) DESC`),
    payouts: q(`SELECT p.*, s.shop_name, s.bank_name, s.bank_title, s.bank_account, (SELECT COUNT(DISTINCT order_id) FROM transactions WHERE payout_id=p.id) orders
      FROM payouts p JOIN sellers s ON s.id=p.seller_id ORDER BY p.status='paid', p.id DESC`),
    transactions: q('SELECT t.*, s.shop_name, o.order_no FROM transactions t JOIN sellers s ON s.id=t.seller_id LEFT JOIN orders o ON o.id=t.order_id ORDER BY t.id DESC LIMIT 200'),
  };
});
// One click: kind 'payout' (our logistics, we pay sellers) or 'invoice' (seller logistics, sellers pay our commission).
R('POST', '/api/admin/payouts/generate', 'admin', ({ body }) => {
  if (!['payout', 'invoice'].includes(body.kind)) bad('Choose payout or invoice');
  return { created: C.generateSettlements(body.kind, null, body.seller_id ? Number(body.seller_id) : null).length };
});
R('GET', '/api/admin/settlements/:id', 'admin', ({ params }) => C.settlementDoc(Number(params.id)));
R('POST', '/api/admin/payouts/:id/pay', 'admin', ({ params, body }) => {
  need(body, 'reference');
  const r = run("UPDATE payouts SET status='paid', reference=?, paid_at=? WHERE id=? AND status IN ('pending','submitted')", body.reference, now(), Number(params.id));
  if (!r.changes) bad('This document is already settled or does not exist');
  // Money moved through a bank / cash account: a payout goes out, a commission invoice payment comes in.
  const p = q1('SELECT * FROM payouts WHERE id=?', Number(params.id)), acc = Number(body.account_id) || Fin.defaultAccount();
  run('UPDATE payouts SET account_id=? WHERE id=?', acc, p.id);
  Fin.cash(acc, p.kind === 'invoice' ? p.amount : -p.amount, p.kind === 'invoice' ? 'invoice_receipt' : 'vendor_payout', 'payout', p.id, `${p.doc_no} ${body.reference}`);
  return { ok: true };
});
R('POST', '/api/admin/adjustments', 'admin', ({ body }) => {
  need(body, 'seller_id', 'amount', 'note');
  const amt = Number(body.amount); if (!Number.isFinite(amt) || !amt) bad('Amount must be a non-zero number');
  const s = q1('SELECT fulfillment FROM sellers WHERE id=?', Number(body.seller_id)); if (!s) bad('Seller not found');
  run("INSERT INTO transactions(seller_id,type,amount,note,channel,created_at) VALUES(?,'adjustment',?,?,?,?)", Number(body.seller_id), r2(amt), body.note, s.fulfillment, now());
  return { ok: true };
});
R('GET', '/api/admin/customers', 'admin', () =>
  q(`SELECT u.id,u.name,u.email,u.phone,u.created_at, (SELECT COUNT(*) FROM orders WHERE customer_id=u.id) orders,
    (SELECT COALESCE(SUM(total),0) FROM orders WHERE customer_id=u.id AND status='delivered') spent FROM users u WHERE role='customer' ORDER BY u.id DESC`));
const NUM_KEYS = ['shipping_fee', 'free_shipping_over', 'payment_fee_pct', 'sla_hours', 'return_days', 'auto_approve_products', 'fee_tax_pct'];
const CHOICES = { delivery_charge_bearer: ['marketplace', 'vendor'], return_charge_bearer: ['marketplace', 'vendor'], payout_requires_courier: ['0', '1'] };
const SETTING_KEYS = [...NUM_KEYS, ...Object.keys(CHOICES)];
R('GET', '/api/admin/settings', 'admin', () => ({ site_name: setting('site_name'), ...Object.fromEntries(SETTING_KEYS.map((k) => [k, setting(k)])) }));
R('PUT', '/api/admin/settings', 'admin', ({ body }) => {
  if (body.fee_tax_pct !== undefined && Number(body.fee_tax_pct) > 50) bad('Tax cannot be more than 50%');
  for (const k of SETTING_KEYS) if (body[k] !== undefined) {
    if (CHOICES[k] && !CHOICES[k].includes(String(body[k]))) bad(`Unknown value for ${k.replace(/_/g, ' ')}`);
    if (NUM_KEYS.includes(k)) num(body[k], k.replace(/_/g, ' '));
    run('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', k, String(body[k]).trim());
  }
  if (body.site_name !== undefined) Cms.saveContent({ site_name: body.site_name });
  return { ok: true };
});

/* ---------------- Sidebar counters ---------------- */
R('GET', '/api/seller/badges', 'seller', ({ seller }) => {
  const id = seller.id, n = (sql) => q1(sql, id).n;
  return {
    orders: n("SELECT COUNT(*) n FROM orders WHERE seller_id=? AND status='pending'"),
    products: n("SELECT COUNT(*) n FROM products WHERE seller_id=? AND status='rejected'"),
    stock: n("SELECT COUNT(*) n FROM products WHERE seller_id=? AND status='active' AND stock<=low_stock_at"),
    returns: n("SELECT COUNT(*) n FROM returns r JOIN orders o ON o.id=r.order_id WHERE o.seller_id=? AND r.status='requested'"),
    finance: n("SELECT COUNT(*) n FROM payouts WHERE seller_id=? AND kind='invoice' AND status='pending'"),
  };
});
R('GET', '/api/admin/badges', 'admin', () => {
  const n = (sql) => q1(sql).n;
  return {
    sellers: n("SELECT COUNT(*) n FROM sellers WHERE status='pending'"),
    products: n("SELECT COUNT(*) n FROM products WHERE status='pending'"),
    returns: n("SELECT COUNT(*) n FROM returns WHERE status='requested'"),
    orders: n("SELECT COUNT(*) n FROM orders WHERE fulfillment='marketplace' AND status IN ('ready_to_ship','shipped')"),
    finance: n("SELECT COUNT(*) n FROM payouts WHERE (kind='payout' AND status='pending') OR (kind='invoice' AND status='submitted')"),
  };
});
// Storefront asks this on every page load. Unlike /api/me it answers 200 for guests, so the browser console stays clean.
R('GET', '/api/session', null, ({ cookies }) => {
  const t = cookies.sid_customer;
  const user = t && q1("SELECT u.id,u.name,u.email,u.phone FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=? AND u.role='customer' AND s.created_at > ?", t, new Date(Date.now() - 30 * 864e5).toISOString());
  return { user: user || null };
});

// Finance, expenses, reports and storefront content (CMS) routes live in their own file.
require('./routes-extra')({ R, need, num, saveImage, productBody, PRODUCT_COLS, Rank, ORDER_LIST });
require('./routes-bulk')({ R, Rank });          // CSV exports, bulk product import, seller backup

module.exports = { routes };
