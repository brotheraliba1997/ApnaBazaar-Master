// Ready-made courier connectors: the admin enters only the courier account details (API key, token ...) and everything else is built in.
//
// HOW RELIABLE IS THIS?  The request formats below come from open-source integration code and public API listings for each courier,
// not from the couriers' own official guides (those are only given to merchants). They have NOT been run against a live courier account.
// Anything that could not be confirmed is handled defensively (clear error messages, never a guess that books a wrong parcel),
// and the admin can always press "Preview booking request" to compare what will be sent with the courier's own guide.
//
// Each preset provides:  fields (what the admin types), book(), track(), cancel(), test(), preview().
const { HttpError } = require('./core');

const clampText = (s, n = 240) => String(s == null ? '' : s).replace(/\s+/g, ' ').slice(0, n);
const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const secure = (u) => /^https:\/\//i.test(String(u || '')) ? String(u) : '';
const redactIn = (text, secrets) => { let t = String(text == null ? '' : text); for (const v of Object.values(secrets || {})) if (v && String(v).length >= 4) t = t.split(String(v)).join('••••'); return t; };

async function send(url, { method = 'GET', headers = {}, body } = {}) {
  const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 20000);
  try {
    const r = await fetch(url, { method, headers, body, signal: ctl.signal, redirect: 'manual' });
    const text = (await r.text()).slice(0, 8000); let data = null; try { data = JSON.parse(text); } catch { /* not JSON */ }
    return { status: r.status, ok: r.ok, data, text };
  } catch (e) { throw new HttpError(502, `Could not reach the courier (${e.name === 'AbortError' ? 'it took too long to answer' : e.message})`); }
  finally { clearTimeout(timer); }
}
// Developer/testing override only: MP_PRESET_BASE_LEOPARDS / MP_PRESET_BASE_POSTEX point a connector at a test server.
const baseFor = (key, real) => process.env['MP_PRESET_BASE_' + key.toUpperCase()] || real;

/* ======================= Leopards Courier (Leopards COD merchant API) ======================= */
const LCS_LIVE = 'https://merchantapi.leopardscourier.com/api/', LCS_TEST = 'https://merchantapistaging.leopardscourier.com/api/';
const lcsBase = (s) => baseFor('leopards', s.environment === 'test' ? LCS_TEST : LCS_LIVE);
async function lcs(s, method, endpoint, params = {}) {
  const all = { api_key: s.api_key, api_password: s.api_password, ...params }, qs = new URLSearchParams(Object.entries(all).map(([k, v]) => [k, String(v)])).toString();
  return method === 'GET' ? send(lcsBase(s) + endpoint + '?' + qs) : send(lcsBase(s) + endpoint, { method, headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: qs });
}
const lcsFail = (r, s, what) => new HttpError(502, `Leopards ${what} (${r.status}): ${clampText(redactIn((r.data && (r.data.error || r.data.message)) || r.text, s), 200)}`);
const cityCache = new Map();
// Leopards wants a numeric city id for the destination. The list comes from its own API and is cached for a few hours.
function indexCities(list) {
  const map = new Map(), add = (id, name) => { if (id != null && name && typeof name === 'string') map.set(norm(name), String(id)); };
  if (Array.isArray(list)) for (const c of list) { if (c && typeof c === 'object') add(c.id ?? c.city_id ?? c.ID ?? c.cityId ?? c.city_code, c.name ?? c.city_name ?? c.city ?? c.Name ?? c.title); }
  else if (list && typeof list === 'object') for (const [k, v] of Object.entries(list)) { if (v && typeof v === 'object') add(v.id ?? v.city_id ?? k, v.name ?? v.city_name ?? v.city); else add(k, v); }
  return map;
}
async function lcsCityId(s, name) {
  const key = `${s.environment}:${s.api_key}`; let c = cityCache.get(key);
  if (!c || Date.now() - c.at > 6 * 3600e3) {
    const r = await lcs(s, 'GET', 'getAllCities/format/json/');
    if (!r.ok || !r.data || !r.data.status) throw lcsFail(r, s, 'did not give its city list');
    const map = indexCities(r.data.city_list);
    if (!map.size) throw new HttpError(502, `Leopards sent its city list in a format this system does not recognise. Please send this to your developer: ${clampText(redactIn(r.text, s), 200)}`);
    c = { at: Date.now(), map }; cityCache.set(key, c);
  }
  const id = c.map.get(norm(name));
  if (!id) throw new HttpError(400, `Leopards does not recognise the city "${name}". Ask the customer for the nearest big city name, or book this parcel another way.`);
  return id;
}
function pickStatus(p) {
  if (typeof p === 'string') return p.trim() || null;
  if (!p || typeof p !== 'object') return null;
  for (const k of ['booked_packet_status', 'status', 'Status', 'packet_status', 'current_status', 'shipment_status']) if (typeof p[k] === 'string' && p[k].trim()) return p[k].trim();
  const k = Object.keys(p).find((x) => /status/i.test(x) && typeof p[x] === 'string' && p[x].trim()); if (k) return p[k].trim();
  const hist = p['Tracking Detail'] || p.tracking_detail || p.history || p.track_detail;
  if (Array.isArray(hist) && hist.length) return pickStatus(hist[hist.length - 1]);
  return null;
}
const lcsPacket = (ctx) => ({ booked_packet_weight: Math.max(100, Math.round(ctx.weight_kg * 1000)), booked_packet_no_piece: ctx.pieces, booked_packet_collect_amount: ctx.cod_amount, booked_packet_order_id: ctx.order_no,
  origin_city: 'self', shipment_name_eng: ctx.shipper_name, shipment_email: ctx.seller_email || 'na@example.com', shipment_phone: ctx.pickup_phone, shipment_address: ctx.pickup_address,
  consignment_name_eng: ctx.customer_name, consignment_email: ctx.customer_email || ctx.seller_email || 'na@example.com', consignment_phone: ctx.customer_phone, consignment_address: ctx.customer_address,
  special_instructions: ctx.remarks || 'n/a' });

const LEOPARDS = {
  key: 'leopards', name: 'Leopards Courier', codes: ['LCS'], match: /leopard/i,
  summary: 'Books parcels with Leopards COD, gets the tracking number and follows the parcel until it is delivered.',
  fields: [
    { key: 'api_key', label: 'API key', secret: true, help: 'In your Leopards merchant portal open API Settings, then API Management. Copy the API key there (create one if it is empty).' },
    { key: 'api_password', label: 'API password', secret: true, help: 'The API password you chose yourself in the same place.' },
    { key: 'environment', label: 'Which Leopards server?', type: 'select', options: [['live', 'Live (real parcels)'], ['test', 'Test (practice server)']], default: 'live', help: 'Pick "Test" only if Leopards gave you a test login.' },
  ],
  notes: ['Parcels are collected from the city of your Leopards account.', 'Leopards does not offer cancelling through its API: cancel a booking in the Leopards portal.'],
  async test(s) {
    const r = await lcs(s, 'GET', 'getAllCities/format/json/');
    if (r.data && r.data.status) return { ok: true, message: 'Connected to Leopards. Your API key and password work.' };
    return { ok: false, message: `Leopards did not accept these details${r.data && r.data.error ? ': ' + clampText(r.data.error, 120) : ''}. Check the API key and password.` };
  },
  async book(ctx, s) {
    const packet = { ...lcsPacket(ctx), destination_city: await lcsCityId(s, ctx.customer_city) };
    const r = await lcs(s, 'POST', 'bookPacket/format/json/', packet);
    if (!r.ok || !r.data || !r.data.status) throw lcsFail(r, s, 'rejected the booking');
    if (!r.data.track_number) throw new HttpError(502, `Leopards accepted the booking but sent no tracking number: ${clampText(redactIn(r.text, s), 200)}`);
    return { tracking_no: String(r.data.track_number), label_url: secure(r.data.slip_link), raw: clampText(redactIn(r.text, s), 400) };
  },
  async track(ship, s) {
    const r = await lcs(s, 'GET', 'trackBookedPacket/format/json/', { track_numbers: ship.tracking_no });
    if (!r.ok || !r.data || !r.data.status) throw lcsFail(r, s, 'could not track the parcel');
    const list = r.data.packet_list, first = Array.isArray(list) ? list[0] : list && typeof list === 'object' ? Object.values(list)[0] : null, text = pickStatus(first);
    if (!text) throw new HttpError(502, `Leopards answered but the status could not be read. Please send this to your developer: ${clampText(redactIn(r.text, s), 240)}`);
    return text;
  },
  async cancel() { return { supported: false }; },
  async preview(ctx, s) { return { method: 'POST', url: lcsBase(s) + 'bookPacket/format/json/', body: { api_key: '••••', api_password: '••••', ...lcsPacket(ctx), destination_city: `(Leopards city id for "${ctx.customer_city}", looked up when booking)` } }; },
};

/* ======================= PostEx ======================= */
const PEX_BASE = 'https://api.postex.pk/services/integration/api/order';
const pexBase = () => baseFor('postex', PEX_BASE).replace(/\/+$/, '');
const pex = (s, method, path, body) => send(pexBase() + path, { method, headers: { token: s.token, 'Content-Type': 'application/json', Accept: 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
const pexFail = (r, s, what) => new HttpError(502, `PostEx ${what} (${r.status}): ${clampText(redactIn((r.data && (r.data.statusMessage || r.data.message || r.data.error)) || r.text, s), 200)}`);
const pexOrder = (ctx, s) => ({ cityName: ctx.customer_city, customerName: ctx.customer_name, customerPhone: ctx.customer_phone, deliveryAddress: `${ctx.customer_address} (${ctx.customer_phone})`,
  invoicePayment: ctx.cod_amount, orderDetail: ctx.items_description, orderRefNumber: ctx.order_no, orderType: 'Normal', pickupAddressCode: String(s.pickup_address_code || ''), bookingWeight: ctx.weight_kg, transactionNotes: ctx.remarks });

const POSTEX = {
  key: 'postex', name: 'PostEx', codes: ['PEX'], match: /postex/i,
  summary: 'Books parcels with PostEx, gets the tracking number and follows the parcel until it is delivered.',
  fields: [
    { key: 'token', label: 'API token', secret: true, help: 'In your PostEx merchant portal open the API / integration section and copy your API token. Copy all of it.' },
    { key: 'pickup_address_code', label: 'Pickup address code', secret: false, help: 'The code PostEx gave your pickup address in your portal (for example 004). PostEx collects parcels from this address.' },
  ],
  notes: ['Every parcel is collected from the one pickup address above.', 'PostEx does not offer cancelling through its API: cancel a booking in the PostEx portal.'],
  async test(s) {
    const r = await pex(s, 'GET', '/v2/get-operational-city?type=ALL');
    if (r.status === 200) return { ok: true, message: 'Connected to PostEx. Your token works.' };
    if ([400, 401, 403].includes(r.status)) return { ok: false, message: `PostEx did not accept this token${r.data && (r.data.message || r.data.statusMessage) ? ': ' + clampText(r.data.message || r.data.statusMessage, 120) : ''}. Check that you copied the whole token.` };
    return { ok: false, message: `PostEx answered with an error (${r.status}). Try again in a few minutes.` };
  },
  async book(ctx, s) {
    if (!s.pickup_address_code) throw new HttpError(400, 'The PostEx pickup address code is missing');
    const r = await pex(s, 'POST', '/v3/create-order', pexOrder(ctx, s));
    const tn = r.data && r.data.dist && r.data.dist.trackingNumber;
    if (!r.ok || !tn) throw pexFail(r, s, 'rejected the booking');
    return { tracking_no: String(tn), label_url: '', raw: clampText(redactIn(r.text, s), 400) };
  },
  async track(ship, s) {
    const r = await pex(s, 'GET', '/v1/track-order/' + encodeURIComponent(ship.tracking_no));
    const d = r.data && r.data.dist;
    if (!r.ok || !d) throw pexFail(r, s, 'could not track the parcel');
    const hist = Array.isArray(d.transactionStatusHistory) ? d.transactionStatusHistory : [];
    const text = (typeof d.transactionStatus === 'string' && d.transactionStatus.trim()) || (hist.length && hist[hist.length - 1].transactionStatusMessage);
    if (!text) throw new HttpError(502, `PostEx answered but the status could not be read. Please send this to your developer: ${clampText(redactIn(r.text, s), 240)}`);
    return String(text);
  },
  async cancel() { return { supported: false }; },
  async preview(ctx, s) { return { method: 'POST', url: pexBase() + '/v3/create-order', headers: { token: '••••' }, body: pexOrder(ctx, s) }; },
};

const PRESETS = { leopards: LEOPARDS, postex: POSTEX };
const publicDef = (p) => ({ key: p.key, name: p.name, summary: p.summary, fields: p.fields, notes: p.notes });
const suggest = (courier) => (Object.values(PRESETS).find((p) => p.codes.includes(String(courier.code).toUpperCase()) || p.match.test(courier.name)) || {}).key || null;

module.exports = { PRESETS, publicDef, suggest, pickStatus, indexCities };
