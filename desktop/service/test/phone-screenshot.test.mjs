// Telefon Ekranı (2026-11-25): the composer's phone button, the #/telefon screen and the shortcut call adb to take
// the phone's screen and save it where dropped images go. adb is a fake script here; no phone is needed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocket } from 'ws';
import { Attachments } from '../attachments.mjs';
import { createPhoneScreenshot, parseDevices, parseHotkey } from '../phone-screenshot.mjs';
import { createService } from '../server.mjs';

const here = path.dirname(fileURLToPath(import.meta.url)), root = path.resolve(here, '../../..');
const fakeAdb = { file: process.execPath, prefix: [path.join(here, 'fake-adb.mjs')] };
async function repoDir() {
  await mkdir(path.join(root, '.cache'), { recursive: true });
  const repo = await mkdtemp(path.join(root, '.cache', 'phone-screenshot-'));
  await mkdir(path.join(repo, 'inbox'), { recursive: true });
  return repo;
}
function withEnv(values, run) {
  const saved = Object.fromEntries(Object.keys(values).map(key => [key, process.env[key]]));
  Object.assign(process.env, values);
  return run().finally(() => { for (const [key, value] of Object.entries(saved)) if (value === undefined) delete process.env[key]; else process.env[key] = value; });
}

test('parses adb devices -l, skipping daemon lines', () => {
  assert.deepEqual(parseDevices('* daemon started successfully\nList of devices attached\r\nR58M1 device usb:1 model:SM_A505F\r\nemulator-5554\toffline\r\n'),
    [{ serial: 'R58M1', state: 'device', model: 'SM A505F', emulator: false }, { serial: 'emulator-5554', state: 'offline', model: 'emulator-5554', emulator: true }]);
});

test('takes the phone screenshot into today\'s attachments, a real phone before an emulator', async () => {
  const repo = await repoDir(), log = path.join(repo, 'adb.log');
  const { take } = createPhoneScreenshot({ attachments: new Attachments(repo), adb: fakeAdb });
  await withEnv({ FAKE_ADB_DEVICES: 'emulator-5554 device Pixel_7|R58M1 device SM_A505F', FAKE_ADB_SHOT: 'png', FAKE_ADB_LOG: log }, async () => {
    const saved = await take();
    assert.equal(saved.device, 'SM A505F');
    assert.match(saved.name, /^Telefon-\d{6}-[0-9a-f]{8}\.png$/);
    assert.equal(path.dirname(saved.path), path.join(repo, 'inbox', 'attachments', new Date().toISOString().slice(0, 10)));
    assert.equal((await readFile(saved.path)).subarray(1, 4).toString(), 'PNG');
    const calls = (await readFile(log, 'utf8')).trim().split('\n').map(line => JSON.parse(line));
    assert.deepEqual(calls.at(-1), ['-s', 'R58M1', 'exec-out', 'screencap', '-p']);
  });
});

test('several phones ask which one; a named one is used', async () => {
  const repo = await repoDir();
  const { take } = createPhoneScreenshot({ attachments: new Attachments(repo), adb: fakeAdb });
  await withEnv({ FAKE_ADB_DEVICES: 'AAA device Galaxy|BBB device Redmi', FAKE_ADB_SHOT: 'png', FAKE_ADB_LOG: '' }, async () => {
    assert.deepEqual(await take(), { choose: [{ serial: 'AAA', model: 'Galaxy' }, { serial: 'BBB', model: 'Redmi' }] });
    assert.equal((await take({ first: true })).device, 'Galaxy', 'the shortcut takes the first phone');
    assert.equal((await take({ serial: 'BBB' })).device, 'Redmi');
    await assert.rejects(take({ serial: 'CCC' }), /artık bağlı değil/);
  });
});

test('short Turkish warnings: no phone, unauthorized, failed capture, no adb', async () => {
  const repo = await repoDir();
  const { take } = createPhoneScreenshot({ attachments: new Attachments(repo), adb: fakeAdb });
  await withEnv({ FAKE_ADB_DEVICES: '', FAKE_ADB_SHOT: 'png', FAKE_ADB_LOG: '' }, async () => {
    await assert.rejects(take(), error => error.status === 404 && /Telefon bulunamadı/.test(error.message));
  });
  await withEnv({ FAKE_ADB_DEVICES: 'R58M1 unauthorized', FAKE_ADB_LOG: '' }, async () => {
    await assert.rejects(take(), /USB hata ayıklamaya izin ver/);
  });
  for (const shot of ['fail', 'empty']) await withEnv({ FAKE_ADB_DEVICES: 'R58M1 device X', FAKE_ADB_SHOT: shot, FAKE_ADB_LOG: '' }, async () => {
    await assert.rejects(take(), /Ekran görüntüsü alınamadı/);
  });
  const missing = createPhoneScreenshot({ attachments: new Attachments(repo), adb: { file: path.join(repo, 'yok', 'adb-yok.exe'), prefix: [] } });
  await assert.rejects(missing.take(), error => error.status === 404 && /adb bulunamadı/.test(error.message));
  assert.deepEqual(await missing.status(), { adb: false, devices: [], error: 'adb bulunamadı. Android SDK platform-tools kurulu olmalı.' });
});

test('shortcut combinations: Ctrl or Alt with a letter, digit or F key', () => {
  assert.deepEqual(parseHotkey('Ctrl+Alt+P'), { label: 'Ctrl+Alt+P', modifiers: 3, key: 80 });
  assert.deepEqual(parseHotkey('shift+ctrl+f9'), { label: 'Ctrl+Shift+F9', modifiers: 6, key: 0x78 });
  assert.equal(parseHotkey('Alt+7').key, 55);
  for (const bad of ['P', 'Shift+P', 'Ctrl+Ctrl+P', 'Ctrl+Alt+Enter', 'Ctrl+F25', '', 'Hyper+P']) assert.equal(parseHotkey(bad), null, bad);
});

class FakeKeys extends EventEmitter {
  constructor() { super(); this.state = { hotkey: true, clipboard: true, phone: true }; this.phone = []; }
  start() {}
  stop() {}
  hotkey() {}
  phoneHotkey(spec) { this.phone.push(spec); }
}

test('service: phone status, the screenshot endpoint, the shortcut setting and the shortcut into the last chat', async () => {
  const repo = await repoDir();
  await mkdir(path.join(repo, 'workspace'), { recursive: true });
  await writeFile(path.join(repo, 'workspace', 'workspace.json'), '{"entities":[]}');
  const keys = new FakeKeys();
  const service = await createService({ repo, uiDir: path.join(repo, 'ui'), stateDir: path.join(repo, 'state'), mcpOptions: { home: path.join(repo, 'home'), env: {} }, phoneAdb: fakeAdb, screenKeys: keys,
    guiBinary: () => ({ file: process.execPath, args: [path.join(here, 'fake-claude.mjs')] }) });
  const call = async (route, data) => {
    const response = await fetch(`${service.origin}/api${route}`, { method: data ? 'POST' : 'GET', headers: { Authorization: `Bearer ${service.token}`, 'Content-Type': 'application/json' }, body: data ? JSON.stringify(data) : undefined });
    const value = await response.json();
    if (!response.ok) throw Object.assign(new Error(value.error), { status: response.status });
    return value;
  };
  const events = [];
  const ws = new WebSocket(service.origin.replace('http:', 'ws:') + '/events', { origin: service.origin });
  const opened = new Promise((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject); });
  const until = async check => { const end = Date.now() + 8000; while (!(await check())) { if (Date.now() > end) throw new Error('Timed out'); await new Promise(resolve => setTimeout(resolve, 25)); } };
  try {
    assert.deepEqual(keys.phone.at(-1), { label: 'Ctrl+Alt+P', modifiers: 3, key: 80 }, 'Ctrl+Alt+P is taken on start');
    await withEnv({ FAKE_ADB_DEVICES: 'R58M1 device SM_A505F', FAKE_ADB_SHOT: 'png', FAKE_ADB_LOG: '' }, async () => {
      const status = await call('/phone');
      assert.deepEqual(status.devices, [{ serial: 'R58M1', state: 'device', model: 'SM A505F', emulator: false }]);
      assert.equal(status.hotkey.keys, 'Ctrl+Alt+P');
      assert.equal(status.hotkey.registered, true);
      const saved = await call('/phone-screenshot', {});
      assert.match(saved.name, /^Telefon-.*\.png$/);
      assert.equal(saved.device, 'SM A505F');
      // The Screenshots screen lists it as a phone picture.
      await until(async () => (await call('/screenshots')).items.some(item => item.path === saved.path));
      assert.equal((await call('/screenshots')).items.find(item => item.path === saved.path).kind, 'phone');

      // The shortcut can be changed or turned off; a bad one leaves the setting as it was.
      await call('/settings', { phoneHotkey: 'alt+shift+9' });
      assert.equal((await call('/phone')).hotkey.keys, 'Alt+Shift+9');
      assert.deepEqual(keys.phone.at(-1), { label: 'Alt+Shift+9', modifiers: 5, key: 57 });
      await assert.rejects(call('/settings', { phoneHotkey: 'Shift+P' }), /Ctrl ya da Alt/);
      assert.equal((await call('/phone')).hotkey.keys, 'Alt+Shift+9');
      await call('/settings', { phoneHotkey: '' });
      assert.equal((await call('/phone')).hotkey.keys, '');
      assert.equal(keys.phone.at(-1), null);

      // The shortcut: the picture goes into the message box of the chat last written in.
      await opened;
      ws.on('message', raw => events.push(JSON.parse(raw.toString())));
      ws.send(JSON.stringify({ type: 'auth', token: service.token, clientId: 'test', surface: 'workspace' }));
      await until(() => events.some(event => event.type === 'connected'));
      const chat = await call('/sessions', { agent: 'claude', view: 'gui', cwd: repo });
      ws.send(JSON.stringify({ type: 'chat-focus', id: chat.id }));
      await until(async () => (await call('/screen-keys')).lastChatId === chat.id);
      keys.emit('phone-hotkey');
      await until(() => events.some(event => event.type === 'phone-shot'));
      const shot = events.find(event => event.type === 'phone-shot');
      assert.equal(shot.chatId, chat.id);
      assert.ok(events.some(event => event.type === 'gui-attach' && event.id === chat.id));
      assert.deepEqual((await call(`/sessions/${chat.id}/attachments`, {})).paths, [shot.path]);
    });
    // No phone: the shortcut says so in Turkish.
    await withEnv({ FAKE_ADB_DEVICES: '', FAKE_ADB_LOG: '' }, async () => {
      keys.emit('phone-hotkey');
      await until(() => events.some(event => event.type === 'service-error' && /Telefon bulunamadı/.test(event.error)));
    });
  } finally { ws.close(); await service.close(); }
});
