import { EventEmitter } from 'node:events';
import { watch } from 'node:fs';
import { copyFile, cp, mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import { body, readJson, saveJson, say, withFileLock } from './util.mjs';

// Plan Ağı: each game's plan (workspace/planlar/<id>/plan.json) with its pictures (gorseller/).
// A plan is a list of sections the user names, orders and hides: a board (pictures, notes and
// lines placed freely, like Miro), cards with detail pages (buildings, characters, avatars,
// screens: fields, levels, gallery, prompt), documents, lists (prompts, skills, rules) and tables
// (levels and rewards). Beside them, `idea` holds the four idea fields, `road` the stops of the Yol tab
// and `notes` the notes and decisions dropped along the way. The page saves the whole plan; `rev` (the file's change time) keeps
// a save from overwriting a change an agent made to plan.json meanwhile. Format: workspace/planlar/README.md.

const ID = /^[a-z0-9][a-z0-9-]{0,47}$/;
export const PLAN_FILE = 'plan.json';
export const IMAGE_DIR = 'gorseller';
export const SECTION_KINDS = ['board', 'cards', 'doc', 'list', 'table'];
const MAX_PLAN = 8 * 1024 * 1024;
const MAX_IMAGE = 40 * 1024 * 1024;
const MAX_ID = 120;
// The format notes agents read (plan-format.md), copied in as workspace/planlar/README.md when it is missing.
const FORMAT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'plan-format.md');

const fail = (en, tr, status = 400) => { throw Object.assign(new Error(say(en, tr)), { status }); };
const slug = text => String(text || '').toLocaleLowerCase('tr').normalize('NFKD').replace(/ı/g, 'i').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
const newId = () => randomBytes(5).toString('hex');

/** Which picture the bytes are, by their first bytes (the name may lie). */
export function imageType(data) {
  if (data.length >= 8 && data.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return 'png';
  if (data.length >= 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return 'jpg';
  if (data.length >= 12 && data.toString('latin1', 0, 4) === 'RIFF' && data.toString('latin1', 8, 12) === 'WEBP') return 'webp';
  if (data.length >= 6 && /^GIF8[79]a$/.test(data.toString('latin1', 0, 6))) return 'gif';
  if (/<svg[\s>]/i.test(data.subarray(0, 4096).toString('utf8'))) return 'svg';
  return null;
}

const section = (emoji, title, kind, extra = {}) => ({ id: newId(), emoji, title, kind, ...extra });
const levelColumns = ['Seviye', 'Maliyet', 'Süre', 'Kazanç', 'Açılan'];

/** The sections a new plan starts with; the user renames, hides, reorders or removes any of them. */
export function starterSections() {
  return [
    section('🗺️', 'Plan Ağı', 'board', { board: { items: [], links: [], background: 'dots', snap: true } }),
    section('📋', 'Genel Plan', 'doc', { text: '# Oyunun fikri\n\nOyun bir cümlede ne anlatıyor?\n\n## Kimin için\n\n- Yaş aralığı:\n- Oynama süresi:\n\n## Oynanış döngüsü\n\n1. \n2. \n3. \n\n## Verdiği değerler\n\n- \n\n## Yol haritası\n\n- [ ] Konsept çizimleri\n- [ ] İlk oynanabilir sürüm\n' }),
    section('🏠', 'Binalar', 'cards', { fields: [{ id: 'tur', label: 'Tür' }, { id: 'boyut', label: 'Boyut' }, { id: 'acilis', label: 'Açılış' }], levelColumns, cards: [] }),
    section('🧒', 'Karakterler', 'cards', { fields: [{ id: 'rol', label: 'Rol' }, { id: 'yas', label: 'Yaş' }, { id: 'kisilik', label: 'Kişilik' }, { id: 'ses', label: 'Ses' }], levelColumns: [], cards: [] }),
    section('🙂', 'Avatarlar', 'cards', { fields: [{ id: 'kosul', label: 'Açılış koşulu' }], levelColumns: [], cards: [] }),
    section('📱', 'Ekranlar ve UI', 'cards', { fields: [{ id: 'tur', label: 'Ekran türü' }, { id: 'gecis', label: 'Nereye gider' }], levelColumns: [], cards: [] }),
    section('🎨', 'Stil Dili', 'doc', { text: '# Stil dili\n\n## Renk paleti\n\n## Çizgi ve biçim\n\n## Işık ve gölge\n\n## Yazı tipi\n\n## Yapılacaklar / yapılmayacaklar\n\n- ✅ \n- ❌ \n' }),
    section('✍️', 'Promptlar', 'list', { entries: [], copy: true }),
    section('🧰', 'Skiller', 'list', { entries: [], copy: true }),
    section('📜', 'Kurallar', 'list', { entries: [], numbered: true }),
    section('🏆', 'Seviyeler ve Kazançlar', 'table', { columns: ['Seviye', 'Gereken yıldız', 'Kazanç', 'Açılan'], rows: [['1', '0', '', ''], ['2', '10', '', '']] }),
  ];
}

const text = (value, max = 200000) => typeof value === 'string' ? value.slice(0, max) : '';
const optional = (value, max = 400) => typeof value === 'string' && value ? value.slice(0, max) : undefined;
const finite = (value, fallback = 0) => Number.isFinite(Number(value)) ? Number(value) : fallback;
const list = value => Array.isArray(value) ? value : [];
const strings = (value, max = 4000) => list(value).map(item => text(String(item ?? ''), max));
const clean = value => JSON.parse(JSON.stringify(value));

function boardOf(value) {
  const board = value && typeof value === 'object' ? value : {};
  const items = list(board.items).filter(item => item && typeof item === 'object' && ['image', 'note', 'text', 'frame'].includes(item.type)).map(item => ({
    id: optional(item.id, MAX_ID) || newId(), type: item.type, x: finite(item.x), y: finite(item.y), w: Math.max(20, finite(item.w, 200)), h: Math.max(20, finite(item.h, 200)), z: finite(item.z),
    src: optional(item.src), text: optional(item.text, 20000), color: optional(item.color, 40), size: item.size ? finite(item.size, 16) : undefined, link: optional(item.link, 100),
  }));
  const ids = new Set(items.map(item => item.id));
  const links = list(board.links).filter(link => link && ids.has(link.from) && ids.has(link.to) && link.from !== link.to).map(link => ({ id: optional(link.id, MAX_ID) || newId(), from: link.from, to: link.to, text: optional(link.text, 200) }));
  return { items, links, background: ['dots', 'grid', 'plain'].includes(board.background) ? board.background : 'dots', snap: board.snap !== false };
}

function cardOf(value) {
  const card = value && typeof value === 'object' ? value : {};
  return {
    id: optional(card.id, MAX_ID) || newId(), title: text(card.title, 200) || 'Adsız', emoji: optional(card.emoji, 16), image: optional(card.image), model: optional(card.model), line: optional(card.line, 300), status: optional(card.status, 40),
    text: optional(card.text, 200000), prompt: optional(card.prompt, 20000), values: Object.fromEntries(Object.entries(card.values && typeof card.values === 'object' ? card.values : {}).map(([key, item]) => [key.slice(0, 40), text(String(item ?? ''), 4000)])),
    gallery: strings(card.gallery, 400).filter(Boolean), levels: list(card.levels).map(row => strings(row)),
  };
}

/** The idea fields. A field the user emptied stays '' so the page does not fill it in again; an absent one may be. */
function ideaOf(value) {
  if (!value || typeof value !== 'object') return undefined;
  const field = item => typeof item === 'string' ? item.slice(0, 20000) : undefined;
  const idea = { sentence: field(value.sentence), play: field(value.play), look: field(value.look), scale: field(value.scale) };
  return Object.values(idea).some(item => item !== undefined) ? idea : undefined;
}

/** Notes and decisions dropped along the way, newest first. `card` is "<section id>/<card id>". */
function noteOf(value) {
  return { id: optional(value.id, MAX_ID) || newId(), date: optional(value.date, 40) || new Date().toISOString(), kind: value.kind === 'karar' ? 'karar' : 'not', text: text(value.text, 20000), topic: optional(value.topic, 200), card: optional(value.card, 2 * MAX_ID + 1) };
}

/** The Yol tab's road: stops in road order, each with optional side streets; `current` names a stop. */
function roadOf(value) {
  if (!value || typeof value !== 'object') return undefined;
  const objects = (items, max) => list(items).filter(item => item && typeof item === 'object').slice(0, max);
  const point = item => ({ id: optional(item.id, MAX_ID) || newId(), title: text(item.title, 120), done: item.done === true });
  const stops = objects(value.stops, 500).map(item => { const branch = objects(item.branch, 100).map(point); return { ...point(item), branch: branch.length ? branch : undefined }; });
  if (!stops.length) return undefined;
  const named = stops.find(stop => stop.id === value.current);
  return { current: (named ?? stops.find(stop => !stop.done) ?? stops[stops.length - 1]).id, stops };
}

/** A plan as stored: unknown keys dropped, ids filled in, sizes bounded. Kept lenient so an agent's hand edit loads. */
export function normalizePlan(value, fallbackTitle = 'Plan') {
  const plan = value && typeof value === 'object' ? value : {};
  const sections = list(plan.sections).filter(item => item && typeof item === 'object' && SECTION_KINDS.includes(item.kind)).map(item => {
    const base = { id: optional(item.id, MAX_ID) || newId(), title: text(item.title, 120) || 'Bölüm', emoji: optional(item.emoji, 16) || '📄', kind: item.kind, color: optional(item.color, 40), hidden: item.hidden === true || undefined, note: optional(item.note, 600) };
    if (item.kind === 'board') return { ...base, board: boardOf(item.board) };
    if (item.kind === 'cards') return { ...base, view: item.view === 'gallery' ? 'gallery' : 'tiles', fields: list(item.fields).filter(field => field && field.id).map(field => ({ id: String(field.id).slice(0, 40), label: text(field.label, 80) || String(field.id) })), levelColumns: strings(item.levelColumns, 80), cards: list(item.cards).map(cardOf) };
    if (item.kind === 'doc') return { ...base, text: text(item.text) };
    if (item.kind === 'list') return { ...base, copy: item.copy === true || undefined, numbered: item.numbered === true || undefined, entries: list(item.entries).filter(entry => entry && typeof entry === 'object').map(entry => ({ id: optional(entry.id, MAX_ID) || newId(), title: text(entry.title, 200), text: text(entry.text, 40000), tag: optional(entry.tag, 60) })) };
    return { ...base, columns: strings(item.columns, 80), rows: list(item.rows).map(row => strings(row)) };
  });
  const notes = list(plan.notes).filter(item => item && typeof item === 'object').map(noteOf);
  return clean({
    version: 1, title: text(plan.title, 120) || fallbackTitle, emoji: optional(plan.emoji, 16) || '🎮', color: optional(plan.color, 40) || '#f5b54a', summary: optional(plan.summary, 400),
    project: optional(plan.project, 100), cover: optional(plan.cover), updated: optional(plan.updated, 40), idea: ideaOf(plan.idea), notes: notes.length ? notes : undefined, road: roadOf(plan.road), sections,
  });
}

export class Plans extends EventEmitter {
  /** chat({ agent, name, prompt }) opens a chat (the "ask an agent" button). */
  constructor({ repo, chat = null }) {
    super();
    Object.assign(this, { repo, root: path.join(repo, 'workspace', 'planlar'), trash: path.join(repo, '.atolye-durum', 'plan-cop'), chat, watcher: null, timer: null });
  }

  async init() {
    await mkdir(this.root, { recursive: true });
    // The README is the Workshop's own copy of the format; it follows the format when that changes.
    const readme = path.join(this.root, 'README.md');
    const [wanted, written] = await Promise.all([readFile(FORMAT, 'utf8').catch(() => null), readFile(readme, 'utf8').catch(() => null)]);
    if (wanted !== null && wanted !== written) await copyFile(FORMAT, readme).catch(() => {});
    try {
      this.watcher = watch(this.root, { recursive: true }, (_, file) => { if (!String(file || '').endsWith('.tmp')) this.changed(); });
      this.watcher.on('error', () => { this.watcher?.close(); this.watcher = null; });
    } catch { this.watcher = null; }
    return this;
  }

  close() { this.watcher?.close(); this.watcher = null; clearTimeout(this.timer); }
  changed() { clearTimeout(this.timer); this.timer = setTimeout(() => this.emit('changed'), 300); }

  folder(id) {
    if (typeof id !== 'string' || !ID.test(id)) fail('Unknown plan.', 'Bilinmeyen plan.', 404);
    return path.join(this.root, id);
  }

  async rev(id) { return (await stat(path.join(this.folder(id), PLAN_FILE)).catch(() => null))?.mtimeMs ?? null; }

  async read(id) {
    const file = path.join(this.folder(id), PLAN_FILE);
    // The rev must belong to the content read: a write between the read and the stat would tie old
    // content to the new rev, and the next save would then quietly undo that write.
    let raw, rev;
    for (let attempt = 0; ; attempt++) {
      const before = await this.rev(id);
      raw = await readJson(file, undefined);
      rev = await this.rev(id);
      if (before === rev || attempt >= 4) break;
    }
    if (raw === undefined) fail('Unknown plan.', 'Bilinmeyen plan.', 404);
    return { id, folder: this.folder(id), rev, plan: normalizePlan(raw, id) };
  }

  /** Every plan as a compact button: name, emoji, colour, cover, section and card counts. */
  async list() {
    const entries = await readdir(this.root, { withFileTypes: true }).catch(() => []);
    const plans = [];
    for (const entry of entries) {
      if (!entry.isDirectory() || !ID.test(entry.name)) continue;
      const loaded = await this.read(entry.name).catch(() => null);
      if (!loaded) continue;
      const { plan } = loaded;
      const cards = plan.sections.reduce((sum, item) => sum + (item.cards?.length || 0) + (item.board?.items.length || 0), 0);
      plans.push({ id: entry.name, title: plan.title, emoji: plan.emoji, color: plan.color, summary: plan.summary || null, project: plan.project || null, cover: plan.cover || null, updated: plan.updated || null, sections: plan.sections.filter(item => !item.hidden).length, items: cards });
    }
    plans.sort((a, b) => String(b.updated || '').localeCompare(String(a.updated || '')) || a.title.localeCompare(b.title, 'tr'));
    return { folder: this.root, plans };
  }

  async freeId(base) {
    const taken = new Set(await readdir(this.root).catch(() => []));
    let id = base || 'plan';
    for (let index = 2; taken.has(id); index++) id = `${base}-${index}`;
    return id;
  }

  async create({ title, emoji, color, project, empty } = {}) {
    const name = String(title || '').trim().slice(0, 120);
    if (!name) fail('Name the plan.', 'Plana bir ad verin.');
    const id = await this.freeId(slug(name) || 'plan');
    await mkdir(path.join(this.folder(id), IMAGE_DIR), { recursive: true });
    const plan = normalizePlan({ title: name, emoji, color, project, updated: new Date().toISOString(), sections: empty ? [section('🗺️', 'Plan Ağı', 'board', { board: { items: [], links: [] } })] : starterSections() });
    await saveJson(path.join(this.folder(id), PLAN_FILE), plan);
    this.changed();
    return this.read(id);
  }

  /** Saves the whole plan. A `rev` that no longer matches the file means it changed meanwhile (409). */
  async save(id, { plan, rev } = {}) {
    const file = path.join(this.folder(id), PLAN_FILE);
    // One save at a time per plan: two windows holding the same rev cannot both pass the check before either writes.
    return withFileLock(file, async () => {
      const current = await this.rev(id);
      if (current === null) fail('Unknown plan.', 'Bilinmeyen plan.', 404);
      if (rev !== undefined && rev !== null && Number(rev) !== current) fail('The plan was changed elsewhere (perhaps by an agent); it was reloaded.', 'Plan başka bir yerde değişti (belki bir ajan); yeniden yüklendi.', 409);
      const value = normalizePlan({ ...plan, updated: new Date().toISOString() }, id);
      await saveJson(file, value);
      this.changed();
      return { id, rev: await this.rev(id), updated: value.updated };
    });
  }

  /** Stores a picture in the plan's gorseller folder; returns its path relative to the plan. */
  async putImage(id, rawName, data) {
    await this.read(id);
    const type = imageType(data);
    if (!type) fail('Choose a PNG, JPG, WebP, GIF or SVG picture.', 'PNG, JPG, WebP, GIF ya da SVG bir resim seçin.');
    const base = slug(path.basename(String(rawName || '')).replace(/\.[^.]+$/, '')) || 'gorsel';
    const file = `${base}-${randomBytes(3).toString('hex')}.${type}`;
    await mkdir(path.join(this.folder(id), IMAGE_DIR), { recursive: true });
    await writeFile(path.join(this.folder(id), IMAGE_DIR, file), data);
    return { file: `${IMAGE_DIR}/${file}` };
  }

  /** Moves a plan to .atolye-durum/plan-cop; nothing is deleted for good. */
  async remove(id) {
    await this.read(id);
    const target = path.join(this.trash, `${id}-${new Date().toISOString().replace(/[:.]/g, '-')}`);
    await mkdir(this.trash, { recursive: true });
    await rename(this.folder(id), target).catch(async error => {
      if (error.code !== 'EXDEV') throw error;
      await cp(this.folder(id), target, { recursive: true }); await rm(this.folder(id), { recursive: true, force: true });
    });
    this.changed();
    return this.list();
  }

  /** Opens a chat that works on the plan (fills a section, writes prompts…) by editing plan.json. */
  async ask(id, { text: request, agent, section: sectionId } = {}) {
    if (!this.chat) fail('Chats are not available.', 'Sohbetler kullanılamıyor.');
    const words = String(request || '').trim().slice(0, 4000);
    if (!words) fail('Write what the agent should do.', 'Ajanın ne yapacağını yazın.');
    const { plan, folder } = await this.read(id);
    const part = plan.sections.find(item => item.id === sectionId);
    const prompt = [
      `"${plan.title}" oyun planı üzerinde çalış. Plan dosyası: ${path.join(folder, PLAN_FILE)}`,
      `Biçim: ${path.join(this.root, 'README.md')} (önce oku). Görseller ${path.join(folder, IMAGE_DIR)} klasörüne, plana göre yollarla (gorseller/...) eklenir.`,
      part ? `Bölüm: ${part.emoji} ${part.title} (id: ${part.id}, tür: ${part.kind}).` : '',
      'Planı yazarken var olan içeriği koru; yalnızca istenen yeri değiştir. JSON geçerli kalsın.',
      '', `İstek: ${words}`,
    ].filter(line => line !== '').join('\n');
    return this.chat({ agent: agent === 'codex' ? 'codex' : 'claude', name: `Plan · ${plan.title}`, prompt });
  }

  /** Routes under /api/plans. Returns true when the request was answered. */
  async handle(method, url, request, response, json) {
    const route = url.pathname;
    const send = async (status, promise) => { json(response, status, await promise); return true; };
    if (method === 'GET' && route === '/api/plans') return send(200, this.list());
    const image = method === 'POST' && /^\/api\/plans\/([\w-]+)\/image$/.exec(route);
    if (image) {
      if (Number(request.headers['content-length']) > MAX_IMAGE) fail('Pictures can be up to 40 MB.', 'Resimler en fazla 40 MB olabilir.', 413);
      const chunks = []; let length = 0;
      for await (const chunk of request) { length += chunk.length; if (length > MAX_IMAGE) fail('Pictures can be up to 40 MB.', 'Resimler en fazla 40 MB olabilir.', 413); chunks.push(chunk); }
      return send(201, this.putImage(image[1], decodeURIComponent(request.headers['x-file-name'] || ''), Buffer.concat(chunks)));
    }
    const one = /^\/api\/plans\/([\w-]+)$/.exec(route);
    if (method === 'GET' && one) return send(200, this.read(one[1]));
    const data = ['POST', 'PUT'].includes(method) ? await body(request, MAX_PLAN) : {};
    if (method === 'POST' && route === '/api/plans') return send(201, this.create(data));
    if (method === 'PUT' && one) return send(200, this.save(one[1], data));
    const action = method === 'POST' && /^\/api\/plans\/([\w-]+)\/(delete|ask)$/.exec(route);
    if (action?.[2] === 'delete') return send(200, this.remove(action[1]));
    if (action?.[2] === 'ask') return send(200, this.ask(action[1], data));
    return false;
  }
}
