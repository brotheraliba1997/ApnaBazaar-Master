// Courier integration engine.
//
// Every courier is in one of three modes (set by the admin only):
//   manual   the seller types the tracking number (the original behaviour)
//   sandbox  a built-in simulated courier: books instantly and moves parcels pickup -> transit -> delivered on a timer. For demos and testing.
//   api      the courier's real API. The admin enters its URL, credentials and request formats (from the courier's own documentation).
//
// Which account books the shipment:
//   marketplace-delivered sellers  -> the marketplace's courier account (couriers.secrets)
//   self-delivering sellers        -> only if the admin connected that seller's OWN courier account (seller_couriers); otherwise manual
//
// Tracking comes back by polling (every few minutes) and by an optional webhook. A courier saying "delivered" moves the order to
// delivered, which credits the seller or books the commission, exactly like a manual delivery.
const dns = require('node:dns').promises;
const net = require('node:net');
const crypto = require('node:crypto');
const { q, q1, run, now } = require('./db');
const C = require('./core');
const { encrypt, decrypt } = require('./secrets');
const Presets = require('./courier-presets');

const { HttpError, bad } = C;
const CANON = ['booked', 'picked_up', 'in_transit', 'out_for_delivery', 'delivered', 'undelivered', 'returned', 'cancelled'];
const CANON_LABEL = { booked: 'Booked', picked_up: 'Picked up', in_transit: 'In transit', out_for_delivery: 'Out for delivery', delivered: 'Delivered', undelivered: 'Delivery attempt failed', returned: 'Returned to seller', cancelled: 'Cancelled' };
// Values a request template may use as {{name}}, besides the courier's own credential names.
const KNOWN = ['order_id', 'order_no', 'order_total', 'payment_method', 'cod_amount', 'customer_name', 'customer_phone', 'customer_address', 'customer_city', 'weight_kg', 'pieces',
  'items_description', 'remarks', 'shipper_name', 'pickup_address', 'pickup_city', 'pickup_phone', 'return_address', 'today', 'tracking_no', 'seller_email', 'customer_email'];

/* ---------------- small helpers ---------------- */
const parse = (s) => { try { return JSON.parse(s || '{}') || {}; } catch { return {}; } };
const last4 = (v) => (String(v).length > 4 ? '••••' + String(v).slice(-4) : '••••');
const publicSecrets = (s) => Object.fromEntries(Object.entries(s || {}).filter(([k]) => !k.startsWith('_')));
const maskSecrets = (secrets, fields) => Object.fromEntries((fields || []).map((f) => [f, secrets[f] ? { set: true, hint: last4(secrets[f]) } : { set: false }]));
const redact = (text, secrets) => { let t = String(text == null ? '' : text); for (const v of Object.values(secrets || {})) if (v && String(v).length >= 4) t = t.split(String(v)).join('••••'); return t; };
const same = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));

// "data.items[0].cn" -> value inside a parsed JSON response
function dig(obj, p) {
  if (!p) return undefined;
  return String(p).replace(/\[(\d+)\]/g, '.$1').split('.').filter(Boolean).reduce((o, k) => (o == null ? undefined : o[k]), obj);
}
// Fills {{name}} placeholders. A value that is exactly one placeholder keeps its type (numbers stay numbers); `encode` is for URL paths.
function render(tpl, ctx, encode = false) {
  if (typeof tpl === 'string') {
    const single = /^\{\{\s*(\w+)\s*\}\}$/.exec(tpl);
    if (single && !encode) return ctx[single[1]] ?? '';
    return tpl.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, k) => { const v = ctx[k] ?? ''; return encode ? encodeURIComponent(v) : String(v); });
  }
  if (Array.isArray(tpl)) return tpl.map((x) => render(x, ctx));
  if (tpl && typeof tpl === 'object') return Object.fromEntries(Object.entries(tpl).map(([k, v]) => [k, render(v, ctx)]));
  return tpl;
}
const placeholders = (tpl, out = new Set()) => {
  if (typeof tpl === 'string') for (const m of tpl.matchAll(/\{\{\s*(\w+)\s*\}\}/g)) out.add(m[1]);
  else if (Array.isArray(tpl)) tpl.forEach((x) => placeholders(x, out));
  else if (tpl && typeof tpl === 'object') Object.values(tpl).forEach((x) => placeholders(x, out));
  return out;
};

// What the courier's status wording means. Admin-supplied words win; otherwise common phrases are recognised.
function canonicalize(text, map = {}) {
  const t = String(text || '').trim().toLowerCase();
  if (!t) return null;
  if (map[t]) return map[t];
  for (const [k, v] of Object.entries(map)) if (k && t.includes(k)) return v;
  if (/cancel/.test(t)) return 'cancelled';
  if (/return|\brto\b|sent back/.test(t)) return 'returned';
  if (/out for delivery|\bofd\b|with (the )?(rider|courier|delivery)|dispatched for delivery/.test(t)) return 'out_for_delivery';
  if (/attempt|undeliver|not delivered|refus|unable|failed|not available|incorrect address/.test(t)) return 'undelivered';
  if (/\bdelivered\b|received by|proof of delivery/.test(t)) return 'delivered';
  if (/pick(ed)?[ -]?up|collected/.test(t)) return 'picked_up';
  if (/transit|arriv|depart|\bhub\b|dispatch|forward|sorting|processed|en route/.test(t)) return 'in_transit';
  if (/book|creat|regist|pending|placed|ready|new order|received at/.test(t)) return 'booked';
  return null;
}

/* ---------------- safe outgoing calls ---------------- */
function isPrivateIp(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
  }
  const v = ip.toLowerCase();
  if (v === '::1' || v === '::') return true;
  if (v.startsWith('::ffff:')) return isPrivateIp(v.slice(7));
  return v.startsWith('fc') || v.startsWith('fd') || v.startsWith('fe8') || v.startsWith('fe9') || v.startsWith('fea') || v.startsWith('feb');
}
// Courier URLs are entered by the admin, but they must still be public https addresses: never the server itself or an internal network.
async function assertPublicUrl(u) {
  let url; try { url = new URL(u); } catch { throw new HttpError(400, 'The courier URL is not valid'); }
  if (url.protocol !== 'https:' && !process.env.MP_ALLOW_INSECURE_COURIER_URLS) throw new HttpError(400, 'Courier URLs must start with https://');
  if (process.env.MP_ALLOW_PRIVATE_COURIER_URLS) return url;
  const host = url.hostname.replace(/^\[|\]$/g, '');
  let addrs; try { addrs = net.isIP(host) ? [{ address: host }] : await dns.lookup(host, { all: true }); } catch { throw new HttpError(502, `Could not find the courier server "${host}"`); }
  if (addrs.some((a) => isPrivateIp(a.address))) throw new HttpError(400, 'Courier URLs cannot point to this server or a private network');
  return url;
}
async function call(cfg, spec, ctx) {
  if (!cfg.base_url || !spec) throw new HttpError(400, 'The courier request is not configured yet');
  const url = String(cfg.base_url).replace(/\/+$/, '') + render(spec.path || '', ctx, true);
  await assertPublicUrl(url);
  const headers = render(cfg.headers || {}, ctx), method = String(spec.method || 'POST').toUpperCase();
  let body;
  if (!['GET', 'HEAD'].includes(method) && spec.body != null && spec.body !== '') {
    const b = render(spec.body, ctx);
    if (spec.content_type === 'form') {
      body = new URLSearchParams(Object.entries(b).map(([k, v]) => [k, v !== null && typeof v === 'object' ? JSON.stringify(v) : String(v)])).toString();
      if (!headers['Content-Type']) headers['Content-Type'] = 'application/x-www-form-urlencoded';
    } else { body = typeof b === 'string' ? b : JSON.stringify(b); if (!headers['Content-Type']) headers['Content-Type'] = 'application/json'; }
  }
  const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), clamp(Number(cfg.timeout_ms) || 15000, 2000, 60000));
  try {
    const r = await fetch(url, { method, headers, body, signal: ctl.signal, redirect: 'manual' });
    const text = (await r.text()).slice(0, 6000); let data = null; try { data = JSON.parse(text); } catch { /* not JSON */ }
    if (r.status >= 300 && r.status < 400) throw new HttpError(502, 'The courier answered with a redirect, which is not followed. Check the base URL.');
    return { status: r.status, ok: r.ok, data, text };
  } catch (e) {
    if (e instanceof HttpError) throw e;
    throw new HttpError(502, `Could not reach the courier (${e.name === 'AbortError' ? 'timed out' : e.message})`);
  } finally { clearTimeout(timer); }
}

/* ---------------- adapters ---------------- */
const ADAPTERS = {
  // The simulator: instant booking, then a status that advances every `sandbox_minutes`. A share of parcels (`sandbox_fail_pct`) come back undelivered.
  sandbox: {
    async book(courier) { return { tracking_no: `${courier.code || 'SBX'}S${crypto.randomInt(10000000, 99999999)}`, label_url: '', raw: 'sandbox' }; },
    async track(courier, ship) {
      const cfg = parse(courier.config), step = Number(cfg.sandbox_minutes) || 1;
      const i = Math.floor((Date.now() - new Date(ship.booked_at).getTime()) / 60000 / step);
      const fails = crypto.createHash('md5').update(ship.tracking_no).digest()[0] % 100 < (cfg.sandbox_fail_pct ?? 10);
      return ['Shipment booked', 'Picked up from seller', 'In transit to destination city', 'Out for delivery', fails ? 'Delivery attempt failed, returning to shipper' : 'Delivered to consignee'][clamp(i, 0, 4)];
    },
    async cancel() { return { supported: true }; },
  },
  api: {
    async book(courier, ctx, secrets) {
      const cfg = parse(courier.config);
      if (cfg.preset) return Presets.PRESETS[cfg.preset].book(ctx, secrets);         // ready-made connector
      const res = await call(cfg, cfg.book, ctx);
      if (!res.ok) throw new HttpError(502, `The courier rejected the booking (HTTP ${res.status}): ${redact(res.text.slice(0, 300), secrets)}`);
      const tn = dig(res.data, cfg.book.tracking_path);
      if (tn == null || String(tn).trim() === '') throw new HttpError(502, `The courier accepted the request but no tracking number was found at "${cfg.book.tracking_path}". Response: ${redact(res.text.slice(0, 300), secrets)}`);
      const label = cfg.book.label_path ? dig(res.data, cfg.book.label_path) : '';
      return { tracking_no: String(tn).trim(), label_url: /^https:\/\//.test(String(label || '')) ? String(label) : '', raw: redact(res.text.slice(0, 500), secrets) };
    },
    async track(courier, ship, ctx, secrets) {
      const cfg = parse(courier.config);
      if (cfg.preset) return Presets.PRESETS[cfg.preset].track(ship, secrets);
      if (!cfg.track) throw new HttpError(400, 'No tracking request is configured for this courier');
      const res = await call(cfg, cfg.track, ctx);
      if (!res.ok) throw new HttpError(502, `The courier tracking request failed (HTTP ${res.status}): ${redact(res.text.slice(0, 200), secrets)}`);
      const text = dig(res.data, cfg.track.status_path);
      if (text == null || text === '') throw new HttpError(502, `No status found at "${cfg.track.status_path}" in the courier response`);
      return String(text);
    },
    async cancel(courier, ship, ctx, secrets) {
      const cfg = parse(courier.config);
      if (cfg.preset) return Presets.PRESETS[cfg.preset].cancel(ship, secrets);
      if (!cfg.cancel) return { supported: false };
      const res = await call(cfg, cfg.cancel, ctx);
      if (!res.ok) throw new HttpError(502, `The courier did not accept the cancellation (HTTP ${res.status})`);
      return { supported: true };
    },
  },
};

/* ---------------- who books a shipment ---------------- */
// 'manual' | 'sandbox' | 'api' for this seller and courier, and which account would be used.
function modeFor(courier, seller) {
  if (!courier || courier.integration === 'manual') return { mode: 'manual' };
  if (seller.fulfillment === 'self') {
    const row = q1('SELECT * FROM seller_couriers WHERE seller_id=? AND courier_id=? AND active=1', seller.id, courier.id);
    return row ? { mode: courier.integration, account: 'seller', row } : { mode: 'manual' };
  }
  return { mode: courier.integration, account: 'platform' };
}
const secretsFor = (courier, m) => decrypt(m.account === 'seller' ? m.row.secrets : courier.secrets);
// The couriers a seller can pick when packing an order, each with how it will be booked.
function optionsFor(seller) {
  return q('SELECT * FROM couriers WHERE active=1 ORDER BY name').map((c) => { const m = modeFor(c, seller); return { id: c.id, name: c.name, code: c.code, mode: m.mode, account: m.account || null }; });
}

function buildContext(order, seller, secrets) {
  const items = q('SELECT name, qty FROM order_items WHERE order_id=?', order.id);
  const w = q1('SELECT SUM(p.weight_kg * i.qty) w FROM order_items i JOIN products p ON p.id=i.product_id WHERE i.order_id=?', order.id);
  const se = q1('SELECT u.email FROM users u WHERE u.id=?', seller.user_id), ce = q1('SELECT email FROM users WHERE id=?', order.customer_id);
  return { ...publicSecrets(secrets), seller_email: se ? se.email : '', customer_email: ce ? ce.email : '', order_id: order.id, order_no: order.order_no, order_total: order.total, payment_method: order.payment_method,
    cod_amount: order.payment_method === 'COD' ? Math.round(order.total) : 0, customer_name: order.ship_name, customer_phone: order.ship_phone, customer_address: order.ship_address,
    customer_city: order.ship_city, weight_kg: Math.max(0.1, Math.round((Number(w && w.w) || 0.5) * 100) / 100), pieces: 1,
    items_description: items.map((i) => `${i.qty} x ${i.name}`).join(', ').slice(0, 200), remarks: `Order ${order.order_no}`, shipper_name: seller.shop_name,
    pickup_address: seller.warehouse_address || '', pickup_city: seller.city || '', pickup_phone: seller.phone || '', return_address: seller.return_address || seller.warehouse_address || '',
    today: new Date().toISOString().slice(0, 10) };
}

/* ---------------- booking ---------------- */
// Books a parcel with the courier. Returns null when the courier is manual (the seller types the tracking number).
async function book(order, courier) {
  const seller = q1('SELECT * FROM sellers WHERE id=?', order.seller_id), m = modeFor(courier, seller);
  if (m.mode === 'manual') return null;
  const secrets = secretsFor(courier, m);
  const res = await ADAPTERS[m.mode].book(courier, buildContext(order, seller, secrets), secrets);
  return { ...res, account: m.account, seller_courier_id: m.row ? m.row.id : null };
}
function saveShipment(order, courier, b) {
  const { id } = run('INSERT INTO shipments(order_id,courier_id,account,seller_courier_id,tracking_no,label_url,status,last_status_text,booked_at) VALUES(?,?,?,?,?,?,?,?,?)',
    order.id, courier.id, b.account, b.seller_courier_id, b.tracking_no, b.label_url || '', 'booked', 'Shipment booked', now());
  C.addEvent(order.id, 'courier', `Booked with ${courier.name} (${b.account === 'seller' ? "seller's own account" : 'marketplace account'}). Tracking no ${b.tracking_no}`);
  return id;
}
const activeShipment = (orderId) => q1("SELECT * FROM shipments WHERE order_id=? AND status<>'cancelled' ORDER BY id DESC LIMIT 1", orderId);

function shipmentContext(ship, courier) {
  const order = q1('SELECT * FROM orders WHERE id=?', ship.order_id), seller = q1('SELECT * FROM sellers WHERE id=?', order.seller_id);
  const row = ship.account === 'seller' ? q1('SELECT * FROM seller_couriers WHERE id=?', ship.seller_courier_id) : null;
  const secrets = decrypt(row ? row.secrets : courier.secrets);
  return { order, seller, secrets, ctx: { ...buildContext(order, seller, secrets), tracking_no: ship.tracking_no } };
}
// Cancels a booking at the courier (best effort) and marks it cancelled here.
async function cancelBooking(ship) {
  const courier = q1('SELECT * FROM couriers WHERE id=?', ship.courier_id);
  let note = 'Courier booking cancelled';
  try { const { ctx, secrets } = shipmentContext(ship, courier), r = await ADAPTERS[courier.integration].cancel(courier, ship, ctx, secrets); if (!r.supported) note += ' here. Please also cancel it with the courier'; }
  catch (e) { note += ` here, but the courier could not be reached (${e.message}). Please cancel it with the courier`; }
  run("UPDATE shipments SET status='cancelled', cancelled_at=? WHERE id=?", now(), ship.id);
  C.addEvent(ship.order_id, 'courier', `${courier.name}: ${note}`);
}
const cancelForOrder = async (orderId) => { const s = activeShipment(orderId); if (s) await cancelBooking(s); };

/* ---------------- tracking ---------------- */
// Records a courier status and moves the order along when it implies a real change.
function applyStatus(ship, raw) {
  const courier = q1('SELECT * FROM couriers WHERE id=?', ship.courier_id), canon = canonicalize(raw, parse(courier.config).status_map);
  run('UPDATE shipments SET last_status_text=?, status=COALESCE(?,status), last_checked_at=?, last_error=NULL WHERE id=?', raw, canon, now(), ship.id);
  if (raw !== ship.last_status_text) C.addEvent(ship.order_id, 'courier', `${courier.name}: ${raw}`);
  const o = q1('SELECT * FROM orders WHERE id=?', ship.order_id), step = (st, note) => C.setOrderStatus(o.id, st, { note });
  try {
    if (['picked_up', 'in_transit', 'out_for_delivery'].includes(canon) && o.status === 'ready_to_ship') step('shipped', `${courier.name} picked up the parcel`);
    else if (canon === 'delivered' && ['ready_to_ship', 'shipped'].includes(o.status)) { if (o.status === 'ready_to_ship') step('shipped', `${courier.name} picked up the parcel`); step('delivered', `Delivered by ${courier.name}`); }
    else if (canon === 'returned' && ['ready_to_ship', 'shipped'].includes(o.status)) { if (o.status === 'ready_to_ship') step('shipped', `${courier.name} picked up the parcel`); step('failed_delivery', `${courier.name} could not deliver; parcel is returning to the seller`); }
  } catch (e) { run('UPDATE shipments SET last_error=? WHERE id=?', String(e.message).slice(0, 300), ship.id); }
  return canon;
}
async function syncShipment(ship) {
  const courier = q1('SELECT * FROM couriers WHERE id=?', ship.courier_id);
  if (!courier || courier.integration === 'manual') return null;
  const { ctx, secrets } = shipmentContext(ship, courier);
  return applyStatus(ship, await ADAPTERS[courier.integration].track(courier, ship, ctx, secrets));
}
let syncing = false;
// Checks every open shipment. `force` ignores the 2-minute pause between checks of the same parcel.
async function syncAll({ force = false } = {}) {
  if (syncing) return { busy: true };
  syncing = true;
  const out = { checked: 0, failed: 0, delivered: 0 };
  try {
    const rows = q(`SELECT s.* FROM shipments s JOIN orders o ON o.id=s.order_id JOIN couriers c ON c.id=s.courier_id
      WHERE o.status IN ('ready_to_ship','shipped') AND c.integration<>'manual' AND s.status<>'cancelled' ORDER BY COALESCE(s.last_checked_at,'') LIMIT 300`);
    for (const s of rows) {
      if (!force && s.last_checked_at && Date.now() - new Date(s.last_checked_at).getTime() < 120e3) continue;
      try { const c = await syncShipment(s); out.checked++; if (c === 'delivered') out.delivered++; }
      catch (e) { out.failed++; run('UPDATE shipments SET last_error=?, last_checked_at=? WHERE id=?', String(e.message).slice(0, 300), now(), s.id); }
    }
  } finally { syncing = false; }
  return out;
}
async function syncOrder(orderId) {
  const s = activeShipment(orderId); if (!s) bad('This order has no courier booking to check');
  await syncShipment(s); return shipmentView(orderId);
}
// Inbound status pushes from the courier. Only shipments of that courier can be touched, and only with its secret.
function handleWebhook(code, supplied, body) {
  const c = q1('SELECT * FROM couriers WHERE upper(code)=upper(?)', String(code));
  if (!c || c.integration === 'manual') throw new HttpError(404, 'Unknown courier');
  const secret = decrypt(c.secrets)._webhook_secret;
  if (!secret || !supplied || !same(secret, supplied)) throw new HttpError(401, 'Invalid webhook secret');
  const wh = parse(c.config).webhook || {};
  let applied = 0;
  for (const it of Array.isArray(body) ? body : [body]) {
    const tn = dig(it, wh.tracking_path) ?? it.tracking_no ?? it.trackingNumber ?? it.tracking_number ?? it.cn ?? it.cn_number ?? it.consignment_no;
    const st = dig(it, wh.status_path) ?? it.status ?? it.current_status ?? it.statusText;
    if (!tn || !st) continue;
    const ship = q1("SELECT * FROM shipments WHERE courier_id=? AND tracking_no=? AND status<>'cancelled'", c.id, String(tn));
    if (ship) { applyStatus(ship, String(st)); applied++; }
  }
  return { ok: true, applied };
}

// What a seller or admin sees about an order's courier booking.
function shipmentView(orderId) {
  const s = q1('SELECT s.*, c.name courier_name, c.integration FROM shipments s JOIN couriers c ON c.id=s.courier_id WHERE s.order_id=? ORDER BY s.id DESC LIMIT 1', orderId);
  if (!s) return null;
  return { courier: s.courier_name, integration: s.integration, tracking_no: s.tracking_no, label_url: s.label_url, status: s.status, status_label: CANON_LABEL[s.status] || label(s.status),
    last_status_text: s.last_status_text, last_checked_at: s.last_checked_at, error: s.last_error, account: s.account, booked_at: s.booked_at };
}
const label = (s) => String(s || '').replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());

/* ---------------- admin: courier setup ---------------- */
// The input fields an admin fills in for this courier: from the ready-made connector, or plain names for a custom API.
const fieldDefs = (cfg) => cfg.preset && Presets.PRESETS[cfg.preset] ? Presets.PRESETS[cfg.preset].fields
  : (cfg.credential_fields || []).map((k) => ({ key: k, label: k.replace(/_/g, ' '), secret: true }));
// Secret fields come back masked; plain fields (such as a pickup code) come back as typed.
const fieldState = (cfg, sec) => {
  const defs = fieldDefs(cfg), plain = defs.filter((f) => f.secret === false || f.type === 'select');
  return { fields: defs, credentials: maskSecrets(sec, defs.filter((f) => !plain.includes(f)).map((f) => f.key)), values: Object.fromEntries(plain.map((f) => [f.key, sec[f.key] ?? f.default ?? ''])) };
};
function courierView(c) {
  const cfg = parse(c.config), sec = decrypt(c.secrets), fs = fieldState(cfg, sec);
  return { id: c.id, name: c.name, code: c.code, active: !!c.active, integration: c.integration, preset: cfg.preset || null, preset_name: cfg.preset && Presets.PRESETS[cfg.preset] ? Presets.PRESETS[cfg.preset].name : null,
    credential_fields: cfg.credential_fields || [], fields: fs.fields, credentials: fs.credentials, values: fs.values,
    has_webhook_secret: !!sec._webhook_secret, last_test_at: c.last_test_at, last_test_ok: c.last_test_ok == null ? null : !!c.last_test_ok, last_test_msg: c.last_test_msg,
    shipments: q1('SELECT COUNT(*) n FROM orders WHERE courier_id=?', c.id).n, live: q1("SELECT COUNT(*) n FROM shipments WHERE courier_id=? AND status NOT IN ('delivered','returned','cancelled')", c.id).n,
    vendor_accounts: q1('SELECT COUNT(*) n FROM seller_couriers WHERE courier_id=? AND active=1', c.id).n };
}
const adminList = () => q('SELECT * FROM couriers ORDER BY name').map(courierView);
function adminDetail(id) {
  const c = q1('SELECT * FROM couriers WHERE id=?', Number(id)); if (!c) bad('Courier not found', 404);
  const cfg = parse(c.config);
  return { ...courierView(c), config: { ...cfg, status_map_text: Object.entries(cfg.status_map || {}).map(([k, v]) => `${k} = ${v}`).join('\n') }, known: KNOWN, statuses: CANON,
    presets: Object.values(Presets.PRESETS).map(Presets.publicDef), suggested_preset: Presets.suggest(c) };
}
// One-step connection for a ready-made courier: the admin gives only the account details. They are checked with the courier first
// and saved only if the courier accepts them (or `force` is set).
async function connectPreset(id, key, values, force) {
  const c = q1('SELECT * FROM couriers WHERE id=?', Number(id)); if (!c) bad('Courier not found', 404);
  const preset = Presets.PRESETS[key]; if (!preset) bad('This courier has no ready-made connector');
  const keys = preset.fields.map((f) => f.key), merged = mergeSecrets(c.config && parse(c.config).preset === key ? decrypt(c.secrets) : {}, values, keys);
  for (const f of preset.fields) if (!merged[f.key] && f.default !== undefined) merged[f.key] = f.default;
  for (const f of preset.fields) if (!merged[f.key]) bad(`Please fill in "${f.label}"`);
  const result = await preset.test(merged).catch((e) => ({ ok: false, message: e.message }));
  if (!result.ok && !force) return { ok: false, saved: false, message: result.message };
  const old = decrypt(c.secrets); if (old._webhook_secret) merged._webhook_secret = old._webhook_secret;
  run('UPDATE couriers SET integration=?, config=?, secrets=?, last_test_at=?, last_test_ok=?, last_test_msg=? WHERE id=?', 'api', JSON.stringify({ preset: key, credential_fields: keys }), encrypt(merged), now(), result.ok ? 1 : 0, result.message.slice(0, 300), c.id);
  return { ok: result.ok, saved: true, message: result.ok ? result.message : `Saved, but the check failed: ${result.message}` };
}

const jsonField = (v, name) => {
  if (v == null || v === '') return undefined;
  if (typeof v !== 'string') return v;
  try { return JSON.parse(v); } catch (e) { bad(`${name} is not valid JSON (${e.message})`); }
};
function requestSpec(input, name, { need = [] } = {}) {
  if (!input || !String(input.path || '').trim()) return undefined;        // a blank path means "not configured"
  const method = String(input.method || 'POST').toUpperCase();
  if (!['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) bad(`${name}: unsupported method ${method}`);
  const path = String(input.path || '').trim(); if (path && !path.startsWith('/')) bad(`${name}: the path must start with /`);
  const spec = { method, path, content_type: input.content_type === 'form' ? 'form' : 'json' };
  const body = jsonField(input.body, `${name} body`); if (body !== undefined) spec.body = body;
  for (const k of need) { spec[k] = String(input[k] || '').trim(); if (!spec[k]) bad(`${name}: "${k.replace(/_/g, ' ')}" is required`); }
  for (const k of ['tracking_path', 'label_path', 'status_path']) if (input[k] && !need.includes(k)) spec[k] = String(input[k]).trim();
  return spec;
}
// Validates what the admin typed and returns the config object to store.
function normalizeConfig(input, integration) {
  const c = input || {};
  if (integration === 'manual') return {};
  if (integration === 'sandbox') return { credential_fields: [], sandbox_minutes: clamp(Number(c.sandbox_minutes) || 1, 0.1, 1440), sandbox_fail_pct: clamp(Number(c.sandbox_fail_pct ?? 10), 0, 100) };
  const base = String(c.base_url || '').trim(); if (!/^https:\/\/[^\s]+$/i.test(base) && !(process.env.MP_ALLOW_INSECURE_COURIER_URLS && /^http:\/\//i.test(base))) bad('Base URL must start with https://');
  const fields = (Array.isArray(c.credential_fields) ? c.credential_fields : String(c.credential_fields || '').split(',')).map((s) => String(s).trim()).filter(Boolean);
  for (const f of fields) if (!/^[a-z][a-z0-9_]{0,30}$/i.test(f) || KNOWN.includes(f)) bad(`"${f}" cannot be used as a credential name (use letters, digits and underscore, and not a built-in name)`);
  const cfg = { base_url: base, credential_fields: [...new Set(fields)], timeout_ms: clamp(Number(c.timeout_ms) || 15000, 2000, 60000) };
  const headers = jsonField(c.headers, 'Headers'); if (headers !== undefined) { if (typeof headers !== 'object' || Array.isArray(headers)) bad('Headers must be a JSON object'); cfg.headers = headers; }
  cfg.book = requestSpec(c.book, 'Booking request', { need: ['tracking_path'] }); if (!cfg.book || !cfg.book.path) bad('Booking request: a path is required');
  cfg.track = requestSpec(c.track, 'Tracking request', { need: ['status_path'] });
  cfg.cancel = requestSpec(c.cancel, 'Cancel request');
  const map = {};
  for (const line of String(c.status_map_text || '').split(/\r?\n/)) {
    const m = /^(.+?)\s*=\s*(\w+)\s*$/.exec(line.trim()); if (!m) continue;
    if (!CANON.includes(m[2])) bad(`Status words: "${m[2]}" is not one of ${CANON.join(', ')}`);
    map[m[1].trim().toLowerCase()] = m[2];
  }
  if (Object.keys(map).length) cfg.status_map = map;
  if (c.webhook && (c.webhook.tracking_path || c.webhook.status_path)) cfg.webhook = { tracking_path: String(c.webhook.tracking_path || '').trim(), status_path: String(c.webhook.status_path || '').trim() };
  // every {{name}} used must exist
  const allowed = new Set([...KNOWN, ...cfg.credential_fields]);
  for (const [name, tpl] of [['Headers', cfg.headers], ['Booking request', cfg.book], ['Tracking request', cfg.track], ['Cancel request', cfg.cancel]]) {
    for (const p of placeholders(tpl || {})) if (!allowed.has(p)) bad(`${name} uses {{${p}}}, which is not a known value or a credential name`);
  }
  if (placeholders(cfg.book).has('tracking_no')) bad('Booking request cannot use {{tracking_no}}: the courier creates it');
  return cfg;
}
// Keeps stored credential values when the form leaves them blank.
function mergeSecrets(existing, incoming, fields) {
  const out = {};
  for (const f of fields) { const v = incoming && incoming[f] != null && incoming[f] !== '' ? String(incoming[f]) : existing[f]; if (v) out[f] = v; }
  if (existing._webhook_secret) out._webhook_secret = existing._webhook_secret;
  return out;
}
function saveIntegration(id, input) {
  const c = q1('SELECT * FROM couriers WHERE id=?', Number(id)); if (!c) bad('Courier not found', 404);
  const integration = String(input.integration || '');
  if (!['manual', 'sandbox', 'api'].includes(integration)) bad('Choose Manual, Sandbox or Custom API');
  const cfg = normalizeConfig(input.config, integration);
  const secrets = integration === 'manual' ? {} : mergeSecrets(decrypt(c.secrets), input.secrets, cfg.credential_fields || []);
  run('UPDATE couriers SET integration=?, config=?, secrets=?, last_test_at=NULL, last_test_ok=NULL, last_test_msg=NULL WHERE id=?', integration, JSON.stringify(cfg), encrypt(secrets), c.id);
  return adminDetail(c.id);
}
function webhookSecret(id, regenerate) {
  const c = q1('SELECT * FROM couriers WHERE id=?', Number(id)); if (!c) bad('Courier not found', 404);
  if (c.integration === 'manual') bad('Turn on Sandbox or Custom API first');
  const sec = decrypt(c.secrets);
  if (!sec._webhook_secret || regenerate) { sec._webhook_secret = crypto.randomBytes(18).toString('base64url'); run('UPDATE couriers SET secrets=? WHERE id=?', encrypt(sec), c.id); }
  return { secret: sec._webhook_secret, path: `/api/courier-webhook/${encodeURIComponent(c.code)}` };
}
// Shows the exact request that would be sent for an order, with credentials hidden. Nothing is sent.
async function previewBooking(id, orderId) {
  const c = q1('SELECT * FROM couriers WHERE id=?', Number(id)); if (!c) bad('Courier not found', 404);
  if (c.integration !== 'api') bad('Only connected couriers have a booking request to preview');
  const order = (orderId && q1('SELECT * FROM orders WHERE id=?', Number(orderId))) || q1('SELECT * FROM orders ORDER BY id DESC LIMIT 1') || bad('Place an order first so there is something to preview');
  const seller = q1('SELECT * FROM sellers WHERE id=?', order.seller_id), cfg = parse(c.config), secrets = decrypt(c.secrets), ctx = buildContext(order, seller, secrets);
  if (cfg.preset) { const p = await Presets.PRESETS[cfg.preset].preview(ctx, secrets); return { order_no: order.order_no, ...JSON.parse(redact(JSON.stringify(p), secrets)) }; }
  const spec = cfg.book || {}, headers = render(cfg.headers || {}, ctx);
  return { order_no: order.order_no, method: spec.method, url: String(cfg.base_url || '').replace(/\/+$/, '') + render(spec.path || '', ctx, true),
    headers: JSON.parse(redact(JSON.stringify(headers), secrets)), body: spec.body === undefined ? null : JSON.parse(redact(JSON.stringify(render(spec.body, ctx)), secrets)) };
}
// Reaches the courier with the saved credentials, using a tracking request for a number that does not exist.
async function testAccount(courier, secrets) {
  if (courier.integration === 'sandbox') return { ok: true, message: 'The practice courier is built in and needs no connection.' };
  const cfg = parse(courier.config);
  if (cfg.preset) return Presets.PRESETS[cfg.preset].test(secrets).catch((e) => ({ ok: false, message: e.message }));
  if (!cfg.track) return { ok: false, message: 'Add a tracking request first. The test uses it to check the connection.' };
  try {
    const res = await call(cfg, cfg.track, { ...publicSecrets(secrets), tracking_no: 'TEST000000', order_no: 'TEST', order_id: 0 });
    if (res.status === 401 || res.status === 403) return { ok: false, message: `The courier rejected the credentials (HTTP ${res.status}). ${redact(res.text.slice(0, 160), secrets)}` };
    if (res.status >= 500) return { ok: false, message: `The courier server reported an error (HTTP ${res.status}).` };
    return { ok: true, message: `Courier reachable and credentials accepted (HTTP ${res.status}). A "not found" for the test number is normal.` };
  } catch (e) { return { ok: false, message: e.message }; }
}
async function testConnection(id) {
  const c = q1('SELECT * FROM couriers WHERE id=?', Number(id)); if (!c) bad('Courier not found', 404);
  if (c.integration === 'manual') bad('This courier is manual. There is nothing to test.');
  const r = await testAccount(c, decrypt(c.secrets));
  run('UPDATE couriers SET last_test_at=?, last_test_ok=?, last_test_msg=? WHERE id=?', now(), r.ok ? 1 : 0, r.message.slice(0, 300), c.id);
  return r;
}

/* ---------------- admin: a self-delivering vendor's own courier account ---------------- */
function vendorList() {
  const rows = q(`SELECT sc.*, s.shop_name, c.name courier_name, c.integration, c.config courier_config FROM seller_couriers sc JOIN sellers s ON s.id=sc.seller_id JOIN couriers c ON c.id=sc.courier_id ORDER BY s.shop_name, c.name`)
    .map((r) => { const cfg = parse(r.courier_config), fields = cfg.credential_fields || [], st = fieldState(cfg, decrypt(r.secrets)); return { id: r.id, seller_id: r.seller_id, shop_name: r.shop_name, courier_id: r.courier_id, courier_name: r.courier_name, integration: r.integration, label: r.label, active: !!r.active,
      credential_fields: fields, fields: st.fields, values: st.values, credentials: st.credentials, last_test_at: r.last_test_at, last_test_ok: r.last_test_ok == null ? null : !!r.last_test_ok, last_test_msg: r.last_test_msg }; });
  return { accounts: rows,
    vendors: q("SELECT id, shop_name FROM sellers WHERE fulfillment='self' AND status='active' ORDER BY shop_name"),
    couriers: q("SELECT id, name, integration, config FROM couriers WHERE integration<>'manual' AND active=1 ORDER BY name").map((c) => { const cfg = parse(c.config); return { id: c.id, name: c.name, integration: c.integration, credential_fields: cfg.credential_fields || [], fields: fieldDefs(cfg) }; }) };
}
function saveVendorAccount(input) {
  const seller = q1('SELECT * FROM sellers WHERE id=?', Number(input.seller_id)); if (!seller) bad('Choose a vendor');
  if (seller.fulfillment !== 'self') bad('Only vendors who deliver with their own logistics can have their own courier account. Change the vendor in Sellers > Terms first.');
  const c = q1('SELECT * FROM couriers WHERE id=?', Number(input.courier_id)); if (!c) bad('Choose a courier');
  if (c.integration === 'manual') bad('Turn on Sandbox or Custom API for this courier first (Couriers > Configure)');
  const defs = fieldDefs(parse(c.config)), fields = defs.map((f) => f.key), old = q1('SELECT * FROM seller_couriers WHERE seller_id=? AND courier_id=?', seller.id, c.id);
  const secrets = mergeSecrets(old ? decrypt(old.secrets) : {}, input.secrets, fields);
  for (const f of defs) { if (!secrets[f.key] && f.default !== undefined) secrets[f.key] = f.default; if (!secrets[f.key]) bad(`Please fill in "${f.label}"`); }
  if (old) run('UPDATE seller_couriers SET label=?, secrets=?, active=?, last_test_at=NULL, last_test_ok=NULL, last_test_msg=NULL WHERE id=?', input.label || old.label, encrypt(secrets), input.active === false ? 0 : 1, old.id);
  else run('INSERT INTO seller_couriers(seller_id,courier_id,label,secrets,created_at) VALUES(?,?,?,?,?)', seller.id, c.id, input.label || `${seller.shop_name} ${c.name} account`, encrypt(secrets), now());
  return { ok: true };
}
async function testVendorAccount(id) {
  const row = q1('SELECT * FROM seller_couriers WHERE id=?', Number(id)); if (!row) bad('Account not found', 404);
  const c = q1('SELECT * FROM couriers WHERE id=?', row.courier_id), r = await testAccount(c, decrypt(row.secrets));
  run('UPDATE seller_couriers SET last_test_at=?, last_test_ok=?, last_test_msg=? WHERE id=?', now(), r.ok ? 1 : 0, r.message.slice(0, 300), row.id);
  return r;
}
const toggleVendorAccount = (id) => { run('UPDATE seller_couriers SET active=1-active WHERE id=?', Number(id)); return { ok: true }; };
const removeVendorAccount = (id) => { run('DELETE FROM seller_couriers WHERE id=?', Number(id)); return { ok: true }; };

// Demo installs: TCS runs on the sandbox courier, and the self-delivering demo vendor has its own sandbox TCS account.
function setupDemo() {
  const tcs = q1("SELECT * FROM couriers WHERE code='TCS'");
  if (tcs && tcs.integration === 'manual') run("UPDATE couriers SET integration='sandbox', config=?, secrets=? WHERE id=?", JSON.stringify({ credential_fields: [], sandbox_minutes: 1, sandbox_fail_pct: 10 }), encrypt({}), tcs.id);
  const nest = q1("SELECT id FROM sellers WHERE shop_name='Home Nest' AND fulfillment='self'");
  if (tcs && nest && !q1('SELECT 1 FROM seller_couriers WHERE seller_id=? AND courier_id=?', nest.id, tcs.id))
    run('INSERT INTO seller_couriers(seller_id,courier_id,label,secrets,created_at) VALUES(?,?,?,?,?)', nest.id, tcs.id, 'Home Nest own TCS account (sandbox)', encrypt({}), now());
}

module.exports = { optionsFor, modeFor, book, saveShipment, activeShipment, cancelBooking, cancelForOrder, syncAll, syncOrder, syncShipment, handleWebhook, shipmentView,
  adminList, adminDetail, saveIntegration, connectPreset, webhookSecret, previewBooking, testConnection, vendorList, saveVendorAccount, testVendorAccount, toggleVendorAccount, removeVendorAccount,
  setupDemo, canonicalize, render, dig, CANON, assertPublicUrl };
if (require.main === module) { setupDemo(); console.log('Demo courier setup done.'); }
