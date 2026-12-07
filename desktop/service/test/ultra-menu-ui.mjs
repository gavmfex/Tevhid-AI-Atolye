// A chat's right-click menu on Ultra Takip (the user, 2026-11-23): on its circle on the map.
// The review states and marks come first, one click each; under them the other labels, the name,
// the work icon, the whole chat in Chats and leaving Ultra Takip. No AI is called.
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createService } from '../server.mjs';
import { sleep } from '../util.mjs';

const here = path.dirname(fileURLToPath(import.meta.url)), root = path.resolve(here, '../../..');
await mkdir(path.join(root, '.cache'), { recursive: true });
const base = await mkdtemp(path.join(root, '.cache', 'ultra-menu-ui-'));
const shots = process.env.ATOLYE_SHOTS || base;
await mkdir(shots, { recursive: true });
const repo = path.join(base, 'repo'), home = path.join(base, 'home'), kasaba = path.join(base, 'TevhidKasabasi');
await mkdir(path.join(repo, 'workspace'), { recursive: true });
await mkdir(kasaba, { recursive: true });
await writeFile(path.join(repo, 'workspace/workspace.json'), JSON.stringify({ entities: [{ id: 'proje-kasaba', title: 'Örnek Oyun', folder: 'proje-kasaba', category: 'Proje', status: 'active', created: '2026-11-01', updated: '2026-11-01', steps: [], project: { kind: 'game', path: kasaba } }] }));

let service, browser;
try {
  service = await createService({ repo, uiDir: path.join(root, 'dist'), mcpOptions: { home, env: {} }, guiBinary: () => ({ file: process.execPath, args: [path.join(here, 'fake-claude.mjs')] }) });
  const call = async (method, url, data) => {
    const response = await fetch(`${service.origin}/api${url}`, { method, headers: { Authorization: `Bearer ${service.token}`, 'Content-Type': 'application/json' }, body: data === undefined ? undefined : JSON.stringify(data) });
    assert.equal(response.ok, true, `${url}: ${response.status}`);
    return response.json();
  };
  const until = async (check, timeout = 8000) => { const end = Date.now() + timeout; while (!(await check())) { if (Date.now() > end) throw new Error('Timed out'); await sleep(50); } };
  const make = (name, cwd, agent = 'claude') => service.sessions.create({ agent, view: 'gui', name, cwd });
  const live = id => service.sessions.items.get(id);
  const set = (chat, values) => { Object.assign(live(chat.id), values); service.sessions.changed(live(chat.id)); };
  const now = new Date().toISOString();

  await call('POST', '/settings', { chatTags: { list: 'chips' } });
  const manav = await make('Manav 3B model Blender', kasaba), kadin = await make('Kadın yeni konsept ComfyUI', kasaba, 'codex'), bufe = await make('Büfe malzeme düzenlemesi', kasaba, 'codex');
  for (const chat of [manav, bufe]) set(chat, { activity: 'working', lastInputAt: now, hasConversation: true });
  set(kadin, { activity: 'waiting', lastInputAt: now, hasConversation: true });
  await call('POST', '/settings', { ultra: { chats: [manav, kadin, bufe].map(chat => chat.id), view: 'free' } });

  browser = await chromium.launch({ headless: true, channel: process.env.ATOLYE_TEST_BROWSER || 'msedge' });
  const page = await (await browser.newContext({ viewport: { width: 1920, height: 1080 } })).newPage();
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  page.setDefaultTimeout(10000);
  await page.goto(`${service.urls.workspace}#/ultra-takip`);

  const node = chat => page.locator(`.ut-node[data-chat-id="${chat.id}"]`);
  const menu = page.locator('.ut-menu');
  const look = name => page.screenshot({ path: path.join(shots, `${name}.png`) });
  const ultra = async () => (await call('POST', '/settings', {})).ultra;

  // The map: right click on a circle opens its menu at the pointer, the states first.
  await node(manav).locator('.ut-hub').waitFor();
  await node(manav).locator('.ut-hub').click({ button: 'right' });
  await menu.waitFor();
  assert.equal(await menu.getAttribute('data-ultra-menu'), manav.id);
  assert.equal(await menu.locator('.ut-menu-head').innerText(), 'Manav 3B model Blender');
  assert.deepEqual((await menu.locator('[role="menuitemradio"] span').allInnerTexts()).slice(0, 4), ['Onay', 'Sonra', 'Düzelt', 'Dene']);
  const box = await menu.boundingBox();
  assert.ok(box.x >= 8 && box.y >= 8 && box.x + box.width <= 1912 && box.y + box.height <= 1072, 'the menu stays on screen');
  await look('01-harita-menu');
  // One click sets the state and closes the menu; the node shows it.
  await menu.getByRole('menuitemradio', { name: 'Düzelt' }).click();
  await menu.waitFor({ state: 'detached' });
  await until(() => live(manav.id).mark === 'red');
  await node(manav).locator('[data-tag="m:red"]').waitFor();
  // Again: the state is checked; a mark goes with it, and Escape closes the menu.
  await node(manav).locator('.ut-hub').click({ button: 'right' });
  assert.equal(await menu.getByRole('menuitemradio', { name: 'Düzelt' }).getAttribute('aria-checked'), 'true');
  await menu.getByRole('menuitemcheckbox', { name: 'Önemli' }).click();
  await until(() => live(manav.id).tags?.includes('blue'));
  await node(kadin).locator('.ut-hub').click({ button: 'right' });
  await menu.getByRole('menuitem', { name: 'Sohbeti yeniden adlandır' }).waitFor();
  await page.keyboard.press('Escape');
  await menu.waitFor({ state: 'detached' });

  // The name, from the menu itself.
  await node(kadin).locator('.ut-hub').click({ button: 'right' });
  await menu.getByRole('menuitem', { name: 'Sohbeti yeniden adlandır' }).click();
  await menu.locator('.ut-menu-rename input').fill('Kadın konsepti v2');
  await look('02-ad-degistir');
  await page.keyboard.press('Enter');
  await until(() => live(kadin.id).name === 'Kadın konsepti v2');
  assert.equal(await menu.count(), 0);

  // The work icon.
  await node(kadin).locator('.ut-hub').click({ button: 'right' });
  await menu.getByRole('menuitem', { name: 'İş simgesini değiştir' }).click();
  await look('03-simge');
  await menu.locator('.ut-menu-icons [data-icon="bug"]').click();
  await until(async () => (await ultra()).icons?.[kadin.id] === 'bug');

  // The other labels: the Chats screen's own picker, beside the node.
  await node(bufe).locator('.ut-hub').click({ button: 'right' });
  await menu.getByRole('menuitem', { name: 'Diğer etiketler' }).click();
  await page.locator('.ct-pop').waitFor();
  assert.equal(await menu.count(), 0);
  await look('04-diger-etiketler');
  await page.keyboard.press('Escape');
  await page.locator('.ct-pop').waitFor({ state: 'detached' });

  // Leaving Ultra Takip: the chat stays.
  await node(bufe).locator('.ut-hub').click({ button: 'right' });
  await menu.getByRole('menuitem', { name: 'Takipten çıkar (sohbet silinmez)' }).click();
  await node(bufe).waitFor({ state: 'detached' });
  assert.equal((await ultra()).chats.includes(bufe.id), false);
  assert.ok(live(bufe.id), 'the chat is still there');
  // Taken out for good (2026-11-23): it is remembered, and the next new chat, which comes on its own, does not bring it back.
  assert.deepEqual((await ultra()).left, [bufe.id]);
  const yeni = await call('POST', '/sessions', { agent: 'claude', view: 'gui', name: 'Yeni sohbet kendiliğinden gelir', cwd: kasaba, focus: false });
  await node(yeni).waitFor();
  assert.deepEqual([(await ultra()).chats.includes(yeni.id), (await ultra()).chats.includes(bufe.id), await node(bufe).count()], [true, false, 0]);

  assert.deepEqual(errors, []);
  console.log('ultra menu ui ok');
} finally {
  await browser?.close();
  await service?.close();
}
