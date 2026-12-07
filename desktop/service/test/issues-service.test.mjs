import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createService } from '../server.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../..');

test('Send opens a chat with the chosen AI in the project and gives it the issue', async () => {
  await mkdir(path.join(root, '.cache'), { recursive: true });
  const base = await mkdtemp(path.join(root, '.cache', 'issues-service-'));
  const repo = path.join(base, 'repo'), home = path.join(base, 'home'), game = path.join(base, 'Oyun');
  await mkdir(path.join(repo, 'workspace'), { recursive: true }); await mkdir(path.join(repo, 'ui'), { recursive: true }); await mkdir(game, { recursive: true });
  await writeFile(path.join(repo, 'ui', 'index.html'), '<html></html>');
  await writeFile(path.join(repo, 'workspace', 'workspace.json'), JSON.stringify({ entities: [{ id: 'proje-oyun', title: 'Oyun', type: 'standalone', folder: 'projeler/oyun', steps: [], project: { path: game, kind: 'unity' } }] }));
  const shown = [];
  const service = await createService({ repo, uiDir: path.join(repo, 'ui'), stateDir: path.join(base, 'state'), native: message => shown.push(message), mcpOptions: { home, env: { CODEX_HOME: path.join(home, '.codex') } }, guiBinary: () => ({ file: process.execPath, args: [path.join(here, 'fake-claude.mjs')] }) });
  const call = (route, data, method) => fetch(service.origin + '/api' + route, { method: method || (data ? 'POST' : 'GET'), headers: { Authorization: `Bearer ${service.token}`, 'Content-Type': 'application/json' }, body: data ? JSON.stringify(data) : undefined }).then(async response => ({ status: response.status, body: await response.json() }));
  const until = async check => { const end = Date.now() + 8000; while (!(await check())) { if (Date.now() > end) throw new Error('Timed out'); await new Promise(resolve => setTimeout(resolve, 25)); } };
  const issue = async id => (await call('/issues')).body.issues.find(item => item.id === id);
  try {
    const { body: created } = await call('/issues', { title: 'Zıplama yüksekliği', description: 'Zıplamayı biraz alçalt.', projectId: 'proje-oyun', labels: ['hata'] });
    assert.equal(created.number, 1);
    assert.equal((await call(`/issues/${created.id}/send`, {})).status, 400, 'no AI chosen yet');

    const sent = await call(`/issues/${created.id}/send`, { assignee: 'agent:claude', keep: { note: true } });
    assert.equal(sent.status, 200, JSON.stringify(sent.body));
    const chat = service.sessions.get(sent.body.chat);
    assert.deepEqual(shown.filter(message => message.type === 'window'), [], 'sending keeps the user on the to-do list');
    assert.deepEqual([chat.agent, chat.view, chat.cwd], ['claude', 'gui', game]);
    assert.match(chat.name, /^Zıplama/);
    const first = (await call(`/gui/${chat.id}`)).body.messages.find(message => message.role === 'user');
    assert.match(JSON.stringify(first), /# TOA-1: Zıplama yüksekliği\\nEtiketler: Hata\\n\\nZıplamayı biraz alçalt\./);
    let now = await issue(created.id);
    assert.equal(now.assignee, 'agent:claude');
    assert.equal(now.status, 'in_progress');
    assert.deepEqual(now.chats.map(item => item.id), [chat.id]);

    // The fake CLI asks to write a file; once its turn ends the issue waits for the user's review.
    await until(async () => (await call(`/gui/${chat.id}`)).body.messages.some(message => message.permission?.status === 'pending'));
    const pending = (await call(`/gui/${chat.id}`)).body.messages.find(message => message.permission?.status === 'pending');
    await call(`/gui/${chat.id}/permission`, { requestId: pending.permission.requestId, decision: 'allow' });
    await until(async () => (await issue(created.id)).status === 'in_review');
    // The note was chosen when sending: the agent's last words come back to the issue.
    await until(async () => !!(await issue(created.id)).outcome?.text);
    assert.equal((await issue(created.id)).outcome.chat, chat.name);
    // The item's page reads its latest chat live: the same result line and the files the chat changed.
    const live = (await call(`/issues/${created.id}/live`)).body;
    assert.equal(live.chat, chat.id);
    assert.equal(live.result, (await issue(created.id)).outcome.text);
    assert.ok(Array.isArray(live.files) && live.total === live.files.length);
    const { body: unsent } = await call('/issues', { title: 'Henüz gönderilmedi' });
    assert.deepEqual((await call(`/issues/${unsent.id}/live`)).body, { chat: null, result: '', files: [], total: 0 });

    // Approving the chat on the net finishes the issue and takes the card off the net; undo brings both back.
    await call(`/sessions/${chat.id}`, { mark: 'green' }, 'PATCH');
    assert.equal((await issue(created.id)).status, 'done');
    await until(() => service.sessions.get(chat.id).netHidden === true);
    await call(`/sessions/${chat.id}`, { mark: null }, 'PATCH');
    assert.equal((await issue(created.id)).status, 'in_review');
    assert.equal(service.sessions.get(chat.id).netHidden, false);

    // A role chat: the role's agent and name, in the Workshop when the issue has no project.
    const { body: other } = await call('/issues', { title: 'Atölye işi', assignee: 'role:kod' });
    const roleChat = service.sessions.get((await call(`/issues/${other.id}/send`, {})).body.chat);
    assert.deepEqual([roleChat.agent, roleChat.role, roleChat.cwd], ['claude', 'kod', repo]);
    now = await issue(other.id);
    assert.equal(now.activity.at(-1).kind, 'status');
    assert.equal(now.activity.at(-2).kind, 'sent');
    assert.deepEqual([roleChat.permissionMode, roleChat.guiEffort], ['bypassPermissions', 'auto'], 'nothing chosen: a role chat opens with full access (user rule 2026-11-11)');

    // The permission mode and thinking level chosen with the AI start the chat; a role's level gives way to it.
    await call(`/issues/${other.id}`, { run: { mode: 'bypassPermissions', effort: 'high' } }, 'PATCH');
    const ranChat = service.sessions.get((await call(`/issues/${other.id}/send`, {})).body.chat);
    assert.deepEqual([ranChat.role, ranChat.permissionMode, ranChat.guiEffort], ['kod', 'bypassPermissions', 'high']);
    // A mode the AI does not have is left out; an unknown one is not kept at all.
    await call(`/issues/${other.id}`, { run: { mode: 'read-only', effort: 'nope' } }, 'PATCH');
    assert.deepEqual((await issue(other.id)).run, { mode: 'read-only', effort: '' });
    const plainChat = service.sessions.get((await call(`/issues/${other.id}/send`, {})).body.chat);
    assert.deepEqual([plainChat.permissionMode, plainChat.guiEffort], ['bypassPermissions', 'auto'], 'a mode left out: the role chat falls back to full access');
  } finally { await service.close(); }
});
