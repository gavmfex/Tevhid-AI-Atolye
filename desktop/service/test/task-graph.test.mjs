import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createService } from '../server.mjs';
import { GRAPH, buildState, mediaKind, partTitle, taskGraph } from '../task-graph.mjs';
import { newTask } from '../tasks.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
// State, feedback and history are kept by the task rules, not typed in: set them after the fields.
const card = ({ state, feedback, history, ...fields }, title = 'Zırhlı Ölüm') => ({ id: 'zirhli-olum', title, task: { ...newTask({ goal: 'Yeni düşman: Zırhlı Ölüm', criteria: ['Arenada dolaşır', { text: 'Ölünce dağılır', done: true }], projectId: 'kasaba', ...fields }), ...(state ? { state } : {}), ...(feedback ? { feedback } : {}), ...(history ? { history } : {}) } });
const session = (id, extra = {}) => ({ id, name: id, agent: 'claude', activity: 'idle', attention: false, open: true, roleName: '', hasConversation: true, ...extra });
const turn = (id, endedAt, extra = {}) => ({ id, endedAt, total: 2, files: [{ status: 'A', path: 'Assets/a.png' }], undone: null, ...extra });
const node = (graph, id) => graph.nodes.find(item => item.id === id);

test('a task without chats still reads request → empty slot → build', () => {
  const graph = taskGraph({ card: card({ chats: [] }), build: { project: { id: 'kasaba', title: 'Kasaba' }, run: null } });
  assert.deepEqual(graph.nodes.map(item => item.type), ['request', 'assets', 'slot', 'build']);
  const request = node(graph, 'request'), slot = node(graph, 'slot'), build = node(graph, 'build');
  assert.deepEqual(request.criteria, { done: 1, total: 2 });
  assert.equal(build.state, 'none');
  assert.equal(request.y + request.h / 2, slot.y + slot.h / 2, 'Request, slot and build share one line.');
  assert.equal(build.y + build.h / 2, slot.y + slot.h / 2);
  assert.ok(slot.label.y >= GRAPH.pad, 'The label row stays inside the canvas.');
  assert.ok(graph.edges.every(edge => edge.kind === 'dotted' || edge.id === 'start'), 'Nothing has reached the build yet.');
  assert.deepEqual(graph.gates.map(gate => [gate.target, gate.state]), [['slot', 'pending'], ['build', 'pending']]);
  assert.equal(graph.width, GRAPH.pad * 2 + GRAPH.requestW + GRAPH.busGap * 4 + GRAPH.partW + GRAPH.buildW);
  assert.equal(taskGraph({ card: card({ chats: [], projectId: '' }) }).nodes.at(-1).state, 'noproject');
});

test('parts take their state, gate and picture from sessions, turns and feedback', () => {
  const chats = [{ id: 'model', name: 'Zırhlı Ölüm · Modelleme', agent: 'codex' }, { id: 'kod', name: 'Arenayı kur', agent: 'claude' }, { id: 'ses', name: '', agent: 'claude' }, { id: 'gitti', name: 'Eski sohbet', agent: 'codex' }];
  const task = card({ chats, state: 'review', feedback: [{ id: 'f1', chat: 'model', at: '2026-10-07T10:30:00.000Z', image: 'a', source: 'b', note: '' }], history: [{ at: '2026-10-07T09:00:00.000Z', from: 'ready', to: 'working', by: 'chat' }, { at: '2026-10-07T10:00:00.000Z', from: 'working', to: 'review', by: 'chat' }] });
  const parts = [
    { chat: chats[0], session: session('model', { agent: 'codex', name: 'Zırhlı Ölüm · Modelleme', roleName: 'Modelleme' }), turns: [turn('t2', '2026-10-07T10:00:00.000Z'), turn('t1', '2026-10-07T09:30:00.000Z')], picture: 'http://x/model.png' },
    { chat: chats[1], session: session('kod', { name: 'Arenayı kur', activity: 'working', roleName: 'Kod' }), turns: [turn('t3', '2026-10-07T09:45:00.000Z')], delivered: [{ name: 'arena.png', path: 'C:/p/arena.png', kind: 'image', at: '2026-10-07T09:45:00.000Z', url: 'http://x/arena.png' }] },
    { chat: chats[2], session: session('ses', { name: 'Ses', roleName: 'Ses' }), turns: [turn('t4', '2026-10-07T09:50:00.000Z', { undone: { at: '2026-10-07T10:10:00.000Z' } })] },
    { chat: chats[3], session: null, turns: [] },
  ];
  const run = { id: 'b1', state: 'succeeded', stage: 'capturing', startedAt: '2026-10-07T09:40:00.000Z', endedAt: '2026-10-07T09:55:00.000Z' };
  const graph = taskGraph({ card: task, parts, build: { project: { id: 'kasaba', title: 'Kasaba' }, run, picture: 'http://x/shot.png' }, assets: [{ name: 'konsept.png', path: 'C:/p/konsept.png', kind: 'image', exists: true, url: 'http://x/konsept.png' }] });
  const [model, kod, ses, gitti] = parts.map(part => node(graph, `part:${part.chat.id}`));
  assert.equal(model.title, 'Modelleme', 'The card title is not repeated; the role names the part.');
  assert.equal(kod.title, 'Arenayı kur');
  assert.deepEqual([model.state, kod.state, ses.state, gitti.state], ['review', 'working', 'undone', 'missing']);
  assert.deepEqual([model.gate, kod.gate, ses.gate, gitti.gate], ['changes', 'pending', 'changes', 'pending'], 'Feedback after the last kept turn and an undone turn both ask for changes.');
  assert.equal(model.tries, 2); assert.equal(model.picture, 'http://x/model.png');
  assert.equal(graph.edges.find(edge => edge.id === 'in:part:kod').kind, 'live');
  assert.equal(graph.edges.find(edge => edge.id === 'in:part:ses').kind, 'dotted', 'An undone part reaches nothing.');
  assert.equal(node(graph, 'build').state, 'stale', 'Parts changed after the build started.');
  assert.equal(graph.gates.find(gate => gate.target === 'build').state, 'changes');
  assert.equal(graph.status.state, 'working'); assert.equal(graph.status.since, '2026-10-07T10:00:00.000Z');
  assert.equal(graph.events[0].kind, 'working', 'Work in hand is the news.');
  assert.equal(graph.events[1].kind, 'feedback');
  const assets = node(graph, 'assets');
  assert.equal(assets.count, 2); assert.equal(assets.delivered, 1); assert.deepEqual(assets.thumbs, ['http://x/arena.png', 'http://x/konsept.png']);
  // Rows never overlap and stay in order.
  const parted = graph.nodes.filter(item => item.type === 'part');
  for (let index = 1; index < parted.length; index++) assert.ok(parted[index].label.y >= parted[index - 1].y + parted[index - 1].h);
  assert.ok(graph.height >= parted.at(-1).y + parted.at(-1).h + GRAPH.pad);

  // A part whose files were all marked reviewed in its Changes view is done before the task is verified.
  const marked = taskGraph({ card: task, parts: [{ ...parts[1], session: session('kod'), review: { total: 2, accepted: 2, reverted: 0 } }, { ...parts[1], chat: { id: 'iki', name: 'İki' }, session: session('iki'), review: { total: 2, accepted: 1, reverted: 1 } }] });
  assert.deepEqual([node(marked, 'part:kod').state, node(marked, 'part:kod').gate], ['done', 'passed']);
  assert.deepEqual([node(marked, 'part:iki').state, node(marked, 'part:iki').gate], ['review', 'changes'], 'An undone file asks for changes.');

  task.task.state = 'verified'; task.task.feedback = [];
  const verified = taskGraph({ card: task, parts: parts.slice(0, 1), build: { project: { id: 'kasaba' }, run: { ...run, startedAt: '2026-10-07T11:00:00.000Z' } } });
  assert.equal(node(verified, 'part:model').state, 'done'); assert.equal(node(verified, 'part:model').gate, 'passed');
  assert.equal(node(verified, 'build').state, 'ready'); assert.equal(verified.edges.find(edge => edge.id === 'out:part:model').kind, 'solid');
});

test('small helpers', () => {
  assert.equal(partTitle('Zırhlı Ölüm · Kod', { cardTitle: 'Zırhlı Ölüm', roleName: 'Kod' }), 'Kod');
  assert.equal(partTitle('Zırhlı Ölüm · Prefab bağla', { cardTitle: 'Zırhlı Ölüm' }), 'Prefab bağla');
  assert.equal(partTitle('', { fallback: 'codex' }), 'codex');
  assert.equal(mediaKind('Assets/Knight.FBX'), 'model'); assert.equal(mediaKind('a.cs'), null);
  assert.equal(buildState({ project: { id: 'p' }, run: { state: 'running' } }, []), 'running');
  assert.equal(buildState({ project: { id: 'p' }, run: { state: 'failed' } }, []), 'failed');
});

test('the graph route answers for a task card and refuses other cards', async () => {
  await mkdir(path.join(root, '.cache'), { recursive: true });
  const repo = await mkdtemp(path.join(root, '.cache', 'task-graph-test-'));
  await mkdir(path.join(repo, 'ui')); await mkdir(path.join(repo, 'workspace'), { recursive: true });
  await writeFile(path.join(repo, 'ui', 'index.html'), '<html>Test</html>');
  await writeFile(path.join(repo, 'konsept.png'), 'png');
  const task = newTask({ goal: 'Düşman ekle', files: ['konsept.png', 'yok.png'], chats: [{ id: 'bilinmeyen', name: 'Kod', agent: 'claude' }] });
  await writeFile(path.join(repo, 'workspace', 'workspace.json'), JSON.stringify({ entities: [{ id: 'gorev', title: 'Görev', folder: 'gorev', steps: [], status: 'active', task }, { id: 'rapor', title: 'Rapor', folder: 'rapor', steps: [], status: 'active' }] }));
  const service = await createService({ repo, uiDir: path.join(repo, 'ui') });
  const get = async pathname => { const response = await fetch(service.origin + '/api' + pathname, { headers: { Authorization: `Bearer ${service.token}` } }); return { status: response.status, data: await response.json() }; };
  try {
    const { status, data } = await get('/workspace/cards/gorev/task/graph');
    assert.equal(status, 200);
    assert.equal(node(data, 'part:bilinmeyen').state, 'missing', 'A chat that no longer exists still has its place.');
    assert.equal(node(data, 'build').state, 'noproject');
    const assets = node(data, 'assets');
    assert.deepEqual(assets.items.map(item => [item.name, item.exists]), [['konsept.png', true], ['yok.png', false]]);
    assert.match(assets.thumbs[0], /^http:\/\/127\.0\.0\.1:\d+\/view\/[^/]+\/konsept\.png$/);
    assert.equal((await get('/workspace/cards/rapor/task/graph')).status, 400);
    assert.equal((await get('/workspace/cards/yok/task/graph')).status, 404);
  } finally { await service.close(); }
});
