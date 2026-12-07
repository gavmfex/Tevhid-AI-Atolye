// History's trash and selection, as the user uses them: tick two chats, move them to the trash, bring one
// back, then clear the other for good. Closed visual chats only, so no agent is started.
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createService } from '../server.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
await mkdir(path.join(root, '.cache'), { recursive: true });
const repo = await mkdtemp(path.join(root, '.cache/chat-trash-ui-'));
const chats = ['Menü düzeni', 'Ses ayarı', 'Harita'].map((name, i) => ({ id: `trash-${i}`, name, agent: 'claude', view: 'gui', cwd: repo, open: false, tabOrder: i, createdAt: `2026-10-0${i + 1}T10:00:00Z`, updatedAt: `2026-10-0${i + 1}T10:00:00Z` }));
await mkdir(path.join(repo, 'workspace'));
await writeFile(path.join(repo, 'workspace/workspace.json'), '{"entities":[]}');
await mkdir(path.join(repo, '.atolye-durum'));
await writeFile(path.join(repo, '.atolye-durum/sessions.json'), JSON.stringify(chats));
let service, browser;
try {
  service = await createService({ repo, uiDir: path.join(root, 'dist'), mcpOptions: { home: repo, env: {} } });
  browser = await chromium.launch({ headless: true, channel: process.env.ATOLYE_TEST_BROWSER || 'msedge' });
  const page = await browser.newPage({ viewport: { width: 1400, height: 800 } });
  page.setDefaultTimeout(6000);
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await page.goto(`${service.urls.workspace}#/sohbetler`);
  await page.locator('.side-nav-item').filter({ hasText: 'Geçmiş' }).click();
  const history = page.locator('.chat-history');
  await history.getByRole('button', { name: 'Seç', exact: true }).click();
  await history.getByRole('checkbox', { name: 'Menü düzeni sohbetini seç' }).check();
  await history.locator('.history-open').filter({ hasText: 'Ses ayarı' }).click();
  const remove = history.locator('.history-bulk .danger');
  await remove.click();
  await history.getByText('Silmek için tekrar tıklayın').waitFor();
  await remove.click();
  await history.locator('.history-trash-filter', { hasText: 'Çöp kutusu (2)' }).waitFor();
  assert.deepEqual(service.sessions.list().map(chat => chat.name), ['Harita']);

  await history.locator('.history-trash-filter').click();
  await history.getByText(/silindi · .* temizlenecek/).first().waitFor();
  await page.screenshot({ path: path.join(repo, 'trash.png') });
  await history.getByRole('button', { name: 'Menü düzeni sohbetini geri getir' }).click();
  await history.locator('.history-trash-filter', { hasText: 'Çöp kutusu (1)' }).waitFor();
  assert.equal(service.sessions.items.get('trash-0')?.name, 'Menü düzeni');

  await history.getByRole('button', { name: 'Seç', exact: true }).click();
  await history.getByRole('button', { name: 'Tümünü seç', exact: true }).click();
  await remove.click(); await remove.click();
  await history.getByText('Çöp kutusu boş.').waitFor();
  assert.equal(service.sessions.trashList().length, 0);
  assert.deepEqual(errors, []);
  console.log(`Chat trash UI passed (screenshot: ${path.join(repo, 'trash.png')}).`);
} finally {
  await browser?.close(); await service?.close();
}
