import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createService } from '../server.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

test('cards made in the app get a notes page, can be edited, pinned, finished and archived', async () => {
  await mkdir(path.join(root, '.cache'), { recursive: true });
  const repo = await mkdtemp(path.join(root, '.cache', 'cards-test-'));
  await mkdir(path.join(repo, 'workspace', 'eski'), { recursive: true }); await mkdir(path.join(repo, 'ui'));
  await writeFile(path.join(repo, 'ui', 'index.html'), '<html>Test</html>');
  await writeFile(path.join(repo, 'workspace', 'workspace.json'), JSON.stringify({ entities: [{ id: 'eski', title: 'Eski', folder: 'eski', steps: [{ name: 'Rapor', path: 'rapor.html' }], status: 'active', extra: 'kalsın' }] }));
  const service = await createService({ repo, uiDir: path.join(repo, 'ui') });
  const call = async (pathname, body, method = 'POST') => {
    const response = await fetch(service.origin + '/api' + pathname, { method, headers: { Authorization: `Bearer ${service.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return { status: response.status, data: await response.json() };
  };
  try {
    const made = await call('/workspace/cards', { title: 'Çocuk Oyunu Fikirleri', description: 'Mini oyun listesi', category: 'Oyun Tasarımı', note: '- Balon patlatma' });
    assert.equal(made.status, 201); assert.equal(made.data.id, 'cocuk-oyunu-fikirleri'); assert.equal(made.data.category, 'oyun-tasarimi');
    const notes = await readFile(path.join(repo, 'workspace', made.data.folder, 'notlar.md'), 'utf8');
    assert.equal(notes, '# Çocuk Oyunu Fikirleri\n\nMini oyun listesi\n\n- Balon patlatma\n');
    assert.equal((await call('/workspace/cards', { title: 'Çocuk Oyunu Fikirleri' })).data.id, 'cocuk-oyunu-fikirleri-2');
    assert.equal((await call('/workspace/cards', { title: '  ' })).status, 400);

    const edited = await call('/workspace/cards/cocuk-oyunu-fikirleri', { title: 'Mini Oyunlar', pinned: true, status: 'done' }, 'PATCH');
    assert.equal(edited.data.title, 'Mini Oyunlar'); assert.equal(edited.data.pinned, true); assert.equal(edited.data.status, 'done'); assert.equal(edited.data.description, 'Mini oyun listesi');
    assert.equal((await call('/workspace/cards/cocuk-oyunu-fikirleri', { status: 'gone' }, 'PATCH')).status, 400);
    assert.equal((await call('/workspace/cards/yok', { title: 'x' }, 'PATCH')).status, 400);

    const added = await call('/workspace/cards/eski/notes', {});
    assert.equal(added.data.step, 1);
    assert.equal((await call('/workspace/cards/eski/notes', {})).data.step, 1, 'Notes are added once.');
    const registry = JSON.parse(await readFile(path.join(repo, 'workspace', 'workspace.json'), 'utf8'));
    const old = registry.entities.find(item => item.id === 'eski');
    assert.equal(old.extra, 'kalsın'); assert.deepEqual(old.steps.map(step => step.path), ['rapor.html', 'notlar.md']);
    assert.match(await readFile(path.join(repo, 'workspace', 'eski', 'notlar.md'), 'utf8'), /^# Eski · Notlar/);
  } finally { await service.close(); }
});
