import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Issues, issuePrompt, outcomeNote, parseAssignee } from '../issues.mjs';

const make = async options => new Issues({ stateDir: await mkdtemp(path.join(os.tmpdir(), 'issues-')), ...options }).init();

test('a suggestion without a plain note gets one, once; an agent\'s own note is kept', async () => {
  const asked = [];
  const issues = await make({ plainer: async text => { asked.push(text); return '  Sade   anlatım. '; } });
  const bare = issues.create({ title: 'Teknik', description: 'src/a.js', suggested: true });
  const own = issues.create({ title: 'Ajan yazdı', plain: 'Ajanın notu.', suggested: true });
  const normal = issues.create({ title: 'Benim işim' });
  await issues.plains;
  assert.equal(bare.plain, 'Sade anlatım.');
  assert.equal(own.plain, 'Ajanın notu.');
  assert.equal(normal.plain, undefined);
  assert.deepEqual(asked, ['Teknik\n\nsrc/a.js']);
});

test('editing a suggestion writes its note again; a failed note is not retried', async () => {
  let answer = null, calls = 0;
  const issues = await make({ plainer: async () => { calls++; return answer; } });
  const issue = issues.create({ title: 'Teknik', suggested: true });
  await issues.plains;
  assert.equal(issue.plain, undefined);
  issues.update(issue.id, { priority: 2 });
  await issues.plains;
  assert.equal(calls, 1, 'a failed note waits for new text');
  answer = 'Yeni not.';
  issues.update(issue.id, { description: 'yeni metin' });
  await issues.plains;
  assert.equal(calls, 2);
  assert.equal(issue.plain, 'Yeni not.');
  issues.update(issue.id, { suggested: false });
  issues.update(issue.id, { description: 'kabul sonrası' });
  await issues.plains;
  assert.equal(issue.plain, 'Yeni not.', 'an accepted issue keeps its note');
});

test('a note that arrives after the text changed is thrown away and written again', async () => {
  let started, finish;
  const first = new Promise(resolve => { started = resolve; });
  const issues = await make({ plainer: text => text.includes('yeni') ? 'Yeni not.' : new Promise(resolve => { finish = resolve; started(); }) });
  const issue = issues.create({ title: 'Teknik', suggested: true });
  await first;
  issues.update(issue.id, { description: 'yeni metin' });
  finish('Eski not.');
  await issues.plains;
  assert.equal(issue.plain, 'Yeni not.');
});

test('an inbox file brings its plain note', async () => {
  const issues = await make();
  assert.equal((await issues.inboxFields({ title: 'x', plain: 'Sade.' })).plain, 'Sade.');
});

test('issues get numbers, defaults and a created entry', async () => {
  const issues = await make();
  const a = issues.create({ title: '  Zıplama   hissi ', priority: 2 });
  const b = issues.create({ title: 'İkinci', projectId: 'ornek-deneme', labels: ['hata', 'yok'] });
  assert.equal(a.number, 1); assert.equal(b.number, 2);
  assert.equal(a.title, 'Zıplama hissi');
  assert.equal(a.status, 'todo');
  assert.deepEqual(b.labels, ['hata']);
  assert.ok(b.sortOrder < a.sortOrder, 'new issues go on top');
  assert.equal(a.activity[0].kind, 'created');
  assert.throws(() => issues.create({ title: ' ' }));
  assert.throws(() => issues.create({ title: 'x', status: 'nope' }));
  assert.throws(() => issues.create({ title: 'x', assignee: 'agent:kimi' }));
});

test('status changes are logged and set the completion date', async () => {
  const issues = await make();
  const issue = issues.create({ title: 'Bitir' });
  issues.update(issue.id, { status: 'done' });
  assert.ok(issue.completedAt);
  assert.deepEqual(issue.activity.at(-1), { at: issue.activity.at(-1).at, kind: 'status', from: 'todo', to: 'done', by: 'user' });
  issues.update(issue.id, { status: 'todo' });
  assert.equal(issue.completedAt, null);
});

test('sending starts the work and chat turns move it to review, never to done', async () => {
  const issues = await make();
  const issue = issues.create({ title: 'Gönder', assignee: 'role:kod' });
  issues.sent(issue.id, { id: 'chat1', name: 'TOA-1 Gönder', agent: 'claude' });
  assert.equal(issue.status, 'in_progress');
  assert.equal(issues.chatTurn('chat1', 'turn-completed'), true);
  assert.equal(issue.status, 'in_review');
  issues.chatTurn('chat1', 'turn-started');
  assert.equal(issue.status, 'in_progress');
  issues.update(issue.id, { status: 'done' });
  assert.equal(issues.chatTurn('chat1', 'turn-started'), false);
  assert.equal(issue.status, 'done');
  assert.equal(issues.chatTurn('other', 'turn-completed'), false);
});

test('only what was chosen before sending is written back as the result', async () => {
  const issues = await make();
  const plain = issues.create({ title: 'Sade' });
  issues.sent(plain.id, { id: 'chat0', name: 'Sade', agent: 'claude' });
  assert.equal(issues.outcome('chat0', { text: 'Sonuç: bitti.', image: 'C:/a.png', usd: 0.4 }), false, 'nothing chosen, nothing kept');
  assert.equal(plain.outcome, undefined);

  const issue = issues.create({ title: 'Menü', keep: { note: true, cost: true, extra: true } });
  assert.deepEqual(issue.keep, { note: true, image: false, cost: true });
  issues.sent(issue.id, { id: 'chat1', name: 'Menü', agent: 'claude' });
  issues.update(issue.id, { keep: { note: false } });
  assert.equal(issues.outcome('chat1', { text: 'Uzun iş anlatımı.\n\n**Sonuç:** Buton büyüdü. Renk kaldı.', image: 'C:/shot.png', usd: 0.4234 }), true, 'the choice made when sending counts');
  assert.deepEqual({ ...issue.outcome, at: 0 }, { at: 0, chat: 'Menü', agent: 'claude', text: 'Buton büyüdü. Renk kaldı.', usd: 0.42 });
  assert.equal(outcomeNote('Birinci paragraf.\n\nSon paragraf burada.'), 'Son paragraf burada.', 'without the mark, the last paragraph');
});

test('approving the chat finishes the issue, come back reopens it, undo returns it to approval', async () => {
  const issues = await make();
  const events = [];
  issues.on('finished', item => events.push(['finished', item.id]));
  issues.on('reopened', item => events.push(['reopened', item.id]));
  const issue = issues.create({ title: 'Onay' });
  issues.sent(issue.id, { id: 'chat1', name: 'Onay', agent: 'claude' });
  issues.chatTurn('chat1', 'turn-completed');
  assert.equal(issue.status, 'in_review');
  assert.equal(issues.chatMark('chat1', 'green', null).length, 1);
  assert.equal(issue.status, 'done');
  assert.equal(issue.activity.at(-1).by, 'approve');
  issues.chatMark('chat1', null, 'green');
  assert.equal(issue.status, 'in_review', 'undo of the approval');
  issues.chatMark('chat1', 'yellow', null);
  assert.equal(issue.status, 'todo', 'come back to it');
  assert.equal(issues.chatMark('chat1', 'blue', 'yellow').length, 0, 'important changes nothing');
  issues.update(issue.id, { status: 'done' });
  assert.equal(issues.chatMark('chat1', null, 'green').length, 0, 'a done the user set by hand is left alone');
  assert.deepEqual(events.map(item => item[0]), ['finished', 'reopened', 'finished']);
});

test('a chat approved without an issue is kept on the list as done', async () => {
  const issues = await make();
  const chat = { id: 'chat2', name: 'Menü düzeni', agent: 'codex' };
  const record = issues.approvedChat(chat, { projectId: 'oyun', text: 'Uzun anlatım.\n\nSonuç: menü ortalandı.' });
  assert.equal(record.status, 'done'); assert.equal(record.projectId, 'oyun'); assert.equal(record.title, 'Menü düzeni');
  assert.ok(record.completedAt);
  assert.match(record.outcome.text, /menü ortalandı/);
  assert.equal(issues.approvedChat(chat), null, 'one record per chat');
  issues.chatMark('chat2', null, 'green');
  assert.equal(issues.list().issues.length, 0, 'undoing the approval takes the record away');
  const sent = issues.create({ title: 'Gönderilen' });
  issues.sent(sent.id, { id: 'chat3', name: 'Gönderilen', agent: 'claude' });
  assert.equal(issues.approvedChat({ id: 'chat3', name: 'x', agent: 'claude' }), null, 'a chat sent from an issue needs no record');
});

test('an AI can file a sub-issue under a key', async () => {
  const issues = await make();
  const parent = issues.create({ title: 'Üst', projectId: 'oyun' });
  const child = issues.create(await issues.inboxFields({ title: 'Kalan iş', parent: 'TOA-1' }), 'inbox');
  assert.equal(child.parentId, parent.id);
  assert.equal(child.projectId, 'oyun', 'the parent\'s project when none is given');
  const loose = issues.create(await issues.inboxFields({ title: 'Kayıp', parent: 'TOA-99' }), 'inbox');
  assert.equal(loose.parentId, '');
});

test('bulk edits, delete with undo, labels and saving', async () => {
  const issues = await make();
  const a = issues.create({ title: 'A' }), b = issues.create({ title: 'B' });
  issues.bulk([a.id, b.id], { priority: 1, title: 'ignored' });
  assert.equal(a.priority, 1); assert.equal(b.title, 'B');
  issues.remove([a.id]);
  assert.deepEqual(issues.list().issues.map(item => item.id), [b.id]);
  issues.restore([a.id]);
  assert.equal(issues.list().issues.length, 2);
  const label = issues.addLabel({ name: 'Ses' });
  assert.equal(label.id, 'ses');
  assert.throws(() => issues.addLabel({ name: 'ses' }));
  issues.update(a.id, { labels: ['ses'] });
  issues.removeLabel('ses');
  assert.deepEqual(a.labels, []);
  await issues.writes;
  const saved = JSON.parse(await readFile(issues.file, 'utf8'));
  assert.equal(saved.next, 3);
  const again = await new Issues({ stateDir: path.dirname(issues.file) }).init();
  assert.equal(again.list().issues.length, 2);
});

test('the prompt is the issue itself and assignees are checked', () => {
  const leftover = 'Bitiremediğin ya da sonraya kalan iş olursa önce bana sor; onay verirsem gorev-ekle ile TOA-7 işinin alt işi olarak öneri şeklinde ekle ("requested" yazma).';
  assert.equal(issuePrompt({ number: 7, title: 'Menü', description: 'Butonu büyüt.', labels: ['hata'] }, [{ id: 'hata', name: 'Hata' }]), `# TOA-7: Menü\nEtiketler: Hata\n\nButonu büyüt.\n\n---\n\n${leftover}`);
  assert.match(issuePrompt({ number: 7, title: 'Menü', labels: [] }, [], { unattended: true }), /olursa gorev-ekle ile TOA-7/, 'nobody is there to ask when the queue sends it');
  assert.match(issuePrompt({ number: 7, title: 'Menü', labels: [], keep: { note: true } }), /Sonuç:" ile başlayan/, 'a note was asked for');
  assert.doesNotMatch(issuePrompt({ number: 7, title: 'Menü', labels: [], keep: { image: true } }), /Sonuç:/, 'a picture alone asks nothing of the AI');
  assert.deepEqual(parseAssignee('role:kod'), { kind: 'role', id: 'kod' });
  assert.equal(parseAssignee(''), null);
  assert.throws(() => parseAssignee('agent:shell'));
});

test('inbox files become issues and are removed; broken ones are set aside', async () => {
  const { mkdir, writeFile, readdir } = await import('node:fs/promises');
  const base = await mkdtemp(path.join(os.tmpdir(), 'issues-inbox-'));
  const inboxDir = path.join(base, 'gorevler');
  await mkdir(inboxDir, { recursive: true });
  await writeFile(path.join(inboxDir, 'a.json'), '\uFEFF' + JSON.stringify({ title: 'Lider tablosunu dene', description: 'Cihazda bak.', projectPath: 'C:/oyun/src', labels: ['İyileştirme', 'yok'], priority: 3 }));
  await writeFile(path.join(inboxDir, 'b.json'), JSON.stringify({ description: 'başlıksız' }));
  const old = new Date(Date.now() - 60000);
  await writeFile(path.join(inboxDir, 'c.json'), '{ yarım');
  await (await import('node:fs/promises')).utimes(path.join(inboxDir, 'c.json'), old, old);
  const issues = await new Issues({ stateDir: base, inboxDir, projectFor: async folder => folder.startsWith('C:/oyun') ? 'proje-oyun' : '' }).init();
  try {
    const [issue] = issues.list().issues;
    assert.equal(issues.list().issues.length, 1);
    assert.deepEqual([issue.title, issue.description, issue.projectId, issue.labels, issue.priority, issue.status], ['Lider tablosunu dene', 'Cihazda bak.', 'proje-oyun', ['iyilestirme'], 3, 'todo']);
    assert.equal(issue.activity[0].by, 'inbox');
    assert.equal(issue.suggested, true, 'what an AI files on its own is a suggestion');
    assert.deepEqual((await readdir(inboxDir)).sort(), ['b.json.hatali', 'c.json.hatali']);

    // Files dropped while the Workshop is open arrive through the watcher.
    await writeFile(path.join(inboxDir, 'd.json'), JSON.stringify({ title: 'Sonradan', status: 'in_progress' }));
    const end = Date.now() + 5000;
    while (issues.list().issues.length < 2 && Date.now() < end) await new Promise(resolve => setTimeout(resolve, 50));
    const later = issues.list().issues.find(item => item.title === 'Sonradan');
    assert.ok(later, 'watched file imported');
    assert.equal(later.status, 'todo', 'an AI cannot start or close an issue');
  } finally { issues.close(); }
});

test('suggestions: a requested file is a plain issue; accepting or sending takes a suggestion into the list', async () => {
  const issues = await make();
  const asked = issues.create(await issues.inboxFields({ title: 'İstenen', requested: true }), 'inbox');
  assert.equal(asked.suggested, false);
  const idea = issues.create(await issues.inboxFields({ title: 'Öneri' }), 'inbox');
  assert.equal(idea.suggested, true);
  issues.update(idea.id, { suggested: false });
  assert.equal(idea.suggested, false);
  assert.equal(idea.activity.at(-1).kind, 'accepted');
  const other = issues.create(await issues.inboxFields({ title: 'Başka öneri' }), 'inbox');
  issues.sent(other.id, { id: 's1', name: 'Sohbet', agent: 'claude' });
  assert.equal(other.suggested, false);
  assert.ok(other.activity.some(entry => entry.kind === 'accepted'));
  assert.equal(issues.create({ title: 'Elle' }).suggested, false);
});

test('saved lists keep a tab, scope, known filters, search and a time window, and survive a restart', async () => {
  const stateDir = await mkdtemp(path.join(os.tmpdir(), 'issues-lists-'));
  const issues = await new Issues({ stateDir }).init();
  const list = issues.addList({ name: '  Unity   işleri ', view: 'active', scope: 'proje-oyun', filters: { labels: ['hata', 'hata', ''], nope: ['x'], status: 'todo' }, search: 'sahne', when: 'week' });
  assert.equal(list.name, 'Unity işleri');
  assert.deepEqual([list.view, list.scope, list.search, list.when], ['active', 'proje-oyun', 'sahne', 'week']);
  assert.deepEqual(list.filters, { labels: ['hata'] }, 'unknown fields and non-lists are dropped');
  const plain = issues.addList({ name: 'Bugün', view: 'whatever', when: 'yesterday' });
  assert.deepEqual([plain.view, plain.scope, plain.search, plain.when], ['all', '*', '', '']);
  assert.throws(() => issues.addList({ name: 'unity İşleri' }), /already exists|zaten var/);
  assert.throws(() => issues.addList({ name: ' ' }));
  await issues.writes;
  const again = await new Issues({ stateDir }).init();
  assert.deepEqual(again.list().lists.map(item => item.name), ['Unity işleri', 'Bugün']);
  again.removeList(list.id);
  assert.deepEqual(again.list().lists.map(item => item.name), ['Bugün']);
});
