import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createService } from '../server.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../..');

test('Prototypes: create, plan, upload, play from the content server and hand the plan to an AI', async () => {
  await mkdir(path.join(root, '.cache'), { recursive: true });
  const base = await mkdtemp(path.join(root, '.cache', 'prototypes-service-'));
  const repo = path.join(base, 'repo'), home = path.join(base, 'home');
  await mkdir(path.join(repo, 'workspace'), { recursive: true }); await mkdir(path.join(repo, 'ui'), { recursive: true });
  await writeFile(path.join(repo, 'ui', 'index.html'), '<html></html>');
  await writeFile(path.join(repo, 'workspace', 'workspace.json'), JSON.stringify({ entities: [] }));
  const service = await createService({ repo, uiDir: path.join(repo, 'ui'), stateDir: path.join(base, 'state'), mcpOptions: { home, env: { CODEX_HOME: path.join(home, '.codex') } }, guiBinary: () => ({ file: process.execPath, args: [path.join(here, 'fake-claude.mjs')] }) });
  const headers = { Authorization: `Bearer ${service.token}` };
  const call = (route, data, method) => fetch(service.origin + '/api' + route, { method: method || (data ? 'POST' : 'GET'), headers: { ...headers, 'Content-Type': 'application/json' }, body: data ? JSON.stringify(data) : undefined }).then(async response => ({ status: response.status, body: await response.json() }));
  try {
    const { status, body: created } = await call('/prototypes', { title: 'Zıplayan Top', emoji: '⚽' });
    assert.equal(status, 201, JSON.stringify(created));
    assert.equal(created.id, 'ziplayan-top');
    assert.equal((await call('/prototypes/ziplayan-top/plan', { text: '# Zıplayan Top\n\n## Fikir\nKutulara zıpla.\n' }, 'PUT')).status, 200);

    const upload = await fetch(`${service.origin}/api/prototypes/ziplayan-top/upload`, { method: 'POST', headers: { ...headers, 'X-File-Name': encodeURIComponent('index.html') }, body: '<!doctype html><html><head></head><body>top</body></html>' });
    assert.equal(upload.status, 201);
    const { body: list } = await call('/prototypes');
    assert.deepEqual(list.items.map(item => [item.id, item.summary, item.builds.map(build => build.file)]), [['ziplayan-top', 'Kutulara zıpla.', ['index.html']]]);

    // Linking it to a project card is a PATCH; the list carries the project for the project's sidebar.
    const linked = await call('/prototypes/ziplayan-top', { project: 'proje-ornek-deneme' }, 'PATCH');
    assert.equal(linked.status, 200, JSON.stringify(linked.body));
    assert.equal(linked.body.project, 'proje-ornek-deneme');
    assert.equal((await call('/prototypes')).body.items[0].project, 'proje-ornek-deneme');
    assert.equal((await call('/prototypes/ziplayan-top', { project: 'a/b' }, 'PATCH')).status, 400);
    assert.equal((await call('/prototypes/ziplayan-top', { project: null }, 'PATCH')).body.project, null);

    // The Workshop plays the build from its content server, like a report.
    const { body: boot } = await call('/bootstrap');
    const page = await fetch(`${boot.contentBase}/workspace/prototipler/ziplayan-top/index.html`);
    assert.equal(page.status, 200);
    assert.match(await page.text(), /<body>top<\/body>/);

    assert.equal((await call('/prototypes/ziplayan-top/send', { agent: 'kimi' })).status, 400);
    const sent = await call('/prototypes/ziplayan-top/send', { agent: 'claude' });
    assert.equal(sent.status, 200, JSON.stringify(sent.body));
    const chat = service.sessions.get(sent.body.chat);
    assert.deepEqual([chat.agent, chat.view, chat.cwd], ['claude', 'gui', path.join(repo, 'workspace', 'prototipler', 'ziplayan-top')]);
    assert.equal(chat.name, 'Prototip · Zıplayan Top');
    const first = (await call(`/gui/${chat.id}`)).body.messages.find(message => message.role === 'user');
    assert.match(JSON.stringify(first), /--- plan\.md ---\\n# Zıplayan Top/);

    // The chat still works in the folder, so Windows keeps it; the user is told why. Windows holds the folder only once
    // the new process has set itself up there, so wait for its first answer (a busy machine starts it late).
    const end = Date.now() + 10000;
    while ((await call(`/gui/${chat.id}`)).body.working && Date.now() < end) await new Promise(resolve => setTimeout(resolve, 25));
    const removed = await call('/prototypes/ziplayan-top/delete', {});
    if (process.platform === 'win32') { assert.equal(removed.status, 409); assert.match(removed.body.error, /sohbet/); }
    assert.equal((await call('/prototypes/ziplayan-top/delete', { file: 'index.html' })).status, 200);
    assert.match((await readdir(path.join(base, 'state', 'prototip-cop'))).join(), /^ziplayan-top-.*index\.html/);
  } finally { await service.close(); }
});
