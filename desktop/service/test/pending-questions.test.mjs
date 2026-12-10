import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createService } from '../server.mjs';
import { conductorRunner, conductorTools, workerTools } from '../conductor.mjs';
import { PendingQuestions, answerText, normalizeQuestion } from '../pending-questions.mjs';
import { sleep } from '../util.mjs';

// Bekleyen sorular (2026-12-09): post_question leaves a question without waiting; it is kept across restarts, listed
// with the open question panels, and the user's answer reaches the asking chat as "Cevap · <başlık>: <seçim>".

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../..');
const tempDir = async name => { await mkdir(path.join(root, '.cache'), { recursive: true }); return mkdtemp(path.join(root, '.cache', `${name}-`)); };

test('normalizeQuestion keeps what can be asked and refuses the rest', () => {
  const item = normalizeQuestion({ question: '  Hangi renk?  ', header: 'Renk', options: [{ label: 'Mavi', description: 'serin' }, 'Kırmızı', { label: 'Mavi' }, { label: '' }], recommended: 'kırmızı', images: ['C:\\a\\b.png', 'goreli.png'], multiSelect: true });
  assert.deepEqual(item, { header: 'Renk', question: 'Hangi renk?', options: [{ label: 'Mavi', description: 'serin' }, { label: 'Kırmızı' }], recommended: 'Kırmızı', multiSelect: true, images: ['C:\\a\\b.png'] });
  assert.throws(() => normalizeQuestion({ question: ' ' }), /question|Soruyu/);
  assert.throws(() => normalizeQuestion({ question: 'x', options: [{ label: 'A' }], recommended: 'B' }), /A/);
  assert.equal(normalizeQuestion({ question: 'x', options: [{ label: 'A' }], multiSelect: true }).multiSelect, false, 'One option is not a multi choice.');
  assert.equal(answerText({ header: '', question: 'Uzun   soru\nmetni' }, ['A', 'B']), 'Cevap · Uzun soru metni: A, B');
});

test('every chat gets post_question; the runner saves it for the asking chat', async () => {
  assert.ok(conductorTools.some(item => item.name === 'post_question'));
  assert.ok(workerTools.some(item => item.name === 'post_question'), 'Worker chats ask without waiting too.');
  const chats = { usta: { id: 'usta', name: 'Usta', agent: 'codex' } };
  const posted = [];
  const run = conductorRunner({ sessions: { get: id => chats[id] }, createChat: null, briefChat: null, follow: null, taskTitle: text => text, postQuestion: async (chat, args) => { posted.push([chat.id, args]); return { id: 'q-1' }; } });
  const result = await run(chats.usta, 'post_question', { question: 'Devam?' });
  assert.equal(result.posted, true); assert.equal(result.id, 'q-1');
  assert.deepEqual(posted, [['usta', { question: 'Devam?' }]]);
});

test('PendingQuestions keeps questions across a restart and answers once', async () => {
  const dir = await tempDir('pending-questions');
  const store = await new PendingQuestions(dir).init();
  let changed = 0; store.on('changed', () => changed++);
  const item = await store.add({ id: 'c1', name: 'Model', agent: 'claude' }, { question: 'Hangisi?', header: 'Seçim', options: [{ label: 'A' }, { label: 'B' }] });
  await store.writes;
  const again = await new PendingQuestions(dir).init();
  assert.equal(again.list().length, 1, 'A restart keeps it.');
  assert.equal(again.get(item.id).chatName, 'Model');
  const sent = [];
  await assert.rejects(store.answer(item.id, ['A', 'B'], async (...args) => sent.push(args)), /one answer|tek cevap/);
  await assert.rejects(store.answer(item.id, [], async (...args) => sent.push(args)), /Choose|Bir seçenek/);
  const done = await store.answer(item.id, ['B'], async (...args) => sent.push(args));
  assert.deepEqual(sent, [['c1', 'Cevap · Seçim: B']]); assert.equal(done.answered, true);
  assert.equal(store.list().length, 0);
  await assert.rejects(store.answer(item.id, ['A'], async () => {}), /no longer|artık/);
  const failing = await store.add({ id: 'c2', name: 'X' }, { question: 'Q?' });
  await assert.rejects(store.answer(failing.id, ['yazı'], async () => { throw new Error('gitmedi'); }), /gitmedi/);
  assert.ok(store.get(failing.id), 'A message that could not go keeps the question.');
  await store.prune(id => id !== 'c2');
  assert.equal(store.list().length, 0, 'A deleted chat takes its questions.');
  assert.ok(changed >= 3);
  const saved = JSON.parse(await readFile(path.join(dir, 'pending-questions.json'), 'utf8'));
  assert.deepEqual(saved.questions, []);
});

test('a chat posts a question and goes on; the list answers it and an open panel too', async () => {
  const repo = await tempDir('pending-service');
  await mkdir(path.join(repo, 'ui')); await writeFile(path.join(repo, 'ui', 'index.html'), '<html>Test</html>');
  const claudeLog = path.join(repo, 'claude.log');
  process.env.FAKE_CLAUDE_LOG = claudeLog;
  const service = await createService({ repo, uiDir: path.join(repo, 'ui'), guiBinary: () => ({ file: process.execPath, args: [path.join(here, 'fake-claude.mjs')] }) });
  const call = async (pathname, body, method = body ? 'POST' : 'GET') => {
    const response = await fetch(service.origin + '/api' + pathname, { method, headers: { Authorization: `Bearer ${service.token}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    return { status: response.status, data: await response.json() };
  };
  const until = async (check, timeout = 8000) => { const end = Date.now() + timeout; while (!(await check())) { if (Date.now() > end) throw new Error('Timed out'); await sleep(25); } };
  const idle = id => until(async () => !(await call(`/gui/${id}`)).data.working);
  try {
    const { data: usta } = await call('/sessions', { agent: 'claude', name: 'Usta', cwd: repo });
    const { data: soran } = await call('/sessions', { agent: 'claude', name: 'Soran', cwd: repo });
    const image = path.join(repo, 'ui', 'resim.png');
    await call(`/gui/${usta.id}/send`, { text: `beyin:post_question ${JSON.stringify({ question: 'Hangi çatı?', header: 'Çatı', options: [{ label: 'Kiremit' }, { label: 'Kubbe' }], recommended: 'Kubbe', images: [image] })}` });
    await idle(usta.id);
    const reply = (await call(`/gui/${usta.id}`)).data.messages.at(-1).blocks.find(block => block.type === 'text').text;
    assert.match(reply, /"posted":true/, 'The tool answers at once; the chat did not wait.');

    await call(`/gui/${soran.id}/send`, { text: 'ask-question' });
    await until(async () => (await call('/pending-questions')).data.questions.length === 2);
    const { questions } = (await call('/pending-questions')).data;
    const posted = questions.find(item => item.kind === 'posted'), panel = questions.find(item => item.kind === 'panel');
    assert.equal(posted.chatId, usta.id); assert.equal(posted.chatName, 'Usta'); assert.equal(posted.questions[0].recommended, 'Kubbe');
    assert.equal(posted.images[0].path, image); assert.match(posted.images[0].url, /\/view\//);
    assert.equal(panel.chatId, soran.id); assert.equal(panel.questions.length, 2);

    assert.equal((await call('/pending-questions/answer', { id: posted.id, answers: { answer: ['Kubbe'] } })).data.answered, true);
    await until(async () => (await call(`/gui/${usta.id}`)).data.messages.some(message => message.role === 'user' && message.text === 'Cevap · Çatı: Kubbe'));
    assert.equal((await call('/pending-questions/answer', { id: posted.id, answers: { answer: ['Kubbe'] } })).status, 409, 'Answered once.');

    const keys = panel.questions.map(question => question.key);
    await call('/pending-questions/answer', { id: panel.id, answers: { [keys[0]]: ['Unity'], [keys[1]]: ['PC'] } });
    await idle(soran.id);
    const lines = (await readFile(claudeLog, 'utf8')).trim().split('\n').map(line => JSON.parse(line));
    assert.deepEqual(lines.filter(entry => entry.tool === 'AskUserQuestion').at(-1).decision.updatedInput.answers, { 'Hangi motor?': 'Unity', 'Hangi platformlar?': 'PC' }, 'A panel answered from the list works as its own click.');
    // The fake chat's plain reply asks to write a file; that approval is not a question and stays out of the list.
    await until(async () => (await call(`/gui/${usta.id}`)).data.messages.some(message => message.permission?.toolName === 'Write' && message.permission.status === 'pending'));
    const write = (await call(`/gui/${usta.id}`)).data.messages.find(message => message.permission?.status === 'pending');
    assert.deepEqual((await call('/pending-questions')).data.questions, []);
    await call(`/gui/${usta.id}/permission`, { requestId: write.permission.requestId, decision: 'deny' });
    await idle(usta.id);
    assert.deepEqual((await call('/pending-questions')).data.questions, []);

    // Removing without an answer.
    await call(`/gui/${usta.id}/send`, { text: `beyin:post_question ${JSON.stringify({ question: 'Sonra?' })}` });
    await idle(usta.id);
    const [left] = (await call('/pending-questions')).data.questions;
    assert.equal((await call('/pending-questions/dismiss', { id: left.id })).data.removed, true);
    assert.deepEqual((await call('/pending-questions')).data.questions, []);
  } finally { await service.close(); delete process.env.FAKE_CLAUDE_LOG; }
});
