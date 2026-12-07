import { EventEmitter } from 'node:events';
import { watch } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { say, within } from './util.mjs';

// Oyun Sesleri: the shared sound-effect library of every game, in ses-kutuphanesi/ of the Workshop folder.
// sesler.json is the index (categories, outside archives, sounds); the files sit in one folder per category.
// The screen (src/desktop/Sounds.tsx) lists them by category and plays them in the window. Read only: agents add
// sounds by hand following ses-kutuphanesi/README.md. The folder is watched, so a new record shows at once.

export const SOUNDS_FOLDER = 'ses-kutuphanesi';
const INDEX = 'sesler.json';
const STATES = ['onaylı', 'indirildi', 'reddedildi'];
/** Used when sesler.json has no category list (or no file yet). */
export const DEFAULT_CATEGORIES = [
  { id: 'yiyecek-ve-meyve', ad: 'Yiyecek ve meyve', emoji: '🍎', renk: '#f97316' },
  { id: 'su-ve-sivi', ad: 'Su ve sıvı', emoji: '💧', renk: '#38bdf8' },
  { id: 'darbe-ve-kirilma', ad: 'Darbe ve kırılma', emoji: '💥', renk: '#f43f5e' },
  { id: 'agiz-ve-pop', ad: 'Ağız ve pop', emoji: '🫧', renk: '#e879f9' },
  { id: 'arayuz-ve-dugme', ad: 'Arayüz ve düğme', emoji: '🔘', renk: '#a78bfa' },
  { id: 'doga-ve-ortam', ad: 'Doğa ve ortam', emoji: '🌿', renk: '#22c55e' },
  { id: 'insan-ve-cocuk', ad: 'İnsan ve çocuk', emoji: '🧒', renk: '#facc15' },
  { id: 'hareket-ve-whoosh', ad: 'Hareket ve whoosh', emoji: '💨', renk: '#2dd4bf' },
  { id: 'diger', ad: 'Diğer', emoji: '🎵', renk: '#94a3b8' },
];

const text = (value, max = 400) => typeof value === 'string' ? value.trim().slice(0, max) : '';
const color = value => /^#[0-9a-f]{3,8}$/i.test(value || '') ? value : '';

/** Normalises sesler.json: unknown fields are dropped, a broken record keeps what it can. */
export function readIndex(raw) {
  const source = raw && typeof raw === 'object' ? raw : {};
  const listed = Array.isArray(source.kategoriler) ? source.kategoriler : [];
  const categories = (listed.length ? listed : DEFAULT_CATEGORIES)
    .filter(item => item && text(item.id, 80))
    .map(item => ({ id: text(item.id, 80), name: text(item.ad, 80) || text(item.id, 80), emoji: text(item.emoji, 16), color: color(item.renk) }));
  const archives = (Array.isArray(source.disArsivler) ? source.disArsivler : [])
    .filter(item => item && text(item.yol, 1000))
    .map(item => ({ name: text(item.ad, 120) || path.basename(text(item.yol, 1000)), path: text(item.yol, 1000), note: text(item.not) }));
  const sounds = (Array.isArray(source.sesler) ? source.sesler : []).filter(item => item && text(item.dosya, 500)).map((item, index) => {
    const kaynak = item.kaynak && typeof item.kaynak === 'object' ? item.kaynak : {};
    const atif = item.atif && typeof item.atif === 'object' ? item.atif : {};
    const link = text(kaynak.baglanti, 1000);
    return {
      id: text(item.id, 120) || `ses-${index + 1}`,
      name: text(item.ad, 160) || path.basename(text(item.dosya, 500)),
      file: text(item.dosya, 500),
      original: text(item.ozgunDosya, 500),
      category: text(item.kategori, 80) || 'diger',
      state: STATES.includes(item.durum) ? item.durum : 'indirildi',
      approvedAt: text(item.onayTarihi, 20),
      games: (Array.isArray(item.oyunlar) ? item.oyunlar : []).filter(use => use && text(use.oyun, 120)).map(use => ({ game: text(use.oyun, 120), place: text(use.yer, 200) })),
      source: { site: text(kaynak.site, 120), name: text(kaynak.ozgunAd, 300), link: /^https?:\/\//i.test(link) ? link : '', number: text(String(kaynak.kimlik ?? ''), 40) },
      license: text(item.lisans, 200),
      attribution: { required: atif.gerekli === true, added: atif.eklendi === true, text: text(atif.metin, 300) },
      duration: Number.isFinite(item.sure) && item.sure >= 0 ? item.sure : null,
      added: text(item.eklenme, 20),
      note: text(item.not, 1000),
    };
  });
  // A sound whose category is not on the list still shows, under a heading of its own id.
  for (const sound of sounds) if (!categories.some(item => item.id === sound.category)) categories.push({ id: sound.category, name: sound.category, emoji: '', color: '' });
  return { categories, archives, sounds };
}

export class SoundLibrary extends EventEmitter {
  /** viewUrl(file) → a URL the window can play the file from. */
  constructor({ repo, viewUrl }) {
    super();
    Object.assign(this, { repo, root: path.join(repo, SOUNDS_FOLDER), viewUrl, watcher: null, parentWatcher: null, timer: null });
  }

  init() { this.watchRoot(); return this; }

  /** Watches the library; until the folder exists, watches the Workshop folder for it to appear. */
  watchRoot() {
    const changed = () => { clearTimeout(this.timer); this.timer = setTimeout(() => this.emit('changed'), 400); };
    try {
      this.watcher = watch(this.root, { recursive: true }, changed);
      this.watcher.on('error', () => { this.watcher?.close(); this.watcher = null; });
      this.parentWatcher?.close(); this.parentWatcher = null;
    } catch {
      this.watcher = null;
      if (this.parentWatcher) return;
      try {
        this.parentWatcher = watch(this.repo, (event, name) => { if (name === SOUNDS_FOLDER) { changed(); if (!this.watcher) this.watchRoot(); } });
        this.parentWatcher.on('error', () => { this.parentWatcher?.close(); this.parentWatcher = null; });
      } catch { this.parentWatcher = null; }
    }
  }

  close() { this.watcher?.close(); this.watcher = null; this.parentWatcher?.close(); this.parentWatcher = null; clearTimeout(this.timer); }

  /** The index with each file's URL and size; a missing file is marked, not dropped. */
  async list() {
    let raw = null, error = '';
    try { raw = JSON.parse(await readFile(path.join(this.root, INDEX), 'utf8')); } catch (value) {
      if (value.code !== 'ENOENT') error = say(`${INDEX} could not be read: ${value.message}`, `${INDEX} okunamadı: ${value.message}`);
    }
    const exists = !!(await stat(this.root).catch(() => null))?.isDirectory();
    const index = readIndex(raw);
    const resolve = async relative => {
      if (!relative) return null;
      const file = path.resolve(this.root, relative);
      if (!within(this.root, file)) return null;
      const info = await stat(file).catch(() => null);
      return info?.isFile() ? { path: file, url: this.viewUrl(file), size: info.size } : { path: file, url: '', size: 0, missing: true };
    };
    const sounds = await Promise.all(index.sounds.map(async sound => {
      const [main, original] = await Promise.all([resolve(sound.file), resolve(sound.original)]);
      return { ...sound, path: main?.path || '', url: main?.url || '', size: main?.size || 0, missing: !main || !!main.missing, originalUrl: original && !original.missing ? original.url : '' };
    }));
    return { folder: this.root, exists, error, categories: index.categories, archives: index.archives, sounds };
  }
}
