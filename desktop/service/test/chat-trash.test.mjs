import test from 'node:test';
import assert from 'node:assert/strict';
import { access, mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Sessions } from '../sessions.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const exists = file => access(file).then(() => true, () => false);

test('a deleted chat waits in the trash for a week, can come back, and is then cleared for good', async () => {
  await mkdir(path.join(root, '.cache'), { recursive: true });
  const repo = await mkdtemp(path.join(root, '.cache', 'chat-trash-'));
  const stateDir = path.join(repo, 'state');
  const sessions = await new Sessions(repo, stateDir).init();
  const conversation = path.join(stateDir, 'gui', 'c1.json');
  try {
    await mkdir(path.dirname(conversation), { recursive: true });
    await writeFile(conversation, '{"messages":[]}');
    for (const id of ['c1', 'c2']) sessions.items.set(id, sessions.make({ id, name: `Sohbet ${id}`, agent: 'claude', view: 'gui', cwd: repo, open: false, createdAt: new Date().toISOString() }));

    await sessions.delete('c1'); await sessions.delete('c2');
    assert.equal(sessions.list().length, 0);
    assert.deepEqual(sessions.trashList().map(item => item.id).sort(), ['c1', 'c2']);
    assert.ok(await exists(conversation), 'the conversation stays while it is in the trash');

    const reloaded = await new Sessions(repo, stateDir).init();
    assert.equal(reloaded.trashList().length, 2, 'the trash is saved');
    await reloaded.close();

    await sessions.restoreTrash(['c1']);
    assert.equal(sessions.items.get('c1')?.name, 'Sohbet c1');
    assert.equal(sessions.items.get('c1').open, false);
    assert.deepEqual(sessions.trashList().map(item => item.id), ['c2']);

    await sessions.delete('c1');
    sessions.trash.find(item => item.id === 'c1').deletedAt = new Date(Date.now() - 8 * 86400000).toISOString();
    await sessions.purgeOld();
    assert.deepEqual(sessions.trashList().map(item => item.id), ['c2'], 'a week in the trash clears it');
    assert.equal(await exists(conversation), false);

    await sessions.purge();
    assert.equal(sessions.trashList().length, 0, 'emptying the trash');
  } finally { await sessions.close(); }
});
