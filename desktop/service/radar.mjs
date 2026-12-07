import { EventEmitter } from 'node:events';
import { createReadStream } from 'node:fs';
import { readdir, readFile, realpath, stat } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import os from 'node:os';
import path from 'node:path';
import { nativeActivity } from './native-events.mjs';
import { codexTranscript, readCodexMetadata } from './codex-history.mjs';
import { say } from './util.mjs';

// Conversation reader: which AI worked in which project, from which app, on which files. It reads the
// conversation files Claude Code (CLI, Claude Desktop, the Workshop) and Codex (CLI, Codex app,
// the Workshop) already write on this computer. Read-only and local: no AI is called, so it
// costs no tokens. Files are parsed once and then only from where the last read stopped.

const MINUTE = 60 * 1000, DAY = 24 * 60 * MINUTE;
export const WINDOW_DAYS = 7;
const WORKING_MS = 3 * MINUTE;
const TEXT_LIMIT = 1600;
const TEXT_KEEP = 4000;
const TEXTS_PER_FILE = 400;

/** Claude Code's folder name for a working directory. */
export const claudeFolderName = folder => folder.replace(/[^a-zA-Z0-9]/g, '-');
export const pathKey = file => path.resolve(file).replaceAll('\\', '/').replace(/\/$/, '').toLowerCase();
const inside = (root, file) => file === root || file.startsWith(root + '/');
/** `full` relative to `alias`, in its original letter case when the two line up. */
const relativeTo = (alias, key, full) => { const plain = full.replaceAll('\\', '/'); return plain.toLowerCase().startsWith(alias + '/') ? plain.slice(alias.length + 1) : key.slice(alias.length + 1); };
/** About 180 characters of `text` around the first match of the lower-case `needle`. */
const snippetOf = (text, needle) => {
  const flat = String(text).replace(/\s+/g, ' ').trim(), index = flat.toLocaleLowerCase('tr').indexOf(needle);
  const start = Math.max(0, index - 90), end = Math.min(flat.length, Math.max(index, 0) + needle.length + 90);
  return `${start ? '…' : ''}${flat.slice(start, end)}${end < flat.length ? '…' : ''}`;
};
const clip = (text, limit = TEXT_LIMIT) => { const value = String(text || '').trim(); return value.length > limit ? value.slice(0, limit - 1) + '…' : value; };
// Prompts that are really harness text: command echoes, reminders, environment blocks, pasted guides.
const harness = text => /^\s*(<|# AGENTS\.md|\[Request interrupted|Caveat:)/.test(text);

export const APPS = {
  'claude-desktop': 'Claude Desktop', 'claude-cli': 'Claude Code (terminal)', 'claude-vscode': 'Claude Code (VS Code)', 'claude-sdk': 'Claude Code (betik)',
  'codex-app': 'Codex uygulaması', 'codex-cli': 'Codex (terminal)', 'codex-exec': 'Codex (betik)', 'codex-vscode': 'Codex (VS Code)',
  atolye: 'Stüdyo', other: 'Diğer',
};
const claudeApp = entrypoint => ({ 'claude-desktop': 'claude-desktop', cli: 'claude-cli', 'claude-vscode': 'claude-vscode', 'sdk-cli': 'claude-sdk', 'sdk-ts': 'claude-sdk', 'sdk-py': 'claude-sdk' })[entrypoint] || 'other';
const codexApp = originator => originator === 'Codex Desktop' ? 'codex-app' : originator === 'tevhid_atolye' || /^(atolye|mrmak)_chat_/.test(originator || '') ? 'atolye' : originator === 'codex_cli_rs' ? 'codex-cli' : originator === 'codex_exec' ? 'codex-exec' : /vscode/i.test(originator || '') ? 'codex-vscode' : 'other';

/** File paths a Codex patch touches (`*** Update File: …` lines), relative to the turn's folder. */
export function patchFiles(text) {
  return [...String(text || '').matchAll(/^\*\*\* (?:Add File|Update File|Delete File|Move to): (.+?)\s*$/gm)].map(match => match[1].replace(/\\\\/g, '\\'));
}

const userText = content => typeof content === 'string' ? content : Array.isArray(content) ? content.filter(item => item?.type === 'text' || item?.type === 'input_text').map(item => item.text).join('\n') : '';

/** One conversation file, read incrementally. `info` is what the radar knows about it. */
class Transcript {
  constructor(file, agent) { Object.assign(this, { file, agent, offset: 0, size: -1, mtimeMs: 0, info: null, turn: null }); }

  fresh() {
    return { agent: this.agent, nativeId: null, app: 'other', cwd: null, title: null, firstPrompt: '', lastPrompt: '', lastAnswer: '', model: null, startedAt: null, updatedAt: null, state: 'idle', edits: new Map(), texts: [], file: this.file, skip: false };
  }

  /** Requests and answers kept for search: short, and only the latest few hundred per conversation. */
  text(role, text, at) {
    this.info.texts.push({ role, at: at || this.info.updatedAt, text: clip(text, TEXT_KEEP) });
    if (this.info.texts.length > TEXTS_PER_FILE) this.info.texts.splice(0, this.info.texts.length - TEXTS_PER_FILE);
  }

  edit(file, at, cwd) {
    if (!file) return;
    const full = path.resolve(path.isAbsolute(file) ? file : path.join(cwd || this.info.cwd || '.', file));
    this.info.edits.set(pathKey(full), { full, at: at || this.info.updatedAt });
  }

  claude(record) {
    const info = this.info;
    if (record.isSidechain) return;
    if (record.sessionId) info.nativeId ||= record.sessionId;
    if (record.cwd) info.cwd ||= record.cwd;
    if (record.entrypoint) info.app = claudeApp(record.entrypoint);
    if (record.type === 'custom-title' && record.customTitle) info.title = { text: record.customTitle, weight: 3 };
    else if (record.type === 'ai-title' && record.aiTitle && (info.title?.weight || 0) <= 2) info.title = { text: record.aiTitle, weight: 2 };
    else if (record.type === 'agent-name' && record.agentName && (info.title?.weight || 0) <= 1) info.title = { text: record.agentName, weight: 1 };
    if (record.type === 'user' && !record.isMeta && !record.toolUseResult) {
      const text = userText(record.message?.content).trim();
      if (text && !harness(text)) { info.firstPrompt ||= clip(text, 600); info.lastPrompt = clip(text, 600); this.text('user', text, record.timestamp); }
    }
    if (record.type === 'assistant' && record.message) {
      if (record.message.model && record.message.model !== '<synthetic>') info.model = record.message.model;
      for (const item of record.message.content || []) {
        if (item?.type === 'tool_use' && ['Edit', 'Write', 'MultiEdit', 'NotebookEdit'].includes(item.name)) this.edit(item.input?.file_path || item.input?.notebook_path, record.timestamp, record.cwd);
      }
      const text = (record.message.content || []).filter(item => item?.type === 'text').map(item => item.text).join('\n').trim();
      if (text) { info.lastAnswer = clip(text); this.text('assistant', text, record.timestamp); }
    }
  }

  codex(record) {
    const info = this.info, payload = record.payload || {};
    if (record.type === 'session_meta') {
      info.nativeId = payload.id; info.cwd = payload.cwd; info.app = codexApp(payload.originator);
      // Subagent threads belong to their parent conversation.
      if (payload.source && typeof payload.source !== 'string') info.skip = true;
      return;
    }
    if (record.type === 'turn_context') { if (payload.model) info.model = payload.model; if (payload.cwd) this.turnCwd = payload.cwd; return; }
    if (record.type === 'response_item' && payload.type === 'message') {
      const text = userText(payload.content).trim() || (payload.content || []).filter(item => item?.type === 'output_text').map(item => item.text).join('\n').trim();
      if (!text) return;
      if (payload.role === 'user' && !harness(text)) { info.firstPrompt ||= clip(text, 600); info.lastPrompt = clip(text, 600); this.text('user', text, record.timestamp); }
      if (payload.role === 'assistant') { info.lastAnswer = clip(text); this.text('assistant', text, record.timestamp); }
      return;
    }
    if (record.type === 'response_item' && ['custom_tool_call', 'function_call'].includes(payload.type)) {
      for (const file of patchFiles(payload.input ?? payload.arguments)) this.edit(file, record.timestamp, this.turnCwd);
    }
    if (record.type === 'event_msg' && payload.type === 'task_complete' && payload.last_agent_message) info.lastAnswer = clip(payload.last_agent_message);
  }

  /** Reads what was appended since the last call. */
  async update() {
    const now = await stat(this.file).catch(() => null);
    if (!now) return false;
    if (now.size === this.size && now.mtimeMs === this.mtimeMs) return false;
    if (now.size < this.offset || !this.info) { this.offset = 0; this.info = this.fresh(); }
    const stream = createReadStream(this.file, { start: this.offset, end: now.size - 1 });
    let consumed = this.offset;
    for await (const line of createInterface({ input: stream, crlfDelay: Infinity })) {
      // A last line without its newline may still be being written: read it again next time.
      const bytes = Buffer.byteLength(line) + 1;
      if (consumed + bytes > now.size) break;
      consumed += bytes;
      if (!line) continue;
      let record; try { record = JSON.parse(line); } catch { continue; }
      if (record.timestamp) { this.info.startedAt ||= record.timestamp; this.info.updatedAt = record.timestamp; }
      if (this.agent === 'claude') this.claude(record); else this.codex(record);
      const activity = nativeActivity(record, this.agent);
      if (activity?.kind === 'turn-started') this.info.state = 'working';
      else if (activity?.kind === 'turn-completed' || activity?.kind === 'turn-interrupted') this.info.state = 'idle';
    }
    this.offset = consumed; this.size = now.size; this.mtimeMs = now.mtimeMs;
    return true;
  }
}

export class Radar extends EventEmitter {
  /**
   * `projects()` lists `{ id, path, title }`; `workshop()` lists the Workshop's chats
   * (`{ id, agent, nativeId, name }`) so its own conversations are named as Workshop chats.
   */
  constructor({ projects, workshop = () => [], home = os.homedir(), claudeHome, codexHome, now = () => Date.now() }) {
    super();
    Object.assign(this, { listProjects: projects, workshop, now });
    this.claudeRoot = path.join(claudeHome || process.env.CLAUDE_CONFIG_DIR || path.join(home, '.claude'), 'projects');
    this.codexRoot = codexHome || process.env.CODEX_HOME || path.join(home, '.codex');
    this.files = new Map();
    this.codexMeta = new Map();
    this.extra = new Map();
    this.busy = new Map();
    this.queue = Promise.resolve();
  }

  /** Each project with every folder name it is reached by: its path, its real path and links to it. */
  async roots() {
    const list = [];
    for (const project of await this.listProjects()) {
      if (!project?.path) continue;
      const real = await realpath(project.path).catch(() => project.path);
      const aliases = new Set([pathKey(project.path), pathKey(real)]);
      // A junction beside the project (for example an ASCII name for a folder with "Ç").
      for (const entry of await readdir(path.dirname(real), { withFileTypes: true }).catch(() => [])) {
        if (!entry.isSymbolicLink()) continue;
        const link = path.join(path.dirname(real), entry.name);
        if (pathKey(await realpath(link).catch(() => '')) === pathKey(real)) aliases.add(pathKey(link));
      }
      list.push({ ...project, aliases: [...aliases] });
    }
    return list;
  }

  projectOf(roots, cwd) {
    if (!cwd) return null;
    const key = pathKey(cwd);
    return roots.map(root => ({ root, alias: root.aliases.filter(alias => inside(alias, key)).sort((a, b) => b.length - a.length)[0] })).filter(item => item.alias).sort((a, b) => b.alias.length - a.alias.length)[0] || null;
  }

  transcript(file, agent) {
    let item = this.files.get(file);
    if (!item) { item = new Transcript(file, agent); this.files.set(file, item); }
    return item;
  }

  async claudeFiles(roots, since) {
    const names = roots.flatMap(root => root.aliases.map(alias => claudeFolderName(path.resolve(alias)).toLowerCase()));
    const files = [];
    for (const folder of await readdir(this.claudeRoot).catch(() => [])) {
      const lower = folder.toLowerCase();
      if (!names.some(name => lower === name || lower.startsWith(name + '-'))) continue;
      const entries = await readdir(path.join(this.claudeRoot, folder)).catch(() => []);
      // Claude Desktop leaves a marker beside conversations the user deleted there.
      const released = new Set(entries.filter(name => name.endsWith('.desktop-released.json')).map(name => name.slice(0, -'.desktop-released.json'.length)));
      for (const name of entries) {
        if (!name.endsWith('.jsonl') || released.has(name.slice(0, -6))) continue;
        const file = path.join(this.claudeRoot, folder, name);
        const info = await stat(file).catch(() => null);
        if (info && info.mtimeMs >= since) files.push(file);
      }
    }
    return files;
  }

  async codexFiles(roots, since) {
    const days = new Set();
    for (let time = since - DAY; time <= this.now() + DAY; time += DAY) {
      const date = new Date(time);
      days.add([date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('/'));
    }
    const files = [];
    for (const day of days) {
      const folder = path.join(this.codexRoot, 'sessions', ...day.split('/'));
      for (const name of await readdir(folder).catch(() => [])) {
        if (!name.endsWith('.jsonl')) continue;
        const file = path.join(folder, name);
        const info = await stat(file).catch(() => null);
        if (!info || info.mtimeMs < since) continue;
        if (!this.codexMeta.has(file)) this.codexMeta.set(file, await readCodexMetadata(file));
        const meta = this.codexMeta.get(file);
        if (meta?.cwd && this.projectOf(roots, meta.cwd)) files.push(file);
      }
    }
    return files;
  }

  /** Codex app thread names, newest entry per thread. */
  async codexTitles() {
    const file = path.join(this.codexRoot, 'session_index.jsonl');
    const info = await stat(file).catch(() => null);
    if (!info) return new Map();
    if (this.titles?.mtimeMs === info.mtimeMs) return this.titles.map;
    const map = new Map();
    for (const line of (await readFile(file, 'utf8').catch(() => '')).split('\n')) {
      try { const item = JSON.parse(line); if (item.id && item.thread_name) map.set(item.id, item.thread_name); } catch { /* partial line */ }
    }
    this.titles = { mtimeMs: info.mtimeMs, map };
    return map;
  }

  /** Files the Workshop's checkpoints saw a chat change (they include files changed by scripts). */
  addEdits(agent, nativeId, root, files, at = new Date(this.now()).toISOString()) {
    if (!nativeId || !files?.length) return;
    const key = `${agent}:${nativeId}`;
    const map = this.extra.get(key) || new Map();
    for (const file of files) { const full = path.resolve(root, file); map.set(pathKey(full), { full, at }); }
    this.extra.set(key, map);
  }

  /**
   * Conversations in the Workshop's projects active within `days`, newest first. Each has its
   * app, model, title, first and last request, last answer and the files it edited.
   */
  async list({ days = WINDOW_DAYS } = {}) {
    // One read per time window at once; files are shared, so the reads stay incremental.
    if (!this.busy.has(days)) this.busy.set(days, this.queue = this.queue.catch(() => {}).then(() => this.collect(days)).finally(() => this.busy.delete(days)));
    return this.busy.get(days);
  }

  async collect(days) {
    const now = this.now(), since = now - days * DAY;
    const roots = await this.roots();
    if (!roots.length) return { projects: [], sessions: [] };
    const files = [...(await this.claudeFiles(roots, since)).map(file => [file, 'claude']), ...(await this.codexFiles(roots, since)).map(file => [file, 'codex'])];
    for (const [file, agent] of files) await this.transcript(file, agent).update().catch(() => false);
    const context = { roots, titles: await this.codexTitles(), workshop: this.workshopMap(), now };
    const sessions = [];
    for (const [file] of files) {
      const item = this.summarize(this.files.get(file)?.info, context);
      if (item?.projectId) sessions.push(item);
    }
    sessions.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    return { projects: roots.map(({ id, path: folder, title }) => ({ id, path: folder, title })), sessions };
  }

  /**
   * Past conversations in the projects that mention `query`: the request or answer around each
   * match. Only lines that contain the words are parsed, so even long histories stay quick.
   */
  async search(query, { days = 30, projectId = null, limit = 60, perSession = 3 } = {}) {
    const needle = String(query || '').trim().toLocaleLowerCase('tr');
    if (needle.length < 2) return [];
    const { sessions } = await this.list({ days });
    const byKey = new Map(sessions.filter(item => !projectId || item.projectId === projectId).map(item => [item.key, item]));
    const hits = [];
    // The texts were kept while the radar read each file, so a search reads nothing from disk.
    for (const transcript of this.files.values()) {
      const info = transcript.info, session = info && byKey.get(`${info.agent}:${info.nativeId}`);
      if (!session) continue;
      let count = 0;
      for (const entry of info.texts) {
        if (!entry.text.toLocaleLowerCase('tr').includes(needle)) continue;
        hits.push({ key: session.key, projectId: session.projectId, title: session.title, appName: session.appName, workshopId: session.workshopId, agent: session.agent, at: entry.at || session.updatedAt, role: entry.role, text: snippetOf(entry.text, needle) });
        if (++count >= perSession) break;
      }
    }
    return hits.sort((a, b) => String(b.at).localeCompare(String(a.at))).slice(0, limit);
  }

  workshopMap() { return new Map(this.workshop().filter(item => item.nativeId).map(item => [`${item.agent}:${item.nativeId}`, item])); }

  /** What the radar shows for one conversation; `projectId` is null outside the Workshop's projects. */
  summarize(info, { roots, titles, workshop, now }) {
    if (!info?.nativeId || info.skip || !info.updatedAt) return null;
    const match = this.projectOf(roots, info.cwd);
    const key = `${info.agent}:${info.nativeId}`;
    const chat = workshop.get(key);
    const edits = new Map(info.edits);
    for (const [file, edit] of this.extra.get(key) || []) if (!edits.has(file) || edits.get(file).at < edit.at) edits.set(file, edit);
    // Only the project's own files: plans in a temp folder or an agent's memory are not shared work.
    const aliases = match ? match.root.aliases : [pathKey(info.cwd || '.')];
    const own = [...edits].map(([file, edit]) => ({ file, edit, alias: aliases.find(alias => inside(alias, file)) })).filter(item => item.alias);
    const app = chat ? 'atolye' : info.app;
    return {
      key, agent: info.agent, nativeId: info.nativeId, app, appName: APPS[app] || APPS.other,
      projectId: match?.root.id || null, projectRoot: match ? match.root.path : null, cwd: info.cwd,
      title: chat?.name || info.title?.text || titles.get(info.nativeId) || info.firstPrompt.split('\n')[0].slice(0, 80) || say('Untitled conversation', 'Adsız konuşma'),
      firstPrompt: info.firstPrompt, lastPrompt: info.lastPrompt, lastAnswer: info.lastAnswer, model: info.model,
      startedAt: info.startedAt, updatedAt: info.updatedAt,
      // A conversation counts as working only while its file still grows; a closed app leaves "working" behind.
      working: info.state === 'working' && now - Date.parse(info.updatedAt) < WORKING_MS,
      workshopId: chat?.id || null,
      edits: own.map(({ file, edit, alias }) => ({ path: relativeTo(alias, file, edit.full), full: file, at: edit.at })).sort((a, b) => String(b.at).localeCompare(String(a.at))),
    };
  }

  /** One conversation, wherever it ran: used for handoff notes, also outside the Workshop's projects. */
  async inspect({ agent, nativeId, cwd }) {
    if (!['claude', 'codex'].includes(agent) || !/^[\w-]{8,80}$/.test(nativeId || '')) return null;
    let file = [...this.files.values()].find(item => item.agent === agent && item.info?.nativeId === nativeId)?.file;
    if (!file && agent === 'claude' && cwd) {
      const name = claudeFolderName(path.resolve(cwd)).toLowerCase();
      const folder = (await readdir(this.claudeRoot).catch(() => [])).find(item => item.toLowerCase() === name);
      if (folder) file = path.join(this.claudeRoot, folder, `${nativeId}.jsonl`);
    }
    if (!file && agent === 'codex') file = await codexTranscript(nativeId, { home: this.codexRoot });
    if (!file) return null;
    const transcript = this.transcript(file, agent);
    await transcript.update().catch(() => false);
    if (!transcript.info) return null;
    return this.summarize(transcript.info, { roots: await this.roots(), titles: await this.codexTitles(), workshop: this.workshopMap(), now: this.now() });
  }

  close() {}
}
