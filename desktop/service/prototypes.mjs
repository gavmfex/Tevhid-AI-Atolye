import { EventEmitter } from 'node:events';
import { createWriteStream, watch } from 'node:fs';
import { mkdir, readdir, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';
import path from 'node:path';
import { saveBundle } from './mockup-bundle.mjs';
import { readJson, saveJson, say } from './util.mjs';

// Prototypes (Prototipler): small playable try-outs made before a game starts. Each one is a folder
// under workspace/prototipler/<id>/ holding plan.md (the user's plan), prototip.json (name, emoji,
// build labels, the project card it belongs to) and one or more HTML builds the Workshop plays in a frame. The folder is watched so a
// build an agent rewrites reloads by itself. No AI is involved unless the user sends the plan to one.

const MAX_PLAN = 200 * 1024;
const MAX_UPLOAD = 150 * 1024 * 1024;
const UPLOAD_TYPES = /\.(html?|js|mjs|css|json|png|jpe?g|webp|gif|svg|mp3|wav|ogg|m4a|glb|gltf|bin|wasm|woff2?|ttf|txt|md)$/i;
const SKIP_DIRS = new Set(['node_modules', 'src', 'assets']);

const fail = (english, turkish, status = 400) => { throw Object.assign(new Error(say(english, turkish)), { status }); };
const line = (value, limit) => typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, limit) : undefined;
export const prototypeSlug = text => String(text).toLocaleLowerCase('tr').replace(/ı/g, 'i').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'prototip';
const validId = id => typeof id === 'string' && /^[a-z0-9][a-z0-9-]{0,59}$/.test(id);
/** A project card id from workspace.json (e.g. "proje-ornek-deneme"); anything else means "no project". */
const projectId = value => typeof value === 'string' && /^[\w-]{1,80}$/.test(value.trim()) ? value.trim() : null;
const isBuild = name => /\.html?$/i.test(name);

export function planTemplate(title) {
  return `# ${title}

## Fikir
Oyun tek cümlede ne?

## Çekirdek döngü
Oyuncu ne yapar, ne kazanır, neden bir tur daha oynar?

## Bu prototipte neyi deniyorum?
-

## Oynadıktan sonra notlar
-

## Sonraki adım
-
`;
}

/** "muslimo-demo-3d.html" → "Muslimo demo 3d"; a folder build shows its folder name. */
export function buildLabel(file) {
  const parts = file.split('/');
  const base = parts.length > 1 ? parts[0] : parts[0].replace(/\.html?$/i, '');
  if (base.toLowerCase() === 'index') return say('Main build', 'Ana sürüm');
  const words = base.replace(/[-_]+/g, ' ').trim();
  return words.charAt(0).toLocaleUpperCase('tr') + words.slice(1);
}

/** The first real line under "## Fikir" (or the first plain line), for the card's info line. */
export function planSummary(plan) {
  const lines = String(plan || '').split(/\r?\n/).map(item => item.trim());
  const start = lines.findIndex(item => /^##\s*fikir/i.test(item));
  const first = lines.slice(start + 1).find(item => item && item !== '-') || '';
  const text = first.startsWith('#') ? '' : first.replace(/^[-*]\s*/, '');
  return text === 'Oyun tek cümlede ne?' ? '' : text.slice(0, 160);
}

/** What an agent gets when the user hands it the plan: where to write and how the screen plays it. */
export function prototypePrompt({ title, folder, plan }) {
  return [
    `Prototip: ${title}`,
    `Klasör: ${folder}`,
    '',
    'Aşağıdaki plana göre tarayıcıda çalışan, oynanabilir küçük bir prototip yap.',
    '- Ana dosya bu klasördeki index.html olsun (HTML + CSS + JS). Bir kütüphane gerekiyorsa (ör. three.js) dosyasını bu klasöre koy ya da HTML\'e göm; CDN\'e bağlı kalma.',
    '- Telefon ekranında (dikey) ve masaüstünde oynanabilsin: dokunma + fare/klavye.',
    '- Atölyenin Prototipler ekranı dosyayı bir çerçevede açar ve her kaydettiğinde kendiliğinden yeniler.',
    '- Ayrı bir deneme sürümü yapacaksan yeni bir adla kaydet (ör. index-v2.html); eskisini silme.',
    '- plan.md kullanıcının planıdır, onu değiştirme. Bitince ne yaptığını ve nasıl oynandığını kısaca yaz.',
    '',
    '--- plan.md ---',
    plan.trim() || '(Plan henüz boş.)',
  ].join('\n');
}

export class Prototypes extends EventEmitter {
  constructor({ repo }) {
    super();
    this.repo = repo;
    this.root = path.join(repo, 'workspace', 'prototipler');
    this.pending = new Map();
    this.watcher = null;
  }

  async init() {
    await mkdir(this.root, { recursive: true });
    try {
      this.watcher = watch(this.root, { recursive: true }, (event, name) => { if (name) this.touched(String(name)); });
      this.watcher.on('error', () => { this.watcher?.close(); this.watcher = null; });
    } catch { this.watcher = null; }
    return this;
  }

  close() { this.watcher?.close(); this.watcher = null; for (const item of this.pending.values()) clearTimeout(item.timer); this.pending.clear(); }

  // Several writes in a row (an agent saving, a temp file renamed) become one event per prototype.
  touched(name) {
    const parts = name.split(/[\\/]/);
    const [id] = parts, file = parts.slice(1).join('/');
    if (!validId(id) || parts.some(part => part.startsWith('.')) || /\.tmp$/i.test(name)) return;
    const item = this.pending.get(id) || { files: new Set(), timer: null };
    if (file) item.files.add(file);
    clearTimeout(item.timer);
    item.timer = setTimeout(() => { this.pending.delete(id); this.emit('changed', { id, files: [...item.files] }); }, 350);
    item.timer.unref?.();
    this.pending.set(id, item);
  }

  folder(id) {
    if (!validId(id)) fail('Unknown prototype.', 'Bilinmeyen prototip.', 404);
    return path.join(this.root, id);
  }

  async meta(id) { return readJson(path.join(this.folder(id), 'prototip.json'), {}); }

  async builds(id, meta) {
    const folder = this.folder(id);
    const entries = await readdir(folder, { withFileTypes: true }).catch(() => []);
    const found = [];
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue;
      if (entry.isFile() && isBuild(entry.name)) found.push(entry.name);
      else if (entry.isDirectory() && !SKIP_DIRS.has(entry.name)) {
        const inner = await stat(path.join(folder, entry.name, 'index.html')).catch(() => null);
        if (inner?.isFile()) found.push(`${entry.name}/index.html`);
      }
    }
    const labels = meta.labels && typeof meta.labels === 'object' ? meta.labels : {};
    const result = await Promise.all(found.map(async file => {
      const info = await stat(path.join(folder, ...file.split('/')));
      return { file, label: line(labels[file], 40) || buildLabel(file), size: info.size, modifiedAt: info.mtime.toISOString() };
    }));
    const main = typeof meta.main === 'string' && found.includes(meta.main) ? meta.main : found.includes('index.html') ? 'index.html' : null;
    return result.sort((a, b) => Number(b.file === main) - Number(a.file === main) || a.file.localeCompare(b.file, 'tr'));
  }

  async summary(id) {
    const folder = this.folder(id);
    const info = await stat(folder).catch(() => null);
    if (!info?.isDirectory()) fail('This prototype no longer exists.', 'Bu prototip artık yok.', 404);
    const meta = await this.meta(id);
    const builds = await this.builds(id, meta);
    const planFile = path.join(folder, 'plan.md');
    const plan = await readFile(planFile, 'utf8').catch(() => '');
    const planInfo = await stat(planFile).catch(() => null);
    const cover = (await readdir(folder).catch(() => [])).find(name => /^(kapak|cover)\.(png|jpe?g|webp|gif|svg)$/i.test(name)) || null;
    const times = [info.mtime, planInfo?.mtime, ...builds.map(item => new Date(item.modifiedAt))].filter(Boolean).map(value => value.getTime());
    return {
      id, folder,
      title: line(meta.title, 80) || id,
      emoji: line(meta.emoji, 8) || '🧪',
      project: projectId(meta.project),
      created: meta.created || info.birthtime.toISOString(),
      updated: new Date(Math.max(...times)).toISOString(),
      builds, cover, summary: planSummary(plan), plan,
    };
  }

  async list() {
    await mkdir(this.root, { recursive: true });
    const entries = await readdir(this.root, { withFileTypes: true });
    const items = [];
    for (const entry of entries) {
      if (!entry.isDirectory() || !validId(entry.name)) continue;
      const item = await this.summary(entry.name).catch(() => null);
      if (item) { delete item.plan; items.push(item); }
    }
    items.sort((a, b) => b.updated.localeCompare(a.updated));
    return { root: this.root, items };
  }

  get(id) { return this.summary(id); }

  async create({ title, emoji, project } = {}) {
    const name = line(title, 80);
    if (!name) fail('Give the prototype a name.', 'Prototipe bir ad verin.');
    const base = prototypeSlug(name);
    let id = base;
    for (let n = 2; await stat(path.join(this.root, id)).catch(() => null); n++) id = `${base}-${n}`;
    const folder = path.join(this.root, id);
    await mkdir(folder, { recursive: true });
    const meta = { title: name, emoji: line(emoji, 8) || '🧪', created: new Date().toISOString(), labels: {} };
    if (projectId(project)) meta.project = projectId(project);
    await saveJson(path.join(folder, 'prototip.json'), meta);
    await writeFile(path.join(folder, 'plan.md'), planTemplate(name), 'utf8');
    return this.get(id);
  }

  async update(id, patch = {}) {
    const meta = await this.meta(id);
    await this.summary(id);
    const title = line(patch.title, 80);
    if (patch.title !== undefined && !title) fail('Give the prototype a name.', 'Prototipe bir ad verin.');
    if (title) meta.title = title;
    if (patch.emoji !== undefined) meta.emoji = line(patch.emoji, 8) || '🧪';
    if (patch.project !== undefined) {
      if (patch.project !== null && patch.project !== '' && !projectId(patch.project)) fail('Unknown project.', 'Bilinmeyen proje.');
      if (projectId(patch.project)) meta.project = projectId(patch.project); else delete meta.project;
    }
    if (patch.main !== undefined) meta.main = typeof patch.main === 'string' ? patch.main : null;
    if (patch.labels && typeof patch.labels === 'object') {
      meta.labels = { ...(meta.labels || {}) };
      for (const [file, label] of Object.entries(patch.labels)) { const value = line(label, 40); if (value) meta.labels[file] = value; else delete meta.labels[file]; }
    }
    await saveJson(path.join(this.folder(id), 'prototip.json'), meta);
    return this.get(id);
  }

  async savePlan(id, text) {
    if (typeof text !== 'string' || Buffer.byteLength(text) > MAX_PLAN) fail('The plan must be text of up to 200 KB.', 'Plan en fazla 200 KB metin olabilir.');
    await this.summary(id);
    await writeFile(path.join(this.folder(id), 'plan.md'), text.replace(/\r/g, ''), 'utf8');
    return { saved: true, at: new Date().toISOString() };
  }

  /** A file the user dropped in (an HTML build or something it loads), streamed into the folder. */
  async upload(id, rawName, stream) {
    await this.summary(id);
    const name = path.basename(String(rawName || '')).replace(/[<>:"|?*\\/]/g, '').trim();
    if (!name || name.startsWith('.') || !UPLOAD_TYPES.test(name) || ['plan.md', 'prototip.json'].includes(name.toLowerCase())) fail('Add an HTML file or a file it uses (images, sounds, scripts).', 'Bir HTML dosyası ya da onun kullandığı bir dosya (resim, ses, betik) ekleyin.');
    const target = path.join(this.folder(id), name);
    const temp = `${target}.${Date.now()}.tmp`;
    let size = 0;
    const limit = new Transform({ transform(chunk, encoding, done) { size += chunk.length; done(size > MAX_UPLOAD ? Object.assign(new Error(say('Files can be up to 150 MB.', 'Dosyalar en fazla 150 MB olabilir.')), { status: 413 }) : null, chunk); } });
    try { await pipeline(stream, limit, createWriteStream(temp)); await rename(temp, target); }
    catch (error) { await unlink(temp).catch(() => {}); throw error; }
    return { file: name, size };
  }

  /** Builds and whole prototypes are moved to the state folder, never deleted outright. */
  async remove(id, file, trashRoot) {
    const folder = this.folder(id);
    await this.summary(id);
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    await mkdir(trashRoot, { recursive: true });
    if (file) {
      const builds = await this.builds(id, await this.meta(id));
      if (!builds.some(item => item.file === file)) fail('Unknown build.', 'Bilinmeyen sürüm.', 404);
      const source = path.join(folder, ...file.split('/'));
      await rename(file.includes('/') ? path.dirname(source) : source, path.join(trashRoot, `${id}-${stamp}-${file.split('/')[0]}`));
      return this.get(id);
    }
    // Windows keeps a folder that a running chat works in locked.
    await rename(folder, path.join(trashRoot, `${id}-${stamp}`)).catch(error => {
      if (['EBUSY', 'EPERM', 'EACCES'].includes(error.code)) fail('A chat or program is still working in this prototype. Close it, then try again.', 'Bu prototipin klasöründe hâlâ bir sohbet ya da program çalışıyor. Onu kapatıp yeniden deneyin.', 409);
      throw error;
    });
    return { removed: id };
  }

  /** One build packed into a single HTML file in the Downloads folder, to play on a phone. */
  async share(id, file, folder) {
    const item = await this.summary(id);
    const build = item.builds.find(entry => entry.file === file) ?? item.builds[0];
    if (!build) fail('This prototype has no build yet.', 'Bu prototipin henüz bir sürümü yok.', 404);
    const name = prototypeSlug(item.builds.length > 1 ? `${item.title} ${build.label}` : item.title);
    return saveBundle(this.repo, path.join(this.folder(id), ...build.file.split('/')), name, folder);
  }

  async prompt(id) {
    const item = await this.get(id);
    return prototypePrompt({ title: item.title, folder: item.folder, plan: item.plan });
  }
}
