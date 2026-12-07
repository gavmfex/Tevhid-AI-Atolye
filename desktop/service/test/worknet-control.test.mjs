import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createService } from '../server.mjs';

// Control from the Work net: an issue sent to an AI starts a chat in its project's net (with the project's
// other chats), a follow-up can wait for the chat it follows, and a stuck chat is stopped.
// Texts avoid tool words (menü, sahne…): a finished turn would try to grab that tool's screen.
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../..');

test('issues start chats in their project net, follow-ups wait for their parent, a stuck chat is stopped', async () => {
  await mkdir(path.join(root, '.cache'), { recursive: true });
  const base = await mkdtemp(path.join(root, '.cache', 'worknet-control-'));
  const repo = path.join(base, 'repo'), home = path.join(base, 'home'), game = path.join(base, 'Oyun');
  await mkdir(path.join(repo, 'workspace'), { recursive: true }); await mkdir(path.join(repo, 'ui'), { recursive: true }); await mkdir(game, { recursive: true });
  await writeFile(path.join(repo, 'ui', 'index.html'), '<html></html>');
  await writeFile(path.join(repo, 'workspace', 'workspace.json'), JSON.stringify({ entities: [{ id: 'proje-oyun', title: 'Oyun', type: 'standalone', folder: 'projeler/oyun', steps: [], project: { path: game, kind: 'unity' } }] }));
  const service = await createService({ repo, uiDir: path.join(repo, 'ui'), stateDir: path.join(base, 'state'), mcpOptions: { home, env: { CODEX_HOME: path.join(home, '.codex') } }, guiBinary: () => ({ file: process.execPath, args: [path.join(here, 'fake-claude.mjs')] }) });
  const call = (route, data, method) => fetch(service.origin + '/api' + route, { method: method || (data ? 'POST' : 'GET'), headers: { Authorization: `Bearer ${service.token}`, 'Content-Type': 'application/json' }, body: data ? JSON.stringify(data) : undefined }).then(async response => ({ status: response.status, body: await response.json() }));
  const until = async check => { const end = Date.now() + 8000; while (!(await check())) { if (Date.now() > end) throw new Error('Timed out'); await new Promise(resolve => setTimeout(resolve, 25)); } };
  const nets = async () => (await call('/networks')).body.networks;
  try {
    // Sending an issue starts a chat in the issue's project net, under the project.
    const parent = (await call('/issues', { title: 'Ana iş', description: 'Ayrıntılar sonra', projectId: 'proje-oyun', assignee: 'agent:claude' })).body;
    const sent = await call(`/issues/${parent.id}/send`, {});
    assert.equal(sent.status, 200, JSON.stringify(sent.body));
    const first = service.sessions.get(sent.body.chat);
    const net = (await nets()).find(item => item.id === first.netId);
    assert.deepEqual([net.kind, net.projectId, first.parentId], ['project', 'proje-oyun', null]);
    // The parent's answer is there before its turn ends (the follow-up quotes it).
    await until(async () => first.firstPrompt && (await service.sessions.gui.state(first)).messages.some(message => message.role === 'assistant'));

    // A sub-issue's chat branches from its parent issue's chat; sending the issue again adds another chat.
    const sub = (await call('/issues', { title: 'Müzik', parentId: parent.id, projectId: 'proje-oyun', assignee: 'agent:claude' })).body;
    const subChat = service.sessions.get((await call(`/issues/${sub.id}/send`, {})).body.chat);
    assert.deepEqual([subChat.netId, subChat.parentId], [net.id, first.id]);
    const again = service.sessions.get((await call(`/issues/${parent.id}/send`, {})).body.chat);
    assert.equal(again.netId, net.id);
    assert.equal((await nets()).filter(item => item.projectId === 'proje-oyun').length, 1, 'one net for the project');

    // A follow-up of a chat at work waits; its message goes when the parent finishes a turn.
    first.activity = 'working';
    const queued = await call(`/networks/${net.id}/branch`, { agent: 'claude', text: 'Notları gözden geçir', parentId: first.id, after: true });
    assert.equal(queued.status, 201, JSON.stringify(queued.body));
    const follow = service.sessions.get(queued.body.chat);
    assert.deepEqual([follow.queued?.after, follow.queued?.text, follow.firstPrompt || ''], [first.id, 'Notları gözden geçir', '']);
    assert.equal(service.sessions.list().find(item => item.id === follow.id).queued.after, first.id, 'the wait is kept with the chat');
    first.activity = 'idle';
    service.sessions.emit('turn', { session: first, kind: 'turn-completed' });
    // It starts with the parent's last answer under its own message.
    await until(() => !follow.queued && (follow.firstPrompt || '').startsWith('Notları gözden geçir'));
    assert.match(follow.firstPrompt, /işini bitirirken şunu söyledi:/);

    // "Start now" sends a waiting follow-up at once; a parent that is idle never makes it wait.
    first.activity = 'working';
    const later = service.sessions.get((await call(`/networks/${net.id}/branch`, { agent: 'claude', text: 'Sesleri dengele', parentId: first.id, after: true })).body.chat);
    assert.ok(later.queued);
    assert.deepEqual((await call(`/networks/${net.id}/start`, { sessionId: later.id })).body, { started: true });
    await until(() => (later.firstPrompt || '').startsWith('Sesleri dengele'));
    first.activity = 'idle';
    const direct = service.sessions.get((await call(`/networks/${net.id}/branch`, { agent: 'claude', text: 'Kapanış ekranı', parentId: first.id, after: true })).body.chat);
    assert.equal(direct.queued, undefined);
    await until(() => direct.firstPrompt === 'Kapanış ekranı');

    // A chain from a template: every step after the first follows the one before it and waits for it.
    const chain = await call('/networks', { projectId: 'proje-oyun', goal: 'Kayıt sistemi', branches: [{ agent: 'claude', text: 'Adım bir' }, { agent: 'claude', text: 'Adım iki', after: true }, { agent: 'codex', text: 'Adım üç', after: true }] });
    assert.equal(chain.status, 201, JSON.stringify(chain.body));
    const [one, two, three] = chain.body.chats.map(id => service.sessions.get(id));
    assert.deepEqual([one.parentId, two.parentId, three.parentId], [null, one.id, two.id]);
    assert.deepEqual([one.queued || null, two.queued?.after, three.queued?.after], [null, one.id, two.id]);
    await until(() => one.firstPrompt === 'Adım bir');

    // A card's result sent by hand to another chat (TOA-28): its last answer goes under the user's note.
    // The target is still at work, so the message waits in its queue until its turn ends.
    const userTexts = async chat => { const state = (await call(`/gui/${chat.id}`)).body; return [...(state.messages || []).filter(item => item.role === 'user'), ...(state.queue || [])].map(item => item.text || ''); };
    // The card's last picture goes with it as a path (TOA-41).
    const picture = path.join(base, 'son-durum.png');
    await writeFile(picture, 'png');
    service.sessions.setResult(first.id, { at: new Date().toISOString(), image: picture });
    const forwarded = await call(`/networks/${net.id}/forward`, { from: first.id, to: direct.id, note: 'Bunu kullan' });
    assert.deepEqual([forwarded.status, forwarded.body], [200, { sent: true }]);
    await until(async () => (await userTexts(direct)).some(text => text.startsWith('Bunu kullan') && text.includes('sohbetinin sonucu') && text.includes(picture)));
    assert.equal((await call(`/networks/${net.id}/forward`, { from: first.id, to: first.id })).status >= 400, true, 'not to itself');

    // A stuck chat: Stop ends its step; "Stop and go on" tells it to carry on.
    assert.deepEqual((await call(`/sessions/${direct.id}/unstick`, { resume: false })).body, { stopped: true, resumed: false });
    assert.deepEqual((await call(`/sessions/${direct.id}/unstick`, { resume: true })).body, { stopped: true, resumed: true });

  } finally { await service.close(); }
});
