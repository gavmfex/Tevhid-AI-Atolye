// A report page saves a small JSON file next to itself through the app (postMessage →
// PUT /api/workspace/cards/:id/data) and gets the result back. Run after a UI build.
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, cp, rm, access } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createService } from '../server.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const uiDir = path.resolve(process.env.ATOLYE_UI_DIR || path.join(root, 'dist'));
await mkdir(path.join(root, '.cache'), { recursive: true });
const repo = await mkdtemp(path.join(root, '.cache/report-data-ui-'));
await mkdir(path.join(repo, 'workspace/kart'), { recursive: true });
await writeFile(path.join(repo, 'workspace/kart/index.html'), `<!doctype html><title>Veri</title><p id="out">-</p><script>
  addEventListener('message', e => { if (e.data && e.data.type === 'mak:save-data:done') document.getElementById('out').textContent = (e.data.ok ? 'ok ' : 'hata ') + e.data.id; });
  window.save = (id, name) => parent.postMessage({ type: 'mak:save-data', id, name, data: { mor: ['a', 'b'] } }, '*');
</script>`);
const day = new Date().toISOString().slice(0, 10);
await writeFile(path.join(repo, 'workspace/workspace.json'), JSON.stringify({ entities: [
  { id: 'kart', title: 'Kart', description: '', folder: 'kart', category: 'game', created: day, updated: day, status: 'active', type: 'standalone', steps: [{ name: 'Sayfa', path: 'index.html' }] },
] }, null, 2));
if (uiDir !== path.join(root, 'dist')) await cp(path.join(root, 'public/assets'), path.join(uiDir, 'assets'), { recursive: true });
const service = await createService({ repo, uiDir });

let browser;
try {
  browser = await chromium.launch({ headless: true, channel: process.env.ATOLYE_TEST_BROWSER || 'msedge' });
  const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
  await page.goto(service.urls.workspace + '#/kart');
  const frame = page.frameLocator('iframe.report-frame');
  await frame.locator('#out').waitFor();
  const handle = await page.locator('iframe.report-frame').elementHandle();
  const inner = await handle.contentFrame();

  await inner.evaluate(() => window.save(1, 'mor.json'));
  await frame.locator('#out', { hasText: 'ok 1' }).waitFor();
  assert.deepEqual(JSON.parse(await readFile(path.join(repo, 'workspace/kart/mor.json'), 'utf8')), { mor: ['a', 'b'] });

  // Only plain .json names inside the card's own folder.
  await inner.evaluate(() => window.save(2, '../workspace.json'));
  await frame.locator('#out', { hasText: 'hata 2' }).waitFor();
  await inner.evaluate(() => window.save(3, 'notlar.md'));
  await frame.locator('#out', { hasText: 'hata 3' }).waitFor();
  assert.equal(JSON.parse(await readFile(path.join(repo, 'workspace/workspace.json'), 'utf8')).entities.length, 1);
  assert.equal(await access(path.join(repo, 'workspace/kart/notlar.md')).then(() => true, () => false), false);
  console.log('report data ui: ok');
} finally {
  await browser?.close();
  await service.close();
  await rm(repo, { recursive: true, force: true });
}
