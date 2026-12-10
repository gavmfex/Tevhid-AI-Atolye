// İlk açılış tanıtımı in a real browser: hidden from automated browsers unless a test asks, four steps
// (welcome, Claude Code and Codex, the screens, a first chat), remembered once finished, and shown again
// from Settings. Run after a UI build (npm run build, or ATOLYE_UI_DIR). No AI is called.
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, cp } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createService } from '../server.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const uiDir = path.resolve(process.env.ATOLYE_UI_DIR || path.join(root, 'dist'));
await mkdir(path.join(root, '.cache'), { recursive: true });
const repo = await mkdtemp(path.join(root, '.cache/onboarding-ui-'));
for (const dir of ['workspace', 'inbox']) await mkdir(path.join(repo, dir), { recursive: true });
await writeFile(path.join(repo, 'workspace/workspace.json'), JSON.stringify({ entities: [] }));
if (uiDir !== path.join(root, 'dist')) await cp(path.join(root, 'public/assets'), path.join(uiDir, 'assets'), { recursive: true });
const service = await createService({ repo, uiDir, mcpOptions: { home: path.join(repo, 'fake-home'), env: {} } });
const tour = () => fetch(`${service.origin}/api/readiness/tour`, { headers: { Authorization: `Bearer ${service.token}` } }).then(response => response.json());

let browser;
try {
  browser = await chromium.launch({ headless: true, channel: process.env.ATOLYE_TEST_BROWSER || 'msedge' });
  assert.equal((await tour()).seen, false, 'a new computer has not seen the tour');

  // Every other UI test runs like this: no flag, so the tour stays away even though it was never seen.
  const plain = await (await browser.newContext({ viewport: { width: 1400, height: 900 } })).newPage();
  await plain.goto(`${service.urls.workspace}#/`);
  await plain.locator('.desktop-root').waitFor();
  await plain.waitForTimeout(800);
  assert.equal(await plain.locator('.ob-dialog').count(), 0, 'automated browsers do not get the tour');
  await plain.close();

  const context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  await context.addInitScript(() => localStorage.setItem('atolye.onboarding.test', '1'));
  const page = await context.newPage(); page.setDefaultTimeout(10000);
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await page.goto(`${service.urls.workspace}#/`);
  const dialog = page.getByRole('dialog', { name: 'Tanıtım' });
  await dialog.waitFor();
  assert.match(await dialog.locator('h2').innerText(), /hoş geldin/);

  await dialog.getByRole('button', { name: 'Sonraki' }).click();
  assert.equal(await dialog.locator('h2').innerText(), 'Claude Code ve Codex\'i bağla');
  await dialog.locator('.ob-agent').nth(1).waitFor({ timeout: 30000 });
  assert.deepEqual(await dialog.locator('.ob-agent b').allInnerTexts(), ['Claude Code', 'Codex']);
  for (const row of await dialog.locator('.ob-agent:not(.on)').all()) assert.ok(await row.locator('.ob-cmd code').count() >= 1, 'a missing sign-in shows its command');
  await dialog.getByRole('button', { name: 'Yeniden denetle' }).click();

  await dialog.getByRole('button', { name: 'Sonraki' }).click();
  assert.equal(await dialog.locator('h2').innerText(), 'Neler yapabilirsin');
  assert.deepEqual(await dialog.locator('.ob-screens b').allInnerTexts(), ['Ana sayfa', 'Projeler', 'Sohbetler', 'Ultra Takip', 'Yapılacaklar', 'Prototipler', 'Ekran görüntüleri', 'Yerleşik tarayıcı']);

  await dialog.getByRole('button', { name: 'Sonraki' }).click();
  assert.equal(await dialog.locator('h2').innerText(), 'İşe başla');
  await dialog.locator('[data-onboarding-chat]').click();
  await dialog.waitFor({ state: 'detached' });
  assert.equal((await tour()).seen, true, 'finishing is remembered by the service');

  await page.reload();
  await page.locator('.desktop-root').waitFor();
  await page.waitForTimeout(800);
  assert.equal(await page.locator('.ob-dialog').count(), 0, 'seen once, not shown again');

  // Settings › General shows it again; Skip closes it at any step.
  await page.locator('.ws-foot').getByRole('button', { name: 'Ayarlar', exact: true }).click();
  await page.getByRole('dialog', { name: 'Ayarlar' }).getByRole('button', { name: 'Tanıtımı yeniden göster' }).click();
  await dialog.waitFor();
  await dialog.getByRole('button', { name: 'Sonraki' }).click();
  await dialog.getByRole('button', { name: 'Atla' }).click();
  await dialog.waitFor({ state: 'detached' });
  assert.deepEqual(errors, []);
  console.log('Onboarding UI checks passed.');
} catch (error) {
  console.error(error); process.exitCode = 1;
} finally {
  await browser?.close();
  await service.close();
}
