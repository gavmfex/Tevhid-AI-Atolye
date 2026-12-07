// The Assets screen's "New since your last look": the first look only takes the baseline; files added or
// changed afterwards show on a tile and a page of their own with New / Changed marks, and "Mark all as
// seen" empties it. Run after a UI build.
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
const base = await mkdtemp(path.join(root, '.cache/assets-news-ui-'));
const repo = path.join(base, 'repo'), home = path.join(base, 'home'), game = path.join(base, 'Oyun');
// A 1×1 PNG.
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
await mkdir(path.join(repo, 'workspace'), { recursive: true }); await mkdir(path.join(game, 'assets', 'images'), { recursive: true });
await writeFile(path.join(game, 'App.js'), "export const hero = require('./assets/images/hero.png');\n");
await writeFile(path.join(game, 'assets', 'images', 'hero.png'), png);
await writeFile(path.join(game, 'assets', 'images', 'old.png'), png);
await writeFile(path.join(repo, 'workspace/workspace.json'), JSON.stringify({ entities: [{ id: 'proje-oyun', title: 'Müslimo', type: 'standalone', folder: 'projeler/oyun', steps: [], project: { path: game, kind: 'expo' } }] }));
const service = await createService({ repo, uiDir: path.join(root, 'dist'), stateDir: path.join(base, 'state'), mcpOptions: { home, env: { CODEX_HOME: path.join(home, '.codex') } } });
const call = route => fetch(service.origin + '/api' + route, { headers: { Authorization: `Bearer ${service.token}` } }).then(response => response.json());

let browser;
try {
  const first = await call('/projects/proje-oyun/catalog');
  assert.equal(first.news.total, 0, 'the first look is the baseline');
  // Later: a new picture, a changed one and a deleted one.
  await writeFile(path.join(game, 'assets', 'images', 'star.png'), png);
  await new Promise(resolve => setTimeout(resolve, 30));
  await writeFile(path.join(game, 'assets', 'images', 'hero.png'), Buffer.concat([png, Buffer.from([0])]));
  const { rm } = await import('node:fs/promises');
  await rm(path.join(game, 'assets', 'images', 'old.png'));

  browser = await chromium.launch({ headless: true, channel: process.env.ATOLYE_TEST_BROWSER || 'msedge' });
  const tab = await browser.newPage({ viewport: { width: 1500, height: 900 } });
  await tab.goto(service.urls.workspace);
  await tab.evaluate(() => { location.hash = '#/proje-oyun/varliklar?dosyalar=1' });
  const tile = tab.locator('button', { hasText: 'Son bakışından beri yeni' });
  await tile.first().waitFor({ timeout: 15000 });
  assert.match(await tile.first().innerText(), /3 dosya/);
  await tile.first().click();
  await tab.locator('.as-pill.fresh-added').first().waitFor();
  assert.equal(await tab.locator('.as-pill.fresh-added').count(), 1);
  assert.equal(await tab.locator('.as-pill.fresh-changed').count(), 1);
  assert.match(await tab.locator('.as-removed-list').innerText(), /old\.png/);
  if (shots) { await mkdir(shots, { recursive: true }); await tab.screenshot({ path: path.join(shots, 'varliklar-yeni-gelenler.png') }); }

  // The new file's detail: not in the version chain yet; one click records it, and its history shows it.
  await tab.locator('.as-glow-open[title="assets/images/star.png"]').click();
  await tab.locator('.as-detail').waitFor();
  await tab.locator('button', { hasText: 'Sürüm zincirine ekle' }).click();
  await tab.locator('.as-history li', { hasText: 'Star' }).waitFor();
  assert.match(await tab.locator('.as-history li').innerText(), /Dışa aktarım · v1/);
  if (shots) await tab.screenshot({ path: path.join(shots, 'varliklar-gecmis.png') });
  await tab.keyboard.press('Escape');
  await tab.locator('.as-detail').waitFor({ state: 'detached' });

  await tab.locator('button', { hasText: 'Hepsini gördüm' }).click();
  await tab.locator('button', { hasText: 'Hepsini gördüm' }).waitFor({ state: 'detached' });
  await tile.first().waitFor({ state: 'detached' });
  assert.equal((await call('/projects/proje-oyun/catalog')).news.total, 0);
  console.log('Assets news UI: ok');
} finally {
  await browser?.close();
  await service.close();
}
