// Tests courier money, payout holding, tax and charges, expenses, accounts, reports, P&L and the CMS against a fresh test server (port 3100).
const BASE = 'http://localhost:' + (process.env.TEST_PORT || '3100'); let pass = 0, fail = 0; const failures = []; const jar = {};
const ok = (c, name, extra = '') => { if (c) pass++; else { fail++; failures.push(name + (extra ? ' -> ' + extra : '')); } };
const near = (a, b, tol = 0.02) => Math.abs(Number(a) - Number(b)) <= tol;
async function call(k, method, url, body) {
  const r = await fetch(BASE + url, { method, headers: { 'Content-Type': 'application/json', Cookie: jar[k] || '' }, body: body ? JSON.stringify(body) : undefined });
  const sc = r.headers.getSetCookie(); if (sc.length) jar[k] = sc.map((c) => c.split(';')[0]).join('; '); return { status: r.status, j: await r.json().catch(() => ({})) };
}
const login = (k, email, pw) => call(k, 'POST', '/api/auth/login', { email, password: pw, role: k === 'c' ? 'customer' : k === 'admin' ? 'admin' : 'seller' });
async function newOrder(sellerId) {
  const p = (await call('c', 'GET', '/api/products?seller=' + sellerId)).j.items.find((x) => x.stock > 5);
  const r = await call('c', 'POST', '/api/orders', { items: [{ product_id: p.id, qty: 1 }], name: 'Test Buyer', phone: '0300-1112223', address: 'House 5 Street 2', city: 'Lahore' });
  if (!r.j.order_ids) throw new Error('order failed ' + JSON.stringify(r.j)); return r.j.order_ids[0];
}
const today = new Date().toISOString().slice(0, 10), monthAgo = new Date(Date.now() - 40 * 864e5).toISOString().slice(0, 10);
(async () => {
  await login('c', 'customer@demo.pk', 'customer123'); await login('admin', 'admin@demo.pk', 'admin123'); await login('raza', 'seller@demo.pk', 'seller123');
  const couriers = (await call('admin', 'GET', '/api/admin/courier-money')).j; const tcs = couriers.couriers.find((c) => c.code === 'LCS'), own = couriers.couriers.find((c) => c.code === 'SLF');
  ok(tcs.rate.base === 190 && tcs.rate.tax_pct === 16 && own.rate.own_fleet === true, 'demo courier rates are in place; Self Delivery is own fleet');
  ok(couriers.couriers.some((c) => c.pending_orders > 0) && couriers.settlements.some((s) => s.ref === 'OPENING'), 'older delivered orders were backfilled as settled, recent ones are pending');

  // ---- settings: vendor pays delivery, 16% tax on fees
  let r = await call('admin', 'PUT', '/api/admin/settings', { fee_tax_pct: 16, delivery_charge_bearer: 'vendor', return_charge_bearer: 'vendor' }); ok(r.status === 200, 'finance settings saved');
  r = await call('admin', 'PUT', '/api/admin/settings', { delivery_charge_bearer: 'nobody' }); ok(r.status === 400, 'bad bearer value rejected');
  // ---- a delivered order through LCS: dues, tax, vendor delivery charge
  const o1 = await newOrder(1); await call('raza', 'POST', `/api/seller/orders/${o1}/rts`, { courier_id: tcs.id }); await call('raza', 'POST', `/api/seller/orders/${o1}/handover`, {});
  r = await call('admin', 'POST', `/api/admin/orders/${o1}/status`, { status: 'delivered' }); ok(r.status === 200, 'order delivered');
  const detail = (await call('raza', 'GET', `/api/seller/orders/${o1}`)).j; const types = detail.transactions.map((t) => t.type).sort().join(',');
  ok(types.includes('fee_tax') && types.includes('delivery_charge') && types.includes('sale'), 'ledger has tax on fees and the delivery charge', types);
  const ft = detail.transactions.find((t) => t.type === 'fee_tax'), comm = detail.transactions.find((t) => t.type === 'commission'), pf = detail.transactions.find((t) => t.type === 'payment_fee');
  ok(near(ft.amount, (comm.amount + pf.amount) * 0.16, 0.03), 'tax is 16% of commission + payment fee', `${ft.amount} vs ${(comm.amount + pf.amount) * 0.16}`);
  const dues = (await call('admin', 'GET', `/api/admin/courier-money/${tcs.id}/dues`)).j; const due = dues.find((d) => d.order_id === o1);
  ok(due && due.kind === 'cod' && due.estimated === 1 && near(due.charges, due.freight + due.fuel + due.cod_fee + due.tax), 'courier due created with estimated charges', JSON.stringify(due));
  const dc = detail.transactions.find((t) => t.type === 'delivery_charge'); ok(near(dc.amount, -due.charges), 'vendor billed the courier charge', `${dc.amount} vs ${-due.charges}`);

  // ---- payout is held until the courier pays
  r = await call('admin', 'POST', '/api/admin/payouts/generate', { kind: 'payout', seller_id: 1 });
  const entries = (await call('raza', 'GET', '/api/seller/finance?status=transactions')).j.transactions.filter((t) => t.order_id === o1);
  ok(entries.every((t) => t.payout_id === null), 'payout skips the order while the courier has not paid', JSON.stringify(entries.map((t) => t.payout_id)));
  const bal = (await call('admin', 'GET', '/api/admin/reports/vendor_balances')).j.rows.find((x) => x.vendor === 'Raza Traders'); ok(bal.held > 0 && near(bal.ready, bal.payable - bal.held), 'vendor balance report shows held money', JSON.stringify(bal));
  // ---- record the courier's payment, with an actual charge that differs from the estimate
  const actual = due.charges + 25;
  r = await call('admin', 'POST', `/api/admin/courier-money/${tcs.id}/settle`, { received_on: today, ref: 'TT-9001', amount_received: due.cod_amount - actual - 10, lines: [{ due_id: due.id, charges: actual }] });
  ok(r.status === 200 && near(r.j.expected_net, due.cod_amount - actual) && near(r.j.difference, -10), 'settlement computes expected net and the shortfall', JSON.stringify(r.j));
  const after = (await call('raza', 'GET', `/api/seller/orders/${o1}`)).j.transactions.filter((t) => t.type === 'delivery_charge'); ok(after.length === 2 && near(after[1].amount, -25), 'actual charge difference billed to the vendor', JSON.stringify(after.map((t) => t.amount)));
  r = await call('admin', 'POST', `/api/admin/courier-money/${tcs.id}/settle`, { received_on: today, amount_received: 1, lines: [{ due_id: due.id }] }); ok(r.status === 400, 'a settled order cannot be settled twice');
  r = await call('admin', 'POST', '/api/admin/payouts/generate', { kind: 'payout', seller_id: 1 }); ok(r.j.created === 1, 'payout is created once the courier has paid');
  const doc = (await call('admin', 'GET', '/api/admin/payouts?x=1')).status; // route may not exist; ignore
  const payouts = (await call('admin', 'GET', '/api/admin/finance')).j.payouts; const pay = payouts.find((p) => p.status === 'pending' && p.shop_name === 'Raza Traders');
  const sdoc = (await call('admin', 'GET', `/api/admin/settlements/${pay.id}`)).j; const line = sdoc.lines.find((l) => l.order_id === o1); ok(line && line.tax < 0 && line.charges < 0, 'payout statement lines show tax and delivery charges', JSON.stringify(line));
  // ---- failed delivery: return charge
  const o2 = await newOrder(1); await call('raza', 'POST', `/api/seller/orders/${o2}/rts`, { courier_id: tcs.id }); await call('raza', 'POST', `/api/seller/orders/${o2}/handover`, {});
  await call('admin', 'POST', `/api/admin/orders/${o2}/status`, { status: 'failed_delivery' }); const d2 = (await call('admin', 'GET', `/api/admin/courier-money/${tcs.id}/dues`)).j.find((d) => d.order_id === o2);
  ok(d2 && d2.kind === 'return' && d2.return_charge > 0 && d2.cod_amount === 0, 'failed delivery creates a return charge due with no cash', JSON.stringify(d2));
  ok((await call('raza', 'GET', `/api/seller/orders/${o2}`)).j.transactions.some((t) => t.type === 'return_charge'), 'return charge billed to the vendor');
  // ---- own-fleet courier creates no courier dues
  const o3 = await newOrder(1); await call('raza', 'POST', `/api/seller/orders/${o3}/rts`, { courier_id: own.id }); await call('raza', 'POST', `/api/seller/orders/${o3}/handover`, {}); await call('admin', 'POST', `/api/admin/orders/${o3}/status`, { status: 'delivered' });
  ok(!(await call('admin', 'GET', `/api/admin/courier-money/${own.id}/dues`)).j.some((d) => d.order_id === o3), 'own delivery team: no courier money to collect');
  r = await call('admin', 'PUT', `/api/admin/couriers/${tcs.id}/rates`, { base: 200, free_kg: 1, per_kg: 50, fuel_pct: 10, cod_fee_pct: 2, tax_pct: 16, return_pct: 50 }); ok(r.status === 200 && r.j.base === 200, 'courier rates can be edited');
  r = await call('admin', 'PUT', `/api/admin/couriers/${tcs.id}/rates`, { base: -5 }); ok(r.status === 400, 'negative rate rejected');

  // ---- accounts and cash book
  let acc = (await call('admin', 'GET', '/api/admin/accounts')).j; const bank = acc.accounts.find((a) => a.name === 'Main bank account'); const bankBefore = bank.balance;
  ok(acc.overview && typeof acc.overview.net_position === 'number', 'accounts overview has the net position');
  r = await call('admin', 'POST', '/api/admin/accounts', { name: 'Petty cash', type: 'cash', opening_balance: 5000 }); ok(r.status === 200, 'account created'); const petty = r.j.id;
  r = await call('admin', 'POST', '/api/admin/accounts/entry', { type: 'transfer', account_id: bank.id, to_account_id: petty, amount: 1000, date: today, memo: 'Float' }); ok(r.status === 200, 'transfer between accounts');
  acc = (await call('admin', 'GET', '/api/admin/accounts')).j; ok(near(acc.accounts.find((a) => a.id === petty).balance, 6000) && near(acc.accounts.find((a) => a.id === bank.id).balance, bankBefore - 1000), 'transfer moved the money');
  r = await call('admin', 'POST', `/api/admin/payouts/${pay.id}/pay`, { reference: 'IBFT-1', account_id: bank.id }); ok(r.status === 200, 'payout paid from the bank account');
  acc = (await call('admin', 'GET', '/api/admin/accounts')).j; ok(near(acc.accounts.find((a) => a.id === bank.id).balance, bankBefore - 1000 - pay.amount), 'paying a payout reduced the bank balance', `${acc.accounts.find((a) => a.id === bank.id).balance} vs ${bankBefore - 1000 - pay.amount}`);

  // ---- expenses
  const cats = (await call('admin', 'GET', '/api/admin/expenses')).j.categories; const rent = cats.find((c) => c.name === 'Office rent'), staff = cats.find((c) => c.name === 'Salaries & wages');
  r = await call('admin', 'POST', '/api/admin/expenses', { date: today, category_id: rent.id, payee: 'Landlord', description: 'November rent', amount: 50000, tax_amount: 0, status: 'paid', account_id: bank.id, method: 'bank' }); ok(r.status === 200, 'paid expense created'); const e1 = r.j.id;
  acc = (await call('admin', 'GET', '/api/admin/accounts')).j; ok(near(acc.accounts.find((a) => a.id === bank.id).balance, bankBefore - 1000 - pay.amount - 50000), 'a paid expense reduced the bank balance');
  r = await call('admin', 'POST', '/api/admin/expenses', { date: today, category_id: staff.id, payee: 'Staff', description: 'Salaries', amount: 120000, tax_amount: 0, status: 'unpaid', due_date: today }); const e2 = r.j.id;
  r = await call('admin', 'POST', '/api/admin/expenses', { date: today, category_id: rent.id, amount: -5 }); ok(r.status === 400, 'negative expense rejected');
  ok(near((await call('admin', 'GET', '/api/admin/accounts')).j.overview.bills_payable, 120000), 'unpaid bill counts as a payable');
  r = await call('admin', 'POST', `/api/admin/expenses/${e2}/pay`, { account_id: bank.id }); ok(r.status === 200, 'unpaid bill paid'); r = await call('admin', 'POST', `/api/admin/expenses/${e2}/pay`, { account_id: bank.id }); ok(r.status === 400, 'a bill cannot be paid twice');
  r = await call('admin', 'POST', '/api/admin/expenses', { date: monthAgo, category_id: rent.id, payee: 'Landlord', description: 'Monthly rent', amount: 1000, status: 'paid', recurring: 'monthly' }); ok(r.status === 200, 'recurring expense created');
  // ---- reports
  const rl = (await call('admin', 'GET', '/api/admin/reports')).j; ok(rl.reports.length >= 18, 'admin has a full report list', String(rl.reports.length));
  const bad = []; for (const rep of rl.reports) { const x = await call('admin', 'GET', `/api/admin/reports/${rep.key}?from=${monthAgo}&to=${today}`); if (x.status !== 200 || !Array.isArray(x.j.rows) || !Array.isArray(x.j.columns)) bad.push(rep.key + ':' + x.status + ':' + (x.j.error || '')); }
  ok(bad.length === 0, 'every admin report runs', bad.join(', '));
  const sv = (await call('admin', 'GET', `/api/admin/reports/sales_by_vendor?from=${monthAgo}&to=${today}`)).j; ok(sv.rows.length >= 2 && sv.totals.orders > 0, 'sales by vendor has rows and totals');
  const rep1 = (await call('admin', 'GET', `/api/admin/reports/sales_daily?from=${monthAgo}&to=${today}&seller=1`)).j, rep2 = (await call('raza', 'GET', `/api/seller/reports/sales_daily?from=${monthAgo}&to=${today}`)).j;
  ok(JSON.stringify(rep1.rows) === JSON.stringify(rep2.rows), 'vendor report equals the admin report filtered to that vendor');
  ok((await call('raza', 'GET', '/api/seller/reports/sales_by_vendor')).status === 404 && (await call('raza', 'GET', '/api/seller/reports/expenses_list')).status === 404 && (await call('raza', 'GET', '/api/seller/reports/cash_book')).status === 404, 'vendors cannot run admin-only reports');
  ok((await call('raza', 'GET', '/api/admin/reports')).status === 401, 'vendors cannot open the admin report list');
  ok(!(await call('raza', 'GET', '/api/seller/reports')).j.reports.some((x) => ['expenses_list', 'courier_cod', 'tax_summary', 'cash_book'].includes(x.key)), 'vendor report list hides admin-only reports');
  const bad2 = (await call('admin', 'GET', '/api/admin/reports/sales_daily?from=2026-01-01%27%3B--&to=x')).status; ok(bad2 === 200 || bad2 === 400, 'odd date input does not break the query');
  const er = (await call('admin', 'GET', `/api/admin/reports/expenses_by_category?from=${monthAgo}&to=${today}`)).j; ok(er.rows.some((x) => x.category === 'Office rent') && near(er.rows.find((x) => x.category === 'Salaries & wages').total, 120000), 'expense report groups by category');
  // ---- P&L
  const pl = (await call('admin', 'GET', `/api/admin/pnl?from=${monthAgo}&to=${today}`)).j; const s = pl.summary;
  ok(pl.months.length >= 2 && s.income > 0 && s.courier > 0 && s.expenses >= 171000, 'P&L has income, courier costs and expenses', JSON.stringify(s));
  ok(near(s.net_profit, s.income - s.courier - s.expenses), 'net profit = income - courier costs - expenses');
  const pr = (label) => pl.rows.find((x) => x.label === label); const sumMonths = (row) => row.months.reduce((a, b) => a + b, 0);
  ok(near(sumMonths(pr('Commission earned')), pr('Commission earned').total, 0.05) && near(sumMonths(pr('Net profit')), pr('Net profit').total, 0.05), 'monthly columns add up to the period total');
  ok(near(pr('Commission earned').total, (await call('admin', 'GET', `/api/admin/reports/sales_by_vendor?from=${monthAgo}&to=${today}`)).j.totals.commission, 0.05), 'P&L commission matches the commission report');
  const tax = (await call('admin', 'GET', `/api/admin/reports/tax_summary?from=${monthAgo}&to=${today}`)).j.rows; ok(tax[0].tax > 0 && near(tax[3].tax, tax[0].tax + tax[1].tax + tax[2].tax), 'tax summary: collected minus paid', JSON.stringify(tax.map((t) => t.tax)));

  // ---- CMS
  let site = (await call('x', 'GET', '/api/site')).j; ok(site.footer_pages.length >= 5 && site.home_sections.flash === 1, 'default pages and sections are in /api/site');
  ok((await call('x', 'GET', '/api/home')).j.banners.length === 3, 'default banners are live');
  r = await call('admin', 'POST', '/api/admin/cms/banners', { title: 'Eid sale', subtitle: 'Up to 50% off', button_text: 'Shop now', link: '#/browse?deals=1', theme: 'pink' }); ok(r.status === 200, 'banner created'); const b1 = r.j.id;
  ok((await call('x', 'GET', '/api/home')).j.banners.length === 4, 'new banner is live on the storefront');
  r = await call('admin', 'POST', '/api/admin/cms/banners', { title: 'Bad', link: 'javascript:alert(1)' }); ok(r.status === 400, 'javascript: links are refused', r.j.error);
  r = await call('admin', 'POST', `/api/admin/cms/banners/${b1}/move`, { dir: 'up' }); ok((await call('x', 'GET', '/api/home')).j.banners[2].title === 'Eid sale', 'banner moved up');
  r = await call('admin', 'POST', `/api/admin/cms/banners/${b1}/toggle`, {}); ok((await call('x', 'GET', '/api/home')).j.banners.length === 3, 'a switched-off banner disappears');
  r = await call('admin', 'PUT', `/api/admin/cms/banners/${b1}`, { title: 'Eid sale', link: '#/', starts_on: '2999-01-01', ends_on: '2999-02-01' }); await call('admin', 'POST', `/api/admin/cms/banners/${b1}/toggle`, {}); ok((await call('x', 'GET', '/api/home')).j.banners.length === 3, 'a banner outside its dates is hidden');
  r = await call('admin', 'POST', '/api/admin/cms/pages', { slug: 'about', title: 'Dup', body: 'x' }); ok(r.status === 400, 'duplicate page address refused');
  r = await call('admin', 'POST', '/api/admin/cms/pages', { slug: 'Bad Slug', title: 'x', body: 'x' }); ok(r.status === 400, 'invalid page address refused');
  r = await call('admin', 'POST', '/api/admin/cms/pages', { slug: 'eid-offers', title: 'Eid offers', body: '# Eid\n\n**Big** savings', published: true, in_footer: true }); ok(r.status === 200, 'page created');
  ok((await call('x', 'GET', '/api/pages/eid-offers')).j.title === 'Eid offers', 'public page readable'); ok((await call('x', 'GET', '/api/site')).j.footer_pages.some((p) => p.slug === 'eid-offers'), 'footer lists the new page');
  await call('admin', 'PUT', `/api/admin/cms/pages/${r.j.id}`, { slug: 'eid-offers', title: 'Eid offers', body: 'x', published: false, in_footer: true }); ok((await call('x', 'GET', '/api/pages/eid-offers')).status === 404, 'unpublished page is hidden');
  r = await call('admin', 'PUT', '/api/admin/cms/content', { announcement: 'Free delivery this week!', contact_phone: '0300-0000000', logo_emoji: '🛒', home_sections: { flash: 0, categories: 1, trending: 1, best: 1, top_rated: 1, shops: 1, picks: 1, fresh: 1 } }); ok(r.status === 200, 'content saved');
  site = (await call('x', 'GET', '/api/site')).j; ok(site.announcement.text === 'Free delivery this week!' && site.contact.phone === '0300-0000000' && site.home_sections.flash === 0 && site.logo_emoji === '🛒', 'storefront sees the saved content');
  ok((await call('raza', 'PUT', '/api/admin/cms/content', { announcement: 'hack' })).status === 401, 'vendors cannot edit storefront content');
  // ---- admin adds and edits a product for a vendor
  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  const up = await call('admin', 'POST', '/api/admin/upload', { data: png }); ok(/^\/uploads\//.test(up.j.url), 'admin can upload an image');
  r = await call('admin', 'POST', '/api/admin/products', { seller_id: 1, name: 'Admin Added Mug', sku: 'ADM-1', category_id: 3, price: 800, stock: 25, description: 'Ceramic mug', images: [up.j.url] }); ok(r.status === 200, 'admin adds a product for a vendor', JSON.stringify(r.j)); const pid = r.j.id;
  ok((await call('x', 'GET', '/api/products/' + pid)).status === 200, 'the new product is live on the storefront');
  r = await call('admin', 'PUT', `/api/admin/products/${pid}`, { name: 'Admin Added Mug XL', sku: 'ADM-1', category_id: 3, price: 900, description: 'Bigger mug', images: [up.j.url], status: 'inactive' }); ok(r.status === 200, 'admin edits a product');
  ok((await call('x', 'GET', '/api/products/' + pid)).status === 404, 'an inactive product leaves the storefront');
  r = await call('admin', 'POST', `/api/admin/products/${pid}/stock`, { mode: 'change', qty: -5, reason: 'Count' }); ok(r.j.stock === 20, 'admin adjusts stock');
  console.log(`\nPASSED ${pass}, FAILED ${fail}`); failures.forEach((f) => console.log('  FAIL:', f)); process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('TEST CRASHED', e); process.exit(2); });
