import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, appendFile, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocket } from 'ws';
import { Sessions } from '../sessions.mjs';
import { createService } from '../server.mjs';
import { nativeActivity, tailNativeFile } from '../native-events.mjs';
import { sleep } from '../util.mjs';
import { answerToast, attentionToast, chatLink, linkRoute, linkTarget, plainLine, routeLink, summaryToast, Toasts, toastXml } from '../toast.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const answer = id => ({ kind: 'turn-completed', id, text: 'The agent finished its turn.', preview: 'Ready to review.' });
async function fixture() {
  await mkdir(path.join(root, '.cache'), { recursive: true });
  const repo = await mkdtemp(path.join(root, '.cache', 'activity-test-'));
  const sessions = await new Sessions(repo, path.join(repo, '.atolye-durum')).init();
  const item = sessions.make({ id: 'chat-a', name: 'Activity Review', agent: 'codex', open: false, status: 'running', createdAt: new Date().toISOString(), cols: 80, rows: 25 });
  sessions.items.set(item.id, item);
  return { repo, sessions, item };
}
async function until(check, timeout = 3500) {
  const end = Date.now() + timeout;
  while (!(await check())) { if (Date.now() > end) throw new Error('Timed out'); await sleep(30); }
}

test('native activity separates accepted tasks, tool work, final answers and interruptions', () => {
  assert.equal(nativeActivity({ type: 'event_msg', payload: { type: 'task_started' } }, 'codex').kind, 'turn-started');
  assert.equal(nativeActivity({ type: 'event_msg', payload: { type: 'token_count' } }, 'codex'), null);
  assert.equal(nativeActivity({ type: 'event_msg', payload: { type: 'turn_aborted' } }, 'codex').kind, 'turn-interrupted');
  assert.equal(nativeActivity({ type: 'user', message: { content: 'Please review this.' } }, 'claude').kind, 'turn-started');
  assert.equal(nativeActivity({ type: 'user', isMeta: true, message: { content: 'Context loaded.' } }, 'claude'), null);
  assert.equal(nativeActivity({ type: 'assistant', isSidechain: true, message: { stop_reason: 'tool_use' } }, 'claude'), null);
  assert.equal(nativeActivity({ type: 'assistant', message: { stop_reason: 'tool_use' } }, 'claude').kind, 'turn-started');
  assert.equal(nativeActivity({ type: 'user', message: { content: [{ type: 'tool_result', content: 'Command finished.' }] } }, 'claude').kind, 'turn-started');
  assert.equal(nativeActivity({ type: 'assistant', message: { stop_reason: 'end_turn', content: [{ type: 'thinking', thinking: 'Internal reasoning.' }] } }, 'claude'), null);
  assert.equal(nativeActivity({ type: 'assistant', message: { id: 'msg-1', stop_reason: 'end_turn', content: [{ type: 'text', text: 'Done.' }] } }, 'claude').id, 'msg-1');
  assert.equal(nativeActivity({ type: 'user', message: { content: '[Request interrupted by user]' } }, 'claude').kind, 'turn-interrupted');
  assert.equal(nativeActivity({ type: 'user', message: { content: [{ type: 'text', text: '[Request interrupted by user for tool use]' }] } }, 'claude').kind, 'turn-interrupted');
  assert.equal(nativeActivity({ type: 'assistant', message: { stop_reason: 'end_turn' } }, 'kimi'), null);
});

test('terminal questions keep the turn waiting until the matching answer', async () => {
  const { repo, sessions } = await fixture();
  const codex = (type, call_id, name) => ({ type: 'response_item', payload: { type, call_id, name } });
  const claude = (type, item) => ({ type, message: { content: [item] } });
  const cases = [
    ['codex', codex('function_call', 'question', 'request_user_input'), codex('function_call_output', 'other'), codex('function_call_output', 'question')],
    ['claude', claude('assistant', { type: 'tool_use', id: 'question', name: 'AskUserQuestion' }), claude('user', { type: 'tool_result', tool_use_id: 'other' }), claude('user', { type: 'tool_result', tool_use_id: 'question' })],
  ];
  try {
    for (const [agent, question, other, answer] of cases) {
      const file = path.join(repo, agent + '.jsonl');
      const events = [];
      await writeFile(file, [question, other].map(item => JSON.stringify(item)).join('\n') + '\n');
      const stop = tailNativeFile(file, agent, event => { if (event.kind !== 'helper') events.push(event.kind); });
      try {
        await until(() => events.includes('attention'), 10000);
        await appendFile(file, JSON.stringify(answer) + '\n');
        await until(() => events.includes('turn-started'), 10000);
        assert.deepEqual(events, ['attention', 'turn-started']);
      } finally { stop(); }
    }
  } finally { await sessions.close(); }
});

test('unread answers survive new work and restart; stale acknowledgements and duplicate completions are ignored', async () => {
  const { repo, sessions, item } = await fixture();
  let restored;
  try {
    assert.equal(item.activity, 'idle'); // A live process is not a working agent.
    sessions.nativeEvent(item, { kind: 'turn-started' });
    assert.equal(item.activity, 'working'); assert.equal(item.unread, false);
    sessions.nativeEvent(item, answer('turn-1'));
    assert.equal(item.activity, 'idle'); assert.equal(item.unread, true);
    const version = item.completionVersion;
    sessions.nativeEvent(item, answer('turn-1'));
    assert.equal(item.completionVersion, version);
    sessions.nativeEvent(item, { kind: 'turn-started' });
    assert.equal(item.unread, true);
    sessions.nativeEvent(item, answer('turn-2'));
    sessions.seen(item.id, version);
    assert.equal(item.unread, true);
    sessions.nativeEvent(item, { kind: 'turn-started' });
    await sessions.close();
    restored = await new Sessions(repo, path.join(repo, '.atolye-durum')).init();
    const saved = restored.get(item.id);
    assert.equal(saved.unread, true); assert.equal(saved.activity, 'idle'); assert.equal(saved.status, 'stopped');
    restored.seen(item.id, saved.completionVersion);
    assert.equal(saved.unread, false);
    restored.nativeEvent(saved, answer('turn-2'));
    assert.equal(saved.unread, false);
    restored.nativeEvent(saved, { kind: 'turn-started' });
    restored.nativeEvent(saved, { kind: 'turn-interrupted' });
    assert.equal(saved.activity, 'idle'); assert.equal(saved.unread, false);
  } finally { await restored?.close(); await sessions.close(); }
});

test('tailing reacts to new native records without replaying history or completing from silence', async () => {
  const { repo, sessions } = await fixture();
  const file = path.join(repo, 'native.jsonl');
  const old = JSON.stringify({ type: 'event_msg', payload: { type: 'task_complete', turn_id: 'old' } }) + '\n';
  await writeFile(file, old);
  const events = [];
  const stop = tailNativeFile(file, 'codex', event => events.push(event), Buffer.byteLength(old));
  try {
    await appendFile(file, JSON.stringify({ type: 'event_msg', payload: { type: 'task_started' } }) + '\n');
    await until(() => events.length === 1);
    await sleep(900); assert.deepEqual(events.map(x => x.kind), ['turn-started']);
    const next = Buffer.from(JSON.stringify({ type: 'event_msg', payload: { type: 'task_complete', turn_id: 'new', last_agent_message: 'Ready 🐽' } }) + '\n');
    const split = next.indexOf(Buffer.from('🐽')) + 2;
    await appendFile(file, next.subarray(0, split));
    await sleep(550); assert.equal(events.length, 1);
    await appendFile(file, next.subarray(split));
    await until(() => events.length === 2);
    assert.equal(events[1].id, 'new'); assert.equal(events[1].preview, 'Ready 🐽');
  } finally { stop(); await sessions.close(); }
});

test('New chat with a native ID and History resume capture the transcript boundary before launch', async () => {
  const { repo, sessions } = await fixture();
  const original = process.env.CODEX_HOME;
  process.env.CODEX_HOME = path.join(repo, 'codex-home');
  const nativeId = '00000000-0000-0000-0000-000000000123';
  const folder = path.join(process.env.CODEX_HOME, 'sessions', '2026', '09', '12');
  await mkdir(folder, { recursive: true });
  const file = path.join(folder, `rollout-${nativeId}.jsonl`);
  const old = JSON.stringify({ type: 'session_meta', payload: { id: nativeId } }) + '\n';
  await writeFile(file, old);
  const boundaries = [];
  // Check the real create/resume paths without running or prompting another agent.
  sessions.launch = (session, resumeId, boundary) => { assert.equal(resumeId, nativeId); boundaries.push(boundary); };
  try {
    const created = await sessions.create({ agent: 'codex', name: 'Imported Review', cwd: repo, resumeId: nativeId });
    assert.deepEqual(boundaries[0], { file, offset: Buffer.byteLength(old) });
    const extra = JSON.stringify({ type: 'event_msg', payload: { type: 'task_complete', turn_id: 'old' } }) + '\n';
    await appendFile(file, extra);
    await sessions.resume(created.id);
    assert.deepEqual(boundaries[1], { file, offset: Buffer.byteLength(old + extra) });
  } finally { if (original === undefined) delete process.env.CODEX_HOME; else process.env.CODEX_HOME = original; await sessions.close(); }
});

test('only the subscribed Chats view can acknowledge the exact answer; navigation and Workspace cannot', async () => {
  const { repo, sessions } = await fixture();
  await sessions.close();
  await mkdir(path.join(repo, 'workspace'));
  await mkdir(path.join(repo, 'ui'));
  await writeFile(path.join(repo, 'workspace', 'workspace.json'), '{"entities":[]}');
  await writeFile(path.join(repo, 'ui', 'index.html'), '<html>Activity test</html>');
  const service = await createService({ repo, uiDir: path.join(repo, 'ui') });
  const sockets = [];
  async function connect(surface) {
    const ws = new WebSocket(service.origin.replace('http:', 'ws:') + '/events', { origin: service.origin });
    const messages = [];
    sockets.push(ws); ws.on('message', raw => messages.push(JSON.parse(raw)));
    await new Promise((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject); });
    ws.send(JSON.stringify({ type: 'auth', token: service.token, surface }));
    await until(() => messages.some(x => x.type === 'connected'));
    return { ws, messages };
  }
  async function send(ws, message, messages) {
    const before = messages.filter(x => x.type === 'pong').length;
    ws.send(JSON.stringify(message)); ws.send(JSON.stringify({ type: 'ping' }));
    await until(() => messages.filter(x => x.type === 'pong').length > before);
  }
  try {
    const item = service.sessions.get('chat-a');
    service.sessions.nativeEvent(item, answer('new'));
    await fetch(service.origin + '/api/sessions/chat-a/focus', { method: 'POST', headers: { Authorization: `Bearer ${service.token}`, 'Content-Type': 'application/json' }, body: '{}' });
    assert.equal(item.unread, true);
    const workspace = await connect('workspace'), chats = await connect('chats');
    for (const client of [workspace, chats]) {
      await send(client.ws, { type: 'selected', id: item.id }, client.messages);
      assert.equal(item.unread, true);
    }
    const seen = { type: 'seen', id: item.id, completionVersion: item.completionVersion };
    await send(chats.ws, seen, chats.messages); assert.equal(item.unread, true);
    await send(workspace.ws, { type: 'subscribe', id: item.id }, workspace.messages);
    await until(() => workspace.messages.some(x => x.type === 'snapshot'));
    await send(workspace.ws, seen, workspace.messages); assert.equal(item.unread, true);
    await send(chats.ws, { type: 'subscribe', id: item.id }, chats.messages);
    await until(() => chats.messages.some(x => x.type === 'snapshot'));
    await send(chats.ws, { ...seen, completionVersion: seen.completionVersion - 1 }, chats.messages);
    assert.equal(item.unread, true);
    await send(chats.ws, seen, chats.messages); assert.equal(item.unread, false);

    // Visual chats have no terminal to subscribe to: the selected chat in a Chats view is enough.
    item.view = 'gui';
    service.sessions.nativeEvent(item, answer('gui-answer'));
    assert.equal(item.unread, true);
    const reader = await connect('chats');
    const guiSeen = { type: 'seen', id: item.id, completionVersion: item.completionVersion };
    await send(workspace.ws, guiSeen, workspace.messages); assert.equal(item.unread, true, 'The Workspace window without the docked panel still cannot acknowledge.');
    await send(reader.ws, { type: 'selected', id: item.id }, reader.messages);
    await send(reader.ws, guiSeen, reader.messages); assert.equal(item.unread, false);
  } finally { sockets.forEach(ws => ws.terminate()); await service.close(); }
});

test('a chat picked in one window becomes the picked chat in the other windows', async () => {
  const { repo, sessions } = await fixture();
  const other = sessions.make({ id: 'chat-b', name: 'Second', agent: 'codex', open: true, status: 'running', createdAt: new Date().toISOString(), cols: 80, rows: 25 });
  sessions.items.set(other.id, other); await sessions.persist(); await sessions.close();
  await mkdir(path.join(repo, 'workspace'));
  await mkdir(path.join(repo, 'ui'));
  await writeFile(path.join(repo, 'workspace', 'workspace.json'), '{"entities":[]}');
  await writeFile(path.join(repo, 'ui', 'index.html'), '<html>Selection test</html>');
  const service = await createService({ repo, uiDir: path.join(repo, 'ui') });
  const sockets = [];
  async function connect(surface) {
    const ws = new WebSocket(service.origin.replace('http:', 'ws:') + '/events', { origin: service.origin });
    const messages = [];
    sockets.push(ws); ws.on('message', raw => messages.push(JSON.parse(raw)));
    await new Promise((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject); });
    ws.send(JSON.stringify({ type: 'auth', token: service.token, surface }));
    await until(() => messages.some(x => x.type === 'connected'));
    return { ws, messages };
  }
  const pick = async (client, id) => {
    const before = client.messages.filter(x => x.type === 'pong').length;
    client.ws.send(JSON.stringify({ type: 'selected', id })); client.ws.send(JSON.stringify({ type: 'ping' }));
    await until(() => client.messages.filter(x => x.type === 'pong').length > before);
  };
  const picks = client => client.messages.filter(x => x.type === 'selection').map(x => x.selectedId);
  try {
    const workspace = await connect('workspace'), chats = await connect('chats');
    assert.equal(chats.messages.find(x => x.type === 'connected').selectedId, 'chat-b');
    await pick(workspace, 'chat-a');
    await until(() => picks(chats).includes('chat-a'));
    assert.deepEqual(picks(workspace), [], 'the window that picked the chat is not told again');
    await pick(chats, 'chat-b');
    await until(() => picks(workspace).includes('chat-b'));
    await pick(chats, 'chat-b');
    await pick(workspace, 'chat-b');
    assert.deepEqual([picks(workspace), picks(chats)], [['chat-b'], ['chat-a']], 'picking the chat already picked sends nothing');
  } finally { sockets.forEach(ws => ws.terminate()); await service.close(); }
});

test('Windows toasts fire only for answers the user has not seen and respect the setting', async () => {
  await mkdir(path.join(root, '.cache'), { recursive: true });
  const repo = await mkdtemp(path.join(root, '.cache', 'toast-test-'));
  await mkdir(path.join(repo, 'ui')); await writeFile(path.join(repo, 'ui', 'index.html'), '<html>Test</html>');
  const shown = [];
  const service = await createService({ repo, uiDir: path.join(repo, 'ui'), toasts: { show: async message => { shown.push(message); return true; } } });
  try {
    const chat = service.sessions.make({ id: 'toast-chat', name: 'Unity Hataları', agent: 'claude', open: false, status: 'running', createdAt: new Date().toISOString(), cols: 80, rows: 25 });
    service.sessions.items.set(chat.id, chat);
    service.sessions.nativeEvent(chat, answer('seen-turn'));
    service.sessions.seen(chat.id, chat.completionVersion);
    service.sessions.nativeEvent(chat, answer('unseen-turn'));
    await until(() => shown.length === 1);
    await sleep(1700);
    assert.equal(shown.length, 1); assert.match(shown[0].title, /Unity Hataları/); assert.equal(shown[0].body, 'Ready to review.');
    service.sessions.seen(chat.id, chat.completionVersion);
    const response = await fetch(service.origin + '/api/settings', { method: 'POST', headers: { Authorization: `Bearer ${service.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ notifications: false }) });
    assert.equal((await response.json()).notifications, false);
    service.sessions.nativeEvent(chat, answer('muted-turn'));
    await sleep(1700);
    assert.equal(shown.length, 1);
  } finally { await service.close(); }
});

test('a toast says which mockups the answer made and its click opens them (TOA-38)', async () => {
  await mkdir(path.join(root, '.cache'), { recursive: true });
  const repo = await mkdtemp(path.join(root, '.cache', 'toast-mockup-test-'));
  await mkdir(path.join(repo, 'ui')); await writeFile(path.join(repo, 'ui', 'index.html'), '<html>Test</html>');
  const shown = [], native = [];
  const service = await createService({ repo, uiDir: path.join(repo, 'ui'), native: value => native.push(value), toasts: { show: async message => { shown.push(message); return true; } } });
  try {
    const chat = service.sessions.make({ id: 'toast-mockup-chat', name: 'Menü maketi', agent: 'claude', open: false, status: 'running', createdAt: new Date().toISOString(), cols: 80, rows: 25 });
    chat.netId = 'net-test';
    service.sessions.items.set(chat.id, chat);
    service.sessions.nativeEvent(chat, answer('mockup-turn'));
    // The work net's result names the mockups the turn saved; the toast waits for it.
    await until(() => chat.result?.version === chat.completionVersion);
    service.sessions.setResult(chat.id, { at: chat.result.at, mockups: [{ group: 'tevhid cocuk', key: '@ana-menu.html', title: 'Ana menü', groupTitle: 'Örnek Oyun' }] });
    await until(() => shown.length === 1);
    assert.match(shown[0].note, /Ana menü/);
    assert.equal(shown[0].route, '#/maketler/tevhid%20cocuk/%40ana-menu.html');
    // The shell hands the clicked link back; only a Workshop screen opens.
    service.nativeMessage({ type: 'open-link', link: routeLink(shown[0].route) });
    service.nativeMessage({ type: 'open-link', link: 'tevhid-atolye:open?route=https%3A%2F%2Fexample.com' });
    assert.deepEqual(native.filter(item => item.type === 'window'), [{ type: 'window', action: 'show', window: 'workspace' }]);
  } finally { await service.close(); }
});

test('clicking a chat toast opens the chat it came from', async () => {
  await mkdir(path.join(root, '.cache'), { recursive: true });
  const repo = await mkdtemp(path.join(root, '.cache', 'toast-chat-link-test-'));
  await mkdir(path.join(repo, 'ui')); await writeFile(path.join(repo, 'ui', 'index.html'), '<html>Test</html>');
  const shown = [], native = [];
  const service = await createService({ repo, uiDir: path.join(repo, 'ui'), native: value => native.push(value), toasts: { show: async message => { shown.push(message); return true; } } });
  try {
    const chat = service.sessions.make({ id: 'toast-link-chat', name: 'Sahne ışığı', agent: 'claude', open: true, status: 'running', createdAt: new Date().toISOString(), cols: 80, rows: 25 });
    const closed = service.sessions.make({ id: 'toast-closed-chat', name: 'Eski', agent: 'claude', open: false, status: 'stopped', createdAt: new Date().toISOString(), cols: 80, rows: 25 });
    service.sessions.items.set(chat.id, chat); service.sessions.items.set(closed.id, closed);
    service.sessions.nativeEvent(chat, answer('link-turn'));
    await until(() => shown.length === 1);
    assert.equal(shown[0].chat, chat.id);
    assert.equal(shown[0].route, null);
    // A chat closed since the toast, or one that never existed, opens nothing.
    service.nativeMessage({ type: 'open-link', link: chatLink(closed.id) });
    service.nativeMessage({ type: 'open-link', link: chatLink('missing') });
    assert.deepEqual(native.filter(item => item.type === 'window'), []);
    service.nativeMessage({ type: 'open-link', link: chatLink(chat.id) + '/' });
    assert.equal(native.filter(item => item.type === 'window' && item.action === 'show').length, 1);
    const state = await (await fetch(service.origin + '/api/bootstrap', { headers: { Authorization: `Bearer ${service.token}` } })).json();
    assert.equal(state.selectedId, chat.id);
  } finally { await service.close(); }
});

test('the shell registers the toast link scheme before any window has started COM', async () => {
  // Without COM the shortcut could not be read: the scheme stayed unregistered, toasts carried no link
  // and a click only showed the Chats window instead of the chat it came from.
  const source = await readFile(path.join(root, 'src-tauri', 'src', 'window_identity.rs'), 'utf8');
  const body = source.slice(source.indexOf('pub fn register_link_scheme'));
  const com = body.indexOf('CoInitializeEx(None, windows::Win32::System::Com::COINIT_APARTMENTTHREADED)');
  assert.ok(com > 0 && com < body.indexOf('shortcut_target('));
  const main = await readFile(path.join(root, 'src-tauri', 'src', 'main.rs'), 'utf8');
  assert.ok(main.indexOf('register_link_scheme(app.handle())') < main.indexOf('make_windows(&handle'));
});

test('a toast says the state first and one plain sentence, never Markdown or file paths', () => {
  const path1 = 'C:/Users/ExampleUser/Desktop/OyunDenemeleri/Model_Atolyesi/Kitap_v2_On.png';
  const done = answerToast('Mescid', `## ✅ Yapılanlar\nKitabı yeniden modelledim. Ciltle birleştirdim.\n![Yeni kitap](${path1})`);
  assert.equal(done.title, '✅ Bitti · Mescid');
  assert.equal(done.body, 'Kitabı yeniden modelledim.');
  assert.match(done.image, /workshop\.png$/);
  const turn = answerToast('Mescid', `Yeşil sürümü ekliyorum.\n### ✅ Yapılanlar\nEklendi.\n### 👉 Senden beklenen\n[Binaları aç](atolye://proje/varliklar) üzerinden inceleyebilirsin; dosya [burada](<C:/Users/Tevhid Oyun/x.md>).\n${path1}`);
  assert.equal(turn.title, '👉 Sıra sende · Mescid');
  assert.doesNotMatch(turn.body, /[\\/]|\]\(|atolye:/);
  assert.match(turn.body, /^Binaları aç üzerinden inceleyebilirsin/);
  assert.equal(answerToast('Arazi', '✅ **Yapılanlar:** Tek parça kalabilir.\n\n⚠️ **Dikkat:** Renk resmi bulanık.').title, '⚠️ Dikkat · Arazi');
  const question = answerToast('Arazi', '✅ **Yapılanlar:** Bitti.\n\n➡ **Sıradaki adım:** Çim dokusu hazır. Başlayayım mı?');
  assert.equal(question.title, '❓ Soru var · Arazi'); assert.equal(question.body, 'Başlayayım mı?');
  const failed = answerToast('Unity', '### ❌ Olmadı\nSahne açılmadı.');
  assert.equal(failed.title, '❌ Olmadı · Unity'); assert.match(failed.image, /workshop\.png$/);
  assert.equal(answerToast('Kitap', `![Görsel](${path1})`).body, 'Sonucu inceleyebilirsin.');
  assert.equal(plainLine('`Docs/Modeller/Blender/a.blend` **hazır**'), 'hazır');
  assert.ok(answerToast('Uzun', `✅ Yapılanlar\n${'kelime '.repeat(60)}`).body.length <= 110);
  assert.equal(attentionToast('Mescid', { ask: 'approval', tool: 'mcp__claude-in-chrome__computer' }).body, 'claude in chrome aracını kullanmak istiyor.');
  assert.equal(attentionToast('Mescid', { ask: 'approval', tool: 'Bash' }).title, '🔒 İzin istiyor · Mescid');
  assert.equal(attentionToast('Mescid', { ask: 'question', question: 'Hangi renk?' }).body, 'Hangi renk?');
});

test('toasts arriving together become one: a chat keeps its newest, several chats a summary', { timeout: 10000 }, async t => {
  // The production timer is unref'ed so it cannot keep a stopped service alive.
  const keepAlive = setInterval(() => {}, 1000);
  t.after(() => clearInterval(keepAlive));
  const runs = [], toasts = new Toasts({ links: true, mergeMs: 20, run: async text => { runs.push(text); } });
  const a = answerToast('Mescid', 'Hazır.'), b = attentionToast('Arazi', { ask: 'approval', tool: 'Bash' });
  await Promise.all([toasts.show({ ...b, chat: 'mescid' }), toasts.show({ ...a, chat: 'mescid' })]);
  assert.equal(runs.length, 1);
  assert.match(runs[0], /✅ Bitti · Mescid/); assert.doesNotMatch(runs[0], /İzin/);
  assert.match(runs[0], /\$toast\.Tag = 'mescid'/); assert.doesNotMatch(runs[0], /SuppressPopup/);
  // The same news again a moment later changes the notification center without popping up.
  await toasts.show({ ...a, chat: 'mescid' });
  assert.match(runs[1], /SuppressPopup/); assert.match(runs[1], /<audio silent="true"\/>/);
  await Promise.all([toasts.show({ ...a, chat: 'mescid' }), toasts.show({ ...b, chat: 'arazi' }), toasts.show({ ...answerToast('Kitap', 'Tamam.'), chat: 'kitap' })]);
  assert.equal(runs.length, 3);
  assert.match(runs[2], /👉 1 sohbet seni bekliyor · ✅ 2 bitti/);
  assert.match(runs[2], /🔒 Arazi · ✅ Mescid · ✅ Kitap/);
  assert.match(runs[2], /open\?route=%23%2Fsohbetler/); assert.doesNotMatch(runs[2], /\$toast\.Tag/);
  assert.equal(summaryToast([a, { ...a, name: 'Kitap' }]).title, '✅ 2 sohbet bitti');
});

test('a toast that could not be shown is not counted as shown: it pops up again, and news waits while three are on their way', { timeout: 10000 }, async t => {
  // The production timer is unref'ed so it cannot keep a stopped service alive.
  const keepAlive = setInterval(() => {}, 1000);
  t.after(() => clearInterval(keepAlive));
  let fail = true, block = null;
  const runs = [], toasts = new Toasts({ links: true, mergeMs: 10, run: async text => { if (block) await block; runs.push(text); if (fail) throw new Error('gösterilemedi'); } });
  const a = { ...answerToast('Mescid', 'Hazır.'), chat: 'mescid' };
  assert.equal(await toasts.show(a), false);
  fail = false;
  assert.equal(await toasts.show(a), true);
  assert.doesNotMatch(runs[1], /SuppressPopup/, 'The first one never showed, so this one pops up with its sound.');
  // Three on their way: the fourth waits for a free place instead of being dropped.
  let open; block = new Promise(resolve => { open = resolve; });
  const busy = [];
  for (const name of ['b', 'c', 'd']) { busy.push(toasts.show({ ...answerToast(name, 'Tamam.'), chat: name })); await sleep(30); }
  const late = toasts.show({ ...answerToast('Kitap', 'Tamam.'), chat: 'kitap' });
  await sleep(40);
  block = null; open();
  assert.deepEqual(await Promise.all([...busy, late]), [true, true, true, true]);
  assert.match(runs.at(-1), /Kitap/);
});

test('toast links carry only Workshop screens', () => {
  const xml = toastXml({ title: 'Bitti', body: 'Hazır', note: 'Maket: Ana menü', route: '#/maketler/a' });
  assert.match(xml, /activationType="protocol" launch="tevhid-atolye:open\?route=%23%2Fmaketler%2Fa"/);
  assert.match(xml, /<text>Maket: Ana menü<\/text>/);
  assert.doesNotMatch(toastXml({ title: 'Bitti', body: 'Hazır' }), /launch=/);
  assert.equal(linkRoute(routeLink('#/maketler/a') + '/'), '#/maketler/a');
  assert.equal(linkRoute('tevhid-atolye:open?route=javascript%3Aalert(1)'), null);
  assert.equal(linkRoute('https://example.com'), null);
  // A mockup toast opens its mockups; the chat is only where it came from.
  assert.match(toastXml({ title: 'Bitti', body: 'Hazır', route: '#/maketler/a', chat: 'c1' }), /open\?route=/);
  assert.match(toastXml({ title: 'Bitti', body: 'Hazır', chat: 'c1' }), /launch="tevhid-atolye:open\?chat=c1"/);
  assert.deepEqual(linkTarget(chatLink('0b6d-4f')), { chat: '0b6d-4f' });
  assert.equal(linkTarget('tevhid-atolye:open?chat=..%5Cx'), null);
});
