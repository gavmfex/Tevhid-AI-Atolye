import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Sessions } from '../sessions.mjs';

// 2026-11-25: a chat finished its turn but sessions.json still said "working" until the user opened that chat.
// Beyin's watcher reads only sessions.json. A save that fails (the file held open by a reader on Windows: EPERM)
// used to clear the dirty flag, so nothing wrote the finished turn until some other change came along.

const onDisk = async (stateDir, id) => JSON.parse(await readFile(path.join(stateDir, 'sessions.json'), 'utf8')).find(item => item.id === id);

test('a finished turn reaches sessions.json after a failed save, with no other change and the chat never opened', async () => {
  const repo = await mkdtemp(path.join(os.tmpdir(), 'tur-kaydi-'));
  const stateDir = path.join(repo, 'state');
  try {
    const sessions = await new Sessions(repo, stateDir).init();
    const errors = []; sessions.on('service-error', error => errors.push(error));
    const session = sessions.make({ id: 'w1', name: 'Codex işçi', agent: 'codex', view: 'gui', cwd: repo, open: true, createdAt: new Date().toISOString() });
    sessions.items.set(session.id, session);
    sessions.nativeEvent(session, { kind: 'turn-started' });
    await sessions.persist();
    assert.equal((await onDisk(stateDir, 'w1')).activity, 'working');

    // The turn ends while a reader holds sessions.json: the next two saves of the list fail as on Windows.
    const real = sessions.saveFile;
    let refused = 0;
    sessions.saveFile = async (file, value) => {
      if (path.basename(file) === 'sessions.json' && refused < 2) { refused++; throw Object.assign(new Error('EPERM: operation not permitted, rename'), { code: 'EPERM' }); }
      return real(file, value);
    };
    sessions.nativeEvent(session, { kind: 'turn-completed', id: 'tur-1', preview: 'Bitti' });
    assert.equal(session.completionVersion, 1);

    // Only the service's own save timer runs from here on (every 3 s).
    const deadline = Date.now() + 12000;
    let saved;
    while (Date.now() < deadline) {
      await new Promise(resolve => setTimeout(resolve, 250));
      saved = await onDisk(stateDir, 'w1');
      if (saved.completionVersion === 1) break;
    }
    assert.equal(refused, 2, 'the failed saves were retried');
    assert.equal(saved.activity, 'idle', 'the finished turn is on disk');
    assert.equal(saved.completionVersion, 1);
    assert.equal(errors.length, 1, 'a run of failed saves is reported once');
    await sessions.close();
  } finally { await rm(repo, { recursive: true, force: true }); }
});

test('a direct save that fails leaves the list dirty, so the change is written later', async () => {
  const repo = await mkdtemp(path.join(os.tmpdir(), 'tur-kaydi-'));
  const stateDir = path.join(repo, 'state');
  try {
    const sessions = await new Sessions(repo, stateDir).init();
    const real = sessions.saveFile;
    sessions.saveFile = async () => { throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' }); };
    sessions.dirty = true;
    await assert.rejects(sessions.persist());
    assert.equal(sessions.dirty, true);
    sessions.saveFile = real;
    await sessions.persist();
    assert.equal(sessions.dirty, false);
    await sessions.close();
  } finally { await rm(repo, { recursive: true, force: true }); }
});
