// One-off tool: builds samples/catalog.json and samples/img/* from DummyJSON (https://dummyjson.com), a free fake-store API made for test data.
// Run once on a computer with internet:  node tools/fetch-samples.js
// The server never needs internet for this: it reads the saved samples/ folder (server/samples.js).
// These are placeholder photos for demos and testing. Replace them with each seller's own photos before a real launch.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const OUT = path.join(__dirname, '..', 'samples'), IMG = path.join(OUT, 'img');
const USD_TO_PKR = 280;
const MAX_IMAGES = 2, MAX_BYTES = 300e3;       // 2 photos per product keeps the project small

// shop -> our category -> DummyJSON product ids
const PLAN = {
  gadget: { 'Mobiles & Accessories': [123, 124, 125, 126, 128, 129, 132, 133, 134, 136], Electronics: [159, 160, 161, 78, 80, 82, 99, 100, 101, 106] },
  raza: { 'Mobiles & Accessories': [102, 109, 110, 111], 'Sports & Outdoor': [142, 144, 145, 146, 147, 140, 153, 151, 152] },
  sana: { Fashion: [177, 179, 180, 181, 185, 186, 187, 188, 189, 172, 173, 175, 176, 182, 183, 184, 194, 162, 165, 166], 'Beauty & Health': [1, 2, 3, 4, 5, 118, 120, 6, 7, 8, 9, 10] },
  urban: { Fashion: [83, 84, 85, 87, 88, 90, 91, 92, 93, 154, 155, 156, 157, 158] },
  nest: { 'Home & Kitchen': [48, 50, 51, 52, 53, 54, 56, 57, 60, 61, 63, 64, 65, 66, 67, 70, 71, 72, 73, 75, 76, 77, 43, 44, 45, 46, 13, 14] },
  basket: { Groceries: [16, 17, 19, 20, 21, 23, 24, 25, 26, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42] },
};
// The original demo products (matched by SKU) get a real photo. Where the old name no longer matches the photo, it is renamed.
const EXISTING = {
  'RT-CBL-001': { id: 104 }, 'RT-EAR-002': { id: 107 }, 'RT-SPK-003': { id: 103 }, 'RT-PWB-004': { id: 105 }, 'RT-BAT-005': { id: 143 },
  'RT-GLS-006': { id: 108, name: 'Silicone Phone Case with MagSafe' }, 'RT-BLB-007': { id: 47, name: 'LED Table Lamp 12W' },
  'SL-KRT-001': { id: 86, name: 'Men Short Sleeve Shirt' }, 'SL-LWN-002': { id: 164, name: 'Ladies Gray Summer Dress' }, 'SL-PAN-003': { id: 68 },
  'SL-SRM-004': { id: 119, name: 'Shea Butter Body Wash' }, 'SL-BLK-005': { id: 163, name: 'Girls Summer Dress', category: 'Fashion' }, 'SL-HNY-006': { id: 27 },
};

// Price points that look like a Pakistani shelf price: 559, 1,299, 14,999, 306,999
const charm = (pkr) => { const step = pkr < 1000 ? 10 : pkr < 10000 ? 50 : pkr < 100000 ? 500 : 5000; return Math.max(step, Math.round(pkr / step) * step) - 1; };
const clean = (s) => String(s || '').replace(/\s+/g, ' ').trim();

async function download(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  const buf = Buffer.from(await r.arrayBuffer());
  const head = buf.subarray(0, 12);
  const ext = head.toString('latin1', 0, 4) === 'RIFF' && head.toString('latin1', 8, 12) === 'WEBP' ? 'webp'
    : head[0] === 0x89 && head.toString('latin1', 1, 4) === 'PNG' ? 'png' : head[0] === 0xff && head[1] === 0xd8 ? 'jpg' : null;
  if (!ext) throw new Error('not an image: ' + url);          // never keep anything that is not a real image
  if (buf.length > MAX_BYTES) throw new Error(`too large (${buf.length}): ${url}`);
  const name = crypto.createHash('sha1').update(buf).digest('hex').slice(0, 24) + '.' + ext;
  fs.writeFileSync(path.join(IMG, name), buf);
  return name;
}

(async () => {
  fs.mkdirSync(IMG, { recursive: true });
  const all = (await (await fetch('https://dummyjson.com/products?limit=0')).json()).products;
  const byId = new Map(all.map((p) => [p.id, p]));
  const jobs = [];
  const base = (p) => ({ src_id: p.id, name: clean(p.title), brand: clean(p.brand), description: clean(p.description), warranty: clean(p.warrantyInformation), weight: Math.min(20, Math.max(0.1, Number(p.weight) || 0.5)),
    dimensions: p.dimensions ? `${Math.round(p.dimensions.width)} x ${Math.round(p.dimensions.depth)} x ${Math.round(p.dimensions.height)}` : '', stock: Math.max(30, p.stock || 0), images: [] });
  const products = [];
  for (const [shop, cats] of Object.entries(PLAN)) for (const [category, ids] of Object.entries(cats)) for (const id of ids) {
    const p = byId.get(id); if (!p) { console.warn('missing id', id); continue; }
    const price = charm(p.price * USD_TO_PKR), disc = Number(p.discountPercentage) || 0;
    const sale = disc >= 12 ? charm(p.price * (1 - disc / 100) * USD_TO_PKR) : null;
    const item = { ...base(p), shop, category, sku: 'SMP-' + p.id, price, sale_price: sale && sale < price ? sale : null };
    products.push(item); jobs.push([item, p]);
  }
  const existing = {};
  for (const [sku, e] of Object.entries(EXISTING)) { const p = byId.get(e.id); const item = { ...base(p), name: e.name || null, category: e.category || null }; existing[sku] = item; jobs.push([item, p]); }

  // download in small batches
  let done = 0, failed = 0;
  const queue = jobs.slice();
  await Promise.all(Array.from({ length: 8 }, async () => {
    while (queue.length) {
      const [item, p] = queue.shift(), urls = (p.images && p.images.length ? p.images : [p.thumbnail]).slice(0, MAX_IMAGES);
      for (const u of urls) { try { item.images.push(await download(u)); } catch (e) { failed++; console.warn('skip image:', e.message); } }
      if (++done % 25 === 0) console.log(`${done}/${jobs.length} products done`);
    }
  }));
  const usable = products.filter((p) => p.images.length), dropped = products.length - usable.length;
  for (const p of usable) {
    const hl = []; if (p.brand) hl.push('Brand: ' + p.brand); if (p.warranty && !/^no warranty/i.test(p.warranty)) hl.push(p.warranty);
    if (p.dimensions) hl.push(`Package size: ${p.dimensions} cm`); hl.push('Easy 7-day returns', 'Cash on delivery available'); p.highlights = hl.join('\n');
    p.box_contents = '1 x ' + p.name;
  }
  fs.writeFileSync(path.join(OUT, 'catalog.json'), JSON.stringify({ source: 'DummyJSON sample data (https://dummyjson.com). Placeholder photos for demos and testing.', fetched: new Date().toISOString().slice(0, 10), usd_to_pkr: USD_TO_PKR, products: usable, existing }, null, 1));
  const size = fs.readdirSync(IMG).reduce((a, f) => a + fs.statSync(path.join(IMG, f)).size, 0);
  console.log(`Done: ${usable.length} products (${dropped} dropped, ${failed} images skipped), ${fs.readdirSync(IMG).length} image files, ${(size / 1e6).toFixed(1)} MB`);
})().catch((e) => { console.error(e); process.exit(1); });
