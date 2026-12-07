// Filled Mercan labels and controls in the real UI, isolated from user records.
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { createService } from '../server.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
await mkdir(path.join(root, '.cache'), { recursive: true });
const base = await mkdtemp(path.join(root, '.cache/mercan-controls-'));
const repo = path.join(base, 'repo'), stateDir = path.join(base, 'state'), game = path.join(repo, 'oyun');
await mkdir(path.join(repo, 'workspace'), { recursive: true });
await mkdir(game, { recursive: true });
await mkdir(stateDir, { recursive: true });
await mkdir(path.join(repo, 'beyin'), { recursive: true });
const now = new Date(), pad = value => String(value).padStart(2, '0');
const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}`;
await writeFile(path.join(repo, 'beyin/bitenler.md'), '# Bitenler\n\n' + Array.from({ length: 195 }, (_, i) => `- ${stamp} · Örnek iş ${i + 1} · Kontrol tamamlandı.`).join('\n'));
await writeFile(path.join(repo, 'workspace/workspace.json'), JSON.stringify({ entities: [
  { id: 'proje-oyun', title: 'Tema kontrolü', type: 'standalone', status: 'active', folder: 'projeler/oyun', steps: [], project: { path: game, kind: 'unity' } },
] }));
await writeFile(path.join(stateDir, 'settings.json'), JSON.stringify({ appearance: 'mercan', colorScheme: 'light', accentColor: '#ff6748', chatStyle: 'kart' }));
const palette = { red: '#ff6748', orange: '#ffad66', yellow: '#ffca56', lime: '#bcdb73', green: '#62cc91', cyan: '#27bfb3', blue: '#78b4f5', reference: '#a1b4df', purple: '#7257f5', pink: '#ed9bc5', muted: '#d0d0e2' };
let service, browser;
try {
  service = await createService({ repo, stateDir, uiDir: path.resolve(process.env.ATOLYE_UI_DIR || path.join(root, 'dist')), mcpOptions: { home: path.join(base, 'home'), env: {} },
    guiBinary: () => ({ file: process.execPath, args: [path.join(root, 'desktop/service/test/fake-claude.mjs')] }) });
  const call = async (route, data, method = data ? 'POST' : 'GET') => {
    const response = await fetch(`${service.origin}/api${route}`, { method, headers: { Authorization: `Bearer ${service.token}`, 'Content-Type': 'application/json' }, body: data ? JSON.stringify(data) : undefined });
    assert.ok(response.ok, `${route}: ${response.status}`); return response.json();
  };
  const tags = (await call('/bootstrap')).settings.chatTags;
  const names = { red: 'Mercan', orange: 'Şeftali', yellow: 'Sarı', lime: 'Limon', green: 'Yeşil', cyan: 'Turkuaz', blue: 'Mavi', reference: 'Referans', purple: 'Mor', pink: 'Pembe', muted: 'Gri' };
  const labels = Object.keys(palette).map(color => ({ id: `test-${color}`, group: 'mercan-tones', name: names[color], glyph: 'tag', color }));
  await call('/settings', { chatTags: { groups: [...tags.groups, { id: 'mercan-tones', name: 'Renkler', glyph: 'palette', multi: true }], labels: [...tags.labels, ...labels], top: 'strip', list: 'chips', listGroups: ['priority', 'area', 'kind'], topGroups: ['priority', 'area', 'kind', 'mercan-tones'] } });
  const chat = await service.sessions.create({ agent: 'claude', view: 'gui', name: 'Mercan etiketleri', cwd: game });
  const beyin = await service.sessions.create({ agent: 'claude', view: 'gui', name: 'Beyin', cwd: repo });
  await call(`/sessions/${beyin.id}`, { conductor: true }, 'PATCH');
  await call(`/sessions/${chat.id}`, { labels: ['high', 'model', 'feature', ...labels.map(label => label.id)], mark: 'cyan' }, 'PATCH');
  await call('/issues', { title: 'Renkli görev etiketleri', projectId: 'proje-oyun', labels: ['hata'] });
  browser = await chromium.launch({ headless: true, channel: process.env.ATOLYE_TEST_BROWSER || 'msedge' });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, reducedMotion: 'reduce' });
  const errors = []; page.on('pageerror', error => errors.push(error.message)); page.setDefaultTimeout(15000);
  const visit = async hash => { await page.evaluate(hash => { location.hash = hash; }, hash); };
  const scheme = async value => { await call('/settings', { colorScheme: value }); await page.waitForFunction(value => document.documentElement.dataset.scheme === value, value); };
  const rgb = hex => `rgb(${[1, 3, 5].map(at => parseInt(hex.slice(at, at + 2), 16)).join(', ')})`;
  const style = locator => locator.evaluate(el => { const css = getComputedStyle(el); return { bg: css.backgroundColor, fg: css.color, outline: css.outlineStyle, opacity: css.opacity }; });
  const contrast = async locator => locator.evaluateAll(nodes => {
    const lum = color => {
      const canvas = document.createElement('canvas'), ctx = canvas.getContext('2d');
      ctx.fillStyle = color; ctx.fillRect(0, 0, 1, 1);
      return [...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3).map(c => c / 255).map(c => c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4).reduce((sum, c, i) => sum + c * [.2126, .7152, .0722][i], 0);
    };
    return nodes.map(el => { const css = getComputedStyle(el), a = lum(css.color), b = lum(css.backgroundColor); return { name: el.textContent, ratio: (Math.max(a, b) + .05) / (Math.min(a, b) + .05) }; });
  });
  const readable = async locator => { for (const row of await contrast(locator)) assert.ok(row.ratio >= 4.5, `${row.name}: ${row.ratio}`); };
  const spacingIssues = async () => page.locator('button').evaluateAll(buttons => buttons.flatMap(el => {
    const css = getComputedStyle(el), rect = el.getBoundingClientRect();
    if (!el.getClientRects().length || rect.width <= 44 || !rect.height || css.visibility === 'hidden' || !el.textContent.trim() || /^[\d+×›‹←→−–\s]+$/.test(el.textContent)) return [];
    const fills = ['rgb(255, 202, 86)', 'rgb(39, 191, 179)', 'rgb(255, 103, 72)'];
    if (!fills.includes(css.backgroundColor)) return [];
    const issues = [];
    if (parseFloat(css.paddingLeft) < 4 || parseFloat(css.paddingRight) < 4) issues.push('missing horizontal padding');
    if (el.scrollWidth > el.clientWidth + 2 && css.textOverflow !== 'ellipsis') issues.push('content wider than the button');
    return issues.length ? [{ label: el.textContent.trim().slice(0, 60), className: el.className, issues }] : [];
  }));
  const audited = [];
  await page.goto(`${service.urls.workspace}#/sohbetler`);
  await page.locator('.side-chat-open').filter({ hasText: chat.name }).click();
  await page.locator('.ct-row-strip').waitFor();
  for (const mode of ['light', 'dark']) {
    await scheme(mode);
    for (const [color, fill] of Object.entries(palette)) {
      const chip = page.locator('.ct-row-strip .ct-chip').filter({ has: page.locator('span', { hasText: new RegExp(`^${names[color]}$`) }) });
      assert.equal((await style(chip)).bg, rgb(fill), `${mode} ${color}`); await readable(chip);
    }
    await readable(page.locator('.ct-row-strip .ct-chip:not(.ghost)'));
    const area = page.locator('.ct-row-strip .ct-chip.g-area');
    await area.click();
    await page.locator('.ct-opt.on').waitFor(); await readable(page.locator('.ct-opt.on'));
    await page.keyboard.press('Escape');
    await visit('#/etiketler?tab=manage');
    await page.locator('[data-group="mercan-tones"]').click();
    const glyphs = page.locator('.ct-manager-main .ct-label-line .ct-glyph');
    assert.equal(await glyphs.count(), 11); await readable(glyphs);
    assert.equal(await glyphs.evaluateAll(nodes => nodes.every(el => getComputedStyle(el).color === getComputedStyle(el.querySelector('svg')).color)), true, 'glyphs use the readable filled foreground');
    const purple = page.locator('[data-label="Mor"] .ct-glyph');
    await purple.hover(); await readable(purple);
    await purple.click();
    assert.equal(await page.locator('.ct-swatch').count(), 11);
    await readable(page.locator('.ct-icon-grid button[aria-checked="true"]'));
    await page.keyboard.press('Escape');
    const selectedTab = page.locator('.ct-page-tabs button[aria-current="page"]');
    assert.equal((await style(selectedTab)).bg, rgb('#27bfb3')); await readable(selectedTab);
    await page.screenshot({ path: path.join(base, `etiketler-${mode}.png`) });
    await visit('#/sohbetler'); await page.locator('.ct-row-strip').waitFor();
  }
  // Icon-only second lines (the list and free map) keep the same filled labels.
  const iconLabels = [
    { id: 'test-terminal', group: 'kind', name: 'Terminal', glyph: 'terminal', color: 'lime' },
    { id: 'test-sound', group: 'area', name: 'Ses', glyph: 'sound', color: 'pink' },
  ];
  await call('/settings', { chatTags: { labels: [...tags.labels, ...labels, ...iconLabels], list: 'lines', listNames: false, listGroups: ['kind', 'area'] }, ultra: { chats: [chat.id], view: 'free', desk: false } });
  await call(`/sessions/${chat.id}`, { labels: iconLabels.map(label => label.id) }, 'PATCH');
  const listIcons = page.locator('.side-chat').filter({ hasText: chat.name }).locator('.ct-row-lines.names-hidden');
  await listIcons.waitFor();
  for (const mode of ['light', 'dark']) {
    await scheme(mode);
    for (const [name, fill] of [['Terminal', '#27bfb3'], ['Ses', '#ffca56']]) {
      const label = listIcons.locator(`> span[title="${name}"]`);
      assert.equal((await style(label)).bg, rgb(fill)); await readable(label);
      assert.equal(await label.evaluate(el => getComputedStyle(el).color === getComputedStyle(el.querySelector('svg')).color), true);
    }
  }
  await visit('#/ultra-takip');
  const nodeTags = page.locator(`.ut-node[data-chat-id="${chat.id}"] .ut-tags.lines.names-off`);
  await nodeTags.waitFor();
  const headerActions = page.locator('.ut-top-right');
  await headerActions.locator('.ub-done-btn .ub-nb').waitFor();
  assert.equal(await headerActions.locator('.ub-nb').innerText(), '195');
  if (await headerActions.locator('.ub-toggle').getAttribute('aria-expanded') === 'true') {
    await headerActions.locator('.ub-toggle').click(); await page.locator('.ub-side').waitFor({ state: 'detached' });
  }
  for (const mode of ['light', 'dark']) {
    await scheme(mode);
    const insets = await headerActions.locator('button.ut-btn').evaluateAll(buttons => buttons.map(el => {
      const box = el.getBoundingClientRect(), first = el.firstElementChild.getBoundingClientRect(), last = el.lastElementChild.getBoundingClientRect();
      return { label: el.textContent, left: first.left - box.left, right: box.right - last.right };
    }));
    for (const button of insets) assert.ok(button.left >= 10 && button.right >= 10, `${mode} ${button.label}: ${JSON.stringify(button)}`);
    const face = headerActions.locator('.ub-toggle .beyin-face');
    assert.equal(await face.evaluate(el => getComputedStyle(el).filter), 'none');
    // Compare both ends of the face's gradient against the actual button fill.
    for (const color of ['--bf-c1', '--bf-c2']) {
      const pair = await face.evaluate((el, color) => ({ color: getComputedStyle(el).getPropertyValue(color), background: getComputedStyle(el.closest('button')).backgroundColor }), color);
      await page.evaluate(pair => { const el = document.createElement('span'); el.id = 'mercan-face-contrast-probe'; el.style.color = pair.color; el.style.backgroundColor = pair.background; el.textContent = 'Beyin simgesi'; document.body.append(el); }, pair);
      const probe = page.locator('#mercan-face-contrast-probe');
      await readable(probe); await probe.evaluate(el => el.remove());
    }
    await page.mouse.move(0, 0);
    await headerActions.screenshot({ path: path.join(base, `beyin-dugmeleri-${mode}.png`) });
    for (const [name, fill] of [['Terminal', '#27bfb3'], ['Ses', '#ffca56']]) {
      const label = nodeTags.getByRole('button', { name, exact: true });
      assert.equal((await style(label)).bg, rgb(fill)); await label.hover();
      assert.equal((await style(label)).bg, rgb(fill)); await readable(label);
    }
    assert.equal((await style(nodeTags.locator('.ut-tags-add'))).bg, rgb('#ff6748')); await readable(nodeTags.locator('.ut-tags-add'));
  }
  await nodeTags.locator('.ut-tags-add').click();
  await page.locator('.ct-pop').waitFor(); await page.keyboard.press('Escape');
  await headerActions.locator('.ub-done-btn').click(); await page.locator('.ub-done').waitFor();
  await page.keyboard.press('Escape');
  await headerActions.locator('.ub-toggle').click(); await page.locator('.ub-side').waitFor();
  assert.equal(await headerActions.locator('.ub-toggle').getAttribute('aria-expanded'), 'true');
  await headerActions.locator('.ub-toggle').click(); await page.locator('.ub-side').waitFor({ state: 'detached' });
  await call('/settings', { chatTags: { listNames: true } });
  await page.locator('.ut-tags.lines:not(.names-off)').first().waitFor();
  assert.equal((await style(page.locator(`.ut-node[data-chat-id="${chat.id}"] [data-tag="l:test-sound"]`))).bg, 'rgba(0, 0, 0, 0)', 'named second-line labels keep their plain layout');

  // Load lazy screen styles first: their later insertion must not undo the theme.
  for (const [hash, selector] of [['#/proje-oyun/yapilacaklar', '.lin-root'], ['#/plan-agi', '.pl-screen'], ['#/ultra-takip', '.ut-screen'], ['#/proje-oyun/varliklar?dosyalar=1', '.assets-screen'], ['#/maketler', '.pt-screen']]) {
    await visit(hash); await page.locator(selector).waitFor();
    if (selector === '.lin-root') {
      await page.locator('.lin-marker').first().waitFor(); await readable(page.locator('.lin-marker, .lin-label.ct-chip'));
    }
    const issues = await spacingIssues(); audited.push({ hash, issues });
    assert.deepEqual(issues, [], `${hash}: filled button layout`);
  }
  await writeFile(path.join(base, 'dugme-denetimi.json'), JSON.stringify(audited, null, 2));
  // Computed styles for the controls' full state matrix, after those lazy imports.
  await page.evaluate(() => {
    const fixture = document.createElement('div'); fixture.id = 'mercan-control-check';
    fixture.innerHTML = '<div class="ut-screen"><button class="ut-btn mc-go">Başlat</button><button class="ut-btn">Yönet</button><button class="ut-btn" disabled>Pasif</button><button class="ut-btn on">Açık</button><button class="ut-chip on" data-filter="waiting">Bekleyen</button><button class="ut-chip on" data-filter="working">Çalışan</button><button class="ut-pill on">Seçili</button></div><button class="pl-btn primary">Ekle</button><button class="pt-tool">Araç</button><div class="as-seg"><button aria-pressed="true">Seçili</button></div><div class="ct-seg"><button aria-pressed="true">Seçili</button></div><button class="side-filter" aria-checked="true">Seçili</button><div class="pl-tabs"><a class="on">Plan</a></div><button class="pt-icon mk-remove armed">Sil</button>';
    document.body.append(fixture);
  });
  const fixture = page.locator('#mercan-control-check');
  for (const mode of ['light', 'dark']) {
    await scheme(mode);
    assert.equal((await style(fixture.locator('.mc-go'))).bg, rgb('#ff6748'));
    assert.equal((await style(fixture.locator('.ut-btn:not(.mc-go):not(.on):not(:disabled)'))).bg, rgb('#ffca56'));
    assert.equal((await style(fixture.locator('.ut-btn.on'))).bg, rgb('#27bfb3'));
    assert.equal((await style(fixture.locator('.ut-pill'))).bg, rgb('#27bfb3'));
    assert.equal((await style(fixture.locator('[data-filter="waiting"]'))).bg, rgb('#ffca56'));
    assert.equal((await style(fixture.locator('[data-filter="working"]'))).bg, rgb('#78b4f5'));
    assert.equal((await style(fixture.locator(':disabled'))).opacity, '0.45');
    await readable(fixture.locator('button:not(.mk-remove), a'));
    assert.notEqual((await style(fixture.locator('.mk-remove'))).bg, rgb('#ffca56'), 'delete keeps its warning');
    await page.keyboard.press('Tab'); await fixture.locator('.pl-btn').focus(); assert.equal((await style(fixture.locator('.pl-btn'))).outline, 'solid');
  }
  // Custom issue colours need contrast too, including dark and shorthand colours.
  const source = await readFile(path.join(root, 'src/desktop/labelTone.ts'), 'utf8');
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext } }).outputText;
  const { labelColorStyle } = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`);
  for (const color of ['#000', '#fff', '#777777', '#755bff', '#135544', '#ff6748']) {
    await fixture.evaluate((el, attrs) => { const chip = document.createElement('span'); chip.className = 'ct-chip'; chip.textContent = 'Özel renk'; for (const [name, value] of Object.entries(attrs)) chip.style.setProperty(name, value); el.append(chip); }, labelColorStyle(color));
  }
  await readable(fixture.locator('.ct-chip'));
  await call('/settings', { accentColor: '#135544' });
  await page.waitForFunction(() => document.documentElement.dataset.accentColor === '#135544');
  assert.equal((await style(fixture.locator('.mc-go'))).bg, rgb('#135544')); await readable(fixture.locator('.mc-go'));
  await call('/settings', { appearance: 'gamer' });
  await page.waitForFunction(() => document.documentElement.dataset.appearance === 'gamer');
  assert.notEqual((await style(fixture.locator('.ut-pill'))).bg, rgb('#27bfb3'), 'other appearances keep their own controls');
  await call('/settings', { appearance: 'terminal' });
  await page.waitForFunction(() => document.documentElement.dataset.appearance === 'terminal');
  assert.notEqual((await style(fixture.locator('.ct-chip').first())).bg, 'rgb(0, 0, 0)', 'filled labels are scoped to Mercan');
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ base, checks: '11 etiket rengi, sohbet ve yönetim ekranı, gündüz/gece, araçlar, filtreler, klavye, pasif ve uyarı hâlleri, özel renkler ve diğer temalar doğrulandı.' }));
} finally { await browser?.close(); await service?.close(); }
