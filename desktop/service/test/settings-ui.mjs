// Settings in a real browser: a screen of its own with categories on the left, one category at a time,
// a search across every category, a "Saved" mark after a change and the tools moved to the sidebar foot.
// Run after a UI build (npm run build, or ATOLYE_UI_DIR). No AI is called.
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, cp } from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createService } from '../server.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const uiDir = path.resolve(process.env.ATOLYE_UI_DIR || path.join(root, 'dist'));
await mkdir(path.join(root, '.cache'), { recursive: true });
const repo = await mkdtemp(path.join(root, '.cache/settings-ui-'));
for (const dir of ['workspace', 'inbox']) await mkdir(path.join(repo, dir), { recursive: true });
await writeFile(path.join(repo, 'workspace/workspace.json'), JSON.stringify({ entities: [] }));
if (uiDir !== path.join(root, 'dist')) await cp(path.join(root, 'public/assets'), path.join(uiDir, 'assets'), { recursive: true });
// Atölye Cepte listens on a free port here, never on the installed Workshop's.
const phonePort = await new Promise(resolve => { const probe = net.createServer().listen(0, '127.0.0.1', () => { const { port } = probe.address(); probe.close(() => resolve(port)); }); });
const service = await createService({ repo, uiDir, mcpOptions: { home: path.join(repo, 'fake-home'), env: {} }, mobileOptions: { port: phonePort, tailscale: async () => ({ name: 'masaustu.tail1a2b.ts.net' }) } });

let browser;
try {
  browser = await chromium.launch({ headless: true, channel: process.env.ATOLYE_TEST_BROWSER || 'msedge' });
  const page = await (await browser.newContext({ viewport: { width: 1400, height: 900 } })).newPage(); page.setDefaultTimeout(10000);
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await page.goto(`${service.urls.workspace}#/`);
  await page.locator('.desktop-root').waitFor();

  await page.locator('.ws-foot').getByRole('button', { name: 'Ayarlar', exact: true }).click();
  const screen = page.getByRole('dialog', { name: 'Ayarlar' });
  await screen.waitFor();
  const nav = screen.getByRole('navigation', { name: 'Ayar bölümleri' });
  assert.deepEqual(await nav.getByRole('button').allInnerTexts(), ['Genel', 'Sohbetler', 'Etiketler', 'Yapay zeka', 'İş türleri', 'Sesli asistan', 'Terminal', 'Windows', 'Telefon', 'Proje']);
  assert.equal(await screen.locator('section').count(), 1, 'one category at a time');
  assert.equal(await screen.locator('section h3').innerText(), 'Genel');
  if (process.env.SETTINGS_SHOT) await page.screenshot({ path: path.join(process.env.SETTINGS_SHOT, 'genel.png') });

  await nav.getByRole('button', { name: 'Sohbetler' }).click();
  assert.equal(await screen.locator('section h3').innerText(), 'Sohbetler');
  const bypass = screen.locator('.settings-danger').getByRole('switch');
  assert.equal(await bypass.count(), 1, 'the bypass switch stands apart in the warning box');
  assert.equal(await bypass.isChecked(), true, 'chats start with full access by default (2026-11-24)');
  await bypass.click();
  await screen.getByRole('status').getByText('Kaydedildi').waitFor();
  if (process.env.SETTINGS_SHOT) await page.screenshot({ path: path.join(process.env.SETTINGS_SHOT, 'sohbetler.png') });

  // Telefon (Atölye Cepte): the switch waits for a PIN; a PIN, then on, shows the port, the address and the command.
  await nav.getByRole('button', { name: 'Telefon' }).click();
  const phoneSwitch = screen.getByRole('switch', { name: /telefonda aç/ });
  assert.equal(await phoneSwitch.isDisabled(), true, 'No PIN, no switch.');
  await screen.locator('.mobile-pin-field input').fill('48291');
  assert.equal(await screen.getByRole('button', { name: 'PIN belirle' }).isDisabled(), true, 'Five digits are too few.');
  await screen.locator('.mobile-pin-field input').fill('482913');
  await screen.getByRole('button', { name: 'PIN belirle' }).click();
  await screen.getByRole('button', { name: 'PIN’i değiştir' }).waitFor();
  await phoneSwitch.click();
  await screen.getByText(String(phonePort), { exact: false }).first().waitFor();
  await screen.getByText('https://masaustu.tail1a2b.ts.net').waitFor();
  await screen.getByText(`tailscale serve --bg ${phonePort}`).waitFor();
  if (process.env.SETTINGS_SHOT) await page.screenshot({ path: path.join(process.env.SETTINGS_SHOT, 'telefon.png') });
  await phoneSwitch.click();

  // Search finds a row in another category and hides the others.
  await screen.getByRole('searchbox', { name: 'Ayarlarda ara' }).fill('bildirim');
  assert.equal(await screen.locator('section').count(), 1);
  assert.equal(await screen.locator('section h3').innerText(), 'Windows');
  assert.equal(await screen.locator('.setting-row').count(), 1);
  await screen.getByRole('searchbox').fill('qqqq');
  await screen.getByText('“qqqq” ile eşleşen ayar yok.').waitFor();
  await page.keyboard.press('Escape');
  assert.equal(await screen.getByRole('searchbox').inputValue(), '', 'Esc clears the search first');
  await page.keyboard.press('Escape');
  await screen.waitFor({ state: 'detached' });
  await page.reload(); await page.locator('.desktop-root').waitFor();
  await page.locator('.ws-foot').getByRole('button', { name: 'Ayarlar', exact: true }).click();
  await nav.getByRole('button', { name: 'Sohbetler' }).click();
  assert.equal(await bypass.isChecked(), false, 'the change was saved');
  await page.keyboard.press('Escape');
  await screen.waitFor({ state: 'detached' });

  // The tools now live in the sidebar foot.
  await page.locator('.ws-foot').getByRole('button', { name: 'Araçlar' }).click();
  const tools = page.locator('.ws-foot').getByRole('menu');
  assert.equal(await tools.getByRole('menuitem').count(), 5);
  await tools.getByRole('menuitem', { name: 'MCP' }).click();
  await tools.waitFor({ state: 'detached' });
  assert.deepEqual(errors, []);
  console.log('Settings UI checks passed.');
} catch (error) {
  console.error(error); process.exitCode = 1;
} finally {
  await browser?.close();
  await service.close();
}
