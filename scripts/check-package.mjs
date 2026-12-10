// Inspect actual extracted installer resources and start their service in an empty profile.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { cp, mkdir, mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import os from 'node:os';
import path from 'node:path';

const root = path.resolve(process.argv[2] || '');
assert.ok(process.argv[2], 'Pass the extracted installer resource directory.');
const runtime = path.join(root, 'runtime'), starter = path.join(root, 'workshop');
const windows = process.platform === 'win32';
const binary = process.argv[3];
assert.ok(binary, 'Pass the extracted native application executable.');
const native = (await readFile(binary)).toString('latin1').toLowerCase();
for (const location of [os.homedir(), process.cwd()]) {
  for (const spelling of new Set([location, location.replaceAll('\\', '/')])) {
    assert.ok(!native.includes(spelling.toLowerCase()), 'Executable contains this build machine’s local path.');
  }
}

const node = path.join(runtime, windows ? 'node.exe' : 'node');
const files = entries => entries.filter(item => !item.isDirectory()).map(item => item.name.replaceAll('\\', '/')).sort();
const starterFiles = files(await readdir(starter, { recursive: true, withFileTypes: true }).then(entries => entries.map(item => ({
  name: path.relative(starter, path.join(item.parentPath, item.name)), isDirectory: () => item.isDirectory(),
}))));
assert.deepEqual(starterFiles, [
  'desktop/coordinator.md', 'knowledge/atolye-ozellikleri.json', 'workspace/_shared/examples.css',
  'workspace/_shared/report.css', 'workspace/_shared/report.js', 'workspace/workspace.json',
]);
const json = async name => JSON.parse(await readFile(name, 'utf8'));
assert.deepEqual(await json(path.join(starter, 'workspace/workspace.json')), { entities: [] });
const version = await json(path.join(runtime, 'version.json'));
const config = await json('src-tauri/tauri.conf.json');
assert.equal(version.version, config.version);
assert.equal(config.productName, 'Tevhid AI Atölye');
assert.equal(config.identifier, 'com.tevhidmedya.atolye');
assert.equal(path.basename(binary), windows ? 'tevhid-atolyesi.exe' : 'tevhid-atolyesi');
for (const name of ['NODE-LICENSE.txt', 'THIRD_PARTY_NOTICES.md']) {
  assert.ok((await readFile(path.join(runtime, name))).length > 0);
}
assert.deepEqual(await readFile(path.join(runtime, 'LICENSE')), await readFile('LICENSE'));
const packagedFiles = await readdir(runtime, { recursive: true, withFileTypes: true });
for (const item of packagedFiles) {
  const name = path.relative(runtime, path.join(item.parentPath, item.name)).replaceAll('\\', '/');
  if (name.startsWith('service/node_modules/')) continue;
  assert.doesNotMatch(name, /(?:^|\/)(?:\.env|\.atolye-durum|\.git|test|beyin|context|projects|inbox|workspace)(?:$|\/)/);
  assert.doesNotMatch(name, /\.(?:pem|key|pfx|p12|blend|fbx|glb|unity|mp4|wav)$/i);
}

const profile = await mkdtemp(path.join(os.tmpdir(), 'atolye-package-profile-'));
const repo = path.join(profile, 'Documents', 'Atolye');
const state = path.join(profile, 'state');
let child;
let timer;
try {
  await cp(starter, repo, { recursive: true });
  for (const folder of ['appdata', 'local', 'tmp', 'state']) await mkdir(path.join(profile, folder), { recursive: true });
  const system = process.env.SystemRoot;
  const env = { HOME: profile, USERPROFILE: profile, APPDATA: path.join(profile, 'appdata'),
    LOCALAPPDATA: path.join(profile, 'local'), TEMP: path.join(profile, 'tmp'), TMPDIR: path.join(profile, 'tmp'),
    PATH: windows ? path.join(system, 'System32') : '/usr/bin:/bin' };
  if (windows) Object.assign(env, { SystemRoot: system, WINDIR: system, COMSPEC: path.join(system, 'System32/cmd.exe') });
  child = spawn(node, [path.join(runtime, 'service/main.mjs'), '--repo', repo, '--state', state,
    '--ui', path.join(runtime, 'ui')], { cwd: repo, env, windowsHide: true });
  const stopped = once(child, 'close');
  child.stderr.resume();
  const ready = await Promise.race([
    (async () => {
      for await (const line of createInterface({ input: child.stdout })) {
        const event = JSON.parse(line);
        if (event.type === 'ready') return event;
      }
      throw new Error('Packaged service closed before startup.');
    })(),
    new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Packaged service startup timed out.')), 20_000); }),
  ]);
  clearTimeout(timer);
  const url = new URL(ready.workspace);
  const filters = { headers: { Authorization: 'Bearer ' + url.searchParams.get('token') }, signal: AbortSignal.timeout(5000) };
  const get = async route => {
    const response = await fetch(url.origin + route, filters);
    assert.ok(response.ok, `Request failed: ${route} ${response.status}`);
    return response.json();
  };
  const page = await fetch(url, { signal: AbortSignal.timeout(5000) });
  assert.ok(page.ok);
  assert.ok((await page.text()).includes(`<title>${config.productName}</title>`));
  const boot = await get('/api/bootstrap');
  assert.deepEqual(boot.sessions, []);
  assert.equal(boot.settings.defaultBypass, false);
  assert.equal(boot.voice.configured, false);
  const workspace = await get('/api/workspace');
  assert.ok(workspace.entities.every(item => item.project?.kind === 'workshop' || !item.project));
  // The owner's private parts (the training map with its dubbing link, phone access) are not in the open build.
  for (const route of ['/api/egitim', '/api/mobile', '/api/sounds', '/api/connections', '/api/projects/workshop/rewards', '/api/projects/workshop/blender']) assert.equal((await fetch(url.origin + route, filters)).ok, false, `${route} must not exist`);
  child.stdin.end('quit\n');
  const deadline = setTimeout(() => child.kill(), 10_000);
  try { assert.equal((await stopped)[0], 0); } finally { clearTimeout(deadline); }
  console.log(`${process.platform}/${process.arch}: ${version.version}, ${starterFiles.length} starter files, ${packagedFiles.length} runtime entries. Clean startup passed.`);
} finally {
  clearTimeout(timer);
  if (child && child.exitCode === null && child.signalCode === null) {
    child.kill();
    await once(child, 'close').catch(() => {});
  }
  await rm(profile, { recursive: true, force: true, maxRetries: 3 });
}
