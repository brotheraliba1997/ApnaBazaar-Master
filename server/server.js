// HTTP server: serves the three web apps and the JSON API. Zero npm dependencies.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { q1, dataDir } = require('./db');
const { routes } = require('./api');
const { HttpError } = require('./core');

if (!q1('SELECT 1 FROM users LIMIT 1')) { require('./seed')(); console.log('New database created.'); }

// Finance start-up: defaults, a one-time catch-up of courier money for older orders, and monthly repeating expenses.
const Fin = require('./finance');
Fin.ensureDefaults(); Fin.backfill(); Fin.runRecurring();
setInterval(() => { try { Fin.runRecurring(); } catch (e) { console.error('Recurring expenses failed:', e.message); } }, 6 * 3600e3).unref();

const PORT = Number(process.env.PORT) || 3000;
const publicDir = path.join(__dirname, '..', 'public');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };

const zlib = require('node:zlib');
const wantsGzip = (res) => /\bgzip\b/.test(res.req.headers['accept-encoding'] || '');
const SECURITY = { 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'SAMEORIGIN', 'Referrer-Policy': 'same-origin' };
const send = (res, status, obj) => {
  const body = Buffer.from(JSON.stringify(obj)), headers = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...SECURITY };
  if (body.length > 1024 && wantsGzip(res)) { headers['Content-Encoding'] = 'gzip'; headers.Vary = 'Accept-Encoding'; res.writeHead(status, headers); return res.end(zlib.gzipSync(body)); }
  res.writeHead(status, headers); res.end(body);
};
const readBody = (req) => new Promise((resolve, reject) => {
  let size = 0; const chunks = [];
  req.on('data', (c) => { size += c.length; if (size > 14e6) { reject(new HttpError(413, 'Request is too large')); req.destroy(); } else chunks.push(c); });
  req.on('end', () => { if (!chunks.length) return resolve({}); try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch { reject(new HttpError(400, 'Invalid JSON')); } });
  req.on('error', reject);
});

// Static files: revalidated with ETag (a 304 costs nothing), gzip for text files, forever-cache for uploaded photos (their names are unique).
const gzCache = new Map();
function serveFile(res, base, rel, opts = {}) {
  const file = path.normalize(path.join(base, rel));
  let st = null; try { st = fs.statSync(file); } catch { /* missing */ }
  if (!st || !file.startsWith(base + path.sep) || !st.isFile()) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Not found'); }
  const ext = path.extname(file).toLowerCase(), tag = `W/"${st.size}-${Math.floor(st.mtimeMs)}"`;
  const headers = { 'Content-Type': MIME[ext] || 'application/octet-stream', ETag: tag, ...SECURITY,
    'Cache-Control': opts.immutable ? 'public, max-age=31536000, immutable' : opts.private ? 'private, no-store' : 'no-cache' };
  if (!opts.private && res.req.headers['if-none-match'] === tag) { res.writeHead(304, headers); return res.end(); }
  if (['.html', '.js', '.css', '.svg'].includes(ext) && wantsGzip(res)) {
    let c = gzCache.get(file); if (!c || c.tag !== tag) { c = { tag, gz: zlib.gzipSync(fs.readFileSync(file)) }; gzCache.set(file, c); }
    headers['Content-Encoding'] = 'gzip'; headers.Vary = 'Accept-Encoding'; res.writeHead(200, headers); return res.end(c.gz);
  }
  res.writeHead(200, headers); fs.createReadStream(file).pipe(res);
}

async function handleApi(req, res, url) {
  const cookies = Object.fromEntries((req.headers.cookie || '').split(';').map((c) => c.trim().split('=')).filter((c) => c[0]));
  const outCookies = [];
  for (const r of routes) {
    if (r.method !== req.method) continue;
    const m = r.re.exec(url.pathname);
    if (!m) continue;
    const https = req.headers['x-forwarded-proto'] === 'https';       // set by the hosting proxy when the site is served over HTTPS
    const ctx = { params: Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])])), query: Object.fromEntries(url.searchParams), cookies,
      headers: req.headers, ip: String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim(),
      setCookie: (n, v, age = 30 * 86400) => outCookies.push(`${n}=${v}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${age}${https ? '; Secure' : ''}`) };
    if (r.role) {
      const token = cookies['sid_' + r.role];
      ctx.user = token && q1('SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=? AND u.role=? AND s.created_at > ?', token, r.role, new Date(Date.now() - 30 * 864e5).toISOString());
      if (!ctx.user) throw new HttpError(401, 'Please log in');
      if (r.role === 'seller') ctx.seller = q1('SELECT * FROM sellers WHERE user_id=?', ctx.user.id);
    }
    ctx.body = req.method === 'GET' ? {} : await readBody(req);
    if (req.method !== 'GET' && !(req.headers['content-type'] || '').includes('application/json')) throw new HttpError(415, 'JSON required');
    const result = await r.handler(ctx);
    if (outCookies.length) res.setHeader('Set-Cookie', outCookies);
    if (result && result.__download) {            // a generated file (CSV export, backup ZIP) handed to the browser as a download
      const d = result.__download, name = String(d.name).replace(/[^A-Za-z0-9._-]+/g, '_');
      res.writeHead(200, { 'Content-Type': d.type, 'Content-Disposition': `attachment; filename="${name}"`, 'Cache-Control': 'no-store', ...SECURITY });
      return res.end(d.body);
    }
    if (result && result.__file) return serveFile(res, path.dirname(result.__file), path.basename(result.__file), { private: true }); // protected documents
    return send(res, 200, result === undefined ? { ok: true } : result);
  }
  throw new HttpError(404, 'Not found');
}

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  try {
    if (url.pathname.startsWith('/api/')) return await handleApi(req, res, url);
    if (url.pathname === '/favicon.ico') { res.writeHead(204); return res.end(); }  // the pages carry their own inline icon
    if (url.pathname.startsWith('/uploads/')) return serveFile(res, path.join(dataDir, 'uploads'), url.pathname.slice(9), { immutable: true });
    let rel = decodeURIComponent(url.pathname);
    if (rel === '/') rel = '/index.html';
    else if (rel === '/seller' || rel === '/seller/') rel = '/seller.html';
    else if (rel === '/admin' || rel === '/admin/') rel = '/admin.html';
    serveFile(res, publicDir, rel);
  } catch (e) {
    if (e instanceof HttpError) return send(res, e.status, { error: e.message });
    console.error(e);
    send(res, 500, { error: 'Something went wrong on the server' });
  }
}).listen(PORT, () => {
  console.log(`\n  Marketplace is running:\n    Storefront     http://localhost:${PORT}/\n    Seller Centre  http://localhost:${PORT}/seller\n    Admin Panel    http://localhost:${PORT}/admin\n\n  Data folder: ${dataDir}\n`);
});
// Courier tracking: every few minutes (MP_COURIER_SYNC_MIN, 0 turns it off) ask the couriers where open parcels are.
const syncMinutes = Number(process.env.MP_COURIER_SYNC_MIN ?? 5);
if (syncMinutes > 0) setInterval(() => require('./couriers').syncAll().catch((e) => console.error('Courier sync failed:', e.message)), syncMinutes * 60e3).unref();
for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => { try { require('./db').db.close(); } catch { /* already closed */ } process.exit(0); });
