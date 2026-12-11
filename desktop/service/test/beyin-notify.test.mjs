import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import path from 'node:path';
import { BeyinNotices, beyinNotice, beyinShown, isNoticeMessage, lastNoticeTurn, linkedToBeyin, noticeLines } from '../beyin-notify.mjs';
import { codexInstructions } from '../codex-driver.mjs';
import { BEYIN_QUIET, chatInstructions } from '../reply-style.mjs';
import { beyinGuide } from '../beyin-guide.mjs';
import { sleep } from '../util.mjs';

/** A small stand-in for sessions.mjs: its items and the events the notices listen to. */
function fakeSessions(list) {
  const sessions = new EventEmitter();
  sessions.items = new Map(list.map(item => [item.id, { activity: 'idle', completionVersion: 0, openedBy: null, conductor: false, ...item }]));
  // As nativeEvent does: a finished turn raises the version, then tells the listeners.
  sessions.finish = id => { const item = sessions.items.get(id); item.activity = 'idle'; item.completionVersion++; sessions.emit('turn', { session: item, kind: 'turn-completed' }); };
  sessions.ask = (id, ask = 'question') => { const item = sessions.items.get(id); item.activity = 'waiting'; sessions.emit('notice', { sessionId: id, kind: 'attention', ask }); };
  return sessions;
}

const BEYIN = 'b0000000-beyin', OLD = 'a0000000-old-beyin';
const setup = (extra = [], options = {}) => {
  const sessions = fakeSessions([
    { id: BEYIN, name: 'Beyin', conductor: true },
    { id: 'w1111111-worker', name: 'Mescit modeli', openedBy: { id: BEYIN, name: 'Beyin' } },
    { id: 'w2222222-older', name: 'Eski görev', openedBy: { id: OLD, name: 'Beyin eski' } },
    { id: 'u3333333-user', name: 'Kendi sohbetim' },
    { id: 'h4444444-helper', name: 'Görevlinin sohbeti', openedBy: { id: 'w1111111-worker', name: 'Mescit modeli', beyin: false } },
    ...extra,
  ]);
  const sent = [], waiting = new Map();
  const notices = new BeyinNotices({ sessions, send: async (id, text) => { sent.push({ id, text }); }, questions: item => waiting.get(item.id) || [], resultWaitMs: 300, ...options });
  return { sessions, sent, waiting, notices };
};

test('a chat Beyin opened tells Beyin once per finished turn', async () => {
  const { sessions, sent, notices } = setup();
  sessions.finish('w1111111-worker');
  await sleep(10);
  assert.deepEqual(sent, [{ id: BEYIN, text: '[Atölye bildirimi] Bitti: Mescit modeli (w1111111)' }]);
  // The same turn again (an event seen twice) sends nothing more; the next turn does.
  sessions.emit('turn', { session: sessions.items.get('w1111111-worker'), kind: 'turn-completed' });
  sessions.emit('turn', { session: sessions.items.get('w1111111-worker'), kind: 'turn-started' });
  await sleep(10);
  assert.equal(sent.length, 1);
  sessions.finish('w1111111-worker');
  await sleep(10);
  assert.equal(sent.length, 2);
  notices.stop();
});

test('only chats a Beyin chat opened produce notices, never Beyin itself or the user', async () => {
  const { sessions, sent, notices } = setup();
  for (const id of ['u3333333-user', 'h4444444-helper', BEYIN]) sessions.finish(id);
  await sleep(10);
  assert.deepEqual(sent, [], 'The user\'s chat, a worker\'s own chat and the Beyin chat stay quiet.');
  // A chat an earlier Beyin chat opened tells the Beyin chat of now.
  sessions.finish('w2222222-older');
  await sleep(10);
  assert.deepEqual(sent, [{ id: BEYIN, text: '[Atölye bildirimi] Bitti: Eski görev (w2222222)' }]);
  notices.stop();
});

test('without a marked Beyin chat or with the switch off nothing is sent', async () => {
  const off = setup([], { enabled: () => false });
  off.sessions.finish('w1111111-worker'); off.sessions.ask('w1111111-worker');
  await sleep(10);
  assert.deepEqual(off.sent, []);
  off.notices.stop();
  const none = setup();
  none.sessions.items.get(BEYIN).conductor = false;
  none.sessions.finish('w1111111-worker'); none.sessions.ask('w1111111-worker');
  await sleep(10);
  assert.deepEqual(none.sent, []);
  none.notices.stop();
});

test('a question panel tells Beyin once per question; approvals do not', async () => {
  const { sessions, sent, waiting, notices } = setup();
  waiting.set('w1111111-worker', [{ requestId: 'req-1' }]);
  sessions.ask('w1111111-worker');
  sessions.ask('w1111111-worker');
  await sleep(10);
  assert.deepEqual(sent, [{ id: BEYIN, text: '[Atölye bildirimi] Soru bekliyor: Mescit modeli (w1111111)' }]);
  sessions.ask('w1111111-worker', 'approval');
  await sleep(10);
  assert.equal(sent.length, 1, 'A tool approval is not a question.');
  waiting.set('w1111111-worker', [{ requestId: 'req-1' }, { requestId: 'req-2' }]);
  sessions.ask('w1111111-worker');
  await sleep(10);
  assert.equal(sent.length, 2, 'A new question panel is told again.');
  sessions.ask('u3333333-user');
  await sleep(10);
  assert.equal(sent.length, 2, 'The user\'s own chat asks the user, not Beyin.');
  notices.stop();
});

test('after a restart the turns already finished are not sent again', async () => {
  const { sessions, sent, notices } = setup([{ id: 'r5555555-restored', name: 'Dünkü iş', completionVersion: 3, openedBy: { id: BEYIN } }]);
  sessions.emit('turn', { session: sessions.items.get('r5555555-restored'), kind: 'turn-completed' });
  await sleep(10);
  assert.deepEqual(sent, []);
  sessions.finish('r5555555-restored');
  await sleep(10);
  assert.equal(sent.length, 1);
  notices.stop();
});

test('a work-net chat waits for its result picture and names its full path', async () => {
  const { sessions, sent, notices } = setup([{ id: 'n6666666-net', name: 'Konsept', netId: 'net-1', openedBy: { id: BEYIN } }]);
  sessions.finish('n6666666-net');
  await sleep(20);
  assert.deepEqual(sent, [], 'It waits for the picture.');
  const item = sessions.items.get('n6666666-net'), image = path.join('C:', 'oyun', 'konsept.png');
  item.result = { version: 1, image };
  sessions.emit('session', { id: item.id });
  await sleep(10);
  assert.deepEqual(sent, [{ id: BEYIN, text: `[Atölye bildirimi] Bitti: Konsept (n6666666) · ${image}` }]);
  // Without a picture it is sent after the wait anyway.
  sessions.finish('n6666666-net');
  await sleep(400);
  assert.equal(sent.at(-1).text, '[Atölye bildirimi] Bitti: Konsept (n6666666)');
  notices.stop();
});

test('the notice lines', () => {
  assert.equal(beyinNotice('question', { id: '12345678abc', name: '  Ad\n iki ' }), '[Atölye bildirimi] Soru bekliyor: Ad iki (12345678)');
  assert.equal(beyinNotice('done', { id: '12345678abc', name: 'X' }, 'D:\\a.png'), '[Atölye bildirimi] Bitti: X (12345678) · D:\\a.png');
});

test('notice lines are read back for the views; a message is a notice by its mark or its text', () => {
  const text = `${beyinNotice('done', { id: 'w1111111abc', name: 'Mescit (eski)' }, 'D:\\a b.png')}\n${beyinNotice('question', { id: 'w2222222', name: 'Kubbe' })}`;
  assert.deepEqual(noticeLines(text).map(({ kind, name, id, image }) => ({ kind, name, id, image })), [
    { kind: 'done', name: 'Mescit (eski)', id: 'w1111111', image: 'D:\\a b.png' },
    { kind: 'question', name: 'Kubbe', id: 'w2222222', image: null },
  ]);
  assert.equal(noticeLines('Merhaba\n[Atölye bildirimi] Bitti: X (12345678)'), null, 'A message the user wrote is never a notice.');
  assert.ok(isNoticeMessage({ role: 'user', text }) && isNoticeMessage({ role: 'user', notice: true, text: 'x' }));
  assert.ok(!isNoticeMessage({ role: 'assistant', text }) && !isNoticeMessage({ role: 'user', text: 'Bitti' }));
});

test('a Codex Beyin chat is told its guide; other Codex chats are not', () => {
  const root = path.join('C:', 'Atolye kok');
  const gui = marked => ({ repo: root, records: () => false, conductor: { marked: () => marked } });
  const lead = codexInstructions({ id: 'x' }, gui(true));
  assert.ok(lead.startsWith(chatInstructions(root, false)));
  assert.ok(lead.includes(beyinGuide(root)), 'Its whole guide, from the first turn.');
  assert.ok(lead.includes(path.join(root, 'beyin')), 'It is told where the user may keep extra Beyin rules.');
  assert.ok(lead.includes('yoklama yapma, [Atölye bildirimi] mesajını bekle.') && lead.endsWith(BEYIN_QUIET));
  assert.match(BEYIN_QUIET, /\[sessiz\]/);
  assert.doesNotMatch(BEYIN_QUIET, /["']/, 'No quote marks: it reaches Claude as an argument.');
  assert.equal(codexInstructions({ id: 'x' }, gui(false)), chatInstructions(root, false));
  assert.equal(codexInstructions({ id: 'x' }, { repo: root, records: () => false }), chatInstructions(root, false));
});

test('only linked chats tell Beyin: a cut link stops the notices, a set link adds any chat', async () => {
  const { sessions, sent, notices } = setup();
  const worker = sessions.items.get('w1111111-worker'), user = sessions.items.get('u3333333-user'), beyin = sessions.items.get(BEYIN);
  assert.ok(linkedToBeyin(worker, beyin) && !linkedToBeyin(user, beyin) && !linkedToBeyin(beyin, beyin));
  worker.beyinLink = false;
  sessions.finish('w1111111-worker'); sessions.ask('w1111111-worker');
  await sleep(10);
  assert.deepEqual(sent, [], 'The user cut the link: the chat goes on, Beyin is not told.');
  worker.beyinLink = undefined; user.beyinLink = true;
  sessions.finish('w1111111-worker'); sessions.finish('u3333333-user');
  await sleep(10);
  assert.deepEqual(sent.map(item => item.text), ['[Atölye bildirimi] Bitti: Mescit modeli (w1111111)', '[Atölye bildirimi] Bitti: Kendi sohbetim (u3333333)']);
  beyin.beyinLink = true;
  assert.ok(!linkedToBeyin(beyin, beyin), 'Never Beyin itself.');
  notices.stop();
});

const notice = (id, extra = {}) => ({ id, role: 'user', notice: true, text: '[Atölye bildirimi] Bitti: Mescit (w1111111)', ...extra });
const said = (id, ...blocks) => ({ id, role: 'assistant', blocks });
const words = text => ({ type: 'text', text });
const tool = name => ({ type: 'tool', id: name, name, input: {}, done: true });
const ids = list => list.map(message => `${message.id}:${(message.blocks || []).map(block => block.type === 'tool' ? block.name : block.text).join('+')}`);

test('a notice turn\'s question shows with every word before it, and its end keeps the pictures it named (2026-12-08)', () => {
  const ask = id => ({ id, role: 'permission', permission: { toolName: 'AskUserQuestion', status: 'pending' } });
  const durum = '## 📊 Durum\nÜç yol çizildi.\n\n![Seçenekler](C:\\Oyun\\Konsept\\00_Secenekler.png)', yeni = 'Yeni hali:\n\nC:\\Oyun\\onizleme_v2.png';
  const messages = [
    notice('n1'),
    said('a1', words(durum), tool('Bash')),
    said('a2', tool('mcp__atolye__read_chat'), words('Önerim C.')),
    ask('q1'),
    notice('n2'),
    said('a3', words(yeni), tool('Bash')),
    said('a4', words('Ara not.'), tool('Read')),
    said('a5', words('✅ Kaydettim.')),
  ];
  assert.deepEqual(ids(beyinShown(messages, { tools: true })), [`a1:${durum}`, 'a2:Önerim C.', 'q1:', `a3:${yeni}`, 'a5:✅ Kaydettim.'],
    'Words between tools stay hidden at the turn\'s end unless they name a picture.');
});

test('a notice turn stays in the background: only its last words show, none when they start with [sessiz]', () => {
  const messages = [
    { id: 'u1', role: 'user', text: 'Mescidi yaptır' },
    said('a1', words('Açıyorum.'), tool('mcp__atolye__open_chat'), tool('mcp__atolye__send_to_chat'), tool('Read')),
    notice('n1'),
    said('a2', { type: 'thinking', text: 'bakayım' }, tool('mcp__atolye__read_chat'), words('Okudum.')),
    said('a3', words('Mescit modeli hazır, uygun mu?')),
    notice('n2'),
    said('a4', tool('mcp__atolye__read_chat'), words('[sessiz] sürüyor')),
    notice('n3'),
    said('a5', tool('mcp__atolye__follow_chat')),
  ];
  assert.deepEqual(ids(beyinShown(messages, { tools: true })), ['u1:', 'a1:Açıyorum.+Read', 'a3:Mescit modeli hazır, uygun mu?']);
  // Other chats keep their tool cards; the notice rule is the same.
  assert.deepEqual(ids(beyinShown(messages)), ['u1:', 'a1:Açıyorum.+mcp__atolye__open_chat+mcp__atolye__send_to_chat+Read', 'a3:Mescit modeli hazır, uygun mu?']);
  assert.equal(beyinShown(messages, { tools: true })[0], messages[0], 'An unchanged message keeps its object.');
  // While the notice turn runs nothing of it shows (its words may not be the last).
  const running = messages.slice(0, 4);
  assert.deepEqual(ids(beyinShown(running, { working: true, tools: true })), ['u1:', 'a1:Açıyorum.+Read']);
  assert.deepEqual(ids(beyinShown(running, { working: false, tools: true })), ['u1:', 'a1:Açıyorum.+Read', 'a2:Okudum.']);
  // A question Beyin asks in it shows, with the turn's words; an error shows too.
  const asking = [notice('n1'), said('a1', words('## 📊 Durum İki model var.'), tool('AskUserQuestion')), { id: 'p1', role: 'permission', permission: { toolName: 'AskUserQuestion', status: 'pending' } }, { id: 'e1', role: 'error', text: 'Tur durduruldu.' }];
  assert.deepEqual(ids(beyinShown(asking, { working: true, tools: true })), ['a1:## 📊 Durum İki model var.', 'p1:', 'e1:']);
  // The user writing again ends it.
  assert.deepEqual(ids(beyinShown([notice('n1'), said('a1', words('[sessiz]')), { id: 'u2', role: 'user', text: 'Ne oldu?', steered: true }, said('a2', words('Şöyle.'))], { tools: true })), ['u2:', 'a2:Şöyle.']);
});

test('a finished notice turn is quiet only when it shows nothing', () => {
  const quietTurn = messages => { const turn = lastNoticeTurn(messages); return !!turn && beyinShown(turn).length === 0; };
  assert.equal(quietTurn([notice('n1'), said('a1', tool('mcp__atolye__read_chat'), words('[Sessiz] tamam'))]), true);
  assert.equal(quietTurn([notice('n1'), said('a1', tool('mcp__atolye__read_chat'))]), true);
  assert.equal(quietTurn([notice('n1'), said('a1', words('Model hazır.'))]), false, 'Beyin tells the user something.');
  assert.equal(quietTurn([notice('n1'), said('a1', words('[sessiz]')), { id: 'e', role: 'error', text: 'x' }]), false, 'An error is told.');
  assert.equal(quietTurn([{ id: 'u', role: 'user', text: 'Merhaba' }, said('a1', words('[sessiz]'))]), false, 'Only a notice turn.');
  assert.equal(quietTurn([]), false);
  const spontaneous = { ...said('a2', words('Bir gelişme var.')), startsTurn: true };
  const messages = [notice('n1'), said('a1', words('[sessiz]')), spontaneous];
  assert.deepEqual(beyinShown(messages, { working: true }), [spontaneous]);
  assert.equal(quietTurn(messages), false);
});
