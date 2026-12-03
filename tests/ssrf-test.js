// With the developer flags OFF, courier URLs that point at this machine or a private network must be refused.
const BASE = 'http://localhost:' + (process.env.TEST_PORT || '3101'); let cookie = '';
async function call(method, url, body) {
  const r = await fetch(BASE + url, { method, headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: body ? JSON.stringify(body) : undefined });
  const sc = r.headers.getSetCookie(); if (sc.length) cookie = sc.map((c) => c.split(';')[0]).join('; ');
  return { status: r.status, j: await r.json().catch(() => ({})) };
}
(async () => {
  await call('POST', '/api/auth/login', { email: 'admin@demo.pk', password: 'admin123', role: 'admin' });
  const id = (await call('GET', '/api/admin/couriers')).j.find((c) => c.code === 'LCS').id;
  const mk = (base) => ({ integration: 'api', secrets: { k: 'abc12345' }, config: { base_url: base, credential_fields: 'k', headers: '{"t":"{{k}}"}', book: { method: 'POST', path: '/b', body: '{}', tracking_path: 'id' }, track: { method: 'GET', path: '/t/{{tracking_no}}', status_path: 's' } } });
  let bad = 0;
  for (const url of ['https://127.0.0.1:4000', 'https://localhost', 'https://10.0.0.5', 'https://192.168.1.1', 'https://169.254.169.254', 'https://[::1]', 'http://example.com']) {
    const saved = await call('PUT', `/api/admin/couriers/${id}/integration`, mk(url));
    const t = saved.status === 200 ? await call('POST', `/api/admin/couriers/${id}/test`, {}) : saved;
    const refused = saved.status === 400 || (t.j && t.j.ok === false && /private|https|find the courier|reach/i.test(t.j.message || t.j.error || ''));
    console.log((refused ? 'REFUSED ' : 'ALLOWED!! ') + url + ' -> ' + (t.j.message || t.j.error)); if (!refused) bad++;
  }
  // the same rule protects photo links in a bulk product import
  const csv = 'sku,name,category,price,description,image_urls\r\nSSRF-1,Link Test,Fashion,100,x,https://127.0.0.1/a.jpg https://localhost/b.jpg https://169.254.169.254/c.jpg https://10.0.0.5/d.jpg\r\n';
  const imp = await call('POST', '/api/admin/products/import', { csv: 'vendor,' + csv.split('\r\n')[0] + '\r\nRaza Traders,' + csv.split('\r\n')[1] + '\r\n' });
  const warns = (imp.j.rows && imp.j.rows[0] && imp.j.rows[0].warnings || []).join(' | ');
  const blocked = (warns.match(/private network/g) || []).length === 4; console.log((blocked ? 'REFUSED ' : 'ALLOWED!! ') + '4 private photo links -> ' + warns.slice(0, 140)); if (!blocked) bad++;
  console.log(bad ? 'SSRF GUARD FAILED' : 'SSRF guard OK'); process.exit(bad ? 1 : 0);
})();
