// Approved Mercan appearance: an isolated service, fake chats and no user state.
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createService } from '../server.mjs';

const here = path.dirname(fileURLToPath(import.meta.url)), root = path.resolve(here, '../../..');
await mkdir(path.join(root, '.cache'), { recursive: true });
const base = await mkdtemp(path.join(root, '.cache/mercan-theme-'));
const repo = path.join(base, 'repo'), stateDir = path.join(base, 'state'), game = path.join(repo, 'oyun');
await mkdir(path.join(repo, 'workspace'), { recursive: true });
await mkdir(game, { recursive: true });
await mkdir(stateDir, { recursive: true });
await writeFile(path.join(repo, 'workspace/workspace.json'), JSON.stringify({ entities: [
  { id: 'proje-oyun', title: 'Örnek Oyun', created: '2026-12-01', updated: '2026-12-01', status: 'active', type: 'standalone', folder: 'projeler/oyun', steps: [], project: { path: game, kind: 'unity' } },
  { id: 'egitim', title: 'Eğitim', description: 'Müfredattaki izlenecek dersler ve okunacak kitaplar.', folder: 'projeler/oyun', category: 'research', created: '2026-12-01', updated: '2026-12-01', status: 'active', type: 'standalone', steps: [{ name: 'Eğitim listesi', path: 'ozet.md' }], defaultStep: 0 },
] }));
await writeFile(path.join(stateDir, 'settings.json'), JSON.stringify({ appearance: 'office', colorScheme: 'dark', accentColor: '#31efd7', chatStyle: 'akis' }));
const options = { repo, stateDir, uiDir: path.resolve(process.env.ATOLYE_UI_DIR || path.join(root, 'dist')), mcpOptions: { home: path.join(base, 'home'), env: {} }, guiBinary: () => ({ file: process.execPath, args: [path.join(here, 'fake-claude.mjs')] }) };
let service, browser;
const errors = [];
const call = async (route, data) => {
  const r = await fetch(service.origin + '/api/' + route, { method: data ? 'POST' : 'GET', headers: { Authorization: `Bearer ${service.token}`, 'Content-Type': 'application/json' }, body: data ? JSON.stringify(data) : undefined });
  assert.equal(r.status, 200); return r.json();
};
try {
  service = await createService(options);
  await call('home-notes', { notes: [
    { id: 'ornek-sari', text: 'Mercan, sarı ve turkuaz. Aynı renkler, daha sakin bir çalışma alanı.', color: 'sari', x: .04, y: .04, rotate: -1.2, at: new Date().toISOString() },
    { id: 'ornek-pembe', text: 'Kâğıt gibi yumuşak notlar.', color: 'pembe', x: .5, y: .06, rotate: 1, at: new Date().toISOString() },
    { id: 'ornek-mavi', text: 'Aynı düzen. Koyu yüzeyler ve yumuşak yazılar.', color: 'mavi', x: .96, y: .04, rotate: -.6, at: new Date().toISOString() },
    { id: 'ornek-yesil', text: 'Turkuaz kâğıt.', color: 'yesil', x: .04, y: .9, rotate: .8, at: new Date().toISOString() },
    { id: 'ornek-turuncu', text: 'Turuncu kâğıt.', color: 'turuncu', x: .5, y: .92, rotate: -1.4, at: new Date().toISOString() },
    { id: 'ornek-mor', text: 'Lila kâğıt.', color: 'mor', x: .96, y: .9, rotate: 1.6, at: new Date().toISOString() },
  ] });
  const chat = await service.sessions.create({ agent: 'claude', view: 'gui', name: 'Mercan tema çalışması', cwd: game });
  browser = await chromium.launch({ headless: true, channel: 'msedge' });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, reducedMotion: 'reduce' });
  const page = await context.newPage(); page.setDefaultTimeout(15000); page.on('pageerror', e => errors.push(e.message));
  await page.goto(service.urls.workspace + '#/sohbetler');
  const settings = page.getByRole('dialog', { name: 'Ayarlar' });
  const open = async () => { await page.locator('.ws-foot').getByRole('button', { name: 'Ayarlar', exact: true }).click(); await settings.waitFor(); };
  const close = async () => { await page.keyboard.press('Escape'); await settings.waitFor({ state: 'detached' }); };
  const group = name => page.getByRole('radiogroup', { name, exact: true });
  const choose = async (label, name) => { await group(label).getByRole('radio', { name }).click(); await page.waitForFunction(() => document.querySelector('.unified-theme-settings')?.getAttribute('aria-busy') === 'false'); };
  // A saved Ofis (removed 2026-11-21) falls back to Oyuncu and keeps the other choices.
  await page.waitForFunction(() => document.documentElement.dataset.appearance === 'gamer' && document.documentElement.dataset.scheme === 'dark' && document.documentElement.dataset.accentColor === '#31efd7');
  await open();
  assert.equal(await group('Görünüm').getByRole('radio', { name: /^Ofis/ }).count(), 0, 'Ofis is gone');
  assert.equal(await group('Görünüm').getByRole('radio', { name: /^Oyuncu/ }).getAttribute('aria-checked'), 'true');
  await choose('Görünüm', /^Mercan/);
  const initial = await call('bootstrap');
  assert.equal(initial.settings.appearance, 'mercan'); assert.equal(initial.settings.colorScheme, 'dark', 'selecting Mercan preserves night mode'); assert.equal(initial.settings.accentColor, '#ff6748'); assert.equal(initial.settings.chatStyle, 'kart');
  const observer = await context.newPage(); await observer.goto(service.urls.workspace + '#/sohbetler');
  await observer.waitForFunction(() => document.documentElement.dataset.appearance === 'mercan');
  await settings.getByRole('searchbox').fill('Mercan');
  assert.equal(await group('Görünüm').getByRole('radio', { name: /^Mercan/ }).isVisible(), true);
  await settings.getByRole('searchbox').fill('');
  for (const [scheme, title] of [['light', 'Gündüz'], ['dark', 'Gece']]) {
    await choose('Gece / Gündüz', title);
    await observer.waitForFunction(s => document.documentElement.dataset.scheme === s, scheme);
    await close();
    await page.locator('.side-chat-open').filter({ hasText: chat.name }).click();
    const colours = await page.evaluate(() => {
      const css = el => ({ bg: getComputedStyle(el).backgroundColor, color: getComputedStyle(el).color });
      return { rail: css(document.querySelector('.work-sidebar')), list: css(document.querySelector('.chat-sidebar')), root: getComputedStyle(document.documentElement).getPropertyValue('--accent-fill').trim() };
    });
    assert.equal(colours.rail.bg, 'rgb(28, 27, 46)');
    assert.equal(colours.list.bg, scheme === 'light' ? 'rgb(255, 255, 255)' : 'rgb(36, 35, 55)');
    assert.equal(colours.root, '#ff6748');
    await page.locator('.ac-input-row textarea').fill('echo:## Mercan\n\nTema sohbetlerde de hazır.');
    await page.locator('.ac-input-row textarea').press('Enter');
    await page.locator('.agent-markdown h2').first().waitFor();
    await page.screenshot({ path: path.join(base, `sohbet-${scheme}.png`) });
    await open();
    // Text remains readable on the actual page, card and dark navigation rail.
    const ratios = await page.evaluate(() => {
      const lum = c => c.match(/[\d.]+/g).slice(0, 3).map(Number).map(x => { x /= 255; return x <= .04045 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4; }).reduce((a, c, i) => a + c * [.2126, .7152, .0722][i], 0);
      return [['--ink', '--page'], ['--ink-3', '--card'], ['--nav-ink', '--rail'], ['--nav-muted', '--rail'], ['--accent', '--card'], ['--accent-on', '--accent-fill']].map(([fg, bg]) => {
        const probe = document.createElement('span'); probe.style.color = `var(${fg})`; probe.style.background = `var(${bg})`; document.body.append(probe);
        const css = getComputedStyle(probe), a = lum(css.color), b = lum(css.backgroundColor); probe.remove();
        return { pair: `${fg}/${bg}`, value: (Math.max(a, b) + .05) / (Math.min(a, b) + .05) };
      });
    });
    for (const ratio of ratios) assert.ok(ratio.value >= 4.5, `${scheme} ${ratio.pair}: ${ratio.value}`);
    await group('Görünüm').getByRole('radio', { name: /^Mercan/ }).scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(base, `ayarlar-${scheme}.png`), animations: 'disabled' });
  }
  await choose('Gece / Gündüz', 'Gündüz');
  await close(); await page.locator('.work-sidebar a.ws-row[href="#"]').click();
  await page.getByRole('heading', { name: 'Bugün ne üretelim?' }).waitFor();
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: path.join(base, 'mercan-ana-sayfa.png'), animations: 'disabled' });
  const geometry = () => page.locator('.hs-mercan-hero, .hs-shelf, .hs-wall, .hs-note').evaluateAll(nodes => nodes.map(el => {
    const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height };
  }));
  const dayLayout = await geometry();
  await open(); await choose('Gece / Gündüz', 'Gece'); await close();
  assert.deepEqual(await geometry(), dayLayout, 'night changes surfaces without moving or resizing the interface');
  const night = await page.evaluate(() => {
    const css = getComputedStyle(document.documentElement), note = getComputedStyle(document.querySelector('.hs-note'));
    const lum = c => c.match(/[\d.]+/g).slice(0, 3).map(Number).map(x => { x /= c.startsWith('color(srgb') ? 1 : 255; return x <= .04045 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4; }).reduce((a, c, i) => a + c * [.2126, .7152, .0722][i], 0);
    const fg = lum(note.color), bg = lum(note.backgroundColor);
    return { coral: css.getPropertyValue('--accent-fill').trim(), yellow: css.getPropertyValue('--mercan-yellow').trim(), teal: css.getPropertyValue('--mercan-teal').trim(), noteLight: bg, noteContrast: (Math.max(fg, bg) + .05) / (Math.min(fg, bg) + .05) };
  });
  assert.equal(night.coral, '#ff6748'); assert.equal(night.yellow, '#ffca56'); assert.equal(night.teal, '#27bfb3');
  assert.ok(night.noteLight > .3, 'notes stay paper-like on the night canvas');
  assert.ok(night.noteContrast >= 4.5, 'paper notes keep readable navy text');
  await page.screenshot({ path: path.join(base, 'mercan-gece-ana-sayfa.png'), animations: 'disabled' });
  await open();
  await choose('Sohbet yazıları', /^Akış/);
  await page.reload(); await page.waitForFunction(() => document.documentElement.dataset.appearance === 'mercan' && !document.documentElement.hasAttribute('data-chat-card'));
  await open();
  await choose('Renk', 'Turkuaz');
  assert.equal(await page.locator('html').getAttribute('data-appearance'), 'mercan');
  await choose('Renk', 'Mercan');
  await choose('Gece / Gündüz', 'Gece');
  for (const width of [760, 390]) {
    await page.setViewportSize({ width, height: 850 });
    await group('Görünüm').scrollIntoViewIfNeeded();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    assert.equal(await group('Görünüm').evaluate(el => el.scrollWidth > el.clientWidth), false);
  }
  const disk = JSON.parse(await readFile(path.join(stateDir, 'settings.json'), 'utf8'));
  assert.equal(disk.appearance, 'mercan'); assert.equal(disk.colorScheme, 'dark'); assert.equal(disk.accentColor, '#ff6748'); assert.equal(disk.chatStyle, 'akis');
  await choose('Görünüm', /^Oyuncu/); await choose('Görünüm', /^Mercan/);
  assert.equal(await page.locator('html').getAttribute('data-scheme'), 'dark', 'switching away and back does not flash the day theme');
  await choose('Gece / Gündüz', 'Gece');
  assert.deepEqual(errors, []);
  await browser.close(); browser = null;
  await service.close(); service = await createService({ ...options, restoreSessions: false });
  const restored = (await call('bootstrap')).settings;
  assert.equal(restored.appearance, 'mercan'); assert.equal(restored.colorScheme, 'dark'); assert.equal(restored.accentColor, '#ff6748');
  console.log(JSON.stringify({ base, checks: 'Mercan seçimi, gündüz/gece, sohbet, ana sayfa, arama, iki pencere, dar ekran ve kalıcılık doğrulandı.' }));
} finally { await browser?.close(); await service?.close(); }
