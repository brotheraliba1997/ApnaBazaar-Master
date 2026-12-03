// Seller Centre: reports about the vendor's own shop (sales, orders, products, earnings, returns, stock, payouts).
const REPORT_GROUPS_S = ['Sales', 'Vendor money', 'Inventory'];
route('/reports', async () => {
  const d = await api(S + '/reports');
  return head('Reports', 'Reports about your shop. Filter by date, print, or download as a CSV file for Excel.') +
    REPORT_GROUPS_S.map((g) => { const items = d.reports.filter((r) => r.group === g); return items.length ? `<h2 style="margin-top:18px">${g === 'Vendor money' ? 'Money' : g}</h2><div class="repcards">${items.map((r) => `<a class="repcard" href="#/reports/${r.key}"><b>${esc(r.title)}</b><small>${esc(r.desc)}</small></a>`).join('')}</div>` : ''; }).join('');
});
route('/reports/:key', async (p, qy) => {
  const rep = await api(`${S}/reports/${p.key}${qs({ from: qy.from, to: qy.to })}`); window._rep = rep;
  return head(rep.title, esc(rep.desc) + (rep.snapshot ? ' <b>Shows the position right now.</b>' : ` ${day(rep.from)} to ${day(rep.to)}`), '<a class="btn ghost" href="#/reports">All reports</a><button class="btn ghost" onclick="print()">Print</button><button class="btn" data-act="csv">Download CSV</button>') +
    (rep.snapshot ? '' : rangeBar('/reports/' + p.key, qy)) + reportTable(rep);
});
actions.csv = () => { const r = window._rep; downloadCsv(`${r.key}_${r.from}_to_${r.to}`, r.columns, r.rows, r.totals); };
