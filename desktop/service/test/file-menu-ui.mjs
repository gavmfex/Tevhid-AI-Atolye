// Right-click on images and models (FileMenu.tsx): the All files gallery offers sending a picture to a chat,
// adding it to the last chat and copying its path; the preview over the window keeps the menu above it and
// sends a model through the chat picker; a concept drawing inside an asset page's frame gets the same menu.
// Run after a UI build.
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createService } from '../server.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../..');
const shots = process.env.ATOLYE_EVIDENCE_DIR ? path.resolve(process.env.ATOLYE_EVIDENCE_DIR) : null;
await mkdir(path.join(root, '.cache'), { recursive: true });
const base = await mkdtemp(path.join(root, '.cache/file-menu-ui-'));
const repo = path.join(base, 'repo'), home = path.join(base, 'home'), game = path.join(base, 'Oyun');
for (const dir of ['workspace/projeler/oyun']) await mkdir(path.join(repo, dir), { recursive: true });
for (const dir of ['Gorseller', 'Modeller']) await mkdir(path.join(game, dir), { recursive: true });
// A 1×1 PNG and a one-triangle GLB stand in for a character picture and a building model.
function glb() {
  const bin = Buffer.alloc(36); [0, 0, 0, 1, 0, 0, 0, 1, 0].forEach((value, index) => bin.writeFloatLE(value, index * 4));
  const json = { asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }], meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [1, 1, 0] }], bufferViews: [{ buffer: 0, byteLength: 36 }], buffers: [{ byteLength: 36 }] };
  let text = Buffer.from(JSON.stringify(json)); text = Buffer.concat([text, Buffer.alloc((4 - text.length % 4) % 4, 0x20)]);
  const chunk = (data, type) => { const head = Buffer.alloc(8); head.writeUInt32LE(data.length, 0); head.writeUInt32LE(type, 4); return Buffer.concat([head, data]); };
  const header = Buffer.alloc(12); header.write('glTF', 0, 'latin1'); header.writeUInt32LE(2, 4); header.writeUInt32LE(12 + 16 + text.length + bin.length, 8);
  return Buffer.concat([header, chunk(text, 0x4e4f534a), chunk(bin, 0x004e4942)]);
}
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const picture = path.join(game, 'Gorseller', 'kahraman.png'), model = path.join(game, 'Modeller', 'kule.glb');
await writeFile(picture, png);
await writeFile(model, glb());
await writeFile(path.join(repo, 'workspace/projeler/oyun/ozet.md'), '# Oyun\n');
await writeFile(path.join(repo, 'workspace/workspace.json'), JSON.stringify({ entities: [{ id: 'proje-oyun', title: 'Gökyüzü Oyunu', description: 'Oyun', category: 'game', created: '2026-11-01', updated: '2026-11-01', type: 'standalone', folder: 'projeler/oyun', status: 'active', steps: [{ name: 'Özet', path: 'ozet.md' }], project: { path: game, kind: 'web' } }] }));
const service = await createService({ repo, uiDir: path.join(root, 'dist'), stateDir: path.join(base, 'state'), mcpOptions: { home, env: { CODEX_HOME: path.join(home, '.codex') } }, guiBinary: () => ({ file: process.execPath, args: [path.join(here, 'fake-claude.mjs')] }) });
const call = (route, data) => fetch(service.origin + '/api' + route, { method: data ? 'POST' : 'GET', headers: { Authorization: `Bearer ${service.token}`, 'Content-Type': 'application/json' }, body: data ? JSON.stringify(data) : undefined }).then(response => response.json());

let browser;
const until = async check => { const end = Date.now() + 8000; while (!(await check())) { if (Date.now() > end) throw new Error('Timed out'); await new Promise(resolve => setTimeout(resolve, 50)); } };
try {
  await call('/settings', { chatsDocked: false });
  const chat = await call('/sessions', { agent: 'claude', cwd: game, focus: false });
  browser = await chromium.launch({ headless: true, channel: process.env.ATOLYE_TEST_BROWSER || 'msedge' });
  const context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: service.origin });
  const page = await context.newPage(); page.setDefaultTimeout(10000);
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await page.goto(service.urls.workspace + '#/proje-oyun/varliklar?dosyalar=1');
  await page.evaluate(id => localStorage.setItem('atolye.snap.lastChat', id), chat.id);
  // A project with no Expo or Unity catalogue opens its Assets on All files.

  // A picture tile: the menu names the file and adds it to the last chat without leaving the screen.
  const tile = page.locator('.gallery-tile[data-path="Gorseller/kahraman.png"]');
  await tile.click({ button: 'right' });
  const menu = page.locator('.file-send-menu');
  await menu.waitFor();
  assert.equal(await menu.locator('small').innerText(), 'kahraman.png');
  assert.deepEqual(await menu.getByRole('menuitem').allInnerTexts(), ['Sohbete gönder…', `"${chat.name}" sohbetine ekle`, 'İşaretle ve gönder', "Gezgin'de göster", 'Yolu kopyala']);
  if (shots) { await mkdir(shots, { recursive: true }); await page.screenshot({ path: path.join(shots, 'dosya-menusu.png') }); }
  // An old "go to the chat" choice no longer moves the user off the screen.
  await page.evaluate(() => localStorage.setItem('atolye.snap.go', '1'));
  await menu.getByRole('menuitem', { name: `"${chat.name}" sohbetine ekle` }).click();
  await page.locator('.screen-snap-note', { hasText: chat.name }).getByRole('button', { name: 'Sohbete git' }).waitFor();
  await new Promise(resolve => setTimeout(resolve, 400));
  assert.ok(page.url().endsWith('#/proje-oyun/varliklar?dosyalar=1'), 'Adding to the last chat stays on the screen.');
  assert.equal(await menu.count(), 0);
  assert.deepEqual((await call(`/sessions/${chat.id}/attachments`, {})).paths, [picture], 'The picture waits in the message box of the chat.');

  // Escape closes only the menu; Copy path puts the full path on the clipboard.
  await tile.click({ button: 'right' });
  await page.keyboard.press('Escape');
  assert.equal(await menu.count(), 0);
  await tile.click({ button: 'right' });
  await menu.getByRole('menuitem', { name: 'Yolu kopyala' }).click();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), picture);

  // The model's preview: the menu opens above it, and the picker sends the model to the open chat.
  await page.locator('.gallery-tile[data-path="Modeller/kule.glb"] .gallery-open').click();
  const lightbox = page.locator('.gallery-lightbox');
  await lightbox.waitFor();
  await lightbox.locator('.gallery-stage').click({ button: 'right', position: { x: 30, y: 30 } });
  await menu.waitFor();
  assert.equal(await menu.getByRole('menuitem', { name: 'İşaretle ve gönder' }).count(), 0, 'A model cannot be marked up.');
  await menu.getByRole('menuitem', { name: 'Sohbete gönder…' }).click();
  const picker = page.locator('.snap-picker');
  await picker.waitFor();
  assert.equal(await picker.locator('.desk-eyebrow').innerText(), 'kule.glb');
  assert.equal(await picker.getByRole('button', { name: 'Önce işaretle' }).count(), 0);
  await picker.getByRole('tab', { name: /Açık sohbet/ }).click();
  await picker.getByRole('radio', { name: new RegExp(chat.name) }).click();
  await picker.locator('textarea').fill('Bu kuleyi incele');
  await picker.getByRole('button', { name: 'Sadece ekle' }).click();
  await picker.waitFor({ state: 'detached' });
  assert.equal(await lightbox.count(), 1, 'The preview stays open.');
  assert.ok(page.url().endsWith('#/proje-oyun/varliklar?dosyalar=1'), 'Sending from the picker stays on the screen.');
  assert.deepEqual((await call(`/sessions/${chat.id}/attachments`, {})).paths, [model], 'The model waits in the message box of the chat.');

  // The model's current angle goes as a picture.
  if (shots) await page.screenshot({ path: path.join(shots, 'model-gorunus.png') });
  await lightbox.getByRole('button', { name: 'Bu görünüşü gönder' }).click();
  await picker.waitFor();
  assert.match(await picker.locator('.desk-eyebrow').innerText(), /kule gorunus.*\.png$/);
  assert.equal(await picker.locator('.snap-picker-shot img').count(), 1, 'The picker shows the captured view.');
  await picker.getByRole('button', { name: 'Sadece ekle' }).click();
  await picker.waitFor({ state: 'detached' });
  const [view] = (await call(`/sessions/${chat.id}/attachments`, {})).paths;
  assert.match(view, /kule gorunus.*\.png$/);
  assert.ok((await stat(view)).size > 100, 'The view is a real picture.');
  await page.keyboard.press('Escape');
  await lightbox.waitFor({ state: 'detached' });

  // Picked files go together, from the selection bar.
  await page.getByRole('button', { name: 'Seç', exact: true }).click();
  await page.locator('.gallery-tile[data-path="Gorseller/kahraman.png"] .gallery-open').click();
  await page.locator('.gallery-tile[data-path="Modeller/kule.glb"] .gallery-open').click();
  await page.locator('.asset-pick-bar').getByRole('button', { name: 'Sohbete gönder…' }).click();
  await picker.waitFor();
  assert.equal(await picker.locator('.desk-eyebrow').innerText(), '2 dosya');
  await picker.getByRole('button', { name: 'Sadece ekle' }).click();
  await picker.waitFor({ state: 'detached' });
  assert.deepEqual((await call(`/sessions/${chat.id}/attachments`, {})).paths, [picture, model]);

  // Dragging a tile carries its own path; a chat's message box takes the path instead of a copy.
  const carried = await tile.evaluate(element => { const data = new DataTransfer(); element.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: data })); return data.getData('application/x-atolye-paths'); });
  assert.deepEqual(JSON.parse(carried), [picture, model], 'A picked tile drags every picked file.');
  // In the Workshop window a tile dragged to the Chats screen's list goes into that chat (the drag to
  // Windows comes back to this window as a drop without paths; the drag kept them).
  await page.locator('.asset-pick-bar').getByRole('button', { name: 'Bitti' }).click().catch(() => {});
  await page.locator('.gallery-tile[data-path="Modeller/kule.glb"]').evaluate(element => element.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: new DataTransfer() })));
  await call('/settings', { chatsDocked: true });
  await page.evaluate(() => { location.hash = '#/sohbetler' });
  const listed = page.locator(`[data-chat-drop="${chat.id}"], [data-chat-tab="${chat.id}"], .side-chat[data-chat-id="${chat.id}"]`).first();
  await listed.waitFor();
  await listed.evaluate(element => { const data = new DataTransfer(); element.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: data })); element.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: data })); });
  // The chat is open here, so its message box takes the file at once.
  await page.waitForFunction(file => [...document.querySelectorAll('.ac-attachment')].some(item => item.title === file), model);
  await page.evaluate(() => { location.hash = '#/proje-oyun/varliklar?dosyalar=1' });
  await call('/settings', { chatsDocked: false });
  await call(`/sessions/${chat.id}/focus`, {});
  // The box keeps what the steps above put there; this step starts with it empty.
  await call(`/sessions/${chat.id}/kept`, { remove: (await call(`/sessions/${chat.id}/attachments`, {})).files.map(file => file.path) });
  const chats = await context.newPage(); chats.setDefaultTimeout(10000);
  chats.on('pageerror', error => errors.push(error.message));
  await chats.goto(service.urls.chats);
  const box = chats.locator('.ac-box');
  await box.waitFor();
  await box.evaluate((element, file) => {
    const data = new DataTransfer(); data.setData('application/x-atolye-paths', JSON.stringify([file]));
    element.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: data }));
    element.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: data }));
  }, picture);
  assert.equal(await chats.locator('.ac-attachment').getAttribute('title'), picture);

  // From one chat to another in the Chats window: the picture in the first chat's box is dragged to the
  // second chat, whose native drop reports a drag from inside the window without paths.
  const other = await call('/sessions', { agent: 'claude', cwd: game, focus: false });
  await chats.locator('.ac-attachment').evaluate(element => element.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: new DataTransfer() })));
  await call(`/sessions/${other.id}/focus`, {});
  await chats.waitForFunction(() => !document.querySelector('.ac-attachment'));
  const target = await chats.locator('.ac-box').boundingBox();
  await chats.evaluate(({ x, y }) => {
    for (const phase of ['enter', 'over', 'drop']) window.dispatchEvent(new CustomEvent('atolye-file-drop', { detail: { phase, paths: [], x, y } }));
  }, { x: target.x + target.width / 2, y: target.y + target.height / 2 });
  await chats.locator('.ac-attachment').waitFor();
  assert.equal(await chats.locator('.ac-attachment').getAttribute('title'), picture, 'The second chat gets the original file.');
  // A second drop of the same drag adds nothing.
  await chats.locator('.ac-box').evaluate(element => element.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: new DataTransfer() })));
  assert.equal(await chats.locator('.ac-attachment').count(), 1);

  // Dropped on a chat's row or tab instead, the picture goes into that chat's message box without opening it.
  const row = chats.locator(`[data-chat-tab="${chat.id}"], .side-chat[data-chat-id="${chat.id}"], [data-chat-drop="${chat.id}"]`).first();
  await row.waitFor();
  await call(`/sessions/${chat.id}/attachments`, {});
  await chats.locator('.ac-attachment').evaluate(element => element.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: new DataTransfer() })));
  const lit = await row.evaluate(element => { const data = new DataTransfer(); element.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: data })); const on = element.closest('.chat-drop-target') !== null || element.classList.contains('chat-drop-target'); element.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: data })); return on; });
  assert.ok(lit, 'The row lights up under the drag.');
  await chats.locator('.screen-snap-note', { hasText: chat.name }).waitFor();
  assert.deepEqual((await call(`/sessions/${chat.id}/attachments`, {})).paths, [picture], 'The row took the original file.');
  // The Chats window's native drop on a row works the same way.
  await chats.locator('.ac-attachment').evaluate(element => element.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: new DataTransfer() })));
  const spot = await row.boundingBox();
  await chats.evaluate(({ x, y }) => window.dispatchEvent(new CustomEvent('atolye-file-drop', { detail: { phase: 'drop', paths: [], x, y } })), { x: spot.x + spot.width / 2, y: spot.y + spot.height / 2 });
  await until(async () => ((await call(`/sessions/${chat.id}/attachments`, {})).paths || []).length > 0);

  // An asset page shows its concept drawings in a frame: right-click on the drawing, even under its caption.
  const pages = path.join(repo, 'workspace/projeler/oyun/konseptler');
  await mkdir(path.join(pages, 'img'), { recursive: true });
  await writeFile(path.join(pages, 'img', 'kule cizim.png'), png);
  await writeFile(path.join(pages, 'index.html'), '<!doctype html><title>Konseptler</title><h1>Konsept çizimleri</h1><figure style="position:relative;width:200px;height:200px;margin:0"><img src="img/kule%20cizim.png" style="width:200px;height:200px"><figcaption style="position:absolute;inset:auto 0 0 0;height:60px">Kule</figcaption></figure><p id="yazi">Yazı</p>');
  await page.goto(service.urls.workspace + '#/proje-oyun/varliklar?dosyalar=1');
  await page.reload();
  await page.locator('.ap-block .as-tile', { hasText: 'Konseptler' }).click();
  const frame = page.frameLocator('.as-embed iframe');
  await frame.getByText('Konsept çizimleri').waitFor();
  await frame.locator('figcaption').click({ button: 'right' });
  await menu.waitFor();
  assert.equal(await menu.locator('small').innerText(), 'kule cizim.png');
  await menu.getByRole('menuitem', { name: 'Yolu kopyala' }).click();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), path.join(pages, 'img', 'kule cizim.png'));
  await frame.locator('#yazi').click({ button: 'right' });
  await page.waitForTimeout(300);
  assert.equal(await menu.count(), 0, 'Text keeps the page menu.');
  if (shots) await page.screenshot({ path: path.join(shots, 'varlik-sayfasi-menusu.png') });
  assert.deepEqual(errors, []);
  console.log('file menu ui ok');
} finally {
  await browser?.close();
  await service.close();
}
