// Tests the ready-made courier connectors (Leopards, PostEx) and the plain "connect with account details only" flow.
const BASE = 'http://localhost:' + (process.env.TEST_PORT || '3100'); const path = require('node:path');
let pass = 0, fail = 0; const failures = []; const jar = {};
const ok = (c, name, extra = '') => { if (c) pass++; else { fail++; failures.push(name + (extra ? ' -> ' + extra : '')); } };
async function call(k, method, url, body) {
  const r = await fetch(BASE + url, { method, headers: { 'Content-Type': 'application/json', Cookie: jar[k] || '' }, body: body ? JSON.stringify(body) : undefined });
  const sc = r.headers.getSetCookie(); if (sc.length) jar[k] = sc.map((c) => c.split(';')[0]).join('; '); return { status: r.status, j: await r.json().catch(() => ({})) };
}
const login = (k, email, pw) => call(k, 'POST', '/api/auth/login', { email, password: pw, role: k === 'c' ? 'customer' : k === 'admin' ? 'admin' : 'seller' });
const mock = (port, p) => fetch(`http://127.0.0.1:${port}${p}`).then((r) => r.json());
const setLcs = (tn, status) => fetch(`http://127.0.0.1:4001/_set?tn=${tn}&status=${encodeURIComponent(status)}`);
const setPex = (tn, status) => fetch('http://127.0.0.1:4002/_set', { method: 'POST', body: JSON.stringify({ tn, status }) });
async function newOrder(sellerId, city = 'Lahore') {
  const p = (await call('c', 'GET', '/api/products?seller=' + sellerId)).j.items.find((x) => x.stock > 5);
  const r = await call('c', 'POST', '/api/orders', { items: [{ product_id: p.id, qty: 1 }], name: 'Test Buyer', phone: '0300-1112223', address: 'House 5 Street 2', city });
  if (!r.j.order_ids) throw new Error('order failed ' + JSON.stringify(r.j)); return r.j.order_ids[0];
}
(async () => {
  await login('c', 'customer@demo.pk', 'customer123'); await login('admin', 'admin@demo.pk', 'admin123'); await login('raza', 'seller@demo.pk', 'seller123'); await login('nest', 'seller6@demo.pk', 'seller123');
  const list = (await call('admin', 'GET', '/api/admin/couriers')).j; const lcs = list.find((c) => c.code === 'LCS'), pex = list.find((c) => c.code === 'PEX'), tcs = list.find((c) => c.code === 'TCS');

  // ---- the plain screen: which ready-made connector is suggested, and what is asked
  let d = (await call('admin', 'GET', `/api/admin/couriers/${lcs.id}`)).j;
  ok(d.suggested_preset === 'leopards' && d.presets.length === 2, 'Leopards courier suggests the Leopards connector');
  ok((await call('admin', 'GET', `/api/admin/couriers/${pex.id}`)).j.suggested_preset === 'postex', 'PostEx courier suggests the PostEx connector');
  ok((await call('admin', 'GET', `/api/admin/couriers/${tcs.id}`)).j.suggested_preset === null, 'TCS has no ready-made connector (honest: none verified)');
  const lf = d.presets.find((p) => p.key === 'leopards').fields.map((f) => f.label); ok(lf.includes('API key') && lf.includes('API password'), 'Leopards asks for API key and password only (plain labels)', lf.join(','));
  ok(d.presets.find((p) => p.key === 'postex').fields.map((f) => f.label).join('|') === 'API token|Pickup address code', 'PostEx asks for token and pickup code only');

  // ---- connect Leopards: wrong details are refused and nothing changes
  let r = await call('admin', 'POST', `/api/admin/couriers/${lcs.id}/connect`, { preset: 'leopards', values: { api_key: 'wrong', api_password: 'wrong', environment: 'live' } });
  ok(r.j.ok === false && r.j.saved === false && /did not accept/.test(r.j.message), 'wrong Leopards details are refused', r.j.message);
  ok((await call('admin', 'GET', `/api/admin/couriers/${lcs.id}`)).j.integration === 'manual', 'refused details change nothing');
  r = await call('admin', 'POST', `/api/admin/couriers/${lcs.id}/connect`, { preset: 'leopards', values: { api_key: 'lk' } }); ok(r.status === 400 && /API password/.test(r.j.error), 'missing field is named in plain words', r.j.error);
  r = await call('admin', 'POST', `/api/admin/couriers/${lcs.id}/connect`, { preset: 'leopards', values: { api_key: 'lk', api_password: 'lp', environment: 'live' } });
  ok(r.j.ok === true && r.j.saved === true && /Connected to Leopards/.test(r.j.message), 'correct Leopards details connect in one step', JSON.stringify(r.j));
  d = (await call('admin', 'GET', `/api/admin/couriers/${lcs.id}`)).j;
  ok(d.integration === 'api' && d.preset === 'leopards' && d.preset_name === 'Leopards Courier' && d.last_test_ok === true, 'courier now shows as connected: Leopards');
  ok(d.credentials.api_key.set && !JSON.stringify(d).includes('"lp"') && d.values.environment === 'live', 'secrets masked, plain setting visible');

  // ---- seller books through Leopards
  const o1 = await newOrder(1); const opts = (await call('raza', 'GET', '/api/seller/orders?status=pending')).j.couriers;
  ok(opts.find((c) => c.code === 'LCS').mode === 'api', 'seller sees Leopards as auto-booking');
  r = await call('raza', 'POST', `/api/seller/orders/${o1}/rts`, { courier_id: lcs.id }); ok(r.status === 200 && /^LE/.test(r.j.tracking_no), 'Leopards books the parcel and returns the tracking number', JSON.stringify(r.j));
  let ship = (await call('raza', 'GET', `/api/seller/orders/${o1}`)).j.shipment; ok(ship.label_url.startsWith('https://leopards.example.com/slip/'), 'Leopards slip link stored');
  const sent = (await mock(4001, '/_log')).pop(); ok(sent.origin_city === 'self' && sent.destination_city === '789' && sent.booked_packet_collect_amount && /^\d+$/.test(sent.booked_packet_weight) && sent.consignment_email.includes('@'), 'booking sent the expected Leopards fields (city id looked up)', JSON.stringify(sent).slice(0, 300));
  // unknown city: clear message, order stays pending
  const o2 = await newOrder(1, 'Atlantis'); r = await call('raza', 'POST', `/api/seller/orders/${o2}/rts`, { courier_id: lcs.id });
  ok(r.status === 400 && /does not recognise the city "Atlantis"/.test(r.j.error), 'unknown city gives a plain message', r.j.error);
  ok((await call('raza', 'GET', `/api/seller/orders/${o2}`)).j.status === 'pending', 'failed booking leaves the order pending');
  // tracking
  await setLcs(r2 = ship.tracking_no, 'Delivered'); r = await call('admin', 'POST', `/api/admin/orders/${o1}/sync`); ok(r.status === 200 && r.j.shipment.last_status_text === 'Delivered', 'Leopards status read', JSON.stringify(r.j));
  ok((await call('raza', 'GET', `/api/seller/orders/${o1}`)).j.status === 'delivered', 'Leopards "Delivered" delivers the order');
  // cancel is not available through Leopards: the note says so
  const o3 = await newOrder(1); await call('raza', 'POST', `/api/seller/orders/${o3}/rts`, { courier_id: lcs.id }); await call('raza', 'POST', `/api/seller/orders/${o3}/cancel`, { reason: 'Out of stock' });
  const ev = (await call('raza', 'GET', `/api/seller/orders/${o3}`)).j.events.map((e) => e.note).join(' | '); ok(/cancel it with the courier/.test(ev), 'cancelling tells the admin to also cancel with Leopards', ev.slice(0, 200));
  // preview hides the key
  r = await call('admin', 'POST', `/api/admin/couriers/${lcs.id}/preview`, { order_id: o1 }); ok(r.status === 200 && r.j.body.api_key === '••••' && /city id/.test(r.j.body.destination_city), 'preview shows the request without secrets', JSON.stringify(r.j).slice(0, 200));

  // ---- PostEx
  r = await call('admin', 'POST', `/api/admin/couriers/${pex.id}/connect`, { preset: 'postex', values: { token: 'badtoken', pickup_address_code: '004' } }); ok(r.j.saved === false && /did not accept this token/.test(r.j.message), 'wrong PostEx token refused', r.j.message);
  r = await call('admin', 'POST', `/api/admin/couriers/${pex.id}/connect`, { preset: 'postex', values: { token: 'ptok' } }); ok(r.status === 400 && /Pickup address code/.test(r.j.error), 'missing pickup code asked in plain words', r.j.error);
  r = await call('admin', 'POST', `/api/admin/couriers/${pex.id}/connect`, { preset: 'postex', values: { token: 'ptok', pickup_address_code: '004' } }); ok(r.j.ok === true, 'PostEx connects with token and pickup code only', JSON.stringify(r.j));
  d = (await call('admin', 'GET', `/api/admin/couriers/${pex.id}`)).j; ok(d.values.pickup_address_code === '004' && d.credentials.token.set && !('token' in d.values), 'pickup code visible, token masked');
  const o4 = await newOrder(1); r = await call('raza', 'POST', `/api/seller/orders/${o4}/rts`, { courier_id: pex.id }); ok(r.status === 200 && /^PX/.test(r.j.tracking_no), 'PostEx books the parcel', JSON.stringify(r.j));
  const pj = (await mock(4002, '/_log')).pop(); ok(pj.token === 'ptok' && pj.pickupAddressCode === '004' && pj.orderType === 'Normal' && typeof pj.invoicePayment === 'number' && pj.cityName === 'Lahore', 'PostEx booking body has the expected fields', JSON.stringify(pj).slice(0, 250));
  const pt = r.j.tracking_no; await setPex(pt, 'Out For Delivery'); await call('admin', 'POST', `/api/admin/orders/${o4}/sync`);
  ok((await call('raza', 'GET', `/api/seller/orders/${o4}`)).j.status === 'shipped', 'PostEx "Out For Delivery" moves the order to shipped');
  await setPex(pt, 'Delivered'); await call('admin', 'POST', `/api/admin/orders/${o4}/sync`); ok((await call('raza', 'GET', `/api/seller/orders/${o4}`)).j.status === 'delivered', 'PostEx "Delivered" delivers the order');
  const o5 = await newOrder(1); await call('raza', 'POST', `/api/seller/orders/${o5}/rts`, { courier_id: pex.id }); const t5 = (await call('raza', 'GET', `/api/seller/orders/${o5}`)).j.tracking_no;
  await setPex(t5, 'Returned to Shipper'); await call('admin', 'POST', `/api/admin/orders/${o5}/sync`); ok((await call('raza', 'GET', `/api/seller/orders/${o5}`)).j.status === 'failed_delivery', 'PostEx "Returned to Shipper" marks failed delivery');

  // ---- a self-delivering vendor with their OWN PostEx account
  r = await call('admin', 'POST', '/api/admin/vendor-couriers', { seller_id: 6, courier_id: pex.id, label: 'Home Nest PostEx', secrets: { token: 'ptok-vendor', pickup_address_code: '777' } }); ok(r.status === 200, 'vendor account saved with the same plain fields', JSON.stringify(r.j));
  const vl = (await call('admin', 'GET', '/api/admin/vendor-couriers')).j; const acc = vl.accounts.find((a) => a.courier_name === 'PostEx'); ok(acc && acc.values.pickup_address_code === '777' && !JSON.stringify(acc).includes('ptok-vendor') && acc.fields.length === 2, 'vendor account view: labels, plain value, masked token');
  const o6 = await newOrder(6); r = await call('nest', 'POST', `/api/seller/orders/${o6}/rts`, { courier_id: pex.id }); ok(r.status === 200, 'vendor books with their own PostEx account', JSON.stringify(r.j));
  const vj = (await mock(4002, '/_log')).pop(); ok(vj.token === 'ptok-vendor' && vj.pickupAddressCode === '777', "the vendor's own token and pickup code were used", JSON.stringify({ t: vj.token, p: vj.pickupAddressCode }));
  r = await call('admin', 'POST', `/api/admin/vendor-couriers/${acc.id}/test`); ok(r.j.ok === true, 'vendor account connection check works');

  // ---- credentials are encrypted at rest
  const { DatabaseSync } = require('node:sqlite'); const db = new DatabaseSync(path.join(process.argv[2], 'marketplace.db')); const rows = db.prepare('SELECT secrets FROM couriers UNION ALL SELECT secrets FROM seller_couriers').all().map((x) => x.secrets || '').filter(Boolean);
  const plain = rows.map((s) => Buffer.from(s.slice(3), 'base64').toString('latin1')).join('');   // what is stored, read back as text
  ok(rows.every((s) => s.startsWith('v1:')) && !/api_key|api_password|ptok|"token"|pickup_address_code/.test(plain), 'preset credentials are encrypted in the database'); db.close();
  // ---- switching back to manual
  r = await call('admin', 'PUT', `/api/admin/couriers/${lcs.id}/integration`, { integration: 'manual' }); ok(r.status === 200 && r.j.integration === 'manual' && r.j.preset === null, 'switching back to manual clears the connector');
  console.log(`\nPASSED ${pass}, FAILED ${fail}`); failures.forEach((f) => console.log('  FAIL:', f)); process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('TEST CRASHED', e); process.exit(2); });
let r2;
