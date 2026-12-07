import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createService } from '../server.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

test('Ctrl + / Ctrl − zoom each window natively and keep its size in Settings', async () => {
  await mkdir(path.join(root, '.cache'), { recursive: true });
  const repo = await mkdtemp(path.join(root, '.cache', 'zoom-test-'));
  await mkdir(path.join(repo, 'ui')); await writeFile(path.join(repo, 'ui', 'index.html'), '<html>Test</html>');
  const events = [];
  const service = await createService({ repo, uiDir: path.join(repo, 'ui'), native: event => events.push(event) });
  const call = async (pathname, body) => (await fetch(service.origin + '/api' + pathname, { method: 'POST', headers: { Authorization: `Bearer ${service.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).json();
  try {
    await call('/window', { window: 'workspace', action: 'zoom', value: 1.25 });
    await call('/window', { window: 'chats', action: 'zoom', value: 9 });
    assert.deepEqual(events.filter(event => event.action === 'zoom').map(event => `${event.window}:${event.value}`), ['workspace:1.25', 'chats:2'], 'The zoom is clamped to 50–200%.');
    let settings = await call('/settings', { uiZoom: { workspace: 1.1 } });
    assert.deepEqual(settings.uiZoom, { workspace: 1.1 });
    settings = await call('/settings', { uiZoom: { chats: 0.9, workspace: 'big' } });
    assert.deepEqual(settings.uiZoom, { workspace: 1.1, chats: 0.9 }, 'Each window keeps its own size; a bad value is ignored.');
  } finally { await service.close(); }
});
