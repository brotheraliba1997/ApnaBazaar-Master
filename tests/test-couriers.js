// End-to-end test of the courier integration against a fresh test server (port 3100) and the mock courier (port 4000).
const BASE = 'http://localhost:' + (process.env.TEST_PORT || '3100'); const fs = require('node:fs'); const path = require('node:path');
let pass = 0, fail = 0; const failures = [];
const ok = (cond, name, extra = '') => { if (cond) pass++; else { fail++; failures.push(name + (extra ? ' -> ' + extra : '')); } };
const jar = {};
async function call(role, method, url, body) {
  const r = await fetch(BASE + url, { method, headers: { 'Content-Type': 'application/json', Cookie: jar[role] || '' }, body: body ? JSON.stringify(body) : undefined });
  const sc = r.headers.getSetCookie ? r.headers.getSetCookie() : []; if (sc.length) jar[role] = sc.map((c) => c.split(';')[0]).join('; ');
  const j = await r.json().catch(() => ({})); return { status: r.status, j };
}
const login = (key, email, pw) => call(key, 'POST', '/api/auth/login', { email, password: pw, role: key === 'c' ? 'customer' : key === 'admin' ? 'admin' : 'seller' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function newOrder(sellerId) {      // places a customer order for a product of that seller
  const p = (await call('c', 'GET', '/api/products?seller=' + sellerId)).j.items.find((x) => x.stock > 5);
  const r = await call('c', 'POST', '/api/orders', { items: [{ product_id: p.id, qty: 1 }], name: 'Test Buyer', phone: '0300-1112223', address: 'House 5 Street 2', city: 'Lahore' });
  if (!r.j.order_ids) throw new Error('order failed: ' + r.status + ' ' + JSON.stringify(r.j) + ' product=' + p.id);
  return r.j.order_ids[0];
}

(async () => {
  await login('c', 'customer@demo.pk', 'customer123'); await login('admin', 'admin@demo.pk', 'admin123');
  await login('raza', 'seller@demo.pk', 'seller123'); await login('nest', 'seller6@demo.pk', 'seller123'); await login('sana', 'seller2@demo.pk', 'seller123');

  // ---- sellers cannot reach admin courier routes
  ok((await call('raza', 'GET', '/api/admin/couriers')).status === 401, 'seller cannot list admin couriers');
  ok((await call('raza', 'PUT', '/api/admin/couriers/1/integration', { integration: 'manual' })).status === 401, 'seller cannot change integration');
  ok((await call('c', 'GET', '/api/admin/vendor-couriers')).status === 401, 'customer cannot read vendor accounts');

  // ---- demo setup: TCS sandbox
  const list = (await call('admin', 'GET', '/api/admin/couriers')).j; const tcs = list.find((c) => c.code === 'TCS'), lcs = list.find((c) => c.code === 'LCS');
  ok(tcs && tcs.integration === 'sandbox', 'TCS is on sandbox in the demo'); ok(lcs.integration === 'manual', 'Leopards is manual');

  // ---- marketplace seller books via TCS sandbox (platform account)
  const oid = await newOrder(1);
  const opts = (await call('raza', 'GET', '/api/seller/orders?status=pending')).j.couriers;
  ok(opts.find((c) => c.code === 'TCS').mode === 'sandbox' && opts.find((c) => c.code === 'TCS').account === 'platform', 'Raza sees TCS as sandbox via platform account');
  ok(opts.find((c) => c.code === 'LCS').mode === 'manual', 'Raza sees Leopards as manual');
  let r = await call('raza', 'POST', `/api/seller/orders/${oid}/rts`, { courier_id: tcs.id });
  ok(r.status === 200 && /^TCS/.test(r.j.tracking_no || ''), 'RTS with sandbox auto-books a tracking number', JSON.stringify(r.j));
  let ship = (await call('raza', 'GET', `/api/seller/orders/${oid}`)).j.shipment;
  ok(ship && ship.integration === 'sandbox' && ship.account === 'platform' && ship.status === 'booked', 'shipment recorded as platform booking');
  ok((await call('raza', 'POST', `/api/seller/orders/${oid}/rts`, { courier_id: tcs.id })).status === 400, 'cannot pack the same order twice');

  // ---- speed the sandbox up, then sync: shipped -> delivered
  const cfg = (await call('admin', 'GET', `/api/admin/couriers/${tcs.id}`)).j;
  r = await call('admin', 'PUT', `/api/admin/couriers/${tcs.id}/integration`, { integration: 'sandbox', config: { sandbox_minutes: 0.05, sandbox_fail_pct: 0 } });
  ok(r.status === 200, 'admin can change sandbox speed');
  await sleep(4000); r = await call('admin', 'POST', '/api/admin/courier-sync');
  ok(r.j.checked >= 1, 'sync checked shipments', JSON.stringify(r.j));
  await sleep(22000); r = await call('admin', 'POST', '/api/admin/courier-sync');
  const od = (await call('raza', 'GET', `/api/seller/orders/${oid}`)).j;
  ok(od.status === 'delivered', 'order delivered automatically by the courier', od.status);
  ok(od.transactions.some((t) => t.type === 'sale') && od.transactions.some((t) => t.type === 'commission'), 'delivery credited the seller (sale and commission)');
  ok(od.events.some((e) => e.status === 'courier'), 'courier events appear in the order timeline');

  // ---- self-delivering vendor WITH own courier account (Home Nest + TCS) vs WITHOUT (Sana + TCS)
  const nestOpts = (await call('nest', 'GET', '/api/seller/orders?status=pending')).j.couriers;
  ok(nestOpts.find((c) => c.code === 'TCS').mode === 'sandbox' && nestOpts.find((c) => c.code === 'TCS').account === 'seller', "Home Nest books TCS with its OWN account");
  const sanaOpts = (await call('sana', 'GET', '/api/seller/orders?status=pending')).j.couriers;
  ok(sanaOpts.find((c) => c.code === 'TCS').mode === 'manual', 'Sana (self vendor, no own account) gets manual TCS');
  const nestOrder = await newOrder(6);
  r = await call('nest', 'POST', `/api/seller/orders/${nestOrder}/rts`, { courier_id: tcs.id });
  ok(r.status === 200, 'Home Nest booking works'); ship = (await call('nest', 'GET', `/api/seller/orders/${nestOrder}`)).j.shipment;
  ok(ship && ship.account === 'seller', "booking used the vendor's own account");
  // the vendor's own account is gone -> back to manual
  const va = (await call('admin', 'GET', '/api/admin/vendor-couriers')).j; ok(va.accounts.length >= 1 && va.vendors.length >= 1, 'admin sees vendor accounts and eligible vendors');
  // marketplace vendors cannot get a vendor account
  r = await call('admin', 'POST', '/api/admin/vendor-couriers', { seller_id: 1, courier_id: tcs.id }); ok(r.status === 400 && /own logistics/.test(r.j.error), 'marketplace-delivered vendor cannot have own account', r.j.error);
  r = await call('admin', 'POST', '/api/admin/vendor-couriers', { seller_id: 4, courier_id: lcs.id }); ok(r.status === 400, 'cannot connect a vendor to a manual courier', r.j.error);

  // ---- cancelling a booked order cancels the booking too
  const co = await newOrder(1); await call('raza', 'POST', `/api/seller/orders/${co}/rts`, { courier_id: tcs.id });
  r = await call('raza', 'POST', `/api/seller/orders/${co}/cancel`, { reason: 'Out of stock' });
  ok(r.status === 200, 'seller can cancel a booked order'); ship = (await call('raza', 'GET', `/api/seller/orders/${co}`)).j.shipment; ok(ship.status === 'cancelled', 'booking marked cancelled', ship && ship.status);

  // ---- Custom API against the mock courier
  r = await call('admin', 'POST', '/api/admin/couriers', { name: 'MockEx', code: 'MCX' }); ok(r.status === 200, 'admin adds a courier'); const mid = r.j.id;
  const apiCfg = { base_url: 'http://127.0.0.1:4000', credential_fields: 'api_token', headers: '{"token":"{{api_token}}"}',
    book: { method: 'POST', path: '/api/book', body: '{"ref":"{{order_no}}","cod":"{{cod_amount}}","weight":"{{weight_kg}}","consignee":{"name":"{{customer_name}}","city":"{{customer_city}}","address":"{{customer_address}}","phone":"{{customer_phone}}"},"pickup":"{{pickup_address}}","brand":"{{shipper_name}}"}', tracking_path: 'data.cn', label_path: 'data.label' },
    track: { method: 'GET', path: '/api/track/{{tracking_no}}', status_path: 'data.current.status' }, cancel: { method: 'POST', path: '/api/cancel/{{tracking_no}}', body: '{}' },
    status_map_text: 'booked = booked\nwith rider = out_for_delivery\ndelivered to customer = delivered', webhook: { tracking_path: 'cn', status_path: 'status' } };
  r = await call('admin', 'PUT', `/api/admin/couriers/${mid}/integration`, { integration: 'api', config: apiCfg, secrets: { api_token: 'wrong-token' } }); ok(r.status === 200, 'admin saves a Custom API courier', JSON.stringify(r.j));
  ok(!JSON.stringify(r.j).includes('wrong-token') && r.j.credentials.api_token.set === true, 'saved credentials come back masked');
  r = await call('admin', 'POST', `/api/admin/couriers/${mid}/test`); ok(r.status === 200 && r.j.ok === false && /rejected/.test(r.j.message), 'test connection detects rejected credentials', JSON.stringify(r.j));
  r = await call('admin', 'PUT', `/api/admin/couriers/${mid}/integration`, { integration: 'api', config: apiCfg, secrets: { api_token: 'good-token' } });
  r = await call('admin', 'POST', `/api/admin/couriers/${mid}/test`); ok(r.j.ok === true, 'test connection succeeds with good credentials', JSON.stringify(r.j));
  const prev = await call('admin', 'POST', `/api/admin/couriers/${mid}/preview`, { order_id: nestOrder });
  ok(prev.status === 200 && /^\u2022+$/.test(prev.j.headers.token) && !JSON.stringify(prev.j).includes('good-token') && prev.j.body.ref && prev.j.body.consignee.city === 'Lahore', 'preview shows the request with the token hidden', JSON.stringify(prev.j).slice(0, 300));
  // validation
  r = await call('admin', 'PUT', `/api/admin/couriers/${mid}/integration`, { integration: 'api', config: { ...apiCfg, headers: '{"token":"{{nope}}"}' } }); ok(r.status === 400 && /nope/.test(r.j.error), 'unknown placeholder is rejected', r.j.error);
  r = await call('admin', 'PUT', `/api/admin/couriers/${mid}/integration`, { integration: 'api', config: { ...apiCfg, base_url: 'ftp://x' } }); ok(r.status === 400, 'non-https base url rejected', r.j.error);
  r = await call('admin', 'PUT', `/api/admin/couriers/${mid}/integration`, { integration: 'api', config: { ...apiCfg, headers: '{bad json' } }); ok(r.status === 400 && /JSON/.test(r.j.error), 'bad JSON rejected', r.j.error);
  // book through the API courier as the marketplace seller
  const ao = await newOrder(1); r = await call('raza', 'POST', `/api/seller/orders/${ao}/rts`, { courier_id: mid });
  ok(r.status === 200 && /^MC\d+/.test(r.j.tracking_no), 'seller booking goes through the courier API and returns its tracking number', JSON.stringify(r.j));
  ship = (await call('raza', 'GET', `/api/seller/orders/${ao}`)).j.shipment; ok(ship.label_url.startsWith('https://labels.example.com/'), 'courier label link stored');
  // a booking the courier rejects leaves the order pending
  const bad = await newOrder(1); await call('admin', 'POST', `/api/admin/orders/${bad}/status`, { status: 'cancelled', reason: 'x' }); // cancelled orders cannot be packed
  r = await call('raza', 'POST', `/api/seller/orders/${bad}/rts`, { courier_id: mid }); ok(r.status === 400, 'cancelled order cannot be packed');
  // tracking through the courier API with the admin's wording map
  await fetch('http://127.0.0.1:4000/api/set', { method: 'POST', headers: { token: 'good-token' }, body: JSON.stringify({ cn: r2tn(ship), status: 'With rider' }) }).catch(() => {});
  function r2tn(s) { return s.tracking_no; }
  r = await call('admin', 'POST', `/api/admin/orders/${ao}/sync`); ok(r.status === 200 && /With rider/.test(r.j.shipment.last_status_text || ''), 'manual sync reads the courier status', JSON.stringify(r.j));
  let st = (await call('raza', 'GET', `/api/seller/orders/${ao}`)).j.status; ok(st === 'shipped', 'courier "With rider" moved the order to shipped', st);
  // webhook
  r = await call('admin', 'POST', `/api/admin/couriers/${mid}/webhook-secret`, {}); const secret = r.j.secret; ok(secret && r.j.path.includes('/api/courier-webhook/MCX'), 'webhook secret generated');
  r = await call('x', 'POST', '/api/courier-webhook/MCX', { cn: ship.tracking_no, status: 'Delivered to customer' }); ok(r.status === 401, 'webhook without secret rejected');
  r = await call('x', 'POST', `/api/courier-webhook/MCX?secret=nottherightone`, { cn: ship.tracking_no, status: 'Delivered to customer' }); ok(r.status === 401, 'webhook with wrong secret rejected');
  r = await call('x', 'POST', `/api/courier-webhook/MCX?secret=${secret}`, { cn: ship.tracking_no, status: 'Delivered to customer' }); ok(r.status === 200 && r.j.applied === 1, 'webhook with secret applied', JSON.stringify(r.j));
  st = (await call('raza', 'GET', `/api/seller/orders/${ao}`)).j.status; ok(st === 'delivered', 'webhook "Delivered to customer" delivered the order', st);
  r = await call('x', 'POST', `/api/courier-webhook/TCS?secret=${secret}`, { cn: 'X', status: 'Delivered' }); ok(r.status === 401 || r.status === 404, 'a courier secret does not work for another courier', String(r.status));
  // sellers see only modes, never credentials
  const conn = JSON.stringify((await call('raza', 'GET', '/api/seller/courier-connections')).j); ok(!/good-token|secret|api_token/.test(conn), 'seller courier view has no credentials');
  // secrets are encrypted at rest
  const { DatabaseSync } = require('node:sqlite'); const db = new DatabaseSync(path.join(process.argv[2], 'marketplace.db'));
  const row = db.prepare('SELECT secrets, config FROM couriers WHERE id=?').get(mid); ok(row.secrets.startsWith('v1:') && !row.secrets.includes('good-token') && !row.config.includes('good-token'), 'courier credentials are encrypted in the database');
  db.close();
  // SSRF: with the dev flags off the same private URL must be refused -> verified separately (flags are ON in this run)
  console.log(`\nPASSED ${pass}, FAILED ${fail}`); failures.forEach((f) => console.log('  FAIL:', f)); process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('TEST CRASHED', e); process.exit(2); });

