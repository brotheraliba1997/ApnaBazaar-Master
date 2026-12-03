// CSV reading and writing that opens cleanly in Excel and cannot be used to smuggle spreadsheet formulas.
const BOM = '﻿';

// A text cell that starts with = + - @ would be run as a formula by Excel. Prefix it with an apostrophe (numbers are left alone).
const guard = (s) => (/^[=+\-@\t\r]/.test(s) ? "'" + s : s);
const unguard = (s) => (/^'[=+\-@]/.test(s) ? s.slice(1) : s);   // reverse of guard, for files exported by this system and imported again
function cell(v) {
  if (v == null) return '';
  const s = typeof v === 'number' ? String(v) : typeof v === 'boolean' ? (v ? 'yes' : 'no') : guard(String(v));
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}
// columns: [{ key, label, get? }]. UTF-8 with a BOM so Excel shows Urdu and accents correctly.
function toCsv(columns, rows) {
  const lines = [columns.map((c) => cell(c.label)).join(',')];
  for (const r of rows) lines.push(columns.map((c) => cell(typeof c.get === 'function' ? c.get(r) : r[c.key])).join(','));
  return BOM + lines.join('\r\n') + '\r\n';
}

// Reads CSV text into rows of strings. Handles quotes, line breaks inside quotes, a BOM, and the ; or tab separators some Excel setups use.
function parseCsv(text) {
  text = String(text || '').replace(/^﻿/, '');
  const first = text.split(/\r?\n/, 1)[0] || '';
  const commas = (first.match(/,/g) || []).length, semis = (first.match(/;/g) || []).length, tabs = (first.match(/\t/g) || []).length;
  const delim = semis > commas && semis >= tabs ? ';' : tabs > commas ? '\t' : ',';
  const rows = []; let row = [], cur = '', inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) { if (ch === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else inQuotes = false; } else cur += ch; }
    else if (ch === '"' && cur === '') inQuotes = true;
    else if (ch === delim) { row.push(cur); cur = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cur); cur = ''; rows.push(row); row = []; }
    else cur += ch;
  }
  if (cur !== '' || row.length) { row.push(cur); rows.push(row); }
  return rows.filter((r) => r.some((c) => String(c).trim() !== '') && !String(r[0]).trim().startsWith('#'));   // blank lines and "# comment" lines are ignored
}

module.exports = { toCsv, parseCsv, unguard, BOM };
