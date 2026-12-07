import path from 'node:path';
import { readJson, saveJson } from './util.mjs';

// Yeni eklenenler (2026-10-24): what changed in a game's assets since the user last looked, on this
// computer. The catalogue's files (path, time, size) are kept when the user says "seen"; the next catalogue
// is compared with them. Each new or changed file names the chat that last wrote it (its checkpoints)
// and that chat's to-do item, when there is one. The first look only takes the baseline: nothing is new.
// Local and AI-free; replaces the GitHub "arrivals" the team layer had.

const fingerprint = item => [Math.round(Number(item.mtime) || 0), Number(item.size) || 0];
const MAX_SHOWN = 300;

export class AssetNews {
  /**
   * `authors(projectId)` → Map(path → { chat, name, agent, at }) from the checkpoints;
   * `itemOfChat(chatId)` → 'TOA-3 Title' or ''.
   */
  constructor({ stateDir, authors = async () => new Map(), itemOfChat = () => '', now = () => new Date() }) {
    Object.assign(this, { dir: path.join(stateDir, 'asset-news'), authors, itemOfChat, now });
  }

  file(projectId) {
    if (!/^[\w-]+$/.test(projectId)) throw Object.assign(new Error('Bad project id'), { status: 400 });
    return path.join(this.dir, `${projectId}.json`);
  }

  async remember(projectId, items) {
    const files = Object.fromEntries(items.map(item => [item.path, fingerprint(item)]));
    const at = this.now().toISOString();
    await saveJson(this.file(projectId), { at, files });
    return at;
  }

  /** What is new, changed and gone since the last "seen", newest first. */
  async of(projectId, items) {
    const seen = await readJson(this.file(projectId), null);
    if (!seen?.files) return { since: await this.remember(projectId, items), added: [], changed: [], removed: [], total: 0 };
    const now = new Set(items.map(item => item.path));
    const fresh = [];
    for (const item of items) {
      const before = seen.files[item.path];
      if (!before) fresh.push({ item, kind: 'added' });
      else { const [mtime, size] = fingerprint(item); if (mtime !== before[0] || size !== before[1]) fresh.push({ item, kind: 'changed' }); }
    }
    const removed = Object.keys(seen.files).filter(file => !now.has(file)).sort();
    fresh.sort((a, b) => (Number(b.item.mtime) || 0) - (Number(a.item.mtime) || 0));
    const authors = fresh.length ? await this.authors(projectId).catch(() => new Map()) : new Map();
    const entry = ({ item }) => {
      const by = authors.get(item.path);
      return { path: item.path, ...(by ? { by: { ...by, item: this.itemOfChat(by.chat) || '' } } : {}) };
    };
    const shown = fresh.slice(0, MAX_SHOWN);
    return {
      since: seen.at,
      added: shown.filter(entry => entry.kind === 'added').map(entry),
      changed: shown.filter(entry => entry.kind === 'changed').map(entry),
      removed: removed.slice(0, MAX_SHOWN),
      total: fresh.length + removed.length,
    };
  }

  /** "Seen": the current files become the baseline. */
  async seen(projectId, items) { return { since: await this.remember(projectId, items) }; }
}
