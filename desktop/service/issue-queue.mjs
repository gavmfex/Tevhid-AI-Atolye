import { EventEmitter } from 'node:events';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { stat } from 'node:fs/promises';
import { readJson, saveJson, say } from './util.mjs';

// The to-do queue (Sıra): issues the user ticked run one after another while nobody is at the computer.
// Each one gets a new chat with a new agent (the issue's assignee, permissions not asked), the next starts
// when the previous turn ends. A turn that stops, fails, asks the user something or runs past the time
// limit is marked stuck on its issue and the queue goes on. What each issue's agent changed is saved as a
// commit of its own (only the files that changed during its turn), so one result can be undone alone.
// Nothing here is approved: every issue ends waiting for the user (in review) or stuck.
// The queue is kept in the state folder; after a restart a half-run issue is marked stuck and the queue
// waits for the user to start it again.

const LIMIT_MINUTES = [30, 60, 90, 120, 180];
const DEFAULT_LIMIT = 90;
// Never committed by the queue, whatever the agent wrote.
const SECRET = /(^|\/)\.env(\.(?!example$)[^/]*)?$/i;

/** git in `folder`; `input` goes to stdin. Resolves stdout, rejects with git's own message. */
export function git(folder, args, { input, timeout = 60000 } = {}) {
  return new Promise((resolve, reject) => {
    const env = { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0' };
    for (const key of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE']) delete env[key];
    const child = spawn('git', ['-c', 'core.quotepath=false', '-C', folder, ...args], { env, windowsHide: true });
    let stdout = '', stderr = '';
    const timer = setTimeout(() => child.kill(), timeout);
    child.stdout.on('data', data => { stdout += data; });
    child.stderr.on('data', data => { stderr = (stderr + data).slice(-4000); });
    child.on('error', error => { clearTimeout(timer); reject(error); });
    child.on('close', code => { clearTimeout(timer); if (code === 0) resolve(stdout); else reject(new Error(stderr.trim() || `git ${args[0]} (${code})`)); });
    child.stdin.end(input ?? '');
  });
}

/** Every changed or untracked file of the repository with a hash of its content ('-' = gone). */
async function dirtyFiles(top) {
  const parts = (await git(top, ['status', '--porcelain=v1', '-z', '--untracked-files=all'])).split('\0');
  const paths = [];
  for (let index = 0; index < parts.length; index++) {
    const entry = parts[index];
    if (!entry) continue;
    paths.push(entry.slice(3));
    // A staged rename or copy is followed by its old path.
    if (/^[RC]/.test(entry)) paths.push(parts[++index]);
  }
  const files = new Map();
  const present = [];
  for (const file of new Set(paths)) {
    const info = await stat(path.join(top, file)).catch(() => null);
    if (info?.isFile()) present.push(file); else files.set(file, info ? 'dir' : '-');
  }
  if (present.length) {
    const hashes = (await git(top, ['hash-object', '--stdin-paths'], { input: present.join('\n') + '\n' })).trim().split('\n');
    present.forEach((file, index) => files.set(file, hashes[index]));
  }
  return files;
}

/** The repository `folder` belongs to and how its files stand now; null outside Git. */
export async function gitBaseline(folder) {
  const top = await git(folder, ['rev-parse', '--show-toplevel'], { timeout: 10000 }).then(value => value.trim(), () => null);
  if (!top) return null;
  // A folder the surrounding repository ignores is not its work (a scratch copy, a cache).
  if (path.resolve(top).toLowerCase() !== path.resolve(folder).toLowerCase() && await git(top, ['check-ignore', '-q', path.resolve(folder)]).then(() => true, () => false)) return null;
  return { top: path.resolve(top), files: await dirtyFiles(top) };
}

/** Commits the files that changed since `baseline`, and only those: { hash, files } / { files: 0 } / null outside Git. */
export async function commitSince(baseline, message) {
  if (!baseline) return null;
  const { top } = baseline;
  const after = await dirtyFiles(top);
  const changed = [...after.keys()].filter(file => after.get(file) !== baseline.files.get(file) && after.get(file) !== 'dir' && !SECRET.test(file));
  if (!changed.length) return { files: 0 };
  const list = changed.join('\0') + '\0';
  await git(top, ['add', '-A', '--pathspec-from-file=-', '--pathspec-file-nul'], { input: list });
  try {
    await git(top, ['commit', '-q', '-m', message, '--pathspec-from-file=-', '--pathspec-file-nul'], { input: list });
  } catch (error) {
    // The files go back to how they were (changed, not staged), so a failed commit leaves nothing half-done.
    await git(top, ['reset', '-q', '--pathspec-from-file=-', '--pathspec-file-nul'], { input: list }).catch(() => {});
    throw error;
  }
  const hash = (await git(top, ['rev-parse', '--short', 'HEAD'])).trim();
  return { hash, files: changed.length };
}

export class IssueQueue extends EventEmitter {
  /**
   * issues: the Issues list. begin(issue) → { chatId, baseline, go } opens the chat (go sends the issue to it);
   * interrupt(chatId) stops a turn; finish(issue, chatId, baseline, stuck) → { error?, commit? } saves the work.
   */
  constructor({ stateDir, issues, begin, interrupt, finish, now = () => new Date() }) {
    super();
    Object.assign(this, { issues, begin, interrupt, finish, now, file: path.join(stateDir, 'issue-queue.json'), baselines: new Map(), timer: null, busy: false });
    this.data = { running: false, limitMinutes: DEFAULT_LIMIT, items: [], startedAt: null, endedAt: null };
  }
  async init() {
    const saved = await readJson(this.file, null);
    if (saved && Array.isArray(saved.items)) this.data = { ...this.data, ...saved };
    // The Workshop closed while an issue was running: its chat is gone, so it is stuck and the queue waits.
    for (const item of this.data.items) if (['working', 'checking'].includes(item.state)) this.mark(item, 'stuck', say('The Workshop closed while this was running.', 'Bu iş çalışırken Atölye kapandı.'));
    if (this.data.running) { this.data.running = false; this.data.endedAt = this.now().toISOString(); }
    await this.save();
    return this;
  }
  close() { clearTimeout(this.timer); this.timer = null; }
  list() { return { ...this.data, limits: LIMIT_MINUTES }; }
  save() { return saveJson(this.file, this.data).catch(() => {}); }
  changed() { void this.save(); this.emit('changed', this.list()); }
  current() { return this.data.items.find(item => ['working', 'checking'].includes(item.state)) || null; }
  /** Starts the queue with these issues in this order; while it runs, new ones join at the end. */
  start(ids, { limitMinutes } = {}) {
    const list = [...new Set((Array.isArray(ids) ? ids : []).map(String))].filter(id => this.issues.live(id));
    if (!list.length) throw Object.assign(new Error(say('Choose issues first.', 'Önce iş seçin.')), { status: 400 });
    if (LIMIT_MINUTES.includes(Number(limitMinutes))) this.data.limitMinutes = Number(limitMinutes);
    if (this.data.running) {
      const waiting = new Set(this.data.items.filter(item => ['waiting', 'working', 'checking'].includes(item.state)).map(item => item.issueId));
      this.data.items.push(...list.filter(id => !waiting.has(id)).map(issueId => ({ issueId, state: 'waiting' })));
    } else {
      // A new run: the results of the last one give way to it.
      Object.assign(this.data, { running: true, items: list.map(issueId => ({ issueId, state: 'waiting' })), startedAt: this.now().toISOString(), endedAt: null });
    }
    this.changed();
    void this.next();
    return this.list();
  }
  /** Nothing new starts; the issue running now goes on to its end. */
  stop() {
    if (!this.data.running) return this.list();
    this.data.running = false;
    for (const item of this.data.items) if (item.state === 'waiting') item.state = 'skipped';
    if (!this.current()) this.data.endedAt = this.now().toISOString();
    this.changed();
    return this.list();
  }
  /** The finished queue's results leave the screen. */
  clear() {
    if (this.data.running || this.current()) throw Object.assign(new Error(say('The queue is still running.', 'Sıra hâlâ çalışıyor.')), { status: 409 });
    Object.assign(this.data, { items: [], startedAt: null, endedAt: null });
    this.changed();
    return this.list();
  }
  mark(item, state, reason = '') {
    Object.assign(item, { state, endedAt: this.now().toISOString() });
    if (reason) item.reason = reason;
    if (state === 'stuck') this.issues.stuck(item.issueId, reason);
  }
  async next() {
    if (this.busy) return;
    this.busy = true;
    try {
      while (this.data.running && !this.current()) {
        const item = this.data.items.find(entry => entry.state === 'waiting');
        if (!item) { Object.assign(this.data, { running: false, endedAt: this.now().toISOString() }); this.emit('finished', this.list()); break; }
        const issue = this.issues.live(item.issueId);
        if (!issue || ['done', 'canceled'].includes(issue.status)) { this.mark(item, 'skipped', say('Already done or deleted.', 'Zaten bitmiş ya da silinmiş.')); continue; }
        Object.assign(item, { state: 'working', startedAt: this.now().toISOString() });
        delete item.reason;
        try {
          const { chatId, baseline, go } = await this.begin(issue);
          item.chatId = chatId;
          this.baselines.set(chatId, baseline);
          this.arm(item);
          this.changed();
          await go();
        } catch (error) {
          clearTimeout(this.timer);
          this.mark(item, 'stuck', say(`Could not start: ${error.message}`, `Başlatılamadı: ${error.message}`));
        }
        this.changed();
      }
    } finally {
      this.busy = false;
      this.changed();
    }
  }
  arm(item) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.settle(item, { reason: say(`The ${this.data.limitMinutes} minute limit ran out.`, `${this.data.limitMinutes} dakikalık süre doldu.`), halt: true }), this.data.limitMinutes * 60000);
    this.timer.unref?.();
  }
  /** A chat's turn started or ended (sessions 'turn'). */
  turn(sessionId, kind) {
    const item = this.current();
    if (!item || item.state !== 'working' || item.chatId !== sessionId) return;
    if (kind === 'turn-completed') void this.settle(item, null);
    if (kind === 'turn-interrupted') void this.settle(item, { reason: say('The agent stopped before finishing.', 'Ajan işi bitirmeden durdu.') });
  }
  /** The chat asks for the user (a question, a plan or an approval): nobody is there to answer. */
  attention(sessionId, text) {
    const item = this.current();
    if (!item || item.state !== 'working' || item.chatId !== sessionId) return;
    void this.settle(item, { reason: say(`The agent waited for you: ${text}`, `Ajan sizi bekledi: ${text}`), halt: true });
  }
  /** The issue's turn is over: its work is committed, the issue is left in review or stuck, the next one starts. */
  async settle(item, problem) {
    if (item.state !== 'working') return;
    clearTimeout(this.timer);
    item.state = 'checking';
    this.changed();
    if (problem?.halt) await this.interrupt(item.chatId).catch(() => {});
    const issue = this.issues.live(item.issueId);
    let reason = problem?.reason || '';
    if (issue) {
      const result = await this.finish(issue, item.chatId, this.baselines.get(item.chatId), !!reason).catch(error => ({ error: error.message }));
      if (result?.error && !reason) reason = result.error;
      if (result?.commit) item.commit = result.commit;
      if (result?.commitError) item.commitError = result.commitError;
    }
    this.baselines.delete(item.chatId);
    this.mark(item, reason ? 'stuck' : 'review', reason);
    if (!this.data.running && !this.data.items.some(entry => entry.state === 'waiting')) this.data.endedAt = this.now().toISOString();
    this.changed();
    void this.next();
  }
}
