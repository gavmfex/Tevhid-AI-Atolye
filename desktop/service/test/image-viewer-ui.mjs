// Image viewer: every picture of a chat in message order, arrows, keys, sideways wheel, drag swipe, strip, zoom,
// working toolbar buttons and pictures from a newer message. Fake agent and isolated files; no account or generation.
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createService } from '../server.mjs';

const here = path.dirname(fileURLToPath(import.meta.url)), root = path.resolve(here, '../../..');
await mkdir(path.join(root, '.cache'), { recursive: true });
const base = await mkdtemp(path.join(root, '.cache/image-viewer-ui-'));
const repo = path.join(base, 'repo'), game = path.join(base, 'Oyun'), shots = process.env.ATOLYE_SHOT_DIR || base;
await mkdir(path.join(repo, 'workspace'), { recursive: true });
await mkdir(path.join(game, 'gorseller'), { recursive: true });
await mkdir(shots, { recursive: true });
await writeFile(path.join(repo, 'workspace/workspace.json'), '{"entities":[]}');
const colours = { 'cami-on': ['#d8e8df', '#387458'], 'cami-yan': ['#f1e3c8', '#b4712f'], 'carsi': ['#dfe3f4', '#3f4f9a'], 'okul': ['#f4dede', '#a33b3b'], 'park': ['#e4f1d4', '#4d8a2a'] };
for (const [name, [back, front]] of Object.entries(colours)) await writeFile(path.join(game, 'gorseller', `${name}.svg`), `<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="900" viewBox="0 0 1600 900"><rect width="1600" height="900" fill="${back}"/><circle cx="800" cy="400" r="240" fill="${front}"/><text x="800" y="780" text-anchor="middle" font-family="sans-serif" font-size="72" fill="${front}">${name}</text></svg>`);
const pictures = names => names.map(name => `![${name}](gorseller/${name}.svg)`).join('\n\n');
let service, browser;
try {
  service = await createService({ repo, uiDir: process.env.ATOLYE_TEST_UI || path.join(root, 'dist'), stateDir: path.join(base, 'state'), downloadDir: path.join(base, 'Downloads'), mcpOptions: { home: path.join(base, 'home'), env: {} }, guiBinary: () => ({ file: process.execPath, args: [path.join(here, 'fake-claude.mjs')] }) });
  const chat = await service.sessions.create({ agent: 'claude', view: 'gui', name: 'Görsel gezgini denemesi', cwd: game });
  browser = await chromium.launch({ headless: true, channel: process.env.ATOLYE_TEST_BROWSER || 'msedge' });
  const context = await browser.newContext({ viewport: { width: 1400, height: 900 }, reducedMotion: 'reduce' });
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(service.urls.workspace).origin });
  const page = await context.newPage(); page.setDefaultTimeout(10000);
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await page.goto(`${service.urls.workspace}#/sohbetler`);
  await page.locator('.ac-input-row textarea').fill(`echo:Üç görsel hazır.\n\n${pictures(['cami-on', 'cami-yan', 'carsi'])}`);
  await page.locator('.ac-input-row textarea').press('Enter');
  const reply = page.locator('.agent-row.assistant .agent-markdown').filter({ hasText: 'Üç görsel hazır.' });
  for (const name of ['cami-on', 'cami-yan', 'carsi']) await reply.getByRole('img', { name, exact: true }).waitFor();

  const dialog = page.getByRole('dialog', { name: 'Görsel önizleme', exact: true });
  const caption = dialog.locator('.mak-lightbox-caption');
  const zoom = async () => Number((await dialog.locator('.mak-lightbox-zoom output').innerText()).replace('%', ''));
  const zoomIs = value => dialog.locator('.mak-lightbox-zoom output', { hasText: new RegExp(`^${value}%$`) }).waitFor();
  const showing = async (count, name) => { await caption.filter({ hasText: count }).filter({ hasText: name }).waitFor(); await dialog.locator('.mak-lightbox-stage img').evaluate(img => img.decode().catch(() => {})); };
  await reply.getByRole('button', { name: 'Görseli aç: cami-yan', exact: true }).click();
  await showing('2 / 3', 'cami-yan');
  assert.equal(await dialog.locator('.mak-lightbox-strip button').count(), 3, 'the strip holds each picture of the chat once');
  assert.equal(await dialog.locator('.mak-lightbox-strip button.on').getAttribute('aria-label'), '2. cami-yan');
  assert.equal(await dialog.getByRole('button', { name: 'Düzenle ve işaretle' }).count(), 1, 'the opened picture can be marked up');

  // Keys, the arrows and the strip.
  await page.keyboard.press('ArrowLeft'); await showing('1 / 3', 'cami-on');
  assert.equal(await dialog.getByRole('button', { name: 'Önceki', exact: true }).isDisabled(), true, 'the first picture has nothing before it');
  assert.equal(await dialog.getByRole('button', { name: 'Düzenle ve işaretle' }).count(), 0, 'mark-up belongs to the picture it was opened from');
  await dialog.getByRole('button', { name: 'Sonraki', exact: true }).click(); await showing('2 / 3', 'cami-yan');
  await page.keyboard.press('End'); await showing('3 / 3', 'carsi');
  assert.equal(await dialog.getByRole('button', { name: 'Sonraki', exact: true }).isDisabled(), true);
  await dialog.locator('.mak-lightbox-strip button').first().click(); await showing('1 / 3', 'cami-on');

  // A sideways touchpad swipe is one step however long it runs; a sideways drag at fit size steps as well.
  const stage = await dialog.locator('.mak-lightbox-stage').boundingBox();
  const middle = { x: stage.x + stage.width / 2, y: stage.y + stage.height / 2 };
  await page.mouse.move(middle.x, middle.y);
  for (let step = 0; step < 6; step++) await page.mouse.wheel(40, 0);
  await showing('2 / 3', 'cami-yan');
  await page.waitForTimeout(400);
  await page.mouse.move(middle.x + 200, middle.y); await page.mouse.down();
  for (let step = 1; step <= 8; step++) await page.mouse.move(middle.x + 200 - step * 50, middle.y + 4);
  await page.mouse.up(); await showing('3 / 3', 'carsi');
  await page.mouse.move(middle.x - 200, middle.y); await page.mouse.down(); await page.mouse.move(middle.x - 150, middle.y); await page.mouse.move(middle.x - 160, middle.y); await page.mouse.up();
  await showing('3 / 3', 'carsi');
  assert.equal(await dialog.isVisible(), true, 'a short drag or a click on the picture neither steps nor closes');

  // Zoom: wheel, buttons, double click; a zoomed picture moves sideways instead of stepping; a step fits again.
  const fit = await zoom();
  await page.mouse.wheel(0, -400);
  await page.waitForFunction(value => Number(document.querySelector('.mak-lightbox-zoom output').textContent.replace('%', '')) > value, fit);
  for (let step = 0; step < 6; step++) await page.mouse.wheel(60, 0);
  await page.waitForTimeout(300);
  await showing('3 / 3', 'carsi');
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(shots, 'gorsel-gezgin-yakin.png') });
  await dialog.getByRole('button', { name: 'Sığdır', exact: true }).click(); await zoomIs(fit);
  await dialog.getByRole('button', { name: '1:1', exact: true }).click(); await zoomIs(100);
  await dialog.getByRole('button', { name: 'Yakınlaştır', exact: true }).click(); await zoomIs(125);
  await dialog.getByRole('button', { name: 'Uzaklaştır', exact: true }).click(); await zoomIs(100);
  await page.keyboard.press('ArrowLeft'); await showing('2 / 3', 'cami-yan');
  await zoomIs(fit); // the next picture starts fitted
  await page.mouse.dblclick(middle.x, middle.y);
  await page.waitForFunction(value => Number(document.querySelector('.mak-lightbox-zoom output').textContent.replace('%', '')) > value, fit);
  await page.mouse.dblclick(middle.x, middle.y);
  await page.waitForFunction(value => Number(document.querySelector('.mak-lightbox-zoom output').textContent.replace('%', '')) === value, fit);

  // The toolbar acts on the picture shown.
  const file = path.join(game, 'gorseller', 'cami-yan.svg');
  await dialog.getByRole('status').filter({ hasText: file }).filter({ hasText: '1600 × 900 px' }).waitFor();
  const revealed = page.waitForResponse(response => response.url().endsWith('/api/reveal'));
  await dialog.getByRole('button', { name: "Gezgin'de göster", exact: true }).click();
  assert.equal((await revealed).request().postDataJSON().path, file);
  await dialog.getByRole('button', { name: 'Yolu kopyala', exact: true }).click();
  await dialog.getByRole('status').filter({ hasText: 'Yol kopyalandı' }).waitFor();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), file);
  await dialog.getByRole('button', { name: 'Görseli kopyala', exact: true }).click();
  await dialog.getByRole('status').filter({ hasText: 'Görsel panoya kopyalandı' }).waitFor();
  assert.deepEqual(await page.evaluate(async () => (await navigator.clipboard.read()).flatMap(item => item.types)), ['image/png']);
  assert.equal(await dialog.getByRole('link', { name: 'Orijinali aç', exact: true }).getAttribute('href'), await dialog.locator('.mak-lightbox-stage img').getAttribute('src'));

  // Pictures of a newer message join the row while the viewer is open, in message order.
  service.sessions.input(chat.id, `echo:İki görsel daha.\n\n${pictures(['okul', 'park'])}`, { submit: true });
  await caption.filter({ hasText: '2 / 5' }).waitFor({ timeout: 15000 });
  await page.keyboard.press('End'); await showing('5 / 5', 'park');
  await dialog.locator('.mak-lightbox-strip button').nth(3).click(); await showing('4 / 5', 'okul');
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(shots, 'gorsel-gezgin-sohbet.png') });
  await page.keyboard.press('Escape'); await dialog.waitFor({ state: 'detached' });
  assert.equal(await page.locator('.agent-rewind').count(), 0, 'Esc in the viewer must not open chat rewind');

  // Narrow window: the toolbar wraps and nothing leaves the screen.
  await page.setViewportSize({ width: 640, height: 820 });
  await page.locator('.agent-row.assistant').getByRole('button', { name: 'Görseli aç: park', exact: true }).click();
  await showing('5 / 5', 'park');
  assert.ok(await dialog.evaluate(element => [...element.querySelectorAll('.mak-lightbox-toolbar button')].every(button => button.getBoundingClientRect().right <= innerWidth)));
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(shots, 'gorsel-gezgin-dar.png') });
  await dialog.getByRole('button', { name: 'Kapat', exact: true }).click(); await dialog.waitFor({ state: 'detached' });
  assert.deepEqual(errors, []);
  console.log(`Image viewer UI passed: chat order, arrows, keys, sideways wheel, drag swipe, strip, zoom, toolbar and newer messages. Screenshots: ${shots}`);
} finally { await browser?.close(); await service?.close(); }
