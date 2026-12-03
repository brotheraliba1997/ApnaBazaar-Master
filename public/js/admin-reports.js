// Admin: report centre, any single report (with CSV export) and the Profit & Loss statement.
const REPORT_GROUPS = ['Sales', 'Vendor money', 'Couriers', 'Inventory', 'Accounts'];

route('/reports', async () => {
  const d = await api(A + '/reports');
  return head('Reports', 'Every report can be filtered by date, printed and downloaded as a CSV file for Excel.', '<a class="btn" href="#/pnl">Profit &amp; loss</a>') +
    REPORT_GROUPS.map((g) => { const items = d.reports.filter((r) => r.group === g); return items.length ? `<h2 style="margin-top:18px">${g}</h2><div class="repcards">${items.map((r) => `<a class="repcard" href="#/reports/${r.key}"><b>${esc(r.title)}</b><small>${esc(r.desc)}</small></a>`).join('')}</div>` : ''; }).join('');
});
route('/reports/:key', async (p, qy) => {
  const [rep, list] = await Promise.all([api(`${A}/reports/${p.key}${qs({ from: qy.from, to: qy.to, seller: qy.seller })}`), api(A + '/reports')]);
  window._rep = rep;
  return head(rep.title, esc(rep.desc) + (rep.snapshot ? ' <b>Shows the position right now, so the dates do not apply.</b>' : ` ${day(rep.from)} to ${day(rep.to)}`),
    `<a class="btn ghost" href="#/reports">All reports</a><button class="btn ghost" onclick="print()">Print</button><button class="btn" data-act="csv">Download CSV</button>`) +
    (rep.snapshot ? '' : rangeBar('/reports/' + p.key, qy, ['sales_daily', 'orders_list', 'earnings', 'payouts', 'sales_by_category', 'top_products', 'returns', 'cancellations', 'inventory'].includes(p.key) ? list.vendors : null)) + reportTable(rep);
});
actions.csv = () => { const r = window._rep; downloadCsv(`${r.key}_${r.from}_to_${r.to}`, r.columns, r.rows, r.totals); };

/* ---------- Profit & Loss ---------- */
route('/pnl', async (_, qy) => {
  const d = await api(A + '/pnl' + qs({ from: qy.from, to: qy.to })), s = d.summary; window._pnl = d;
  const multi = d.months.length > 1;
  const row = (r) => {
    if (r.type === 'head') return `<tr class="head"><td colspan="${multi ? d.months.length + 2 : 2}">${esc(r.label)}</td></tr>`;
    const cells = multi ? r.months.map((v) => `<td class="right">${money(v)}</td>`).join('') : '';
    return `<tr class="${r.type === 'line' ? '' : r.type}"><td class="${r.type === 'line' ? 'l1' : ''}">${esc(r.label)}</td>${cells}<td class="right"><b>${money(r.total)}</b></td></tr>`;
  };
  return head('Profit & loss', `What the marketplace earned and spent, ${day(d.from)} to ${day(d.to)}. Based on delivered orders.`, '<a class="btn ghost" href="#/reports">All reports</a><button class="btn ghost" onclick="print()">Print</button><button class="btn" data-act="pnlCsv">Download CSV</button>') +
    rangeBar('/pnl', qy) +
    `<div class="gaugerow">${stat('Total income', money(s.income), `${s.delivered_orders} delivered orders · ${money(s.delivered_value)}`, 'pri')}${stat('Courier costs', money(s.courier), 'Delivery, fuel, COD fees, returns, tax')}
      ${stat('Gross profit', money(s.gross_profit), 'Income minus courier costs', s.gross_profit < 0 ? 'bad' : 'pri')}${stat('Operating expenses', money(s.expenses), '<a href="#/expenses">View expenses</a>')}
      ${stat('Net profit', `<span class="${s.net_profit < 0 ? 'neg' : 'pos'}">${money(s.net_profit)}</span>`, `${s.margin_pct}% of income`, s.net_profit < 0 ? 'bad' : 'pri')}</div><br>
    <div class="tablewrap"><table class="pnl"><thead><tr><th></th>${multi ? d.months.map((m) => `<th class="right">${m}</th>`).join('') : ''}<th class="right">${multi ? 'Total' : 'Amount'}</th></tr></thead><tbody>${d.rows.map(row).join('')}</tbody></table></div>
    <p class="muted" style="margin-top:12px">Income is the marketplace's own earnings (commission, fees, shipping collected, charges billed to vendors), not the sales of vendors. Courier costs come from the courier charges on delivered and returned parcels (estimates until you enter the courier's real statement under <a href="#/courier-money">Courier payments</a>). Tax collected from vendors is not income: see the tax summary in <a href="#/reports/tax_summary">Reports</a>.</p>`;
});
actions.pnlCsv = () => {
  const d = window._pnl, cols = [{ key: 'label', label: 'Line' }, ...d.months.map((m, i) => ({ key: 'm' + i, label: m })), { key: 'total', label: 'Total' }];
  downloadCsv(`profit_and_loss_${d.from}_to_${d.to}`, cols, d.rows.map((r) => ({ label: r.label, ...Object.fromEntries((r.months || []).map((v, i) => ['m' + i, v])), total: r.type === 'head' ? '' : r.total })));
};
