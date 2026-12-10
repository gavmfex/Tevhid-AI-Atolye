// Goal mode and chat-to-chat messages in a real browser (2026-12-10): + › Hedef belirle opens the goal form, the goal's
// bar shows its turns and ends on its own; "@Öbür-sohbet …" at the start of the box sends the text to that chat; the
// chat list shows who stopped a chat. Run after a UI build (npm run build, or ATOLYE_TEST_UI). Fake agent; no AI is called.
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createService } from '../server.mjs';

const here = path.dirname(fileURLToPath(import.meta.url)), root = path.resolve(here, '../../..');
await mkdir(path.join(root, '.cache'), { recursive: true });
const base = await mkdtemp(path.join(root, '.cache/chat-goal-ui-')), repo = path.join(base, 'repo');
await mkdir(path.join(repo, 'workspace'), { recursive: true });
await writeFile(path.join(repo, 'workspace/workspace.json'), '{"entities":[]}');
let service, browser;
const until = async (check, timeout = 10000) => { const end = Date.now() + timeout; while (!(await check())) { if (Date.now() > end) throw new Error('Timed out'); await new Promise(resolve => setTimeout(resolve, 50)); } };
try {
  service = await createService({ repo, uiDir: process.env.ATOLYE_TEST_UI || path.join(root, 'dist'), stateDir: path.join(base, 'state'), mcpOptions: { home: path.join(base, 'home'), env: {} },
    guiBinary: () => ({ file: process.execPath, args: [path.join(here, 'fake-claude.mjs')] }) });
  const main = await service.sessions.create({ agent: 'claude', view: 'gui', name: 'Ana sohbet', cwd: repo });
  const other = await service.sessions.create({ agent: 'claude', view: 'gui', name: 'Öbür sohbet', cwd: repo });
  const call = async (route, data) => {
    const response = await fetch(`${service.origin}/api${route}`, { method: data ? 'POST' : 'GET', headers: { Authorization: `Bearer ${service.token}`, 'Content-Type': 'application/json' }, ...(data ? { body: JSON.stringify(data) } : {}) });
    assert.ok(response.ok, await response.clone().text());
    return response.json();
  };
  browser = await chromium.launch({ headless: true, channel: process.env.ATOLYE_TEST_BROWSER || 'msedge' });
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } }); page.setDefaultTimeout(15000);
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await call(`/sessions/${main.id}/focus`, {});
  await page.goto(`${service.urls.workspace}#/sohbetler`);
  const box = page.locator('.ac-input-row textarea');
  await box.waitFor();

  // + › Hedef belirle: the form starts Claude Code's /goal with the turn clause; the bar shows it and ends with the turn.
  await page.getByRole('button', { name: 'Ekle', exact: true }).click();
  await page.getByRole('menu').getByRole('button', { name: /Hedef belirle/ }).click();
  const form = page.getByRole('form', { name: 'Hedef belirle' });
  await form.getByRole('textbox', { name: 'Bitti sayılır' }).fill('testler geçsin goal-loops:2');
  await form.getByRole('spinbutton', { name: 'Tur sınırı' }).fill('5');
  await form.getByRole('button', { name: 'Hedefi başlat' }).click();
  await page.locator('.goal-chip').waitFor();
  await until(async () => (await call(`/gui/${main.id}`)).goal?.state === 'done');
  await page.locator('.goal-chip', { hasText: 'Hedef bitti' }).waitFor();
  assert.match(await page.locator('.goal-chip .goal-turns').textContent(), /2\/5 tur/);
  assert.ok((await call(`/gui/${main.id}`)).messages.some(message => message.text === '/goal testler geçsin goal-loops:2 (ya da 5 turdan sonra dur)'));

  // "@Öbür" offers the chat first; the message goes there and this chat says so.
  await box.click(); await box.fill('@Öbür');
  await page.locator('.ac-mention-chat', { hasText: 'Öbür sohbet' }).click();
  assert.equal(await box.inputValue(), '@Öbür-sohbet ');
  await box.pressSequentially('echo:Kapı ölçüsü 2 m');
  await box.press('Enter');
  await page.locator('.ac-relayed', { hasText: 'Öbür sohbet sohbetine gönderildi.' }).waitFor();
  await until(async () => (await call(`/gui/${other.id}`)).messages.some(message => message.text === '[Ana sohbet sohbetinden, kullanıcı yazdı] echo:Kapı ölçüsü 2 m'));
  assert.ok(!(await call(`/gui/${main.id}`)).messages.some(message => message.text?.includes('Kapı ölçüsü')), 'The text did not go to this chat.');

  // Who stopped a chat shows on its row.
  await call(`/gui/${other.id}/send`, { text: 'interrupt-me' });
  await until(async () => (await call(`/gui/${other.id}`)).working);
  await service.sessions.input(other.id, '\x03', { stopBy: { kind: 'beyin', id: 'x', name: 'Beyin' } });
  await until(async () => !(await call(`/gui/${other.id}`)).working);
  await until(async () => /Beyin durdurdu/.test(await page.locator('.side-chat-open', { hasText: 'Öbür sohbet' }).getAttribute('title') || ''));
  assert.deepEqual(errors, []);
  console.log('chat-goal-ui: ok');
} finally {
  await browser?.close();
  await service?.close();
}
