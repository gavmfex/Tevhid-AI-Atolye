import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, writeFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createService } from '../server.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

test('chosen game projects become cards with a generated summary and can be removed without touching the project', async () => {
  await mkdir(path.join(root, '.cache'), { recursive: true });
  const base = await mkdtemp(path.join(root, '.cache', 'projects-test-'));
  const repo = path.join(base, 'repo'), home = path.join(base, 'home'), appData = path.join(base, 'appdata');
  await mkdir(path.join(repo, 'workspace'), { recursive: true }); await mkdir(path.join(repo, 'ui'));
  await writeFile(path.join(repo, 'ui', 'index.html'), '<html>Test</html>');
  await writeFile(path.join(repo, 'workspace', 'workspace.json'), JSON.stringify({ entities: [] }));
  const unity = path.join(home, 'Örnek Oyun');
  await mkdir(path.join(unity, 'ProjectSettings'), { recursive: true }); await mkdir(path.join(unity, 'Assets', 'Scenes'), { recursive: true }); await mkdir(path.join(unity, 'Packages'));
  await writeFile(path.join(unity, 'ProjectSettings', 'ProjectVersion.txt'), 'm_EditorVersion: 6000.5.1f1\n');
  await writeFile(path.join(unity, 'Assets', 'Scenes', 'Ana Menü.unity'), '');
  await writeFile(path.join(unity, 'Packages', 'manifest.json'), JSON.stringify({ dependencies: { 'com.coplaydev.unity-mcp': '1.0.0', 'com.unity.modules.audio': '1.0.0' } }));
  await writeFile(path.join(unity, 'CLAUDE.md'), '# Örnek Oyun\nKurallar burada.');
  const expo = path.join(home, 'Desktop', 'session-demo');
  await mkdir(expo, { recursive: true });
  await writeFile(path.join(expo, 'package.json'), JSON.stringify({ name: 'session-demo', scripts: { android: 'expo run:android' }, dependencies: { expo: '~54.0.0' } }));
  await mkdir(path.join(home, 'Notlar'));
  const hubOnly = path.join(base, 'elsewhere', 'UnityExample');
  await mkdir(path.join(hubOnly, 'ProjectSettings'), { recursive: true });
  await writeFile(path.join(hubOnly, 'ProjectSettings', 'ProjectVersion.txt'), 'm_EditorVersion: 6000.4.5f1\n');
  await mkdir(path.join(appData, 'UnityHub'), { recursive: true });
  await writeFile(path.join(appData, 'UnityHub', 'projects-v1.json'), JSON.stringify({ data: { [hubOnly]: { path: hubOnly, version: '6000.4.5f1', buildTarget: 'Android' } } }));

  const service = await createService({ repo, uiDir: path.join(repo, 'ui'), projectOptions: { home, appData, programFiles: path.join(base, 'pf') } });
  const call = async (pathname, body, method = body ? 'POST' : 'GET') => {
    const response = await fetch(service.origin + '/api' + pathname, { method, headers: { Authorization: `Bearer ${service.token}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    return { status: response.status, data: await response.json() };
  };
  try {
    const { data: found } = await call('/projects');
    assert.equal(found[0].name, 'Stüdyo', 'The Workshop is listed first.'); assert.equal(found[0].kind, 'workshop');
    assert.deepEqual(found.slice(1).map(item => item.name).sort(), ['UnityExample', 'Örnek Oyun', 'session-demo'].sort());
    assert.equal(found.find(item => item.name === 'UnityExample').buildTarget, 'Android');
    assert.equal(found.find(item => item.name === 'session-demo').label, 'Expo 54.0.0 projesi');
    assert.ok(found.every(item => item.cardId === null));

    const { status, data: card } = await call('/projects', { path: unity });
    assert.equal(status, 201); assert.equal(card.id, 'proje-ornek-oyun'); assert.equal(card.project.kind, 'unity'); assert.equal(card.description, 'Unity 6000.5.1f1 projesi');
    assert.equal((await call('/projects', { path: unity + path.sep })).data.id, card.id, 'Adding the same folder twice reuses the card.');
    const summary = await readFile(path.join(repo, 'workspace', card.folder, 'ozet.md'), 'utf8');
    assert.match(summary, /Ana Menü\.unity/); assert.match(summary, /com\.coplaydev\.unity-mcp/); assert.doesNotMatch(summary, /com\.unity\.modules/); assert.match(summary, /Kurallar burada/);
    const registry = JSON.parse(await readFile(path.join(repo, 'workspace', 'workspace.json'), 'utf8'));
    assert.equal(registry.entities.length, 1); assert.equal(registry.entities[0].steps[0].path, 'ozet.md');
    assert.equal((await call('/projects')).data.find(item => item.name === 'Örnek Oyun').cardId, card.id);

    const editor = await call(`/projects/${card.id}/editor`, {});
    assert.equal(editor.status, 400); assert.match(editor.data.error, /6000\.5\.1f1/);
    await writeFile(path.join(unity, 'ProjectSettings', 'ProjectVersion.txt'), 'm_EditorVersion: 6000.5.2f1\n');
    const refreshed = (await call(`/projects/${card.id}/refresh`, {})).data;
    assert.equal(refreshed.project.version, '6000.5.2f1'); assert.equal(refreshed.description, 'Unity 6000.5.2f1 projesi', 'The generated description follows the project.');
    // Project settings: a new name and a description the user wrote survive a refresh.
    await call(`/workspace/cards/${card.id}`, { title: 'Çocuk Uygulaması', description: 'Okul öncesi için ana uygulama' }, 'PATCH');
    const kept = (await call(`/projects/${card.id}/refresh`, {})).data;
    assert.equal(kept.title, 'Çocuk Uygulaması'); assert.equal(kept.description, 'Okul öncesi için ana uygulama');

    const workshop = await call('/projects', { path: repo });
    assert.equal(workshop.data.project.kind, 'workshop', 'The Workshop is added as its own kind of project.');
    await call(`/projects/${workshop.data.id}`, {}, 'DELETE');
    assert.equal((await call('/projects', { path: path.join(base, 'missing') })).status >= 400, true);

    await call(`/projects/${card.id}`, {}, 'DELETE');
    assert.equal(JSON.parse(await readFile(path.join(repo, 'workspace', 'workspace.json'), 'utf8')).entities.length, 0);
    await assert.rejects(stat(path.join(repo, 'workspace', card.folder)));
    assert.ok((await stat(path.join(unity, 'Assets', 'Scenes', 'Ana Menü.unity'))).isFile(), 'The project itself is untouched.');
  } finally { await service.close(); }
});
