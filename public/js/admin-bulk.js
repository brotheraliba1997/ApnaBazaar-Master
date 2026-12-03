// Admin: bulk product upload for any vendor, and exports of orders, order items, sellers, products and customers.
route('/bulk', async () => {
  const [rep, cats, couriers] = await Promise.all([api(A + '/reports'), api(A + '/categories'), api(A + '/couriers')]), vendors = [['', 'All vendors'], ...rep.vendors.map((v) => [v.id, v.shop_name])];
  return head('Import & export', 'Upload products for any vendor from a file, and download your data as Excel (CSV) files.') +
    importCard(A, true) +
    `<div class="grid g2"><div class="card"><h2>Export products (to edit in Excel)</h2><p class="muted">The file has a vendor column. Change prices, stock or text, then upload it above: only the cells you change are updated.</p>
      <form data-form="exportProducts" data-prefix="${A}">${select('seller', 'Vendor', vendors, '')}${select('category', 'Category', [['', 'All categories'], ...cats.map((c) => [c.id, c.name])], '')}${select('status', 'Which products', PRODUCT_STATUSES, '')}
        <div class="btns"><button class="btn">Download products (CSV)</button><a class="btn ghost" href="${A}/product-sample">Sample file</a></div></form></div>
    <div class="card"><h2>Export orders</h2><p class="muted">Every order with customer, vendor, courier and tracking, or one row per item sold.</p>
      <form data-form="exportOrders" data-prefix="${A}"><div class="row">${field('from', 'From', '', 'type="date"')}${field('to', 'To', '', 'type="date"')}</div><div class="row">${select('status', 'Status', ORDER_STATUSES, '')}${select('seller', 'Vendor', vendors, '')}${select('courier', 'Courier', [['', 'All couriers'], ...couriers.map((c) => [c.id, c.name])], '')}</div>
        ${select('layout', 'Layout', [['orders', 'One row per order'], ['items', 'One row per item sold']], 'orders')}<button class="btn">Download orders (CSV)</button></form></div></div>
    <div class="grid g2"><div class="card"><h2>Export sellers</h2><p class="muted">All vendors with contact details, status, delivery model, commission, products, orders and sales.</p>
      <form data-form="exportSellers" data-prefix="${A}"><label><input type="checkbox" name="sensitive"> Also include CNIC / NTN and bank account details (private: keep the file safe)</label><button class="btn">Download sellers (CSV)</button></form></div>
    <div class="card"><h2>Export customers</h2><p class="muted">Name, email, phone, orders and spending of every customer.</p><a class="btn" href="${A}/export/customers">Download customers (CSV)</a></div></div>
    <div class="card"><h2>How to fill the product file</h2><p class="muted">Keep the first row (the column names) exactly as it is. Lines starting with # are notes and are ignored. Vendor must be the exact shop name.</p>${guideTable(true)}</div>`;
});
