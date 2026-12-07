import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createService } from '../server.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../..');

test('Mockups: a group linked to an app folder runs its mockups from the content server', async () => {
  await mkdir(path.join(root, '.cache'), { recursive: true });
  const base = await mkdtemp(path.join(root, '.cache', 'mockups-service-'));
  const repo = path.join(base, 'repo'), home = path.join(base, 'home'), app = path.join(base, 'app');
  await mkdir(path.join(repo, 'workspace'), { recursive: true }); await mkdir(path.join(repo, 'ui'), { recursive: true });
  await writeFile(path.join(repo, 'ui', 'index.html'), '<html></html>');
  await writeFile(path.join(repo, 'workspace', 'workspace.json'), JSON.stringify({ entities: [] }));
  await mkdir(path.join(app, '.git'), { recursive: true }); await mkdir(path.join(app, 'assets'), { recursive: true }); await mkdir(path.join(app, 'docs', 'ui'), { recursive: true });
  await writeFile(path.join(app, 'assets', 'logo.svg'), '<svg/>');
  await writeFile(path.join(app, 'docs', 'ui', 'anasayfa.html'), '<!doctype html><title>Ana sayfa</title><img src="../../assets/logo.svg">');
  const service = await createService({ repo, uiDir: path.join(repo, 'ui'), stateDir: path.join(base, 'state'), mcpOptions: { home, env: { CODEX_HOME: path.join(home, '.codex') } } });
  const headers = { Authorization: `Bearer ${service.token}`, 'Content-Type': 'application/json' };
  const call = (route, data, method) => fetch(service.origin + '/api' + route, { method: method || (data ? 'POST' : 'GET'), headers, body: data ? JSON.stringify(data) : undefined }).then(async response => ({ status: response.status, body: await response.json() }));
  try {
    const created = await call('/mockups', { title: 'Uygulama', source: path.join(app, 'docs', 'ui') });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const upload = await fetch(`${service.origin}/api/mockups/uygulama/upload`, { method: 'POST', headers: { Authorization: headers.Authorization, 'X-File-Name': encodeURIComponent('yeni.html') }, body: '<p>yeni</p>' });
    assert.equal(upload.status, 201);
    const { body: group } = await call('/mockups/uygulama');
    assert.deepEqual(group.items.map(item => item.key).sort(), ['@anasayfa.html', 'yeni.html']);
    const linked = group.items.find(item => item.key === '@anasayfa.html');
    assert.match(await (await fetch(linked.url)).text(), /<title>Ana sayfa<\/title>/);
    // The page's link to the app's assets resolves on the same server.
    const logo = await fetch(new URL('../../assets/logo.svg', linked.url));
    assert.equal(logo.status, 200);
    assert.equal((await call('/mockups/uygulama/delete', { key: 'yeni.html' })).body.count, 1);
    // A mockup in the linked app folder is removed from there too (moved to the trash folder).
    assert.equal((await call('/mockups/uygulama/delete', { key: '@anasayfa.html' })).body.count, 0);
    assert.deepEqual(await readdir(path.join(app, 'docs', 'ui')), []);
    assert.match((await readdir(path.join(base, 'state', 'maket-cop'))).join(), /uygulama-.*-anasayfa\.html/);
    assert.equal((await call('/mockups/uygulama/delete', { key: '@anasayfa.html' })).status, 404);
  } finally { await service.close(); }
});
