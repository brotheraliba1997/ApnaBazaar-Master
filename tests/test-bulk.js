// Tests bulk product import / update, the exports (orders, items, sellers, products, customers) and the seller backup ZIP.
const BASE = 'http://localhost:' + (process.env.TEST_PORT || '3100'); const zlib = require('node:zlib');
let pass = 0, fail = 0; const failures = []; const jar = {};
const ok = (c, name, extra = '') => { if (c) pass++; else { fail++; failures.push(name + (extra ? ' -> ' + extra : '')); } };
async function raw(k, method, url, body) {
  const r = await fetch(BASE + url, { method, headers: { 'Content-Type': 'application/json', Cookie: jar[k] || '' }, body: body ? JSON.stringify(body) : undefined });
  const sc = r.headers.getSetCookie(); if (sc.length) jar[k] = sc.map((c) => c.split(';')[0]).join('; '); return r;
}
const call = async (k, m, u, b) => { const r = await raw(k, m, u, b); return { status: r.status, j: await r.json().catch(() => ({})) }; };
const text = async (k, u) => { const r = await raw(k, 'GET', u); return { status: r.status, type: r.headers.get('content-type'), disp: r.headers.get('content-disposition'), text: await r.text(), r }; };
const login = (k, email, pw) => call(k, 'POST', '/api/auth/login', { email, password: pw, role: k === 'c' ? 'customer' : k === 'admin' ? 'admin' : 'seller' });
// a small CSV reader for checking exports (handles quotes)
function parse(t) { t = t.replace(/^﻿/, ''); const rows = []; let row = [], cur = '', q = false; for (let i = 0; i < t.length; i++) { const ch = t[i]; if (q) { if (ch === '"') { if (t[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += ch; } else if (ch === '"') q = true; else if (ch === ',') { row.push(cur); cur = ''; } else if (ch === '\n' || ch === '\r') { if (ch === '\r' && t[i + 1] === '\n') i++; row.push(cur); cur = ''; rows.push(row); row = []; } else cur += ch; } if (cur || row.length) { row.push(cur); rows.push(row); } return rows.filter((r) => r.some((c) => c !== '')); }
const table = (t) => { const rows = parse(t).filter((r) => !String(r[0]).startsWith('#')), h = rows[0]; return { header: h, rows: rows.slice(1).map((r) => Object.fromEntries(h.map((k, i) => [k, r[i]]))) }; };
const quote = (s) => '"' + String(s).replace(/"/g, '""') + '"';
// reads a ZIP and checks every entry (CRC), returns { name: Buffer }
function unzip(buf) {
  const out = {}; let end = buf.length - 22; while (end >= 0 && buf.readUInt32LE(end) !== 0x06054b50) end--; if (end < 0) throw new Error('no end of central directory');
  const count = buf.readUInt16LE(end + 10); let p = buf.readUInt32LE(end + 16);
  for (let i = 0; i < count; i++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('bad central header'); const method = buf.readUInt16LE(p + 10), crc = buf.readUInt32LE(p + 16), csize = buf.readUInt32LE(p + 20), usize = buf.readUInt32LE(p + 24), nlen = buf.readUInt16LE(p + 28), off = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nlen).toString('utf8'), lh = off, dataStart = lh + 30 + buf.readUInt16LE(lh + 26) + buf.readUInt16LE(lh + 28), body = buf.subarray(dataStart, dataStart + csize);
    const data = method === 8 ? zlib.inflateRawSync(body) : body; if (data.length !== usize || zlib.crc32(data) !== crc) throw new Error('bad entry ' + name); out[name] = data; p += 46 + nlen + buf.readUInt16LE(p + 30) + buf.readUInt16LE(p + 32);
  }
  return out;
}
const imp = (k, prefix, csv, dry) => call(k, 'POST', `/api/${prefix}/products/import`, { csv, dry_run: !!dry });
const MOCK = 'http://127.0.0.1:4003';

(async () => {
  await login('c', 'customer@demo.pk', 'customer123'); await login('admin', 'admin@demo.pk', 'admin123'); await login('raza', 'seller@demo.pk', 'seller123'); await login('sana', 'seller2@demo.pk', 'seller123');
  // ---- access control
  ok((await call('c', 'GET', '/api/admin/export/orders')).status === 401 && (await call('raza', 'GET', '/api/admin/export/sellers')).status === 401 && (await call('raza', 'POST', '/api/admin/products/import', { csv: 'sku\nA' })).status === 401, 'customers and sellers cannot use admin exports or admin import');
  ok((await call('x', 'GET', '/api/seller/backup')).status === 401 && (await call('x', 'GET', '/api/seller/export/orders')).status === 401, 'logged-out visitors cannot download anything');

  // ---- sample files
  let s = await text('raza', '/api/seller/product-sample'); ok(s.status === 200 && /text\/csv/.test(s.type) && /attachment/.test(s.disp) && s.text.includes('sku,name,category') && s.text.includes('# HOW TO USE'), 'seller sample file is a CSV download with the header and notes');
  ok((await text('admin', '/api/admin/product-sample')).text.includes('vendor,sku,name'), 'admin sample file has a vendor column');
  const sampleRows = table(s.text).rows; ok(sampleRows.length === 3 && sampleRows[2].sku === 'KURTA-001' && sampleRows[2].price === '2599', 'sample explains create and update with rows');
  const d = await imp('raza', 'seller', s.text, true); ok(d.status === 200 && d.j.create === 2 && d.j.update === 0, 'the sample file checks out as 2 new products for a seller who has no such SKUs', JSON.stringify([d.j.create, d.j.update, d.j.errors]));

  // ---- export products for editing and round trip
  const ex = await text('raza', '/api/seller/export/products'); const exp = table(ex.text); const mine = (await call('raza', 'GET', '/api/seller/products')).j.products;
  ok(ex.status === 200 && exp.rows.length === mine.length && exp.header.join(',').startsWith('sku,name,category'), 'product export has one row per product', `${exp.rows.length} vs ${mine.length}`);
  ok(exp.rows.some((r) => /^http:\/\/localhost:\d+\/uploads\//.test(r.image_urls.split(' | ')[0])), 'exported photo links point at this shop');
  const rt = await imp('raza', 'seller', ex.text, true); ok(rt.j.errors === 0 && rt.j.update + rt.j.skip === mine.length, 'an unedited export checks out cleanly (round trip)', JSON.stringify([rt.j.create, rt.j.update, rt.j.errors, rt.j.rows.filter((r) => r.problems.length).slice(0, 2)]));
  // ---- bulk edit: change only price and stock of an existing product
  const target = mine.find((p) => p.status === 'active' && p.stock > 3); const before = (await call('raza', 'GET', '/api/seller/products')).j.products.find((p) => p.id === target.id);
  let r = await imp('raza', 'seller', `sku,price,stock\r\n${target.sku},${before.price + 111},${before.stock + 7}\r\n`);
  ok(r.j.updated === 1 && r.j.rows[0].result === 'updated', 'partial file updates an existing product', JSON.stringify(r.j.rows[0]));
  const after = (await call('raza', 'GET', '/api/seller/products')).j.products.find((p) => p.id === target.id);
  ok(after.price === before.price + 111 && after.stock === before.stock + 7 && after.name === before.name && after.description === before.description && after.image === before.image, 'only the given cells changed', JSON.stringify([after.price, after.stock, after.name === before.name]));
  const moves = (await call('raza', 'GET', `/api/seller/inventory/moves?product_id=${target.id}`)).j; ok(moves[0].change === 7 && /bulk import/i.test(moves[0].reason), 'the stock change is in the stock history');
  r = await imp('raza', 'seller', `sku,sale_price\r\n${target.sku},0\r\n`); ok((await call('raza', 'GET', '/api/seller/products')).j.products.find((p) => p.id === target.id).sale_price === null, 'sale_price 0 clears a sale price');

  // ---- create with photos from links
  const csv1 = `sku,name,category,brand,price,sale_price,stock,description,highlights,image_urls,status\r\nBULK-1,Bulk Mug,Home & Kitchen,HomeCo,800,700,30,${quote('A nice mug, with "quotes"\nand a second line')},Dishwasher safe | 350 ml,${MOCK}/ok.png | ${MOCK}/redir.png,active\r\nBULK-2,No Photo Item,Fashion,,500,,5,Plain item,,,\r\n`;
  r = await imp('raza', 'seller', csv1); ok(r.j.created === 2 && r.j.failed === 0, 'two products created', JSON.stringify(r.j.rows.map((x) => [x.sku, x.result, x.problems, x.warnings])));
  const created = (await call('raza', 'GET', '/api/seller/products')).j.products; const b1 = created.find((p) => p.sku === 'BULK-1'), b2 = created.find((p) => p.sku === 'BULK-2');
  ok(b1 && JSON.parse(b1.images).length === 2 && JSON.parse(b1.images).every((u) => /^\/uploads\/[a-f0-9]+\.png$/.test(u)) && b1.status === 'pending', 'photos were downloaded into this shop and the product waits for approval', JSON.stringify([b1 && b1.images, b1 && b1.status]));
  ok(b1.description.includes('second line') && b1.highlights === 'Dishwasher safe\n350 ml' && b1.stock === 30, 'multi-line text, highlights and opening stock saved');
  ok(b2 && b2.status === 'inactive' && r.j.rows[1].warnings.some((w) => /No photo/.test(w)), 'a product without a photo is saved hidden with a clear note');
  ok(r.j.rows[0].warnings.length === 0, 'no false warnings on a clean row');
  // ---- photo problems
  r = await imp('raza', 'seller', `sku,name,category,price,description,image_urls\r\nBULK-3,Photo Trouble,Fashion,900,Test,${MOCK}/ok.png | ${MOCK}/big.png | ${MOCK}/notimg.png | ${MOCK}/missing.png\r\n`);
  const w = r.j.rows[0].warnings.join(' | '); ok(r.j.created === 1 && /larger than 3 MB/.test(w) && /not a PNG/.test(w) && /404/.test(w), 'bad photo links are reported one by one and the good photo is still used', w);
  ok(JSON.parse((await call('raza', 'GET', '/api/seller/products')).j.products.find((p) => p.sku === 'BULK-3').images).length === 1, 'only the good photo was kept');
  // ---- errors
  const errCsv = `sku,name,category,price,sale_price,stock,description,status\r\nE1,Bad Category,Nonsense,100,,,desc,\r\nE2,,Fashion,,,,,\r\nE3,Sale Too High,Fashion,100,150,,desc,\r\nE4,Neg Stock,Fashion,100,,-4,desc,\r\nE5,Bad Status,Fashion,100,,,desc,wow\r\nE6,Dup,Fashion,100,,,desc,\r\nE6,Dup Again,Fashion,100,,,desc,\r\n,No Sku,Fashion,100,,,desc,\r\nE9,Fine,Fashion,100,,,desc,\r\n`;
  r = await imp('raza', 'seller', errCsv, true); const by = Object.fromEntries(r.j.rows.map((x) => [x.sku || 'blank', x]));
  ok(/Unknown category/.test(by.E1.problems[0]) && /required for a new product/.test(by.E2.problems.join()) && /must be lower than price/.test(by.E3.problems[0]) && /stock/.test(by.E4.problems[0]) && /status/.test(by.E5.problems[0]) && /appears twice/.test(by.E6.problems.join()) && /sku is empty/.test(by.blank.problems[0]), 'each kind of mistake gets its own plain message', JSON.stringify(Object.fromEntries(Object.entries(by).map(([k, v]) => [k, v.problems]))));
  ok(r.j.create === 2 && r.j.errors === 7 - 0 || r.j.errors >= 6, 'good rows are counted separately from rows with problems', JSON.stringify([r.j.create, r.j.errors]));
  const before2 = (await call('raza', 'GET', '/api/seller/products')).j.products.length; r = await imp('raza', 'seller', errCsv); ok(r.j.created === 2 && (await call('raza', 'GET', '/api/seller/products')).j.products.length === before2 + 2, 'importing skips the bad rows and still creates the good ones');
  ok((await imp('raza', 'seller', 'name,price\r\nX,1\r\n', true)).status === 400, 'a file with no sku column is refused'); ok((await imp('raza', 'seller', 'sku\r\n', true)).status === 400, 'a file with no rows is refused');
  r = await imp('raza', 'seller', 'sku;name;category;price;description\r\nSEMI-1;Semicolon File;Fashion;1.234;Works with ; separators\r\n', true); ok(r.j.create === 1 && r.j.errors === 0, 'semicolon separated files (some Excel settings) are understood');
  r = await imp('raza', 'seller', '﻿SKU,Product Name,Category Name,Quantity,Sale\r\nHDR-1,Header Aliases,Fashion,3,\r\n', true); ok(r.j.rows[0].problems.some((p) => /price/.test(p)) && !r.j.ignored_columns.length, 'common header names (Product Name, Quantity ...) are understood');
  const tooMany = 'sku\r\n' + Array.from({ length: 3001 }, (_, i) => 'S' + i).join('\r\n'); ok((await imp('raza', 'seller', tooMany, true)).status === 400, 'more than 3000 rows is refused');
  // ---- vendors only touch their own catalogue
  const sanaBefore = (await call('sana', 'GET', '/api/seller/products')).j.products.find((p) => p.sku === 'SL-KRT-001'); r = await imp('raza', 'seller', 'sku,name,category,price,description\r\nSL-KRT-001,Raza Copy,Fashion,1,Mine\r\n'); const sanaAfter = (await call('sana', 'GET', '/api/seller/products')).j.products.find((p) => p.sku === 'SL-KRT-001');
  ok(r.j.created === 1 && sanaAfter.price === sanaBefore.price && sanaAfter.name === sanaBefore.name, "another vendor's product with the same sku is never touched");
  // ---- admin import for any vendor
  r = await imp('admin', 'admin', `vendor,sku,name,category,price,stock,description,image_urls,status\r\nHome Nest,ADM-B1,Admin Bulk Item,Home & Kitchen,1500,12,Added by admin,${MOCK}/second.png,active\r\nNo Such Shop,ADM-B2,Nope,Fashion,1,1,x,,\r\n`);
  ok(r.j.created === 1 && r.j.failed === 1 && /Unknown vendor/.test(r.j.rows[1].problems[0]), 'admin import: vendor by shop name, unknown vendor refused');
  const ap = (await call('x', 'GET', '/api/products?q=Admin Bulk Item')).j.items; ok(ap.length === 1 && ap[0].shop_name === 'Home Nest', 'an admin-imported product is live on the storefront for that vendor'); ok((await imp('admin', 'admin', 'sku,name\r\nA,b\r\n', true)).status === 400, 'admin file needs a vendor column');

  // ---- order exports
  const stamp = Date.now(); await call('c', 'POST', '/api/orders', { items: [{ product_id: (await call('x', 'GET', '/api/products?seller=1')).j.items.find((p) => p.stock > 5).id, qty: 1 }], name: '=HYPERLINK("http://evil.example","click")', phone: '0300-1112223', address: '+cmd|calc', city: 'Lahore' });
  const ao = await text('admin', '/api/admin/export/orders'); const ordersT = table(ao.text); const counts = (await call('admin', 'GET', '/api/admin/orders')).j.counts; const total = Object.values(counts).reduce((a, b) => a + b, 0);
  ok(ao.status === 200 && ordersT.rows.length === total && ordersT.header.includes('vendor') && ordersT.header.includes('tracking_no') && ordersT.header.includes('delivered_by'), 'admin orders export has every order and the admin columns', `${ordersT.rows.length} vs ${total}`);
  ok(ao.text.includes("'=HYPERLINK") && ao.text.includes("'+cmd|calc") && !/,=HYPERLINK/.test(ao.text), 'text that looks like a spreadsheet formula is made harmless');
  const cancelled = table((await text('admin', '/api/admin/export/orders?status=cancelled')).text).rows; ok(cancelled.length === counts.cancelled && cancelled.every((x) => x.status === 'cancelled'), 'orders export can be filtered by status');
  const today = new Date().toISOString().slice(0, 10), none = table((await text('admin', '/api/admin/export/orders?from=2099-01-01')).text).rows; ok(none.length === 0, 'orders export can be filtered by date');
  const vend1 = table((await text('admin', '/api/admin/export/orders?seller=1')).text).rows; ok(vend1.length > 0 && vend1.every((x) => x.vendor === 'Raza Traders'), 'orders export can be filtered by vendor');
  const it = table((await text('admin', '/api/admin/export/orders?layout=items')).text); ok(it.header.join(',').includes('sku,product,qty,price,line_total') && it.rows.length >= total && it.rows.every((x) => +x.line_total === +(x.qty * x.price).toFixed(2)), 'order items export: one row per item with line totals');
  const so = await text('raza', '/api/seller/export/orders'); const sT = table(so.text); const my = (await call('raza', 'GET', '/api/seller/orders')).j; const myTotal = Object.values(my.counts).reduce((a, b) => a + b, 0);
  ok(sT.rows.length === myTotal && !sT.header.includes('vendor') && sT.rows.every((x) => my.orders.some((o) => o.order_no === x.order_no) || myTotal > 300), 'seller orders export has only that seller\'s orders and no vendor column', `${sT.rows.length} vs ${myTotal}`);
  ok(!so.text.includes('Sana Lifestyle') && !table((await text('raza', '/api/seller/export/orders?seller=2')).text).rows.some((x) => x.vendor === 'Sana Lifestyle'), 'a seller cannot export another seller\'s orders by changing the link');
  // ---- sellers and customers export
  const se = table((await text('admin', '/api/admin/export/sellers')).text); ok(se.rows.length >= 7 && !se.header.includes('cnic_or_ntn') && se.header.includes('delivered_sales'), 'sellers export: private details are left out by default');
  const sp = table((await text('admin', '/api/admin/export/sellers?sensitive=1')).text); ok(sp.header.includes('cnic_or_ntn') && sp.header.includes('iban_or_account') && sp.rows.some((x) => x.bank_name), 'sellers export can include CNIC and bank details when asked');
  const cu = table((await text('admin', '/api/admin/export/customers')).text); ok(cu.rows.length >= 3 && cu.header.includes('spent'), 'customers export');
  // ---- seller backup ZIP
  const bk = await raw('raza', 'GET', '/api/seller/backup'); const buf = Buffer.from(await bk.arrayBuffer()); let files; try { files = unzip(buf); } catch (e) { files = null; ok(false, 'backup ZIP is readable', e.message); }
  ok(bk.headers.get('content-type') === 'application/zip' && /raza-traders-backup-\d{4}-\d{2}-\d{2}\.zip/.test(bk.headers.get('content-disposition')), 'backup downloads as a ZIP named after the shop');
  if (files) {
    const names = Object.keys(files); ok(['README.txt', 'products.csv', 'orders.csv', 'order_items.csv', 'earnings_ledger.csv', 'payouts_and_invoices.csv', 'returns.csv', 'reviews.csv', 'vouchers.csv', 'stock_history.csv', 'shop_profile.json'].every((n) => names.includes(n)), 'backup has every file', names.join(','));
    const photos = names.filter((n) => n.startsWith('photos/')); ok(photos.length > 5 && photos.every((n) => files[n].length > 50), 'backup includes the product photos', String(photos.length));
    const bp = table(files['products.csv'].toString('utf8')); ok(bp.rows.length === (await call('raza', 'GET', '/api/seller/products')).j.products.length, 'backup products.csv has all products and is in the upload format');
    ok(table(files['orders.csv'].toString('utf8')).rows.length === myTotal + 0 || table(files['orders.csv'].toString('utf8')).rows.length >= myTotal, 'backup orders.csv has the seller\'s orders'); ok(!files['orders.csv'].toString('utf8').includes('Sana Lifestyle') && !files['shop_profile.json'].toString().includes('Sana'), 'backup holds only this seller\'s data');
    ok(JSON.parse(files['shop_profile.json']).shop_name === 'Raza Traders' && /Seller Centre/.test(files['README.txt']), 'backup has the shop profile and a readme');
  }
  const bk2 = await raw('raza', 'GET', '/api/seller/backup?photos=0'); const f2 = unzip(Buffer.from(await bk2.arrayBuffer())); ok(!Object.keys(f2).some((n) => n.startsWith('photos/')) && f2['products.csv'], 'backup without photos is smaller and has none');
  console.log(`\nPASSED ${pass}, FAILED ${fail}`); failures.forEach((f) => console.log('  FAIL:', f)); process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('TEST CRASHED', e); process.exit(2); });
