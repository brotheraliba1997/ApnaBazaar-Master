// Admin: storefront content (banners, pages, announcement, homepage, contact details) and adding / editing products for any vendor.
const THEME_HEX = { violet: '#6d28ff', pink: '#ff3d81', mint: '#17c3a0', sun: '#ffd23f', sky: '#3db8ff', ink: '#17132e' };
const THEME_NAMES = { violet: 'Violet', pink: 'Pink', mint: 'Mint green', sun: 'Sunny yellow', sky: 'Sky blue', ink: 'Dark navy' };

/* ---------- homepage banners ---------- */
route('/cms/banners', async () => {
  const d = await api(A + '/cms/banners'); window._bn = d;
  return head('Homepage banners', 'The big sliding banners at the top of your storefront. Put the most important one first.', '<a class="btn ghost" href="/" target="_blank">View storefront</a><button class="btn" data-act="banner">+ Add banner</button>') +
    `<div class="tip">Banners that are switched on and inside their dates are shown in this order. With no banner switched on the storefront shows its standard slides.</div>` +
    table([['Order', (b) => `<div class="btns"><button class="btn sm ghost" data-act="moveBanner" data-id="${b.id}" data-dir="up">↑</button><button class="btn sm ghost" data-act="moveBanner" data-id="${b.id}" data-dir="down">↓</button></div>`],
      ['Banner', (b) => `<div class="cellp">${b.image ? `<img class="thumbwide" src="${esc(b.image)}" alt="">` : `<span class="thumbwide" style="display:grid;place-items:center;background:${THEME_HEX[b.theme] || '#6d28ff'}"></span>`}<div><b>${esc(b.title)}</b><br><small>${esc(b.subtitle || '')}</small></div></div>`],
      ['Button', (b) => (b.button_text ? `${esc(b.button_text)}<br><small>${esc(b.link || '')}</small>` : '—')], ['Colour', (b) => `<span class="themechip ${b.theme}"></span>${THEME_NAMES[b.theme] || b.theme}`],
      ['Dates', (b) => (b.starts_on || b.ends_on ? `${b.starts_on ? day(b.starts_on) : 'any time'} to ${b.ends_on ? day(b.ends_on) : 'no end'}` : 'Always')], ['Status', (b) => badge(b.active ? 'active' : 'inactive', b.active ? 'Showing' : 'Off')],
      ['', (b) => `<div class="btns"><button class="btn sm ghost" data-act="banner" data-id="${b.id}">Edit</button><button class="btn sm ghost" data-act="toggleBanner" data-id="${b.id}">${b.active ? 'Switch off' : 'Switch on'}</button><button class="btn sm danger" data-act="delBanner" data-id="${b.id}">Delete</button></div>`]], d.banners, 'No banners yet.');
});
actions.moveBanner = async (d) => { await api(`${A}/cms/banners/${d.id}/move`, { dir: d.dir }); render(); };
actions.toggleBanner = async (d) => { await api(`${A}/cms/banners/${d.id}/toggle`, {}); render(); };
actions.delBanner = async (d) => { if (!(await ask('Delete this banner?', 'Delete', true))) return; await api(`${A}/cms/banners/${d.id}/delete`, {}); toast('Banner deleted'); render(); };
// Where a button can lead: ready-made shortcuts to the storefront's own pages.
async function linkChoices() {
  const [site, pages] = await Promise.all([api('/api/site'), api(A + '/cms/pages')]);
  return [['#/browse?deals=1', 'Flash deals'], ['#/browse?sort=popular', 'Best sellers'], ['#/browse', 'All products'], ...site.categories.filter((c) => c.products).map((c) => [`#/browse?category=${c.id}`, `Category: ${c.name}`]), ...pages.filter((p) => p.published).map((p) => [`#/page/${p.slug}`, `Page: ${p.title}`]), ['/seller', 'Seller Centre (become a seller)']];
}
changes.pickLink = (el) => { if (el.value) $('#modal [name=link]').value = el.value; el.value = ''; };
changes.bannerImg = async (el) => { const f = el.files[0]; if (!f) return; const r = await api(A + '/upload', { data: await fileToDataUrl(f, 1600) }); $('#modal [name=image]').value = r.url; $('#bnprev').innerHTML = `<img class="thumbwide" style="width:240px;height:110px" src="${r.url}" alt="">`; };
actions.clearBannerImg = () => { $('#modal [name=image]').value = ''; $('#bnprev').innerHTML = ''; };
actions.banner = async (d) => {
  const b = d.id ? window._bn.banners.find((x) => x.id == d.id) : { theme: 'violet', title: '', button_text: 'Shop now', link: '#/browse' }, links = await linkChoices();
  modal(d.id ? 'Edit banner' : 'Add banner', `${field('title', 'Headline (short and clear)', b.title, 'required maxlength="80"')}${field('subtitle', 'One line under the headline', b.subtitle || '', 'maxlength="160"')}
    <div class="row">${field('button_text', 'Button text', b.button_text || '', 'maxlength="24"')}${field('link', 'Where the button leads', b.link || '', 'placeholder="#/browse?deals=1"')}</div>
    <label>Pick a link from the shop<select data-change="pickLink"><option value="">Choose to fill in the link above...</option>${links.map(([v, t]) => `<option value="${esc(v)}">${esc(t)}</option>`).join('')}</select></label>
    <div class="row">${select('theme', 'Colour', window._bn.themes.map((t) => [t, THEME_NAMES[t] || t]), b.theme)}${field('starts_on', 'Show from (optional)', b.starts_on || '', 'type="date"')}${field('ends_on', 'Show until (optional)', b.ends_on || '', 'type="date"')}</div>
    <label>Picture on the right (optional, wide pictures look best)<input type="file" accept="image/png,image/jpeg,image/webp" data-change="bannerImg"></label><input type="hidden" name="image" value="${esc(b.image || '')}">
    <div id="bnprev">${b.image ? `<img class="thumbwide" style="width:240px;height:110px" src="${esc(b.image)}" alt="">` : ''}</div>${b.image ? '<button type="button" class="btn sm ghost" data-act="clearBannerImg">Remove picture</button>' : ''}`,
  async (v) => { await api(A + '/cms/banners' + (d.id ? '/' + d.id : ''), v, d.id ? 'PUT' : 'POST'); toast('Banner saved'); });
};

/* ---------- information pages ---------- */
route('/cms/pages', async () => {
  const d = await api(A + '/cms/pages'); window._pg = d;
  return head('Pages', 'About us, contact, privacy, terms and any other page. Pages that are in the footer are linked at the bottom of every storefront page.', '<button class="btn" data-act="page">+ Add page</button>') +
    table([['Page', (p) => `<b>${esc(p.title)}</b><br><small>/#/page/${esc(p.slug)}</small>`], ['Shown', (p) => badge(p.published ? 'active' : 'inactive', p.published ? 'Published' : 'Hidden') + (p.in_footer ? ' <span class="badge info">In footer</span>' : '')], ['Last edited', (p) => dt(p.updated_at), 'nowrap'],
      ['', (p) => `<div class="btns"><button class="btn sm" data-act="page" data-id="${p.id}">Edit</button><a class="btn sm ghost" href="/#/page/${esc(p.slug)}" target="_blank">View</a><button class="btn sm danger" data-act="delPage" data-id="${p.id}">Delete</button></div>`]], d, 'No pages yet.');
});
actions.delPage = async (d) => { if (!(await ask('Delete this page? Links to it will stop working.', 'Delete', true))) return; await api(`${A}/cms/pages/${d.id}/delete`, {}); toast('Page deleted'); render(); };
const slugify = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
changes.pageTitle = (el) => { const s = $('#modal [name=slug]'); if (!s.dataset.touched) s.value = slugify(el.value); };
changes.pageSlug = (el) => { el.dataset.touched = '1'; };
actions.previewPage = () => { const box = $('#pgprev'); box.innerHTML = markdown($('#modal [name=body]').value) || '<p class="muted">Nothing to preview yet.</p>'; box.hidden = false; };
actions.page = async (d) => {
  const p = d.id ? await api(`${A}/cms/pages/${d.id}`) : { title: '', slug: '', body: '', published: 1, in_footer: 1 };
  modal(d.id ? 'Edit page' : 'Add page', `<div class="row">${field('title', 'Page title', p.title, 'required maxlength="120" data-change="pageTitle"')}${field('slug', 'Web address', p.slug, 'required placeholder="about-us" data-change="pageSlug"')}</div>
    <label>Page text<textarea name="body" rows="14" spellcheck="true">${esc(p.body)}</textarea></label>
    <small>Formatting: <code># Big heading</code>, <code>## Smaller heading</code>, <code>**bold**</code>, <code>_italic_</code>, <code>- bullet</code>, <code>1. numbered</code>, <code>[link text](https://example.com)</code>. Leave an empty line between paragraphs.</small><br>
    <div class="row"><label><input type="checkbox" name="published" ${p.published ? 'checked' : ''}> Published (visible to customers)</label><label><input type="checkbox" name="in_footer" ${p.in_footer ? 'checked' : ''}> Link it in the footer</label></div>
    <button type="button" class="btn sm ghost" data-act="previewPage">Preview</button><div class="preview" id="pgprev" hidden></div>`,
  async (v) => { await api(A + '/cms/pages' + (d.id ? '/' + d.id : ''), v, d.id ? 'PUT' : 'POST'); toast('Page saved'); });
};

/* ---------- homepage sections, announcement, contact, footer, SEO ---------- */
const SECTION_NAMES = { flash: ['Flash sale', 'Biggest price drops with a countdown'], categories: ['Shop by category', 'Round category icons'], trending: ['Trending now', 'Most ordered this week'], best: ['Best sellers', 'Ranked list of top sellers'],
  top_rated: ['Top rated', 'Best reviewed products'], shops: ['Popular shops', 'Verified vendors with most orders'], picks: ['Recommended for you', 'Personal picks from what the shopper viewed'], fresh: ['Just landed', 'Newest listings'] };
route('/cms/home', async () => {
  const c = await api(A + '/cms/content');
  return head('Storefront settings', 'Your shop name, announcement bar, homepage sections, contact details, footer and search-engine text.', '<a class="btn ghost" href="/" target="_blank">View storefront</a>') + `<form data-form="cmsContent" style="max-width:820px">
    <div class="card"><h2>Shop identity</h2><div class="row">${field('site_name', 'Shop name', c.site_name, 'required maxlength="40"')}${field('logo_emoji', 'Logo symbol (an emoji)', c.logo_emoji, 'maxlength="8"')}</div></div>
    <div class="card"><h2>Announcement bar</h2><p class="muted">One line shown at the very top of every page, for example "Free delivery this week!". Leave empty to hide it.</p><div class="row">${field('announcement', 'Message', c.announcement, 'maxlength="160"')}${field('announcement_link', 'Link (optional)', c.announcement_link, 'placeholder="#/browse?deals=1"')}</div></div>
    <div class="card"><h2>Homepage sections</h2><p class="muted">Choose what appears on the homepage (the banners are always first).</p><div class="grid g2">${c.sections.map((k) => `<label class="choice"><input type="checkbox" name="sec_${k}" ${c.home_sections[k] ? 'checked' : ''}><span><b>${SECTION_NAMES[k][0]}</b><small>${SECTION_NAMES[k][1]}</small></span></label>`).join('')}</div></div>
    <div class="card"><h2>Contact details</h2><p class="muted">Shown in the footer of the storefront.</p><div class="row">${field('contact_email', 'Email', c.contact_email, 'type="email"')}${field('contact_phone', 'Phone', c.contact_phone)}</div>${field('contact_address', 'Address', c.contact_address)}</div>
    <div class="card"><h2>Social links</h2><div class="row">${field('social_facebook', 'Facebook page link', c.social_facebook, 'placeholder="https://facebook.com/yourshop"')}${field('social_instagram', 'Instagram link', c.social_instagram, 'placeholder="https://instagram.com/yourshop"')}${field('social_whatsapp', 'WhatsApp number', c.social_whatsapp, 'placeholder="923001234567"')}</div></div>
    <div class="card"><h2>Footer and search engines</h2>${field('footer_text', 'Footer description', c.footer_text, 'maxlength="300"')}<div class="row">${field('seo_title', 'Page title for Google (about 60 letters)', c.seo_title, 'maxlength="70"')}${field('seo_description', 'Description for Google (about 150 letters)', c.seo_description, 'maxlength="160"')}</div></div>
    <button class="btn">Save storefront settings</button></form>`;
});
forms.cmsContent = async (v) => { const body = { ...v, home_sections: {} }; for (const k of Object.keys(SECTION_NAMES)) body.home_sections[k] = v['sec_' + k]; await api(A + '/cms/content', body, 'PUT'); toast('Saved. Refresh the storefront to see it.'); };

/* ---------- admin adds and edits products for any vendor ---------- */
let ADM_IMGS = [];
const drawAdmImgs = () => { $('#imgs').innerHTML = ADM_IMGS.map((u, i) => `<figure title="Click to make this the cover photo" data-act="admCover" data-i="${i}"><img src="${esc(u)}" alt=""><button type="button" data-act="admRm" data-i="${i}" title="Remove">×</button></figure>`).join('') || '<small>No photos yet. Add at least one.</small>'; };
actions.admRm = (d) => { ADM_IMGS.splice(Number(d.i), 1); drawAdmImgs(); };
actions.admCover = (d) => { ADM_IMGS.unshift(...ADM_IMGS.splice(Number(d.i), 1)); drawAdmImgs(); };
changes.admImgs = async (el) => { for (const f of [...el.files]) { if (ADM_IMGS.length >= 8) { toast('Maximum 8 photos per product', true); break; } ADM_IMGS.push((await api(A + '/upload', { data: await fileToDataUrl(f) })).url); drawAdmImgs(); } el.value = ''; };
actions.adminProduct = async (d) => {
  const [cats, sellers, p] = await Promise.all([api(A + '/categories'), d.id ? null : api(A + '/sellers'), d.id ? api(`${A}/products/${d.id}`) : null]), x = p || { status: 'active', price: '', stock: 0, weight_kg: 0.5, low_stock_at: 5 };
  ADM_IMGS = p ? parseImages(p) : [];
  modal(d.id ? `Edit product: ${p.name}` : 'Add a product for a vendor', `${d.id ? `<p class="muted">Vendor: <b>${esc(p.shop_name)}</b></p>` : select('seller_id', 'Vendor', sellers.filter((s) => s.status === 'active').map((s) => [s.id, s.shop_name]))}
    ${field('name', 'Product name', x.name || '', 'required maxlength="120"')}<div class="row">${select('category_id', 'Category', cats.map((c) => [c.id, c.name]), x.category_id)}${field('brand', 'Brand', x.brand || '')}${field('sku', 'Vendor SKU', x.sku || '', 'required')}</div>
    <label>Photos (up to 8, click one to make it the cover)<div class="imgs" id="imgs"></div><input type="file" accept="image/png,image/jpeg,image/webp" multiple data-change="admImgs"></label>
    <div class="row">${field('price', 'Price (Rs.)', x.price, 'type="number" min="1" step="any" required')}${field('sale_price', 'Sale price (optional)', x.sale_price ?? '', 'type="number" min="1" step="any"')}${d.id ? '' : field('stock', 'Opening stock', 0, 'type="number" min="0"')}${field('low_stock_at', 'Low-stock alert at', x.low_stock_at ?? 5, 'type="number" min="0"')}</div>
    <label>Highlights (one per line)<textarea name="highlights" rows="3">${esc(x.highlights || '')}</textarea></label><label>Description<textarea name="description" rows="4" required>${esc(x.description || '')}</textarea></label>
    <div class="row">${field('warranty', 'Warranty', x.warranty || '', 'placeholder="1 year brand warranty"')}${field('box_contents', "What's in the box", x.box_contents || '')}${field('dimensions', 'Package size L x W x H (cm)', x.dimensions || '')}${field('weight_kg', 'Weight (kg)', x.weight_kg ?? 0.5, 'type="number" min="0" step="any"')}</div>
    ${select('status', 'Visibility', [['active', 'Live on the storefront'], ['inactive', 'Hidden'], ['pending', 'Waiting for review'], ...(d.id ? [['rejected', 'Rejected']] : [])], x.status)}`,
  async (v) => { await api(A + '/products' + (d.id ? '/' + d.id : ''), { ...v, images: ADM_IMGS }, d.id ? 'PUT' : 'POST'); toast(d.id ? 'Product saved' : 'Product added'); });
  drawAdmImgs();
};
actions.adminStock = (d) => modal(`Stock: ${d.name}`, `<p class="muted">Currently <b>${d.stock}</b> in stock.</p><div class="row">${select('mode', 'Action', [['change', 'Add or remove (use a minus to remove)'], ['set', 'Set the exact quantity']])}${field('qty', 'Quantity', '', 'type="number" required')}</div>${field('reason', 'Reason', 'Stock count')}`,
  async (v) => { await api(`${A}/products/${d.id}/stock`, v); toast('Stock updated'); }, 'Update');
