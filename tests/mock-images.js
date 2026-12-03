// A tiny web server that serves test photos (and some broken ones) for the bulk product import tests. Not part of the product.
const http = require('node:http');
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  if (u.pathname === '/ok.png' || u.pathname === '/second.png') { res.writeHead(200, { 'Content-Type': 'image/png' }); return res.end(PNG); }
  if (u.pathname === '/redir.png') { res.writeHead(302, { Location: '/ok.png' }); return res.end(); }
  if (u.pathname === '/big.png') { const b = Buffer.concat([PNG.subarray(0, 8), Buffer.alloc(4e6)]); res.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': b.length }); return res.end(b); }
  if (u.pathname === '/notimg.png') { res.writeHead(200, { 'Content-Type': 'image/png' }); return res.end('this is not an image'); }
  res.writeHead(404); res.end('missing');
}).listen(4003, '127.0.0.1', () => console.log('mock images on 4003'));
