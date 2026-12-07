// A Windows image path the agent writes in a visual chat shows as the picture: alone on its line, as
// ![ad](C:\...), with and without spaces and Turkish letters, also right above a question card (the Beyin
// chat's "show the visuals, then ask"). Fake agent, isolated files. Run after a UI build (npm run build).
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createService } from '../server.mjs';

const here = path.dirname(fileURLToPath(import.meta.url)), root = path.resolve(here, '../../..');
await mkdir(path.join(root, '.cache'), { recursive: true });
const base = await mkdtemp(path.join(root, '.cache/chat-windows-images-ui-'));
const repo = path.join(base, 'repo'), plain = path.join(base, 'Design', 'Boss'), spaced = path.join(base, 'Tevhid Oyun Atölyesi', 'inbox', 'attachments');
for (const dir of [path.join(repo, 'workspace'), plain, spaced]) await mkdir(dir, { recursive: true });
await writeFile(path.join(repo, 'workspace/workspace.json'), '{"entities":[]}');
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64');
const files = {
  bare: path.join(plain, 'nihai-konsept-pano.png'),
  bareSpaced: path.join(spaced, 'Ekran alani-174057-85872cd4.png'),
  marked: path.join(plain, 'pano-1-uyanan-robot.png'),
  markedSpaced: path.join(spaced, 'görsel ölçü-142305.png'),
};
for (const file of Object.values(files)) await writeFile(file, png);
const markdown = [
  'Üç pano hazır:',
  files.bare,
  files.bareSpaced,
  `![Ⓐ Uyanan Robot](${files.marked})`,
  `![Ⓑ Boşluklu](<${files.markedSpaced}>)`,
  'Hangisi olsun?',
].join('\n\n');
const names = ['nihai-konsept-pano.png', 'Ekran alani-174057-85872cd4.png', 'Ⓐ Uyanan Robot', 'Ⓑ Boşluklu'];
let service, browser;
try {
  service = await createService({ repo, uiDir: process.env.ATOLYE_TEST_UI || path.join(root, 'dist'), stateDir: path.join(base, 'state'), mcpOptions: { home: path.join(base, 'home'), env: {} }, guiBinary: () => ({ file: process.execPath, args: [path.join(here, 'fake-claude.mjs')] }) });
  await service.sessions.create({ agent: 'claude', view: 'gui', name: 'Windows resim yolu denemesi', cwd: repo });
  browser = await chromium.launch({ headless: true, channel: process.env.ATOLYE_TEST_BROWSER || 'msedge' });
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } }); page.setDefaultTimeout(10000);
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await page.goto(`${service.urls.workspace}#/sohbetler`);
  await page.locator('.ac-input-row textarea').fill(`echo:${markdown}`);
  await page.locator('.ac-input-row textarea').press('Enter');
  const reply = page.locator('.agent-row.assistant .agent-markdown').filter({ hasText: 'Hangisi olsun?' });
  await reply.waitFor();
  for (const name of names) {
    await page.waitForFunction(label => [...document.querySelectorAll('.agent-row.assistant .chat-image img')].some(img => img.alt === label && img.complete && img.naturalWidth > 0), name)
      .catch(async error => { await page.screenshot({ path: path.join(base, 'hata.png'), fullPage: true }); throw new Error(`Picture not shown: ${name} (${path.join(base, 'hata.png')})\n${error.message}`); });
  }
  assert.equal(await reply.locator('.chat-image-error').count(), 0);
  await page.screenshot({ path: path.join(base, 'sohbet-windows-resimleri.png'), fullPage: true });
  assert.deepEqual(errors, []);
  console.log(`Chat Windows images UI passed: bare path lines and ![](C:\\...) with spaces and Turkish letters. Screenshot: ${path.join(base, 'sohbet-windows-resimleri.png')}`);
} finally { await browser?.close(); await service?.close(); }
