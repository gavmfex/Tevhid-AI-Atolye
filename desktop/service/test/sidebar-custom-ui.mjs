// The left bar can be arranged by the user: headings hidden, folded and reordered, headings
// added with pinned pages, projects renamed (for the whole Workshop), given an emoji and colour
// and reordered, app shortcuts chosen, chats grouped by project, and an icons-only narrow bar.
// Run after a UI build.
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, cp, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createService } from '../server.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const uiDir = path.resolve(process.env.ATOLYE_UI_DIR || path.join(root, 'dist'));
const shots = process.env.ATOLYE_EVIDENCE_DIR ? path.resolve(process.env.ATOLYE_EVIDENCE_DIR) : null;
await mkdir(path.join(root, '.cache'), { recursive: true });
const repo = await mkdtemp(path.join(root, '.cache/sidebar-custom-ui-'));
for (const dir of ['workspace/projeler/oyun', 'workspace/projeler/macera', 'oyun', 'macera']) await mkdir(path.join(repo, dir), { recursive: true });
await writeFile(path.join(repo, 'workspace/projeler/oyun/ozet.md'), '# Oyun\n');
await writeFile(path.join(repo, 'workspace/projeler/macera/ozet.md'), '# Macera\n');
const day = new Date().toISOString().slice(0, 10);
const project = (id, title, dir) => ({ id, title, description: '', folder: `projeler/${dir}`, category: 'game', created: day, updated: day, status: 'active', type: 'standalone', steps: [{ name: 'Proje özeti', path: 'ozet.md' }], project: { path: path.join(repo, dir), kind: 'expo', version: '54.0.0' } });
await writeFile(path.join(repo, 'workspace/workspace.json'), JSON.stringify({ entities: [project('proje-oyun', 'Oyun', 'oyun'), project('proje-macera', 'Macera', 'macera')] }, null, 2));
if (uiDir !== path.join(root, 'dist')) await cp(path.join(root, 'public/assets'), path.join(uiDir, 'assets'), { recursive: true });
const here = path.dirname(fileURLToPath(import.meta.url));
const service = await createService({ repo, uiDir, guiBinary: () => ({ file: process.execPath, args: [path.join(here, 'fake-claude.mjs')] }) });

let browser, page;
try {
  browser = await chromium.launch({ headless: true, channel: process.env.ATOLYE_TEST_BROWSER || 'msedge' });
  page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
  await page.goto(service.urls.workspace);
  const bar = page.locator('.work-sidebar');
  const heading = name => bar.locator('.ws-scroll .ws-block').filter({ has: page.locator('.ws-label-toggle', { hasText: name }) });
  const projectRows = heading('Projelerim').locator('a.ws-row');
  await projectRows.first().waitFor();
  // A project starts with an icon by its kind, not with its letters.
  assert.deepEqual(await projectRows.allTextContents(), ['Oyun', 'Macera']);
  assert.equal(await projectRows.first().locator('.ws-mark-glyph').getAttribute('data-glyph'), 'phone');
  // Chats live on the Work net (2026-10-12): the bar has no chat list of its own.
  assert.equal(await bar.locator('.ws-group, .ws-chat').count(), 0);

  // The chosen project stays chosen on pages that belong to no project, and after a reload.
  const switcher = bar.locator('.ws-switch-text strong'), startHash = await page.evaluate(() => location.hash);
  await projectRows.filter({ hasText: 'Macera' }).click();
  await bar.locator('.ws-switch-text', { hasText: 'Macera' }).waitFor();
  // Emojis are a tab of Varlıklar (2026-10-29).
  await page.evaluate(() => { location.hash = '#/emojiler' });
  await page.waitForFunction(() => location.hash.startsWith('#/emojiler'));
  assert.equal(await switcher.textContent(), 'Macera');
  await page.reload();
  await bar.locator('.ws-switch-text', { hasText: 'Macera' }).waitFor();
  assert.equal(await bar.locator('.ws-row', { hasText: 'Yapılacaklar' }).getAttribute('href'), '#/proje-macera/yapilacaklar');
  assert.equal(await page.locator('.asset-tabs .project-tab', { hasText: 'Prototipler' }).getAttribute('href'), '#/prototipler?proje=proje-macera');
  assert.equal(await bar.locator('.ws-row', { hasText: 'Prototipler' }).count(), 0, 'no Prototypes row in the left bar');
  // Picking another project keeps the open section.
  await bar.locator('.ws-row', { hasText: 'Yapılacaklar' }).click();
  await page.waitForFunction(() => location.hash === '#/proje-macera/yapilacaklar');
  await bar.locator('.ws-switch').click();
  await bar.locator('.ws-menu a', { hasText: 'Oyun' }).click();
  await page.waitForFunction(() => location.hash === '#/proje-oyun/yapilacaklar');
  await bar.locator('.ws-switch-text strong', { hasText: /^Oyun$/ }).waitFor({ state: 'attached' });
  // "All projects" forgets it and goes home.
  await bar.locator('.ws-switch').click();
  await bar.locator('.ws-menu button', { hasText: 'Tüm projeler' }).click();
  // Home draws the bar as a rail with the projects' icons, and no project block.
  await page.locator('.hs-root').waitFor();
  assert.equal(await bar.locator('.ws-project').count(), 0);
  assert.equal(await page.evaluate(() => localStorage.getItem('atolye.project')), null);
  // The rest looks at the wide bar: every screen but Home and Chats draws it.
  await page.evaluate(() => { location.hash = '#/etiketler' });
  await projectRows.first().waitFor();
  await page.evaluate(hash => { location.hash = hash }, startHash);

  // Edit mode: rename a project (saved to workspace.json), give it an emoji and a colour.
  await bar.locator('.ws-head-btn[title="Menüyü düzenle"]').click();
  const editor = bar.locator('.se');
  await editor.waitFor();
  const name = editor.locator('input[aria-label="Proje adı"]').first();
  await name.fill('Yıldız Oyunu');
  await name.press('Enter');
  await expectTitle('proje-oyun', 'Yıldız Oyunu');
  await editor.locator('.se-mark').first().click();
  await editor.locator('.se-glyphs button[data-glyph="castle"]').click();
  await editor.locator('.se-mark .ws-mark-glyph[data-glyph="castle"]').waitFor();
  await editor.locator('.se-picker-row button', { hasText: 'Baş harfler' }).click();
  assert.equal(await editor.locator('.se-mark').first().textContent(), 'YO');
  await editor.locator('.se-emojis button', { hasText: '🚀' }).click();
  await editor.locator('.se-color').nth(4).click();
  if (shots) await page.screenshot({ path: path.join(shots, 'sidebar-edit.png') });

  await editor.locator('.se-mark').first().click();

  // Drag Macera above the first project.
  const grips = editor.locator('.se-block:has(.se-mark) .se-grip');
  const from = await grips.nth(1).boundingBox(), to = await grips.nth(0).boundingBox();
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width / 2, to.y + 2, { steps: 6 });
  await page.mouse.up();

  // Hide the Home/Prototypes rows and one app shortcut; add a heading.
  await editor.locator('.se-block', { hasText: 'Gezinti' }).locator('.se-icon').click();
  await editor.locator('.se-app', { hasText: 'Aseprite' }).click();
  await editor.locator('.se-add').click();
  await editor.locator('input[aria-label="Başlık adı"]').last().fill('Sahneler');
  await editor.locator('.se-done').click();

  assert.deepEqual(await projectRows.allTextContents(), ['Macera', '🚀Yıldız Oyunu']);
  assert.equal(await bar.locator('.ws-row', { hasText: 'Ana sayfa' }).count(), 0, 'Home row is hidden');
  assert.deepEqual(await bar.locator('.ws-app span').allTextContents(), ['Unity', 'Blender', 'Emülatör']);
  assert.match(await bar.locator('.ws-mark-emoji').first().getAttribute('style'), /background/);

  // Fold a heading; it stays folded after a reload.
  await bar.locator('.ws-label-toggle', { hasText: 'Projelerim' }).click();
  assert.equal(await projectRows.count(), 0);
  await page.reload();
  await bar.locator('.ws-label-toggle', { hasText: 'Sahneler' }).waitFor();
  assert.equal(await projectRows.count(), 0, 'folded heading is remembered');

  // Pin the open project page under the new heading.
  await page.goto(`${service.urls.workspace.split('#')[0]}#/proje-macera`);
  await bar.locator('.ws-switch-text', { hasText: 'Macera' }).waitFor();
  const pins = heading('Sahneler');
  await pins.locator('.ws-label-action').click();
  await pins.locator('.ws-pin-form input').fill('Macera sahnesi');
  await pins.locator('.ws-pin-form input').press('Enter');
  assert.equal(await pins.locator('a.ws-row').textContent(), 'Macera sahnesi');
  assert.equal(await pins.locator('a.ws-row').getAttribute('href'), '#/proje-macera');
  if (shots) await page.screenshot({ path: path.join(shots, 'sidebar-project.png') });

  // Icons-only bar.
  await bar.locator('.ws-head-btn[title="Yalnızca simgeler"]').click();
  assert.equal(Math.round((await bar.boundingBox()).width), 56);
  assert.equal(await bar.locator('.ws-group').count(), 0, 'chats stay in the chat panel when narrow');
  if (shots) await page.screenshot({ path: path.join(shots, 'sidebar-narrow.png') });
  await bar.locator('.ws-head-btn[title="Menüyü genişlet"]').click();
  assert.ok((await bar.boundingBox()).width > 200);
  console.log('sidebar customization UI: ok');
} catch (error) {
  if (shots && page) await page.screenshot({ path: path.join(shots, "sidebar-failed.png") });
  throw error;
} finally {
  await browser?.close();
  await service.close();
  await rm(repo, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
}

async function expectTitle(id, title) {
  for (let attempt = 0; attempt < 40; attempt++) {
    const saved = JSON.parse(await readFile(path.join(repo, 'workspace/workspace.json'), 'utf8')).entities.find(item => item.id === id);
    if (saved.title === title) return;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.fail(`${id} was not renamed to ${title}`);
}
