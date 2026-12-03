// Seller Centre: dashboard, products, inventory, orders, logistics, returns, finance, vouchers, reviews, settings.
let ME = null;
const S = '/api/seller';
const ORDER_TABS = [['', 'All'], ['pending', 'Pending'], ['ready_to_ship', 'Ready to ship'], ['shipped', 'Shipped'], ['delivered', 'Delivered'], ['failed_delivery', 'Failed delivery'], ['cancelled', 'Cancelled'], ['returned', 'Returned']];
const NAV = [['/', 'Dashboard'], ['', 'Catalogue'], ['/products', 'Products'], ['/bulk', 'Import, export & backup'], ['/inventory', 'Inventory'], ['', 'Fulfilment'], ['/orders', 'Orders'], ['/shipments', 'Logistics'], ['/returns', 'Returns'],
  ['', 'Money'], ['/finance', 'Finance & Settlements'], ['/reports', 'Reports'], ['', 'Growth'], ['/vouchers', 'Vouchers'], ['/reviews', 'Reviews'], ['', 'Account'], ['/settings', 'Store Settings']];
const head = (title, sub = '', right = '') => `<div class="pagehead"><div><h1>${esc(title)}</h1><div class="muted">${sub}</div></div><div class="btns noprint">${right}</div></div>`;
const overdue = (o) => o.status === 'pending' && o.sla_at < new Date().toISOString();

(async function boot() {
  try { ME = await api(S + '/me'); } catch {
    return loginScreen('seller', 'Seller Centre', 'seller@demo.pk', '<p class="muted" style="margin:12px 0 0">New seller? <a href="#" data-act="signup">Open a shop</a> · <a href="/">Back to store</a></p>');
  }
  const BADGE = { '/products': 'products', '/inventory': 'stock', '/orders': 'orders', '/returns': 'returns', '/finance': 'finance' };
  document.body.innerHTML = `<div class="navback" data-act="navToggle"></div><div class="shell"><aside class="side noprint"><div class="brand">🏪 Seller Centre</div><div class="sub">${esc(ME.seller.shop_name)}</div>
    <nav>${NAV.map(([h, t]) => h ? `<a href="#${h}" data-nav="${h}">${t}${BADGE[h] ? `<b class="nb" data-badge="${BADGE[h]}" hidden></b>` : ''}</a>` : `<div class="sep">${t}</div>`).join('')}
    <div class="sep">${esc(ME.name)}</div><a href="/" target="_blank">View storefront</a><a href="#" data-act="logout" data-role="seller">Log out</a></nav></aside>
    <main class="main"><div class="mbar noprint"><button data-act="navToggle" aria-label="Open menu">☰</button><b>Seller Centre</b><small>${esc(ME.seller.shop_name)}</small></div><div id="notice"></div><div id="view"></div></main></div>`;
  const st = ME.seller.status;
  $('#notice').innerHTML = st === 'pending' ? '<div class="banner">Your shop is waiting for marketplace approval. You can add products now; they go live once the shop is approved.</div>'
    : st === 'rejected' ? `<div class="banner bad"><b>Your seller application was not approved:</b> ${esc(ME.seller.reject_reason || '')}. <a href="#/settings">Correct your details and resubmit</a>.</div>`
    : st === 'suspended' ? '<div class="banner bad">Your shop is suspended. Products are hidden from customers. Please contact marketplace support.</div>'
    : ME.seller.holiday_mode ? '<div class="banner">Holiday mode is ON: customers cannot place new orders. Turn it off in Store Settings.</div>' : '';
  onAuthFail = () => location.reload();
  afterRender = (p) => {
    document.querySelectorAll('[data-nav]').forEach((a) => a.classList.toggle('on', a.dataset.nav === '/' ? p === '/' : p.startsWith(a.dataset.nav)));
    // Counters beside Orders, Inventory, Returns and Finance: things that need the seller's attention.
    api(S + '/badges').then((b) => document.querySelectorAll('[data-badge]').forEach((el) => { el.textContent = b[el.dataset.badge] || ''; el.hidden = !b[el.dataset.badge]; })).catch(() => {});
  };
  render();
})();

/* ---------- Seller registration (4 steps) ---------- */
const BANKS = ['Meezan Bank', 'HBL', 'UBL', 'MCB Bank', 'Allied Bank', 'Bank Alfalah', 'Bank AL Habib', 'Faysal Bank', 'Askari Bank', 'National Bank of Pakistan', 'Standard Chartered', 'Habib Metro', 'JS Bank', 'Soneri Bank', 'Bank of Punjab', 'Dubai Islamic Bank', 'Other'];
const SELLER_TYPES = [['individual', 'Individual (selling on my own CNIC)'], ['business', 'Business / company (registered, has NTN)']];
// The same business, address and bank fields are used on registration and in Store Settings.
const businessFields = (s, cats, docUrl) => `<div class="row">${select('seller_type', 'Seller type', SELLER_TYPES, s.seller_type)}${field('shop_name', 'Shop name (shown to customers)', s.shop_name, 'required maxlength="40"')}</div>
  <div class="row">${field('legal_name', 'Full name as on CNIC / registered business name', s.legal_name, 'required')}${field('cnic', 'CNIC number (13 digits) or NTN', s.cnic, 'required placeholder="35202-1234567-1"')}</div>
  <div class="row">${select('main_category_id', 'Main category you sell in', [['', 'Choose a category'], ...cats.map((c) => [c.id, c.name])], s.main_category_id)}${field('phone', 'Business mobile number', s.phone, 'required placeholder="03xx-xxxxxxx"')}</div>
  <div class="row">${docField('cnic_front', 'CNIC front photo', docUrl(s.cnic_front), !s.cnic_front)}${docField('cnic_back', 'CNIC back photo', docUrl(s.cnic_back), !s.cnic_back)}</div>`;
const addressFields = (s) => `${field('city', 'City', s.city, 'required')}${field('warehouse_address', 'Warehouse / pickup address (where parcels are collected)', s.warehouse_address, 'required')}
  ${field('return_address', 'Return address (leave empty if same as warehouse)', s.return_address === s.warehouse_address ? '' : s.return_address)}`;
const bankFields = (s, docUrl) => `<div class="tip">The account title must match the name on your CNIC / business registration. Payouts are sent only to this account.</div>
  <div class="row">${select('bank_name', 'Bank', [['', 'Choose your bank'], ...[...new Set([...BANKS, s.bank_name].filter(Boolean))].map((b) => [b, b])], s.bank_name)}${field('bank_title', 'Account title', s.bank_title, 'required')}</div>
  <div class="row">${field('bank_account', 'IBAN (24 characters) or account number', s.bank_account, 'required placeholder="PK36MEZN0001234567890123"')}${field('bank_branch', 'Branch name / code', s.bank_branch)}</div>
  ${docField('cheque_image', 'Cheque leaf photo (or bank statement header) showing account title and number', docUrl(s.cheque_image), !s.cheque_image)}`;

let REG_STEP = 0;
const regShow = (n) => {
  REG_STEP = n;
  document.querySelectorAll('[data-step]').forEach((s) => { s.hidden = Number(s.dataset.step) !== n; });
  document.querySelectorAll('#steps li').forEach((li, i) => { li.className = i === n ? 'on' : i < n ? 'done' : ''; });
  $('#regBack').hidden = n === 0; $('#regNext').hidden = n === 3; $('#regSubmit').hidden = n !== 3; window.scrollTo(0, 0);
};
const regValid = () => [...$(`[data-step="${REG_STEP}"]`).querySelectorAll('input,select')].every((el) => el.reportValidity());
actions.signup = async () => {
  const site = await api('/api/site');
  document.body.innerHTML = `<div class="reg"><div class="wrap"><h1>Open your shop on ${esc(site.name)}</h1><p class="lead">Fill in 4 short steps. Our team reviews every application before a shop goes live, usually within 1-2 working days.</p>
    <ol class="steps" id="steps"><li>Account</li><li>Business &amp; CNIC</li><li>Address</li><li>Bank account</li></ol>
    <form data-form="register" class="card" novalidate>
      <section data-step="0"><h2>Your account</h2><div class="row">${field('name', 'Your full name', '', 'required')}${field('email', 'Email (used to sign in)', '', 'type="email" required')}</div>
        ${field('password', 'Password (at least 6 characters)', '', 'type="password" required minlength="6"')}</section>
      <section data-step="1"><h2>Business details</h2><div class="tip">Keep your CNIC ready. Photos must be clear and all four corners visible.</div>${businessFields({}, site.categories, () => '')}</section>
      <section data-step="2"><h2>Pickup &amp; return address</h2>${addressFields({})}</section>
      <section data-step="3"><h2>Bank account for payouts</h2>${bankFields({}, () => '')}
        <label><input type="checkbox" id="agree" required> I confirm these details are correct and I accept the seller terms: commission per category, honest listings and shipping orders on time.</label></section>
      <footer><span><button type="button" class="btn ghost" id="regBack" data-act="regBack">Back</button></span>
        <span class="btns"><a class="btn ghost" href="/seller">Cancel</a><button type="button" class="btn" id="regNext" data-act="regNext">Next</button><button class="btn" id="regSubmit">Submit application</button></span></footer>
    </form></div></div>`;
  regShow(0);
};
actions.regBack = () => regShow(REG_STEP - 1);
actions.regNext = () => { if (regValid()) regShow(REG_STEP + 1); };
forms.register = async (v, form) => {
  if (!regValid()) return;
  const btn = $('#regSubmit'); btn.disabled = true; btn.textContent = 'Submitting...';
  try { await api('/api/auth/seller-signup', v); } catch (e) { btn.disabled = false; btn.textContent = 'Submit application'; throw e; }
  document.body.innerHTML = `<div class="login"><div class="card"><h1>Application submitted</h1><p>Thank you! Your shop <b>${esc(v.shop_name)}</b> is now waiting for review. Sign in any time to see the status and start adding products.</p><a class="btn wide" style="text-align:center" href="/seller">Go to sign in</a></div></div>`;
};

/* ---------- Dashboard ---------- */
route('/', async () => {
  const d = await api(S + '/dashboard'), c = d.counts;
  const todo = [[c.pending, 'orders to pack', '#/orders?status=pending'], [d.overdue, 'orders past the shipping deadline', '#/orders?status=pending'], [c.ready_to_ship, 'parcels waiting for courier handover', '#/orders?status=ready_to_ship'],
    [d.products.out_of_stock, 'products out of stock', '#/inventory'], [d.products.low_stock, 'products low on stock', '#/inventory'], [d.products.pending, 'products waiting for approval', '#/products?status=pending'], [d.pending_returns, 'return requests in review', '#/returns'], [d.invoices_due.n, `commission invoices to pay (${money(d.invoices_due.v)})`, '#/finance?status=invoices'],
    [ME.seller.fulfillment === 'self' ? c.shipped : 0, 'parcels out for delivery (record the result)', '#/orders?status=shipped']].filter((t) => t[0]);
  return head('Dashboard', `${greet(ME.name)}. Here is how ${esc(ME.seller.shop_name)} is doing.`) + `
    <div class="grid g4">${stat("Today's sales", money(d.today.revenue), d.today.orders + ' orders', 'pri')}${stat('Last 7 days', money(d.week.revenue), d.week.orders + ' orders')}
      ${stat('Last 30 days', money(d.month.revenue), d.month.orders + ' orders')}${ME.seller.fulfillment === 'self' ? stat('Commission invoices to pay', money(d.invoices_due.v), '<a href="#/finance?status=invoices">View invoices</a>', d.invoices_due.n ? 'bad' : 'pri') : stat('Balance to be paid out', money(d.balance), '<a href="#/finance">View finance</a>', 'pri')}</div><br>
    <div class="grid g2"><div class="card"><h2>Sales, last 14 days</h2>${barChart(d.series)}</div>
      <div class="card"><h2>To do</h2>${todo.length ? todo.map((t) => `<p><a href="${t[2]}"><b>${t[0]}</b> ${t[1]}</a></p>`).join('') : '<p class="muted">All caught up. Nothing needs your attention.</p>'}</div></div>
    <div class="grid g2"><div class="card"><h2>Top products</h2>${table([['Product', (r) => esc(r.name)], ['Sold', (r) => r.qty, 'right'], ['Revenue', (r) => money(r.revenue), 'right']], d.top, 'No sales yet.')}</div>
      <div class="card"><h2>Shop performance</h2><dl class="kv"><dt>Customer rating</dt><dd>${stars(d.rating.v)} ${d.rating.v || '—'} (${d.rating.n} reviews)</dd>
        <dt>Shipped on time</dt><dd>${d.ontime_rate}%</dd><dt>Seller cancellations</dt><dd>${d.cancel_rate}%</dd><dt>Return rate</dt><dd>${d.return_rate}%</dd>
        <dt>Live products</dt><dd>${d.products.active} of ${d.products.total}</dd></dl></div></div>`;
});

/* ---------- Products ---------- */
let CATS = [];
route('/products', async (_, qy) => {
  const d = await api(S + '/products' + qs(qy)); CATS = d.categories; const c = d.counts, all = Object.values(c).reduce((a, b) => a + b, 0);
  window._products = d.products;
  return head('Products', 'Add and manage what you sell', '<button class="btn" data-act="editProduct">+ Add product</button>') +
    tabs('#/products', qy.status, [['', 'All', all], ['active', 'Live', c.active || 0], ['pending', 'In review', c.pending || 0], ['inactive', 'Inactive', c.inactive || 0], ['rejected', 'Rejected', c.rejected || 0]]) +
    `<form class="filters" data-form="search" data-base="#/products" data-status="${esc(qy.status || '')}"><input name="q" placeholder="Search name or SKU" value="${esc(qy.q || '')}"><button class="btn ghost">Search</button></form>` +
    table([['Product', (p) => `<div class="cellp">${thumb(p.image, p.name)}<div><b>${esc(p.name)}</b><br><small>SKU ${esc(p.sku)} · ${esc(p.category)} · ${p.commission_pct}% commission</small>${p.reject_reason ? `<br><small class="neg">Rejected: ${esc(p.reject_reason)}</small>` : ''}</div></div>`],
      ['Price', (p) => p.sale_price ? `${money(p.sale_price)}<br><small><s>${money(p.price)}</s></small>` : money(p.price), 'right'], ['Stock', (p) => p.stock, 'right'], ['Sold', (p) => p.sold, 'right'],
      ['Status', (p) => badge(p.status, { active: 'Live', pending: 'In review' }[p.status])],
      ['', (p) => `<div class="btns"><button class="btn sm ghost" data-act="editProduct" data-id="${p.id}">Edit</button>${['active', 'inactive'].includes(p.status) ? `<button class="btn sm ghost" data-act="toggleProduct" data-id="${p.id}">${p.status === 'active' ? 'Deactivate' : 'Activate'}</button>` : ''}</div>`]],
      d.products, 'No products found. Click "Add product" to list your first item.');
});
forms.search = (v, f) => { location.hash = f.dataset.base.slice(1) + qs({ status: f.dataset.status, q: v.q }); };
actions.toggleProduct = async (d) => { await api(`${S}/products/${d.id}/toggle`, {}); render(); };
let IMGS = [];
const drawImgs = () => {
  $('#imgs').innerHTML = IMGS.map((u, i) => `<figure title="Click to make this the cover photo" data-act="coverImg" data-i="${i}"><img src="${esc(u)}" alt=""><button type="button" data-act="rmImg" data-i="${i}" title="Remove">×</button></figure>`).join('') || '<small>No photos yet. Add at least one.</small>';
  $('#modal [name=images]').value = JSON.stringify(IMGS);
};
actions.rmImg = (d) => { IMGS.splice(Number(d.i), 1); drawImgs(); };
actions.coverImg = (d) => { IMGS.unshift(...IMGS.splice(Number(d.i), 1)); drawImgs(); };
changes.addImgs = async (el) => {
  for (const f of [...el.files]) {
    if (IMGS.length >= 8) { toast('Maximum 8 photos per product', true); break; }
    IMGS.push((await api(S + '/upload', { data: await fileToDataUrl(f) })).url); drawImgs();
  }
  el.value = '';
};
actions.editProduct = (d) => {
  const p = d.id ? window._products.find((x) => x.id == d.id) : {};
  IMGS = parseImages(p);
  modal(d.id ? 'Edit product' : 'Add product', `<h3>Basic information</h3><br>${field('name', 'Product name (brand + product + key feature)', p.name, 'required maxlength="120"')}
    <div class="row">${select('category_id', 'Category', CATS.map((c) => [c.id, `${c.name} (${ME.seller.commission_pct ?? c.commission_pct}% commission)`]), p.category_id)}${field('brand', 'Brand (or "No Brand")', p.brand)}</div>
    <label>Product photos (up to 8, clear and on a plain background; click a photo to make it the cover)
      <div class="imgs" id="imgs"></div><input type="file" accept="image/png,image/jpeg,image/webp" multiple data-change="addImgs"></label><input type="hidden" name="images">
    <h3>Description</h3><br><label>Highlights (one key point per line)<textarea name="highlights" rows="3" placeholder="100% cotton&#10;Machine washable&#10;1 year warranty">${esc(p.highlights)}</textarea></label>
    <label>Full description<textarea name="description" rows="4" required>${esc(p.description)}</textarea></label>
    <div class="row">${select('warranty', 'Warranty', ['No warranty', '7 days seller warranty', '6 months seller warranty', '1 year brand warranty', '2 years brand warranty', ...(p.warranty ? [p.warranty] : [])].filter((w, i, a) => a.indexOf(w) === i).map((w) => [w, w]), p.warranty)}${field('box_contents', "What's in the box", p.box_contents, 'placeholder="1 x Earbuds, 1 x Cable"')}</div>
    <h3>Price &amp; stock</h3><br><div class="row">${field('sku', 'Seller SKU', p.sku, 'required')}${field('price', 'Price (Rs.)', p.price, 'type="number" min="1" step="any" required')}${field('sale_price', 'Sale price (optional)', p.sale_price ?? '', 'type="number" min="1" step="any"')}</div>
    <div class="row">${d.id ? '' : field('stock', 'Opening stock', 0, 'type="number" min="0"')}${field('low_stock_at', 'Low-stock alert at', p.low_stock_at ?? 5, 'type="number" min="0"')}</div>
    <h3>Package</h3><br><div class="row">${field('weight_kg', 'Package weight (kg)', p.weight_kg ?? 0.5, 'type="number" min="0" step="any"')}${field('dimensions', 'Package size L x W x H (cm)', p.dimensions, 'placeholder="20 x 15 x 8"')}</div>
    ${d.id ? '' : '<small>New products are reviewed by the marketplace before they go live.</small>'}`,
  async (v) => {
    const r = await api(S + '/products' + (d.id ? '/' + d.id : ''), { ...v, images: IMGS }, d.id ? 'PUT' : 'POST');
    toast(d.id ? 'Product saved' : r.status === 'active' ? 'Product is live' : 'Product submitted for review');
  });
  drawImgs();
};

/* ---------- Inventory ---------- */
route('/inventory', async () => {
  const d = await api(S + '/products'); window._products = d.products;
  const level = (p) => p.stock === 0 ? badge('cancelled', 'Out of stock') : p.stock <= p.low_stock_at ? badge('pending', 'Low stock') : badge('active', 'In stock');
  const rows = [...d.products].sort((a, b) => a.stock - b.stock);
  return head('Inventory', 'Stock levels for every SKU, lowest first', '<a class="btn ghost" href="#/inventory/moves">Stock history</a>') +
    `<div class="grid g4">${stat('Total SKUs', rows.length)}${stat('Units in stock', rows.reduce((a, p) => a + p.stock, 0))}${stat('Low stock', rows.filter((p) => p.stock > 0 && p.stock <= p.low_stock_at).length, '', 'warn')}${stat('Out of stock', rows.filter((p) => !p.stock).length, '', 'bad')}</div><br>` +
    table([['Product', (p) => `<div class="cellp">${thumb(p.image, p.name)}<div><b>${esc(p.name)}</b><br><small>SKU ${esc(p.sku)}</small></div></div>`], ['In stock', (p) => `<b>${p.stock}</b>`, 'right'], ['Alert at', (p) => p.low_stock_at, 'right'],
      ['Stock value', (p) => money(p.stock * (p.sale_price || p.price)), 'right'], ['Level', level],
      ['', (p) => `<div class="btns"><button class="btn sm" data-act="adjust" data-id="${p.id}">Update stock</button><a class="btn sm ghost" href="#/inventory/moves?product_id=${p.id}">History</a></div>`]], rows);
});
actions.adjust = (d) => {
  const p = window._products.find((x) => x.id == d.id);
  modal('Update stock', `<p><b>${esc(p.name)}</b><br><small>Currently ${p.stock} in stock</small></p>
    <div class="row">${select('mode', 'Action', [['add', 'Add stock (+)'], ['remove', 'Remove stock (-)'], ['set', 'Set exact quantity']])}${field('qty', 'Quantity', '', 'type="number" min="0" required')}</div>
    ${select('reason', 'Reason', ['New stock received', 'Stock count correction', 'Damaged / expired', 'Returned to supplier', 'Other'].map((r) => [r, r]))}`,
  async (v) => { await api(S + '/inventory/adjust', { product_id: p.id, mode: v.mode === 'set' ? 'set' : 'change', qty: v.mode === 'remove' ? -Math.abs(v.qty) : Number(v.qty), reason: v.reason }); toast('Stock updated'); }, 'Update');
};
route('/inventory/moves', async (_, qy) => head('Stock history', 'Every stock movement, newest first', '<a class="btn ghost" href="#/inventory">Back to inventory</a>') +
  table([['Date', (m) => dt(m.created_at), 'nowrap'], ['Product', (m) => `${esc(m.name)}<br><small>SKU ${esc(m.sku)}</small>`], ['Reason', (m) => esc(m.reason) + (m.ref ? ` <small>${esc(m.ref)}</small>` : '')],
    ['Change', (m) => `<b class="${m.change > 0 ? 'pos' : 'neg'}">${m.change > 0 ? '+' : ''}${m.change}</b>`, 'right'], ['Balance', (m) => m.balance, 'right']], await api(S + '/inventory/moves' + qs(qy))));

/* ---------- Orders ---------- */
let COURIERS = [];
const orderButtons = (o) => `<div class="btns noprint">${o.status === 'pending' ? `<button class="btn sm" data-act="rts" data-id="${o.id}">Pack &amp; ready to ship</button><button class="btn sm danger" data-act="cancelOrder" data-id="${o.id}">Cancel</button>` : ''}
  ${o.status === 'ready_to_ship' ? `<button class="btn sm" data-act="handover" data-id="${o.id}">Handed to courier</button><button class="btn sm danger" data-act="cancelOrder" data-id="${o.id}">Cancel</button>` : ''}
  ${o.status === 'shipped' && o.fulfillment === 'self' ? `<button class="btn sm" data-act="ownResult" data-id="${o.id}" data-r="delivered">Mark delivered</button><button class="btn sm danger" data-act="ownResult" data-id="${o.id}" data-r="failed">Delivery failed</button>` : ''}
  ${o.tracking_no ? `<a class="btn sm ghost" href="#/orders/${o.id}/label">Label &amp; invoice</a>` : ''}</div>`;
route('/orders', async (_, qy) => {
  const d = await api(S + '/orders' + qs(qy)); COURIERS = d.couriers; const c = d.counts;
  return head('Orders', 'Pack pending orders before the shipping deadline') +
    tabs('#/orders', qy.status, ORDER_TABS.map(([v, t]) => [v, t, v ? c[v] || 0 : Object.values(c).reduce((a, b) => a + b, 0)])) +
    `<form class="filters" data-form="search" data-base="#/orders" data-status="${esc(qy.status || '')}"><input name="q" placeholder="Order no, tracking no or customer" value="${esc(qy.q || '')}"><button class="btn ghost">Search</button></form>` +
    table([['Order', (o) => `<a href="#/orders/${o.id}"><b>${esc(o.order_no)}</b></a><br><small>${dt(o.created_at)}</small>`, 'nowrap'],
      ['Items', (o) => `<div class="cellp">${thumb(o.image, o.item_names)}<div>${esc(o.item_names)}<br><small>${o.item_count} unit(s) · ${esc(o.customer_name)}, ${esc(o.ship_city)}</small></div></div>`],
      ['Total', (o) => `${money(o.total)}<br><small>${esc(o.payment_method)}</small>`, 'right'],
      ['Status', (o) => badge(o.status) + (overdue(o) ? '<br>' + badge('cancelled', 'Overdue') : o.status === 'pending' ? `<br><small>Ship by ${dt(o.sla_at)}</small>` : '')],
      ['Shipment', (o) => o.tracking_no ? `${esc(o.courier_name)}<br><small>${esc(o.tracking_no)}</small>` : '—'], ['', orderButtons]], d.orders, 'No orders in this tab.');
});
// How a courier will be booked for this seller: set by the marketplace admin, never by the seller.
const modeNote = (c) => c.mode === 'manual' ? 'Enter the tracking number yourself.' : c.account === 'seller' ? 'Booked automatically with your own courier account. The tracking number is created for you.' : 'Booked automatically by the marketplace. The tracking number is created for you.';
const courierLabel = (c) => c.name + (c.mode === 'manual' ? '' : ' · auto-booking');
changes.courierPick = (el) => { const c = COURIERS.find((x) => x.id == el.value) || {}; $('#trackrow').hidden = c.mode !== 'manual'; $('#modenote').textContent = modeNote(c); };
actions.rts = (d) => {
  const first = COURIERS[0] || {};
  modal('Pack & ready to ship', `<p>Pack the items, then choose the courier that will pick up this parcel.</p>
    <label>Courier<select name="courier_id" data-change="courierPick">${COURIERS.map((c) => `<option value="${c.id}">${esc(courierLabel(c))}</option>`).join('')}</select></label>
    <p class="tip" id="modenote">${esc(modeNote(first))}</p><div id="trackrow" ${first.mode === 'manual' ? '' : 'hidden'}>${field('tracking_no', 'Tracking / CN number (leave empty to auto-generate)')}</div>`,
  async (v) => { const r = await api(`${S}/orders/${d.id}/rts`, v); toast(`Ready to ship. Tracking no ${r.tracking_no}. Print the label.`); }, 'Confirm');
};
actions.syncOrder = async (d) => { await api(`${S}/orders/${d.id}/sync`, {}); toast('Courier status refreshed'); render(); };
actions.handover = async (d) => { if (!(await ask('Confirm the parcel was handed over to the courier?', 'Yes, handed over'))) return; await api(`${S}/orders/${d.id}/handover`, {}); toast('Marked as shipped'); render(); };
actions.ownResult = async (d) => {
  if (!(await ask(d.r === 'delivered' ? 'Confirm you delivered this order and collected the payment? The marketplace commission for it will be added to your next invoice.' : 'Mark delivery as failed? The items go back into your stock.', d.r === 'delivered' ? 'Mark delivered' : 'Delivery failed', d.r !== 'delivered'))) return;
  await api(`${S}/orders/${d.id}/${d.r}`, {}); toast(d.r === 'delivered' ? 'Order delivered' : 'Marked as failed delivery'); render();
};
actions.cancelOrder = (d) => modal('Cancel order', `<p class="neg">Seller cancellations count against your shop performance.</p>
  ${select('reason', 'Reason', ['Out of stock', 'Pricing error', 'Cannot deliver to this address', 'Customer asked to cancel', 'Other'].map((r) => [r, r]))}`,
  async (v) => { await api(`${S}/orders/${d.id}/cancel`, v); toast('Order cancelled, stock restored'); }, 'Cancel order');
const itemsTable = (o) => table([['Item', (i) => `<div class="cellp">${thumb(i.image, i.name)}<div>${esc(i.name)}<br><small>SKU ${esc(i.sku)}</small></div></div>`], ['Price', (i) => money(i.price), 'right'], ['Qty', (i) => i.qty, 'right'], ['Total', (i) => money(i.price * i.qty), 'right']], o.items);
const totals = (o) => `<div class="sum"><div><span>Subtotal</span><span>${money(o.subtotal)}</span></div>${o.discount ? `<div><span>Voucher ${esc(o.voucher_code || '')}</span><span>-${money(o.discount)}</span></div>` : ''}
  <div><span>Shipping</span><span>${money(o.shipping_fee)}</span></div><div class="tot"><span>Customer pays (${esc(o.payment_method)})</span><span>${money(o.total)}</span></div></div>`;
route('/orders/:id', async (p) => {
  const o = await api(`${S}/orders/${p.id}`); COURIERS = o.couriers;
  const net = o.transactions.reduce((a, t) => a + t.amount, 0);
  return head('Order ' + o.order_no, `Placed ${dt(o.created_at)} · ${badge(o.status)}${overdue(o) ? ' ' + badge('cancelled', 'Overdue') : ''}`, '<a class="btn ghost" href="#/orders">Back</a>') + orderButtons(o) + `<br>
    <div class="grid g2"><div><div class="card"><h2>Items</h2>${itemsTable(o)}<br>${totals(o)}</div>
      <div class="card"><h2>Your earnings from this order</h2>${o.transactions.length ? table([['Entry', (t) => esc(t.note)], ['Amount', (t) => `<span class="${t.amount < 0 ? 'neg' : 'pos'}">${money(t.amount)}</span>`, 'right']], o.transactions) + `<p class="right"><b>Net: ${money(net)}</b></p>`
        : `<p class="muted">${o.fulfillment === 'self' ? 'You deliver this order and collect the payment yourself. When you mark it delivered, the marketplace commission is added to your next invoice.' : 'Earnings are added to your balance when the order is delivered.'}</p>`}</div></div>
    <div><div class="card"><h2>Deliver to</h2><dl class="kv"><dt>Name</dt><dd>${esc(o.ship_name)}</dd><dt>Phone</dt><dd>${esc(o.ship_phone)}</dd><dt>Address</dt><dd>${esc(o.ship_address)}, ${esc(o.ship_city)}</dd>
        <dt>Courier</dt><dd>${esc(o.courier_name || '—')}</dd><dt>Tracking no</dt><dd>${esc(o.tracking_no || '—')}</dd><dt>Ship by</dt><dd>${dt(o.sla_at)}</dd>
        ${o.cancel_reason ? `<dt>Cancelled</dt><dd>${esc(o.cancel_reason)} (by ${esc(o.cancelled_by)})</dd>` : ''}${o.return_status ? `<dt>Return</dt><dd>${badge(o.return_status)} ${esc(o.return_reason)}</dd>` : ''}</dl></div>
      ${o.shipment ? shipmentCard(o.shipment, o.shipment.status !== 'cancelled' && ['ready_to_ship', 'shipped'].includes(o.status) ? o.id : 0) : ''}
      <div class="card"><h2>Tracking history</h2>${timeline(o.events)}</div></div></div>`;
});
route('/orders/:id/label', async (p) => {
  const o = await api(`${S}/orders/${p.id}`), s = o.seller;
  return head('Shipping label & invoice', esc(o.order_no), `<button class="btn" onclick="print()">Print</button><a class="btn ghost" href="#/orders/${o.id}">Back</a>`) + `
    <div class="card" style="max-width:520px"><h2>${esc(o.courier_name || '')} · ${esc(o.payment_method)} ${o.payment_method === 'COD' ? money(o.total) : 'PAID'}</h2>
      <p style="font:700 22px monospace;letter-spacing:3px;border:2px solid #000;padding:8px;text-align:center">${esc(o.tracking_no)}</p>
      <dl class="kv"><dt>TO</dt><dd><b>${esc(o.ship_name)}</b><br>${esc(o.ship_address)}, ${esc(o.ship_city)}<br>${esc(o.ship_phone)}</dd>
      <dt>FROM</dt><dd><b>${esc(s.shop_name)}</b><br>${esc(s.warehouse_address || '')}<br>${esc(s.phone || '')}</dd><dt>Order</dt><dd>${esc(o.order_no)} · ${o.items.reduce((a, i) => a + i.qty, 0)} item(s)</dd></dl></div>
    <div class="card" style="max-width:720px"><h2>Invoice</h2><p>${esc(s.shop_name)} · Order ${esc(o.order_no)} · ${day(o.created_at)}<br>Bill to: ${esc(o.ship_name)}, ${esc(o.ship_address)}, ${esc(o.ship_city)}</p>${itemsTable(o)}<br>${totals(o)}</div>`;
});

/* ---------- Logistics & returns ---------- */
route('/shipments', async (_, qy) => {
  const [d, conn] = await Promise.all([api(S + '/orders' + qs({ q: qy.q })), api(S + '/courier-connections')]), rows = d.orders.filter((o) => o.tracking_no && (!qy.courier || o.courier_name === qy.courier));
  const by = (s) => rows.filter((o) => o.status === s).length, names = [...new Set(d.orders.map((o) => o.courier_name).filter(Boolean))];
  const auto = conn.couriers.filter((c) => c.mode !== 'manual');
  return head('Logistics', 'Track every parcel from pickup to delivery') +
    `<div class="card"><h2>Your couriers</h2>${table([['Courier', (c) => `<b>${esc(c.name)}</b>`], ['How parcels are booked', (c) => c.mode === 'manual' ? 'You enter the tracking number' : c.account === 'seller' ? 'Automatically, with <b>your own courier account</b>' : 'Automatically, by the marketplace'],
      ['Tracking', (c) => (c.mode === 'manual' ? badge('mute', 'Manual') : badge('active', 'Updates itself'))]], conn.couriers)}
      <p class="muted" style="margin-bottom:0">${auto.length ? 'With auto-booking the courier creates the tracking number and the order moves to shipped and delivered by itself.' : 'No courier is connected for automatic booking yet.'} Courier connections are managed by the marketplace${conn.fulfillment === 'self' ? '. If you ship with your own courier account, ask the marketplace to connect it' : ''}.</p></div><br>
    <div class="grid g4">${stat('Waiting for pickup', by('ready_to_ship'), '', 'warn')}${stat('In transit', by('shipped'), '', 'pri')}${stat('Delivered', by('delivered'))}${stat('Failed / returning', by('failed_delivery'), '', 'bad')}</div><br>
    <div class="tabs">${[['', 'All couriers'], ...names.map((n) => [n, n])].map(([v, t]) => `<a class="${(qy.courier || '') === v ? 'on' : ''}" href="#/shipments${qs({ courier: v })}">${esc(t)}</a>`).join('')}</div>` +
    table([['Tracking no', (o) => `<b>${esc(o.tracking_no)}</b><br><small>${esc(o.courier_name)}</small>`], ['Order', (o) => `<a href="#/orders/${o.id}">${esc(o.order_no)}</a>`], ['Destination', (o) => `${esc(o.ship_name)}<br><small>${esc(o.ship_city)}</small>`],
      ['Packed', (o) => dt(o.rts_at), 'nowrap'], ['Shipped', (o) => dt(o.shipped_at), 'nowrap'], ['Delivered', (o) => dt(o.delivered_at), 'nowrap'], ['COD', (o) => money(o.total), 'right'], ['Status', (o) => badge(o.status)]], rows, 'No shipments yet.');
});
route('/returns', async () => head('Returns', 'Return requests are reviewed by the marketplace. Approved returns are refunded and deducted from your balance.') +
  table([['Order', (r) => `<a href="#/orders/${r.order_id}">${esc(r.order_no)}</a><br><small>${dt(r.created_at)}</small>`], ['Items', (r) => esc(r.item_names)], ['Customer', (r) => esc(r.customer_name)], ['Reason', (r) => esc(r.reason)],
    ['Refund value', (r) => money(r.subtotal - r.discount), 'right'], ['Status', (r) => badge(r.status, r.status === 'requested' ? 'In review' : null)]], await api(S + '/returns'), 'No return requests.'));

/* ---------- Finance ---------- */
const TXN = { sale: 'Item price credit', commission: 'Commission', payment_fee: 'Payment fee', refund: 'Refund', commission_refund: 'Commission reversal', fee_refund: 'Payment fee reversal', adjustment: 'Adjustment',
  fee_tax: 'Tax on fees', fee_tax_refund: 'Tax reversal', delivery_charge: 'Delivery charge', return_charge: 'Return charge' };
const amt = (v) => `<span class="${v < 0 ? 'neg' : ''}">${money(v)}</span>`;
const submitBtn = (p) => p.kind === 'invoice' && p.status === 'pending' ? `<button class="btn sm" data-act="payInvoice" data-id="${p.id}" data-no="${esc(p.doc_no)}" data-amount="${p.amount}">I have paid</button>` : '';
route('/finance', async (_, qy) => {
  const tab = qy.status || '', f = await api(S + '/finance' + qs({ type: qy.type, from: qy.from, to: qy.to, payout_id: qy.payout_id }));
  const self = f.fulfillment === 'self', hasInv = self || f.invoices.length || f.commission_uninvoiced, hasPay = !self || f.payouts.length || f.balance;
  let body;
  if (tab === 'statements') body = '<p class="muted">Weekly account statements (Monday to Sunday). Entries are added on the delivery date.</p>' +
    table([['Week', (s) => { const e = new Date(new Date(s.week_start).getTime() + 6 * 864e5); return `<b>${day(s.week_start)} – ${day(e)}</b>`; }], ['Orders', (s) => s.orders, 'right'], ['Sales credited', (s) => money(s.sales), 'right'], ['Fees & commission', (s) => amt(s.fees), 'right'],
      ['Refunds', (s) => amt(s.refunds), 'right'], ['Adjustments', (s) => amt(s.adjustments), 'right'], ['Net', (s) => `<b>${amt(s.net)}</b>`, 'right'], ['Settlement', (s) => s.unpaid ? badge('pending', 'Open') : badge('paid', 'Settled')],
      ['', (s) => `<a class="btn sm ghost" href="#/finance${qs({ status: 'transactions', from: s.week_start, to: new Date(new Date(s.week_start).getTime() + 6 * 864e5).toISOString().slice(0, 10) })}">Details</a>`]], f.statements, 'No statements yet.');
  else if (tab === 'transactions') body = `<form class="filters" data-form="txnFilter">${select('type', 'Type', [['', 'All types'], ...Object.entries(TXN)], qy.type)}${field('from', 'From', qy.from || '', 'type="date"')}${field('to', 'To', qy.to || '', 'type="date"')}<button class="btn ghost">Filter</button></form>` +
    table([['Date', (t) => dt(t.created_at), 'nowrap'], ['Type', (t) => esc(TXN[t.type] || t.type)], ['Details', (t) => esc(t.note)], ['Order', (t) => t.order_id ? `<a href="#/orders/${t.order_id}">${esc(t.order_no)}</a>` : '—'],
      ['Amount', (t) => `<b>${amt(t.amount)}</b>`, 'right'], ['Settled in', (t) => t.payout_id ? `<a href="#/finance/doc/${t.payout_id}">#${t.payout_id}</a>` : badge('pending', 'Open')]], f.transactions, 'No transactions match.') +
    `<p class="right"><b>Total of ${f.transactions.length} entries: ${money(f.transactions.reduce((a, t) => a + t.amount, 0))}</b></p>`;
  else if (tab === 'payouts') body = `<div class="card"><h2>Payout bank account</h2>${f.bank.bank_account ? `<dl class="kv"><dt>Bank</dt><dd>${esc(f.bank.bank_name)}</dd><dt>Account title</dt><dd>${esc(f.bank.bank_title)}</dd><dt>IBAN / account</dt><dd>${esc(f.bank.bank_account)}</dd></dl>` : '<p class="neg">No bank account added.</p>'}<a href="#/settings">Change in Store Settings</a></div>` +
    table([['Payout', (p) => `<a href="#/finance/doc/${p.id}"><b>${esc(p.doc_no)}</b></a>`], ['Orders delivered', (p) => `${day(p.period_from)} – ${day(p.period_to)}`], ['Amount', (p) => `<b>${money(p.amount)}</b>`, 'right'], ['Status', (p) => badge(p.status, DOC_STATUS.payout[p.status])],
      ['Bank reference', (p) => esc(p.reference || '—')], ['Paid on', (p) => dt(p.paid_at)], ['', (p) => `<a class="btn sm ghost" href="#/finance/doc/${p.id}">View statement</a>`]], f.payouts, 'No payouts yet.');
  else if (tab === 'invoices') body = '<p class="muted">For orders you deliver with your own logistics, you collect the cash from the customer and pay the marketplace its commission. Each invoice lists the commission order by order. Pay it, then click "I have paid" and enter your payment reference.</p>' +
    table([['Invoice', (p) => `<a href="#/finance/doc/${p.id}"><b>${esc(p.doc_no)}</b></a><br><small>Issued ${day(p.created_at)}</small>`], ['Orders', (p) => p.orders, 'right'], ['Orders delivered', (p) => `${day(p.period_from)} – ${day(p.period_to)}`], ['Commission due', (p) => `<b>${money(p.amount)}</b>`, 'right'],
      ['Status', (p) => badge(p.status, DOC_STATUS.invoice[p.status])], ['Your payment ref', (p) => esc(p.seller_ref || '—')], ['', (p) => `<div class="btns"><a class="btn sm ghost" href="#/finance/doc/${p.id}">View invoice</a>${submitBtn(p)}</div>`]], f.invoices, 'No commission invoices yet.');
  else { const t = f.totals; body = `<div class="banner" style="background:var(--pri-l);color:var(--pri-d);border-color:#bfe3de"><b>Your settlement model:</b> ${self
      ? 'you deliver orders with your own logistics and collect payment from customers. The marketplace invoices you its commission order by order.'
      : 'the marketplace delivers your orders and collects payment. You are paid the item value minus commission and fees.'} Commission: <b>${f.commission_pct != null ? f.commission_pct + '% on all products' : 'by product category'}</b>.</div>
    ${hasPay ? `<div class="grid g4">${stat('Available balance', money(f.balance), 'Will be included in the next payout', 'pri')}${stat('Payout being processed', money(f.pending_payout))}${stat('Paid out so far', money(f.paid_out))}${stat('Orders in the pipeline', money(f.in_transit), 'Not delivered yet')}</div><br>` : ''}
    ${hasInv ? `<div class="grid g4">${stat('Invoices to pay', money(f.invoices_unpaid), '<a href="#/finance?status=invoices">View invoices</a>', f.invoices_unpaid ? 'bad' : '')}${stat('Commission not yet invoiced', money(f.commission_uninvoiced), 'Delivered orders, next invoice', 'warn')}
      ${stat('Payment being verified', money(f.invoices_submitted))}${stat('Commission paid so far', money(f.invoices_paid), 'On ' + money(f.self_sales) + ' collected by you')}</div><br>` : ''}
    <div class="card" style="max-width:560px"><h2>Lifetime summary</h2><div class="sum">${hasInv ? `<div><span>Sales collected by you (own logistics)</span><span>${money(f.self_sales)}</span></div>` : ''}<div><span>Sales collected by marketplace</span><span>${money(t.sales)}</span></div><div><span>Marketplace commission</span><span>${amt(t.commission)}</span></div>
      <div><span>Payment handling fees</span><span>${amt(t.fees)}</span></div><div><span>Tax on fees</span><span>${amt(t.tax)}</span></div><div><span>Delivery and return charges</span><span>${amt(t.charges)}</span></div>
      <div><span>Refunds to customers</span><span>${amt(t.refunds)}</span></div><div><span>Adjustments</span><span>${amt(t.adjustments)}</span></div>
      <div class="tot"><span>Your net earnings</span><span>${money(f.self_sales + t.sales + t.commission + t.fees + t.tax + t.charges + t.refunds + t.adjustments)}</span></div></div></div>`; }
  const unpaid = f.invoices.filter((p) => p.status === 'pending').length;
  return head('Finance', 'Your earnings, commission, statements and settlements') +
    tabs('#/finance', tab, [['', 'Overview'], ['statements', 'Account statements'], ['transactions', 'Transactions'], ...(hasPay ? [['payouts', 'Payouts']] : []), ...(hasInv ? [['invoices', 'Commission invoices', unpaid]] : [])]) + body;
});
forms.txnFilter = (v) => { location.hash = '/finance' + qs({ status: 'transactions', ...v }); };
route('/finance/doc/:id', async (p) => {
  const d = await api(`${S}/settlements/${p.id}`);
  return head(d.kind === 'invoice' ? 'Commission invoice' : 'Payout statement', esc(d.doc_no), `<button class="btn ghost" onclick="print()">Print</button>${submitBtn(d)}<a class="btn ghost" href="#/finance?status=${d.kind === 'invoice' ? 'invoices' : 'payouts'}">Back</a>`) + settlementDoc(d);
});
actions.payInvoice = (d) => modal('Pay invoice ' + d.no, `<p>Pay <b>${money(d.amount)}</b> to the marketplace, then enter your payment reference so they can confirm it.</p>${field('reference', 'Your payment reference / TID', '', 'required')}`,
  async (v) => { await api(`${S}/invoices/${d.id}/submit`, v); toast('Payment submitted. The marketplace will confirm it.'); }, 'Submit payment');

/* ---------- Vouchers, reviews, settings ---------- */
route('/vouchers', async () => head('Vouchers', 'Discount codes customers can use on your products', '<button class="btn" data-act="newVoucher">+ Create voucher</button>') +
  table([['Code', (v) => `<b>${esc(v.code)}</b>`], ['Discount', (v) => v.type === 'percent' ? v.value + '% off' : money(v.value) + ' off'], ['Min spend', (v) => money(v.min_spend), 'right'], ['Used', (v) => `${v.used} / ${v.usage_limit}`, 'right'], ['Ends', (v) => day(v.ends_at)],
    ['Status', (v) => badge(v.active ? 'active' : 'inactive')], ['', (v) => `<button class="btn sm ghost" data-act="toggleVoucher" data-id="${v.id}">${v.active ? 'Pause' : 'Resume'}</button>`]], await api(S + '/vouchers'), 'No vouchers yet.'));
actions.newVoucher = () => modal('Create voucher', `<div class="row">${field('code', 'Code (e.g. EID10)', '', 'required')}${select('type', 'Type', [['percent', 'Percent off'], ['fixed', 'Fixed amount off']])}${field('value', 'Value', '', 'type="number" min="1" step="any" required')}</div>
  <div class="row">${field('min_spend', 'Minimum spend (Rs.)', 0, 'type="number" min="0"')}${field('usage_limit', 'Usage limit', 100, 'type="number" min="1"')}${field('ends_at', 'End date', '', 'type="date"')}</div>`,
  async (v) => { await api(S + '/vouchers', v); toast('Voucher created'); }, 'Create');
actions.toggleVoucher = async (d) => { await api(`${S}/vouchers/${d.id}/toggle`, {}); render(); };
route('/reviews', async () => head('Reviews', 'What customers say about your products') +
  table([['Product', (r) => `<div class="cellp">${thumb(r.image, r.product)}<div>${esc(r.product)}<br><small>${esc(r.customer)} · ${day(r.created_at)}</small></div></div>`], ['Rating', (r) => stars(r.rating)],
    ['Review', (r) => esc(r.comment) + (r.reply ? `<br><small><b>Your reply:</b> ${esc(r.reply)}</small>` : '')], ['', (r) => `<button class="btn sm ghost" data-act="reply" data-id="${r.id}">${r.reply ? 'Edit reply' : 'Reply'}</button>`]], await api(S + '/reviews'), 'No reviews yet.'));
actions.reply = (d) => modal('Reply to review', '<label>Your reply<textarea name="reply" rows="3" required></textarea></label>', async (v) => { await api(`${S}/reviews/${d.id}/reply`, v); toast('Reply posted'); }, 'Post reply');
route('/settings', async () => {
  const [me, site] = await Promise.all([api(S + '/me'), api('/api/site')]); const s = (ME = me).seller, doc = (n) => (n ? `${S}/docs/${n}` : '');
  return head('Store Settings', `Shop status: ${badge(s.status)} · ${TERMS[s.fulfillment]} · Commission: ${s.commission_pct != null ? s.commission_pct + '% on all products' : 'by category'} <small>(set by the marketplace)</small>`) + `<form data-form="profile" style="max-width:820px">
    ${s.status === 'rejected' ? `<div class="banner bad"><b>Your application was not approved:</b> ${esc(s.reject_reason || '')}<br>Correct the details below and save to send it for review again.</div>` : ''}
    <div class="card"><h2>Business details &amp; CNIC</h2>${businessFields(s, site.categories, doc)}
      <label><input type="checkbox" name="holiday_mode" ${s.holiday_mode ? 'checked' : ''}>Holiday mode (stop taking new orders)</label></div>
    <div class="card"><h2>Pickup &amp; return address</h2>${addressFields(s)}</div>
    <div class="card"><h2>Bank account for payouts</h2>${bankFields(s, doc)}</div>
    <button class="btn">${s.status === 'rejected' ? 'Save and resubmit for review' : 'Save settings'}</button></form>` + passwordCard(S);
});
forms.profile = async (v) => { await api(S + '/profile', v, 'PUT'); toast('Settings saved'); setTimeout(() => location.reload(), 600); };
