import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createService } from '../server.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

test('docked chats open in the Workshop window, beside the Work net; the separate window is used when undocked', async () => {
  await mkdir(path.join(root, '.cache'), { recursive: true });
  const repo = await mkdtemp(path.join(root, '.cache', 'dock-test-'));
  await mkdir(path.join(repo, 'ui')); await writeFile(path.join(repo, 'ui', 'index.html'), '<html>Test</html>');
  const events = [];
  const service = await createService({ repo, uiDir: path.join(repo, 'ui'), native: event => events.push(event) });
  const call = async (pathname, body) => (await fetch(service.origin + '/api' + pathname, { method: 'POST', headers: { Authorization: `Bearer ${service.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).json();
  try {
    assert.equal((await call('/chats/show', { from: 'chats' })).docked, true, 'Docked is the default.');
    assert.deepEqual(events.filter(event => event.type === 'window').map(event => `${event.action}:${event.window}`), ['hide:chats', 'show:workspace']);
    events.length = 0;
    await call('/settings', { chatsDocked: false });
    assert.deepEqual(events.filter(event => event.type === 'window').map(event => `${event.action}:${event.window}`), ['show:chats']);
    events.length = 0;
    assert.equal((await call('/chats/show', {})).docked, false);
    assert.deepEqual(events.filter(event => event.type === 'window').map(event => `${event.action}:${event.window}`), ['show:chats']);
    events.length = 0;
    await call('/settings', { chatsDocked: true });
    assert.deepEqual(events.filter(event => event.type === 'window').map(event => `${event.action}:${event.window}`), ['hide:chats', 'show:workspace']);
  } finally { await service.close(); }
});
