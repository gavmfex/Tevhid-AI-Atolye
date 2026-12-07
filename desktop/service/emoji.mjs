import { EventEmitter } from 'node:events';
import { watch } from 'node:fs';
import { cp, mkdir, readdir, readFile, rename, rm, stat, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { inflateRawSync } from 'node:zlib';
import { body, readJson, saveJson, say, within } from './util.mjs';

// Emoji sets (Emojiler): the pictures the chat shows in place of ordinary Unicode emojis. Agents
// keep writing Unicode, so no tokens are spent; the app swaps the emojis of the active set while
// rendering. Layout (see workspace/emoji/README.md):
//   workspace/emoji/emoji.json            { "active": "<set id>" }
//   workspace/emoji/<id>/set.json         { name, description, emojis: { "📌": { file, color? } | "file" }, originals? }
//   workspace/emoji/<id>/<file>.svg|png   one picture per emoji
// `color` tints a one-colour picture with a theme colour (it follows light and dark themes);
// without it the picture keeps its own colours. `originals` remembers what a replaced emoji was,
// so it can be reset.

const ID = /^[a-z0-9][a-z0-9-]{0,47}$/;
const IMAGE = /\.(svg|png|webp)$/i;
export const EMOJI_COLORS = ['accent', 'accent2', 'green', 'amber', 'blue', 'red', 'text'];
const MAX_IMAGE = 1024 * 1024;
const MAX_PACK = 100 * 1024 * 1024;
const MAX_PACK_FILES = 5000;
const EMOJI = /\p{RI}\p{RI}|[#*0-9]️?⃣|\p{Extended_Pictographic}️?\p{EMod}?(?:‍\p{Extended_Pictographic}️?\p{EMod}?)*/gu;

const fail = (en, tr, status = 400) => { throw Object.assign(new Error(say(en, tr)), { status }); };
/** The key an emoji is stored under: the emoji without U+FE0F variation selectors. */
export const emojiKey = emoji => String(emoji).replace(/️/g, '');
export const isSingleEmoji = text => { const found = String(text).match(EMOJI); return !!found && found.length === 1 && found[0] === text; };

/**
 * The emoji a pack file stands for, from its name: the emoji itself (`📌.svg`) or its code points
 * in hex as emoji packs name them (`1f4cc.svg`, `1F4CC.png`, `emoji_u1f4cc.png`, `1f469-200d-1f4bb.svg`).
 */
export function emojiFromName(name) {
  const base = path.basename(String(name)).replace(/\.[^.]+$/, '').trim();
  if (isSingleEmoji(base)) return emojiKey(base);
  const hex = base.replace(/^(?:emoji_)?u(?=[0-9a-f])/i, '');
  if (!/^[0-9a-f]{2,6}(?:[-_ ][0-9a-f]{2,6})*$/i.test(hex)) return null;
  try { const text = String.fromCodePoint(...hex.split(/[-_ ]/).map(part => parseInt(part, 16))); return isSingleEmoji(text) || isSingleEmoji(text + '️') ? emojiKey(text) : null; }
  catch { return null; }
}

/** Whether the bytes are an SVG, PNG or WebP picture. */
function imageType(data) {
  if (data.length >= 8 && data.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return 'png';
  if (data.length >= 12 && data.toString('latin1', 0, 4) === 'RIFF' && data.toString('latin1', 8, 12) === 'WEBP') return 'webp';
  if (/<svg[\s>]/i.test(data.subarray(0, 4096).toString('utf8'))) return 'svg';
  return null;
}

/** The entries of a ZIP file (stored or deflated) that may matter for a pack: pictures and set.json. */
export function readZip(buffer) {
  let end = -1;
  for (let index = buffer.length - 22; index >= Math.max(0, buffer.length - 65557); index--) if (buffer.readUInt32LE(index) === 0x06054b50) { end = index; break; }
  if (end < 0) fail('This is not a ZIP file.', 'Bu bir ZIP dosyası değil.');
  const count = buffer.readUInt16LE(end + 10), entries = [];
  let at = buffer.readUInt32LE(end + 16);
  for (let index = 0; index < count && entries.length < MAX_PACK_FILES; index++) {
    if (at + 46 > buffer.length || buffer.readUInt32LE(at) !== 0x02014b50) fail('The ZIP file is damaged.', 'ZIP dosyası bozuk.');
    const method = buffer.readUInt16LE(at + 10), packed = buffer.readUInt32LE(at + 20), size = buffer.readUInt32LE(at + 24);
    const nameLength = buffer.readUInt16LE(at + 28), extraLength = buffer.readUInt16LE(at + 30), commentLength = buffer.readUInt16LE(at + 32), local = buffer.readUInt32LE(at + 42);
    const name = buffer.toString('utf8', at + 46, at + 46 + nameLength).replace(/\\/g, '/');
    at += 46 + nameLength + extraLength + commentLength;
    if (name.endsWith('/') || !(IMAGE.test(name) || /(^|\/)set\.json$/i.test(name)) || size > MAX_IMAGE || ![0, 8].includes(method)) continue;
    if (local + 30 > buffer.length || buffer.readUInt32LE(local) !== 0x04034b50) continue;
    const start = local + 30 + buffer.readUInt16LE(local + 26) + buffer.readUInt16LE(local + 28);
    const raw = buffer.subarray(start, start + packed);
    try { entries.push({ name, data: method === 0 ? Buffer.from(raw) : inflateRawSync(raw, { maxOutputLength: MAX_IMAGE }) }); } catch { /* A damaged entry is skipped. */ }
  }
  return entries;
}

async function readStream(stream, limit, en, tr) {
  const chunks = []; let length = 0;
  for await (const chunk of stream) { length += chunk.length; if (length > limit) fail(en, tr, 413); chunks.push(chunk); }
  return Buffer.concat(chunks);
}

const slug = text => String(text || '').toLocaleLowerCase('tr').replace(/[çğıöşü]/g, letter => ({ ç: 'c', ğ: 'g', ı: 'i', ö: 'o', ş: 's', ü: 'u' })[letter]).normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
const codeName = key => [...key].map(char => char.codePointAt(0).toString(16)).join('-');
const entryOf = value => typeof value === 'string' ? { file: value } : value && typeof value === 'object' && typeof value.file === 'string' ? { file: value.file, ...(EMOJI_COLORS.includes(value.color) ? { color: value.color } : {}) } : null;
const stored = entry => entry.color ? { file: entry.file, color: entry.color } : { file: entry.file };

export class EmojiSets extends EventEmitter {
  /** viewUrl(file) → a URL the windows can load a picture from; chat({ agent, name, prompt }) opens a chat. */
  constructor({ repo, viewUrl, chat = null }) {
    super();
    Object.assign(this, { repo, root: path.join(repo, 'workspace', 'emoji'), trash: path.join(repo, '.atolye-durum', 'emoji-cop'), viewUrl, chat, watcher: null, timer: null });
  }

  async init() {
    await mkdir(this.root, { recursive: true });
    try {
      this.watcher = watch(this.root, { recursive: true }, () => this.changed());
      this.watcher.on('error', () => { this.watcher?.close(); this.watcher = null; });
    } catch { this.watcher = null; }
    return this;
  }

  close() { this.watcher?.close(); this.watcher = null; clearTimeout(this.timer); }
  changed() { clearTimeout(this.timer); this.timer = setTimeout(() => this.emit('changed'), 300); }

  folder(id) {
    if (typeof id !== 'string' || !ID.test(id)) fail('Unknown emoji set.', 'Bilinmeyen emoji seti.', 404);
    return path.join(this.root, id);
  }

  async readSet(id) {
    const value = await readJson(path.join(this.folder(id), 'set.json'), null);
    if (!value || typeof value !== 'object') fail('Unknown emoji set.', 'Bilinmeyen emoji seti.', 404);
    const emojis = {}, originals = {};
    for (const [emoji, entry] of Object.entries(value.emojis || {})) { const item = entryOf(entry); if (item) emojis[emojiKey(emoji)] = item; }
    for (const [emoji, entry] of Object.entries(value.originals || {})) { const item = entryOf(entry); if (item) originals[emojiKey(emoji)] = item; }
    return { name: typeof value.name === 'string' && value.name.trim() ? value.name.trim() : id, description: typeof value.description === 'string' ? value.description : '', emojis, originals };
  }

  async writeSet(id, set) {
    const value = { name: set.name, ...(set.description ? { description: set.description } : {}), emojis: Object.fromEntries(Object.entries(set.emojis).map(([emoji, entry]) => [emoji, stored(entry)])) };
    if (Object.keys(set.originals).length) value.originals = Object.fromEntries(Object.entries(set.originals).map(([emoji, entry]) => [emoji, stored(entry)]));
    await saveJson(path.join(this.folder(id), 'set.json'), value);
    this.changed();
  }

  url(id, file) { return this.viewUrl(path.join(this.folder(id), file)); }

  async ids() {
    const entries = await readdir(this.root, { withFileTypes: true }).catch(() => []);
    const found = [];
    for (const entry of entries) if (entry.isDirectory() && ID.test(entry.name) && await stat(path.join(this.root, entry.name, 'set.json')).then(() => true, () => false)) found.push(entry.name);
    return found.sort((a, b) => a === 'atolye' ? -1 : b === 'atolye' ? 1 : a.localeCompare(b));
  }

  async activeId() {
    const ids = await this.ids(), chosen = (await readJson(path.join(this.root, 'emoji.json'), {}))?.active;
    if (chosen === null || chosen === '') return null; // The user turned the sets off.
    return ids.includes(chosen) ? chosen : ids.includes('atolye') ? 'atolye' : ids[0] ?? null;
  }

  /** Every set with its size and one picture for its card. */
  async list() {
    const active = await this.activeId(), sets = [];
    for (const id of await this.ids()) {
      const set = await this.readSet(id).catch(() => null);
      if (!set) continue;
      const [emoji, entry] = Object.entries(set.emojis)[0] || [];
      sets.push({ id, name: set.name, description: set.description, count: Object.keys(set.emojis).length, active: id === active, cover: emoji ? { emoji, url: this.url(id, entry.file), color: entry.color ?? null } : null });
    }
    return { folder: this.root, active, colors: EMOJI_COLORS, sets };
  }

  /** One set with all its emojis. */
  async get(id) {
    const set = await this.readSet(id), active = await this.activeId();
    return { id, name: set.name, description: set.description, active: id === active, folder: this.folder(id), colors: EMOJI_COLORS,
      emojis: Object.entries(set.emojis).map(([emoji, entry]) => ({ emoji, file: entry.file, url: this.url(id, entry.file), color: entry.color ?? null, canReset: !!set.originals[emoji] })) };
  }

  /** What the chat needs: emoji key → picture URL and tint. */
  async active() {
    const id = await this.activeId();
    if (!id) return { id: null, emojis: {} };
    const set = await this.readSet(id);
    return { id, name: set.name, emojis: Object.fromEntries(Object.entries(set.emojis).map(([emoji, entry]) => [emoji, { url: this.url(id, entry.file), color: entry.color ?? null }])) };
  }

  async setActive(id) {
    if (id !== null) await this.readSet(id);
    await saveJson(path.join(this.root, 'emoji.json'), { active: id });
    this.changed();
    return this.list();
  }

  /** A new, empty set. */
  async create({ name } = {}) {
    const title = String(name || '').trim().slice(0, 60);
    if (!title) fail('Name the set.', 'Sete bir ad verin.');
    const id = await this.freeId(slug(title) || 'set');
    await mkdir(this.folder(id), { recursive: true });
    await this.writeSet(id, { name: title, description: '', emojis: {}, originals: {} });
    return this.get(id);
  }

  async freeId(base) {
    const ids = new Set(await readdir(this.root).catch(() => []));
    let id = base.slice(0, 40) || 'set';
    for (let index = 2; ids.has(id); index++) id = `${base.slice(0, 40)}-${index}`;
    return id;
  }

  /** Removes a file of the set unless set.json still points at it. */
  async dropFile(id, set, file) {
    const used = [...Object.values(set.emojis), ...Object.values(set.originals)].some(entry => entry.file === file);
    const target = path.join(this.folder(id), file);
    if (!used && within(this.folder(id), target) && path.basename(target) !== 'set.json') await unlink(target).catch(() => {});
  }

  /** Saves a picture for an emoji: replaces its picture (remembering the original) or adds a new emoji. */
  async putImage(id, emoji, rawName, data, color) {
    if (!isSingleEmoji(String(emoji || ''))) fail('Enter one emoji.', 'Tek bir emoji girin.');
    const set = await this.readSet(id), key = emojiKey(emoji), type = imageType(data);
    if (!type) fail('Choose an SVG, PNG or WebP picture.', 'SVG, PNG ya da WebP bir resim seçin.');
    if (data.length > MAX_IMAGE) fail('Pictures can be up to 1 MB.', 'Resimler en fazla 1 MB olabilir.', 413);
    if (color && !EMOJI_COLORS.includes(color)) fail('Unknown colour.', 'Bilinmeyen renk.');
    const file = `${slug(path.basename(String(rawName || '')).replace(/\.[^.]+$/, '')) || codeName(key)}-${randomBytes(3).toString('hex')}.${type}`;
    await writeFile(path.join(this.folder(id), file), data);
    const previous = set.emojis[key];
    if (previous && !set.originals[key]) set.originals[key] = previous;
    set.emojis[key] = { file, ...(color ? { color } : {}) };
    await this.writeSet(id, set);
    if (previous) await this.dropFile(id, set, previous.file);
    return this.get(id);
  }

  /** reset: back to the original picture; remove: the emoji shows as an ordinary emoji again; color: change the tint. */
  async entry(id, { emoji, action, color } = {}) {
    const set = await this.readSet(id), key = emojiKey(emoji || ''), current = set.emojis[key];
    if (!current) fail('This set has no picture for that emoji.', 'Bu sette o emojinin resmi yok.', 404);
    if (action === 'color') {
      if (color && !EMOJI_COLORS.includes(color)) fail('Unknown colour.', 'Bilinmeyen renk.');
      set.emojis[key] = { file: current.file, ...(color ? { color } : {}) };
      await this.writeSet(id, set);
    } else if (action === 'reset') {
      if (!set.originals[key]) fail('This emoji has not been changed.', 'Bu emoji değiştirilmemiş.');
      set.emojis[key] = set.originals[key]; delete set.originals[key];
      await this.writeSet(id, set); await this.dropFile(id, set, current.file);
    } else if (action === 'remove') {
      const original = set.originals[key];
      delete set.emojis[key]; delete set.originals[key];
      await this.writeSet(id, set); await this.dropFile(id, set, current.file);
      if (original) await this.dropFile(id, set, original.file);
    } else fail('Unknown action.', 'Bilinmeyen işlem.');
    return this.get(id);
  }

  /** Moves a set to .atolye-durum/emoji-cop (nothing is deleted for good). The Atölye set stays. */
  async removeSet(id) {
    if (id === 'atolye') fail('The Atölye set stays; you can change its emojis.', 'Atölye seti silinmez; emojilerini değiştirebilirsiniz.');
    await this.readSet(id);
    const target = path.join(this.trash, `${id}-${new Date().toISOString().replace(/[:.]/g, '-')}`);
    await mkdir(this.trash, { recursive: true });
    await rename(this.folder(id), target).catch(async error => {
      if (error.code !== 'EXDEV') throw error;
      await cp(this.folder(id), target, { recursive: true }); await rm(this.folder(id), { recursive: true, force: true });
    });
    const chosen = (await readJson(path.join(this.root, 'emoji.json'), {}))?.active;
    if (chosen === id) await saveJson(path.join(this.root, 'emoji.json'), { active: 'atolye' });
    this.changed();
    return this.list();
  }

  /** A pack from a folder: its pictures (up to two folders deep) and an optional set.json. */
  async importFolder(folder, name) {
    if (typeof folder !== 'string' || !path.isAbsolute(folder)) fail('Choose a folder.', 'Bir klasör seçin.');
    const files = [];
    const visit = async (directory, depth) => {
      for (const entry of await readdir(directory, { withFileTypes: true }).catch(() => [])) {
        if (files.length >= MAX_PACK_FILES || entry.name.startsWith('.')) continue;
        const file = path.join(directory, entry.name);
        if (entry.isDirectory() && depth < 2) await visit(file, depth + 1);
        else if (entry.isFile() && (IMAGE.test(entry.name) || entry.name.toLowerCase() === 'set.json')) {
          const info = await stat(file);
          if (info.size <= MAX_IMAGE) files.push({ name: path.relative(folder, file).split(path.sep).join('/'), data: await readFile(file) });
        }
      }
    };
    await visit(folder, 0);
    return this.importPack(files, name || path.basename(folder));
  }

  async importZip(rawName, data) {
    return this.importPack(readZip(data), path.basename(String(rawName || 'Emoji paketi')).replace(/\.zip$/i, ''));
  }

  /** Makes a new set from pack files. A set.json in the pack (our format) maps emojis to files;
   *  otherwise each picture's name says its emoji. */
  async importPack(files, fallbackName) {
    const manifest = files.filter(file => /(^|\/)set\.json$/i.test(file.name)).sort((a, b) => a.name.split('/').length - b.name.split('/').length)[0];
    const pictures = new Map(files.filter(file => IMAGE.test(file.name)).map(file => [file.name, file.data]));
    let title = String(fallbackName || '').trim() || 'Emoji paketi', description = '';
    const chosen = new Map();
    if (manifest) {
      let value = null;
      try { value = JSON.parse(manifest.data.toString('utf8')); } catch { fail('The set.json in the pack is not valid JSON.', 'Paketteki set.json geçerli bir JSON değil.'); }
      const base = manifest.name.includes('/') ? manifest.name.slice(0, manifest.name.lastIndexOf('/') + 1) : '';
      if (typeof value?.name === 'string' && value.name.trim()) title = value.name.trim();
      if (typeof value?.description === 'string') description = value.description;
      for (const [emoji, raw] of Object.entries(value?.emojis || {})) {
        const entry = entryOf(raw), data = entry && (pictures.get(base + entry.file.replace(/\\/g, '/')) || pictures.get(entry.file.replace(/\\/g, '/')));
        if (entry && data && isSingleEmoji(emoji)) chosen.set(emojiKey(emoji), { name: entry.file, data, color: entry.color });
      }
    }
    for (const [file, data] of pictures) { const key = emojiFromName(file); if (key && !chosen.has(key)) chosen.set(key, { name: file, data }); }
    const usable = [...chosen].filter(([, item]) => imageType(item.data));
    if (!usable.length) fail('No emoji pictures were found. Name each picture after its emoji (📌.svg) or its code (1f4cc.svg), or add a set.json.', 'Pakette tanınan emoji resmi yok. Her resmin adı emojinin kendisi (📌.svg) ya da kodu (1f4cc.svg) olmalı, ya da pakete bir set.json ekleyin.');
    const id = await this.freeId(slug(title) || 'paket'), folder = this.folder(id), emojis = {}, names = new Set();
    await mkdir(folder, { recursive: true });
    for (const [key, item] of usable) {
      const extension = imageType(item.data);
      let file = `${slug(path.basename(item.name).replace(/\.[^.]+$/, '')) || codeName(key)}.${extension}`;
      for (let index = 2; names.has(file); index++) file = `${codeName(key)}-${index}.${extension}`;
      names.add(file);
      await writeFile(path.join(folder, file), item.data);
      emojis[key] = { file, ...(item.color ? { color: item.color } : {}) };
    }
    await this.writeSet(id, { name: title.slice(0, 60), description, emojis, originals: {} });
    return { id, count: usable.length, skipped: pictures.size - usable.length };
  }

  /** Routes under /api/emoji. Returns true when the request was answered. */
  async handle(method, url, request, response, json) {
    const route = url.pathname;
    const send = async (status, promise) => { json(response, status, await promise); return true; };
    if (method === 'GET' && route === '/api/emoji') return send(200, this.list());
    if (method === 'GET' && route === '/api/emoji/active') return send(200, this.active());
    if (method === 'POST' && route === '/api/emoji/import/zip') {
      const data = await readStream(request, MAX_PACK, 'Packs can be up to 100 MB.', 'Paketler en fazla 100 MB olabilir.');
      return send(201, this.importZip(decodeURIComponent(request.headers['x-file-name'] || ''), data));
    }
    const image = method === 'POST' && /^\/api\/emoji\/sets\/([\w-]+)\/image$/.exec(route);
    if (image) {
      const data = await readStream(request, MAX_IMAGE, 'Pictures can be up to 1 MB.', 'Resimler en fazla 1 MB olabilir.');
      return send(200, this.putImage(image[1], url.searchParams.get('emoji'), decodeURIComponent(request.headers['x-file-name'] || ''), data, url.searchParams.get('color') || ''));
    }
    const data = method === 'POST' ? await body(request) : {};
    if (method === 'POST' && route === '/api/emoji/active') return send(200, this.setActive(data.id ?? null));
    if (method === 'POST' && route === '/api/emoji/sets') return send(201, this.create(data));
    if (method === 'POST' && route === '/api/emoji/import/folder') return send(201, this.importFolder(data.folder, data.name));
    if (method === 'POST' && route === '/api/emoji/ask') return send(200, this.ask(data));
    const set = /^\/api\/emoji\/sets\/([\w-]+)(?:\/(entry|delete))?$/.exec(route);
    if (set && method === 'GET' && !set[2]) return send(200, this.get(set[1]));
    if (set && method === 'POST' && set[2] === 'entry') return send(200, this.entry(set[1], data));
    if (set && method === 'POST' && set[2] === 'delete') return send(200, this.removeSet(set[1]));
    return false;
  }

  /** Opens a chat that draws an emoji with the emoji-olustur skill. */
  async ask({ text, agent = 'claude', set } = {}) {
    if (!this.chat) fail('Chats are not available here.', 'Sohbetler burada kullanılamıyor.');
    if (!['claude', 'codex'].includes(agent)) fail('Choose Claude or Codex.', 'Claude ya da Codex seçin.');
    const wish = String(text || '').trim().slice(0, 400);
    if (!wish) fail('Say which emoji you want.', 'Hangi emojiyi istediğinizi yazın.');
    const id = typeof set === 'string' && ID.test(set) ? set : await this.activeId();
    const target = id ? `"${(await this.readSet(id)).name}" setine (workspace/emoji/${id})` : 'etkin sete';
    const prompt = `emoji-olustur becerisini kullan. İstek: ${wish}\nEmojiyi ${target} kaydet.`;
    return this.chat({ agent, name: `Emoji · ${wish}`.slice(0, 80), prompt });
  }
}
