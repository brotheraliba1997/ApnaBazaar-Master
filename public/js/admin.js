// Admin panel: the marketplace owner's control room.
const A = '/api/admin';
let ADMIN = null;
const NAV = [['/', 'Dashboard'], ['', 'Marketplace'], ['/sellers', 'Sellers'], ['/products', 'Products'], ['/bulk', 'Import & export'], ['/categories', 'Categories & commission'], ['/customers', 'Customers'],
  ['', 'Operations'], ['/orders', 'Orders'], ['/returns', 'Returns & refunds'], ['/couriers', 'Couriers'],
  ['', 'Money'], ['/finance', 'Vendor payouts'], ['/courier-money', 'Courier payments'], ['/expenses', 'Expenses'], ['/accounts', 'Accounts & cash'],
  ['', 'Reports'], ['/pnl', 'Profit & loss'], ['/reports', 'All reports'],
  ['', 'Storefront'], ['/cms/banners', 'Banners'], ['/cms/pages', 'Pages'], ['/cms/home', 'Homepage & site'],
  ['', 'System'], ['/settings', 'Settings']];
const ORDER_TABS = [['', 'All'], ['pending', 'Pending'], ['ready_to_ship', 'Ready to ship'], ['shipped', 'Shipped'], ['delivered', 'Delivered'], ['failed_delivery', 'Failed delivery'], ['cancelled', 'Cancelled'], ['returned', 'Returned']];
const head = (title, sub = '', right = '') => `<div class="pagehead"><div><h1>${esc(title)}</h1><div class="muted">${sub}</div></div><div class="btns">${right}</div></div>`;
const amt = (v) => `<span class="${v < 0 ? 'neg' : ''}">${money(v)}</span>`;

(async function boot() {
  let me; try { me = await api(A + '/me'); } catch { return loginScreen('admin', 'Marketplace Admin', 'admin@demo.pk', '<p class="muted" style="margin:12px 0 0"><a href="/">Back to store</a></p>'); }
  ADMIN = me;
  const BADGE = { '/sellers': 'sellers', '/products': 'products', '/orders': 'orders', '/returns': 'returns', '/finance': 'finance' };
  document.body.innerHTML = `<div class="navback" data-act="navToggle"></div><div class="shell"><aside class="side"><div class="brand">🛡 Admin Panel</div><div class="sub">Marketplace control</div>
    <nav>${NAV.map(([h, t]) => h ? `<a href="#${h}" data-nav="${h}">${t}${BADGE[h] ? `<b class="nb" data-badge="${BADGE[h]}" hidden></b>` : ''}</a>` : `<div class="sep">${t}</div>`).join('')}
    <div class="sep">${esc(me.name)}</div><a href="/" target="_blank">View storefront</a><a href="/seller" target="_blank">Seller Centre</a><a href="#" data-act="logout" data-role="admin">Log out</a></nav></aside>
    <main class="main"><div class="mbar"><button data-act="navToggle" aria-label="Open menu">☰</button><b>Admin Panel</b></div><div id="view"></div></main></div>`;
  onAuthFail = () => location.reload();
  afterRender = (p) => {
    document.querySelectorAll('[data-nav]').forEach((a) => a.classList.toggle('on', a.dataset.nav === '/' ? p === '/' : p.startsWith(a.dataset.nav)));
    // Counters show what is waiting for the admin: new sellers, products to review, returns, parcels, money to settle.
    api(A + '/badges').then((b) => document.querySelectorAll('[data-badge]').forEach((el) => { el.textContent = b[el.dataset.badge] || ''; el.hidden = !b[el.dataset.badge]; })).catch(() => {});
  };
  render();
})();
forms.search = (v, f) => { location.hash = f.dataset.base.slice(1) + qs({ status: f.dataset.status, q: v.q }); };

route('/', async () => {
  const d = await api(A + '/dashboard'), c = d.counts;
  const todo = [[d.sellers.pending, 'sellers waiting for approval', '#/sellers'], [d.pending_products, 'products waiting for review', '#/products?status=pending'], [d.pending_returns, 'return requests to decide', '#/returns'],
    [c.shipped, 'parcels in transit (update delivery result)', '#/orders?status=shipped'], [d.pending_payouts.n, `payouts to transfer (${money(d.pending_payouts.v)})`, '#/finance?status=payouts'], [d.invoices_to_confirm, 'commission payments from sellers to confirm', '#/finance?status=invoices']].filter((t) => t[0]);
  return head('Dashboard', `${greet(ADMIN.name)}. Here is the whole marketplace at a glance.`) + `
    <div class="grid g4">${stat('Total sales (GMV)', money(d.gmv.v), d.gmv.n + ' orders', 'pri')}${stat('Last 30 days', money(d.gmv30.v), d.gmv30.n + ' orders')}
      ${stat('Your commission income', money(d.commission), '+ ' + money(d.fees) + ' payment fees', 'pri')}${stat('Owed to sellers', money(d.owed), 'Sellers owe us ' + money(d.receivable) + ' commission', 'warn')}</div><br>
    <div class="grid g4">${stat('Active sellers', d.sellers.active || 0, (d.sellers.pending || 0) + ' pending')}${stat('Customers', d.customers)}${stat('Orders in progress', (c.pending || 0) + (c.ready_to_ship || 0) + (c.shipped || 0))}${stat('Delivered orders', c.delivered || 0)}</div><br>
    <div class="grid g2"><div class="card"><h2>Sales, last 14 days</h2>${barChart(d.series)}</div>
      <div class="card"><h2>Needs your action</h2>${todo.length ? todo.map((t) => `<p><a href="${t[2]}"><b>${t[0]}</b> ${t[1]}</a></p>`).join('') : '<p class="muted">Nothing pending.</p>'}</div></div>
    <div class="card"><h2>Top sellers</h2>${table([['Shop', (r) => esc(r.shop_name)], ['Orders', (r) => r.orders, 'right'], ['Sales', (r) => money(r.revenue), 'right']], d.top_sellers)}</div>`;
});

/* ---------- Sellers ---------- */
route('/sellers', async () => head('Sellers', 'Approve new shops and manage existing ones') +
  table([['Shop', (s) => `<a href="#/sellers/${s.id}"><b>${esc(s.shop_name)}</b></a><br><small>${esc(s.owner)} · ${esc(s.email)} · ${esc(s.phone || '')}</small>`], ['City', (s) => esc(s.city)], ['Products', (s) => s.products, 'right'], ['Orders', (s) => s.orders, 'right'],
    ['Delivered sales', (s) => money(s.revenue), 'right'], ['Terms', (s) => `${s.fulfillment === 'self' ? 'Seller logistics → invoice' : 'Our logistics → payout'}<br><small>Commission: ${s.commission_pct != null ? `<b>${s.commission_pct}%</b> vendor rate` : 'category rates'}</small>`],
    ['Open settlement', (s) => (s.balance ? `We owe ${money(s.balance)}` : '') + (s.balance && s.commission_due ? '<br>' : '') + (s.commission_due ? `Owes us ${money(s.commission_due)}` : '') || '—', 'right'], ['Bank', (s) => s.bank_account ? `${esc(s.bank_name)}<br><small>${esc(s.bank_account)}</small>` : '<small class="neg">Not added</small>'], ['Status', (s) => badge(s.status)],
    ['', (s) => `<div class="btns"><a class="btn sm ${['pending', 'rejected'].includes(s.status) ? '' : 'ghost'}" href="#/sellers/${s.id}">${s.status === 'pending' ? 'Review application' : 'View details'}</a>
      ${s.status === 'suspended' ? `<button class="btn sm" data-act="sellerStatus" data-id="${s.id}" data-status="active">Reactivate</button>` : ''}${s.status === 'active' ? `<button class="btn sm danger" data-act="sellerStatus" data-id="${s.id}" data-status="suspended">Suspend</button>` : ''}
      <button class="btn sm ghost" data-act="terms" data-id="${s.id}" data-name="${esc(s.shop_name)}" data-f="${s.fulfillment}" data-pct="${s.commission_pct ?? ''}">Terms</button>
      <button class="btn sm ghost" data-act="adjust" data-id="${s.id}" data-name="${esc(s.shop_name)}">Adjust balance</button></div>`]], await api(A + '/sellers')));
actions.terms = (d) => modal('Commercial terms: ' + d.name, `
  ${select('fulfillment', 'Who delivers this seller\'s orders?', [['marketplace', 'Our logistics: we collect the cash and pay the seller (payout)'], ['self', "Seller's own logistics: seller collects the cash and pays our commission (invoice)"]], d.f)}
  ${field('commission_pct', 'Vendor-wise commission % (leave empty to use category-wise rates)', d.pct, 'type="number" min="0" max="50" step="any" placeholder="Category rates"')}
  <small>Changes apply to new orders only. Orders already placed keep the terms they were placed with.</small>
  ${d.f === 'self' ? '<p class="tip" style="margin-top:12px">This vendor delivers with its own logistics. If it ships with a courier account of its own, you can connect it under <a href="#/couriers?status=vendors">Couriers › Vendor courier accounts</a>.</p>' : ''}`,
  async (v) => { await api(`${A}/sellers/${d.id}/terms`, v); toast('Terms saved'); });
actions.sellerStatus = async (d) => { if (d.status === 'suspended' && !(await ask('Suspend this seller? Their products will be hidden from customers.', 'Suspend seller', true))) return; await api(`${A}/sellers/${d.id}/status`, { status: d.status }); toast('Seller updated'); render(); };
actions.adjust = (d) => modal('Adjust balance: ' + d.name, `<p class="muted">Use a positive amount to credit the seller (e.g. compensation) or a negative amount to charge them (e.g. penalty). It appears in their next payout.</p>
  ${field('amount', 'Amount (Rs.)', '', 'type="number" step="any" required')}${field('note', 'Reason shown to the seller', '', 'required')}`, async (v) => { await api(A + '/adjustments', { ...v, seller_id: d.id }); toast('Adjustment added'); }, 'Add');

/* ---------- Seller application review ---------- */
const docImg = (name, text) => `<div><small>${text}</small>${name ? `<a href="${A}/docs/${name}" target="_blank" title="Open full size"><img class="docimg" src="${A}/docs/${name}" alt="${text}"></a>` : '<div class="empty" style="padding:22px">Not uploaded</div>'}</div>`;
const val = (v) => (v == null || v === '' ? '<span class="neg">Not provided</span>' : esc(v));
route('/sellers/:id', async (p) => {
  const s = await api(`${A}/sellers/${p.id}`);
  const match = s.legal_name && s.bank_title && s.legal_name.trim().toLowerCase() === s.bank_title.trim().toLowerCase();
  return head(s.shop_name, `${badge(s.status)} · Applied ${dt(s.created_at)}${s.reject_reason ? ` · <span class="neg">Rejected: ${esc(s.reject_reason)}</span>` : ''}`,
    `${s.status !== 'active' ? `<button class="btn" data-act="sellerStatus" data-id="${s.id}" data-status="active">${s.status === 'suspended' ? 'Reactivate' : 'Approve seller'}</button>` : ''}
     ${['pending', 'rejected'].includes(s.status) ? `<button class="btn danger" data-act="rejectSeller" data-id="${s.id}">Reject</button>` : ''}${s.status === 'active' ? `<button class="btn danger" data-act="sellerStatus" data-id="${s.id}" data-status="suspended">Suspend</button>` : ''}
     <button class="btn ghost" data-act="terms" data-id="${s.id}" data-name="${esc(s.shop_name)}" data-f="${s.fulfillment}" data-pct="${s.commission_pct ?? ''}">Terms</button><a class="btn ghost" href="#/sellers">Back</a>`) + `
    ${s.status === 'pending' ? '<div class="banner">Check that the CNIC photos are readable, the CNIC name matches the bank account title, and the cheque shows the same account number. Then approve or reject.</div>' : ''}
    <div class="grid g2"><div>
      <div class="card"><h2>Account &amp; business</h2><dl class="kv"><dt>Owner</dt><dd>${val(s.owner)}</dd><dt>Email</dt><dd>${val(s.email)}</dd><dt>Mobile</dt><dd>${val(s.phone)}</dd>
        <dt>Seller type</dt><dd>${val(s.seller_type && label(s.seller_type))}</dd><dt>Legal name</dt><dd>${val(s.legal_name)}</dd><dt>CNIC / NTN</dt><dd>${val(s.cnic)}</dd><dt>Main category</dt><dd>${val(s.main_category)}</dd></dl></div>
      <div class="card"><h2>Addresses</h2><dl class="kv"><dt>City</dt><dd>${val(s.city)}</dd><dt>Warehouse / pickup</dt><dd>${val(s.warehouse_address)}</dd><dt>Return address</dt><dd>${val(s.return_address)}</dd></dl></div>
      <div class="card"><h2>Commercial terms</h2><dl class="kv"><dt>Delivery</dt><dd>${s.fulfillment === 'self' ? "Seller's own logistics (commission invoice)" : 'Our logistics (payout)'}</dd><dt>Commission</dt><dd>${s.commission_pct != null ? s.commission_pct + '% vendor rate' : 'Category rates'}</dd>
        <dt>Products</dt><dd>${s.products}</dd><dt>Orders</dt><dd>${s.orders}</dd><dt>Delivered sales</dt><dd>${money(s.revenue)}</dd></dl></div></div>
    <div><div class="card"><h2>CNIC</h2><div class="grid" style="grid-template-columns:1fr 1fr">${docImg(s.cnic_front, 'Front')}${docImg(s.cnic_back, 'Back')}</div></div>
      <div class="card"><h2>Bank account</h2><dl class="kv"><dt>Bank</dt><dd>${val(s.bank_name)}</dd><dt>Account title</dt><dd>${val(s.bank_title)} ${s.bank_title ? (match ? badge('active', 'Matches legal name') : badge('pending', 'Differs from legal name')) : ''}</dd>
        <dt>IBAN / account</dt><dd>${val(s.bank_account)}</dd><dt>Branch</dt><dd>${val(s.bank_branch)}</dd></dl><br>${docImg(s.cheque_image, 'Cheque leaf')}</div></div></div>`;
});
actions.rejectSeller = (d) => modal('Reject seller application', select('why', 'Reason', ['CNIC photo is unclear or incomplete', 'CNIC name does not match bank account title', 'Cheque leaf is missing or unreadable', 'Bank account details look incorrect', 'Business details are incomplete', 'Other'].map((r) => [r, r])) +
  field('note', 'Extra note for the seller (optional)'), async (v) => { await api(`${A}/sellers/${d.id}/status`, { status: 'rejected', reason: v.why + (v.note ? ' - ' + v.note : '') }); toast('Application rejected. The seller can correct it and resubmit.'); }, 'Reject application');

/* ---------- Product listing review ---------- */
route('/products/:id', async (prm) => {
  const p = await api(`${A}/products/${prm.id}`), imgs = parseImages(p), eff = p.sale_price || p.price;
  return head(p.name, `${badge(p.status)} · Listed ${dt(p.created_at)} · by <a href="#/sellers/${p.seller_id}">${esc(p.shop_name)}</a>${p.reject_reason ? ` · <span class="neg">${esc(p.reject_reason)}</span>` : ''}`,
    `${p.status !== 'active' && p.status !== 'inactive' ? `<button class="btn" data-act="approve" data-id="${p.id}">Approve</button>` : ''}${p.status !== 'rejected' ? `<button class="btn danger" data-act="reject" data-id="${p.id}">${p.status === 'pending' ? 'Reject' : 'Take down'}</button>` : ''}<button class="btn ghost" data-act="adminProduct" data-id="${p.id}">Edit</button><button class="btn ghost" data-act="adminStock" data-id="${p.id}" data-name="${esc(p.name)}" data-stock="${p.stock}">Stock</button><a class="btn ghost" href="#/products?status=pending">Back</a>`) + `
    <div class="card"><h2>Photos (${imgs.length})</h2>${imgs.length ? `<div class="gallery">${imgs.map((u) => `<a href="${esc(u)}" target="_blank"><img src="${esc(u)}" alt=""></a>`).join('')}</div>` : '<div class="banner bad" style="margin:0">This listing has no photos.</div>'}</div>
    ${p.ranking ? `<div class="card"><h2>Storefront ranking: #${p.ranking.rank} of ${p.ranking.of} <small>(score ${p.ranking.score})</small></h2>
      <p class="muted">Higher score = shown earlier in search, categories and home sections. ${p.ranking.sold7} sold in 7 days · ${p.ranking.sold30} in 30 days · ${p.ranking.sold} lifetime · ${p.ranking.views} page views.</p>
      <div class="grid g4">${Object.entries(p.ranking.factors).map(([k, v]) => stat(label(k), `<span class="${v < 0 ? 'neg' : ''}">${v > 0 ? '+' : ''}${v}</span>`)).join('')}</div></div>` : ''}
    <div class="grid g2"><div class="card"><h2>Listing details</h2><dl class="kv"><dt>Category</dt><dd>${esc(p.category)}</dd><dt>Brand</dt><dd>${val(p.brand)}</dd><dt>Seller SKU</dt><dd>${esc(p.sku)}</dd>
        <dt>Price</dt><dd>${money(p.price)}${p.sale_price ? ` → sale ${money(p.sale_price)} (-${Math.round((1 - p.sale_price / p.price) * 100)}%)` : ''}</dd><dt>Commission</dt><dd>${p.commission_pct}% = ${money(eff * p.commission_pct / 100)} per unit</dd>
        <dt>Stock</dt><dd>${p.stock}</dd><dt>Warranty</dt><dd>${val(p.warranty)}</dd><dt>In the box</dt><dd>${val(p.box_contents)}</dd><dt>Package</dt><dd>${p.weight_kg} kg${p.dimensions ? ' · ' + esc(p.dimensions) + ' cm' : ''}</dd>
        <dt>Seller</dt><dd>${esc(p.shop_name)}, ${esc(p.seller_city || '')} ${badge(p.seller_status)}</dd></dl></div>
      <div class="card"><h2>Highlights</h2>${lines(p.highlights).length ? `<ul>${lines(p.highlights).map((l) => `<li>${esc(l)}</li>`).join('')}</ul>` : '<p class="muted">None given.</p>'}<h2>Description</h2><p style="white-space:pre-wrap">${val(p.description)}</p></div></div>`;
});

/* ---------- Products ---------- */
route('/products', async (_, qy) => {
  const d = await api(A + '/products' + qs(qy)), c = d.counts;
  return head('Products', 'Approve new listings, and add or edit products for any vendor', '<button class="btn" data-act="adminProduct">+ Add product</button>') +
    tabs('#/products', qy.status, [['', 'All', Object.values(c).reduce((a, b) => a + b, 0)], ['pending', 'Waiting for review', c.pending || 0], ['active', 'Live', c.active || 0], ['inactive', 'Inactive', c.inactive || 0], ['rejected', 'Rejected', c.rejected || 0]]) +
    `<form class="filters" data-form="search" data-base="#/products" data-status="${esc(qy.status || '')}"><input name="q" placeholder="Product, SKU or shop" value="${esc(qy.q || '')}"><button class="btn ghost">Search</button></form>` +
    table([['Product', (p) => `<div class="cellp">${thumb(p.image, p.name)}<div><a href="#/products/${p.id}"><b>${esc(p.name)}</b></a><br><small>SKU ${esc(p.sku)} · ${esc(p.category)} · ${parseImages(p).length} photo(s)</small></div></div>`], ['Shop', (p) => esc(p.shop_name)],
      ['Price', (p) => p.sale_price ? `${money(p.sale_price)} <small><s>${money(p.price)}</s></small>` : money(p.price), 'right'], ['Stock', (p) => p.stock, 'right'], ['Status', (p) => badge(p.status) + (p.reject_reason ? `<br><small>${esc(p.reject_reason)}</small>` : '')],
      ['', (p) => `<div class="btns"><a class="btn sm ${p.status === 'pending' ? '' : 'ghost'}" href="#/products/${p.id}">${p.status === 'pending' ? 'Review' : 'View'}</a><button class="btn sm ghost" data-act="adminProduct" data-id="${p.id}">Edit</button>${p.status === 'rejected' ? `<button class="btn sm" data-act="approve" data-id="${p.id}">Approve</button>` : ''}${p.status !== 'rejected' && p.status !== 'pending' ? `<button class="btn sm danger" data-act="reject" data-id="${p.id}">${p.status === 'pending' ? 'Reject' : 'Take down'}</button>` : ''}</div>`]], d.products, 'No products here.');
});
actions.approve = async (d) => { await api(`${A}/products/${d.id}/review`, { approve: true }); toast('Product is now live'); render(); };
actions.reject = (d) => modal('Reject product', select('reason', 'Reason shown to the seller', ['Poor or missing photo', 'Wrong category', 'Incomplete description', 'Prohibited or counterfeit item', 'Price looks incorrect'].map((r) => [r, r])),
  async (v) => { await api(`${A}/products/${d.id}/review`, { approve: false, reason: v.reason }); toast('Product rejected'); }, 'Reject');

/* ---------- Orders ---------- */
const adminButtons = (o) => `<div class="btns">${o.status === 'ready_to_ship' ? `<button class="btn sm" data-act="setStatus" data-id="${o.id}" data-status="shipped">Courier picked up</button>` : ''}
  ${o.status === 'shipped' ? `<button class="btn sm" data-act="setStatus" data-id="${o.id}" data-status="delivered">Mark delivered</button><button class="btn sm danger" data-act="setStatus" data-id="${o.id}" data-status="failed_delivery">Delivery failed</button>` : ''}
  ${['pending', 'ready_to_ship'].includes(o.status) ? `<button class="btn sm danger" data-act="cancel" data-id="${o.id}">Cancel</button>` : ''}</div>`;
route('/orders', async (_, qy) => {
  const d = await api(A + '/orders' + qs(qy)), c = d.counts;
  return head('Orders', 'All orders across every seller. Record courier results here; delivery credits the seller automatically.') +
    tabs('#/orders', qy.status, ORDER_TABS.map(([v, t]) => [v, t, v ? c[v] || 0 : Object.values(c).reduce((a, b) => a + b, 0)])) +
    `<form class="filters" data-form="search" data-base="#/orders" data-status="${esc(qy.status || '')}"><input name="q" placeholder="Order no, tracking, customer or shop" value="${esc(qy.q || '')}"><button class="btn ghost">Search</button></form>` +
    table([['Order', (o) => `<a href="#/orders/${o.id}"><b>${esc(o.order_no)}</b></a><br><small>${dt(o.created_at)}</small>`, 'nowrap'], ['Shop', (o) => esc(o.shop_name)], ['Customer', (o) => `${esc(o.customer_name)}<br><small>${esc(o.ship_city)}</small>`],
      ['Items', (o) => `${esc(o.item_names)}<br><small>${o.item_count} unit(s)</small>`], ['Total', (o) => money(o.total), 'right'], ['Shipment', (o) => o.tracking_no ? `${esc(o.courier_name)}<br><small>${esc(o.tracking_no)}</small>` : '—'], ['Status', (o) => badge(o.status)], ['', adminButtons]], d.orders, 'No orders in this tab.');
});
actions.setStatus = async (d) => {
  const text = { shipped: 'Confirm the courier picked up this parcel?', delivered: 'Mark as delivered? The seller will be credited for this order.', failed_delivery: 'Mark delivery as failed? Stock goes back to the seller.' }[d.status];
  if (!(await ask(text, { shipped: 'Courier picked up', delivered: 'Mark delivered', failed_delivery: 'Delivery failed' }[d.status], d.status === 'failed_delivery'))) return; await api(`${A}/orders/${d.id}/status`, { status: d.status }); toast('Order updated'); render();
};
actions.cancel = (d) => modal('Cancel order', field('reason', 'Reason', '', 'required'), async (v) => { await api(`${A}/orders/${d.id}/status`, { status: 'cancelled', reason: v.reason }); toast('Order cancelled'); }, 'Cancel order');
route('/orders/:id', async (p) => {
  const o = await api(`${A}/orders/${p.id}`);
  return head('Order ' + o.order_no, `${dt(o.created_at)} · ${badge(o.status)} · ${esc(o.shop_name)} · ${o.fulfillment === 'self' ? "Seller's own logistics (commission invoice)" : 'Our logistics (payout)'}`, '<a class="btn ghost" href="#/orders">Back</a>') + adminButtons(o) + `<br>
    <div class="grid g2"><div><div class="card"><h2>Items</h2>${table([['Item', (i) => `${esc(i.name)}<br><small>SKU ${esc(i.sku)} · ${i.commission_pct}% commission</small>`], ['Price', (i) => money(i.price), 'right'], ['Qty', (i) => i.qty, 'right'], ['Total', (i) => money(i.price * i.qty), 'right']], o.items)}
        <br><div class="sum"><div><span>Subtotal</span><span>${money(o.subtotal)}</span></div><div><span>Voucher discount</span><span>-${money(o.discount)}</span></div><div><span>Shipping</span><span>${money(o.shipping_fee)}</span></div><div class="tot"><span>Total (${esc(o.payment_method)})</span><span>${money(o.total)}</span></div></div></div>
      <div class="card"><h2>Seller ledger entries</h2>${table([['Entry', (t) => esc(t.note)], ['Amount', (t) => amt(t.amount), 'right']], o.transactions, 'Created when the order is delivered.')}</div></div>
    <div><div class="card"><h2>Customer & delivery</h2><dl class="kv"><dt>Customer</dt><dd>${esc(o.customer_name)} (${esc(o.customer_email)})</dd><dt>Deliver to</dt><dd>${esc(o.ship_name)}, ${esc(o.ship_phone)}<br>${esc(o.ship_address)}, ${esc(o.ship_city)}</dd>
        <dt>Courier</dt><dd>${esc(o.courier_name || '—')}</dd><dt>Tracking no</dt><dd>${esc(o.tracking_no || '—')}</dd>${o.cancel_reason ? `<dt>Cancelled</dt><dd>${esc(o.cancel_reason)} (by ${esc(o.cancelled_by)})</dd>` : ''}
        ${o.return_status ? `<dt>Return</dt><dd>${badge(o.return_status)} ${esc(o.return_reason)}</dd>` : ''}</dl></div>${o.shipment ? shipmentCard(o.shipment, o.shipment.status !== 'cancelled' ? o.id : 0) : ''}<div class="card"><h2>Tracking history</h2>${timeline(o.events)}</div></div></div>`;
});

/* ---------- Returns, categories, couriers, customers ---------- */
route('/returns', async () => head('Returns & refunds', 'Approving a return refunds the customer, takes the money back from the seller and restocks the items.') +
  table([['Order', (r) => `<a href="#/orders/${r.order_id}">${esc(r.order_no)}</a><br><small>Requested ${dt(r.created_at)}</small>`], ['Shop', (r) => esc(r.shop_name)], ['Customer', (r) => esc(r.customer_name)], ['Items', (r) => esc(r.item_names)], ['Reason', (r) => esc(r.reason)],
    ['Order total', (r) => money(r.total), 'right'], ['Status', (r) => badge(r.status)],
    ['', (r) => r.status === 'requested' ? `<div class="btns"><button class="btn sm" data-act="decide" data-id="${r.id}" data-ok="1">Approve &amp; refund</button><button class="btn sm danger" data-act="decide" data-id="${r.id}">Reject</button></div>` : `<small>${esc(r.admin_note || '')}</small>`]], await api(A + '/returns'), 'No return requests.'));
actions.decide = async (d) => {
  if (d.ok) { if (!(await ask('Approve this return and refund the customer? The amount is taken back from the seller and the items return to stock.', 'Approve & refund'))) return; await api(`${A}/returns/${d.id}/decide`, { approve: true }); toast('Return approved and refunded'); return render(); }
  modal('Reject return', field('note', 'Reason', '', 'required'), async (v) => { await api(`${A}/returns/${d.id}/decide`, { approve: false, note: v.note }); toast('Return rejected'); }, 'Reject return');
};
let CATS = [];
route('/categories', async () => { CATS = await api(A + '/categories');
  return head('Categories & commission', 'The commission % you earn on every delivered item in each category', '<button class="btn" data-act="cat">+ Add category</button>') +
    table([['Category', (c) => `${esc(c.icon || '')} <b>${esc(c.name)}</b>`], ['Commission', (c) => c.commission_pct + '%', 'right'], ['Products', (c) => c.products, 'right'], ['', (c) => `<button class="btn sm ghost" data-act="cat" data-id="${c.id}">Edit</button>`]], CATS);
});
actions.cat = (d) => { const c = d.id ? CATS.find((x) => x.id == d.id) : {};
  modal(d.id ? 'Edit category' : 'Add category', `<div class="row">${field('name', 'Name', c.name, 'required')}${field('commission_pct', 'Commission %', c.commission_pct ?? 10, 'type="number" min="0" max="50" step="any" required')}${field('icon', 'Icon (emoji)', c.icon || '📦')}</div>`,
    async (v) => { await api(A + '/categories' + (d.id ? '/' + d.id : ''), v, d.id ? 'PUT' : 'POST'); toast('Category saved'); });
};
// Couriers and courier integrations: see admin-couriers.js
route('/customers', async () => head('Customers', 'Everyone who has registered on the storefront') +
  table([['Customer', (c) => `<b>${esc(c.name)}</b><br><small>${esc(c.email)}</small>`], ['Phone', (c) => esc(c.phone)], ['Joined', (c) => day(c.created_at)], ['Orders', (c) => c.orders, 'right'], ['Spent (delivered)', (c) => money(c.spent), 'right']], await api(A + '/customers')));

/* ---------- Finance ---------- */
const ADMIN_DOC = { payout: { pending: 'To transfer', paid: 'Paid' }, invoice: { pending: 'Awaiting seller payment', submitted: 'Seller paid - confirm', paid: 'Received' } };
const payBtn = (p) => p.status === 'paid' ? '' : `<button class="btn sm" data-act="pay" data-id="${p.id}" data-kind="${p.kind}" data-amount="${p.amount}" data-name="${esc(p.shop_name)}" data-ref="${esc(p.seller_ref || '')}">${p.kind === 'invoice' ? 'Payment received' : 'Mark as paid'}</button>`;
const docTable = (rows, kind) => table([
  [kind === 'invoice' ? 'Invoice' : 'Payout', (p) => `<a href="#/finance/doc/${p.id}"><b>${esc(p.doc_no)}</b></a><br><small>Created ${day(p.created_at)}</small>`], ['Shop', (p) => esc(p.shop_name)],
  kind === 'invoice' ? ['Seller payment', (p) => p.seller_ref ? `Ref ${esc(p.seller_ref)}<br><small>${dt(p.submitted_at)}</small>` : '<small>Not submitted yet</small>']
    : ['Transfer to', (p) => p.bank_account ? `${esc(p.bank_name)} · ${esc(p.bank_title)}<br><small>${esc(p.bank_account)}</small>` : '<small class="neg">No bank account</small>'],
  ['Orders', (p) => p.orders, 'right'], ['Delivered between', (p) => `${day(p.period_from)} – ${day(p.period_to)}`], ['Amount', (p) => `<b>${money(p.amount)}</b>`, 'right'], ['Status', (p) => badge(p.status, ADMIN_DOC[kind][p.status])],
  ['', (p) => `<div class="btns"><a class="btn sm ghost" href="#/finance/doc/${p.id}">View</a>${payBtn(p)}</div>${p.status === 'paid' ? `<small>Ref ${esc(p.reference)} · ${day(p.paid_at)}</small>` : ''}`]],
  rows, kind === 'invoice' ? 'No commission invoices yet. Create them from the Overview tab.' : 'No payouts yet. Create them from the Overview tab.');
route('/finance', async (_, qy) => {
  const f = await api(A + '/finance'), tab = qy.status || '';
  const payouts = f.payouts.filter((p) => p.kind === 'payout'), invoices = f.payouts.filter((p) => p.kind === 'invoice');
  const ours = f.balances.filter((b) => b.channel === 'marketplace'), theirs = f.balances.filter((b) => b.channel === 'self');
  let body;
  if (tab === 'payouts') body = '<p class="muted">Orders delivered by <b>our logistics</b>. We collected the cash; transfer each seller their amount and mark it paid. The seller sees the same statement in their portal.</p>' + docTable(payouts, 'payout');
  else if (tab === 'invoices') body = '<p class="muted">Orders delivered by the <b>seller\'s own logistics</b>. The seller collected the cash and owes us commission, listed order by order. The invoice appears in their portal; confirm here when their payment arrives.</p>' + docTable(invoices, 'invoice');
  else if (tab === 'ledger') body = table([['Date', (t) => dt(t.created_at), 'nowrap'], ['Shop', (t) => esc(t.shop_name)], ['Logistics', (t) => t.channel === 'self' ? 'Seller' : 'Ours'], ['Details', (t) => esc(t.note)], ['Order', (t) => t.order_id ? `<a href="#/orders/${t.order_id}">${esc(t.order_no)}</a>` : '—'],
    ['Amount', (t) => amt(t.amount), 'right'], ['Settled in', (t) => t.payout_id ? `<a href="#/finance/doc/${t.payout_id}">#${t.payout_id}</a>` : badge('pending', 'Not settled')]], f.transactions);
  else body = `<div class="grid g4">${stat('Commission earned', money(f.commission), 'Both models, all delivered orders', 'pri')}${stat('We owe sellers', money(f.owed), 'Our logistics · not yet in a payout', 'warn')}
      ${stat('Commission to invoice', money(f.uninvoiced), "Seller logistics · not yet invoiced", 'warn')}${stat('Invoices awaiting payment', money(f.invoices_open), money(f.invoices_received) + ' received so far')}</div><br>
    <div class="card"><div class="pagehead"><div><h2>Option 1 · Our logistics → pay the seller</h2><span class="muted">We delivered these orders and collected the cash. One click creates a payout per seller: item value minus commission and fees.</span></div>
      <button class="btn" data-act="generate" data-kind="payout">Create all payouts</button></div>
      ${table([['Shop', (b) => `<b>${esc(b.shop_name)}</b>`], ['Bank', (b) => b.bank_account ? `${esc(b.bank_name)} · ${esc(b.bank_account)}` : '<small class="neg">Not added</small>'], ['Delivered orders', (b) => b.orders, 'right'], ['Payable to seller', (b) => `<b>${amt(b.balance)}</b>`, 'right'],
        ['', (b) => b.balance > 0 ? `<button class="btn sm ghost" data-act="generate" data-kind="payout" data-seller="${b.id}" data-name="${esc(b.shop_name)}">Create payout</button>` : '<small>Carried forward</small>']], ours, 'Nothing waiting. All delivered orders are already in a payout.')}</div>
    <div class="card"><div class="pagehead"><div><h2>Option 2 · Seller's own logistics → invoice our commission</h2><span class="muted">The seller delivered these orders and collected the cash. One click creates a commission invoice per seller, order by order, visible in their portal.</span></div>
      <button class="btn" data-act="generate" data-kind="invoice">Create all invoices</button></div>
      ${table([['Shop', (b) => `<b>${esc(b.shop_name)}</b>`], ['Delivered orders', (b) => b.orders, 'right'], ['Commission receivable', (b) => `<b>${money(-b.balance)}</b>`, 'right'],
        ['', (b) => b.balance < 0 ? `<button class="btn sm ghost" data-act="generate" data-kind="invoice" data-seller="${b.id}" data-name="${esc(b.shop_name)}">Create invoice</button>` : '<small>Credit carried forward</small>']], theirs, 'Nothing waiting. All delivered orders are already invoiced.')}</div>
    <div class="card" style="max-width:520px"><h2>Money summary</h2><div class="sum"><div><span>Sales collected by us (our logistics)</span><span>${money(f.sales)}</span></div><div><span>Refunded to customers</span><span>-${money(f.refunds)}</span></div>
      <div><span>Paid out to sellers</span><span>${money(f.paid)}</span></div><div><span>Commission earned (both models)</span><span>${money(f.commission)}</span></div><div><span>Payment fees earned</span><span>${money(f.fees)}</span></div>
      <div><span>Commission invoices received</span><span>${money(f.invoices_received)}</span></div></div></div>`;
  const open = (list) => list.filter((p) => p.status !== 'paid').length;
  return head('Finance & settlements', 'Payouts for orders we deliver, commission invoices for orders sellers deliver themselves') +
    tabs('#/finance', tab, [['', 'Overview'], ['payouts', 'Payouts (our logistics)', open(payouts)], ['invoices', 'Commission invoices (seller logistics)', open(invoices)], ['ledger', 'Ledger']]) + body;
});
route('/finance/doc/:id', async (p) => {
  const d = await api(`${A}/settlements/${p.id}`);
  return head(d.kind === 'invoice' ? 'Commission invoice' : 'Payout statement', esc(d.shop_name), `<button class="btn ghost" onclick="print()">Print</button>${payBtn(d)}<a class="btn ghost" href="#/finance?status=${d.kind === 'invoice' ? 'invoices' : 'payouts'}">Back</a>`) + settlementDoc(d);
});
actions.generate = async (d) => {
  const inv = d.kind === 'invoice', one = d.seller ? ` for ${d.name}` : ' for every seller';
  if (!(await ask(inv ? `Create commission invoice${d.seller ? '' : 's'}${one}? All delivered, un-invoiced orders are included.` : `Create payout${d.seller ? '' : 's'}${one}? All delivered, unpaid orders are included.`, inv ? 'Create invoices' : 'Create payouts'))) return;
  const r = await api(A + '/payouts/generate', { kind: d.kind, seller_id: d.seller });
  toast(r.created ? `${r.created} ${inv ? 'invoice' : 'payout'}(s) created and visible in the seller portal` : 'Nothing to settle right now');
  location.hash = '/finance?status=' + (inv ? 'invoices' : 'payouts'); render();
};
actions.pay = (d) => d.kind === 'invoice'
  ? modal('Confirm commission received', `<p>Confirm that <b>${esc(d.name)}</b> paid <b>${money(d.amount)}</b> to you.</p>${field('reference', 'Payment reference / TID', d.ref, 'required')}`,
    async (v) => { await api(`${A}/payouts/${d.id}/pay`, v); toast('Invoice marked as paid'); }, 'Payment received')
  : modal('Mark payout as paid', `<p>Transfer <b>${money(d.amount)}</b> to <b>${esc(d.name)}</b> from your bank, then enter the transfer reference.</p>${field('reference', 'Bank transfer reference / TID', '', 'required')}`,
    async (v) => { await api(`${A}/payouts/${d.id}/pay`, v); toast('Payout marked as paid'); }, 'Mark as paid');

/* ---------- Settings ---------- */
route('/settings', async () => { const s = await api(A + '/settings');
  return head('Settings', 'Rules that apply to the whole marketplace') + `<form data-form="settings" class="card" style="max-width:640px">
    ${field('site_name', 'Marketplace name', s.site_name, 'required')}
    <div class="row">${field('shipping_fee', 'Shipping fee per seller order (Rs.)', s.shipping_fee, 'type="number" min="0" required')}${field('free_shipping_over', 'Free shipping above (Rs., 0 = never)', s.free_shipping_over, 'type="number" min="0" required')}</div>
    <div class="row">${field('payment_fee_pct', 'Payment handling fee charged to sellers (%)', s.payment_fee_pct, 'type="number" min="0" step="any" required')}${field('sla_hours', 'Hours sellers get to pack an order', s.sla_hours, 'type="number" min="1" required')}</div>
    <div class="row">${field('return_days', 'Customer return window (days)', s.return_days, 'type="number" min="0" required')}${select('auto_approve_products', 'New products', [['0', 'Need admin approval'], ['1', 'Go live automatically']], s.auto_approve_products)}</div>
    <h2 style="margin:18px 0 8px">Money, courier costs and tax</h2><p class="muted">Decide who bears courier costs, whether payouts wait for couriers, and tax on your fees. These apply to orders delivered from now on.</p>
    <div class="row">${field('fee_tax_pct', 'Tax charged to vendors on your fees (commission + payment fee) %', s.fee_tax_pct, 'type="number" min="0" max="50" step="any" required')}${select('payout_requires_courier', 'Vendor payouts', [['1', 'Wait until the courier has paid us the COD'], ['0', 'Do not wait for the courier']], s.payout_requires_courier)}</div>
    <div class="row">${select('delivery_charge_bearer', 'Courier delivery charges are paid by', [['marketplace', 'The marketplace (the shipping fee customers pay covers it)'], ['vendor', 'The vendor (deducted from their payout)']], s.delivery_charge_bearer)}${select('return_charge_bearer', 'Courier return charges (failed deliveries) are paid by', [['marketplace', 'The marketplace'], ['vendor', 'The vendor (deducted from their payout)']], s.return_charge_bearer)}</div>
    <button class="btn">Save settings</button></form>` + passwordCard(A);
});
forms.settings = async (v) => { await api(A + '/settings', v, 'PUT'); toast('Settings saved'); };
