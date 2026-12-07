// A project's chats arranged by hand: rows move up and down and stay put through activity, named groups hold chats
// and have their own name and badge, and all of it survives a reload. Uses an isolated fake agent.
// CHAT_FOLDERS_SHOTS=<folder> keeps screenshots; ATOLYE_TEST_UI points at another UI build.
import { chromium, expect } from '@playwright/test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createService } from '../server.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../..');
await mkdir(path.join(root, '.cache'), { recursive: true });
const base = await mkdtemp(path.join(root, '.cache/chat-folders-ui-'));
const repo = path.join(base, 'repo'), home = path.join(base, 'home'), game = path.join(base, 'Oyun'), other = path.join(base, 'Diger');
await mkdir(path.join(repo, 'workspace'), { recursive: true }); await mkdir(game, { recursive: true }); await mkdir(other, { recursive: true });
await writeFile(path.join(repo, 'workspace/workspace.json'), '{"entities":[]}');
const shots = process.env.CHAT_FOLDERS_SHOTS;
let step = 0;
const shot = async (page, name) => { if (shots) { await mkdir(shots, { recursive: true }); await page.screenshot({ path: path.join(shots, `${String(++step).padStart(2, '0')}-${name}.png`) }); } };

let service, browser;
try {
  service = await createService({ repo, uiDir: process.env.ATOLYE_TEST_UI || path.join(root, 'dist'), mcpOptions: { home, env: {} }, guiBinary: () => ({ file: process.execPath, args: [path.join(here, 'fake-claude.mjs')] }) });
  const chats = {};
  for (const name of ['Bir', 'İki', 'Üç', 'Dört']) { chats[name] = await service.sessions.create({ agent: 'claude', view: 'gui', name, cwd: game }); await new Promise(done => setTimeout(done, 20)); }
  await service.sessions.create({ agent: 'claude', view: 'gui', name: 'Başka', cwd: other });
  browser = await chromium.launch({ headless: true, channel: process.env.ATOLYE_TEST_BROWSER || 'msedge' });
  const page = await (await browser.newContext({ viewport: { width: 1400, height: 860 } })).newPage(); page.setDefaultTimeout(10000);
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await page.goto(`${service.urls.workspace}#/sohbetler`);

  const project = page.locator('.side-section:not(.side-folder)').filter({ has: page.locator('.side-group-toggle', { hasText: 'Oyun' }) });
  await project.waitFor();
  // Projects are one counted line until opened (concept C, 2026-11-28); the choice is remembered.
  const openProject = async name => { const section = page.locator('.side-project').filter({ has: page.locator('.side-group-toggle', { hasText: name }) }); if (await section.evaluate(element => element.classList.contains('folded'))) await section.locator('> h3 .side-group-toggle').click(); await expect(section).toHaveClass(/(^| )open( |$)/); };
  await openProject('Oyun');
  assert.equal(await project.locator('> h3 .side-project-count').textContent(), '4', 'the heading counts its chats');
  const row = name => project.locator('.side-chat').filter({ hasText: name });
  const looseNames = () => project.locator('> .side-chat .side-chat-name').allTextContents();
  const folder = name => project.locator('.side-folder').filter({ has: page.locator('.side-group-toggle', { hasText: name }) });
  const inFolder = name => folder(name).locator('.side-chat-name').allTextContents();
  const menuItem = (name, label) => row(name).getByRole('menuitem', { name: label });
  await row('Bir').waitFor();
  const start = await looseNames();
  assert.deepEqual([...start].sort(), ['Bir', 'Dört', 'İki', 'Üç'].sort());

  // No group appears by itself, and a list nobody arranged keeps following activity.
  assert.equal(await page.locator('.side-folder').count(), 0);

  // Moving a row down from its menu saves the list's order.
  const [first, second, third, fourth] = start;
  await row(first).click({ button: 'right' });
  assert.equal(await menuItem(first, 'Yukarı taşı').isDisabled(), true, 'the top row cannot go higher');
  await menuItem(first, 'Aşağı taşı').click();
  assert.deepEqual(await looseNames(), [second, first, third, fourth]);

  // A manual place holds through activity and a reload.
  service.sessions.nativeEvent(service.sessions.get(chats[fourth].id), { kind: 'turn-started' });
  await page.waitForTimeout(400);
  assert.deepEqual(await looseNames(), [second, first, third, fourth], 'activity leaves a placed chat where it is');
  await page.reload(); await row(first).waitFor();
  assert.deepEqual(await looseNames(), [second, first, third, fourth], 'order survives reload');

  // Dragging one row onto another places it there, and leaves the chat area unsplit.
  await row(fourth).locator('.side-chat-open').dragTo(row(second), { targetPosition: { x: 40, y: 2 } });
  assert.deepEqual(await looseNames(), [fourth, second, first, third], 'drag places the chat');
  assert.equal(await page.locator('.chat-drop-zone').count(), 0, 'the drop zone leaves with the drag');

  // Creation is visible without a right-click. Cancelling a draft leaves no group behind.
  const create = project.locator('> h3 .side-group-create');
  assert.equal(await create.isVisible(), true);
  await create.click();
  const creation = page.getByRole('dialog', { name: 'Yeni sohbet grubu', exact: true });
  await creation.waitFor();
  await creation.getByRole('textbox', { name: 'Grup adı', exact: true }).fill('Vazgeçilen');
  await creation.locator('[data-glyph="label:bug"]').click();
  await creation.getByRole('button', { name: 'Vazgeç', exact: true }).click();
  assert.equal(await page.locator('.side-folder').count(), 0);
  await create.click();
  const groupName = creation.locator('input[required]');
  assert.equal(await creation.getByRole('button', { name: 'Grubu oluştur', exact: true }).isDisabled(), true);
  await groupName.fill('Mescid');
  await creation.getByRole('button', { name: 'Etiket ikonları', exact: true }).click();
  await creation.getByRole('searchbox', { name: 'Simge ara…', exact: true }).fill('Böcek');
  await creation.locator('[data-glyph="label:bug"]').click();
  await creation.getByRole('searchbox', { name: 'Simge ara…', exact: true }).fill('bulunmayanikon');
  await creation.getByText('Eşleşen simge yok.', { exact: true }).waitFor();
  await creation.getByRole('searchbox', { name: 'Simge ara…', exact: true }).fill('');
  await shot(page, 'olusturma');
  await creation.getByRole('button', { name: 'Grubu oluştur', exact: true }).click();
  await folder('Mescid').waitFor();
  await folder('Mescid').locator('.ws-mark[data-glyph="label:bug"]').waitFor();
  await page.reload();
  await folder('Mescid').locator('.ws-mark[data-glyph="label:bug"]').waitFor();
  const naming = project.locator('.side-group-rename input');
  // An empty group is only its heading (concept C, 2026-11-28); the drop box shows while one of the project's chats is dragged.
  assert.ok(!(await folder('Mescid').textContent()).includes('Sohbetleri buraya sürükle'), 'an empty group stays one line');
  const dragged = row(first).locator('.side-chat-open');
  await dragged.dispatchEvent('dragstart', { dataTransfer: await page.evaluateHandle(() => new DataTransfer()) });
  await folder('Mescid').getByText('Sohbetleri buraya sürükle', { exact: true }).waitFor();
  await dragged.dispatchEvent('dragend', { dataTransfer: await page.evaluateHandle(() => new DataTransfer()) });
  await expect(folder('Mescid').getByText('Sohbetleri buraya sürükle', { exact: true })).toHaveCount(0);

  // A chat goes in by dragging onto the group, or from its own menu.
  await row(first).locator('.side-chat-open').dragTo(folder('Mescid').locator('h3'));
  assert.deepEqual(await inFolder('Mescid'), [first]);
  assert.ok(!(await looseNames()).includes(first));
  await row(third).click({ button: 'right' });
  await menuItem(third, 'Mescid grubuna taşı').click();
  const [top, bottom] = await inFolder('Mescid');
  assert.deepEqual([top, bottom].sort(), [first, third].sort());

  // Rows inside a group reorder too.
  await folder('Mescid').locator('.side-chat').filter({ hasText: bottom }).locator('.side-chat-open').dragTo(folder('Mescid').locator('.side-chat').filter({ hasText: top }), { targetPosition: { x: 40, y: 2 } });
  assert.deepEqual(await inFolder('Mescid'), [bottom, top], 'a group keeps its own order');
  await shot(page, 'grup');

  // A chat from another project cannot be placed here.
  await openProject('Diger');
  const stranger = page.locator('.side-chat').filter({ hasText: 'Başka' });
  await stranger.locator('.side-chat-open').dragTo(folder('Mescid').locator('h3'));
  assert.deepEqual(await inFolder('Mescid'), [bottom, top], 'another project stays out');
  assert.equal(await stranger.count(), 1);

  // A second group, and groups reorder among themselves.
  await row(second).click({ button: 'right' });
  await menuItem(second, 'Yeni gruba taşı').click();
  await creation.waitFor();
  await creation.locator('input[required]').fill('Ev');
  await creation.getByRole('button', { name: 'Grubu oluştur', exact: true }).click();
  await folder('Ev').waitFor();
  assert.deepEqual(await inFolder('Ev'), [second]);
  const folderNames = () => project.locator('.side-folder .side-group-toggle > span:not(.ws-mark)').allTextContents();
  assert.deepEqual(await folderNames(), ['Mescid', 'Ev']);
  await folder('Ev').locator('h3').hover();
  await folder('Ev').locator('.side-group-move').first().click();
  assert.deepEqual(await folderNames(), ['Ev', 'Mescid'], 'arrow moves a group');
  await folder('Mescid').locator('.side-group-drag').dragTo(folder('Ev').locator('h3'));
  assert.deepEqual(await folderNames(), ['Mescid', 'Ev'], 'drag moves a group');

  // A group hangs under its project: further right than the heading, and its chats further right than chats outside groups.
  const left = async locator => (await locator.first().boundingBox()).x;
  assert.ok(await left(folder('Mescid').locator('.ws-mark')) > await left(project.locator('> h3 .ws-mark')) + 10, 'a group sits under its project');
  assert.ok(await left(folder('Mescid').locator('.side-agent')) > await left(project.locator('> .side-chat .side-agent')) + 10, 'its chats sit further in');

  // The narrow list drops the branch: a group's chats line up with the others, inside a tray under its badge.
  await page.locator('.side-top .desk-icon').first().click();
  await page.locator('.chat-sidebar.compact').waitFor();
  const middle = async locator => { const box = await locator.first().boundingBox(); return box.x + box.width / 2; };
  assert.ok(Math.abs(await middle(folder('Mescid').locator('.side-agent')) - await middle(project.locator('> .side-chat .side-agent'))) <= 1, 'chats line up in the narrow list');
  assert.ok(Math.abs(await middle(folder('Mescid').locator('.ws-mark')) - await middle(project.locator('> .side-chat .side-agent'))) <= 1, 'the badge lines up too');
  assert.equal(await folder('Mescid').evaluate(element => getComputedStyle(element).borderLeftWidth), '0px', 'no branch line');
  await shot(page, 'kompakt');
  await page.locator('.side-top .desk-icon').first().click();
  await page.locator('.chat-sidebar.compact').waitFor({ state: 'detached' });

  // Direct editing needs no context menu. Changes are drafts, and Cancel restores everything.
  await folder('Mescid').getByRole('button', { name: 'Mescid grubunu düzenle', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Grup ayarları', exact: true });
  await dialog.locator('input[required]').fill('Vazgeçilen');
  await dialog.locator('[data-glyph="mosque"]').click();
  await dialog.getByRole('button', { name: 'Vazgeç', exact: true }).click();
  await folder('Mescid').locator('.ws-mark[data-glyph="label:bug"]').waitFor();

  await folder('Mescid').getByRole('button', { name: 'Mescid grubunu düzenle', exact: true }).click();
  await dialog.getByRole('button', { name: 'Emojiler', exact: true }).click();
  const emojiBox = dialog.locator('.se-emoji-input');
  await emojiBox.click();
  await page.keyboard.insertText('🕌');
  const preview = dialog.locator('.folder-settings-name .ws-mark');
  await preview.filter({ hasText: '🕌' }).waitFor();
  await page.keyboard.insertText('🤲🏽');
  assert.equal(await emojiBox.inputValue(), '🤲🏽', 'the newest emoji replaces the one before');
  const ime = await page.context().newCDPSession(page);
  await ime.send('Input.imeSetComposition', { text: '🕋', selectionStart: 2, selectionEnd: 2 });
  await ime.send('Input.insertText', { text: '🕋' });
  await preview.filter({ hasText: '🕋' }).waitFor();
  await emojiBox.press('End');
  await page.keyboard.type('a');
  await dialog.locator('.se-emoji-entry small.refused').waitFor();
  assert.equal(await emojiBox.inputValue(), '🕋');
  await dialog.getByRole('button', { name: 'Simge', exact: true }).click();
  await dialog.locator('input[required]').fill('Cami');
  await dialog.locator('[data-glyph="mosque"]').click();
  await dialog.locator('.se-color').nth(3).click();
  await shot(page, 'ayarlar');
  await dialog.getByRole('button', { name: 'Değişiklikleri kaydet', exact: true }).click();
  await folder('Cami').locator('.ws-mark[data-glyph="mosque"]').waitFor();

  // The right-click menu stays on screen and supports keyboard navigation.
  await folder('Cami').locator('h3').click({ button: 'right' });
  const groupMenu = page.locator('.side-group-popover');
  const menuBox = await groupMenu.boundingBox();
  assert.ok(menuBox.x >= 0 && menuBox.y >= 0 && menuBox.x + menuBox.width <= 1400 && menuBox.y + menuBox.height <= 860);
  await shot(page, 'grup-menusu');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await dialog.waitFor();
  await dialog.getByRole('button', { name: 'Emojiler', exact: true }).click();
  await dialog.locator('.se-emojis button').first().click();
  await dialog.getByRole('button', { name: 'Değişiklikleri kaydet', exact: true }).click();
  await folder('Cami').locator('.ws-mark-emoji').waitFor();
  await folder('Cami').locator('.side-group-toggle').dblclick();
  await naming.fill('Mescid');
  await naming.press('Enter');
  await folder('Mescid').waitFor();

  // Membership can be edited in the same dialog; cancelling does not move a chat.
  await folder('Mescid').getByRole('button', { name: 'Mescid grubunu düzenle', exact: true }).click();
  await dialog.locator('.folder-members summary').click();
  await dialog.getByRole('checkbox', { name: fourth, exact: true }).check();
  await dialog.getByRole('button', { name: 'Vazgeç', exact: true }).click();
  assert.ok((await looseNames()).includes(fourth));
  await folder('Mescid').getByRole('button', { name: 'Mescid grubunu düzenle', exact: true }).click();
  await dialog.locator('.folder-members summary').click();
  await dialog.getByRole('checkbox', { name: fourth, exact: true }).check();
  await dialog.getByRole('button', { name: 'Değişiklikleri kaydet', exact: true }).click();
  assert.ok((await inFolder('Mescid')).includes(fourth));
  await folder('Mescid').getByRole('button', { name: 'Mescid grubunu düzenle', exact: true }).click();
  await dialog.locator('.folder-members summary').click();
  await dialog.getByRole('checkbox', { name: fourth, exact: true }).uncheck();
  await dialog.getByRole('button', { name: 'Değişiklikleri kaydet', exact: true }).click();
  assert.ok((await looseNames()).includes(fourth));

  // Everything survives a reload, and folding shows how many chats wait inside.
  await page.reload(); await folder('Mescid').waitFor();
  assert.deepEqual(await folderNames(), ['Mescid', 'Ev']);
  assert.deepEqual(await inFolder('Mescid'), [bottom, top]);
  await folder('Mescid').locator('.side-group-toggle').click();
  assert.equal(await folder('Mescid').locator('.side-chat').count(), 0);
  assert.equal(await folder('Mescid').locator('.side-folder-count').textContent(), '2');
  await folder('Mescid').locator('.side-group-toggle').click();

  // A short, narrow window keeps the footer visible while only the form body scrolls.
  await create.click();
  await page.setViewportSize({ width: 420, height: 640 });
  await creation.waitFor();
  await creation.locator('input[required]').fill('Dar pencere');
  await creation.locator('.folder-members summary').click();
  const footerBox = await creation.locator('.ps-footer').boundingBox();
  assert.ok(footerBox.x >= 0 && footerBox.y + footerBox.height <= 640, 'actions stay on screen');
  assert.equal(await creation.evaluate(element => element.scrollWidth <= element.clientWidth), true, 'no horizontal overflow');
  await creation.getByRole('button', { name: 'Vazgeç', exact: true }).click();
  await page.setViewportSize({ width: 420, height: 420 });
  await folder('Mescid').locator('h3').click({ button: 'right' });
  await groupMenu.waitFor();
  const narrowMenu = await groupMenu.boundingBox();
  assert.ok(narrowMenu.x >= 0 && narrowMenu.y >= 0 && narrowMenu.x + narrowMenu.width <= 420 && narrowMenu.y + narrowMenu.height <= 420, 'menu fits a small window');
  await page.keyboard.press('Escape');
  await groupMenu.waitFor({ state: 'detached' });
  await page.setViewportSize({ width: 1400, height: 860 });

  // A new chat started from a group lands in it.
  await folder('Ev').locator('h3').hover();
  await folder('Ev').getByRole('button', { name: 'Ev içinde yeni sohbet' }).click();
  const box = page.locator('textarea').first();
  await box.waitFor();
  await box.fill('Merhaba');
  await box.press('Enter');
  await page.waitForFunction(() => document.querySelectorAll('.side-folder .side-chat').length >= 4);
  assert.equal((await inFolder('Ev')).length, 2, 'the new chat is in the group');
  assert.equal(await page.locator('.side-chat').filter({ hasText: second }).count(), 1);

  // Taking a chat out returns it to the project's list; deleting a group asks twice and keeps its chats.
  await folder('Ev').locator('.side-chat').filter({ hasText: second }).click({ button: 'right' });
  await menuItem(second, 'Gruptan çıkar').click();
  assert.ok((await looseNames()).includes(second));
  const before = service.sessions.list().filter(item => !item.archived).length;
  await folder('Mescid').locator('h3').click({ button: 'right' });
  await page.getByRole('menuitem', { name: /Grubu sil/ }).click();
  await page.getByRole('menuitem', { name: 'Silmek için tekrar tıklayın' }).click();
  await folder('Mescid').waitFor({ state: 'detached' });
  assert.ok((await looseNames()).includes(first) && (await looseNames()).includes(third), 'the chats stay in the project');
  assert.equal(service.sessions.list().filter(item => !item.archived).length, before);
  assert.deepEqual(errors, []);
  console.log('Chat groups UI passed: order, groups, badges, new chats, persistence and deleting.');
} finally {
  await browser?.close();
  await service?.close();
}
