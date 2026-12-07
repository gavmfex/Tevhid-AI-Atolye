// Unified appearances: isolated service, fake agent, no user settings or accounts.
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createService } from '../server.mjs';

const here = path.dirname(fileURLToPath(import.meta.url)), root = path.resolve(here, '../../..');
await mkdir(path.join(root, '.cache'), { recursive: true });
const base = await mkdtemp(path.join(root, '.cache/appearance-'));
const repo = path.join(base, 'repo'), stateDir = path.join(base, 'state');
await mkdir(path.join(repo, 'workspace'), { recursive: true });
await mkdir(stateDir, { recursive: true });
await writeFile(path.join(repo, 'workspace/workspace.json'), '{"entities":[]}');
const personal = { name: 'Kendi rengim', colors: ['#347868', '#223344', '#334455', '#445566'] };
await writeFile(path.join(stateDir, 'settings.json'), JSON.stringify({ theme: 'kor', palettes: { 'ozel-1': personal } }));
const options = { repo, stateDir, uiDir: path.join(root, 'dist'), mcpOptions: { home: path.join(base, 'home'), env: {} }, guiBinary: () => ({ file: process.execPath, args: [path.join(here, 'fake-claude.mjs')] }) };
let service, browser;
const call = async (route, body) => {
  const response = await fetch(`${service.origin}/api/${route}`, { method: body ? 'POST' : 'GET', headers: { Authorization: `Bearer ${service.token}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  assert.equal(response.status, 200); return response.json();
};
try {
  service = await createService(options);
  await service.sessions.create({ agent: 'claude', view: 'gui', name: 'Tema kontrolü', cwd: repo });
  browser = await chromium.launch({ headless: true, channel: 'msedge' });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const page = await context.newPage(); page.setDefaultTimeout(15000);
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await page.goto(`${service.urls.workspace}#/sohbetler`);
  await page.waitForFunction(() => document.documentElement.dataset.appearance === 'gamer' && document.documentElement.dataset.scheme === 'light');
  assert.equal(await page.locator('html').getAttribute('data-accent-color'), '#ff6b00', 'old Kor colour migrates');
  assert.notEqual(await page.locator('html').getAttribute('data-chat-card'), null, 'old chat default migrates');
  await page.locator('.ac-input-row textarea').fill('echo:## Çalışma alanım\n\nTema kontrolü hazır.\n\n[Bağlantı](https://example.com)\n\n> Okunabilir yazı.');
  await page.locator('.ac-input-row textarea').press('Enter');
  await page.locator('.agent-markdown h2').waitFor();
  const open = async () => { await page.locator('.ws-foot').getByRole('button', { name: 'Ayarlar', exact: true }).click(); await page.getByRole('dialog', { name: 'Ayarlar' }).waitFor(); };
  const close = async () => { await page.keyboard.press('Escape'); await page.getByRole('dialog', { name: 'Ayarlar' }).waitFor({ state: 'detached' }); };
  const group = name => page.getByRole('radiogroup', { name, exact: true });
  const choose = async (label, name) => {
    await group(label).getByRole('radio', { name, exact: label !== 'Görünüm' && label !== 'Sohbet yazıları' }).click();
    await page.waitForFunction(() => document.querySelector('.unified-theme-settings')?.getAttribute('aria-busy') === 'false');
  };
  await open();
  assert.equal(await group('Görünüm').getByRole('radio').count(), 3);
  assert.equal(await group('Gece / Gündüz').getByRole('radio').count(), 2);
  assert.equal(await group('Sohbet yazıları').getByRole('radio').count(), 2);
  assert.equal(await group('Renk').getByRole('radio', { name: 'Kendi rengim', exact: true }).count(), 1);
  await choose('Renk', 'Turkuaz');
  await choose('Sohbet yazıları', /^Akış/);
  for (const [appearance, name] of [['terminal', /^Terminal/], ['gamer', /^Oyuncu/]]) {
    await choose('Görünüm', name);
    for (const [scheme, title] of [['dark', 'Gece'], ['light', 'Gündüz']]) {
      await choose('Gece / Gündüz', title);
      assert.equal(await page.locator('html').getAttribute('data-appearance'), appearance);
      assert.equal(await page.locator('html').getAttribute('data-scheme'), scheme);
      assert.equal(await page.locator('html').getAttribute('data-accent-color'), '#31efd7');
      assert.equal(await page.locator('html').getAttribute('data-chat-card'), null);
      const names = await group('Renk').getByRole('radio').allTextContents();
      assert.equal(names.filter(n => n.includes('Turuncu')).length, 1, 'one shared orange');
      for (const color of ['Yeşil', 'Turuncu', 'Kırmızı', 'Turkuaz', 'Mavi', 'Mor', 'Bakır', 'Buz']) {
        await choose('Renk', color);
        assert.equal(await page.locator('html').getAttribute('data-appearance'), appearance);
        assert.equal(await page.locator('html').getAttribute('data-scheme'), scheme);
        const ratios = await page.evaluate(() => {
          const lum = color => color.match(/[\d.]+/g).slice(0, 3).map(Number).map(c => { c /= 255; return c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4; }).reduce((a, c, i) => a + c * [.2126, .7152, .0722][i], 0);
          return [['--ink', '--page'], ['--ink-3', '--card'], ['--nav-ink', '--rail'], ['--nav-muted', '--rail'], ['--accent', '--page'], ['--accent', '--card'], ['--accent-on', '--accent-fill']].map(([fg, bg]) => {
            const el = document.createElement('span'); el.style.color = `var(${fg})`; el.style.background = `var(${bg})`; document.body.append(el);
            const style = getComputedStyle(el), a = lum(style.color), b = lum(style.backgroundColor); el.remove();
            return { pair: `${fg}/${bg}`, value: (Math.max(a, b) + .05) / (Math.min(a, b) + .05) };
          });
        });
        for (const ratio of ratios) assert.ok(ratio.value >= 4.5, `${appearance}/${scheme}/${color}/${ratio.pair}: ${ratio.value}`);
      }
      await choose('Renk', 'Turkuaz');
      for (const [style, label] of [['kart', /^Kart/], ['akis', /^Akış/]]) {
        await choose('Sohbet yazıları', label);
        await close();
        const row = page.locator('.agent-row.assistant').first();
        assert.equal(await row.evaluate(el => getComputedStyle(el).borderTopWidth === '0px'), style === 'akis', `${appearance} ${style} answer frame`);
        if (appearance === 'terminal') assert.match(await row.evaluate(el => getComputedStyle(el).fontFamily), /Consolas/);
        assert.equal(await page.locator('html').getAttribute('data-scheme'), scheme);
        await open();
      }
    }
  }
  const observer = await context.newPage(); await observer.goto(`${service.urls.workspace}#/sohbetler`);
  await observer.waitForFunction(() => document.documentElement.dataset.accentColor === '#31efd7');
  // Keyboard changes and custom colours obey the same independent axes.
  await group('Görünüm').getByRole('radio', { checked: true }).focus();
  await page.keyboard.press('Home');
  await page.waitForFunction(() => document.documentElement.dataset.appearance === 'terminal');
  await page.waitForFunction(() => document.querySelector('.unified-theme-settings')?.getAttribute('aria-busy') === 'false');
  await page.getByRole('textbox', { name: 'Renk kodu', exact: true }).fill('#34A868');
  await page.waitForFunction(() => document.documentElement.dataset.accentColor === '#34a868');
  await observer.waitForFunction(() => document.documentElement.dataset.appearance === 'terminal' && document.documentElement.dataset.scheme === 'light' && document.documentElement.dataset.accentColor === '#34a868' && !document.documentElement.hasAttribute('data-chat-card'));
  for (const width of [760, 390]) {
    await page.setViewportSize({ width, height: 850 });
    await group('Renk').scrollIntoViewIfNeeded();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    assert.equal(await group('Renk').evaluate(el => el.scrollWidth > el.clientWidth), false);
  }
  await page.reload(); await page.waitForFunction(() => document.documentElement.dataset.accentColor === '#34a868');
  const disk = JSON.parse(await readFile(path.join(stateDir, 'settings.json'), 'utf8'));
  assert.equal(disk.appearance, 'terminal'); assert.equal(disk.colorScheme, 'light'); assert.equal(disk.chatStyle, 'akis');
  assert.deepEqual(disk.palettes['ozel-1'], personal, 'old personal palettes are retained');
  const invalid = await call('settings', { appearance: 'invalid', colorScheme: 'invalid', accentColor: 'red', chatStyle: 'invalid' });
  assert.equal(invalid.appearance, 'terminal'); assert.equal(invalid.colorScheme, 'light'); assert.equal(invalid.accentColor, '#34a868'); assert.equal(invalid.chatStyle, 'akis');
  assert.deepEqual(errors, []);
  await browser.close(); browser = null;
  await service.close(); service = await createService({ ...options, restoreSessions: false });
  const restored = (await call('bootstrap')).settings;
  assert.equal(restored.appearance, 'terminal'); assert.equal(restored.colorScheme, 'light'); assert.equal(restored.accentColor, '#34a868'); assert.equal(restored.chatStyle, 'akis');
  console.log('Unified appearance checks passed: 3 appearances × 2 schemes × 8 colours, both chat styles, persistence and two windows.');
} finally { await browser?.close(); await service?.close(); }
