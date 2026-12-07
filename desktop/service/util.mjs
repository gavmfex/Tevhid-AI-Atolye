import { readFile, writeFile, rename, rm, mkdir, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import { randomBytes, timingSafeEqual } from 'node:crypto';

export const secret = () => randomBytes(32).toString('base64url');
export const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
export function equalSecret(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const left = Buffer.from(a), right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}
export async function readJson(file, fallback) {
  try { return JSON.parse(await readFile(file, 'utf8')); } catch { return fallback; }
}
const BUSY = ['EPERM', 'EBUSY', 'EACCES'];
/** Reads a JSON file for a read-change-write: only a missing file gives `fallback`. A briefly locked file is
 *  read again; a file that cannot be read or parsed throws, so a caller never writes defaults over it. */
export async function readJsonStrict(file, fallback) {
  for (let attempt = 0; ; attempt++) {
    let raw;
    try { raw = await readFile(file, 'utf8'); } catch (error) {
      if (error.code === 'ENOENT') return fallback;
      if (attempt >= 5 || !BUSY.includes(error.code)) throw error;
      await sleep(50 * (attempt + 1));
      continue;
    }
    try { return JSON.parse(raw); } catch (error) {
      throw Object.assign(new Error(say(`${path.basename(file)} is not valid JSON (${error.message}); it was left unchanged.`, `${path.basename(file)} geçerli JSON değil (${error.message}); dosyaya dokunulmadı.`)), { code: 'EBADJSON', status: 409 });
    }
  }
}
const fileLocks = new Map();
/** Runs `task` after every earlier task for the same file in this process, so read-change-write steps of
 *  different services on one file (varliklar.json, plan.json) never interleave. Do not nest on one file. */
export function withFileLock(file, task) {
  const resolved = path.resolve(file);
  const key = process.platform === 'win32' ? resolved.toLowerCase() : resolved;
  const run = (fileLocks.get(key) || Promise.resolve()).then(() => task());
  const tail = run.then(() => {}, () => {});
  fileLocks.set(key, tail);
  tail.then(() => { if (fileLocks.get(key) === tail) fileLocks.delete(key); });
  return run;
}
export async function saveJson(file, value) {
  await mkdir(path.dirname(file), { recursive: true });
  const temp = `${file}.${randomBytes(5).toString('hex')}.tmp`;
  await writeFile(temp, JSON.stringify(value, null, 2) + '\n', { mode: 0o600 });
  // On Windows a reader (Defender, the indexer, an agent's Get-Content) briefly locks the target: try again.
  for (let attempt = 0; ; attempt++) {
    try { await rename(temp, file); return; } catch (error) {
      if (attempt >= 5 || !['EPERM', 'EBUSY', 'EACCES'].includes(error.code)) { await rm(temp, { force: true }).catch(() => {}); throw error; }
      await sleep(50 * (attempt + 1));
    }
  }
}
export const within = (root, file) => {
  const rel = path.relative(root, file);
  return rel === '' || (!rel.startsWith('..' + path.sep) && rel !== '..' && !path.isAbsolute(rel));
};
export async function realFile(root, relative = '') {
  const file = path.resolve(root, relative);
  if (!within(root, file)) throw Object.assign(new Error(say('Path is outside this location', 'Yol bu konumun dışında')), { status: 403 });
  const actual = await realpath(file);
  // A configured folder may itself be a junction. Resolve that root as well.
  if (!within(await realpath(root), actual)) throw Object.assign(new Error(say('Link leaves this location', 'Bağlantı bu konumun dışına çıkıyor')), { status: 403 });
  return { file: actual, info: await stat(actual) };
}
export function json(response, status, value) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify(value));
}
export async function body(request, limit = 256 * 1024) {
  let length = 0;
  const chunks = [];
  for await (const chunk of request) {
    length += chunk.length;
    if (length > limit) throw Object.assign(new Error(say('Request is too large', 'İstek çok büyük')), { status: 413 });
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString() || '{}'); }
  catch { throw Object.assign(new Error(say('Invalid JSON', 'Geçersiz JSON')), { status: 400 }); }
}
export function publicError(error) {
  // Errors from HTTP providers must never include request headers or environment values.
  return String(error?.message || say('Unexpected error', 'Beklenmeyen hata')).slice(0, 1500);
}
// Language for user-facing service messages. The service keeps it in sync with settings.language.
export const locale = { language: 'tr' };
export const say = (en, tr, language = locale.language) => language === 'en' ? en : tr;
/** The end of an answer for a preview, cut at a line start (else after a word, with …) so it never opens mid-word. */
export function answerTail(text, size = 500) {
  const value = String(text || '').trim();
  if (value.length <= size) return value;
  const cut = value.slice(-size), line = cut.indexOf('\n');
  return line >= 0 && line < size / 2 ? cut.slice(line + 1).trim() : `…${cut.slice(cut.indexOf(' ') + 1).trim()}`;
}
