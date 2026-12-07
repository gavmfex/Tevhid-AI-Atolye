import path from 'node:path';
import { readJson, saveJson, say } from './util.mjs';

export const NOTE_COLORS = ['sari', 'pembe', 'mavi', 'yesil', 'turuncu', 'mor'];
const MAX_NOTES = 200;
const MAX_TEXT = 500;

const invalid = () => Object.assign(new Error(say('These notes could not be read.', 'Bu notlar okunamadı.')), { status: 400 });
const fraction = value => Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0;

/** Keeps only what the board draws; a note without text is not a note. */
export function normalizeNotes(list) {
  if (!Array.isArray(list)) throw invalid();
  const seen = new Set();
  const notes = [];
  for (const item of list.slice(0, MAX_NOTES)) {
    if (!item || typeof item !== 'object' || typeof item.id !== 'string' || !item.id || item.id.length > 64 || seen.has(item.id)) continue;
    const text = typeof item.text === 'string' ? item.text.trim().slice(0, MAX_TEXT) : '';
    if (!text) continue;
    seen.add(item.id);
    notes.push({
      id: item.id, text, color: NOTE_COLORS.includes(item.color) ? item.color : NOTE_COLORS[0],
      x: fraction(item.x), y: fraction(item.y), rotate: Number.isFinite(item.rotate) ? Math.min(3, Math.max(-3, item.rotate)) : 0,
      at: typeof item.at === 'string' && !Number.isNaN(Date.parse(item.at)) ? item.at : new Date().toISOString(),
    });
  }
  return notes;
}

/** The Home page's note board (HomeScreen.tsx): the user's own coloured notes, kept in the state folder. */
export class HomeNotes {
  constructor(stateDir) { this.file = path.join(stateDir, 'home-notes.json'); this.writes = Promise.resolve(); }
  async init() {
    const saved = await readJson(this.file, null);
    try { this.notes = normalizeNotes(saved?.notes ?? []); } catch { this.notes = []; }
    return this;
  }
  snapshot() { return { notes: this.notes }; }
  save(list) {
    let notes;
    try { notes = normalizeNotes(list); } catch (error) { return Promise.reject(error); }
    this.writes = this.writes.catch(() => {}).then(async () => {
      await saveJson(this.file, { notes });
      this.notes = notes;
      return this.snapshot();
    });
    return this.writes;
  }
}
