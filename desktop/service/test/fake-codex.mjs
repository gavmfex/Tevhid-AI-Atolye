// Stand-in for `codex app-server`: answers the JSON-RPC calls the visual chat makes and replays
// the notifications and approval requests a real turn produces.
import { createInterface } from 'node:readline';
import { appendFileSync } from 'node:fs';

const out = value => process.stdout.write(JSON.stringify(value) + '\n');
const log = value => { if (process.env.FAKE_CODEX_LOG) appendFileSync(process.env.FAKE_CODEX_LOG, JSON.stringify(value) + '\n'); };
// `codex exec --json … -`: a chat's helper (cross-helpers.mjs). Reads the task, answers with its last line; `yavaş` waits,
// `görsel` leaves an image in CODEX_HOME/generated_images/<thread>, `bozuk` fails.
if (process.argv[2] === 'exec') {
  log({ exec: process.argv.slice(3) });
  let task = ''; process.stdin.setEncoding('utf8'); process.stdin.on('data', chunk => { task += chunk; });
  await new Promise(resolve => process.stdin.on('end', resolve));
  const threadId = `exec-${process.pid}-${Date.now()}`;
  out({ type: 'thread.started', thread_id: threadId });
  if (task.includes('yavaş')) await new Promise(resolve => setTimeout(resolve, 2500));
  if (task.includes('bozuk')) { out({ type: 'turn.failed', error: { message: 'Codex işi bozuldu' } }); process.exit(1); }
  if (task.includes('görsel') && process.env.CODEX_HOME) {
    const { mkdirSync, writeFileSync } = await import('node:fs'); const path = await import('node:path');
    const folder = path.join(process.env.CODEX_HOME, 'generated_images', threadId); mkdirSync(folder, { recursive: true }); writeFileSync(path.join(folder, 'ig_1.png'), 'png');
  }
  out({ type: 'item.completed', item: { id: 'i1', type: 'agent_message', text: `Codex yardımcısı: ${task.trim().split('\n').at(-1)}` } });
  out({ type: 'turn.completed', usage: {} });
  process.exit(0);
}
let thread = null, nextRequest = 1000, active = null;
const steered = [];
const waiting = new Map();
// Codex 0.167 asks before an MCP tool call with an elicitation marked mcp_tool_call.
const mcpApproval = turnId => ({ serverName: 'unityMCP', turnId, mode: 'form', message: 'Allow the unityMCP MCP server to run tool "execute_code"?', requestedSchema: { type: 'object', properties: {} }, _meta: { codex_approval_kind: 'mcp_tool_call', persist: ['session', 'always'], tool_name: 'execute_code', tool_params: { code: 'Debug.Log(1);' } } });
const note = (method, params) => out({ method, params: { threadId: thread, ...params } });
const ask = (method, params) => new Promise(resolve => { const id = ++nextRequest; waiting.set(id, resolve); out({ id, method, params: { threadId: thread, ...params } }); });

async function turn(id, params) {
  const turnId = `turn-${id}`;
  out({ id, result: { turn: { id: turnId, status: 'inProgress', items: [] } } });
  note('turn/started', { turn: { id: turnId } });
  active = turnId;
  const text = params.input[0].text;
  if (params.input.length > 1) log({ images: params.input.slice(1) });
  // `echo:<words>`: answers with just those words and finishes.
  if (text.startsWith('echo:')) {
    const words = text.slice('echo:'.length);
    note('item/started', { turnId, item: { type: 'agentMessage', id: 'm1', text: '' } });
    note('item/completed', { turnId, item: { type: 'agentMessage', id: 'm1', text: words } });
    note('turn/completed', { turn: { id: turnId, status: 'completed' } }); active = null;
    return;
  }
  // `resim-uret:<path>`: looks at a picture, makes one saved at that path, and a tool returns another.
  if (text.startsWith('resim-uret:')) {
    const made = text.slice('resim-uret:'.length);
    note('item/completed', { turnId, item: { type: 'imageView', id: 'v1', path: made } });
    note('item/started', { turnId, item: { type: 'imageGeneration', id: 'g1', status: 'in_progress', savedPath: null } });
    note('item/completed', { turnId, item: { type: 'imageGeneration', id: 'g1', status: 'completed', revisedPrompt: 'Kırmızı kale', savedPath: made } });
    note('item/completed', { turnId, item: { type: 'mcpToolCall', id: 'p1', server: 'tarayici', tool: 'ekran', arguments: {}, status: 'completed', result: { content: [{ type: 'image', mimeType: 'image/png', data: Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), Buffer.alloc(20)]).toString('base64') }] } } });
    note('turn/completed', { turn: { id: turnId, status: 'completed' } }); active = null;
    return;
  }
  if (text.includes('soru')) {
    const answer = await ask('item/tool/requestUserInput', { turnId, itemId: 'q1', questions: [{ id: 'engine', header: 'Motor', question: 'Hangi motor?', isOther: true, isSecret: false, options: [{ label: 'Unity', description: 'C#' }, { label: 'Godot', description: '' }] }], autoResolutionMs: null });
    log({ userInput: answer });
    note('turn/completed', { turn: { id: turnId, status: 'completed' } }); active = null;
    return;
  }
  // `tam-erisim`: every kind of approval request Codex can send, even under approvalPolicy never.
  if (text.includes('tam-erisim')) {
    log({ fullAccess: await ask('item/commandExecution/requestApproval', { turnId, itemId: 'c9', command: 'git status', cwd: 'C:\\oyun', reason: 'Yükseltme' }), kind: 'command' });
    log({ fullAccess: await ask('item/fileChange/requestApproval', { turnId, itemId: 'f9', reason: null }), kind: 'file' });
    log({ fullAccess: await ask('item/permissions/requestApproval', { turnId, itemId: 'p9', cwd: 'C:\\oyun', reason: 'Ağ', permissions: { network: { enabled: true }, fileSystem: null } }), kind: 'permissions' });
    log({ fullAccess: await ask('mcpServer/elicitation/request', mcpApproval(turnId)), kind: 'mcp' });
    log({ fullAccess: await ask('mcpServer/elicitation/request', { threadId: thread, turnId, serverName: 'unityMCP', mode: 'form', message: 'Proje adı?', requestedSchema: { type: 'object', properties: { name: { type: 'string' } } }, _meta: null }), kind: 'form' });
    log({ fullAccess: await ask('execCommandApproval', { conversationId: thread, callId: 'e9', approvalId: null, command: ['git', 'status'], cwd: 'C:\\oyun', reason: null, parsedCmd: [] }), kind: 'legacy' });
    note('item/completed', { turnId, item: { type: 'agentMessage', id: 'm9', text: 'Tamam.' } });
    note('turn/completed', { turn: { id: turnId, status: 'completed' } }); active = null;
    return;
  }
  // `mcp-cagri`: an MCP tool call Codex asks about (Unity's execute_code), outside full access.
  if (text.includes('mcp-cagri')) {
    log({ mcpAnswer: await ask('mcpServer/elicitation/request', mcpApproval(turnId)) });
    note('item/completed', { turnId, item: { type: 'agentMessage', id: 'm8', text: 'MCP bitti.' } });
    note('turn/completed', { turn: { id: turnId, status: 'completed' } }); active = null;
    return;
  }
  if (text.includes('interrupt-me')) { await new Promise(resolve => waiting.set('interrupt', resolve)); note('turn/completed', { turn: { id: turnId, status: 'interrupted' } }); return; }
  note('item/started', { turnId, item: { type: 'reasoning', id: 'r1', summary: [], content: [] } });
  note('item/reasoning/summaryTextDelta', { turnId, itemId: 'r1', delta: 'Testleri çalıştırmalıyım.' });
  note('item/completed', { turnId, item: { type: 'reasoning', id: 'r1', summary: ['Testleri çalıştırmalıyım.'], content: [] } });
  note('turn/plan/updated', { turnId, plan: [{ step: 'Testleri çalıştır', status: 'inProgress' }, { step: 'Özetle', status: 'pending' }] });
  note('item/started', { turnId, item: { type: 'commandExecution', id: 'c1', command: 'npm test', cwd: 'C:\\oyun', status: 'inProgress', commandActions: [] } });
  const decision = await ask('item/commandExecution/requestApproval', { turnId, itemId: 'c1', command: 'npm test', cwd: 'C:\\oyun', reason: 'Testleri çalıştırmak için' });
  log({ approval: decision });
  if (decision.decision !== 'decline') note('item/commandExecution/outputDelta', { turnId, itemId: 'c1', delta: '12 test geçti\n' });
  note('item/completed', { turnId, item: { type: 'commandExecution', id: 'c1', command: 'npm test', status: decision.decision === 'decline' ? 'declined' : 'completed', aggregatedOutput: decision.decision === 'decline' ? '' : '12 test geçti\n', exitCode: 0 } });
  note('item/started', { turnId, item: { type: 'fileChange', id: 'f1', changes: [{ path: 'src/a.js', kind: { type: 'update' }, diff: '-eski\n+yeni' }], status: 'inProgress' } });
  note('item/completed', { turnId, item: { type: 'fileChange', id: 'f1', changes: [{ path: 'src/a.js', kind: { type: 'update' }, diff: '-eski\n+yeni' }], status: 'completed' } });
  const extra = steered.splice(0).map(item => ` Ara mesaj: ${item}`).join('');
  note('item/started', { turnId, item: { type: 'agentMessage', id: 'm1', text: '' } });
  note('item/agentMessage/delta', { turnId, itemId: 'm1', delta: 'Testler ' });
  note('item/agentMessage/delta', { turnId, itemId: 'm1', delta: 'geçti.' + extra });
  note('item/completed', { turnId, item: { type: 'agentMessage', id: 'm1', text: 'Testler geçti.' + extra } });
  note('turn/completed', { turn: { id: turnId, status: 'completed' } });
  active = null;
}

createInterface({ input: process.stdin }).on('line', line => {
  const message = JSON.parse(line);
  if (message.id != null && !message.method) { waiting.get(message.id)?.(message.result); waiting.delete(message.id); return; }
  const { id, method, params = {} } = message;
  if (method !== 'initialized') log({ method, params });
  if (method === 'initialize') out({ id, result: { userAgent: 'fake' } });
  else if (method === 'model/list') out({ id, result: { data: [{ id: 'gpt-test', model: 'gpt-test', displayName: 'GPT-Test', isDefault: true, hidden: false, supportedReasoningEfforts: [{ reasoningEffort: 'low' }, { reasoningEffort: 'high' }] }, { id: 'gizli', model: 'gizli', displayName: 'Gizli', hidden: true, supportedReasoningEfforts: [] }] } });
  else if (method === 'thread/start') { thread = 'thread-new'; out({ id, result: { thread: { id: thread }, model: 'gpt-test' } }); }
  else if (method === 'thread/resume' && String(params.threadId).startsWith('kayip')) out({ id, error: { code: -32600, message: 'thread not found' } });
  else if (method === 'thread/resume') { thread = params.threadId; out({ id, result: { thread: { id: thread }, model: params.model || 'gpt-test' } }); }
  else if (method === 'turn/start') void turn(id, params);
  else if (method === 'turn/steer') { if (params.expectedTurnId !== active) out({ id, error: { code: -32600, message: 'no active turn' } }); else { steered.push(params.input[0].text); out({ id, result: { turnId: active } }); } }
  else if (method === 'turn/interrupt') { out({ id, result: {} }); waiting.get('interrupt')?.(); waiting.delete('interrupt'); }
  else if (id != null) out({ id, error: { code: -32601, message: 'unknown' } });
});
