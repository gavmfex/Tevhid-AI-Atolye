import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createService } from '../server.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

test('APKs from included projects are offered and invalid device actions fail clearly without adb', async () => {
  await mkdir(path.join(root, '.cache'), { recursive: true });
  const base = await mkdtemp(path.join(root, '.cache', 'android-tools-test-'));
  const repo = path.join(base, 'repo'), home = path.join(base, 'home');
  await mkdir(path.join(repo, 'workspace'), { recursive: true }); await mkdir(path.join(repo, 'ui')); await mkdir(path.join(repo, 'inbox'));
  await writeFile(path.join(repo, 'ui', 'index.html'), '<html>Test</html>');
  await writeFile(path.join(repo, 'workspace', 'workspace.json'), JSON.stringify({ entities: [] }));
  const game = path.join(home, 'Oyun');
  await mkdir(path.join(game, 'ProjectSettings'), { recursive: true }); await mkdir(path.join(game, 'Builds', 'dev'), { recursive: true });
  await writeFile(path.join(game, 'ProjectSettings', 'ProjectVersion.txt'), 'm_EditorVersion: 6000.5.1f1\n');
  await writeFile(path.join(game, 'Builds', 'dev', 'oyun.apk'), 'apk');
  await writeFile(path.join(repo, 'inbox', 'deneme.apk'), 'apk');
  await writeFile(path.join(game, 'Builds', 'notlar.txt'), 'text');

  const service = await createService({ repo, uiDir: path.join(repo, 'ui'), projectOptions: { home, appData: path.join(base, 'appdata') } });
  const call = async (pathname, body) => {
    const response = await fetch(service.origin + '/api' + pathname, { method: body ? 'POST' : 'GET', headers: { Authorization: `Bearer ${service.token}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    return { status: response.status, data: await response.json() };
  };
  try {
    assert.deepEqual((await call('/screens/apks')).data.map(item => item.name), ['deneme.apk'], 'Only the inbox until a project is included.');
    await call('/projects', { path: game });
    const apks = (await call('/screens/apks')).data;
    assert.deepEqual(apks.map(item => item.name).sort(), ['deneme.apk', 'oyun.apk']);
    assert.equal(apks.find(item => item.name === 'oyun.apk').project, 'Oyun');

    const wrong = await call('/screens/android/emulator-5554/install', { path: path.join(game, 'Builds', 'notlar.txt') });
    assert.equal(wrong.status, 400); assert.match(wrong.data.error, /\.apk/);
    const missing = await call('/screens/android/emulator-5554/install', { path: path.join(game, 'yok.apk') });
    assert.equal(missing.status, 404);
    const stop = await call('/screens/android/emulator-5554/record-stop', { label: 'Pixel 7' });
    assert.equal(stop.status, 400); assert.match(stop.data.error, /kayıt yok/);
    const phone = await call('/screens/android/R58N12345/shutdown', {});
    assert.equal(phone.status, 400, 'Only emulators can be shut down from Atölye.');
    const unknown = await call('/screens/launch', { app: 'emulator', avd: '../yok' });
    assert.ok(unknown.status >= 400, 'Only listed virtual devices start.');

    const upload = await fetch(`${service.origin}/api/screens/android/emulator-5554/install-upload?name=notlar.txt`, { method: 'POST', headers: { Authorization: `Bearer ${service.token}` }, body: 'not an apk' });
    assert.equal(upload.status, 400, 'Uploads are checked and the temporary copy is removed.');
  } finally { await service.close(); }
});
