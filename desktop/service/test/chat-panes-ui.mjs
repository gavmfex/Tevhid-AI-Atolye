// The panes beside a visual chat, as in Claude Code: "+1 −1" under a turn opens its changes, a click on a line
// writes a comment and Ctrl+Enter sends them; a path in an answer opens the file at its line, where it can be
// edited and saved; right-click adds it to the next message. Fake Claude Code, a home of its own.
// CHAT_PANES_SHOTS=<folder> keeps screenshots; ATOLYE_TEST_UI points at another UI build.
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createService } from '../server.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../..');
await mkdir(path.join(root, '.cache'), { recursive: true });
const base = await mkdtemp(path.join(root, '.cache/chat-panes-ui-'));
const repo = path.join(base, 'repo'), home = path.join(base, 'home'), game = path.join(base, 'Oyun');
const hero = path.join(game, 'Assets/HeroController.cs');
await mkdir(path.join(repo, 'workspace'), { recursive: true }); await mkdir(path.dirname(hero), { recursive: true });
await writeFile(path.join(repo, 'workspace/workspace.json'), '{"entities":[]}');
await writeFile(hero, 'class HeroController {\n  float speed = 4;\n  float jumpForce = 12;\n  void Jump() {}\n}\n');
const shots = process.env.CHAT_PANES_SHOTS;
let step = 0;
const shot = async (page, name) => { if (shots) { await mkdir(shots, { recursive: true }); await page.screenshot({ path: path.join(shots, `${String(++step).padStart(2, '0')}-${name}.png`) }); } };

let service, browser;
try {
  service = await createService({ repo, uiDir: process.env.ATOLYE_TEST_UI || path.join(root, 'dist'), mcpOptions: { home, env: {} }, guiBinary: () => ({ file: process.execPath, args: [path.join(here, 'fake-claude.mjs')] }) });
  await service.sessions.create({ agent: 'claude', view: 'gui', name: 'Zıplama', cwd: game });
  browser = await chromium.launch({ headless: true, channel: process.env.ATOLYE_TEST_BROWSER || 'msedge' });
  const page = await (await browser.newContext({ viewport: { width: 1400, height: 860 } })).newPage(); page.setDefaultTimeout(10000);
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await page.goto(`${service.urls.workspace}#/sohbetler`);
  const box = page.locator('.ac-input-row textarea');
  await box.waitFor();
  const chatArea = page.locator('.agent-main');
  const chatWidth = (await chatArea.boundingBox()).width;
  const browserPanel = page.locator('.browser-side');
  assert.equal(await browserPanel.count(), 0, 'the browser starts closed');
  await page.getByRole('button', { name: 'Tarayıcı', exact: true }).click();
  await browserPanel.waitFor();
  assert.ok((await chatArea.boundingBox()).width < chatWidth, 'the browser narrows the chat');
  await browserPanel.getByRole('button', { name: 'Tarayıcıyı kapat', exact: true }).click();
  await browserPanel.waitFor({ state: 'detached' });
  assert.equal((await chatArea.boundingBox()).width, chatWidth);
  await box.fill('edit-file:Assets/HeroController.cs'); await box.press('Enter');
  await page.locator('.agent-markdown').filter({ hasText: 'Düzelttim' }).waitFor();

  // The turn's "+1 −1 · 1 dosya" opens its changes beside the chat, numbered as Claude Code reported them.
  const chip = page.locator('.agent-changes-chip');
  assert.match(await chip.innerText(), /\+1\s*−1\s*1 dosya/);
  await chip.click();
  const pane = page.locator('.agent-diffpane');
  await pane.locator('.agent-diff-path').filter({ hasText: 'Assets/HeroController.cs' }).waitFor();
  const added = pane.locator('.agent-diff-line.add');
  assert.match(await added.innerText(), /3\s*\+\s*float jumpForce = 12; \/\/ düzeltildi/);
  await shot(page, 'degisiklikler');

  // A click on a line writes a comment; Ctrl+Enter sends the comments as one message.
  await added.click();
  await pane.locator('.agent-diff-write textarea').fill('Zıplama gücü 10 olsun');
  await pane.locator('.agent-diff-write textarea').press('Enter');
  await pane.locator('.agent-diff-comment').filter({ hasText: 'Zıplama gücü 10 olsun' }).waitFor();
  await pane.locator('.agent-diff-send').filter({ hasText: '1 yorum' }).waitFor();
  await shot(page, 'satira-yorum');
  await pane.locator('.agent-diff-line.add').click(); await page.keyboard.press('Escape');
  await pane.locator('.agent-diff-line.add').focus(); await page.keyboard.press('Control+Enter');
  const sent = page.locator('.agent-row.user').filter({ hasText: 'Değişikliklere yorumlarım' });
  await sent.waitFor();
  assert.match(await sent.innerText(), /Assets\/HeroController\.cs:3.*float jumpForce = 12; \/\/ düzeltildi[\s\S]*Zıplama gücü 10 olsun/);
  assert.equal(await pane.locator('.agent-diff-send').count(), 0, 'the comments went');
  await page.locator('.agent-permission .deny').click();
  await page.locator('.ac-send.stop').waitFor({ state: 'detached' });

  // The path in the answer opens the file at its line; it can be edited and saved there.
  const link = page.locator('.agent-markdown code.agent-path').filter({ hasText: 'Assets/HeroController.cs:3' });
  await link.click();
  const file = page.locator('.agent-file');
  await file.locator('.agent-file-name strong').filter({ hasText: 'HeroController.cs' }).waitFor();
  await file.locator('.agent-file-mark').waitFor();
  await shot(page, 'dosya-paneli');
  await file.getByRole('button', { name: 'Düzenle' }).click();
  const editor = file.locator('.agent-file-edit textarea');
  await editor.fill((await editor.inputValue()).replace('jumpForce = 12', 'jumpForce = 10'));
  await editor.press('Control+s');
  await file.locator('.agent-file-note').filter({ hasText: 'Kaydedildi' }).waitFor();
  assert.match(await readFile(hero, 'utf8'), /jumpForce = 10; \/\/ düzeltildi/);
  await file.locator(".agent-file-text").focus(); await page.keyboard.press("Escape");
  await file.waitFor({ state: 'detached' });

  // Right-click: add the file to the next message.
  await link.click({ button: 'right' });
  await page.locator('.agent-path-menu').getByRole('menuitem', { name: 'Sohbete ekle' }).click();
  await page.locator('.ac-attachments, .ac-attachment, .ac-chip').filter({ hasText: 'HeroController.cs' }).first().waitFor();
  await shot(page, 'sohbete-eklendi');
  await page.locator('.ac-attachment button').first().click();

  // `/code-review` findings come as a card grouped by file: one can be dismissed, the rest fixed together.
  await box.fill('review-me'); await box.press('Enter');
  const card = page.locator('.agent-review');
  await card.locator('h4').filter({ hasText: 'Assets/HeroController.cs' }).waitFor();
  assert.match(await card.locator('header').innerText(), /Kod incelemesi[\s\S]*high · 2 bulgu/);
  await card.locator('.agent-review-claim').filter({ hasText: 'Zıplama kare hızına bağlı' }).click();
  await card.locator('.agent-review-detail').filter({ hasText: '30 FPS cihazda' }).waitFor();
  await shot(page, 'kod-incelemesi');
  await card.locator('.agent-review-item').nth(1).getByRole('button', { name: 'Kapat' }).click();
  await card.getByRole('button', { name: /Düzeltmeleri uygula · 1/ }).click();
  const fix = page.locator('.agent-row.user').filter({ hasText: 'Kod incelemesindeki açık bulguları düzelt' });
  await fix.waitFor();
  assert.match(await fix.innerText(), /Assets\/HeroController\.cs:3.*Zıplama gücü kare hızına bağlı/);
  assert.doesNotMatch(await fix.innerText(), /Jump boş/);
  await page.locator('.agent-permission .deny').click();
  await page.locator('.ac-send.stop').waitFor({ state: 'detached' });

  // Background work: the to-do list stays above the box (Ctrl+T hides it), the running command opens the tasks
  // pane with its output, and Stop ends it.
  await box.fill('bg-task'); await box.press('Enter');
  await page.locator('.agent-markdown').filter({ hasText: 'Sunucu arka planda çalışıyor' }).waitFor();
  const strip = page.locator('.agent-todo-strip');
  assert.match(await strip.innerText(), /Yapılacaklar\s*1\/3\s*Sayfa kontrol ediliyor/);
  assert.equal(await page.locator('.agent-row .agent-todos').count(), 0, 'the update in the conversation is one line');
  await box.press('Control+t'); await strip.waitFor({ state: 'detached' });
  await box.press('Control+t'); await strip.waitFor();
  await page.locator('.session-logo .session-helpers').first().waitFor();
  await page.locator('.agent-tasks-chip').filter({ hasText: '1 iş arka planda çalışıyor' }).click();
  const tasks = page.locator('.agent-tasks');
  await tasks.locator('.agent-task-row').filter({ hasText: 'Geliştirme sunucusu' }).click();
  await tasks.locator('.agent-task-output').filter({ hasText: 'çıktısı' }).waitFor();
  await shot(page, 'arka-plan-isleri');
  await tasks.getByRole('button', { name: 'Durdur' }).click();
  await tasks.locator('.agent-task-state.stopped').waitFor();
  await page.locator('.agent-tasks-chip').waitFor({ state: 'detached' });
  await page.locator('.session-logo .session-helpers').first().waitFor({ state: 'detached' });

  // A local page in the answer opens beside the chat.
  await page.locator('.agent-markdown a').filter({ hasText: 'http://localhost:5173' }).click();
  assert.equal(await page.locator('.agent-web-address input').inputValue(), 'http://localhost:5173/');

  // A side question answers beside the chat and adds nothing to the conversation.
  const prompts = await page.locator('.agent-row.user').count();
  await box.fill('/btw ne yapıyoruz?'); await box.press('Enter');
  const side = page.locator('.agent-sidechat');
  await side.locator('.agent-markdown').filter({ hasText: 'Yan cevap: ne yapıyoruz?' }).waitFor();
  await side.locator('textarea').fill('peki sonra?'); await side.locator('textarea').press('Enter');
  await side.locator('.agent-markdown').filter({ hasText: 'Yan cevap: peki sonra? (önceki: ne yapıyoruz?)' }).waitFor();
  await shot(page, 'yan-soru');
  assert.equal(await page.locator('.agent-row.user').count(), prompts, 'the side question stays out of the chat');
  await side.locator('textarea').press('Escape');
  await side.waitFor({ state: 'detached' });

  // The terminal opens beside the chat in its folder, and closes again.
  await page.getByRole('button', { name: 'Bu klasörde terminal' }).click();
  await page.locator('.chat-pane.secondary .xterm').waitFor({ timeout: 20000 });
  await shot(page, 'terminal');
  await page.getByRole('button', { name: 'Bu klasörde terminal' }).click();
  await page.locator('.chat-pane.secondary').waitFor({ state: 'detached' });
  assert.deepEqual(errors, []);
  console.log('Chat panes UI passed.');
} finally {
  await browser?.close();
  await service?.close();
}
