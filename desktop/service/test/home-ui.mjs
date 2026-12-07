// The Home page greets the user: every screen one step away, the last working day, unapproved chats
// with one-click approval, and a note board that survives a reload. Run after a UI build.
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, cp } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createService } from '../server.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const uiDir = path.resolve(process.env.ATOLYE_UI_DIR || path.join(root, 'dist'));
const shots = process.env.ATOLYE_EVIDENCE_DIR ? path.resolve(process.env.ATOLYE_EVIDENCE_DIR) : null;
await mkdir(path.join(root, '.cache'), { recursive: true });
const repo = await mkdtemp(path.join(root, '.cache/home-ui-'));
for (const dir of ['workspace/projeler/oyun', 'oyun', 'context/gunluk']) await mkdir(path.join(repo, dir), { recursive: true });
await writeFile(path.join(repo, 'workspace/projeler/oyun/ozet.md'), '# Oyun\n');
const pad = value => String(value).padStart(2, '0');
const localDay = date => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
const now = new Date(), day = localDay(now), yesterday = localDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1));
await writeFile(path.join(repo, 'workspace/workspace.json'), JSON.stringify({ entities: [
  { id: 'proje-oyun', title: 'Oyun', description: '', folder: 'projeler/oyun', category: 'game', created: day, updated: day, status: 'active', type: 'standalone', steps: [{ name: 'Özet', path: 'ozet.md' }], project: { path: path.join(repo, 'oyun') } },
  { id: 'egitim', title: 'Eğitim', description: 'İzlenecek dersler', folder: 'projeler/oyun', category: 'research', created: day, updated: day, status: 'active', type: 'standalone', steps: [{ name: 'Eğitim listesi', path: 'ozet.md' }], defaultStep: 0 },
  { id: 'eski', title: 'Eski kart', description: '', folder: 'projeler/oyun', category: 'research', created: day, updated: day, status: 'active', type: 'standalone', steps: [{ name: 'Özet', path: 'ozet.md' }] },
] }));
await writeFile(path.join(repo, 'context/gunluk', `${yesterday}.md`), [
  '# Çalışma günlüğü', '', '## Özet', '- Arazi boyandı.', '- Mescid yenilendi.', '- Sohbet etiketleri düzenlendi.', '- Görsel ekleme düzeltildi.', '', '## Kayıt', '',
  '### Sohbetler (7)', '- **Bir sohbet** · Claude', '', '### Yapılacaklar', '- Eklendi: TOA-9 Yeni iş', '- Bitti: TOA-3 Arazi', '- Bitti: TOA-4 Mescid', '',
].join('\n'));
await mkdir(path.join(repo, '.atolye-durum'), { recursive: true });
await writeFile(path.join(repo, '.atolye-durum/journal.json'), JSON.stringify({ final: { [yesterday]: true } }));
if (uiDir !== path.join(root, 'dist')) await cp(path.join(root, 'public/assets'), path.join(uiDir, 'assets'), { recursive: true });
const here = path.dirname(fileURLToPath(import.meta.url));
const service = await createService({ repo, uiDir, guiBinary: () => ({ file: process.execPath, args: [path.join(here, 'fake-claude.mjs')] }) });

const made = async (name, mark) => {
  const { id } = await service.sessions.create({ agent: 'claude', view: 'gui', name, cwd: path.join(repo, 'oyun') });
  const chat = service.sessions.items.get(id);
  chat.firstPrompt = `${name} işi`;
  chat.lastInputAt = new Date(now.getTime() - 2 * 86400000).toISOString();
  if (mark) chat.mark = mark;
  service.sessions.changed?.(chat);
  return chat;
};
const { id: firstChat } = await made('Duvarı düzelt', 'red');
await made('Kamerayı dene', 'cyan');
await made('Sonraki iş', 'yellow');
const done = await made('Biten iş', 'green');
const reference = await made('Kaynak sohbet');
reference.tags = ['reference'];
assert.ok(done);

let browser;
try {
  browser = await chromium.launch({ headless: true, channel: process.env.ATOLYE_TEST_BROWSER || 'msedge' });
  // Otherwise a new computer opens on Connections first.
  await fetch(service.origin + '/api/readiness/seen', { method: 'POST', headers: { Authorization: `Bearer ${service.token}`, 'Content-Type': 'application/json' }, body: '{}' });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await page.goto(service.urls.workspace);
  await page.locator('.hs-root').waitFor();

  // Unfinished work: approved and reference chats stay out; the newest written leads, what to fix comes first.
  const count = () => page.locator('.hs-count').innerText();
  assert.equal(await count(), '3');
  assert.equal(await page.locator('.hs-chip').count(), 4);
  await page.locator('.hs-chip', { hasText: 'Düzelt' }).click();
  assert.equal(await page.locator('.hs-row').count(), 1);
  assert.match(await page.locator('.hs-row').innerText(), /Duvarı düzelt/);
  await page.locator('.hs-chip', { hasText: 'Tümü' }).click();

  // One click closes the work, and it can be undone.
  await page.locator('.hs-row', { hasText: 'Sonraki iş' }).locator('.hs-approve').click();
  await page.locator('.hs-toast').waitFor();
  await page.waitForFunction(() => document.querySelector('.hs-count')?.textContent === '2');
  await page.locator('.hs-closed', { hasText: 'Bugün 1 iş kapattın' }).waitFor();
  await page.locator('.hs-toast button').click();
  await page.waitForFunction(() => document.querySelector('.hs-count')?.textContent === '3');

  // The last working day reads from the journal.
  const stats = await page.locator('.hs-day .hs-stats strong').allInnerTexts();
  assert.deepEqual(stats.slice(0, 3), ['2', '7', '1']);
  assert.equal(await page.locator('.hs-day .hs-day-lines').first().locator('li').count(), 3);
  assert.match(await page.locator('.hs-hello h1').innerText(), /Selamünaleyküm/);

  // Notes: added, written on, dragged, kept after a reload.
  assert.equal(await page.locator('.hs-note').count(), 0);
  await page.locator('.hs-wall-empty').waitFor();
  await page.locator('.hs-papers button').nth(2).click();
  await page.keyboard.type('Arazi renklerini dene');
  await page.locator('.hs-hello h1').click();
  await page.waitForFunction(async () => document.querySelector('.hs-note-text')?.textContent === 'Arazi renklerini dene');
  const note = page.locator('.hs-note').first(), before = await note.boundingBox();
  await page.mouse.move(before.x + 60, before.y + 50); await page.mouse.down(); await page.mouse.move(before.x + 200, before.y + 150, { steps: 6 }); await page.mouse.up();
  await page.waitForTimeout(200);
  const after = await note.boundingBox();
  assert.ok(after.x > before.x + 100, 'The note moved with the pointer.');
  await page.waitForFunction(() => true);
  await page.reload();
  await page.locator('.hs-note').first().waitFor();
  assert.equal(await page.locator('.hs-note-text').first().innerText(), 'Arazi renklerini dene');
  const reloaded = await page.locator('.hs-note').first().boundingBox();
  assert.ok(Math.abs(reloaded.x - after.x) < 8, 'The note stays where it was dropped.');
  await page.locator('.hs-note').first().hover();
  await page.locator('.hs-note-acts button').nth(1).click();
  await page.locator('.hs-toast', { hasText: 'yapılacaklarına eklendi' }).waitFor();
  await page.locator('.hs-note-acts button').nth(3).click();
  assert.equal(await page.locator('.hs-note').count(), 0);
  await page.locator('.hs-toast button').click();
  assert.equal(await page.locator('.hs-note').count(), 1);

  // The training card has a big link on the home page that opens the curriculum map (egitim-haritasi-ui.mjs).
  const training = page.locator('.hs-side .training-link');
  assert.match(await training.innerText(), /Eğitim[\s\S]*İzlenecek dersler/);
  if (shots) { await page.evaluate(() => document.querySelector('.hs-scroll')?.scrollTo(0, 0)); await page.screenshot({ path: path.join(shots, 'egitim-dugme.png') }); }
  await training.click();
  await page.waitForURL(/#\/egitim-haritasi$/);
  await page.goto(`${service.urls.workspace}#/`);
  await page.locator('.hs-root').waitFor();

  // The bar's pick of a city gives the next prayer time.
  await page.locator('.hs-prayer button').click();
  await page.locator('.hs-prayer-pick select').selectOption('Ankara');
  assert.match(await page.locator('.hs-prayer button').innerText(), /vaktine/);

  // The box goes to what it finds; anything else waits as a new chat's text.
  await page.keyboard.press('Control+k');
  await page.keyboard.type('etiket');
  await page.locator('.hs-results [role=option]').first().waitFor();
  assert.match(await page.locator('.hs-results [role=option]').first().innerText(), /Etiketler/);
  await page.keyboard.press('Enter');
  await page.waitForURL(/#\/etiketler/);

  // Opening the app always starts here, wherever it was left; the old home page stays one step away.
  const second = await browser.newPage({ viewport: { width: 1280, height: 860 } });
  await second.goto(service.urls.workspace);
  await second.locator('.hs-root').waitFor();
  await second.locator('.hs-minis a', { hasText: 'Kartlar' }).click();
  await second.getByRole('heading', { name: 'Eski kart' }).waitFor();
  await second.locator('.today-training', { hasText: 'Eğitim' }).waitFor();
  assert.equal(await second.locator('.hs-root').count(), 0);
  await second.goto(service.urls.workspace);
  await second.locator('.hs-root').waitFor();
  await second.keyboard.press('Control+k');
  await second.keyboard.type('Yeni iş tarifi');
  await second.locator('.hs-results .fresh').waitFor();
  await second.keyboard.press('ArrowUp');
  await second.keyboard.press('Enter');
  await second.waitForURL(/#\/sohbetler/);
  await second.locator('textarea').filter({ hasText: 'Yeni iş tarifi' }).first().waitFor({ timeout: 8000 }).catch(async () => { assert.equal(await second.locator('textarea').first().inputValue(), 'Yeni iş tarifi'); });

  // Once the day's work has begun the card counts today, and the greeting changes.
  service.sessions.items.get(firstChat).lastInputAt = new Date().toISOString();
  await second.goto(service.urls.workspace + '#/');
  await second.reload();
  await second.locator('.hs-hello h1', { hasText: 'Tekrar hoş geldin' }).waitFor();
  assert.match(await second.locator('.hs-day .hs-eyebrow').first().innerText(), /Bugün/);

  // A narrow window has no sideways scroll, and each look keeps its wall.
  const third = await browser.newPage({ viewport: { width: 700, height: 860 } });
  await third.goto(service.urls.workspace);
  await third.locator('.hs-root').waitFor();
  assert.ok(await third.evaluate(() => document.querySelector('.hs-scroll').scrollWidth <= document.querySelector('.hs-scroll').clientWidth + 1), 'No sideways scroll.');
  await third.close();
  for (const appearance of ['terminal', 'gamer', 'mercan']) {
    await page.goto(`${service.urls.workspace}#/`);
    await page.evaluate(async value => { document.documentElement.dataset.appearance = value; }, appearance);
    await page.locator('.hs-wall').waitFor();
    if (shots) await page.screenshot({ path: path.join(shots, `ana-sayfa-${appearance}.png`) });
  }
  assert.deepEqual(errors, []);
  console.log('Home page checks passed.');
} finally {
  await browser?.close();
  await service.close?.();
}
