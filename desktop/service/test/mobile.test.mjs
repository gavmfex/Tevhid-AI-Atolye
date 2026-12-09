import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { Mobile, allowedHost, chatBrief, phoneMessages, tailscaleAddresses, validPin } from '../mobile.mjs';

// Atölye Cepte (2026-11-28): the Workshop's chats on the phone over Tailscale, behind the Workshop's own PIN.

const freePort = () => new Promise(resolve => { const server = net.createServer().listen(0, '127.0.0.1', () => { const { port } = server.address(); server.close(() => resolve(port)); }); });
// fetch() never sends another Host header; a raw request does.
const withHost = (port, host) => new Promise((resolve, reject) => http.get({ host: '127.0.0.1', port, path: '/api/home', headers: { host } }, response => { response.resume(); resolve(response.statusCode); }).on('error', reject));
const asked = [{ key: 'Hangi renk?', header: 'Renk', question: 'Hangi renk?', multiSelect: false, options: [{ label: 'Kahve (Önerilen)', description: 'Sıcak' }, { label: 'Ten', description: '' }], other: true }];

async function setup(t) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'atolye-cepte-'));
  const work = path.join(dir, 'proje'); await mkdir(work, { recursive: true });
  await writeFile(path.join(work, 'resim.png'), Buffer.from([137, 80, 78, 71]));
  await writeFile(path.join(dir, 'disari.png'), Buffer.from([137, 80, 78, 71]));
  const chats = {
    beyin: { id: 'beyin', name: 'Beyin', agent: 'claude', view: 'gui', cwd: work, conductor: true, activity: 'working', open: true, updatedAt: '2026-11-28T10:00:00Z' },
    usta: { id: 'usta', name: 'Karakter paleti', agent: 'claude', view: 'gui', cwd: work, activity: 'idle', open: false, updatedAt: '2026-11-28T09:00:00Z' },
    eski: { id: 'eski', name: 'Eski iş', agent: 'codex', view: 'gui', cwd: work, archived: true, open: false, updatedAt: '2026-10-01T09:00:00Z' },
    term: { id: 'term', name: 'Terminal', agent: 'claude', view: 'terminal', cwd: work, open: true, updatedAt: '2026-11-27T09:00:00Z' },
  };
  const sent = [], answered = [], resumed = [];
  const pending = { usta: [{ requestId: 'r1', agent: 'claude', questions: asked }] };
  const sessions = {
    list: () => Object.values(chats), get: id => { if (!chats[id]) throw Object.assign(new Error('Chat no longer exists'), { status: 404 }); return chats[id]; },
    resume: async id => { resumed.push(id); chats[id].open = true; return chats[id]; }, read: async () => ({ screen: 'PS> dir' }),
  };
  const gui = {
    waitingQuestions: session => pending[session.id] || [],
    state: async session => ({ working: session.activity === 'working', messages: [
      { id: 'm1', at: '2026-11-28T09:00:00Z', role: 'user', text: 'Paleti göster' },
      { id: 'm2', at: '2026-11-28T09:01:00Z', role: 'assistant', blocks: [{ type: 'text', text: `Hazır.\n${path.join(work, 'resim.png')}` }, { type: 'tool', name: 'Read' }] },
      { id: 'm3', at: '2026-11-28T09:02:00Z', role: 'permission', permission: { requestId: 'r1', toolName: 'AskUserQuestion', status: 'pending', input: { questions: asked } } },
    ] }),
    send: async (session, text) => { sent.push([session.id, text]); },
    answer: async (session, requestId, decision, extra) => { answered.push([session.id, requestId, decision, extra?.answers]); delete pending[session.id]; return { answered: true }; },
  };
  const layout = () => ({ layout: { folders: [{ id: 'f1', place: 'x', title: 'Örnek Oyun' }], homes: { usta: 'f1' } } });
  const bitenler = { list: async () => ({ today: '2026-11-28', unread: 1, entries: [{ id: 'b1', date: '2026-11-28', time: '10:00', title: 'Dernek modeli', result: 'bitti', kind: 'image', path: path.join(work, 'resim.png'), read: false }] }) };
  const port = await freePort();
  const mobile = await new Mobile({ stateDir: dir, sessions, gui, bitenler, layout, projects: async () => [{ path: work, title: 'Proje' }], roots: async () => [work], tailscale: async () => ({ name: 'pc.tail1.ts.net' }), port }).init();
  t.after(() => mobile.close());
  const base = `http://127.0.0.1:${port}`;
  let cookie = '';
  const call = async (pathname, data, headers = {}) => {
    const response = await fetch(base + pathname, data === undefined ? { headers: { cookie, ...headers } } : { method: 'POST', headers: { 'content-type': 'application/json', cookie, ...headers }, body: JSON.stringify(data) });
    const setCookie = response.headers.get('set-cookie');
    if (setCookie) cookie = setCookie.split(';')[0];
    const type = response.headers.get('content-type') || '';
    return { status: response.status, headers: response.headers, body: type.includes('json') ? await response.json() : await response.text() };
  };
  return { dir, work, mobile, call, sent, answered, resumed, chats, forget: () => { cookie = ''; } };
}

test('pure helpers: PIN shape, hosts, Tailscale addresses, chat state, phone messages', () => {
  assert.ok(validPin('123456') && validPin('123456789012'));
  assert.ok(!validPin('12345') && !validPin('12345a') && !validPin(123456) && !validPin('1234567890123'));
  assert.ok(allowedHost('127.0.0.1:47100') && allowedHost('localhost:47100') && allowedHost('masaustu.tail1a2b.ts.net'));
  assert.ok(!allowedHost('evil.example.com') && !allowedHost('ts.net.evil.com') && !allowedHost(''));
  assert.deepEqual(tailscaleAddresses({ eth: [{ family: 'IPv4', address: '192.168.1.4' }], ts: [{ family: 'IPv4', address: '100.101.7.9' }, { family: 'IPv6', address: 'fd7a::1' }] }), ['100.101.7.9']);
  assert.equal(chatBrief({ id: 'a', activity: 'working' }).status, 'working');
  assert.equal(chatBrief({ id: 'a', activity: 'working' }, { waiting: 1 }).status, 'question', 'A question beats working.');
  assert.equal(chatBrief({ id: 'a', activity: 'idle' }).status, 'done');
  const shown = phoneMessages([{ id: '1', role: 'assistant', blocks: [{ type: 'tool', name: 'AskUserQuestion' }] }, { id: '2', role: 'permission', permission: { toolName: 'Bash', status: 'allowed' } }]);
  assert.deepEqual(shown.map(item => item.role), ['note'], 'An answer that only asked shows nothing; a permission is one line.');
  // A Workshop notice and its turn stay in the background (2026-12-06): only Beyin's last words show, none after [sessiz].
  const notices = [{ id: 'n', role: 'user', notice: true, text: '[Atölye bildirimi] Bitti: Mescit (w1111111)' }, { id: 'a', role: 'assistant', blocks: [{ type: 'tool', name: 'mcp__atolye__read_chat' }, { type: 'text', text: 'Mescit hazır.' }] },
    { id: 'o', role: 'user', text: '[Atölye bildirimi] Bitti: Eski (w3333333)' }, { id: 'b', role: 'assistant', blocks: [{ type: 'text', text: '[sessiz]' }] }];
  assert.deepEqual(phoneMessages(notices, { beyin: true }).map(item => [item.role, item.text, item.tools]), [['assistant', 'Mescit hazır.', 0]]);
  assert.deepEqual(phoneMessages(notices, { beyin: true, working: true }).map(item => item.id), ['a'], 'The running turn shows nothing yet.');
  assert.equal(phoneMessages([{ id: 'u', role: 'user', text: 'Aç' }, { id: 'a', role: 'assistant', blocks: [{ type: 'tool', name: 'mcp__atolye__open_chat' }, { type: 'text', text: 'Açtım.' }] }], { beyin: true })[1].tools, 0, 'Workshop tools are not counted in the Beyin chat.');
});

test('the server is off until a PIN is set and it is switched on', async t => {
  const { mobile, call } = await setup(t);
  assert.equal((await mobile.status()).running, false);
  await assert.rejects(call('/'), /fetch failed/, 'Nothing listens while it is off.');
  await assert.rejects(mobile.configure({ enabled: true }), /PIN/);
  await assert.rejects(mobile.configure({ pin: '1234' }), /6/);
  const status = await mobile.configure({ pin: '482913', enabled: true });
  assert.equal(status.running, true); assert.equal(status.hasPin, true);
  assert.equal(status.tailscale.url, 'https://pc.tail1.ts.net');
  assert.match(status.command, /^tailscale serve --bg \d+$/);
  const saved = JSON.parse(await readFile(mobile.file, 'utf8'));
  assert.ok(!JSON.stringify(saved).includes('482913'), 'The PIN itself is never written.');
  assert.equal((await mobile.configure({ enabled: false })).running, false);
});

test('sign-in: the page is open, the data needs the PIN, five wrong PINs lock it', async t => {
  const { mobile, call, forget } = await setup(t);
  await mobile.configure({ pin: '482913', enabled: true });
  const page = await call('/');
  assert.equal(page.status, 200); assert.match(page.body, /<title>Tevhid AI Atölye<\/title>/);
  assert.match(page.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  assert.equal((await call('/app.js')).status, 200);
  assert.equal((await call('/../mobile.mjs')).status, 404);
  assert.equal((await call('/api/home')).status, 401);
  assert.equal(await withHost(mobile.state.port, 'evil.example.com'), 403, 'A foreign host is refused (DNS rebinding).');
  assert.equal(await withHost(mobile.state.port, 'pc.tail1.ts.net'), 401, 'The Tailscale name is let in, to the PIN.');
  assert.equal((await call('/api/login', { pin: '482913' }, { origin: 'https://evil.example.com' })).status, 403, 'A foreign page cannot post.');
  for (let i = 0; i < 4; i++) assert.equal((await call('/api/login', { pin: '000000' })).status, 401);
  const right = await call('/api/login', { pin: '482913' });
  assert.equal(right.status, 200, 'Four mistakes do not lock.');
  assert.match(right.headers.get('set-cookie'), /HttpOnly; SameSite=Strict/);
  assert.equal((await call('/api/me')).status, 200);
  await call('/api/logout', {});
  assert.equal((await call('/api/me')).status, 401, 'Signing out ends the phone\'s cookie.');
  forget();
  for (let i = 0; i < 5; i++) await call('/api/login', { pin: '000000' });
  assert.equal((await call('/api/login', { pin: '482913' })).status, 429, 'Five wrong PINs lock even the right one.');
});

test('a new PIN or "sign out all phones" ends every phone\'s sign-in', async t => {
  const { mobile, call } = await setup(t);
  await mobile.configure({ pin: '482913', enabled: true });
  await call('/api/login', { pin: '482913' });
  assert.equal((await mobile.status()).devices, 1);
  await mobile.configure({ signOut: true });
  assert.equal((await call('/api/me')).status, 401);
  await call('/api/login', { pin: '482913' });
  await mobile.configure({ pin: '777777' });
  assert.equal((await call('/api/me')).status, 401);
});

test('home lists every chat with Beyin, the working ones and the waiting questions', async t => {
  const { mobile, call } = await setup(t);
  await mobile.configure({ pin: '482913', enabled: true });
  await call('/api/login', { pin: '482913' });
  const { body } = await call('/api/home');
  assert.equal(body.beyin.id, 'beyin');
  assert.deepEqual(body.working.map(item => item.id), ['beyin']);
  assert.deepEqual(body.chats.map(item => item.id), ['beyin', 'usta', 'term', 'eski'], 'Newest first, archived included.');
  const usta = body.chats.find(item => item.id === 'usta');
  assert.equal(usta.status, 'question'); assert.equal(usta.group, 'Örnek Oyun', 'The user\'s chat group names the group.');
  assert.equal(body.chats.find(item => item.id === 'beyin').group, 'Proje', 'Else its project.');
  assert.equal(body.chats.find(item => item.id === 'eski').archived, true);
  assert.equal(body.chats.find(item => item.id === 'term').canWrite, false);
  assert.deepEqual(body.questions.map(item => [item.chatId, item.requestId]), [['usta', 'r1']]);
  assert.equal(body.bitenler.unread, 1);
});

test('a chat reads, writes (opening a closed chat first) and answers its question', async t => {
  const { mobile, call, sent, answered, resumed } = await setup(t);
  await mobile.configure({ pin: '482913', enabled: true });
  await call('/api/login', { pin: '482913' });
  const { body } = await call('/api/chats/usta');
  assert.deepEqual(body.messages.map(item => item.role), ['user', 'assistant', 'question']);
  assert.equal(body.messages[1].tools, 1);
  assert.equal(body.questions[0].requestId, 'r1');
  assert.equal((await call('/api/chats/yok')).status, 404);
  assert.equal((await call('/api/chats/usta/send', { text: '  ' })).status, 400);
  assert.equal((await call('/api/chats/usta/send', { text: 'Devam et' })).status, 200);
  assert.deepEqual(resumed, ['usta']); assert.deepEqual(sent, [['usta', 'Devam et']]);
  assert.equal((await call('/api/chats/term/send', { text: 'dir' })).status, 400, 'A terminal chat is read only on the phone.');
  assert.match((await call('/api/chats/term')).body.screen, /PS> dir/);
  assert.equal((await call('/api/chats/usta/answer', { requestId: 'r1', answers: { 'Hangi renk?': ['Ten'] } })).status, 200);
  assert.deepEqual(answered, [['usta', 'r1', 'answer', { 'Hangi renk?': ['Ten'] }]]);
  assert.equal((await call('/api/chats/usta/answer', { requestId: 'r1', skip: true })).status, 409, 'An answered question no longer waits.');
});

test('pictures open only inside the Workshop and the chat\'s folders', async t => {
  const { dir, work, mobile, call } = await setup(t);
  await mobile.configure({ pin: '482913', enabled: true });
  assert.equal((await call(`/api/image?path=${encodeURIComponent(path.join(work, 'resim.png'))}`)).status, 401);
  await call('/api/login', { pin: '482913' });
  const inside = await call(`/api/image?path=${encodeURIComponent(path.join(work, 'resim.png'))}&chat=usta`);
  assert.equal(inside.status, 200); assert.equal(inside.headers.get('content-type'), 'image/png');
  assert.equal((await call(`/api/image?path=${encodeURIComponent(path.join(dir, 'disari.png'))}`)).status, 403);
  assert.equal((await call(`/api/image?path=${encodeURIComponent(path.join(work, '..', 'disari.png'))}`)).status, 403);
  assert.equal((await call(`/api/image?path=${encodeURIComponent(path.join(dir, 'mobile.json'))}`)).status, 404, 'Only pictures.');
});

test('a picture asked with a width comes as a small copy, made once; an unchanged one answers 304', async t => {
  const { work, mobile, call } = await setup(t);
  const big = path.join(work, 'buyuk.png');
  await writeFile(big, Buffer.alloc(400 * 1024, 7));
  let made = 0;
  mobile.thumbs.make = async (source, target, width) => { made++; await writeFile(target, Buffer.from(`kucuk-${width}`)); return 'jpeg'; };
  await mobile.configure({ pin: '482913', enabled: true });
  await call('/api/login', { pin: '482913' });
  const url = `/api/image?path=${encodeURIComponent(big)}&chat=usta`;
  const small = await call(`${url}&w=900`);
  assert.equal(small.status, 200); assert.equal(small.headers.get('content-type'), 'image/jpeg');
  assert.equal(small.body, 'kucuk-960', 'The width rounds up to an allowed size.');
  await call(`${url}&w=960`);
  assert.equal(made, 1, 'The copy is kept and made once.');
  const again = await call(`${url}&w=960`, undefined, { 'if-none-match': small.headers.get('etag') });
  assert.equal(again.status, 304, 'The phone keeps what it already has.');
  const original = await call(url);
  assert.equal(original.headers.get('content-type'), 'image/png'); assert.equal(Number(original.headers.get('content-length')), 400 * 1024, 'Without a width: the original ("Tam boy").');
  assert.equal((await call(`${url.replace('buyuk', 'resim')}&w=480`)).headers.get('content-type'), 'image/png', 'A small picture goes as it is.');
});

test('thumbWidth keeps the cache to three sizes', async () => {
  const { thumbWidth } = await import('../mobile-thumbs.mjs');
  assert.deepEqual([0, 100, 480, 481, 1200, 5000].map(thumbWidth), [0, 480, 480, 960, 1600, 1600]);
});
