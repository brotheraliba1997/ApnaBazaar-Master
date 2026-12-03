// Fake Leopards (4001) and PostEx (4002) servers that follow the formats found in open-source integration code. Used only for testing.
const http = require('node:http');
const log = { leopards: [], postex: [] }; const state = new Map(); let n = 100;
const body = (req) => new Promise((res) => { let raw = ''; req.on('data', (c) => (raw += c)); req.on('end', () => res(raw)); });
const json = (res, code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };

http.createServer(async (req, res) => {                       // ---- Leopards
  const u = new URL(req.url, 'http://x'), raw = await body(req);
  const p = req.method === 'GET' ? Object.fromEntries(u.searchParams) : Object.fromEntries(new URLSearchParams(raw));
  if (u.pathname === '/_log') return json(res, 200, log.leopards);
  if (u.pathname === '/_set') { state.set(p.tn, p.status); return json(res, 200, {}); }
  if (p.api_key !== 'lk' || p.api_password !== 'lp') return json(res, 200, { status: 0, error: 'Invalid API Key/Password' });
  if (u.pathname === '/api/getAllCities/format/json/') return json(res, 200, { status: 1, error: '', city_list: [{ id: 789, name: 'Lahore' }, { id: 790, name: 'Karachi' }, { id: 791, name: 'Islamabad' }] });
  if (u.pathname === '/api/bookPacket/format/json/' && req.method === 'POST') {
    log.leopards.push(p);
    for (const f of ['booked_packet_weight', 'booked_packet_no_piece', 'booked_packet_collect_amount', 'origin_city', 'destination_city', 'shipment_name_eng', 'shipment_email', 'shipment_phone', 'shipment_address', 'consignment_name_eng', 'consignment_email', 'consignment_phone', 'consignment_address', 'special_instructions'])
      if (!p[f]) return json(res, 200, { status: 0, error: 'Missing field ' + f });
    if (p.origin_city !== 'self' || !/^\d+$/.test(p.destination_city)) return json(res, 200, { status: 0, error: 'Invalid city' });
    const tn = 'LE' + (++n) + '0000'.slice(0, 2); state.set(tn, 'Pending');
    return json(res, 200, { status: 1, error: '', track_number: tn, slip_link: 'https://leopards.example.com/slip/' + tn });
  }
  if (u.pathname === '/api/trackBookedPacket/format/json/') return json(res, 200, { status: 1, error: '', packet_list: [{ track_number: p.track_numbers, booked_packet_status: state.get(p.track_numbers) || 'Pending' }] });
  json(res, 404, {});
}).listen(4001, '127.0.0.1');

http.createServer(async (req, res) => {                       // ---- PostEx
  const u = new URL(req.url, 'http://x'), raw = await body(req), tok = req.headers.token;
  if (u.pathname === '/_log') return json(res, 200, log.postex);
  if (u.pathname === '/_set') { const b = JSON.parse(raw); state.set(b.tn, b.status); return json(res, 200, {}); }
  if (!tok) return json(res, 400, { status: 400, error: 'Bad Request', message: "Missing request header 'token' for method parameter of type String" });
  if (!['ptok', 'ptok-vendor'].includes(tok)) return json(res, 401, { statusCode: '401', statusMessage: 'Invalid token' });
  const path = u.pathname.replace('/services/integration/api/order', '');
  if (path === '/v2/get-operational-city') return json(res, 200, { statusCode: '200', dist: ['Lahore', 'Karachi'] });
  if (path === '/v3/create-order' && req.method === 'POST') {
    const b = JSON.parse(raw); log.postex.push({ token: tok, ...b });
    for (const f of ['cityName', 'customerName', 'customerPhone', 'deliveryAddress', 'invoicePayment', 'orderDetail', 'orderRefNumber', 'orderType', 'pickupAddressCode']) if (b[f] === undefined || b[f] === '') return json(res, 200, { statusCode: '400', statusMessage: 'Missing ' + f });
    const tn = 'PX' + (++n); state.set(tn, 'Unbooked');
    return json(res, 200, { statusCode: '200', statusMessage: 'ORDER HAS BEEN CREATED', dist: { trackingNumber: tn, orderStatus: 'Unbooked' } });
  }
  const m = /^\/v1\/track-order\/(.+)$/.exec(path);
  if (m) { const st = state.get(m[1]); return st ? json(res, 200, { statusCode: '200', statusMessage: 'SUCCESS', dist: { trackingNumber: m[1], transactionStatus: st, transactionStatusHistory: [{ transactionStatusMessage: 'Unbooked' }, { transactionStatusMessage: st }] } }) : json(res, 200, { statusCode: '404', statusMessage: 'Not found' }); }
  json(res, 404, {});
}).listen(4002, '127.0.0.1', () => console.log('mock leopards 4001, mock postex 4002'));
