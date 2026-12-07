import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createService } from '../server.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../..');

test('AI helpers turned off in Settings make no AI call; turned on again they do', async () => {
  await mkdir(path.join(root, '.cache'), { recursive: true });
  const base = await mkdtemp(path.join(root, '.cache', 'ai-switches-'));
  const repo = path.join(base, 'repo'), home = path.join(base, 'home');
  await mkdir(path.join(repo, 'ui'), { recursive: true });
  await writeFile(path.join(repo, 'ui', 'index.html'), '<html></html>');
  const calls = [];
  const service = await createService({ repo, uiDir: path.join(repo, 'ui'), stateDir: path.join(base, 'state'), mcpOptions: { home, env: { CODEX_HOME: path.join(home, '.codex') } },
    titler: async () => { calls.push('title'); return 'Başlık'; }, suggester: async () => { calls.push('suggest'); return ['Devam et']; } });
  const call = (route, data) => fetch(service.origin + '/api' + route, { method: 'POST', headers: { Authorization: `Bearer ${service.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(data) }).then(response => response.json());
  try {
    const saved = await call('/settings', { aiTitles: false, aiSuggestions: false, aiSummaries: false });
    assert.deepEqual([saved.aiTitles, saved.aiSuggestions, saved.aiSummaries], [false, false, false]);
    await assert.rejects(service.sessions.titler('ilk mesaj'));
    assert.deepEqual(await service.sessions.gui.suggester('Kullanıcı: selam'), []);
    assert.deepEqual(calls, []);
    await call('/settings', { aiTitles: true, aiSuggestions: true });
    assert.equal(await service.sessions.titler('ilk mesaj'), 'Başlık');
    assert.deepEqual(await service.sessions.gui.suggester('Kullanıcı: selam'), ['Devam et']);
    assert.deepEqual(calls, ['title', 'suggest']);
  } finally { await service.close(); }
});

test('Claude chats take Claude Code\'s own suggestion: a question back is dropped, the small call stays unused', async () => {
  await mkdir(path.join(root, '.cache'), { recursive: true });
  const base = await mkdtemp(path.join(root, '.cache', 'native-suggest-'));
  const repo = path.join(base, 'repo'), home = path.join(base, 'home');
  await mkdir(path.join(repo, 'ui'), { recursive: true });
  await writeFile(path.join(repo, 'ui', 'index.html'), '<html></html>');
  let calls = 0;
  const service = await createService({ repo, uiDir: path.join(repo, 'ui'), stateDir: path.join(base, 'state'), mcpOptions: { home, env: {} }, guiBinary: () => ({ file: process.execPath, args: [path.join(here, 'fake-claude.mjs')] }), suggester: async () => { calls++; return ['Küçük çağrı']; } });
  const call = (route, data) => fetch(service.origin + '/api' + route, { method: 'POST', headers: { Authorization: `Bearer ${service.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(data) }).then(response => response.json());
  const state = async id => service.sessions.gui.state(service.sessions.get(id));
  const done = async (id, turns) => { const end = Date.now() + 6000; while ((await state(id)).messages.filter(item => item.role === 'user').length < turns || (await state(id)).working) { if (Date.now() > end) throw new Error('Timed out'); await new Promise(resolve => setTimeout(resolve, 25)); } await new Promise(resolve => setTimeout(resolve, 100)); };
  // A suggestion lands after the turn ends (the small call after suggestWait), later still on a busy machine.
  const offered = async id => { const end = Date.now() + 6000; while (!(await state(id)).suggestions.length && Date.now() < end) await new Promise(resolve => setTimeout(resolve, 25)); return (await state(id)).suggestions; };
  try {
    const chat = await service.sessions.create({ agent: 'claude', view: 'gui', name: 'Öneri', cwd: repo });
    await service.sessions.gui.send(service.sessions.get(chat.id), 'echo:Gri mi gizli mi?');
    await done(chat.id, 1);
    assert.deepEqual(await offered(chat.id), ['Gri olsun']);
    await service.sessions.gui.send(service.sessions.get(chat.id), 'echo:Hangisi? suggest:Hangisini tercih edersin?');
    await done(chat.id, 2);
    assert.deepEqual((await state(chat.id)).suggestions, [], 'the agent\'s own question is no suggestion');
    assert.equal(calls, 0);
    service.sessions.gui.suggestWait = 50;
    await service.sessions.gui.send(service.sessions.get(chat.id), 'echo:Bitti. no-suggest');
    await done(chat.id, 3);
    assert.equal(calls, 0, 'a skipped turn that asked nothing stays empty');
    await service.sessions.gui.send(service.sessions.get(chat.id), 'echo:Gri mi? no-suggest');
    await done(chat.id, 4);
    assert.deepEqual(await offered(chat.id), ['Küçük çağrı'], 'a skipped turn that asked gets the small call');
    await call('/settings', { aiSuggestions: false });
    await service.sessions.gui.send(service.sessions.get(chat.id), 'echo:Bitti.');
    await done(chat.id, 5);
    assert.deepEqual((await state(chat.id)).suggestions, [], 'the switch in Settings wins');
  } finally { await service.close(); }
});
