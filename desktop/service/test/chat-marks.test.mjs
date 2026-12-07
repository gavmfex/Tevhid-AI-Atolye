import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Sessions } from '../sessions.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

test('chat labels preserve approval, persist independently, and restore legacy Important marks', async () => {
  await mkdir(path.join(root, '.cache'), { recursive: true });
  const repo = await mkdtemp(path.join(root, '.cache', 'chat-marks-'));
  const state = path.join(repo, 'state');
  await mkdir(state);
  await writeFile(path.join(state, 'sessions.json'), JSON.stringify([
    { id: 'legacy', name: 'Önemli sohbet', agent: 'claude', view: 'gui', open: false, mark: 'blue' },
    { id: 'approved', name: 'Kabul edilen', agent: 'claude', view: 'gui', open: false, mark: 'green' },
  ]));
  const sessions = await new Sessions(repo, state).init();
  try {
    const old = sessions.list().find(chat => chat.id === 'legacy');
    assert.equal(old.mark, null);
    assert.deepEqual(old.tags, ['blue']);
    assert.equal(sessions.mark('legacy', 'green').mark, 'green');
    assert.deepEqual(sessions.tag('legacy', 'reference', true).tags, ['blue', 'reference']);
    assert.equal(sessions.tag('legacy', 'blue', false).mark, 'green', 'removing a star does not undo approval');
    assert.deepEqual(sessions.mark('legacy', 'red').tags, ['reference'], 'changing review state retains labels');
    assert.equal(sessions.mark('legacy', 'yellow').mark, 'yellow');
    assert.equal(sessions.mark('legacy', 'cyan').mark, 'cyan');
    assert.equal(sessions.mark('legacy', 'blocked').mark, 'blocked');
    assert.equal(sessions.mark('legacy', 'dropped').mark, 'dropped');
    assert.deepEqual(sessions.mark('approved', 'blue').tags, ['blue'], 'old clients setting Important keep approval');
    assert.equal(sessions.get('approved').mark, 'green');
    assert.throws(() => sessions.tag('approved', 'unknown', true));
    assert.throws(() => sessions.tag('approved', 'blue', 'yes'));
    assert.throws(() => sessions.mark('approved', 'invalid'));
    assert.equal(sessions.mark('approved', 'ms-kendi').mark, 'ms-kendi', 'the user\'s own status replaces the review state');
    assert.deepEqual(sessions.tag('approved', 'mf-kendi', true).tags, ['blue', 'mf-kendi']);
    sessions.dropLabels(['ms-kendi', 'mf-kendi']);
    assert.equal(sessions.get('approved').mark, null, 'a deleted status leaves its chats');
    assert.deepEqual(sessions.get('approved').tags, ['blue']);
    sessions.mark('approved', 'green');
    const cleared = sessions.mark('legacy', null, true);
    assert.equal(cleared.mark, null);
    assert.deepEqual(cleared.tags, []);
  } finally { await sessions.close(); }
  const restored = await new Sessions(repo, state).init();
  try {
    const kept = restored.list().find(chat => chat.id === 'approved');
    assert.equal(kept.mark, 'green');
    assert.deepEqual(kept.tags, ['blue']);
    assert.deepEqual(restored.list().find(chat => chat.id === 'legacy').tags, []);
  } finally { await restored.close(); }
});
