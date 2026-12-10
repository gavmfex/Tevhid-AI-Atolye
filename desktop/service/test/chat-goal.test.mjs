import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createService } from '../server.mjs';
import { sleep } from '../util.mjs';
import { goalCommand, goalFeedback, goalMessage, goalTurns } from '../chat-goal.mjs';
import { doingLine } from '../chat-doing.mjs';
import { RelayLimiter, chatHandle, relayRefusal, relayText } from '../chat-relay.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../..');

test('goal commands, the evaluator feedback and the turn limit are read as Claude Code writes them', () => {
  assert.deepEqual(goalCommand('/goal testler geçsin'), { action: 'set', condition: 'testler geçsin' });
  assert.deepEqual(goalCommand('/goal clear'), { action: 'clear' });
  assert.deepEqual(goalCommand('/goal  Cancel '), { action: 'clear' });
  assert.deepEqual(goalCommand('/goal'), { action: 'status' });
  assert.equal(goalCommand('/goals x'), null); assert.equal(goalCommand('bir /goal değil'), null);
  assert.equal(goalTurns('7'), 7); assert.equal(goalTurns(0), 20); assert.equal(goalTurns(500), 20); assert.equal(goalTurns(2.5, 9), 9);
  assert.equal(goalMessage(' npm test geçsin ', 5), '/goal npm test geçsin (ya da 5 turdan sonra dur)');
  assert.equal(goalFeedback({ content: [{ type: 'text', text: 'Stop hook feedback:\n[npm test geçsin]: İki test hâlâ kırmızı.' }] }), 'İki test hâlâ kırmızı.');
  assert.equal(goalFeedback({ content: 'Başka bir şey' }), null);
});

test('a chat says what it is doing in one line, from its latest tool call', () => {
  assert.equal(doingLine('Edit', { file_path: 'C:\\oyun\\src\\Kapi.tsx' }), 'Düzenliyor: Kapi.tsx');
  assert.equal(doingLine('Bash', { command: 'npm test', description: 'Testleri çalıştır' }), 'Komut: Testleri çalıştır');
  assert.equal(doingLine('TodoWrite', { todos: [{ content: 'A', status: 'completed' }, { content: 'Kapıyı çiz', activeForm: 'Kapıyı çiziyor', status: 'in_progress' }] }), 'Kapıyı çiziyor');
  assert.equal(doingLine('TodoWrite', { todos: [] }), '');
  assert.equal(doingLine('mcp__atolye__send_to_chat', {}), 'Araç: send to chat');
});

test('chat-to-chat messages name their sender and agents are limited', () => {
  assert.match(relayText({ from: { id: 'a1', name: 'Kapı işi' }, text: 'Ölçü 2 m' }), /^\[Kapı işi sohbetinden gelen mesaj · cevap için send_to_chat id: a1\] Ölçü 2 m$/);
  assert.equal(relayText({ from: { id: 'a1', name: 'Kapı işi' }, text: 'Bak', by: 'user' }), '[Kapı işi sohbetinden, kullanıcı yazdı] Bak');
  assert.equal(chatHandle('Mescid  kapı işi'), 'Mescid-kapı-işi');
  assert.ok(relayRefusal({ id: 'a' }, { id: 'a', agent: 'claude' }));
  assert.ok(relayRefusal({ id: 'a' }, { id: 'b', agent: 'shell' }));
  assert.equal(relayRefusal({ id: 'a' }, { id: 'b', agent: 'codex' }), null);
  let now = 0;
  const limiter = new RelayLimiter({ now: () => now, perWindow: 2, windowMs: 1000 });
  limiter.take('a', 'b', 'bir');
  assert.throws(() => limiter.take('a', 'b', 'bir'), /zaten|already/);
  limiter.take('a', 'c', 'iki');
  assert.throws(() => limiter.take('a', 'b', 'üç'), /mesaj|messages/);
  now = 2000; limiter.take('a', 'b', 'üç');
});

test('goal mode keeps a visual chat working, stops it at the turn limit and shows who stopped a turn', async () => {
  await mkdir(path.join(root, '.cache'), { recursive: true });
  const repo = await mkdtemp(path.join(root, '.cache', 'chat-goal-test-'));
  await mkdir(path.join(repo, 'ui')); await writeFile(path.join(repo, 'ui', 'index.html'), '<html>Test</html>');
  process.env.FAKE_CLAUDE_LOG = path.join(repo, 'args.log');
  const service = await createService({ repo, uiDir: path.join(repo, 'ui'), guiBinary: () => ({ file: process.execPath, args: [path.join(here, 'fake-claude.mjs')] }) });
  const call = async (pathname, body, method = body ? 'POST' : 'GET') => {
    const response = await fetch(service.origin + '/api' + pathname, { method, headers: { Authorization: `Bearer ${service.token}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    return { status: response.status, data: await response.json() };
  };
  const until = async (check, timeout = 8000) => { const end = Date.now() + timeout; while (!(await check())) { if (Date.now() > end) throw new Error('Timed out'); await sleep(25); } };
  const doing = [];
  service.sessions.on('session', session => { if (session.doing) doing.push(session.doing); });
  try {
    const { data: chat } = await call('/sessions', { agent: 'claude', name: 'Hedef deneme', cwd: repo });
    // A /goal typed in the message box is followed too: it ends by itself after two checks.
    await call(`/gui/${chat.id}/send`, { text: '/goal testler geçsin goal-loops:2' });
    await until(async () => { const state = (await call(`/gui/${chat.id}`)).data; return !state.working && state.goal?.state === 'done'; });
    let state = (await call(`/gui/${chat.id}`)).data;
    assert.equal(state.goal.turns, 2); assert.equal(state.goal.reason, 'Henüz değil 2'); assert.equal(state.goal.maxTurns, 20);
    assert.ok(doing.includes('Komut: Testler 1'), 'The chat line says what it does.');
    assert.equal(service.sessions.get(chat.id).doing, '', 'A finished turn does nothing.');
    assert.equal(service.sessions.get(chat.id).stopInfo, null);

    // The form's goal: the turn clause goes into the condition and the Workshop stops it past the limit.
    assert.equal((await call(`/gui/${chat.id}/goal`, { condition: '' })).status, 400);
    await call(`/gui/${chat.id}/goal`, { condition: 'hiç bitmeyen iş', maxTurns: 3 });
    await until(async () => (await call(`/gui/${chat.id}`)).data.goal?.state === 'limit');
    await until(async () => { const value = (await call(`/gui/${chat.id}`)).data; return !value.working && value.messages.some(message => message.role === 'user' && message.text === '/goal clear'); });
    state = (await call(`/gui/${chat.id}`)).data;
    assert.ok(state.messages.some(message => message.role === 'user' && message.text === '/goal hiç bitmeyen iş (ya da 3 turdan sonra dur)'));
    assert.ok(state.goal.turns >= 3 && state.goal.state === 'limit', 'The cleared goal keeps its limit state.');
    assert.equal(service.sessions.get(chat.id).stopInfo, null, 'The /goal clear turn after it starts fresh.');

    // Stop from the chat: the user stopped it; Beyin's stop names Beyin (conductor.mjs uses the same path).
    await call(`/gui/${chat.id}/send`, { text: 'interrupt-me' });
    await until(async () => (await call(`/gui/${chat.id}`)).data.working);
    await service.sessions.input(chat.id, '\x03', { stopBy: { kind: 'beyin', id: 'b1', name: 'Beyin' } });
    await until(async () => !(await call(`/gui/${chat.id}`)).data.working);
    assert.deepEqual(Object.entries(service.sessions.get(chat.id).stopInfo).filter(([key]) => key !== 'at'), [['kind', 'beyin'], ['id', 'b1'], ['name', 'Beyin']]);
    await call(`/gui/${chat.id}/send`, { text: 'interrupt-me' });
    await until(async () => (await call(`/gui/${chat.id}`)).data.working);
    await call(`/gui/${chat.id}/interrupt`, {});
    await until(async () => !(await call(`/gui/${chat.id}`)).data.working);
    assert.equal(service.sessions.get(chat.id).stopInfo.kind, 'user');

    // "@sohbet-adı …" in the message box sends the text on to that chat, saying where it came from.
    const { data: other } = await call('/sessions', { agent: 'claude', name: 'Öbür iş', cwd: repo });
    assert.equal((await call(`/sessions/${chat.id}/relay`, { to: chat.id, text: 'x' })).status, 400);
    const sent = (await call(`/sessions/${chat.id}/relay`, { to: other.id, text: 'echo:Kapı ölçüsü' })).data;
    assert.equal(sent.id, other.id);
    await until(async () => (await call(`/gui/${other.id}`)).data.messages.some(message => message.role === 'user' && message.text === '[Hedef deneme sohbetinden, kullanıcı yazdı] echo:Kapı ölçüsü'));
  } finally {
    await service.close();
  }
});
