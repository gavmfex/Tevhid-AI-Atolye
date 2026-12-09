import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { readJson, saveJson, say } from './util.mjs';

// Work nets (Çalışma ağı): every project has one net of its own, and the Workshop (no project) one more
// (decided 2026-10-12, knowledge/atolye-uyum.md). A project's chats are the net's cards; a chat can
// branch into follow-up chats when the user asks for it (sessions.mjs keeps netId and parentId on the
// chat itself). A project net is never closed; closing a chat sends it to History. Kept in the state
// folder; no AI involved.
// Nets from before (one per goal or chat) move into their project's net when the service starts
// (server.mjs migrates their chats); a closed one's chats go to History.
// Pools (Havuz): chats the user picked, from any project, seen together on one screen. Taking a chat
// out of a pool, or removing the pool itself, never deletes a chat.

const line = (value, limit) => typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, limit) : '';
const fail = (english, turkish, status = 400) => { throw Object.assign(new Error(say(english, turkish)), { status }); };
/** A net's title from its goal: the first sentence, about 60 characters. */
export const netTitle = goal => {
  const first = line(goal, 400).split(/(?<=[.!?])\s/)[0] || '';
  return first.length > 64 ? `${first.slice(0, 62).replace(/\s+\S*$/, '')}…` : first;
};

export class Networks extends EventEmitter {
  /** hasChat: whether a chat still exists (pools keep only those). */
  constructor({ stateDir, hasChat = () => true }) {
    super();
    this.file = path.join(stateDir, 'networks.json');
    this.hasChat = hasChat;
    this.items = [];
    this.pools = [];
    // Nets from before project nets, read once so the service can move their chats (migrate()).
    this.legacy = [];
  }
  async init() {
    const saved = await readJson(this.file, { items: [] });
    const items = Array.isArray(saved?.items) ? saved.items.filter(item => item && typeof item.id === 'string') : [];
    this.items = items.filter(item => item.kind === 'project');
    this.legacy = items.filter(item => item.kind !== 'project');
    this.pools = (Array.isArray(saved?.pools) ? saved.pools : []).filter(pool => pool && typeof pool.id === 'string')
      .map(pool => ({ id: pool.id, title: line(pool.title, 60) || say('Pool', 'Havuz'), chats: Array.isArray(pool.chats) ? pool.chats.filter(id => typeof id === 'string') : [], legacyNets: Array.isArray(pool.nets) ? pool.nets : undefined, createdAt: pool.createdAt, updatedAt: pool.updatedAt }));
    return this;
  }
  list() { return this.items; }
  get(id) {
    const item = this.items.find(net => net.id === id);
    if (!item) fail('This work net no longer exists.', 'Bu çalışma ağı artık yok.', 404);
    return item;
  }
  // Saves run one after another: two at once would race for the same file on Windows.
  save(pools = false) {
    this.emit(pools ? 'pools' : 'changed', pools ? this.pools : this.items);
    this.saving = (this.saving || Promise.resolve()).catch(() => {}).then(() => saveJson(this.file, { items: [...this.items, ...this.legacy], pools: this.pools.map(({ legacyNets, ...pool }) => pool.chats.length || !legacyNets ? pool : { ...pool, nets: legacyNets }) }));
    return this.saving;
  }
  /** A project's net (projectId null: the Workshop's), made the first time it is needed. Its title and
   *  folder follow the project. */
  async forProject(projectId, { title = '', cwd = null } = {}) {
    projectId = projectId || null;
    const found = this.items.find(item => item.projectId === projectId);
    if (found) {
      const name = line(title, 80);
      if ((name && found.title !== name) || (cwd && found.cwd !== cwd)) { found.title = name || found.title; found.cwd = cwd || found.cwd; await this.save(); }
      return found;
    }
    const now = new Date().toISOString();
    const item = { id: randomUUID().slice(0, 8), kind: 'project', projectId, title: line(title, 80) || (projectId ? projectId : say('Workshop', 'Atölye')), goal: '', images: [], cwd: cwd || null, createdAt: now, updatedAt: now, closedAt: null };
    this.items.push(item);
    await this.save();
    return item;
  }
  /** Moves the chats of the nets from before into their project's net, once: each old net's chats keep
   *  their follow-ups; a closed net's chats go to History. Pools of old nets now hold those nets' chats.
   *  place(chatIds, netId, hidden) puts the chats in the project net. */
  async migrate({ chatsOf, project, place }) {
    if (!this.legacy.length && !this.pools.some(pool => pool.legacyNets)) return 0;
    const moved = new Map();
    for (const old of this.legacy) {
      const ids = chatsOf(old.id);
      moved.set(old.id, ids);
      if (!ids.length) continue;
      const target = await this.forProject(old.projectId, await project(old.projectId));
      await place(ids, target.id, !!old.closedAt);
    }
    for (const pool of this.pools) if (pool.legacyNets) { pool.chats = [...new Set([...pool.chats, ...pool.legacyNets.flatMap(id => moved.get(id) || [])])]; delete pool.legacyNets; }
    const count = this.legacy.length;
    this.legacy = [];
    await this.save();
    await this.save(true);
    return count;
  }
  async touch(id) { const item = this.items.find(net => net.id === id); if (item) { item.updatedAt = new Date().toISOString(); await this.save(); } }

  /* ── pools ── */
  listPools() { return this.pools; }
  getPool(id) {
    const pool = this.pools.find(item => item.id === id);
    if (!pool) fail('This pool no longer exists.', 'Bu havuz artık yok.', 404);
    return pool;
  }
  /** Ids of chats that still exist, each once. */
  chatIds(ids) { return [...new Set((Array.isArray(ids) ? ids : []).filter(id => typeof id === 'string' && this.hasChat(id)))]; }
  async createPool({ title, chats }) {
    const now = new Date().toISOString();
    const pool = { id: randomUUID().slice(0, 8), title: line(title, 60) || say('Pool', 'Havuz'), chats: this.chatIds(chats), createdAt: now, updatedAt: now };
    this.pools.push(pool);
    await this.save(true);
    return pool;
  }
  async renamePool(id, title) {
    const pool = this.getPool(id);
    pool.title = line(title, 60) || pool.title;
    pool.updatedAt = new Date().toISOString();
    await this.save(true);
    return pool;
  }
  /** Puts chats into a pool (at the end) or takes them out; the chats themselves stay as they are. */
  async poolChats(id, ids, add) {
    const pool = this.getPool(id), list = add ? this.chatIds(ids) : (Array.isArray(ids) ? ids : []);
    pool.chats = add ? [...pool.chats.filter(chat => !list.includes(chat)), ...list] : pool.chats.filter(chat => !list.includes(chat));
    pool.updatedAt = new Date().toISOString();
    await this.save(true);
    return pool;
  }
  /** A deleted chat leaves every pool. */
  async forget(chatId) {
    if (!this.pools.some(pool => pool.chats.includes(chatId))) return;
    for (const pool of this.pools) pool.chats = pool.chats.filter(id => id !== chatId);
    await this.save(true);
  }
  async removePool(id) {
    this.getPool(id);
    this.pools = this.pools.filter(pool => pool.id !== id);
    await this.save(true);
    return { deleted: true, id };
  }
}
