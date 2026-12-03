// Customer storefront: home, browse, product page, cart, checkout (cash on delivery), order tracking, returns, reviews.
// Product order everywhere comes from the server's ranking engine (server/ranking.js).
let USER = null, SITE = { categories: [] }, VOUCHER = '', TIMERS = [];
const store = (key, fallback) => { try { return JSON.parse(localStorage.getItem(key)) || fallback; } catch { return fallback; } };
const save = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* private mode */ } };
const cart = {
  get: () => store('cart', []),
  set(items) { save('cart', items); drawNav(); },
  add(id, qty = 1) { const c = this.get(), l = c.find((x) => x.product_id === id); if (l) l.qty += qty; else c.push({ product_id: id, qty }); this.set(c); const b = $('.cartbtn'); if (b) b.classList.add('bump'); },
  count() { return this.get().reduce((a, l) => a + l.qty, 0); },
};
const viewed = { get: () => store('viewed', []), add(id) { save('viewed', [id, ...this.get().filter((x) => x !== id)].slice(0, 20)); } };
function drawNav() {
  $('#nav').innerHTML = (USER ? `<a href="#/orders">My orders</a><a href="#" data-act="logout" data-role="customer" title="Log out">Hi, ${esc(USER.name.split(' ')[0])}</a>` : '<a href="#/login">Log in</a><a href="#/register">Sign up</a>') +
    `<a class="cartbtn" href="#/cart">🛒 Cart <b>${cart.count()}</b></a>`;
}

/* ---------- building blocks ---------- */
const hue = (p) => ((p.category_id || 1) * 47 + 200) % 360;
const pimg = (p, cls = '') => `<div class="pimg ${cls}" style="--h:${hue(p)}">${p.image ? `<img src="${esc(p.image)}" alt="${esc(p.name)}" loading="lazy">` : `<span>${esc(p.icon || '🛍')}</span>`}</div>`;
const pr = (p) => `<span class="pr">${money(p.now)}${p.off ? `<s>${money(p.price)}</s>` : ''}</span>`;
const meta = (p) => `${p.review_count ? `<span class="stars">★</span> ${p.rating} (${p.review_count})` : 'New'} · ${p.sold7 >= 2 ? `<span class="hot">🔥 ${p.sold7} sold this week</span>` : `${p.sold} sold`}`;
const pcard = (p, rank) => `<a class="pc" href="#/p/${p.id}">${pimg(p)}${p.stock > 0 ? (p.off ? `<span class="stamp">-${p.off}%</span>` : '') : '<span class="soldout">Sold out</span>'}${rank ? `<span class="rk">#${rank}</span>` : ''}
  <div class="pc-body"><small>${esc(p.shop_name)}</small><h4>${esc(p.name)}</h4>${pr(p)}<small>${meta(p)}</small></div>
  ${p.stock > 0 ? `<button class="pc-add" data-act="quickAdd" data-id="${p.id}" title="Add to cart" aria-label="Add to cart">+</button>` : ''}</a>`;
const sec = (title, sub, body, link = '') => `<section class="sec"><div class="sechead"><div><h2>${title}</h2><p>${sub}</p></div>${link}</div>${body}</section>`;
const row = (items, ranked) => `<div class="scroller">${items.map((p, i) => pcard(p, ranked ? i + 1 : 0)).join('')}</div>`;
const shopCard = (s, i = 0) => `<a class="shop" href="#/browse?seller=${s.id}" style="--h:${(i * 67 + 265) % 360}"><div class="roof"></div><div class="av">${esc(s.shop_name[0].toUpperCase())}</div><h3>${esc(s.shop_name)} <span class="badge v">✓ Verified</span></h3>
  <p>${esc(s.city || 'Pakistan')}${s.main_category ? ' · ' + esc(s.main_category) : ''}</p><p>${s.rating ? `<span class="stars">★</span> ${s.rating} · ` : ''}${s.products} products · ${s.sold} orders delivered</p></a>`;
actions.quickAdd = (d) => { cart.add(Number(d.id), 1); toast('Added to cart 🛒'); };

// Applies what the admin edits in Admin > Storefront: shop name and logo, announcement bar, footer (pages, contact, social links) and search-engine text.
function applySite() {
  document.title = SITE.seo.title || SITE.name; const md = $('#metadesc'); if (md && SITE.seo.description) md.content = SITE.seo.description;
  $('#logo').textContent = SITE.name; $('#logoicon').textContent = SITE.logo_emoji;
  const a = SITE.announcement, box = $('#announce');
  box.hidden = !a.text; box.innerHTML = a.text ? (a.link ? `<a href="${esc(a.link)}">${esc(a.text)}</a>` : `<span>${esc(a.text)}</span>`) : '';
  const c = SITE.contact, s = SITE.social, wa = String(s.whatsapp || '').replace(/\D/g, ''), links = [s.facebook && `<a class="inl" href="${esc(s.facebook)}" target="_blank" rel="noopener">Facebook</a>`, s.instagram && `<a class="inl" href="${esc(s.instagram)}" target="_blank" rel="noopener">Instagram</a>`, wa && `<a class="inl" href="https://wa.me/${wa}" target="_blank" rel="noopener">WhatsApp</a>`].filter(Boolean);
  $('#ftin').innerHTML = `<div><h4>${esc(SITE.name)}</h4><p>${esc(SITE.footer_text || "Pakistan's marketplace of verified sellers. Pay cash when your parcel arrives, return it easily if you change your mind.")}</p>
      ${c.phone || c.email || c.address ? `<p style="margin-top:10px">${c.phone ? `📞 <a class="inl" href="tel:${esc(c.phone)}">${esc(c.phone)}</a><br>` : ''}${c.email ? `✉️ <a class="inl" href="mailto:${esc(c.email)}">${esc(c.email)}</a><br>` : ''}${c.address ? `📍 ${esc(c.address)}` : ''}</p>` : ''}
      ${links.length ? `<p style="margin-top:8px">${links.join(' · ')}</p>` : ''}</div>
    <div><h4>Shop</h4><a href="#/">Home</a><a href="#/browse?deals=1">Flash deals</a><a href="#/browse?sort=popular">Best sellers</a><a href="#/orders">My orders</a></div>
    <div><h4>Help &amp; info</h4>${SITE.footer_pages.map((p) => `<a href="#/page/${esc(p.slug)}">${esc(p.title)}</a>`).join('')}<a href="/seller">Sell on ${esc(SITE.name)}</a></div>`;
}

(async function boot() {
  SITE = await api('/api/site');
  try { USER = (await api('/api/session')).user; } catch { USER = null; }
  applySite();
  $('#catbar').innerHTML = `<a href="#/browse?deals=1">⚡ Flash deals</a><a href="#/browse?sort=popular">🏆 Best sellers</a>` + SITE.categories.filter((c) => c.products).map((c) => `<a data-cat="${c.id}" href="#/browse?category=${c.id}">${esc(c.icon || '')} ${esc(c.name)}</a>`).join('');
  onAuthFail = () => { USER = null; drawNav(); location.hash = '/login'; };
  afterRender = (path) => {
    TIMERS.forEach(clearInterval); TIMERS = []; $('#sugg').hidden = true; if (path === '/') startHome();
    document.body.classList.toggle('hasbuy', path.startsWith('/p/'));                       // room for the sticky buy bar on phones
    document.querySelectorAll('#catbar [data-cat]').forEach((a) => a.classList.toggle('on', location.hash.includes('category=' + a.dataset.cat)));
  };
  const toTop = $('#totop'); window.addEventListener('scroll', () => { toTop.hidden = window.scrollY < 700; }, { passive: true });
  toTop.addEventListener('click', () => window.scrollTo({ top: 0, behavior: 'smooth' }));
  drawNav(); render();
})();

/* ---------- search with live suggestions ---------- */
forms.storeSearch = (v) => { $('#sugg').hidden = true; location.hash = '/browse' + qs({ q: v.q.trim() }); };
let suggTimer;
$('#q').addEventListener('input', (e) => {
  clearTimeout(suggTimer); const text = e.target.value.trim(), box = $('#sugg');
  if (text.length < 2) { box.hidden = true; return; }
  suggTimer = setTimeout(async () => {
    const s = await api('/api/suggest' + qs({ q: text })).catch(() => null); if (!s || $('#q').value.trim() !== text) return;
    box.innerHTML = s.categories.map((c) => `<a href="#/browse${qs({ q: text, category: c.id })}">${esc(c.icon || '🔎')} <span>"${esc(text)}" in <b>${esc(c.name)}</b></span></a>`).join('') +
      s.products.map((p) => `<a href="#/p/${p.id}">${pimg(p)}<span>${esc(p.name)}</span><small>${money(p.now)}</small></a>`).join('') || '<a>No matches. Press Enter to search anyway.</a>';
    box.hidden = false;
  }, 180);
});
document.addEventListener('click', (e) => { if (!e.target.closest('.searchwrap')) $('#sugg').hidden = true; });

/* ---------- home ---------- */
// Banners come from Admin > Storefront > Banners. With none switched on, the standard three slides are used.
const STANDARD_BANNERS = [{ title: 'Big deals. Tiny prices.', subtitle: 'Fresh discounts from verified sellers every day. Grab them before the clock runs out.', button_text: 'Shop the deals', link: '#/browse?deals=1', theme: 'violet' },
  { title: 'What everyone is buying now', subtitle: 'The products flying off the shelves this week, ranked by real orders.', button_text: "See what's hot", link: '#/browse?sort=popular', theme: 'pink' },
  { title: 'Pay when it arrives.', subtitle: 'No card needed. Check your parcel, pay the rider, and return it if it is not right.', button_text: 'Start shopping', link: '#/browse', theme: 'mint' }];
const slideHtml = (b, i, h, art) => {
  const words = b.title.trim().split(/\s+/), k = words.length >= 4 ? 2 : 1, title = (words.length > k ? esc(words.slice(0, -k).join(' ')) + ' ' : '') + `<mark>${esc(words.slice(-k).join(' '))}</mark>`;
  const right = b.image ? `<div class="bimg"><img src="${esc(b.image)}" alt=""></div>` : i % 3 === 0 ? art(h.flash) : i % 3 === 1 ? art(h.trending.length ? h.trending : h.best) : '<div class="blob">📦</div>';
  return `<div class="slide t-${esc(b.theme)} ${i ? '' : 'on'}"><div><h1>${title}</h1>${b.subtitle ? `<p>${esc(b.subtitle)}</p>` : ''}${b.button_text && b.link ? `<a class="btn sun" href="${esc(b.link)}">${esc(b.button_text)}</a>` : ''}</div>${right}</div>`;
};
route('/', async () => {
  const [h, picks] = await Promise.all([api('/api/home'), api('/api/recommended' + qs({ viewed: viewed.get().join(',') }))]);
  if (h.recent.length) { const t = h.recent.map((r) => `<span>🛒 <b>${esc(r.name)}</b> in ${esc(r.city)} bought ${esc(r.product)}</span>`).join(''); $('#ticker').innerHTML = `<div>${t}${t}</div>`; }
  const [top, ...rest] = h.best, art = (list) => `<div class="art">${list.slice(0, 3).map((p) => `<a href="#/p/${p.id}">${pimg(p)}<b>${esc(p.name)}</b>${pr(p)}</a>`).join('')}</div>`;
  const seen = viewed.get().length, on = SITE.home_sections, banners = h.banners.length ? h.banners : STANDARD_BANNERS;
  return `<div class="hero3" id="hero">${banners.map((b, i) => slideHtml(b, i, h, art)).join('')}
      ${banners.length > 1 ? `<div class="dots">${banners.map((_, i) => `<button class="${i ? '' : 'on'}" data-act="slide" data-i="${i}" aria-label="Slide ${i + 1}"></button>`).join('')}</div>` : ''}</div>
    <div class="perks"><div><i>💵</i><span><b>Cash on delivery</b><small>Pay when you receive it</small></span></div><div><i>↩️</i><span><b>${SITE.return_days}-day returns</b><small>Changed your mind? Send it back</small></span></div>
      <div><i>🛡️</i><span><b>Verified sellers</b><small>ID and bank checked for every shop</small></span></div><div><i>🚚</i><span><b>${SITE.free_shipping_over ? 'Free delivery' : 'Fast delivery'}</b><small>${SITE.free_shipping_over ? `On orders above ${money(SITE.free_shipping_over)} per shop` : 'All over Pakistan'}</small></span></div></div>
    ${on.flash && h.flash.length ? `<section class="flash"><div class="sechead"><div><h2>⚡ Flash sale</h2><p style="color:var(--ink)">Today's biggest price drops. Ends at midnight.</p></div>
      <div class="clock">Ends in <b id="cdh">00</b>:<b id="cdm">00</b>:<b id="cds">00</b></div></div>${row(h.flash)}</section>` : ''}
    ${on.categories ? sec('Shop by <em>category</em>', 'Busiest categories first', `<div class="cats2">${SITE.categories.filter((c) => c.products).map((c, i) => `<a class="cat" style="--h:${(i * 47 + 40) % 360}" href="#/browse?category=${c.id}"><i>${esc(c.icon || '🛍')}</i>${esc(c.name)}<small>${c.products} products</small></a>`).join('')}</div>`) : ''}
    ${on.trending && h.trending.length ? sec('🔥 <em>Trending</em> now', 'Most ordered in the last 7 days', row(h.trending, true), '<a class="btn ghost sm" href="#/browse?sort=popular">See all</a>') : ''}
    ${on.best && top ? sec('🏆 <em>Best sellers</em>', 'The products people keep coming back for', `<div class="best"><a class="top" href="#/p/${top.id}"><span class="medal">1</span>${pimg(top)}<h3>${esc(top.name)}</h3>${pr(top)}<small>${meta(top)} · ${esc(top.shop_name)}</small></a>
      <div class="rows">${rest.map((p, i) => `<a class="rowp" href="#/p/${p.id}"><span class="medal">${i + 2}</span>${pimg(p)}<div><b>${esc(p.name)}</b><small>${meta(p)}</small></div>${pr(p)}</a>`).join('')}</div></div>`) : ''}
    ${on.top_rated && h.top_rated.length ? sec('⭐ <em>Top rated</em>', 'Loved by the people who bought them', row(h.top_rated), '<a class="btn ghost sm" href="#/browse?sort=rating">See all</a>') : ''}
    ${on.shops && h.shops.length ? sec('🏪 Popular <em>shops</em>', 'Verified sellers with the most happy customers', `<div class="shops">${h.shops.map(shopCard).join('')}</div>`) : ''}
    ${on.picks ? sec(seen ? '✨ Picked <em>for you</em>' : '✨ <em>Recommended</em>', seen ? 'Based on what you looked at recently' : 'The best of the whole marketplace', `<div class="pgrid">${picks.map((p) => pcard(p)).join('')}</div>`, '<a class="btn ghost sm" href="#/browse">Browse everything</a>') : ''}
    ${on.fresh ? sec('🆕 <em>Just landed</em>', 'The newest listings', row(h.fresh)) : ''}
    <div class="cta"><div><h2>Got something to sell?</h2><p>Open your shop on ${esc(SITE.name)} and reach buyers all over Pakistan.</p></div><a class="btn sun" href="/seller">Open your shop</a></div>`;
});
function showSlide(i) { document.querySelectorAll('#hero .slide').forEach((s, n) => s.classList.toggle('on', n === i)); document.querySelectorAll('#hero .dots button').forEach((b, n) => b.classList.toggle('on', n === i)); }
actions.slide = (d) => showSlide(Number(d.i));
function startHome() {
  const count = document.querySelectorAll('#hero .slide').length; let i = 0;
  if (count > 1) TIMERS.push(setInterval(() => { if ($('#hero') && !$('#hero').matches(':hover')) showSlide(i = (i + 1) % count); }, 5000));
  const tick = () => { if (!$('#cdh')) return; const end = new Date(); end.setHours(24, 0, 0, 0); const s = Math.max(0, Math.floor((end - Date.now()) / 1000)), two = (n) => String(n).padStart(2, '0');
    $('#cdh').textContent = two(Math.floor(s / 3600)); $('#cdm').textContent = two(Math.floor(s / 60) % 60); $('#cds').textContent = two(s % 60); };
  tick(); TIMERS.push(setInterval(tick, 1000));
}

/* ---------- information pages (About, Privacy ...): edited in Admin > Storefront > Pages ---------- */
route('/page/:slug', async (p) => {
  const pg = await api('/api/pages/' + encodeURIComponent(p.slug)).catch(() => null);
  if (!pg) return '<div class="empty" style="padding:50px 20px"><div style="font-size:48px">📄</div><h2>Page not found</h2><a class="btn" href="#/">Back to the shop</a></div>';
  return `<article class="card cms"><h1>${esc(pg.title)}</h1>${markdown(String(pg.body).replace(/^\s*#\s+[^\n]*\n+/, ''))}<p class="muted"><small>Last updated ${day(pg.updated_at)}</small></p></article>`;
});

/* ---------- browse / search / shop ---------- */
const SORTS = [['', 'Best match'], ['popular', 'Best selling'], ['rating', 'Top rated'], ['new', 'Newest'], ['price_asc', 'Price: low to high'], ['price_desc', 'Price: high to low']];
route('/browse', async (_, qy) => {
  const res = await api('/api/products' + qs(qy)), link = (o) => '#/browse' + qs({ ...qy, page: '', ...o });
  const cat = SITE.categories.find((c) => c.id == qy.category), shop = qy.seller ? await api('/api/shops/' + qy.seller).catch(() => null) : null;
  const title = qy.q ? `Results for "${esc(qy.q)}"` : cat ? `${esc(cat.icon || '')} ${esc(cat.name)}` : shop ? esc(shop.shop_name) : qy.deals ? '⚡ Flash deals' : 'All products';
  const toggle = (key, text) => `<a class="${qy[key] ? 'on' : ''}" href="${link({ [key]: qy[key] ? '' : 1 })}">${text}<span>${qy[key] ? '✓' : ''}</span></a>`;
  return `<p class="crumb"><a href="#/">Home</a> › ${title}</p>
    ${shop ? `<div class="sellerbox" style="margin-bottom:18px"><div class="av">${esc(shop.shop_name[0].toUpperCase())}</div><div><b style="font-size:19px">${esc(shop.shop_name)}</b> <span class="badge v">✓ Verified</span><br>
      <small>${esc(shop.city || '')} · ${shop.rating ? `★ ${shop.rating} · ` : ''}${shop.products} products · ${shop.sold} orders delivered</small></div></div>` : ''}
    <div class="browse"><aside class="filters2"><h4>Category</h4><a class="${qy.category ? '' : 'on'}" href="${link({ category: '' })}">All categories</a>
        ${SITE.categories.filter((c) => c.products).map((c) => `<a class="${qy.category == c.id ? 'on' : ''}" href="${link({ category: c.id })}">${esc(c.icon || '')} ${esc(c.name)}<span>${c.products}</span></a>`).join('')}
        <h4>Price (Rs.)</h4><form data-form="price" class="pricerow"><input name="min" type="number" min="0" placeholder="Min" value="${esc(qy.min || '')}"><input name="max" type="number" min="0" placeholder="Max" value="${esc(qy.max || '')}"><button class="btn sm">Go</button></form>
        <h4>Show only</h4>${toggle('deals', '⚡ On sale')}${toggle('instock', '📦 In stock')}<a class="${qy.rating ? 'on' : ''}" href="${link({ rating: qy.rating ? '' : 4 })}">⭐ 4 stars &amp; up<span>${qy.rating ? '✓' : ''}</span></a>
        ${Object.keys(qy).some((k) => !['sort', 'page'].includes(k)) ? '<h4></h4><a href="#/browse">✕ Clear all filters</a>' : ''}</aside>
      <div><div class="sechead"><div><h2>${title}</h2><p>${res.total} product${res.total === 1 ? '' : 's'} found</p></div>
          <div class="pills">${SORTS.map(([v, t]) => `<a class="${(qy.sort || '') === v ? 'on' : ''}" href="${link({ sort: v })}">${t}</a>`).join('')}</div></div>
        ${res.items.length ? `<div class="pgrid">${res.items.map((p) => pcard(p)).join('')}</div>` : '<div class="empty" style="padding:50px 20px"><div style="font-size:54px">🔍</div><h3>Nothing matched</h3><p>Try a different word or <a href="#/browse">browse everything</a>.</p></div>'}
        ${res.pages > 1 ? `<div class="pills" style="justify-content:center;margin-top:22px">${Array.from({ length: res.pages }, (_, i) => `<a class="${res.page === i + 1 ? 'on' : ''}" href="#/browse${qs({ ...qy, page: i + 1 })}">${i + 1}</a>`).join('')}</div>` : ''}</div></div>`;
});
forms.price = (v) => { const qy = Object.fromEntries(new URLSearchParams(location.hash.split('?')[1] || '')); location.hash = '/browse' + qs({ ...qy, page: '', min: v.min, max: v.max }); };

/* ---------- product page ---------- */
route('/p/:id', async (p) => {
  const d = await api('/api/products/' + p.id), imgs = parseImages(d), hl = lines(d.highlights); viewed.add(d.id);
  return `<p class="crumb"><a href="#/">Home</a> › <a href="#/browse?category=${d.category_id}">${esc(d.category)}</a> › ${esc(d.name)}</p>
    <div class="pdp2"><div class="gal"><div class="pimg main" id="mainimg" style="--h:${hue(d)}">${imgs[0] ? `<img src="${esc(imgs[0])}" alt="${esc(d.name)}">` : `<span>${esc(d.icon || '🛍')}</span>`}</div>
        ${imgs.length > 1 ? `<div class="thumbs">${imgs.map((u, i) => `<img class="${i ? '' : 'on'}" src="${esc(u)}" alt="" data-act="showImg" data-src="${esc(u)}">`).join('')}</div>` : ''}</div>
      <div><small class="muted">${d.brand ? esc(d.brand) + ' · ' : ''}${esc(d.category)}</small><h1>${esc(d.name)}</h1>
        <p>${d.review_count ? `${stars(d.rating)} <b>${d.rating}</b> (${d.review_count} reviews)` : '<span class="muted">No reviews yet</span>'} · ${d.sold} sold${d.sold7 >= 2 ? ` · <span class="hot">🔥 ${d.sold7} this week</span>` : ''}</p>
        <p><span class="bigpr">${money(d.now)}${d.off ? `<s>${money(d.price)}</s>` : ''}</span>${d.off ? `<span class="save">Save ${money(d.price - d.now)}</span>` : ''}</p>
        ${hl.length ? `<ul class="hl">${hl.map((l) => `<li>${esc(l)}</li>`).join('')}</ul>` : ''}
        <p>${d.stock > 0 ? (d.stock <= 5 ? `<b class="neg">Only ${d.stock} left. Order soon!</b>` : '<b class="pos">In stock</b>') : '<b class="neg">Out of stock</b>'}</p>
        <div class="btns" style="align-items:center"><span class="qty"><button data-act="pq" data-d="-1">−</button><span id="pq">1</span><button data-act="pq" data-d="1" data-max="${d.stock}">+</button></span>
          <button class="btn" data-act="addCart" data-id="${d.id}" ${d.stock > 0 ? '' : 'disabled'}>Add to cart</button><button class="btn sun" data-act="addCart" data-id="${d.id}" data-buy="1" ${d.stock > 0 ? '' : 'disabled'}>Buy now</button></div>
        <div class="promise"><div><b>💵 Cash on delivery</b>Pay when it arrives</div><div><b>🚚 Delivery ${SITE.free_shipping_over && d.now >= SITE.free_shipping_over ? 'free' : money(SITE.shipping_fee)}</b>All over Pakistan</div>
          <div><b>↩️ ${SITE.return_days}-day returns</b>Easy and free of hassle</div>${d.warranty && d.warranty !== 'No warranty' ? `<div><b>🛡️ Warranty</b>${esc(d.warranty)}</div>` : ''}</div>
        <a class="sellerbox" href="#/browse?seller=${d.seller_id}" style="color:inherit;text-decoration:none"><div class="av">${esc(d.shop_name[0].toUpperCase())}</div><div><small class="muted">Sold by</small><br><b>${esc(d.shop_name)}</b> <span class="badge v">✓ Verified</span></div><b style="margin-left:auto">Visit shop →</b></a></div></div>
    <div class="grid g2" style="margin-top:30px"><div class="card"><h2>Description</h2><p style="white-space:pre-wrap">${esc(d.description)}</p></div>
      <div class="card"><h2>Details</h2><dl class="kv">${d.brand ? `<dt>Brand</dt><dd>${esc(d.brand)}</dd>` : ''}<dt>Category</dt><dd>${esc(d.category)}</dd>${d.box_contents ? `<dt>In the box</dt><dd>${esc(d.box_contents)}</dd>` : ''}
        ${d.warranty ? `<dt>Warranty</dt><dd>${esc(d.warranty)}</dd>` : ''}<dt>Weight</dt><dd>${d.weight_kg || 0.5} kg</dd>${d.dimensions ? `<dt>Package size</dt><dd>${esc(d.dimensions)} cm</dd>` : ''}<dt>SKU</dt><dd>${esc(d.sku)}</dd></dl></div></div>
    ${d.also_bought.length ? sec('🤝 Customers <em>also bought</em>', 'Often ordered by the same shoppers', row(d.also_bought)) : ''}
    ${d.similar.length ? sec('👀 <em>Similar</em> products', 'Close in type and price', row(d.similar)) : ''}
    ${d.more_from_shop.length ? sec(`🏪 More from <em>${esc(d.shop_name)}</em>`, 'From the same verified seller', row(d.more_from_shop), `<a class="btn ghost sm" href="#/browse?seller=${d.seller_id}">Visit shop</a>`) : ''}
    <div class="buybar"><div><b>${money(d.now)}</b>${d.off ? `<small><s>${money(d.price)}</s></small>` : ''}</div>
      <button class="btn" data-act="addCart" data-id="${d.id}" ${d.stock > 0 ? '' : 'disabled'}>Add to cart</button><button class="btn sun" data-act="addCart" data-id="${d.id}" data-buy="1" ${d.stock > 0 ? '' : 'disabled'}>Buy now</button></div>
    <section class="sec"><div class="card"><h2>Customer reviews</h2>${d.reviews.length ? d.reviews.map((r) => `<div class="rev">${stars(r.rating)} <b>${esc(r.name)}</b> <small>${day(r.created_at)}</small><br>${esc(r.comment)}${r.reply ? `<br><small><b>Seller reply:</b> ${esc(r.reply)}</small>` : ''}</div>`).join('') : '<p class="muted">Be the first to review this product after you buy it.</p>'}</div></section>`;
});
actions.showImg = (d, el) => { $('#mainimg').innerHTML = `<img src="${esc(d.src)}" alt="">`; document.querySelectorAll('.thumbs img').forEach((i) => i.classList.toggle('on', i === el)); };
actions.pq = (d) => { const el = $('#pq'), max = Number($('[data-max]').dataset.max) || 1; el.textContent = Math.min(max, Math.max(1, Number(el.textContent) + Number(d.d))); };
actions.addCart = (d) => { cart.add(Number(d.id), Number($('#pq').textContent)); if (d.buy) location.hash = '/cart'; else toast('Added to cart 🛒'); };

/* ---------- cart & checkout ---------- */
async function quote() { return api('/api/cart/quote', { items: cart.get(), voucher: VOUCHER }); }
const summary = (qt) => `<div class="sum"><div><span>Subtotal</span><span>${money(qt.subtotal)}</span></div>${qt.discount ? `<div><span>Voucher ${esc(qt.voucher.code)}</span><span class="pos">-${money(qt.discount)}</span></div>` : ''}
  <div><span>Delivery</span><span>${qt.shipping ? money(qt.shipping) : 'Free'}</span></div><div class="tot"><span>Total</span><span>${money(qt.total)}</span></div></div>`;
const emptyCart = '<div class="empty" style="padding:60px 20px"><div style="font-size:60px">🛒</div><h2>Your cart is empty</h2><p>Let\'s fix that.</p><a class="btn" href="#/">Start shopping</a></div>';
route('/cart', async () => {
  if (!cart.count()) return emptyCart;
  let qt; try { qt = await quote(); } catch (e) {
    if (VOUCHER) { VOUCHER = ''; toast(e.message, true); return routes.find((r) => r.re.test('/cart')).fn(); }
    return `<div class="empty"><p class="neg">${esc(e.message)}</p><button class="btn" data-act="clearCart">Empty the cart</button></div>`;
  }
  return `<div class="sechead"><h2>Your <em>cart</em></h2></div><div class="split"><div>${qt.groups.map((g) => `<div class="card"><h3 style="margin-bottom:8px">🏪 ${esc(g.shop_name)}</h3>
      ${g.lines.map((l) => `<div class="cartrow">${thumb(l.image, l.name)}<div class="grow"><a href="#/p/${l.product_id}" style="color:inherit;font-weight:600">${esc(l.name)}</a><br><b>${money(l.price)}</b></div>
        <span class="qty"><button data-act="cq" data-id="${l.product_id}" data-d="-1">−</button><span>${l.qty}</span><button data-act="cq" data-id="${l.product_id}" data-d="1">+</button></span>
        <b style="min-width:90px;text-align:right">${money(l.line_total)}</b><button class="x" title="Remove" data-act="cq" data-id="${l.product_id}" data-d="-999">×</button></div>`).join('')}
      ${SITE.free_shipping_over && g.subtotal < SITE.free_shipping_over ? `<div class="freeship"><small>Add <b>${money(SITE.free_shipping_over - g.subtotal)}</b> more from this shop for <b>free delivery</b></small><div class="meter"><i style="width:${Math.round(g.subtotal / SITE.free_shipping_over * 100)}%"></i></div></div>`
        : SITE.free_shipping_over ? '<small class="pos">🎉 You get free delivery from this shop</small>' : ''}
      <p class="muted right" style="margin-bottom:0">Delivery from this shop: ${g.shipping_fee ? money(g.shipping_fee) : 'Free'}</p></div>`).join('')}</div>
    <div class="card"><h2>Order summary</h2>${summary(qt)}<br>
      <form data-form="voucher" class="filters"><input name="code" placeholder="Voucher code" value="${esc(VOUCHER)}" style="min-width:0;flex:1"><button class="btn ghost sm">Apply</button></form>
      <a class="btn wide" style="text-align:center" href="#/checkout">Checkout →</a></div></div>`;
});
actions.cq = (d) => { const c = cart.get(), l = c.find((x) => x.product_id == d.id); if (!l) return; l.qty += Number(d.d); cart.set(c.filter((x) => x.qty > 0)); render(); };
actions.clearCart = () => { cart.set([]); render(); };
forms.voucher = (v) => { VOUCHER = v.code.trim(); render(); };

route('/checkout', async () => {
  if (!cart.count()) return emptyCart;
  if (!USER) { sessionStorage.setItem('next', '/checkout'); location.hash = '/login'; return ''; }
  const qt = await quote(), saved = store('address', {});
  return `<div class="sechead"><h2><em>Checkout</em></h2></div><form data-form="placeOrder" class="split"><div class="card"><h2>Delivery address</h2>
      <div class="row">${field('name', 'Full name', saved.name || USER.name, 'required')}${field('phone', 'Mobile number', saved.phone || USER.phone, 'required')}</div>
      ${field('address', 'Full address (house, street, area)', saved.address, 'required')}${field('city', 'City', saved.city, 'required')}
      <h2 style="margin-top:14px">Payment</h2><label style="font-size:14px;color:var(--ink)"><input type="radio" checked style="display:inline;width:auto"> 💵 Cash on delivery (pay the rider when your parcel arrives)</label></div>
    <div class="card"><h2>Your order</h2>${qt.groups.map((g) => `<p><b>🏪 ${esc(g.shop_name)}</b><br>${g.lines.map((l) => `${l.qty} × ${esc(l.name)}`).join('<br>')}</p>`).join('')}${summary(qt)}<br><button class="btn wide">Place order</button></div></form>`;
});
function confetti() {
  const box = document.createElement('div'); box.className = 'confetti'; const colors = ['#6d28ff', '#ff3d81', '#ffd23f', '#17c3a0', '#3db8ff'];
  box.innerHTML = Array.from({ length: 70 }, (_, i) => `<i style="left:${Math.random() * 100}%;background:${colors[i % 5]};animation-duration:${1.6 + Math.random() * 1.8}s;animation-delay:${Math.random() * 0.5}s"></i>`).join('');
  document.body.appendChild(box); setTimeout(() => box.remove(), 4200);
}
forms.placeOrder = async (v) => {
  save('address', v);
  const r = await api('/api/orders', { ...v, items: cart.get(), voucher: VOUCHER });
  cart.set([]); VOUCHER = ''; confetti(); toast(`🎉 Order placed! ${r.order_ids.length > 1 ? r.order_ids.length + ' parcels are on the way.' : ''}`);
  if (r.order_ids.length === 1) sessionStorage.setItem('placed', r.order_ids[0]);
  location.hash = r.order_ids.length === 1 ? '/orders/' + r.order_ids[0] : '/orders';
};

/* ---------- account ---------- */
const authForm = (isLogin) => `<form data-form="${isLogin ? 'custLogin' : 'custRegister'}" class="card" style="max-width:430px;margin:30px auto;padding:26px"><h1>${isLogin ? 'Welcome back 👋' : 'Create your account'}</h1><p class="muted">${isLogin ? 'Log in to track orders and check out faster' : 'It takes less than a minute'}</p>
  ${isLogin ? '' : field('name', 'Full name', '', 'required') + field('phone', 'Mobile number')}${field('email', 'Email', '', 'type="email" required')}${field('password', 'Password', '', 'type="password" required minlength="6"')}
  <button class="btn wide">${isLogin ? 'Log in' : 'Sign up'}</button>
  ${isLogin ? `${SITE.demo ? '<p class="hint">Demo account: <b>customer@demo.pk</b> · password: <b>customer123</b> <a href="#" data-act="fillDemo" data-email="customer@demo.pk" data-pw="customer123">Fill in</a></p>' : ''}<p>New here? <a href="#/register">Create an account</a></p>` : '<p style="margin-top:12px">Already registered? <a href="#/login">Log in</a></p>'}</form>`;
route('/login', async () => authForm(true));
route('/register', async () => authForm(false));
actions.fillDemo = (d) => { $('#view [name=email]').value = d.email; $('#view [name=password]').value = d.pw; };
forms.custLogin = async (v) => {
  await api('/api/auth/login', { ...v, role: 'customer' }); USER = await api('/api/me'); drawNav();
  const next = sessionStorage.getItem('next'); sessionStorage.removeItem('next'); location.hash = next || '/';
};
forms.custRegister = async (v) => { await api('/api/auth/register', v); await forms.custLogin(v); toast('Welcome! Your account is ready.'); };
actions.logout = async () => { await api('/api/auth/logout', { role: 'customer' }); USER = null; drawNav(); location.hash = '/'; render(); };

/* ---------- orders ---------- */
route('/orders', async () => {
  const list = await api('/api/orders');
  return '<div class="sechead"><h2>My <em>orders</em></h2></div>' + table([['Order', (o) => `<a href="#/orders/${o.id}"><b>${esc(o.order_no)}</b></a><br><small>${dt(o.created_at)}</small>`], ['Items', (o) => `<div class="cellp">${thumb(o.image, o.item_names)}<div>${esc(o.item_names)}<br><small>🏪 ${esc(o.shop_name)}</small></div></div>`],
    ['Total', (o) => money(o.total), 'right'], ['Status', (o) => badge(o.status)], ['', (o) => `<a class="btn sm ghost" href="#/orders/${o.id}">Track</a>`]], list, 'You have not ordered anything yet.');
});
route('/orders/:id', async (p) => {
  const o = await api('/api/orders/' + p.id);
  const steps = ['pending', 'ready_to_ship', 'shipped', 'delivered'], at = steps.indexOf(o.status);
  return `<p class="crumb"><a href="#/orders">‹ My orders</a></p><div class="pagehead"><div><h1>Order ${esc(o.order_no)}</h1><span class="muted">Placed ${dt(o.created_at)} · 🏪 ${esc(o.shop_name)}</span></div>
    <div class="btns">${badge(o.status)}${o.status === 'pending' ? `<button class="btn sm danger" data-act="cancelMine" data-id="${o.id}">Cancel order</button>` : ''}
      ${o.status === 'delivered' && !o.return_status ? `<button class="btn sm ghost" data-act="returnMine" data-id="${o.id}">Return items</button>` : ''}</div></div>
    ${sessionStorage.getItem('placed') == o.id ? (sessionStorage.removeItem('placed'), `<div class="banner ok"><b>🎉 Thank you! Your order is confirmed.</b> ${esc(o.shop_name)} will pack it soon. Keep ${money(o.total)} ready to pay the rider when it arrives.</div>`) : ''}
    ${at >= 0 ? `<div class="track">${['Order placed', 'Packed', 'On the way', 'Delivered'].map((t, i) => `<div class="${i <= at ? 'on' : ''}">${t}</div>`).join('')}</div>` : ''}
    ${o.return_status ? `<div class="banner">Return ${esc(label(o.return_status))}: ${esc(o.return_reason)}</div>` : ''}
    <div class="grid g2"><div class="card"><h2>Items</h2>${o.items.map((i) => `<div class="cartrow">${thumb(i.image, i.name)}<div class="grow"><a href="#/p/${i.product_id}" style="color:inherit;font-weight:600">${esc(i.name)}</a><br><small>${i.qty} × ${money(i.price)}</small></div>
        ${o.status === 'delivered' ? (i.my_rating ? stars(i.my_rating) : `<button class="btn sm" data-act="review" data-id="${o.id}" data-pid="${i.product_id}" data-name="${esc(i.name)}">Write review</button>`) : ''}</div>`).join('')}
      <br><div class="sum"><div><span>Subtotal</span><span>${money(o.subtotal)}</span></div>${o.discount ? `<div><span>Voucher</span><span class="pos">-${money(o.discount)}</span></div>` : ''}<div><span>Delivery</span><span>${money(o.shipping_fee)}</span></div>
        <div class="tot"><span>Total (${esc(o.payment_method)})</span><span>${money(o.total)}</span></div></div></div>
      <div><div class="card"><h2>Delivery</h2><dl class="kv"><dt>Deliver to</dt><dd>${esc(o.ship_name)}, ${esc(o.ship_phone)}<br>${esc(o.ship_address)}, ${esc(o.ship_city)}</dd><dt>Courier</dt><dd>${esc(o.courier_name || 'Not assigned yet')}</dd><dt>Tracking no</dt><dd>${esc(o.tracking_no || '—')}</dd></dl></div>
        <div class="card"><h2>Tracking</h2>${timeline(o.events)}</div></div></div>`;
});
actions.cancelMine = async (d) => { if (!confirm('Cancel this order?')) return; await api(`/api/orders/${d.id}/cancel`, {}); toast('Order cancelled'); render(); };
actions.returnMine = (d) => modal('Return this order', select('reason', 'Why are you returning it?', ['Item arrived damaged', 'Wrong item received', 'Not as described', 'Size or fit issue', 'Changed my mind'].map((r) => [r, r])),
  async (v) => { await api(`/api/orders/${d.id}/return`, v); toast('Return request sent'); }, 'Request return');
actions.review = (d) => modal('Review: ' + d.name, select('rating', 'Rating', [[5, '★★★★★ Excellent'], [4, '★★★★ Good'], [3, '★★★ Average'], [2, '★★ Poor'], [1, '★ Very bad']]) + '<label>Your review<textarea name="comment" rows="3"></textarea></label>',
  async (v) => { await api(`/api/orders/${d.id}/review`, { ...v, product_id: d.pid }); toast('Thanks for your review!'); }, 'Submit review');
