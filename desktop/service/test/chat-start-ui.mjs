// The new-chat screen as in Claude Code: no form, the message box itself, with the place (a project,
// the Workshop, no project), the agent, permission mode and model around it. Fake Claude, own home.
// CHAT_START_SHOTS=<folder> keeps screenshots of each step; ATOLYE_TEST_UI points at another UI build.
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createService } from '../server.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../..');
await mkdir(path.join(root, '.cache'), { recursive: true });
const base = await mkdtemp(path.join(root, '.cache/chat-start-ui-'));
const repo = path.join(base, 'repo'), home = path.join(base, 'home'), game = path.join(base, 'Kale Oyunu'), scratch = path.join(home, 'Atolye', 'Projesiz');
await mkdir(path.join(repo, 'workspace'), { recursive: true }); await mkdir(path.join(repo, '.atolye-durum'), { recursive: true }); await mkdir(game, { recursive: true });
await writeFile(path.join(repo, 'workspace/workspace.json'), JSON.stringify({ entities: [{ id: 'proje-kale', title: 'Kale Oyunu', type: 'standalone', folder: 'projeler/kale', steps: [], project: { path: game, kind: 'unity' } }] }));
// An earlier chat in the project, its tab closed: the start screen offers to carry it on.
await writeFile(path.join(repo, '.atolye-durum/sessions.json'), JSON.stringify([{ id: 'eski', name: 'Ana menü düğmeleri', agent: 'claude', view: 'gui', cwd: game, open: false, tabOrder: 0, createdAt: '2026-10-18T10:00:00Z', updatedAt: '2026-10-18T10:00:00Z', status: 'stopped', cols: 80, rows: 24 }]));
const shots = process.env.CHAT_START_SHOTS;
let step = 0;
const shot = async (page, name) => { if (shots) { await mkdir(shots, { recursive: true }); await page.screenshot({ path: path.join(shots, `${String(++step).padStart(2, '0')}-${name}.png`) }); } };

let service, browser;
try {
  service = await createService({ repo, uiDir: process.env.ATOLYE_TEST_UI || path.join(root, 'dist'), mcpOptions: { home, env: {} }, guiBinary: () => ({ file: process.execPath, args: [path.join(here, 'fake-claude.mjs')] }) });
  browser = await chromium.launch({ headless: true, channel: process.env.ATOLYE_TEST_BROWSER || 'msedge' });
  const page = await (await browser.newContext({ viewport: { width: 1400, height: 860 } })).newPage(); page.setDefaultTimeout(10000);
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  // Choices saved by an older version kept the ask-first default of every start; they no longer stick (2026-11-24).
  await page.addInitScript(() => { if (!sessionStorage.getItem('seeded')) { sessionStorage.setItem('seeded', '1'); localStorage.setItem('atolye.newChat', JSON.stringify({ agent: 'claude', modes: { claude: 'default', codex: 'auto' }, folderModes: {} })) } });
  await page.goto(`${service.urls.workspace}#/sohbetler`);

  // With no open chat the screen is the start screen at once: no button to press first.
  const heading = page.getByRole('heading', { name: 'Ne üzerinde çalışalım?' });
  await heading.waitFor();
  assert.equal(await page.locator('.desk-dialog').count(), 0, 'no form dialog');
  await shot(page, 'ilk-acilis');

  // The place picker lists no project, the Workshop and the projects; the project's chats wait below.
  await page.locator('.cs-place').click();
  const places = page.getByRole('menu', { name: 'Sohbetin çalışacağı yer' });
  for (const name of [/Projesiz/, /Atölye/, /Kale Oyunu/]) await places.getByRole('menuitemradio', { name }).waitFor();
  await shot(page, 'yer-secici');
  await places.getByRole('menuitemradio', { name: /Kale Oyunu/ }).click();
  await page.locator('.cs-recent').getByRole('button', { name: /Ana menü düğmeleri/ }).waitFor();
  assert.match(await page.locator('.cs-place').innerText(), /Kale Oyunu/);

  // A chat without a project: typed, and Enter starts it in its own folder with the message sent.
  await page.locator('.cs-place').click();
  await places.getByPlaceholder('Proje ya da klasör ara').fill('proje');
  await places.getByRole('menuitemradio', { name: /Projesiz/ }).click();
  await page.locator('.cs-where').getByText(/Projesiz sohbet kendi klasöründe çalışır/).waitFor();
  await page.getByRole('radio', { name: /Claude Code/ }).click();
  await page.locator('.cs-views').getByRole('radio', { name: 'Sohbet', exact: true }).click();
  await page.getByLabel('İlk mesaj').fill('Bana kısa bir şiir yaz');
  await shot(page, 'projesiz-yazildi');
  const before = new Set(service.sessions.items.keys());
  await page.keyboard.press('Enter');
  await heading.waitFor({ state: 'detached' });
  await page.locator('.agent-row.user').filter({ hasText: 'Bana kısa bir şiir yaz' }).waitFor();
  const created = [...service.sessions.items.values()].find(item => !before.has(item.id));
  assert.deepEqual([created.agent, created.view, created.cwd], ['claude', 'gui', scratch]);
  // The public build starts new chats asking first (defaultBypass false); full access is a choice in Settings.
  assert.deepEqual([created.permissionMode, created.bypass], ['default', false]);
  const kept = await page.evaluate(() => JSON.parse(localStorage.getItem('atolye.newChat') || '{}'));
  assert.equal(kept.modesVersion, 2); assert.deepEqual(kept.modes, {}, 'An unpicked mode is not remembered.');

  // The list puts it under "Projesiz"; the status filter shows the chats at work or waiting.
  await page.locator('.chat-sidebar .side-group-toggle').filter({ hasText: 'Projesiz' }).waitFor();
  await page.locator('.side-filters .side-filter.waiting').click();
  await page.locator('.side-filters').getByRole('radio', { name: 'Tümü' }).click();
  await shot(page, 'sohbet-acildi');

  // Ctrl+Shift+T opens the start screen beside the open chat, in that chat's place; Escape goes back.
  await page.keyboard.press('Control+Shift+T');
  await heading.waitFor();
  assert.match(await page.locator('.cs-place').innerText(), /Projesiz/);
  await shot(page, 'yeni-sohbet-acik-sohbetle');
  await page.keyboard.press('Escape');
  await heading.waitFor({ state: 'detached' });

  // The sent message left nothing behind. What is typed next stays on the open screen across other screens and a restart.
  await page.keyboard.press('Control+Shift+T');
  const box = page.getByLabel('İlk mesaj');
  assert.equal(await box.inputValue(), '');
  await box.fill('Yarım kalan fikir');
  await page.evaluate(() => { window.location.hash = '#/ozellikler'; });
  await heading.waitFor({ state: 'detached' });
  await page.evaluate(() => { window.location.hash = '#/sohbetler'; });
  await heading.waitFor();
  assert.equal(await box.inputValue(), 'Yarım kalan fikir');
  await page.reload();
  await heading.waitFor();
  assert.equal(await box.inputValue(), 'Yarım kalan fikir');

  // A pasted picture stays with its preview too.
  await page.evaluate(async () => {
    const bytes = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII='), char => char.charCodeAt(0));
    const clipboardData = new DataTransfer(); clipboardData.items.add(new File([bytes], 'nokta.png', { type: 'image/png' }));
    document.querySelector('.cs-composer textarea').dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
  });
  await page.locator('.cs-composer .ac-attachment.image img').waitFor();
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('atolye.chatStart') || '{}').main?.draft?.attachments.length === 1);
  await page.reload();
  await heading.waitFor();
  await page.locator('.cs-composer .ac-attachment.image img').waitFor();
  assert.ok(await page.locator('.cs-composer .ac-attachment.image img').evaluate(image => new Promise(done => { if (image.complete) done(image.naturalWidth > 0); else { image.onload = () => done(true); image.onerror = () => done(false); } })), 'the kept picture loads');

  // Escape only steps back: the next new chat still holds the text. The close button clears it.
  await page.keyboard.press('Escape');
  await heading.waitFor({ state: 'detached' });
  await page.keyboard.press('Control+Shift+T');
  assert.equal(await box.inputValue(), 'Yarım kalan fikir');
  await page.locator('.cs-close').click();
  await heading.waitFor({ state: 'detached' });
  await page.keyboard.press('Control+Shift+T');
  assert.equal(await box.inputValue(), '');

  // Emptying the box by hand clears it too.
  await box.fill('Silinecek');
  await box.fill('');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+Shift+T');
  assert.equal(await box.inputValue(), '');
  await page.keyboard.press('Escape');
  assert.deepEqual(errors, []);
  console.log('Chat start UI passed.');
} finally {
  await browser?.close();
  await service?.close();
}
