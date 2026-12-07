import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createService } from '../server.mjs';
import { sleep } from '../util.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../..');

test('visual Claude chats stream messages, ask for permission, stop and keep settings', async () => {
  await mkdir(path.join(root, '.cache'), { recursive: true });
  const repo = await mkdtemp(path.join(root, '.cache', 'gui-chat-test-'));
  await mkdir(path.join(repo, 'ui')); await writeFile(path.join(repo, 'ui', 'index.html'), '<html>Test</html>');
  const log = path.join(repo, 'args.log');
  process.env.FAKE_CLAUDE_LOG = log;
  const events = [];
  const service = await createService({ repo, uiDir: path.join(repo, 'ui'), guiBinary: () => ({ file: process.execPath, args: [path.join(here, 'fake-claude.mjs')] }) });
  service.sessions.gui.on('message', value => events.push(value)); service.sessions.gui.on('draft', value => events.push({ draft: value }));
  const call = async (pathname, body, method = body ? 'POST' : 'GET') => {
    const response = await fetch(service.origin + '/api' + pathname, { method, headers: { Authorization: `Bearer ${service.token}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    return { status: response.status, data: await response.json() };
  };
  const until = async (check, timeout = 5000) => { const end = Date.now() + timeout; while (!(await check())) { if (Date.now() > end) throw new Error('Timed out'); await sleep(25); } };
  try {
    const announced = [];
    service.sessions.on('session', session => announced.push(session.id));
    const { data: chat } = await call('/sessions', { agent: 'claude', name: 'Görsel deneme', cwd: repo });
    assert.ok(announced.includes(chat.id), 'Open windows are told about a new visual chat right away.');
    assert.equal(chat.view, 'gui'); assert.equal(chat.status, 'running');

    await call(`/gui/${chat.id}/send`, { text: 'Bir dosya yaz' });
    const queued = (await call(`/gui/${chat.id}/send`, { text: 'ikinci' })).data;
    assert.equal(queued.queued, true, 'One turn at a time: a message sent meanwhile waits in the queue.');
    await call(`/gui/${chat.id}/queue`, { action: 'remove', id: queued.id });
    await until(async () => (await call(`/gui/${chat.id}`)).data.messages.some(message => message.role === 'permission'));
    let state = (await call(`/gui/${chat.id}`)).data;
    assert.equal(state.working, true); assert.equal(state.modelName, 'claude-default-test');
    assert.equal(typeof state.turnStarted, 'number');
    assert.equal((await call(`/gui/${chat.id}`)).data.turnStarted, state.turnStarted, 'Opening a running chat preserves its start.');
    const assistant = state.messages.find(message => message.role === 'assistant');
    assert.deepEqual(assistant.blocks.map(block => block.type), ['thinking', 'text', 'tool']);
    assert.equal(assistant.blocks[1].text, 'Tamam, yazıyorum.');
    assert.deepEqual(assistant.blocks[2].input, { file_path: 'merhaba.txt', content: 'selam' });
    assert.equal(service.sessions.get(chat.id).activity, 'waiting', 'A pending permission makes the chat wait for the user.');
    const permission = state.messages.find(message => message.role === 'permission');
    assert.equal(permission.permission.toolName, 'Write'); assert.equal(permission.permission.canRemember, true);

    await call(`/gui/${chat.id}/permission`, { requestId: permission.permission.requestId, decision: 'always' });
    await until(async () => !(await call(`/gui/${chat.id}`)).data.working);
    state = (await call(`/gui/${chat.id}`)).data;
    const tool = state.messages.find(message => message.role === 'assistant').blocks[2];
    assert.equal(state.turnStarted, null, 'An idle chat has no running counter.');
    assert.equal(tool.result, 'File created'); assert.equal(tool.done, true);
    assert.equal(state.messages.find(message => message.role === 'permission').permission.status, 'always');
    assert.match(state.messages.at(-1).blocks[0].text, /Dosya hazır/);
    const session = service.sessions.get(chat.id);
    assert.equal(session.unread, true); assert.match(session.preview, /Dosya hazır/); assert.equal(session.hasConversation, true);
    assert.ok(events.some(event => event.message?.role === 'assistant'), 'Messages are pushed to the UI.');

    // New settings restart the CLI for the next message and resume the same conversation.
    await call(`/gui/${chat.id}/settings`, { model: 'opus', effort: 'high', permissionMode: 'acceptEdits' });
    assert.equal((await call(`/gui/${chat.id}/settings`, { model: 'gpt' })).status, 400);
    await call(`/gui/${chat.id}/send`, { text: 'interrupt-later' });
    await until(async () => (await call(`/gui/${chat.id}`)).data.messages.some(message => message.blocks?.some(block => block.text === 'Yarım yanıt')));
    assert.equal((await call(`/gui/${chat.id}`)).data.modelName, 'claude-opus-test');
    await call(`/gui/${chat.id}/interrupt`, {});
    await until(async () => !(await call(`/gui/${chat.id}`)).data.working);
    assert.match((await call(`/gui/${chat.id}`)).data.messages.at(-1).text, /durduruldu/);
    const runs = (await readFile(log, 'utf8')).trim().split('\n').map(line => JSON.parse(line)).filter(Array.isArray);
    assert.ok(runs[0].includes('--session-id') && !runs[0].includes('--model'), 'First run names the conversation and lets Claude Code pick the model.');
    const second = runs.at(-1);
    assert.equal(second[second.indexOf('--resume') + 1], chat.nativeId);
    assert.equal(second[second.indexOf('--model') + 1], 'opus'); assert.equal(second[second.indexOf('--effort') + 1], 'high'); assert.equal(second[second.indexOf('--permission-mode') + 1], 'acceptEdits');

    // The prompt library and "Show to AI" put text into the message box instead of sending it.
    await call(`/sessions/${chat.id}/input`, { text: 'C:\\inbox\\ekran.png ', paste: true, submit: false, manual: true });
    assert.ok(events.some(event => event.draft?.text === 'C:\\inbox\\ekran.png '));
    assert.match((await call(`/sessions/${chat.id}/screen`)).data.screen, /Kullanıcı: Bir dosya yaz/);
  } finally { await service.close(); delete process.env.FAKE_CLAUDE_LOG; }
  // Messages survive a restart of the app.
  const again = await createService({ repo, uiDir: path.join(repo, 'ui'), guiBinary: () => ({ file: process.execPath, args: [path.join(here, 'fake-claude.mjs')] }) });
  try {
    const restored = again.sessions.list().find(item => item.view === 'gui');
    assert.equal(restored.status, 'running');
    const response = await fetch(`${again.origin}/api/gui/${restored.id}`, { headers: { Authorization: `Bearer ${again.token}` } });
    assert.ok((await response.json()).messages.length >= 5);
  } finally { await again.close(); }
});

test('the message box gets folders, auto mode, context, plan limits, commands and connectors', async () => {
  await mkdir(path.join(root, '.cache'), { recursive: true });
  const repo = await mkdtemp(path.join(root, '.cache', 'gui-composer-test-'));
  const extra = path.join(repo, 'ek klasor');
  await mkdir(path.join(repo, 'ui')); await mkdir(extra); await writeFile(path.join(repo, 'ui', 'index.html'), '<html>Test</html>');
  const log = path.join(repo, 'args.log');
  process.env.FAKE_CLAUDE_LOG = log;
  const service = await createService({ repo, uiDir: path.join(repo, 'ui'), guiBinary: () => ({ file: process.execPath, args: [path.join(here, 'fake-claude.mjs')] }) });
  const pushed = [];
  service.sessions.gui.on('limits', value => pushed.push(value)); service.sessions.gui.on('commands', value => pushed.push(value));
  const call = async (pathname, body, method = body ? 'POST' : 'GET') => {
    const response = await fetch(service.origin + '/api' + pathname, { method, headers: { Authorization: `Bearer ${service.token}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    return { status: response.status, data: await response.json() };
  };
  const until = async (check, timeout = 5000) => { const end = Date.now() + timeout; while (!(await check())) { if (Date.now() > end) throw new Error('Timed out'); await sleep(25); } };
  try {
    const { data: chat } = await call('/sessions', { agent: 'claude', name: 'Kutu', cwd: repo });
    assert.equal((await call(`/gui/${chat.id}/settings`, { addDirs: [path.join(repo, 'yok')] })).status, 400, 'Missing folders are refused.');
    const settings = (await call(`/gui/${chat.id}/settings`, { permissionMode: 'auto', addDirs: [extra, extra, repo] })).data;
    assert.deepEqual(settings.addDirs, [extra], 'Duplicates and the working folder itself are dropped.');
    assert.equal(service.sessions.list().find(item => item.id === chat.id).addDirs[0], extra);

    await call(`/gui/${chat.id}/send`, { text: 'Bir dosya yaz' });
    await until(async () => (await call(`/gui/${chat.id}`)).data.messages.some(message => message.role === 'permission'));
    let state = (await call(`/gui/${chat.id}`)).data;
    assert.equal(state.activeMode, 'auto');
    assert.deepEqual(state.mcp, [{ name: 'unity', status: 'connected' }]);
    assert.deepEqual(state.commands.map(command => command.name), ['compact', 'pixel-art']);
    assert.equal(state.commands[0].description, 'Free up context.', 'Descriptions are cut to their first sentence.');
    assert.deepEqual(state.limits.windows.map(window => [window.id, window.utilization, window.resetsAt]), [['five_hour', 0.46, 1790935800000], ['seven_day', 0.65, 1791205200000]]);
    assert.ok(pushed.some(value => value.limits) && pushed.some(value => value.commands), 'Limits and commands are pushed to open windows.');
    await call(`/gui/${chat.id}/permission`, { requestId: state.messages.find(message => message.role === 'permission').permission.requestId, decision: 'allow' });
    await until(async () => !(await call(`/gui/${chat.id}`)).data.working);
    state = (await call(`/gui/${chat.id}`)).data;
    assert.deepEqual(state.context, { used: 10 + 17936 + 8488 + 41, window: 200000 }, 'Context counts what the last request sent and wrote.');
    const run = (await readFile(log, 'utf8')).trim().split('\n').map(line => JSON.parse(line)).filter(Array.isArray).at(-1);
    assert.equal(run[run.indexOf('--permission-mode') + 1], 'auto');
    assert.equal(run[run.indexOf('--add-dir') + 1], extra);

    // The model picker lists what Claude Code itself offers, with real names.
    const models = (await call(`/gui/${chat.id}/models`)).data;
    assert.deepEqual(models.map(model => [model.id, model.name, model.isDefault]), [['opus', 'Opus 9.9', true], ['haiku', 'Haiku 9.0', false], ['claude-opus-8-8', 'Opus 8.8', false]]);
    assert.equal(models[1].noEffort, true); assert.deepEqual(models[0].efforts, ['low', 'high']);
    assert.equal((await call(`/gui/${chat.id}/settings`, { model: 'claude-opus-8-8' })).status, 200, 'Older models from the list can be chosen.');
  } finally { await service.close(); delete process.env.FAKE_CLAUDE_LOG; }
});
test('Skip permissions chosen mid-turn takes effect at once and answers the waiting request', async () => {
  await mkdir(path.join(root, '.cache'), { recursive: true });
  const repo = await mkdtemp(path.join(root, '.cache', 'gui-mode-test-'));
  await mkdir(path.join(repo, 'ui')); await writeFile(path.join(repo, 'ui', 'index.html'), '<html>Test</html>');
  const log = path.join(repo, 'args.log');
  process.env.FAKE_CLAUDE_LOG = log;
  const service = await createService({ repo, uiDir: path.join(repo, 'ui'), guiBinary: () => ({ file: process.execPath, args: [path.join(here, 'fake-claude.mjs')] }) });
  const call = async (pathname, body) => {
    const response = await fetch(service.origin + '/api' + pathname, { method: body ? 'POST' : 'GET', headers: { Authorization: `Bearer ${service.token}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    return { status: response.status, data: await response.json() };
  };
  // This test checks the ask-first modes; the full-access default (2026-11-24) is turned off for it.
  await call('/settings', { defaultBypass: false });
  const until = async (check, timeout = 5000) => { const end = Date.now() + timeout; while (!(await check())) { if (Date.now() > end) throw new Error('Timed out'); await sleep(25); } };
  try {
    const { data: chat } = await call('/sessions', { agent: 'claude', name: 'İzin deneme', cwd: repo });
    await call(`/gui/${chat.id}/send`, { text: 'Bir dosya yaz' });
    await until(async () => (await call(`/gui/${chat.id}`)).data.messages.some(message => message.permission?.status === 'pending'));
    // Manual asked for the file; switching to Skip permissions lets it through without a restart.
    assert.equal((await call(`/gui/${chat.id}/settings`, { permissionMode: 'bypassPermissions' })).data.permissionMode, 'bypassPermissions');
    await until(async () => !(await call(`/gui/${chat.id}`)).data.working);
    const state = (await call(`/gui/${chat.id}`)).data;
    assert.equal(state.messages.find(message => message.role === 'permission').permission.status, 'allowed');
    assert.match(state.messages.at(-1).blocks[0].text, /Dosya hazır/);
    const runs = (await readFile(log, 'utf8')).trim().split('\n').map(line => JSON.parse(line)).filter(Array.isArray);
    assert.equal(runs.length, 1, 'The CLI was not restarted.');
    assert.ok(runs[0].includes('--allow-dangerously-skip-permissions'), 'Started so that the switch is allowed.');
  } finally { await service.close(); }
});
