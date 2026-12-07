// The Assets screen's "Check warnings": a picture wider than the project's limit gets a warning badge and
// shows on the warnings page; raising the limit there clears it. Run after a UI build.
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
const base = await mkdtemp(path.join(root, '.cache/assets-checks-ui-'));
const repo = path.join(base, 'repo'), home = path.join(base, 'home'), game = path.join(base, 'Oyun');
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
// The same picture saying it is 4096 px wide (the header is all the catalogue reads).
const wide = Buffer.from(png); wide.writeUInt32BE(4096, 16);
await mkdir(path.join(repo, 'workspace'), { recursive: true }); await mkdir(path.join(game, 'assets', 'images'), { recursive: true });
await writeFile(path.join(game, 'App.js'), "export const art = [require('./assets/images/arka.png'), require('./assets/images/ikon.png')];\n");
await writeFile(path.join(game, 'assets', 'images', 'arka.png'), wide);
await writeFile(path.join(game, 'assets', 'images', 'ikon.png'), png);
await writeFile(path.join(repo, 'workspace/workspace.json'), JSON.stringify({ entities: [{ id: 'proje-oyun', title: 'Müslimo', type: 'standalone', folder: 'projeler/oyun', steps: [], project: { path: game, kind: 'expo' } }] }));
const service = await createService({ repo, uiDir: path.join(root, 'dist'), stateDir: path.join(base, 'state'), mcpOptions: { home, env: { CODEX_HOME: path.join(home, '.codex') } } });

let browser;
try {
  browser = await chromium.launch({ headless: true, channel: process.env.ATOLYE_TEST_BROWSER || 'msedge' });
  const tab = await browser.newPage({ viewport: { width: 1500, height: 900 } });
  await tab.goto(service.urls.workspace);
  await tab.evaluate(() => { location.hash = '#/proje-oyun/varliklar?dosyalar=1' });
  const tile = tab.locator('button', { hasText: 'Kontrol uyarıları' });
  await tile.first().waitFor({ timeout: 15000 });
  assert.match(await tile.first().innerText(), /1 dosya/);
  await tile.first().click();
  const badge = tab.locator('.as-pill.warn', { hasText: '1 uyarı' });
  await badge.waitFor();
  assert.match(await badge.getAttribute('title'), /4096×1 px, sınır 2048 px/);
  if (shots) { await mkdir(shots, { recursive: true }); await tab.screenshot({ path: path.join(shots, 'varliklar-kontrol-uyarilari.png') }); }

  // A wider limit clears the warning; the tile goes with it.
  await tab.locator('.as-limits label', { hasText: 'Resim kenarı' }).locator('input').fill('8192');
  await tab.locator('.as-limits button[type=submit]').click();
  await tab.locator('p.as-muted', { hasText: 'Şu an sınırı aşan dosya yok.' }).waitFor();
  await tab.locator('.as-back').click();
  await tab.locator('button', { hasText: 'Oyun' }).first().waitFor();
  assert.equal(await tile.count(), 0);
  console.log('Assets checks UI: ok');
} finally {
  await browser?.close();
  await service.close();
}
