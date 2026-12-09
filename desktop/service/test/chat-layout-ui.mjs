// A real service restart changes its port, so browser-local storage alone cannot pass this regression.
import { chromium, expect } from '@playwright/test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createService } from '../server.mjs';

const here = path.dirname(fileURLToPath(import.meta.url)), root = path.resolve(here, '../../..');
await mkdir(path.join(root, '.cache'), { recursive: true });
const base = await mkdtemp(path.join(root, '.cache/chat-layout-ui-'));
const repo = path.join(base, 'repo'), home = path.join(base, 'home'), game = path.join(base, 'Oyun');
await mkdir(path.join(repo, 'workspace'), { recursive: true }); await mkdir(game, { recursive: true });
await writeFile(path.join(repo, 'workspace/workspace.json'), '{"entities":[]}');
const options = { repo, uiDir: process.env.ATOLYE_TEST_UI || path.join(root, 'dist'), mcpOptions: { home, env: {} }, guiBinary: () => ({ file: process.execPath, args: [path.join(here, 'fake-claude.mjs')] }) };
const file = path.join(repo, '.atolye-durum/chat-layout.json');
const disk = async () => JSON.parse(await readFile(file, 'utf8').catch(() => '{"layout":{"folders":[],"homes":{}}}')).layout;
const folder = (page, name) => page.locator('.side-folder').filter({ has: page.locator('.side-group-toggle', { hasText: name }) });
const contextOptions = { viewport: { width: 1400, height: 860 } };
let service, browser;
try {
  service = await createService(options);
  const first = await service.sessions.create({ agent: 'claude', view: 'gui', name: 'Bir', cwd: game });
  const second = await service.sessions.create({ agent: 'claude', view: 'gui', name: 'İki', cwd: game });
  const place = game.replace(/\\/g, '/').toLowerCase();
  const legacy = { folders: [{ id: 'legacy', place, title: 'Eski grup', glyph: 'label:bug', color: '#f28c28' }], homes: { [first.id]: 'legacy' }, order: { legacy: [first.id] } };
  browser = await chromium.launch({ headless: true, channel: process.env.ATOLYE_TEST_BROWSER || 'msedge' });
  const oldContext = await browser.newContext(contextOptions);
  await oldContext.addInitScript(value => localStorage.setItem('atolye.chatSidebar.layout', JSON.stringify(value)), legacy);
  const page = await oldContext.newPage();
  const errors = []; page.on('pageerror', error => { errors.push(error.message); console.error(error.stack); });
  await page.goto(`${service.urls.workspace}#/sohbetler`);
  await folder(page, 'Eski grup').waitFor();
  await expect.poll(async () => (await disk()).homes[first.id]).toBe('legacy');
  assert.equal((await fetch(`${service.origin}/api/chat-layout`)).status, 401, 'layout is private');

  // An empty group and all its appearance choices must persist too.
  await page.locator('.side-group-create').click();
  const creation = page.getByRole('dialog', { name: 'Yeni sohbet grubu', exact: true });
  await creation.locator('input[required]').fill('Boş grup');
  await creation.locator('[data-glyph="label:palette"]').click();
  await creation.getByRole('button', { name: 'Grubu oluştur', exact: true }).click();
  await expect.poll(async () => (await disk()).folders.length).toBe(2);

  // Another browser context has no local cache and sees the shared disk-backed groups.
  const otherContext = await browser.newContext(contextOptions), other = await otherContext.newPage();
  await other.goto(`${service.urls.workspace}#/sohbetler`);
  await folder(other, 'Eski grup').waitFor();
  await folder(other, 'Boş grup').waitFor();
  await folder(other, 'Eski grup').getByRole('button', { name: 'Eski grup grubunu düzenle', exact: true }).click();
  const editor = other.getByRole('dialog', { name: 'Grup ayarları', exact: true });
  await editor.locator('input[required]').fill('Karakterler');
  await editor.getByRole('button', { name: 'Değişiklikleri kaydet', exact: true }).click();
  await folder(page, 'Karakterler').waitFor();
  await expect.poll(async () => (await disk()).folders[0].title).toBe('Karakterler');

  // Saving recovers from a temporary failure and reports that the first write did not succeed.
  let refused = false;
  await other.route('**/api/chat-layout', route => {
    if (route.request().method() === 'POST' && !refused) { refused = true; return route.fulfill({ status: 503, json: { error: 'Temporary test failure' } }); }
    return route.continue();
  });
  await folder(other, 'Boş grup').getByRole('button', { name: 'Boş grup grubunu düzenle', exact: true }).click();
  await editor.locator('input[required]').fill('Sesler');
  await editor.getByRole('button', { name: 'Değişiklikleri kaydet', exact: true }).click();
  await other.getByText('Sohbet grupları kaydedilemedi. Bağlantı düzelene kadar Atölye’yi açık tut.', { exact: true }).waitFor();
  await expect.poll(async () => (await disk()).folders.some(item => item.title === 'Sesler'), { timeout: 10000 }).toBe(true);
  await folder(page, 'Sesler').waitFor();

  // Empty groups stay visible when all project chats are pinned.
  for (const chat of [first, second]) {
    const response = await fetch(`${service.origin}/api/sessions/${chat.id}`, { method: 'PATCH', headers: { Authorization: `Bearer ${service.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ pinned: true }) });
    assert.equal(response.status, 200);
  }
  await folder(page, 'Karakterler').waitFor();
  await folder(page, 'Sesler').waitFor();
  await oldContext.close(); await otherContext.close();
  const previousOrigin = service.origin;
  await service.close();
  service = await createService(options);
  assert.notEqual(service.origin, previousOrigin, 'the restarted service gets a different origin');

  const cleanContext = await browser.newContext(contextOptions);
  await cleanContext.addInitScript(() => { window.layoutCacheOnStart = localStorage.getItem('atolye.chatSidebar.layout'); });
  const reopened = await cleanContext.newPage(); reopened.on('pageerror', error => errors.push(error.message));
  await reopened.goto(`${service.urls.workspace}#/sohbetler`);
  // The group with a chat survives the restart; the empty one made by hand waited only until this start.
  await folder(reopened, 'Karakterler').waitFor();
  await expect.poll(async () => (await disk()).folders.map(item => item.title)).toEqual(['Karakterler']);
  await expect(folder(reopened, 'Sesler')).toHaveCount(0);
  assert.equal(await reopened.evaluate(() => window.layoutCacheOnStart), null, 'no browser cache was carried to the new origin');
  await folder(reopened, 'Karakterler').locator('[data-glyph="label:bug"]').waitFor();
  assert.equal((await disk()).homes[first.id], 'legacy');
  assert.deepEqual(errors, []);
  console.log('Chat layout UI passed: legacy import, independent windows, retry, empty groups and full restart with a new origin that clears empty groups.');
} catch (error) { for (const context of browser?.contexts() || []) for (const page of context.pages()) console.error((await page.locator('body').innerText()).slice(0, 1800)); throw error; } finally { await browser?.close(); await service?.close(); }
