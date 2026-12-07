// Deleting a chat, as the user does it: the window lists what it left behind with nothing ticked, Cancel keeps the
// chat, and only the ticked file goes while the conversation record goes unasked. A chat that left nothing is
// deleted without the window.
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { access, mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createService } from '../server.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
await mkdir(path.join(root, '.cache'), { recursive: true });
const repo = await mkdtemp(path.join(root, '.cache/chat-leftovers-ui-'));
const exists = file => access(file).then(() => true, () => false);
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M/wHwAEAQH/7yMK/gAAAABJRU5ErkJggg==', 'base64');
const day = path.join(repo, 'inbox/attachments/2026-11-05');
await mkdir(day, { recursive: true });
const kept = path.join(day, 'Mescit konsept.png'), dropped = path.join(day, 'Deneme.png');
await writeFile(kept, png); await writeFile(dropped, Buffer.concat([png, Buffer.from([0])]));
await mkdir(path.join(repo, 'project/Assets'), { recursive: true });
await writeFile(path.join(repo, 'project/Assets/mescit.png'), png);
const home = path.join(repo, 'claude-home');
process.env.CLAUDE_CONFIG_DIR = home;
const record = path.join(home, 'projects', path.join(repo, 'project').replace(/[^a-zA-Z0-9]/g, '-'), 'native-left-0.jsonl');
await mkdir(path.dirname(record), { recursive: true });
await writeFile(record, '{}\n');
const chats = ['Mescit', 'Boş sohbet'].map((name, i) => ({ id: `left-${i}`, nativeId: `native-left-${i}`, hasConversation: true, name, agent: 'claude', view: 'gui', cwd: path.join(repo, 'project'), open: false, tabOrder: i, createdAt: `2026-10-0${i + 1}T10:00:00Z`, updatedAt: `2026-10-0${i + 1}T10:00:00Z` }));
await mkdir(path.join(repo, 'workspace'));
await writeFile(path.join(repo, 'workspace/workspace.json'), '{"entities":[]}');
await mkdir(path.join(repo, '.atolye-durum/gui'), { recursive: true });
await writeFile(path.join(repo, '.atolye-durum/sessions.json'), JSON.stringify(chats));
await writeFile(path.join(repo, '.atolye-durum/gui/left-0.json'), JSON.stringify({ messages: [{ id: 'm', role: 'user', text: `${kept} ve ${dropped}`, blocks: [] }] }));
let service, browser;
try {
  service = await createService({ repo, uiDir: path.join(root, 'dist'), mcpOptions: { home: repo, env: {} }, leftoverOptions: { recycle: files => Promise.all(files.map(file => rm(file))) } });
  browser = await chromium.launch({ headless: true, channel: process.env.ATOLYE_TEST_BROWSER || 'msedge' });
  const page = await browser.newPage({ viewport: { width: 1400, height: 800 } });
  page.setDefaultTimeout(8000);
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await page.goto(`${service.urls.workspace}#/sohbetler`);
  await page.locator('.side-nav-item').filter({ hasText: 'Geçmiş' }).click();
  const history = page.locator('.chat-history');
  const remove = async name => {
    await history.getByRole('button', { name: `${name} sohbetini sil` }).click();
    await history.getByRole('button', { name: 'Silmek için tekrar tıklayın' }).click();
  };

  await remove('Mescit');
  const dialog = page.getByRole('dialog', { name: 'Sohbeti sil' });
  await dialog.getByRole('checkbox', { name: 'Mescit konsept.png' }).waitFor();
  assert.equal(await dialog.getByRole('checkbox', { checked: true }).count(), 0, 'nothing starts ticked');
  await dialog.locator('.leftover-row', { hasText: 'Mescit konsept.png' }).getByText('Projede kopyası var').waitFor();
  assert.equal(await dialog.locator('.leftover-row', { hasText: 'Deneme.png' }).getByText('Projede kopyası var').count(), 0);
  await page.screenshot({ path: path.join(repo, 'leftovers.png') });

  await dialog.getByRole('button', { name: 'Vazgeç' }).click();
  await dialog.waitFor({ state: 'detached' });
  assert.ok(service.sessions.items.has('left-0'), 'Cancel keeps the chat');
  assert.equal(await exists(record), true, 'and its conversation record');

  await remove('Mescit');
  await dialog.getByRole('checkbox', { name: 'Deneme.png' }).check();
  await dialog.getByRole('button', { name: /Sohbeti ve 1 öğeyi sil/ }).click();
  await dialog.waitFor({ state: 'detached' });
  assert.equal(service.sessions.items.has('left-0'), false);
  assert.equal(await exists(dropped), false, 'the ticked picture goes');
  assert.equal(await exists(kept), true, 'the unticked picture stays');
  assert.equal(await exists(record), false, 'the conversation record goes unasked');

  await remove('Boş sohbet');
  await history.locator('.history-trash-filter', { hasText: 'Çöp kutusu (2)' }).waitFor();
  assert.equal(service.sessions.items.has('left-1'), false);
  assert.deepEqual(errors, []);
  console.log(`Chat leftovers UI passed (screenshot: ${path.join(repo, 'leftovers.png')}).`);
} finally {
  await browser?.close(); await service?.close();
}
