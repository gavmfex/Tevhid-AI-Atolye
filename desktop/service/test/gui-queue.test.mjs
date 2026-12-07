import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createService } from '../server.mjs';
import { sleep } from '../util.mjs';

// The message queue, steering, the plan card and the question panel of visual chats, against
// the fake Claude Code and Codex processes (no model is ever called).

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../..');
const claudeBinary = () => ({ file: process.execPath, args: [path.join(here, 'fake-claude.mjs')] });
const codexGuiBinary = () => ({ file: process.execPath, args: [path.join(here, 'fake-codex.mjs')] });

async function setup(name) {
  await mkdir(path.join(root, '.cache'), { recursive: true });
  const repo = await mkdtemp(path.join(root, '.cache', `${name}-`));
  await mkdir(path.join(repo, 'ui')); await writeFile(path.join(repo, 'ui', 'index.html'), '<html>Test</html>');
  return repo;
}
function client(service) {
  const call = async (pathname, body, method = body ? 'POST' : 'GET') => {
    const response = await fetch(service.origin + '/api' + pathname, { method, headers: { Authorization: `Bearer ${service.token}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    return { status: response.status, data: await response.json() };
  };
  const until = async (check, timeout = 6000) => { const end = Date.now() + timeout; while (!(await check())) { if (Date.now() > end) throw new Error('Timed out'); await sleep(25); } };
  return { call, until };
}

test('messages sent during a turn wait in a queue, can be edited, steered in, sent now, and survive a restart', async () => {
  const repo = await setup('gui-queue-test');
  let service = await createService({ repo, uiDir: path.join(repo, 'ui'), guiBinary: claudeBinary });
  let { call, until } = client(service);
  const state = async id => (await call(`/gui/${id}`)).data;
  const pending = async id => (await state(id)).messages.find(message => message.permission?.status === 'pending');
  const allow = async id => { await until(async () => !!await pending(id)); await call(`/gui/${id}/permission`, { requestId: (await pending(id)).permission.requestId, decision: 'allow' }); };
  let chatId;
  try {
    const { data: chat } = await call('/sessions', { agent: 'claude', name: 'Kuyruk', cwd: repo });
    chatId = chat.id;
    await call(`/gui/${chat.id}/send`, { text: 'Bir dosya yaz' });
    await until(async () => !!await pending(chat.id));
    const first = (await call(`/gui/${chat.id}/send`, { text: 'kuyruk-1' })).data;
    const second = (await call(`/gui/${chat.id}/send`, { text: 'kuyruk-2' })).data;
    assert.equal(first.queued, true); assert.equal(second.queued, true);
    let current = await state(chat.id);
    assert.deepEqual(current.queue.map(item => [item.text, item.state]), [['kuyruk-1', 'queued'], ['kuyruk-2', 'queued']]);
    assert.equal(current.canSteer, true, 'A CLI that reports message lifecycles can be steered.');
    assert.ok(!current.messages.some(message => message.text === 'kuyruk-1'), 'Nothing reaches the conversation (or the model) while it waits.');

    await call(`/gui/${chat.id}/queue`, { action: 'edit', id: second.id, text: 'kuyruk-2 düzenlendi' });
    await call(`/gui/${chat.id}/queue`, { action: 'steer', id: first.id });
    current = await state(chat.id);
    assert.deepEqual(current.queue.map(item => [item.text, item.state]), [['kuyruk-1', 'steering'], ['kuyruk-2 düzenlendi', 'queued']]);
    assert.equal((await call(`/gui/${chat.id}/queue`, { action: 'remove', id: first.id })).status, 400, 'A message being handed in cannot be withdrawn.');

    // The steered message is read at the next tool result; the edited one gets the next turn.
    await allow(chat.id);
    await until(async () => (await state(chat.id)).messages.some(message => message.role === 'user' && message.text === 'kuyruk-2 düzenlendi'));
    current = await state(chat.id);
    const steered = current.messages.findIndex(message => message.role === 'user' && message.text === 'kuyruk-1');
    assert.ok(steered > 0 && current.messages[steered].steered, 'The steered message joins the conversation where it was read.');
    assert.match(current.messages.slice(steered).find(message => message.role === 'assistant').blocks[0].text, /Ara mesaj: kuyruk-1/);
    assert.deepEqual(current.queue, []);
    await allow(chat.id);
    await until(async () => !(await state(chat.id)).working);

    // Send now: the running turn stops and the chosen message runs next, ahead of the others.
    await call(`/gui/${chat.id}/send`, { text: 'interrupt-me' });
    await until(async () => (await state(chat.id)).working);
    const later = (await call(`/gui/${chat.id}/send`, { text: 'sonra' })).data;
    const now = (await call(`/gui/${chat.id}/send`, { text: 'hemen' })).data;
    await call(`/gui/${chat.id}/queue`, { action: 'send', id: now.id });
    await until(async () => (await state(chat.id)).messages.some(message => message.text === 'hemen'));
    current = await state(chat.id);
    assert.deepEqual(current.queue.map(item => item.id), [later.id], 'The others keep waiting.');
    assert.match(current.messages[current.messages.findIndex(message => message.text === 'hemen') - 1].text, /durduruldu/, 'It runs after the stopped turn.');
    await allow(chat.id);
    await until(async () => (await state(chat.id)).messages.some(message => message.text === 'sonra'));
    await allow(chat.id);
    await until(async () => !(await state(chat.id)).working);

    // Stop holds the queue: nothing starts by itself, and the message waits for the user.
    await call(`/gui/${chat.id}/send`, { text: 'interrupt-me' });
    await until(async () => (await state(chat.id)).working);
    const held = (await call(`/gui/${chat.id}/send`, { text: 'bekleyen' })).data;
    await call(`/gui/${chat.id}/interrupt`, {});
    await until(async () => !(await state(chat.id)).working);
    await sleep(100);
    current = await state(chat.id);
    assert.equal(current.paused, true); assert.equal(current.working, false);
    assert.deepEqual(current.queue.map(item => item.text), ['bekleyen']);
    assert.equal(current.canSteer, false, 'Nothing to steer into when idle.');
    await call(`/gui/${chat.id}/queue`, { action: 'edit', id: held.id, text: 'bekleyen mesaj' });
  } finally { await service.close(); }

  service = await createService({ repo, uiDir: path.join(repo, 'ui'), guiBinary: claudeBinary });
  ({ call, until } = client(service));
  try {
    const restored = await state(chatId);
    assert.deepEqual(restored.queue.map(item => [item.text, item.state]), [['bekleyen mesaj', 'queued']], 'The queue lives in the service and survives a restart.');
    const id = restored.queue[0].id;
    await call(`/gui/${chatId}/queue`, { action: 'send', id });
    await until(async () => (await state(chatId)).messages.some(message => message.text === 'bekleyen mesaj'));
    assert.deepEqual((await state(chatId)).queue, []);
  } finally { await service.close(); }
});

test('a Workshop notice to a busy chat waits as a marked item, merges with the next one and reaches the agent after the turn', async () => {
  const repo = await setup('gui-notice-test');
  const service = await createService({ repo, uiDir: path.join(repo, 'ui'), guiBinary: claudeBinary });
  const { call, until } = client(service);
  const state = async id => (await call(`/gui/${id}`)).data;
  const pending = async id => (await state(id)).messages.find(message => message.permission?.status === 'pending');
  try {
    const { data: chat } = await call('/sessions', { agent: 'claude', name: 'Beyin', cwd: repo });
    await call(`/gui/${chat.id}/send`, { text: 'Bir dosya yaz' });
    await until(async () => !!await pending(chat.id));
    const done = '[Atölye bildirimi] Bitti: Mescit modeli (w1111111) · C:\\oyun\\mescit.png', asks = '[Atölye bildirimi] Soru bekliyor: Kubbe (w2222222)';
    const notice = text => service.sessions.input(chat.id, text, { coordinator: true, submit: true, notice: true });
    const first = await notice(done);
    await call(`/gui/${chat.id}/send`, { text: 'kullanıcının mesajı' });
    const second = await notice(asks);
    assert.equal(second.id, first.id, 'Notices waiting together become one message.');
    let current = await state(chat.id);
    assert.deepEqual(current.queue.map(item => [item.notice === true, item.text]), [[true, `${done}\n${asks}`], [false, 'kullanıcının mesajı']]);
    for (const action of ['edit', 'send', 'steer']) assert.equal((await call(`/gui/${chat.id}/queue`, { action, id: first.id, text: 'x' })).status, 400, `A notice is not handled like a message (${action}).`);

    // After the turn it reaches the agent as one marked message with the full text; it is not the chat's request.
    await call(`/gui/${chat.id}/permission`, { requestId: (await pending(chat.id)).permission.requestId, decision: 'allow' });
    await until(async () => (await state(chat.id)).messages.some(message => message.notice));
    current = await state(chat.id);
    const sent = current.messages.find(message => message.notice);
    assert.deepEqual([sent.role, sent.text], ['user', `${done}\n${asks}`]);
    assert.notEqual(service.sessions.get(chat.id).latestPrompt, sent.text, 'A notice is not the chat\'s latest request.');
  } finally { await service.close(); }
});

test('a message steered in during the final answer keeps the chat working until its follow-up turn ends', async () => {
  const repo = await setup('gui-steer-late-test');
  const service = await createService({ repo, uiDir: path.join(repo, 'ui'), guiBinary: claudeBinary });
  const { call, until } = client(service);
  const events = [];
  service.sessions.gui.on('message', value => events.push({ message: value.message })); service.sessions.gui.on('state', value => events.push({ working: value.working }));
  try {
    const { data: chat } = await call('/sessions', { agent: 'claude', name: 'Geç', cwd: repo });
    await call(`/gui/${chat.id}/send`, { text: 'late-steer yaz' });
    await until(async () => (await call(`/gui/${chat.id}`)).data.messages.some(message => message.permission?.status === 'pending'));
    const item = (await call(`/gui/${chat.id}/send`, { text: 'geç mesaj' })).data;
    await call(`/gui/${chat.id}/queue`, { action: 'steer', id: item.id });
    const before = events.length;
    const card = (await call(`/gui/${chat.id}`)).data.messages.find(message => message.permission?.status === 'pending');
    await call(`/gui/${chat.id}/permission`, { requestId: card.permission.requestId, decision: 'allow' });
    await until(async () => (await call(`/gui/${chat.id}`)).data.messages.some(message => message.role === 'assistant' && message.blocks.some(block => /Sonra okunan: geç mesaj/.test(block.text || ''))));
    await until(async () => !(await call(`/gui/${chat.id}`)).data.working);
    const after = events.slice(before);
    const read = after.findIndex(event => event.message?.text === 'geç mesaj');
    assert.ok(read > 0 && after[read].message.steered);
    assert.ok(!after.slice(0, read).some(event => event.working === false), 'The first result does not end the turn while the steered message waits to start.');
  } finally { await service.close(); }
});

test('plans are approved, revised with feedback or rejected, and questions are answered from the panel', async () => {
  const repo = await setup('gui-plan-question-test');
  const log = path.join(repo, 'claude.log');
  process.env.FAKE_CLAUDE_LOG = log;
  const service = await createService({ repo, uiDir: path.join(repo, 'ui'), guiBinary: claudeBinary });
  const { call, until } = client(service);
  const pending = async id => (await call(`/gui/${id}`)).data.messages.find(message => message.permission?.status === 'pending');
  const decisions = async () => (await readFile(log, 'utf8')).trim().split('\n').map(line => JSON.parse(line)).filter(entry => entry.tool);
  try {
    const { data: chat } = await call('/sessions', { agent: 'claude', name: 'Plan', cwd: repo });
    await call(`/gui/${chat.id}/send`, { text: 'ask-question' });
    await until(async () => !!await pending(chat.id));
    let card = await pending(chat.id);
    assert.equal(card.permission.toolName, 'AskUserQuestion'); assert.equal(card.permission.canRemember, false);
    assert.equal(card.permission.input.questions.length, 2);
    assert.equal((await call(`/gui/${chat.id}/permission`, { requestId: card.permission.requestId, decision: 'answer', answers: { 'Hangi motor?': [], 'Hangi platformlar?': [] } })).status, 400, 'At least one question needs an answer (one may be skipped since 4cc01bf).');
    assert.equal((await call(`/gui/${chat.id}/permission`, { requestId: card.permission.requestId, decision: 'allow' })).status, 400);
    await call(`/gui/${chat.id}/permission`, { requestId: card.permission.requestId, decision: 'answer', answers: { 'Hangi motor?': ['Unity'], 'Hangi platformlar?': ['Android', 'Telefon ve tablet'] } });
    await until(async () => !(await call(`/gui/${chat.id}`)).data.working);
    assert.deepEqual((await decisions()).at(-1).decision.updatedInput.answers, { 'Hangi motor?': 'Unity', 'Hangi platformlar?': 'Android, Telefon ve tablet' }, 'Answers go back keyed by question text, several picks joined by commas.');
    let state = (await call(`/gui/${chat.id}`)).data;
    card = state.messages.find(message => message.permission?.toolName === 'AskUserQuestion');
    assert.equal(card.permission.status, 'answered'); assert.deepEqual(card.permission.answers['Hangi platformlar?'], ['Android', 'Telefon ve tablet']);

    await call(`/gui/${chat.id}/settings`, { permissionMode: 'plan' });
    await call(`/gui/${chat.id}/send`, { text: 'plan-me' });
    await until(async () => !!await pending(chat.id));
    card = await pending(chat.id);
    assert.equal(card.permission.toolName, 'ExitPlanMode');
    assert.equal((await call(`/gui/${chat.id}/permission`, { requestId: card.permission.requestId, decision: 'always' })).status, 400, 'A plan has its own answers.');
    await call(`/gui/${chat.id}/permission`, { requestId: card.permission.requestId, decision: 'deny', feedback: 'Önce ışığı düzelt' });
    await until(async () => !(await call(`/gui/${chat.id}`)).data.working);
    let decision = (await decisions()).at(-1).decision;
    assert.equal(decision.behavior, 'deny'); assert.match(decision.message, /Önce ışığı düzelt/); assert.match(decision.message, /Revise the plan/);
    state = (await call(`/gui/${chat.id}`)).data;
    assert.equal(state.messages.findLast(message => message.permission).permission.status, 'revise');
    assert.equal(state.settings.permissionMode, 'plan', 'Asking for changes keeps planning.');

    await call(`/gui/${chat.id}/send`, { text: 'plan-me' });
    await until(async () => !!await pending(chat.id));
    await call(`/gui/${chat.id}/permission`, { requestId: (await pending(chat.id)).permission.requestId, decision: 'deny' });
    await until(async () => !(await call(`/gui/${chat.id}`)).data.working);
    assert.match((await decisions()).at(-1).decision.message, /rejected this plan/);

    await call(`/gui/${chat.id}/send`, { text: 'plan-me' });
    await until(async () => !!await pending(chat.id));
    await call(`/gui/${chat.id}/permission`, { requestId: (await pending(chat.id)).permission.requestId, decision: 'allow-edits' });
    await until(async () => !(await call(`/gui/${chat.id}`)).data.working);
    decision = (await decisions()).at(-1).decision;
    assert.equal(decision.behavior, 'allow'); assert.deepEqual(decision.updatedPermissions, [{ type: 'setMode', mode: 'acceptEdits', destination: 'session' }]);
    assert.equal((await call(`/gui/${chat.id}`)).data.settings.permissionMode, 'acceptEdits', 'An approved plan leaves plan mode.');
  } finally { await service.close(); delete process.env.FAKE_CLAUDE_LOG; }
});

test('Codex takes a queued message with turn/steer and answers request_user_input from the question panel', async () => {
  const repo = await setup('codex-queue-test');
  const log = path.join(repo, 'codex.log');
  process.env.FAKE_CODEX_LOG = log;
  const service = await createService({ repo, uiDir: path.join(repo, 'ui'), codexGuiBinary });
  const { call, until } = client(service);
  // This test checks the ask-first modes; the full-access default (2026-11-24) is turned off for it.
  await call('/settings', { defaultBypass: false });
  const entries = async () => (await readFile(log, 'utf8')).trim().split('\n').map(line => JSON.parse(line));
  const pending = async id => (await call(`/gui/${id}`)).data.messages.find(message => message.permission?.status === 'pending');
  try {
    const { data: chat } = await call('/sessions', { agent: 'codex', name: 'Codex kuyruk', cwd: repo });
    await call(`/gui/${chat.id}/send`, { text: 'Testleri çalıştır' });
    await until(async () => !!await pending(chat.id));
    assert.equal((await call(`/gui/${chat.id}`)).data.canSteer, true);
    const item = (await call(`/gui/${chat.id}/send`, { text: 'ara' })).data;
    await call(`/gui/${chat.id}/queue`, { action: 'steer', id: item.id });
    const steer = (await entries()).find(entry => entry.method === 'turn/steer');
    assert.equal(steer.params.expectedTurnId, 'turn-3'); assert.equal(steer.params.input[0].text, 'ara');
    let state = (await call(`/gui/${chat.id}`)).data;
    assert.deepEqual(state.queue, []); assert.ok(state.messages.some(message => message.text === 'ara' && message.steered));
    await call(`/gui/${chat.id}/permission`, { requestId: (await pending(chat.id)).permission.requestId, decision: 'allow' });
    await until(async () => !(await call(`/gui/${chat.id}`)).data.working);
    state = (await call(`/gui/${chat.id}`)).data;
    assert.match(state.messages.at(-1).blocks.find(block => block.type === 'text').text, /Ara mesaj: ara/);

    await call(`/gui/${chat.id}/send`, { text: 'soru sor' });
    await until(async () => !!await pending(chat.id));
    const card = await pending(chat.id);
    assert.equal(card.permission.toolName, 'AskUserQuestion');
    assert.deepEqual(card.permission.input.questions[0], { id: 'engine', header: 'Motor', question: 'Hangi motor?', multiSelect: false, options: [{ label: 'Unity', description: 'C#' }, { label: 'Godot', description: '' }], other: true, secret: false });
    await call(`/gui/${chat.id}/permission`, { requestId: card.permission.requestId, decision: 'answer', answers: { engine: ['Godot 4'] } });
    await until(async () => !(await call(`/gui/${chat.id}`)).data.working);
    assert.deepEqual((await entries()).find(entry => entry.userInput).userInput, { answers: { engine: { answers: ['Godot 4'] } } });
  } finally { await service.close(); delete process.env.FAKE_CODEX_LOG; }
});

test('a waiting message sent now goes back to the front of the queue when its turn cannot start', async () => {
  const { GuiChats } = await import('../gui-chat.mjs');
  const item = { id: 'a', text: 'hemen', at: '', state: 'queued' };
  const chat = { queue: [{ id: 'b', text: 'sonra', at: '', state: 'queued' }, item], working: false, delivering: false, paused: false, pending: new Map() };
  const fake = Object.assign(Object.create(GuiChats.prototype), { closed: false, load: async () => chat, save() {}, emitState() {}, deliver: async () => { throw new Error('Ajan hazırlanamadı'); } });
  await assert.rejects(fake.queueAction({ id: 's' }, { action: 'send', id: 'a' }), /hazırlanamadı/);
  assert.deepEqual(chat.queue.map(entry => entry.id), ['a', 'b'], 'The message is not lost.');
  assert.equal(chat.paused, true);
  // The automatic path keeps the same rule.
  const messages = [];
  fake.push = (session, target, fields) => messages.push(fields);
  chat.paused = false;
  fake.drain({ id: 's' }, chat);
  await sleep(10);
  assert.deepEqual(chat.queue.map(entry => entry.id), ['a', 'b']);
  assert.equal(messages[0]?.role, 'error');
});
