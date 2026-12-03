// Admin: courier payments (COD the couriers collect for you), expenses, bank/cash accounts. The ERP side of the marketplace.
const thisMonth = () => { const t = new Date(); return { from: isoDay(new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), 1))), to: isoDay(t) }; };
const KIND = { courier_receipt: 'Courier payment', vendor_payout: 'Vendor payout', invoice_receipt: 'Commission invoice paid', expense: 'Expense', transfer: 'Transfer', deposit: 'Money in', withdrawal: 'Money out' };
const accountSelect = (name, text, accounts, value) => select(name, text, accounts.map((a) => [a.id, `${a.name} (${money(a.balance)})`]), value);

/* ---------- courier payments ---------- */
route('/courier-money', async () => {
  const d = await api(A + '/courier-money'); window._cm = d;
  const tot = d.couriers.reduce((a, c) => ({ n: a.n + c.pending_orders, cod: a.cod + c.pending_cod, ch: a.ch + c.pending_charges, net: a.net + c.expected_net }), { n: 0, cod: 0, ch: 0, net: 0 });
  return head('Courier payments', 'Couriers collect the cash (COD) from customers and pay you later, minus their charges. Record each payment here. Vendor payouts for an order are released once its courier has paid.', '<a class="btn ghost" href="#/reports/courier_cod">Ageing report</a><a class="btn ghost" href="#/couriers">Couriers</a>') +
    `<div class="grid g4">${stat('Orders waiting for courier payment', tot.n, '', tot.n ? 'warn' : '')}${stat('COD cash held by couriers', money(tot.cod), '', 'pri')}${stat('Courier charges', money(tot.ch))}${stat('You should receive', money(tot.net), 'COD minus charges', 'pri')}</div><br>` +
    `<div class="card"><h2>Couriers</h2>` + table([['Courier', (c) => `<b>${esc(c.name)}</b>${c.rate.own_fleet ? '<br><small>Our own delivery team</small>' : ''}`], ['Orders waiting', (c) => c.pending_orders, 'right'], ['COD held', (c) => money(c.pending_cod), 'right'], ['Charges', (c) => money(c.pending_charges), 'right'],
      ['You should receive', (c) => `<b>${money(c.expected_net)}</b>`, 'right'], ['Oldest', (c) => (c.pending_orders ? `${c.oldest_days} day(s)` : '—'), 'right'], ['Last payment', (c) => (c.last_received_on ? day(c.last_received_on) : '—')],
      ['', (c) => `<div class="btns">${c.pending_orders ? `<button class="btn sm" data-act="recordPayment" data-id="${c.id}">Record payment</button>` : ''}<button class="btn sm ghost" data-act="courierRates" data-id="${c.id}">Rates</button></div>`]], d.couriers.filter((c) => c.pending_orders || c.settlements || !c.rate.own_fleet)) + `</div>
    <div class="card"><h2>Payments received</h2>` + table([['Date', (s) => day(s.received_on), 'nowrap'], ['Courier', (s) => esc(s.courier_name)], ['Reference', (s) => esc(s.ref || '—')], ['Orders', (s) => s.orders_count, 'right'], ['COD', (s) => money(s.gross_cod), 'right'],
      ['Charges', (s) => money(s.charges), 'right'], ['Expected', (s) => money(s.expected_net), 'right'], ['Received', (s) => `<b>${money(s.amount_received)}</b>`, 'right'], ['Difference', (s) => `<span class="${s.difference < 0 ? 'neg' : s.difference > 0 ? 'pos' : ''}">${money(s.difference)}</span>`, 'right'],
      ['Into', (s) => esc(s.account_name || '—')], ['', (s) => `<button class="btn sm ghost" data-act="viewSettlement" data-id="${s.id}">Orders</button>`]], d.settlements, 'No courier payments recorded yet.') + '</div>';
});
actions.viewSettlement = async (d) => {
  const s = await api(`${A}/courier-settlements/${d.id}`);
  modal(`${s.courier_name} payment ${esc(s.ref || '#' + s.id)}`, `<p class="muted">Received ${day(s.received_on)}. Expected ${money(s.expected_net)}, received ${money(s.amount_received)}, difference ${money(s.difference)}.${s.note ? '<br>' + esc(s.note) : ''}</p>` +
    table([['Order', (l) => `<a href="#/orders/${l.order_id}">${esc(l.order_no)}</a><br><small>${esc(l.tracking_no || '')}</small>`], ['COD', (l) => money(l.cod_amount), 'right'], ['Charges', (l) => money(l.charges) + (l.estimated ? ' <small>(est.)</small>' : ''), 'right'], ['Net', (l) => money(l.net), 'right']], s.lines), null);
};
actions.courierRates = (d) => {
  const c = window._cm.couriers.find((x) => x.id == d.id), r = c.rate;
  modal(`Rates: ${c.name}`, `<div class="tip">These rates are used to <b>estimate</b> what the courier will charge. When you record the courier's payment you can enter its real charges per order.</div>
    <label><input type="checkbox" name="own_fleet" ${r.own_fleet ? 'checked' : ''}> This is our own delivery team (no courier collects cash for us)</label>
    <div class="row">${field('base', 'Delivery charge per parcel (Rs.)', r.base, 'type="number" min="0" step="any"')}${field('free_kg', 'Weight included in that charge (kg)', r.free_kg, 'type="number" min="0" step="any"')}${field('per_kg', 'Extra charge per additional kg (Rs.)', r.per_kg, 'type="number" min="0" step="any"')}</div>
    <div class="row">${field('fuel_pct', 'Fuel surcharge (%)', r.fuel_pct, 'type="number" min="0" step="any"')}${field('cod_fee_pct', 'COD handling fee (% of cash collected)', r.cod_fee_pct, 'type="number" min="0" step="any"')}${field('tax_pct', 'Sales tax on courier charges (%)', r.tax_pct, 'type="number" min="0" step="any"')}</div>
    ${field('return_pct', 'Charge for bringing back a failed parcel (% of the delivery charge)', r.return_pct, 'type="number" min="0" step="any"')}`,
  async (v) => { await api(`${A}/couriers/${d.id}/rates`, v, 'PUT'); toast('Rates saved'); });
};
actions.recordPayment = async (d) => {
  const [dues, accs] = await Promise.all([api(`${A}/courier-money/${d.id}/dues`), api(A + '/accounts')]), c = window._cm.couriers.find((x) => x.id == d.id);
  window._dues = dues;
  modal(`Record payment from ${c.name}`, `<div class="row">${field('received_on', 'Date received', isoDay(new Date()), 'type="date" required')}${field('ref', 'Bank reference / statement no')}${accountSelect('account_id', 'Money received into', accs.accounts.filter((a) => a.active))}</div>
    <label>Paste tracking numbers from the courier's statement to select those orders (optional)<textarea name="paste" rows="2" placeholder="One per line or separated by commas"></textarea></label><button type="button" class="btn sm ghost" data-act="pickPasted">Select these orders</button>
    <div style="max-height:300px;overflow:auto;margin-top:10px">${table([['', (l) => `<input type="checkbox" name="due_${l.id}" data-change="recalcDues" checked>`], ['Order', (l) => `${esc(l.order_no)}<br><small>${esc(l.tracking_no || '')} · ${l.kind === 'return' ? 'return charge' : day(l.delivered_at)}</small>`],
      ['COD', (l) => money(l.cod_amount), 'right'], ['Courier charges', (l) => `<input type="number" step="any" min="0" name="ch_${l.id}" value="${l.charges}" data-est="${l.charges}" data-change="recalcDues" style="width:100px;margin:0">`, 'right']], dues)}</div>
    <p id="dueSum" class="tip" style="margin-top:10px"></p><div class="row">${field('amount_received', 'Amount actually received (Rs.)', '', 'type="number" step="any" required data-change="recalcDues"')}</div>${field('note', 'Note (optional)')}`,
  async (v) => {
    const lines = dues.filter((l) => v['due_' + l.id]).map((l) => { const ch = $(`#modal [name=ch_${l.id}]`); return { due_id: l.id, charges: Number(ch.value) !== Number(ch.dataset.est) ? ch.value : undefined }; });
    const r = await api(`${A}/courier-money/${d.id}/settle`, { received_on: v.received_on, ref: v.ref, account_id: v.account_id, amount_received: v.amount_received, note: v.note, lines });
    toast(`Recorded: ${r.orders} order(s). ${r.difference ? `Difference ${money(r.difference)}.` : 'Matches what was expected.'} Vendor payouts for these orders are now released.`);
  }, 'Record payment');
  changes.recalcDues();
};
changes.recalcDues = () => {
  const m = $('#modal'); if (!m) return; let n = 0, cod = 0, ch = 0;
  for (const l of window._dues) { if (!m.querySelector(`[name=due_${l.id}]`).checked) continue; n++; cod += l.cod_amount; ch += Number(m.querySelector(`[name=ch_${l.id}]`).value) || 0; }
  const expected = Math.round((cod - ch) * 100) / 100, got = m.querySelector('[name=amount_received]'), diff = got.value === '' ? null : Math.round((Number(got.value) - expected) * 100) / 100;
  $('#dueSum').innerHTML = `<b>${n}</b> order(s) selected · COD ${money(cod)} − charges ${money(ch)} = <b>expected ${money(expected)}</b>${diff === null ? '' : ` · difference <b class="${diff < 0 ? 'neg' : diff > 0 ? 'pos' : ''}">${money(diff)}</b>`}`;
  if (got.value === '' && !got.dataset.touched) got.placeholder = String(expected);
};
actions.pickPasted = () => {
  const m = $('#modal'), nums = new Set(m.querySelector('[name=paste]').value.split(/[\s,;]+/).map((s) => s.trim().toUpperCase()).filter(Boolean)); let hit = 0;
  for (const l of window._dues) { const on = nums.has(String(l.tracking_no || '').toUpperCase()); m.querySelector(`[name=due_${l.id}]`).checked = on; if (on) hit++; }
  toast(`${hit} of ${nums.size} tracking number(s) matched`, hit < nums.size); changes.recalcDues();
};

/* ---------- expenses ---------- */
const METHODS = [['bank', 'Bank transfer'], ['cash', 'Cash'], ['cheque', 'Cheque'], ['card', 'Card'], ['wallet', 'Mobile wallet']];
route('/expenses', async (_, qy) => {
  const m = thisMonth(), f = { from: qy.from || m.from, to: qy.to || m.to, category: qy.category, status: qy.status, q: qy.q };
  const d = await api(A + '/expenses' + qs(f)); window._ex = d;
  return head('Expenses', 'Everything the business spends: rent, salaries, bills, marketing, courier and office costs.', '<button class="btn ghost" data-act="expCats">Categories</button><button class="btn ghost" data-act="expCsv">Download CSV</button><button class="btn" data-act="expense">+ Add expense</button>') +
    `<form class="filters" data-form="expFilter">${field('from', 'From', f.from, 'type="date"')}${field('to', 'To', f.to, 'type="date"')}${select('category', 'Category', [['', 'All categories'], ...d.categories.map((c) => [c.id, c.name])], f.category)}${select('status', 'Status', [['', 'Paid and unpaid'], ['paid', 'Paid'], ['unpaid', 'Unpaid bills']], f.status)}${field('q', 'Search', f.q || '', 'placeholder="Paid to, description, reference"')}<button class="btn ghost">Show</button></form>` +
    `<div class="grid g4">${stat('Total in this view', money(d.total), `${d.rows.length} entries`, 'pri')}${stat('Unpaid bills', money(d.unpaid), '', d.unpaid ? 'warn' : '')}</div><br>` +
    table([['Date', (e) => day(e.date), 'nowrap'], ['Category', (e) => `<b>${esc(e.category)}</b><br><small>${esc(e.grp)}</small>`], ['Paid to', (e) => `${esc(e.payee || '—')}${e.description ? `<br><small>${esc(e.description)}</small>` : ''}${e.recurring === 'monthly' ? ' <span class="badge info">Monthly</span>' : ''}`],
      ['Paid from', (e) => (e.status === 'paid' ? `${esc(e.account_name || '')}<br><small>${esc(label(e.method))}${e.reference ? ' · ' + esc(e.reference) : ''}</small>` : `<small>Due ${day(e.due_date)}</small>`)], ['Status', (e) => badge(e.status === 'paid' ? 'paid' : 'pending', e.status === 'paid' ? 'Paid' : 'Unpaid')],
      ['Total', (e) => `<b>${money(e.total)}</b>${e.tax_amount ? `<br><small>incl. tax ${money(e.tax_amount)}</small>` : ''}`, 'right'],
      ['', (e) => `<div class="btns">${e.status === 'unpaid' ? `<button class="btn sm" data-act="payExpense" data-id="${e.id}">Mark paid</button>` : ''}<button class="btn sm ghost" data-act="expense" data-id="${e.id}">Edit</button><button class="btn sm danger" data-act="delExpense" data-id="${e.id}">Delete</button></div>`]], d.rows, 'No expenses in this view. Press "+ Add expense".');
});
forms.expFilter = (v) => { location.hash = '/expenses' + qs(v); };
actions.expCsv = () => { const d = window._ex; downloadCsv('expenses', [{ key: 'date', label: 'Date' }, { key: 'category', label: 'Category' }, { key: 'payee', label: 'Paid to' }, { key: 'description', label: 'Description' }, { key: 'status', label: 'Status' }, { key: 'amount', label: 'Amount' }, { key: 'tax_amount', label: 'Tax' }, { key: 'total', label: 'Total' }], d.rows, { total: d.total }); };
actions.expense = (d) => {
  const x = window._ex, e = d.id ? x.rows.find((r) => r.id == d.id) : { date: isoDay(new Date()), status: 'paid', method: 'bank' };
  modal(d.id ? 'Edit expense' : 'Add expense', `<div class="row">${field('date', 'Date of expense', e.date, 'type="date" required')}${select('category_id', 'Category', x.categories.map((c) => [c.id, `${c.name} (${c.grp})`]), e.category_id)}</div>
    <div class="row">${field('payee', 'Paid to (person or company)', e.payee || '')}${field('description', 'What was it for?', e.description || '')}</div>
    <div class="row">${field('amount', 'Amount before tax (Rs.)', e.amount ?? '', 'type="number" min="0.01" step="any" required')}${field('tax_amount', 'Tax included (Rs., optional)', e.tax_amount || 0, 'type="number" min="0" step="any"')}${select('status', 'Payment', [['paid', 'Already paid'], ['unpaid', 'Not paid yet (a bill)']], e.status)}</div>
    <div class="row">${accountSelect('account_id', 'Paid from', x.accounts, e.account_id)}${select('method', 'How', METHODS, e.method)}${field('reference', 'Reference / cheque no', e.reference || '')}</div>
    <div class="row">${field('due_date', 'Bill due date (for unpaid)', e.due_date || '', 'type="date"')}${select('courier_id', 'Courier (if this is a courier cost)', [['', 'None'], ...x.couriers.map((c) => [c.id, c.name])], e.courier_id || '')}${select('recurring', 'Repeats', [['none', 'Does not repeat'], ['monthly', 'Every month (a new unpaid bill is made each month)']], e.recurring || 'none')}</div>`,
  async (v) => { await api(A + '/expenses' + (d.id ? '/' + d.id : ''), v, d.id ? 'PUT' : 'POST'); toast('Expense saved'); });
};
actions.payExpense = async (d) => { const accs = (await api(A + '/accounts')).accounts.filter((a) => a.active); modal('Mark bill as paid', `<div class="row">${field('paid_on', 'Paid on', isoDay(new Date()), 'type="date"')}${accountSelect('account_id', 'Paid from', accs)}${select('method', 'How', METHODS, 'bank')}</div>${field('reference', 'Reference (optional)')}`, async (v) => { await api(`${A}/expenses/${d.id}/pay`, v); toast('Marked as paid'); }, 'Mark paid'); };
actions.delExpense = async (d) => { if (!(await ask('Delete this expense? If it was paid, the money goes back to the account.', 'Delete', true))) return; await api(`${A}/expenses/${d.id}/delete`, {}); toast('Deleted'); render(); };
actions.expCats = () => {
  const cats = window._ex.categories;
  modal('Expense categories', `<p class="muted">Used to group expenses in reports and the profit &amp; loss statement.</p>${table([['Category', (c) => `<b>${esc(c.name)}</b>`], ['Group', (c) => esc(c.grp)], ['Entries', (c) => c.uses, 'right']], cats)}<h3 style="margin:14px 0 6px">Add a category</h3>
    <div class="row">${field('name', 'Name', '', 'placeholder="e.g. Warehouse rent"')}${field('grp', 'Group', 'Operating', 'list="grps"')}</div><datalist id="grps">${[...new Set(cats.map((c) => c.grp))].map((g) => `<option value="${esc(g)}">`).join('')}</datalist>`,
  async (v) => { if (v.name.trim()) { await api(A + '/expense-categories', v); toast('Category added'); } }, 'Add');
};

/* ---------- accounts, cash book and the whole picture ---------- */
route('/accounts', async (_, qy) => {
  const m = thisMonth(), [d, ledger] = await Promise.all([api(A + '/accounts'), api(A + '/accounts/ledger' + qs({ account: qy.account, from: qy.from, to: qy.to }))]), o = d.overview; window._ac = d;
  return head('Accounts and cash', 'Where the money is, what you are owed and what you owe.', '<button class="btn ghost" data-act="account">+ Add account</button><button class="btn" data-act="cashEntry">Money in / out / transfer</button>') +
    `<div class="grid g4">${stat('Cash and bank', money(o.cash), 'All accounts', 'pri')}${stat('Couriers owe you', money(o.courier_receivable), '<a href="#/courier-money">Courier payments</a>')}${stat('Vendors owe you', money(o.vendor_receivable), 'Commission to collect')}${stat('You own', money(o.owns), '', 'pri')}</div><br>
    <div class="grid g4">${stat('You owe vendors', money(o.vendor_payable), `${money(o.held_for_couriers)} of it is held until couriers pay`)}${stat('Unpaid bills', money(o.bills_payable), '<a href="#/expenses?status=unpaid">View bills</a>')}${stat('You owe', money(o.owes))}${stat('Net position', `<span class="${o.net_position < 0 ? 'neg' : 'pos'}">${money(o.net_position)}</span>`, 'Own minus owe', o.net_position < 0 ? 'bad' : 'pri')}</div><br>
    <div class="card"><h2>Accounts</h2>${table([['Account', (a) => `<b>${esc(a.name)}</b><br><small>${label(a.type)}${a.active ? '' : ' · inactive'}</small>`], ['Opening balance', (a) => money(a.opening_balance), 'right'], ['Movements', (a) => a.movements, 'right'], ['Balance', (a) => `<b>${money(a.balance)}</b>`, 'right'],
      ['', (a) => `<div class="btns"><a class="btn sm ghost" href="#/accounts${qs({ account: a.id })}">Statement</a><button class="btn sm ghost" data-act="account" data-id="${a.id}">Edit</button></div>`]], d.accounts)}</div>
    <div class="card"><h2>Cash book ${qy.account ? '· ' + esc((d.accounts.find((a) => a.id == qy.account) || {}).name || '') + ' <a class="btn sm ghost" href="#/accounts">All accounts</a>' : ''}</h2>${table([['Date', (l) => day(l.at), 'nowrap'], ['Account', (l) => esc(l.account_name)], ['What', (l) => esc(KIND[l.kind] || l.kind)], ['Details', (l) => esc(l.memo || '')],
      ['Amount', (l) => `<b class="${l.amount < 0 ? 'neg' : 'pos'}">${l.amount > 0 ? '+' : ''}${money(l.amount)}</b>`, 'right']], ledger, 'No money movements yet. Payouts, courier payments and paid expenses appear here.')}</div>`;
});
actions.account = (d) => {
  const a = d.id ? window._ac.accounts.find((x) => x.id == d.id) : { type: 'bank', active: 1, opening_balance: 0 };
  modal(d.id ? 'Edit account' : 'Add account', `${field('name', 'Account name', a.name || '', 'required placeholder="e.g. Meezan Bank current account"')}<div class="row">${select('type', 'Type', [['bank', 'Bank'], ['cash', 'Cash in hand'], ['wallet', 'Mobile wallet']], a.type)}${field('opening_balance', 'Opening balance (Rs.)', a.opening_balance, 'type="number" step="any"')}</div>
    ${d.id ? `<label><input type="checkbox" name="active" ${a.active ? 'checked' : ''}> Account is in use</label>` : ''}`, async (v) => { await api(A + '/accounts' + (d.id ? '/' + d.id : ''), { ...v, active: d.id ? v.active : true }, d.id ? 'PUT' : 'POST'); toast('Account saved'); });
};
changes.entryType = (el) => { $('#toacc').hidden = el.value !== 'transfer'; };
actions.cashEntry = () => {
  const accs = window._ac.accounts.filter((a) => a.active);
  modal('Money in, money out or transfer', `${select('type', 'What happened?', [['in', 'Money in (a deposit or other income)'], ['out', 'Money out (a withdrawal)'], ['transfer', 'Transfer between two accounts']], 'in').replace('<select', '<select data-change="entryType"')}
    <div class="row">${accountSelect('account_id', 'Account', accs)}<div id="toacc" hidden>${accountSelect('to_account_id', 'Into account', accs, accs[1] && accs[1].id)}</div></div><div class="row">${field('amount', 'Amount (Rs.)', '', 'type="number" min="0.01" step="any" required')}${field('date', 'Date', isoDay(new Date()), 'type="date"')}</div>${field('memo', 'Note')}`,
  async (v) => { await api(A + '/accounts/entry', v); toast('Recorded'); }, 'Save');
};

/* ---------- payouts and invoices: say which account the money moved through ---------- */
actions.pay = async (d) => {
  const accs = (await api(A + '/accounts')).accounts.filter((a) => a.active), inv = d.kind === 'invoice';
  modal(inv ? 'Confirm commission received' : 'Mark payout as paid', inv
    ? `<p>Confirm that <b>${esc(d.name)}</b> paid <b>${money(d.amount)}</b> to you.</p>${field('reference', 'Payment reference / TID', d.ref, 'required')}${accountSelect('account_id', 'Money received into', accs)}`
    : `<p>Transfer <b>${money(d.amount)}</b> to <b>${esc(d.name)}</b> from your bank, then enter the transfer reference.</p>${field('reference', 'Bank transfer reference / TID', '', 'required')}${accountSelect('account_id', 'Paid from', accs)}`,
  async (v) => { await api(`${A}/payouts/${d.id}/pay`, v); toast(inv ? 'Invoice marked as paid' : 'Payout marked as paid'); }, inv ? 'Payment received' : 'Mark as paid');
};
