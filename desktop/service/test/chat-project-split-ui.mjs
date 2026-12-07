// Two projects at once on the Chats screen: a project's heading dragged onto the chat area splits the screen. The
// right side keeps to one project; the left lists every other one. Fake Claude Code, a home of its own.
// CHAT_SPLIT_SHOTS=<folder> keeps screenshots; ATOLYE_TEST_UI points at another UI build.
import { chromium, expect } from '@playwright/test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createService } from '../server.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../..');
await mkdir(path.join(root, '.cache'), { recursive: true });
const base = await mkdtemp(path.join(root, '.cache/chat-project-split-ui-'));
const repo = path.join(base, 'repo'), home = path.join(base, 'home');
const town = path.join(base, 'Kasaba'), third = path.join(base, 'Ucuncu');
await mkdir(path.join(repo, 'workspace'), { recursive: true }); await mkdir(town, { recursive: true }); await mkdir(third, { recursive: true });
const day = '2026-11-05';
const project = (id, title, folder) => ({ id, title, description: '', folder: `projeler/${id}`, category: 'game', created: day, updated: day, status: 'active', type: 'standalone', steps: [], project: { path: folder, kind: 'unity' } });
await writeFile(path.join(repo, 'workspace/workspace.json'), JSON.stringify({ entities: [project('kasaba', 'Örnek Oyun', town), project('ucuncu', 'Üçüncü', third)] }));
const shots = process.env.CHAT_SPLIT_SHOTS;
let step = 0;
const shot = async (page, name) => { if (shots) { await mkdir(shots, { recursive: true }); await page.screenshot({ path: path.join(shots, `${String(++step).padStart(2, '0')}-${name}.png`) }); } };

let service, browser;
try {
  service = await createService({ repo, uiDir: process.env.ATOLYE_TEST_UI || path.join(root, 'dist'), mcpOptions: { home, env: {} }, guiBinary: () => ({ file: process.execPath, args: [path.join(here, 'fake-claude.mjs')] }) });
  const create = (name, cwd) => service.sessions.create({ agent: 'claude', view: 'gui', name, cwd });
  await create('Atölye işi', repo);
  await create('Atölye ikinci', repo);
  await create('Kasaba işi', town);
  await create('Kasaba ikinci', town);
  browser = await chromium.launch({ headless: true, channel: process.env.ATOLYE_TEST_BROWSER || 'msedge' });
  const context = await browser.newContext({ viewport: { width: 1600, height: 900 } });
  const page = await context.newPage(); page.setDefaultTimeout(10000);
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await page.goto(`${service.urls.workspace}#/sohbetler`);

  const columns = page.locator('.chats-column');
  const left = columns.nth(0), right = columns.nth(1);
  const heading = name => page.locator('.side-group-toggle').filter({ hasText: name });
  const title = (column, name) => column.locator('.chat-headline-name').filter({ hasText: name }).waitFor();
  const rows = column => column.locator('.side-chat-name').allTextContents();
  const pickProject = async name => { await right.locator('.side-project-button').click(); await right.getByRole('menuitemradio', { name }).click(); };
  const dropAt = async (name, target, fraction, down = 0.5) => {
    await heading(name).first().hover(); await page.mouse.down();
    const box = await heading(name).first().boundingBox();
    await page.mouse.move(box.x + 12, box.y + 40, { steps: 3 });
    const zone = await target.locator('.chats-main').boundingBox();
    await page.mouse.move(zone.x + zone.width * fraction, zone.y + zone.height * down, { steps: 5 });
    await target.locator('.chats-main > .chat-drop-zone').waitFor();
    await shot(page, 'surukleniyor');
    await page.mouse.up();
  };

  // One column to start with, as before; the list holds every project.
  await page.locator('.side-chat').filter({ hasText: 'Atölye işi' }).click();
  await title(left, 'Atölye işi');
  assert.equal(await columns.count(), 1);

  // Inside the list the heading still only reorders the groups.
  const labels = page.locator('.side-group-toggle > span:not(.ws-mark)');
  const order = await labels.allTextContents();
  const groups = page.locator('.side-section').filter({ has: page.locator('.side-group-toggle') });
  await groups.nth(0).locator('.side-group-drag').dragTo(groups.nth(1).locator('h3'));
  assert.deepEqual(await labels.allTextContents(), [...order].reverse());
  assert.equal(await columns.count(), 1);
  assert.equal(await page.locator('.chat-drop-zone').count(), 0);

  // The Workshop's own heading on the left half: the Workshop stays left, the other project opens right.
  await dropAt('Stüdyo', left, 0.25);
  await page.locator('.chats-surface.project-split').waitFor();
  assert.equal(await columns.count(), 2);
  await title(left, 'Atölye işi');
  assert.deepEqual((await rows(left)).sort(), ['Atölye ikinci', 'Atölye işi']);
  assert.deepEqual((await rows(right)).sort(), ['Kasaba ikinci', 'Kasaba işi']);
  await right.locator('.chat-headline-name').filter({ hasText: 'Kasaba' }).waitFor();
  await shot(page, 'iki-proje');

  // The right project is in the right list only: not under its heading on the left, nor in a search there.
  assert.equal(await left.locator('.side-group-toggle').filter({ hasText: 'Örnek Oyun' }).count(), 0);
  await left.locator('.side-search input').fill('Kasaba');
  await left.locator('.side-empty').waitFor();
  assert.deepEqual(await rows(left), []);
  await left.locator('.side-search input').fill('');

  // Each side keeps its own chat: picking on one leaves the other alone.
  await right.locator('.side-chat').filter({ hasText: 'Kasaba ikinci' }).click();
  await title(right, 'Kasaba ikinci');
  await left.locator('.side-chat').filter({ hasText: 'Atölye ikinci' }).click();
  await title(left, 'Atölye ikinci');
  await title(right, 'Kasaba ikinci');
  assert.ok(await left.evaluate(element => element.classList.contains('focused')));

  // A message goes to the side it was written on.
  await right.locator('.ac-input-row textarea').fill('sağdan merhaba');
  await right.locator('.ac-input-row textarea').press('Enter');
  await right.locator('.agent-row.user').filter({ hasText: 'sağdan merhaba' }).waitFor();
  assert.equal(await left.locator('.agent-row.user').filter({ hasText: 'sağdan merhaba' }).count(), 0);
  assert.ok(await right.evaluate(element => element.classList.contains('focused')));

  // Closing a chat on one side does not move the other side's chat.
  await right.locator('.side-chat').filter({ hasText: 'Kasaba işi' }).click();
  await title(right, 'Kasaba işi');
  await right.locator('.side-chat').filter({ hasText: 'Kasaba işi' }).click({ button: 'right' });
  await right.getByRole('menuitem', { name: 'Sohbeti kapat · Geçmişte kalsın' }).click();
  await title(right, 'Kasaba ikinci');
  await title(left, 'Atölye ikinci');

  // The layout survives a reload.
  await page.reload();
  await page.locator('.chats-surface.project-split').waitFor();
  await title(left, 'Atölye ikinci');
  await title(right, 'Kasaba ikinci');

  // The list's top changes the right project; a project with no open chat opens its new-chat screen in its folder.
  await shot(page, 'proje-menusu-oncesi');
  await right.locator('.side-project-button').click();
  await right.locator('.side-project-menu').waitFor();
  await shot(page, 'proje-menusu');
  await page.keyboard.press('Escape');
  await pickProject('Üçüncü');
  await right.locator('.chat-start').waitFor();
  assert.deepEqual(await rows(right), []);
  await title(left, 'Atölye ikinci');
  // Choosing the left chat's project on the right swaps the two.
  await pickProject('Stüdyo');
  await title(right, 'Atölye ikinci');
  await left.locator('.chat-start').waitFor();

  // A heading dragged onto the left shows that project there; the right project's heading swaps them.
  await dropAt('Örnek Oyun', left, 0.5);
  await title(left, 'Kasaba ikinci');
  await dropAt('Stüdyo', left, 0.5);
  await title(left, 'Atölye ikinci');
  await title(right, 'Kasaba ikinci');

  // Each list narrows to icons on its own: no names, the badges and chat pictures stay and still work.
  const leftList = left.locator('.chat-sidebar').first(), rightList = right.locator('.chat-sidebar').first();
  await left.getByRole('button', { name: 'Sohbet listesini daralt' }).click();
  await left.locator('.chat-sidebar.compact').waitFor();
  assert.equal(await right.locator('.chat-sidebar.compact').count(), 0, 'the other list stays wide');
  assert.ok((await leftList.boundingBox()).width <= 56);
  assert.equal(await leftList.locator('.side-chat-name').first().isVisible(), false);
  assert.ok(await leftList.locator('.side-group-toggle .ws-mark').first().isVisible());
  assert.ok(await leftList.getByRole('button', { name: 'Geçmiş' }).isVisible() || await leftList.locator('.side-nav-item').nth(1).isVisible());
  await shot(page, 'ikonlu-liste');
  await leftList.locator('.side-chat').filter({ hasText: 'Atölye işi' }).click();
  await title(left, 'Atölye işi');
  await right.getByRole('button', { name: 'Sohbet listesini daralt' }).click();
  await right.locator('.chat-sidebar.compact').waitFor();
  await shot(page, 'iki-ikonlu-liste');
  await page.reload();
  await page.locator('.chats-surface.project-split').waitFor();
  await leftList.locator('.side-chat').first().waitFor();
  assert.equal(await page.locator('.chat-sidebar.compact').count(), 2, 'remembered');
  await right.getByRole('button', { name: 'Sohbet listesini genişlet' }).click();
  assert.equal(await right.locator('.chat-sidebar.compact').count(), 0);
  assert.equal(await left.locator('.chat-sidebar.compact').count(), 1);
  // The search icon opens the wide list at its box.
  await leftList.locator('.side-search-icon').click();
  await left.locator('.side-search input:focus').waitFor();
  await left.locator('.side-chat').filter({ hasText: 'Atölye ikinci' }).click();
  await title(left, 'Atölye ikinci');

  // Too little room: icons, and the whole list floats over the chat on demand.
  await page.setViewportSize({ width: 1000, height: 800 });
  await right.locator('.chat-sidebar.compact').waitFor();
  await right.getByRole('button', { name: 'Sohbet listesini genişlet' }).click();
  await right.locator('.chat-sidebar.overlay').waitFor();
  await right.locator('.side-scrim').click({ position: { x: 300, y: 300 } });
  await right.locator('.chat-sidebar.overlay').waitFor({ state: 'detached' });
  await page.setViewportSize({ width: 1600, height: 900 });

  // A narrow window keeps both lists beside their chats, with every tool reachable.
  await page.setViewportSize({ width: 1280, height: 800 });
  await left.locator('.chat-sidebar:not(.overlay)').waitFor();
  await right.locator('.chat-sidebar:not(.overlay)').waitFor();
  await shot(page, 'dar-pencere');
  await page.setViewportSize({ width: 1600, height: 900 });

  // Closing a side: the other project goes on alone, with every project in its list again.
  await left.getByRole('button', { name: 'Bu tarafı kapat' }).click();
  await page.locator('.chats-surface.project-split').waitFor({ state: 'detached' });
  assert.equal(await columns.count(), 1);
  await title(left, 'Kasaba ikinci');
  // Projects are one counted line until opened (concept C): the Workshop's heading is back, and opening it shows its chats.
  while (await left.locator('.side-project.folded').count()) await left.locator('.side-project.folded > h3 .side-group-toggle').first().click();
  await expect.poll(() => rows(left)).toContain('Atölye ikinci');
  await shot(page, 'tek-sutun');

  // The heading's menu opens the split too.
  await heading('Örnek Oyun').hover();
  await page.getByRole('button', { name: 'Örnek Oyun seçenekleri' }).click();
  await page.getByRole('menuitem', { name: 'Başka bir projenin yanında aç' }).click();
  await page.locator('.chats-surface.project-split').waitFor();
  assert.equal(await right.locator('.side-project-button').innerText(), 'Örnek Oyun');

  // The left list's button stands the two projects one above the other, and a reload keeps them so.
  const isAbove = async (upper, lower) => { const a = await upper.boundingBox(), b = await lower.boundingBox(); assert.ok(a.y + a.height <= b.y + 1 && Math.abs(a.x - b.x) < 2 && b.height > 200, `${JSON.stringify(a)} above ${JSON.stringify(b)}`); };
  await left.getByRole('button', { name: 'Projeleri alt alta göster' }).click();
  await page.locator('.chats-surface.stacked').waitFor();
  await isAbove(left, right);
  await shot(page, 'projeler-alt-alta');
  await page.reload();
  await page.locator('.chats-surface.stacked').waitFor();
  await left.getByRole('button', { name: 'Projeleri yan yana göster' }).click();
  await page.locator('.chats-surface.stacked').waitFor({ state: 'detached' });
  await left.getByRole('button', { name: 'Bu tarafı kapat' }).click();
  await page.locator('.chats-surface.project-split').waitFor({ state: 'detached' });

  // A heading dropped on the bottom strip opens the project below.
  await dropAt('Örnek Oyun', left, 0.5, 0.9);
  await page.locator('.chats-surface.stacked').waitFor();
  await isAbove(left, right);
  assert.equal(await right.locator('.side-project-button').innerText(), 'Örnek Oyun');
  await left.getByRole('button', { name: 'Bu tarafı kapat' }).click();
  await page.locator('.chats-surface.project-split').waitFor({ state: 'detached' });

  // Two chats, too: the pane's button stands them one above the other, and it is remembered.
  await page.locator('.side-chat').filter({ hasText: 'Atölye işi' }).click();
  await title(left, 'Atölye işi');
  await left.getByRole('button', { name: 'Yan yana görünüm', exact: true }).click();
  await left.getByRole('button', { name: 'Alt alta göster' }).click();
  await left.locator('.chat-panes.split.stacked').waitFor();
  await isAbove(left.locator('.chat-pane.primary'), left.locator('.chat-pane.secondary'));
  await left.getByRole('combobox', { name: 'Alttaki sohbet' }).waitFor();
  await shot(page, 'sohbetler-alt-alta');
  await page.reload();
  await left.locator('.chat-panes.split.stacked').waitFor();
  await left.getByRole('button', { name: 'Yan yana göster' }).click();
  await left.locator('.chat-panes.split.stacked').waitFor({ state: 'detached' });
  await left.getByRole('button', { name: 'Yan yana görünümü kapat' }).first().click();
  await left.locator('.chat-pane.secondary').waitFor({ state: 'detached' });

  // A chat dropped on the bottom strip opens under the one in view.
  const row = left.locator('.side-chat').filter({ hasText: 'Atölye ikinci' });
  await row.hover(); await page.mouse.down();
  const from = await row.boundingBox();
  await page.mouse.move(from.x + 12, from.y + 30, { steps: 3 });
  const panes = await left.locator('.chat-panes').boundingBox();
  await page.mouse.move(panes.x + panes.width / 2, panes.y + panes.height * 0.9, { steps: 5 });
  await left.locator('.chat-drop-zone[data-side=bottom]').waitFor();
  await shot(page, 'sohbet-alta-birakiliyor');
  await page.mouse.up();
  await left.locator('.chat-panes.split.stacked').waitFor();
  await isAbove(left.locator('.chat-pane.primary'), left.locator('.chat-pane.secondary'));

  assert.deepEqual(errors, []);
  console.log('Chat project split UI passed.');
} finally {
  await browser?.close();
  await service?.close();
}
