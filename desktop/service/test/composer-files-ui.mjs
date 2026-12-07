// Files in a chat's message box in a real browser: they add up and stay through another screen, another chat
// and a reload; a screenshot sent from elsewhere joins them; the shelf adds several at once and its dialog opens
// on the screenshots folder; the picker offers the chat at work and the most recently used first.
// Run after a UI build (npm run build, or ATOLYE_TEST_UI). Fake agent; no AI is called.
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createService } from '../server.mjs';

const here = path.dirname(fileURLToPath(import.meta.url)), root = path.resolve(here, '../../..');
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a4b40000000049454e44ae426082', 'hex');
await mkdir(path.join(root, '.cache'), { recursive: true });
const base = await mkdtemp(path.join(root, '.cache/composer-files-ui-')), repo = path.join(base, 'repo');
const day = path.join(repo, 'inbox/attachments/2026-11-05');
await mkdir(day, { recursive: true }); await mkdir(path.join(repo, 'workspace'), { recursive: true });
await writeFile(path.join(repo, 'workspace/workspace.json'), '{"entities":[]}');
const shot = async name => { const file = path.join(day, name); await writeFile(file, PNG); return file; };
const [first, second, third, fourth] = await Promise.all(['Ekran alani 1.png', 'Ekran alani 2.png', 'Ekran alani 3.png', 'Ekran alani 4.png'].map(shot));
const natives = [];
let service, browser, captured;
try {
  service = await createService({ repo, uiDir: process.env.ATOLYE_TEST_UI || path.join(root, 'dist'), stateDir: path.join(base, 'state'), mcpOptions: { home: path.join(base, 'home'), env: {} }, native: event => natives.push(event),
    guiBinary: () => ({ file: process.execPath, args: [path.join(here, 'fake-claude.mjs')] }), regionCapture: async () => { captured = await shot('Ekran alani yeni.png'); return { path: captured, name: path.basename(captured) }; } });
  const main = await service.sessions.create({ agent: 'claude', view: 'gui', name: 'Ana sohbet', cwd: repo });
  const other = await service.sessions.create({ agent: 'claude', view: 'gui', name: 'Öbür sohbet', cwd: repo });
  const call = async (route, data) => {
    const response = await fetch(`${service.origin}/api${route}`, { method: 'POST', headers: { Authorization: `Bearer ${service.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
    assert.ok(response.ok, await response.clone().text());
    return response.json();
  };
  browser = await chromium.launch({ headless: true, channel: process.env.ATOLYE_TEST_BROWSER || 'msedge' });
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } }); page.setDefaultTimeout(15000);
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await call(`/sessions/${main.id}/focus`, {});
  await page.goto(`${service.urls.workspace}#/sohbetler`);
  const box = page.locator('.ac-input-row textarea'), images = page.locator('.ac-attachments img');
  const has = count => images.nth(count - 1).waitFor().then(async () => assert.equal(await images.count(), count));
  await box.waitFor();

  // The shelf: several at once, one already there cannot be ticked again; the chat stays in view.
  await page.getByRole('button', { name: 'Ekran görüntülerinden seç', exact: true }).click();
  const shelf = page.getByRole('dialog', { name: 'Ekran görüntülerinden seç', exact: true });
  await shelf.getByRole('button', { name: 'Ekran alani 1', exact: false }).click();
  await shelf.getByRole('button', { name: 'Ekran alani 2', exact: false }).click();
  await shelf.getByRole('button', { name: '2 görseli ekle', exact: true }).click();
  await has(2);
  await page.getByRole('button', { name: 'Ekran görüntülerinden seç', exact: true }).click();
  await shelf.locator('.ac-shot').first().waitFor();
  assert.equal(await shelf.locator('.ac-shot:disabled').count(), 2, 'What is already in the box is marked.');

  // The system's dialog opens on the newest day's folder.
  await shelf.getByRole('button', { name: 'Klasörden seç…', exact: true }).click();
  await assert.doesNotReject(async () => { for (let wait = 0; wait < 100 && !natives.some(event => event.type === 'pick-files'); wait++) await new Promise(resolve => setTimeout(resolve, 50)); });
  const request = natives.find(event => event.type === 'pick-files');
  assert.equal(path.resolve(request.start), path.resolve(day));
  await page.evaluate(detail => window.dispatchEvent(new CustomEvent('atolye-picked-files', { detail })), { requestId: request.requestId, paths: [third] });
  await has(3);

  // Another screen: nothing is lost, and a screenshot sent there with a request joins what was waiting.
  await page.evaluate(() => { location.hash = '#/ekran-goruntuleri'; });
  await page.locator('.ss-screen').waitFor();
  await call(`/sessions/${main.id}/snap`, { paths: [fourth], text: 'Bunu düzelt', submit: false });
  await page.evaluate(() => { location.hash = '#/sohbetler'; });
  await has(4);
  assert.equal(await box.inputValue(), 'Bunu düzelt');

  // Another chat and back, then a restart of the window.
  await call(`/sessions/${other.id}/focus`, {});
  await page.waitForFunction(() => !document.querySelector('.ac-attachments img'));
  await call(`/sessions/${main.id}/focus`, {});
  await has(4);
  await page.reload();
  await has(4);

  // Removed stays removed; sent leaves the box empty, for good.
  await page.locator('.ac-attachment').first().getByRole('button', { name: 'Kaldır', exact: true }).click();
  await page.waitForFunction(() => document.querySelectorAll('.ac-attachments img').length === 3);
  await new Promise(resolve => setTimeout(resolve, 300));
  await page.reload();
  await has(3);
  assert.ok(!(await images.first().getAttribute('alt')).includes('Ekran alani 1'), 'The removed one does not come back.');
  await box.fill('Gönderiyorum');
  await box.press('Enter');
  await page.waitForFunction(() => !document.querySelector('.ac-attachments img'));
  await new Promise(resolve => setTimeout(resolve, 300));
  await page.reload();
  await box.waitFor();
  await new Promise(resolve => setTimeout(resolve, 500));
  assert.equal(await images.count(), 0, 'A sent file does not wait again.');

  // The picker from another screen, with no chat typed in on this computer: the chat at work comes first and is chosen, then by last use.
  const old = await service.sessions.create({ agent: 'claude', view: 'gui', name: 'Eski sohbet', cwd: repo });
  const busy = await service.sessions.create({ agent: 'claude', view: 'gui', name: 'Çalışan sohbet', cwd: repo });
  const items = service.sessions.items;
  items.get(old.id).lastInputAt = '2020-01-01T00:00:00.000Z';
  Object.assign(items.get(main.id), { activity: 'idle', lastInputAt: new Date().toISOString() });
  Object.assign(items.get(busy.id), { status: 'running', activity: 'working', lastInputAt: '2021-01-01T00:00:00.000Z' });
  const fresh = await (await browser.newContext({ viewport: { width: 1400, height: 900 } })).newPage(); fresh.setDefaultTimeout(15000);
  fresh.on('pageerror', error => errors.push(error.message));
  await fresh.goto(`${service.urls.workspace}#/ekran-goruntuleri`);
  await fresh.locator('.ss-screen').waitFor();
  await fresh.keyboard.press('Control+Shift+S');
  const picker = fresh.getByRole('dialog', { name: 'Ekran görüntüsü nereye gitsin?' });
  await picker.waitFor();
  const radios = picker.getByRole('radio');
  const names = await radios.allInnerTexts();
  assert.ok(names[0].includes('Çalışan sohbet'), `At work first: ${names}`);
  assert.equal(await radios.first().getAttribute('aria-checked'), 'true', 'And chosen.');
  assert.ok(names[1].includes('Ana sohbet'), `Then the last used: ${names}`);
  assert.ok(names.at(-1).includes('Eski sohbet'), `The oldest last: ${names}`);
  assert.deepEqual(errors, []);
  console.log('composer files UI test passed.');
} finally {
  await browser?.close();
  await service?.close?.();
}
process.exit(0);
