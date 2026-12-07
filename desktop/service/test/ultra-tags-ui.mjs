// Chat labels on Ultra Takip (2026-11-13, the user approved ultra-takip-etiketler.html): each node on the map shows the
// chat's labels from Chats (same names, colours and icons), the strip over the map picks one label and lights its chats
// or shows only them (All, Untagged, Clear), and the node's "+" opens the Chats screen's own picker (one choice in
// Priority and Area, several in Topic and Marks). No AI is called.
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createService } from '../server.mjs';
import { sleep } from '../util.mjs';

const here = path.dirname(fileURLToPath(import.meta.url)), root = path.resolve(here, '../../..');
await mkdir(path.join(root, '.cache'), { recursive: true });
const base = await mkdtemp(path.join(root, '.cache', 'ultra-tags-ui-'));
const shots = process.env.ATOLYE_SHOTS || base;
await mkdir(shots, { recursive: true });
const repo = path.join(base, 'repo'), home = path.join(base, 'home');
const kasaba = path.join(base, 'TevhidKasabasi'), cocuk = path.join(base, 'TevhidCocuk');
await mkdir(path.join(repo, 'workspace'), { recursive: true });
await mkdir(kasaba, { recursive: true }); await mkdir(cocuk, { recursive: true });
const card = (id, title, folder) => ({ id, title, folder: id, category: 'Proje', status: 'active', created: '2026-11-01', updated: '2026-11-01', steps: [], project: { kind: 'game', path: folder } });
await writeFile(path.join(repo, 'workspace/workspace.json'), JSON.stringify({ entities: [card('proje-kasaba', 'Örnek Oyun', kasaba), card('proje-cocuk', 'Örnek Oyun', cocuk)] }));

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

  // A topic of the user's own, as the Chats picker makes it.
  const tags = (await call('POST', '/settings', {})).chatTags;
  // Ultra Takip follows the Labels settings (2026-11-21): the chat list shows label boxes here, as the user has it.
  await call('POST', '/settings', { chatTags: { list: 'chips', labels: [...tags.labels, { id: 'l-manav', group: 'topic', name: 'Manav', glyph: 'basket', color: 'lime' }] } });

  const manav = await make('Manav 3B model Blender', kasaba), kadin = await make('Kadın yeni konsept ComfyUI', kasaba, 'codex');
  const ses = await make('Ses Yönetmeni · Örnek Oyun', cocuk), bufe = await make('Büfe malzeme düzenlemesi', kasaba, 'codex');
  const etiket = await make('Sohbet etiket sistemi', kasaba, 'codex'), bos = await make('Kasaba · genel notlar', kasaba);
  for (const chat of [manav, ses, bufe]) set(chat, { activity: 'working', lastInputAt: now, hasConversation: true });
  set(kadin, { activity: 'waiting', lastInputAt: now, hasConversation: true });
  for (const chat of [etiket, bos]) set(chat, { activity: 'idle', hasConversation: true, lastResultSeenAt: now, completionVersion: 1, completionSeenVersion: 1 });
  await call('PATCH', `/sessions/${manav.id}`, { labels: ['high', 'model', 'l-manav'] });
  await call('PATCH', `/sessions/${kadin.id}`, { labels: ['concept'] });
  await call('PATCH', `/sessions/${kadin.id}`, { tag: 'blue', enabled: true });
  await call('PATCH', `/sessions/${ses.id}`, { labels: ['audio', 'high'] });
  await call('PATCH', `/sessions/${bufe.id}`, { labels: ['model'] });
  await call('PATCH', `/sessions/${etiket.id}`, { labels: ['ui'] });
  await call('PATCH', `/sessions/${etiket.id}`, { tag: 'blue', enabled: true });
  const all = [manav, kadin, ses, bufe, etiket, bos];
  await call('POST', '/settings', { ultra: { chats: all.map(chat => chat.id), view: 'free' } });

  browser = await chromium.launch({ headless: true, channel: process.env.ATOLYE_TEST_BROWSER || 'msedge' });
  const context = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
  const page = await context.newPage();
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  page.setDefaultTimeout(10000);
  await page.goto(`${service.urls.workspace}#/ultra-takip`);

  const node = chat => page.locator(`.ut-node[data-chat-id="${chat.id}"]`);
  const chips = chat => node(chat).locator('.ut-tags [data-tag]').allInnerTexts();
  const dim = chat => node(chat).evaluate(item => item.classList.contains('dim'));
  await node(manav).locator('.ut-tags').waitFor();

  // Free canvas: the chips under each node, in the Chats screen's order and look.
  assert.deepEqual(await chips(manav), ['Yüksek', '3D Model', 'Manav']);
  assert.deepEqual(await chips(kadin), ['Konsept', 'Önemli']);
  assert.deepEqual(await chips(bos), []);
  assert.equal(await node(bos).locator('[data-ultra-tags-add]').count(), 1, 'a chat without labels still offers "+"');
  assert.match(await node(manav).locator('[data-tag="l:high"]').getAttribute('class'), /ct-chip g-priority/);
  assert.match(await node(manav).locator('[data-tag="l:model"]').getAttribute('style'), /--tag-blue/);

  // The strip: All, the labels in use with counts, Untagged.
  const bar = page.locator('.ut-tagbar');
  const filters = await bar.locator('[data-tag-filter]').evaluateAll(items => items.map(item => `${item.dataset.tagFilter}:${item.querySelector('b').textContent}`));
  assert.deepEqual(filters, ['all:6', 'l:high:2', 'l:concept:1', 'l:model:2', 'l:ui:1', 'l:audio:1', 'l:l-manav:1', 'm:blue:2', 'untagged:1']);
  assert.equal(await bar.locator('.ut-tagmode').inputValue(), 'highlight');
  await page.waitForTimeout(400);
  await page.screenshot({ path: path.join(shots, 'ultra-etiketler-1-tuval-1920x1080.png') });

  // Picking a label lights its chats and fades the rest; a node's chip picks its label too.
  await bar.locator('[data-tag-filter="l:model"]').click();
  assert.equal(await bar.locator('[data-tag-filter="l:model"]').getAttribute('aria-pressed'), 'true');
  assert.deepEqual(await Promise.all(all.map(dim)), [false, true, true, false, true, true]);
  assert.match(await bar.locator('[data-tag-note]').innerText(), /2 \/ 6 sohbet eşleşiyor · 3D Model · diğer sohbetler soluk görünür/);
  assert.equal(await node(bufe).locator('[data-tag="l:model"]').evaluate(item => item.classList.contains('ut-tag-match')), true);
  await node(kadin).locator('[data-tag="m:blue"]').click();
  assert.deepEqual(await Promise.all(all.map(dim)), [true, false, true, true, false, true], 'a chip on a node picks its label');
  await bar.locator('[data-tag-filter="untagged"]').click();
  assert.deepEqual(await Promise.all(all.map(dim)), [true, true, true, true, true, false]);
  await bar.locator('[data-tag-clear]').click();
  assert.deepEqual(await Promise.all(all.map(dim)), [false, false, false, false, false, false]);
  assert.equal(await bar.locator('[data-tag-clear]').count(), 0);

  // "+" on a node: the Chats picker, one choice in Area, several in Marks; the chips change at once.
  await node(manav).locator('[data-ultra-tags-add]').click();
  const picker = page.locator('.ct-pop[aria-label="Etiketler"]');
  await picker.waitFor();
  const option = name => picker.locator('.ct-opt', { hasText: new RegExp(`^${name}$`) });
  assert.equal(await option('3D Model').getAttribute('aria-checked'), 'true');
  assert.equal(await option('3D Model').getAttribute('role'), 'menuitemradio');
  assert.equal(await option('Önemli').getAttribute('role'), 'menuitemcheckbox');
  await option('Önemli').click();
  await until(async () => (await chips(manav)).includes('Önemli'));
  await option('Konsept').click();
  await until(async () => JSON.stringify(await chips(manav)) === JSON.stringify(['Yüksek', 'Konsept', 'Manav', 'Önemli']));
  assert.deepEqual(live(manav.id).labels, ['high', 'l-manav', 'concept'], 'Area keeps one choice, as in Chats');
  await option('3D Model').click();
  await until(async () => (await chips(manav)).includes('3D Model'));
  await bar.locator('[data-tag-filter="l:model"]').click();
  await node(manav).locator('[data-ultra-tags-add]').click();
  await picker.waitFor();
  await page.waitForTimeout(400);
  await page.screenshot({ path: path.join(shots, 'ultra-etiketler-2-suzme-ve-ekleme-1920x1080.png') });
  await page.keyboard.press('Escape');
  await picker.waitFor({ state: 'detached' });

  // "Show only matches": the others leave the canvas and come back in their places; the choice is kept.
  const placeOf = chat => node(chat).evaluate(item => `${item.style.left},${item.style.top}`);
  const kadinPlace = await placeOf(kadin);
  await bar.locator('.ut-tagmode').selectOption('only');
  await until(async () => await node(kadin).count() === 0);
  assert.equal(await node(manav).count(), 1);
  assert.equal(await node(bufe).count(), 1);
  assert.match(await bar.locator('[data-tag-note]').innerText(), /diğer sohbetler gizlenir/);
  await bar.locator('[data-tag-clear]').click();
  await node(kadin).waitFor();
  assert.equal(await placeOf(kadin), kadinPlace, 'a hidden chat comes back where it was');
  await page.reload();
  await page.locator('.ut-tagbar').waitFor();
  assert.equal(await page.locator('.ut-tagmode').inputValue(), 'only', 'the way of filtering is kept');

  // On the map a chat's circle opens the chat itself big beside the map (2026-11-20).
  await node(ses).locator('.ut-hub').click();
  await page.locator('#ultra-chat-side').waitFor();
  await page.locator('#ultra-chat-side .uc-close').click();
  await page.locator('#ultra-chat-side').waitFor({ state: 'detached' });

  // Nothing matches: a short note and a way back.
  await page.locator('.ut-tagbar [data-tag-filter="untagged"]').click();
  await call('PATCH', `/sessions/${bos.id}`, { labels: ['low'] });
  await page.locator('[data-tag-empty]').waitFor();
  assert.equal(await page.locator('[data-tag-filter="untagged"] b').innerText(), '0');
  await page.locator('[data-tag-empty] button').click();
  await page.locator('[data-tag-empty]').waitFor({ state: 'detached' });

  // "Show only matches" with a label, then "highlight": the others fade; a chip on a node picks its label.
  await page.locator('.ut-tagbar [data-tag-filter="l:high"]').click();
  await until(async () => await node(kadin).count() === 0);
  assert.equal(await node(manav).count(), 1);
  assert.equal(await node(ses).count(), 1);
  await page.locator('.ut-tagmode').selectOption('highlight');
  await node(kadin).waitFor();
  assert.equal(await dim(kadin), true);
  assert.equal(await dim(ses), false);
  await node(etiket).locator('[data-tag="l:ui"]').click();
  assert.equal(await page.locator('#ultra-chat-side').count(), 0, 'a chip picks its label, it does not open the chat');
  assert.equal(await dim(etiket), false);
  assert.equal(await dim(manav), true);
  await page.locator('.ut-tagbar [data-tag-clear]').click();
  // The picker from a node changes the labels and the node follows at once.
  await node(ses).locator('[data-ultra-tags-add]').click();
  await picker.waitFor();
  await option('Arayüz').click();
  await until(async () => JSON.stringify(await chips(ses)) === JSON.stringify(['Yüksek', 'Arayüz']));
  await page.keyboard.press('Escape');
  await picker.waitFor({ state: 'detached' });

  // The Labels settings apply here at once (2026-11-21): the nodes and the strip follow the chat list's
  // choices (names, groups and their order, off / second line / boxes).
  const keys = chat => node(chat).locator('.ut-tags [data-tag]').evaluateAll(items => items.map(item => item.dataset.tag));
  const hidden = locator => locator.evaluateAll(items => items.length > 0 && items.every(item => item.classList.contains('names-hidden')));
  assert.deepEqual(await keys(manav), ['l:high', 'l:model', 'l:l-manav', 'm:blue']);
  await call('POST', '/settings', { chatTags: { listNames: false } });
  await until(() => hidden(node(manav).locator('.ut-tags [data-tag]')));
  assert.deepEqual(await chips(manav), ['', '', '', ''], 'names off: only the icons show');
  assert.equal(await node(manav).locator('[data-tag="l:high"]').getAttribute('aria-label'), 'Yüksek', 'the name stays for the screen reader');
  assert.equal(await hidden(page.locator('.ut-tagbar .ut-tagf:not(.all)[data-tag-filter^="l:"], .ut-tagbar [data-tag-filter^="m:"]')), true, 'the strip follows too');
  await page.screenshot({ path: path.join(shots, 'ultra-etiketler-5-adsiz-1920x1080.png') });
  await call('POST', '/settings', { chatTags: { listNames: true, listGroups: ['topic', 'priority'] } });
  await until(async () => JSON.stringify(await keys(manav)) === JSON.stringify(['l:l-manav', 'l:high', 'm:blue']));
  assert.deepEqual(await chips(manav), ['Manav', 'Yüksek', 'Önemli'], 'the chosen groups in their order');
  assert.equal(await page.locator('.ut-tagbar [data-tag-filter="l:model"]').count(), 0, 'a hidden group leaves the strip');
  await call('POST', '/settings', { chatTags: { list: 'lines' } });
  await node(manav).locator('.ut-tags.lines').waitFor();
  await call('POST', '/settings', { chatTags: { list: 'off' } });
  await until(async () => JSON.stringify(await keys(manav)) === JSON.stringify(['m:blue']));
  assert.deepEqual(await keys(bufe), [], 'off: labels leave the node, its review state and flags stay');
  assert.equal(await page.locator('.ut-tagbar [data-tag-filter^="l:"]').count(), 0);
  // Every place on Ultra Takip, three combinations of the settings (2026-11-21, user: "etiket kısmındaki bütün
  // ayarlar Ultra Takip'in bütün alanlarında uygulansın"): map circles, the strip and the chat opened beside the map.
  const side = page.locator('#ultra-chat-side');
  const look = async (name) => { await page.waitForTimeout(350); await page.screenshot({ path: path.join(shots, `ultra-etiket-ayar-${name}-1920x1080.png`) }); };
  // A: the user's own (boxes without names in the list, agent row without names in the open chat).
  await call('POST', '/settings', { chatTags: { list: 'chips', listNames: false, listGroups: ['priority', 'area', 'topic', 'kind', 'note'], top: 'agent', topNames: false, topCompact: false, topGroups: ['priority', 'note', 'area', 'kind', 'topic'] }, ultra: { view: 'free' } });
  await node(ses).locator('.ut-hub').click();
  await side.waitFor();
  await side.locator('.chat-pane.primary .ct-row-agent').waitFor();
  assert.equal(await hidden(side.locator('.chat-pane.primary .ct-chip:not(.ghost)')), true, 'the open chat beside the map follows the open chat names');
  assert.equal(await hidden(node(manav).locator('.ut-tags [data-tag]')), true);
  await look('A-kutular-adsiz-harita');
  // B: second line with names, two groups in their order; the open chat shows its labels beside the title, compact.
  await call('POST', '/settings', { chatTags: { list: 'lines', listNames: true, listGroups: ['area', 'priority'], top: 'inline', topNames: true, topCompact: true }, ultra: { view: 'free' } });
  await node(manav).locator('.ut-tags.lines').waitFor();
  assert.deepEqual(await keys(manav), ['l:model', 'l:high', 'm:blue']);
  assert.deepEqual(await chips(manav), ['3D Model', 'Yüksek', 'Önemli']);
  if (!(await side.count())) await node(ses).locator('.ut-hub').click();
  await side.locator('.chat-context .ct-inline.ct-top-compact').waitFor();
  assert.equal(await side.locator('.chat-pane .ct-row').count(), 0);
  await look('B-ikinci-satir-harita');
  // C: labels off in the list and icons only in the open chat: the review state and the flags stay.
  await call('POST', '/settings', { chatTags: { list: 'off', top: 'icons' }, ultra: { view: 'free' } });
  await until(async () => JSON.stringify(await keys(manav)) === JSON.stringify(['m:blue']));
  if (!(await side.count())) await node(ses).locator('.ut-hub').click();
  await side.locator('.chat-context').waitFor();
  await until(async () => await side.locator('.chat-pane .ct-row, .ct-inline').count() === 0);
  await look('C-kapali-harita');

  // Every form shows on the map even with names off (user, 2026-11-23: "sadece yazı gösterme veya göstermeme kısmı
  // uyuyor"): in Mercan the second line and the label boxes were the same filled squares. Both stay filled; the
  // second line is a tight row of small round icons, the boxes the chat list's wider box.
  if (await side.count()) { await page.keyboard.press('Escape'); await side.waitFor({ state: 'detached' }).catch(() => {}) }
  await call('POST', '/settings', { appearance: 'mercan', chatTags: { list: 'lines', listNames: false, listGroups: ['priority', 'area', 'topic'], top: 'agent', topNames: true, topCompact: false, topGroups: ['priority', 'area', 'topic'] }, ultra: { view: 'free' } });
  const shape = key => node(manav).locator(`.ut-tags [data-tag="${key}"]`).evaluate(item => { const style = getComputedStyle(item); return { width: Math.round(item.getBoundingClientRect().width), round: style.borderRadius === '50%', filled: style.backgroundColor !== 'rgba(0, 0, 0, 0)' }; });
  await node(manav).locator('.ut-tags.lines.names-off').waitFor();
  await until(async () => (await shape('l:high')).round);
  // The D design (2026-11-24) draws both forms 30 px wide on the map; the shape tells them apart.
  assert.deepEqual(await shape('l:model'), { width: 30, round: true, filled: true }, 'Mercan, second line without names: small round icons');
  await call('POST', '/settings', { chatTags: { list: 'chips' } });
  await until(async () => !(await shape('l:high')).round);
  assert.deepEqual(await shape('l:model'), { width: 30, round: false, filled: true }, 'Mercan, label boxes without names: a box, not a round icon');
  assert.equal(await hidden(node(manav).locator('.ut-tags [data-tag]')), true);
  await look('D-mercan-kutular-adsiz');
  assert.deepEqual(errors, []);
  console.log('ultra tags ui ok');
} finally {
  await browser?.close();
  await service?.close();
}
