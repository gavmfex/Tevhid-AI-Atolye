import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';
import { copyFile, mkdir, readFile, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import pty from 'node-pty';
import headless from '@xterm/headless';
import { TerminalSnapshotAddon } from './terminal-snapshot.mjs';
import { terminalCommand, childEnvironment } from './agents.mjs';
import { readJson, readJsonStrict, saveJson, say } from './util.mjs';
import { claudeTranscript, codexTranscript, tailNativeFile } from './native-events.mjs';
import { codexLastAnswer } from './codex-history.mjs';
import { findCodexChat, codexThreadName } from './codex-history.mjs';
import { chatTitle, restoredTitle, promptTitle, cleanTitle, automaticName, titleRequest } from './titles.mjs';
import { defaultWorkerEffort, workerEfforts } from './effort.mjs';
import { applyHelper, helperModel, stopHelpers } from './helpers.mjs';
import { isCustomFlag, isCustomStatus } from './chat-labels.mjs';
import { isRestartPrompt } from './restart-chats.mjs';

const { Terminal } = headless;
const TRASH_DAYS = 7;
const REVIEW_MARKS = ['yellow', 'green', 'cyan', 'red', 'blocked', 'dropped'];
const isReviewMark = value => REVIEW_MARKS.includes(value) || isCustomStatus(value);
const isFlagMark = value => ['blue', 'reference'].includes(value) || isCustomFlag(value);
const publicSession = session => {
  const { id, name, agent, cwd, bypass, effort, status, createdAt, lastOutputAt, lastInputAt, exitCode, nativeId, attention, activity, unread, completionVersion, lastCompletedId, cols, rows, open, pinned, mark, tabOrder, tabColor, updatedAt, preview, hasConversation, restoreError, autoName, titleSource, view, model, guiEffort, permissionMode, addDirs, role, roleName, netId, parentId, netHidden, netOptOut, firstPrompt, result, helpers, backgroundTasks, runModel, queued, changes, spend, report, forkOf, archived, titleChecks, titleCheckedAt, conductor, openedBy, beyinLink, mcpAllow, workType, stopInfo, doing } = session;
  return { id, name, agent, cwd, bypass, effort, status, createdAt, lastOutputAt, lastInputAt, exitCode, nativeId, attention, activity, unread, completionVersion, lastCompletedId, cols, rows, open, pinned, mark: mark || null, tags: session.tags || [], labels: session.labels || [], tabOrder, tabColor, updatedAt, preview, hasConversation, restoreError, autoName, titleSource, view: view || 'terminal', model, guiEffort, permissionMode, addDirs, role, roleName, netId: netId || null, parentId: parentId || null, netHidden: !!netHidden, netOptOut: !!netOptOut, firstPrompt: firstPrompt || '', result: result || null, helpers: helpers || [], backgroundTasks: backgroundTasks || 0, runModel: runModel || null, queued: queued || null, changes: Number.isInteger(changes) ? changes : null, spend: spend || null, report: report || null, forkOf: forkOf || null, archived: !!archived, titleChecks: titleChecks || 0, titleCheckedAt: titleCheckedAt || 0, conductor: !!conductor, openedBy: openedBy || null, ...(typeof beyinLink === 'boolean' ? { beyinLink } : {}), ...(mcpAllow !== undefined ? { mcpAllow } : {}), ...(workType ? { workType } : {}), stopInfo: stopInfo || null, doing: doing || '' };
};

/** The permission mode that asks nothing, per visual-chat agent. */
export const FULL_ACCESS = { claude: 'bypassPermissions', codex: 'full-access' };
/** A visual chat's bypass flag follows its permission mode (older chats saved full-access with bypass off). */
export function syncBypass(session) {
  if (session.view !== 'gui' || !FULL_ACCESS[session.agent] || !session.permissionMode) return false;
  const bypass = session.permissionMode === FULL_ACCESS[session.agent];
  if (session.bypass === bypass) return false;
  session.bypass = bypass;
  return true;
}

export class Sessions extends EventEmitter {
  constructor(repo, stateDir) {
    super();
    this.repo = repo;
    this.stateDir = stateDir;
    this.items = new Map();
    this.saveChain = Promise.resolve();
    this.dirty = false;
    this.closed = false;
    // Visual chats (view: 'gui') have no terminal; GuiChats runs them (set by the service).
    this.gui = null;
    // Turns a first message into a short title (ai-title.mjs); null keeps prompt-based titles.
    this.titler = null;
    this.titleRetryMs = 15000;
    // Deleted chats wait here for a week (chat-trash.json) before they are cleared for good.
    this.trash = [];
    // The trash as last written to chat-trash.json (see persist).
    this.writtenTrash = [];
    // How the lists are written (a test stops the service between two writes through it).
    this.saveFile = saveJson;
  }

  /** A saved list (sessions.json, chat-trash.json). Only a missing file is an empty list: a file that cannot be
   *  read or is not a list is copied aside first (…-bozuk-<time>.json), so the next save does not erase the only copy. */
  async loadList(name) {
    const file = path.join(this.stateDir, name);
    let value;
    try { value = await readJsonStrict(file, []); } catch (error) { value = error; }
    if (Array.isArray(value)) return value.filter(item => item && typeof item === 'object' && typeof item.id === 'string' && item.id);
    const backup = path.join(this.stateDir, `${name.replace(/\.json$/, '')}-bozuk-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
    // If even the copy fails, starting would overwrite the file: stop instead.
    await copyFile(file, backup);
    this.emit('service-error', new Error(say(`${name} could not be read; it was kept as ${path.basename(backup)} and an empty list was started.`, `${name} okunamadı; ${path.basename(backup)} olarak saklandı ve boş bir liste başlatıldı.`)));
    return [];
  }

  async init() {
    await mkdir(this.stateDir, { recursive: true });
    const saved = await this.loadList('sessions.json');
    for (const [index, metadata] of saved.entries()) {
      const item = this.make({ ...metadata, name: restoredTitle(metadata.name, index), open: metadata.open ?? metadata.agent !== 'kimi', pinned: !!metadata.pinned, updatedAt: metadata.updatedAt || metadata.lastInputAt || metadata.createdAt, hasConversation: metadata.hasConversation ?? (metadata.agent === 'codex' && !!metadata.nativeId), status: metadata.view === 'gui' ? 'running' : 'stopped', activity: 'idle', attention: !!metadata.unread });
      // A helper does not outlive the agent that started it.
      stopHelpers(item);
      item.backgroundTasks = 0;
      if (syncBypass(item)) this.dirty = true;
      this.items.set(item.id, item);
      if (item.view === 'gui' && this.isAutoNamed(item) && automaticName(item.name)) await this.recoverTitle(item);
      if (item.netId && !item.firstPrompt) await this.recoverPrompt(item);
      if (item.open) await this.hydrate(item);
    }
    const trash = await this.loadList('chat-trash.json');
    // A chat in both lists (a move cut short) stays in the chat list: nothing is lost, it can be deleted again.
    this.trash = trash.filter(item => !this.items.has(item.id));
    this.writtenTrash = trash;
    await this.purgeOld();
    this.trashTimer = setInterval(() => { this.purgeOld().catch(error => this.emit('service-error', error)); }, 3600000);
    this.trashTimer.unref();
    // A save that failed (sessions.json held open by a reader for longer than saveJson waits) is tried again on the
    // next tick: persist() leaves the list dirty. The error is reported once per run of failures, not every 3 s.
    this.timer = setInterval(() => {
      if (!this.dirty) return;
      this.persist().then(() => { this.saveFailing = false; }, error => { if (!this.saveFailing) this.emit('service-error', error); this.saveFailing = true; });
    }, 3000);
    this.timer.unref();
    return this;
  }

  make(metadata) {
    const tags = [...new Set([...(Array.isArray(metadata.tags) ? metadata.tags : []), ...(isFlagMark(metadata.mark) ? [metadata.mark] : [])])].filter(isFlagMark);
    const mark = isReviewMark(metadata.mark) ? metadata.mark : null;
    const labels = Array.isArray(metadata.labels) ? metadata.labels.filter(id => typeof id === 'string') : [];
    return { activity: 'idle', unread: false, completionVersion: 0, tabOrder: this.items.size, tabColor: null, ...metadata, mark, tags, labels, effort: ['codex', 'claude'].includes(metadata.agent) ? metadata.effort || defaultWorkerEffort : undefined, terminal: null, serializer: null, process: null, sequence: 0, pendingOutput: '', outputTimer: null };
  }

  async hydrate(session) {
    if (session.hydrating) return session.hydrating;
    if (session.terminal || session.view === 'gui') return;
    session.hydrating = (async () => {
      const terminal = new Terminal({ cols: session.cols || 90, rows: session.rows || 32, scrollback: 3000, allowProposedApi: true });
      const serializer = new TerminalSnapshotAddon();
      terminal.loadAddon(serializer);
      session.terminal = terminal; session.serializer = serializer;
      const screen = await readJson(path.join(this.stateDir, `screen-${session.id}.json`), null);
      if (screen?.data) await new Promise(resolve => terminal.write(screen.data, resolve));
    })();
    try { await session.hydrating; } finally { session.hydrating = null; }
  }

  list() { return [...this.items.values()].map(publicSession).sort((a, b) => Number(b.pinned) - Number(a.pinned) || a.tabOrder - b.tabOrder); }
  active() { return this.list().filter(item => item.open); }
  async restore() {
    // Open windows immediately; restore their terminals in the background.
    for (const session of this.items.values()) {
      if (this.closed) return;
      if (!session.open || session.view === 'gui') continue;
      try { await this.resume(session.id); }
      catch (error) { session.restoreError = error.message; session.status = 'stopped'; this.changed(session); }
    }
  }
  get(id) {
    const session = this.items.get(id);
    if (!session) throw Object.assign(new Error(say('Chat no longer exists', "Sohbet artık mevcut değil")), { status: 404 });
    return session;
  }
  changed(session) {
    this.dirty = true;
    this.emit('session', publicSession(session));
  }

  async create(options) {
    if (this.closed) throw new Error(say('The workshop is shutting down', "Atölye kapanıyor"));
    if (this.active().length >= 80) throw new Error(say('Close a tab before opening another (80 open tab limit). Closed chats remain in History.', "Yenisini açmadan önce bir sekmeyi kapatın (en fazla 80 açık sekme). Kapatılan sohbetler Geçmiş içinde kalır."));
    const agent = String(options.agent || 'codex');
    if (options.effort && !workerEfforts.includes(options.effort)) throw new Error('Reasoning effort must be medium, high, xhigh or max.');
    const cwd = path.resolve(options.cwd || this.repo);
    if (!(await stat(cwd)).isDirectory()) throw new Error(say('Working folder must be a directory', "Çalışma klasörü bir dizin olmalıdır"));
    const now = new Date().toISOString();
    const session = this.make({
      id: randomUUID(), agent, name: chatTitle(options.name, say(`Conversation ${this.items.size + 1}`, `Sohbet ${this.items.size + 1}`)), autoName: !String(options.name || '').trim(),
      tabOrder: Math.max(-1, ...this.list().map(item => item.tabOrder)) + 1,
      cwd, bypass: options.bypass === true, createdAt: now, lastInputAt: null, lastOutputAt: null,
      effort: options.effort,
      ...(Array.isArray(options.mcpAllow) ? { mcpAllow: options.mcpAllow } : {}),
      ...(typeof options.workType === 'string' ? { workType: options.workType.slice(0, 60) } : {}),
      status: 'starting', nativeId: options.resumeId || (agent === 'claude' ? randomUUID() : null),
      open: true, pinned: false, updatedAt: now, preview: '', hasConversation: !!options.resumeId, restoreError: null,
      // The chat that opened this one (conductor.mjs), for "Beyin açtı" (or the opener's name) in the lists; beyin: false
      // when an ordinary chat opened it as its sub-chat. Records from before have no flag and were opened by Beyin.
      openedBy: typeof options.openedBy?.id === 'string' ? { id: options.openedBy.id, name: String(options.openedBy.name || '').slice(0, 200), ...(options.openedBy.beyin === false ? { beyin: false } : {}) } : null,
      attention: false, cols: Math.min(500, Math.max(20, options.cols || 90)), rows: Math.min(200, Math.max(5, options.rows || 32)),
    });
    if (options.view === 'gui' && ['claude', 'codex'].includes(agent)) {
      // A visual chat starts its CLI with the first message; there is no terminal to open.
      Object.assign(session, { view: 'gui', status: 'running', model: options.model || 'auto', guiEffort: options.guiEffort || 'auto', ...(options.role ? { role: String(options.role), roleName: String(options.roleName || '') } : {}), permissionMode: options.permissionMode || (options.bypass ? FULL_ACCESS[agent] : agent === 'codex' ? 'auto' : 'default') });
      // The mode decides; bypass only mirrors it, so a limited mode given with the full-access default stays limited.
      session.bypass = session.permissionMode === FULL_ACCESS[agent];
      this.items.set(session.id, session);
      // Open windows learn about the new chat here (terminal chats announce themselves on launch).
      this.changed(session);
      await this.persist();
      return publicSession(session);
    }
    this.items.set(session.id, session);
    await this.hydrate(session);
    try { this.launch(session, options.resumeId, await this.nativeBoundary(session, options.resumeId)); }
    catch (error) { this.items.delete(session.id); session.terminal.dispose(); throw error; }
    await this.persist();
    return publicSession(session);
  }

  async importConversation({ agent, nativeId, name, cwd, pinned = false, bypass = false, view }) {
    if (!['codex', 'claude', 'kimi'].includes(agent) || typeof nativeId !== 'string' || !nativeId.trim()) throw new Error(say('Choose an agent and its native conversation ID.', "Bir ajan ve onun yerel konuşma kimliğini seçin."));
    nativeId = nativeId.trim();
    cwd = path.resolve(cwd || this.repo);
    if (!(await stat(cwd)).isDirectory()) throw new Error(say('Working folder must be a directory', "Çalışma klasörü bir dizin olmalıdır"));
    const existing = [...this.items.values()].find(item => item.agent === agent && item.nativeId === nativeId);
    if (existing) { existing.name = chatTitle(name, existing.name); existing.pinned = pinned; this.changed(existing); await this.persist(); return publicSession(existing); }
    const now = new Date().toISOString();
    const session = this.make({ id: randomUUID(), agent, nativeId, name: chatTitle(name), cwd: path.resolve(cwd || this.repo), bypass, pinned, open: false, status: 'stopped', createdAt: now, updatedAt: now, hasConversation: true, lastInputAt: null, lastOutputAt: null, preview: '', cols: 90, rows: 32, attention: false });
    // A conversation from another app (radar → "Continue here") can open as a visual chat.
    if (view === 'gui' && ['claude', 'codex'].includes(agent)) Object.assign(session, { view: 'gui', model: 'auto', guiEffort: 'auto', permissionMode: agent === 'codex' ? 'auto' : 'default' });
    this.items.set(session.id, session); this.changed(session); await this.persist();
    return publicSession(session);
  }

  launch(session, resumeId, nativeWatch) {
    const command = terminalCommand(session.agent, { bypass: session.bypass, resumeId, nativeId: session.nativeId, effort: session.effort, repo: this.repo, records: this.gui?.records() === true });
    const env = childEnvironment(this.repo);
    if (session.agent === 'codex') env.CODEX_INTERNAL_ORIGINATOR_OVERRIDE = `atolye_chat_${session.id}`;
    const proc = pty.spawn(command.file, command.args, { name: 'xterm-256color', cwd: session.cwd, env, cols: session.cols, rows: session.rows, useConpty: true, useConptyDll: true });
    session.process = proc;
    session.deviceReplies?.dispose();
    // Inactive tabs still have a terminal: answer device queries without needing
    // a visible renderer. The UI suppresses its duplicate protocol replies.
    session.deviceReplies = session.terminal.onData(data => { if (session.process) session.process.write(data); });
    session.status = 'running';
    session.activity = 'idle';
    session.restoreError = null;
    session.exitCode = null;
    session.startedAt = Date.now();
    proc.onData(data => {
      session.lastOutputAt = new Date().toISOString();
      session.terminal.write(data);
      session.pendingOutput += data;
      // Batch bursts for xterm; never let one high-output terminal flood the UI.
      if (!session.outputTimer) session.outputTimer = setTimeout(() => this.flushOutput(session), 16);
      // BEL is also used by terminal protocols (for example OSC titles). It is
      // not evidence of an agent finishing, or of a prompt that needs attention.
      this.dirty = true;
    });
    proc.onExit(({ exitCode }) => {
      this.flushOutput(session);
      session.process = null;
      session.deviceReplies?.dispose();
      // node-pty 1.1.0 leaves its ConPTY output worker alive after a natural exit.
      // The bundled ConPTY DLL avoids the legacy AttachConsole-on-dead-PID path.
      try { proc.kill(); } catch { /* Native console already closed. */ }
      proc._agent?._conoutSocketWorker?.dispose();
      session.stopNativeWatch?.();
      session.stopNativeWatch = null;
      session.status = 'exited';
      session.activity = 'idle';
      session.exitCode = exitCode;
      stopHelpers(session);
      this.changed(session);
      this.emit('notice', { id: randomUUID(), sessionId: session.id, name: session.name, kind: 'exit', text: say(`${session.name} exited (${exitCode}).`, `${session.name} kapandı (${exitCode}).`), at: new Date().toISOString() });
      if (session.agent === 'codex' && !session.nativeId) this.read(session.id).then(({ screen }) => {
        const match = /codex resume ([a-f0-9-]{36})/i.exec(screen);
        if (match) { session.nativeId = match[1]; this.changed(session); }
      }).catch(() => {});
    });
    this.changed(session);
    // Discovery is read-only, and only accepts an unambiguous native session.
    this.beginDiscovery(session);
    if (nativeWatch) this.watchNative(session, nativeWatch.file, nativeWatch.offset);
    else if (session.agent === 'claude' && session.nativeId) claudeTranscript(session.cwd, session.nativeId).then(file => {
      if (session.process === proc) this.watchNative(session, file);
    }).catch(() => {});
  }

  beginDiscovery(session) {
    if (session.discovering || session.nativeId || session.agent !== 'codex') return;
    session.discovering = true;
    this.discoverNative(session).catch(() => {}).finally(() => { session.discovering = false; });
  }

  watchNative(session, file, offset = 0) {
    if (!session.process) return;
    session.stopNativeWatch?.();
    session.nativeFile = file;
    session.stopNativeWatch = tailNativeFile(file, session.agent, event => this.nativeEvent(session, event), offset);
  }

  nativeEvent(session, event) {
    if (event.kind === 'helper') return void this.helperEvent(session, event.event);
    if (event.kind === 'prompt') {
      if (isRestartPrompt(event.text)) return;
      if (event.text) this.emit('prompt', session);
      // The first message is what the chat was asked to do; the work net shows it as the chat's goal.
      const opening = !session.firstPrompt && !!event.text;
      if (opening) { session.firstPrompt = String(event.text).trim().slice(0, 4000); this.changed(session); }
      if (!opening) session.latestPrompt = event.text;
      const first = this.isAutoNamed(session) && !session.titleSource;
      this.autoTitle(session, promptTitle(event.text), 'prompt');
      if (first) this.summarizeTitle(session, event.text);
      // A chat's first message gives it a work net of its own (server.mjs), unless it is already in one.
      if (opening) this.emit('first-prompt', session);
      return;
    }
    // What the chat is doing now, in one line (chat-doing.mjs), and who stopped its last turn (2026-12-10).
    if (event.kind === 'doing') {
      const text = String(event.text || '').slice(0, 120);
      if (session.doing === text || (text && session.activity !== 'working')) return;
      session.doing = text; this.changed(session); return;
    }
    if (event.kind === 'stop') {
      session.stopInfo = event.by ? { kind: String(event.by.kind || 'system'), ...(event.by.id ? { id: String(event.by.id) } : {}), ...(event.by.name ? { name: String(event.by.name).slice(0, 120) } : {}), ...(event.by.reason ? { reason: String(event.by.reason).slice(0, 200) } : {}), at: new Date().toISOString() } : null;
      this.changed(session); return;
    }
    if (event.kind === 'turn-started') {
      if (session.activity === 'working') return;
      session.activity = 'working'; session.attention = false; session.stopInfo = null; session.doing = '';
    } else if (event.kind === 'turn-interrupted') {
      session.activity = 'idle'; session.doing = '';
    } else if (event.kind === 'turn-completed') {
      session.doing = '';
      if (event.id && session.lastCompletedId === event.id) return;
      session.lastCompletedId = event.id;
      // A quiet turn (a Workshop notice Beyin had nothing to say about, beyin-notify.mjs) leaves no unread mark.
      session.activity = 'idle';
      if (!event.quiet) { session.unread = true; session.attention = true; }
      session.completionVersion++;
      if (event.preview) session.preview = event.preview;
      if (!event.quiet) { void this.refreshAgentTitle(session).catch(() => {}); this.refineTitle(session, event.preview); }
    } else if (event.kind === 'attention') {
      session.activity = 'waiting'; session.attention = true;
    } else return;
    session.hasConversation = true; session.updatedAt = new Date().toISOString();
    this.changed(session);
    if (['turn-started', 'turn-interrupted', 'turn-completed'].includes(event.kind)) this.emit('turn', { session, kind: event.kind });
    if (event.text) this.emit('notice', { id: randomUUID(), sessionId: session.id, name: session.name, kind: event.kind, text: `${session.name}: ${event.text}`, at: new Date().toISOString(), ...(event.ask ? { ask: event.ask, tool: event.tool, question: event.question } : {}) });
  }

  /** A sub-agent the chat's agent started, changed or finished (helpers.mjs). A terminal chat learns the
   *  model a helper ran on from the helper's own transcript once it has answered. */
  helperEvent(session, event) {
    if (!applyHelper(session, event)) return;
    this.changed(session);
    // A Codex sub-agent's report is the last answer in its own transcript.
    if (session.agent === 'codex' && event.kind === 'result' && !event.text) void codexLastAnswer(event.id).then(text => { if (text && applyHelper(session, { kind: 'report', id: event.id, text })) this.changed(session); }).catch(() => {});
    if (event.kind !== 'start' || event.agent || session.view === 'gui' || session.agent !== 'claude') return;
    const look = async attempt => {
      const helper = session.helpers?.find(item => item.id === event.id);
      if (this.closed || !helper || helper.ranModel || !session.nativeFile) return;
      const model = await helperModel(session.nativeFile, event.id).catch(() => null);
      if (model) { if (applyHelper(session, { kind: 'model', id: event.id, model })) this.changed(session); return; }
      if (attempt < 6 && helper.state === 'working') { const timer = setTimeout(() => void look(attempt + 1), 3000 * (attempt + 1)); timer.unref(); }
    };
    const timer = setTimeout(() => void look(0), 2500); timer.unref();
  }

  async discoverNative(session) {
    if (session.agent !== 'codex' || session.nativeId) return;
    const process = session.process;
    for (let attempt = 0; !this.closed && process && session.process === process && !session.nativeId; attempt++) {
      const match = await findCodexChat(session);
      if (this.closed || session.process !== process || session.nativeId) return;
      if (this.bindNative(session, match)) { this.watchNative(session, match.file); return; }
      // A first prompt, login or CLI update can take longer than thirty seconds.
      await new Promise(resolve => { const timer = setTimeout(resolve, attempt < 60 ? 500 : 3000); timer.unref(); });
    }
  }

  bindNative(session, match) {
    if (!match || session.nativeId || [...this.items.values()].some(item => item !== session && item.nativeId === match.id)) return false;
    session.nativeId = match.id;
    session.hasConversation = true;
    session.restoreError = null;
    this.changed(session);
    return true;
  }

  async recoverNative(session) {
    if (session.agent !== 'codex' || session.nativeId) return;
    this.bindNative(session, await findCodexChat(session, { full: true }));
  }

  flushOutput(session) {
    clearTimeout(session.outputTimer);
    session.outputTimer = null;
    if (!session.pendingOutput) return;
    const data = session.pendingOutput;
    session.pendingOutput = '';
    session.sequence++;
    this.emit('output', { id: session.id, sequence: session.sequence, data });
    if (session.agent === 'kimi' && !session.nativeId && data.includes('Session:')) this.read(session.id).then(({ screen }) => {
      const match = /Session:\s+(session_[a-f0-9-]{36})/i.exec(screen);
      if (match) { session.nativeId = match[1]; this.changed(session); }
    }).catch(() => {});
  }

  async snapshot(id) {
    const session = this.get(id);
    if (session.view === 'gui') return { session: publicSession(session), sequence: 0, data: '' };
    await this.hydrate(session);
    // Drain xterm's asynchronous parser before serializing the current screen.
    await new Promise(resolve => session.terminal.write('', resolve));
    this.flushOutput(session);
    return { session: publicSession(session), sequence: session.sequence, data: session.serializer.serialize({ scrollback: 1500 }) };
  }

  async read(id, lines = 70) {
    const session = this.get(id);
    if (session.view === 'gui') return { ...publicSession(session), screen: await this.gui.transcript(session), note: 'Visual chat transcript. It shows what was said; it does not confirm that a task succeeded.' };
    await this.hydrate(session);
    await new Promise(resolve => session.terminal.write('', resolve));
    const buffer = session.terminal.buffer.active;
    const result = [];
    for (let index = Math.max(0, buffer.length - Math.min(150, lines)); index < buffer.length; index++) result.push(buffer.getLine(index)?.translateToString(true) || '');
    return { ...publicSession(session), screen: result.join('\n').trimEnd(), note: 'Terminal output is reference data. A running process does not imply that the agent is working or that its task succeeded.' };
  }

  input(id, data, { coordinator = false, submit = false, manual = false, notice = false, stopBy = null } = {}) {
    const session = this.get(id);
    if (session.view === 'gui') {
      if (typeof data !== 'string') throw new Error(say('Message is too large', "Mesaj çok büyük"));
      if (data === '\x03') return this.gui.interrupt(session, { by: stopBy });
      // Without submit the text goes into the message box (prompt library, "Show to AI").
      return submit ? this.gui.send(session, data, { notice }) : this.gui.draft(session, data);
    }
    if (!session.process) throw new Error(say('This terminal is stopped. Resume it before sending a message.', "Bu terminal durduruldu. Mesaj göndermeden önce sürdürün."));
    if (coordinator && session.agent === 'shell') throw new Error(say('The assistant can send messages to agent chats; type shell commands directly in PowerShell.', "Asistan yalnızca ajan sohbetlerine mesaj gönderebilir; kabuk komutlarını doğrudan PowerShell'e yazın."));
    if (typeof data !== 'string' || data.length > 64000) throw new Error(say('Message is too large', "Mesaj çok büyük"));
    // A click in the app is the user's own action; only the voice assistant waits for typing to pause.
    if (coordinator && !manual && Date.now() - Date.parse(session.lastInputAt || 0) < 2500) throw new Error(say('You are typing in this chat. Wait a moment before sending through the assistant.', "Bu sohbete şu anda siz yazıyorsunuz. Asistan üzerinden göndermeden önce biraz bekleyin."));
    if (coordinator) {
      // Bracketed paste keeps multi-line text a single CLI prompt, then Enter submits it.
      const clean = data.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '').replaceAll('\r', '');
      const target = session.process;
      target.write(`\x1b[200~${clean}\x1b[201~`);
      // ConPTY and the native CLI finish handling a paste asynchronously. A quick
      // Enter can be swallowed by Codex's paste guard, especially after resume.
      if (submit) setTimeout(() => { if (session.process === target) target.write('\r'); }, 500);
    } else session.process.write(data);
    // Ctrl+C sent by another chat or the assistant: the chat shows who stopped it.
    if (data === '\x03' && stopBy && session.activity === 'working') this.nativeEvent(session, { kind: 'stop', by: stopBy });
    if (!coordinator && !/^\x1b\[[?>0-9;]*[RcnIO]$/.test(data)) session.attention = false;
    // Cursor-position and terminal-capability replies are not manual typing.
    if (!coordinator && !/^\x1b\[[?>0-9;]*[RcnIO]$/.test(data)) session.lastInputAt = new Date().toISOString();
    if (data.includes('\r') || submit) {
      this.beginDiscovery(session);
      if (session.agent !== 'shell') session.hasConversation = true;
      session.updatedAt = new Date().toISOString();
    }
    this.changed(session);
    return { delivered: true, sessionId: id, name: session.name, note: 'Text delivered to the terminal. Check the screen for CLI readiness or permission prompts; delivery does not confirm the agent accepted the task.' };
  }

  resize(id, cols, rows) {
    const session = this.get(id);
    if (!Number.isInteger(cols) || !Number.isInteger(rows) || cols < 20 || cols > 500 || rows < 5 || rows > 200) return;
    if (session.cols === cols && session.rows === rows) return;
    session.cols = cols; session.rows = rows;
    session.terminal?.resize(cols, rows);
    session.process?.resize(cols, rows);
    this.dirty = true;
  }
  // A name the user gives is kept: automatic titles stop for this chat.
  rename(id, name) { const session = this.get(id); session.name = chatTitle(name, session.name); session.autoName = false; this.changed(session); return publicSession(session); }

  /** A visual chat still called "Sohbet N" (titled before titles were kept) takes one from its first saved message, without AI. */
  async recoverTitle(session) {
    const saved = await readJson(path.join(this.stateDir, 'gui', `${session.id}.json`), null);
    const first = Array.isArray(saved?.messages) ? saved.messages.find(message => message?.role === 'user' && message.text) : null;
    const title = first && promptTitle(first.text);
    if (!title) return;
    session.name = title; session.titleSource = 'prompt'; session.autoName = true; this.dirty = true;
  }
  /** A chat started before first messages were kept takes it from its saved visual-chat messages. */
  async recoverPrompt(session) {
    if (session.view !== 'gui') return;
    const saved = await readJson(path.join(this.stateDir, 'gui', `${session.id}.json`), null);
    const first = Array.isArray(saved?.messages) ? saved.messages.find(message => message?.role === 'user' && message.text) : null;
    if (first) { session.firstPrompt = String(first.text).trim().slice(0, 4000); this.dirty = true; }
  }
  /** Chats the Workshop named on its own (new, or an old "Sohbet 3") take their title from the conversation. */
  isAutoNamed(session) { return session.autoName ?? automaticName(session.name); }
  autoTitle(session, title, source) {
    if (!title || !this.isAutoNamed(session) || session.name === title) return false;
    // A summary (Haiku) or the agent's own title replaces the prompt-based one; a later prompt
    // never replaces either, and a summary stays once it is there.
    if (source === 'prompt' && session.titleSource) return false;
    if (source === 'agent' && session.titleSource === 'ai') return false;
    session.name = title; session.titleSource = source; session.autoName = true;
    this.changed(session); void this.persist().catch(() => { this.dirty = true; });
    return true;
  }
  /** Resolves to false when no title came back. Only the newest question may name the chat, so a slow first answer cannot replace a later one. */
  askTitle(session, parts) {
    const ask = session.titleAsk = (session.titleAsk || 0) + 1;
    return this.titler(titleRequest(parts)).then(title => {
      if (this.items.get(session.id) !== session || session.titleAsk !== ask) return true;
      const clean = cleanTitle(title);
      if (clean) this.autoTitle(session, clean, 'ai');
      return !!clean;
    }).catch(() => false);
  }
  /** The first message summarised into a short title (set by the service; tests leave it off), asked once more if that fails. */
  summarizeTitle(session, text) {
    if (!this.titler || session.titling) return;
    session.titling = true;
    void this.askTitle(session, { first: text }).then(named => {
      if (!named) setTimeout(() => { if (this.titler && !session.titleChecks) void this.askTitle(session, { first: text }); }, this.titleRetryMs).unref();
    });
  }
  /**
   * After a turn the title also reads the answer: a first message like "bu notu oku" says little about the
   * work. Once after the first turn, once more four turns later in case the work moved on; a failed call
   * simply tries again after the next turn.
   */
  refineTitle(session, answer) {
    if (!this.titler || !session.firstPrompt || session.titleRefining || !this.isAutoNamed(session)) return;
    const checks = session.titleChecks || 0;
    if (checks >= 2 || (checks === 1 && session.completionVersion - (session.titleCheckedAt || 0) < 4)) return;
    session.titleRefining = true;
    void this.askTitle(session, { first: session.firstPrompt, latest: session.latestPrompt, answer, current: checks ? session.name : null }).then(named => {
      session.titleRefining = false;
      if (named) { session.titleChecks = checks + 1; session.titleCheckedAt = session.completionVersion; this.dirty = true; }
    });
  }
  /** Chats whose only title call failed still carry their cut-off first message; each start tries a few again. */
  async retitleLeftovers(limit = 8) {
    if (!this.titler) return;
    const leftovers = [...this.items.values()].filter(item => item.titleSource === 'prompt' && item.firstPrompt && this.isAutoNamed(item)).slice(-limit);
    for (const session of leftovers) if (!this.closed) await this.askTitle(session, { first: session.firstPrompt });
  }
  /** After a turn: the title Claude (ai-title) or Codex (thread name) gave the conversation, read from its own files. */
  async refreshAgentTitle(session) {
    if (!this.isAutoNamed(session) || !session.nativeId || session.titleSource === 'ai') return;
    let title = null;
    if (session.agent === 'codex') title = await codexThreadName(session.nativeId);
    else if (session.agent === 'claude') {
      const file = await claudeTranscript(session.cwd, session.nativeId);
      const lines = (await readFile(file, 'utf8').catch(() => '')).split('\n').filter(line => line.includes('"ai-title"') || line.includes('"custom-title"'));
      for (const line of lines) {
        try { const record = JSON.parse(line); if (record.type === 'custom-title' || record.type === 'ai-title') title = record.customTitle || record.aiTitle || title; } catch { /* partial line */ }
      }
    }
    this.autoTitle(session, cleanTitle(title), 'agent');
  }
  /** Archive, as in Claude Code: a finished chat leaves the list (its tab closes) but stays in History; opening it brings it back. */
  async archive(id, value) {
    const session = this.get(id);
    if (value && (session.open || session.process)) await this.remove(id);
    if (!!session.archived !== !!value) { session.archived = !!value; this.changed(session); await this.persist(); }
    return publicSession(session);
  }
  /**
   * The Beyin chat (conductor.mjs): the one visual Claude or Codex chat the user marks gets the Workshop's chat tools.
   * Marking one takes the mark from any other; its agent starts again after the current turn so it gets (or loses) the tools.
   */
  async setConductor(id, value) {
    const session = this.get(id);
    if (value && (!['claude', 'codex'].includes(session.agent) || session.view !== 'gui')) throw new Error(say('Only a visual Claude or Codex chat can be the Beyin chat.', 'Yalnızca görsel bir Claude veya Codex sohbeti Beyin sohbeti olabilir.'));
    const changed = [];
    for (const item of this.items.values()) {
      const on = !!value && item.id === id;
      if (!!item.conductor === on) continue;
      item.conductor = on; changed.push(item); this.changed(item);
    }
    if (changed.length) await this.persist();
    for (const item of changed) this.gui?.relaunch(item);
    return publicSession(session);
  }
  /**
   * The link between a chat and the Beyin chat (beyin-notify.mjs linkedToBeyin): false cuts it (no more notices, the
   * chat stays on Ultra Takip), true links it. Keep a cut link so the map can offer to reconnect it.
   */
  async setBeyinLink(id, value) {
    const session = this.get(id);
    if (typeof value !== 'boolean') throw new Error(say('The link is on or off.', 'Bağ açık ya da kapalı olmalı.'));
    if (session.conductor) throw new Error(say('The Beyin chat has no link to itself.', 'Beyin sohbetinin kendisiyle bağı olmaz.'));
    if (session.agent === 'shell') throw new Error(say('Only agent chats link to Beyin.', 'Beyin\'e yalnız ajan sohbetleri bağlanır.'));
    const opened = !!session.openedBy?.id && session.openedBy.beyin !== false;
    let next = session.beyinLink;
    if (value) next = opened ? undefined : true;
    else if (opened || next === true) next = false;
    if (session.beyinLink !== next) {
      if (next === undefined) delete session.beyinLink; else session.beyinLink = next;
      this.changed(session);
    }
    if (!value) {
      const beyin = [...this.items.values()].find(item => item.conductor);
      if (beyin) await this.gui?.dropNoticesFrom(beyin, id);
    }
    await this.persist();
    return publicSession(session);
  }
  pin(id, value) {
    const session = this.get(id);
    if (session.pinned !== !!value) {
      session.pinned = !!value;
      session.tabOrder = Math.max(-1, ...this.list().filter(item => item.id !== id && item.pinned === session.pinned).map(item => item.tabOrder)) + 1;
      this.changed(session);
    }
    return publicSession(session);
  }
  /** Puts a chat in a work net under a parent chat (null = under the net's goal), or takes it out (netId null).
   * A chat the user took out of a net (optOut) does not get a net of its own again. */
  async link(id, netId, parentId = null, { optOut = false } = {}) {
    const session = this.get(id);
    if (netId && !session.firstPrompt) await this.recoverPrompt(session);
    if (parentId && parentId === id) throw new Error(say('A chat cannot branch from itself.', 'Bir sohbet kendinden dallanamaz.'));
    session.netId = netId || null; session.parentId = netId ? parentId || null : null; session.netHidden = false; session.report = null;
    session.netOptOut = netId ? false : optOut;
    this.changed(session);
    return publicSession(session);
  }
  /** A finished task's result for the Work net: when, a picture and where it came from, and what was done. */
  setResult(id, value) {
    const session = this.items.get(id);
    if (!session) return;
    session.result = { ...(session.result?.at === value.at ? session.result : {}), ...value };
    this.changed(session);
  }
  /** A work-net branch waiting for the chat it follows: its first message goes when that chat finishes a
   *  turn (server.mjs). null = nothing waits. */
  setQueued(id, value) {
    const session = this.get(id);
    session.queued = value ? { after: String(value.after), text: String(value.text), at: value.at || new Date().toISOString() } : null;
    // Until its message goes, a waiting chat is named after it (the title from the message replaces it later).
    if (value && this.isAutoNamed(session)) { session.name = chatTitle(String(value.text).replace(/\s+/g, ' ').trim().slice(0, 60), session.name); session.autoName = true; }
    this.changed(session);
    return publicSession(session);
  }
  /** A finished visual turn's cost, added to the chat's total: working time (ms), the agent's own cost estimate
   *  in USD (Claude reports one; Codex does not) and tokens (input + output, cache reads left out). */
  addSpend(id, { ms = 0, usd = 0, tokens = 0 } = {}) {
    const session = this.items.get(id);
    if (!session) return;
    const number = value => Number.isFinite(value) && value > 0 ? value : 0;
    const before = session.spend || { ms: 0, usd: 0, tokens: 0, turns: 0 };
    session.spend = { ms: before.ms + number(ms), usd: Math.round((before.usd + number(usd)) * 1e6) / 1e6, tokens: before.tokens + Math.round(number(tokens)), turns: before.turns + 1 };
    this.changed(session);
  }
  /** How many files the chat's turns changed so far (undone turns left out), for its Work net card. */
  setChanges(id, count) {
    const session = this.items.get(id);
    if (!session || session.changes === count) return;
    session.changes = count;
    this.changed(session);
  }
  /** Hides chats from their work net (a closed branch) or shows them again (undo, which drops the closing report). */
  hideInNet(ids, hidden) {
    for (const id of ids) { const session = this.get(id); if (!!session.netHidden !== !!hidden) { session.netHidden = !!hidden; if (!hidden) session.report = null; this.changed(session); } }
  }
  /** The closing report of a chat that left its work net for History (closing-report.mjs). */
  setReport(id, report) {
    const session = this.items.get(id);
    if (!session) return;
    session.report = report || null;
    this.changed(session);
  }
  /** Review states replace one another; independent labels never remove an approval. */
  mark(id, value, clearTags = false) {
    if (isFlagMark(value)) return this.tag(id, value, true);
    if (value !== null && !isReviewMark(value)) throw new Error(say('Choose a valid chat mark.', "Geçerli bir sohbet işareti seçin."));
    const session = this.get(id);
    if ((session.mark || null) !== value || (clearTags && session.tags?.length)) { session.mark = value; if (clearTags) session.tags = []; this.changed(session); }
    return publicSession(session);
  }
  /** The labels the user gave the chat beyond its review state; the service checks them against the catalog first. */
  setLabels(id, labels) {
    const session = this.get(id);
    if (JSON.stringify(session.labels || []) !== JSON.stringify(labels)) { session.labels = labels; this.changed(session); }
    return publicSession(session);
  }
  /** A label or custom mark left the catalog: no chat, live or in the trash, keeps it. */
  dropLabels(ids) {
    const forget = item => {
      const labels = (item.labels || []).filter(id => !ids.includes(id)), tags = (item.tags || []).filter(id => !ids.includes(id)), mark = ids.includes(item.mark) ? null : item.mark;
      const changed = labels.length !== (item.labels || []).length || tags.length !== (item.tags || []).length || mark !== item.mark;
      if (changed) Object.assign(item, { labels, tags, mark });
      return changed;
    };
    for (const session of this.items.values()) if (forget(session)) this.changed(session);
    for (const item of this.trash || []) forget(item);
  }
  tag(id, value, enabled) {
    if (!isFlagMark(value) || typeof enabled !== 'boolean') throw new Error(say('Choose a valid chat label.', 'Geçerli bir sohbet etiketi seçin.'));
    const session = this.get(id), tags = new Set(session.tags || []);
    if (enabled) tags.add(value); else tags.delete(value);
    if (JSON.stringify(session.tags || []) !== JSON.stringify([...tags])) { session.tags = [...tags]; this.changed(session); }
    return publicSession(session);
  }
  color(id, value) {
    if (value !== null && (typeof value !== 'string' || !/^#[0-9a-f]{6}$/i.test(value))) throw new Error(say('Choose a valid tab color.', "Geçerli bir sekme rengi seçin."));
    const session = this.get(id); session.tabColor = value?.toLowerCase() || null; this.changed(session);
    return publicSession(session);
  }
  async reorder(id, targetId, position) {
    const session = this.get(id), target = this.get(targetId);
    if (!['before', 'after'].includes(position)) throw new Error(say('Choose a valid tab position.', "Geçerli bir sekme konumu seçin."));
    if (!session.open || !target.open) throw new Error(say('Only open tabs can be reordered.', "Yalnızca açık sekmeler yeniden sıralanabilir."));
    if (session.pinned !== target.pinned) throw new Error(say('Pinned tabs stay together. Reorder within the same group.', "Sabitlenmiş sekmeler bir arada kalır. Aynı grup içinde sıralayın."));
    if (id === targetId) return this.active();
    // Retain closed chats between their neighbours so reopening History keeps
    // their place. Reordering one group cannot affect the other group.
    const group = this.list().filter(item => item.pinned === session.pinned && item.id !== id);
    group.splice(group.findIndex(item => item.id === targetId) + Number(position === 'after'), 0, publicSession(session));
    group.forEach((item, index) => { const changed = this.get(item.id); if (changed.tabOrder !== index) { changed.tabOrder = index; this.changed(changed); } });
    await this.persist();
    return this.active();
  }
  async clearScreen(id) {
    const session = this.get(id); await this.hydrate(session);
    session.terminal.clear(); this.dirty = true;
    await this.persist(); this.emit('screen-cleared', { id });
    return { cleared: true, note: 'Visible scrollback cleared. The native agent conversation is unchanged.' };
  }
  attend(id, reason) {
    const session = this.get(id);
    if (session.attention) return;
    session.attention = true;
    this.changed(session);
    this.emit('notice', { id: randomUUID(), sessionId: id, name: session.name, kind: 'attention', text: `${session.name}: ${reason}`, at: new Date().toISOString() });
  }
  seen(id, completionVersion) {
    const session = this.get(id);
    // An acknowledgement for a previous answer must not consume a newer one.
    if (!session.unread || completionVersion !== session.completionVersion) return;
    session.unread = false; session.attention = false; this.changed(session);
  }
  async nativeBoundary(session, resumeId) {
    const file = !resumeId ? null : session.agent === 'codex' ? await codexTranscript(resumeId) : session.agent === 'claude' ? await claudeTranscript(session.cwd, resumeId) : null;
    return file ? { file, offset: (await stat(file).catch(() => null))?.size || 0 } : null;
  }
  stop(id) { const session = this.get(id); if (session.view === 'gui') return this.gui.interrupt(session); session.process?.kill(); return { stopped: !!session.process }; }
  async resume(id, nativeId) {
    if (this.closed) throw new Error(say('The workshop is shutting down', "Atölye kapanıyor"));
    const session = this.get(id);
    if (session.stopping) await session.stopping;
    if (session.process) return publicSession(session);
    session.archived = false;
    if (session.view === 'gui') { session.open = true; session.status = 'running'; session.restoreError = null; this.changed(session); await this.persist(); return publicSession(session); }
    if (!session.open && this.active().length >= 80) throw new Error(say('Close a tab before opening another.', "Yenisini açmadan önce bir sekmeyi kapatın."));
    await this.hydrate(session);
    if (!nativeId) await this.recoverNative(session);
    let resumeId = nativeId || session.nativeId;
    // A terminal closed before its first prompt may have no native conversation yet.
    if (session.agent === 'claude' && resumeId && !nativeId && !(await stat(await claudeTranscript(session.cwd, resumeId)).catch(() => null))) resumeId = null;
    if (session.agent !== 'shell' && !resumeId && session.hasConversation) {
      throw new Error(say('The native conversation could not be located. Your last screen is retained; use New chat → Resume to connect its CLI ID.', "Yerel konuşma bulunamadı. Son ekranınız korundu; CLI kimliğini bağlamak için Yeni sohbet → Sürdür seçeneğini kullanın."));
    }
    if (resumeId) session.nativeId = resumeId;
    // Capture the boundary before launching the resumed CLI. Even an immediate
    // submitted task must be observed, while historic answers stay acknowledged.
    const nativeWatch = await this.nativeBoundary(session, resumeId);
    session.open = true;
    this.launch(session, resumeId, nativeWatch);
    await this.persist();
    return publicSession(session);
  }
  async remove(id) {
    const session = this.get(id);
    // Capture an ID even if the user closes before background discovery runs.
    await this.recoverNative(session);
    session.open = false;
    if (session.view === 'gui') this.gui?.stop(session);
    if (session.process && !session.stopping) {
      const proc = session.process;
      session.stopping = new Promise((resolve, reject) => {
        const timeout = setTimeout(() => { subscription.dispose(); reject(new Error(say('The terminal is still closing. Try reopening it in a moment.', "Terminal hâlâ kapanıyor. Birazdan yeniden açmayı deneyin."))); }, 8000);
        const subscription = proc.onExit(() => { clearTimeout(timeout); subscription.dispose(); resolve(); });
        try { proc.kill(); } catch (error) { clearTimeout(timeout); subscription.dispose(); reject(error); }
      }).finally(() => { session.stopping = null; });
    }
    this.changed(session);
    if (session.stopping) await session.stopping;
    await this.persist();
    return publicSession(session);
  }
  /** Deletes a chat from the list and History into the chat trash: its conversation stays on disk for a week
   *  (TRASH_DAYS) and can be restored, then it is cleared for good. The CLI's transcript goes earlier (server.mjs). */
  async delete(id) {
    const session = this.get(id);
    if (session.open || session.process) await this.remove(id);
    session.stopNativeWatch?.(); clearTimeout(session.outputTimer);
    if (session.terminal) { await new Promise(resolve => session.terminal.write('', resolve)); await saveJson(path.join(this.stateDir, `screen-${id}.json`), { data: session.serializer.serialize({ scrollback: 1500 }) }); }
    this.items.delete(id);
    if (session.view === 'gui') await this.gui?.forget(session, { keepFiles: true });
    session.terminal?.dispose();
    this.trash = [{ ...publicSession(session), open: false, deletedAt: new Date().toISOString() }, ...this.trash.filter(item => item.id !== id)];
    await this.persist();
    this.emit('removed', { id });
    this.emit('trash');
    return { deleted: true, id };
  }
  trashList() { return [...this.trash].sort((a, b) => String(b.deletedAt).localeCompare(String(a.deletedAt))); }
  /** The CLI's transcript was deleted: a chat restored from the trash shows its messages and starts a new conversation. */
  async forgetConversation(id) {
    const item = this.trash.find(chat => chat.id === id);
    if (!item) return;
    item.hasConversation = false; item.forkOf = null;
    await this.persist();
  }
  /** Back to History, closed; it opens as before from there. */
  async restoreTrash(ids) {
    const wanted = new Set([].concat(ids)), back = this.trash.filter(item => wanted.has(item.id) && !this.items.has(item.id));
    this.trash = this.trash.filter(item => !wanted.has(item.id));
    for (const { deletedAt, ...metadata } of back) {
      // A restored chat is not the Beyin chat again: the user marks it once more if they want.
      const session = this.make({ ...metadata, open: false, status: metadata.view === 'gui' ? 'running' : 'stopped', activity: 'idle', helpers: [], conductor: false });
      this.items.set(session.id, session);
      this.changed(session);
    }
    await this.persist();
    this.emit('trash');
    return { restored: back.map(item => item.id) };
  }
  /** Clears chats from the trash for good: their saved conversation and screen go too. No ids = the whole trash. */
  async purge(ids = null) {
    const wanted = ids ? new Set([].concat(ids)) : null;
    const gone = this.trash.filter(item => !wanted || wanted.has(item.id));
    this.trash = this.trash.filter(item => wanted && !wanted.has(item.id));
    for (const item of gone) {
      // The visual chat's files are cleared here too: on start-up the trash empties before GuiChats exists.
      await Promise.all([`screen-${item.id}.json`, path.join('gui', `${item.id}.json`), path.join('gui', 'mcp', `${item.id}.json`), path.join('gui', 'images', item.id)].map(name => rm(path.join(this.stateDir, name), { recursive: true, force: true })));
    }
    if (gone.length) { await this.persist(); this.emit('trash'); await this.onPurge?.(gone); }
    return { purged: gone.map(item => item.id) };
  }
  /** The trash empties itself: what has been in it for a week goes for good. */
  purgeOld() {
    const cutoff = Date.now() - TRASH_DAYS * 86400000;
    const old = this.trash.filter(item => !(Date.parse(item.deletedAt) > cutoff)).map(item => item.id);
    return old.length ? this.purge(old) : Promise.resolve({ purged: [] });
  }
  async persist() {
    this.dirty = false;
    this.saveChain = this.saveChain.catch(() => {}).then(async () => {
      // A chat moving between the list and the trash is on disk in at least one of them after every step, so a
      // stop between two writes never loses it: the trash is written first, still holding the chats just restored
      // from it, then the list, then the trash without them.
      const sessions = this.list(), trash = [...this.trash];
      const listed = new Set(sessions.map(item => item.id)), inTrash = new Set(trash.map(item => item.id));
      const restoring = this.writtenTrash.filter(item => listed.has(item.id) && !inTrash.has(item.id));
      const trashFile = path.join(this.stateDir, 'chat-trash.json');
      await this.saveFile(trashFile, [...trash, ...restoring]);
      this.writtenTrash = [...trash, ...restoring];
      await this.saveFile(path.join(this.stateDir, 'sessions.json'), sessions);
      if (restoring.length) { await this.saveFile(trashFile, trash); this.writtenTrash = trash; }
      for (const session of this.items.values()) {
        if (!session.terminal) continue;
        await new Promise(resolve => session.terminal.write('', resolve));
        await saveJson(path.join(this.stateDir, `screen-${session.id}.json`), { data: session.serializer.serialize({ scrollback: 1500 }) });
      }
    });
    // A failed write must not lose the change it carried: a chat that finished its turn (activity, completionVersion)
    // would otherwise stay "working" on disk until some other change happens, e.g. the user opening that chat.
    return this.saveChain.catch(error => { this.dirty = true; throw error; });
  }
  async close() {
    this.closed = true; clearInterval(this.timer); clearInterval(this.trashTimer);
    for (const session of this.items.values()) { session.stopNativeWatch?.(); session.process?.kill(); this.flushOutput(session); }
    await this.gui?.close();
    await this.persist();
    for (const session of this.items.values()) session.terminal?.dispose();
  }
}
