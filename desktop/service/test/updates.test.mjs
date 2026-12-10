import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { newer, Updates } from '../updates.mjs';

async function workshop({ version = '0.5.7', latest = 'v0.5.9', assets = ['Tevhid Oyun Atölyesi_0.5.9_x64-setup.exe'], answers = true, publicApi = true, developer = false } = {}) {
  const folder = await mkdtemp(path.join(os.tmpdir(), 'guncelleme-'));
  const versionFile = path.join(folder, 'version.json');
  if (version) await writeFile(versionFile, JSON.stringify({ version, repo: 'ekip/atolye' }));
  const developerFile = path.join(folder, 'developer.json');
  if (developer) await writeFile(developerFile, JSON.stringify({ source: 'C:\kaynak' }));
  const calls = [], sent = [];
  const answer = () => ({ tag_name: latest, body: 'Yeni ekran', assets: assets.map(name => ({ name, browser_download_url: `https://github.com/ekip/atolye/releases/download/${latest}/${encodeURIComponent(name)}` })) });
  // GitHub's public API (no sign-in) comes first; the GitHub CLI only when it does not answer.
  const release = async repo => {
    calls.push(`public ${repo}`);
    if (!answers || !publicApi) throw new Error('HTTP 403');
    return answer();
  };
  const download = async (url, file) => { calls.push(`get ${url}`); await writeFile(file, 'setup'); };
  const exec = async (file, args) => {
    calls.push(args.join(' '));
    if (!answers) throw new Error('HTTP 404');
    if (args[0] === 'api') return JSON.stringify(answer());
    if (args[0] === 'release') { await writeFile(path.join(args[args.indexOf('-D') + 1], assets[0]), 'setup'); return ''; }
    return '';
  };
  const updates = new Updates({ versionFile, developerFile, gh: () => 'gh', native: message => sent.push(message), exec, release, download, temp: folder });
  return { updates, calls, sent };
}

test('versions compare part by part', () => {
  assert.equal(newer('0.5.10', '0.5.9'), true);
  assert.equal(newer('v0.6.0', '0.5.99'), true);
  assert.equal(newer('0.5.9', '0.5.9'), false);
  assert.equal(newer('0.5.8', '0.5.9'), false);
});

test('a newer release with a setup is offered; the same or none is not', async () => {
  const { updates, calls } = await workshop();
  const state = await updates.check();
  assert.equal(state.available, true); assert.equal(state.latest, '0.5.9'); assert.equal(state.current, '0.5.7');
  assert.deepEqual(calls, ['public ekip/atolye'], 'the public API answers without a GitHub sign-in');
  await updates.check();
  assert.equal(calls.length, 1, 'asked again only after a while');
  assert.equal((await (await workshop({ latest: 'v0.5.7' })).updates.check()).available, false);
  assert.equal((await (await workshop({ assets: ['notes.txt'] })).updates.check()).available, false);
});

test('without the public API the signed-in GitHub CLI is asked instead', async () => {
  const { updates, calls } = await workshop({ publicApi: false });
  const state = await updates.check();
  assert.equal(state.available, true);
  assert.deepEqual(calls, ['public ekip/atolye', 'api repos/ekip/atolye/releases/latest']);
});

test('a source checkout has no updates, and an unanswered GitHub is said quietly', async () => {
  assert.equal((await (await workshop({ version: null })).updates.check()).enabled, false);
  const quiet = await (await workshop({ answers: false })).updates.check();
  assert.equal(quiet.available, false); assert.ok(quiet.error);
});

test('a developer computer is never offered a release, nor asks GitHub', async () => {
  const { updates, calls } = await workshop({ developer: true });
  assert.deepEqual(await updates.check(), { enabled: false, current: '0.5.7', developer: true, rebuilt: false, build: null });
  assert.equal(calls.length, 0);
});

test('install downloads the setup and hands it to the desktop shell', async () => {
  const { updates, calls, sent } = await workshop({ latest: 'v0.5.13', assets: ['Tevhid AI Atölye_0.5.13_x64-setup.exe'] });
  assert.deepEqual(await updates.install(), { ok: true, version: '0.5.13' });
  assert.ok(calls.includes(`get https://github.com/ekip/atolye/releases/download/v0.5.13/${encodeURIComponent('Tevhid AI Atölye_0.5.13_x64-setup.exe')}`), 'downloaded without the GitHub CLI');
  assert.ok(!calls.some(line => line.startsWith('release download')));
  assert.equal(sent[0].type, 'update-install'); assert.match(sent[0].file, /Tevhid AI Atölye_0\.5\.13_x64-setup\.exe$/);
  await assert.rejects((await workshop({ latest: 'v0.5.7' })).updates.install(), error => error.status === 409);
});

test('a developer is offered a restart once deploy-local leaves a newer build', async () => {
  const folder = await mkdtemp(path.join(os.tmpdir(), 'yeniden-'));
  const versionFile = path.join(folder, 'version.json'), developerFile = path.join(folder, 'developer.json');
  await writeFile(versionFile, JSON.stringify({ version: '0.5.7', repo: 'ekip/atolye' }));
  await writeFile(developerFile, JSON.stringify({ source: 'C:\kaynak' }));
  await writeFile(path.join(folder, 'deployed.json'), JSON.stringify({ at: 'eski' }));
  let time = 0, quit = 0;
  const updates = new Updates({ versionFile, developerFile, gh: () => 'gh', native: () => {}, now: () => time, quit: () => quit++ });
  assert.equal((await updates.check()).rebuilt, false);
  await writeFile(path.join(folder, 'deployed.json'), JSON.stringify({ at: 'yeni' }));
  const state = await updates.check();
  assert.equal(state.rebuilt, true); assert.equal(state.build, 'yeni');
  await assert.rejects(updates.restart(), /bir dakika|a minute/, 'not within the first minute: the shell would not start it again');
  time = 70000;
  assert.deepEqual(await updates.restart(), { ok: true });
  await new Promise(resolve => setTimeout(resolve, 400));
  assert.equal(quit, 1);
});
