// Storefront content management: homepage banners, information pages (About, Privacy ...), announcement bar, contact details and homepage sections.
// Everything here is edited by the admin in Admin > Storefront; the storefront reads it through /api/site, /api/home and /api/pages/:slug.
const { q, q1, run, now, setting } = require('./db');
const { bad } = require('./core');

const THEMES = ['violet', 'pink', 'mint', 'sun', 'sky', 'ink'];
const SECTIONS = ['flash', 'categories', 'trending', 'best', 'top_rated', 'shops', 'picks', 'fresh'];
const clean = (v, max) => String(v == null ? '' : v).trim().slice(0, max);
const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ''));
const linkOk = (s) => !s || /^(#\/|\/|https:\/\/|mailto:|tel:)/i.test(s);

const DEFAULT_BANNERS = [
  ['Big deals. Tiny prices.', 'Fresh discounts from verified sellers every day. Grab them before the clock runs out.', 'Shop the deals', '#/browse?deals=1', 'violet'],
  ['What everyone is buying now', 'The products flying off the shelves this week, ranked by real orders.', "See what's hot", '#/browse?sort=popular', 'pink'],
  ['Pay when it arrives.', 'No card needed. Check your parcel, pay the rider, and return it if it is not right.', 'Start shopping', '#/browse', 'mint'],
];
const DEFAULT_PAGES = [
  ['about', 'About us', "# About us\n\nWe are an online marketplace that connects shoppers with **verified sellers** across Pakistan.\n\n- Every seller is checked (CNIC and bank account) before they can sell.\n- Pay cash when your parcel arrives.\n- Easy returns if the product is not right.\n\n_Edit this page in Admin > Storefront > Pages and tell your own story._"],
  ['contact', 'Contact us', "# Contact us\n\nWe are happy to help with your order.\n\n- Email: see the footer of this site\n- Phone: see the footer of this site\n\nPlease keep your order number ready when you contact us."],
  ['shipping', 'Shipping and delivery', "# Shipping and delivery\n\nOrders are packed by the seller and delivered by our courier partners.\n\n- Delivery usually takes 3 to 7 working days.\n- You pay cash to the rider when the parcel arrives (cash on delivery).\n- You can follow your parcel under **My orders**."],
  ['returns', 'Returns and refunds', "# Returns and refunds\n\nIf the product is damaged, wrong or not as described, you can return it.\n\n1. Open **My orders** and choose the order.\n2. Press **Return items** within the return period shown at checkout.\n3. After we approve the return, your refund is arranged.\n\nProducts must be unused and in their original packaging."],
  ['privacy', 'Privacy policy', "# Privacy policy\n\nWe collect only what we need to deliver your order: your name, phone number, address and email.\n\n- We share your delivery details with the seller and the courier so they can deliver your parcel.\n- We never sell your personal information.\n- You can ask us to delete your account at any time.\n\n_Replace this text with your own policy reviewed by a lawyer._"],
  ['terms', 'Terms and conditions', "# Terms and conditions\n\nBy using this website you agree to these terms.\n\n- Prices and stock are set by the sellers and can change.\n- An order is confirmed when the seller accepts it.\n- We may cancel an order if the information given is wrong.\n\n_Replace this text with your own terms reviewed by a lawyer._"],
  ['faq', 'Frequently asked questions', "# Frequently asked questions\n\n## How do I pay?\nPay cash to the rider when your parcel arrives.\n\n## Can I cancel an order?\nYes, while it is still **pending**. Open My orders and press Cancel.\n\n## How do I become a seller?\nOpen the Seller Centre from the link in the footer and fill in the 4-step form."],
];
function ensureDefaults() {
  if (setting('cms_seeded')) return;
  if (!q1('SELECT 1 FROM cms_banners LIMIT 1')) DEFAULT_BANNERS.forEach(([t, s, b, l, th], i) => run('INSERT INTO cms_banners(title,subtitle,button_text,link,theme,sort,created_at) VALUES(?,?,?,?,?,?,?)', t, s, b, l, th, i + 1, now()));
  if (!q1('SELECT 1 FROM cms_pages LIMIT 1')) DEFAULT_PAGES.forEach(([slug, title, body], i) => run('INSERT INTO cms_pages(slug,title,body,sort,updated_at) VALUES(?,?,?,?,?)', slug, title, body, i + 1, now()));
  run("INSERT OR REPLACE INTO settings(key,value) VALUES('cms_seeded','1')");
}

/* ---------------- banners ---------------- */
function bannerFields(b) {
  const title = clean(b.title, 80); if (!title) bad('The banner needs a title');
  const link = clean(b.link, 300); if (!linkOk(link)) bad('The link must start with #/ (a page of this shop), / or https://');
  const image = clean(b.image, 200); if (image && !/^\/uploads\/[a-f0-9]+\.(png|jpg|webp|gif)$/.test(image)) bad('Upload the banner image again');
  for (const k of ['starts_on', 'ends_on']) if (b[k] && !isDate(b[k])) bad('Dates must look like 2026-12-31');
  if (b.starts_on && b.ends_on && b.starts_on > b.ends_on) bad('The end date is before the start date');
  return { title, subtitle: clean(b.subtitle, 160), button_text: clean(b.button_text, 24), link, image, theme: THEMES.includes(b.theme) ? b.theme : 'violet', starts_on: b.starts_on || null, ends_on: b.ends_on || null };
}
const banners = () => q('SELECT * FROM cms_banners ORDER BY sort, id');
function saveBanner(input, id) {
  const f = bannerFields(input), cols = Object.keys(f);
  if (id) { run(`UPDATE cms_banners SET ${cols.map((c) => c + '=?').join(',')} WHERE id=?`, ...cols.map((c) => f[c]), Number(id)); return { id: Number(id) }; }
  const sort = (q1('SELECT COALESCE(MAX(sort),0)+1 n FROM cms_banners').n);
  return { id: run(`INSERT INTO cms_banners(${cols.join(',')},sort,created_at) VALUES(${cols.map(() => '?').join(',')},?,?)`, ...cols.map((c) => f[c]), sort, now()).id };
}
function moveBanner(id, dir) {
  const all = banners(), i = all.findIndex((b) => b.id === Number(id)); const j = dir === 'up' ? i - 1 : i + 1;
  if (i < 0 || j < 0 || j >= all.length) return { ok: true };
  all.splice(j, 0, all.splice(i, 1)[0]); all.forEach((b, n) => run('UPDATE cms_banners SET sort=? WHERE id=?', n + 1, b.id)); return { ok: true };
}
// Banners that are switched on and inside their date window, in order.
const liveBanners = () => { const d = new Date().toISOString().slice(0, 10); return q('SELECT id,title,subtitle,button_text,link,image,theme FROM cms_banners WHERE active=1 AND (starts_on IS NULL OR starts_on<=?) AND (ends_on IS NULL OR ends_on>=?) ORDER BY sort,id', d, d); };

/* ---------------- pages ---------------- */
function pageFields(b, id) {
  const title = clean(b.title, 120); if (!title) bad('The page needs a title');
  const slug = clean(b.slug, 60).toLowerCase(); if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug)) bad('The address may only have lowercase letters, digits and dashes (for example "about-us")');
  if (q1('SELECT 1 FROM cms_pages WHERE slug=? AND id<>?', slug, Number(id) || 0)) bad('Another page already uses this address');
  const body = String(b.body || '').slice(0, 40000);
  return { slug, title, body, published: b.published === false || b.published === 0 ? 0 : 1, in_footer: b.in_footer === false || b.in_footer === 0 ? 0 : 1 };
}
const pages = () => q('SELECT id,slug,title,published,in_footer,sort,updated_at, length(body) size FROM cms_pages ORDER BY sort, id');
function savePage(input, id) {
  const f = pageFields(input, id), cols = Object.keys(f);
  if (id) { run(`UPDATE cms_pages SET ${cols.map((c) => c + '=?').join(',')}, updated_at=? WHERE id=?`, ...cols.map((c) => f[c]), now(), Number(id)); return { id: Number(id) }; }
  return { id: run(`INSERT INTO cms_pages(${cols.join(',')},sort,updated_at) VALUES(${cols.map(() => '?').join(',')},?,?)`, ...cols.map((c) => f[c]), q1('SELECT COALESCE(MAX(sort),0)+1 n FROM cms_pages').n, now()).id };
}
const publicPage = (slug) => q1('SELECT slug,title,body,updated_at FROM cms_pages WHERE slug=? AND published=1', String(slug)) || bad('Page not found', 404);

/* ---------------- site-wide content ---------------- */
function homeSections() {
  let s = {}; try { s = JSON.parse(setting('home_sections') || '{}'); } catch { /* defaults below */ }
  return Object.fromEntries(SECTIONS.map((k) => [k, s[k] === 0 || s[k] === false ? 0 : 1]));
}
function siteInfo() {
  return { logo_emoji: setting('logo_emoji') || '🛍', announcement: { text: setting('announcement') || '', link: setting('announcement_link') || '' },
    contact: { email: setting('contact_email') || '', phone: setting('contact_phone') || '', address: setting('contact_address') || '' },
    social: { facebook: setting('social_facebook') || '', instagram: setting('social_instagram') || '', whatsapp: setting('social_whatsapp') || '' },
    footer_text: setting('footer_text') || '', footer_pages: q('SELECT slug,title FROM cms_pages WHERE published=1 AND in_footer=1 ORDER BY sort,id'),
    home_sections: homeSections(), seo: { title: setting('seo_title') || '', description: setting('seo_description') || '' } };
}
// The editable content settings, as the admin form sends them.
const CONTENT_KEYS = ['site_name', 'logo_emoji', 'announcement', 'announcement_link', 'contact_email', 'contact_phone', 'contact_address', 'social_facebook', 'social_instagram', 'social_whatsapp', 'footer_text', 'seo_title', 'seo_description'];
const LIMITS = { site_name: 40, logo_emoji: 8, announcement: 160, announcement_link: 300, contact_email: 120, contact_phone: 40, contact_address: 200, social_facebook: 300, social_instagram: 300, social_whatsapp: 40, footer_text: 300, seo_title: 70, seo_description: 160 };
function saveContent(b) {
  for (const k of CONTENT_KEYS) {
    if (b[k] === undefined) continue; const v = clean(b[k], LIMITS[k]);
    if (k === 'site_name' && !v) bad('The shop name cannot be empty');
    if (['announcement_link', 'social_facebook', 'social_instagram'].includes(k) && v && !linkOk(v)) bad('Links must start with https:// (or #/ for a page of this shop)');
    run('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', k, v);
  }
  if (b.home_sections && typeof b.home_sections === 'object') run('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', 'home_sections', JSON.stringify(Object.fromEntries(SECTIONS.map((k) => [k, b.home_sections[k] ? 1 : 0]))));
  return { ok: true };
}
const content = () => ({ ...Object.fromEntries(CONTENT_KEYS.map((k) => [k, setting(k) || ''])), home_sections: homeSections(), sections: SECTIONS });

ensureDefaults();
module.exports = { THEMES, banners, saveBanner, moveBanner, liveBanners, pages, savePage, publicPage, siteInfo, saveContent, content, ensureDefaults };
