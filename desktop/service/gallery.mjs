import { createReadStream } from 'node:fs';
import { lstat, mkdir, open, readdir, realpath, rename, stat, unlink } from 'node:fs/promises';
import path from 'node:path';
import { readJson, saveJson, say, within } from './util.mjs';

// The asset gallery: every image, sound, video and 3D file in a project folder. Engine
// and package caches (Unity Library/Temp/Logs, build output, node_modules, hidden folders) are never
// walked. Models get cheap header facts so the gallery can mark animated files without loading them:
// glTF/GLB animation names from the JSON chunk, FBX by an "AnimationCurve" byte search (cached by
// size and date). Thumbnails and the viewer are drawn in the browser; nothing here costs tokens.
// `remove` deletes chosen files for good (no Recycle Bin), with a Unity file's .meta beside it.

export const GALLERY_KINDS = {
  image: ['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.svg'],
  audio: ['.wav', '.ogg', '.mp3', '.m4a', '.flac'],
  video: ['.mp4', '.webm'],
  model: ['.glb', '.gltf', '.fbx', '.obj'],
};
const KIND_OF = new Map(Object.entries(GALLERY_KINDS).flatMap(([kind, extensions]) => extensions.map(extension => [extension, kind])));
// Folder names never walked, compared in lower case. Hidden folders (".git", ".expo") are skipped too.
const SKIPPED = new Set(['library', 'temp', 'logs', 'builds', 'build', 'node_modules', 'obj', 'usersettings', 'dist', 'target', 'pods', 'deriveddata', '__pycache__', 'bin']);
export const GALLERY_LIMITS = { files: 6000, folders: 20000, depth: 16, gltfJson: 16 * 1024 * 1024, fbxScan: 160 * 1024 * 1024 };
const FBX_MARK = Buffer.from('AnimationCurve');
const facts = new Map();

/** The project's media files in folder order (breadth first); `truncated` when a limit was hit. */
export async function scanGallery(root, limits = GALLERY_LIMITS) {
  const files = [];
  let folders = 0, truncated = false;
  const queue = [{ dir: root, depth: 0 }];
  while (queue.length) {
    const { dir, depth } = queue.shift();
    if (++folders > limits.folders) { truncated = true; break; }
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (SKIPPED.has(entry.name.toLowerCase())) continue;
        if (depth + 1 > limits.depth) { truncated = true; continue; }
        queue.push({ dir: full, depth: depth + 1 });
        continue;
      }
      if (!entry.isFile()) continue;
      const extension = path.extname(entry.name).toLowerCase();
      const kind = KIND_OF.get(extension);
      if (!kind) continue;
      if (files.length >= limits.files) { truncated = true; break; }
      files.push({ full, kind, extension });
    }
    if (files.length >= limits.files && truncated) break;
  }
  const out = [];
  for (const file of files) {
    const info = await stat(file.full).catch(() => null);
    if (!info) continue;
    const relative = path.relative(root, file.full).split(path.sep).join('/');
    const item = { path: relative, name: path.basename(file.full), kind: file.kind, ext: file.extension.slice(1), size: info.size, mtime: info.mtimeMs };
    if (file.kind === 'model') Object.assign(item, await modelFacts(file.full, file.extension, info));
    out.push(item);
  }
  return { files: out, truncated };
}

/** Animation facts a model's header gives away, cached per file size and date. */
async function modelFacts(file, extension, info) {
  const key = `${file}|${info.size}|${info.mtimeMs}`;
  if (facts.has(key)) return facts.get(key);
  let value = {};
  try {
    if (extension === '.glb' || extension === '.gltf') {
      const json = extension === '.glb' ? await glbJson(file) : info.size <= GALLERY_LIMITS.gltfJson ? JSON.parse((await readHead(file, info.size)).toString('utf8')) : null;
      if (json) value = { clips: (json.animations || []).map((clip, index) => typeof clip.name === 'string' && clip.name ? clip.name.slice(0, 80) : `#${index + 1}`).slice(0, 64), animated: (json.animations || []).length > 0, skinned: (json.skins || []).length > 0 };
    } else if (extension === '.fbx') {
      // Unity names animation-only files "model@clip.fbx"; otherwise look for animation curves.
      value = { animated: path.basename(file).includes('@') || (info.size <= GALLERY_LIMITS.fbxScan && await contains(file, FBX_MARK)) };
    }
  } catch { value = {}; }
  facts.set(key, value);
  if (facts.size > 4000) facts.delete(facts.keys().next().value);
  return value;
}

async function readHead(file, bytes, position = 0) {
  const handle = await open(file, 'r');
  try { const buffer = Buffer.alloc(bytes); const { bytesRead } = await handle.read(buffer, 0, bytes, position); return buffer.subarray(0, bytesRead); } finally { await handle.close(); }
}

/** Only the JSON chunk of a GLB: the header says how long it is, so the mesh data is never read. */
export async function glbJson(file) {
  const header = await readHead(file, 20);
  if (header.length < 20 || header.toString('latin1', 0, 4) !== 'glTF' || header.readUInt32LE(16) !== 0x4e4f534a) return null;
  const length = header.readUInt32LE(12);
  if (length > GALLERY_LIMITS.gltfJson) return null;
  return JSON.parse((await readHead(file, length, 20)).toString('utf8').replace(/[\0 ]+$/, ''));
}

/** Whether the file contains `mark`, streamed so a large FBX never sits in memory. */
export async function contains(file, mark) {
  let tail = Buffer.alloc(0);
  for await (const chunk of createReadStream(file, { highWaterMark: 1024 * 1024 })) {
    const joined = tail.length ? Buffer.concat([tail, chunk]) : chunk;
    if (joined.indexOf(mark) >= 0) return true;
    tail = joined.subarray(Math.max(0, joined.length - mark.length + 1));
  }
  return false;
}

export class Gallery {
  constructor({ projects, files }) { Object.assign(this, { projects, files }); }

  /** The gallery of a project card, each file with a URL on the content server. */
  async list(projectId) {
    const entity = await this.projects.card(projectId);
    const root = path.resolve(entity.project.path);
    const { files, truncated } = await scanGallery(root);
    const base = `${this.files.origin}/view/${this.files.grant(root)}/`;
    for (const file of files) file.url = base + file.path.split('/').map(encodeURIComponent).join('/');
    return { root, files, truncated };
  }

  /** Deletes files of a project for good: each path is relative to the project folder and must be a
   * plain file inside it (no folders, links or hidden folders). A Unity `.meta` beside it goes too. */
  async remove(projectId, paths) {
    if (!Array.isArray(paths) || !paths.length || paths.length > 2000 || paths.some(file => typeof file !== 'string' || !file)) {
      throw Object.assign(new Error(say('Choose between 1 and 2000 files to delete.', 'Silmek için 1 ile 2000 arasında dosya seçin.')), { status: 400 });
    }
    const entity = await this.projects.card(projectId);
    const root = await realpath(path.resolve(entity.project.path));
    const deleted = [], failed = [];
    for (const relative of [...new Set(paths)]) {
      try {
        const parts = relative.split(/[\\/]+/);
        if (path.isAbsolute(relative) || parts.some(part => !part || part === '..' || part.startsWith('.'))) throw new Error(say('Not a file of this project', 'Bu projenin dosyası değil'));
        // Resolve the folder, never the file itself, so a link is refused instead of followed.
        const file = path.join(await realpath(path.join(root, ...parts.slice(0, -1))), parts[parts.length - 1]);
        if (!within(root, file) || file === root) throw new Error(say('Not a file of this project', 'Bu projenin dosyası değil'));
        const info = await lstat(file);
        if (!info.isFile()) throw new Error(say('Only plain files can be deleted here', 'Burada yalnız düz dosyalar silinebilir'));
        await unlink(file);
        await unlink(`${file}.meta`).catch(() => {});
        deleted.push(relative);
      } catch (error) {
        failed.push({ path: relative, error: error.code === 'ENOENT' ? say('File not found', 'Dosya bulunamadı') : error.message });
      }
    }
    return { deleted, failed };
  }

  /** A project file's place: relative to the project folder, a plain path (no `..`, no hidden folders). */
  async place(root, relative) {
    const parts = String(relative || '').split(/[\\/]+/);
    if (path.isAbsolute(relative) || parts.some(part => !part || part === '..' || part.startsWith('.'))) throw Object.assign(new Error(say('Not a file of this project', 'Bu projenin dosyası değil')), { status: 400 });
    return { parts, file: path.join(root, ...parts) };
  }

  /** Renames or moves a project file (its Unity `.meta` goes along, so references keep working); its review state follows. */
  async rename(projectId, from, to) {
    const entity = await this.projects.card(projectId);
    const root = await realpath(path.resolve(entity.project.path));
    const source = await this.place(root, from), target = await this.place(root, to);
    const file = path.join(await realpath(path.dirname(source.file)), path.basename(source.file));
    if (!within(root, file) || !(await lstat(file)).isFile()) throw Object.assign(new Error(say('Only plain files can be renamed here', 'Burada yalnız düz dosyaların adı değiştirilebilir')), { status: 400 });
    if (path.extname(target.file).toLowerCase() !== path.extname(file).toLowerCase()) throw Object.assign(new Error(say('Keep the file extension.', 'Dosya uzantısını değiştirmeyin.')), { status: 400 });
    if (await stat(target.file).then(() => file.toLowerCase() !== target.file.toLowerCase(), () => false)) throw Object.assign(new Error(say('A file with that name is already there.', 'Orada bu adla bir dosya zaten var.')), { status: 409 });
    await mkdir(path.dirname(target.file), { recursive: true });
    if (!within(root, await realpath(path.dirname(target.file)))) throw Object.assign(new Error(say('Not a folder of this project', 'Bu projenin klasörü değil')), { status: 400 });
    await rename(file, target.file);
    await rename(`${file}.meta`, `${target.file}.meta`).catch(() => {});
    const states = await this.states(projectId);
    const key = source.parts.join('/'), next = target.parts.join('/');
    if (states[key]) { states[next] = states[key]; delete states[key]; await saveJson(path.join(root, STATE_FILE), states); }
    return { path: next };
  }

  /** Review states of a project's assets (draft, in review, approved). They live in the game's own
   * folder (.atolye/varlik-durumu.json), so they stay with the game wherever it is copied. */
  async states(projectId) {
    const entity = await this.projects.card(projectId);
    return readJson(path.join(path.resolve(entity.project.path), STATE_FILE), {});
  }

  async setState(projectId, relative, state, by = null) {
    if (!['draft', 'review', 'approved', null].includes(state)) throw Object.assign(new Error(say('Unknown state', 'Bilinmeyen durum')), { status: 400 });
    const entity = await this.projects.card(projectId);
    const root = path.resolve(entity.project.path);
    const { parts } = await this.place(root, relative);
    const states = await this.states(projectId);
    const key = parts.join('/');
    if (state) states[key] = { state, at: new Date().toISOString(), ...(by ? { by } : {}) }; else delete states[key];
    await saveJson(path.join(root, STATE_FILE), states);
    return states;
  }
}

export const STATE_FILE = path.join('.atolye', 'varlik-durumu.json');
