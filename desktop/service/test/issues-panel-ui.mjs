// The To-do side panel: the list stays in view beside it, a click on another issue moves the panel to it,
// and Close, Esc, a click on the list's empty space, the mouse's back button and (in a narrow window) a click
// on the dimmed list close it. Run after a UI build.
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createService } from '../server.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../..');
const shots = process.env.ATOLYE_EVIDENCE_DIR ? path.resolve(process.env.ATOLYE_EVIDENCE_DIR) : null;
await mkdir(path.join(root, '.cache'), { recursive: true });
const base = await mkdtemp(path.join(root, '.cache/issues-panel-ui-'));
const repo = path.join(base, 'repo'), home = path.join(base, 'home'), game = path.join(base, 'Oyun');
await mkdir(path.join(repo, 'workspace'), { recursive: true }); await mkdir(game, { recursive: true });
await writeFile(path.join(repo, 'workspace/workspace.json'), JSON.stringify({ entities: [{ id: 'proje-oyun', title: 'Müslimo', type: 'standalone', folder: 'projeler/oyun', steps: [], project: { path: game, kind: 'unity' } }] }));
const service = await createService({ repo, uiDir: path.join(root, 'dist'), stateDir: path.join(base, 'state'), mcpOptions: { home, env: { CODEX_HOME: path.join(home, '.codex') } } });
const call = (route, data) => fetch(service.origin + '/api' + route, { method: data ? 'POST' : 'GET', headers: { Authorization: `Bearer ${service.token}`, 'Content-Type': 'application/json' }, body: data ? JSON.stringify(data) : undefined }).then(response => response.json());

let browser;
try {
  await call('/issues', { title: 'Kayıt sistemi', projectId: 'proje-oyun' });
  await call('/issues', { title: 'Zıplama sesi', projectId: 'proje-oyun' });

  browser = await chromium.launch({ headless: true, channel: process.env.ATOLYE_TEST_BROWSER || 'msedge' });
  const tab = await browser.newPage({ viewport: { width: 1500, height: 900 } });
  await tab.goto(service.urls.workspace);
  await tab.evaluate(() => { location.hash = '#/proje-oyun/yapilacaklar' });
  const list = tab.locator('.lin-list');
  const row = title => tab.locator('.lin-row', { hasText: title });
  const panel = tab.locator('.lin-detail');
  const title = () => panel.locator('.lin-detail-title').inputValue();
  await row('Zıplama sesi').waitFor();
  // The keys listen again a frame after the panel appears: wait for it, as a person would.
  const open = async name => { await row(name).locator('.lin-title').click(); await panel.waitFor(); await tab.evaluate(() => new Promise(resolve => requestAnimationFrame(() => setTimeout(resolve)))); };
  const closed = () => panel.waitFor({ state: 'detached' });

  // Wide window: the panel opens beside the list, which stays in view.
  await open('Kayıt sistemi');
  assert.equal(await title(), 'Kayıt sistemi');
  assert.equal(await list.isVisible(), true);
  const listBox = await list.boundingBox(), panelBox = await panel.boundingBox();
  assert.ok(listBox.x + listBox.width <= panelBox.x + 1, 'The list sits beside the panel, not under it.');
  assert.equal(await tab.locator('.lin-panel-scrim').isVisible(), false, 'No dimming in a wide window.');
  if (shots) { await mkdir(shots, { recursive: true }); await tab.screenshot({ path: path.join(shots, 'gorev-yan-panel-genis.png') }); }

  // Another issue: the panel moves to it.
  await open('Zıplama sesi');
  await tab.waitForFunction(() => document.querySelector('.lin-detail-title')?.value === 'Zıplama sesi');
  assert.equal(await panel.count(), 1);

  // Close button.
  await panel.locator('.lin-detail-close').click();
  await closed();

  // Esc, right after a click on the issue.
  await open('Kayıt sistemi');
  await tab.keyboard.press('Escape');
  await closed();

  // A click on the list's empty space, below the rows.
  await open('Kayıt sistemi');
  const last = await tab.locator('.lin-row').last().boundingBox();
  await tab.mouse.click(last.x + last.width / 2, last.y + last.height + 80);
  await closed();

  // The mouse's back button.
  await open('Kayıt sistemi');
  await tab.evaluate(() => window.dispatchEvent(new MouseEvent('mouseup', { button: 3, bubbles: true })));
  await closed();

  // Narrow window: the panel slides over the dimmed list; a click on the dimming closes it.
  await tab.setViewportSize({ width: 820, height: 800 });
  await open('Kayıt sistemi');
  const scrim = tab.locator('.lin-panel-scrim');
  assert.equal(await scrim.isVisible(), true, 'The list is dimmed in a narrow window.');
  if (shots) { await tab.waitForTimeout(500); await tab.screenshot({ path: path.join(shots, 'gorev-yan-panel-dar.png') }); }
  const dim = await scrim.boundingBox(), over = await panel.boundingBox();
  assert.ok(over.x > dim.x + 10, 'Some of the dimmed list shows beside the panel.');
  await tab.mouse.click(dim.x + 10, dim.y + dim.height / 2);
  await closed();
  console.log('Issues panel UI: ok');
} finally {
  await browser?.close();
  await service.close();
}
