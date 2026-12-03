// Bulk tools: import / update products from a CSV file, export orders, order items, sellers, products and customers, and a seller's own backup.
//
// Products: one row per product, keyed by `sku` (per vendor). A new sku creates a product; an existing sku updates it, and empty cells are left unchanged.
// So the same file works for uploading, and, after "export for editing", for changing prices and stock in bulk.
// Photos come from links (https, or this shop's own /uploads/ paths). Links are fetched with the same public-internet-only rule as courier URLs.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { q, q1, run, tx, now, setting, dataDir } = require('./db');
const C = require('./core');
const { toCsv, parseCsv, unguard } = require('./csv');
const { makeZip } = require('./zip');
const { assertPublicUrl } = require('./couriers');

const { bad } = C;
const MAX_ROWS = 3000, MAX_DOWNLOADS = 400, MAX_PHOTO_BYTES = 3e6, BACKUP_PHOTO_LIMIT = 150e6;
const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ''));

/* ---------------- product columns, export and sample ---------------- */
const PRODUCT_COLUMNS = ['sku', 'name', 'category', 'brand', 'price', 'sale_price', 'stock', 'description', 'highlights', 'warranty', 'box_contents', 'dimensions', 'weight_kg', 'low_stock_at', 'image_urls', 'status'];
const productColumns = (admin) => [...(admin ? ['vendor'] : []), ...PRODUCT_COLUMNS].map((key) => ({ key, label: key }));
const ALIASES = { product_name: 'name', title: 'name', product: 'name', category_name: 'category', sale: 'sale_price', special_price: 'sale_price', discount_price: 'sale_price', quantity: 'stock', qty: 'stock',
  inventory: 'stock', images: 'image_urls', image_url: 'image_urls', image: 'image_urls', photos: 'image_urls', photo_urls: 'image_urls', weight: 'weight_kg', shop: 'vendor', seller: 'vendor', shop_name: 'vendor',
  vendor_name: 'vendor', low_stock: 'low_stock_at', package_size: 'dimensions', in_the_box: 'box_contents', whats_in_the_box: 'box_contents', product_status: 'status', visibility: 'status' };
const KNOWN = new Set([...PRODUCT_COLUMNS, 'vendor']);
const normHeader = (h) => { const k = String(h || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, ''); return ALIASES[k] || k; };

const photoList = (p) => { try { const a = JSON.parse(p.images || '[]'); return a.length ? a : p.image ? [p.image] : []; } catch { return p.image ? [p.image] : []; } };
function productRows({ sellerId, category, status, origin, admin }) {
  const rows = q(`SELECT p.*, s.shop_name, c.name category_name FROM products p JOIN sellers s ON s.id=p.seller_id JOIN categories c ON c.id=p.category_id
    WHERE (? IS NULL OR p.seller_id=?) AND (? IS NULL OR p.category_id=?) AND (? IS NULL OR p.status=?) ORDER BY s.shop_name, p.id LIMIT 50000`,
  sellerId || null, sellerId || null, Number(category) || null, Number(category) || null, status || null, status || null);
  return rows.map((p) => ({ vendor: p.shop_name, sku: p.sku, name: p.name, category: p.category_name, brand: p.brand || '', price: p.price, sale_price: p.sale_price ?? '', stock: p.stock, description: p.description || '',
    highlights: String(p.highlights || '').split(/\r?\n/).filter(Boolean).join(' | '), warranty: p.warranty || '', box_contents: p.box_contents || '', dimensions: p.dimensions || '', weight_kg: p.weight_kg ?? '',
    low_stock_at: p.low_stock_at ?? '', image_urls: photoList(p).map((u) => origin + u).join(' | '), status: p.status }));
}
const productsCsv = (opts) => toCsv(productColumns(!!opts.admin), productRows(opts));

// A file people can fill in. Lines starting with # are explanations and are ignored on import.
function sampleCsv(admin) {
  const cats = q('SELECT name FROM categories ORDER BY id LIMIT 2').map((c) => c.name), c1 = cats[0] || 'Fashion', c2 = cats[1] || c1;
  const cols = productColumns(admin), v = (o) => cols.map((c) => c.key === 'vendor' ? 'Your Shop Name' : o[c.key] ?? '');
  const note = (t) => cols.map((_, i) => (i === 0 ? t : ''));
  const lines = [
    note('# HOW TO USE: one product per row. sku is the key: a NEW sku creates a product, an EXISTING sku updates it (empty cells are left unchanged). Delete these # lines if you like.'),
    note('# category must be one of: ' + q('SELECT name FROM categories ORDER BY name').map((c) => c.name).join(', ') + '. price and sale_price are in Rs. Write sale_price 0 to remove a sale price.'),
    note('# highlights: separate points with |   image_urls: separate links with | (https links, up to 8, the first is the cover photo). A product without a photo is saved hidden until you add one.'),
    note('# Save as "CSV UTF-8". In Excel, format the sku column as Text so codes like 00123 keep their zeros. Do not rename the header row.'),
    cols.map((c) => c.label),
    v({ sku: 'KURTA-001', name: 'Men Cotton Kurta White', category: c1, brand: 'Sana', price: 2800, sale_price: 2299, stock: 40, description: 'Soft 100% cotton kurta, regular fit, easy to wash.', highlights: '100% cotton | Machine washable | Regular fit',
      warranty: '7 days seller warranty', box_contents: '1 x Kurta', dimensions: '30 x 25 x 5', weight_kg: 0.4, low_stock_at: 5, image_urls: 'https://example.com/photos/kurta-front.jpg | https://example.com/photos/kurta-back.jpg', status: 'active' }),
    v({ sku: 'MUG-014', name: 'Ceramic Mug 350ml', category: c2, brand: 'HomeStyle', price: 650, stock: 120, description: 'Glossy ceramic mug that is dishwasher safe.', highlights: 'Dishwasher safe | 350 ml', weight_kg: 0.5, image_urls: 'https://example.com/photos/mug.jpg' }),
    v({ sku: 'KURTA-001', price: 2599, stock: 55 }),
  ];
  const cell = (x) => { const s = String(x ?? ''); return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  return '﻿' + lines.map((l) => l.map(cell).join(',')).join('\r\n') + '\r\n';
}

/* ---------------- reading and checking an import file ---------------- */
const localUpload = (u) => {
  const m = /^(?:https?:\/\/[^/]+)?(\/uploads\/[a-f0-9]+\.(?:png|jpg|webp|gif))$/i.exec(String(u).trim());
  return m && fs.existsSync(path.join(dataDir, 'uploads', path.basename(m[1]))) ? m[1].toLowerCase() : null;
};
function readFile(csv, admin) {
  const table = parseCsv(csv);
  if (table.length < 2) bad('The file has no product rows. Start from the sample file.');
  if (table.length - 1 > MAX_ROWS) bad(`The file has more than ${MAX_ROWS} products. Split it into smaller files.`);
  const header = table[0].map(normHeader);
  if (!header.includes('sku')) bad('The first row must have a "sku" column. Start from the sample file.');
  if (admin && !header.includes('vendor')) bad('Add a "vendor" column with the shop name of each product.');
  const rows = table.slice(1).map((cells, i) => { const raw = {}; header.forEach((h, j) => { if (KNOWN.has(h)) raw[h] = unguard(String(cells[j] ?? '').trim()); }); return { line: i + 2, raw }; });
  return { rows, ignored: [...new Set(header.filter((h) => h && !KNOWN.has(h)))] };
}
// Decides, for every row, whether it creates or updates a product, and lists anything wrong. Changes nothing.
function planRows(rows, ctx) {
  const cats = q('SELECT id,name FROM categories'), byName = new Map(cats.map((c) => [c.name.toLowerCase(), c.id])), catIds = new Set(cats.map((c) => c.id));
  const sellerByName = new Map(q('SELECT id, shop_name FROM sellers').map((s) => [s.shop_name.toLowerCase(), s.id])), seen = new Set();
  return rows.map(({ line, raw }) => {
    const p = { line, sku: raw.sku || '', errors: [], warnings: [], d: {}, images: null, seller_id: ctx.sellerId, changes: [] };
    if (ctx.admin) {
      const v = raw.vendor || '', id = /^\d+$/.test(v) ? Number(v) : sellerByName.get(v.toLowerCase());
      if (!id || !q1('SELECT 1 FROM sellers WHERE id=?', id)) p.errors.push(`Unknown vendor "${v}". Use the exact shop name.`); else p.seller_id = id;
    }
    if (!p.sku) p.errors.push('sku is empty'); else if (p.sku.length > 60) p.errors.push('sku is longer than 60 characters');
    const key = `${p.seller_id}|${p.sku}`; if (p.sku && seen.has(key)) p.errors.push('This sku appears twice in the file'); seen.add(key);
    const e = p.seller_id && p.sku ? q1('SELECT * FROM products WHERE seller_id=? AND sku=?', p.seller_id, p.sku) : null;
    p.existing = e; p.action = e ? 'update' : 'create';
    const text = (k, max) => { const v = raw[k]; if (v === undefined || v === '') return undefined; if (v.length > max) p.errors.push(`${k} is longer than ${max} characters`); return v; };
    const number = (k, min, int) => { const v = raw[k]; if (v === undefined || v === '') return undefined; const n = Number(String(v).replace(/,/g, '')); if (!Number.isFinite(n) || n < min || (int && !Number.isInteger(n))) { p.errors.push(`${k} "${v}" is not valid (needs ${int ? 'a whole number' : 'a number'} of at least ${min})`); return undefined; } return n; };
    const d = p.d; d.name = text('name', 120); d.brand = text('brand', 60); d.description = text('description', 5000); d.warranty = text('warranty', 80); d.box_contents = text('box_contents', 200); d.dimensions = text('dimensions', 60);
    if (raw.highlights) d.highlights = raw.highlights.split(/\s*\|\s*|\r?\n/).map((s) => s.trim()).filter(Boolean).join('\n');
    d.price = number('price', 1); d.stock = number('stock', 0, true); d.weight_kg = number('weight_kg', 0.01); d.low_stock_at = number('low_stock_at', 0, true);
    if (raw.sale_price !== undefined && raw.sale_price !== '') d.sale_price = /^(0|none|-|clear)$/i.test(raw.sale_price) ? null : number('sale_price', 1);
    if (raw.category) {
      const id = /^\d+$/.test(raw.category) ? (catIds.has(Number(raw.category)) ? Number(raw.category) : null) : byName.get(raw.category.toLowerCase());
      if (!id) p.errors.push(`Unknown category "${raw.category}". Use one of: ${cats.map((c) => c.name).join(', ')}`); else d.category_id = id;
    }
    const price = d.price ?? (e && e.price), sale = d.sale_price !== undefined ? d.sale_price : e && e.sale_price;
    if (sale != null && price != null && sale >= price) p.errors.push(`sale_price (${sale}) must be lower than price (${price})`);
    if (!e) for (const [k, label] of [['name', 'name'], ['category_id', 'category'], ['price', 'price'], ['description', 'description']]) if (d[k] === undefined) p.errors.push(`${label} is required for a new product`);
    if (raw.status) {
      const s = raw.status.toLowerCase(), allowed = ctx.admin ? ['active', 'inactive', 'pending', 'rejected'] : ['active', 'inactive', 'pending', 'rejected'];   // sellers' own exports contain pending/rejected, so they must be accepted back
      if (!allowed.includes(s)) p.errors.push(`status "${raw.status}" must be one of: active, inactive${ctx.admin ? ', pending, rejected' : ''}`);
      else if (!ctx.admin && ['pending', 'rejected'].includes(s)) { if (!e || e.status !== s) p.warnings.push(`status "${s}" is set by the marketplace and was ignored`); }
      else if (e && !ctx.admin && ['pending', 'rejected'].includes(e.status)) { if (s !== 'active') p.warnings.push(`status ignored: this product is ${e.status}`); }
      else if (!e && !ctx.admin) { if (s !== 'active') p.warnings.push('status ignored for new products: they follow the marketplace approval rule'); }
      else d.status = s;
    }
    if (raw.image_urls) {
      const urls = raw.image_urls.split(/\s*\|\s*|\s+/).map((s) => s.trim()).filter(Boolean);
      if (urls.length > 8) p.errors.push('At most 8 photos per product');
      const linkOk = process.env.MP_ALLOW_INSECURE_COURIER_URLS ? /^https?:\/\/[^\s]+$/i : /^https:\/\/[^\s]+$/i;      // http is only accepted on a developer's test setup
      for (const u of urls) if (!localUpload(u) && !linkOk.test(u)) p.errors.push(`Photo link "${u.slice(0, 50)}" must start with https://`);
      p.images = urls.slice(0, 8);
    }
    p.changes = Object.entries(d).filter(([, v]) => v !== undefined).map(([k]) => k).concat(p.images ? ['photos'] : []);
    if (e && !p.errors.length && !p.changes.length) { p.action = 'skip'; p.warnings.push('Nothing to change in this row'); }
    return p;
  });
}

/* ---------------- photos from links ---------------- */
const sniff = (b) => (b.subarray(0, 4).toString('latin1') === '\x89PNG' ? 'png' : b[0] === 0xff && b[1] === 0xd8 ? 'jpg' : b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP' ? 'webp' : b.subarray(0, 3).toString('latin1') === 'GIF' ? 'gif' : null);
async function fetchPhoto(url) {
  let u = url;
  for (let hop = 0; hop < 4; hop++) {
    await assertPublicUrl(u);                                         // public https only, re-checked on every redirect
    const r = await fetch(u, { redirect: 'manual', signal: AbortSignal.timeout(15000), headers: { 'User-Agent': 'MarketplaceImporter/1.0', Accept: 'image/*' } });
    if ([301, 302, 303, 307, 308].includes(r.status)) { const loc = r.headers.get('location'); if (!loc) throw new Error('redirect without a destination'); u = new URL(loc, u).toString(); continue; }
    if (!r.ok) throw new Error(`the link answered HTTP ${r.status}`);
    if (Number(r.headers.get('content-length') || 0) > MAX_PHOTO_BYTES) throw new Error('the photo is larger than 3 MB');
    const buf = Buffer.from(await r.arrayBuffer()); if (buf.length > MAX_PHOTO_BYTES) throw new Error('the photo is larger than 3 MB');
    const ext = sniff(buf); if (!ext) throw new Error('the link is not a PNG, JPG, WEBP or GIF image');
    const name = crypto.randomBytes(12).toString('hex') + '.' + ext; fs.mkdirSync(path.join(dataDir, 'uploads'), { recursive: true }); fs.writeFileSync(path.join(dataDir, 'uploads', name), buf);
    return '/uploads/' + name;
  }
  throw new Error('too many redirects');
}
async function downloadAll(plans) {
  const urls = [...new Set(plans.filter((p) => !p.errors.length && p.images).flatMap((p) => p.images).filter((u) => !localUpload(u)))], out = new Map(); let next = 0;
  const worker = async () => { while (next < urls.length) { const u = urls[next++]; if (next > MAX_DOWNLOADS) { out.set(u, { error: `download limit of ${MAX_DOWNLOADS} photos per import reached: import the rest in another file` }); continue; } try { out.set(u, { path: await fetchPhoto(u) }); } catch (e) { out.set(u, { error: e.message || String(e) }); } } };
  await Promise.all(Array.from({ length: 5 }, worker)); return out;
}

/* ---------------- writing ---------------- */
function writeProduct(p, ctx, photos) {
  const e = p.existing, d = p.d;
  if (!e) {
    const wanted = ctx.admin ? d.status || 'active' : setting('auto_approve_products') === '1' ? 'active' : 'pending', status = photos.length ? wanted : 'inactive';
    const { id } = run(`INSERT INTO products(seller_id,status,created_at,stock,category_id,name,description,brand,sku,price,sale_price,low_stock_at,image,images,highlights,warranty,box_contents,dimensions,weight_kg)
      VALUES(?,?,?,0,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, p.seller_id, status, now(), d.category_id, d.name, d.description, d.brand || '', p.sku, d.price, d.sale_price ?? null, d.low_stock_at ?? 5, photos[0] || '', JSON.stringify(photos),
    d.highlights || '', d.warranty || '', d.box_contents || '', d.dimensions || '', d.weight_kg ?? 0.5);
    if (d.stock) C.moveStock(id, d.stock, 'Opening stock (bulk import)');
    return { id, status, note: photos.length ? '' : 'No photo: saved as a hidden draft. Add photos, then switch it on.' };
  }
  const sets = [], vals = [], set = (col, v) => { sets.push(col + '=?'); vals.push(v); };
  for (const k of ['name', 'description', 'brand', 'warranty', 'box_contents', 'dimensions', 'highlights', 'weight_kg', 'low_stock_at', 'category_id', 'price']) if (d[k] !== undefined) set(k, d[k]);
  if (d.sale_price !== undefined) set('sale_price', d.sale_price);
  if (photos.length) { set('image', photos[0]); set('images', JSON.stringify(photos)); }
  let status = e.status; if (d.status) status = d.status;
  if (!ctx.admin && e.status === 'rejected') { status = 'pending'; set('reject_reason', null); }   // an edited rejected product goes back for review
  if (status !== e.status) set('status', status);
  if (sets.length) run(`UPDATE products SET ${sets.join(',')} WHERE id=?`, ...vals, e.id);
  if (d.stock !== undefined && d.stock !== e.stock) C.moveStock(e.id, d.stock - e.stock, 'Stock set by bulk import');
  return { id: e.id, status, note: '' };
}
// ctx: { admin: true } or { sellerId }. With dryRun nothing is changed or downloaded.
async function importProducts(csv, ctx, dryRun) {
  const { rows, ignored } = readFile(csv, ctx.admin), plans = planRows(rows, ctx);
  const summary = (list) => ({ create: list.filter((r) => r.action === 'create' && !r.errors.length).length, update: list.filter((r) => r.action === 'update' && !r.errors.length).length, skip: list.filter((r) => r.action === 'skip' && !r.errors.length).length, errors: list.filter((r) => r.errors.length).length });
  const view = (p, extra = {}) => ({ line: p.line, sku: p.sku, name: p.d.name || (p.existing && p.existing.name) || '', action: p.errors.length ? 'error' : p.action, problems: p.errors, warnings: p.warnings, changes: p.changes, ...extra });
  if (dryRun) return { dry_run: true, total: plans.length, ignored_columns: ignored, ...summary(plans), rows: plans.map((p) => view(p)) };
  const downloads = await downloadAll(plans), out = []; let created = 0, updated = 0, failed = 0;
  for (const p of plans) {
    if (p.errors.length || p.action === 'skip') { if (p.errors.length) failed++; out.push(view(p, { result: p.errors.length ? 'failed' : 'unchanged' })); continue; }
    const warnings = [...p.warnings]; let photos = [];
    for (const u of p.images || []) { const loc = localUpload(u) || (downloads.get(u) || {}).path; if (loc) photos.push(loc); else warnings.push(`Photo not added (${(downloads.get(u) || {}).error || 'unknown problem'}): ${u.slice(0, 60)}`); }
    try {
      const r = tx(() => writeProduct(p, ctx, photos)); if (r.note) warnings.push(r.note);
      if (p.action === 'create') created++; else updated++; out.push(view(p, { warnings, result: p.action === 'create' ? 'created' : 'updated', product_id: r.id, status: r.status }));
    } catch (e) { failed++; out.push(view(p, { problems: [e.message], result: 'failed' })); }
  }
  return { dry_run: false, total: plans.length, ignored_columns: ignored, created, updated, failed, unchanged: out.filter((r) => r.result === 'unchanged').length, rows: out };
}

/* ---------------- exports ---------------- */
function orderFilter(f, alias = 'o') {
  const where = ['1=1'], p = [];
  if (f.sellerId) { where.push(`${alias}.seller_id=?`); p.push(f.sellerId); } else if (Number(f.seller) > 0) { where.push(`${alias}.seller_id=?`); p.push(Number(f.seller)); }
  if (isDate(f.from)) { where.push(`${alias}.created_at>=?`); p.push(f.from + 'T00:00:00.000Z'); }
  if (isDate(f.to)) { where.push(`${alias}.created_at<=?`); p.push(f.to + 'T23:59:59.999Z'); }
  if (f.status) { where.push(`${alias}.status=?`); p.push(String(f.status)); }
  if (Number(f.courier) > 0) { where.push(`${alias}.courier_id=?`); p.push(Number(f.courier)); }
  return { sql: where.join(' AND '), p };
}
const money = (n) => Math.round((Number(n) || 0) * 100) / 100;
function ordersCsv(f) {
  const { sql, p } = orderFilter(f), admin = !!f.admin;
  if (f.layout === 'items') {
    const rows = q(`SELECT o.order_no, o.created_at, o.status, s.shop_name, i.sku, i.name, i.qty, i.price, i.commission_pct FROM order_items i JOIN orders o ON o.id=i.order_id JOIN sellers s ON s.id=o.seller_id WHERE ${sql} ORDER BY o.id DESC, i.id LIMIT 100000`, ...p);
    const cols = [['order_no', 'order_no'], ['date', 'date'], ['status', 'status'], ...(admin ? [['vendor', 'vendor']] : []), ['sku', 'sku'], ['product', 'product'], ['qty', 'qty'], ['price', 'price'], ['line_total', 'line_total'], ['commission_pct', 'commission_pct']].map(([key, label]) => ({ key, label }));
    return toCsv(cols, rows.map((r) => ({ order_no: r.order_no, date: r.created_at.slice(0, 10), status: r.status, vendor: r.shop_name, sku: r.sku, product: r.name, qty: r.qty, price: r.price, line_total: money(r.price * r.qty), commission_pct: r.commission_pct })));
  }
  const rows = q(`SELECT o.*, s.shop_name, u.name customer, cr.name courier_name, r.status return_status, (SELECT COALESCE(SUM(qty),0) FROM order_items WHERE order_id=o.id) item_count
    FROM orders o JOIN sellers s ON s.id=o.seller_id JOIN users u ON u.id=o.customer_id LEFT JOIN couriers cr ON cr.id=o.courier_id LEFT JOIN returns r ON r.order_id=o.id WHERE ${sql} ORDER BY o.id DESC LIMIT 50000`, ...p);
  const cols = ['order_no', 'date', 'time', 'status', ...(admin ? ['vendor', 'delivered_by'] : []), 'customer', 'phone', 'address', 'city', 'items', 'subtotal', 'discount', 'voucher', 'shipping_fee', 'total', 'payment_method', 'courier', 'tracking_no', 'shipped_on', 'delivered_on', 'cancel_reason', 'return_status'].map((k) => ({ key: k, label: k }));
  return toCsv(cols, rows.map((o) => ({ order_no: o.order_no, date: o.created_at.slice(0, 10), time: o.created_at.slice(11, 16), status: o.status, vendor: o.shop_name, delivered_by: o.fulfillment === 'self' ? "Seller's own logistics" : 'Our logistics',
    customer: o.ship_name || o.customer, phone: o.ship_phone, address: o.ship_address, city: o.ship_city, items: o.item_count, subtotal: o.subtotal, discount: o.discount, voucher: o.voucher_code || '', shipping_fee: o.shipping_fee, total: o.total,
    payment_method: o.payment_method, courier: o.courier_name || '', tracking_no: o.tracking_no || '', shipped_on: (o.shipped_at || '').slice(0, 10), delivered_on: (o.delivered_at || '').slice(0, 10), cancel_reason: o.cancel_reason || '', return_status: o.return_status || '' })));
}
function sellersCsv(sensitive) {
  const rows = q(`SELECT s.*, u.name owner, u.email, cat.name main_category, (SELECT COUNT(*) FROM products WHERE seller_id=s.id) products, (SELECT COUNT(*) FROM orders WHERE seller_id=s.id) orders,
    (SELECT COALESCE(SUM(subtotal-discount),0) FROM orders WHERE seller_id=s.id AND status='delivered') delivered_sales FROM sellers s JOIN users u ON u.id=s.user_id LEFT JOIN categories cat ON cat.id=s.main_category_id ORDER BY s.id`);
  const keys = ['id', 'shop_name', 'status', 'seller_type', 'legal_name', 'owner', 'email', 'phone', 'city', 'main_category', 'warehouse_address', 'return_address', 'delivery', 'commission', 'products', 'orders', 'delivered_sales', 'registered_on', ...(sensitive ? ['cnic_or_ntn', 'bank_name', 'account_title', 'iban_or_account', 'bank_branch'] : [])];
  return toCsv(keys.map((k) => ({ key: k, label: k })), rows.map((s) => ({ id: s.id, shop_name: s.shop_name, status: s.status, seller_type: s.seller_type || '', legal_name: s.legal_name || '', owner: s.owner, email: s.email, phone: s.phone || '', city: s.city || '',
    main_category: s.main_category || '', warehouse_address: s.warehouse_address || '', return_address: s.return_address || '', delivery: s.fulfillment === 'self' ? "Seller's own logistics" : 'Our logistics', commission: s.commission_pct != null ? s.commission_pct + '%' : 'Category rates',
    products: s.products, orders: s.orders, delivered_sales: money(s.delivered_sales), registered_on: s.created_at.slice(0, 10), cnic_or_ntn: s.cnic || '', bank_name: s.bank_name || '', account_title: s.bank_title || '', iban_or_account: s.bank_account || '', bank_branch: s.bank_branch || '' })));
}
function customersCsv() {
  const rows = q(`SELECT u.id, u.name, u.email, u.phone, u.created_at, (SELECT COUNT(*) FROM orders WHERE customer_id=u.id) orders, (SELECT COUNT(*) FROM orders WHERE customer_id=u.id AND status='delivered') delivered,
    (SELECT COALESCE(SUM(total),0) FROM orders WHERE customer_id=u.id AND status='delivered') spent FROM users u WHERE u.role='customer' ORDER BY u.id`);
  return toCsv(['id', 'name', 'email', 'phone', 'joined_on', 'orders', 'delivered_orders', 'spent'].map((k) => ({ key: k, label: k })), rows.map((c) => ({ id: c.id, name: c.name, email: c.email, phone: c.phone || '', joined_on: c.created_at.slice(0, 10), orders: c.orders, delivered_orders: c.delivered, spent: money(c.spent) })));
}

/* ---------------- a seller's own backup ---------------- */
function sellerBackup(seller, { photos, origin }) {
  const entries = [], add = (name, data, store) => entries.push({ name, data, store }), id = seller.id;
  const csv = (cols, rows) => toCsv(cols.map((k) => ({ key: k, label: k })), rows);
  const products = productRows({ sellerId: id, origin });
  add('products.csv', toCsv(productColumns(false), products));
  add('orders.csv', ordersCsv({ sellerId: id })); add('order_items.csv', ordersCsv({ sellerId: id, layout: 'items' }));
  add('earnings_ledger.csv', csv(['date', 'order_no', 'type', 'amount', 'note', 'settled_in'], q(`SELECT substr(t.created_at,1,10) date, o.order_no, t.type, t.amount, t.note, p.doc_no settled_in FROM transactions t LEFT JOIN orders o ON o.id=t.order_id LEFT JOIN payouts p ON p.id=t.payout_id WHERE t.seller_id=? ORDER BY t.id`, id)));
  add('payouts_and_invoices.csv', csv(['document', 'type', 'created_on', 'amount', 'status', 'paid_on', 'reference'], q('SELECT doc_no document, kind type, substr(created_at,1,10) created_on, amount, status, substr(COALESCE(paid_at,\'\'),1,10) paid_on, COALESCE(reference,\'\') reference FROM payouts WHERE seller_id=? ORDER BY id', id)));
  add('returns.csv', csv(['requested_on', 'order_no', 'reason', 'status', 'order_total'], q('SELECT substr(r.created_at,1,10) requested_on, o.order_no, r.reason, r.status, o.total order_total FROM returns r JOIN orders o ON o.id=r.order_id WHERE o.seller_id=? ORDER BY r.id', id)));
  add('reviews.csv', csv(['date', 'product', 'rating', 'comment', 'your_reply'], q('SELECT substr(r.created_at,1,10) date, p.name product, r.rating, r.comment, COALESCE(r.reply,\'\') your_reply FROM reviews r JOIN products p ON p.id=r.product_id WHERE p.seller_id=? ORDER BY r.id', id)));
  add('vouchers.csv', csv(['code', 'type', 'value', 'min_spend', 'used', 'usage_limit', 'ends_on', 'active'], q('SELECT code, type, value, min_spend, used, usage_limit, substr(COALESCE(ends_at,\'\'),1,10) ends_on, active FROM vouchers WHERE seller_id=? ORDER BY id', id)));
  add('stock_history.csv', csv(['date', 'sku', 'product', 'change', 'balance', 'reason', 'reference'], q('SELECT substr(m.created_at,1,16) date, p.sku, p.name product, m.change, m.balance, m.reason, m.ref reference FROM stock_moves m JOIN products p ON p.id=m.product_id WHERE p.seller_id=? ORDER BY m.id', id)));
  add('shop_profile.json', JSON.stringify({ shop_name: seller.shop_name, status: seller.status, seller_type: seller.seller_type, legal_name: seller.legal_name, phone: seller.phone, city: seller.city, warehouse_address: seller.warehouse_address, return_address: seller.return_address,
    bank_name: seller.bank_name, bank_title: seller.bank_title, bank_account: seller.bank_account, bank_branch: seller.bank_branch, delivery: seller.fulfillment === 'self' ? "Seller's own logistics" : 'Marketplace logistics', commission_pct: seller.commission_pct, registered_on: seller.created_at }, null, 2));
  let included = 0, skipped = 0, bytes = 0;
  if (photos) {
    for (const u of new Set(products.flatMap((p) => String(p.image_urls).split(' | ')).map((u) => (/\/uploads\/[a-f0-9]+\.\w+$/.exec(u) || [])[0]).filter(Boolean))) {
      const file = path.join(dataDir, 'uploads', path.basename(u));
      try { const buf = fs.readFileSync(file); if (bytes + buf.length > BACKUP_PHOTO_LIMIT) { skipped++; continue; } bytes += buf.length; included++; add('photos/' + path.basename(u), buf, true); } catch { skipped++; }
    }
  }
  const date = new Date().toISOString().slice(0, 10);
  add('README.txt', `Backup of "${seller.shop_name}" from the Seller Centre, made ${date}.

What is inside
  products.csv           your catalogue. It is in the bulk-upload format: upload it again in Seller Centre > Import, export & backup to restore or change products.
  orders.csv, order_items.csv   all your orders and what was in them
  earnings_ledger.csv    every credit and deduction (sales, commission, fees, tax, charges, refunds)
  payouts_and_invoices.csv, returns.csv, reviews.csv, vouchers.csv, stock_history.csv
  shop_profile.json      your shop details
  photos/                ${photos ? `${included} product photo(s)${skipped ? `, ${skipped} not included (size limit or missing file)` : ''}. products.csv points to them by name.` : 'not included in this backup'}

Open the .csv files in Excel (they are UTF-8). Keep this file somewhere safe: it contains your customers' names, phone numbers and addresses and your bank details.
`);
  return { buffer: makeZip(entries), files: entries.length, photos_included: included, photos_skipped: skipped };
}

module.exports = { productsCsv, sampleCsv, importProducts, ordersCsv, sellersCsv, customersCsv, sellerBackup, parseProductFile: readFile, planRows };
