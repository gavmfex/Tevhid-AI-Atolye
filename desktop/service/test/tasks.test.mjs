import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createService } from '../server.mjs';
import { newTask, editTask, addEvidence, removeEvidence, approveTask, chatTurn, taskFields, addFeedback } from '../tasks.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

test('task rules keep evidence and the user approval apart', () => {
  const task = newTask({ goal: 'Zıplama hissi', criteria: ['Tek tuşla zıplar', { text: 'Gecikme yok', done: true }, '  '] });
  assert.equal(task.state, 'ready'); assert.equal(task.kind, 'other', 'Without a project the task is not a game task by default.');
  assert.deepEqual(task.criteria, [{ text: 'Tek tuşla zıplar', done: false }, { text: 'Gecikme yok', done: true }]);
  assert.equal(newTask({ projectId: 'proje-oyun' }).kind, 'game');

  assert.equal(chatTurn(task, 'turn-started'), true); assert.equal(task.state, 'working');
  assert.equal(chatTurn(task, 'turn-completed'), true); assert.equal(task.state, 'review', 'A finished chat only asks for review.');
  assert.equal(chatTurn(task, 'turn-completed'), false); assert.equal(task.state, 'review');

  assert.throws(() => editTask(task, { state: 'verified' }), /kanıt|evidence/i);
  assert.throws(() => editTask(task, { state: 'approved' }), /Onayla|approve/i);
  assert.throws(() => approveTask(task, true), /doğrulanmış|verified/i);
  addEvidence(task, { text: 'Editörde denendi', kind: 'game', path: 'kanit.png' });
  editTask(task, { state: 'verified' });
  assert.equal(task.approval, null, 'Verification does not approve.');
  approveTask(task, true);
  assert.equal(task.state, 'approved'); assert.equal(task.approval.by, 'user'); assert.deepEqual(task.approval.evidence, [task.evidence[0].id]);

  assert.equal(chatTurn(task, 'turn-started'), false, 'Automation never touches an approved task.');
  approveTask(task, false); assert.equal(task.state, 'verified'); assert.equal(task.approval, null);
  chatTurn(task, 'turn-started'); assert.equal(task.state, 'working', 'New work reopens a verified task.');
  editTask(task, { state: 'verified' }); approveTask(task, true);
  removeEvidence(task, task.evidence[0].id);
  assert.equal(task.state, 'review'); assert.equal(task.approval, null, 'Approval goes with its evidence.');
  assert.deepEqual(task.history.map(item => item.by).slice(0, 2), ['chat', 'chat']);

  const review = newTask({ goal: 'Düğme yerleşimi' });
  const feedback = addFeedback(review, { image: 'inbox/isaretli.png', source: 'inbox/kaynak.png', note: '1. Düğme taşıyor', chat: { id: 'sohbet-9', name: 'Arayüz' } });
  assert.equal(feedback.chat, 'sohbet-9'); assert.deepEqual(review.chats.map(chat => chat.id), ['sohbet-9'], 'The chat that got the feedback is linked.');
  assert.equal(review.state, 'ready'); assert.equal(review.evidence.length, 0, 'Feedback is not evidence.');
  addFeedback(review, { image: 'b.png', source: 'a.png', chat: { id: 'sohbet-9' } });
  assert.equal(review.chats.length, 1); assert.equal(review.feedback.length, 2);
  assert.throws(() => addFeedback(review, { image: 'b.png' }), /kaynağ|source/i);

  assert.throws(() => taskFields({ kind: 'yarış' }));
  assert.throws(() => taskFields({ projectId: '../dışarı' }));
  assert.deepEqual(taskFields({ files: ['a.cs', 'a.cs', ''], chats: [{ id: 'x1', name: 'Bir' }, { id: 'x1' }, { id: 'bad id' }] }), { files: ['a.cs'], chats: [{ id: 'x1', name: 'Bir', agent: '' }] });
});

test('tasks are created, edited, linked to chats and persisted through the API', async () => {
  await mkdir(path.join(root, '.cache'), { recursive: true });
  const repo = await mkdtemp(path.join(root, '.cache', 'tasks-test-'));
  await mkdir(path.join(repo, 'workspace', 'eski'), { recursive: true }); await mkdir(path.join(repo, 'ui'));
  await writeFile(path.join(repo, 'ui', 'index.html'), '<html>Test</html>');
  await writeFile(path.join(repo, 'workspace', 'workspace.json'), JSON.stringify({ entities: [{ id: 'eski', title: 'Eski', folder: 'eski', steps: [{ name: 'Rapor', path: 'rapor.html' }], status: 'active', extra: 'kalsın' }] }));
  const service = await createService({ repo, uiDir: path.join(repo, 'ui') });
  const call = async (pathname, body, method = 'POST') => {
    const response = await fetch(service.origin + '/api' + pathname, { method, headers: { Authorization: `Bearer ${service.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return { status: response.status, data: await response.json() };
  };
  const saved = async id => JSON.parse(await readFile(path.join(repo, 'workspace', 'workspace.json'), 'utf8')).entities.find(item => item.id === id);
  try {
    const made = await call('/workspace/cards', { title: 'Zıplama', category: 'game', task: { goal: 'Karakter tek tuşla zıplasın', criteria: ['Animasyon oynar'], owner: 'oyun-kodu' } });
    assert.equal(made.status, 201); assert.equal(made.data.task.state, 'ready'); assert.equal(made.data.task.owner, 'oyun-kodu');
    assert.match(await readFile(path.join(repo, 'workspace', made.data.folder, 'notlar.md'), 'utf8'), /## Amaç\n\nKarakter tek tuşla zıplasın\n\n## Kabul ölçütleri\n\n- Animasyon oynar/);

    const old = await call('/workspace/cards/eski/task', { goal: 'Raporu gözden geçir', chats: [{ id: 'sohbet-1', name: 'İnceleme' }] }, 'PATCH');
    assert.equal(old.status, 200); assert.equal(old.data.extra, 'kalsın', 'Existing card fields survive.'); assert.equal(old.data.task.state, 'ready');
    assert.equal((await call('/workspace/cards/eski/task', { state: 'approved' }, 'PATCH')).status, 400);
    assert.equal((await call('/workspace/cards/eski/task/approve', { approved: true })).status, 400);

    assert.deepEqual(await service.workspace.chatTurn('sohbet-1', 'turn-started'), ['eski']);
    assert.equal((await saved('eski')).task.state, 'working');
    await service.workspace.chatTurn('sohbet-1', 'turn-completed');
    assert.equal((await saved('eski')).task.state, 'review');
    assert.deepEqual(await service.workspace.chatTurn('baska', 'turn-completed'), [], 'Unlinked chats change nothing.');

    const evidence = await call('/workspace/cards/eski/task/evidence', { text: 'Rapor açıldı, tablolar doğru', kind: 'check' });
    assert.equal(evidence.data.task.evidence.length, 1);
    await call('/workspace/cards/eski/task', { state: 'verified' }, 'PATCH');
    const approved = await call('/workspace/cards/eski/task/approve', { approved: true });
    assert.equal(approved.data.task.state, 'approved'); assert.equal(approved.data.task.approval.by, 'user');
    await call('/workspace/cards/eski/task/evidence', { id: evidence.data.task.evidence[0].id }, 'DELETE');
    const after = await saved('eski');
    assert.equal(after.task.state, 'review'); assert.equal(after.task.approval, null);
    const sent = await call('/workspace/cards/eski/task/feedback', { image: 'inbox/i.png', source: 'inbox/k.png', note: 'Not', chat: { id: 'sohbet-2', name: 'Görsel' } });
    assert.equal(sent.status, 200); assert.equal(sent.data.task.feedback.at(-1).chat, 'sohbet-2');
    assert.equal((await call('/workspace/cards/yok/task/feedback', { image: 'a', source: 'b' })).status, 400);
    assert.equal((await call('/workspace/cards/yok/task', { goal: 'x' }, 'PATCH')).status, 400);
    assert.equal((await call('/workspace/cards/ziplama/task/evidence', { text: '' })).status, 400);
  } finally { await service.close(); }
});
