// Shared by the Seller Centre and the Admin panel: the product file upload (check first, then import) and small download helpers.
const ORDER_STATUSES = [['', 'All statuses'], ['pending', 'Pending'], ['ready_to_ship', 'Ready to ship'], ['shipped', 'Shipped'], ['delivered', 'Delivered'], ['failed_delivery', 'Failed delivery'], ['cancelled', 'Cancelled'], ['returned', 'Returned']];
const PRODUCT_STATUSES = [['', 'All products'], ['active', 'Live'], ['inactive', 'Hidden'], ['pending', 'Waiting for review'], ['rejected', 'Rejected']];
// A download is just a link to a server route; the browser sends the login cookie and saves the file.
const downloadUrl = (url) => { const a = document.createElement('a'); a.href = url; a.rel = 'noopener'; document.body.appendChild(a); a.click(); a.remove(); };
const columnGuide = (admin) => [...(admin ? [['vendor', 'Yes', 'The exact shop name of the vendor who owns the product', 'Sana Lifestyle']] : []),
  ['sku', 'Yes', 'Your own product code. A new code creates a product; an existing code updates that product.', 'KURTA-001'], ['name', 'New products', 'Product name', 'Men Cotton Kurta White'],
  ['category', 'New products', 'The exact category name', 'Fashion'], ['brand', 'No', 'Brand, or leave empty', 'Sana'], ['price', 'New products', 'Price in Rs.', '2800'],
  ['sale_price', 'No', 'Discounted price, lower than price. Write 0 to remove an existing sale price.', '2299'], ['stock', 'No', 'Units in stock. For an existing product this sets the exact quantity.', '40'],
  ['description', 'New products', 'What the product is', 'Soft 100% cotton kurta, regular fit'], ['highlights', 'No', 'Key points, separated by |', '100% cotton | Machine washable'], ['warranty', 'No', 'Warranty text', '6 months seller warranty'],
  ['box_contents', 'No', "What's in the box", '1 x Kurta'], ['dimensions', 'No', 'Package size L x W x H in cm', '30 x 25 x 5'], ['weight_kg', 'No', 'Package weight in kg', '0.4'], ['low_stock_at', 'No', 'Warn when stock falls to this number', '5'],
  ['image_urls', 'No', 'Photo links (https), separated by |. The first is the cover photo. A product with no photo is saved hidden until you add one.', 'https://mysite.com/front.jpg | https://mysite.com/back.jpg'],
  ['status', 'No', admin ? 'active, inactive, pending or rejected' : 'active or inactive (changing it on existing products only)', 'active']];
const guideTable = (admin) => table([['Column', (r) => `<b>${r[0]}</b>`], ['Required', (r) => (r[1] === 'Yes' ? '<span class="badge bad">Always</span>' : r[1] === 'No' ? 'Optional' : 'New products')], ['What to write', (r) => esc(r[2])], ['Example', (r) => `<small>${esc(r[3])}</small>`]], columnGuide(admin));

// The upload card. `prefix` is /api/seller or /api/admin.
function importCard(prefix, admin) {
  return `<div class="card"><h2>Upload or update products from a file</h2>
    <ol class="steps-note"><li><a href="${prefix}/product-sample">Download the sample file</a>, or export your existing products below to change them.</li><li>Open it in Excel, add or change products, and save it as <b>CSV UTF-8</b>.</li><li>Choose the file here and press <b>Check file</b>. Nothing is changed until you press Import.</li></ol>
    <label>Your CSV file<input type="file" id="bulkfile" accept=".csv,text/csv,text/plain"></label><button class="btn" data-act="bulkCheck" data-prefix="${prefix}">Check file</button><div id="bulkout"></div></div>`;
}
const ACTION_BADGE = { create: ['ok', 'New product'], update: ['info', 'Update'], skip: ['mute', 'No change'], error: ['bad', 'Problem'], created: ['ok', 'Created'], updated: ['info', 'Updated'], failed: ['bad', 'Not imported'], unchanged: ['mute', 'No change'] };
const bulkRows = (rows) => table([['Row', (r) => r.line], ['SKU', (r) => `<b>${esc(r.sku)}</b>${r.name ? `<br><small>${esc(r.name)}</small>` : ''}`], ['What happens', (r) => `<span class="badge ${(ACTION_BADGE[r.result || r.action] || ['mute'])[0]}">${(ACTION_BADGE[r.result || r.action] || [0, r.action])[1]}</span>`],
  ['Details', (r) => [...r.problems.map((p) => `<div class="neg">✗ ${esc(p)}</div>`), ...r.warnings.map((w) => `<div style="color:var(--warn)">! ${esc(w)}</div>`), r.changes && r.changes.length && !r.problems.length ? `<small>Sets: ${esc(r.changes.join(', '))}</small>` : ''].join('')]], rows.slice(0, 400), 'No rows.') +
  (rows.length > 400 ? `<p class="muted">Showing the first 400 of ${rows.length} rows.</p>` : '');
actions.bulkCheck = async (d) => {
  const f = $('#bulkfile').files[0]; if (!f) return toast('Choose a CSV file first', true);
  if (f.size > 8e6) return toast('The file is larger than 8 MB. Split it into smaller files.', true);
  const text = await f.text(); if (text.includes('�')) toast('This file may not be saved as UTF-8: some letters could look wrong. Use "CSV UTF-8" in Excel.', true);
  window._bulk = { text, prefix: d.prefix };
  $('#bulkout').innerHTML = '<p class="muted">Checking...</p>';
  const r = await api(d.prefix + '/products/import', { csv: text, dry_run: true }), ok = r.create + r.update;
  $('#bulkout').innerHTML = `<div class="grid g4" style="margin:12px 0">${stat('New products', r.create, '', 'pri')}${stat('Updates', r.update)}${stat('No change', r.skip)}${stat('Rows with problems', r.errors, 'These are skipped', r.errors ? 'bad' : '')}</div>
    ${r.ignored_columns.length ? `<p class="muted">These columns are not recognised and are ignored: ${r.ignored_columns.map(esc).join(', ')}</p>` : ''}
    ${ok ? `<button class="btn" data-act="bulkRun">Import ${ok} product${ok === 1 ? '' : 's'} now</button>` : '<div class="banner bad">Nothing can be imported yet. Fix the problems below and check the file again.</div>'}<br><br>${bulkRows(r.rows)}`;
};
actions.bulkRun = async () => {
  const b = window._bulk; if (!b) return;
  if (!(await ask('Import the products in this file? Rows with problems are skipped. Photo links are downloaded, which can take a minute.', 'Import now'))) return;
  $('#bulkout').innerHTML = '<p class="tip">Importing... please wait. Downloading photos can take a minute.</p>';
  const r = await api(b.prefix + '/products/import', { csv: b.text, dry_run: false });
  $('#bulkout').innerHTML = `<div class="banner" style="background:var(--ok-l);color:var(--ok);border-color:#bfe3cb"><b>Done:</b> ${r.created} created, ${r.updated} updated, ${r.unchanged} unchanged${r.failed ? `, <b>${r.failed} not imported</b>` : ''}. <a href="#/products">Go to products</a></div>${bulkRows(r.rows)}`;
  window._bulk = null; toast(`Import finished: ${r.created} created, ${r.updated} updated`);
};
// Export forms just open the matching download link with the chosen filters.
forms.exportProducts = (v, f) => downloadUrl(f.dataset.prefix + '/export/products' + qs(v));
forms.exportOrders = (v, f) => downloadUrl(f.dataset.prefix + '/export/orders' + qs(v));
forms.exportSellers = (v, f) => downloadUrl(f.dataset.prefix + '/export/sellers' + qs({ sensitive: v.sensitive ? 1 : '' }));
forms.makeBackup = (v) => downloadUrl('/api/seller/backup' + qs({ photos: v.photos ? 1 : 0 }));
