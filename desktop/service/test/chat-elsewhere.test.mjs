import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createService } from '../server.mjs';
import { claudeConversations, transcriptMessages } from '../claude-sessions.mjs';
import { sleep } from '../util.mjs';

// Conversations from outside the workshop continue here with their messages; a visual chat forks into a new one
// (all of it or up to a message), and background tasks and side questions go through Claude Code's own controls.
// Fake Claude Code and a home of their own.

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../..');

test('a terminal conversation is listed with its first request and continues as a visual chat with its messages', async () => {
  await mkdir(path.join(root, '.cache'), { recursive: true });
  const base = await mkdtemp(path.join(root, '.cache', 'chat-elsewhere-'));
  const home = path.join(base, 'home'), game = path.join(base, 'Oyun');
  await mkdir(game, { recursive: true });
  const folder = path.join(home, '.claude', 'projects', 'C--Oyun');
  await mkdir(folder, { recursive: true });
  const id = '11111111-2222-4333-8444-555555555555', own = '99999999-2222-4333-8444-555555555555';
  const lines = [
    { type: 'user', uuid: 'u1', cwd: game, timestamp: '2026-10-19T10:00:00.000Z', message: { role: 'user', content: 'Zıplamayı düzelt' } },
    { type: 'assistant', uuid: 'a1', message: { id: 'm1', content: [{ type: 'text', text: 'Bakıyorum.' }, { type: 'tool_use', id: 't1', name: 'Edit', input: { file_path: path.join(game, 'Hero.cs'), old_string: 'a', new_string: 'b' } }] } },
    { type: 'user', uuid: 'r1', message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: 'The file has been updated.' }] }, toolUseResult: { structuredPatch: [{ oldStart: 4, newStart: 4, lines: ['-a', '+b'] }] } },
    { type: 'assistant', uuid: 'a2', message: { id: 'm2', content: [{ type: 'text', text: 'Düzelttim.' }] } },
    { type: 'user', uuid: 'u2', isMeta: true, message: { content: '<command-name>/clear</command-name>' } },
    { type: 'last-prompt', lastPrompt: 'Zıplamayı düzelt' },
  ];
  await writeFile(path.join(folder, `${id}.jsonl`), lines.map(line => JSON.stringify(line)).join('\n') + '\n');
  await writeFile(path.join(folder, `${own}.jsonl`), lines.map(line => JSON.stringify(line)).join('\n') + '\n');

  const listed = await claudeConversations({ home, known: new Set([own]) });
  assert.deepEqual(listed.map(item => [item.id, item.cwd, item.title]), [[id, game, 'Zıplamayı düzelt']]);
  const messages = await transcriptMessages(path.join(folder, `${id}.jsonl`));
  assert.deepEqual(messages.map(message => message.role), ['user', 'assistant', 'assistant']);
  assert.equal(messages[0].uuid, 'u1');
  const edit = messages[1].blocks.find(block => block.type === 'tool');
  assert.equal(edit.done, true); assert.equal(edit.patch.added, 1); assert.equal(edit.patch.hunks[0].newStart, 4);
  assert.equal(messages[2].entry, 'a2');

  const service = await createService({ repo: base, uiDir: base, mcpOptions: { home, env: {} }, guiBinary: () => ({ file: process.execPath, args: [path.join(here, 'fake-claude.mjs')] }) });
  const call = async (pathname, body) => {
    const response = await fetch(service.origin + '/api' + pathname, { method: body ? 'POST' : 'GET', headers: { Authorization: `Bearer ${service.token}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    return { status: response.status, data: await response.json() };
  };
  try {
    const { data } = await call('/claude-conversations');
    const item = data.conversations.find(conversation => conversation.id === id);
    const { data: opened } = await call('/claude-conversations/continue', item);
    assert.equal(opened.view, 'gui'); assert.equal(opened.nativeId, id); assert.equal(opened.open, true);
    assert.deepEqual((await call(`/gui/${opened.id}`)).data.messages.map(message => message.role), ['user', 'assistant', 'assistant']);
    // Once here, it leaves the list of conversations from elsewhere.
    assert.equal((await call('/claude-conversations')).data.conversations.some(conversation => conversation.id === id), false);
  } finally { await service.close(); }
});

test('a visual chat forks whole or from a message, and its tasks and side questions reach Claude Code', async () => {
  const repo = await mkdtemp(path.join(root, '.cache', 'chat-fork-'));
  await mkdir(path.join(repo, 'ui')); await writeFile(path.join(repo, 'ui', 'index.html'), '<html>Test</html>');
  const log = path.join(repo, 'args.log');
  process.env.FAKE_CLAUDE_LOG = log;
  const service = await createService({ repo, uiDir: path.join(repo, 'ui'), mcpOptions: { home: path.join(repo, 'home'), env: {} }, guiBinary: () => ({ file: process.execPath, args: [path.join(here, 'fake-claude.mjs')] }) });
  const call = async (pathname, body) => {
    const response = await fetch(service.origin + '/api' + pathname, { method: body ? 'POST' : 'GET', headers: { Authorization: `Bearer ${service.token}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    return { status: response.status, data: await response.json() };
  };
  const until = async check => { const end = Date.now() + 8000; while (!(await check())) { if (Date.now() > end) throw new Error('Timed out'); await sleep(25); } };
  const { data: chat } = await call('/sessions', { agent: 'claude', view: 'gui', name: 'Ana', cwd: repo });
  const state = async id => (await call(`/gui/${id}`)).data;
  const say = async (id, text) => { await call(`/gui/${id}/send`, { text }); await until(async () => !(await state(id)).working); };
  try {
    await say(chat.id, 'echo:bir'); await say(chat.id, 'echo:iki');
    const [first, second] = (await state(chat.id)).messages.filter(message => message.role === 'user');
    const answers = (await state(chat.id)).messages.filter(message => message.role === 'assistant');
    assert.ok(answers.every(message => message.entry), 'each answer keeps its record id');

    // From the second message: the copy stops after the first answer, and the second request waits in the box.
    const { data: fork } = await call(`/gui/${chat.id}/fork`, { messageId: second.id });
    assert.equal(fork.draft, 'echo:iki');
    const forked = service.sessions.get(fork.id);
    assert.deepEqual(forked.forkOf, { nativeId: chat.nativeId, at: answers[0].entry });
    assert.deepEqual((await state(fork.id)).messages.map(message => message.text || message.blocks?.[0]?.text), ['echo:bir', 'bir']);
    await say(fork.id, 'echo:üç');
    const args = (await readFile(log, 'utf8')).trim().split('\n').map(line => JSON.parse(line)).filter(Array.isArray).at(-1);
    assert.deepEqual(args.slice(args.indexOf('--resume'), args.indexOf('--resume') + 7), ['--resume', chat.nativeId, '--fork-session', '--session-id', forked.nativeId, '--resume-session-at', answers[0].entry]);
    assert.equal(service.sessions.get(fork.id).hasConversation, true);
    // The whole chat forks too; the original stays as it was.
    const { data: whole } = await call(`/gui/${chat.id}/fork`, {});
    assert.equal(whole.draft, ''); assert.equal(service.sessions.get(whole.id).forkOf.at, null);
    assert.equal((await state(chat.id)).messages.filter(message => message.role === 'user').length, 2);

    // A background command shows in the tasks list, its output can be read and it can be stopped.
    await say(chat.id, 'bg-task');
    let tasks = (await state(chat.id)).tasks;
    assert.deepEqual(tasks.map(task => [task.type, task.description, task.status, task.background]), [['local_bash', 'Geliştirme sunucusu', 'running', true]]);
    assert.equal(service.sessions.get(chat.id).backgroundTasks, 1, 'the chat carries the count for its logo');
    assert.match((await call(`/gui/${chat.id}/task`, { action: 'output', taskId: tasks[0].id })).data.output, /çıktısı/);
    await call(`/gui/${chat.id}/task`, { action: 'stop', taskId: tasks[0].id });
    await until(async () => (await state(chat.id)).tasks[0].status === 'stopped');
    assert.equal(service.sessions.get(chat.id).backgroundTasks, 0);
    // A side question gets an answer and leaves the conversation as it is.
    const before = (await state(chat.id)).messages.length;
    const side = await call(`/gui/${chat.id}/side`, { question: 'ne yaptık?', history: [{ question: 'önce', response: 'cevap' }] });
    assert.match(side.data.response, /Yan cevap: ne yaptık\? \(önceki: önce\)/);
    assert.equal((await state(chat.id)).messages.length, before);
    void first;
  } finally { await service.close(); delete process.env.FAKE_CLAUDE_LOG; }
});
