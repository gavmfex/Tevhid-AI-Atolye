import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocket } from 'ws';
import { createService } from '../server.mjs';

// Screenshots go where the user works: the message box last used (Ctrl+Alt+S from any program), a visual
// chat's composer takes the files waiting for it once, and a copied image can be saved like a screenshot.
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../..');
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a4b40000000049454e44ae426082', 'hex');

class FakeKeys extends EventEmitter {
  constructor() { super(); this.state = { hotkey: true, clipboard: true }; this.hotkeys = []; this.started = null; }
  start(options) { this.started = options; }
  stop() {}
  hotkey(on) { this.hotkeys.push(on); }
  async saveClipboard(file) { await writeFile(file, PNG); return file; }
}

test('screenshots reach the last used chat, wait for its composer and come from the clipboard', async () => {
  await mkdir(path.join(root, '.cache'), { recursive: true });
  const base = await mkdtemp(path.join(root, '.cache', 'snap-'));
  const repo = path.join(base, 'repo'), home = path.join(base, 'home');
  await mkdir(path.join(repo, 'workspace'), { recursive: true }); await mkdir(path.join(repo, 'ui'), { recursive: true });
  await writeFile(path.join(repo, 'ui', 'index.html'), '<html></html>');
  await writeFile(path.join(repo, 'workspace', 'workspace.json'), '{"entities":[]}');
  const keys = new FakeKeys();
  let shots = 0;
  const service = await createService({
    repo, uiDir: path.join(repo, 'ui'), stateDir: path.join(base, 'state'), mcpOptions: { home, env: { CODEX_HOME: path.join(home, '.codex') } },
    guiBinary: () => ({ file: process.execPath, args: [path.join(here, 'fake-claude.mjs')] }), screenKeys: keys,
    regionCapture: async () => { const file = path.join(repo, `shot-${++shots}.png`); await writeFile(file, PNG); return { path: file, name: path.basename(file) }; },
  });
  const call = async (route, data) => {
    const response = await fetch(service.origin + '/api' + route, { method: data ? 'POST' : 'GET', headers: { Authorization: `Bearer ${service.token}`, 'Content-Type': 'application/json' }, body: data ? JSON.stringify(data) : undefined });
    const value = await response.json();
    if (!response.ok) throw new Error(value.error);
    return value;
  };
  const events = [];
  const ws = new WebSocket(service.origin.replace('http:', 'ws:') + '/events', { origin: service.origin });
  const until = async check => { const end = Date.now() + 8000; while (!(await check())) { if (Date.now() > end) throw new Error('Timed out'); await new Promise(resolve => setTimeout(resolve, 25)); } };
  try {
    assert.deepEqual(keys.started, { hotkey: true }, 'the helper starts with the shortcut on');
    await new Promise((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject); });
    ws.on('message', raw => events.push(JSON.parse(raw.toString())));
    ws.send(JSON.stringify({ type: 'auth', token: service.token, clientId: 'test', surface: 'workspace' }));
    await until(() => events.some(event => event.type === 'connected'));

    const chat = await call('/sessions', { agent: 'claude', view: 'gui', cwd: repo });
    const file = path.join(repo, 'note.png'); await writeFile(file, PNG);
    await call(`/sessions/${chat.id}/attach`, { paths: [file] });
    assert.ok(events.some(event => event.type === 'gui-attach' && event.id === chat.id));
    assert.deepEqual((await call(`/sessions/${chat.id}/attachments`, {})).paths, [file], 'the composer takes the waiting file');
    assert.deepEqual((await call(`/sessions/${chat.id}/attachments`, {})).paths, [], 'only once');

    // Without a chat to drop it in, the window holding the chats asks where it goes.
    keys.emit('hotkey');
    await until(() => events.some(event => event.type === 'snap-pick'));
    assert.equal(events.find(event => event.type === 'snap-pick').surface, 'workspace');

    // Even after the user typed in a chat, Ctrl+Alt+S asks, so the request can be written with the image.
    ws.send(JSON.stringify({ type: 'chat-focus', id: chat.id }));
    await until(async () => (await call('/screen-keys')).lastChatId === chat.id);
    keys.emit('hotkey');
    await until(() => events.filter(event => event.type === 'snap-pick').length === 2);
    assert.deepEqual((await call(`/sessions/${chat.id}/attachments`, {})).paths, []);

    // Without sending, the image and the request wait in the message box.
    const shot = path.join(repo, 'shot-2.png');
    assert.equal((await call(`/sessions/${chat.id}/snap`, { paths: [shot], text: 'Bunu düzelt', submit: false })).submitted, false);
    const waiting = await call(`/sessions/${chat.id}/attachments`, {});
    assert.deepEqual(waiting.paths, [shot]);
    assert.equal(waiting.text, 'Bunu düzelt', 'the request waits with the file, also while the message box is not on screen');
    assert.equal((await call(`/sessions/${chat.id}/attachments`, {})).text, '', 'and is handed over once');
    // Sent at once: one message with the request and the image path, in a new chat that is not shown.
    const selected = (await call('/bootstrap')).selectedId;
    const other = await call('/sessions', { agent: 'claude', view: 'gui', cwd: repo, focus: false });
    assert.equal((await call('/bootstrap')).selectedId, selected, 'the user stays where they were');
    assert.equal((await call(`/sessions/${other.id}/snap`, { paths: [shot], text: 'Bunu düzelt', submit: true })).submitted, true);
    await until(async () => (await call(`/gui/${other.id}`)).messages.some(message => message.role === 'user' && JSON.stringify(message).includes('shot-2.png') && JSON.stringify(message).includes('Bunu düzelt')));
    // Without a request the image goes alone, in a new chat too.
    const alone = await call('/sessions', { agent: 'claude', view: 'gui', cwd: repo, focus: false });
    assert.equal((await call(`/sessions/${alone.id}/snap`, { paths: [shot], text: '', submit: true })).submitted, true);
    await until(async () => (await call(`/gui/${alone.id}`)).messages.some(message => message.role === 'user' && message.text.includes('shot-2.png')));

    // A copied image is announced once per clipboard change and saved into inbox on request.
    keys.emit('clipboard', { seq: 7 }); keys.emit('clipboard', { seq: 7 });
    await until(() => events.some(event => event.type === 'clipboard-image'));
    await new Promise(resolve => setTimeout(resolve, 100));
    assert.equal(events.filter(event => event.type === 'clipboard-image').length, 1);
    assert.equal((await call('/screen-keys')).clipboardImage.seq, 7);
    const saved = await call('/clipboard-image', {});
    assert.match(saved.path, /inbox[\\/]attachments[\\/].*Pano-.*\.png$/);

    // Turning the shortcut off hands Ctrl+Alt+S back to other programs.
    await call('/settings', { snapHotkey: false });
    assert.deepEqual(keys.hotkeys, [false]);
  } finally { ws.close(); await service.close(); }
});
