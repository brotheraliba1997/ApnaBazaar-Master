// Finance engine: courier money (what couriers collect and charge), expenses, bank/cash accounts, and the rules that tie them to vendor payouts.
//
// Courier money, in plain terms
//   When a parcel is delivered, the courier holds the COD cash. It owes us  COD amount - its charges  (delivery, fuel, COD fee, tax).
//   That is a "courier due" for the order. When the courier pays us, the admin records a settlement against the orders it covers.
//   Until then, vendor payouts for those orders are held (setting payout_requires_courier).
//   A failed delivery makes the courier charge for bringing the parcel back: also a due, with no cash attached.
//   Who bears the courier cost is a setting: the marketplace, or the vendor (then it is deducted from the vendor's payout).
const { q, q1, run, tx, now, setting } = require('./db');
const C = require('./core');

const { bad } = C;
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const parse = (s) => { try { return JSON.parse(s || '{}') || {}; } catch { return {}; } };
const today = () => new Date().toISOString().slice(0, 10);
const num = (v, name, min = 0) => { const n = Number(v); if (!Number.isFinite(n) || n < min) bad(`${name} must be a number of at least ${min}`); return n; };

/* ---------------- courier rates ---------------- */
const DEFAULT_RATE = { own_fleet: false, base: 0, free_kg: 1, per_kg: 0, fuel_pct: 0, cod_fee_pct: 0, tax_pct: 0, return_pct: 100 };
const rateOf = (courier) => ({ ...DEFAULT_RATE, ...parse(courier && courier.rate_card) });
function saveRates(courierId, input) {
  const c = q1('SELECT * FROM couriers WHERE id=?', Number(courierId)); if (!c) bad('Courier not found', 404);
  const r = { own_fleet: !!input.own_fleet, base: num(input.base || 0, 'Delivery charge'), free_kg: num(input.free_kg ?? 1, 'Weight included'), per_kg: num(input.per_kg || 0, 'Extra per kg'),
    fuel_pct: num(input.fuel_pct || 0, 'Fuel surcharge'), cod_fee_pct: num(input.cod_fee_pct || 0, 'COD fee'), tax_pct: num(input.tax_pct || 0, 'Tax'), return_pct: num(input.return_pct ?? 100, 'Return charge') };
  if (r.fuel_pct > 100 || r.cod_fee_pct > 100 || r.tax_pct > 100 || r.return_pct > 500) bad('A percentage looks too high');
  run('UPDATE couriers SET rate_card=? WHERE id=?', JSON.stringify(r), c.id);
  return r;
}
function weightKg(order) {
  const w = q1('SELECT SUM(p.weight_kg * i.qty) w FROM order_items i JOIN products p ON p.id=i.product_id WHERE i.order_id=?', order.id);
  return Math.max(0.1, Number(w && w.w) || 0.5);
}
// What the courier is expected to charge for a delivered parcel ('cod') or for bringing a failed one back ('return').
function estimate(courier, order, kind) {
  const r = rateOf(courier), freight = r.base + Math.max(0, weightKg(order) - r.free_kg) * r.per_kg;
  if (kind === 'return') {
    const back = freight * r.return_pct / 100, fuel = back * r.fuel_pct / 100, tax = (back + fuel) * r.tax_pct / 100;
    return { freight: 0, fuel: r2(fuel), cod_fee: 0, return_charge: r2(back), tax: r2(tax), charges: r2(back + fuel + tax) };
  }
  const fuel = freight * r.fuel_pct / 100, codFee = order.total * r.cod_fee_pct / 100, tax = (freight + fuel + codFee) * r.tax_pct / 100;
  return { freight: r2(freight), fuel: r2(fuel), cod_fee: r2(codFee), return_charge: 0, tax: r2(tax), charges: r2(freight + fuel + codFee + tax) };
}
const ledger = (order, type, amount, note, at) => { if (r2(amount)) run('INSERT INTO transactions(seller_id,order_id,type,amount,note,channel,created_at) VALUES(?,?,?,?,?,?,?)', order.seller_id, order.id, type, r2(amount), note, 'marketplace', at || now()); };
const ownFleet = (courier) => !courier || rateOf(courier).own_fleet;

/* ---------------- order events ---------------- */
// Delivered by a courier with our COD: the courier now owes us the cash. If the vendor bears delivery cost, bill the vendor.
function onDelivered(order, at) {
  if (order.fulfillment !== 'marketplace' || !order.courier_id || q1('SELECT 1 FROM courier_dues WHERE order_id=?', order.id)) return;
  const c = q1('SELECT * FROM couriers WHERE id=?', order.courier_id); if (ownFleet(c)) return;
  const e = estimate(c, order, 'cod'), o = q1('SELECT * FROM orders WHERE id=?', order.id);
  run(`INSERT INTO courier_dues(order_id,courier_id,seller_id,tracking_no,kind,cod_amount,freight,fuel,cod_fee,tax,return_charge,charges,estimated,status,event_at)
    VALUES(?,?,?,?,'cod',?,?,?,?,?,?,?,1,'pending',?)`, o.id, c.id, o.seller_id, o.tracking_no, o.total, e.freight, e.fuel, e.cod_fee, e.tax, 0, e.charges, at || now());
  if (setting('delivery_charge_bearer') === 'vendor') ledger(o, 'delivery_charge', -e.charges, `Delivery charge (${c.name}) - ${o.order_no}`, at);
}
// Delivery failed, parcel comes back: only a return charge, which may be billed to the vendor.
function onFailed(order, at) {
  if (order.fulfillment !== 'marketplace' || !order.courier_id || q1('SELECT 1 FROM courier_dues WHERE order_id=?', order.id)) return;
  const c = q1('SELECT * FROM couriers WHERE id=?', order.courier_id); if (ownFleet(c)) return;
  const e = estimate(c, order, 'return'), o = q1('SELECT * FROM orders WHERE id=?', order.id);
  if (!e.charges) return;
  run(`INSERT INTO courier_dues(order_id,courier_id,seller_id,tracking_no,kind,cod_amount,freight,fuel,cod_fee,tax,return_charge,charges,estimated,status,event_at)
    VALUES(?,?,?,?,'return',0,0,?,0,?,?,?,1,'pending',?)`, o.id, c.id, o.seller_id, o.tracking_no, e.fuel, e.tax, e.return_charge, e.charges, at || now());
  if (setting('return_charge_bearer') === 'vendor') ledger(o, 'return_charge', -e.charges, `Return charge (${c.name}) - ${o.order_no}`, at);
}
// When the courier's real statement shows a different charge, correct the due (and the vendor's bill if the vendor bears it).
function setActualCharges(due, actual) {
  const a = r2(actual); if (a === r2(due.charges) && !due.estimated) return;
  const diff = r2(a - due.charges), o = q1('SELECT * FROM orders WHERE id=?', due.order_id);
  run('UPDATE courier_dues SET charges=?, estimated=0 WHERE id=?', a, due.id);
  const vendorPays = due.kind === 'cod' ? setting('delivery_charge_bearer') === 'vendor' : setting('return_charge_bearer') === 'vendor';
  if (vendorPays && diff) ledger(o, due.kind === 'cod' ? 'delivery_charge' : 'return_charge', -diff, `Courier charge correction (actual statement) - ${o.order_no}`);
}

/* ---------------- courier settlements (money received from a courier) ---------------- */
function defaultAccount() { const a = q1("SELECT id FROM finance_accounts WHERE active=1 ORDER BY id LIMIT 1"); return a ? a.id : null; }
function cash(accountId, amount, kind, refType, refId, memo, at) {
  const acc = Number(accountId) || defaultAccount(); if (!acc || !r2(amount)) return;
  run('INSERT INTO cash_ledger(account_id,at,amount,kind,ref_type,ref_id,memo,created_at) VALUES(?,?,?,?,?,?,?,?)', acc, at || today(), r2(amount), kind, refType || null, refId || null, memo || '', now());
}
const dueLines = (courierId, status = 'pending') => q(`SELECT d.*, o.order_no, o.delivered_at, o.ship_city, o.total FROM courier_dues d JOIN orders o ON o.id=d.order_id
  WHERE d.courier_id=? AND d.status=? ORDER BY d.event_at`, Number(courierId), status).map((d) => ({ ...d, net: r2(d.cod_amount - d.charges), age_days: Math.floor((Date.now() - new Date(d.event_at).getTime()) / 864e5) }));
// Records a payment from (or to) a courier covering the given orders. Optional per-order actual charges come from the courier's statement.
function createSettlement(input) {
  const cid = Number(input.courier_id), courier = q1('SELECT * FROM couriers WHERE id=?', cid); if (!courier) bad('Choose a courier');
  const lines = Array.isArray(input.lines) ? input.lines : []; if (!lines.length) bad('Select at least one order');
  if (!input.received_on || !/^\d{4}-\d{2}-\d{2}$/.test(input.received_on)) bad('Enter the date the money was received');
  return tx(() => {
    let gross = 0, charges = 0;
    const dues = lines.map((l) => { const d = q1('SELECT * FROM courier_dues WHERE id=? AND courier_id=? AND status=?', Number(l.due_id), cid, 'pending'); if (!d) bad('One of the selected orders is not waiting for this courier'); return { d, l }; });
    for (const { d, l } of dues) {
      if (l.charges !== undefined && l.charges !== '' && l.charges !== null) setActualCharges(d, num(l.charges, 'Charges'));
      const fresh = q1('SELECT * FROM courier_dues WHERE id=?', d.id); gross += fresh.cod_amount; charges += fresh.charges;
    }
    const expected = r2(gross - charges), received = Number(input.amount_received); if (!Number.isFinite(received)) bad('Enter the amount received');
    const { id } = run('INSERT INTO courier_settlements(courier_id,ref,received_on,account_id,amount_received,gross_cod,charges,expected_net,difference,orders_count,note,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',
      cid, input.ref || '', input.received_on, Number(input.account_id) || defaultAccount(), r2(received), r2(gross), r2(charges), expected, r2(received - expected), dues.length, input.note || '', now());
    for (const { d } of dues) run("UPDATE courier_dues SET status='settled', settlement_id=?, settled_at=? WHERE id=?", id, input.received_on, d.id);
    cash(input.account_id, received, 'courier_receipt', 'courier_settlement', id, `${courier.name} settlement ${input.ref || ''}`.trim(), input.received_on);
    return { id, expected_net: expected, received: r2(received), difference: r2(received - expected), orders: dues.length };
  });
}
function courierMoney() {
  return q('SELECT * FROM couriers ORDER BY name').map((c) => {
    const o = q1(`SELECT COUNT(*) n, COALESCE(SUM(cod_amount),0) cod, COALESCE(SUM(charges),0) charges, MIN(event_at) oldest FROM courier_dues WHERE courier_id=? AND status='pending'`, c.id);
    const s = q1('SELECT COUNT(*) n, COALESCE(SUM(amount_received),0) received, MAX(received_on) last_on FROM courier_settlements WHERE courier_id=?', c.id);
    return { id: c.id, name: c.name, code: c.code, rate: rateOf(c), pending_orders: o.n, pending_cod: r2(o.cod), pending_charges: r2(o.charges), expected_net: r2(o.cod - o.charges),
      oldest_days: o.oldest ? Math.floor((Date.now() - new Date(o.oldest).getTime()) / 864e5) : 0, settlements: s.n, received: r2(s.received), last_received_on: s.last_on };
  });
}
const settlementList = (courierId) => q(`SELECT s.*, c.name courier_name, a.name account_name FROM courier_settlements s JOIN couriers c ON c.id=s.courier_id LEFT JOIN finance_accounts a ON a.id=s.account_id
  WHERE (? IS NULL OR s.courier_id=?) ORDER BY s.id DESC LIMIT 100`, courierId || null, courierId || null);
function settlementDetail(id) {
  const s = q1('SELECT s.*, c.name courier_name FROM courier_settlements s JOIN couriers c ON c.id=s.courier_id WHERE s.id=?', Number(id)); if (!s) bad('Settlement not found', 404);
  s.lines = q(`SELECT d.*, o.order_no, o.delivered_at FROM courier_dues d JOIN orders o ON o.id=d.order_id WHERE d.settlement_id=? ORDER BY d.event_at`, s.id).map((d) => ({ ...d, net: r2(d.cod_amount - d.charges) }));
  return s;
}
// One-time catch-up for orders delivered before courier money existed. Older dues count as already received (opening balance).
function backfill(settleOlderThanDays = 6) {
  if (setting('finance_backfill_v1')) return { skipped: true };
  return tx(() => {
    let made = 0;
    for (const o of q("SELECT * FROM orders WHERE status='delivered' AND fulfillment='marketplace' AND courier_id IS NOT NULL ORDER BY id")) { const before = q1('SELECT COUNT(*) n FROM courier_dues').n; onDelivered({ ...o }, o.delivered_at); made += q1('SELECT COUNT(*) n FROM courier_dues').n - before; }
    for (const o of q("SELECT * FROM orders WHERE status='failed_delivery' AND fulfillment='marketplace' AND courier_id IS NOT NULL ORDER BY id")) onFailed({ ...o }, o.shipped_at || o.created_at);
    const cutoff = new Date(Date.now() - settleOlderThanDays * 864e5).toISOString();
    for (const c of q('SELECT DISTINCT courier_id FROM courier_dues WHERE status=? AND event_at < ?', 'pending', cutoff)) {
      const old = q("SELECT * FROM courier_dues WHERE courier_id=? AND status='pending' AND event_at < ?", c.courier_id, cutoff), gross = old.reduce((a, d) => a + d.cod_amount, 0), ch = old.reduce((a, d) => a + d.charges, 0);
      const { id } = run('INSERT INTO courier_settlements(courier_id,ref,received_on,account_id,amount_received,gross_cod,charges,expected_net,difference,orders_count,note,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',
        c.courier_id, 'OPENING', today(), defaultAccount(), 0, r2(gross), r2(ch), r2(gross - ch), 0, old.length, 'Opening balance: orders delivered before courier accounts were tracked', now());
      for (const d of old) run("UPDATE courier_dues SET status='settled', settlement_id=?, settled_at=? WHERE id=?", id, today(), d.id);
    }
    run('INSERT OR REPLACE INTO settings(key,value) VALUES(?,?)', 'finance_backfill_v1', '1');
    return { dues_created: made };
  });
}

/* ---------------- accounts and the cash book ---------------- */
const accounts = () => q(`SELECT a.*, ROUND(a.opening_balance + COALESCE((SELECT SUM(amount) FROM cash_ledger WHERE account_id=a.id),0),2) balance,
  (SELECT COUNT(*) FROM cash_ledger WHERE account_id=a.id) movements FROM finance_accounts a ORDER BY a.id`);
function saveAccount(input, id) {
  if (!String(input.name || '').trim()) bad('Account name is required');
  const type = ['bank', 'cash', 'wallet'].includes(input.type) ? input.type : 'bank', opening = num(input.opening_balance || 0, 'Opening balance', -1e12);
  if (id) { run('UPDATE finance_accounts SET name=?, type=?, opening_balance=?, active=? WHERE id=?', input.name.trim(), type, opening, input.active === false ? 0 : 1, Number(id)); return { id: Number(id) }; }
  if (q1('SELECT 1 FROM finance_accounts WHERE name=?', input.name.trim())) bad('An account with this name already exists');
  return { id: run('INSERT INTO finance_accounts(name,type,opening_balance) VALUES(?,?,?)', input.name.trim(), type, opening).id };
}
const ledgerEntries = (accountId, from, to) => q(`SELECT l.*, a.name account_name FROM cash_ledger l JOIN finance_accounts a ON a.id=l.account_id
  WHERE (? IS NULL OR l.account_id=?) AND (? IS NULL OR l.at>=?) AND (? IS NULL OR l.at<=?) ORDER BY l.at DESC, l.id DESC LIMIT 500`, accountId || null, accountId || null, from || null, from || null, to || null, to || null);
// Money in, money out, or a transfer between two accounts, entered by hand.
function manualEntry(input) {
  const amount = num(input.amount, 'Amount', 0.01), at = input.date || today();
  if (input.type === 'transfer') {
    if (!input.account_id || !input.to_account_id || input.account_id === input.to_account_id) bad('Choose two different accounts');
    return tx(() => { cash(input.account_id, -amount, 'transfer', 'transfer', null, input.memo || 'Transfer out', at); cash(input.to_account_id, amount, 'transfer', 'transfer', null, input.memo || 'Transfer in', at); return { ok: true }; });
  }
  if (!['in', 'out'].includes(input.type)) bad('Choose money in, money out or transfer');
  cash(input.account_id, input.type === 'in' ? amount : -amount, input.type === 'in' ? 'deposit' : 'withdrawal', 'manual', null, input.memo || '', at); return { ok: true };
}

/* ---------------- expenses ---------------- */
const DEFAULT_CATEGORIES = [['Courier & logistics (other)', 'Logistics'], ['Packaging materials', 'Logistics'], ['Office rent', 'Office'], ['Electricity, gas & water', 'Office'], ['Internet & phone', 'Office'], ['Office supplies', 'Office'],
  ['Repairs & maintenance', 'Office'], ['Salaries & wages', 'People'], ['Staff benefits & training', 'People'], ['Marketing & advertising', 'Marketing'], ['Software & subscriptions', 'Technology'], ['Hosting & servers', 'Technology'],
  ['Bank & payment gateway charges', 'Finance'], ['Legal & professional fees', 'Finance'], ['Taxes & government fees', 'Finance'], ['Travel & fuel', 'Operating'], ['Miscellaneous', 'Operating']];
function ensureDefaults() {
  if (!q1('SELECT 1 FROM finance_accounts LIMIT 1')) { run("INSERT INTO finance_accounts(name,type) VALUES('Main bank account','bank')"); run("INSERT INTO finance_accounts(name,type) VALUES('Cash in hand','cash')"); }
  if (!q1('SELECT 1 FROM expense_categories LIMIT 1')) for (const [n, g] of DEFAULT_CATEGORIES) run('INSERT INTO expense_categories(name,grp) VALUES(?,?)', n, g);
  // Demo installs only, once: example courier rates so the numbers mean something. Replace them with your courier's real rates.
  if (!setting('finance_rates_seeded') && setting('demo_mode') !== '0' && q1('SELECT 1 FROM couriers LIMIT 1')) {
    for (const c of q('SELECT * FROM couriers WHERE rate_card IS NULL')) run('UPDATE couriers SET rate_card=? WHERE id=?',
      JSON.stringify(c.code === 'SLF' ? { own_fleet: true } : { base: 190, free_kg: 1, per_kg: 70, fuel_pct: 8, cod_fee_pct: 1.5, tax_pct: 16, return_pct: 100 }), c.id);
    run("INSERT OR REPLACE INTO settings(key,value) VALUES('finance_rates_seeded','1')");
  }
}
const expenseCategories = () => q('SELECT c.*, (SELECT COUNT(*) FROM expenses WHERE category_id=c.id) uses FROM expense_categories c ORDER BY grp, name');
function saveCategory(input, id) {
  if (!String(input.name || '').trim()) bad('Category name is required');
  const grp = String(input.grp || 'Operating').trim() || 'Operating';
  if (id) { run('UPDATE expense_categories SET name=?, grp=? WHERE id=?', input.name.trim(), grp, Number(id)); return { id: Number(id) }; }
  if (q1('SELECT 1 FROM expense_categories WHERE name=?', input.name.trim())) bad('This category already exists');
  return { id: run('INSERT INTO expense_categories(name,grp) VALUES(?,?)', input.name.trim(), grp).id };
}
function expenseFields(b) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(b.date || '')) bad('Enter the expense date');
  if (!q1('SELECT 1 FROM expense_categories WHERE id=?', Number(b.category_id))) bad('Choose a category');
  const amount = num(b.amount, 'Amount', 0.01), tax = num(b.tax_amount || 0, 'Tax');
  const status = b.status === 'unpaid' ? 'unpaid' : 'paid', recurring = b.recurring === 'monthly' ? 'monthly' : 'none';
  return { date: b.date, category_id: Number(b.category_id), payee: String(b.payee || '').trim(), description: String(b.description || '').trim(), amount: r2(amount), tax_amount: r2(tax), total: r2(amount + tax), status,
    account_id: status === 'paid' ? Number(b.account_id) || defaultAccount() : null, method: ['cash', 'bank', 'card', 'wallet', 'cheque'].includes(b.method) ? b.method : 'bank', reference: String(b.reference || '').trim(),
    due_date: status === 'unpaid' ? (b.due_date || b.date) : null, paid_on: status === 'paid' ? (b.paid_on || b.date) : null, courier_id: b.courier_id ? Number(b.courier_id) : null, recurring };
}
const syncExpenseCash = (id) => {
  run("DELETE FROM cash_ledger WHERE ref_type='expense' AND ref_id=?", id);
  const e = q1('SELECT e.*, c.name cat FROM expenses e JOIN expense_categories c ON c.id=e.category_id WHERE e.id=?', id);
  if (e && e.status === 'paid') cash(e.account_id, -e.total, 'expense', 'expense', e.id, `${e.cat}${e.payee ? ' · ' + e.payee : ''}`, e.paid_on || e.date);
};
function saveExpense(input, id) {
  const f = expenseFields(input), cols = Object.keys(f);
  return tx(() => {
    if (id) { run(`UPDATE expenses SET ${cols.map((c) => c + '=?').join(',')} WHERE id=?`, ...cols.map((c) => f[c]), Number(id)); syncExpenseCash(Number(id)); return { id: Number(id) }; }
    const eid = run(`INSERT INTO expenses(${cols.join(',')},recur_next,created_at) VALUES(${cols.map(() => '?').join(',')},?,?)`, ...cols.map((c) => f[c]), f.recurring === 'monthly' ? nextMonth(f.date) : null, now()).id;
    syncExpenseCash(eid); return { id: eid };
  });
}
function deleteExpense(id) { tx(() => { run("DELETE FROM cash_ledger WHERE ref_type='expense' AND ref_id=?", Number(id)); run('DELETE FROM expenses WHERE id=?', Number(id)); }); return { ok: true }; }
function payExpense(id, input) {
  const e = q1('SELECT * FROM expenses WHERE id=?', Number(id)); if (!e) bad('Expense not found', 404); if (e.status === 'paid') bad('This bill is already paid');
  run("UPDATE expenses SET status='paid', paid_on=?, account_id=?, method=COALESCE(?,method), reference=COALESCE(NULLIF(?,''),reference) WHERE id=?", input.paid_on || today(), Number(input.account_id) || defaultAccount(), input.method || null, input.reference || '', e.id);
  syncExpenseCash(e.id); return { ok: true };
}
const nextMonth = (d) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCMonth(x.getUTCMonth() + 1); return x.toISOString().slice(0, 10); };
// Monthly repeating expenses (rent, salaries ...) create their next copy, unpaid, when the date arrives.
function runRecurring() {
  let made = 0;
  for (const e of q("SELECT * FROM expenses WHERE recurring='monthly' AND recur_next IS NOT NULL AND recur_next <= ?", today())) {
    tx(() => {
      let due = e.recur_next;
      while (due <= today()) {
        run(`INSERT INTO expenses(date,category_id,payee,description,amount,tax_amount,total,status,method,reference,due_date,courier_id,recurring,recur_next,created_at) VALUES(?,?,?,?,?,?,?,'unpaid',?,?,?,?,'none',NULL,?)`,
          due, e.category_id, e.payee, e.description, e.amount, e.tax_amount, e.total, e.method, e.reference, due, e.courier_id, now()); made++; due = nextMonth(due);
      }
      run('UPDATE expenses SET recur_next=? WHERE id=?', due, e.id);
    });
  }
  return made;
}
function listExpenses(f = {}) {
  let sql = `SELECT e.*, c.name category, c.grp, a.name account_name, cr.name courier_name FROM expenses e JOIN expense_categories c ON c.id=e.category_id LEFT JOIN finance_accounts a ON a.id=e.account_id LEFT JOIN couriers cr ON cr.id=e.courier_id WHERE 1=1`; const p = [];
  if (f.from) { sql += ' AND e.date>=?'; p.push(f.from); } if (f.to) { sql += ' AND e.date<=?'; p.push(f.to); }
  if (f.category) { sql += ' AND e.category_id=?'; p.push(Number(f.category)); } if (f.status) { sql += ' AND e.status=?'; p.push(f.status); }
  if (f.q) { sql += ' AND (e.payee LIKE ? OR e.description LIKE ? OR e.reference LIKE ?)'; p.push(`%${f.q}%`, `%${f.q}%`, `%${f.q}%`); }
  const rows = q(sql + ' ORDER BY e.date DESC, e.id DESC LIMIT 1000', ...p);
  return { rows, total: r2(rows.reduce((a, e) => a + e.total, 0)), unpaid: r2(rows.filter((e) => e.status === 'unpaid').reduce((a, e) => a + e.total, 0)) };
}

ensureDefaults();
module.exports = { onDelivered, onFailed, rateOf, estimate, saveRates, dueLines, createSettlement, courierMoney, settlementList, settlementDetail, backfill, cash, defaultAccount, accounts, saveAccount, ledgerEntries, manualEntry,
  expenseCategories, saveCategory, saveExpense, deleteExpense, payExpense, runRecurring, listExpenses, ensureDefaults, r2, today };
