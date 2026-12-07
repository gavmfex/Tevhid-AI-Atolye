import path from 'node:path';
import { stat } from 'node:fs/promises';
import { readJson, saveJson, say } from './util.mjs';

// What waits in a visual chat's message box: its files, and a request sent there from elsewhere. It is kept here
// rather than in the box itself, so another chat, another screen or a restart of the app does not empty the box.

const MAX_FILES = 50;
const MAX_TEXT = 20000;

export class ComposerFiles {
  constructor(file) { this.file = file; this.chats = {}; this.saving = Promise.resolve(); }

  async init() {
    this.chats = await readJson(this.file, {});
    return this;
  }

  save() {
    const chats = JSON.parse(JSON.stringify(this.chats));
    this.saving = this.saving.then(() => saveJson(this.file, chats)).catch(() => {});
    return this.saving;
  }

  entry(id) { return this.chats[id] || (this.chats[id] = { files: [], text: '' }); }

  tidy(id) { const entry = this.chats[id]; if (entry && !entry.files.length && !entry.text) delete this.chats[id]; }

  /** Adds files after those already waiting and removes others; a path already there keeps its place. */
  change(id, { add = [], remove = [] } = {}) {
    if (!Array.isArray(add) || !Array.isArray(remove)) throw new Error(say('Invalid message box files.', 'Geçersiz mesaj kutusu dosyaları.'));
    const entry = this.entry(id);
    const removed = new Set(remove.filter(item => typeof item === 'string'));
    entry.files = entry.files.filter(item => !removed.has(item.path));
    for (const item of add) {
      if (typeof item?.path !== 'string' || !path.isAbsolute(item.path) || entry.files.some(file => file.path === item.path)) continue;
      entry.files.push({ path: item.path, ...(typeof item.notes === 'string' && item.notes ? { notes: item.notes.slice(0, MAX_TEXT) } : {}) });
    }
    entry.files = entry.files.slice(-MAX_FILES);
    this.tidy(id);
    return this.save();
  }

  /** The files still on disk, oldest first; one deleted meanwhile leaves the box. */
  async files(id) {
    const entry = this.chats[id];
    if (!entry) return [];
    const found = await Promise.all(entry.files.map(item => stat(item.path).then(() => item, () => null)));
    const gone = entry.files.filter((_, index) => !found[index]).map(item => item.path);
    if (gone.length) await this.change(id, { remove: gone });
    return found.filter(Boolean);
  }

  addText(id, text) {
    const entry = this.entry(id);
    entry.text = [entry.text, text].filter(Boolean).join('\n\n').slice(0, MAX_TEXT);
    return this.save();
  }

  /** The request waiting for the box; the box takes it once and keeps it as typed text from then on. */
  takeText(id) {
    const text = this.chats[id]?.text || '';
    if (!text) return '';
    this.chats[id].text = '';
    this.tidy(id);
    void this.save();
    return text;
  }

  forget(id) {
    if (!this.chats[id]) return;
    delete this.chats[id];
    void this.save();
  }
}
