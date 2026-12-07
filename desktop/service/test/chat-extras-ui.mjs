// The last pieces of Claude Code's chat: the shortcut list (Ctrl+/) and the menu keys, waiting out the usage limit
// and carrying on by itself, and the line on what happened while the user was away. Fake Claude Code, a home of
// its own. CHAT_EXTRAS_SHOTS=<folder> keeps screenshots; ATOLYE_TEST_UI points at another UI build.
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createService } from '../server.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../..');
await mkdir(path.join(root, '.cache'), { recursive: true });
const base = await mkdtemp(path.join(root, '.cache/chat-extras-ui-'));
const repo = path.join(base, 'repo'), home = path.join(base, 'home'), game = path.join(base, 'Oyun');
await mkdir(path.join(repo, 'workspace'), { recursive: true }); await mkdir(game, { recursive: true });
await writeFile(path.join(repo, 'workspace/workspace.json'), '{"entities":[]}');
const shots = process.env.CHAT_EXTRAS_SHOTS;
let step = 0;
const shot = async (page, name) => { if (shots) { await mkdir(shots, { recursive: true }); await page.screenshot({ path: path.join(shots, `${String(++step).padStart(2, '0')}-${name}.png`) }); } };

let service, browser;
try {
  service = await createService({ repo, uiDir: process.env.ATOLYE_TEST_UI || path.join(root, 'dist'), mcpOptions: { home, env: {} }, guiBinary: () => ({ file: process.execPath, args: [path.join(here, 'fake-claude.mjs')] }) });
  const chat = await service.sessions.create({ agent: 'claude', view: 'gui', name: 'Sınır', cwd: game });
  browser = await chromium.launch({ headless: true, channel: process.env.ATOLYE_TEST_BROWSER || 'msedge' });
  const page = await (await browser.newContext({ viewport: { width: 1400, height: 860 } })).newPage(); page.setDefaultTimeout(10000);
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await page.goto(`${service.urls.workspace}#/sohbetler`);
  const box = page.locator('.ac-input-row textarea');

  // Ctrl+/ lists the keys; the menu keys open the composer's menus.
  await box.focus(); await page.keyboard.press('Control+/');
  const keys = page.locator('.chat-keys');
  await keys.locator('dt').filter({ hasText: 'Model menüsü' }).waitFor();
  await shot(page, 'kisayollar');
  await page.keyboard.press('Escape'); await keys.waitFor({ state: 'detached' });
  await box.focus(); await page.keyboard.press('Control+Shift+M');
  await page.locator('.ac-anchor.open .ac-pop').waitFor();
  await page.keyboard.press('Escape');
  await page.locator('.ac-anchor.open').waitFor({ state: 'detached' });

  // The usage limit: the chat waits, says when it goes on, and carries on by itself.
  await box.fill('limit-me'); await box.press('Enter');
  const limit = page.locator('.agent-limit');
  await limit.filter({ hasText: 'Kullanım sınırı doldu' }).waitFor();
  await shot(page, 'kullanim-siniri');
  await page.locator('.agent-markdown').filter({ hasText: 'Kaldığım yerden devam ediyorum.' }).waitFor({ timeout: 15000 });
  await limit.waitFor({ state: 'detached' });
  assert.ok(await page.locator('.agent-row.user').filter({ hasText: 'Kullanım sınırı açıldı' }).count(), 'it sent "carry on" itself');

  // Back after a long break: one line on what happened meanwhile.
  await page.evaluate(id => { const all = JSON.parse(localStorage.getItem('atolye.chat.seen') || '{}'); all[id] = Date.now() - 2 * 3600000; localStorage.setItem('atolye.chat.seen', JSON.stringify(all)) }, chat.id);
  await page.reload();
  const recap = page.locator('.agent-recap');
  await recap.filter({ hasText: 'Sen yokken:' }).waitFor();
  assert.match(await recap.innerText(), /tur bitti\. Son durum: Kaldığım yerden devam ediyorum\./);
  await shot(page, 'sen-yokken');
  assert.deepEqual(errors, []);
  console.log('Chat extras UI passed.');
} finally {
  await browser?.close();
  await service?.close();
}
