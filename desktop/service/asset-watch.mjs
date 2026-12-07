import { EventEmitter } from 'node:events';
import { watch } from 'node:fs';
import { readdir, stat } from 'node:fs/promises';
import path from 'node:path';

// The Assets screen stays current (2026-10-27): once a project's assets are looked at, its asset
// folder (an Expo app's assets/, a Unity project's Assets/) and its card folder in the Workshop
// (asset pages, varliklar.json) are watched; a change there, by an agent, a tool or the user, says
// 'changed' with the project's id after a short quiet time, and the screen reads them again.
// Local and AI-free; nothing outside these folders is watched (a Unity Library stays out).

const ASSET_FOLDERS = ['assets', 'Assets'];
// Editor and download leftovers that are not assets of their own.
const NOISE = /(?:^|[\\/])(?:\.git|node_modules|Library|Temp)(?:[\\/]|$)|\.(?:tmp|crdownload|part)$|~$/i;
const QUIET = 1200;

const isFolder = folder => stat(folder).then(info => info.isDirectory(), () => false);

export class AssetWatch extends EventEmitter {
  constructor({ repo, projects, quiet = QUIET }) {
    super();
    Object.assign(this, { repo, projects, quiet, followed: new Map() });
  }

  /** The folders a project's assets live in. */
  async folders(projectId) {
    const entity = await this.projects.card(projectId);
    const out = [];
    const root = entity.project?.path ? path.resolve(entity.project.path) : null;
    // By the names on disk: Windows finds assets/ under the name Assets/ too.
    if (root) for (const item of await readdir(root, { withFileTypes: true }).catch(() => [])) if (item.isDirectory() && ASSET_FOLDERS.includes(item.name)) out.push(path.join(root, item.name));
    if (entity.folder) { const own = path.join(this.repo, 'workspace', entity.folder); if (await isFolder(own)) out.push(own); }
    return [...new Set(out.map(folder => path.resolve(folder)))];
  }

  /** Starts watching a project's asset folders, once; later calls pick up folders made since and drop ones that are no longer the project's (its path moved). */
  async follow(projectId) {
    const folders = await this.folders(projectId);
    const entry = this.followed.get(projectId) || { watchers: new Map(), timer: null };
    this.followed.set(projectId, entry);
    for (const [folder, watcher] of entry.watchers) if (!folders.includes(folder)) { watcher.close(); entry.watchers.delete(folder); }
    for (const folder of folders) {
      if (entry.watchers.has(folder)) continue;
      try {
        const watcher = watch(folder, { recursive: true }, (_, file) => { if (!NOISE.test(String(file || ''))) this.changed(projectId); });
        watcher.on('error', () => { watcher.close(); entry.watchers.delete(folder); });
        entry.watchers.set(folder, watcher);
      } catch { /* A folder that cannot be watched is read again when the screen opens. */ }
    }
    return [...entry.watchers.keys()];
  }

  changed(projectId) {
    const entry = this.followed.get(projectId);
    if (!entry) return;
    clearTimeout(entry.timer);
    entry.timer = setTimeout(() => this.emit('changed', projectId), this.quiet);
  }

  close() {
    for (const entry of this.followed.values()) { clearTimeout(entry.timer); for (const watcher of entry.watchers.values()) watcher.close(); }
    this.followed.clear();
  }
}
