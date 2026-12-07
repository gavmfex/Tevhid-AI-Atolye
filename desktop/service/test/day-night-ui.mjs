// Real app surfaces in both modes. Isolated data and fake terminal; no accounts or live sessions.
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createService } from '../server.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
await mkdir(path.join(root, '.cache'), { recursive: true });
const repo = await mkdtemp(path.join(root, '.cache/day-night-'));
const game = path.join(repo, 'oyun'), folder = path.join(repo, 'workspace/projeler/oyun');
for (const dir of [folder, path.join(game, 'Assets'), path.join(game, 'ProjectSettings')]) await mkdir(dir, { recursive: true });
await writeFile(path.join(game, 'ProjectSettings/ProjectVersion.txt'), 'm_EditorVersion: 6000.0.1f1');
await writeFile(path.join(folder, 'ozet.md'), '# Oyun özeti\n\nOkunabilir proje metni.');
await writeFile(path.join(repo, 'workspace/workspace.json'), JSON.stringify({ entities: [{ id: 'proje-oyun', title: 'Oyun', folder: 'projeler/oyun', category: 'game', created: '2026-11-05', updated: '2026-11-05', status: 'active', type: 'standalone', steps: [{ name: 'Özet', path: 'ozet.md' }], project: { path: game, kind: 'unity' } }] }));
let browser, service;
try {
  service = await createService({ repo, uiDir: path.join(root, 'dist'), mcpOptions: { home: path.join(repo, 'home'), env: {} } });
  const session = service.sessions.make({ id: 'terminal', name: 'Deneme terminali', agent: 'codex', cwd: repo, status: 'running', open: true, createdAt: new Date().toISOString(), cols: 90, rows: 30 });
  service.sessions.items.set(session.id, session); await service.sessions.hydrate(session);
  session.process = { write() {}, resize() {}, kill() {} };
  await new Promise(resolve => session.terminal.write('› Deneme\r\n• Yanıt hazır\r\n', resolve));
  const save = async data => {
    const response = await fetch(service.origin + '/api/settings', { method: 'POST', headers: { Authorization: `Bearer ${service.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
    assert.equal(response.status, 200);
  };
  browser = await chromium.launch({ headless: true, channel: 'msedge' });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } }); page.setDefaultTimeout(15000);
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  const contrast = async selector => page.locator(selector).first().evaluate(el => {
    const canvas = document.createElement('canvas'), ctx = canvas.getContext('2d', { willReadFrequently: true }); canvas.width = canvas.height = 1;
    const rgba = color => { ctx.clearRect(0, 0, 1, 1); ctx.fillStyle = color; ctx.fillRect(0, 0, 1, 1); return [...ctx.getImageData(0, 0, 1, 1).data].map((v, i) => i === 3 ? v / 255 : v); };
    const over = (a, b) => [...a.slice(0, 3).map((v, i) => v * a[3] + b[i] * (1 - a[3])), 1];
    const lum = a => a.slice(0, 3).map(v => { v /= 255; return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }).reduce((s, v, i) => s + v * [.2126, .7152, .0722][i], 0);
    const ancestors = []; for (let p = el; p; p = p.parentElement) ancestors.unshift(p);
    let background = [255, 255, 255, 1];
    for (const p of ancestors) background = over(rgba(getComputedStyle(p).backgroundColor), background);
    const a = lum(over(rgba(getComputedStyle(el).color), background)), b = lum(background);
    return (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
  });
  const checkText = async selectors => {
    for (const selector of selectors) {
      const locator = page.locator(selector).first();
      if (await locator.isVisible()) assert.ok(await contrast(selector) >= 4.5, `${await page.locator('html').getAttribute('data-appearance')}/${await page.locator('html').getAttribute('data-scheme')}/${selector}: ${await contrast(selector)}`);
    }
  };
  const routes = [
    ['#/proje-oyun/varliklar?dosyalar=1', '.as-h1', ['.as-h1', '.ap-block-head', '.as-tile-body strong', '.as-lead']],
    ['#/proje-oyun/motor', '.engine-room .as-h1', ['.as-h1', '.as-lead', '.as-note']],
    ['#/proje-oyun/odul', '.reward-map .as-h1', ['.as-h1', '.as-lead', '.as-note']],
    ['#/proje-oyun/yapilacaklar', '.lin-root', ['.lin-title', '.lin-empty-note']],
    ['#/plan-agi', '.pl-screen .pt-hero h1', ['.pt-hero h1', '.pt-empty h2']],
    ['#/prototipler', '.pt-hero h1', ['.pt-hero h1', '.pt-empty h2']],
    ['#/maketler', '.mk-screen .pt-hero h1', ['.pt-hero h1', '.pt-empty h2']],
    ['#/ekran-goruntuleri', '.ss-screen .pt-hero h1', ['.pt-hero h1', '.pt-empty h2']],
    ['#/emojiler', '.em-screen .pt-hero h1', ['.pt-hero h1', '.pt-empty h2']],
    ['#/hazirlik', '.tm-root h1', ['.tm-root h1', '.rd-sum b', '.rd-group h4']],
    ['#/ozellikler', '.ft-screen .pt-hero h1', ['.pt-hero h1', '.pt-empty h2']],
  ];
  for (const appearance of ['terminal', 'gamer']) for (const scheme of ['light', 'dark']) {
    await save({ appearance, colorScheme: scheme, accentColor: '#ff5b6e', terminalAppearance: 'focus' });
    await page.goto(service.urls.workspace + '#/sohbetler');
    await page.waitForFunction(({ appearance, scheme }) => document.documentElement.dataset.appearance === appearance && document.documentElement.dataset.scheme === scheme, { appearance, scheme });
    await page.locator('.xterm-screen').waitFor();
    await page.waitForTimeout(180);
    const terminalColor = await page.locator('.xterm-viewport').evaluate(el => getComputedStyle(el).backgroundColor);
    assert.equal(terminalColor, scheme === 'light' ? 'rgb(244, 245, 247)' : 'rgb(16, 18, 20)', 'terminal canvas follows the app mode');
    const sidebar = await page.locator('.chat-sidebar').evaluate(el => ({ bg: getComputedStyle(el).backgroundColor, image: getComputedStyle(el).backgroundImage, scheme: getComputedStyle(el).colorScheme }));
    assert.equal(sidebar.scheme, scheme);
    if (appearance === 'gamer' && scheme === 'dark') assert.notEqual(sidebar.image, 'none', 'night gamer keeps its coloured gradient');
    else assert.equal(sidebar.bg, scheme === 'light' ? 'rgb(233, 235, 239)' : 'rgb(21, 24, 29)', `${appearance}/${scheme}: sidebars follow the app mode`);
    await page.locator('.ws-foot').getByRole('button', { name: 'Ayarlar', exact: true }).click();
    const mode = page.getByRole('radiogroup', { name: 'Gece / Gündüz', exact: true }); await mode.waitFor();
    assert.equal(await mode.getByRole('radio', { name: scheme === 'light' ? 'Gündüz' : 'Gece', exact: true }).getAttribute('aria-checked'), 'true');
    assert.equal(await page.getByRole('radio', { name: 'Siyah', exact: true }).count(), 0);
    await checkText(['.reading-theme-intro strong', '.reading-theme-intro p', '.appearance-option small']);
    await page.keyboard.press('Escape');
    for (const [route, ready, selectors] of routes) {
      await page.goto(service.urls.workspace + route); await page.locator(ready).first().waitFor();
      await checkText(selectors);
    }
  }
  await page.goto(service.urls.workspace + '#/sohbetler'); await page.locator('.xterm-screen').waitFor();
  await save({ colorScheme: 'light' });
  await page.waitForFunction(() => document.documentElement.dataset.scheme === 'light' && getComputedStyle(document.querySelector('.xterm-viewport')).backgroundColor === 'rgb(244, 245, 247)');
  await save({ colorScheme: 'dark' });
  await page.waitForFunction(() => document.documentElement.dataset.scheme === 'dark' && getComputedStyle(document.querySelector('.xterm-viewport')).backgroundColor === 'rgb(16, 18, 20)');
  assert.deepEqual(errors, []);
  console.log('Day/night checks passed across 11 screens, sidebars, settings and a native terminal in all 3 appearances.');
} finally { await browser?.close(); await service?.close(); }
