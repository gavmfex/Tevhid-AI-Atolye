import { EventEmitter } from 'node:events';
import { createWriteStream, watch } from 'node:fs';
import { cp, mkdir, open, readdir, rename, rm, stat, unlink, writeFile } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';
import path from 'node:path';
import { saveBundle } from './mockup-bundle.mjs';
import { readJson, saveJson, say } from './util.mjs';

// Mockups (Maketler): HTML screen mockups made for the apps (menus, cards, alternatives side by side).
// Each group is a folder under workspace/maketler/<id>/ with maket.json (name, emoji, project card,
// and optionally "source": an app's own mockup folder, shown in place so its ../assets links keep
// working) and the HTML mockups an AI or the user saves there. Both folders are watched, so a new or
// rewritten mockup appears and reloads by itself. Removing a mockup (also one in a linked app folder)
// moves it to the trash folder with a note of where it came from; nothing is deleted for good.

const MAX_UPLOAD = 150 * 1024 * 1024;
const UPLOAD_TYPES = /\.(html?|js|mjs|css|json|png|jpe?g|webp|gif|svg|mp3|wav|ogg|m4a|glb|gltf|bin|wasm|woff2?|ttf|txt|md)$/i;
const SKIP_DIRS = new Set(['node_modules', 'src', 'assets', 'ref']);

const fail = (english, turkish, status = 400) => { throw Object.assign(new Error(say(english, turkish)), { status }); };
const line = (value, limit) => typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, limit) : undefined;
export const mockupSlug = text => String(text).toLocaleLowerCase('tr').replace(/ı/g, 'i').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'maket';
const validId = id => typeof id === 'string' && /^[a-z0-9][a-z0-9-]{0,59}$/.test(id);
const projectId = value => typeof value === 'string' && /^[\w-]{1,80}$/.test(value.trim()) ? value.trim() : null;
const isPage = name => /\.html?$/i.test(name) && !name.startsWith('_');
const entities = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const decode = text => text.replace(/&(#x?[0-9a-f]+|\w+);/gi, (all, code) => code[0] === '#' ? String.fromCodePoint(code[1].toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : Number(code.slice(1))) : entities[code.toLowerCase()] ?? all);

/** "anasayfa-kart-alternatifleri.html" → "Anasayfa kart alternatifleri"; a folder mockup shows its folder name. */
export function mockupLabel(file) {
  const parts = file.split('/');
  const base = parts.length > 1 ? parts[parts.length - 2] : parts[0].replace(/\.html?$/i, '');
  const words = base.replace(/[-_]+/g, ' ').trim();
  return words.charAt(0).toLocaleUpperCase('tr') + words.slice(1);
}

/** The screen a mockup is about, from the first word of its name: "anlat-oyun-ekrani.html" → "anlat". */
export function mockupCategory(file) {
  const parts = file.split('/');
  const base = parts.length > 1 ? parts[parts.length - 2] : parts[0];
  return base.toLocaleLowerCase('tr').split(/[-_. ]/)[0] || 'diger';
}

/** The <title> of an HTML page, read from its first 16 KB. */
export function pageTitle(head) {
  const match = /<title[^>]*>([^<]{1,200})<\/title>/i.exec(head);
  return match ? line(decode(match[1]), 120) || null : null;
}

/** The folder a linked source is served from: its git repository (so ../../assets links resolve), else the folder. */
async function serveRoot(source) {
  let folder = source;
  for (let depth = 0; depth < 6; depth++) {
    if (await stat(path.join(folder, '.git')).catch(() => null)) return folder;
    const parent = path.dirname(folder);
    if (parent === folder) break;
    folder = parent;
  }
  return source;
}

export class Mockups extends EventEmitter {
  /** `viewUrl(root, relative)`: the content server's address for a file under `root`. */
  constructor({ repo, viewUrl = (root, relative) => relative }) {
    super();
    this.repo = repo;
    this.root = path.join(repo, 'workspace', 'maketler');
    this.viewUrl = viewUrl;
    this.pending = new Map();
    this.titles = new Map();
    this.watcher = null;
    this.sources = new Map();
  }

  async init() {
    await mkdir(this.root, { recursive: true });
    this.watcher = this.watchFolder(this.root, name => {
      const parts = name.split(/[\\/]/);
      this.touched(parts[0], parts.slice(1).join('/'));
      if (parts[1] === 'maket.json') void this.syncSources();
    });
    await this.syncSources();
    return this;
  }

  watchFolder(folder, onChange) {
    try {
      const watcher = watch(folder, { recursive: true }, (event, name) => { if (name) onChange(String(name)); });
      watcher.on('error', () => watcher.close());
      return watcher;
    } catch { return null; }
  }

  close() {
    this.watcher?.close(); this.watcher = null;
    for (const item of this.sources.values()) item.watcher?.close();
    this.sources.clear();
    for (const item of this.pending.values()) clearTimeout(item.timer);
    this.pending.clear();
  }

  /** One watcher per linked app folder; a mockup saved there is reported as a change in its group. */
  async syncSources() {
    const entries = await readdir(this.root, { withFileTypes: true }).catch(() => []);
    const wanted = new Map();
    for (const entry of entries) {
      if (!entry.isDirectory() || !validId(entry.name)) continue;
      const source = await this.source(entry.name, await this.meta(entry.name));
      if (source) wanted.set(entry.name, source);
    }
    for (const [id, item] of this.sources) if (wanted.get(id) !== item.folder) { item.watcher?.close(); this.sources.delete(id); }
    for (const [id, folder] of wanted) {
      if (this.sources.has(id)) continue;
      this.sources.set(id, { folder, watcher: this.watchFolder(folder, name => this.touched(id, `@${name.split(/[\\/]/).join('/')}`)) });
    }
  }

  // Several writes in a row (an agent saving, a temp file renamed) become one event per group.
  touched(id, file) {
    if (!validId(id) || file.replace(/^@/, '').split('/').some(part => part.startsWith('.')) || /\.tmp$/i.test(file)) return;
    const item = this.pending.get(id) || { files: new Set(), timer: null };
    if (file) item.files.add(file);
    clearTimeout(item.timer);
    item.timer = setTimeout(() => { this.pending.delete(id); this.emit('changed', { id, files: [...item.files] }); }, 350);
    item.timer.unref?.();
    this.pending.set(id, item);
  }

  folder(id) {
    if (!validId(id)) fail('Unknown mockup group.', 'Bilinmeyen maket grubu.', 404);
    return path.join(this.root, id);
  }

  async meta(id) { return readJson(path.join(this.folder(id), 'maket.json'), {}); }

  /** The linked app folder (absolute, or relative to the repository), when it exists. */
  async source(id, meta) {
    if (typeof meta.source !== 'string' || !meta.source.trim()) return null;
    const folder = path.resolve(this.repo, meta.source.trim());
    const info = await stat(folder).catch(() => null);
    return info?.isDirectory() ? folder : null;
  }

  async title(file, info) {
    const key = `${file}|${info.size}|${info.mtimeMs}`;
    if (this.titles.has(key)) return this.titles.get(key);
    let value = null;
    const handle = await open(file, 'r').catch(() => null);
    if (handle) {
      try { const buffer = Buffer.alloc(16384); const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0); value = pageTitle(buffer.subarray(0, bytesRead).toString('utf8')); }
      finally { await handle.close(); }
    }
    if (this.titles.size > 4000) this.titles.clear();
    this.titles.set(key, value);
    return value;
  }

  /** The HTML pages of one folder: files at its top and <folder>/index.html. */
  async pages(folder, where, serveFrom, labels = {}) {
    const entries = await readdir(folder, { withFileTypes: true }).catch(() => []);
    const found = [];
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue;
      if (entry.isFile() && isPage(entry.name)) found.push(entry.name);
      else if (entry.isDirectory() && !SKIP_DIRS.has(entry.name)) {
        const inner = await stat(path.join(folder, entry.name, 'index.html')).catch(() => null);
        if (inner?.isFile()) found.push(`${entry.name}/index.html`);
      }
    }
    return Promise.all(found.map(async file => {
      const full = path.join(folder, ...file.split('/'));
      const info = await stat(full);
      const relative = path.relative(serveFrom, full).split(path.sep).map(encodeURIComponent).join('/');
      return {
        key: `${where === 'source' ? '@' : ''}${file}`, file, where,
        title: line(labels[file], 120) || await this.title(full, info) || mockupLabel(file),
        name: mockupLabel(file), category: mockupCategory(file),
        size: info.size, modifiedAt: info.mtime.toISOString(), path: full,
        url: this.viewUrl(serveFrom, relative),
      };
    }));
  }

  async summary(id, withItems) {
    const folder = this.folder(id);
    const info = await stat(folder).catch(() => null);
    if (!info?.isDirectory()) fail('This mockup group no longer exists.', 'Bu maket grubu artık yok.', 404);
    const meta = await this.meta(id);
    const labels = meta.labels && typeof meta.labels === 'object' ? meta.labels : {};
    const source = await this.source(id, meta);
    const own = await this.pages(folder, 'local', this.repo, labels);
    const linked = source ? await this.pages(source, 'source', await serveRoot(source), labels) : [];
    const items = [...own, ...linked].sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt));
    const cover = (await readdir(folder).catch(() => [])).find(name => /^(kapak|cover)\.(png|jpe?g|webp|gif|svg)$/i.test(name));
    const times = [info.mtime.getTime(), ...items.map(item => Date.parse(item.modifiedAt))];
    return {
      id, folder,
      title: line(meta.title, 80) || id,
      emoji: line(meta.emoji, 8) || '🖼️',
      project: projectId(meta.project),
      source: typeof meta.source === 'string' && meta.source.trim() ? meta.source.trim() : null,
      sourceFolder: source,
      sourceMissing: !!meta.source && !source,
      // Display names for the categories (the first word of the file names), e.g. { "harfcemberi": "Harf Çemberi" }.
      categories: Object.fromEntries(Object.entries(meta.categories && typeof meta.categories === 'object' ? meta.categories : {}).map(([key, value]) => [key, line(value, 40)]).filter(([, value]) => value)),
      cover: cover ? this.viewUrl(this.repo, ['workspace', 'maketler', id, cover].map(encodeURIComponent).join('/')) : null,
      count: items.length,
      updated: new Date(Math.max(...times)).toISOString(),
      ...(withItems ? { items } : {}),
    };
  }

  async list() {
    await mkdir(this.root, { recursive: true });
    const entries = await readdir(this.root, { withFileTypes: true });
    const groups = [];
    for (const entry of entries) {
      if (!entry.isDirectory() || !validId(entry.name)) continue;
      const item = await this.summary(entry.name, false).catch(() => null);
      if (item) groups.push(item);
    }
    groups.sort((a, b) => b.updated.localeCompare(a.updated));
    return { root: this.root, groups };
  }

  get(id) { return this.summary(id, true); }

  /** The mockups some written files belong to (a page, or a file of a folder mockup), at most `limit`:
   *  { group, key, title, groupTitle, files: the written files that belong to it }. A chat's result and its messages link to them (TOA-22). */
  async locate(files, limit = 6) {
    const wanted = [...new Set((files || []).filter(file => typeof file === 'string' && path.isAbsolute(file)).map(file => path.resolve(file)))].slice(0, 200);
    if (!wanted.length) return [];
    const inside = (file, folder) => { const relative = path.relative(folder, file); return !!relative && !relative.startsWith('..') && !path.isAbsolute(relative); };
    const same = (a, b) => process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
    const { groups } = await this.list().catch(() => ({ groups: [] }));
    const found = [];
    for (const group of groups) {
      const mine = wanted.filter(file => inside(file, group.folder) || (group.sourceFolder && inside(file, group.sourceFolder)));
      if (!mine.length) continue;
      const { items } = await this.get(group.id).catch(() => ({ items: [] }));
      for (const item of items) {
        const folderPage = item.file.endsWith('/index.html') ? path.dirname(item.path) : null;
        const files = mine.filter(file => same(file, item.path) || (folderPage && inside(file, folderPage)));
        if (files.length) found.push({ group: group.id, key: item.key, title: item.title, groupTitle: group.title, files });
      }
    }
    return found.slice(0, limit);
  }

  async create({ title, emoji, project, source } = {}) {
    const name = line(title, 80);
    if (!name) fail('Give the group a name.', 'Gruba bir ad verin.');
    const base = mockupSlug(name);
    let id = base;
    for (let n = 2; await stat(path.join(this.root, id)).catch(() => null); n++) id = `${base}-${n}`;
    await mkdir(this.folder(id), { recursive: true });
    const meta = { title: name, emoji: line(emoji, 8) || '🖼️', created: new Date().toISOString() };
    if (projectId(project)) meta.project = projectId(project);
    if (source !== undefined && source !== null && source !== '') meta.source = await this.checkSource(source);
    await saveJson(path.join(this.folder(id), 'maket.json'), meta);
    await this.syncSources();
    return this.get(id);
  }

  async checkSource(value) {
    const text = line(value, 400);
    const info = text ? await stat(path.resolve(this.repo, text)).catch(() => null) : null;
    if (!info?.isDirectory()) fail('That folder was not found.', 'Bu klasör bulunamadı.');
    return text;
  }

  async update(id, patch = {}) {
    await this.summary(id, false);
    const meta = await this.meta(id);
    const title = line(patch.title, 80);
    if (patch.title !== undefined && !title) fail('Give the group a name.', 'Gruba bir ad verin.');
    if (title) meta.title = title;
    if (patch.emoji !== undefined) meta.emoji = line(patch.emoji, 8) || '🖼️';
    if (patch.project !== undefined) {
      if (patch.project !== null && patch.project !== '' && !projectId(patch.project)) fail('Unknown project.', 'Bilinmeyen proje.');
      if (projectId(patch.project)) meta.project = projectId(patch.project); else delete meta.project;
    }
    if (patch.source !== undefined) { if (patch.source) meta.source = await this.checkSource(patch.source); else delete meta.source; }
    await saveJson(path.join(this.folder(id), 'maket.json'), meta);
    await this.syncSources();
    return this.get(id);
  }

  /** A mockup the user dropped in (an HTML page or a file it loads), streamed into the group's own folder. */
  async upload(id, rawName, stream) {
    await this.summary(id, false);
    const name = path.basename(String(rawName || '')).replace(/[<>:"|?*\\/]/g, '').trim();
    if (!name || name.startsWith('.') || !UPLOAD_TYPES.test(name) || name.toLowerCase() === 'maket.json') fail('Add an HTML mockup or a file it uses (images, scripts).', 'Bir HTML maket ya da onun kullandığı bir dosya (resim, betik) ekleyin.');
    const target = path.join(this.folder(id), name);
    const temp = `${target}.${Date.now()}.tmp`;
    let size = 0;
    const limit = new Transform({ transform(chunk, encoding, done) { size += chunk.length; done(size > MAX_UPLOAD ? Object.assign(new Error(say('Files can be up to 150 MB.', 'Dosyalar en fazla 150 MB olabilir.')), { status: 413 }) : null, chunk); } });
    try { await pipeline(stream, limit, createWriteStream(temp)); await rename(temp, target); }
    catch (error) { await unlink(temp).catch(() => {}); throw error; }
    return { file: name, size };
  }

  /** One mockup packed into a single HTML file in the Downloads folder, to send to a phone. */
  async share(id, key, folder) {
    const group = await this.get(id);
    const item = group.items.find(entry => entry.key === key);
    if (!item) fail('Unknown mockup.', 'Bilinmeyen maket.', 404);
    const name = mockupSlug(item.file.includes('/') ? item.file.split('/').at(-2) : item.file.replace(/.html?$/i, ''));
    return saveBundle(item.where === 'source' ? await serveRoot(group.sourceFolder) : this.repo, item.path, name, folder);
  }

  /**
   * Moves a mockup to the trash folder, with a .json note of where it was. A folder mockup of the
   * group goes with its folder; in a linked app folder only the page moves, since the app's other
   * mockups may share the files beside it.
   */
  async remove(id, key, trashRoot) {
    const group = await this.get(id);
    const item = group.items.find(entry => entry.key === key);
    if (!item) fail('Unknown mockup.', 'Bilinmeyen maket.', 404);
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    await mkdir(trashRoot, { recursive: true });
    const source = item.where === 'local' && item.file.includes('/') ? path.dirname(item.path) : item.path;
    const target = path.join(trashRoot, `${id}-${stamp}-${(item.where === 'local' ? item.file.split('/')[0] : item.file.replace(/\//g, '-'))}`);
    await rename(source, target).catch(async error => {
      if (['EBUSY', 'EPERM', 'EACCES'].includes(error.code)) fail('A program is still using this mockup. Close it, then try again.', 'Bu maketi hâlâ bir program kullanıyor. Onu kapatıp yeniden deneyin.', 409);
      if (error.code !== 'EXDEV') throw error;
      await cp(source, target, { recursive: true }); await rm(source, { recursive: true, force: true });
    });
    await writeFile(`${target}.json`, JSON.stringify({ from: source, group: id, removedAt: new Date().toISOString() }, null, 2), 'utf8');
    return this.get(id);
  }
}
