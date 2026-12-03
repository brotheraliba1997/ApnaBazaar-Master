// A tiny fake courier API used only to test the integration engine. Not part of the project.
const http = require('node:http');
const parcels = new Map(); let n = 5000;
http.createServer((req, res) => {
  let raw = ''; req.on('data', (c) => (raw += c));
  req.on('end', () => {
    const send = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
    if (req.headers.token !== 'good-token') return send(401, { error: 'invalid token' });
    const u = new URL(req.url, 'http://x');
    if (req.method === 'POST' && u.pathname === '/api/book') {
      let b = {}; try { b = JSON.parse(raw); } catch { return send(400, { error: 'bad json' }); }
      if (!b.consignee || !b.consignee.city) return send(422, { error: 'city is required' });
      if (b.consignee.city === 'Nowhere') return send(422, { error: 'city not served' });
      const cn = 'MC' + (++n); parcels.set(cn, { status: 'Booked', body: b });
      return send(200, { ok: true, data: { cn, label: 'https://labels.example.com/' + cn + '.pdf' }, echo: b });
    }
    const m = /^\/api\/track\/(.+)$/.exec(u.pathname);
    if (req.method === 'GET' && m) { const p = parcels.get(m[1]); return p ? send(200, { data: { current: { status: p.status } } }) : send(404, { error: 'not found' }); }
    if (req.method === 'POST' && u.pathname === '/api/set') { const b = JSON.parse(raw); parcels.get(b.cn).status = b.status; return send(200, {}); }
    const c = /^\/api\/cancel\/(.+)$/.exec(u.pathname);
    if (req.method === 'POST' && c) { const p = parcels.get(c[1]); if (!p) return send(404, {}); p.status = 'Cancelled'; return send(200, { ok: true }); }
    send(404, { error: 'no route' });
  });
}).listen(4000, '127.0.0.1', () => console.log('mock courier on 4000'));
