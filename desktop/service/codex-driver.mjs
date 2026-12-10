import { spawn } from 'node:child_process';
import { stat } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import { childEnvironment, codexBinary } from './agents.mjs';
import { say } from './util.mjs';
import { codexOverrides } from './roles.mjs';
import { beyinInstructions, chatInstructions } from './reply-style.mjs';
import { codexInput } from './chat-images.mjs';
import { cliHelperStart } from './helpers.mjs';
import { codexTranscript, tailNativeFile } from './native-events.mjs';

// Codex in the visual chat: `codex app-server` (JSON-RPC over stdio, the same protocol the
// Codex desktop app uses). Threads map to the chat's nativeId; items become message blocks
// (answers, reasoning, commands, file changes, MCP calls, the plan) and approval requests
// become permission cards answered with accept / acceptForSession / decline; request_user_input
// questions use the question panel, and turn/steer hands a queued message to the running turn.

export const CODEX_MODES = ['read-only', 'auto', 'full-access'];
export const CODEX_EFFORTS = ['auto', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra'];
const policy = mode => mode === 'read-only' ? { approvalPolicy: 'on-request', sandbox: 'read-only' } : mode === 'full-access' ? { approvalPolicy: 'never', sandbox: 'danger-full-access' } : { approvalPolicy: 'on-request', sandbox: 'workspace-write' };
// turn/start takes a SandboxPolicy object, not the thread's SandboxMode string (app-server v2 TurnStartParams.sandboxPolicy).
// 'auto' sends none: the thread's workspace-write keeps the writable roots and network access from config.toml.
export const turnSandbox = mode => mode === 'full-access' ? { type: 'dangerFullAccess' } : mode === 'read-only' ? { type: 'readOnly', networkAccess: false } : null;
// The answer that approves each kind of Codex approval request; a full-access chat gives it without asking.
const APPROVALS = {
  'item/commandExecution/requestApproval': () => ({ decision: 'acceptForSession' }),
  'item/fileChange/requestApproval': () => ({ decision: 'acceptForSession' }),
  'item/permissions/requestApproval': params => ({ permissions: Object.fromEntries(Object.entries(params.permissions || {}).filter(([, value]) => value != null)), scope: 'session' }),
  execCommandApproval: () => ({ decision: 'approved_for_session' }),
  applyPatchApproval: () => ({ decision: 'approved_for_session' }),
};
// Approves an MCP tool call for the rest of the session (the elicitation answer Codex reads for mcp_tool_call).
export const MCP_APPROVAL = { action: 'accept', content: {}, _meta: { persist: 'session' } };
// Codex reports the full shell line; show the command itself ("Set-Content …" instead of "powershell.exe -Command …").
export function displayCommand(command) {
  const text = String(command || '');
  const match = /^\s*"?[^"]*?(?:powershell|pwsh)(?:\.exe)?"?\s+(?:-NoLogo\s+|-NoProfile\s+|-NonInteractive\s+)*-Command\s+([\s\S]+)$/i.exec(text);
  if (!match) return text;
  let inner = match[1].trim();
  if (inner.startsWith('"') && inner.endsWith('"')) inner = inner.slice(1, -1).replace(/\\"/g, '"');
  return inner;
}
const windowId = minutes => minutes === 300 ? 'five_hour' : minutes === 10080 ? 'seven_day' : `${minutes}m`;
const clip = (text, limit) => text.length > limit ? text.slice(0, limit) + `\n… (${text.length - limit} karakter daha)` : text;
const environment = repo => { const env = childEnvironment(repo); for (const key of Object.keys(env)) if (/^(CODEX_THREAD_ID|CODEX_TURN_ID|CODEX_SHELL|CODEX_INTERNAL_.*|CLAUDECODE|CLAUDE_CODE_.*)$/.test(key)) delete env[key]; return env; };

class Connection {
  constructor(binary, cwd, repo, onNotify, onRequest, onExit) {
    const command = binary();
    this.child = spawn(command.file, [...command.args, 'app-server', '--stdio'], { cwd, env: environment(repo), windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    this.next = 0; this.pending = new Map(); this.errors = '';
    // Writing to a Codex that just exited fails here, not in the service; its exit is handled below.
    this.child.stdin.on('error', () => {});
    this.child.stderr.on('data', data => { this.errors = (this.errors + data).slice(-3000); });
    createInterface({ input: this.child.stdout }).on('line', line => {
      let message; try { message = JSON.parse(line); } catch { return; }
      if (message.id != null && !message.method) {
        const request = this.pending.get(message.id); if (!request) return;
        this.pending.delete(message.id); clearTimeout(request.timer);
        if (message.error) request.reject(new Error(message.error.message)); else request.resolve(message.result);
      } else if (message.id != null && message.method) onRequest(message);
      else if (message.method) onNotify(message);
    });
    const closed = code => {
      for (const request of this.pending.values()) { clearTimeout(request.timer); request.reject(new Error(say('Codex closed.', 'Codex kapandı.'))); }
      this.pending.clear(); onExit(code, this.errors);
    };
    this.child.on('error', () => closed(-1)); this.child.on('exit', closed);
  }
  rpc(method, params, timeout = 60000) {
    return new Promise((resolve, reject) => {
      const id = ++this.next;
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error(say(`Codex did not answer ${method}.`, `Codex ${method} isteğine yanıt vermedi.`))); }, timeout);
      this.pending.set(id, { resolve, reject, timer });
      this.child.stdin.write(JSON.stringify({ id, method, params }) + '\n');
    });
  }
  notify(method, params) { this.child.stdin.write(JSON.stringify({ method, params }) + '\n'); }
  respond(id, result) { this.child.stdin.write(JSON.stringify({ id, result }) + '\n'); }
  fail(id, message) { this.child.stdin.write(JSON.stringify({ id, error: { code: -32601, message } }) + '\n'); }
  async initialize() {
    await this.rpc('initialize', { clientInfo: { name: 'tevhid_atolye', title: 'Tevhid AI Atölye', version: '0.5.1' }, capabilities: { experimentalApi: true } });
    this.notify('initialized', {});
  }
  kill() { this.child.kill(); }
}

/** What a visual Codex chat is told: every chat's rules, and the Beyin line while it is the marked Beyin chat. */
export const codexInstructions = (session, gui) => [chatInstructions(gui.repo, gui.records()), ...(gui.conductor?.marked?.(session) && gui.repo ? [beyinInstructions(gui.repo)] : [])].join('\n\n');

export class CodexDriver {
  constructor(gui, binary = codexBinary) { this.gui = gui; this.binary = binary; this.models = null; }
  /** One line in the service log (stderr, which the desktop shell writes to logs\service.log). */
  log(session, text) { process.stderr.write(`[codex ${session?.id || '-'}] ${text}
`); }

  /** Models the signed-in account can use (cached; a short connection without a thread). */
  async listModels(cwd) {
    if (this.models && Date.now() - this.models.at < 10 * 60000) return this.models.data;
    const connection = new Connection(this.binary, cwd, this.gui.repo, () => {}, message => connection.fail(message.id, 'Not supported'), () => {});
    try {
      await connection.initialize();
      const result = await connection.rpc('model/list', {}, 30000);
      const data = (result.data || []).filter(model => !model.hidden).map(model => ({ id: model.model || model.id, name: model.displayName || model.id, isDefault: !!model.isDefault, efforts: (model.supportedReasoningEfforts || []).map(item => item.reasoningEffort || item.effort || item).filter(item => typeof item === 'string') }));
      this.models = { at: Date.now(), data };
      return data;
    } finally { connection.kill(); }
  }

  async ensure(session, chat, { resumeOnly = false } = {}) {
    if (chat.process && chat.codex?.threadId) return;
    if (chat.codex?.starting) return chat.codex.starting;
    chat.codex?.stopHelperWatch?.();
    const state = chat.codex = { threadId: null, turnId: null, items: new Map(), message: null, starting: null };
    state.starting = (async () => {
      const connection = new Connection(this.binary, session.cwd, this.gui.repo, message => this.notification(session, chat, state, message), message => this.request(session, chat, state, message), (code, errors) => {
        if (chat.process !== connection) return;
        this.gui.failed(session, chat, connection, code ? (errors.trim().split('\n').slice(-3).join('\n') || say(`Codex stopped (${code}).`, `Codex durdu (${code}).`)) : null);
      });
      chat.process = connection;
      try {
        await connection.initialize();
        const settings = this.gui.settings(session);
        // Only the allowed MCP servers start, and no app connectors, for this thread only.
        const allow = this.gui.mcpAllow(session);
        // The Workshop's chat tools for this chat (conductor.mjs: Beyin or worker set): a stdio server with this chat's key.
        const tools = this.gui.conductor?.codexServer?.(session) || null;
        const overrides = allow ? await codexOverrides(allow, { codexHome: this.gui.codexHome }) : {};
        if (tools) for (const key of Object.keys(overrides)) if (key.startsWith(`mcp_servers.${tools.name}.`)) delete overrides[key];
        const config = { ...overrides, ...(tools ? { [`mcp_servers.${tools.name}`]: tools.server } : {}) };
        const params = { cwd: session.cwd, developerInstructions: codexInstructions(session, this.gui), ...policy(settings.permissionMode), ...(Object.keys(config).length ? { config } : {}) };
        let result = null;
        if (session.hasConversation && session.nativeId) {
          result = await connection.rpc('thread/resume', { threadId: session.nativeId, ...params }).catch(error => {
            if (resumeOnly) throw error;
            // The earlier thread is lost (deleted, moved, another Codex version): say so instead of silently starting over.
            this.log(session, `thread/resume ${session.nativeId} failed, starting a new thread: ${error.message}`);
            this.gui.push(session, chat, { role: 'error', text: say(`The earlier Codex conversation could not be resumed (${error.message}); a new one started, so Codex does not remember what came before.`, `Önceki Codex konuşması sürdürülemedi (${error.message}); yeni bir konuşma başladı, Codex öncekileri hatırlamaz.`) });
            return null;
          });
        }
        result ||= await connection.rpc('thread/start', params);
        state.threadId = result.thread.id;
        if (session.nativeId !== state.threadId) { session.nativeId = state.threadId; this.gui.sessions.changed(session); }
        if (result.model) { chat.modelName = result.model; this.gui.emitState(session, chat); }
        void this.watchHelpers(session, state, !!session.hasConversation);
      } catch (error) { if (chat.process === connection) chat.process = null; connection.kill(); throw error; }
      finally { state.starting = null; }
    })();
    return state.starting;
  }

  /** The thread's sub-agents, from its transcript. The file appears once the thread has started working;
   *  a resumed thread only counts what comes after this. */
  async watchHelpers(session, state, resumed) {
    let closed = false, stop = null;
    state.stopHelperWatch = () => { closed = true; stop?.(); };
    for (let attempt = 0; !closed && attempt < 120; attempt++) {
      const file = await codexTranscript(state.threadId).catch(() => null);
      if (closed) return;
      if (file) {
        const from = resumed ? (await stat(file).catch(() => null))?.size || 0 : 0;
        if (!closed) stop = tailNativeFile(file, 'codex', event => { if (event.kind === 'helper') this.gui.sessions.helperEvent(session, event.event); }, from);
        return;
      }
      await new Promise(done => setTimeout(done, 3000).unref());
    }
  }

  async send(session, chat, text, options) {
    await this.ensure(session, chat, options);
    const state = chat.codex, settings = this.gui.settings(session);
    state.message = null;
    const input = await codexInput(text);
    const turn = await chat.process.rpc('turn/start', {
      threadId: state.threadId, input,
      ...(settings.model !== 'auto' ? { model: settings.model } : {}),
      ...(settings.effort !== 'auto' ? { effort: settings.effort } : {}),
      approvalPolicy: policy(settings.permissionMode).approvalPolicy,
      ...(turnSandbox(settings.permissionMode) ? { sandboxPolicy: turnSandbox(settings.permissionMode) } : {}),
    });
    state.turnId = turn.turn?.id || state.turnId;
  }

  message(session, chat, state) {
    state.message ||= this.gui.push(session, chat, { role: 'assistant', blocks: [] }, false);
    return state.message;
  }
  block(session, chat, state, item) {
    const known = state.items.get(item.id);
    if (known) return known;
    const message = this.message(session, chat, state);
    let block;
    if (item.type === 'agentMessage') block = { type: 'text', text: item.text || '' };
    else if (item.type === 'reasoning') block = { type: 'thinking', text: [...(item.summary || []), ...(item.content || [])].join('\n') };
    else if (item.type === 'commandExecution') {
      block = { type: 'tool', id: item.id, name: 'Bash', input: { command: displayCommand(item.command), cwd: item.cwd }, done: false };
      // A command that runs another agent is a sub-agent of this chat until it ends (complete).
      const helper = cliHelperStart(item.id, block.input.command, block.input.command.split('\n')[0].slice(0, 120));
      if (helper) this.gui.sessions.helperEvent(session, helper);
    }
    else if (item.type === 'fileChange') block = { type: 'tool', id: item.id, name: 'FileChange', input: { changes: item.changes || [] }, done: false };
    else if (item.type === 'mcpToolCall') block = { type: 'tool', id: item.id, name: `mcp__${item.server}__${item.tool}`, input: item.arguments || {}, done: false };
    else if (item.type === 'webSearch') block = { type: 'tool', id: item.id, name: 'WebSearch', input: { query: item.query || item.action?.query || '' }, done: false };
    // A picture it looked at reads like Claude's Read; one it made shows in the chat when it is done (complete).
    else if (item.type === 'imageView') block = { type: 'tool', id: item.id, name: 'Read', input: { file_path: item.path }, done: false };
    else if (item.type === 'imageGeneration') block = { type: 'tool', id: item.id, name: 'ImageGeneration', input: { prompt: item.revisedPrompt || '' }, done: false };
    else return null;
    message.blocks.push(block);
    const entry = { message, block };
    state.items.set(item.id, entry);
    return entry;
  }
  complete(session, chat, state, item) {
    const entry = this.block(session, chat, state, item);
    if (!entry) return;
    const { block } = entry;
    if (item.type === 'agentMessage') block.text = item.text || block.text;
    else if (item.type === 'reasoning') block.text = [...(item.summary || []), ...(item.content || [])].join('\n') || block.text;
    else if (item.type === 'commandExecution') { block.result = clip(item.aggregatedOutput || block.result || '', 12000); block.isError = item.status === 'failed' || item.status === 'declined' || (item.exitCode != null && item.exitCode !== 0); block.done = true; this.gui.sessions.helperEvent(session, { kind: 'result', id: item.id, text: block.result || say('The command ended.', 'Komut bitti.'), error: block.isError }); }
    else if (item.type === 'fileChange') { block.input = { changes: item.changes || block.input.changes }; block.isError = item.status === 'failed' || item.status === 'declined'; block.result = item.status === 'declined' ? say('Declined', 'Reddedildi') : undefined; block.done = true; }
    else if (item.type === 'mcpToolCall') {
      const content = item.result?.content || item.error?.message || '';
      // A picture is saved beside the chat and shows in the card; its base64 stays out of the result text.
      const shown = Array.isArray(content) ? content.map(part => part?.type === 'image' ? { type: 'image' } : part) : content;
      block.result = clip(typeof shown === 'string' ? shown : JSON.stringify(shown, null, 2), 12000); block.isError = item.status === 'failed' || !!item.error; block.done = true;
      void this.gui.toolImages(session, chat, entry.message, block, content);
    } else if (item.type === 'imageGeneration') {
      block.input = { prompt: item.revisedPrompt || block.input.prompt };
      block.isError = !!item.failure || item.status === 'failed';
      if (block.isError) block.result = item.failure?.type === 'usageLimitExceeded' ? say('The image limit is used up.', 'Görsel üretme sınırı doldu.') : say('The image could not be made.', 'Görsel üretilemedi.');
      block.done = true;
      if (item.savedPath && !entry.message.blocks.some(other => other.type === 'image' && other.path === item.savedPath)) entry.message.blocks.push({ type: 'image', path: item.savedPath });
    } else { block.done = true; }
    this.gui.emitMessage(session, chat, entry.message);
  }

  notification(session, chat, state, { method, params = {} }) {
    if (params.threadId && state.threadId && params.threadId !== state.threadId) return;
    if (method === 'item/started' && params.item) { const entry = this.block(session, chat, state, params.item); if (entry) this.gui.emitMessage(session, chat, entry.message); return; }
    if (method === 'item/completed' && params.item) return this.complete(session, chat, state, params.item);
    const entry = params.itemId ? state.items.get(params.itemId) : null;
    if ((method === 'item/agentMessage/delta' || method === 'item/reasoning/summaryTextDelta' || method === 'item/reasoning/textDelta') && entry) { entry.block.text += params.delta || ''; return this.gui.emitMessage(session, chat, entry.message, true); }
    if (method === 'item/commandExecution/outputDelta' && entry) { entry.block.result = clip((entry.block.result || '') + (params.delta || ''), 12000); return this.gui.emitMessage(session, chat, entry.message, true); }
    if (method === 'turn/started') { state.turnId = params.turn?.id || state.turnId; return; }
    if (method === 'thread/tokenUsage/updated') {
      const usage = params.tokenUsage || {}, last = usage.last || {};
      // The thread's running total; the chat counts each turn's share of it when the turn ends (gui-chat.mjs).
      if (Number.isFinite(usage.total?.totalTokens)) { chat.tokensTotal = usage.total.totalTokens; if (chat.tokensCounted === undefined) chat.tokensCounted = usage.total.totalTokens - (last.totalTokens || 0); }
      if (usage.modelContextWindow) this.gui.setContext(session, chat, { used: last.totalTokens ?? (last.inputTokens || 0) + (last.outputTokens || 0), window: usage.modelContextWindow });
      return;
    }
    if (method === 'account/rateLimits/updated') {
      const limits = params.rateLimits || {};
      const windows = [limits.primary, limits.secondary].filter(item => typeof item?.usedPercent === 'number').map(item => ({ id: windowId(item.windowDurationMins), utilization: item.usedPercent / 100, resetsAt: item.resetsAt ? item.resetsAt * 1000 : null }));
      if (windows.length) void this.gui.setLimits('codex', windows);
      return;
    }
    if (method === 'turn/plan/updated' && Array.isArray(params.plan)) {
      // Codex's plan is shown like Claude's to-do list.
      const todos = params.plan.map(step => ({ content: step.step, status: step.status === 'inProgress' ? 'in_progress' : step.status }));
      const known = state.items.get('plan');
      if (known) known.block.input = { todos };
      else { const message = this.message(session, chat, state); const block = { type: 'tool', id: `plan-${state.turnId}`, name: 'TodoWrite', input: { todos }, done: true }; message.blocks.push(block); state.items.set('plan', { message, block }); }
      return this.gui.emitMessage(session, chat, state.items.get('plan').message);
    }
    if (method === 'error' && params.error && !params.willRetry) { this.gui.push(session, chat, { role: 'error', text: params.error.message }); return; }
    if (method === 'turn/completed') {
      state.items.delete('plan');
      const turn = params.turn || {};
      const event = turn.status === 'interrupted' ? { subtype: 'error_during_execution' } : turn.status === 'failed' ? { subtype: 'failed', message: turn.error?.message } : { subtype: 'success' };
      if (event.message) this.gui.push(session, chat, { role: 'error', text: event.message });
      this.gui.finished(session, chat, event.subtype === 'failed' ? { subtype: 'success', uuid: turn.id } : { ...event, uuid: turn.id });
      state.message = null; state.turnId = null;
    }
  }

  request(session, chat, state, message) {
    const { id, method, params = {} } = message;
    // Full access asks nothing: Codex can still send approvals (escalation, a rule in config.toml, an older
    // thread policy), and each is approved here instead of becoming a card. The current mode decides, so a
    // switch away from full access mid-turn shows cards again at once.
    if (APPROVALS[method] && this.gui.settings(session).permissionMode === 'full-access') {
      this.log(session, `full-access: auto-approved ${method}${params.command ? ` (${String(displayCommand(Array.isArray(params.command) ? params.command.join(' ') : params.command)).slice(0, 200)})` : ''}`);
      return chat.process.respond(id, APPROVALS[method](params));
    }
    if (method === 'item/commandExecution/requestApproval' || method === 'item/fileChange/requestApproval') {
      const known = state.items.get(params.itemId);
      const command = method === 'item/commandExecution/requestApproval';
      const input = command ? { command: displayCommand(params.command) || known?.block.input.command || '', cwd: params.cwd || '', reason: params.reason || '' } : { changes: known?.block.input.changes || [], reason: params.reason || '' };
      const card = this.gui.push(session, chat, { role: 'permission', permission: { requestId: `codex-${id}`, toolName: command ? 'Bash' : 'FileChange', input, description: params.reason || '', status: 'pending', canRemember: true } });
      chat.pending.set(`codex-${id}`, { messageId: card.id, codex: true, rpcId: id });
      // What Codex does after the approval appears below the card, in its own message.
      state.message = null;
      this.gui.sessions.nativeEvent(session, { kind: 'attention', ask: 'approval', tool: command ? 'Bash' : 'FileChange', text: say('Codex needs your approval.', 'Codex için onayınız gerekiyor.') });
      return;
    }
    if (method === 'item/tool/requestUserInput') {
      // Codex's request_user_input: the same question panel as Claude's AskUserQuestion, keyed by question id.
      const questions = (Array.isArray(params.questions) ? params.questions : []).map(item => {
        const options = (Array.isArray(item.options) ? item.options : []).map(option => ({ label: String(option.label || ''), description: String(option.description || '') })).filter(option => option.label);
        return { id: String(item.id), header: String(item.header || ''), question: String(item.question || ''), multiSelect: false, options, other: !!item.isOther || !options.length, secret: !!item.isSecret };
      });
      const card = this.gui.push(session, chat, { role: 'permission', permission: { requestId: `codex-${id}`, toolName: 'AskUserQuestion', input: { questions }, description: '', status: 'pending', canRemember: false } });
      chat.pending.set(`codex-${id}`, { messageId: card.id, codex: true, rpcId: id, question: true, input: { questions } });
      state.message = null;
      this.gui.sessions.nativeEvent(session, { kind: 'attention', ask: 'question', question: questions[0]?.question, text: say('Codex has a question for you.', 'Codex\'in size bir sorusu var.') });
      return;
    }
    if (method === 'mcpServer/elicitation/request') {
      // Codex asks before an MCP tool call (Unity, Blender …) as an elicitation marked mcp_tool_call. Full access
      // approves it for the session; another mode shows the approval card. Other forms from a server are declined.
      const meta = params._meta || params.request?._meta || {};
      if (meta.codex_approval_kind !== 'mcp_tool_call') return chat.process.respond(id, { action: 'decline', content: null, _meta: null });
      const tool = `mcp__${params.serverName || 'mcp'}__${meta.tool_name || 'tool'}`;
      if (this.gui.settings(session).permissionMode === 'full-access') {
        this.log(session, `full-access: auto-approved MCP ${tool}`);
        return chat.process.respond(id, MCP_APPROVAL);
      }
      const message = String(params.message || params.request?.message || '');
      const card = this.gui.push(session, chat, { role: 'permission', permission: { requestId: `codex-${id}`, toolName: tool, input: meta.tool_params && typeof meta.tool_params === 'object' ? meta.tool_params : {}, description: message, status: 'pending', canRemember: true } });
      chat.pending.set(`codex-${id}`, { messageId: card.id, codex: true, rpcId: id, mcp: true });
      state.message = null;
      this.gui.sessions.nativeEvent(session, { kind: 'attention', ask: 'approval', tool, text: say('Codex needs your approval.', 'Codex için onayınız gerekiyor.') });
      return;
    }
    // Permission profiles, dynamic tools and token refresh are not supported by this view yet.
    chat.process.fail(id, 'Tevhid AI Atölye cannot answer this request yet.');
  }

  answer(chat, request, decision, answers) {
    // A skipped question returns no answers; Codex continues without them.
    if (request.question) return chat.process?.respond(request.rpcId, { answers: Object.fromEntries(Object.entries(answers || {}).map(([key, values]) => [key, { answers: values }])) });
    if (request.mcp) return chat.process?.respond(request.rpcId, decision === 'deny' ? { action: 'decline', content: null, _meta: null } : decision === 'always' ? MCP_APPROVAL : { action: 'accept', content: {}, _meta: null });
    chat.process?.respond(request.rpcId, { decision: decision === 'always' ? 'acceptForSession' : decision === 'deny' ? 'decline' : 'accept' });
  }
  /** turn/steer: the message joins the running turn; it fails when that turn has ended or cannot take input. */
  async steer(chat, text) {
    const state = chat.codex;
    if (!state?.threadId || !state.turnId || !chat.process) throw new Error(say('Codex is not working on a turn.', 'Codex şu anda bir tur üzerinde çalışmıyor.'));
    await chat.process.rpc('turn/steer', { threadId: state.threadId, expectedTurnId: state.turnId, input: await codexInput(text) }, 15000);
    // What Codex writes after reading it appears below the message.
    state.message = null;
  }
  async interrupt(chat) {
    const state = chat.codex;
    if (!state?.threadId || !state.turnId || !chat.process) return false;
    await chat.process.rpc('turn/interrupt', { threadId: state.threadId, turnId: state.turnId }, 10000).catch(() => chat.process?.kill());
    return true;
  }
}
