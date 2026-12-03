// Admin: couriers, courier connections, and a self-delivering vendor's own courier account.
// Only the admin can see or change any of this. Sellers never see credentials.
//
// Setting up a courier is one screen with three plain choices:
//   Manual    sellers type the tracking number
//   Automatic pick the courier; for a ready-made one only the account details (API key, token ...) are asked
//   Practice  a pretend courier for trying things out
// The technical "API request" form only appears for a courier that has no ready-made connector, tucked away for a developer.
const integBadge = (c) => {
  if (c.integration === 'manual') return '<span class="badge mute">Manual</span>';
  const name = c.integration === 'sandbox' ? 'Practice mode' : c.preset_name ? 'Connected: ' + esc(c.preset_name) : 'Connected: custom API';
  return `<span class="badge ${c.integration === 'sandbox' ? 'submitted' : 'ok'}">${name}</span>` + (c.integration !== 'sandbox' && c.last_test_ok === false ? ' <span class="badge bad">Check failed</span>' : '');
};
const KNOWN_COURIERS = [['TCS', 'TCS'], ['Leopards Courier', 'LCS'], ['M&P', 'MNP'], ['PostEx', 'PEX'], ['BlueEX', 'BLX'], ['Trax', 'TRX'], ['Call Courier', 'CLC'], ['Rider', 'RDR'], ['Swyft', 'SWF'], ['Pakistan Post', 'PKP']];

route('/couriers', async (_, qy) => {
  if (qy.status === 'vendors') return vendorCouriers();
  const list = await api(A + '/couriers'); window._couriers = list;
  return head('Couriers', 'The delivery companies sellers can use. Only you can connect a courier.', '<button class="btn ghost" data-act="syncCouriers">Check tracking now</button><button class="btn" data-act="courier">+ Add courier</button>') +
    tabs('#/couriers', '', [['', 'Couriers'], ['vendors', 'Vendor courier accounts']]) +
    `<div class="tip"><b>Manual</b>: the seller types the tracking number. <b>Connected</b>: parcels are booked with the courier automatically and delivery updates by itself. <b>Practice mode</b>: a pretend courier for trying things out. Press <b>Connect</b> next to a courier to set it up.</div>` +
    table([['Courier', (c) => `<b>${esc(c.name)}</b><br><small>Prefix ${esc(c.code)}</small>`],
      ['Parcel booking', (c) => integBadge(c) + (c.last_test_msg && c.integration !== 'manual' ? `<br><small>${esc(c.last_test_msg)}</small>` : '')],
      ['Orders', (c) => `${c.shipments}${c.live ? `<br><small>${c.live} on the way</small>` : ''}`, 'right'], ['Vendor accounts', (c) => (c.integration === 'manual' ? '—' : c.vendor_accounts), 'right'], ['Status', (c) => badge(c.active ? 'active' : 'inactive')],
      ['', (c) => `<div class="btns"><button class="btn sm" data-act="configCourier" data-id="${c.id}">${c.integration === 'manual' ? 'Connect' : 'Settings'}</button>${c.integration !== 'manual' ? `<button class="btn sm ghost" data-act="testCourier" data-id="${c.id}">Check connection</button>` : ''}<button class="btn sm ghost" data-act="toggleCourier" data-id="${c.id}">${c.active ? 'Disable' : 'Enable'}</button></div>`]], list);
});
changes.knownCourier = (el) => { const k = KNOWN_COURIERS.find((x) => x[1] === el.value), f = el.form; if (k) { f.elements.name.value = k[0]; f.elements.code.value = k[1]; } else { f.elements.name.value = ''; f.elements.code.value = ''; f.elements.name.focus(); } };
actions.courier = () => modal('Add courier', `<label>Which courier?<select name="known" data-change="knownCourier"><option value="">Another courier (type its name)</option>${KNOWN_COURIERS.map(([n, c]) => `<option value="${c}">${esc(n)}</option>`).join('')}</select></label>
  <div class="row">${field('name', 'Courier name', '', 'required')}${field('code', 'Short code (used at the start of tracking numbers)', '', 'required maxlength="8"')}</div><small>After adding it, press <b>Connect</b> to set it up.</small>`,
  async (v) => { await api(A + '/couriers', { name: v.name, code: v.code }); toast('Courier added'); }, 'Add');
actions.toggleCourier = async (d) => { await api(`${A}/couriers/${d.id}/toggle`, {}); render(); };
actions.testCourier = async (d) => { const r = await api(`${A}/couriers/${d.id}/test`, {}); toast(r.message, !r.ok); render(); };
actions.syncCouriers = async () => { const r = await api(A + '/courier-sync', {}); toast(r.busy ? 'A check is already running' : `Checked ${r.checked} parcel(s): ${r.delivered} delivered${r.failed ? `, ${r.failed} could not be checked` : ''}`); render(); };
actions.syncOrder = async (d) => { await api(`${A}/orders/${d.id}/sync`, {}); toast('Courier status refreshed'); render(); };

/* ---------- small building blocks ---------- */
const splitNames = (t) => String(t || '').split(',').map((s) => s.trim()).filter(Boolean);
const jsonText = (v) => (v == null ? '' : typeof v === 'string' ? v : JSON.stringify(v, null, 2));
const methodSelect = (name, v) => select(name, 'Method', ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].map((m) => [m, m]), v || 'POST');
const choice = (value, title, text, current) => `<label class="choice"><input type="radio" name="mode" value="${value}" ${current === value ? 'checked' : ''} data-change="modePick"><span><b>${title}</b><small>${text}</small></span></label>`;
// The account details a courier needs, in plain words with a hint of where to find each one. A saved secret shows as "saved ••••1234".
const fieldInputs = (fields, saved, values, prefix) => fields.map((f) => {
  const name = prefix + f.key, help = f.help ? `<small>${esc(f.help)}</small>` : '';
  if (f.type === 'select') return `<label>${esc(f.label)}<select name="${name}">${f.options.map(([v, t]) => `<option value="${esc(v)}" ${((values && values[f.key]) || f.default) === v ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select>${help}</label>`;
  const secret = f.secret !== false, st = saved && saved[f.key];
  return `<label>${esc(f.label)}<input name="${name}" type="${secret ? 'password' : 'text'}" autocomplete="off" value="${secret ? '' : esc((values && values[f.key]) || '')}" placeholder="${secret && st && st.set ? 'saved ' + esc(st.hint) + ' (leave blank to keep it)' : ''}">${help}</label>`;
}).join('');
const credInputs = (names, saved) => names.length ? names.map((n) => `<label>${esc(n.replace(/_/g, ' '))}<input type="password" name="secret_${esc(n)}" autocomplete="off" placeholder="${saved && saved[n] && saved[n].set ? 'saved ' + esc(saved[n].hint) + ' (leave blank to keep)' : 'not set'}"></label>`).join('') : '<small>No credentials needed.</small>';
const collect = (v, fields, prefix) => Object.fromEntries(fields.map((f) => [f.key, v[prefix + f.key] || '']));

changes.modePick = (el) => { document.querySelectorAll('#modal [data-show]').forEach((x) => { x.hidden = x.dataset.show !== el.value; }); if (el.value === 'auto') changes.servicePick($('#modal [name=service]')); };
changes.credNames = (el) => { $('#credbox').innerHTML = credInputs(splitNames(el.value), window._cc.credentials); };
// Shows the right form for the chosen courier service: ready-made (account details only) or another courier (developer form).
changes.servicePick = (el) => {
  const c = window._cc, p = c.presets.find((x) => x.key === el.value), box = $('#svcbox');
  if (p) {
    const connected = c.integration === 'api' && c.preset === p.key;
    box.innerHTML = `<div class="tip">${esc(p.summary)} You only need the details below from your <b>${esc(p.name)}</b> account. They are checked with ${esc(p.name)} when you press Save, and stored encrypted.</div>
      ${connected ? `<p class="${c.last_test_ok === false ? 'neg' : 'pos'}"><b>${c.last_test_ok === false ? '✗ Last check failed' : '✓ Connected'}</b>${c.last_test_msg ? ': ' + esc(c.last_test_msg) : ''}</p>` : ''}
      ${fieldInputs(p.fields, connected ? c.credentials : {}, connected ? c.values : {}, 'p_')}
      ${p.notes && p.notes.length ? `<ul class="steps-note muted">${p.notes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul>` : ''}
      <label style="margin-top:8px"><input type="checkbox" name="force"> Save even if the connection check fails</label>
      ${connected ? `<details><summary>Check what will be sent to ${esc(p.name)}</summary><br><div class="row">${field('preview_order', 'Order number to preview (optional)', '', 'type="number" min="1"')}</div><div class="btns"><button type="button" class="btn sm ghost" data-act="previewReq" data-id="${c.id}">Preview booking request</button><button type="button" class="btn sm ghost" data-act="testInModal" data-id="${c.id}">Check connection</button></div>${previewBox()}</details>` : ''}`;
  } else box.innerHTML = otherCourierHtml(c);
};
const previewBox = () => '<pre id="prevbox" style="white-space:pre-wrap;word-break:break-all;background:#f4f6f8;border-radius:8px;padding:10px;margin-top:10px" hidden></pre>';

/* ---------- Connect / Settings for one courier ---------- */
actions.configCourier = async (d) => {
  const c = await api(`${A}/couriers/${d.id}`); window._cc = c;
  const mode = c.integration === 'api' ? 'auto' : c.integration, cfg = c.config || {};
  const service = c.integration === 'api' ? (c.preset || 'other') : (c.suggested_preset || (c.presets[0] && 'other'));
  modal(`${c.integration === 'manual' ? 'Connect' : 'Settings for'} ${c.name}`, `<p class="muted" style="margin-top:0">How should parcels for <b>${esc(c.name)}</b> be booked?</p>
    <div class="choices">${choice('manual', 'Sellers type the tracking number', 'Nothing is connected. Sellers enter the tracking number themselves.', mode)}
      ${choice('auto', `Connect ${esc(c.name)} automatically`, 'Parcels are booked for the seller, the tracking number comes from the courier, and delivery updates by itself.', mode)}
      ${choice('sandbox', 'Practice mode', 'A pretend courier, to try everything without a real courier account.', mode)}</div>
    <div data-show="manual" hidden></div>
    <div data-show="sandbox" hidden><div class="tip">Booked parcels get a tracking number straight away, then move through <i>picked up, in transit, out for delivery, delivered</i> by themselves and the order follows.</div>
      <div class="row">${field('sandbox_minutes', 'Minutes between steps', cfg.sandbox_minutes ?? 1, 'type="number" min="0.1" step="any"')}${field('sandbox_fail_pct', '% of parcels that fail delivery', cfg.sandbox_fail_pct ?? 10, 'type="number" min="0" max="100"')}</div></div>
    <div data-show="auto" hidden>
      <label>Which courier service is this?<select name="service" data-change="servicePick">${c.presets.map((p) => `<option value="${p.key}" ${service === p.key ? 'selected' : ''}>${esc(p.name)} (ready-made)</option>`).join('')}<option value="other" ${service === 'other' || !service ? 'selected' : ''}>Another courier (needs a developer)</option></select></label>
      <div id="svcbox"></div></div>`,
  async (v) => {
    if (v.mode === 'manual') { await api(`${A}/couriers/${c.id}/integration`, { integration: 'manual' }, 'PUT'); toast(`${c.name} is manual again. Sellers type the tracking number.`); return; }
    if (v.mode === 'sandbox') { await api(`${A}/couriers/${c.id}/integration`, { integration: 'sandbox', config: { sandbox_minutes: v.sandbox_minutes, sandbox_fail_pct: v.sandbox_fail_pct } }, 'PUT'); toast('Practice mode is on'); return; }
    const p = c.presets.find((x) => x.key === v.service);
    if (p) {                                                       // ready-made connector: account details only
      const r = await api(`${A}/couriers/${c.id}/connect`, { preset: p.key, values: collect(v, p.fields, 'p_'), force: !!v.force });
      if (!r.saved) throw new Error(`${r.message} Nothing was changed.`);
      toast(r.ok ? `✓ ${r.message}` : r.message, !r.ok); return;
    }
    const payload = { integration: 'api', config: { base_url: v.base_url, credential_fields: v.credential_fields, headers: v.headers,           // another courier: the developer form
      book: { method: v.book_method, path: v.book_path, content_type: v.book_ct, body: v.book_body, tracking_path: v.book_tracking_path, label_path: v.book_label_path },
      track: { method: v.track_method, path: v.track_path, status_path: v.track_status_path }, cancel: { method: v.cancel_method, path: v.cancel_path, body: v.cancel_body },
      status_map_text: v.status_map_text, webhook: { tracking_path: v.wh_tracking, status_path: v.wh_status } }, secrets: {} };
    for (const n of splitNames(v.credential_fields)) payload.secrets[n] = v['secret_' + n] || '';
    await api(`${A}/couriers/${c.id}/integration`, payload, 'PUT'); toast('Saved. Press "Check connection" to test it.');
  }, 'Save');
  changes.modePick($(`#modal [name=mode]:checked`) || $('#modal [name=mode]'));
};

/* ---------- "Another courier": the developer form ---------- */
const EXAMPLE = {
  credential_fields: 'api_key', headers: '{\n  "Authorization": "Bearer {{api_key}}",\n  "Accept": "application/json"\n}',
  book: { method: 'POST', path: '/shipments', body: '{\n  "reference": "{{order_no}}",\n  "cod_amount": "{{cod_amount}}",\n  "weight_kg": "{{weight_kg}}",\n  "pieces": "{{pieces}}",\n  "description": "{{items_description}}",\n  "consignee": {\n    "name": "{{customer_name}}",\n    "phone": "{{customer_phone}}",\n    "address": "{{customer_address}}",\n    "city": "{{customer_city}}"\n  },\n  "pickup": {\n    "name": "{{shipper_name}}",\n    "phone": "{{pickup_phone}}",\n    "address": "{{pickup_address}}",\n    "city": "{{pickup_city}}"\n  }\n}', tracking_path: 'data.tracking_number', label_path: '' },
  track: { method: 'GET', path: '/shipments/{{tracking_no}}', status_path: 'data.status' }, cancel: { method: 'POST', path: '/shipments/{{tracking_no}}/cancel', body: '{}' },
};
function otherCourierHtml(c) {
  const cfg = c.config || {}, fresh = c.integration !== 'api' || c.preset, bk = fresh ? EXAMPLE.book : cfg.book || {}, tr = fresh ? EXAMPLE.track : cfg.track || {}, cn = fresh ? EXAMPLE.cancel : cfg.cancel || {}, wh = cfg.webhook || {};
  const names = fresh ? EXAMPLE.credential_fields : (cfg.credential_fields || []).join(', '), saved = fresh ? {} : c.credentials;
  return `<div class="tip"><b>${esc(c.name)} has no ready-made connector yet.</b> To connect it, ask the courier for its <b>API guide and API credentials</b> (couriers give these to their business customers). Then either give them to your developer, or enter them below if you can follow the guide.
    <br><br>Until then, keep it on <b>Sellers type the tracking number</b>: everything else in the marketplace works the same.</div>
    <details><summary><b>Developer setup</b> (for someone who has the courier's API guide)</summary><br>
      <p class="muted">${fresh ? 'The values shown are only an <b>example layout</b>: replace every one with what the courier\'s guide says.' : ''}</p>
      <details open><summary><b>1. Connection</b></summary><br>${field('base_url', 'API base URL', fresh ? '' : cfg.base_url || '', 'placeholder="https://api.yourcourier.com"')}
        ${field('credential_fields', 'Credential names, separated by commas (their values are asked below)', names, 'data-change="credNames" placeholder="api_key, account_no"')}
        <div id="credbox">${credInputs(splitNames(names), saved)}</div><small>Credentials are stored encrypted and are never shown again.</small>
        <label>Headers sent with every request (JSON)<textarea name="headers" rows="4" spellcheck="false">${esc(jsonText(fresh ? '' : cfg.headers) || (fresh ? EXAMPLE.headers : ''))}</textarea></label></details><br>
      <details open><summary><b>2. Book a parcel</b></summary><br><div class="row">${methodSelect('book_method', bk.method)}${field('book_path', 'Path', bk.path || '', 'placeholder="/shipments"')}${select('book_ct', 'Body format', [['json', 'JSON'], ['form', 'Form fields']], bk.content_type)}</div>
        <label>Request body (JSON)<textarea name="book_body" rows="10" spellcheck="false">${esc(jsonText(bk.body))}</textarea></label>
        <div class="row">${field('book_tracking_path', 'Where the tracking number is in the response', bk.tracking_path || '', 'placeholder="data.tracking_number"')}${field('book_label_path', 'Where the label link is (optional)', bk.label_path || '')}</div></details><br>
      <details><summary><b>3. Track a parcel</b> (so deliveries update by themselves)</summary><br><div class="row">${methodSelect('track_method', tr.method || 'GET')}${field('track_path', 'Path', tr.path || '', 'placeholder="/shipments/{{tracking_no}}"')}${field('track_status_path', 'Where the status text is in the response', tr.status_path || '', 'placeholder="data.status"')}</div>
        <label>Status wording (optional, one per line: <code>courier text = meaning</code>)<textarea name="status_map_text" rows="4" spellcheck="false" placeholder="with rider = out_for_delivery&#10;delivered to customer = delivered">${esc(fresh ? '' : cfg.status_map_text || '')}</textarea></label>
        <small>Meanings: ${c.statuses.join(', ')}. Common wording such as "Delivered", "Out for delivery" or "Returned" is recognised without this.</small></details><br>
      <details><summary><b>4. Cancel a booking</b> (optional)</summary><br><div class="row">${methodSelect('cancel_method', cn.method)}${field('cancel_path', 'Path', cn.path || '', 'placeholder="/shipments/{{tracking_no}}/cancel"')}</div>
        <label>Request body (JSON, optional)<textarea name="cancel_body" rows="3" spellcheck="false">${esc(jsonText(cn.body))}</textarea></label></details><br>
      <details><summary><b>5. Webhook</b> (optional: the courier pushes status changes to you)</summary><br>
        <p class="muted">Give the courier this address. It must send JSON and include the secret.</p><div id="whbox"><button type="button" class="btn sm ghost" data-act="whShow" data-id="${c.id}">${c.has_webhook_secret ? 'Show webhook address' : 'Create webhook address'}</button></div><br>
        <div class="row">${field('wh_tracking', 'Where the tracking number is in what the courier sends', wh.tracking_path || '', 'placeholder="cn_number"')}${field('wh_status', 'Where the status text is', wh.status_path || '', 'placeholder="status"')}</div></details><br>
      <details><summary><b>Preview and test</b></summary><br><p class="muted">Save first. Preview shows the exact booking request for an order with your credentials hidden. Nothing is sent to the courier.</p>
        <div class="row">${field('preview_order', 'Order number (optional)', '', 'type="number" min="1"')}</div><div class="btns"><button type="button" class="btn sm ghost" data-act="previewReq" data-id="${c.id}">Preview booking request</button><button type="button" class="btn sm ghost" data-act="testInModal" data-id="${c.id}">Check connection</button></div>${previewBox()}</details>
      <details><summary>Values you can use in requests</summary><p class="muted">Write them as <code>{{name}}</code>: ${c.known.map((k) => `<code>${k}</code>`).join(', ')}, plus your credential names. Use <code>{{tracking_no}}</code> only when tracking or cancelling.</p></details>
    </details>`;
}
actions.whShow = async (d) => {
  const r = await api(`${A}/couriers/${d.id}/webhook-secret`, {}), url = `${location.origin}${r.path}?secret=${r.secret}`;
  $('#whbox').innerHTML = `<label>Webhook address (keep it private)<input readonly value="${esc(url)}" onclick="this.select()"></label><small>Or send the secret in an <code>X-Webhook-Secret</code> header. Use https in production.</small><br><button type="button" class="btn sm danger" data-act="whNew" data-id="${d.id}">Create a new secret</button>`;
};
actions.whNew = async (d) => { if (!(await ask('The old webhook address will stop working. Give the courier the new one.', 'Create new secret', true))) return; const r = await api(`${A}/couriers/${d.id}/webhook-secret`, { regenerate: true }); $('#whbox input').value = `${location.origin}${r.path}?secret=${r.secret}`; toast('New secret created'); };
actions.previewReq = async (d) => {
  const box = $('#prevbox'); try { const r = await api(`${A}/couriers/${d.id}/preview`, { order_id: $('#modal [name=preview_order]').value || undefined }); box.textContent = `Order ${r.order_no}\n${r.method} ${r.url}\n\nHeaders\n${JSON.stringify(r.headers || {}, null, 2)}\n\nBody\n${JSON.stringify(r.body, null, 2)}`; } catch (e) { box.textContent = e.message; }
  box.hidden = false;
};
actions.testInModal = async (d) => { const box = $('#prevbox'); try { const r = await api(`${A}/couriers/${d.id}/test`, {}); box.textContent = (r.ok ? '✓ ' : '✗ ') + r.message; } catch (e) { box.textContent = '✗ ' + e.message; } box.hidden = false; };

/* ---------- A self-delivering vendor's own courier account ---------- */
async function vendorCouriers() {
  const d = await api(A + '/vendor-couriers'); window._vc = d;
  return head('Couriers', 'Vendor courier accounts: for vendors who deliver with their own logistics', '<button class="btn" data-act="vendorAccount">+ Connect a vendor account</button>') +
    tabs('#/couriers', 'vendors', [['', 'Couriers'], ['vendors', 'Vendor courier accounts']]) +
    `<div class="tip">A vendor who delivers with its own logistics can ship with a courier account of its own. Connect that account here and the vendor's parcels are booked through <b>their</b> account (their rates, their contract), while tracking still updates the order automatically. Only you can add or change these accounts; the vendor never sees the details.</div>` +
    table([['Vendor', (a) => `<b>${esc(a.shop_name)}</b>`], ['Courier', (a) => `${esc(a.courier_name)}<br>${integBadge({ integration: a.integration, last_test_ok: null, preset_name: null })}`], ['Account', (a) => esc(a.label || '—')],
      ['Details', (a) => a.fields.length ? a.fields.map((f) => `${esc(f.label)}: ${f.secret === false || f.type === 'select' ? esc((a.values[f.key] ?? '') || '—') : a.credentials[f.key] && a.credentials[f.key].set ? esc(a.credentials[f.key].hint) : '<span class="neg">missing</span>'}`).join('<br>') : '—'],
      ['Status', (a) => badge(a.active ? 'active' : 'inactive') + (a.last_test_ok === true ? ' <span class="badge ok">Connected</span>' : a.last_test_ok === false ? ' <span class="badge bad">Check failed</span>' : '') + (a.last_test_msg ? `<br><small>${esc(a.last_test_msg)}</small>` : '')],
      ['', (a) => `<div class="btns"><button class="btn sm ghost" data-act="vendorAccount" data-id="${a.id}">Edit</button><button class="btn sm ghost" data-act="testVendor" data-id="${a.id}">Check connection</button><button class="btn sm ghost" data-act="toggleVendor" data-id="${a.id}">${a.active ? 'Disable' : 'Enable'}</button><button class="btn sm danger" data-act="removeVendor" data-id="${a.id}">Remove</button></div>`]],
      d.accounts, d.vendors.length ? 'No vendor courier accounts yet.' : 'No vendor delivers with its own logistics yet. Set a vendor to "Seller\'s own logistics" in Sellers › Terms first.');
}
changes.vendorCourier = (el) => { const c = window._vc.couriers.find((x) => x.id == el.value), s = window._vcSaved && window._vcSaved[c && c.id]; $('#vcreds').innerHTML = c ? (c.fields.length ? fieldInputs(c.fields, s && s.credentials, s && s.values, 'vsecret_') : '<small>No details needed for this courier.</small>') : ''; };
actions.vendorAccount = (d) => {
  const vc = window._vc, acc = d.id ? vc.accounts.find((a) => a.id == d.id) : null;
  if (!acc && !vc.vendors.length) return toast('No vendor delivers with its own logistics yet. Set it in Sellers › Terms first.', true);
  if (!vc.couriers.length) return toast('Connect a courier first (Couriers › Connect).', true);
  window._vcSaved = acc ? { [acc.courier_id]: { credentials: acc.credentials, values: acc.values } } : {};
  modal(acc ? 'Edit vendor courier account' : 'Connect a vendor courier account', `${acc ? `<p><b>${esc(acc.shop_name)}</b> · ${esc(acc.courier_name)}</p><input type="hidden" name="seller_id" value="${acc.seller_id}"><input type="hidden" name="courier_id" value="${acc.courier_id}">`
      : select('seller_id', 'Vendor (delivers with its own logistics)', vc.vendors.map((v) => [v.id, v.shop_name])) + `<label>Courier<select name="courier_id" data-change="vendorCourier">${vc.couriers.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join('')}</select></label>`}
    ${field('label', 'Account label (for your reference)', acc ? acc.label : '')}<div id="vcreds"></div><small>Enter the details of the <b>vendor's own</b> account with this courier. They are stored encrypted.</small>`,
  async (v) => {
    const c = vc.couriers.find((x) => x.id == v.courier_id);
    await api(A + '/vendor-couriers', { seller_id: v.seller_id, courier_id: v.courier_id, label: v.label, secrets: collect(v, c.fields, 'vsecret_') }); toast('Vendor courier account saved');
  }, 'Save');
  const sel = $('#modal [name=courier_id]'); if (sel.tagName === 'SELECT') changes.vendorCourier(sel); else { const c = vc.couriers.find((x) => x.id == acc.courier_id); $('#vcreds').innerHTML = fieldInputs(c.fields, acc.credentials, acc.values, 'vsecret_'); }
};
actions.testVendor = async (d) => { const r = await api(`${A}/vendor-couriers/${d.id}/test`, {}); toast(r.message, !r.ok); render(); };
actions.toggleVendor = async (d) => { await api(`${A}/vendor-couriers/${d.id}/toggle`, {}); render(); };
actions.removeVendor = async (d) => { if (!(await ask('Remove this courier account? New parcels of this vendor will go back to manual tracking. Parcels already booked keep updating.', 'Remove', true))) return; await api(`${A}/vendor-couriers/${d.id}/remove`, {}); toast('Removed'); render(); };
