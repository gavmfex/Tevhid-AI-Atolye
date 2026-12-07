import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createService } from '../server.mjs';
import { sleep } from '../util.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../..');

test('visual Codex chats map app-server items and approvals to messages and keep the thread', async () => {
  await mkdir(path.join(root, '.cache'), { recursive: true });
  const repo = await mkdtemp(path.join(root, '.cache', 'codex-chat-test-'));
  await mkdir(path.join(repo, 'ui')); await writeFile(path.join(repo, 'ui', 'index.html'), '<html>Test</html>');
  const log = path.join(repo, 'codex.log');
  process.env.FAKE_CODEX_LOG = log;
  const codexGuiBinary = () => ({ file: process.execPath, args: [path.join(here, 'fake-codex.mjs')] });
  const service = await createService({ repo, uiDir: path.join(repo, 'ui'), codexGuiBinary });
  const call = async (pathname, body, method = body ? 'POST' : 'GET') => {
    const response = await fetch(service.origin + '/api' + pathname, { method, headers: { Authorization: `Bearer ${service.token}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    return { status: response.status, data: await response.json() };
  };
  // This test checks the ask-first modes; the full-access default (2026-11-24) is turned off for it.
  await call('/settings', { defaultBypass: false });
  const until = async (check, timeout = 6000) => { const end = Date.now() + timeout; while (!(await check())) { if (Date.now() > end) throw new Error('Timed out'); await sleep(25); } };
  const entries = async () => (await readFile(log, 'utf8')).trim().split('\n').map(line => JSON.parse(line));
  try {
    const { data: chat } = await call('/sessions', { agent: 'codex', name: 'Codex deneme', cwd: repo });
    assert.equal(chat.view, 'gui'); assert.equal(chat.permissionMode, 'auto');
    const models = (await call(`/gui/${chat.id}/models`)).data;
    assert.deepEqual(models.map(model => model.id), ['gpt-test'], 'Hidden models are left out.');
    assert.deepEqual(models[0].efforts, ['low', 'high']);

    await call(`/gui/${chat.id}/settings`, { model: 'gpt-test', effort: 'high' });
    await call(`/gui/${chat.id}/send`, { text: 'Testleri çalıştır' });
    await until(async () => (await call(`/gui/${chat.id}`)).data.messages.some(message => message.role === 'permission'));
    let state = (await call(`/gui/${chat.id}`)).data;
    assert.equal(state.agent, 'codex'); assert.equal(state.modelName, 'gpt-test');
    assert.equal(typeof state.turnStarted, 'number');
    assert.equal((await call(`/gui/${chat.id}`)).data.turnStarted, state.turnStarted, 'Codex keeps its running turn start across views too.');
    const card = state.messages.find(message => message.role === 'permission');
    assert.equal(card.permission.toolName, 'Bash'); assert.equal(card.permission.input.command, 'npm test');
    assert.equal(service.sessions.get(chat.id).activity, 'waiting');
    await call(`/gui/${chat.id}/permission`, { requestId: card.permission.requestId, decision: 'always' });
    await until(async () => !(await call(`/gui/${chat.id}`)).data.working);
    state = (await call(`/gui/${chat.id}`)).data;
    // Work after the approval continues below the permission card.
    assert.equal(state.turnStarted, null);
    assert.deepEqual(state.messages.map(message => message.role), ['user', 'assistant', 'permission', 'assistant']);
    const [before, after] = state.messages.filter(message => message.role === 'assistant');
    assert.deepEqual(before.blocks.map(block => block.name || block.type), ['thinking', 'TodoWrite', 'Bash']);
    assert.deepEqual(after.blocks.map(block => block.name || block.type), ['FileChange', 'text']);
    assert.equal(before.blocks[0].text, 'Testleri çalıştırmalıyım.');
    assert.equal(before.blocks[2].result, '12 test geçti\n'); assert.equal(before.blocks[2].done, true);
    assert.equal(after.blocks[0].input.changes[0].path, 'src/a.js');
    assert.equal(after.blocks[1].text, 'Testler geçti.');
    const session = service.sessions.get(chat.id);
    assert.equal(session.nativeId, 'thread-new'); assert.equal(session.unread, true); assert.match(session.preview, /Testler geçti/);
    const log1 = await entries();
    assert.deepEqual(log1.find(item => item.approval).approval, { decision: 'acceptForSession' });
    const turn = log1.find(item => item.method === 'turn/start').params;
    assert.equal(turn.model, 'gpt-test'); assert.equal(turn.effort, 'high'); assert.equal(turn.approvalPolicy, 'on-request');
    assert.equal(turn.sandboxPolicy, undefined, 'Auto keeps the thread sandbox (and its config.toml roots).');
    assert.equal(log1.find(item => item.method === 'thread/start').params.sandbox, 'workspace-write');

    // A new permission mode restarts Codex on the same thread with the new sandbox.
    await call(`/gui/${chat.id}/settings`, { permissionMode: 'read-only' });
    await call(`/gui/${chat.id}/send`, { text: 'interrupt-me' });
    await until(async () => (await entries()).some(item => item.method === 'thread/resume'));
    const resume = (await entries()).find(item => item.method === 'thread/resume').params;
    assert.equal(resume.threadId, 'thread-new'); assert.equal(resume.sandbox, 'read-only');
    await until(async () => (await entries()).filter(item => item.method === 'turn/start').length === 2);
    assert.deepEqual((await entries()).filter(item => item.method === 'turn/start')[1].params.sandboxPolicy, { type: 'readOnly', networkAccess: false });
    await call(`/gui/${chat.id}/interrupt`, {});
    await until(async () => !(await call(`/gui/${chat.id}`)).data.working);
    assert.match((await call(`/gui/${chat.id}`)).data.messages.at(-1).text, /durduruldu/);
    assert.equal((await call(`/gui/${chat.id}/settings`, { permissionMode: 'plan' })).status, 400, 'Claude-only modes are rejected for Codex.');
  } finally { await service.close(); delete process.env.FAKE_CODEX_LOG; }
});

test('full-access Codex chats approve every request on their own, send the sandbox per turn, and say when a thread cannot be resumed', async () => {
  await mkdir(path.join(root, '.cache'), { recursive: true });
  const repo = await mkdtemp(path.join(root, '.cache', 'codex-full-test-'));
  await mkdir(path.join(repo, 'ui')); await writeFile(path.join(repo, 'ui', 'index.html'), '<html>Test</html>');
  const log = path.join(repo, 'codex.log');
  process.env.FAKE_CODEX_LOG = log;
  const codexGuiBinary = () => ({ file: process.execPath, args: [path.join(here, 'fake-codex.mjs')] });
  const service = await createService({ repo, uiDir: path.join(repo, 'ui'), codexGuiBinary });
  const call = async (pathname, body, method = body ? 'POST' : 'GET') => {
    const response = await fetch(service.origin + '/api' + pathname, { method, headers: { Authorization: `Bearer ${service.token}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    return { status: response.status, data: await response.json() };
  };
  const until = async (check, timeout = 6000) => { const end = Date.now() + timeout; while (!(await check())) { if (Date.now() > end) throw new Error('Timed out'); await sleep(25); } };
  const entries = async () => (await readFile(log, 'utf8')).trim().split('\n').map(line => JSON.parse(line));
  // The service log is stderr; keep the driver's lines to check them.
  const written = [], write = process.stderr.write;
  process.stderr.write = function (chunk, ...rest) { if (String(chunk).startsWith('[codex ')) { written.push(String(chunk)); return true; } return write.call(this, chunk, ...rest); };
  try {
    const { data: chat } = await call('/sessions', { agent: 'codex', name: 'Codex tam', cwd: repo });
    await call(`/gui/${chat.id}/settings`, { permissionMode: 'full-access' });
    await call(`/gui/${chat.id}/send`, { text: 'tam-erisim' });
    await until(async () => (await entries()).filter(item => item.fullAccess).length === 6 && !(await call(`/gui/${chat.id}`)).data.working);
    const state = (await call(`/gui/${chat.id}`)).data;
    assert.ok(!state.messages.some(message => message.role === 'permission'), 'No approval card in full access.');
    assert.notEqual(service.sessions.get(chat.id).activity, 'waiting');
    const answers = Object.fromEntries((await entries()).filter(item => item.fullAccess).map(item => [item.kind, item.fullAccess]));
    assert.deepEqual(answers, { command: { decision: 'acceptForSession' }, file: { decision: 'acceptForSession' }, permissions: { permissions: { network: { enabled: true } }, scope: 'session' }, legacy: { decision: 'approved_for_session' }, mcp: { action: 'accept', content: {}, _meta: { persist: 'session' } }, form: { action: 'decline', content: null, _meta: null } });
    const start = (await entries()).find(item => item.method === 'thread/start').params;
    assert.equal(start.sandbox, 'danger-full-access'); assert.equal(start.approvalPolicy, 'never');
    const turn = (await entries()).find(item => item.method === 'turn/start').params;
    assert.equal(turn.approvalPolicy, 'never'); assert.deepEqual(turn.sandboxPolicy, { type: 'dangerFullAccess' });
    assert.equal(written.filter(line => line.includes('full-access: auto-approved')).length, 5);
    assert.ok(written.some(line => line.includes('auto-approved MCP mcp__unityMCP__execute_code')));
    assert.ok(written.some(line => line.includes('item/commandExecution/requestApproval (git status)')));

    // Another mode asks again (a card), and a thread Codex no longer knows is said aloud, logged and replaced.
    await call(`/gui/${chat.id}/settings`, { permissionMode: 'auto' });
    assert.equal(service.sessions.get(chat.id).bypass, false, 'bypass follows the mode');
    service.sessions.get(chat.id).nativeId = 'kayip-thread';
    await call(`/gui/${chat.id}/send`, { text: 'Testleri çalıştır' });
    await until(async () => (await call(`/gui/${chat.id}`)).data.messages.some(message => message.role === 'permission'));
    const later = (await call(`/gui/${chat.id}`)).data;
    assert.ok(later.messages.some(message => message.role === 'error' && message.text.includes('sürdürülemedi (thread not found)')));
    assert.ok(written.some(line => line.includes('thread/resume kayip-thread failed') && line.includes('thread not found')));
    assert.equal((await entries()).filter(item => item.method === 'thread/start').length, 2);
    assert.equal(service.sessions.get(chat.id).nativeId, 'thread-new');
    const card = later.messages.find(message => message.role === 'permission');
    await call(`/gui/${chat.id}/permission`, { requestId: card.permission.requestId, decision: 'deny' });
    await until(async () => !(await call(`/gui/${chat.id}`)).data.working);

    // Outside full access an MCP tool call is a card, not a silent "user rejected MCP tool call".
    await call(`/gui/${chat.id}/send`, { text: 'mcp-cagri' });
    await until(async () => (await call(`/gui/${chat.id}`)).data.messages.some(message => message.permission?.toolName === 'mcp__unityMCP__execute_code' && message.permission.status === 'pending'));
    const mcpCard = (await call(`/gui/${chat.id}`)).data.messages.find(message => message.permission?.toolName === 'mcp__unityMCP__execute_code');
    assert.deepEqual(mcpCard.permission.input, { code: 'Debug.Log(1);' });
    await call(`/gui/${chat.id}/permission`, { requestId: mcpCard.permission.requestId, decision: 'always' });
    await until(async () => (await entries()).some(item => item.mcpAnswer) && !(await call(`/gui/${chat.id}`)).data.working);
    assert.deepEqual((await entries()).find(item => item.mcpAnswer).mcpAnswer, { action: 'accept', content: {}, _meta: { persist: 'session' } });

    // Full access switched on again approves it without a card, and bypass follows.
    await call(`/gui/${chat.id}/settings`, { permissionMode: 'full-access' });
    assert.equal(service.sessions.get(chat.id).bypass, true);
  } finally { process.stderr.write = write; await service.close(); delete process.env.FAKE_CODEX_LOG; }
});
