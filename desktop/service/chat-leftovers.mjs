import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readdir, readFile, realpath, rmdir, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { claudeTranscript, codexTranscript } from './native-events.mjs';
import { recycleFiles } from './screenshots.mjs';
import { say, within } from './util.mjs';

// What a chat leaves behind, offered when it is deleted: the pictures and models it brought into inbox/ and the
// temporary files its agent made. Nothing is deleted unless the user ticks it, and what is ticked goes to the
// Recycle Bin. The CLI's transcript is not offered: it always goes with the chat (records). A script in a project folder is never offered: agents also write lasting tools
// (a model's Blender script), so only files in a temporary place, or named as temporary and not in Git, count.

const MEDIA = 'png|jpe?g|webp|gif|bmp|mp4|webm|blend|fbx|glb|gltf|obj';
const MODEL = /\.(blend|fbx|glb|gltf|obj)$/i;
const IMAGE = /\.(png|jpe?g|webp|gif|bmp)$/i;
const INBOX_MENTION = new RegExp(`inbox[\\\\/]+(attachments|sonuclar)[\\\\/]+([^"'\`<>|*?\\r\\n:]*?\\.(?:${MEDIA}))(?![\\w])`, 'gi');
const TEMPORARY_FOLDER = /^(\.cache|tmp|temp|scratch)$/i;
const TEMPORARY_NAME = /^(_?tmp|_?temp|deneme|scratch|probe|debug)([-_.]|$)|[-_.](tmp|temp|deneme|probe)\.\w+$|\.tmp$/i;
const SKIP_FOLDERS = new Set(['node_modules', '.git', 'Library', 'Temp', 'obj', 'Logs', 'dist', 'build', '.cache', 'inbox', '.atolye-durum', '.venv']);
const SCAN_BYTES = 300 * 1024 * 1024, LONGEST_TEXT = 1024 * 1024, RECYCLE_BATCH = 100;
const COPY_SEARCH_MS = 4000, COPY_SEARCH_ENTRIES = 60_000, COPY_HASH_BYTES = 512 * 1024 * 1024;

const pattern = text => text.split(/[\\/]+/).filter(Boolean).map(part => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[\\\\/]+');
const gitTracked = file => new Promise(resolve => execFile('git', ['-C', path.dirname(file), 'ls-files', '--error-unmatch', path.basename(file)], { windowsHide: true, timeout: 5000 }, error => resolve(!error)));

/** True for a file an agent wrote that is temporary by its place or name. Inside the chat's folder only the path
 *  below it counts: a whole project kept under C:\temp is not temporary. */
export function looksTemporary(file, base = '') {
  const parts = path.normalize(base && within(base, file) ? path.relative(base, file) : file).split(path.sep);
  return TEMPORARY_NAME.test(parts.at(-1)) || parts.slice(0, -1).some(part => TEMPORARY_FOLDER.test(part));
}

/** Every string in a parsed record; the bodies of attached pictures are skipped. */
function eachText(value, visit) {
  if (typeof value === 'string') { if (value.length <= LONGEST_TEXT) visit(value); return; }
  if (Array.isArray(value)) { for (const item of value) eachText(item, visit); return; }
  if (value && typeof value === 'object') for (const [key, item] of Object.entries(value)) if (key !== 'data' && key !== 'base64') eachText(item, visit);
}

/** The files a record shows an agent writing, in the visual chat's form and in the Claude and Codex transcripts'. */
function writtenFiles(value, found) {
  if (Array.isArray(value)) { for (const item of value) writtenFiles(item, found); return; }
  if (!value || typeof value !== 'object') return;
  if ((value.type === 'tool' || value.type === 'tool_use') && value.name === 'Write' && typeof value.input?.file_path === 'string') found.add(value.input.file_path);
  if (value.type === 'tool' && value.name === 'FileChange') for (const change of value.input?.changes || []) if (change?.kind?.type === 'add' && typeof change.path === 'string') found.add(change.path);
  for (const item of Object.values(value)) if (item && typeof item === 'object') writtenFiles(item, found);
}

/** The inputs of an agent's tools in a record. What a tool printed does not count: a test log names files it never made. */
function toolInputs(value, visit) {
  if (Array.isArray(value)) { for (const item of value) toolInputs(item, visit); return; }
  if (!value || typeof value !== 'object') return;
  if (value.type === 'tool' || value.type === 'tool_use') { eachText(value.input, visit); return; }
  if (value.type === 'function_call') { eachText(value.arguments, visit); return; }
  if (value.type === 'custom_tool_call') { eachText(value.input, visit); return; }
  for (const item of Object.values(value)) if (item && typeof item === 'object') toolInputs(item, visit);
}

export class ChatLeftovers {
  /** sessions: the chat list; viewUrl(file): a URL the window can load a picture from; recycle(paths): to the Recycle Bin. */
  constructor({ repo, sessions, viewUrl, recycle = recycleFiles, tempRoot = os.tmpdir(), tracked = gitTracked }) {
    Object.assign(this, { repo, sessions, viewUrl, recycle, tempRoot, tracked, gui: path.join(sessions.stateDir, 'gui') });
    this.inbox = { attachments: path.join(repo, 'inbox', 'attachments'), sonuclar: path.join(repo, 'inbox', 'sonuclar') };
    const temp = pattern(tempRoot);
    this.tempMention = new RegExp(`${temp}[\\\\/]+([^\\s"'\`<>|*?:;,)\\]]+)`, 'gi');
  }

  chat(id) { return this.sessions.items.get(id) || this.sessions.trash.find(item => item.id === id) || null; }

  /** The chat's records one at a time: its saved messages, then the CLI's transcript. */
  async scan(chat, transcript) {
    const seen = { inbox: new Set(), temp: new Set(), written: new Set() };
    const read = record => {
      writtenFiles(record, seen.written);
      eachText(record, text => {
        for (const match of text.matchAll(INBOX_MENTION)) if (!/^canli[\\/]/i.test(match[2])) seen.inbox.add(path.join(this.inbox[match[1].toLowerCase()], ...match[2].split(/[\\/]+/)));
      });
      toolInputs(record, text => {
        for (const match of text.matchAll(this.tempMention)) seen.temp.add(path.join(this.tempRoot, ...match[1].split(/[\\/]+/)));
        for (const match of text.matchAll(/(?:^|[\s"'=(])\/tmp\/([^\s"'`<>|*?:;,)\]]+)/g)) seen.temp.add(path.join(this.tempRoot, ...match[1].split('/')));
        for (const match of text.matchAll(/^\*\*\* Add File: (.+)$/gm)) seen.written.add(match[1].trim());
      });
    };
    const saved = await readFile(path.join(this.gui, `${chat.id}.json`), 'utf8').catch(() => '');
    if (saved) try { read(JSON.parse(saved).messages || []); } catch { /* A damaged save only hides its mentions. */ }
    const size = transcript ? (await stat(transcript).catch(() => null))?.size : 0;
    if (size && size <= SCAN_BYTES) {
      for await (const line of createInterface({ input: createReadStream(transcript, 'utf8'), crlfDelay: Infinity })) {
        try { const record = JSON.parse(line); if (record.type !== 'api-request-shape') read(record); } catch { /* A partial record. */ }
      }
    }
    return seen;
  }

  async transcript(chat, others) {
    if (!chat.nativeId || !['claude', 'codex'].includes(chat.agent)) return null;
    // Another chat going on from this conversation still needs its transcript.
    if (others.some(item => item.nativeId === chat.nativeId || item.forkOf?.nativeId === chat.nativeId)) return null;
    const file = chat.agent === 'claude' ? await claudeTranscript(chat.cwd, chat.nativeId) : await codexTranscript(chat.nativeId);
    const info = file ? await stat(file).catch(() => null) : null;
    if (!info?.isFile()) return null;
    const files = [file];
    if (chat.agent === 'claude') {
      const folder = file.replace(/\.jsonl$/, '');
      for (const entry of await readdir(folder, { withFileTypes: true, recursive: true }).catch(() => [])) if (entry.isFile()) files.push(path.join(entry.parentPath, entry.name));
    }
    const sizes = await Promise.all(files.map(item => stat(item).then(value => value.size, () => 0)));
    return { path: file, files, kind: 'transcript', name: path.basename(file), size: sizes.reduce((sum, value) => sum + value, 0), stop: path.dirname(file), chats: [chat.id], chatName: chat.name };
  }

  /** What is on offer for these chats. tags: false lists every candidate, without the slower checks of where else it is used. */
  async list(ids, { tags = true } = {}) {
    const chats = [...new Set([].concat(ids))].map(id => this.chat(id)).filter(Boolean);
    const leaving = new Set(chats.map(chat => chat.id));
    const others = [...this.sessions.items.values(), ...this.sessions.trash].filter(item => !leaving.has(item.id));
    const items = new Map();
    const inboxRoots = await Promise.all(Object.values(this.inbox).map(root => realpath(root).catch(() => null)));
    const add = async (chat, file, kind, stop) => {
      const key = path.resolve(file).toLowerCase(), known = items.get(key);
      if (known) { if (!known.chats.includes(chat.id)) known.chats.push(chat.id); return; }
      const info = await stat(file).catch(() => null);
      if (!info?.isFile()) return;
      items.set(key, { path: path.resolve(file), files: [path.resolve(file)], kind, name: path.basename(file), size: info.size, stop, chats: [chat.id], chatName: chat.name, modifiedAt: info.mtime.toISOString() });
    };
    for (const chat of chats) {
      const transcript = await this.transcript(chat, others).catch(() => null);
      const seen = await this.scan(chat, transcript?.path || (chat.agent === 'claude' && chat.nativeId ? await claudeTranscript(chat.cwd, chat.nativeId) : null));
      for (const file of seen.inbox) {
        const actual = await realpath(file).catch(() => null), root = actual && inboxRoots.find(item => item && within(item, actual));
        if (root) await add(chat, actual, MODEL.test(actual) ? 'model' : 'picture', root);
      }
      for (const entry of await readdir(path.join(this.gui, 'images', chat.id), { withFileTypes: true }).catch(() => [])) {
        if (entry.isFile()) await add(chat, path.join(this.gui, 'images', chat.id, entry.name), 'picture', path.join(this.gui, 'images'));
      }
      for (const file of seen.temp) await add(chat, file, 'temporary', this.tempRoot);
      for (const file of seen.written) {
        if (!path.isAbsolute(file)) continue;
        if (within(this.tempRoot, file)) await add(chat, file, 'temporary', this.tempRoot);
        else if (looksTemporary(file, chat.cwd) && (await stat(file).catch(() => null))?.isFile() && !(await this.tracked(file))) await add(chat, file, 'temporary', path.dirname(file));
      }
    }
    const list = [...items.values()];
    if (!tags) return list;
    await this.tag(list, chats, others);
    // Only what nothing else needs is offered: a file another chat or a record names is in use, and a model whose
    // one copy is in inbox/ is the user's work, however briefly this chat mentioned it.
    return list.filter(item => !item.otherChats && !item.inRecords && (item.kind !== 'model' || item.copyIn));
  }

  /** The CLI transcripts of these chats, which leave without asking; one another chat still needs stays. */
  async records(chats) {
    const leaving = new Set(chats.map(chat => chat.id));
    const others = [...this.sessions.items.values(), ...this.sessions.trash].filter(item => !leaving.has(item.id));
    return (await Promise.all(chats.map(chat => this.transcript(chat, others).catch(() => null)))).filter(Boolean);
  }

  /** Finds where else a file is: in another chat, in the plan or asset records, or copied into the project. */
  async tag(list, chats, others) {
    const open = others.filter(item => this.sessions.items.has(item.id));
    const texts = await Promise.all(open.map(item => readFile(path.join(this.gui, `${item.id}.json`), 'utf8').catch(() => '')));
    const records = (await this.recordTexts()).join('\n');
    for (const item of list) {
      item.otherChats = texts.filter(text => text.includes(item.name)).length;
      item.inRecords = records.includes(item.name);
    }
    const media = list.filter(item => item.kind === 'picture' || item.kind === 'model');
    if (media.length) await this.findCopies(media, [...new Set([...chats.map(chat => chat.cwd), path.join(this.repo, 'workspace')])]);
    for (const item of list) if (IMAGE.test(item.path)) item.url = this.viewUrl(item.path);
  }

  async recordTexts() {
    const workspace = path.join(this.repo, 'workspace'), files = [path.join(workspace, 'workspace.json')];
    for (const entry of await readdir(workspace, { withFileTypes: true }).catch(() => [])) if (entry.isDirectory()) files.push(path.join(workspace, entry.name, 'varliklar.json'));
    for (const entry of await readdir(path.join(workspace, 'planlar'), { withFileTypes: true }).catch(() => [])) if (entry.isDirectory()) files.push(path.join(workspace, 'planlar', entry.name, 'plan.json'));
    return Promise.all(files.map(file => readFile(file, 'utf8').catch(() => '')));
  }

  /** Looks for the same bytes in the project folders, within a time limit: a picture copied there is safe to let go. */
  async findCopies(media, roots) {
    const hash = file => new Promise((resolve, reject) => {
      const digest = createHash('sha1');
      createReadStream(file).on('error', reject).on('data', chunk => digest.update(chunk)).on('end', () => resolve(digest.digest('hex')));
    });
    const bySize = new Map();
    for (const item of media) if (item.size <= COPY_HASH_BYTES) bySize.set(item.size, [...(bySize.get(item.size) || []), item]);
    const hashes = new Map(), offered = new Set(media.map(item => item.path.toLowerCase()));
    const deadline = Date.now() + COPY_SEARCH_MS, pending = [...roots];
    let entries = 0;
    while (pending.length && Date.now() < deadline && entries < COPY_SEARCH_ENTRIES) {
      const folder = pending.pop();
      for (const entry of await readdir(folder, { withFileTypes: true }).catch(() => [])) {
        entries++;
        const file = path.join(folder, entry.name);
        if (entry.isDirectory()) { if (!SKIP_FOLDERS.has(entry.name)) pending.push(file); continue; }
        if (!entry.isFile() || offered.has(file.toLowerCase())) continue;
        const size = (await stat(file).catch(() => null))?.size, same = bySize.get(size);
        if (!same) continue;
        const digest = await hash(file).catch(() => null);
        for (const item of same) {
          if (item.copyIn) continue;
          if (!hashes.has(item.path)) hashes.set(item.path, await hash(item.path).catch(() => ''));
          if (digest && hashes.get(item.path) === digest) item.copyIn = file;
        }
      }
    }
  }

  /** Settles which of the chosen paths may go, before the chats are deleted: only what the server itself offered. */
  async plan(ids, chosen) {
    if (!Array.isArray(chosen) || !chosen.length) return [];
    const wanted = new Set(chosen.filter(item => typeof item === 'string').map(item => path.resolve(item).toLowerCase()));
    return (await this.list(ids, { tags: false })).filter(item => wanted.has(item.path.toLowerCase()));
  }

  /** Sends the planned items to the Recycle Bin and removes the folders that leaves empty. */
  async recycleItems(items) {
    const files = items.flatMap(item => item.files);
    let failure = null;
    for (let start = 0; start < files.length; start += RECYCLE_BATCH) await this.recycle(files.slice(start, start + RECYCLE_BATCH)).catch(error => { failure = error; });
    const stayed = (await Promise.all(files.map(file => stat(file).then(() => file, () => null)))).filter(Boolean);
    for (const item of items) for (const file of item.files) {
      for (let folder = path.dirname(file); folder !== item.stop && within(item.stop, folder); folder = path.dirname(folder)) if (!await rmdir(folder).then(() => true, () => false)) break;
    }
    for (const item of items) if (item.kind === 'transcript' && !stayed.includes(item.path)) for (const id of item.chats) await this.sessions.forgetConversation(id);
    if (stayed.length) return { recycled: files.length - stayed.length, error: say(`${stayed.length} file(s) could not be moved to the Recycle Bin.`, `${stayed.length} dosya Geri Dönüşüm Kutusu'na taşınamadı.`) };
    if (failure) return { recycled: files.length - stayed.length, error: failure.message };
    return { recycled: files.length };
  }
}
