import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, writeFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createService } from '../server.mjs';
import { normalizeRecipe, errorSummary } from '../builds.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const exists = file => stat(file).then(() => true, () => false);

test('recipes are validated and failures are summarised briefly', () => {
  assert.deepEqual(normalizeRecipe({ build: { command: 'node build.cjs', output: 'Builds/a.apk' }, run: { target: 'android' } }).run, { target: 'android', serial: '', capture: true, waitSeconds: 6 });
  assert.throws(() => normalizeRecipe({ build: { command: 'x', output: '../dışarı.apk' } }), /proje klasörüne|relative/);
  assert.throws(() => normalizeRecipe({ build: { command: 'x', output: 'C:/a.apk' } }));
  assert.throws(() => normalizeRecipe({ build: { command: 'x', output: 'Builds/a.exe' }, run: { target: 'android' } }), /apk/i);
  assert.throws(() => normalizeRecipe({}), /komutu|command/);
  assert.deepEqual(errorSummary('Compiling\nAssets/A.cs(3,1): error CS1002: ; expected\n   at Foo\nBuild failed\n'), ['Assets/A.cs(3,1): error CS1002: ; expected', 'Build failed']);
  assert.deepEqual(errorSummary('a\nb\nc'), ['a', 'b', 'c']);
});

test('build → install → screenshot, with source version, fresh artifacts, consent, locks, cancel and retry', async () => {
  await mkdir(path.join(root, '.cache'), { recursive: true });
  const repo = await mkdtemp(path.join(root, '.cache', 'builds-test-'));
  const game = path.join(repo, 'oyun');
  await mkdir(path.join(repo, 'workspace', 'projeler', 'oyun'), { recursive: true }); await mkdir(path.join(repo, 'ui')); await mkdir(path.join(game, 'Temp'), { recursive: true });
  await writeFile(path.join(repo, 'ui', 'index.html'), '<html>Test</html>');
  await writeFile(path.join(game, 'build.cjs'), `const fs = require('fs'); const mode = fs.readFileSync('mode.txt', 'utf8').trim();
fs.writeFileSync('ran.txt', String(Date.now()));
console.log('Building ' + mode);
if (mode === 'fail') { console.log('Assets/Player.cs(3,1): error CS1002: ; expected'); process.exit(3); }
if (mode === 'slow') setTimeout(() => {}, 60000);
else if (mode !== 'stale') { fs.mkdirSync('Builds', { recursive: true }); fs.writeFileSync('Builds/oyun.apk', 'apk ' + Date.now()); }
`);
  await writeFile(path.join(game, 'mode.txt'), 'ok');
  const git = (...args) => execFileSync('git', ['-C', game, ...args], { windowsHide: true, stdio: 'pipe' });
  git('init', '-q'); git('-c', 'user.email=t@t', '-c', 'user.name=t', 'add', 'build.cjs'); git('-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'ilk');
  const commit = git('rev-parse', '--short', 'HEAD').toString().trim();
  await writeFile(path.join(repo, 'workspace', 'workspace.json'), JSON.stringify({ entities: [{ id: 'proje-oyun', title: 'Oyun', folder: 'projeler/oyun', steps: [], status: 'active', project: { path: game, kind: 'unity', version: '6000.0.1f1' } }] }));
  const calls = [];
  let devices = [{ serial: 'emulator-5554', state: 'device', model: 'Pixel 7', emulator: true }];
  const buildDevice = {
    devices: async () => devices,
    install: async (serial, file) => { calls.push(['install', serial, file]); return { installed: true, package: 'com.test.oyun' }; },
    snapshot: async source => { calls.push(['snapshot', source.serial]); return { path: path.join(repo, 'ekran.png') }; },
  };
  const service = await createService({ repo, uiDir: path.join(repo, 'ui'), buildDevice });
  const call = async (pathname, body, method = 'POST') => {
    const response = await fetch(service.origin + '/api' + pathname, { method, headers: { Authorization: `Bearer ${service.token}`, 'Content-Type': 'application/json' }, body: method === 'GET' ? undefined : JSON.stringify(body) });
    return { status: response.status, data: await response.json() };
  };
  const finished = async id => {
    for (let index = 0; index < 200; index++) {
      const run = (await call('/projects/proje-oyun/builds', null, 'GET')).data.find(item => item.id === id);
      if (['succeeded', 'failed', 'cancelled'].includes(run?.state)) return run;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    throw new Error('run did not finish');
  };
  const start = async (body = {}) => { const started = await call('/projects/proje-oyun/builds', body); assert.equal(started.status, 202, JSON.stringify(started.data)); return finished(started.data.id); };
  try {
    const saved = await call('/projects/proje-oyun/recipe', { build: { command: 'node build.cjs', output: 'Builds/oyun.apk' }, run: { target: 'android', waitSeconds: 0 } });
    assert.equal(saved.status, 200); assert.equal(saved.data.project.recipe.run.target, 'android');

    await writeFile(path.join(game, 'mode.txt'), 'ok');
    const ok = await start();
    assert.equal(ok.state, 'succeeded', ok.error);
    assert.equal(ok.source.commit, commit); assert.match(ok.source.label, /\+1 değişiklik|\+1 changes/, 'mode.txt is an uncommitted change.');
    assert.equal(ok.artifact.fresh, true);
    assert.equal(ok.artifact.sha256, createHash('sha256').update(await readFile(path.join(game, 'Builds/oyun.apk'))).digest('hex'));
    assert.deepEqual(calls, [['install', 'emulator-5554', path.join(game, 'Builds', 'oyun.apk')], ['snapshot', 'emulator-5554']]);
    assert.equal(ok.screenshot, path.join(repo, 'ekran.png')); assert.equal(ok.package, 'com.test.oyun');
    assert.match((await call(`/builds/${ok.id}/log`, null, 'GET')).data.text, /Building ok/);

    // The command succeeds but leaves the old artifact: not a success, and nothing is installed.
    calls.length = 0;
    await writeFile(path.join(game, 'mode.txt'), 'stale');
    const stale = await start();
    assert.equal(stale.state, 'failed'); assert.match(stale.error, /eski derleme|older build/); assert.equal(stale.artifact.fresh, false); assert.deepEqual(calls, []);

    await writeFile(path.join(game, 'mode.txt'), 'fail');
    const failed = await start();
    assert.equal(failed.state, 'failed'); assert.equal(failed.exitCode, 3); assert.deepEqual(failed.summary, ['Assets/Player.cs(3,1): error CS1002: ; expected']); assert.deepEqual(calls, []);

    // A physical device needs consent for this run, checked before anything is built.
    devices = [{ serial: 'R5CT1234', state: 'device', model: 'Galaxy', emulator: false }];
    await writeFile(path.join(game, 'mode.txt'), 'ok');
    await writeFile(path.join(game, 'ran.txt'), 'önce');
    const refused = await start();
    assert.equal(refused.state, 'failed'); assert.match(refused.error, /onayınız|approval/); assert.equal(await readFile(path.join(game, 'ran.txt'), 'utf8'), 'önce', 'Nothing was built.');
    const allowed = await start({ allowDevice: true });
    assert.equal(allowed.state, 'succeeded', allowed.error); assert.equal(allowed.device.emulator, false); assert.equal(calls.at(-2)[1], 'R5CT1234');

    devices = [];
    const noDevice = await start();
    assert.equal(noDevice.state, 'failed'); assert.match(noDevice.error, /bağlı değil|not connected/);

    // An open Unity Editor is never closed: a batch build refuses to start.
    devices = [{ serial: 'emulator-5554', state: 'device', model: 'Pixel 7', emulator: true }];
    await call('/projects/proje-oyun/recipe', { build: { command: '"C:/Unity/Editor/Unity.exe" -batchmode -quit -projectPath . -executeMethod Build.Android', output: 'Builds/oyun.apk' }, run: { target: 'none' } });
    await writeFile(path.join(game, 'Temp', 'UnityLockfile'), '');
    const locked = await start();
    assert.equal(locked.state, 'failed'); assert.match(locked.error, /Unity Editor/);

    // Cancel stops the run's own process; a second start meanwhile is refused; retry works afterwards.
    await call('/projects/proje-oyun/recipe', { build: { command: 'node build.cjs', output: 'Builds/oyun.apk' }, run: { target: 'none' } });
    await writeFile(path.join(game, 'mode.txt'), 'slow');
    const slow = await call('/projects/proje-oyun/builds', {});
    for (let index = 0; index < 50 && !(await readFile(path.join(game, 'ran.txt'), 'utf8').catch(() => '')).match(/^\d+$/); index++) await new Promise(resolve => setTimeout(resolve, 100));
    assert.equal((await call('/projects/proje-oyun/builds', {})).status, 409);
    const began = Date.now();
    assert.equal((await call(`/builds/${slow.data.id}/cancel`, {})).status, 200);
    const cancelled = await finished(slow.data.id);
    assert.equal(cancelled.state, 'cancelled'); assert.ok(Date.now() - began < 10000);
    await writeFile(path.join(game, 'mode.txt'), 'ok');
    assert.equal((await start()).state, 'succeeded', 'Retry after cancel.');

    const stored = JSON.parse(await readFile(path.join(repo, '.atolye-durum', 'builds', 'runs.json'), 'utf8'));
    assert.ok(stored.length >= 8); assert.ok(await exists(stored[0].logFile));
  } finally { await service.close(); }
});
