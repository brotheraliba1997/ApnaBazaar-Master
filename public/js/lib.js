// Small shared toolkit for the three apps: API calls, router, tables, modals, charts.
const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = (n) => (n < 0 ? '-' : '') + 'Rs. ' + Math.abs(Number(n || 0)).toLocaleString('en-PK', { minimumFractionDigits: Number.isInteger(Number(n || 0)) ? 0 : 2, maximumFractionDigits: 2 });
const dt = (s) => (s ? new Date(s).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—');
const day = (s) => (s ? new Date(s).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—');
const label = (s) => String(s || '').replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
const qs = (o) => { const p = new URLSearchParams(); for (const [k, v] of Object.entries(o)) if (v !== '' && v != null) p.set(k, v); const s = p.toString(); return s ? '?' + s : ''; };

async function api(path, body, method) {
  const opt = { method: method || (body ? 'POST' : 'GET'), headers: {} };
  if (body) { opt.headers['Content-Type'] = 'application/json'; opt.body = JSON.stringify(body); }
  const r = await fetch(path, opt);
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(j.error || 'Request failed'); e.status = r.status; throw e; }
  return j;
}

function toast(msg, isError) {
  const t = document.createElement('div');
  t.className = 'toast' + (isError ? ' err' : ''); t.textContent = msg;
  document.body.appendChild(t); setTimeout(() => t.remove(), 3800);
}
const TONE = { pending: 'warn', ready_to_ship: 'info', shipped: 'info', delivered: 'ok', cancelled: 'bad', failed_delivery: 'bad', returned: 'mute',
  submitted: 'info', active: 'ok', inactive: 'mute', rejected: 'bad', suspended: 'bad', paid: 'ok', requested: 'warn', refunded: 'ok', return_requested: 'warn', return_rejected: 'bad' };
const badge = (s, text) => `<span class="badge ${TONE[s] || 'mute'}">${esc(text || label(s))}</span>`;
const stars = (n) => `<span class="stars" title="${n || 0} / 5">${'★'.repeat(Math.round(n || 0))}<i>${'★'.repeat(5 - Math.round(n || 0))}</i></span>`;
const thumb = (src, name, cls = '') => src
  ? `<img class="thumb ${cls}" src="${esc(src)}" alt="" loading="lazy">`
  : `<span class="thumb ph ${cls}" style="--h:${[...String(name || '?')].reduce((a, c) => a + c.charCodeAt(0), 0) % 360}">${esc(String(name || '?').trim()[0].toUpperCase())}</span>`;

// cols: [[heading, row => html, optional css class]]
function table(cols, rows, empty = 'Nothing here yet.') {
  if (!rows.length) return `<div class="empty">${esc(empty)}</div>`;
  return `<div class="tablewrap"><table><thead><tr>${cols.map((c) => `<th class="${c[2] || ''}">${c[0]}</th>`).join('')}</tr></thead><tbody>${
    rows.map((r) => `<tr>${cols.map((c) => `<td class="${c[2] || ''}">${c[1](r) ?? ''}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
}
const tabs = (base, current, items) => `<div class="tabs">${items.map(([v, text, n]) =>
  `<a href="${base}${v ? (base.includes('?') ? '&' : '?') + 'status=' + v : ''}" class="${(current || '') === v ? 'on' : ''}">${esc(text)}${n != null ? ` <b>${n}</b>` : ''}</a>`).join('')}</div>`;
const stat = (title, value, sub = '', tone = '') => `<div class="stat ${tone}"><span>${esc(title)}</span><strong>${value}</strong><small>${sub}</small></div>`;
const field = (name, text, value = '', attrs = '') => `<label>${esc(text)}<input name="${name}" value="${esc(value)}" ${attrs}></label>`;
const select = (name, text, options, value) => `<label>${esc(text)}<select name="${name}">${options.map(([v, t]) => `<option value="${esc(v)}" ${String(v) === String(value) ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select></label>`;

function barChart(series, key = 'revenue') {
  const max = Math.max(1, ...series.map((s) => s[key]));
  return `<div class="chart">${series.map((s) => `<div class="bar" title="${day(s.d)}: ${money(s.revenue)} · ${s.orders} orders">
    <i style="height:${Math.max(2, (s[key] / max) * 100)}%"></i><span>${s.d.slice(8)}</span></div>`).join('')}</div>`;
}
function timeline(events) {
  return `<ul class="timeline">${events.map((e) => `<li><b>${esc(label(e.status))}</b><span>${esc(e.note)}</span><small>${dt(e.created_at)}</small></li>`).join('')}</ul>`;
}

// Settlement documents, shown identically in the admin panel and the seller's portal.
//   payout  = orders delivered by marketplace logistics: marketplace pays the seller
//   invoice = orders delivered by the seller's own logistics: seller pays the marketplace its commission
const DOC_STATUS = { payout: { pending: 'Processing', paid: 'Paid' }, invoice: { pending: 'Unpaid', submitted: 'Payment submitted', paid: 'Paid' } };
const TERMS = { marketplace: 'Marketplace logistics · paid by payout', self: 'Own logistics · pays commission by invoice' };
function settlementDoc(d) {
  const inv = d.kind === 'invoice', who = (l) => l.order_no ? `<b>${esc(l.order_no)}</b>${l.tracking_no ? `<br><small>${esc(l.tracking_no)}</small>` : ''}` : esc(l.note);
  const cols = inv
    ? [['Order', who], ['Delivered', (l) => day(l.delivered_at)], ['Customer', (l) => esc(l.ship_name || '')], ['Order value<br><small>collected by seller</small>', (l) => l.order_no ? money(l.order_value) : '', 'right'],
      ['Rate', (l) => l.rate != null ? l.rate + '%' : '', 'right'], ['Commission', (l) => money(-l.commission), 'right'], ['Tax on commission', (l) => money(-(l.tax || 0)), 'right'], ['Total due', (l) => `<b>${money(-l.net)}</b>`, 'right']]
    : [['Order', who], ['Delivered', (l) => day(l.delivered_at)], ['Item value', (l) => money(l.sale), 'right'], ['Commission', (l) => money(l.commission), 'right'], ['Payment fee', (l) => money(l.fees), 'right'],
      ['Tax on fees', (l) => money(l.tax || 0), 'right'], ['Delivery / return charges', (l) => money(l.charges || 0), 'right'], ['Refunds / adj.', (l) => money(l.refunds + l.adjustments), 'right'], ['Net payable', (l) => `<b>${money(l.net)}</b>`, 'right']];
  return `<div class="card" style="max-width:900px"><div class="pagehead"><div><h2 style="font-size:20px;margin:0">${inv ? 'Commission Invoice' : 'Payout Statement'} ${esc(d.doc_no)}</h2>
      <span class="muted">${inv ? `From <b>${esc(d.site_name)}</b> to <b>${esc(d.shop_name)}</b>` : `From <b>${esc(d.site_name)}</b>, payable to <b>${esc(d.shop_name)}</b>`}</span></div>
      <div class="right">${badge(d.status, DOC_STATUS[d.kind][d.status])}<br><strong style="font-size:22px">${money(d.amount)}</strong></div></div>
    <dl class="kv"><dt>Issued</dt><dd>${day(d.created_at)}</dd><dt>Orders delivered</dt><dd>${day(d.period_from)} – ${day(d.period_to)} (${d.lines.filter((l) => l.order_no).length} orders)</dd>
      <dt>Seller</dt><dd>${esc(d.shop_name)}, ${esc(d.warehouse_address || d.city || '')}${d.cnic ? ' · CNIC/NTN ' + esc(d.cnic) : ''}</dd>
      ${inv ? '' : `<dt>Paid into</dt><dd>${d.bank_account ? `${esc(d.bank_name)} · ${esc(d.bank_title)} · ${esc(d.bank_account)}` : 'No bank account added'}</dd>`}
      ${d.seller_ref ? `<dt>Seller payment ref</dt><dd>${esc(d.seller_ref)} (${dt(d.submitted_at)})</dd>` : ''}${d.status === 'paid' ? `<dt>${inv ? 'Received' : 'Paid'}</dt><dd>${dt(d.paid_at)} · Ref ${esc(d.reference)}</dd>` : ''}</dl><br>
    ${table(cols, d.lines)}<p class="right" style="font-size:17px"><b>${inv ? 'Total commission payable to ' + esc(d.site_name) : 'Total payable to seller'}: ${money(d.amount)}</b></p>
    <small>${inv ? 'These orders were delivered and collected by the seller. Commission is charged on the item value of each delivered order.' : 'These orders were delivered and collected by marketplace logistics. Commission and fees are deducted before payout.'}</small></div>`;
}

/* ---------- reports: date range bar, table, CSV ---------- */
const isoDay = (d) => d.toISOString().slice(0, 10);
const PERIODS = () => { const t = new Date(), y = t.getUTCFullYear(), m = t.getUTCMonth(), d = (n) => isoDay(new Date(Date.now() - n * 864e5));
  return [['Today', isoDay(t), isoDay(t)], ['Last 7 days', d(6), isoDay(t)], ['Last 30 days', d(29), isoDay(t)], ['This month', isoDay(new Date(Date.UTC(y, m, 1))), isoDay(t)], ['Last month', isoDay(new Date(Date.UTC(y, m - 1, 1))), isoDay(new Date(Date.UTC(y, m, 0)))],
    ['This year', isoDay(new Date(Date.UTC(y, 0, 1))), isoDay(t)]]; };
// Date range + optional vendor filter. `path` is the page the filter applies to (a hash route such as /reports/sales_daily).
function rangeBar(path, qy, vendors) {
  const from = qy.from || isoDay(new Date(Date.now() - 29 * 864e5)), to = qy.to || isoDay(new Date());
  return `<form class="filters noprint" data-form="range" data-path="${esc(path)}"><div class="pills">${PERIODS().map(([n, a, b]) => `<a class="btn sm ghost" href="#${path}${qs({ from: a, to: b, seller: qy.seller })}">${n}</a>`).join('')}</div>
    ${field('from', 'From', from, 'type="date"')}${field('to', 'To', to, 'type="date"')}${vendors ? select('seller', 'Vendor', [['', 'All vendors'], ...vendors.map((v) => [v.id, v.shop_name])], qy.seller) : ''}<button class="btn ghost">Show</button></form>`;
}
const cell = (c, v) => v == null || v === '' ? '' : c.type === 'money' ? money(v) : c.type === 'int' ? Number(v).toLocaleString('en-PK') : c.type === 'pct' ? v + '%' : c.type === 'num' ? v : c.type === 'date' ? esc(String(v).slice(0, 10)) : /^(status|kind)$/.test(c.key) ? badge(String(v).toLowerCase().replace(/\s+/g, '_'), label(v)) : esc(v);
function reportTable(rep) {
  if (!rep.rows.length) return '<div class="empty">No data for this period.</div>';
  const cols = rep.columns, num = (c) => ['money', 'int', 'pct', 'num'].includes(c.type);
  const body = rep.rows.map((r) => `<tr>${cols.map((c) => `<td class="${num(c) ? 'right' : ''}">${cell(c, r[c.key])}</td>`).join('')}</tr>`).join('');
  const hasTotals = cols.some((c) => c.sum), foot = hasTotals ? `<tfoot><tr>${cols.map((c, i) => `<td class="${num(c) ? 'right' : ''}"><b>${i === 0 ? 'Total' : c.sum ? cell(c, rep.totals[c.key]) : ''}</b></td>`).join('')}</tr></tfoot>` : '';
  return `<div class="tablewrap"><table><thead><tr>${cols.map((c) => `<th class="${num(c) ? 'right' : ''}">${esc(c.label)}</th>`).join('')}</tr></thead><tbody>${body}</tbody>${foot}</table></div>`;
}
// Downloads a report as a CSV file that opens in Excel.
function downloadCsv(name, columns, rows, totals) {
  const esc2 = (v) => { const s = String(v == null ? '' : v); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  const lines = [columns.map((c) => esc2(c.label)).join(',')];
  for (const r of rows) lines.push(columns.map((c) => esc2(r[c.key])).join(','));
  if (totals && Object.keys(totals).length) lines.push(columns.map((c, i) => esc2(i === 0 ? 'Total' : totals[c.key] ?? '')).join(','));
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' })); a.download = name + '.csv'; document.body.appendChild(a); a.click(); a.remove();
}
// Small, safe formatting for CMS pages: # headings, **bold**, _italic_, [links](https://...), - lists, 1. lists. Everything is escaped first.
function markdown(src) {
  const inline = (t) => esc(t).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/(^|[\s(])_(.+?)_(?=[\s).,!?]|$)/g, '$1<i>$2</i>')
    .replace(/\[([^\]]+)\]\((https:\/\/[^\s)]+|#\/[^\s)]*|mailto:[^\s)]+|tel:[^\s)]+)\)/g, (_, a, u) => `<a href="${u}"${u.startsWith('http') ? ' target="_blank" rel="noopener"' : ''}>${a}</a>`);
  const out = []; let list = null;
  const close = () => { if (list) { out.push(`</${list}>`); list = null; } };
  for (const line of String(src || '').split(/\r?\n/)) {
    let m;
    if ((m = /^(#{1,3})\s+(.*)$/.exec(line))) { close(); out.push(`<h${m[1].length + 1}>${inline(m[2])}</h${m[1].length + 1}>`); }
    else if ((m = /^\s*[-*]\s+(.*)$/.exec(line))) { if (list !== 'ul') { close(); out.push('<ul>'); list = 'ul'; } out.push(`<li>${inline(m[1])}</li>`); }
    else if ((m = /^\s*\d+\.\s+(.*)$/.exec(line))) { if (list !== 'ol') { close(); out.push('<ol>'); list = 'ol'; } out.push(`<li>${inline(m[1])}</li>`); }
    else if (!line.trim()) close();
    else { close(); out.push(`<p>${inline(line)}</p>`); }
  }
  close(); return out.join('');
}

// Courier booking details for an order. `syncId` shows a "Refresh status" button (an app defines actions.syncOrder).
const SHIP_TONE = { booked: 'warn', picked_up: 'info', in_transit: 'info', out_for_delivery: 'info', delivered: 'ok', undelivered: 'bad', returned: 'bad', cancelled: 'mute' };
const shipmentCard = (s, syncId) => `<div class="card"><h2>Courier booking</h2><dl class="kv"><dt>Courier</dt><dd>${esc(s.courier)} ${s.integration === 'sandbox' ? badge('submitted', 'Sandbox') : ''}</dd>
  <dt>Tracking no</dt><dd><b>${esc(s.tracking_no)}</b></dd><dt>Booked with</dt><dd>${s.account === 'seller' ? "The seller's own courier account" : 'Marketplace courier account'}</dd>
  <dt>Courier status</dt><dd>${esc(s.last_status_text || '—')} <span class="badge ${SHIP_TONE[s.status] || 'mute'}">${esc(s.status_label)}</span></dd><dt>Last checked</dt><dd>${dt(s.last_checked_at)}</dd>
  ${s.error ? `<dt>Problem</dt><dd class="neg">${esc(s.error)}</dd>` : ''}${s.label_url ? `<dt>Courier label</dt><dd><a href="${esc(s.label_url)}" target="_blank" rel="noopener">Open label</a></dd>` : ''}</dl>
  ${syncId ? `<button class="btn sm ghost" data-act="syncOrder" data-id="${syncId}">Refresh status</button>` : ''}</div>`;

// Modal with a form. onSubmit gets the form values as an object; throw to keep it open.
function modal(title, body, onSubmit, submitText = 'Save') {
  closeModal();
  const m = document.createElement('div'); m.className = 'modal-bg'; m.id = 'modal';
  m.innerHTML = `<form class="modal"><header><h3>${esc(title)}</h3><button type="button" class="x" data-close>×</button></header>
    <div class="modal-body">${body}</div>
    <footer><button type="button" class="btn ghost" data-close>Close</button>${onSubmit ? `<button class="btn">${esc(submitText)}</button>` : ''}</footer></form>`;
  m.addEventListener('click', (e) => { if (e.target === m || e.target.closest('[data-close]')) closeModal(); });
  m.querySelector('form').addEventListener('submit', async (e) => {
    e.preventDefault(); if (!onSubmit) return;
    const btn = e.target.querySelector('footer .btn:not(.ghost)'); btn.disabled = true;
    try { await onSubmit(formObj(e.target)); closeModal(); render(); } catch (err) { toast(err.message, true); btn.disabled = false; }
  });
  document.body.appendChild(m);
  const first = m.querySelector('input:not([type=hidden]),select,textarea'); if (first) first.focus();
}
const closeModal = () => { const m = $('#modal'); if (m) m.remove(); };
function formObj(form) {
  const o = {};
  for (const el of form.elements) {
    if (!el.name) continue;
    if (el.type === 'radio') { if (el.checked) o[el.name] = el.value; continue; }       // only the chosen radio counts
    o[el.name] = el.type === 'checkbox' ? el.checked : el.value;
  }
  return o;
}
// Reads a photo and shrinks big ones in the browser (max 1400px JPEG) so uploads stay small and fast.
async function fileToDataUrl(file, max = 1400) {
  if (!/^image\/(png|jpeg|webp|gif)$/.test(file.type)) throw new Error('Please choose a PNG, JPG, WEBP or GIF image');
  const raw = await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(file); });
  if (file.type === 'image/gif') return raw;
  const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('This image could not be read')); i.src = raw; });
  const k = Math.min(1, max / Math.max(img.width, img.height));
  if (k === 1 && file.size < 500e3) return raw;
  const c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
  const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.85);
}
const parseImages = (p) => { try { const a = JSON.parse(p.images || '[]'); return a.length ? a : p.image ? [p.image] : []; } catch { return p.image ? [p.image] : []; } };
const lines = (text) => String(text || '').split(/\r?\n/).map((s) => s.trim()).filter(Boolean);

// Document photo picker (CNIC, cheque): keeps the resized photo in a hidden input and shows a preview.
const docField = (name, text, current, required) => `<label class="docpick">${esc(text)}<span class="docprev" id="prev_${name}">${current ? `<img src="${esc(current)}" alt="">` : '<i>No photo selected</i>'}</span>
  <input type="file" accept="image/png,image/jpeg,image/webp" data-change="docPick" data-target="${name}" ${required ? 'required' : ''}><input type="hidden" name="${name}"></label>`;
const changes = {
  docPick: async (el) => { const f = el.files[0]; if (!f) return; const url = await fileToDataUrl(f); el.form.elements[el.dataset.target].value = url; $('#prev_' + el.dataset.target).innerHTML = `<img src="${url}" alt="">`; },
};
document.addEventListener('change', async (e) => {
  const el = e.target.closest && e.target.closest('[data-change]'); if (!el || !changes[el.dataset.change]) return;
  try { await changes[el.dataset.change](el); } catch (err) { el.value = ''; toast(err.message, true); }
});

// Hash router: route('/orders/:id', async (params, query) => html)
const routes = [], actions = {}, forms = {};
forms.range = (v, f) => { location.hash = f.dataset.path + qs({ from: v.from, to: v.to, seller: v.seller }); };   // date range bar of the reports
const route = (pattern, fn) => routes.push({ keys: (pattern.match(/:\w+/g) || []).map((k) => k.slice(1)), re: new RegExp('^' + pattern.replace(/:\w+/g, '([^/]+)') + '$'), fn });
let onAuthFail = () => {}, afterRender = () => {};
// Tab title follows the page heading ("Orders · Seller Centre"); the first title the page loaded with is the base.
let BASE_TITLE = null;
function setTitle(path) {
  if (BASE_TITLE === null) BASE_TITLE = document.title;
  const h = $('#view h1') || $('#view .sechead h2');
  document.title = h && path !== '/' && h.textContent.trim() ? `${h.textContent.trim()} · ${BASE_TITLE}` : BASE_TITLE;
}
// Shows a thin progress bar while a page loads, so slow connections never look frozen.
async function render() {
  document.body.classList.add('busy');
  try { await renderRoute(); } finally { document.body.classList.remove('busy'); }
}
async function renderRoute() {
  const [pathPart, queryPart] = (location.hash.slice(1) || '/').split('?');
  const query = Object.fromEntries(new URLSearchParams(queryPart || ''));
  const view = $('#view'); if (!view) return;
  for (const r of routes) {
    const m = r.re.exec(pathPart); if (!m) continue;
    try { view.innerHTML = await r.fn(Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])])), query); }
    catch (e) { if (e.status === 401) return onAuthFail(); view.innerHTML = `<div class="empty">${esc(e.message)}</div>`; }
    setTitle(pathPart); afterRender(pathPart); return;
  }
  view.innerHTML = '<div class="empty" style="padding:50px 20px"><div style="font-size:48px">🧭</div><h2>Page not found</h2><p>That page does not exist or has moved.</p><a class="btn" href="#/">Go back to the start</a></div>';
  setTitle('/x');
}
window.addEventListener('hashchange', () => { closeModal(); document.body.classList.remove('navopen'); render(); window.scrollTo(0, 0); });
// Buttons are disabled while their action runs, so a double click can never send an order or payment twice.
document.addEventListener('click', async (e) => {
  const el = e.target.closest('[data-act]'); if (!el || !actions[el.dataset.act]) return;
  e.preventDefault();
  if (el.disabled) return;
  const btn = el.tagName === 'BUTTON' ? el : null; if (btn) btn.disabled = true;
  try { await actions[el.dataset.act](el.dataset, el); } catch (err) { if (err.status === 401) onAuthFail(); else toast(err.message, true); }
  finally { if (btn) btn.disabled = false; }
});
document.addEventListener('submit', async (e) => {
  const name = e.target.dataset && e.target.dataset.form; if (!name || !forms[name]) return;
  e.preventDefault();
  const btns = [...e.target.querySelectorAll('button:not([type=button])')]; btns.forEach((b) => { b.disabled = true; });
  try { await forms[name](formObj(e.target), e.target); } catch (err) { if (err.status === 401) onAuthFail(); else toast(err.message, true); }
  finally { btns.forEach((b) => { b.disabled = false; }); }
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeModal(); });
// A broken product photo falls back to a placeholder instead of a broken-image icon.
document.addEventListener('error', (e) => {
  const img = e.target; if (!img || img.tagName !== 'IMG') return;
  if (img.closest('.pimg')) img.replaceWith(Object.assign(document.createElement('span'), { textContent: '🛍' })); else img.style.visibility = 'hidden';
}, true);
actions.navToggle = () => document.body.classList.toggle('navopen');
const greet = (name) => { const h = new Date().getHours(); return `Good ${h < 12 ? 'morning' : h < 18 ? 'afternoon' : 'evening'}, ${String(name || '').split(' ')[0]}`; };
// Styled replacement for the browser's confirm() box. Resolves true when the person confirms.
function ask(text, okText = 'Confirm', danger = false) {
  return new Promise((resolve) => {
    closeModal();
    const m = document.createElement('div'); m.className = 'modal-bg'; m.id = 'modal';
    m.innerHTML = `<div class="modal" style="max-width:440px" role="alertdialog" aria-modal="true"><div class="modal-body"><h3 style="margin-bottom:8px">Are you sure?</h3><p style="margin:0">${esc(text)}</p></div>
      <footer><button type="button" class="btn ghost" data-v="0">Cancel</button><button type="button" class="btn ${danger ? 'red' : ''}" data-v="1">${esc(okText)}</button></footer></div>`;
    const done = (v) => { m.remove(); document.removeEventListener('keydown', onKey); resolve(v); };
    const onKey = (e) => { if (e.key === 'Escape') done(false); };
    m.addEventListener('click', (e) => { const b = e.target.closest('[data-v]'); if (b) done(b.dataset.v === '1'); else if (e.target === m) done(false); });
    document.addEventListener('keydown', onKey); document.body.appendChild(m); m.querySelector('[data-v="1"]').focus();
  });
}

// Shared login screen for the seller and admin apps.
function loginScreen(role, title, demo, extra = '') {
  document.body.innerHTML = `<div class="login"><form data-form="login" class="card">
    <h1>${esc(title)}</h1><p class="muted">Sign in to continue</p>
    ${field('email', 'Email', '', 'type="email" required')}${field('password', 'Password', '', 'type="password" required')}
    <button class="btn wide">Sign in</button>
    <p class="hint" id="demohint" hidden>Demo account: <b>${esc(demo)}</b> &nbsp;·&nbsp; password: <b>${role}123</b> <a href="#" data-act="fillDemo" data-email="${esc(demo)}" data-pw="${role}123">Fill in</a></p>
    ${extra}</form></div>`;
  api('/api/site').then((s) => { if (s.demo && $('#demohint')) $('#demohint').hidden = false; }).catch(() => {});
  forms.login = async (v) => { await api('/api/auth/login', { ...v, role }); location.reload(); };
  actions.fillDemo = (d) => { $('[name=email]').value = d.email; $('[name=password]').value = d.pw; };
}
// "Change password" card used in the admin and seller settings pages.
const passwordCard = (prefix) => `<form data-form="password" data-url="${prefix}/password" class="card" style="max-width:640px;margin-top:16px"><h2>Change password</h2>
  <div class="row">${field('current', 'Current password', '', 'type="password" required autocomplete="current-password"')}${field('password', 'New password (min 8 characters)', '', 'type="password" required minlength="8" autocomplete="new-password"')}</div>
  <button class="btn ghost">Update password</button></form>`;
forms.password = async (v, form) => { await api(form.dataset.url, v); form.reset(); toast('Password changed'); };
actions.logout = async (d) => { await api('/api/auth/logout', { role: d.role }); location.hash = ''; location.reload(); };
