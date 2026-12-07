import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createService } from '../server.mjs';
import { RECIPES } from '../production.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const wait = async check => { for (let index = 0; index < 100; index++) { const value = await check(); if (value) return value; await new Promise(resolve => setTimeout(resolve, 50)); } throw new Error('timed out'); };

test('recipes name portable skill directories, and no step fixes an agent or model', async () => {
  for (const recipe of Object.values(RECIPES)) for (const step of recipe.steps) {
    assert.match(step.skill, /^[a-z0-9]+(?:-[a-z0-9]+)*$/);
    assert.equal(step.role, undefined); assert.equal(step.agent, undefined); assert.equal(step.model, undefined);
  }
});

test('production steps: user-chosen roles, previewed prompts, paid consent, manifests, approvals and retries', async () => {
  await mkdir(path.join(root, '.cache'), { recursive: true });
  const repo = await mkdtemp(path.join(root, '.cache', 'production-test-'));
  const game = path.join(repo, 'oyun');
  for (const dir of ['workspace/gorev', 'workspace/projeler/oyun', 'ui', 'oyun/Konsept']) await mkdir(path.join(repo, dir), { recursive: true });
  await writeFile(path.join(repo, 'ui', 'index.html'), '<html>Test</html>');
  await writeFile(path.join(repo, 'workspace', 'workspace.json'), JSON.stringify({ entities: [
    { id: 'proje-oyun', title: 'Oyun', folder: 'projeler/oyun', steps: [], status: 'active', project: { path: game, kind: 'unity', version: '6000.0.1f1' } },
    { id: 'arachne', title: 'Arachne', folder: 'gorev', steps: [], status: 'active', task: { state: 'ready', goal: 'Örümcek kraliçe karakteri', criteria: [{ text: 'Sekiz bacak okunur', done: false }], reference: '', owner: '', kind: 'game', projectId: 'proje-oyun', files: [], chats: [], evidence: [], feedback: [], approval: null, history: [] } },
  ] }));
  const service = await createService({ repo, uiDir: path.join(repo, 'ui') });
  const writes = [];
  const session = service.sessions.make({ id: 'sohbet', name: 'Tasarım', agent: 'claude', cwd: game, status: 'running', open: true, pinned: false, createdAt: new Date().toISOString(), cols: 90, rows: 30 });
  service.sessions.items.set('sohbet', session); await service.sessions.hydrate(session);
  session.process = { write: data => writes.push(data), resize() {}, kill() {}, onExit: () => ({ dispose() {} }) };
  const call = async (pathname, body, method = 'POST') => {
    const response = await fetch(service.origin + '/api/workspace/cards/arachne/production' + pathname, { method, headers: { Authorization: `Bearer ${service.token}`, 'Content-Type': 'application/json' }, body: method === 'GET' ? undefined : JSON.stringify(body) });
    return { status: response.status, data: await response.json() };
  };
  const view = async () => (await call('', null, 'GET')).data.production;
  const step = async key => (await view()).steps.find(item => item.key === key);
  try {
    assert.equal((await call('', null, 'GET')).data.production, null);
    const chosen = await call('', { recipe: 'character' });
    assert.equal(chosen.data.steps.length, 6); assert.ok(chosen.data.steps.every(item => item.role === '' && item.status === 'pending'));
    const runId = chosen.data.id;

    let prompt = (await call('/concept/prompt', {})).data;
    assert.match(prompt.text, /Adım 1\/6: Konsept görseli/);
    assert.match(prompt.text, new RegExp(`image-reference-workflow[\\\\/]SKILL\\.md`));
    assert.match(prompt.text, /Görevin amacı: Örümcek kraliçe karakteri[\s\S]*- Sekiz bacak okunur/);
    assert.match(prompt.text, /ücretli üretim içerebilir/);
    assert.equal(prompt.manifest, path.join(game, '.atolye', 'uretim', runId, 'concept.json'));

    const sessionsBefore = service.sessions.items.size;
    assert.equal((await call('/concept/start', { hash: prompt.hash, paidConsent: true })).status, 400, 'No role chosen: nothing starts.');
    await call('/concept/role', { role: 'tasarim' });
    assert.equal((await call('/concept/start', { hash: prompt.hash, chatId: 'sohbet' })).status, 400, 'A paid step needs consent.');
    assert.equal((await call('/concept/start', { hash: 'eski', chatId: 'sohbet', paidConsent: true })).status, 409);
    assert.equal(service.sessions.items.size, sessionsBefore, 'No chat was opened by refused starts.');
    assert.deepEqual(writes, []);
    const started = await call('/concept/start', { hash: prompt.hash, chatId: 'sohbet', paidConsent: true });
    assert.equal(started.status, 200, JSON.stringify(started.data)); assert.equal(started.data.submitted, false);
    assert.equal(writes.join(''), `\x1b[200~${prompt.text}\x1b[201~`, 'The chat got exactly the previewed prompt, without Enter.');
    assert.equal((await step('concept')).status, 'running'); assert.equal((await step('concept')).attempts, 1);
    const linked = JSON.parse(await readFile(path.join(repo, 'workspace', 'workspace.json'), 'utf8')).entities.find(item => item.id === 'arachne').task.chats;
    assert.deepEqual(linked.map(chat => chat.id), ['sohbet'], 'The step chat is linked to the task.');
    assert.equal((await call('/concept/start', { hash: prompt.hash, chatId: 'sohbet', paidConsent: true })).status, 409, 'Running steps do not start twice.');

    // The agent writes its manifest; the finished turn makes the Workshop read it.
    for (const name of ['konsept-1.png', 'konsept-2.png']) await writeFile(path.join(game, 'Konsept', name), name);
    await mkdir(path.dirname(prompt.manifest), { recursive: true });
    await writeFile(prompt.manifest, JSON.stringify({ outputs: ['Konsept/konsept-1.png', 'Konsept/konsept-2.png', '../../dışarı.png'], jobs: [{ provider: 'fal', id: 'job-1', status: 'timeout' }], status: 'done', note: 'İki yön' }));
    service.sessions.nativeEvent(session, { kind: 'turn-completed', id: 'tur-1', text: 'bitti' });
    const reviewed = await wait(async () => { const value = await step('concept'); return value.status === 'review' && value; });
    assert.deepEqual(reviewed.outputs.map(item => path.basename(item.path)), ['konsept-1.png', 'konsept-2.png'], 'Paths outside the project are ignored.');
    assert.deepEqual(reviewed.jobs.map(job => [job.provider, job.id, job.status]), [['fal', 'job-1', 'timeout']]);

    await call('/concept/approve', { paths: [path.join(game, 'Konsept', 'konsept-1.png')] });
    assert.equal((await step('concept')).status, 'approved');
    const sheet = (await call('/sheet/prompt', {})).data.text;
    assert.match(sheet, /Girdiler \(önceki adım "Konsept görseli" için kullanıcının onayladığı dosyalar\):\n- .*konsept-1\.png \(sha256 [a-f0-9]{12}\)/);
    assert.doesNotMatch(sheet, /konsept-2\.png/, 'Only approved outputs flow on.');

    // Retry keeps the approval and hands back the unfinished paid job instead of starting a new one.
    await call('/concept/retry', {});
    prompt = (await call('/concept/prompt', {})).data;
    assert.match(prompt.text, /Bunları değiştirme, silme ya da üzerine yazma[\s\S]*konsept-1\.png/);
    assert.match(prompt.text, /Yeni iş başlatma; aynı iş kimliğiyle durumu sorgula[\s\S]*- fal · job-1 \(timeout\)/);
    assert.equal((await step('concept')).approved.length, 1);
    writes.length = 0;
    await new Promise(resolve => setTimeout(resolve, 1200));
    await call('/concept/start', { hash: prompt.hash, chatId: 'sohbet', paidConsent: true });
    assert.equal((await call('/concept/manifest', {})).status, 404, 'The previous attempt’s manifest is not read as this one.');
    await writeFile(path.join(game, 'Konsept', 'konsept-3.png'), 'üç');
    await writeFile(path.join(game, 'Konsept', 'konsept-1.png'), 'üzerine yazıldı');
    await writeFile(prompt.manifest, JSON.stringify({ outputs: ['Konsept/konsept-3.png'], jobs: [{ provider: 'fal', id: 'job-1', status: 'done' }], status: 'done' }));
    const second = (await call('/concept/manifest', {})).data;
    assert.equal(second.attempts, 2); assert.equal(second.jobs.length, 1, 'The same job is not recorded twice.'); assert.equal(second.jobs[0].status, 'done');
    assert.equal((await step('concept')).approved[0].state, 'changed', 'An approved output changed by the retry is flagged.');

    await call('/sheet/fail', { note: 'Yan görünüm eksik' });
    assert.equal((await step('sheet')).status, 'failed');
    await call('/sheet/retry', {});
    assert.equal((await step('sheet')).status, 'pending');
    // A step started without a chat opens its role's chat with full access (user rule 2026-11-11).
    await call('/rig/role', { role: 'rig' });
    const rigPrompt = (await call('/rig/prompt', {})).data;
    const rigStart = await call('/rig/start', { hash: rigPrompt.hash });
    assert.equal(rigStart.status, 200, JSON.stringify(rigStart.data));
    const rigChat = service.sessions.items.get(rigStart.data.chat);
    assert.equal(rigChat.agent, 'codex'); assert.equal(rigChat.permissionMode, 'full-access', 'The recipe chat of a Codex role opens with full access.');
    assert.equal((await call('', { recipe: 'level' })).status, 400, 'A production in progress is not replaced.');
    const saved = JSON.parse(await readFile(path.join(repo, 'workspace', 'workspace.json'), 'utf8')).entities.find(item => item.id === 'arachne').production;
    assert.equal(saved.steps[0].approved[0].state, undefined, 'Live checks are not written to the registry.');
  } finally { await service.close(); }
});
