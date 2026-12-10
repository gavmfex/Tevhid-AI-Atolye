import test from 'node:test';
import assert from 'node:assert/strict';
import { access, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createService } from '../server.mjs';
import { isRestartPrompt } from '../restart-chats.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../..');

test('a note left before a restart reaches its chat once the Workshop is up again', async () => {
  await mkdir(path.join(root, '.cache'), { recursive: true });
  const base = await mkdtemp(path.join(root, '.cache', 'resume-notes-'));
  const repo = path.join(base, 'repo'), home = path.join(base, 'home'), stateDir = path.join(base, 'state');
  await mkdir(path.join(repo, 'workspace'), { recursive: true }); await mkdir(path.join(repo, 'ui'), { recursive: true });
  await writeFile(path.join(repo, 'ui', 'index.html'), '<html></html>');
  await writeFile(path.join(repo, 'workspace', 'workspace.json'), JSON.stringify({ entities: [] }));
  const options = { repo, uiDir: path.join(repo, 'ui'), stateDir, mcpOptions: { home, env: { CODEX_HOME: path.join(home, '.codex') } }, guiBinary: () => ({ file: process.execPath, args: [path.join(here, 'fake-claude.mjs')] }) };
  let service = await createService(options);
  const chat = await service.sessions.create({ agent: 'claude', view: 'gui', cwd: repo });
  await service.close();

  const file = path.join(stateDir, 'resume-after-restart.json');
  await writeFile(file, JSON.stringify([{ sessionId: chat.id, text: 'Atölye yeniden açıldı, kaldığın yerden devam et.' }, { sessionId: 'yok', text: 'kimse' }]));
  service = await createService({ ...options, restoreSessions: true });
  try {
    const end = Date.now() + 8000;
    const sent = async () => (await service.sessions.gui.state(service.sessions.get(chat.id))).messages.some(message => message.role === 'user' && /kaldığın yerden/.test(message.text));
    while (!(await sent())) { if (Date.now() > end) throw new Error('The note did not arrive'); await new Promise(resolve => setTimeout(resolve, 50)); }
    await assert.rejects(access(file), 'the note is used once');
  } finally { await service.close(); }
});

test('only interrupted Claude and Codex turns resume, once per chat until a new prompt', async () => {
  await mkdir(path.join(root, '.cache'), { recursive: true });
  const base = await mkdtemp(path.join(root, '.cache', 'interrupted-chats-'));
  const repo = path.join(base, 'repo'), home = path.join(base, 'home'), stateDir = path.join(base, 'state');
  const uiDir = path.join(repo, 'ui');
  await Promise.all([mkdir(path.join(repo, 'workspace'), { recursive: true }), mkdir(uiDir, { recursive: true }), mkdir(stateDir)]);
  await writeFile(path.join(uiDir, 'index.html'), '<html></html>');
  await writeFile(path.join(repo, 'workspace', 'workspace.json'), JSON.stringify({ entities: [] }));
  await writeFile(path.join(stateDir, 'settings.json'), JSON.stringify({ beyinNotify: false }));
  const binary = agent => () => ({ file: process.execPath, args: [path.join(here, `fake-${agent}.mjs`)] });
  const start = () => createService({ repo, stateDir, uiDir, restoreSessions: true, mcpOptions: { home, env: { CODEX_HOME: path.join(home, '.codex') } }, guiBinary: binary('claude'), codexGuiBinary: binary('codex') });
  let service = await start();
  const newChat = (agent, name) => service.sessions.create({ agent, name, view: 'gui', cwd: repo });
  const send = (session, text) => service.sessions.input(session.id, text, { submit: true });
  const notes = async session => (await service.sessions.gui.state(service.sessions.get(session.id))).messages
    .filter(message => message.role === 'user' && isRestartPrompt(message.text)).map(message => message.text);
  const activity = session => service.sessions.get(session.id).activity;
  const saved = async () => JSON.parse(await readFile(path.join(stateDir, 'interrupted-chats.json'), 'utf8'));
  const until = async check => {
    const deadline = Date.now() + 10000;
    while (!await check()) {
      if (Date.now() > deadline) throw new Error('Interrupted chats did not reach the expected state');
      await new Promise(resolve => setTimeout(resolve, 25));
    }
  };
  const settings = async data => {
    const response = await fetch(service.origin + '/api/settings', { method: 'POST', headers: { Authorization: `Bearer ${service.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
    assert.equal(response.status, 200);
  };
  try {
    const claude = await newChat('claude', 'Çizim'), codex = await newChat('codex', 'Düzeltme');
    const missing = await newChat('codex', 'Konuşması kayıp');
    const beyin = await newChat('claude', 'Beyin'), waiting = await newChat('codex', 'Onay bekleyen'), idle = await newChat('claude', 'Boşta');
    await service.sessions.setConductor(beyin.id, true);
    for (const session of [claude, codex, missing, beyin]) assert.equal((await send(session, 'interrupt-me')).sent, true);
    await send(waiting, 'soru');
    await until(() => activity(waiting) === 'waiting' && [claude, codex, missing, beyin].every(session => activity(session) === 'working' && service.sessions.get(session.id).nativeId));
    service.sessions.get(missing.id).nativeId = 'kayip-thread';
    await service.close();
    assert.deepEqual((await saved()).pending, [claude.id, codex.id, missing.id, beyin.id]);

    service = await start();
    await until(async () => (await notes(beyin)).length === 1);
    assert.equal((await notes(claude)).length, 1);
    assert.equal((await notes(codex)).length, 1);
    assert.equal((await notes(beyin))[0].split('\n')[1], 'Devam gönderilen sohbetler: Çizim, Düzeltme, Beyin');
    assert.equal(service.sessions.get(missing.id).nativeId, 'kayip-thread', 'automatic resume does not start a new native thread');
    assert.deepEqual(await notes(waiting), []);
    assert.deepEqual(await notes(idle), []);
    // Another shutdown while an automatic turn is still working must not enqueue it again.
    service.sessions.nativeEvent(service.sessions.get(claude.id), { kind: 'turn-started' });
    await service.close();
    assert.deepEqual((await saved()).pending, []);

    service = await start();
    await send(claude, 'interrupt-me');
    await service.close();
    assert.deepEqual((await saved()).pending, [claude.id], 'a new regular prompt resets the limit');
    const stoppedSettings = JSON.parse(await readFile(path.join(stateDir, 'settings.json'), 'utf8'));
    await writeFile(path.join(stateDir, 'settings.json'), JSON.stringify({ ...stoppedSettings, resumeInterruptedChats: false }));
    service = await start();
    await until(async () => (await saved()).pending.length === 0);
    assert.equal((await notes(claude)).length, 1, 'turning off the setting discards pending automation');
    await send(claude, 'interrupt-me');
    await settings({ resumeInterruptedChats: false });
    await service.close();
    assert.deepEqual((await saved()).pending, []);
  } finally { await service.close(); }
});
