import { EventEmitter } from 'node:events';
import { createHash } from 'node:crypto';
import { watch } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { readJson, saveJson } from './util.mjs';
import { localDay } from './workspace.mjs';

/**
 * Bitenler: Beyin's finished work, one line each in beyin/bitenler.md of the Workshop folder, newest on top:
 *   - YYYY-MM-DD HH:MM · <iş> · <sonuç> · <bağlantı ya da yol>
 * The last field is optional: an atolye:// link, a file or folder, an image or a mockup page. The Beyin box (Günlük
 * tab) and Ultra Takip's Beyin panel show them as one list (src/desktop/Bitenler.tsx). Which lines the user opened
 * is kept here, in the service state, never in the file: a line counts as read only when the user presses "Aç" (or
 * "Tümü okundu"), not when it is seen. The file is watched, so a line Beyin adds shows at once. No AI.
 */

const STATE_FILE = 'bitenler.json';
export const BITENLER_FILE = 'beyin/bitenler.md';
const LINE = /^\s*[-*]\s+(\d{4}-\d{2}-\d{2})\s+(\d{1,2}:\d{2})\s*·\s*(.+)$/;
const IMAGE = /\.(png|jpe?g|webp|gif|avif|bmp|svg)$/i;
const PAGE = /\.html?$/i;
const SHOT_TYPES = ['.png', '.webp', '.jpg', '.jpeg'];
const MAX_READ = 3000;

/** What may be the last field: a link, or something shaped like a path. */
const linkish = (value, strict) => /^(atolye|https?):\/\//i.test(value) || /^[A-Za-z]:[\\/]/.test(value)
  || (strict ? !/\s/.test(value) && (/[\\/]/.test(value) || /\.[A-Za-z]\w{0,6}$/.test(value)) : /[\\/]/.test(value) || /^[^\s]+\.[A-Za-z]\w{0,6}$/.test(value));

/** The lines of bitenler.md as entries, in the file's order (newest on top). */
export function parseBitenler(text) {
  const entries = [];
  for (const raw of String(text || '').split(/\r?\n/)) {
    const match = LINE.exec(raw);
    if (!match) continue;
    const [, date, clock] = match;
    const time = clock.padStart(5, '0');
    const fields = match[3].split(/\s+·\s+/).map(field => field.trim()).filter(Boolean);
    if (!fields.length) continue;
    const title = fields.shift();
    // Four fields: the last one is the link when it looks like one. Three: only when it is clearly a link or a path
    // ("Minik planı taşındı · atolye://plan-agi/minik"); otherwise it is the result.
    let target = '';
    if (fields.length && linkish(fields[fields.length - 1], fields.length === 1)) target = fields.pop();
    const result = fields.join(' · ');
    entries.push({ id: createHash('sha1').update(`${date} ${time}|${title}`).digest('hex').slice(0, 12), date, time, title, result, target });
  }
  // Lines of the same minute and title are numbered from the oldest (the bottom), so a new line written on top gets a
  // new id and the ones already there keep theirs, with their read state.
  const seen = new Map();
  for (const entry of [...entries].reverse()) {
    const count = seen.get(entry.id) || 0; seen.set(entry.id, count + 1);
    if (count) entry.id = `${entry.id}-${count}`;
  }
  return entries;
}

/** The screen an atolye:// link opens (src/desktop/workshopLinks.ts workshopRoute). */
export function linkRoute(href) {
  try {
    const url = new URL(href);
    return url.protocol === 'atolye:' && url.hostname ? `#/${url.hostname}${url.pathname === '/' ? '' : url.pathname}${url.search}` : null;
  } catch { return null; }
}

export class Bitenler extends EventEmitter {
  /**
   * `projects()` gives { path } for the project cards (a relative path may be under one of them, or beside it);
   * `viewUrl(file)` the picture's address; `locateMockup(file)` { group, key } of a mockup page, or null.
   */
  constructor({ repo, stateDir, projects = async () => [], viewUrl = () => null, locateMockup = async () => null, now = () => new Date(), home = os.homedir() }) {
    super();
    Object.assign(this, { repo, projects, viewUrl, locateMockup, now, home, file: path.join(repo, ...BITENLER_FILE.split('/')), stateFile: path.join(stateDir, STATE_FILE), state: null, watcher: null, retry: null, timer: null });
  }
  async init() {
    const saved = await readJson(this.stateFile, null);
    // The first time, earlier days count as read: only today's lines come as new.
    this.state = saved && typeof saved === 'object' ? { read: {}, since: localDay(this.now()), ...saved } : { read: {}, since: localDay(this.now()) };
    if (!saved) await this.save();
    return this;
  }
  save() { return saveJson(this.stateFile, this.state); }

  /** Watches the beyin folder (the file may be written anew rather than changed); waits for it when missing. */
  start() {
    if (this.watcher) return this;
    clearTimeout(this.retry);
    try {
      this.watcher = watch(path.dirname(this.file), (_, name) => {
        if (name && String(name).toLowerCase() !== path.basename(this.file).toLowerCase()) return;
        clearTimeout(this.timer);
        this.timer = setTimeout(() => this.emit('changed', {}), 150);
      });
      this.watcher.on('error', () => { this.watcher?.close(); this.watcher = null; this.retry = setTimeout(() => this.start(), 5000); this.retry.unref?.(); });
    } catch {
      this.watcher = null;
      this.retry = setTimeout(() => { if (!this.closed) { this.start(); if (this.watcher) this.emit('changed', {}); } }, 5000); this.retry.unref?.();
    }
    return this;
  }
  close() { this.closed = true; clearTimeout(this.retry); clearTimeout(this.timer); this.watcher?.close(); this.watcher = null; }

  async entries() { return parseBitenler(await readFile(this.file, 'utf8').catch(() => '')); }

  /** Where a relative path may be: the Workshop folder, the home folder, a project and the folder holding it. */
  async places(value) {
    if (path.isAbsolute(value)) return [path.resolve(value)];
    const projects = (await this.projects().catch(() => [])).map(item => item?.path).filter(Boolean);
    const roots = [this.repo, this.home, ...projects, ...projects.map(item => path.dirname(item))];
    return [...new Set(roots.map(root => path.resolve(root, value)))];
  }

  /** What the last field is: { kind, path?, route?, href?, thumb? }. A missing path keeps its guessed kind and no target. */
  async target(value) {
    if (!value) return { kind: 'none' };
    if (/^atolye:\/\//i.test(value)) { const route = linkRoute(value); return route ? { kind: /^#\/plan-agi\//.test(route) ? 'plan' : 'link', route } : { kind: 'none' }; }
    if (/^https?:\/\//i.test(value)) return { kind: 'web', href: value };
    const clean = value.replace(/^["'`]|["'`]$/g, '');
    for (const place of await this.places(clean)) {
      const info = await stat(place).catch(() => null);
      if (!info) continue;
      if (info.isDirectory()) return { kind: 'folder', path: place };
      if (IMAGE.test(place)) return { kind: 'image', path: place, thumb: this.viewUrl(place) };
      if (PAGE.test(place)) return { kind: 'mockup', path: place, thumb: await this.shotOf(place) };
      return { kind: 'file', path: place };
    }
    return { kind: IMAGE.test(clean) ? 'image' : PAGE.test(clean) ? 'mockup' : /\.[A-Za-z]\w{0,6}$/.test(clean) ? 'file' : 'folder', missing: true };
  }

  /** A mockup's picture: the screenshot of the same name in its "-gorseller" folder. */
  async shotOf(page) {
    const name = path.basename(page).replace(PAGE, '');
    for (const type of SHOT_TYPES) {
      const file = path.join(path.dirname(page), `${name}-gorseller`, `${name}${type}`);
      if (await stat(file).then(info => info.isFile(), () => false)) return this.viewUrl(file);
    }
    return null;
  }

  /** The list as the screens show it: entries newest first with their target and read state, and the unread count. */
  async list() {
    const read = this.state.read, since = this.state.since || '';
    const entries = await Promise.all((await this.entries()).map(async entry => {
      const target = await this.target(entry.target);
      return { ...entry, ...target, read: !!read[entry.id] || entry.date < since };
    }));
    entries.sort((a, b) => `${b.date} ${b.time}`.localeCompare(`${a.date} ${a.time}`));
    return { today: localDay(this.now()), file: this.file, entries, unread: entries.filter(entry => !entry.read).length };
  }

  /** Marks lines read: the ones given, or every line in the file. */
  async markRead(ids) {
    const list = ids === 'all' ? (await this.entries()).map(entry => entry.id) : (Array.isArray(ids) ? ids : []).filter(id => typeof id === 'string' && id.length <= 40);
    const at = this.now().toISOString();
    let changed = false;
    for (const id of list) if (!this.state.read[id]) { this.state.read[id] = at; changed = true; }
    if (!changed) return false;
    const kept = Object.entries(this.state.read).sort((a, b) => String(b[1]).localeCompare(String(a[1]))).slice(0, MAX_READ);
    this.state.read = Object.fromEntries(kept);
    await this.save();
    this.emit('changed', { read: true });
    return true;
  }

  /** The line's target, for "Aç"; the line becomes read. */
  async opened(id) {
    const entry = (await this.entries()).find(item => item.id === id);
    if (!entry) throw Object.assign(new Error('Bu iş Bitenler listesinde yok.'), { status: 404 });
    const target = await this.target(entry.target);
    await this.markRead([id]);
    if (target.kind === 'mockup' && target.path) target.mockup = await this.locateMockup(target.path).catch(() => null);
    return target;
  }
}
