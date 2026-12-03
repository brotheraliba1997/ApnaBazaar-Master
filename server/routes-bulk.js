// Routes for exports, bulk product import and the seller backup. Registered from api.js.
// Download routes are plain GET links (the browser sends its login cookie), so a download is just a link click.
const Bulk = require('./bulk');
const { q1 } = require('./db');

const csv = (name, text) => ({ __download: { name, type: 'text/csv; charset=utf-8', body: text } });
const today = () => new Date().toISOString().slice(0, 10);
const originOf = (h) => `${h['x-forwarded-proto'] === 'https' ? 'https' : 'http'}://${h.host}`;

module.exports = function register({ R, Rank }) {
  /* ---------- admin ---------- */
  R('GET', '/api/admin/export/orders', 'admin', ({ query }) => csv(`orders_${query.layout === 'items' ? 'items_' : ''}${today()}.csv`, Bulk.ordersCsv({ ...query, admin: true })));
  R('GET', '/api/admin/export/sellers', 'admin', ({ query }) => csv(`sellers_${today()}.csv`, Bulk.sellersCsv(query.sensitive === '1')));
  R('GET', '/api/admin/export/customers', 'admin', () => csv(`customers_${today()}.csv`, Bulk.customersCsv()));
  R('GET', '/api/admin/export/products', 'admin', ({ query, headers }) => csv(`products_for_editing_${today()}.csv`, Bulk.productsCsv({ admin: true, sellerId: Number(query.seller) || null, category: query.category, status: query.status, origin: originOf(headers) })));
  R('GET', '/api/admin/product-sample', 'admin', () => csv('product_upload_sample.csv', Bulk.sampleCsv(true)));
  R('POST', '/api/admin/products/import', 'admin', async ({ body }) => { const r = await Bulk.importProducts(body.csv, { admin: true }, !!body.dry_run); if (!body.dry_run) Rank.invalidate(); return r; });

  /* ---------- seller: own data only ---------- */
  R('GET', '/api/seller/export/orders', 'seller', ({ query, seller }) => csv(`my_orders_${query.layout === 'items' ? 'items_' : ''}${today()}.csv`, Bulk.ordersCsv({ ...query, sellerId: seller.id, seller: undefined })));
  R('GET', '/api/seller/export/products', 'seller', ({ query, seller, headers }) => csv(`my_products_for_editing_${today()}.csv`, Bulk.productsCsv({ sellerId: seller.id, category: query.category, status: query.status, origin: originOf(headers) })));
  R('GET', '/api/seller/product-sample', 'seller', () => csv('product_upload_sample.csv', Bulk.sampleCsv(false)));
  R('POST', '/api/seller/products/import', 'seller', async ({ body, seller }) => { const r = await Bulk.importProducts(body.csv, { sellerId: seller.id }, !!body.dry_run); if (!body.dry_run) Rank.invalidate(); return r; });
  R('GET', '/api/seller/backup', 'seller', ({ query, seller, headers }) => {
    const fresh = q1('SELECT * FROM sellers WHERE id=?', seller.id), r = Bulk.sellerBackup(fresh, { photos: query.photos !== '0', origin: originOf(headers) });
    return { __download: { name: `${fresh.shop_name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'shop'}-backup-${today()}.zip`, type: 'application/zip', body: r.buffer } };
  });
};
