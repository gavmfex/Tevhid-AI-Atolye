// The Assets screen's Blender → Unity tab of a Unity game: the export folder's models with their warnings,
// the export advice, and copying a chosen model into Assets/Atolye/Modeller. Run after a UI build.
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createService } from '../server.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../..');
const shots = process.env.ATOLYE_EVIDENCE_DIR ? path.resolve(process.env.ATOLYE_EVIDENCE_DIR) : null;
await mkdir(path.join(root, '.cache'), { recursive: true });
const base = await mkdtemp(path.join(root, '.cache/blender-bridge-ui-'));
const repo = path.join(base, 'repo'), home = path.join(base, 'home'), game = path.join(base, 'Oyun'), exports = path.join(base, 'BlenderCikti');
await mkdir(path.join(repo, 'workspace'), { recursive: true }); await mkdir(path.join(game, 'ProjectSettings'), { recursive: true }); await mkdir(path.join(game, 'Assets'), { recursive: true }); await mkdir(exports, { recursive: true });
await writeFile(path.join(game, 'ProjectSettings', 'ProjectVersion.txt'), 'm_EditorVersion: 6000.6.7f1\n');
await writeFile(path.join(exports, 'ev.gltf'), JSON.stringify({ accessors: [{ count: 90000 }], meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 0 }] }] }));
await writeFile(path.join(exports, 'masa.fbx'), 'Kaydara FBX Binary  ');
await writeFile(path.join(repo, 'workspace/workspace.json'), JSON.stringify({ entities: [{ id: 'proje-oyun', title: 'Kasaba', type: 'standalone', folder: 'projeler/oyun', steps: [], project: { path: game, kind: 'unity' } }] }));
const service = await createService({ repo, uiDir: path.join(root, 'dist'), stateDir: path.join(base, 'state'), mcpOptions: { home, env: { CODEX_HOME: path.join(home, '.codex') } } });
const call = (route, data) => fetch(service.origin + '/api' + route, { method: data ? 'POST' : 'GET', headers: { Authorization: `Bearer ${service.token}`, 'Content-Type': 'application/json' }, body: data ? JSON.stringify(data) : undefined }).then(response => response.json());

let browser;
try {
  // The folder dialog is native; the test chooses the folder through the same route it calls.
  await call('/projects/proje-oyun/blender/source', { source: exports });
  browser = await chromium.launch({ headless: true, channel: process.env.ATOLYE_TEST_BROWSER || 'msedge' });
  const tab = await browser.newPage({ viewport: { width: 1500, height: 900 } });
  await tab.goto(service.urls.workspace);
  await tab.evaluate(() => { location.hash = '#/proje-oyun/varliklar?dosyalar=1' });
  await tab.locator('.as-tabs button', { hasText: 'Blender → Unity' }).click();
  const row = name => tab.locator('.bb-list li', { hasText: name });
  await row('masa.fbx').waitFor();
  assert.match(await row('ev.gltf').innerText(), /30000 üçgen, sınır 20000/);
  assert.match(await tab.locator('.bb-script').innerText(), /Apply Transform/);
  await row('masa.fbx').locator('input[type=checkbox]').check();
  await tab.locator('button', { hasText: "1 modeli Unity'ye kopyala" }).click();
  await row('masa.fbx').locator('.bb-pill', { hasText: 'Oyunda' }).waitFor();
  assert.equal(await row('masa.fbx').locator('input[type=checkbox]').isChecked(), false, 'the choice is cleared after copying');
  assert.ok(await stat(path.join(game, 'Assets', 'Atolye', 'Modeller', 'masa.fbx')));
  if (shots) { await mkdir(shots, { recursive: true }); await tab.screenshot({ path: path.join(shots, 'blender-unity.png') }); }
  console.log('Blender bridge UI: ok');
} finally {
  await browser?.close();
  await service.close();
}
