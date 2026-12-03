// Storefront ranking engine. Decides the order of products everywhere: search, categories, home sections, recommendations.
//
// Every live product gets a score built from the signals big marketplaces use:
//   sales      recent sales count most (last 7 and 30 days), lifetime sales count a little
//   conversion orders per product-page view (only once a product has enough views to judge)
//   rating     Bayesian average, so one 5-star review does not beat fifty 4.6-star reviews
//   seller     ships on time, few seller cancellations, few returns
//   content    photos, highlights, a real description
//   freshness  new listings get a short boost so they can be discovered
//   deal       discounted products get a small boost
//   stock      low stock is pushed down a little, out of stock goes to the bottom
// Search adds a text-relevance score on top (name > brand > category > description).
const { q } = require('./db');

const WEIGHTS = { sold7: 2.2, sold30: 2.6, sold: 1.0, conversion: 12, rating: 2.0, ontime: 1.5, cancel: 5, returns: 4, photo: 0.25, highlights: 0.3, description: 0.2, fresh: 1.5, deal: 1.5, lowStock: 0.4 };
const iso = (daysAgo) => new Date(Date.now() - daysAgo * 864e5).toISOString();
const byId = (rows) => new Map(rows.map((r) => [r.id, r]));
const r2 = (n) => Math.round(n * 100) / 100;
const imageCount = (p) => { try { return JSON.parse(p.images || '[]').length || (p.image ? 1 : 0); } catch { return p.image ? 1 : 0; } };
const offPct = (p) => (p.sale_price && p.sale_price < p.price ? (1 - p.sale_price / p.price) * 100 : 0);
const priceOf = (p) => (p.sale_price && p.sale_price < p.price ? p.sale_price : p.price);

let cache = null, cachedAt = 0;
const invalidate = () => { cache = null; };
function catalog() {
  if (cache && Date.now() - cachedAt < 15000) return cache;
  const rows = q(`SELECT p.id,p.name,p.price,p.sale_price,p.stock,p.low_stock_at,p.image,p.images,p.highlights,p.warranty,p.box_contents,p.dimensions,p.weight_kg,p.brand,
      p.category_id,p.seller_id,p.description,p.sku,COALESCE(p.views,0) views,p.created_at, s.shop_name, c.name category, c.icon,
      (SELECT ROUND(AVG(rating),1) FROM reviews WHERE product_id=p.id) rating, (SELECT COUNT(*) FROM reviews WHERE product_id=p.id) review_count
    FROM products p JOIN sellers s ON s.id=p.seller_id JOIN categories c ON c.id=p.category_id WHERE p.status='active' AND s.status='active'`);
  const sales = byId(q(`SELECT i.product_id id, SUM(i.qty) sold, COUNT(DISTINCT o.id) orders,
      SUM(CASE WHEN o.created_at>=? THEN i.qty ELSE 0 END) sold30, SUM(CASE WHEN o.created_at>=? THEN i.qty ELSE 0 END) sold7
    FROM order_items i JOIN orders o ON o.id=i.order_id WHERE o.status NOT IN ('cancelled','failed_delivery','returned') GROUP BY i.product_id`, iso(30), iso(7)));
  const sellers = byId(q(`SELECT seller_id id, COUNT(*) total, SUM(status='cancelled' AND cancelled_by='seller') cancelled, SUM(status='returned') returned,
      SUM(rts_at IS NOT NULL) processed, SUM(rts_at IS NOT NULL AND rts_at<=sla_at) ontime FROM orders GROUP BY seller_id`));
  const allRatings = rows.filter((p) => p.review_count), mean = allRatings.length ? allRatings.reduce((a, p) => a + p.rating, 0) / allRatings.length : 4;
  for (const p of rows) {
    const s = sales.get(p.id) || { sold: 0, orders: 0, sold30: 0, sold7: 0 }, sl = sellers.get(p.seller_id) || { total: 0 };
    Object.assign(p, { sold: s.sold, sold30: s.sold30, sold7: s.sold7, off: Math.round(offPct(p)), now: priceOf(p) });
    p.bayes = (5 * mean + (p.rating || 0) * p.review_count) / (5 + p.review_count);            // pulled toward the site average until reviews pile up
    const ageDays = (Date.now() - new Date(p.created_at).getTime()) / 864e5, W = WEIGHTS;
    const f = {
      sales: Math.log1p(s.sold7) * W.sold7 + Math.log1p(s.sold30) * W.sold30 + Math.log1p(s.sold) * W.sold,
      conversion: p.views >= 20 ? Math.min(s.orders / p.views, 0.5) * W.conversion : 0,
      rating: (p.bayes - 3.5) * W.rating,
      seller: sl.total >= 3 ? (sl.processed ? sl.ontime / sl.processed : 1) * W.ontime - (sl.cancelled / sl.total) * W.cancel - (sl.returned / sl.total) * W.returns : W.ontime * 0.7,
      content: Math.min(imageCount(p), 4) * W.photo + (p.highlights ? W.highlights : 0) + ((p.description || '').length > 80 ? W.description : 0),
      freshness: ageDays < 14 ? W.fresh * (1 - ageDays / 14) : 0,
      deal: (p.off / 100) * W.deal,
      stock: p.stock <= 0 ? -100 : p.stock <= p.low_stock_at ? -W.lowStock : 0,
    };
    p.factors = Object.fromEntries(Object.entries(f).map(([k, v]) => [k, r2(v)]));
    p.score = r2(Object.values(f).reduce((a, b) => a + b, 0));
  }
  cache = rows.sort((a, b) => b.score - a.score); cachedAt = Date.now();
  cache.forEach((p, i) => { p.rank = i + 1; });
  return cache;
}

// What the storefront is allowed to see (no internal factors).
const FIELDS = ['id', 'name', 'price', 'sale_price', 'now', 'off', 'stock', 'image', 'images', 'brand', 'category_id', 'category', 'icon', 'seller_id', 'shop_name', 'rating', 'review_count', 'sold', 'sold7'];
const card = (p) => Object.fromEntries(FIELDS.map((k) => [k, p[k]]));

// Text relevance for search. Returns 0 when the product does not match every word.
function relevance(p, words) {
  const name = p.name.toLowerCase(), brand = (p.brand || '').toLowerCase(), cat = p.category.toLowerCase(), body = ((p.description || '') + ' ' + (p.highlights || '') + ' ' + p.shop_name).toLowerCase();
  let score = 0;
  for (const w of words) {
    const inName = name.includes(w), wordStart = new RegExp('(^|[^a-z0-9])' + w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).test(name);
    const s = (wordStart ? 6 : inName ? 4 : 0) + (brand.includes(w) ? 3 : 0) + (cat.includes(w) ? 2.5 : 0) + (body.includes(w) ? 1 : 0);
    if (!s) return 0;
    score += s;
  }
  if (name.includes(words.join(' '))) score += 5;       // the exact phrase appears in the name
  if (name.startsWith(words[0])) score += 2;
  return score;
}

const SORTS = {
  best: (a, b) => b.score - a.score,
  popular: (a, b) => b.sold - a.sold || b.score - a.score,
  rating: (a, b) => b.bayes - a.bayes || b.review_count - a.review_count,
  new: (a, b) => b.id - a.id,
  price_asc: (a, b) => a.now - b.now,
  price_desc: (a, b) => b.now - a.now,
};
function list(f = {}) {
  let rows = catalog();
  if (f.category) rows = rows.filter((p) => p.category_id === Number(f.category));
  if (f.seller) rows = rows.filter((p) => p.seller_id === Number(f.seller));
  if (f.deals) rows = rows.filter((p) => p.off > 0);
  if (f.instock) rows = rows.filter((p) => p.stock > 0);
  if (f.min) rows = rows.filter((p) => p.now >= Number(f.min));
  if (f.max) rows = rows.filter((p) => p.now <= Number(f.max));
  if (f.rating) rows = rows.filter((p) => (p.rating || 0) >= Number(f.rating));
  const words = String(f.q || '').toLowerCase().split(/\s+/).filter(Boolean).slice(0, 6);
  if (words.length) {
    rows = rows.map((p) => ({ p, rel: relevance(p, words) })).filter((x) => x.rel > 0);
    // Relevance leads, the quality score breaks ties between equally relevant products; sold-out items sink.
    rows.sort((a, b) => (b.p.stock > 0) - (a.p.stock > 0) || (b.rel * 2 + b.p.score) - (a.rel * 2 + a.p.score));
    rows = rows.map((x) => x.p);
    if (f.sort && f.sort !== 'best' && SORTS[f.sort]) rows = [...rows].sort(SORTS[f.sort]);
  } else rows = [...rows].sort(SORTS[f.sort] || (f.deals ? (a, b) => b.off * 0.15 + b.score - (a.off * 0.15 + a.score) : SORTS.best));
  const page = Math.max(1, parseInt(f.page, 10) || 1), size = 24;
  return { total: rows.length, page, pages: Math.ceil(rows.length / size) || 1, items: rows.slice((page - 1) * size, page * size).map(card) };
}

const inStock = () => catalog().filter((p) => p.stock > 0);
const top = (rows, n = 8) => rows.slice(0, n).map(card);
const home = () => {
  const live = inStock();
  return {
    flash: top(live.filter((p) => p.off > 0).sort((a, b) => b.off * 0.15 + b.score - (a.off * 0.15 + a.score))),
    trending: top(live.filter((p) => p.sold7 > 0).sort((a, b) => b.sold7 - a.sold7 || b.score - a.score)),
    best: top([...live].sort((a, b) => b.sold30 - a.sold30 || b.sold - a.sold), 6),
    top_rated: top(live.filter((p) => p.review_count > 0).sort(SORTS.rating)),
    fresh: top([...live].sort(SORTS.new)),
    for_you: top(live, 12),
  };
};
const find = (id) => catalog().find((p) => p.id === Number(id));
// Same category, close in price, best score first.
function similar(p, n = 6) {
  return top(inStock().filter((x) => x.id !== p.id && x.category_id === p.category_id)
    .sort((a, b) => (b.score - Math.abs(Math.log(b.now / p.now)) * 2) - (a.score - Math.abs(Math.log(a.now / p.now)) * 2)), n);
}
// "Customers also bought": products that appear in the same customers' orders.
function alsoBought(p, n = 6) {
  const counts = byId(q(`SELECT i2.product_id id, COUNT(DISTINCT o2.customer_id) n FROM order_items i1 JOIN orders o1 ON o1.id=i1.order_id
      JOIN orders o2 ON o2.customer_id=o1.customer_id JOIN order_items i2 ON i2.order_id=o2.id
    WHERE i1.product_id=? AND i2.product_id<>? GROUP BY i2.product_id`, p.id, p.id));
  return top(inStock().filter((x) => counts.has(x.id)).sort((a, b) => counts.get(b.id).n - counts.get(a.id).n || b.score - a.score), n);
}
const moreFromShop = (p, n = 6) => top(inStock().filter((x) => x.id !== p.id && x.seller_id === p.seller_id), n);
// Personal picks from what the shopper looked at: favour those categories and shops, skip what they already saw.
function recommended(viewedIds, n = 12) {
  const seen = new Set(viewedIds), cats = new Map(), shops = new Map();
  viewedIds.forEach((id, i) => { const p = find(id); if (!p) return; const w = 1 / (i + 1); cats.set(p.category_id, (cats.get(p.category_id) || 0) + w); shops.set(p.seller_id, (shops.get(p.seller_id) || 0) + w); });
  const boost = (p) => p.score + (cats.get(p.category_id) || 0) * 6 + (shops.get(p.seller_id) || 0) * 2;
  return top(inStock().filter((p) => !seen.has(p.id)).sort((a, b) => boost(b) - boost(a)), n);
}
function suggest(text) {
  const words = String(text || '').toLowerCase().split(/\s+/).filter(Boolean).slice(0, 6);
  if (!words.length) return { products: [], categories: [] };
  const hits = catalog().map((p) => ({ p, rel: relevance(p, words) })).filter((x) => x.rel > 0).sort((a, b) => b.rel * 2 + b.p.score - (a.rel * 2 + a.p.score));
  const cats = new Map(); for (const { p } of hits) if (!cats.has(p.category_id)) cats.set(p.category_id, { id: p.category_id, name: p.category, icon: p.icon });
  return { products: hits.slice(0, 6).map((x) => card(x.p)), categories: [...cats.values()].slice(0, 3) };
}

module.exports = { catalog, list, home, find, card, similar, alsoBought, moreFromShop, recommended, suggest, invalidate, WEIGHTS };
