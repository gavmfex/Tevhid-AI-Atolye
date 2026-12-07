import { execFile } from 'node:child_process';
import { readdir, stat } from 'node:fs/promises';
import path from 'node:path';

// `@` in a chat's message box, as in Claude Code: the files and folders of the chat's folders that
// match what follows the `@`. A Git folder lists what Git knows (ignored files such as a Unity
// Library stay out); any other folder is walked, skipping build output and hidden folders.

const SKIP = new Set(['node_modules', 'Library', 'Temp', 'Logs', 'obj', 'bin', 'Build', 'Builds', 'dist', 'target', 'UserSettings', '__pycache__']);
const WALK_LIMIT = 30000, KEEP_MS = 30000, LIMIT = 30;
const cache = new Map();

const gitFiles = root => new Promise(resolve => {
  execFile('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: root, windowsHide: true, timeout: 8000, maxBuffer: 64 * 1024 * 1024 }, (error, stdout) => resolve(error ? null : stdout.split('\0').filter(Boolean)));
});
async function walk(root) {
  const files = [], folders = [''];
  while (folders.length && files.length < WALK_LIMIT) {
    const folder = folders.shift();
    const entries = await readdir(path.join(root, folder), { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (entry.name.startsWith('.') || SKIP.has(entry.name)) continue;
      const relative = folder ? `${folder}/${entry.name}` : entry.name;
      if (entry.isDirectory()) folders.push(relative); else files.push(relative);
    }
  }
  return files;
}
/** The folder's files and folders (relative, with `/`), read again after a short while. */
function entriesOf(root) {
  const kept = cache.get(root);
  if (kept && Date.now() - kept.at < KEEP_MS) return kept.entries;
  const entries = (async () => {
    // A folder Git ignores (inside a repository) lists nothing: it is walked like any other.
    const listed = await gitFiles(root);
    const files = listed?.length ? listed : await walk(root);
    const folders = new Set();
    for (const file of files) for (let at = file.indexOf('/'); at > 0; at = file.indexOf('/', at + 1)) folders.add(file.slice(0, at));
    return [...[...folders].map(folder => ({ path: folder, folder: true })), ...files.map(file => ({ path: file, folder: false }))];
  })();
  cache.set(root, { at: Date.now(), entries });
  entries.catch(() => cache.delete(root));
  return entries;
}

/** Lower is better: the name itself, then its start, then inside the name, the path, and letters in order. */
function score(entry, query) {
  const full = entry.path.toLocaleLowerCase('tr'), name = full.slice(full.lastIndexOf('/') + 1);
  if (!query) return entry.path.includes('/') ? null : entry.folder ? 0 : 1;
  if (name === query) return 0;
  if (name.startsWith(query)) return 1;
  if (name.includes(query)) return 2;
  if (full.includes(query)) return 3;
  let at = 0;
  for (const letter of full) if (letter === query[at]) at++;
  return at === query.length ? 4 : null;
}

/** Files and folders for `@query`. The first folder is the chat's own: its paths are relative; others are full. */
export async function mentionFiles(roots, query) {
  const wanted = String(query || '').replace(/\\/g, '/').toLocaleLowerCase('tr').slice(0, 200);
  const found = [];
  for (const [index, root] of roots.filter(Boolean).slice(0, 6).entries()) {
    for (const entry of await entriesOf(path.resolve(root))) {
      const rank = score(entry, wanted);
      if (rank === null) continue;
      found.push({ path: index ? path.join(root, entry.path) : entry.path, folder: entry.folder, rank, index });
    }
  }
  found.sort((a, b) => a.rank - b.rank || a.index - b.index || a.path.length - b.path.length || a.path.localeCompare(b.path));
  return found.slice(0, LIMIT).map(({ path: file, folder }) => ({ path: file.replace(/\\/g, '/'), folder }));
}

// A path in the agent's answer (`Assets/Hero.cs:42`, `src\app.ts#L7`, a full path): where it is, if it is there.
const PLACE = /^(.*?)(?::(\d+)(?:[:-]\d+)?|#L(\d+)(?:-L?\d+)?)?$/;
/** Each text that names an existing file or folder, from the chat's folders (the first one first) or as a full path. */
export async function resolvePaths(roots, texts) {
  const found = {};
  for (const text of [...new Set((Array.isArray(texts) ? texts : []).filter(item => typeof item === 'string' && item.length <= 400))].slice(0, 200)) {
    const [, name, line, anchor] = PLACE.exec(text.trim().replace(/^["'`]|["'`]$/g, ''));
    if (!name || /[<>|?*\n]/.test(name) || /^[a-z][\w+.-]*:\/\//i.test(name)) continue;
    const places = path.isAbsolute(name) ? [name] : roots.filter(Boolean).slice(0, 6).map(root => path.join(root, name));
    for (const place of places) {
      const info = await stat(place).catch(() => null);
      if (!info) continue;
      found[text] = { path: path.resolve(place), folder: info.isDirectory(), line: Number(line || anchor) || null };
      break;
    }
  }
  return found;
}
