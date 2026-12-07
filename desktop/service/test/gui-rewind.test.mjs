import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createService } from '../server.mjs';
import { sleep } from '../util.mjs';

// Going back in a visual chat the way Claude Code does: Stop before any answer puts the prompt back in
// the message box, ↑ takes back a stopped prompt, and Edit / Send again rewind to a sent message.
// Runs against the fake Claude Code process (no model is ever called).

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../..');

async function setup(name) {
  await mkdir(path.join(root, '.cache'), { recursive: true });
  const repo = await mkdtemp(path.join(root, '.cache', `${name}-`));
  await mkdir(path.join(repo, 'ui')); await writeFile(path.join(repo, 'ui', 'index.html'), '<html>Test</html>');
  const log = path.join(repo, 'args.log');
  process.env.FAKE_CLAUDE_LOG = log;
  const service = await createService({ repo, uiDir: path.join(repo, 'ui'), guiBinary: () => ({ file: process.execPath, args: [path.join(here, 'fake-claude.mjs')] }) });
  const call = async (pathname, body, method = body ? 'POST' : 'GET') => {
    const response = await fetch(service.origin + '/api' + pathname, { method, headers: { Authorization: `Bearer ${service.token}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    return { status: response.status, data: await response.json() };
  };
  const until = async (check, timeout = 6000) => { const end = Date.now() + timeout; while (!(await check())) { if (Date.now() > end) throw new Error('Timed out'); await sleep(25); } };
  const { data: chat } = await call('/sessions', { agent: 'claude', name: 'Geri sarma', cwd: repo });
  const state = async () => (await call(`/gui/${chat.id}`)).data;
  const idle = () => until(async () => !(await state()).working);
  const say = async text => { await call(`/gui/${chat.id}/send`, { text }); await idle(); };
  const prompts = async () => (await state()).messages.filter(message => message.role === 'user').map(message => message.text);
  const replies = async () => (await state()).messages.filter(message => message.role === 'assistant').flatMap(message => message.blocks.filter(block => block.type === 'text').map(block => block.text));
  const rewinds = async () => (await readFile(log, 'utf8')).trim().split('\n').map(line => JSON.parse(line)).filter(entry => entry.rewind).map(entry => entry.rewind);
  return { service, chat, call, until, state, idle, say, prompts, replies, rewinds };
}

test('a prompt stopped before any answer returns to the message box; ↑ takes back an answered one', async () => {
  const { service, chat, call, until, state, idle, say, prompts, replies, rewinds } = await setup('gui-rewind-stop');
  const restored = [];
  service.sessions.gui.on('restore', value => restored.push(value));
  try {
    await say('echo:Merhaba');
    await call(`/gui/${chat.id}/send`, { text: 'interrupt-me' });
    const sent = (await state()).messages.find(message => message.text === 'interrupt-me');
    assert.ok(sent.uuid, 'Claude Code is given an id for each message, so the conversation can go back to it.');
    await call(`/gui/${chat.id}/interrupt`, {});
    await until(async () => restored.length > 0);
    await idle();
    assert.deepEqual(restored, [{ id: chat.id, text: 'interrupt-me' }], 'Like Esc in Claude Code: the prompt is back in the message box.');
    assert.deepEqual(await prompts(), ['echo:Merhaba'], 'The stopped prompt left the chat.');
    assert.ok(!(await state()).messages.some(message => /durduruldu/.test(message.text || '')), 'No "stopped" note for a prompt that was taken back.');
    assert.deepEqual(await rewinds(), [sent.uuid], 'Claude Code rewound its own conversation too.');
    await say('what-history');
    assert.equal((await replies()).at(-1), 'Geçmiş: echo:Merhaba | what-history', 'The agent no longer has the stopped prompt.');

    // Stopped after it began answering: the note stays and ↑ (rewind without a message) takes the prompt back.
    await call(`/gui/${chat.id}/send`, { text: 'interrupt-later' });
    await until(async () => (await replies()).includes('Yarım yanıt'));
    await call(`/gui/${chat.id}/interrupt`, {});
    await idle();
    let current = await state();
    assert.match(current.messages.at(-1).text, /durduruldu/);
    assert.equal(current.takeBack, true);
    const back = (await call(`/gui/${chat.id}/rewind`, {})).data;
    assert.deepEqual(back, { rewound: true, text: 'interrupt-later' });
    current = await state();
    assert.equal(current.takeBack, false);
    assert.deepEqual(await prompts(), ['echo:Merhaba', 'what-history']);
    assert.ok(!(await replies()).includes('Yarım yanıt'), 'The half answer left with its prompt.');
    assert.equal(restored.at(-1).text, 'interrupt-later');
    assert.equal((await call(`/gui/${chat.id}/rewind`, {})).status, 400, 'Nothing is left to take back.');
  } finally { await service.close(); delete process.env.FAKE_CLAUDE_LOG; }
});

test('Stop withdraws a prompt Claude Code has not started, and never ends the next turn', async () => {
  const { service, chat, call, until, state, idle, say, prompts } = await setup('gui-rewind-queued');
  const restored = [];
  service.sessions.gui.on('restore', value => restored.push(value.text));
  try {
    await say('echo:Merhaba');
    // The interrupt does not reach a prompt still in Claude Code's queue; it is withdrawn from there.
    await call(`/gui/${chat.id}/send`, { text: 'stay-queued' });
    await call(`/gui/${chat.id}/interrupt`, {});
    await idle();
    assert.deepEqual(restored, ['stay-queued']);
    assert.deepEqual(await prompts(), ['echo:Merhaba']);

    // Stop, then a new message at once: the stopped turn's 4-second fallback must not end the new one.
    await call(`/gui/${chat.id}/send`, { text: 'interrupt-me' });
    await call(`/gui/${chat.id}/interrupt`, {});
    await until(async () => restored.length === 2);
    await call(`/gui/${chat.id}/send`, { text: 'Bir dosya yaz' });
    const pending = async () => (await state()).messages.find(message => message.permission?.status === 'pending');
    await until(async () => !!await pending());
    await sleep(4500);
    assert.equal((await state()).working, true, 'The new turn still runs.');
    await call(`/gui/${chat.id}/permission`, { requestId: (await pending()).permission.requestId, decision: 'allow' });
    await idle();
    assert.ok((await state()).messages.some(message => message.blocks?.some(block => block.text === 'Dosya hazır.')));
  } finally { await service.close(); delete process.env.FAKE_CLAUDE_LOG; }
});

test('Edit and Send again go back to a sent message and send from there', async () => {
  const { service, chat, call, state, idle, say, prompts, replies } = await setup('gui-rewind-edit');
  const rewound = [];
  service.sessions.gui.on('rewound', value => rewound.push(value));
  try {
    await say('echo:bir'); await say('echo:iki'); await say('echo:üç');
    const second = (await state()).messages.find(message => message.text === 'echo:iki');
    await call(`/gui/${chat.id}/rewind`, { messageId: second.id, text: 'echo:iki' });
    await idle();
    assert.deepEqual(await prompts(), ['echo:bir', 'echo:iki'], 'Send again replaces what came after the message.');
    assert.deepEqual(await replies(), ['bir', 'iki']);
    assert.deepEqual(rewound, [{ id: chat.id, from: second.id }], 'Open windows drop the messages from there on.');

    const first = (await state()).messages.find(message => message.text === 'echo:bir');
    await call(`/gui/${chat.id}/rewind`, { messageId: first.id, text: 'what-history' });
    await idle();
    assert.deepEqual(await prompts(), ['what-history'], 'An edited message goes in place of the old one.');
    assert.deepEqual(await replies(), ['Geçmiş: what-history']);

    const edited = (await state()).messages.find(message => message.text === 'what-history');
    assert.equal((await call(`/gui/${chat.id}/rewind`, { messageId: edited.id, text: '  ' })).status, 400, 'An empty edit is refused.');
    assert.equal((await call(`/gui/${chat.id}/rewind`, { messageId: 'yok', text: 'x' })).status, 400, 'A message not in the chat is refused.');
    await call(`/gui/${chat.id}/send`, { text: 'interrupt-me' });
    assert.equal((await call(`/gui/${chat.id}/rewind`, { messageId: edited.id, text: 'x' })).status, 400, 'Not while the agent works.');
    await call(`/gui/${chat.id}/interrupt`, {});
    await idle();
  } finally { await service.close(); delete process.env.FAKE_CLAUDE_LOG; }
});
