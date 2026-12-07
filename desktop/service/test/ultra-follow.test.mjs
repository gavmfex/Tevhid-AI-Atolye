// Every new chat shows in Ultra Takip on its own (2026-11-23, "Başladığım bütün sohbetler Ultra Takip'e gelsin, ben
// dilersem buradan çıkartayım"); a chat the user took out does not come back on its own. No AI is called.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createService } from '../server.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../..');

test('a new Claude or Codex chat is followed in Ultra Takip; one taken out stays out', async () => {
  await mkdir(path.join(root, '.cache'), { recursive: true });
  const repo = await mkdtemp(path.join(root, '.cache', 'ultra-follow-test-'));
  await mkdir(path.join(repo, 'ui')); await writeFile(path.join(repo, 'ui', 'index.html'), '<html>Test</html>');
  const guiBinary = () => ({ file: process.execPath, args: [path.join(here, 'fake-claude.mjs')] });
  const codexGuiBinary = () => ({ file: process.execPath, args: [path.join(here, 'fake-codex.mjs')] });
  const service = await createService({ repo, uiDir: path.join(repo, 'ui'), guiBinary, codexGuiBinary });
  const call = async (pathname, body) => {
    const response = await fetch(service.origin + '/api' + pathname, { method: body ? 'POST' : 'GET', headers: { Authorization: `Bearer ${service.token}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    assert.equal(response.ok, true, `${pathname}: ${response.status}`);
    return response.json();
  };
  try {
    // A chat that was there before is not added by itself.
    const old = await service.sessions.create({ agent: 'claude', view: 'gui', name: 'Eski sohbet', cwd: repo, focus: false });
    const claude = await call('/sessions', { agent: 'claude', view: 'gui', name: 'Mescit modeli', cwd: repo, focus: false });
    const codex = await call('/sessions', { agent: 'codex', view: 'gui', name: 'Manav dokuları', cwd: repo, focus: false });
    let ultra = (await call('/bootstrap')).settings.ultra;
    assert.deepEqual(ultra.chats, [claude.id, codex.id]);
    assert.equal(ultra.chats.includes(old.id), false);
    // The user takes the Claude chat out (ultra.ts unfollowChat): it is remembered as taken out.
    await call('/settings', { ultra: { chats: [codex.id], left: [claude.id] } });
    const next = await call('/sessions', { agent: 'claude', view: 'gui', name: 'Yeni iş', cwd: repo, focus: false });
    ultra = (await call('/bootstrap')).settings.ultra;
    assert.deepEqual(ultra.chats, [codex.id, next.id], 'the taken-out chat does not come back with the next new chat');
    assert.deepEqual(ultra.left, [claude.id]);
    // Following it again (the user, or Beyin's follow_chat) clears the mark.
    await call('/settings', { ultra: { chats: [codex.id, next.id, claude.id], left: [] } });
    ultra = (await call('/bootstrap')).settings.ultra;
    assert.deepEqual([ultra.chats.includes(claude.id), ultra.left], [true, []]);
  } finally { await service.close(); }
});
