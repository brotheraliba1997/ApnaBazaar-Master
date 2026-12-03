// Loads the bundled sample catalogue from samples/: six shops, ~130 products with real photos, extra customers and a month of order history.
// Use it to see the marketplace full of life. Safe to run again: shops, products and photos that already exist are skipped,
// and order history is only created for products that were newly added.
//   node server/samples.js            (run it while the server is stopped, or at least idle)
// The photos are placeholder test images (see samples/catalog.json). Replace them with each seller's own photos before a real launch.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { q, q1, run, tx, now, dataDir } = require('./db');
const C = require('./core');

const SAMPLES = path.join(__dirname, '..', 'samples');
const SHOPS = {
  gadget: { name: 'Gadget Galaxy', owner: 'Hassan Qureshi', email: 'seller4@demo.pk', phone: '0300-4411223', city: 'Lahore', main: 'Electronics', bank: 'Bank Alfalah', fulfillment: 'marketplace' },
  raza: { name: 'Raza Traders', owner: 'Ali Raza', email: 'seller@demo.pk', phone: '0321-1234567', city: 'Lahore', main: 'Mobiles & Accessories', bank: 'Meezan Bank', fulfillment: 'marketplace' },
  sana: { name: 'Sana Lifestyle', owner: 'Sana Khan', email: 'seller2@demo.pk', phone: '0321-1234567', city: 'Karachi', main: 'Fashion', bank: 'HBL', fulfillment: 'self' },
  urban: { name: 'Urban Wear', owner: 'Faisal Mehmood', email: 'seller5@demo.pk', phone: '0333-5522114', city: 'Lahore', main: 'Fashion', bank: 'UBL', fulfillment: 'marketplace' },
  nest: { name: 'Home Nest', owner: 'Maryam Siddiqui', email: 'seller6@demo.pk', phone: '0345-7788991', city: 'Islamabad', main: 'Home & Kitchen', bank: 'Faysal Bank', fulfillment: 'self' },
  basket: { name: 'Fresh Basket', owner: 'Imran Sheikh', email: 'seller7@demo.pk', phone: '0312-6600178', city: 'Karachi', main: 'Groceries', bank: 'MCB Bank', fulfillment: 'marketplace' },
};
const PEOPLE = [['Usman Ali', 'Lahore'], ['Zainab Shah', 'Karachi'], ['Bilal Hussain', 'Islamabad'], ['Hira Khan', 'Rawalpindi'], ['Ahmed Raza', 'Faisalabad'], ['Maham Tariq', 'Multan']];
const STREETS = { Lahore: 'House 21, Street 4, DHA Phase 5', Karachi: 'Flat 8, Block C, Gulshan-e-Iqbal', Islamabad: 'House 77, G-11/2', Rawalpindi: 'House 12, Satellite Town', Faisalabad: 'Street 9, Peoples Colony', Multan: 'House 5, Cantt Area' };
const REVIEWS = {
  5: ['Excellent quality, exactly as shown in the photos.', 'Very happy with this purchase. Fast delivery too.', 'Perfect! The packaging was great.', 'Great value for money. Highly recommended.', 'Better than I expected.'],
  4: ['Good product and the delivery was quick.', 'Nice quality for the price.', 'Works well. Would buy again.'],
  3: ['Okay for the price, nothing special.', 'Average quality but acceptable.'], 2: ['Not as good as it looked in the photos.'],
};

let seed = 7; const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;   // repeatable, so every install gets the same history
const pick = (a) => a[Math.floor(rnd() * a.length)];
const ago = (days) => new Date(Date.now() - days * 864e5).toISOString();

function ensureSeller(spec) {
  const found = q1('SELECT id FROM sellers WHERE lower(shop_name)=lower(?)', spec.name);
  if (found) return found.id;
  const user = q1("SELECT id FROM users WHERE email=? AND role='seller'", spec.email);
  const uid = user ? user.id : run('INSERT INTO users(role,name,email,phone,pass_hash,created_at) VALUES(?,?,?,?,?,?)', 'seller', spec.owner, spec.email, spec.phone, C.hashPw('seller123'), ago(45)).id;
  const main = q1('SELECT id FROM categories WHERE name=?', spec.main), addr = `Shop 12, Main Market, ${spec.city}`;
  return run(`INSERT INTO sellers(user_id,shop_name,status,phone,city,warehouse_address,return_address,cnic,seller_type,legal_name,main_category_id,bank_name,bank_title,bank_account,fulfillment,created_at)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, uid, spec.name, 'active', spec.phone, spec.city, addr, addr, '35202-1234567-1', 'individual', spec.owner, main && main.id, spec.bank, spec.owner, 'PK00DEMO0000000000000000', spec.fulfillment, ago(45)).id;
}
function ensureCustomers() {
  for (const [name, city] of PEOPLE) {
    const email = name.toLowerCase().replace(' ', '.') + '@demo.pk';
    if (!q1("SELECT 1 FROM users WHERE email=? AND role='customer'", email)) run('INSERT INTO users(role,name,email,phone,pass_hash,created_at) VALUES(?,?,?,?,?,?)', 'customer', name, email, '03' + String(10 + Math.floor(rnd() * 80)) + '-' + String(1000000 + Math.floor(rnd() * 8999999)), C.hashPw('customer123'), ago(30));
  }
  const cities = PEOPLE.map((p) => p[1]);
  return q("SELECT id,name,phone FROM users WHERE role='customer' ORDER BY id").map((u, i) => { const city = cities[i % cities.length]; return { ...u, phone: u.phone || '0300-1234567', city, address: STREETS[city] }; });
}
// Copies a bundled photo into the uploads folder under a content-hash name, and returns its public URL.
function photo(file) {
  const src = path.join(SAMPLES, 'img', file); if (!fs.existsSync(src)) return null;
  const buf = fs.readFileSync(src), name = crypto.createHash('sha1').update(buf).digest('hex').slice(0, 24) + path.extname(file).toLowerCase();
  fs.mkdirSync(path.join(dataDir, 'uploads'), { recursive: true });
  const dst = path.join(dataDir, 'uploads', name); if (!fs.existsSync(dst)) fs.writeFileSync(dst, buf);
  return '/uploads/' + name;
}

// A month of back-dated orders: a few products sell a lot, most sell a little. Statuses follow the real order flow.
function history(productIds, customers) {
  const couriers = q('SELECT id FROM couriers WHERE active=1').map((c) => c.id);
  if (!couriers.length || !customers.length || !productIds.length) return 0;
  const order = productIds.map((id) => [rnd(), id]).sort((a, b) => a[0] - b[0]).map((x) => x[1]);
  const weight = order.map((_, i) => 1 / Math.pow(i + 1, 0.85)), total = weight.reduce((a, b) => a + b, 0);
  const popular = () => { let r = rnd() * total; for (let i = 0; i < order.length; i++) { r -= weight[i]; if (r <= 0) return order[i]; } return order[order.length - 1]; };
  let made = 0;
  for (let k = 0, n = Math.round(productIds.length * 1.4); k < n; k++) {
    const d = 0.3 + rnd() * 27.7, cu = pick(customers), items = [], want = rnd() < 0.65 ? 1 : rnd() < 0.75 ? 2 : 3;
    while (items.length < want) { const id = popular(); if (!items.some((i) => i.product_id === id)) items.push({ product_id: id, qty: rnd() < 0.8 ? 1 : 2 }); }
    let ids; try { ids = C.placeOrder(cu.id, { items, name: cu.name, phone: cu.phone, address: cu.address, city: cu.city }, ago(d)); } catch { continue; }
    for (const id of ids) {
      made++;
      try {
        const roll = rnd(), step = (st, back, o = {}) => C.setOrderStatus(id, st, { at: ago(back), ...o });
        if (d < 1) continue;
        if (roll > 0.94) { step('cancelled', d - 0.3, { by: pick(['customer', 'seller']), reason: pick(['Changed my mind', 'Out of stock', 'Ordered by mistake']) }); continue; }
        step('ready_to_ship', d - 0.6, { courier_id: pick(couriers) });
        if (d < 2) continue;
        step('shipped', d - 1.2);
        if (d < 4) continue;
        if (roll < 0.05) { step('failed_delivery', d - 3.5); continue; }
        step('delivered', d - 3.2);
        for (const it of q('SELECT product_id FROM order_items WHERE order_id=?', id)) if (rnd() < 0.55) {
          const rating = pick([5, 5, 5, 5, 4, 4, 4, 3, 2]);
          run('INSERT INTO reviews(product_id,customer_id,order_id,rating,comment,created_at) VALUES(?,?,?,?,?,?)', it.product_id, cu.id, id, rating, pick(REVIEWS[rating]), ago(Math.max(0.1, d - 4 - rnd() * 2)));
        }
      } catch { /* an order that cannot move on stays where it is */ }
    }
  }
  for (const id of productIds) if (q1('SELECT stock FROM products WHERE id=?', id).stock < 8) C.moveStock(id, 40, 'Restock'); // popular items get restocked
  return made;
}

function load() {
  const file = path.join(SAMPLES, 'catalog.json');
  if (!fs.existsSync(file)) return { skipped: 'samples/catalog.json not found' };
  const cat = JSON.parse(fs.readFileSync(file, 'utf8'));
  return tx(() => {
    const shopIds = Object.fromEntries(Object.entries(SHOPS).map(([k, s]) => [k, ensureSeller(s)]));
    const categories = Object.fromEntries(q('SELECT id,name FROM categories').map((c) => [c.name, c.id]));
    let added = 0, photos = 0; const fresh = [];
    for (const p of cat.products) {
      const sid = shopIds[p.shop], cid = categories[p.category]; if (!sid || !cid) continue;
      if (q1('SELECT 1 FROM products WHERE seller_id=? AND sku=?', sid, p.sku)) continue;
      const urls = p.images.map(photo).filter(Boolean); if (!urls.length) continue; photos += urls.length;
      const listed = rnd() < 0.3 ? ago(rnd() * 10) : ago(10 + rnd() * 30);                   // some listings are new, so "Just landed" has content
      const { id } = run(`INSERT INTO products(seller_id,category_id,name,description,brand,sku,price,sale_price,stock,low_stock_at,image,images,highlights,warranty,box_contents,dimensions,weight_kg,status,views,created_at)
        VALUES(?,?,?,?,?,?,?,?,0,5,?,?,?,?,?,?,?,'active',?,?)`, sid, cid, p.name, p.description, p.brand, p.sku, p.price, p.sale_price, urls[0], JSON.stringify(urls), p.highlights, p.warranty, p.box_contents, p.dimensions, p.weight, 40 + Math.floor(rnd() * 500), listed);
      C.moveStock(id, p.stock, 'Opening stock', '', listed); fresh.push(id); added++;
    }
    // The original demo products get real photos too (and a new name where the old one no longer matched the photo).
    let updated = 0;
    for (const [sku, e] of Object.entries(cat.existing || {})) {
      const row = q1('SELECT id,image FROM products WHERE sku=?', sku); if (!row || row.image) continue;
      const urls = e.images.map(photo).filter(Boolean); if (!urls.length) continue;
      run(`UPDATE products SET image=?, images=?, name=COALESCE(?,name), description=?, category_id=COALESCE(?,category_id), dimensions=COALESCE(NULLIF(dimensions,''),?),
        highlights=CASE WHEN COALESCE(highlights,'')='' THEN 'Easy 7-day returns' || char(10) || 'Cash on delivery available' ELSE highlights END WHERE id=?`,
        urls[0], JSON.stringify(urls), e.name, e.description, e.category ? categories[e.category] : null, e.dimensions, row.id); updated++; photos += urls.length;
    }
    const customers = fresh.length ? ensureCustomers() : [];
    const orders = fresh.length ? history(fresh, customers) : 0;
    return { shops: Object.keys(shopIds).length, products_added: added, demo_products_updated: updated, photos, customers: customers.length, orders };
  });
}

module.exports = { load };
if (require.main === module) { console.log('Sample catalogue loaded:', load()); }
