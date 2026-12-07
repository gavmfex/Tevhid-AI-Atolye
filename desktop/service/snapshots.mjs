import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { mkdir, readdir, rm, rmdir, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { readJson, saveJson, say, within } from './util.mjs';

// Checkpoints: a hidden git repository per project, outside the project, records the
// files before and after every agent turn so one turn can be undone. Local git only;
// nothing is sent to an agent, so a checkpoint costs no tokens.

/** Generated or machine-local folders that agents do not author. */
export const EXCLUDE = [
  '/Library/', '/Temp/', '/Logs/', '/Builds/', '/build/', '/obj/', '/UserSettings/', '/.utmp/', '/MemoryCaptures/',
  'node_modules/', '.expo/', '.gradle/', '/android/app/build/', '/ios/Pods/', '/dist/', '/.cache/',
  '*.apk', '*.aab', '*.tmp', '.DS_Store', 'Thumbs.db',
];
export const MAX_FILE_BYTES = 50 * 1024 * 1024;
export const MAX_FILES = 40000;
export const KEEP_DAYS = 14;
export const KEEP_TURNS = 50;
const DAY = 24 * 60 * 60 * 1000;
const LARGE_MARK = '# Atölye: files over 50 MB are not kept in checkpoints';

const failure = (message, status = 400) => Object.assign(new Error(message), { status });
// Gitignore syntax: a literal path, anchored at the project root.
const ignoreLine = file => '/' + file.replace(/[\\*?[\]!#]/g, char => `\\${char}`).replace(/ $/, '\\ ');
const splitZ = text => text.split('\0').filter(Boolean);

function parseNameStatus(text) {
  const parts = splitZ(text), files = [];
  for (let index = 0; index + 1 < parts.length; index += 2) files.push({ status: parts[index][0], path: parts[index + 1] });
  return files;
}

const MAX_DIFF_BYTES = 300 * 1024;
const MAX_PREVIEW_BYTES = 20 * 1024 * 1024;
const IMAGE_TYPES = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp' };
export const isImage = file => IMAGE_TYPES[path.extname(file).slice(1).toLowerCase()] || null;
const notInProject = () => failure(say('This chat is not in a Workshop project.', 'Bu sohbet bir Stüdyo projesinde değil.'));
const pickPaths = paths => [...new Set(Array.isArray(paths) ? paths.filter(file => typeof file === 'string') : [])];

/** Per file: the state before the first of these turns touched it and after the last one. */
function spans(entries) {
  const map = new Map();
  for (const entry of [...entries].sort((a, b) => a.endedAt.localeCompare(b.endedAt))) {
    for (const file of entry.files) {
      let item = map.get(file.path);
      if (!item) map.set(file.path, item = { path: file.path, base: entry.before, baseExists: file.status !== 'A' });
      item.head = entry.after; item.headExists = file.status !== 'D';
    }
  }
  return [...map.values()].filter(item => item.baseExists || item.headExists).map(item => ({ ...item, status: !item.baseExists ? 'A' : !item.headExists ? 'D' : 'M' }));
}

class ProjectCheckpoints {
  constructor({ id, root, gitDir, git = 'git' }) {
    Object.assign(this, { id, root, gitDir, gitBinary: git });
    this.file = path.join(gitDir, 'atolye.json');
    this.queue = Promise.resolve();
    this.ready = null;
    this.data = null;
    this.latest = null;
    this.lastError = null;
  }

  /** One git operation at a time per project: they share one index. */
  run(task) {
    const next = this.queue.then(task, task);
    this.queue = next.catch(() => {});
    return next;
  }

  /** `raw` returns a Buffer; `maxBytes` stops reading there and marks the result `truncated`. */
  git(args, { input, raw = false, maxBytes = 0 } = {}) {
    const env = { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0' };
    for (const key of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_OBJECT_DIRECTORY', 'GIT_CEILING_DIRECTORIES']) delete env[key];
    const full = [
      '-c', 'core.autocrlf=false', '-c', 'core.safecrlf=false', '-c', 'core.quotepath=false', '-c', 'core.longpaths=true',
      '-c', 'core.fsmonitor=false', '-c', 'gc.auto=0', '-c', 'commit.gpgsign=false',
      '-c', 'user.name=Atolye', '-c', 'user.email=atolye@localhost',
      `--git-dir=${this.gitDir}`, `--work-tree=${this.root}`, '--literal-pathspecs', ...args,
    ];
    return new Promise((resolve, reject) => {
      const child = spawn(this.gitBinary, full, { cwd: this.root, env, windowsHide: true });
      const out = [], err = [];
      let size = 0, truncated = false;
      child.stdout.on('data', chunk => {
        if (truncated) return;
        out.push(chunk); size += chunk.length;
        if (maxBytes && size > maxBytes) { truncated = true; child.kill(); }
      });
      child.stderr.on('data', chunk => err.push(chunk));
      child.on('error', reject);
      child.on('close', code => {
        const buffer = truncated ? Buffer.concat(out).subarray(0, maxBytes) : Buffer.concat(out);
        const stdout = raw ? buffer : buffer.toString('utf8');
        if (truncated) resolve({ stdout, truncated });
        else if (code === 0) resolve(maxBytes ? { stdout, truncated } : stdout);
        else reject(new Error(`git ${args[0]}: ${Buffer.concat(err).toString('utf8').trim() || `exit ${code}`}`));
      });
      child.stdin.on('error', () => {});
      child.stdin.end(input ?? '');
    });
  }

  init() {
    this.ready ||= (async () => {
      await mkdir(this.gitDir, { recursive: true });
      if (!(await stat(path.join(this.gitDir, 'HEAD')).then(() => true, () => false))) {
        await new Promise((resolve, reject) => {
          const child = spawn(this.gitBinary, ['init', '--quiet', '--bare', this.gitDir], { windowsHide: true });
          child.on('error', reject);
          child.on('close', code => code === 0 ? resolve() : reject(new Error(`git init: exit ${code}`)));
        });
      }
      this.data = { entries: [], large: [], lastGc: Date.now(), ...await readJson(this.file, {}) };
      await this.writeExclude();
      const latest = (await this.git(['for-each-ref', '--format=%(objectname)', 'refs/atolye/latest'])).trim();
      if (latest) this.latest = latest;
    })();
    this.ready.catch(() => { this.ready = null; });
    return this.ready;
  }

  async writeExclude() {
    await mkdir(path.join(this.gitDir, 'info'), { recursive: true });
    const lines = [...EXCLUDE, '', LARGE_MARK, ...this.data.large.map(ignoreLine), ''];
    await writeFile(path.join(this.gitDir, 'info', 'exclude'), lines.join('\n'));
  }

  save() { return saveJson(this.file, this.data); }

  /** Records the project's files now; returns a commit id. Call inside run(). */
  async capture(label) {
    await this.init();
    const untracked = splitZ(await this.git(['ls-files', '-z', '--others', '--exclude-standard']));
    if (untracked.length > MAX_FILES) throw failure(say(`This folder has too many files (${untracked.length}) for checkpoints.`, `Bu klasörde kontrol noktası için çok fazla dosya var (${untracked.length}).`));
    const modified = splitZ(await this.git(['ls-files', '-z', '--modified']));
    const large = [];
    const candidates = [...untracked, ...modified];
    for (let index = 0; index < candidates.length; index += 64) {
      await Promise.all(candidates.slice(index, index + 64).map(async file => {
        const info = await stat(path.join(this.root, file)).catch(() => null);
        if (info?.isFile() && info.size > MAX_FILE_BYTES) large.push(file);
      }));
    }
    const fresh = large.filter(file => !this.data.large.includes(file));
    if (fresh.length) {
      this.data.large.push(...fresh);
      await this.writeExclude();
      const tracked = fresh.filter(file => modified.includes(file));
      if (tracked.length) await this.git(['rm', '--cached', '--quiet', '--pathspec-from-file=-', '--pathspec-file-nul'], { input: tracked.join('\0') });
      await this.save();
    }
    // A file locked by Unity or another program is skipped rather than failing the checkpoint.
    await this.git(['add', '-A', '--ignore-errors']).catch(error => { if (!/unable to|could not|failed to/i.test(error.message)) throw error; });
    const tree = (await this.git(['write-tree'])).trim();
    if (this.latest && this.latestTree === tree) return this.latest;
    if (this.latest && !this.latestTree) {
      const known = (await this.git(['rev-parse', `${this.latest}^{tree}`]).catch(() => '')).trim();
      if (known === tree) { this.latestTree = tree; return this.latest; }
    }
    const commit = (await this.git(['commit-tree', tree, '-m', label])).trim();
    await this.git(['update-ref', 'refs/atolye/latest', commit]);
    this.latest = commit; this.latestTree = tree; this.lastError = null;
    return commit;
  }

  async diff(from, to) { return parseNameStatus(await this.git(['diff-tree', '-r', '--no-renames', '-z', '--name-status', from, to])); }

  async setRefs(entry, names) {
    const lines = Object.entries(names).filter(([, commit]) => commit).map(([name, commit]) => `update refs/atolye/turn/${entry.id}/${name} ${commit}\n`);
    if (lines.length) await this.git(['update-ref', '--stdin'], { input: lines.join('') });
  }

  /** Puts these files back as they were in `source`; files missing there are removed. */
  async apply(source, restore, remove) {
    const safe = file => within(this.root, path.resolve(this.root, file)) && !path.isAbsolute(file);
    restore = restore.filter(safe); remove = remove.filter(safe);
    if (restore.length) await this.git(['restore', `--source=${source}`, '--worktree', '--pathspec-from-file=-', '--pathspec-file-nul'], { input: restore.join('\0') });
    for (const file of remove) {
      await rm(path.join(this.root, file), { force: true });
      // An empty folder would make Unity create a new .meta file for it.
      for (let folder = path.dirname(path.join(this.root, file)); folder.length > this.root.length && within(this.root, folder); folder = path.dirname(folder)) {
        if ((await readdir(folder).catch(() => ['?'])).length) break;
        await rmdir(folder).catch(() => {});
      }
    }
    return { restored: restore.length, deleted: remove.length };
  }

  /** Older than 14 days, or beyond a chat's latest 50 turns: forgotten. */
  async prune(now = Date.now()) {
    const kept = [], dropped = [], perSession = new Map();
    for (const entry of [...this.data.entries].sort((a, b) => b.endedAt.localeCompare(a.endedAt))) {
      const count = (perSession.get(entry.sessionId) || 0) + 1;
      perSession.set(entry.sessionId, count);
      (count <= KEEP_TURNS && now - Date.parse(entry.endedAt) <= KEEP_DAYS * DAY ? kept : dropped).push(entry);
    }
    if (dropped.length) {
      const refs = dropped.flatMap(entry => ['before', 'after', 'safety', 'result'].map(name => `delete refs/atolye/turn/${entry.id}/${name}\n`));
      await this.git(['update-ref', '--stdin'], { input: refs.join('') }).catch(() => {});
      this.data.entries = kept.reverse();
      // Single-file marks of a chat with no kept turns go too, with the refs that kept their files.
      const review = this.data.review || {};
      const stale = Object.keys(review).filter(id => !kept.some(entry => entry.sessionId === id));
      const freed = stale.flatMap(id => Object.values(review[id]).map(mark => mark.safety).filter(Boolean));
      for (const id of stale) delete review[id];
      const used = new Set(Object.values(review).flatMap(marks => Object.values(marks).map(mark => mark.safety)));
      const unused = [...new Set(freed)].filter(commit => !used.has(commit)).map(commit => `delete refs/atolye/file/${commit}\n`);
      if (unused.length) await this.git(['update-ref', '--stdin'], { input: unused.join('') }).catch(() => {});
      await this.save();
    }
    // Weekly: repacking hundreds of megabytes of art is too heavy to do every day.
    if (now - (this.data.lastGc || 0) > 7 * DAY) {
      this.data.lastGc = now;
      await this.git(['gc', '--prune=now', '--quiet']).catch(() => {});
      await this.save();
    }
    return dropped.length;
  }
}

export class Snapshots extends EventEmitter {
  /** `projects` lists the Workshop's project cards as `{ id, path, title }`. */
  constructor({ stateDir, projects, repo, git = 'git', home = os.homedir() }) {
    super();
    Object.assign(this, { stateDir, listProjects: projects, repo, gitBinary: git, home });
    this.stores = new Map();
    this.open = new Map();
    this.seen = new Set();
  }

  async projectFor(cwd) {
    if (!cwd) return null;
    const target = path.resolve(cwd).toLowerCase();
    const list = (await this.listProjects()).filter(item => item?.id && item.path).map(item => ({ ...item, path: path.resolve(item.path) }));
    const match = list.filter(item => target === item.path.toLowerCase() || target.startsWith(item.path.toLowerCase() + path.sep)).sort((a, b) => b.path.length - a.path.length)[0];
    if (!match) return null;
    // A home folder, a drive or the Workshop itself is too broad to snapshot.
    const root = match.path.toLowerCase();
    if (root === path.resolve(this.home).toLowerCase() || root === path.parse(root).root || (this.repo && root === path.resolve(this.repo).toLowerCase())) return null;
    return match;
  }

  store(project) {
    if (!/^[\w-]+$/.test(project.id)) return null;
    let store = this.stores.get(project.id);
    if (!store || store.root !== project.path) {
      store = new ProjectCheckpoints({ id: project.id, root: project.path, gitDir: path.join(this.stateDir, 'snap', project.id), git: this.gitBinary });
      this.stores.set(project.id, store);
    }
    return store;
  }

  async storeFor(session) {
    const project = await this.projectFor(session.cwd);
    return project ? { project, store: this.store(project) } : {};
  }

  report(store, error) { if (store) store.lastError = error.message; this.emit('error', error); }

  /** A chat opened in a project: record a starting point once, so its first turn has a "before". */
  async sessionSeen(session) {
    if (!session?.id || session.agent === 'shell' || session.open === false || this.seen.has(session.id)) return;
    this.seen.add(session.id);
    const { store } = await this.storeFor(session);
    if (!store || store.latest || store.base) return;
    // The very first checkpoint of a big project can take a minute; it is still the
    // right "before" for a turn that starts meanwhile.
    store.base = store.run(() => store.capture('base')).catch(error => { this.report(store, error); return null; });
    await store.base;
    store.base = null;
  }

  async turnStarted(session) {
    if (this.open.has(session.id)) return;
    const { project, store } = await this.storeFor(session);
    if (!store) return;
    const turn = { projectId: project.id, startedAt: new Date().toISOString(), overlap: new Set() };
    for (const [id, other] of this.open) if (other.projectId === project.id) { other.overlap.add(session.id); turn.overlap.add(id); }
    this.open.set(session.id, turn);
    const base = store.base;
    turn.before = store.run(async () => {
      const commit = (base && await base) || await store.capture('before');
      // Kept by a ref so a garbage collection cannot remove it while the turn runs.
      await store.git(['update-ref', `refs/atolye/open/${session.id}`, commit]);
      return commit;
    }).catch(error => { this.report(store, error); return null; });
    await turn.before;
  }

  async turnEnded(session) {
    const turn = this.open.get(session.id);
    const { project, store } = await this.storeFor(session);
    if (!store || (turn && turn.projectId !== project.id)) { this.open.delete(session.id); return null; }
    const before = turn ? await turn.before : null;
    this.open.delete(session.id);
    try {
      return await store.run(async () => {
        const start = before || store.latest;
        if (!start) { await store.capture('after'); return null; }
        const after = await store.capture('after');
        await store.git(['update-ref', '-d', `refs/atolye/open/${session.id}`]).catch(() => {});
        const files = await store.diff(start, after);
        if (!files.length) return null;
        const entry = {
          id: randomBytes(6).toString('hex'), sessionId: session.id, sessionName: session.name || '', agent: session.agent || '',
          startedAt: turn?.startedAt || new Date().toISOString(), endedAt: new Date().toISOString(),
          before: start, after, files, approximate: !before, overlap: turn ? [...turn.overlap] : [], undone: null,
        };
        await store.setRefs(entry, { before: start, after });
        store.data.entries.push(entry);
        await store.save();
        await store.prune();
        this.emit('changed', { sessionId: session.id, projectId: project.id });
        return entry;
      });
    } catch (error) { this.report(store, error); return null; }
  }

  /** Names of other chats still working in this chat's project: files may change under an undo. */
  async workingIn(session, all) {
    const project = await this.projectFor(session.cwd);
    if (!project) return [];
    const root = project.path.toLowerCase();
    return all.filter(item => item.activity === 'working' && item.cwd && (path.resolve(item.cwd).toLowerCase() + path.sep).startsWith(root + path.sep)).map(item => item.name || item.id);
  }

  publicEntry(entry) {
    const count = status => entry.files.filter(file => file.status === status).length;
    return {
      id: entry.id, startedAt: entry.startedAt, endedAt: entry.endedAt, approximate: entry.approximate, overlap: entry.overlap.length > 0,
      counts: { added: count('A'), modified: entry.files.length - count('A') - count('D'), deleted: count('D') },
      files: entry.files.slice(0, 200), total: entry.files.length,
      undone: entry.undone ? { at: entry.undone.at, skipped: entry.undone.skipped } : null,
    };
  }

  /** Which chat last wrote each file of a project, from the kept turns (undone turns left out): path → { chat, name, agent, at }. */
  async authors(projectId) {
    const project = (await this.listProjects()).find(item => item?.id === projectId && item.path);
    const store = project && this.store({ ...project, path: path.resolve(project.path) });
    const map = new Map();
    if (!store) return map;
    await store.run(() => store.init()).catch(() => {});
    for (const entry of store.data?.entries || []) {
      if (entry.undone) continue;
      for (const file of entry.files) if (file.status !== 'D') map.set(file.path, { chat: entry.sessionId, name: entry.sessionName, agent: entry.agent, at: entry.endedAt });
    }
    return map;
  }

  /** This chat's recorded turns, newest first. */
  async list(session) {
    const { project, store } = await this.storeFor(session);
    if (!store) return { project: null, entries: [] };
    await store.run(() => store.init()).catch(() => {});
    const entries = (store.data?.entries || []).filter(entry => entry.sessionId === session.id).reverse().map(entry => this.publicEntry(entry));
    return { project: { id: project.id, title: project.title || path.basename(project.path) }, entries, error: store.lastError };
  }

  async entry(session, entryId) {
    const { project, store } = await this.storeFor(session);
    if (!store) throw failure(say('This chat is not in a Workshop project.', 'Bu sohbet bir Stüdyo projesinde değil.'));
    await store.init();
    const entry = store.data.entries.find(item => item.id === entryId && item.sessionId === session.id);
    if (!entry) throw failure(say('That checkpoint is no longer kept.', 'Bu kontrol noktası artık saklanmıyor.'), 404);
    return { project, store, entry };
  }

  /**
   * Puts the turn's files back as they were before it. Files changed again since the turn
   * (by you or another chat) are left alone and listed. The state before the undo is kept
   * so the undo itself can be reversed.
   */
  async undo(session, entryId, { dryRun = false } = {}) {
    const { project, store, entry } = await this.entry(session, entryId);
    if (entry.undone) throw failure(say('This turn was already undone.', 'Bu tur zaten geri alındı.'));
    return store.run(async () => {
      const safety = await store.capture('before undo');
      const since = new Set((await store.diff(entry.after, safety)).map(file => file.path));
      const skipped = entry.files.filter(file => since.has(file.path)).map(file => file.path);
      const files = entry.files.filter(file => !since.has(file.path));
      if (dryRun) return { files: files.length, skipped };
      const result = await store.apply(entry.before, files.filter(file => file.status !== 'A').map(file => file.path), files.filter(file => file.status === 'A').map(file => file.path));
      const after = await store.capture('after undo');
      entry.undone = { at: new Date().toISOString(), safety, result: after, skipped };
      await store.setRefs(entry, { safety, result: after });
      await store.save();
      this.emit('changed', { sessionId: session.id, projectId: project.id });
      return { ...result, skipped };
    });
  }

  /** Reverses an undo: the turn's files return to how the agent left them. */
  async redo(session, entryId) {
    const { project, store, entry } = await this.entry(session, entryId);
    if (!entry.undone) throw failure(say('This turn is not undone.', 'Bu tur geri alınmamış.'));
    return store.run(async () => {
      const current = await store.capture('before redo');
      const since = new Set((await store.diff(entry.undone.result, current)).map(file => file.path));
      const files = entry.files.filter(file => !entry.undone.skipped.includes(file.path));
      const skipped = files.filter(file => since.has(file.path)).map(file => file.path);
      const apply = files.filter(file => !since.has(file.path));
      const result = await store.apply(entry.undone.safety, apply.filter(file => file.status !== 'D').map(file => file.path), apply.filter(file => file.status === 'D').map(file => file.path));
      await store.capture('after redo');
      entry.undone = null;
      await store.save();
      this.emit('changed', { sessionId: session.id, projectId: project.id });
      return { ...result, skipped };
    });
  }

  /**
   * The files a chat (or one of its turns) changed. Each file runs from just before the
   * first turn that touched it (`base`) to just after the last one (`head`).
   */
  async changeSet(session, turn = 'all') {
    const { project, store } = await this.storeFor(session);
    if (!store) throw notInProject();
    await store.run(() => store.init());
    const own = store.data.entries.filter(entry => entry.sessionId === session.id);
    let entries = own.filter(entry => !entry.undone), undone = false;
    if (turn !== 'all') {
      const entry = own.find(item => item.id === turn);
      if (!entry) throw failure(say('That checkpoint is no longer kept.', 'Bu kontrol noktası artık saklanmıyor.'), 404);
      entries = [entry]; undone = !!entry.undone;
    }
    const heads = new Map(spans(own.filter(entry => !entry.undone)).map(file => [file.path, file.head]));
    return { project, store, files: spans(entries), undone, heads };
  }

  /** Added and deleted line counts; files that ended up as they started are left out. */
  async numstat(store, files, only) {
    const groups = new Map(), stats = new Map();
    for (const file of files) { const key = `${file.base} ${file.head}`; groups.set(key, [...(groups.get(key) || []), file]); }
    for (const key of groups.keys()) {
      const [base, head] = key.split(' ');
      for (const part of splitZ(await store.git(['diff-tree', '-r', '-z', '--no-renames', '--numstat', base, head, ...(only ? ['--', only] : [])]))) {
        const [added, deleted, ...rest] = part.split('\t');
        stats.set(`${key} ${rest.join('\t')}`, { added: added === '-' ? 0 : Number(added), deleted: deleted === '-' ? 0 : Number(deleted), binary: added === '-' });
      }
    }
    const result = new Map();
    for (const file of files) { const stat = stats.get(`${file.base} ${file.head} ${file.path}`); if (stat) result.set(file.path, stat); }
    return result;
  }

  async changes(session, turn = 'all') {
    const { project, store, files, undone, heads } = await this.changeSet(session, turn);
    const stats = await store.run(() => this.numstat(store, files));
    const marks = store.data.review?.[session.id] || {};
    const list = files.filter(file => stats.has(file.path)).map(file => {
      const mark = marks[file.path];
      return { path: file.path, status: file.status, ...stats.get(file.path), image: !!isImage(file.path), review: mark && mark.head === heads.get(file.path) ? mark.state : null };
    }).sort((a, b) => a.path.localeCompare(b.path));
    const turns = store.data.entries.filter(entry => entry.sessionId === session.id).reverse().map(entry => ({ id: entry.id, endedAt: entry.endedAt, total: entry.files.length, undone: !!entry.undone }));
    return { project: { id: project.id, title: project.title || path.basename(project.path) }, turn, undone, files: list, turns };
  }

  async changedFile(session, turn, file) {
    const set = await this.changeSet(session, turn);
    const item = set.files.find(value => value.path === file);
    if (!item) throw failure(say('This file is not among the chat\'s changes.', 'Bu dosya sohbetin değişiklikleri arasında değil.'), 404);
    return { ...set, item };
  }

  /** One file's unified diff, capped at 300 KB; binary files report their sizes only. */
  async fileDiff(session, turn, file) {
    const { store, item } = await this.changedFile(session, turn, file);
    return store.run(async () => {
      const size = async (commit, exists) => exists ? Number((await store.git(['cat-file', '-s', `${commit}:${file}`])).trim()) : null;
      const result = { path: file, status: item.status, image: !!isImage(file), size: { before: await size(item.base, item.baseExists), after: await size(item.head, item.headExists) }, binary: false, patch: '', truncated: false };
      const stat = (await this.numstat(store, [item], file)).get(file);
      if (!stat || stat.binary) return { ...result, binary: !!stat?.binary };
      const { stdout, truncated } = await store.git(['diff', '--no-color', '--no-renames', '--no-ext-diff', '-U3', item.base, item.head, '--', file], { maxBytes: MAX_DIFF_BYTES });
      // Hunks only: the "diff --git", "index", "---" and "+++" header lines say nothing new here.
      const start = stdout.startsWith('@@') ? 0 : stdout.indexOf('\n@@') + 1;
      return { ...result, patch: start > 0 || stdout.startsWith('@@') ? stdout.slice(start) : '', truncated };
    });
  }

  /** An image as it was before the chat touched it, or after its last turn. */
  async blob(session, turn, file, side) {
    const { store, item } = await this.changedFile(session, turn, file);
    const type = isImage(file);
    if (!type) throw failure(say('Only images can be previewed.', 'Yalnızca görseller önizlenebilir.'));
    const [commit, exists] = side === 'before' ? [item.base, item.baseExists] : [item.head, item.headExists];
    if (!exists) throw failure(say('The file did not exist then.', 'Dosya o sırada yoktu.'), 404);
    const object = `${commit}:${file}`;
    return store.run(async () => {
      if (Number((await store.git(['cat-file', '-s', object])).trim()) > MAX_PREVIEW_BYTES) throw failure(say('The image is too large to preview.', 'Görsel önizleme için çok büyük.'));
      return { type, buffer: await store.git(['cat-file', 'blob', object], { raw: true }) };
    });
  }

  /** Refs keep the state saved before a single-file undo until its mark is gone. */
  async keepFileRefs(store, add = [], remove = []) {
    const used = new Set(Object.values(store.data.review || {}).flatMap(marks => Object.values(marks).map(mark => mark.safety).filter(Boolean)));
    const lines = [...add.map(commit => `update refs/atolye/file/${commit} ${commit}\n`), ...remove.filter(commit => !used.has(commit)).map(commit => `delete refs/atolye/file/${commit}\n`)];
    if (lines.length) await store.git(['update-ref', '--stdin'], { input: lines.join('') }).catch(() => {});
  }

  /**
   * Puts single files back as they were before the chat (or turn) touched them. A file
   * changed since by you or another chat is only reported unless `force` is set.
   */
  async revertFiles(session, turn, paths, { force = false } = {}) {
    const { project, store, files, undone, heads } = await this.changeSet(session, turn);
    if (undone) throw failure(say('This turn was already undone.', 'Bu tur zaten geri alındı.'));
    const chosen = pickPaths(paths).map(file => files.find(item => item.path === file)).filter(Boolean);
    if (!chosen.length) throw failure(say('Choose a changed file.', 'Değişen bir dosya seçin.'));
    return store.run(async () => {
      const safety = await store.capture('before file undo');
      const conflicts = [];
      for (const head of new Set(chosen.map(file => file.head))) {
        const since = new Set((await store.diff(head, safety)).map(file => file.path));
        conflicts.push(...chosen.filter(file => file.head === head && since.has(file.path)).map(file => file.path));
      }
      if (conflicts.length && !force) return { restored: 0, deleted: 0, conflicts };
      const existed = new Set(splitZ(await store.git(['ls-tree', '-r', '-z', '--name-only', safety, '--', ...chosen.map(file => file.path)])));
      let restored = 0, deleted = 0;
      for (const base of new Set(chosen.map(file => file.base))) {
        const group = chosen.filter(file => file.base === base);
        const result = await store.apply(base, group.filter(file => file.baseExists).map(file => file.path), group.filter(file => !file.baseExists).map(file => file.path));
        restored += result.restored; deleted += result.deleted;
      }
      await store.capture('after file undo');
      const marks = ((store.data.review ||= {})[session.id] ||= {});
      const replaced = chosen.map(file => marks[file.path]?.safety).filter(Boolean);
      for (const file of chosen) marks[file.path] = { state: 'reverted', head: heads.get(file.path) || file.head, safety, existed: existed.has(file.path), at: new Date().toISOString() };
      await this.keepFileRefs(store, [safety], replaced);
      await store.save();
      this.emit('changed', { sessionId: session.id, projectId: project.id });
      return { restored, deleted, conflicts };
    });
  }

  /** Reverses a single-file undo: the file returns to how it was just before it. */
  async restoreFiles(session, paths) {
    const { project, store } = await this.storeFor(session);
    if (!store) throw notInProject();
    return store.run(async () => {
      await store.init();
      const marks = store.data.review?.[session.id] || {};
      const chosen = pickPaths(paths).filter(file => marks[file]?.state === 'reverted' && marks[file].safety);
      if (!chosen.length) throw failure(say('Nothing to bring back.', 'Geri getirilecek bir şey yok.'));
      const safeties = [...new Set(chosen.map(file => marks[file].safety))];
      let restored = 0, deleted = 0;
      for (const safety of safeties) {
        const group = chosen.filter(file => marks[file].safety === safety);
        const result = await store.apply(safety, group.filter(file => marks[file].existed), group.filter(file => !marks[file].existed));
        restored += result.restored; deleted += result.deleted;
      }
      for (const file of chosen) delete marks[file];
      await store.capture('after file redo');
      await this.keepFileRefs(store, [], safeties);
      await store.save();
      this.emit('changed', { sessionId: session.id, projectId: project.id });
      return { restored, deleted };
    });
  }

  /** "Reviewed" marks only change the list, never the files. */
  async acceptFiles(session, paths, accepted = true) {
    const { project, store, files, heads } = await this.changeSet(session, 'all');
    return store.run(async () => {
      const marks = ((store.data.review ||= {})[session.id] ||= {});
      const chosen = pickPaths(paths).filter(file => files.some(item => item.path === file));
      for (const file of chosen) {
        if (accepted && marks[file]?.state !== 'reverted') marks[file] = { state: 'accepted', head: heads.get(file), at: new Date().toISOString() };
        else if (!accepted && marks[file]?.state === 'accepted') delete marks[file];
      }
      await store.save();
      this.emit('changed', { sessionId: session.id, projectId: project.id });
      return { accepted: accepted ? chosen.length : 0 };
    });
  }
}
