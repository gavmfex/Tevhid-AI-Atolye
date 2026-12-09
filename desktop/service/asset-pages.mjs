import { cp, mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { runInNewContext } from 'node:vm';
import { readJson, readJsonStrict, saveJson, say, withFileLock, within } from './util.mjs';

// A project's asset pages (Varlık sayfaları): HTML pages that show one kind of the game's assets
// (Rozetlerim, İsimlikler, Ünvanlar, Çerçeveler, Avatarlar…), each in its own folder under the project
// card's workspace folder. The list lives beside them in varliklar.json, so it travels with the pages
// and no longer depends on workspace.json cards. A folder with an index.html the list does not name is
// found on its own and shown too; removing a page hides it. No AI, no tokens.

export const LIST_FILE = 'varliklar.json';
const IMAGE = /\.(?:png|jpe?g|webp|gif|svg|avif)$/i;
const COVER_NAMES = ['kart-ikon', 'kapak', 'cover', 'onizleme-1', 'onizleme'];
// A folder's name says what it holds: isimlikler → nameplates (the Assets screen's own categories).
const GUESS = [
  [/rozet|badge/, 'badges', '\u{1F3C5}'], [/isimlik|nameplate/, 'nameplates', '\u{1FAAA}'], [/unvan|ünvan|title/, 'titles', '\u{1F396}\u{FE0F}'],
  [/cerceve|çerçeve|frame/, 'frames', '\u{1F5BC}\u{FE0F}'], [/avatar/, 'avatars', '\u{1F642}'], [/karakter|character/, 'characters', '\u{1F9D2}'],
  [/bina|building/, 'buildings', '\u{1F3E0}'], [/agac|ağaç|tree/, 'trees', '\u{1F333}'], [/arka|background/, 'backgrounds', '\u{1F304}'], [/ses|sound/, 'sounds', '\u{1F50A}'],
  [/muzik|müzik|music/, 'music', '\u{1F3B5}'], [/logo/, 'logos', '\u{1F524}'], [/buton|button/, 'buttons', '\u{1F518}'], [/emoji/, 'emoji', '\u{1F600}'],
];
const TR = { ç: 'c', ğ: 'g', ı: 'i', i: 'i', ö: 'o', ş: 's', ü: 'u', â: 'a', î: 'i', û: 'u' };

const fail = (en, tr, status = 400) => { throw Object.assign(new Error(say(en, tr)), { status }); };
const slash = value => value.split(path.sep).join('/');
export const slug = value => String(value || '').toLocaleLowerCase('tr').replace(/[çğıiöşüâîû]/g, letter => TR[letter] || letter).replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48);
const text = (value, max) => typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '';
const decode = value => value.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
const escape = value => String(value).replace(/[&<>"]/g, letter => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[letter]));

/** Guesses a category and emoji from a folder or title: "isimlikler" → nameplates, 🪪. */
export function guessKind(name) {
  const value = String(name || '').toLocaleLowerCase('tr');
  const hit = GUESS.find(([pattern]) => pattern.test(value));
  return hit ? { category: hit[1], icon: hit[2] } : { category: '', icon: '\u{1F4E6}' };
}

/** The title and description an HTML page gives itself: <title> without "· Project", the meta description. */
export function pageInfo(html, project = '') {
  const title = decode((/<title>([^<]*)<\/title>/i.exec(html)?.[1] || '').trim()).replace(project ? new RegExp(`\\s*[·|–-]\\s*${project.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*$`) : /$^/, '').trim();
  const description = decode(/<meta\s+name=["']description["']\s+content=["']([^"']*)["']/i.exec(html)?.[1] || '').trim();
  return { title, description };
}

export class AssetPages {
  constructor({ repo, projects, workspace, trash }) {
    this.repo = repo; this.projects = projects; this.workspace = workspace; this.trash = trash;
  }

  /** The project card and its workspace folder (workspace/projeler/<name>). */
  async place(projectId) {
    const entity = await this.projects.card(projectId);
    const root = path.resolve(this.repo, 'workspace');
    const folder = path.resolve(root, entity.folder || '');
    if (!entity.folder || folder === root || !within(root, folder)) fail('This project has no folder of its own.', 'Bu projenin kendi klasörü yok.');
    return { entity, folder, base: slash(path.relative(root, folder)) };
  }

  async list(projectId) {
    const { entity, folder, base } = await this.place(projectId);
    const saved = await this.saved(folder);
    const pages = [];
    for (const page of saved.pages) pages.push(await this.describe(folder, page, false));
    const known = new Set(pages.map(page => page.page.split('/')[0]));
    const hidden = new Set(saved.hidden);
    // Cards that were moved into Assets earlier (workspace.json, `assetCategory`) join the list once.
    for (const card of await this.legacy(projectId, folder)) {
      if (hidden.has(card.id) || known.has(card.page.split('/')[0]) || pages.some(page => page.id === card.id)) continue;
      known.add(card.page.split('/')[0]);
      pages.push(await this.describe(folder, card, true));
    }
    for (const found of await this.found(folder, entity.title)) {
      if (hidden.has(found.page.split('/')[0]) || known.has(found.page.split('/')[0])) continue;
      pages.push(await this.describe(folder, found, true));
    }
    return { base, folder, file: LIST_FILE, pages };
  }

  async saved(folder) {
    const value = await readJson(path.join(folder, LIST_FILE), null);
    return {
      pages: Array.isArray(value?.pages) ? value.pages.filter(page => page && typeof page.id === 'string' && typeof page.page === 'string') : [],
      hidden: Array.isArray(value?.hidden) ? value.hidden.filter(item => typeof item === 'string') : [],
    };
  }

  async write(folder, value) {
    // The asset register (assets.mjs) keeps its versions in the same file: what the list does not own stays.
    // Strict: an unreadable file is not replaced by one without the register's versions.
    const kept = await readJsonStrict(path.join(folder, LIST_FILE), null);
    await saveJson(path.join(folder, LIST_FILE), {
      ...(kept && typeof kept === 'object' && !Array.isArray(kept) ? kept : {}),
      note: say('Asset pages of this project, shown on the Workshop Assets screen. Edit them there.', 'Bu projenin varlık sayfaları; Atölye\'nin Varlıklar ekranında görünür. Oradan düzenleyin.'),
      pages: value.pages.map(({ id, title, description, icon, category, page, cover }) => ({ id, title, description, icon, category, page, cover: cover || null })),
      hidden: [...new Set(value.hidden)],
    });
  }

  /** Every page as the list shows it (found pages first take their place in it). */
  async current(projectId) {
    const { folder } = await this.place(projectId);
    const { pages } = await this.list(projectId);
    const { hidden } = await this.saved(folder);
    return { folder, hidden, pages: pages.map(({ id, title, description, icon, category, page, cover }) => ({ id, title, description, icon, category, page, cover })) };
  }

  async legacy(projectId, folder) {
    const { entities = [] } = await this.workspace.registry().catch(() => ({ entities: [] }));
    const root = path.resolve(this.repo, 'workspace');
    return entities.filter(item => item.parent === projectId && item.assetCategory && item.status !== 'archived' && item.folder).map(item => {
      const own = path.resolve(root, item.folder);
      const step = item.steps?.[item.defaultStep ?? 0] || item.steps?.[0];
      if (!within(folder, own) || own === folder || !step?.path) return null;
      const relative = slash(path.relative(folder, own));
      return { id: item.id, title: item.title, description: item.description || '', icon: guessKind(item.assetCategory).icon, category: item.assetCategory, page: `${relative}/${step.path}`, cover: item.assetPreviews?.[0] || item.icon ? `${relative}/${item.assetPreviews?.[0] || item.icon}` : null };
    }).filter(Boolean);
  }

  /** Folders with an index.html that the list does not name yet. */
  async found(folder, project) {
    const entries = await readdir(folder, { withFileTypes: true }).catch(() => []);
    const pages = [];
    for (const entry of entries) {
      if (!entry.isDirectory() || /^[._]/.test(entry.name)) continue;
      const html = await readFile(path.join(folder, entry.name, 'index.html'), 'utf8').catch(() => null);
      if (html === null) continue;
      const info = pageInfo(html, project);
      const kind = guessKind(`${entry.name} ${info.title}`);
      pages.push({ id: slug(entry.name) || entry.name, title: info.title || entry.name, description: info.description, icon: kind.icon, category: kind.category, page: `${entry.name}/index.html`, cover: null });
    }
    return pages.sort((a, b) => a.title.localeCompare(b.title, 'tr'));
  }

  /** A page with what the screen needs: its pictures (for the cover), whether the file is there, when it changed. */
  async describe(folder, page, found) {
    const own = page.page.includes('/') ? page.page.slice(0, page.page.lastIndexOf('/')) : '';
    const info = await stat(path.join(folder, ...page.page.split('/'))).catch(() => null);
    const pictures = await this.pictures(folder, own);
    const cover = page.cover && pictures.includes(page.cover) ? page.cover : page.cover && await stat(path.join(folder, ...page.cover.split('/'))).then(() => true, () => false) ? page.cover : this.coverOf(pictures);
    const summary = await this.summary(folder, own);
    return { id: page.id, title: page.title, description: page.description || '', icon: page.icon || guessKind(page.category).icon, category: page.category || '', page: page.page, cover: cover || null, pictures, missing: !info, updated: info ? info.mtime.toISOString() : null, found, ...(summary ? { summary } : {}) };
  }

  /** A page that keeps its assets in veri.js (window.SAYFA = { varliklar: [...] }) is counted for its card:
   * how many assets, how many approved, how many warnings (notes of kind "dikkat") and how many are not
   * in Unity in their latest form (unity other than "aktarildi"). The file is data only; it runs in an
   * empty context with a short time limit. */
  async summary(folder, own) {
    if (!own) return null;
    const source = await readFile(path.join(folder, ...own.split('/'), 'veri.js'), 'utf8').catch(() => null);
    if (!source || source.length > 512 * 1024) return null;
    try {
      const context = { window: {} };
      runInNewContext(source, context, { timeout: 100 });
      const list = context.window.SAYFA?.varliklar;
      if (!Array.isArray(list)) return null;
      const buildings = context.window.SAYFA?.bina;
      if (Array.isArray(buildings)) {
        const records = new Map(list.map(item => [item?.id, item]));
        const main = buildings.map(building => building?.surum?.find(v => v?.id === building.asilSurumId));
        const selected = buildings.map((b, i) => records.get((main[i] || b?.surum?.[0])?.kayit));
        return {
          total: buildings.length,
          approved: selected.filter(item => item?.durum === 'onayli').length,
          warnings: selected.reduce((sum, item) => sum + (Array.isArray(item?.notlar) ? item.notlar.filter(n => n?.[0] === 'dikkat').length : 0), 0),
          notInUnity: main.filter(v => v?.etkin !== true).length,
        };
      }
      return {
        total: list.length,
        approved: list.filter(item => item?.durum === 'onayli').length,
        warnings: list.reduce((sum, item) => sum + (Array.isArray(item?.notlar) ? item.notlar.filter(note => Array.isArray(note) && note[0] === 'dikkat').length : 0), 0),
        notInUnity: list.filter(item => item?.unity && item.unity !== 'aktarildi').length,
      };
    } catch { return null; }
  }

  /** Pictures in the page's folder and its img/ folder, for the cover choice (a few dozen at most). */
  async pictures(folder, own) {
    if (!own) return [];
    const list = [];
    for (const sub of ['', 'img', 'onizleme']) {
      const relative = sub ? `${own}/${sub}` : own;
      const entries = await readdir(path.join(folder, ...relative.split('/')), { withFileTypes: true }).catch(() => []);
      for (const entry of entries) if (entry.isFile() && IMAGE.test(entry.name)) list.push(`${relative}/${entry.name}`);
      if (list.length >= 40) break;
    }
    return list.slice(0, 40);
  }

  coverOf(pictures) {
    for (const name of COVER_NAMES) { const hit = pictures.find(file => file.slice(file.lastIndexOf('/') + 1).replace(/\.[^.]+$/, '').toLowerCase() === name); if (hit) return hit; }
    return pictures[0] || null;
  }

  /** Adds a page (a new folder with a starter page, or an HTML file already in the project folder) or changes one. */
  async save(projectId, data = {}) {
    return this.locked(projectId, () => this.saveNow(projectId, data));
  }

  /** varliklar.json is shared with the asset register (assets.mjs): every change reads and writes it in the file's queue. */
  async locked(projectId, task) {
    const { folder } = await this.place(projectId);
    return withFileLock(path.join(folder, LIST_FILE), task);
  }

  async saveNow(projectId, data) {
    const { entity, folder } = await this.place(projectId);
    const state = await this.current(projectId);
    const title = text(data.title, 80);
    if (!title) fail('Give the page a name.', 'Sayfaya bir ad verin.');
    const fields = { title, description: text(data.description, 400), icon: text(data.icon, 12) || '\u{1F4E6}', category: /^[\w-]{0,40}$/.test(data.category || '') ? data.category || '' : '' };
    const index = typeof data.id === 'string' ? state.pages.findIndex(page => page.id === data.id) : -1;
    let page = index >= 0 ? state.pages[index].page : null;
    if (data.create === true && index < 0) {
      const name = slug(data.folder || title) || 'varlik';
      if (await stat(path.join(folder, name)).then(() => true, () => false)) fail(`A folder named “${name}” already exists. Choose another name, or add that folder's page instead.`, `“${name}” adında bir klasör zaten var. Başka bir ad seçin ya da o klasörün sayfasını ekleyin.`, 409);
      await mkdir(path.join(folder, name, 'img'), { recursive: true });
      const shared = slash(path.relative(path.join(folder, name), path.resolve(this.repo, 'workspace', '_shared')));
      await writeFile(path.join(folder, name, 'index.html'), starterPage({ ...fields, project: entity.title, shared }), 'utf8');
      page = `${name}/index.html`;
    } else if (typeof data.page === 'string' && data.page) {
      page = await this.htmlIn(folder, data.page);
    }
    if (!page) fail('Choose the page’s HTML file.', 'Sayfanın HTML dosyasını seçin.');
    const cover = typeof data.cover === 'string' && data.cover ? await this.imageIn(folder, data.cover) : null;
    const id = index >= 0 ? state.pages[index].id : this.freeId(state.pages, slug(page.split('/')[0]) || slug(title) || 'sayfa');
    const next = { id, ...fields, page, cover };
    const pages = index >= 0 ? state.pages.map((item, at) => at === index ? next : item) : [...state.pages, next];
    // A page added again after it was removed shows once more.
    await this.write(folder, { pages, hidden: state.hidden.filter(item => item !== page.split('/')[0] && item !== id) });
    return { ...(await this.list(projectId)), saved: id };
  }

  /** Takes a page off the list; with `files`, its folder goes to the Workshop's bin as well. */
  async remove(projectId, id, options = {}) {
    return this.locked(projectId, () => this.removeNow(projectId, id, options));
  }

  async removeNow(projectId, id, { files = false } = {}) {
    const state = await this.current(projectId);
    const page = state.pages.find(item => item.id === id);
    if (!page) fail('Unknown asset page.', 'Bilinmeyen varlık sayfası.', 404);
    const top = page.page.split('/')[0];
    const hidden = [...state.hidden, id];
    if (files && page.page.includes('/')) {
      // The page's own folder, the one the remove window names (binalar/mescit, not binalar).
      const own = page.page.slice(0, page.page.lastIndexOf('/'));
      // Another page living in that folder or below it would lose its files: keep the folder then.
      const sharing = state.pages.filter(item => item.id !== id && (item.page.startsWith(`${own}/`) || (item.cover || '').startsWith(`${own}/`)));
      if (sharing.length) fail(`The folder ${own}/ also holds ${sharing.map(item => `“${item.title}”`).join(', ')}. Remove the page without its folder, or remove those pages first.`, `${own}/ klasöründe ${sharing.map(item => `“${item.title}”`).join(', ')} de var. Sayfayı klasörü olmadan kaldırın ya da önce o sayfaları kaldırın.`, 409);
      const source = path.join(state.folder, ...own.split('/'));
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      const target = path.join(this.trash, `${projectId}-${stamp}-${own.split('/').join('-')}`);
      await mkdir(this.trash, { recursive: true });
      await rename(source, target).catch(async error => {
        if (['EBUSY', 'EPERM', 'EACCES'].includes(error.code)) fail('A program is still using this folder. Close it, then try again.', 'Bu klasörü hâlâ bir program kullanıyor. Onu kapatıp yeniden deneyin.', 409);
        if (error.code !== 'EXDEV') throw error;
        await cp(source, target, { recursive: true }); await rm(source, { recursive: true, force: true });
      });
      await writeFile(`${target}.json`, JSON.stringify({ from: source, project: projectId, page, removedAt: new Date().toISOString() }, null, 2), 'utf8');
    } else hidden.push(top);
    await this.write(state.folder, { pages: state.pages.filter(item => item.id !== id), hidden });
    return this.list(projectId);
  }

  /** Puts the pages in the order given (ids not named keep their place at the end). */
  async order(projectId, ids) {
    if (!Array.isArray(ids)) fail('Send the pages in their new order.', 'Sayfaları yeni sıralarıyla gönderin.');
    return this.locked(projectId, () => this.orderNow(projectId, ids));
  }

  async orderNow(projectId, ids) {
    const state = await this.current(projectId);
    const rank = id => { const at = ids.indexOf(id); return at < 0 ? ids.length : at; };
    await this.write(state.folder, { pages: [...state.pages].sort((a, b) => rank(a.id) - rank(b.id)), hidden: state.hidden });
    return this.list(projectId);
  }

  /** A page keeps a small JSON file of its own (choices made on it) in its folder, like a card's report page. */
  async saveData(projectId, id, name, data) {
    if (typeof name !== 'string' || !/^[\w-]+(\.[\w-]+)*\.json$/.test(name) || name === LIST_FILE) fail('Name the data file like choices.json.', 'Veri dosyasının adı secimler.json gibi olmalı.');
    const state = await this.current(projectId);
    const page = state.pages.find(item => item.id === id);
    if (!page) fail('Unknown asset page.', 'Bilinmeyen varlık sayfası.', 404);
    if (!page.page.includes('/')) fail('This page has no folder of its own.', 'Bu sayfanın kendi klasörü yok.');
    const folder = path.join(state.folder, ...page.page.split('/').slice(0, -1));
    const body = JSON.stringify(data ?? null, null, 2) + '\n';
    await writeFile(path.join(folder, name), body);
    return { name, size: Buffer.byteLength(body) };
  }

  freeId(pages, wanted) {
    let id = wanted, n = 2;
    while (pages.some(page => page.id === id)) id = `${wanted}-${n++}`;
    return id;
  }

  async htmlIn(folder, value) { return this.fileIn(folder, value, /\.html?$/i, say('Choose an HTML file inside the project folder.', 'Proje klasörünün içinden bir HTML dosyası seçin.')); }
  async imageIn(folder, value) { return this.fileIn(folder, value, IMAGE, say('Choose a picture inside the project folder.', 'Proje klasörünün içinden bir resim seçin.')); }
  async fileIn(folder, value, pattern, message) {
    const parts = String(value).replace(/\\/g, '/').split('/').filter(Boolean);
    if (!parts.length || parts.some(part => part === '..' || part === '.') || !pattern.test(parts[parts.length - 1])) throw Object.assign(new Error(message), { status: 400 });
    const file = path.join(folder, ...parts);
    if (!within(folder, file) || !(await stat(file).then(info => info.isFile(), () => false))) throw Object.assign(new Error(message), { status: 400 });
    return parts.join('/');
  }

  /** HTML files in the project folder (two levels deep), for "add a page that is already there". */
  async htmlFiles(projectId) {
    const { folder } = await this.place(projectId);
    const list = [];
    const walk = async (relative, depth) => {
      for (const entry of await readdir(path.join(folder, ...relative.split('/').filter(Boolean)), { withFileTypes: true }).catch(() => [])) {
        if (/^[._]/.test(entry.name) || entry.name === 'node_modules') continue;
        const next = relative ? `${relative}/${entry.name}` : entry.name;
        if (entry.isFile() && /\.html?$/i.test(entry.name)) list.push(next);
        else if (entry.isDirectory() && depth < 2) await walk(next, depth + 1);
      }
    };
    await walk('', 0);
    return list.sort((a, b) => a.localeCompare(b, 'tr'));
  }
}

/** A new asset page: a heading, a grid that reads VARLIKLAR and a detail window on click. An agent fills the list. */
export function starterPage({ title, description, icon, project, shared }) {
  return `<!doctype html>
<html lang="tr" data-mak-report="document">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escape(title)} · ${escape(project)}</title>
  <meta name="description" content="${escape(description)}">
  <link rel="stylesheet" href="${shared}/report.css">
  <script defer src="${shared}/report.js"></script>
  <style>
    .lead { color: var(--mak-muted); max-width: 80ch; line-height: 1.7; }
    .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 12px; margin-top: 18px; }
    .item { display: grid; gap: 8px; justify-items: center; padding: 14px 10px; border-radius: 14px; border: 1px solid var(--mak-border); background: #ffffff06; cursor: pointer; color: inherit; font: inherit; }
    .item:hover { border-color: #ffffff40; transform: translateY(-1px); }
    .item img, .item .glyph { width: 96px; height: 96px; object-fit: contain; display: grid; place-items: center; font-size: 46px; }
    .item b { font-size: 13.5px; text-align: center; }
    .empty { margin-top: 18px; padding: 22px; border: 1px dashed var(--mak-border); border-radius: 14px; color: var(--mak-muted); line-height: 1.7; }
    dialog { border: 1px solid var(--mak-border); border-radius: 16px; background: #15161b; color: inherit; padding: 22px; max-width: 520px; width: calc(100% - 40px); }
    dialog::backdrop { background: #000a; }
    dialog img { width: 100%; max-height: 320px; object-fit: contain; }
    dialog dl { display: grid; grid-template-columns: auto 1fr; gap: 6px 14px; font-size: 13.5px; }
    dialog dt { color: var(--mak-muted); }
  </style>
</head>
<body>
<main class="container">
  <h1>${escape(icon)} ${escape(title)}</h1>
  <p class="lead">${escape(description)}</p>
  <div id="root"></div>
</main>
<dialog id="detail"></dialog>
<script>
// Bu sayfanın varlıkları. Her biri: { ad, resim (img/ içinde), aciklama, bilgiler: { "Açılış": "⭐ 20" } }.
const VARLIKLAR = [];

const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const root = document.getElementById('root'), detail = document.getElementById('detail');
if (!VARLIKLAR.length) root.innerHTML = '<p class="empty">Bu sayfa henüz boş. Bir ajana “Bu varlık sayfasını oyundaki ${escape(title).toLocaleLowerCase('tr')} ile doldur” diyebilirsiniz; ajan yukarıdaki <code>VARLIKLAR</code> listesini doldurur.</p>';
else root.innerHTML = '<div class="grid">' + VARLIKLAR.map((v, i) => '<button class="item" data-i="' + i + '">' + (v.resim ? '<img src="' + esc(v.resim) + '" alt="">' : '<span class="glyph">${escape(icon)}</span>') + '<b>' + esc(v.ad) + '</b></button>').join('') + '</div>';
root.addEventListener('click', event => {
  const button = event.target.closest('.item'); if (!button) return;
  const v = VARLIKLAR[button.dataset.i];
  detail.innerHTML = '<h2>' + esc(v.ad) + '</h2>' + (v.resim ? '<img src="' + esc(v.resim) + '" alt="">' : '') + (v.aciklama ? '<p>' + esc(v.aciklama) + '</p>' : '') + '<dl>' + Object.entries(v.bilgiler || {}).map(([k, d]) => '<dt>' + esc(k) + '</dt><dd>' + esc(d) + '</dd>').join('') + '</dl><form method="dialog"><button>Kapat</button></form>';
  detail.showModal();
});
</script>
</body>
</html>
`;
}
