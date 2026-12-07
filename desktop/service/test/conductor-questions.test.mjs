import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createService } from '../server.mjs';
import { conductorRunner, conductorTools, questionAnswers } from '../conductor.mjs';
import { sleep } from '../util.mjs';

// Beyin answers a worker chat's question panel (2026-11-10): it sees the waiting questions in list_chats and
// read_chat, and answer_question answers them as a click in the panel does, for Claude and Codex chats.

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../..');

const asked = [
  { key: 'Hangi motor?', header: 'Motor', question: 'Hangi motor?', multiSelect: false, options: [{ label: 'Unity', description: 'C#' }, { label: 'Godot', description: '' }], other: true },
  { key: 'Hangi platformlar?', header: 'Platform', question: 'Hangi platformlar?', multiSelect: true, options: [{ label: 'Android', description: '' }, { label: 'PC', description: '' }], other: true },
];

test('questionAnswers checks Beyin\'s answers as the panel does', () => {
  assert.deepEqual(questionAnswers(asked, [{ choose: ['unity'] }, { choose: ['Android', 'PC'], other: 'Tablet' }]), { 'Hangi motor?': ['Unity'], 'Hangi platformlar?': ['Android', 'PC', 'Tablet'] }, 'Labels take the option\'s own spelling; a multiSelect question takes several answers and free text.');
  assert.deepEqual(questionAnswers(asked, ['Godot', { other: 'Yalnız Android' }]), { 'Hangi motor?': ['Godot'], 'Hangi platformlar?': ['Yalnız Android'] }, 'A plain string is one label.');
  assert.throws(() => questionAnswers(asked, [{ choose: ['Unity'] }]), /2/, 'One answer per question.');
  assert.throws(() => questionAnswers(asked, [{ choose: ['Unreal'] }, { choose: ['PC'] }]), /Unity, Godot/, 'An unknown label names the options.');
  assert.throws(() => questionAnswers(asked, [{ choose: ['Unity', 'Godot'] }, { choose: ['PC'] }]), /one answer|tek cevap/, 'A single-choice question takes one answer.');
  assert.throws(() => questionAnswers(asked, [{ choose: ['Unity'], other: 'Unreal' }, { choose: ['PC'] }]), /one answer|tek cevap/);
  assert.throws(() => questionAnswers(asked, [{}, { choose: ['PC'] }]), /Answer|cevaplayın/, 'Every question needs an answer.');
  assert.throws(() => questionAnswers([{ ...asked[0], other: false }], [{ other: 'Unreal' }]), /only its options|yalnız/, 'Free text only where the panel offers it.');
  assert.throws(() => questionAnswers([{ ...asked[0], secret: true }], [{ other: 'parola' }]), /secret|gizli/, 'A secret is the user\'s to give.');
});

test('the runner shows waiting questions and answers the chosen panel, never its own chat', async () => {
  const chats = { beyin: { id: 'beyin', name: 'Beyin', conductor: true }, usta: { id: 'usta', name: 'Usta' }, bos: { id: 'bos', name: 'Boş' } };
  const panels = { usta: [{ requestId: 'r1', agent: 'claude', questions: asked }, { requestId: 'r2', agent: 'claude', questions: [asked[0]] }] };
  const answered = [];
  const sessions = { active: () => Object.values(chats), get: id => { if (!chats[id]) throw new Error('No chat'); return chats[id]; }, read: async id => ({ id, screen: 'metin' }) };
  const run = conductorRunner({ sessions, createChat: null, briefChat: item => ({ id: item.id, name: item.name }), follow: null, taskTitle: text => text,
    questions: item => panels[item.id] || [], answerQuestion: async (item, requestId, answers) => { answered.push([item.id, requestId, answers]); } });
  const call = (name, args = {}) => run(chats.beyin, name, args);

  const listed = await call('list_chats');
  assert.equal(listed.find(item => item.id === 'bos').waitingQuestions, undefined, 'A chat without a question shows none.');
  const waiting = listed.find(item => item.id === 'usta').waitingQuestions;
  assert.deepEqual(waiting.map(item => item.requestId), ['r1', 'r2']);
  assert.deepEqual(waiting[0].questions[0], { header: 'Motor', question: 'Hangi motor?', multiSelect: false, options: [{ label: 'Unity', description: 'C#' }, { label: 'Godot' }], other: true });
  assert.deepEqual((await call('read_chat', { id: 'usta' })).waitingQuestions, waiting, 'read_chat shows them too.');

  const result = await call('answer_question', { id: 'usta', answers: [{ choose: ['Unity'] }, { choose: ['PC'] }] });
  assert.deepEqual(answered.at(-1), ['usta', 'r1', { 'Hangi motor?': ['Unity'], 'Hangi platformlar?': ['PC'] }], 'Without requestId the first panel.');
  assert.deepEqual(result, { answered: true, id: 'usta', requestId: 'r1', answers: [{ question: 'Hangi motor?', answer: ['Unity'] }, { question: 'Hangi platformlar?', answer: ['PC'] }] });
  await call('answer_question', { id: 'usta', requestId: 'r2', answers: [{ choose: ['Godot'] }] });
  assert.deepEqual(answered.at(-1), ['usta', 'r2', { 'Hangi motor?': ['Godot'] }]);
  await assert.rejects(call('answer_question', { id: 'usta', requestId: 'yok', answers: [] }), /no longer|artık/);
  await assert.rejects(call('answer_question', { id: 'bos', answers: [] }), /not waiting|beklemiyor/);
  await assert.rejects(call('answer_question', { id: 'beyin', answers: [] }), /own chat|kendi/);
  assert.equal(answered.length, 2, 'Refused calls answer nothing.');
});

test('the Beyin chat answers a Claude and a Codex worker\'s question panel as a click does', async () => {
  await mkdir(path.join(root, '.cache'), { recursive: true });
  const repo = await mkdtemp(path.join(root, '.cache', 'conductor-questions-test-'));
  await mkdir(path.join(repo, 'ui')); await writeFile(path.join(repo, 'ui', 'index.html'), '<html>Test</html>');
  const claudeLog = path.join(repo, 'claude.log'), codexLog = path.join(repo, 'codex.log');
  process.env.FAKE_CLAUDE_LOG = claudeLog; process.env.FAKE_CODEX_LOG = codexLog;
  const service = await createService({ repo, uiDir: path.join(repo, 'ui'),
    guiBinary: () => ({ file: process.execPath, args: [path.join(here, 'fake-claude.mjs')] }),
    codexGuiBinary: () => ({ file: process.execPath, args: [path.join(here, 'fake-codex.mjs')] }) });
  const call = async (pathname, body, method = body ? 'POST' : 'GET') => {
    const response = await fetch(service.origin + '/api' + pathname, { method, headers: { Authorization: `Bearer ${service.token}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    return { status: response.status, data: await response.json() };
  };
  // This test checks the ask-first modes; the full-access default (2026-11-24) is turned off for it.
  await call('/settings', { defaultBypass: false });
  const until = async (check, timeout = 8000) => { const end = Date.now() + timeout; while (!(await check())) { if (Date.now() > end) throw new Error('Timed out'); await sleep(25); } };
  const lines = async file => (await readFile(file, 'utf8').catch(() => '')).trim().split('\n').filter(Boolean).map(line => JSON.parse(line));
  const pending = async id => (await call(`/gui/${id}`)).data.messages.find(message => message.permission?.status === 'pending');
  const ask = async (id, text) => {
    const before = (await call(`/gui/${id}`)).data.messages.length;
    await call(`/gui/${id}/send`, { text });
    await until(async () => { const state = (await call(`/gui/${id}`)).data; return !state.working && state.messages.length > before + 1; });
    return (await call(`/gui/${id}`)).data.messages.at(-1).blocks?.find(block => block.type === 'text')?.text || '';
  };
  const result = text => JSON.parse(text.replace(/^Araç: /, ''));
  const tool = (name, args) => `beyin:${name} ${JSON.stringify(args)}`;
  try {
    const { data: brain } = await call('/sessions', { agent: 'claude', name: 'Beyin', cwd: repo });
    const { data: worker } = await call('/sessions', { agent: 'claude', name: 'Usta', cwd: repo });
    const { data: codex } = await call('/sessions', { agent: 'codex', name: 'Codex ustası', cwd: repo });
    await call(`/sessions/${brain.id}`, { conductor: true }, 'PATCH');

    // A Claude worker asks two questions; Beyin sees them in list_chats and answers both.
    await call(`/gui/${worker.id}/send`, { text: 'ask-question' });
    await until(async () => !!await pending(worker.id));
    const listed = result(await ask(brain.id, 'beyin:list_chats'));
    const waiting = listed.find(item => item.id === worker.id).waitingQuestions;
    assert.equal(waiting.length, 1); assert.equal(waiting[0].agent, 'claude');
    assert.deepEqual(waiting[0].questions.map(question => [question.question, question.multiSelect, question.options.map(option => option.label)]), [['Hangi motor?', false, ['Unity', 'Godot']], ['Hangi platformlar?', true, ['Android', 'PC']]]);
    assert.equal(listed.find(item => item.id === brain.id).waitingQuestions, undefined);
    assert.ok(result(await ask(brain.id, tool('read_chat', { id: worker.id }))).waitingQuestions, 'read_chat shows the panel too.');

    assert.match(await ask(brain.id, tool('answer_question', { id: worker.id, answers: [{ choose: ['Unreal'] }, { choose: ['PC'] }] })), /^Araç: hata .*Unity, Godot/, 'A wrong label is refused and names the options.');
    assert.ok(await pending(worker.id), 'A refused answer leaves the panel waiting.');
    const done = result(await ask(brain.id, tool('answer_question', { id: worker.id, answers: [{ choose: ['Unity'] }, { choose: ['Android'], other: 'Telefon ve tablet' }] })));
    assert.equal(done.answered, true);
    await until(async () => !(await call(`/gui/${worker.id}`)).data.working);
    const decision = (await lines(claudeLog)).filter(entry => entry.tool === 'AskUserQuestion').at(-1).decision;
    assert.deepEqual(decision.updatedInput.answers, { 'Hangi motor?': 'Unity', 'Hangi platformlar?': 'Android, Telefon ve tablet' }, 'The same answer a click in the panel gives.');
    const card = (await call(`/gui/${worker.id}`)).data.messages.find(message => message.permission?.toolName === 'AskUserQuestion');
    assert.equal(card.permission.status, 'answered'); assert.equal(card.permission.answeredBy, 'beyin', 'The card says Beyin answered.');
    assert.equal(result(await ask(brain.id, 'beyin:list_chats')).find(item => item.id === worker.id).waitingQuestions, undefined, 'An answered panel is gone.');
    assert.match(await ask(brain.id, tool('answer_question', { id: worker.id, answers: [{ choose: ['Unity'] }] })), /^Araç: hata/, 'Nothing waits any more.');

    // Approvals are not questions: list_chats does not offer them and answer_question cannot allow them.
    await call(`/gui/${codex.id}/send`, { text: 'Testleri çalıştır' });
    await until(async () => !!await pending(codex.id));
    assert.equal(result(await ask(brain.id, 'beyin:list_chats')).find(item => item.id === codex.id).waitingQuestions, undefined, 'A tool approval stays the user\'s.');
    assert.match(await ask(brain.id, tool('answer_question', { id: codex.id, answers: [] })), /^Araç: hata/);
    await call(`/gui/${codex.id}/permission`, { requestId: (await pending(codex.id)).permission.requestId, decision: 'allow' });
    await until(async () => !(await call(`/gui/${codex.id}`)).data.working);

    // A Codex worker's request_user_input: free text goes in as "Other".
    await call(`/gui/${codex.id}/send`, { text: 'soru sor' });
    await until(async () => !!await pending(codex.id));
    const codexWaiting = result(await ask(brain.id, 'beyin:list_chats')).find(item => item.id === codex.id).waitingQuestions;
    assert.equal(codexWaiting[0].agent, 'codex'); assert.equal(codexWaiting[0].questions[0].other, true);
    result(await ask(brain.id, tool('answer_question', { id: codex.id, answers: [{ other: 'Godot 4' }] })));
    await until(async () => !(await call(`/gui/${codex.id}`)).data.working);
    assert.deepEqual((await lines(codexLog)).find(entry => entry.userInput).userInput, { answers: { engine: { answers: ['Godot 4'] } } });
  } finally { await service.close(); delete process.env.FAKE_CLAUDE_LOG; delete process.env.FAKE_CODEX_LOG; }
});

// archive_chat (2026-11-10, "arşive al, silme"): never a chat that works, waits on the user, or is Beyin's own.
test('archive_chat archives only a finished chat, through the same archive as the menu', async () => {
  const chats = {
    beyin: { id: 'beyin', name: 'Beyin', conductor: true, activity: 'working' }, bitti: { id: 'bitti', name: 'Bitti', activity: 'idle', open: true },
    calisan: { id: 'calisan', name: 'Çalışan', activity: 'working', open: true }, soran: { id: 'soran', name: 'Soran', activity: 'idle', open: true },
    onay: { id: 'onay', name: 'Onay', activity: 'waiting', open: true }, isaretli: { id: 'isaretli', name: 'Eski Beyin', conductor: true, activity: 'idle', open: true },
    eski: { id: 'eski', name: 'Eski', archived: true, open: false, agent: 'claude' },
  };
  const archived = [];
  const sessions = {
    active: () => Object.values(chats).filter(item => item.open), list: () => Object.values(chats),
    get: id => { if (!chats[id]) throw new Error('No chat'); return chats[id]; },
    archive: async (id, value) => { archived.push([id, value]); Object.assign(chats[id], { archived: value, open: value ? false : chats[id].open }); return { ...chats[id] }; },
  };
  const run = conductorRunner({ sessions, createChat: null, briefChat: item => ({ id: item.id, name: item.name }), follow: null, taskTitle: text => text,
    questions: item => item.id === 'soran' ? [{ requestId: 'r1', agent: 'claude', questions: asked }] : [] });
  const call = (name, args = {}) => run(chats.beyin, name, args);

  await assert.rejects(call('archive_chat', { id: 'beyin' }), /own chat|kendi sohbetin/);
  await assert.rejects(call('archive_chat', { id: 'isaretli' }), /Beyin/);
  await assert.rejects(call('archive_chat', { id: 'calisan' }), /working|çalışıyor/);
  await assert.rejects(call('archive_chat', { id: 'soran' }), /question|soru/);
  await assert.rejects(call('archive_chat', { id: 'onay' }), /approval|onay/);
  await assert.rejects(call('archive_chat', { id: 'bitti', archive: 'evet' }), /true/);
  assert.deepEqual(archived, [], 'Nothing was archived by a refused call.');

  assert.deepEqual(await call('archive_chat', { id: 'bitti' }), { id: 'bitti', name: 'Bitti', archived: true, open: false });
  assert.deepEqual((await call('list_chats')).map(item => item.id), ['calisan', 'soran', 'onay', 'isaretli'], 'Archived chats leave the list.');
  assert.deepEqual(await call('list_chats', { archived: true }), [{ id: 'bitti', name: 'Bitti', archived: true }, { id: 'eski', name: 'Eski', archived: true }]);
  assert.equal((await call('archive_chat', { id: 'eski', archive: false })).archived, false, 'Taking one out of the archive is always allowed.');
  assert.deepEqual(archived, [['bitti', true], ['eski', false]]);
});

// delete_chat (2026-11-24, "ben onayladığımda sohbeti silsin ama güvenli bir şekilde silsin"): History's delete, into the trash.
test('delete_chat deletes only approved, finished chats and skips the rest with a reason', async () => {
  const chats = {
    beyin: { id: 'beyin', name: 'Beyin', conductor: true, activity: 'working' }, bitti: { id: 'bitti', name: 'Bitti', activity: 'idle', open: true },
    calisan: { id: 'calisan', name: 'Çalışan', activity: 'working', open: true }, eski: { id: 'eski', name: 'Eski', archived: true, open: false },
    yardimli: { id: 'yardimli', name: 'Yardımlı', activity: 'idle', open: true, helpers: [{ id: 'h1', state: 'working' }] },
    biten: { id: 'biten', name: 'Yardımı bitti', activity: 'idle', open: true, helpers: [{ id: 'h2', state: 'done' }] },
    isaretli: { id: 'isaretli', name: 'Eski Beyin', conductor: true, activity: 'idle', open: true }, bozuk: { id: 'bozuk', name: 'Bozuk', activity: 'idle', open: true },
  };
  const removed = [];
  const sessions = { active: () => Object.values(chats).filter(item => item.open), list: () => Object.values(chats), get: id => { if (!chats[id]) throw new Error('No chat'); return chats[id]; } };
  const deleteChat = async id => { if (id === 'bozuk') throw new Error('disk dolu'); removed.push(id); delete chats[id]; return { deleted: true, id }; };
  const run = conductorRunner({ sessions, createChat: null, briefChat: item => ({ id: item.id, name: item.name }), follow: null, taskTitle: text => text, deleteChat });
  const call = (name, args = {}) => run(chats.beyin, name, args);

  assert.ok(conductorTools.find(tool => tool.name === 'delete_chat').description.includes('approved'), 'The tool says it waits for the user.');
  await assert.rejects(call('delete_chat', { ids: ['bitti'] }), /approves|onayladıktan/);
  await assert.rejects(call('delete_chat', { ids: ['bitti'], confirmed: 'true' }), /approves|onayladıktan/);
  await assert.rejects(call('delete_chat', { ids: [], confirmed: true }), /IDs|kimlik/);
  assert.deepEqual(removed, [], 'Nothing was deleted by a refused call.');

  const done = await call('delete_chat', { ids: ['bitti', 'eski', 'beyin', 'isaretli', 'calisan', 'yardimli', 'biten', 'yok', 'bozuk', 'bitti'], confirmed: true });
  assert.deepEqual(done.deleted, [{ id: 'bitti', name: 'Bitti' }, { id: 'eski', name: 'Eski' }, { id: 'biten', name: 'Yardımı bitti' }]);
  assert.deepEqual(done.skipped.map(item => item.id), ['beyin', 'isaretli', 'calisan', 'yardimli', 'yok', 'bozuk']);
  assert.ok(done.skipped.every(item => item.reason), 'Every skip has its reason.');
  assert.match(done.skipped.find(item => item.id === 'bozuk').reason, /disk dolu/);
  assert.match(done.restore, /7/, 'It says the trash keeps them for a week.');
  assert.deepEqual(removed, ['bitti', 'eski', 'biten'], 'Each approved id once, through the app delete.');
  assert.ok(!(await call('delete_chat', { ids: ['yok'], confirmed: true })).restore, 'No restore note when nothing was deleted.');
});
