import { EventEmitter } from 'node:events';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import os from 'node:os';
import { childEnvironment, claudeBinary } from './agents.mjs';
import { answerTail, saveJson, say } from './util.mjs';
import { CodexDriver, CODEX_EFFORTS, CODEX_MODES } from './codex-driver.mjs';
import { claudeServers } from './roles.mjs';
import { helperEvents, stopHelpers } from './helpers.mjs';
import { beyinInstructions, chatInstructions } from './reply-style.mjs';
import { beyinShown, isNoticeMessage, lastNoticeTurn, noticeLines } from './beyin-notify.mjs';
import { forgetToolImages, messageContent, saveToolImages } from './chat-images.mjs';
import { suggestionsFrom } from './ai-title.mjs';
import { CONDUCTOR_MCP, CONDUCTOR_SERVER, conductorMessage, toolsFor } from './conductor.mjs';
import { GOAL_CONDITION_LIMIT, endGoal, goalCommand, goalFeedback, goalMessage, goalTurns, newGoal } from './chat-goal.mjs';
import { doingLine } from './chat-doing.mjs';

// Visual chats: Claude Code runs headless (`-p --input-format/--output-format stream-json`) with
// the user's own CLI login, and this module turns its event stream into chat messages:
// user and assistant text, thinking, tool calls with their results, and permission requests
// that the app answers through the CLI's stdio permission channel.

export const GUI_MODELS = ['auto', 'opus', 'fable', 'sonnet', 'haiku'];
export const GUI_EFFORTS = ['auto', 'low', 'medium', 'high', 'xhigh', 'max'];
export const GUI_MODES = ['auto', 'default', 'acceptEdits', 'plan', 'bypassPermissions'];
const EDIT_TOOLS = ['Edit', 'Write', 'MultiEdit', 'NotebookEdit'];

const textOf = content => typeof content === 'string' ? content : Array.isArray(content) ? content.map(item => item.type === 'text' ? item.text : item.type === 'image' ? '[görsel]' : '').join('\n') : '';
const firstSentence = value => { const text = String(value || '').replace(/\s+/g, ' ').trim(); const end = text.search(/[.!?](\s|$)/); const sentence = end > 0 ? text.slice(0, end + 1) : text; return sentence.length > 160 ? sentence.slice(0, 159) + '…' : sentence; };
const clip = (text, limit) => text.length > limit ? text.slice(0, limit) + `\n… (${text.length - limit} karakter daha)` : text;
const PATCH_LINES = 1500;
/**
 * What an edit did to its file, from Claude Code's own result (`tool_use_result.structuredPatch`): hunks with
 * line numbers, for the changes count under a turn and the diff view. A new file is all added lines.
 * Long changes keep their first lines and their full count.
 */
export function patchOf(name, result) {
  if (!/^(?:Edit|MultiEdit|Write)$/.test(name) || !result || typeof result !== 'object') return null;
  const created = result.type === 'create';
  const source = created && typeof result.content === 'string' ? [{ oldStart: 0, newStart: 1, lines: result.content.replace(/\n$/, '').split('\n').map(line => `+${line}`) }]
    : Array.isArray(result.structuredPatch) ? result.structuredPatch : null;
  if (!source) return null;
  let added = 0, deleted = 0, kept = 0;
  const hunks = [];
  for (const hunk of source) {
    const lines = Array.isArray(hunk?.lines) ? hunk.lines.filter(line => typeof line === 'string') : [];
    for (const line of lines) { if (line.startsWith('+')) added++; else if (line.startsWith('-')) deleted++; }
    if (kept >= PATCH_LINES) continue;
    const part = lines.slice(0, PATCH_LINES - kept).map(line => line.length > 600 ? line.slice(0, 600) + '…' : line);
    kept += part.length;
    hunks.push({ oldStart: Number(hunk.oldStart) || 0, newStart: Number(hunk.newStart) || 0, lines: part });
  }
  return { created, added, deleted, hunks, cut: kept >= PATCH_LINES };
}
// A CLI that reports when it reads a message pushed during a turn (`command_lifecycle`) can be steered.
const STEER_CAPABILITY = 'msg_lifecycle_v1';
// How long Claude Code's own suggestion may take before the small call answers what the agent asked.
const NATIVE_SUGGEST_WAIT_MS = 8000;
const AGENT_ASKED = /\?|senden beklenen/i;
// A steered message the CLI took but never started gives up after this long, back into the queue.
const STEER_STALL_MS = 30000;
const QUEUE_LIMIT = 20;
// Claude Code's events about background work inside a chat: sub-agents, shell commands and workflows.
const TASK_EVENTS = new Set(['task_started', 'task_progress', 'task_updated', 'task_notification']);
const TASK_STATES = { pending: 'running', running: 'running', paused: 'running', completed: 'completed', failed: 'failed', killed: 'stopped', stopped: 'stopped' };
const TASKS_KEPT = 30;
const TASK_STEPS_KEPT = 40;
// The part of a sub-agent's tool call that says what it is doing.
const stepDetail = input => String(input?.description || input?.command || input?.file_path || input?.path || input?.pattern || input?.url || input?.query || '').replace(/\s+/g, ' ').trim();
// The usage limit: the chat carries on a little after the time Claude Code gave (or an hour later without one).
const LIMIT_TEXT = /usage limit|hit your limit|limit reached|rate.?limit/i;
const LIMIT_MARGIN_MS = 30000, LIMIT_FALLBACK_MS = 60 * 60000;
const LIMIT_PROMPT = 'Kullanım sınırı açıldı. Kaldığın yerden devam et.';
const PLAN_REJECTED = 'The user rejected this plan. Do not carry it out. Stop and wait for the user to tell you how to proceed.';
const planFeedback = feedback => `The user wants changes to the plan before you start. Their feedback:\n\n${feedback}\n\nRevise the plan accordingly and present it again for approval.`;
const QUESTION_SKIPPED = 'The user chose not to answer these questions. Do not ask them again with this tool; continue with your best judgement, or ask in plain text in your reply.';
// One question of several skipped: Claude Code leaves a missing answer out of what the agent reads, so it is named.
const QUESTION_LEFT = '(The user skipped this question.)';

export class GuiChats extends EventEmitter {
  constructor({ sessions, stateDir, repo, suggester = null, suggestionsOn = () => true, recapper = null, binary = () => claudeBinary(), codexBinary, mcpAllow = () => null, conductor = null, records = () => true, home = os.homedir(), codexHome = path.join(home, '.codex') }) {
    super();
    Object.assign(this, { sessions, repo, suggester, suggestionsOn, suggestWait: NATIVE_SUGGEST_WAIT_MS, recapper, binary, mcpAllow, conductor, records, home, codexHome, folder: path.join(stateDir, 'gui') });
    this.codex = new CodexDriver(this, ...(codexBinary ? [codexBinary] : []));
    this.chats = new Map();
    this.closed = false;
    // Account-wide plan limits and the last known slash commands, kept between runs.
    this.shared = null;
  }

  async sharedState() {
    this.shared ||= readFile(path.join(this.folder, 'shared.json'), 'utf8').then(JSON.parse).catch(() => ({})).then(value => ({ limits: value.limits || {}, commands: value.commands || {} }));
    return this.shared;
  }
  async saveShared() { const value = await this.sharedState(); await mkdir(this.folder, { recursive: true }); await saveJson(path.join(this.folder, 'shared.json'), value).catch(() => {}); }
  async setLimits(agent, windows) {
    const shared = await this.sharedState();
    shared.limits[agent] = { at: Date.now(), windows };
    void this.saveShared();
    this.emit('limits', { agent, limits: shared.limits[agent] });
  }
  setContext(session, chat, context) {
    chat.context = context;
    this.save(session, chat);
    this.emitState(session, chat);
  }

  chat(session) {
    let chat = this.chats.get(session.id);
    if (!chat) { chat = { messages: [], loaded: null, process: null, working: false, pending: new Map(), tools: new Map(), controls: new Map(), current: null, saveTimer: null, emitTimers: new Map(), modelName: null, context: null, mcp: null, activeMode: null, queue: [], paused: false, sendNow: null, canSteer: false, steerStall: null, delivering: false, stopRequested: false, stopped: null, tasks: new Map(), goal: null }; this.chats.set(session.id, chat); }
    return chat;
  }
  async load(session) {
    const chat = this.chat(session);
    chat.loaded ||= (async () => {
      await mkdir(this.folder, { recursive: true });
      const saved = JSON.parse(await readFile(path.join(this.folder, `${session.id}.json`), 'utf8').catch(() => '{}'));
      // Requests from a previous run cannot be answered any more.
      chat.messages = (saved.messages || []).map(message => message.role === 'permission' && message.permission?.status === 'pending' ? { ...message, permission: { ...message.permission, status: 'expired' } } : message);
      chat.modelName = saved.modelName || null;
      // Goal mode (chat-goal.mjs): Claude Code brings an active goal back on resume, so it stays active here too.
      chat.goal = saved.goal && typeof saved.goal.condition === 'string' ? saved.goal : null;
      chat.costSeen = saved.costSeen;
      // Older runs could save a whole turn's total here; a value above the window is not real.
      chat.context = saved.context && saved.context.used <= saved.context.window ? saved.context : null;
      // Queued messages survive a restart; one being steered in when the CLI stopped waits again.
      chat.queue = (Array.isArray(saved.queue) ? saved.queue : []).filter(item => item?.id && typeof item.text === 'string').map(item => ({ id: String(item.id), text: item.text, at: item.at || new Date().toISOString(), state: 'queued', ...(item.notice ? { notice: true } : {}) }));
      for (const message of chat.messages) for (const [index, block] of (message.blocks || []).entries()) if (block.type === 'tool') chat.tools.set(block.id, { message, index });
      // A wait for the usage limit goes on after a restart.
      if (saved.limit?.until) this.waitForLimit(session, chat, saved.limit.until);
      // The tasks pane keeps what ran before; nothing from a previous run is still running.
      for (const task of Array.isArray(saved.tasks) ? saved.tasks.slice(-TASKS_KEPT) : []) if (task?.id) chat.tasks.set(task.id, task.status === 'running' ? { ...task, status: 'stopped', endedAt: task.endedAt || new Date().toISOString() } : task);
    })();
    await chat.loaded;
    return chat;
  }
  async state(session) {
    const chat = await this.load(session);
    const shared = await this.sharedState();
    return { id: session.id, agent: session.agent, messages: chat.messages, ...this.status(session, chat), limits: shared.limits[session.agent] || null, commands: shared.commands[session.agent] || [] };
  }
  /** Everything the composer shows besides the messages. */
  status(session, chat) {
    return { working: chat.working, turnStarted: chat.working ? chat.turnStarted ?? null : null, modelName: chat.modelName, settings: this.settings(session), context: chat.context, mcp: chat.mcp, activeMode: chat.activeMode, queue: chat.queue, paused: chat.paused && chat.queue.length > 0, canSteer: this.canSteer(session, chat), suggestions: chat.working ? [] : chat.suggestions || [], takeBack: !chat.working && !!chat.stopped, tasks: [...chat.tasks.values()], limit: chat.limit || null, goal: chat.goal || null };
  }
  /** Whether a message can join the running turn: Claude Code that reports message lifecycles, or Codex in a turn. */
  canSteer(session, chat) {
    if (!chat.working || !chat.process) return false;
    return session.agent === 'codex' ? !!chat.codex?.turnId : chat.canSteer;
  }
  settings(session) {
    return { model: session.model || 'auto', effort: session.guiEffort || 'auto', permissionMode: session.permissionMode || (session.agent === 'codex' ? 'auto' : 'default'), addDirs: session.addDirs || [] };
  }
  /** Models for the picker: the list Claude Code itself offers, or the models the Codex account offers. */
  async models(session) {
    if (session.agent === 'codex') return this.codex.listModels(session.cwd);
    const fallback = () => GUI_MODELS.filter(model => model !== 'auto').map(model => ({ id: model, name: model[0].toUpperCase() + model.slice(1), efforts: GUI_EFFORTS.filter(effort => effort !== 'auto') }));
    const command = this.binary();
    const key = `${command.file}|${command.version || ''}`;
    if (this.claudeModels?.key === key && Date.now() - this.claudeModels.at < 30 * 60000) return this.claudeModels.data;
    this.claudeModels = { key, at: Date.now(), data: await (this.claudeModelsLoading ||= this.askModels(command, session.cwd).finally(() => { this.claudeModelsLoading = null; })).catch(() => null) };
    if (!this.claudeModels.data?.length) { this.claudeModels.at = 0; return fallback(); }
    return this.claudeModels.data;
  }
  /** Claude Code's `initialize` control request answers with the models the account can pick, newest first. */
  askModels(command, cwd) {
    return new Promise((resolve, reject) => {
      const env = childEnvironment(this.repo);
      for (const key of Object.keys(env)) if (/^(CLAUDECODE|CLAUDE_CODE_.*|CLAUDE_AGENT_SDK.*)$/.test(key)) delete env[key];
      const child = spawn(command.file, [...command.args, '-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--permission-prompt-tool', 'stdio'], { cwd, env, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
      const timer = setTimeout(() => { child.kill(); reject(new Error(say('Claude Code did not list its models.', 'Claude Code model listesini vermedi.'))); }, 20000);
      child.on('error', error => { clearTimeout(timer); reject(error); });
      child.on('exit', () => { clearTimeout(timer); reject(new Error(say('Claude Code closed.', 'Claude Code kapandı.'))); });
      createInterface({ input: child.stdout }).on('line', line => {
        let event; try { event = JSON.parse(line); } catch { return; }
        if (event.type !== 'control_response' || event.response?.request_id !== 'models') return;
        clearTimeout(timer); child.kill();
        const list = event.response.response?.models || [];
        const defaultModel = list.find(model => model.value === 'default');
        resolve(list.filter(model => model.value && model.value !== 'default').map(model => ({
          id: String(model.value), name: String(model.displayName || model.value), description: String(model.description || ''),
          isDefault: !!defaultModel && model.resolvedModel === defaultModel.resolvedModel,
          efforts: model.supportsEffort ? (model.supportedEffortLevels || []).map(String) : [], noEffort: !model.supportsEffort, autoMode: !!model.supportsAutoMode,
        })));
      });
      child.stdin.on('error', () => {});
      child.stdin.write(JSON.stringify({ type: 'control_request', request_id: 'models', request: { subtype: 'initialize' } }) + '\n');
    });
  }

  // ── Talking to the CLI ──
  spawnProcess(session, chat) {
    const settings = this.settings(session);
    const args = ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--include-partial-messages', '--permission-prompt-tool', 'stdio', '--permission-mode', settings.permissionMode, '--chrome'];
    // Lets the chat switch to Skip permissions while it runs; Claude Code refuses that switch otherwise.
    args.push('--allow-dangerously-skip-permissions');
    args.push('--append-system-prompt', [chatInstructions(this.repo, this.records()), ...(this.conductor?.marked?.(session) ? [beyinInstructions(this.repo)] : [])].join('\n\n'));
    if (settings.model !== 'auto') args.push('--model', settings.model);
    if (settings.effort !== 'auto') args.push('--effort', settings.effort);
    for (const folder of settings.addDirs) args.push('--add-dir', folder);
    // Only the allowed MCP servers start; claude.ai connectors and other servers never connect.
    // Every visual Claude chat also gets the Workshop's chat tools (conductor.mjs), answered on its own pipes (mcpMessage):
    // the Beyin chat all of them, any other the worker set (2026-11-24). Which set is fixed at start; a mark change restarts it.
    const lead = session.agent === 'claude' && !!this.conductor;
    const configs = [chat.mcpConfig, lead ? CONDUCTOR_MCP : null].filter(Boolean);
    if (chat.mcpConfig) args.push('--strict-mcp-config');
    if (configs.length) args.push('--mcp-config', ...configs);
    // The first message names the conversation; later runs resume it with new settings.
    // A fork starts as a copy of another conversation (up to one of its turns) under its own id.
    if (session.hasConversation) args.push('--resume', session.nativeId);
    else if (session.forkOf?.nativeId) args.push('--resume', session.forkOf.nativeId, '--fork-session', '--session-id', session.nativeId, ...(session.forkOf.at ? ['--resume-session-at', session.forkOf.at] : []));
    else args.push('--session-id', session.nativeId);
    const command = this.binary();
    const env = childEnvironment(this.repo);
    for (const key of Object.keys(env)) if (/^(CLAUDECODE|CLAUDE_CODE_.*|CLAUDE_AGENT_SDK.*)$/.test(key)) delete env[key];
    // Claude Code keeps a copy of each file before it edits it, so a message's changes can be taken back (rewindFiles).
    env.CLAUDE_CODE_ENABLE_SDK_FILE_CHECKPOINTING = 'true';
    // Lets a question's options carry a small visual mockup, drawn in the question panel (ChatFlow.tsx).
    env.CLAUDE_CODE_QUESTION_PREVIEW_FORMAT = 'html';
    const child = spawn(command.file, [...command.args, ...args], { cwd: session.cwd, env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    chat.process = child;
    chat.canSteer = false;
    // Claude Code writes the next-message suggestion itself, as in Claude Desktop: the chat's own model, reading the
    // whole conversation, and silent when the next step is unclear. A refusal leaves the small suggester call (suggest).
    chat.nativeSuggest = false;
    chat.leadProcess = lead ? child : null;
    chat.leadMarked = lead && !!this.conductor.marked(session);
    const suggest = !!(this.suggester && this.suggestionsOn());
    // Marked as the answer is read, not a tick later: the first result can arrive in the same chunk of output.
    if (suggest || lead) this.control(chat, { subtype: 'initialize', ...(suggest ? { promptSuggestions: true } : {}), ...(lead ? { sdkMcpServers: [CONDUCTOR_SERVER] } : {}) }, undefined, () => { if (suggest && chat.process === child) chat.nativeSuggest = true; }).catch(() => {});
    let errors = '';
    // A message written as the CLI exits fails on the pipe; the exit below reports it, the service goes on.
    child.stdin.on('error', () => {});
    child.stderr.on('data', data => { errors = (errors + data).slice(-4000); });
    createInterface({ input: child.stdout }).on('line', line => {
      let event; try { event = JSON.parse(line); } catch { return; }
      try { this.handle(session, chat, event, child); } catch (error) { this.emit('service-error', error); }
    });
    child.on('error', error => this.failed(session, chat, child, error.message));
    child.on('exit', code => this.failed(session, chat, child, code ? (errors.trim().split('\n').slice(-3).join('\n') || say(`Claude Code stopped (${code}).`, `Claude Code durdu (${code}).`)) : null));
    return child;
  }
  failed(session, chat, child, message) {
    if (chat.process !== child) return;
    chat.process = null;
    this.release(session, chat);
    if (chat.working) {
      chat.working = false; chat.current = null; chat.prompt = null;
      if (message && !this.closed) this.push(session, chat, { role: 'error', text: message });
      if (!chat.stopRequested && !this.closed) this.sessions.nativeEvent(session, { kind: 'stop', by: { kind: 'system', reason: message ? 'error' : 'exit' } });
      if (chat.goal?.state === 'active') chat.goal = endGoal(chat.goal, 'stopped');
      this.sessions.nativeEvent(session, { kind: 'turn-interrupted' });
      // Stopped by an error, not by the user: the one thing that must not stay unnoticed.
      if (message && !this.closed && !chat.stopRequested) this.sessions.nativeEvent(session, { kind: 'attention', ask: 'error', text: say('The chat stopped with an error.', 'Sohbet hatayla durdu.') });
      // A crash does not start the next queued message by itself; "Send now" still does.
      if (!chat.sendNow) chat.paused = true;
      // Stop ended the CLI itself when it did not end the turn in time.
      if (!this.closed) this.afterStop(session, chat, this.stoppedTurn(session, chat));
      this.emitState(session, chat);
      this.drain(session, chat);
    }
  }
  /** What a CLI left waiting or running ends with it, whether it crashed or was closed on purpose. */
  release(session, chat) {
    for (const request of chat.pending.values()) this.setPermission(session, chat, request.messageId, 'expired');
    chat.pending.clear();
    for (const waiting of chat.controls.values()) { clearTimeout(waiting.timer); waiting.reject(new Error(say('Claude Code closed.', 'Claude Code kapandı.'))); }
    chat.controls.clear();
    chat.codex?.stopHelperWatch?.();
    if (stopHelpers(session)) this.sessions.changed(session);
    this.conductor?.releaseHelpers?.(session);
    // Background work ends with the process that ran it.
    for (const task of chat.tasks.values()) if (task.status === 'running') Object.assign(task, { status: 'stopped', endedAt: new Date().toISOString() });
    this.countTasks(session, chat);
    // What was being steered in was never read: it waits in the queue again.
    this.unsteer(chat);
  }
  /** The --mcp-config file for a chat limited to some MCP servers, or null when it may use all. */
  async claudeMcpFile(session) {
    const allow = this.mcpAllow(session);
    if (!allow) return null;
    const file = path.join(this.folder, 'mcp', `${session.id}.json`);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, JSON.stringify({ mcpServers: await claudeServers(allow, { cwd: session.cwd, home: this.home }) }, null, 2));
    return file;
  }
  write(chat, value) { const stdin = chat.process?.stdin; if (stdin?.writable) stdin.write(JSON.stringify(value) + '\n'); }

  /** `notice`: an [Atölye bildirimi] line (beyin-notify.mjs) that stays in the background. */
  async send(session, text, { notice = false, resumeInterrupted = false } = {}) {
    const message = String(text || '').trim();
    if (!message) throw new Error(say('Write a message first.', 'Önce bir mesaj yazın.'));
    if (message.length > 100000) throw new Error(say('Message is too large', 'Mesaj çok büyük'));
    const chat = await this.load(session);
    if (resumeInterrupted && (this.closed || !session.open || session.archived || !session.hasConversation || !session.nativeId || session.activity !== 'idle' || chat.working || chat.delivering)) return { sent: false };
    // While the agent works the message waits in the chat's queue; nothing reaches the model until its turn.
    if (chat.working || chat.delivering) return notice ? this.enqueueNotice(session, chat, message) : this.enqueue(session, chat, message);
    return this.deliver(session, chat, message, { notice, resumeInterrupted });
  }
  /** Starts a turn with this message. The queue resumes after it, even if Stop had paused it. */
  async deliver(session, chat, message, { notice = false, resumeInterrupted = false } = {}) {
    chat.paused = false; chat.suggestions = []; chat.suggestTurn = null; chat.stopRequested = false; chat.stopped = null; chat.selfStarted = false; chat.startsTurn = false;
    if (session.agent === 'codex') return this.sendCodex(session, chat, message, { notice, resumeInterrupted });
    if (!notice) this.goalSent(session, chat, message);
    chat.delivering = true;
    let content;
    try { await this.ensureProcess(session, chat); content = await messageContent(message); } finally { chat.delivering = false; }
    // Claude Code keeps this id for the message, so the conversation can be rewound to it (rewind).
    const entry = this.push(session, chat, { role: 'user', text: message, uuid: randomUUID(), ...(notice ? { notice: true } : {}) });
    chat.prompt = { uuid: entry.uuid, started: false };
    // A notice is not what the chat was asked to do: no title, goal or latest prompt from it.
    if (!notice) this.sessions.nativeEvent(session, { kind: 'prompt', text: message });
    chat.working = true; chat.turnStarted = Date.now(); chat.current = null;
    session.lastInputAt = new Date().toISOString();
    this.sessions.nativeEvent(session, { kind: 'turn-started' });
    this.emitState(session, chat);
    this.write(chat, { type: 'user', message: { role: 'user', content }, uuid: entry.uuid });
    session.hasConversation = true;
    return { sent: true };
  }
  async ensureProcess(session, chat) {
    if (!chat.process) chat.mcpConfig = await this.claudeMcpFile(session);
    if (!chat.process) this.spawnProcess(session, chat);
  }
  /**
   * Claude Code starts a turn by itself when background work reports back. It counts as work like any other:
   * the chat shows it (also after a question is answered), messages wait for it and Stop reaches it.
   * What a closed CLI still had in its pipe starts nothing.
   */
  selfStartedTurn(session, chat) {
    if (chat.working || !chat.process) return;
    chat.working = true; chat.selfStarted = true; chat.turnStarted = Date.now();
    chat.startsTurn = true;
    chat.suggestions = []; chat.suggestTurn = null; chat.stopped = null;
    this.sessions.nativeEvent(session, { kind: 'turn-started' });
    this.emitState(session, chat);
  }

  async sendCodex(session, chat, message, { notice = false, resumeInterrupted = false } = {}) {
    this.push(session, chat, { role: 'user', text: message, ...(notice ? { notice: true } : {}) });
    if (!notice) this.sessions.nativeEvent(session, { kind: 'prompt', text: message });
    chat.working = true; chat.turnStarted = Date.now();
    session.lastInputAt = new Date().toISOString();
    this.sessions.nativeEvent(session, { kind: 'turn-started' });
    this.emitState(session, chat);
    try { await this.codex.send(session, chat, message, { resumeOnly: resumeInterrupted }); }
    catch (error) {
      chat.working = false;
      if (chat.queue.length) chat.paused = true;
      this.push(session, chat, { role: 'error', text: error.message });
      this.sessions.nativeEvent(session, { kind: 'turn-interrupted' });
      this.emitState(session, chat);
      return { sent: false, error: error.message };
    }
    session.hasConversation = true;
    return { sent: true };
  }

  // ── Message queue and steering ──
  // Adapted from Genex Desktop (MIT, genex.games): src/renderer/chat/pending-sends.ts and the
  // "Steering the chat's turn" rules of docs/conversation-coordinator.md. Messages sent while the
  // agent works wait here in order and start their own turn when the running one ends; the user
  // can edit or remove them, send one now (Stop, then that message), or steer one into the turn.
  enqueue(session, chat, text) {
    if (chat.queue.length >= QUEUE_LIMIT) throw new Error(say(`At most ${QUEUE_LIMIT} messages can wait.`, `En fazla ${QUEUE_LIMIT} mesaj bekleyebilir.`));
    const item = { id: randomUUID(), text, at: new Date().toISOString(), state: 'queued' };
    chat.queue.push(item);
    session.lastInputAt = new Date().toISOString();
    this.save(session, chat);
    this.emitState(session, chat);
    return { queued: true, id: item.id };
  }
  /**
   * A notice for a busy chat waits in the background. Notices waiting together go as one message, one line each.
   */
  enqueueNotice(session, chat, text) {
    const waiting = chat.queue.find(entry => entry.notice && entry.state === 'queued');
    if (!waiting && chat.queue.length >= QUEUE_LIMIT) throw new Error(say(`At most ${QUEUE_LIMIT} messages can wait.`, `En fazla ${QUEUE_LIMIT} mesaj bekleyebilir.`));
    if (waiting) waiting.text = `${waiting.text}\n${text}`;
    else chat.queue.push({ id: randomUUID(), text, at: new Date().toISOString(), state: 'queued', notice: true });
    this.save(session, chat);
    this.emitState(session, chat);
    return { queued: true, notice: true, id: (waiting || chat.queue.at(-1)).id };
  }
  /** Remove just this chat's lines from Beyin's saved queue when its link is cut. */
  async dropNoticesFrom(beyin, id) {
    const chat = await this.load(beyin);
    const shortId = id.slice(0, 8);
    let changed = false;
    chat.queue = chat.queue.flatMap(item => {
      if (!item.notice) return [item];
      const lines = item.text.split('\n');
      const keep = lines.filter(line => noticeLines(line)?.[0]?.id !== shortId);
      if (keep.length === lines.length) return [item];
      changed = true;
      return keep.length ? [{ ...item, text: keep.join('\n') }] : [];
    });
    if (changed) { this.emitState(beyin, chat); await this.flush(beyin.id); }
  }
  /** After a turn: the message chosen with "Send now", else the oldest waiting one unless Stop paused the queue. */
  drain(session, chat) {
    if (chat.working || chat.delivering || this.closed || chat.pending.size) return;
    const forced = chat.sendNow; chat.sendNow = null;
    if (chat.paused && !forced) return;
    const item = forced ? chat.queue.find(entry => entry.id === forced) : chat.queue.find(entry => entry.state === 'queued');
    if (!item) return;
    this.deliverQueued(session, chat, item).catch(error => {
      this.push(session, chat, { role: 'error', text: error.message });
      this.emitState(session, chat);
    });
  }
  /** Takes a waiting message out of the queue and starts its turn; if that fails it waits again, first, and the queue pauses. */
  async deliverQueued(session, chat, item) {
    chat.queue = chat.queue.filter(entry => entry !== item);
    this.save(session, chat); this.emitState(session, chat);
    try { return await this.deliver(session, chat, item.text, { notice: !!item.notice }); }
    catch (error) {
      if (!chat.queue.some(entry => entry.id === item.id)) chat.queue.unshift({ ...item, state: 'queued' });
      chat.paused = true;
      this.save(session, chat); this.emitState(session, chat);
      throw error;
    }
  }
  async queueAction(session, { action, id, text } = {}) {
    const chat = await this.load(session);
    const item = chat.queue.find(entry => entry.id === id);
    if (!item) throw new Error(say('This message is no longer waiting.', 'Bu mesaj artık beklemiyor.'));
    if (item.state !== 'queued') throw new Error(say('This message is already being handed to the agent.', 'Bu mesaj ajana iletiliyor; artık değiştirilemez.'));
    if (item.notice && action !== 'remove') throw new Error(say('A Workshop notice goes to the agent by itself.', 'Atölye bildirimi ajana kendiliğinden gider.'));
    if (action === 'edit') {
      const value = String(text || '').trim();
      if (!value) throw new Error(say('Write a message first.', 'Önce bir mesaj yazın.'));
      if (value.length > 100000) throw new Error(say('Message is too large', 'Mesaj çok büyük'));
      item.text = value;
    } else if (action === 'remove') chat.queue = chat.queue.filter(entry => entry !== item);
    else if (action === 'send') {
      // Idle: it goes now. Working: the turn stops and this message runs next, ahead of the rest.
      if (!chat.working && !chat.delivering) return this.deliverQueued(session, chat, item);
      chat.queue = [item, ...chat.queue.filter(entry => entry !== item)];
      chat.sendNow = item.id; chat.paused = false;
      await this.stopTurn(session, chat);
    } else if (action === 'steer') await this.steer(session, chat, item);
    else throw new Error(say('Unknown queue action.', 'Bilinmeyen kuyruk işlemi.'));
    this.save(session, chat);
    this.emitState(session, chat);
    return { queue: chat.queue };
  }
  /** Hands a queued message to the running turn: Claude Code reads it at its next tool result, Codex takes it with turn/steer. */
  async steer(session, chat, item) {
    if (!this.canSteer(session, chat)) throw new Error(say('The agent cannot take a message during this turn. Use Send now instead.', 'Ajan bu turda araya mesaj alamıyor. Bunun yerine "Şimdi gönder"i kullanın.'));
    if (session.agent === 'codex') {
      item.state = 'steering'; this.emitState(session, chat);
      try { await this.codex.steer(chat, item.text); }
      catch (error) { item.state = 'queued'; throw error; }
      chat.queue = chat.queue.filter(entry => entry !== item);
      this.steered(session, chat, item);
      return;
    }
    item.state = 'steering';
    // `priority: next` folds it in at the next tool result, or runs it right after the answer being written.
    this.write(chat, { type: 'user', message: { role: 'user', content: await messageContent(item.text) }, parent_tool_use_id: null, priority: 'next', uuid: item.id, origin: { kind: 'human' }, session_id: session.nativeId || '' });
  }
  /** The agent read a steered message: it joins the conversation where it was read. */
  steered(session, chat, item) {
    this.push(session, chat, { role: 'user', text: item.text, steered: true, ...(session.agent === 'codex' ? {} : { uuid: item.id }) });
    this.sessions.nativeEvent(session, { kind: 'prompt', text: item.text });
    session.lastInputAt = new Date().toISOString();
  }
  lifecycle(session, chat, event) {
    // The turn's own prompt: Claude Code may drop it before starting it (Stop right after Send).
    if (chat.prompt && event.command_uuid === chat.prompt.uuid) {
      if (event.state === 'started') chat.prompt.started = true;
      else if (['discarded', 'refused', 'cancelled'].includes(event.state) && !chat.prompt.started && chat.working) this.withdrawn(session, chat);
      return;
    }
    const item = chat.queue.find(entry => entry.id === String(event.command_uuid || '') && entry.state === 'steering');
    if (!item) return;
    if (event.state === 'started') {
      // Read mid-turn, or as a follow-up turn after a result that was held back for it.
      chat.queue = chat.queue.filter(entry => entry !== item);
      if (!chat.queue.some(entry => entry.state === 'steering')) { clearTimeout(chat.steerStall); chat.steerStall = null; chat.deferred = null; }
      this.steered(session, chat, item);
    } else if (['discarded', 'refused', 'cancelled'].includes(event.state)) item.state = 'queued';
    else return;
    this.save(session, chat);
    this.emitState(session, chat);
    // A held-back result ends the turn once nothing it waited for is left.
    if (chat.deferred && !chat.queue.some(entry => entry.state === 'steering')) { const deferred = chat.deferred; this.unsteer(chat); this.finished(session, chat, deferred); }
  }
  /** Steered messages that were never read wait in the queue again. */
  unsteer(chat) {
    clearTimeout(chat.steerStall); chat.steerStall = null; chat.deferred = null;
    for (const item of chat.queue) if (item.state === 'steering') item.state = 'queued';
  }

  handle(session, chat, event, child = chat.process) {
    if (event.type === 'system' && event.subtype === 'init') {
      if (event.session_id && event.session_id !== session.nativeId) { session.nativeId = event.session_id; this.sessions.changed(session); }
      if (event.model && event.model !== chat.modelName) { chat.modelName = event.model; this.save(session, chat); }
      // Auto mode needs a model that supports it; the CLI falls back to asking otherwise.
      chat.activeMode = event.permissionMode || null;
      chat.canSteer = Array.isArray(event.capabilities) && event.capabilities.includes(STEER_CAPABILITY);
      if (Array.isArray(event.mcp_servers)) chat.mcp = event.mcp_servers.map(server => ({ name: String(server.name), status: String(server.status || '') }));
      this.emitState(session, chat);
      return;
    }
    if (event.type === 'system' && event.subtype === 'commands_changed' && Array.isArray(event.commands)) return void this.setCommands(session, event.commands);
    if (event.type === 'rate_limit_event') {
      const windows = event.rate_limit_info?.unifiedWindows || {};
      const list = Object.entries(windows).filter(([, value]) => typeof value?.utilization === 'number').map(([id, value]) => ({ id, utilization: value.utilization, resetsAt: value.resetsAt ? value.resetsAt * 1000 : null }));
      if (list.length) void this.setLimits('claude', list);
      // A refused request says when the limit opens again: the turn that ends now waits for it (waitForLimit).
      if (event.rate_limit_info?.status === 'rejected' && event.rate_limit_info.resetsAt) chat.limitResets = event.rate_limit_info.resetsAt * 1000;
      return;
    }
    if (event.type === 'control_request') return event.request?.subtype === 'mcp_message' ? void this.mcpMessage(session, chat, event, child) : this.controlRequest(session, chat, event);
    if (event.type === 'control_response') return this.controlAnswer(chat, event.response);
    if (event.type === 'prompt_suggestion') return this.nativeSuggestion(session, chat, event.suggestion);
    if (event.type === 'command_lifecycle') return this.lifecycle(session, chat, event);
    // Sub-agents the agent hands work to are drawn in the Work net (helpers.mjs).
    if (session.agent === 'claude') for (const item of helperEvents(event)) this.sessions.helperEvent(session, item);
    if (event.type === 'system' && (TASK_EVENTS.has(event.subtype) || event.subtype === 'background_tasks_changed')) return void this.taskEvent(session, chat, event);
    if (event.parent_tool_use_id) return void this.taskSteps(session, chat, event); // A sub-agent's own steps; its result arrives on the Task tool.
    if (event.type === 'stream_event') return this.streamEvent(session, chat, event.event);
    if (event.type === 'assistant') return this.assistantEvent(session, chat, event.message, event.uuid);
    if (event.type === 'user' && event.isSynthetic && chat.goal?.state === 'active') { const reason = goalFeedback(event.message); if (reason !== null) return this.goalTurn(session, chat, reason); }
    if (event.type === 'user') return this.toolResults(session, chat, event.message, event.tool_use_result ?? event.toolUseResult);
    if (event.type === 'result') return this.finished(session, chat, event);
  }
  assistantMessage(session, chat, id) {
    if (chat.current?.messageId === id) return chat.current.message;
    const message = this.push(session, chat, { role: 'assistant', blocks: [] }, false);
    chat.current = { messageId: id, message, indexes: new Map() };
    return message;
  }
  streamEvent(session, chat, event) {
    if (!event) return;
    if (event.type === 'message_start') { this.selfStartedTurn(session, chat); this.assistantMessage(session, chat, event.message?.id || randomUUID()); return; }
    const current = chat.current;
    if (!current) return;
    const { message } = current;
    if (event.type === 'content_block_start') {
      const source = event.content_block || {};
      const block = source.type === 'tool_use' ? { type: 'tool', id: source.id, name: source.name, input: null, partial: '', done: false }
        : source.type === 'thinking' || source.type === 'redacted_thinking' ? { type: 'thinking', text: source.thinking || '' }
        : { type: 'text', text: source.text || '' };
      message.blocks.push(block);
      current.indexes.set(event.index, message.blocks.length - 1);
      if (block.type === 'tool') chat.tools.set(block.id, { message, index: message.blocks.length - 1 });
    } else if (event.type === 'content_block_delta') {
      const block = message.blocks[current.indexes.get(event.index)];
      const delta = event.delta || {};
      if (!block) return;
      if (delta.type === 'text_delta') block.text += delta.text;
      else if (delta.type === 'thinking_delta') block.text += delta.thinking;
      else if (delta.type === 'input_json_delta' && block.type === 'tool') block.partial += delta.partial_json;
    } else if (event.type === 'content_block_stop') {
      const block = message.blocks[current.indexes.get(event.index)];
      if (block?.type === 'tool' && block.input === null) { try { block.input = JSON.parse(block.partial || '{}'); } catch { block.input = {}; } }
      if (block?.type === 'tool') this.doing(session, block.name, block.input);
      if (block) delete block.partial;
    } else return;
    this.emitMessage(session, chat, message, event.type === 'content_block_delta');
  }
  // Full blocks arrive after streaming; they fill anything the stream did not carry.
  assistantEvent(session, chat, source, entry) {
    if (!source) return;
    if (source.usage) chat.lastUsage = source.usage;
    const message = this.assistantMessage(session, chat, source.id || randomUUID());
    // The conversation's own record of this answer: a fork can stop right after it (--resume-session-at).
    if (typeof entry === 'string' && entry) message.entry = entry;
    for (const item of source.content || []) {
      if (item.type === 'tool_use') {
        const known = chat.tools.get(item.id);
        if (known) { known.message.blocks[known.index].input = item.input; delete known.message.blocks[known.index].partial; }
        else { message.blocks.push({ type: 'tool', id: item.id, name: item.name, input: item.input, done: false }); chat.tools.set(item.id, { message, index: message.blocks.length - 1 }); this.doing(session, item.name, item.input); }
      } else if (item.type === 'text' && !message.blocks.some(block => block.type === 'text' && block.text)) message.blocks.push({ type: 'text', text: item.text });
    }
    this.emitMessage(session, chat, message);
  }
  toolResults(session, chat, source, detail) {
    const results = (Array.isArray(source?.content) ? source.content : []).filter(item => item.type === 'tool_result');
    for (const item of results) {
      const known = chat.tools.get(item.tool_use_id);
      if (!known) continue;
      const block = known.message.blocks[known.index];
      block.result = clip(textOf(item.content), 12000); block.isError = !!item.is_error; block.done = true;
      // The structured result belongs to the event, so it is only certain when the event carries one result.
      const patch = results.length === 1 && !item.is_error ? patchOf(block.name, detail) : null;
      if (patch) block.patch = patch;
      this.emitMessage(session, chat, known.message);
      // Read names its picture itself; the card draws it from that path.
      if (block.name !== 'Read') void this.toolImages(session, chat, known.message, block, item.content);
    }
  }
  /** A picture in a tool's result (a screenshot, an MCP tool's image) shows in the tool's card. */
  async toolImages(session, chat, message, block, content) {
    const images = await saveToolImages(this.folder, session.id, block.id, content).catch(() => []);
    if (!images.length || this.chats.get(session.id) !== chat) return;
    block.images = images;
    this.emitMessage(session, chat, message);
  }
  /**
   * Background work inside the chat, for its tasks pane (Claude Code's "Background tasks"): sub-agents, shell
   * commands and workflows, from the CLI's task events. `background_tasks_changed` is the full set of live
   * background tasks, so a missed end event cannot leave a task running.
   */
  taskEvent(session, chat, event) {
    const now = new Date().toISOString();
    const known = id => chat.tasks.get(id) || { id, type: 'task', kind: null, description: '', prompt: '', toolUseId: null, background: false, status: 'running', startedAt: now, endedAt: null, summary: '', lastTool: null, usage: null, hidden: false };
    const keep = task => { chat.tasks.delete(task.id); chat.tasks.set(task.id, task); };
    if (event.subtype === 'background_tasks_changed') {
      const live = new Map((Array.isArray(event.tasks) ? event.tasks : []).filter(task => task?.task_id).map(task => [String(task.task_id), task]));
      for (const [id, entry] of live) { const task = known(id); Object.assign(task, { type: String(entry.task_type || task.type), kind: entry.subagent_type ? String(entry.subagent_type) : task.kind, description: String(entry.description || task.description), background: true, hidden: !!entry.ambient }); if (!chat.tasks.has(id)) keep(task); }
      for (const task of chat.tasks.values()) if (task.background && task.status === 'running' && !live.has(task.id)) Object.assign(task, { status: 'completed', endedAt: task.endedAt || now });
    } else {
      const id = String(event.task_id || '');
      if (!id) return;
      const task = known(id), fresh = !chat.tasks.has(id);
      if (event.subtype === 'task_started') Object.assign(task, { type: String(event.task_type || (event.subagent_type ? 'local_agent' : 'task')), kind: event.subagent_type ? String(event.subagent_type) : null, description: clip(String(event.description || ''), 300), prompt: clip(String(event.prompt || ''), 4000), toolUseId: event.tool_use_id || null, background: !!event.is_backgrounded, status: 'running', startedAt: now, endedAt: null, hidden: !!(event.skip_transcript || event.ambient) });
      if (event.subtype === 'task_progress') Object.assign(task, { usage: event.usage || task.usage, lastTool: event.last_tool_name || task.lastTool, ...(event.summary ? { summary: clip(String(event.summary), 400) } : {}), ...(event.description && !task.description ? { description: clip(String(event.description), 300) } : {}) });
      if (event.subtype === 'task_updated') {
        const patch = event.patch || {};
        if (patch.status) task.status = TASK_STATES[patch.status] || task.status;
        if (patch.description) task.description = clip(String(patch.description), 300);
        if (patch.is_backgrounded !== undefined) task.background = !!patch.is_backgrounded;
        if (patch.error) task.summary = clip(String(patch.error), 400);
        if (task.status !== 'running') task.endedAt ||= now;
      }
      if (event.subtype === 'task_notification') Object.assign(task, { status: TASK_STATES[event.status] || 'completed', endedAt: now, summary: clip(String(event.summary || task.summary || ''), 2000), toolUseId: task.toolUseId || event.tool_use_id || null });
      if (fresh) keep(task);
    }
    // The newest tasks stay; finished ones leave first.
    while (chat.tasks.size > TASKS_KEPT) { const old = [...chat.tasks.values()].find(task => task.status !== 'running') || chat.tasks.values().next().value; chat.tasks.delete(old.id); }
    this.countTasks(session, chat);
    this.save(session, chat);
    this.emitState(session, chat);
  }
  /** The tasks the chat's "running in the background" chip counts, on the session: its logo shows them on every list, also while the chat is not open. */
  countTasks(session, chat) {
    const count = [...chat.tasks.values()].filter(task => task.status === 'running' && !task.hidden).length;
    if ((session.backgroundTasks || 0) === count) return;
    session.backgroundTasks = count;
    this.sessions.changed(session);
  }
  /** What a sub-agent says and does, for its row in the tasks pane: the newest steps, each tool with how it ended. */
  taskSteps(session, chat, event) {
    if (event.type !== 'assistant' && event.type !== 'user') return;
    const task = [...chat.tasks.values()].find(item => item.toolUseId === event.parent_tool_use_id);
    const content = event.message?.content;
    if (!task || !Array.isArray(content)) return;
    const steps = task.steps ||= [];
    for (const item of content) {
      if (event.type === 'user') {
        const step = item.type === 'tool_result' && steps.find(entry => entry.id === item.tool_use_id);
        if (step) step.state = item.is_error ? 'failed' : 'done';
      } else if (item.type === 'tool_use' && !steps.some(entry => entry.id === item.id)) steps.push({ id: item.id, tool: String(item.name || ''), detail: clip(stepDetail(item.input), 200), state: 'running' });
      else if (item.type === 'text' && item.text?.trim()) steps.push({ id: randomUUID(), text: clip(item.text.trim(), 600) });
    }
    if (steps.length > TASK_STEPS_KEPT) steps.splice(0, steps.length - TASK_STEPS_KEPT);
    this.save(session, chat);
    this.emitState(session, chat);
  }
  /**
   * Claude Code's side question (/btw, Ctrl+;): a quick answer that can read the conversation so far and adds
   * nothing to it. `history` holds the side chat's earlier questions and answers; nothing is saved.
   */
  async sideQuestion(session, { question, history } = {}) {
    const text = String(question || '').trim();
    if (!text) throw new Error(say('Write a question first.', 'Önce bir soru yazın.'));
    if (session.agent !== 'claude') throw new Error(say('Side questions work in Claude Code chats.', 'Yan soru Claude Code sohbetlerinde çalışır.'));
    const chat = await this.load(session);
    await this.ensureProcess(session, chat);
    const past = (Array.isArray(history) ? history : []).filter(item => typeof item?.question === 'string' && typeof item?.response === 'string').slice(-10).map(({ question: asked, response }) => ({ question: asked.slice(0, 20000), response: response.slice(0, 20000) }));
    const answer = await this.control(chat, { subtype: 'side_question', question: text.slice(0, 20000), history: past }, 180000);
    return { response: typeof answer.response === 'string' ? answer.response : null };
  }
  /**
   * Forking, as `claude --resume --fork-session` does: a new chat goes on from a copy of this conversation, the
   * whole of it or up to just before one of the user's messages (whose text then waits in the new chat's box).
   * Both chats work on the same files.
   */
  async forkPlan(session, { messageId } = {}) {
    if (session.agent !== 'claude') throw new Error(say('Only Claude Code chats can be forked.', 'Yalnız Claude Code sohbetleri çatallanabilir.'));
    const chat = await this.load(session);
    if (chat.working) throw new Error(say('Wait until the agent finishes, then fork.', 'Ajan bitirene kadar bekleyin, sonra çatallayın.'));
    if (!session.hasConversation) throw new Error(say('There is nothing to fork yet.', 'Henüz çatallanacak bir şey yok.'));
    let kept = chat.messages, draft = '';
    if (messageId) {
      const at = chat.messages.findIndex(message => message.id === messageId && message.role === 'user');
      if (at < 0) throw new Error(say('That message is no longer in the chat.', 'O mesaj artık sohbette yok.'));
      kept = chat.messages.slice(0, at); draft = chat.messages[at].text || '';
    }
    const entry = messageId ? [...kept].reverse().find(message => message.role === 'assistant' && message.entry)?.entry || null : null;
    // Answers from before forks were possible carry no record to stop at.
    if (messageId && kept.some(message => message.role === 'assistant') && !entry) throw new Error(say('This chat can only be forked as a whole from here.', 'Bu sohbet buradan yalnız bütünüyle çatallanabilir.'));
    const pending = message => message.role === 'permission' && message.permission?.status === 'pending' ? { ...message, permission: { ...message.permission, status: 'expired' } } : message;
    return { messages: kept.map(pending), forkOf: kept.length ? { nativeId: session.nativeId, at: entry } : null, draft };
  }
  /** A new chat's first messages (a fork's copy), saved before it opens. */
  async seed(session, messages) {
    const chat = this.chat(session);
    chat.loaded = Promise.resolve();
    chat.messages = JSON.parse(JSON.stringify(messages));
    for (const message of chat.messages) for (const [index, block] of (message.blocks || []).entries()) if (block.type === 'tool') chat.tools.set(block.id, { message, index });
    await this.flush(session.id);
  }
  /**
   * Back after a long break (Claude Code's recap): one line on what happened since `since`. The small model
   * writes it when AI summaries are on; otherwise the line counts the turns and quotes the last answer.
   */
  async recap(session, { since = 0 } = {}) {
    const chat = await this.load(session);
    const after = beyinShown(chat.messages, { working: chat.working }).filter(message => Date.parse(message.at) > since);
    const answers = after.filter(message => message.role === 'assistant' && message.blocks?.some(block => block.type === 'text' && block.text.trim()));
    if (!answers.length) return { text: null };
    const said = message => message.role === 'user' ? `Kullanıcı: ${message.text}` : message.role === 'assistant' ? `Ajan: ${message.blocks.filter(block => block.type === 'text').map(block => block.text).join('\n')}` : '';
    const written = await Promise.resolve(this.recapper?.(after.map(said).filter(Boolean).join('\n\n').slice(-6000))).catch(() => null);
    if (written) return { text: written };
    const turns = after.filter(message => message.role === 'user').length;
    const last = answerTail(answers.at(-1).blocks.filter(block => block.type === 'text').map(block => block.text).join('\n'));
    return { text: say(`${Math.max(1, turns)} turn(s) finished. Last: ${last}`, `${Math.max(1, turns)} tur bitti. Son durum: ${last}`) };
  }
  /** Waits for the usage limit to open, then sends the chat on (its queue first, else "carry on"). */
  waitForLimit(session, chat, until) {
    clearTimeout(chat.limitTimer);
    chat.limit = { until };
    chat.limitTimer = setTimeout(() => this.limitOpened(session, chat), Math.max(1000, until + LIMIT_MARGIN_MS - Date.now()));
    chat.limitTimer.unref?.();
    this.save(session, chat);
    this.emitState(session, chat);
  }
  limitOpened(session, chat) {
    clearTimeout(chat.limitTimer); chat.limitTimer = null;
    if (!chat.limit || this.chats.get(session.id) !== chat || this.closed) return;
    chat.limit = null;
    this.save(session, chat);
    if (chat.working || chat.delivering) { this.emitState(session, chat); return; }
    if (chat.queue.some(entry => entry.state === 'queued')) { chat.paused = false; this.emitState(session, chat); this.drain(session, chat); return; }
    this.deliver(session, chat, LIMIT_PROMPT).catch(error => { this.push(session, chat, { role: 'error', text: error.message }); this.emitState(session, chat); });
  }
  /** The waiting line's buttons: try now, or stop waiting. */
  async limitAction(session, { action } = {}) {
    const chat = await this.load(session);
    if (!chat.limit) return { waiting: false };
    if (action === 'now') this.limitOpened(session, chat);
    else { clearTimeout(chat.limitTimer); chat.limit = null; this.save(session, chat); this.emitState(session, chat); }
    return { waiting: false };
  }
  /** The tasks pane's actions: stop a task, read the end of a shell's output, or move running work to the background (Ctrl+B). */
  async task(session, { action, taskId, toolUseId } = {}) {
    const chat = await this.load(session);
    if (session.agent !== 'claude' || !chat.process) throw new Error(say('Claude Code is not running in this chat.', 'Bu sohbette Claude Code çalışmıyor.'));
    if (action === 'stop') { await this.control(chat, { subtype: 'stop_task', task_id: String(taskId || '') }); return { stopped: true }; }
    if (action === 'output') { const answer = await this.control(chat, { subtype: 'get_task_output', task_id: String(taskId || '') }); return { output: String(answer.output || '') }; }
    if (action === 'background') { const answer = await this.control(chat, { subtype: 'background_tasks', ...(toolUseId ? { tool_use_id: String(toolUseId) } : {}) }); return { backgrounded: answer.backgrounded ?? true }; }
    throw new Error(say('Unknown task action.', 'Bilinmeyen görev işlemi.'));
  }
  async setCommands(session, commands) {
    const shared = await this.sharedState();
    const list = commands.filter(item => item?.name && !String(item.name).startsWith('__')).map(item => ({ name: String(item.name), description: firstSentence(item.description), hint: String(item.argumentHint || ''), builtin: !!item.builtin })).slice(0, 300);
    if (JSON.stringify(list) === JSON.stringify(shared.commands[session.agent])) return;
    shared.commands[session.agent] = list;
    void this.saveShared();
    this.emit('commands', { agent: session.agent, commands: list });
  }
  finished(session, chat, event) {
    // A message steered in during the final answer runs as a follow-up turn of the same session:
    // this result waits until the CLI starts it (or drops it, or stalls), so the chat stays working.
    if (session.agent !== 'codex' && !chat.deferred && chat.queue.some(entry => entry.state === 'steering')) {
      chat.deferred = event; chat.current = null;
      chat.steerStall = setTimeout(() => { const deferred = chat.deferred; this.unsteer(chat); chat.paused = true; if (deferred && chat.working) this.finished(session, chat, deferred); }, STEER_STALL_MS);
      chat.steerStall.unref?.();
      return;
    }
    chat.deferred = null;
    // Context in use after this turn: what the last request sent plus what it wrote. The result's own
    // usage adds up every request of the turn, so without iterations the last assistant message's is used.
    const request = event.usage?.iterations?.at?.(-1) || chat.lastUsage;
    chat.lastUsage = null;
    const window = Object.values(event.modelUsage || {}).map(model => model?.contextWindow).find(Boolean);
    if (request && window) chat.context = { used: (request.input_tokens || 0) + (request.cache_read_input_tokens || 0) + (request.cache_creation_input_tokens || 0) + (request.output_tokens || 0), window };
    chat.working = false; chat.current = null; chat.prompt = null;
    const seconds = chat.turnStarted ? Math.round((Date.now() - chat.turnStarted) / 1000) : null;
    // What the turn cost, for the Work net: its time, Claude's own cost estimate and the tokens it used.
    // Codex reports a running total for the thread, so its turn is the part since the last turn ended.
    const tokens = session.agent === 'codex' ? Math.max(0, (chat.tokensTotal || 0) - (chat.tokensCounted || 0)) : (event.usage?.input_tokens || 0) + (event.usage?.cache_creation_input_tokens || 0) + (event.usage?.output_tokens || 0);
    if (session.agent === 'codex') chat.tokensCounted = chat.tokensTotal || 0;
    this.sessions.addSpend?.(session.id, { ms: chat.turnStarted ? Date.now() - chat.turnStarted : 0, usd: this.turnCost(session, chat, event.total_cost_usd), tokens });
    const stop = this.stoppedTurn(session, chat);
    this.goalEnded(session, chat);
    // A prompt stopped before any answer goes back to the message box instead (afterStop).
    if (event.subtype && event.subtype !== 'success' && stop?.answered !== false) this.push(session, chat, { role: 'error', text: event.subtype === 'error_during_execution' ? say('The turn was stopped.', 'Tur durduruldu.') : say(`Claude Code ended the turn: ${event.subtype}`, `Claude Code turu bitirdi: ${{ error_max_turns: 'adım sınırına ulaştı', error_max_budget_usd: 'bütçe sınırına ulaştı', error_max_structured_output_retries: 'yanıt biçimi tutturulamadı' }[event.subtype] || event.subtype}`) });
    const last = [...chat.messages].reverse().find(message => message.role === 'assistant');
    if (last) { last.seconds = seconds; this.emitMessage(session, chat, last); }
    const notice = lastNoticeTurn(chat.messages);
    const visible = notice && beyinShown(notice);
    const answer = visible ? visible.findLast(message => message.role === 'assistant') : last;
    const preview = answer ? answerTail(answer.blocks.filter(block => block.type === 'text').map(block => block.text).join('\n')) : '';
    // A notice turn that shows nothing ends in the background: no unread mark, sound, notification or new preview.
    const quiet = visible?.length === 0;
    this.sessions.nativeEvent(session, { kind: 'turn-completed', id: event.uuid || randomUUID(), ...(quiet ? { quiet: true } : { text: say('The agent finished its turn. Review the result.', 'Ajan işini bitirdi. Sonucu inceleyin.'), preview }) });
    this.afterStop(session, chat, stop);
    // Hit the usage limit: as in Claude Code, the chat waits until it opens and carries on by itself.
    const limited = !stop && (event.is_error || (event.subtype && event.subtype !== 'success')) && (chat.limitResets > Date.now() - LIMIT_MARGIN_MS || event.api_error_status === 429 || LIMIT_TEXT.test(String(event.result || '')));
    if (limited) this.waitForLimit(session, chat, chat.limitResets > Date.now() - LIMIT_MARGIN_MS ? chat.limitResets : Date.now() + LIMIT_FALLBACK_MS);
    chat.limitResets = 0;
    this.emitState(session, chat);
    if (!notice && (!event.subtype || event.subtype === 'success')) this.suggest(session, chat, last);
    // Settings changed during the turn take effect on the next message.
    if (chat.restartAfterTurn) { chat.restartAfterTurn = false; this.restart(chat, session); }
    // The next queued message (or the one chosen with "Send now") starts its own turn.
    setImmediate(() => this.drain(session, chat));
  }

  /**
   * This turn's part of Claude's cost estimate. A result reports the conversation's running total, restored on
   * resume and restarted by /clear. Earlier versions added these totals up, so a chat seen for the first time
   * since then takes the reported total as its whole spend.
   */
  turnCost(session, chat, total) {
    // A crash's last result may carry zero; the total it would hide comes back with the next result.
    if (!Number.isFinite(total) || total <= 0) return 0;
    const seen = chat.costSeen;
    chat.costSeen = total;
    if (!Number.isFinite(seen) && session.spend) session.spend.usd = 0;
    return Number.isFinite(seen) && total >= seen ? total - seen : total;
  }

  /** Asks for the likely next message once a turn ends quietly; a newer turn or a waiting queue drops it. */
  suggest(session, chat, last) {
    if (!this.suggester || chat.queue.length || !last) return;
    const answer = last.blocks.filter(block => block.type === 'text').map(block => block.text).join('\n').trim();
    if (!answer) return;
    if (chat.nativeSuggest) {
      // Claude Code sends its own after this result (nativeSuggestion), but skips a chat's first answers and turns
      // that wrote much to the prompt cache. What the agent asked still gets an answer, from the small call.
      const turn = chat.suggestTurn = chat.nativeTurn = randomUUID();
      if (AGENT_ASKED.test(answer)) setTimeout(() => { if (chat.suggestTurn === turn) this.smallSuggestion(session, chat, answer); }, this.suggestWait).unref?.();
      return;
    }
    this.smallSuggestion(session, chat, answer);
  }
  smallSuggestion(session, chat, answer) {
    const asked = [...chat.messages].reverse().find(message => message.role === 'user')?.text || '';
    const turn = chat.suggestTurn = randomUUID();
    Promise.resolve(this.suggester(`Kullanıcı: ${asked.slice(0, 1500)}\n\nAjan: ${answer.slice(-4500)}`)).catch(() => []).then(list => {
      if (chat.suggestTurn !== turn || chat.working || this.chats.get(session.id) !== chat || !list?.length) return;
      chat.suggestions = list.slice(0, 1); this.emitState(session, chat);
    });
  }

  /** Claude Code's suggestion for the turn that just ended; a newer turn, an offer or the Settings switch drops it. */
  nativeSuggestion(session, chat, text) {
    if (!chat.suggestTurn || chat.suggestTurn !== chat.nativeTurn || chat.working || chat.queue.length || !this.suggestionsOn()) return;
    const list = suggestionsFrom(text);
    if (!list.length) return;
    chat.suggestTurn = null;
    chat.suggestions = list.slice(0, 1); this.emitState(session, chat);
  }

  /** A message that waits faded in the chat's empty message box, like a suggestion (a returned team task's note). */
  offer(session, text) {
    const chat = this.chat(session);
    chat.suggestions = [text]; chat.suggestTurn = null;
    this.emitState(session, chat);
  }

  /**
   * A message for the chat tools (conductor.mjs), from the Claude Code this chat started with them.
   * A tool runs only during the chat's turn; Beyin's own tools only while it is still marked. What another process sends gets no tools.
   */
  async mcpMessage(session, chat, event, child) {
    const respond = response => { if (chat.process === child) this.write(chat, { type: 'control_response', response }); };
    if (!this.conductor || event.request.server_name !== CONDUCTOR_SERVER || !child || chat.leadProcess !== child) return respond({ subtype: 'error', request_id: event.request_id, error: 'Not supported by Tevhid AI Atölye' });
    const marked = !!chat.leadMarked && !!this.conductor.marked(session);
    const refusal = () => chat.leadMarked && !this.conductor.marked(session) ? say('This chat is no longer the Beyin chat.', 'Bu sohbet artık Beyin sohbeti değil.')
      : chat.process !== child ? say('This Claude Code run has ended.', 'Bu Claude Code çalışması bitti.')
      : !chat.working ? say('The Workshop tools work only during your turn.', 'Atölye araçları yalnızca senin turunda çalışır.') : null;
    const answer = await conductorMessage(event.request.message, { refusal, tools: toolsFor(marked, this.conductor.browser), run: (name, args) => this.conductor.run(session, name, args) }).catch(error => ({ jsonrpc: '2.0', id: event.request.message?.id, error: { code: -32603, message: error.message } }));
    respond({ subtype: 'success', request_id: event.request_id, response: { mcp_response: answer || {} } });
  }
  /** The Beyin mark changed: the agent takes its tools at start, so it starts again (after a running turn). */
  relaunch(session) {
    const chat = this.chats.get(session.id);
    if (!chat?.process) return;
    if (chat.working) chat.restartAfterTurn = true; else this.restart(chat, session);
  }

  // ── Permissions ──
  controlRequest(session, chat, event) {
    const request = event.request || {};
    if (request.subtype !== 'can_use_tool') {
      this.write(chat, { type: 'control_response', response: { subtype: 'error', request_id: event.request_id, error: 'Not supported by Tevhid AI Atölye' } });
      return;
    }
    // AskUserQuestion and ExitPlanMode come through the same channel; the chat shows them as a
    // question panel and a plan card (adapted from Genex Desktop's ChatQuestion and PlanQuestion).
    const question = request.tool_name === 'AskUserQuestion';
    const message = this.push(session, chat, { role: 'permission', permission: { requestId: event.request_id, toolName: request.tool_name, input: request.input || {}, description: request.description || request.display_name || '', status: 'pending', canRemember: !question && Array.isArray(request.permission_suggestions) && request.permission_suggestions.length > 0 } });
    chat.pending.set(event.request_id, { messageId: message.id, toolName: request.tool_name, input: request.input || {}, suggestions: request.permission_suggestions || [], question, plan: request.tool_name === 'ExitPlanMode' });
    this.sessions.nativeEvent(session, { kind: 'attention', ask: question ? 'question' : request.tool_name === 'ExitPlanMode' ? 'plan' : 'approval', tool: request.tool_name, question: question ? request.input?.questions?.[0]?.question : undefined, text: question ? say('The agent has a question for you.', 'Ajanın size bir sorusu var.') : request.tool_name === 'ExitPlanMode' ? say('A plan is ready for your approval.', 'Plan hazır, onayını bekliyor.') : say(`${request.tool_name} needs your approval.`, `${request.tool_name} için onayınız gerekiyor.`) });
  }
  /**
   * Answers a waiting request. `allow` / `always` / `deny` for permissions; a plan also takes
   * `allow-edits` (approve and accept edits) and `deny` with `feedback` (the plan is revised);
   * a question takes `answer` with `answers` ({ question key: chosen labels or typed text }).
   */
  async answer(session, requestId, decision, { answers, feedback, by } = {}) {
    const chat = await this.load(session);
    const request = chat.pending.get(requestId);
    if (!request) throw new Error(say('This request is no longer waiting.', 'Bu istek artık beklemiyor.'));
    const allowed = request.question ? ['answer', 'deny'] : request.plan ? ['allow', 'allow-edits', 'deny'] : ['allow', 'always', 'deny'];
    if (!allowed.includes(decision)) throw new Error(say('Choose allow, always or deny.', 'İzin ver, hep izin ver ya da reddet seçin.'));
    const note = request.plan && decision === 'deny' && typeof feedback === 'string' ? feedback.trim().slice(0, 20000) : '';
    const chosen = decision === 'answer' ? this.questionAnswers(request, answers) : null;
    chat.pending.delete(requestId);
    if (request.codex) this.codex.answer(chat, request, decision, chosen);
    else {
      const denial = request.plan ? (note ? planFeedback(note) : PLAN_REJECTED) : request.question ? QUESTION_SKIPPED : 'The user declined this action.';
      const updatedPermissions = decision === 'allow-edits' ? [{ type: 'setMode', mode: 'acceptEdits', destination: 'session' }] : decision === 'always' && request.suggestions.length ? request.suggestions : null;
      // AskUserQuestion takes the answers in its input, keyed by question text; several picks are joined with commas.
      const updatedInput = chosen ? { ...request.input, answers: Object.fromEntries(Object.entries(chosen).map(([key, values]) => [key, values.length ? values.join(', ') : QUESTION_LEFT])) } : request.input;
      const response = decision === 'deny' ? { behavior: 'deny', message: denial } : { behavior: 'allow', updatedInput, ...(updatedPermissions ? { updatedPermissions } : {}) };
      this.write(chat, { type: 'control_response', response: { subtype: 'success', request_id: requestId, response } });
      // An approved plan ends plan mode in the CLI; the chat's setting follows without a restart.
      if (request.plan && decision !== 'deny' && session.permissionMode === 'plan') { session.permissionMode = decision === 'allow-edits' ? 'acceptEdits' : 'default'; this.sessions.changed(session); this.emitState(session, chat); }
    }
    const status = decision === 'deny' ? (note ? 'revise' : 'denied') : decision === 'answer' ? 'answered' : decision === 'always' ? 'always' : 'allowed';
    this.setPermission(session, chat, request.messageId, status, { ...(chosen ? { answers: chosen } : {}), ...(note ? { feedback: note } : {}), ...(by === 'beyin' ? { answeredBy: 'beyin' } : {}) });
    if (!chat.pending.size && chat.working) { session.activity = 'working'; session.attention = false; this.sessions.changed(session); }
    return { answered: true };
  }
  /**
   * The question panels a chat shows now (Claude's AskUserQuestion, Codex's request_user_input), for Beyin's
   * tools: each with its request id and its questions, keyed as answer() takes them. Approvals and plans are left out.
   */
  waitingQuestions(session) {
    const chat = this.chats.get(session.id);
    if (!chat) return [];
    return [...chat.pending].filter(([, request]) => request.question).map(([requestId, request]) => ({
      requestId, agent: request.codex ? 'codex' : 'claude',
      questions: (Array.isArray(request.input?.questions) ? request.input.questions : []).map(question => ({
        key: String(question.id ?? question.question ?? ''), header: String(question.header || ''), question: String(question.question || ''), multiSelect: question.multiSelect === true,
        options: (Array.isArray(question.options) ? question.options : []).map(option => ({ label: String(option?.label || ''), description: String(option?.description || '') })).filter(option => option.label),
        // Claude's panel always has "Other"; Codex's only when the question asks for it (or has no options).
        other: request.codex ? question.other === true : true, ...(question.secret ? { secret: true } : {}),
      })),
    }));
  }
  /** The answers a question panel sent, checked against the questions asked: { key: [labels or typed text] }.
   *  A question skipped among others has no values; the others still go (skipping them all is `deny`). */
  questionAnswers(request, answers) {
    const questions = Array.isArray(request.input?.questions) ? request.input.questions : [];
    if (!answers || typeof answers !== 'object') throw new Error(say('Answer the questions first.', 'Önce soruları yanıtlayın.'));
    const result = {};
    for (const question of questions) {
      const key = String(question.id ?? question.question ?? '');
      const values = (Array.isArray(answers[key]) ? answers[key] : [answers[key]]).filter(value => typeof value === 'string' && value.trim()).map(value => value.trim().slice(0, 4000)).slice(0, 12);
      result[key] = values;
    }
    if (!Object.values(result).some(values => values.length)) throw new Error(say('Answer at least one question.', 'En az bir soruyu yanıtlayın.'));
    return result;
  }
  /** A mode switched on while requests wait answers the ones it covers: Skip permissions every permission,
   *  Accept edits the file edits. Questions and plans still wait for the user. */
  allowWaiting(session, chat) {
    const mode = session.permissionMode;
    const covered = request => !request.question && !request.plan && (mode === 'bypassPermissions' || (mode === 'acceptEdits' && EDIT_TOOLS.includes(request.toolName)));
    for (const [requestId, request] of [...chat.pending]) if (covered(request)) this.answer(session, requestId, 'allow').catch(error => this.emit('service-error', error));
  }
  setPermission(session, chat, messageId, status, extra = {}) {
    const message = chat.messages.find(item => item.id === messageId);
    if (!message) return;
    Object.assign(message.permission, extra, { status });
    this.emitMessage(session, chat, message);
  }

  /** `by`: who stops the turn ({ kind: 'user' | 'beyin' | 'chat' | 'assistant' | 'system', id?, name?, reason? }); the user without one. */
  async interrupt(session, { by = null } = {}) {
    const chat = await this.load(session);
    if (!chat.working || !chat.process) return { stopped: false };
    this.sessions.nativeEvent(session, { kind: 'stop', by: by || { kind: 'user' } });
    // A stopped goal is cleared once the turn ends (goalEnded): Claude Code would otherwise carry it on with the next message.
    if (chat.goal?.state === 'active') chat.goalStop = by?.reason === 'goal-limit' ? 'limit' : 'stopped';
    // Stop holds the queue: nothing waiting starts by itself until the user sends again.
    chat.paused = true; chat.sendNow = null; chat.stopRequested = true;
    this.emitState(session, chat);
    return this.stopTurn(session, chat);
  }
  // ── Goal mode (chat-goal.mjs) ──
  /** Starts a goal from the Workshop's form: the /goal message with its turn clause, and the hard limit kept here. */
  async setGoal(session, { condition, maxTurns } = {}) {
    if (session.agent !== 'claude') throw new Error(say('Goals work in Claude Code chats.', 'Hedef Claude Code sohbetlerinde çalışır.'));
    const text = String(condition || '').trim();
    if (!text) throw new Error(say('Write the condition first.', 'Önce bitti sayılma koşulunu yazın.'));
    if (text.length > GOAL_CONDITION_LIMIT - 60) throw new Error(say('The condition is too long.', 'Koşul çok uzun.'));
    const chat = await this.load(session);
    chat.nextGoalTurns = goalTurns(maxTurns);
    return this.send(session, goalMessage(text, chat.nextGoalTurns));
  }
  /** Ends the goal: a running goal turn is stopped (and the goal cleared after it), otherwise `/goal clear` is sent. */
  async clearGoal(session) {
    const chat = await this.load(session);
    if (chat.goal?.state !== 'active') { chat.goal = null; this.save(session, chat); this.emitState(session, chat); return { cleared: true }; }
    if (chat.working) return this.interrupt(session, { by: { kind: 'user', reason: 'goal-clear' } });
    return this.send(session, '/goal clear');
  }
  /** A message the chat sends: `/goal <condition>` starts a goal here too, `/goal clear` ends it. */
  goalSent(session, chat, message) {
    const command = session.agent === 'claude' ? goalCommand(message) : null;
    if (!command) return;
    if (command.action === 'set') { chat.goal = newGoal(command.condition, goalTurns(chat.nextGoalTurns)); chat.goalStop = null; }
    else if (command.action === 'clear' && chat.goal?.state === 'active') chat.goal = endGoal(chat.goal, 'cleared');
    chat.nextGoalTurns = null;
    this.save(session, chat);
  }
  /** The goal's check said "not yet": one more turn, stopped once the limit is passed. */
  goalTurn(session, chat, reason) {
    chat.goal = { ...chat.goal, turns: chat.goal.turns + 1, reason };
    this.save(session, chat);
    this.emitState(session, chat);
    if (chat.goal.turns >= chat.goal.maxTurns && !chat.goalStop) void this.interrupt(session, { by: { kind: 'system', reason: 'goal-limit' } });
  }
  /** The goal's turn ended: by itself (done) or stopped; a stopped goal is cleared in Claude Code as well. */
  goalEnded(session, chat) {
    if (chat.goal?.state !== 'active') { chat.goalStop = null; return; }
    const stop = chat.goalStop; chat.goalStop = null;
    chat.goal = endGoal(chat.goal, stop || 'done');
    this.save(session, chat);
    if (!stop) return;
    const paused = chat.paused;
    setImmediate(() => this.deliver(session, chat, '/goal clear').then(() => { chat.paused = paused; this.emitState(session, chat); }).catch(() => {}));
  }
  /** What the chat does now, from a tool call (chat-doing.mjs). */
  doing(session, name, input) {
    const line = doingLine(name, input);
    if (line) this.sessions.nativeEvent(session, { kind: 'doing', text: line });
  }
  async stopTurn(session, chat) {
    if (!chat.working || !chat.process) return { stopped: false };
    if (session.agent === 'codex') return { stopped: await this.codex.interrupt(chat) };
    const child = chat.process, turn = chat.turnStarted, prompt = chat.prompt;
    // A prompt Claude Code has not started yet still waits in its queue, where the interrupt does
    // not reach it in a running CLI: it is withdrawn from there instead (lifecycle → withdrawn).
    this.control(chat, { subtype: 'interrupt' }).then(answer => {
      if (prompt && !prompt.started && answer.still_queued?.includes(prompt.uuid)) return this.control(chat, { subtype: 'cancel_async_message', message_uuid: prompt.uuid });
    }).catch(() => {});
    // If the CLI does not end the turn promptly, stop it; the conversation resumes next time.
    // A newer turn started meanwhile (Stop, then a quick new message) is not this one.
    setTimeout(() => { if (chat.process === child && chat.working && chat.turnStarted === turn) child.kill(); }, 4000).unref();
    return { stopped: true };
  }
  /** Claude Code dropped the turn's prompt before starting it: the turn ends and the prompt returns to the message box. */
  withdrawn(session, chat) {
    const target = chat.messages.find(message => message.role === 'user' && message.uuid === chat.prompt.uuid);
    chat.working = false; chat.current = null; chat.prompt = null; chat.stopRequested = false;
    this.sessions.nativeEvent(session, { kind: 'turn-interrupted' });
    if (target) this.cut(session, chat, target);
    this.emitState(session, chat);
    if (target) this.emit('restore', { id: session.id, text: target.text || '' });
    this.drain(session, chat);
  }

  // ── Rewinding ──
  // As in Claude Code: Esc before any answer puts the prompt back in the input, ↑ after an
  // interrupt takes the prompt back and rewinds the conversation, and its apps' Edit and Retry
  // rewind to a sent message (the CLI's `rewind_conversation` request). Files stay as they are.
  /** The user's prompt of a turn Stop ended, and whether anything answered it; null after other ends. */
  stoppedTurn(session, chat) {
    if (!chat.stopRequested) return null;
    chat.stopRequested = false;
    const index = chat.messages.findLastIndex(message => message.role === 'user' && !message.steered);
    const prompt = chat.messages[index];
    // A turn nobody sent has no prompt of its own to take back.
    if (session.agent === 'codex' || chat.selfStarted || !prompt?.uuid || isNoticeMessage(prompt)) return null;
    const answered = chat.messages.slice(index + 1).some(message => message.role === 'user' || message.role === 'permission' || (message.role === 'assistant' && (message.blocks || []).some(block => block.type === 'tool' || (block.type === 'text' && block.text.trim()))));
    return { prompt, answered };
  }
  /** An unanswered prompt leaves the conversation and returns to the message box; an answered one waits for ↑. */
  afterStop(session, chat, stop) {
    if (!stop) return;
    if (stop.answered) { chat.stopped = stop.prompt.id; return; }
    this.rewind(session, { messageId: stop.prompt.id }).catch(() => {
      chat.stopped = stop.prompt.id;
      this.push(session, chat, { role: 'error', text: say('The turn was stopped.', 'Tur durduruldu.') });
      this.emitState(session, chat);
    });
  }
  /**
   * Goes back to just before one of the user's messages: it leaves the chat with everything after it.
   * With `text` that text is sent from there (Edit, Send again); without it the message's text
   * returns to the message box. No messageId: the prompt of the turn Stop ended (↑).
   */
  async rewind(session, { messageId, text } = {}) {
    const chat = await this.load(session);
    if (session.agent === 'codex') throw new Error(say('A Codex chat cannot go back to a message.', 'Codex sohbetinde bir mesaja geri dönülemiyor.'));
    if (chat.working || chat.delivering) throw new Error(say('Stop the agent first.', 'Önce ajanı durdurun.'));
    const target = chat.messages.find(message => message.role === 'user' && message.id === (messageId || chat.stopped));
    if (!target?.uuid) throw new Error(say('This message can no longer be gone back to.', 'Bu mesaja artık geri dönülemiyor.'));
    const value = text === undefined ? null : String(text || '').trim();
    if (value === '') throw new Error(say('Write a message first.', 'Önce bir mesaj yazın.'));
    if (value?.length > 100000) throw new Error(say('Message is too large', 'Mesaj çok büyük'));
    chat.delivering = true;
    try {
      await this.ensureProcess(session, chat);
      const result = await this.control(chat, { subtype: 'rewind_conversation', target_message_uuid: target.uuid });
      if (!result.rewound) throw new Error(say(`Claude Code could not go back to this message (${result.reason || result.error}).`, `Claude Code bu mesaja geri dönemedi (${result.reason || result.error}).`));
    } finally { chat.delivering = false; }
    this.cut(session, chat, target);
    if (value !== null) return this.deliver(session, chat, value);
    this.emitState(session, chat);
    this.emit('restore', { id: session.id, text: target.text || '' });
    return { rewound: true, text: target.text || '' };
  }
  /** The chat's messages from this one on leave it (open windows drop them too). */
  cut(session, chat, target) {
    for (const message of chat.messages.splice(chat.messages.indexOf(target))) for (const block of message.blocks || []) if (block.type === 'tool') chat.tools.delete(block.id);
    chat.stopped = null; chat.suggestions = []; chat.suggestTurn = null; chat.context = null;
    this.save(session, chat);
    this.emit('rewound', { id: session.id, from: target.id });
  }
  /**
   * Claude Code's "Restore code": the files Claude edited from one of the user's messages on go back to how
   * they were just before it (its file checkpoints; changes made by commands are not kept). `dryRun` only
   * counts them. With `conversation` the chat then goes back to that message too ("Restore code and
   * conversation") and the message returns to the message box.
   */
  async rewindFiles(session, { messageId, dryRun = false, conversation = false } = {}) {
    const chat = await this.load(session);
    if (session.agent === 'codex') throw new Error(say('A Codex chat cannot take its file changes back.', 'Codex sohbetinde dosya değişiklikleri geri alınamıyor.'));
    if (chat.working || chat.delivering) throw new Error(say('Stop the agent first.', 'Önce ajanı durdurun.'));
    const target = chat.messages.find(message => message.role === 'user' && message.id === messageId);
    if (!target?.uuid) throw new Error(say('This message can no longer be gone back to.', 'Bu mesaja artık geri dönülemiyor.'));
    const missing = say('No file copies were kept for this message (it is older than this feature, or nothing was edited).', 'Bu mesaj için dosya kopyası tutulmamış (bu özellikten eski ya da hiçbir dosya düzenlenmemiş).');
    // A running CLI answers at once; one that has not had a turn yet (just started) cannot, so a short run does it.
    let result = chat.process ? await this.control(chat, { subtype: 'rewind_files', user_message_id: target.uuid, ...(dryRun ? { dry_run: true } : {}) }).catch(error => ({ canRewind: false, error: error.message })) : { canRewind: false, error: 'no turn received yet' };
    if (!result.canRewind && /no turn received yet/i.test(result.error || '')) {
      if (dryRun) return { canRewind: true, counted: false };
      result = await this.rewindFilesAlone(session, chat, target.uuid);
    }
    if (!result.canRewind) throw new Error(/no file checkpoint/i.test(result.error || '') ? missing : say(`Claude Code could not take the files back (${result.error}).`, `Claude Code dosyaları geri alamadı (${result.error}).`));
    if (dryRun) return { canRewind: true, counted: true, files: result.filesChanged || [], insertions: result.insertions || 0, deletions: result.deletions || 0 };
    if (conversation) return { ...await this.rewind(session, { messageId }), files: true };
    return { files: true, skipped: result.skippedLinks || 0 };
  }
  /** `claude -p --resume <id> --rewind-files <message>`: the CLI takes the files back and exits without a prompt. */
  async rewindFilesAlone(session, chat, uuid) {
    const child = chat.process;
    if (child) { this.restart(chat, session); await new Promise(resolve => { if (child.exitCode !== null) resolve(); else child.once('exit', resolve); }); }
    const command = this.binary();
    const env = childEnvironment(this.repo);
    for (const key of Object.keys(env)) if (/^(CLAUDECODE|CLAUDE_CODE_.*|CLAUDE_AGENT_SDK.*)$/.test(key)) delete env[key];
    env.CLAUDE_CODE_ENABLE_SDK_FILE_CHECKPOINTING = 'true';
    return new Promise(resolve => {
      const run = spawn(command.file, [...command.args, '-p', '--resume', session.nativeId, '--rewind-files', uuid], { cwd: session.cwd, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
      let output = '';
      run.stdout.on('data', data => { output = (output + data).slice(-4000); });
      run.stderr.on('data', data => { output = (output + data).slice(-4000); });
      const timer = setTimeout(() => run.kill(), 30000);
      run.on('error', error => { clearTimeout(timer); resolve({ canRewind: false, error: error.message }); });
      run.on('exit', code => { clearTimeout(timer); resolve(code === 0 && /rewound/i.test(output) ? { canRewind: true } : { canRewind: false, error: output.trim().split('\n').slice(-2).join(' ') || `exit ${code}` }); });
    });
  }
  /** Sends a control request to Claude Code and waits for its answer. */
  control(chat, request, timeout = 15000, answered = null) {
    const id = randomUUID();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { chat.controls.delete(id); reject(new Error(say('Claude Code did not answer.', 'Claude Code yanıt vermedi.'))); }, timeout);
      timer.unref?.();
      chat.controls.set(id, { resolve, reject, timer, answered });
      this.write(chat, { type: 'control_request', request_id: id, request });
    });
  }
  controlAnswer(chat, response) {
    const waiting = chat.controls.get(response?.request_id);
    if (!waiting) return;
    chat.controls.delete(response.request_id); clearTimeout(waiting.timer);
    if (response.subtype === 'success') { waiting.answered?.(response.response || {}); waiting.resolve(response.response || {}); }
    else waiting.reject(new Error(String(response.error || say('Claude Code refused the request.', 'Claude Code isteği reddetti.'))));
  }
  async configure(session, patch) {
    const chat = await this.load(session);
    let changed = false, restart = false;
    const startSettings = () => JSON.stringify([session.model, session.guiEffort, session.addDirs || []]), before = startSettings();
    const codex = session.agent === 'codex';
    const validModel = value => codex ? value === 'auto' || /^[\w.:-]{1,80}$/.test(value) : GUI_MODELS.includes(value) || /^claude-[\w.-]{1,80}(\[1m\])?$/.test(value);
    if (patch.model !== undefined) { if (!validModel(patch.model)) throw new Error(say('Unknown model.', 'Bilinmeyen model.')); changed ||= session.model !== patch.model; session.model = patch.model; }
    if (patch.effort !== undefined) { if (!(codex ? CODEX_EFFORTS : GUI_EFFORTS).includes(patch.effort)) throw new Error(say('Unknown effort.', 'Bilinmeyen düşünme düzeyi.')); changed ||= session.guiEffort !== patch.effort; session.guiEffort = patch.effort; }
    if (patch.permissionMode !== undefined) { if (!(codex ? CODEX_MODES : GUI_MODES).includes(patch.permissionMode)) throw new Error(say('Unknown permission mode.', 'Bilinmeyen izin modu.')); restart = session.permissionMode !== patch.permissionMode; changed ||= restart; session.permissionMode = patch.permissionMode; session.bypass = patch.permissionMode === (codex ? 'full-access' : 'bypassPermissions'); }
    if (patch.addDirs !== undefined) {
      if (codex) throw new Error(say('Codex works in one folder.', 'Codex tek klasörde çalışır.'));
      if (!Array.isArray(patch.addDirs) || patch.addDirs.length > 20) throw new Error(say('Choose up to 20 folders.', 'En fazla 20 klasör seçin.'));
      const folders = [];
      for (const value of patch.addDirs) {
        const folder = path.resolve(String(value || ''));
        if (!(await stat(folder).catch(() => null))?.isDirectory()) throw new Error(say(`Folder not found: ${folder}`, `Klasör bulunamadı: ${folder}`));
        if (folder.toLowerCase() !== path.resolve(session.cwd).toLowerCase() && !folders.some(item => item.toLowerCase() === folder.toLowerCase())) folders.push(folder);
      }
      changed ||= JSON.stringify(folders) !== JSON.stringify(session.addDirs || []);
      session.addDirs = folders;
    }
    // Claude Code takes its settings at start, except the permission mode, which it changes live (even
    // mid-turn); Codex takes model and effort per turn, the sandbox per thread.
    if (!codex) {
      const modeChanged = restart;
      restart = changed;
      if (modeChanged && chat.process && startSettings() === before) {
        const live = await this.control(chat, { subtype: 'set_permission_mode', mode: session.permissionMode }).then(() => true, () => false);
        if (live) { restart = false; this.allowWaiting(session, chat); }
      }
    }
    if (changed) {
      if (restart) { if (chat.working) chat.restartAfterTurn = true; else this.restart(chat, session); }
      this.sessions.changed(session);
      this.emitState(session, chat);
    }
    return this.settings(session);
  }
  restart(chat, session) { const child = chat.process; chat.process = null; child?.kill(); if (child && session) this.release(session, chat); }
  draft(session, text) { this.emit('draft', { id: session.id, text }); return { delivered: true, sessionId: session.id, name: session.name, note: 'Added to the message box; the user sends it.' }; }
  async transcript(session, limit = 40) {
    const chat = await this.load(session);
    return chat.messages.slice(-limit).map(message => message.role === 'user' ? `Kullanıcı: ${message.text}` : message.role === 'assistant' ? `Claude: ${message.blocks.map(block => block.type === 'text' ? block.text : block.type === 'tool' ? `[${block.name}]` : '').filter(Boolean).join('\n')}` : message.role === 'permission' ? `[İzin: ${message.permission.toolName} · ${message.permission.status}${message.permission.answers ? ` · ${Object.values(message.permission.answers).map(values => values.join(', ')).join(' | ')}` : ''}${message.permission.feedback ? ` · ${message.permission.feedback}` : ''}]` : `[${message.text}]`).join('\n\n');
  }
  /** Closing or archiving a chat ends its CLI; the chat, its sub-agents and its listeners stop showing it at work. */
  stop(session) {
    const chat = this.chats.get(session.id);
    if (!chat) return;
    this.unsteer(chat); this.restart(chat, session);
    const wasWorking = chat.working || chat.delivering;
    chat.working = false; chat.current = null; chat.prompt = null;
    if (wasWorking || session.activity === 'working' || session.activity === 'waiting') this.sessions.nativeEvent(session, { kind: 'turn-interrupted' });
    this.emitState(session, chat);
  }
  /** Deleting a chat removes its saved messages; the CLI's own conversation files are left alone. */
  /** keepFiles: the chat goes to the trash, so its saved conversation stays for a restore. */
  async forget(session, { keepFiles = false } = {}) {
    const chat = this.chats.get(session.id);
    if (chat && keepFiles) await this.flush(session.id).catch(() => {});
    if (chat) { this.unsteer(chat); this.restart(chat, session); clearTimeout(chat.saveTimer); clearTimeout(chat.limitTimer); for (const timer of chat.emitTimers.values()) clearTimeout(timer); this.chats.delete(session.id); }
    if (keepFiles) return;
    await Promise.all([`${session.id}.json`, path.join('mcp', `${session.id}.json`)].map(name => rm(path.join(this.folder, name), { force: true })));
    await forgetToolImages(this.folder, session.id);
  }

  // ── Messages and persistence ──
  push(session, chat, fields, emit = true) {
    const message = { id: randomUUID(), at: new Date().toISOString(), ...(chat.startsTurn ? { startsTurn: true } : {}), ...fields };
    chat.startsTurn = false;
    chat.messages.push(message);
    if (chat.messages.length > 600) chat.messages.splice(0, chat.messages.length - 600);
    if (emit) this.emitMessage(session, chat, message);
    return message;
  }
  emitMessage(session, chat, message, streaming = false) {
    this.save(session, chat);
    // Token deltas arrive dozens of times a second; send the latest state at most every 60 ms.
    if (!streaming) { clearTimeout(chat.emitTimers.get(message.id)); chat.emitTimers.delete(message.id); this.emit('message', { id: session.id, message }); return; }
    if (chat.emitTimers.has(message.id)) return;
    chat.emitTimers.set(message.id, setTimeout(() => { chat.emitTimers.delete(message.id); this.emit('message', { id: session.id, message }); }, 60));
  }
  emitState(session, chat) { this.emit('state', { id: session.id, ...this.status(session, chat) }); }
  save(session, chat) {
    if (chat.saveTimer) return;
    // A save that fails (a file Windows holds) tries again with the next change instead of ending the service.
    chat.saveTimer = setTimeout(() => { chat.saveTimer = null; this.flush(session.id).catch(error => this.emit('service-error', error)); }, 800);
  }
  async flush(id) {
    const chat = this.chats.get(id);
    if (!chat?.loaded) return;
    clearTimeout(chat.saveTimer); chat.saveTimer = null;
    await mkdir(this.folder, { recursive: true });
    await saveJson(path.join(this.folder, `${id}.json`), { messages: chat.messages, modelName: chat.modelName, context: chat.context, costSeen: chat.costSeen, queue: chat.queue.map(({ id, text, at, notice }) => ({ id, text, at, ...(notice ? { notice: true } : {}) })), tasks: [...chat.tasks.values()], limit: chat.limit || null, goal: chat.goal || null });
  }
  async close() {
    this.closed = true;
    for (const [id, chat] of this.chats) { clearTimeout(chat.limitTimer); chat.process?.kill(); await this.flush(id).catch(() => {}); }
  }
}
