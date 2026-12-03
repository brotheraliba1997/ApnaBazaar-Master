// Seller Centre: bulk product upload, exports and a backup of the whole shop.
route('/bulk', async () => {
  const cats = (await api('/api/site')).categories;
  return head('Import, export & backup', 'Move many products or orders in and out of your shop with Excel files, and keep a backup of your shop.') +
    importCard(S, false) +
    `<div class="grid g2"><div class="card"><h2>Export my products (to edit in Excel)</h2><p class="muted">Download your catalogue, change prices, stock or text in Excel, then upload the file above. Only the cells you change are updated.</p>
      <form data-form="exportProducts" data-prefix="${S}">${select('status', 'Which products', PRODUCT_STATUSES, '')}${select('category', 'Category', [['', 'All categories'], ...cats.map((c) => [c.id, c.name])], '')}<div class="btns"><button class="btn">Download products (CSV)</button><a class="btn ghost" href="${S}/product-sample">Sample file</a></div></form></div>
    <div class="card"><h2>Export my orders</h2><p class="muted">Orders with customer, address, courier and tracking. Choose one row per order, or one row per item.</p>
      <form data-form="exportOrders" data-prefix="${S}"><div class="row">${field('from', 'From', '', 'type="date"')}${field('to', 'To', '', 'type="date"')}</div>${select('status', 'Status', ORDER_STATUSES, '')}${select('layout', 'Layout', [['orders', 'One row per order'], ['items', 'One row per item sold']], 'orders')}<button class="btn">Download orders (CSV)</button></form></div></div>
    <div class="card"><h2>Backup my Seller Centre</h2><p class="muted">One ZIP file with your products (in the upload format, so you can restore them), all orders and order items, earnings, payouts, returns, reviews, vouchers, stock history, shop details and optionally your product photos. Keep it somewhere safe: it contains your customers' details and your bank details.</p>
      <form data-form="makeBackup"><label><input type="checkbox" name="photos" checked> Include my product photos (makes the file bigger)</label><button class="btn">Download my backup (ZIP)</button></form></div>
    <div class="card"><h2>How to fill the product file</h2><p class="muted">Keep the first row (the column names) exactly as it is. Lines starting with # are notes and are ignored. Columns you do not need can be deleted. Categories: ${cats.map((c) => esc(c.name)).join(', ')}.</p>${guideTable(false)}</div>`;
});
