// Demo data so every screen has something to show. Runs once, when the database is empty.
// Demo logins (also shown on each login page): password is the role name + "123".
const { q, q1, run, now } = require('./db');
const C = require('./core');

module.exports = function seed() {
  let s = 42; const rnd = () => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648; // repeatable
  const pick = (a) => a[Math.floor(rnd() * a.length)];
  const ago = (days, hours = 0) => new Date(Date.now() - days * 864e5 + hours * 3600e3).toISOString();

  const demo = process.env.MP_DEMO !== '0'; // MP_DEMO=0 gives a clean install: settings, categories, couriers and one admin only
  for (const [k, v] of Object.entries({ demo_mode: demo ? 1 : 0, site_name: process.env.SITE_NAME || 'Apna Bazaar', shipping_fee: 200, free_shipping_over: 5000, payment_fee_pct: 1.25, sla_hours: 48, return_days: 7, auto_approve_products: 0 }))
    run('INSERT INTO settings(key,value) VALUES(?,?)', k, String(v));
  const cats = {};
  for (const [n, pct, icon] of [['Mobiles & Accessories', 5, '📱'], ['Fashion', 12, '👕'], ['Home & Kitchen', 10, '🍳'], ['Beauty & Health', 9, '💄'], ['Groceries', 4, '🛒'], ['Electronics', 6, '🎧'], ['Sports & Outdoor', 8, '🏏'], ['Toys & Baby', 9, '🧸']])
    cats[n] = run('INSERT INTO categories(name,commission_pct,icon) VALUES(?,?,?)', n, pct, icon).id;
  for (const [n, c] of [['TCS', 'TCS'], ['Leopards Courier', 'LCS'], ['M&P', 'MNP'], ['PostEx', 'PEX'], ['Self Delivery', 'SLF']]) run('INSERT INTO couriers(name,code) VALUES(?,?)', n, c);
  require('./finance').ensureDefaults();      // example courier rates, bank/cash accounts and expense categories, before any order is delivered

  const user = (role, name, email, phone, pw) => run('INSERT INTO users(role,name,email,phone,pass_hash,created_at) VALUES(?,?,?,?,?,?)', role, name, email, phone, C.hashPw(pw || role + '123'), ago(40)).id;
  if (!demo) {
    // Real deployment: admin login comes from ADMIN_EMAIL / ADMIN_PASSWORD. Without a password one is generated and printed once.
    const email = (process.env.ADMIN_EMAIL || 'admin@example.com').trim().toLowerCase(), pw = process.env.ADMIN_PASSWORD || require('node:crypto').randomBytes(9).toString('base64url');
    user('admin', 'Marketplace Admin', email, '', pw);
    if (!process.env.ADMIN_PASSWORD) console.log(`\n  ADMIN LOGIN CREATED\n    email:    ${email}\n    password: ${pw}\n  Write this down now and change it in Admin > Settings.\n`);
    return;
  }
  user('admin', 'Marketplace Admin', (process.env.ADMIN_EMAIL || 'admin@demo.pk').trim().toLowerCase(), '0300-0000000', process.env.ADMIN_PASSWORD);
  const seller = (name, email, shop, city, status, bank) => run(`INSERT INTO sellers(user_id,shop_name,status,phone,city,warehouse_address,return_address,cnic,bank_name,bank_title,bank_account,created_at)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`, user('seller', name, email, '0321-1234567'), shop, status, '0321-1234567', city, `Plot 12, Industrial Area, ${city}`, `Plot 12, Industrial Area, ${city}`, '35202-0000000-1', bank, name, 'PK00DEMO0000000000000000', ago(40)).id;
  const s1 = seller('Ali Raza', 'seller@demo.pk', 'Raza Traders', 'Lahore', 'active', 'Meezan Bank');
  const s2 = seller('Sana Khan', 'seller2@demo.pk', 'Sana Lifestyle', 'Karachi', 'active', 'HBL');
  run("UPDATE sellers SET fulfillment='self', commission_pct=8 WHERE id=?", s2); // delivers with own riders, flat 8% vendor rate, pays us by invoice
  seller('Bilal Ahmed', 'seller3@demo.pk', 'Bilal Gadgets', 'Islamabad', 'pending', 'UBL');
  run("UPDATE sellers SET seller_type='individual', legal_name=bank_title, main_category_id=CASE id WHEN ? THEN ? WHEN ? THEN ? ELSE ? END", s1, cats['Mobiles & Accessories'], s2, cats.Fashion, cats.Electronics);
  const customers = [user('customer', 'Ayesha Malik', 'customer@demo.pk', '0333-1112223'), user('customer', 'Hamza Tariq', 'hamza@demo.pk', '0345-5556667'), user('customer', 'Fatima Noor', 'fatima@demo.pk', '0312-9998887')];
  const addr = [['House 21, Street 4, DHA Phase 5', 'Lahore'], ['Flat 8, Block C, Gulshan-e-Iqbal', 'Karachi'], ['House 77, G-11/2', 'Islamabad']];

  const prod = (sid, cat, name, sku, price, sale, stock, status = 'active', brand = '') => {
    const id = run(`INSERT INTO products(seller_id,category_id,name,description,brand,sku,price,sale_price,stock,low_stock_at,image,status,created_at) VALUES(?,?,?,?,?,?,?,?,0,5,'',?,?)`,
      sid, cats[cat], name, `${name}. Genuine product with 7-day easy return. Fast delivery all over Pakistan.`, brand, sku, price, sale, status, ago(35)).id;
    if (stock) C.moveStock(id, stock, 'Opening stock', '', ago(35));
    return id;
  };
  const sellable = [
    prod(s1, 'Mobiles & Accessories', 'Fast Charging Cable Type-C 1.5m', 'RT-CBL-001', 650, 499, 140, 'active', 'VoltX'),
    prod(s1, 'Mobiles & Accessories', 'Wireless Earbuds Pro', 'RT-EAR-002', 4500, 3799, 80, 'active', 'SoundMax'),
    prod(s1, 'Electronics', 'Bluetooth Speaker Mini', 'RT-SPK-003', 3200, null, 60, 'active', 'SoundMax'),
    prod(s1, 'Electronics', '20000mAh Power Bank', 'RT-PWB-004', 5200, 4599, 70, 'active', 'VoltX'),
    prod(s1, 'Sports & Outdoor', 'Tape Ball Cricket Bat', 'RT-BAT-005', 2400, 1999, 50, 'active', 'Striker'),
    prod(s2, 'Fashion', 'Men Cotton Kurta - White', 'SL-KRT-001', 2800, 2299, 90, 'active', 'Sana'),
    prod(s2, 'Fashion', 'Ladies Lawn Suit 3-Piece', 'SL-LWN-002', 5500, 4499, 75, 'active', 'Sana'),
    prod(s2, 'Home & Kitchen', 'Non-Stick Frying Pan 26cm', 'SL-PAN-003', 2100, null, 65, 'active', 'ChefPro'),
    prod(s2, 'Beauty & Health', 'Vitamin C Face Serum 30ml', 'SL-SRM-004', 1500, 1199, 120, 'active', 'GlowUp'),
    prod(s2, 'Toys & Baby', 'Building Blocks Set 120 pcs', 'SL-BLK-005', 1900, 1599, 55, 'active', 'PlayTime'),
  ];
  prod(s1, 'Mobiles & Accessories', 'Tempered Glass Screen Protector', 'RT-GLS-006', 400, null, 3, 'active', 'VoltX');
  prod(s1, 'Electronics', 'Smart LED Bulb 12W', 'RT-BLB-007', 950, null, 0, 'active', 'VoltX');
  prod(s1, 'Electronics', 'USB Desk Fan', 'RT-FAN-008', 1800, 1499, 40, 'pending', 'VoltX');
  prod(s2, 'Groceries', 'Organic Honey 500g', 'SL-HNY-006', 1400, null, 4, 'active', 'PureFarm');
  prod(s2, 'Home & Kitchen', 'Electric Kettle 1.8L', 'SL-KTL-007', 3600, 2999, 30, 'pending', 'ChefPro');
  run("INSERT INTO vouchers(seller_id,code,type,value,min_spend,usage_limit,ends_at,created_at) VALUES(?,?,?,?,?,?,?,?)", s1, 'RAZA10', 'percent', 10, 1000, 200, ago(-30), ago(20));
  run("INSERT INTO vouchers(seller_id,code,type,value,min_spend,usage_limit,ends_at,created_at) VALUES(?,?,?,?,?,?,?,?)", s2, 'SANA300', 'fixed', 300, 3000, 100, ago(-30), ago(20));

  const couriers = q('SELECT id FROM couriers').map((c) => c.id);
  const comments = ['Bohat acha product hai, recommended!', 'Good quality, fast delivery.', 'Value for money.', 'Packing zabardast thi, shukriya.', 'Theek hai, price ke hisaab se acha.'];
  const make = (daysAgo) => {
    const ci = Math.floor(rnd() * customers.length), items = [{ product_id: pick(sellable), qty: 1 + Math.floor(rnd() * 2) }];
    if (rnd() > 0.6) { const other = pick(sellable); if (other !== items[0].product_id) items.push({ product_id: other, qty: 1 }); }
    const name = q1('SELECT name FROM users WHERE id=?', customers[ci]).name;
    const ids = C.placeOrder(customers[ci], { items, name, phone: '0333-1112223', address: addr[ci][0], city: addr[ci][1] }, ago(daysAgo));
    for (const id of ids) {
      const roll = rnd(), step = (st, d, o = {}) => C.setOrderStatus(id, st, { at: ago(d), ...o });
      if (daysAgo < 1) continue;                                     // fresh orders stay pending
      if (roll > 0.93) { step('cancelled', daysAgo - 0.3, { by: pick(['customer', 'seller']), reason: pick(['Changed my mind', 'Out of stock', 'Ordered by mistake']) }); continue; }
      step('ready_to_ship', daysAgo - 0.6, { courier_id: pick(couriers) });
      if (daysAgo < 2) continue;
      step('shipped', daysAgo - 1.2);
      if (daysAgo < 4) continue;
      if (roll < 0.06) { step('failed_delivery', daysAgo - 3.5); continue; }
      step('delivered', daysAgo - 3.2);
      if (rnd() > 0.45) for (const it of q('SELECT product_id FROM order_items WHERE order_id=?', id))
        run('INSERT INTO reviews(product_id,customer_id,order_id,rating,comment,created_at) VALUES(?,?,?,?,?,?)', it.product_id, customers[ci], id, pick([5, 5, 4, 4, 3]), pick(comments), ago(Math.max(0, daysAgo - 4)));
    }
    return ids;
  };
  for (let d = 30; d >= 13; d -= 0.75) make(d);                       // older orders, fully settled...
  for (const id of [...C.generateSettlements('payout', ago(9)), ...C.generateSettlements('invoice', ago(9))]) run("UPDATE payouts SET status='paid', reference=?, paid_at=? WHERE id=?", 'IBFT-' + (100000 + id), ago(8), id);
  for (let d = 12; d >= 0.1; d -= 0.45) make(d);                      // ...recent orders, still in the pipeline

  // Real-looking catalogue: more shops, ~130 products with photos, and a month of order history on top of the demo orders above.
  try { console.log('Sample catalogue:', require('./samples').load()); } catch (e) { console.warn('Sample catalogue skipped:', e.message); }

  try { require('./couriers').setupDemo(); } catch (e) { console.warn('Courier demo setup skipped:', e.message); }   // TCS on the sandbox courier + one vendor-owned account

  // One open return request and one completed return, so the returns screens have data.
  const delivered = q("SELECT id FROM orders WHERE status='delivered' AND delivered_at > ? ORDER BY id DESC LIMIT 2", ago(6));
  if (delivered[0]) { run("INSERT INTO returns(order_id,reason,created_at) VALUES(?,?,?)", delivered[0].id, 'Size is too small', ago(0.5)); C.addEvent(delivered[0].id, 'return_requested', 'Customer requested a return: Size is too small', ago(0.5)); }
  if (delivered[1]) { run("INSERT INTO returns(order_id,reason,status,created_at,decided_at) VALUES(?,?,'refunded',?,?)", delivered[1].id, 'Item arrived damaged', ago(2), ago(1)); C.setOrderStatus(delivered[1].id, 'returned', { at: ago(1) }); }
  const rv = q1('SELECT id FROM reviews ORDER BY id LIMIT 1'); if (rv) run('UPDATE reviews SET reply=? WHERE id=?', 'Shukriya! Dobara zaroor tashreef laiye.', rv.id);
};
