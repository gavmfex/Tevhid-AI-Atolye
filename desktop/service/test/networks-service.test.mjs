import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createService } from '../server.mjs';
import { netTitle } from '../networks.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../..');

test('a net title is the first sentence of its goal, shortened', () => {
  assert.equal(netTitle('Menüleri bitir. Sonra sesleri ekle.'), 'Menüleri bitir.');
  assert.ok(netTitle('a'.repeat(30) + ' ' + 'b'.repeat(50)).endsWith('…'));
});

const setup = async () => {
  await mkdir(path.join(root, '.cache'), { recursive: true });
  const base = await mkdtemp(path.join(root, '.cache', 'networks-service-'));
  const repo = path.join(base, 'repo'), home = path.join(base, 'home'), game = path.join(base, 'Oyun');
  await mkdir(path.join(repo, 'workspace'), { recursive: true }); await mkdir(path.join(repo, 'ui'), { recursive: true }); await mkdir(game, { recursive: true });
  await writeFile(path.join(repo, 'ui', 'index.html'), '<html></html>');
  await writeFile(path.join(repo, 'workspace', 'workspace.json'), JSON.stringify({ entities: [{ id: 'proje-oyun', title: 'Oyun', type: 'standalone', folder: 'projeler/oyun', steps: [], project: { path: game, kind: 'unity' } }] }));
  const start = () => createService({ repo, uiDir: path.join(repo, 'ui'), stateDir: path.join(base, 'state'), mcpOptions: { home, env: { CODEX_HOME: path.join(home, '.codex') } }, guiBinary: () => ({ file: process.execPath, args: [path.join(here, 'fake-claude.mjs')] }) });
  return { base, repo, game, start };
};
const client = service => (route, data, method) => fetch(service.origin + '/api' + route, { method: method || (data ? 'POST' : 'GET'), headers: { Authorization: `Bearer ${service.token}`, 'Content-Type': 'application/json' }, body: data ? JSON.stringify(data) : undefined }).then(async response => ({ status: response.status, body: await response.json() }));
const until = async check => { const end = Date.now() + 8000; while (!(await check())) { if (Date.now() > end) throw new Error('Timed out'); await new Promise(resolve => setTimeout(resolve, 25)); } };

test('every project has one net: its chats join it, branch on request, close to History and gather in pools', async () => {
  const { repo, game, start } = await setup();
  const service = await start();
  const call = client(service);
  try {
    // Each project in My projects has its net, and the Workshop one more.
    const listed = (await call('/networks')).body.networks;
    assert.deepEqual(listed.map(item => [item.kind, item.projectId, item.title]).sort(), [['project', null, 'Stüdyo'], ['project', 'proje-oyun', 'Oyun']].sort());
    const net = listed.find(item => item.projectId === 'proje-oyun');
    assert.equal(net.cwd, game);

    // New chats go into the project's net, each under the project.
    const started = await call('/networks', { projectId: 'proje-oyun', branches: [{ agent: 'claude', text: 'Ana menü düğmelerini yerleştir' }] });
    assert.equal(started.status, 201, JSON.stringify(started.body));
    assert.equal(started.body.network.id, net.id, 'no second net for the project');
    const first = service.sessions.get(started.body.chats[0]);
    assert.deepEqual([first.agent, first.view, first.cwd, first.netId, first.parentId], ['claude', 'gui', game, net.id, null]);
    await until(() => first.firstPrompt === 'Ana menü düğmelerini yerleştir');
    assert.match(first.name, /^Ana menü/);

    // A follow-up hangs under its chat only when asked for; a role chat keeps the title of its message.
    const branch = await call(`/networks/${net.id}/branch`, { role: 'kod', text: 'Ses ayarı ekle', parentId: first.id });
    assert.equal(branch.status, 201, JSON.stringify(branch.body));
    const second = service.sessions.get(branch.body.chat);
    assert.deepEqual([second.role, second.netId, second.parentId], ['kod', net.id, first.id]);
    await until(() => second.firstPrompt === 'Ses ayarı ekle');
    assert.notEqual(second.name, 'Kod ve Unity');
    assert.equal((await call(`/networks/${net.id}/branch`, { agent: 'claude', text: 'x', parentId: 'nope' })).status, 404);

    // A chat started on its own joins its project's net with its first message, next to the others.
    const own = (await call('/sessions', { agent: 'claude', view: 'gui', cwd: game })).body;
    assert.ok(!service.sessions.get(own.id).netId, 'no net before the first message');
    await call(`/gui/${own.id}/send`, { text: 'Envanter ekranına sürükle bırak ekle' });
    await until(() => service.sessions.get(own.id).netId);
    assert.deepEqual([service.sessions.get(own.id).netId, service.sessions.get(own.id).parentId], [net.id, null]);
    // A chat outside every project goes to the Workshop's net.
    const loose = (await call('/sessions', { agent: 'claude', view: 'gui', cwd: repo })).body;
    await call(`/gui/${loose.id}/send`, { text: 'Atölyede bir not yaz' });
    await until(() => service.sessions.get(loose.id).netId);
    assert.equal(service.sessions.get(loose.id).netId, listed.find(item => !item.projectId).id);
    assert.equal((await call('/networks')).body.networks.length, 2, 'chats never open a net of their own');

    // An existing chat moves into a net under a chat; a closed chat leaves for History, undo brings it back.
    const attached = await call(`/networks/${net.id}/attach`, { sessionId: loose.id, parentId: first.id });
    assert.deepEqual([attached.body.netId, attached.body.parentId], [net.id, first.id]);
    const hidden = await call(`/networks/${net.id}/hide`, { ids: [loose.id], hidden: true });
    assert.deepEqual([service.sessions.get(loose.id).netHidden, service.sessions.get(loose.id).open], [true, false]);
    // Closing leaves a short report: the chat, what it was asked, its files, time and cost.
    assert.deepEqual(hidden.body.report.chats.map(chat => chat.id), [loose.id]);
    assert.equal(typeof hidden.body.report.elapsedMs, 'number');
    assert.ok(Array.isArray(hidden.body.report.files));
    assert.equal(service.sessions.get(loose.id).report.chats[0].id, loose.id);
    await call(`/networks/${net.id}/hide`, { ids: [loose.id], hidden: false });
    assert.deepEqual([service.sessions.get(loose.id).netHidden, service.sessions.get(loose.id).report], [false, null]);
    // A project net is never closed or deleted.
    assert.equal((await call(`/networks/${net.id}/close`, {})).status, 404);

    // A pool gathers chats from any project: taking one out, or removing the pool, deletes no chat.
    const pool = (await call('/pools', { title: 'Demo havuzu', chats: [first.id, own.id, 'nope'] })).body;
    assert.deepEqual([pool.title, pool.chats], ['Demo havuzu', [first.id, own.id]]);
    assert.deepEqual((await call(`/pools/${pool.id}/remove`, { chats: [own.id] })).body.chats, [first.id]);
    assert.ok(service.sessions.get(own.id), 'taking a chat out of a pool keeps the chat');
    assert.deepEqual((await call(`/pools/${pool.id}/add`, { chats: [own.id, first.id] })).body.chats, [own.id, first.id]);
    assert.equal((await call(`/pools/${pool.id}`, { title: 'Menü havuzu' }, 'PATCH')).body.title, 'Menü havuzu');
    const spare = (await call('/pools', { chats: [own.id] })).body;
    assert.equal((await call(`/pools/${spare.id}`, {}, 'DELETE')).body.deleted, true);
    assert.ok(service.sessions.get(own.id), 'removing a pool keeps its chats');
    assert.equal((await call(`/pools/${spare.id}/add`, { chats: [first.id] })).status, 404);
    // A deleted chat leaves its pools.
    await call(`/sessions/${own.id}/delete`, {});
    await until(async () => !(await call('/networks')).body.pools.find(item => item.id === pool.id).chats.includes(own.id));
  } finally { await service.close(); }
});

test('nets from before move into their project nets once, closed ones into History', async () => {
  const { base, game, start } = await setup();
  // The state of an older Workshop: a net per chat, one of them closed, and a pool of nets.
  const first = await start();
  const call = client(first);
  const a = (await call('/sessions', { agent: 'claude', view: 'gui', cwd: game })).body;
  const b = (await call('/sessions', { agent: 'claude', view: 'gui', cwd: game })).body;
  const c = (await call('/sessions', { agent: 'claude', view: 'gui', cwd: game })).body;
  await first.close();
  const sessionsFile = path.join(base, 'state', 'sessions.json');
  const saved = JSON.parse(await readFile(sessionsFile, 'utf8'));
  const list = Array.isArray(saved) ? saved : saved.sessions || saved.items;
  const set = (id, values) => Object.assign(list.find(item => item.id === id), { firstPrompt: 'İş', ...values });
  set(a.id, { netId: 'old1', parentId: null }); set(b.id, { netId: 'old1', parentId: a.id }); set(c.id, { netId: 'old2', parentId: null });
  await writeFile(sessionsFile, JSON.stringify(saved));
  const now = new Date().toISOString();
  await writeFile(path.join(base, 'state', 'networks.json'), JSON.stringify({
    items: [
      { id: 'old1', title: 'Menü', goal: 'Menü', projectId: 'proje-oyun', cwd: game, createdAt: now, updatedAt: now, closedAt: null },
      { id: 'old2', title: 'Eski iş', goal: 'Eski iş', projectId: 'proje-oyun', cwd: game, createdAt: now, updatedAt: now, closedAt: now },
    ],
    pools: [{ id: 'p1', title: 'Havuz', nets: ['old1'], createdAt: now, updatedAt: now }],
  }));

  const service = await start();
  try {
    const { networks, pools } = (await client(service)('/networks')).body;
    assert.deepEqual(networks.filter(item => item.projectId === 'proje-oyun').length, 1, 'one net for the project');
    const net = networks.find(item => item.projectId === 'proje-oyun');
    const [x, y, z] = [a, b, c].map(item => service.sessions.get(item.id));
    assert.deepEqual([x.netId, y.netId, z.netId], [net.id, net.id, net.id]);
    assert.equal(y.parentId, a.id, 'follow-ups stay under their chat');
    assert.deepEqual([x.netHidden, z.netHidden], [false, true], 'a closed net’s chats go to History');
    assert.deepEqual(pools.find(item => item.id === 'p1').chats, [a.id, b.id], 'a pool of nets now holds their chats');
  } finally { await service.close(); }
});
