// İş raporu in a real browser (2026-11-27): the small card on Home shows this week, today's lines and the last update;
// a click opens the report: weeks on the left (newest first, this one chosen, kept in view while the report scrolls),
// the chosen week's days as tabs with today open, project groups, the week's summary and "Haftayı kopyala". A file
// Beyin rewrites shows at once; an older week opens with one click and from atolye://is-raporu/<monday>.
// Run after a UI build (npm run build). ATOLYE_SHOTS=<folder> saves is-raporu-ana-sayfa.png and is-raporu-ekrani.png.
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { cp, mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createService } from '../server.mjs';

const here = path.dirname(fileURLToPath(import.meta.url)), root = path.resolve(here, '../../..');
const uiDir = path.resolve(process.env.ATOLYE_UI_DIR || path.join(root, 'dist'));
const shots = process.env.ATOLYE_SHOTS ? path.resolve(process.env.ATOLYE_SHOTS) : null;
if (shots) await mkdir(shots, { recursive: true });
await mkdir(path.join(root, '.cache'), { recursive: true });
const repo = await mkdtemp(path.join(root, '.cache', 'is-raporu-ui-'));
const pad = value => String(value).padStart(2, '0');
const localDay = date => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
const MONTHS = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'];
const DAYS = ['Pazar', 'Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi'];
const now = new Date();
const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7), 12);
const before = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() - 7, 12);
const plus = (date, days) => new Date(date.getFullYear(), date.getMonth(), date.getDate() + days, 12);
const heading = date => `## ${date.getDate()} ${MONTHS[date.getMonth()]} ${DAYS[date.getDay()]}`;
const todayAt = (now.getDay() + 6) % 7;
const week = extra => [`# İş raporu · bu hafta`, '', '> Her akşam yazılır.', '',
  ...Array.from({ length: 7 }, (_, index) => {
    const date = plus(monday, index);
    if (index === todayAt) return [heading(date), '', '### Örnek Oyun', '- Spor salonu tabelası: v10 Unity\'de asıl', '- Manav çevresi: iki saksı (onaylı)', '', '### Animasyon', '- Animasyon kartı açıldı', ...extra, ''];
    if (index === (todayAt + 6) % 7 && index < todayAt) return [heading(date), '', '### Atölye', '- Dünkü iş: kuruldu', ''];
    return [heading(date), ''];
  }).flat(), '## Hafta özeti', '', '- Kasaba binaları bitti', ''].join('\n');

const dir = path.join(repo, 'workspace', 'is-raporu');
await mkdir(dir, { recursive: true });
await writeFile(path.join(repo, 'workspace/workspace.json'), JSON.stringify({ entities: [
  { id: 'ornek-oyun', title: 'Örnek Oyun', description: '', folder: 'projeler/kasaba', category: 'game', created: localDay(now), updated: localDay(now), status: 'active', type: 'standalone', steps: [], project: { path: path.join(repo, 'kasaba') } },
] }));
await writeFile(path.join(dir, `${localDay(monday)}.md`), week([]));
await writeFile(path.join(dir, `${localDay(before)}.md`), [`# İş raporu · geçen hafta`, '', heading(before), '', '### Eğitim', '- Geçen haftanın işi: bitti', '', '## Hafta özeti', ''].join('\n'));
if (uiDir !== path.join(root, 'dist')) await cp(path.join(root, 'public/assets'), path.join(uiDir, 'assets'), { recursive: true });
const service = await createService({ repo, uiDir, stateDir: path.join(repo, '.state'), guiBinary: () => ({ file: process.execPath, args: [path.join(here, 'fake-claude.mjs')] }) });
const call = (route, data) => fetch(`${service.origin}/api${route}`, { method: 'POST', headers: { Authorization: `Bearer ${service.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(data) });

let browser;
try {
  await call('/readiness/seen', {});
  await call('/settings', { appearance: 'mercan', colorScheme: 'dark' });
  browser = await chromium.launch({ headless: true, channel: process.env.ATOLYE_TEST_BROWSER || 'msedge' });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(service.urls.workspace).origin });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await page.goto(`${service.urls.workspace}#/`);

  // Home: the small card in the side column, between the day's summary and the note board.
  const card = page.locator('.hs-side .wr-card');
  await card.waitFor();
  await page.waitForFunction(() => /Bugün 3 madde/.test(document.querySelector('.wr-card small')?.textContent || ''));
  const cardText = await card.innerText();
  assert.match(cardText, /İş raporu/);
  assert.match(cardText, new RegExp(`${monday.getDate()}`), 'the week is named');
  assert.match(cardText, /\d{2}:\d{2}/, 'the last update');
  assert.equal(await page.locator('.hs-side').evaluate(side => [...side.children].findIndex(item => item.classList.contains('wr-card'))), 1, 'right under the day card');
  if (shots) { await page.waitForTimeout(300); await page.screenshot({ path: path.join(shots, 'is-raporu-ana-sayfa.png') }); }

  // The report: this week chosen, today's tab open with its groups, the summary counted.
  await card.click();
  await page.locator('.wr-root').waitFor();
  assert.equal(await page.evaluate(() => window.location.hash), '#/is-raporu');
  assert.match(await page.locator('.wr-title h1').innerText(), new RegExp(`^${monday.getDate()}`), 'named from its Monday');
  const weeks = page.locator('.wr-week');
  assert.equal(await weeks.count(), 2);
  assert.match(await weeks.nth(0).innerText(), /Bu hafta/);
  assert.equal(await weeks.nth(0).getAttribute('aria-current'), 'page');
  assert.match(await weeks.nth(1).innerText(), /1 madde/);
  assert.equal(await page.locator('.wr-day').count(), 7);
  const chosen = page.locator('.wr-day[aria-selected="true"]');
  assert.match(await chosen.innerText(), /Bugün/);
  assert.equal(await page.locator('.wr-day-view h2').innerText(), heading(now).slice(3));
  assert.deepEqual(await page.locator('.wr-group-name').allInnerTexts(), ['Örnek Oyun', 'Animasyon']);
  assert.equal(await page.locator('.wr-group strong').first().innerText(), 'Spor salonu tabelası');
  assert.equal(await page.locator('.wr-group .ws-mark').count(), 1, 'a known project shows its own mark');
  assert.match(await page.locator('.wr-summary').innerText(), /Kasaba binaları bitti/);
  assert.equal(await page.locator('.wr-totals b').first().innerText(), todayAt > 0 ? '4' : '3');

  // Copy the week: the Markdown goes to the clipboard.
  await page.getByRole('button', { name: 'Haftayı kopyala' }).click();
  await page.getByRole('button', { name: 'Kopyalandı' }).waitFor();
  assert.match(await page.evaluate(() => navigator.clipboard.readText()), /## Hafta özeti/);

  // Beyin adds a line: the screen and the count follow without a reload.
  await writeFile(path.join(dir, `${localDay(monday)}.md`), week(['- Yeni satır: eklendi']));
  await page.waitForFunction(() => document.querySelector('.wr-day-head span')?.textContent === '4 madde');
  assert.match(await page.locator('.wr-day-view').innerText(), /Yeni satır/);

  // Long reports scroll in the middle; the weeks and the day tabs stay in view.
  await writeFile(path.join(dir, `${localDay(monday)}.md`), week(Array.from({ length: 40 }, (_, index) => `- Uzun satır ${index + 1}: rapor kayar`)));
  await page.waitForFunction(() => document.querySelector('.wr-day-head span')?.textContent === '43 madde');
  await page.locator('.wr-reading').evaluate(node => { node.scrollTop = node.scrollHeight; });
  const weekBox = await weeks.nth(1).boundingBox(), tabBox = await chosen.boundingBox();
  assert.ok(weekBox && weekBox.y > 0 && weekBox.y < 900, 'the week list stays in view');
  assert.ok(tabBox && tabBox.y > 0 && tabBox.y < 300, 'the day tabs stay at the top');
  await writeFile(path.join(dir, `${localDay(monday)}.md`), week([]));
  await page.waitForFunction(() => document.querySelector('.wr-day-head span')?.textContent === '3 madde');
  await page.locator('.wr-reading').evaluate(node => { node.scrollTop = 0; });
  if (shots) { await page.waitForTimeout(300); await page.screenshot({ path: path.join(shots, 'is-raporu-ekrani.png') }); }

  // Another day, then last week with one click; it opens on its last written day.
  await page.locator('.wr-day').nth(todayAt === 6 ? 0 : 6).click();
  assert.match(await page.locator('.wr-day-view').innerText(), /madde yazılmadı|henüz madde/);
  await weeks.nth(1).click();
  await page.waitForFunction(id => window.location.hash === `#/is-raporu/${id}`, localDay(before));
  await page.waitForFunction(() => document.querySelector('.wr-week[aria-current="page"]')?.textContent?.includes('1 madde'));
  assert.match(await page.locator('.wr-day-view').innerText(), /Geçen haftanın işi/);
  assert.match(await page.locator('.wr-day[aria-selected="true"]').innerText(), /Pzt/);

  // The atolye:// address of a week opens it; a week without a file says so.
  await page.goto(`${service.urls.workspace}#/is-raporu/2020-01-06`);
  await page.locator('.wr-missing').waitFor();
  assert.equal(await page.locator('.wr-day').count(), 7);
  assert.ok(await page.getByRole('button', { name: 'Haftayı kopyala' }).isDisabled());
  await page.goto(`${service.urls.workspace}#/`);
  await page.locator('.hs-side .wr-card').waitFor();

  assert.deepEqual(errors, []);
  console.log('İş raporu checks passed.');
} finally {
  await browser?.close();
  await service.close?.();
}
