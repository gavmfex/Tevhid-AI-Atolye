import { open, readdir, stat } from 'node:fs/promises';
import path from 'node:path';

// Project-wide search (Ctrl+Shift+F): code, the project notebook (.atolye) and documents, read
// straight from disk. Generated and heavy folders are skipped. No index, no tokens.

const SKIP = /^(?:Library|Temp|Logs|obj|Obj|Build|Builds|build|UserSettings|MemoryCaptures|node_modules|\.git|\.expo|\.gradle|\.utmp|\.vs|\.idea|Pods|dist|yedek|_Recovery)$/;
const TEXT = /\.(cs|js|jsx|ts|tsx|mjs|cjs|json|md|txt|uss|uxml|shader|hlsl|cginc|compute|py|gd|ya?ml|xml|html|css|asmdef|inputactions|gradle|properties|ini|cfg|toml|csv)$/i;
const MAX_BYTES = 400 * 1024;
export const lower = text => String(text).toLocaleLowerCase('tr');

/** A short piece of `text` around the first match, for the result list. */
export function snippet(text, query, width = 90) {
  const flat = String(text).replace(/\s+/g, ' ').trim();
  const index = lower(flat).indexOf(lower(query));
  if (index < 0) return flat.slice(0, width * 2);
  const start = Math.max(0, index - width), end = Math.min(flat.length, index + query.length + width);
  return `${start ? '…' : ''}${flat.slice(start, end)}${end < flat.length ? '…' : ''}`;
}

/**
 * Lines containing `query` (case-insensitive, Turkish letters too) in the text files under
 * `root`. Stops at `limit` hits; a file contributes at most `perFile` lines.
 */
export async function searchFiles(root, query, { limit = 200, perFile = 6, maxFiles = 20000 } = {}) {
  const needle = lower(query.trim());
  const hits = [];
  if (needle.length < 2) return { hits, truncated: false, files: 0 };
  const queue = [root];
  let files = 0, truncated = false;
  const check = async file => {
    const info = await stat(file).catch(() => null);
    if (!info || info.size > MAX_BYTES) return;
    const handle = await open(file, 'r').catch(() => null);
    if (!handle) return;
    let text;
    try { text = (await handle.readFile()).toString('utf8'); } finally { await handle.close(); }
    if (!lower(text).includes(needle)) return;
    let count = 0;
    for (const [index, line] of text.split(/\r?\n/).entries()) {
      if (!lower(line).includes(needle)) continue;
      hits.push({ path: path.relative(root, file).replaceAll('\\', '/'), full: file, line: index + 1, text: snippet(line, query) });
      if (++count >= perFile || hits.length >= limit) break;
    }
  };
  while (queue.length && hits.length < limit) {
    const folder = queue.shift();
    const entries = await readdir(folder, { withFileTypes: true }).catch(() => []);
    const batch = [];
    for (const entry of entries) {
      const full = path.join(folder, entry.name);
      if (entry.isDirectory()) { if (!SKIP.test(entry.name) && (!entry.name.startsWith('.') || entry.name === '.atolye')) queue.push(full); }
      else if (TEXT.test(entry.name) && !entry.name.endsWith('.meta')) batch.push(full);
    }
    for (let index = 0; index < batch.length && hits.length < limit; index += 16) {
      if ((files += Math.min(16, batch.length - index)) > maxFiles) { truncated = true; queue.length = 0; break; }
      await Promise.all(batch.slice(index, index + 16).map(check));
    }
  }
  return { hits: hits.slice(0, limit), truncated: truncated || hits.length >= limit, files };
}
