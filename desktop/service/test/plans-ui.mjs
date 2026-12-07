// Plan Ağı: the three-tab plan page. Part one builds a plan through the page: a board picture and note,
// undo, a card's own page, a list entry, Present, the sections dialog. Part two opens a temp copy of the
// user's real plan (when it is on this machine; a built-in sample otherwise): the idea fields, notes,
// the card panel, decisions, the road, old links, Esc, the appearances, overflow, and that a save loses nothing.
// Nothing touches the real workspace; its plan.json is only read and is checked unchanged at the end.
// Run after a UI build.
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { copyFile, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { deflateSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { createService } from '../server.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../..');
const uiDir = path.resolve(process.env.ATOLYE_UI_DIR || path.join(root, 'dist'));
const shots = process.env.ATOLYE_EVIDENCE_DIR ? path.resolve(process.env.ATOLYE_EVIDENCE_DIR) : null;
if (shots) await mkdir(shots, { recursive: true });
await mkdir(path.join(root, '.cache'), { recursive: true });
const base = await mkdtemp(path.join(root, '.cache/plans-ui-'));
const repo = path.join(base, 'repo');
const realFolder = process.env.ATOLYE_REAL_PLAN_DIR;
const realFile = realFolder ? path.join(realFolder, 'plan.json') : null;
const realBefore = realFile ? await readFile(realFile).catch(() => null) : null;
const sha = data => createHash('sha256').update(data).digest('hex');
if (realFolder) assert.ok(!path.resolve(repo).startsWith(path.resolve(realFolder, '../..') + path.sep), 'the test works outside the real workspace');

const until = async (check, timeout = 8000) => { const end = Date.now() + timeout; while (!(await check())) { if (Date.now() > end) throw new Error('Timed out'); await new Promise(resolve => setTimeout(resolve, 60)); } };
const planFile = id => path.join(repo, 'workspace/planlar', id, 'plan.json');
const planJson = (id = 'deneme-plani') => readFile(planFile(id), 'utf8').then(JSON.parse).catch(() => null);

/** A small solid-colour PNG, so the board can read its size. */
function png(width, height, [r, g, b]) {
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = data => { let c = 0xffffffff; for (const byte of data) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const out = Buffer.alloc(12 + data.length); out.writeUInt32BE(data.length, 0); out.write(type, 4, 'latin1'); data.copy(out, 8); out.writeUInt32BE(crc(out.subarray(4, 8 + data.length)), 8 + data.length); return out; };
  const header = Buffer.alloc(13); header.writeUInt32BE(width, 0); header.writeUInt32BE(height, 4); header[8] = 8; header[9] = 2;
  const rows = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) rows.set([r, g, b], y * (width * 3 + 1) + 1 + x * 3);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
}

// The sample when the real plan is not here, shaped like it: a framed board, two card sections with an
// empty third, documents, a list, a roadmap and a decision table.
const samplePlan = () => ({ version: 1, title: 'Örnek Oyun', emoji: '🕌', color: '#f97316', project: 'proje-oyun', sections: [
  { id: 'tk-pano', title: 'Plan Ağı', emoji: '🗺️', kind: 'board', board: { items: [{ id: 'f1', type: 'frame', x: 0, y: 0, w: 400, h: 300, z: 0, text: '1 · Referanslar' }, { id: 'f2', type: 'frame', x: 500, y: 0, w: 400, h: 300, z: 0, text: '2 · Tur 1' }, { id: 'n1', type: 'note', x: 10, y: 10, w: 100, h: 100, z: 1, text: 'Not' }], links: [], background: 'dots', snap: true } },
  { id: 'tk-binalar', title: 'Binalar', emoji: '🏠', kind: 'cards', fields: [], levelColumns: [], cards: [{ id: 'tk-b-mescid', title: 'Mescit', line: 'Kasabanın kalbi', text: 'Uzun açıklama. '.repeat(100), values: {}, gallery: [], levels: [] }, { id: 'tk-b-manav', title: 'Manav', values: {}, gallery: [], levels: [] }] },
  { id: 'tk-karakterler', title: 'Karakterler', emoji: '🧑', kind: 'cards', fields: [], levelColumns: [], cards: [{ id: 'tk-k-oyuncu', title: 'Oyuncu', values: {}, gallery: [], levels: [] }] },
  { id: 'tk-bos', title: 'Avatarlar', emoji: '🙂', kind: 'cards', fields: [], levelColumns: [], cards: [] },
  { id: 'tk-stil', title: 'Stil Kiti', emoji: '📘', kind: 'doc', text: '# Stil\n\nSıcak saat ışığı.\n' },
  { id: 'tk-promptlar', title: 'Promptlar', emoji: '📝', kind: 'list', copy: true, entries: [{ id: 'p1', title: 'Bina', text: 'warm' }] },
  { id: 'tk-kararlar', title: 'Karar kaydı', emoji: '✅', kind: 'table', columns: ['Tarih', 'Konu', 'Karar', 'Durum'], rows: [['2026-10-26', 'Vizyon', 'Kasaba oyunu.', 'Kesin'], ['2026-11-04', 'Arazi', 'Hafif çim.', 'Kesin']] },
  { id: 'tk-yol', title: 'Yol haritası', emoji: '🧭', kind: 'doc', text: '### FAZ A — Vizyon\n- [x] **A1. Fikir**\n- [ ] **A2. Evren**\n' },
] });

// Part two's project: its introduction seeds the idea fields, one asset points at a plan card.
const raw = realBefore ? JSON.parse(realBefore.toString()) : samplePlan();
const usesReal = !!realBefore;
// The real plan may already hold notes of its own; the checks below count on top of them.
const priorNotes = raw.notes || [], priorOf = kind => priorNotes.filter(note => note.kind === kind).length;
const PROJECT = raw.project || 'proje-oyun';
const anchor = raw.sections.find(item => item.id === 'tk-binalar') ?? raw.sections.find(item => item.kind === 'cards' && item.cards?.length);
const anchorCard = anchor.cards.find(item => item.id === 'tk-b-mescid') ?? anchor.cards[0];
const folder = path.join(repo, 'workspace/projeler/oyun');
await mkdir(path.join(folder, 'binalar'), { recursive: true });
await mkdir(path.join(repo, 'oyun'), { recursive: true });
await writeFile(path.join(folder, 'ozet.md'), '# Oyun\n');
await writeFile(path.join(folder, 'binalar/index.html'), '<title>Binalar</title>');
await writeFile(path.join(folder, 'binalar/veri.js'), `window.SAYFA = { renk: '#FB923C', varliklar: [{ id: 'mescit', ad: 'Mescit', tur: 'Bina', durum: 'onayli', unity: 'aktarildi', plan: 'ornek-oyun/${anchor.id}/${anchorCard.id}', ozet: 'Kısa.' }] };`);
const introduction = usesReal && process.env.ATOLYE_REAL_INTRO_FILE ? await readFile(process.env.ATOLYE_REAL_INTRO_FILE, 'utf8').catch(() => null) : null;
const showcase = introduction ? JSON.parse(introduction) : { tagline: 'Tüm yaşlar için 3D kasaba oyunu.', about: 'Oyuncu kasabasını kurar.\n\nGörsel dil “Sıcak Saat”: krem duvarlar.', facts: ['3D kasaba', 'Mobil'] };
await writeFile(path.join(folder, 'proje.json'), JSON.stringify({ tagline: showcase.tagline, about: showcase.about, facts: showcase.facts }));
const day = new Date().toISOString().slice(0, 10);
await writeFile(path.join(repo, 'workspace/workspace.json'), JSON.stringify({ entities: [{ id: PROJECT, title: 'Oyun', description: '', folder: 'projeler/oyun', category: 'game', created: day, updated: day, status: 'active', type: 'standalone', steps: [{ name: 'Özet', path: 'ozet.md' }], project: { path: path.join(repo, 'oyun'), kind: 'unity' } }] }));
// The copy: plan.json, and just the pictures the page shows (the whole folder is hundreds of megabytes).
const copyDir = path.join(repo, 'workspace/planlar/ornek-oyun');
await mkdir(path.join(copyDir, 'gorseller'), { recursive: true });
// The road and the idea fields are built from empty below, so the copy leaves out any the real plan already holds.
await writeFile(planFile('ornek-oyun'), JSON.stringify({ ...raw, project: PROJECT, road: undefined, idea: undefined }, null, 1));
if (usesReal) {
  const shown = new Set([raw.cover, ...raw.sections.flatMap(item => [...(item.cards || []).map(card => card.image), ...(item.board?.items || []).filter(entry => entry.type === 'image').map(entry => entry.src)])].filter(file => file && !/^https?:|^data:/.test(file)));
  for (const file of shown) { const target = path.join(copyDir, file); await mkdir(path.dirname(target), { recursive: true }); await copyFile(path.join(realFolder, file), target).catch(() => {}); }
}

const service = await createService({ repo, uiDir, guiBinary: () => ({ file: process.execPath, args: [path.join(here, 'fake-claude.mjs')] }) });
const settings = data => fetch(service.origin + '/api/settings', { method: 'POST', headers: { Authorization: `Bearer ${service.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
await fetch(service.origin + '/api/readiness/seen', { method: 'POST', headers: { Authorization: `Bearer ${service.token}`, 'Content-Type': 'application/json' }, body: '{}' });

/** Every value the source holds is still there: normalizing may add default keys, never drop or change one (an empty text may go). */
function assertKept(source, saved, where = 'plan') {
  if (Array.isArray(source)) { assert.ok(Array.isArray(saved), `${where}: still a list`); assert.equal(saved.length, source.length, `${where}: same length`); source.forEach((item, index) => assertKept(item, saved[index], `${where}/${item?.id ?? index}`)); return; }
  if (source && typeof source === 'object') { assert.ok(saved && typeof saved === 'object', `${where}: still an object`); for (const key of Object.keys(source)) assertKept(source[key], saved[key], `${where}.${key}`); return; }
  // An empty optional text is stored as absent.
  if (source === '' && saved === undefined) return;
  if (source === '' && saved === undefined) return; // an empty value and a missing one mean the same
  assert.equal(saved, source, where);
}

let browser, page;
const shot = async name => { if (shots) await page.screenshot({ path: path.join(shots, `plan-agi-${name}.png`) }); };
try {
  browser = await chromium.launch({ headless: true, channel: process.env.ATOLYE_TEST_BROWSER || 'msedge' });
  page = await browser.newPage({ viewport: { width: 1400, height: 880 } });
  page.setDefaultTimeout(15000);
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await settings({ appearance: 'gamer', colorScheme: 'dark', accentColor: '#ff5b6e' });

  // ------- Part one: a new plan, built through the page ---------------------------------------------
  await page.goto(`${service.urls.workspace}#/plan-agi`);
  await page.locator('.pt-hero .pt-tool', { hasText: 'Yeni plan' }).click();
  const dialog = page.locator('.pl-dialog');
  await dialog.locator('input').first().fill('Deneme Planı');
  await dialog.locator('.desk-primary').click();
  await page.locator('.pl-tabs a[data-tab="fikir"]').waitFor();
  assert.deepEqual(await page.locator('.pl-tabs a').allTextContents(), ['Fikir', 'Yol', 'Notlar']);
  assert.equal(await page.locator('.pl-tabs a[data-tab="fikir"]').getAttribute('aria-selected'), 'true');
  assert.equal(await page.locator('.ws-row[href="#/plan-agi"]').getAttribute('aria-current'), 'page');
  assert.equal(await page.locator('.pl-nav-row').count(), 0, 'the section list is gone');
  // An empty plan: placeholder questions, a dashed drop area, empty card sections all offered as chips.
  assert.equal(await page.locator('[data-field="sentence"] textarea').getAttribute('placeholder'), 'Bu oyun ne? Tek cümleyle yaz.');
  assert.equal(await page.locator('[data-field="sentence"] textarea').inputValue(), '');
  await page.locator('.pl-drop', { hasText: 'İlk referansı' }).waitFor();
  assert.deepEqual(await page.locator('.pl-bhead.wrap .pl-chips button').allTextContents(), ['Binalar', 'Karakterler', 'Avatarlar', 'Ekranlar ve UI']);
  await shot('0-bos-fikir');
  // A picture dropped on the empty area lands on the board and shows in the strip.
  const dropped = await page.evaluateHandle(async bytes => { const data = new DataTransfer(); data.items.add(new File([new Uint8Array(bytes)], 'ilk.png', { type: 'image/png' })); return data; }, [...png(300, 200, [40, 140, 180])]);
  await page.locator('.pl-drop', { hasText: 'İlk referansı' }).dispatchEvent('drop', { dataTransfer: dropped });
  await page.locator('.pl-strip img').waitFor();
  await until(async () => (await planJson())?.sections[0].board.items.length === 1);

  await page.locator('.pl-board-open').click();
  await page.locator('.pb-surface').waitFor();
  await page.locator('.pb-tools input[type=file], input[type=file][accept="image/*"]').first().setInputFiles({ name: 'cami.png', mimeType: 'image/png', buffer: png(400, 300, [46, 160, 120]) });
  await page.locator('.pb-item.selected.pb-image img').waitFor();
  const image = await page.locator('.pb-item.selected').boundingBox();
  assert.ok(image.width / image.height > 1.2, 'the picture keeps its proportions');
  await until(async () => (await planJson())?.sections[0].board.items.length === 2);
  const surface = await page.locator('.pb-surface').boundingBox();
  // Esc first clears the board's selection and stays on the board.
  await page.keyboard.press('Escape');
  await page.locator('.pb-surface').waitFor();
  assert.equal(await page.locator('.pb-item.selected').count(), 0);
  await page.keyboard.press('n');
  await page.mouse.click(surface.x + surface.width - 260, surface.y + 220);
  await page.locator('.pb-note .pb-editor').fill('Kasabanın girişi');
  await page.mouse.click(surface.x + 80, surface.y + surface.height - 60);
  await until(async () => (await planJson())?.sections[0].board.items.some(item => item.type === 'note' && item.text === 'Kasabanın girişi'));
  await shot('1-pano');
  await page.keyboard.press('l');
  await page.locator('.pb-image').last().click();
  await page.locator('.pb-note').click();
  await until(async () => (await planJson())?.sections[0].board.links.length === 1);
  await page.keyboard.press('Control+z');
  await until(async () => (await planJson())?.sections[0].board.links.length === 0);
  await page.keyboard.press('Control+y');
  await until(async () => (await planJson())?.sections[0].board.links.length === 1);
  await page.keyboard.press('Escape');

  // A building card through the Fikir tab's dashed button, on its own full page.
  const planId = 'deneme-plani';
  await page.evaluate(id => { location.hash = `#/plan-agi/${id}` }, planId);
  await page.locator('.pl-gal.add').click();
  await page.locator('.pl-card-name').fill('Cami');
  await page.locator('.pl-card-line').fill('Kasabanın kalbi');
  await page.locator('.pl-fields input').first().fill('İbadet');
  await page.locator('.pl-grid-new').click();
  await page.locator('.pl-grid tbody tr').nth(0).locator('input').nth(0).fill('1');
  await page.locator('.pl-grid-new').click();
  assert.equal(await page.locator('.pl-grid tbody tr').nth(1).locator('input').nth(0).inputValue(), '2', 'a new level row continues the numbers');
  await page.locator('.pl-grid tbody tr').nth(1).locator('input').nth(3).fill('+5 yıldız');
  await until(async () => { const card = (await planJson())?.sections.find(item => item.title === 'Binalar').cards[0]; return card?.title === 'Cami' && card.levels[1]?.[3] === '+5 yıldız' && card.values.tur === 'İbadet'; });
  await page.locator('.pl-card-page input[type=file][multiple]').setInputFiles([
    { name: 'cami-on.png', mimeType: 'image/png', buffer: png(320, 240, [200, 120, 60]) },
    { name: 'cami-yan.png', mimeType: 'image/png', buffer: png(240, 320, [60, 120, 200]) }]);
  await page.locator('.pl-shots figure').nth(1).waitFor();
  await page.locator('.pl-shots figure').first().locator('a').click();
  await page.locator('dialog.mak-lightbox[open] .mak-lightbox-caption', { hasText: '1 / 2' }).waitFor();
  await page.keyboard.press('Escape');
  await until(async () => await page.locator('dialog.mak-lightbox').count() === 0);
  await page.locator('.pl-card-name').waitFor();
  await shot('2-bina-sayfasi');
  // Esc from the card page: its section, then the Fikir tab, then the plan list.
  await page.locator('.pl-card-name').blur();
  await page.keyboard.press('Escape');
  await page.locator('.pl-section-head h2', { hasText: 'Binalar' }).waitFor();
  await page.locator('.pt-tile', { hasText: 'Cami' }).waitFor();
  await page.keyboard.press('Escape');
  await page.locator('[data-field="sentence"]').waitFor();
  await page.keyboard.press('Escape');
  await page.locator('.pl-screen .pt-tile', { hasText: 'Deneme Planı' }).waitFor();

  // A prompt in a list section, reached from its tile under Kurallar.
  await page.locator('.pl-screen .pt-tile', { hasText: 'Deneme Planı' }).click();
  await page.locator('.pl-rule', { hasText: 'Promptlar' }).click();
  await page.locator('.pl-bar .pt-tool', { hasText: 'Yeni kayıt' }).click();
  await page.locator('.pl-entry-title').fill('Bina çizimi');
  await page.locator('textarea.pl-entry-text').fill('cute flat mosque, soft colours');
  await until(async () => (await planJson())?.sections.find(item => item.title === 'Promptlar').entries[0]?.text === 'cute flat mosque, soft colours');

  // Present from the menu: full screen, one section at a time.
  await page.locator('.pl-menu-open').click();
  await page.locator('.pl-menu-present').click();
  await page.locator('.pl-present-head h1', { hasText: 'Promptlar' }).waitFor();
  await page.waitForTimeout(300);
  await shot('3-sunum');
  await page.locator('.pl-present-dots button[title="Binalar"]').click();
  await page.locator('.pl-present .pl-gcard', { hasText: 'Cami' }).click();
  await page.locator('.pl-present .pl-card-info h2', { hasText: 'Cami' }).waitFor();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await until(async () => await page.locator('.pl-present-head').count() === 0);
  // Present's Esc must not also walk the page back.
  await page.locator('.pl-section-head h2', { hasText: 'Promptlar' }).waitFor();

  // The sections dialog: add, rename, reorder, hide, remove. Undo brings a removed one back.
  await page.evaluate(id => { location.hash = `#/plan-agi/${id}` }, planId);
  await page.locator('.pl-menu-open').click();
  await page.locator('.pl-menu-sections').click();
  const row = name => page.locator('.pl-dialog .pl-sections li').filter({ has: page.locator(`input[value="${name}"]`) });
  await row('Avatarlar').locator('.pl-sections-hide').click();
  await until(async () => (await planJson())?.sections.find(item => item.title === 'Avatarlar')?.hidden === true);
  await row('Skiller').locator('input').fill('Yetenekler');
  await until(async () => (await planJson())?.sections.some(item => item.title === 'Yetenekler'));
  const order = async () => (await planJson()).sections.map(item => item.title);
  const before = await order(); const at = before.indexOf('Yetenekler');
  await row('Yetenekler').locator('button[aria-label="Yukarı taşı"]').click();
  await until(async () => (await order()).indexOf('Yetenekler') === at - 1);
  await page.locator('.pl-sections-add').click();
  await page.locator('.pl-dialog input').first().fill('Sesler');
  await page.locator('.pl-dialog .desk-primary').click();
  await until(async () => (await planJson())?.sections.some(item => item.title === 'Sesler'));
  await page.locator('.pl-section-head h2', { hasText: 'Sesler' }).waitFor();
  await page.locator('.pl-menu-open').click();
  await page.locator('.pl-menu-sections').click();
  await row('Sesler').locator('.danger').click();
  await row('Sesler').locator('.danger').click();
  await until(async () => !(await planJson())?.sections.some(item => item.title === 'Sesler'));
  await page.keyboard.press('Escape');
  await page.locator('[data-field="sentence"]').waitFor();
  await page.locator('.pl-tabs a[data-tab="fikir"]').click();
  await page.keyboard.press('Control+z');
  await until(async () => (await planJson())?.sections.some(item => item.title === 'Sesler'));

  // A hidden section keeps its old link; a section named like a tab keeps its plain route, the tab moves.
  const hiddenId = (await planJson()).sections.find(item => item.title === 'Avatarlar').id;
  await page.evaluate(([id, section]) => { location.hash = `#/plan-agi/${id}/${section}` }, [planId, hiddenId]);
  await page.locator('.pl-section-head h2', { hasText: 'Avatarlar' }).waitFor();
  await page.evaluate(id => { location.hash = `#/plan-agi/${id}` }, planId);
  assert.equal(await page.locator('.pl-bhead.wrap .pl-chips button', { hasText: 'Avatarlar' }).count(), 0, 'a hidden section is not offered');
  await until(async () => await page.locator('.pl-menu-open').count() === 1);
  await page.locator('.pl-menu-open').click();
  await page.locator('.pl-menu p.pl-save', { hasText: 'Kaydedildi' }).waitFor();
  await page.keyboard.press('Escape');
  await page.goto(`${service.urls.workspace}#/plan-agi`);
  await page.locator('.pt-tile', { hasText: 'Deneme Planı' }).waitFor();
  await shot('5-planlar');

  // A plan whose sections clash with the tab words.
  await mkdir(path.dirname(planFile('carpisma')), { recursive: true });
  await writeFile(planFile('carpisma'), JSON.stringify({ version: 1, title: 'Çarpışma', sections: [{ id: 'notlar', title: 'Eski notlar', emoji: '📄', kind: 'doc', text: 'Eski içerik' }] }));
  await page.evaluate(() => { location.hash = '#/plan-agi/carpisma/notlar' });
  await page.locator('.pl-section-head h2', { hasText: 'Eski notlar' }).waitFor();
  assert.equal(await page.locator('.pl-tabs a[data-tab="notlar"]').getAttribute('href'), '#/plan-agi/carpisma/_notlar');
  await page.locator('.pl-tabs a[data-tab="notlar"]').click();
  await page.locator('.pl-compose textarea').waitFor();

  // ------- Part two: the copy of the real plan ------------------------------------------------------
  const ID = 'ornek-oyun', KEY = `${anchor.id}/${anchorCard.id}`;
  const open = (suffix = '') => page.evaluate(hash => { location.hash = hash }, `#/plan-agi/${ID}${suffix}`);
  await open();
  await page.locator('[data-field="sentence"] textarea').waitFor();
  // Fields seed from the project's introduction; nothing is saved until one is edited.
  await page.waitForFunction(text => document.querySelector('[data-field="sentence"] textarea')?.value === text, showcase.tagline);
  assert.ok((await page.locator('[data-field="play"] textarea').inputValue()).length > 0, 'how it plays comes from the introduction');
  assert.match(await page.locator('[data-field="look"] textarea').inputValue(), /Görsel dil|Sıcak Saat/);
  assert.match(await page.locator('[data-field="scale"] textarea').inputValue(), /·/);
  await page.waitForTimeout(1000);
  assert.equal((await planJson(ID)).idea, undefined, 'seeds are shown, not saved');
  await page.locator('.pl-strip button').first().waitFor();
  await shot('r-fikir-koyu');

  await page.locator('[data-field="scale"] textarea').fill('Mobil · 10 bölge');
  await page.waitForTimeout(100);
  await until(async () => (await planJson(ID)).idea?.scale === 'Mobil · 10 bölge');
  assert.equal((await planJson(ID)).idea.sentence, undefined, 'only the edited field is stored');
  await page.locator('[data-field="scale"] textarea').blur();
  await page.locator('[data-field="play"] textarea').fill('');
  await until(async () => (await planJson(ID)).idea?.play === '');
  assert.equal(await page.locator('[data-field="play"] textarea').inputValue(), '', 'a field the user emptied is not filled in again');
  await page.locator('[data-field="play"] textarea').blur();
  await page.keyboard.press('Control+z');
  await until(async () => (await planJson(ID)).idea?.play === undefined);
  await page.waitForFunction(() => document.querySelector('[data-field="play"] textarea')?.value !== '');

  // Fikir leaves out the road and the decision record; rules are tiles.
  const titles = await page.locator('.pl-rule b').allTextContents();
  const decisionTitle = raw.sections.find(item => item.id === 'tk-kararlar').title, roadTitle = raw.sections.find(item => item.id === 'tk-yol').title;
  assert.ok(titles.length > 0 && !titles.includes(decisionTitle), 'rules do not hold the decision record');
  for (const section of raw.sections.filter(item => ['doc', 'list'].includes(item.kind) && !item.hidden)) assert.ok(titles.includes(section.title), section.title);
  assert.ok(titles.includes(roadTitle), 'the old roadmap document stays reachable from the rules');
  const filled = raw.sections.filter(item => item.kind === 'cards' && !item.hidden && item.cards?.length);
  assert.deepEqual(await page.locator('.pl-bhead.wrap .pl-chips button:not(.quiet)').allTextContents(), filled.map(item => item.title));

  // + Not düş from every tab lands in the composer, focused.
  const focused = () => page.evaluate(() => document.activeElement?.closest('.pl-compose') !== null && document.activeElement?.tagName === 'TEXTAREA');
  for (const suffix of ['', '/yol', '/notlar', `/${anchor.id}`, `/${KEY}`]) {
    await open(suffix);
    await page.locator('.pl-write').click();
    await page.locator('.pl-compose textarea').waitFor();
    await page.waitForFunction(() => document.activeElement?.closest?.('.pl-compose'));
    assert.ok(await focused(), `the composer has the focus from "${suffix}"`);
    assert.equal(await page.evaluate(() => location.hash), `#/plan-agi/${ID}/notlar`);
  }

  // Notes and decisions in one timeline; the source rows stay as they were.
  const table = raw.sections.find(item => item.id === 'tk-kararlar');
  const rowCount = () => page.locator('.pl-entry-row[data-kind="karar"]:not([data-own])').count();
  assert.equal(await rowCount(), table.rows.length, 'every decision row is in the timeline');
  assert.equal(await page.locator('.pl-entry-row:not([data-own]) button, .pl-entry-row:not([data-own]) input, .pl-entry-row:not([data-own]) textarea').count(), 0, 'decision rows are read-only');
  await shot('r-notlar-koyu');
  await page.locator('.pl-compose textarea').fill('Bölge çizimlerinde yollar bağlanmıyor.');
  await page.locator('.pl-compose-add').click();
  await page.locator('.pl-entry-row[data-own]', { hasText: 'yollar bağlanmıyor' }).waitFor();
  assert.equal(await page.locator('.pl-compose textarea').inputValue(), '');
  await page.locator('.pl-compose .pl-chips button', { hasText: 'Karar' }).click();
  await page.locator('.pl-compose textarea').fill('Kamera 36 derece kalacak.');
  await page.keyboard.press('Control+Enter');
  await page.locator('.pl-entry-row[data-own][data-kind="karar"]', { hasText: 'Kamera 36' }).waitFor();
  await until(async () => (await planJson(ID)).notes?.length === priorNotes.length + 2);
  const saved = (await planJson(ID)).notes;
  assert.equal(saved[0].kind, 'karar'); assert.equal(saved[0].text, 'Kamera 36 derece kalacak.'); assert.ok(saved[0].id && saved[0].date); assert.equal(saved[1].kind, 'not');
  assert.equal(await page.locator('.pl-day').first().locator('.pl-entry-row').first().locator('p').textContent(), 'Kamera 36 derece kalacak.', 'the newest entry is first');
  const heading = await page.locator('.pl-day h3').first().textContent();
  assert.match(heading, /^\d{1,2} (Ocak|Şubat|Mart|Nisan|Mayıs|Haziran|Temmuz|Ağustos|Eylül|Ekim|Kasım|Aralık)/, 'a Turkish date heading');
  const filter = page.locator('.pl-notes-filter .pl-chips button');
  await filter.filter({ hasText: 'Notlar' }).click();
  assert.equal(await page.locator('.pl-entry-row').count(), 1 + priorOf('not'), 'Notlar shows the notes');
  assert.equal(await page.locator('.pl-entry-row[data-kind="karar"]').count(), 0);
  await filter.filter({ hasText: 'Kararlar' }).click();
  assert.equal(await page.locator('.pl-entry-row').count(), table.rows.length + 1 + priorOf('karar'), 'Kararlar shows the decisions');
  await filter.filter({ hasText: 'Hepsi' }).click();
  // A note can be taken back, and undo restores it.
  await page.locator('.pl-entry-row[data-own]', { hasText: 'Kamera 36' }).locator('.pl-note-remove').click();
  await until(async () => (await planJson(ID)).notes?.length === priorNotes.length + 1);
  await page.keyboard.press('Control+z');
  await until(async () => (await planJson(ID)).notes?.length === priorNotes.length + 2);

  // The card panel: words, a note bound to it, the one asset link, the way into its full page.
  await open();
  await page.locator('.pl-bhead.wrap .pl-chips button', { hasText: anchor.title }).click();
  await page.locator(`.pl-gal[data-card="${anchorCard.id}"]`).click();
  const panel = page.locator('.pl-panel');
  await panel.locator('h2', { hasText: anchorCard.title }).waitFor();
  assert.equal(await page.evaluate(() => document.activeElement?.className), 'pl-panel-close', 'the panel takes the focus');
  if (!priorNotes.some(note => note.card === KEY)) await panel.locator('.pl-muted', { hasText: 'Henüz not yok.' }).waitFor();
  // The header stays reachable beside the panel; a long description folds so the notes stay near.
  assert.ok((await panel.boundingBox()).y >= (await page.locator('.pl-head').boundingBox()).y + 40, 'the panel opens under the header');
  if ((anchorCard.text || '').length > 420) {
    assert.ok((await panel.locator('.pl-panel-text').boundingBox()).height <= 171, 'a long description starts folded');
    await panel.locator('.pl-panel-whole').click();
    assert.ok((await panel.locator('.pl-panel-text').boundingBox()).height > 171, 'and opens in full');
    await panel.locator('.pl-panel-whole').click();
  }
  await panel.locator('.pl-panel-note').fill('İkinci renk denenebilir.');
  await page.keyboard.press('Enter');
  await panel.locator('.pl-entry-row', { hasText: 'İkinci renk' }).waitFor();
  assert.equal(await panel.locator('.pl-panel-note').inputValue(), '');
  await until(async () => (await planJson(ID)).notes?.[0]?.card === KEY);
  assert.equal(await panel.locator('a.pl-panel-link', { hasText: 'Varlıklar' }).getAttribute('href'), `#/${PROJECT}/varliklar?sayfa=binalar&varlik=mescit`);
  assert.equal(await panel.locator('a.pl-panel-link').count(), 2, 'the asset link and the card page, nothing more');
  await shot('r-kart-paneli-koyu');
  await page.locator('.pl-tabs a[data-tab="notlar"]').click();
  await page.locator('.pl-note-card', { hasText: anchorCard.title }).first().click();
  await panel.locator('h2', { hasText: anchorCard.title }).waitFor();
  await page.keyboard.press('Escape');
  await until(async () => await panel.count() === 0);
  await open();
  await page.locator(`.pl-gal[data-card="${anchorCard.id}"]`).click();
  await panel.locator('a.pl-panel-link', { hasText: 'Kart sayfasını aç' }).click();
  await page.waitForFunction(hash => location.hash === hash, `#/plan-agi/${ID}/${KEY}`);
  await page.locator('.pl-card-name').waitFor();
  assert.equal(await page.locator('.pl-card-name').inputValue(), anchorCard.title);
  // Esc from a card reached through the panel returns to the panel, then closes it, then leaves.
  await page.locator('.pl-card-page').click({ position: { x: 2, y: 2 } });
  await page.keyboard.press('Escape');
  await panel.locator('h2', { hasText: anchorCard.title }).waitFor();
  await page.keyboard.press('Escape');
  await until(async () => await panel.count() === 0);
  await page.keyboard.press('Escape');
  await page.locator('.pl-screen .pt-hero').waitFor();

  // Old links still open what they named.
  const card = `#/plan-agi/${ID}/${KEY}`;
  await page.evaluate(hash => { location.hash = hash }, card);
  await page.locator('.pl-card-name').waitFor();
  await page.keyboard.press('Escape');
  await page.locator('.pl-section-head h2', { hasText: anchor.title }).waitFor();
  await open(`/${table.id}`);
  await page.locator('.pl-section-head h2', { hasText: table.title }).waitFor();
  await page.locator('.pl-grid').waitFor();
  assert.equal(await page.locator('.pl-tabs a.on').getAttribute('data-tab'), 'notlar', 'the decision record sits under Notlar');
  await open();
  await page.locator('.pl-rule', { hasText: roadTitle }).click();
  await page.locator('.pl-section-head h2', { hasText: roadTitle }).waitFor();
  assert.equal(await page.locator('.pl-tabs a.on').getAttribute('data-tab'), 'fikir', 'the old roadmap document sits under Fikir');
  assert.deepEqual(await planJson(ID).then(plan => plan.sections.find(item => item.id === 'tk-yol').text), raw.sections.find(item => item.id === 'tk-yol').text, 'the old roadmap document is not converted or changed');

  // The road: an empty one opens with the first stop's name field.
  const currentRoad = async () => (await planJson(ID)).road;
  const titlesOf = async () => (await currentRoad())?.stops.map(stop => stop.title);
  const stopRow = name => page.locator('.plr-stop', { has: page.locator('.plr-name', { hasText: new RegExp(`^(Buradayız)?${name}$`) }) });
  await open('/yol');
  const firstName = page.locator('.plr-new');
  await firstName.waitFor();
  assert.equal(await firstName.getAttribute('placeholder'), 'İlk durağın adı, örn. Arazi');
  await page.waitForFunction(() => document.activeElement?.classList.contains('plr-new'));
  assert.equal(await page.locator('.plr-dot').count(), 0);
  assert.equal(await currentRoad(), undefined, 'the old roadmap is not turned into stops');
  await shot('r-yol-bos-koyu');
  // Esc closes the field and stays on the tab; "+ Durak" opens it again.
  await page.keyboard.press('Escape');
  await page.locator('.plr-add').waitFor();
  assert.match(await page.evaluate(() => location.hash), /\/yol$/);
  await page.locator('.plr-add').click();
  // At the road's end names follow one another.
  for (const name of ['Fikir ve stil', 'Arazi', 'Binalar', 'Avatarlar', 'Doğa ve nesneler', "UI'lar", 'Oyun döngüsü', 'Dikey dilim', 'Yayın']) {
    await page.locator('.plr-new').fill(name);
    await page.keyboard.press('Enter');
    await stopRow(name).locator('.plr-name').waitFor();
  }
  await page.keyboard.press('Escape');
  await page.locator('.plr-add').waitFor();
  await until(async () => (await currentRoad())?.stops.length === 9);
  let now = await currentRoad();
  assert.equal(now.current, now.stops[0].id, 'the first stop named is where we are');
  assert.equal(await page.locator('.plr-stop.now .plr-here').textContent(), 'Buradayız');
  const idOf = async name => (await currentRoad()).stops.find(stop => stop.title === name).id;
  const doneOf = async name => (await currentRoad()).stops.find(stop => stop.title === name).done;
  const currentName = async () => { const road = await currentRoad(); return road.stops.find(stop => stop.id === road.current)?.title; };

  // Ticking where we stand moves the sign to the next unticked stop.
  await stopRow('Fikir ve stil').locator('.plr-dot').click();
  await until(async () => (await currentName()) === 'Arazi');
  assert.equal(await doneOf('Fikir ve stil'), true);
  assert.equal(await stopRow('Arazi').evaluate(el => el.classList.contains('now')), true);
  // Clicking a name ahead makes it current and ticks what was passed.
  await stopRow('Binalar').locator('.plr-name').click();
  await until(async () => (await currentName()) === 'Binalar');
  assert.equal(await doneOf('Arazi'), true, 'a stop passed is ticked');
  assert.equal(await doneOf('Binalar'), false);
  // Clicking a name behind goes back and unticks nothing.
  await stopRow('Fikir ve stil').locator('.plr-name').click();
  await until(async () => (await currentName()) === 'Fikir ve stil');
  assert.equal(await doneOf('Arazi'), true, 'going back unticks nothing');
  await stopRow('Binalar').locator('.plr-name').click();
  await until(async () => (await currentName()) === 'Binalar');
  // A circle ahead or behind only ticks; it does not move the sign.
  await stopRow('Avatarlar').locator('.plr-dot').click();
  await until(async () => (await doneOf('Avatarlar')) === true);
  assert.equal(await currentName(), 'Binalar');
  assert.equal(await stopRow('Avatarlar').locator('.plr-dot').getAttribute('aria-checked'), 'true');
  await stopRow('Avatarlar').locator('.plr-dot').click();
  await until(async () => (await doneOf('Avatarlar')) === false);

  const menuOf = async name => { await stopRow(name).locator('.plr-label').hover(); await stopRow(name).locator('.plr-more').first().click(); };
  // Renaming: Enter keeps, Esc does not, and Esc leaves the tab where it is.
  await menuOf('Dikey dilim');
  await page.locator('.plr-pop [data-action="rename"]').click();
  await page.locator('.plr-rename').fill('Olmayan ad');
  await page.keyboard.press('Escape');
  await stopRow('Dikey dilim').locator('.plr-name').waitFor();
  assert.match(await page.evaluate(() => location.hash), /\/yol$/, 'Esc while renaming does not leave the tab');
  await menuOf('Dikey dilim');
  await page.locator('.plr-pop [data-action="rename"]').click();
  await page.locator('.plr-rename').fill('İlk dilim');
  await page.keyboard.press('Enter');
  await until(async () => (await titlesOf()).includes('İlk dilim'));
  // An open menu takes Esc first.
  await menuOf('İlk dilim');
  await page.locator('.plr-pop').waitFor();
  await page.keyboard.press('Escape');
  await until(async () => await page.locator('.plr-pop').count() === 0);
  assert.match(await page.evaluate(() => location.hash), /\/yol$/);

  // A "+" between two stops inserts there and closes the field.
  await stopRow('Arazi').locator('.plr-name').hover();
  const between = page.locator('.plr-ins[aria-label*="Arazi ile Binalar"]');
  await between.hover({ force: true });
  await shot('r-yol-araya-koyu');
  await between.click({ force: true });
  await page.locator('.plr-new').fill('Kamera');
  await page.keyboard.press('Enter');
  await until(async () => (await titlesOf()).indexOf('Kamera') === 2);
  await page.locator('.plr-add').waitFor();
  assert.equal(await currentName(), 'Binalar', 'adding a stop does not move the sign');

  // Removing: a stop ahead simply goes; undo brings it back. Removing the current one moves the sign on.
  await menuOf('Kamera');
  await page.locator('.plr-pop [data-action="remove"]').click();
  await until(async () => !(await titlesOf()).includes('Kamera'));
  await page.locator('.pt-flash', { hasText: 'Kaldırıldı: Kamera' }).waitFor();
  await page.keyboard.press('Control+z');
  await until(async () => (await titlesOf()).includes('Kamera'));
  await page.keyboard.press('Control+y');
  await until(async () => !(await titlesOf()).includes('Kamera'));
  await menuOf('Binalar');
  await page.locator('.plr-pop [data-action="remove"]').click();
  await until(async () => (await currentName()) === 'Avatarlar');
  await page.keyboard.press('Control+z');
  await until(async () => (await currentName()) === 'Binalar');

  // Side streets: added from the small menu, ticked on their own, removed again.
  for (const name of ['Mescit', 'Evler', 'Dükkânlar', 'Geçici']) {
    await menuOf('Binalar');
    await page.locator('.plr-pop [data-action="street"]').click();
    await page.locator('.plr-rename.small').fill(name);
    await page.keyboard.press('Enter');
    await page.locator('.plr-subbtn', { hasText: name }).waitFor();
  }
  const streets = async () => (await currentRoad()).stops.find(stop => stop.title === 'Binalar').branch;
  await until(async () => (await streets())?.length === 4);
  await page.locator('.plr-subbtn', { hasText: 'Mescit' }).click();
  await page.locator('.plr-subbtn', { hasText: 'Evler' }).click();
  await until(async () => (await streets()).filter(street => street.done).length === 2);
  assert.equal(await currentName(), 'Binalar', 'a side street does not move the sign');
  await page.locator('.plr-subbtn', { hasText: 'Geçici' }).hover();
  await page.locator('.plr-sub', { hasText: 'Geçici' }).locator('.plr-more').click();
  await page.locator('.plr-pop [data-action="remove"]').click();
  await until(async () => (await streets()).length === 3);
  // A new side street left with Esc is not kept.
  await menuOf('Binalar');
  await page.locator('.plr-pop [data-action="street"]').click();
  await page.locator('.plr-rename.small').waitFor();
  await page.keyboard.press('Escape');
  await until(async () => (await streets()).length === 3);
  // Esc walks out of the tab once nothing on the road wants it; the road is still there on return.
  await page.locator('.plr-add').waitFor();
  await page.evaluate(() => document.activeElement?.blur());
  await page.keyboard.press('Escape');
  await page.locator('.pl-screen .pt-hero').waitFor();
  await open('/yol');
  await page.locator('.plr-stop.now .plr-name', { hasText: 'Binalar' }).waitFor();
  assert.equal(await page.locator('.plr-dot[aria-checked="true"]').count(), 2);
  assert.equal(await page.locator('.plr-new').count(), 0, 'a road with stops opens without the name field');
  await shot('r-yol-dolu-koyu');
  // A frame in the strip opens the board on that frame, in PlanBoard itself.
  await open();
  await page.locator('.pl-strip button').nth(1).click();
  await page.locator('.pb-surface').waitFor();
  await page.locator('.pb-frame').first().waitFor();
  await page.keyboard.press('Escape');
  await page.locator('[data-field="sentence"]').waitFor();

  // Every appearance, in both modes: right tokens, no horizontal overflow from 390 px up, 32 px controls.
  const views = [['fikir', ''], ['yol', '/yol'], ['notlar', '/notlar']];
  const overflow = () => page.evaluate(() => {
    const host = document.querySelector('.pl-page'), out = [];
    if (host.scrollWidth > host.clientWidth + 1) out.push(`.pl-page ${host.scrollWidth} > ${host.clientWidth}`);
    for (const box of document.querySelectorAll('.pl-page .pl-scroll, .pl-page .pl-head, .pl-page .pl-wrap, .pl-page .plr-scroll')) if (box.scrollWidth > box.clientWidth + 1) out.push(`${box.className} ${box.scrollWidth} > ${box.clientWidth}`);
    if (document.documentElement.scrollWidth > window.innerWidth + 1) out.push(`document ${document.documentElement.scrollWidth} > ${window.innerWidth}`);
    // The road hides its own overflow, so nothing on it may reach past the edges either.
    const edge = document.querySelector('.plr-scroll')?.getBoundingClientRect();
    if (edge) for (const item of document.querySelectorAll('.plr-name, .plr-subbtn, .plr-add, .plr-new, .plr-dot')) { const r = item.getBoundingClientRect(); if (r.right > edge.right + 1 || r.left < edge.left - 1) out.push(`${item.className} [${Math.round(r.left)}, ${Math.round(r.right)}] outside [${Math.round(edge.left)}, ${Math.round(edge.right)}]: ${item.textContent}`); }
    return out;
  });
  const smallControls = () => page.evaluate(() => [...document.querySelectorAll('.pl-page :is(.pl-head, .pl-wrap, .pl-panel, .plr-road) :is(button, a):not(.pl-rule, .pl-strip button)')].filter(item => item.offsetParent && item.getBoundingClientRect().height < 31.5).map(item => `${item.className || item.tagName} ${item.getBoundingClientRect().height}`));
  for (const appearance of ['terminal', 'gamer']) for (const scheme of ['dark', 'light']) {
    assert.equal((await settings({ appearance, colorScheme: scheme, accentColor: '#ff5b6e' })).status, 200);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`${service.urls.workspace}#/plan-agi/${ID}`);
    await page.waitForFunction(({ appearance, scheme }) => document.documentElement.dataset.appearance === appearance && document.documentElement.dataset.scheme === scheme, { appearance, scheme });
    await page.locator('[data-field="sentence"]').waitFor();
    await page.waitForFunction(() => [...document.querySelectorAll('.pl-gal img, .pl-head-art img')].slice(0, 2).every(img => img.complete));
    for (const [tab, suffix] of views) {
      await open(suffix);
      await page.locator(`.pl-tabs a.on[data-tab="${tab}"]`).waitFor();
      await page.waitForTimeout(250);
      await shot(`${appearance}-${scheme}-${tab}`);
    }
    await open('');
    await page.locator(`.pl-gal[data-card="${anchorCard.id}"]`).first().click().catch(async () => { await page.locator('.pl-bhead.wrap .pl-chips button', { hasText: anchor.title }).click(); await page.locator(`.pl-gal[data-card="${anchorCard.id}"]`).click(); });
    await panel.waitFor();
    await page.waitForTimeout(250);
    await shot(`${appearance}-${scheme}-panel`);
    await page.keyboard.press('Escape');
    await page.locator('.pl-menu-open').click();
    await page.waitForTimeout(80);
    await shot(`${appearance}-${scheme}-menu`);
    await page.keyboard.press('Escape');
    for (const width of scheme === 'dark' ? [390, 560, 768, 1100, 1900] : [390]) {
      await page.setViewportSize({ width, height: 800 });
      for (const [tab, suffix] of views) {
        await open(suffix);
        await page.locator(`.pl-tabs a.on[data-tab="${tab}"]`).waitFor();
        await page.waitForTimeout(60);
        assert.deepEqual(await overflow(), [], `${appearance}/${scheme}/${tab} at ${width}`);
        assert.deepEqual(await smallControls(), [], `${appearance}/${scheme}/${tab} controls at ${width}`);
        if (width === 390 && scheme === 'dark') await shot(`${appearance}-${scheme}-${tab}-390`);
      }
      await open('');
      await page.locator('[data-field="sentence"]').waitFor();
      await page.locator('.pl-gal').first().click();
      await panel.waitFor();
      await page.waitForTimeout(200); // the panel slides in
      assert.deepEqual(await overflow(), [], `${appearance}/${scheme}/panel at ${width}`);
      assert.ok((await panel.boundingBox()).x >= 0, 'the panel stays on the screen');
      await page.keyboard.press('Escape');
      await open(`/${KEY}`);
      await page.locator('.pl-card-name').waitFor();
      assert.deepEqual(await overflow(), [], `${appearance}/${scheme}/card page at ${width}`);
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    await open(`/${anchor.id}`);
    await page.locator('.pl-section-head h2').waitFor();
    // Each appearance draws the road its own way.
    await open('/yol');
    await page.locator('.plr-stop.now .plr-name').waitFor();
    const dotMark = selector => page.locator(selector).first().evaluate(el => getComputedStyle(el, '::before').content);
    const pulse = () => page.locator('.plr-stop.now .plr-dot').evaluate(el => getComputedStyle(el, '::after').animationName);
    assert.equal(await page.locator('.plr-stop.now .plr-here').textContent(), 'Buradayız');
    if (appearance === 'terminal') {
      assert.match(await dotMark('.plr-stop.done .plr-dot'), /\(x\)/);
      assert.match(await dotMark('.plr-stop.now .plr-dot'), /\(>\)/);
      assert.match(await dotMark('.plr-stop:not(.done):not(.now) .plr-dot'), /\( \)/);
      assert.equal(await page.locator('.plr-rail-in').evaluate(el => getComputedStyle(el).display), 'inline', 'a double track');
      assert.equal(await page.locator('.plr-terrain').evaluate(el => getComputedStyle(el).display), 'none');
      assert.ok(!(await page.locator('.plr-bed').getAttribute('d')).includes('C'), 'square corners');
    } else assert.ok((await page.locator('.plr-bed').getAttribute('d')).includes('C'), 'a winding curve');
    if (appearance === 'gamer') {
      assert.equal(await page.locator('.plr-terrain').evaluate(el => getComputedStyle(el).display), 'block', 'contour lines');
      assert.equal(await pulse(), 'plr-ping', 'a gentle pulse');
      await page.emulateMedia({ reducedMotion: 'reduce' });
      assert.equal(await pulse(), 'none', 'reduced motion stops the pulse');
      assert.equal(await page.locator('.plr-cl-done').evaluate(el => getComputedStyle(el).animationName), 'none');
      await page.emulateMedia({ reducedMotion: 'no-preference' });
      await page.evaluate(() => { document.documentElement.dataset.light = '1' });
      assert.equal(await page.locator('.plr-glow').evaluate(el => getComputedStyle(el).filter), 'none', 'light mode drops the glow');
      assert.equal(await page.locator('.pl-page').evaluate(el => getComputedStyle(el).backgroundImage), 'none');
      await page.evaluate(() => { delete document.documentElement.dataset.light });
    }
    if (appearance === 'terminal') {
      await open('');
      assert.equal(await page.locator('.pl-paper').first().evaluate(el => getComputedStyle(el).borderTopLeftRadius), '2px', 'Terminal is square');
      assert.match(await page.locator('.pl-head h1').evaluate(el => getComputedStyle(el, '::before').content), />_/);
    }
    if (appearance === 'gamer') { await open(''); assert.notEqual(await page.locator('.pl-page').evaluate(el => getComputedStyle(el).backgroundImage), 'none', 'Gamer has its glow'); }
    assert.equal(await page.locator('.pl-page').evaluate(el => { const style = getComputedStyle(el); return style.getPropertyValue('--plan-c') === style.getPropertyValue('--accent-fill'); }), true, 'no plan or section tint on the page');
  }
  // Any accent: the sign and the marker keep to the accent's own fill and readable text.
  for (const [appearance, scheme, accent] of [['gamer', 'dark', '#46ff98'], ['gamer', 'light', '#bbd5da'], ['terminal', 'dark', '#975139'], ['gamer', 'light', '#6daeff']]) {
    await settings({ appearance, colorScheme: scheme, accentColor: accent });
    await page.goto(`${service.urls.workspace}#/plan-agi/${ID}/yol`);
    await page.waitForFunction(({ appearance, scheme }) => document.documentElement.dataset.appearance === appearance && document.documentElement.dataset.scheme === scheme, { appearance, scheme });
    await page.locator('.plr-stop.now .plr-name').waitFor();
    await page.waitForTimeout(250);
    await shot(`vurgu-${appearance}-${scheme}-${accent.slice(1)}`);
  }
  await settings({ appearance: 'gamer', colorScheme: 'dark', accentColor: '#ff5b6e' });

  // The round trip: everything the real plan held is there after the saves above, unchanged.
  const after = await planJson(ID);
  const source = usesReal ? JSON.parse(realBefore.toString()) : raw;
  const { project: _project, updated: _updated, road: _road, idea: _idea, notes: sourceNotes = [], ...rest } = source;
  assertKept(rest, after, 'plan');
  assertKept(sourceNotes, after.notes.slice(after.notes.length - sourceNotes.length), 'plan.notes');
  assert.equal(after.sections.length, source.sections.length);
  for (const section of source.sections) {
    const copy = after.sections.find(item => item.id === section.id);
    if (section.kind === 'cards') { assert.equal(copy.cards.length, section.cards.length, section.id); for (const entry of section.cards) if (entry.text) assert.equal(copy.cards.find(item => item.id === entry.id).text, entry.text, `${entry.id}'s description`); }
    if (section.kind === 'board') { assert.equal(copy.board.items.length, section.board.items.length); assert.equal(copy.board.links.length, section.board.links.length); }
    if (section.kind === 'table') assert.deepEqual(copy.rows, section.rows, `${section.id}'s rows`);
    if (section.kind === 'list') assert.deepEqual(copy.entries.map(item => item.id), section.entries.map(item => item.id));
  }
  assert.equal(after.notes.length, sourceNotes.length + 3, 'the notes were saved beside the plan');
  assert.equal(after.road.stops.length, 9, 'the road was saved beside the plan');

  // A conflict is still refused: a change made elsewhere reloads the page and is not overwritten.
  await page.setViewportSize({ width: 1400, height: 880 });
  await page.goto(`${service.urls.workspace}#/plan-agi/${ID}`);
  await page.locator('[data-field="sentence"] textarea').waitFor();
  const onDisk = await planJson(ID);
  await page.waitForTimeout(800);
  await writeFile(planFile(ID), JSON.stringify({ ...onDisk, summary: 'ajan yazdı' }));
  await page.locator('[data-field="sentence"] textarea').fill('Çakışan düzenleme');
  await until(async () => await page.locator('.pt-flash').count() === 1 || (await planJson(ID)).summary !== 'ajan yazdı');
  assert.equal((await planJson(ID)).summary, 'ajan yazdı', 'the change made elsewhere survives');

  assert.deepEqual(errors, []);
  console.log(`Plan Ağı UI: ok (${usesReal ? 'a copy of the real plan' : 'the built-in sample'})`);
} finally {
  await browser?.close();
  await service.close();
  await rm(base, { recursive: true, force: true }).catch(() => {});
  if (realBefore) {
    assert.equal(sha(await readFile(realFile)), sha(realBefore), 'the real plan.json is untouched');
    assert.ok((await stat(realFile)).size === realBefore.length);
  }
}
