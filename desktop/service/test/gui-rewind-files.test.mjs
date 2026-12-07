import test from 'node:test';
import assert from 'node:assert/strict';
import { access, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createService } from '../server.mjs';
import { sleep } from '../util.mjs';

// Claude Code's "Restore code": the files Claude wrote from a message on go back, with or without the
// conversation, from a running CLI or (after a restart) a short `--rewind-files` run. Fake Claude Code only.

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../..');
const exists = file => access(file).then(() => true, () => false);

test('a message\'s file changes are counted, then taken back with or without the conversation', async () => {
  await mkdir(path.join(root, '.cache'), { recursive: true });
  const repo = await mkdtemp(path.join(root, '.cache', 'gui-rewind-files-'));
  await mkdir(path.join(repo, 'ui')); await writeFile(path.join(repo, 'ui', 'index.html'), '<html>Test</html>');
  const log = path.join(repo, 'args.log');
  process.env.FAKE_CLAUDE_LOG = log;
  const service = await createService({ repo, uiDir: path.join(repo, 'ui'), guiBinary: () => ({ file: process.execPath, args: [path.join(here, 'fake-claude.mjs')] }) });
  const call = async (pathname, body) => {
    const response = await fetch(service.origin + '/api' + pathname, { method: body ? 'POST' : 'GET', headers: { Authorization: `Bearer ${service.token}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    return { status: response.status, data: await response.json() };
  };
  const until = async check => { const end = Date.now() + 6000; while (!(await check())) { if (Date.now() > end) throw new Error('Timed out'); await sleep(25); } };
  const { data: chat } = await call('/sessions', { agent: 'claude', view: 'gui', name: 'Kodu geri al', cwd: repo });
  const state = async () => (await call(`/gui/${chat.id}`)).data;
  const say = async text => { await call(`/gui/${chat.id}/send`, { text }); await until(async () => !(await state()).working); };
  const prompts = async () => (await state()).messages.filter(message => message.role === 'user');
  const restored = [];
  service.sessions.gui.on('restore', value => restored.push(value.text));
  try {
    for (const name of ['a', 'b', 'c']) await say(`write-file:${name}.txt`);
    const [first, second, third] = await prompts();
    assert.ok(await exists(path.join(repo, 'c.txt')));

    // The preview counts the files from that message on.
    const preview = await call(`/gui/${chat.id}/rewind`, { files: true, dryRun: true, messageId: second.id });
    assert.deepEqual([preview.status, preview.data.counted, preview.data.files.sort()], [200, true, ['b.txt', 'c.txt']]);

    // Restore code: the files go back, the conversation stays.
    assert.equal((await call(`/gui/${chat.id}/rewind`, { files: true, messageId: third.id })).status, 200);
    assert.deepEqual([await exists(path.join(repo, 'c.txt')), await exists(path.join(repo, 'b.txt')), (await prompts()).length], [false, true, 3]);

    // Restore code and conversation: the message and what followed leave, and it returns to the message box.
    assert.equal((await call(`/gui/${chat.id}/rewind`, { files: true, conversation: true, messageId: second.id })).status, 200);
    assert.equal(await exists(path.join(repo, 'b.txt')), false);
    assert.deepEqual((await prompts()).map(message => message.id), [first.id]);
    assert.deepEqual(restored, ['write-file:b.txt']);

    // A CLI that has not had a turn yet cannot count; taking back goes through a short run of its own.
    service.sessions.gui.restart(service.sessions.gui.chats.get(chat.id));
    assert.equal((await call(`/gui/${chat.id}/rewind`, { files: true, dryRun: true, messageId: first.id })).data.counted, false);
    assert.equal((await call(`/gui/${chat.id}/rewind`, { files: true, messageId: first.id })).status, 200);
    assert.equal(await exists(path.join(repo, 'a.txt')), false);
    assert.ok((await readFile(log, 'utf8')).includes('rewindFilesAlone'));

    // A message that is no longer in the chat cannot be gone back to.
    assert.ok((await call(`/gui/${chat.id}/rewind`, { files: true, messageId: 'missing' })).status >= 400);
  } finally { await service.close(); }
});
