import path from 'node:path';
import { readJson, saveJson, say } from './util.mjs';
import { groupLook } from './group-look.mjs';

const record = value => value && typeof value === 'object' && !Array.isArray(value) ? value : {};
const safeKey = value => typeof value === 'string' && value.length > 0 && value.length <= 2048 && !['__proto__', 'constructor', 'prototype'].includes(value);
const strings = value => Array.isArray(value) ? [...new Set(value.filter(safeKey))] : [];
const invalid = () => Object.assign(new Error(say('Invalid chat group change.', 'Sohbet grubu değişikliği geçersiz.')), { status: 400 });
const style = value => ({
  ...(typeof value.emoji === 'string' ? { emoji: value.emoji.slice(0, 64) } : {}),
  ...(typeof value.glyph === 'string' && /^[\w:-]{1,80}$/.test(value.glyph) ? { glyph: value.glyph } : {}),
  ...(typeof value.color === 'string' && /^#[\da-f]{6}$/i.test(value.color) ? { color: value.color } : {}),
  ...(value.initials === true ? { initials: true } : {}),
});
export function normalizeChatLayout(value) {
  const saved = record(value), seen = new Set();
  const folders = (Array.isArray(saved.folders) ? saved.folders : []).flatMap(item => {
    if (!item || !safeKey(item.id) || !safeKey(item.place) || typeof item.title !== 'string' || !item.title.trim() || seen.has(item.id)) return [];
    seen.add(item.id);
    return [{ id: item.id, place: item.place, title: item.title.trim().slice(0, 60), ...style(item) }];
  });
  const homes = Object.fromEntries(Object.entries(record(saved.homes)).filter(([chat, home]) => safeKey(chat) && seen.has(home)));
  const order = Object.fromEntries(Object.entries(record(saved.order)).filter(([key]) => safeKey(key)).map(([key, ids]) => [key, strings(ids)]));
  return { folders, homes, order };
}

// The chat list's place of a working folder, as chatProject.ts placeOf keys it: the no-project folder, else the deepest
// project folder holding it, else the folder itself (slashes forward, no trailing slash, lower case).
const folderKey = value => String(value || '').replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
const inside = (folder, root) => { const a = folderKey(folder), b = folderKey(root); return a === b || a.startsWith(`${b}/`); };
/** `projects`: [{ path }] of the included projects; `scratch`: the folder of chats without a project. */
export function chatPlaceKey(cwd, projects = [], scratch = '') {
  if (scratch && inside(cwd, scratch)) return folderKey(scratch);
  let best = '';
  for (const item of projects) if (item?.path && inside(cwd, item.path) && item.path.length > best.length) best = item.path;
  return folderKey(best || cwd);
}
const fold = value => String(value || '').trim().toLocaleLowerCase('tr');
/** A place's group with this name (case folded), if it exists. */
export const findChatFolder = (layout, place, title) => layout.folders.find(item => item.place === place && fold(item.title) === fold(title));
/** The group a chat sits in, only when that group belongs to the chat's place (the list ignores any other). */
export const chatFolderOf = (layout, chat, place) => { const home = layout.homes[chat]; return home ? layout.folders.find(item => item.id === home && item.place === place) || null : null; };
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

/** Operations merge on the service, so a second window cannot overwrite another window's groups. */
function apply(layout, change) {
  if (!change || typeof change !== 'object') throw invalid();
  if (change.type === 'create') {
    const folder = normalizeChatLayout({ folders: [change.folder] }).folders[0];
    if (!folder) throw invalid();
    return layout.folders.some(item => item.id === folder.id) ? layout : { ...layout, folders: [...layout.folders, folder] };
  }
  if (change.type === 'update') {
    if (!safeKey(change.id)) throw invalid();
    const patch = record(change.patch);
    return { ...layout, folders: layout.folders.map(item => item.id === change.id ? { id: item.id, place: item.place, title: typeof patch.title === 'string' && patch.title.trim() ? patch.title.trim().slice(0, 60) : item.title, ...style({ ...item, ...patch }) } : item) };
  }
  if (change.type === 'remove') {
    if (!safeKey(change.id)) throw invalid();
    const order = { ...layout.order }; delete order[change.id];
    return { folders: layout.folders.filter(item => item.id !== change.id), homes: Object.fromEntries(Object.entries(layout.homes).filter(([, home]) => home !== change.id)), order };
  }
  if (change.type === 'moveFolder') {
    const folders = [...layout.folders], source = folders.findIndex(item => item.id === change.from), target = folders.findIndex(item => item.id === change.to);
    if (source < 0 || target < 0 || source === target || folders[source].place !== folders[target].place) return layout;
    const [item] = folders.splice(source, 1); folders.splice(target, 0, item);
    return { ...layout, folders };
  }
  if (change.type === 'placeChat') {
    if (!safeKey(change.chat) || !safeKey(change.list) || change.folder !== null && !layout.folders.some(item => item.id === change.folder)) throw invalid();
    const homes = { ...layout.homes };
    if (change.folder) homes[change.chat] = change.folder;
    else delete homes[change.chat];
    const kept = (layout.order[change.list] || []).filter(id => id !== change.chat);
    return { ...layout, homes, order: Array.isArray(change.ids) ? { ...layout.order, [change.list]: strings(change.ids) } : kept.length ? { ...layout.order, [change.list]: kept } : layout.order };
  }
  if (change.type === 'groupChat') {
    // Beyin's tools name a group, not its id: the place's group of that name, made when it is missing; no name takes the chat out.
    if (!safeKey(change.chat) || !safeKey(change.place) || change.title != null && typeof change.title !== 'string') throw invalid();
    const title = (change.title || '').trim().slice(0, 60);
    if (!title) return apply(layout, { type: 'placeChat', chat: change.chat, folder: null, list: change.place });
    let folder = findChatFolder(layout, change.place, title);
    if (!folder) {
      // A group made this way gets the icon and colour its name suggests (group-look.mjs), kept with it.
      folder = { id: safeKey(change.id) && !layout.folders.some(item => item.id === change.id) ? change.id : newId(), place: change.place, title, ...groupLook(title) };
      layout = { ...layout, folders: [...layout.folders, folder] };
    }
    return apply(layout, { type: 'placeChat', chat: change.chat, folder: folder.id, list: folder.id });
  }
  throw invalid();
}

export class ChatLayouts {
  constructor(stateDir) {
    this.file = path.join(stateDir, 'chat-layout.json'); this.writes = Promise.resolve();
    // Empty groups go on their own (2026-11-28): set by the service, `members` gives the chats that still count (in the
    // list, not archived or deleted) and `onSweep` hears which groups went. Without `members` nothing is swept.
    this.members = null; this.onSweep = null;
    // Groups made in this service run that never held a chat: a group the user just made stays until it gets one, or
    // until the next start.
    this.fresh = new Set();
  }
  async init() {
    const saved = await readJson(this.file, null);
    this.value = { initialized: saved !== null, revision: Number.isSafeInteger(saved?.revision) ? saved.revision : 0, layout: normalizeChatLayout(saved?.layout) };
    return this;
  }
  snapshot() { return this.value; }
  /** The groups without a member chat, except fresh ones. A group that has a member is no longer fresh. */
  emptyFolders(layout) {
    const alive = this.members?.();
    if (!alive) return [];
    const used = new Set(Object.entries(layout.homes).filter(([chat]) => alive.has(chat)).map(([, home]) => home));
    for (const id of used) this.fresh.delete(id);
    return layout.folders.filter(item => !used.has(item.id) && !this.fresh.has(item.id));
  }
  change(changes) {
    if (!Array.isArray(changes) || !changes.length || changes.length > 1000) return Promise.reject(invalid());
    return this.write((layout, initialized) => {
      for (const change of changes) {
        // Import once. An old browser cache must never bring back a deliberately deleted group.
        if (change?.type === 'import') { if (!initialized) { layout = normalizeChatLayout(change.layout); initialized = true; } }
        else {
          const before = new Set(layout.folders.map(item => item.id));
          layout = apply(layout, change); initialized = true;
          if (change.type === 'create') for (const item of layout.folders) if (!before.has(item.id)) this.fresh.add(item.id);
        }
      }
      return { layout, initialized };
    });
  }
  /** Removes the empty groups now (a chat was deleted or archived, or the service started); writes only when one went. */
  sweep() { return this.write(null); }
  write(edit) {
    this.writes = this.writes.catch(() => {}).then(async () => {
      let { layout, initialized } = edit ? edit(this.value.layout, this.value.initialized) : this.value;
      const empty = this.emptyFolders(layout);
      for (const item of empty) layout = apply(layout, { type: 'remove', id: item.id });
      if (!edit && !empty.length) return this.value;
      const next = { initialized: initialized || empty.length > 0, revision: this.value.revision + 1, layout };
      await saveJson(this.file, next);
      this.value = next;
      if (empty.length) this.onSweep?.(empty);
      return next;
    });
    return this.writes;
  }
}
