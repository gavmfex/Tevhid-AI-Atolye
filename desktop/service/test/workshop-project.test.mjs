import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, writeFile, utimes } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createService } from '../server.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

test('the Workshop appears under My projects once, and the Project Brain never touches its guides', async () => {
  await mkdir(path.join(root, '.cache'), { recursive: true });
  const repo = await mkdtemp(path.join(root, '.cache', 'workshop-project-'));
  await mkdir(path.join(repo, 'workspace'), { recursive: true }); await mkdir(path.join(repo, 'ui')); await mkdir(path.join(repo, '.atolye'));
  await writeFile(path.join(repo, 'ui', 'index.html'), '<html>Test</html>');
  await writeFile(path.join(repo, 'package.json'), JSON.stringify({ name: 'atolye', version: '0.5.1', scripts: { build: 'vite build' } }));
  await writeFile(path.join(repo, 'CLAUDE.md'), '# Atölye\n\nRead AGENTS.md.\n');
  await writeFile(path.join(repo, 'AGENTS.md'), '# Atölye kuralları\n\nUzun kurallar.\n');
  // Even with a Brain state file present, the Workshop's guides must not be synced.
  await writeFile(path.join(repo, '.atolye', 'beyin.json'), '{}');
  await writeFile(path.join(repo, 'workspace', 'workspace.json'), JSON.stringify({ entities: [{ id: 'eski', title: 'Eski', folder: 'eski', steps: [], status: 'active' }] }));
  const options = { repo, uiDir: path.join(repo, 'ui'), ensureWorkshopCard: true };
  const registry = async () => JSON.parse(await readFile(path.join(repo, 'workspace', 'workspace.json'), 'utf8')).entities;
  let service = await createService(options);
  const call = async (pathname, body, method = 'POST') => {
    const response = await fetch(service.origin + '/api' + pathname, { method, headers: { Authorization: `Bearer ${service.token}`, 'Content-Type': 'application/json' }, body: method === 'GET' ? undefined : JSON.stringify(body) });
    return { status: response.status, data: await response.json() };
  };
  try {
    const card = (await registry()).find(item => item.id === 'proje-atolye');
    assert.equal(card.title, 'Stüdyo'); assert.equal(card.project.kind, 'workshop'); assert.equal(card.project.version, '0.5.1'); assert.equal(card.project.path, repo);
    assert.match(await readFile(path.join(repo, 'workspace', 'projeler', 'atolye', 'ozet.md'), 'utf8'), /Stüdyo 0\.5\.1 projesi[\s\S]*npm run build/);
    const candidates = (await call('/projects', null, 'GET')).data;
    assert.equal(candidates[0].path, repo); assert.equal(candidates[0].cardId, 'proje-atolye'); assert.equal(candidates[0].name, 'Stüdyo');
    assert.equal(candidates.filter(item => item.path === repo).length, 1);
    assert.equal((await call('/projects', { path: repo })).data.id, 'proje-atolye', 'Adding it again returns the same card.');

    assert.equal((await call('/projects/proje-atolye/brain', null, 'GET')).status, 400);
    assert.equal((await call('/projects/proje-atolye/brain/create', {})).status, 400);
    await writeFile(path.join(repo, 'CLAUDE.md'), '# Atölye\n\nRead AGENTS.md. (düzenlendi)\n');
    await utimes(path.join(repo, 'CLAUDE.md'), new Date(), new Date(Date.now() + 5000));
    assert.equal(await service.projects.syncBrainFor(repo), null);
    assert.equal(await readFile(path.join(repo, 'AGENTS.md'), 'utf8'), '# Atölye kuralları\n\nUzun kurallar.\n', 'AGENTS.md is untouched.');

    assert.equal((await call('/projects/proje-atolye/refresh', {})).data.project.kind, 'workshop', 'Refresh keeps the kind.');
    assert.equal((await call('/projects/proje-atolye', {}, 'DELETE')).status, 200);
    assert.ok(await readFile(path.join(repo, 'package.json'), 'utf8'), 'Removing the card never touches the Workshop.');
    await service.close();
    service = await createService(options);
    assert.equal((await registry()).some(item => item.id === 'proje-atolye'), false, 'A removed Workshop card is not added back.');
  } finally { await service.close(); }
});

test('tests and other callers do not get a Workshop card unless asked', async () => {
  const repo = await mkdtemp(path.join(root, '.cache', 'workshop-project-'));
  await mkdir(path.join(repo, 'workspace'), { recursive: true }); await mkdir(path.join(repo, 'ui'));
  await writeFile(path.join(repo, 'ui', 'index.html'), '<html>Test</html>');
  await writeFile(path.join(repo, 'workspace', 'workspace.json'), JSON.stringify({ entities: [] }));
  const service = await createService({ repo, uiDir: path.join(repo, 'ui') });
  try { assert.deepEqual(JSON.parse(await readFile(path.join(repo, 'workspace', 'workspace.json'), 'utf8')).entities, []); } finally { await service.close(); }
});
