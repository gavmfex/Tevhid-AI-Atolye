// Bitenler (Beyin's finished work) in a real browser, with an isolated service and a fake Claude (no AI is called).
// The list from beyin/bitenler.md shows in the Beyin box's Günlük tab and under Ultra Takip's Bitenler button in the
// top bar: newest first, by day, Bugün / Tümü, pictures and type icons, "yeni" and the
// count on the tab. A line is read only by "Aç" or "Tümü okundu", never by being seen; a line Beyin adds shows at once.
// "Cevapla" goes to Beyin's question about that work (the box: Senden beklenen, lit; Ultra: the Beyin chat on the right, its pinned question lit), and
// "Bitenlerde gör" comes back. Run after a UI build (npm run build, or ATOLYE_UI_DIR). ATOLYE_SHOTS=<folder> saves the
// pictures named as the mockup's (workspace/maketler/atolye/beyin-bitenler.html, row style B).
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { appendFile, cp, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { deflateSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { createService } from '../server.mjs';
import { sleep } from '../util.mjs';

const here = path.dirname(fileURLToPath(import.meta.url)), root = path.resolve(here, '../../..');
const uiDir = path.resolve(process.env.ATOLYE_UI_DIR || path.join(root, 'dist'));
await mkdir(path.join(root, '.cache'), { recursive: true });
const base = await mkdtemp(path.join(root, '.cache', 'bitenler-ui-'));
const shots = process.env.ATOLYE_SHOTS ? path.resolve(process.env.ATOLYE_SHOTS) : null;
if (shots) await mkdir(shots, { recursive: true });
const repo = path.join(base, 'repo'), home = path.join(base, 'home');
if (uiDir !== path.join(root, 'dist')) await cp(path.join(root, 'public/assets'), path.join(uiDir, 'assets'), { recursive: true });

/** A small two-colour PNG standing for a picture (top and bottom halves). */
function png(top, bottom, size = 96) {
  const table = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = data => { let c = 0xffffffff; for (const byte of data) c = table[(c ^ byte) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const out = Buffer.alloc(12 + data.length); out.writeUInt32BE(data.length, 0); out.write(type, 4, 'latin1'); data.copy(out, 8); out.writeUInt32BE(crc(out.subarray(4, 8 + data.length)), 8 + data.length); return out; };
  const header = Buffer.alloc(13); header.writeUInt32BE(size, 0); header.writeUInt32BE(size, 4); header[8] = 8; header[9] = 2;
  const rows = Buffer.alloc((size * 3 + 1) * size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) rows.set(y < size / 2 ? top : bottom, y * (size * 3 + 1) + 1 + x * 3);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
}

// The Workshop folder: what the lines point to, and the lines themselves (today, and yesterday).
for (const dir of ['workspace', 'beyin', 'inbox', '.agents/skills/blender-asset-qa', 'workspace/maketler/atolye/kutu-gorseller', 'beyin/taslaklar']) await mkdir(path.join(repo, dir), { recursive: true });
await writeFile(path.join(repo, 'workspace/workspace.json'), JSON.stringify({ entities: [] }));
await writeFile(path.join(repo, 'inbox/kiyafet.png'), png([92, 74, 62], [58, 44, 38]));
await writeFile(path.join(repo, 'workspace/maketler/atolye/kutu.html'), '<!doctype html><title>Beyin kutusu</title><p>maket</p>');
await writeFile(path.join(repo, 'workspace/maketler/atolye/kutu-gorseller/kutu.png'), png([40, 44, 52], [255, 91, 110]));
await writeFile(path.join(repo, 'beyin/taslaklar/inceleme.md'), '# İnceleme\n');
const pad = value => String(value).padStart(2, '0');
const stamp = minutesAgo => { const date = new Date(Date.now() - minutesAgo * 60000); return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`; };
const yesterday = time => { const date = new Date(); date.setDate(date.getDate() - 1); return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${time}`; };
// Close together, so every line of "today" stays today unless the test starts just after midnight.
const today = [
  `- ${stamp(5)} · Blender model kontrolü becerisi · Beceri kuruldu; Mescit'te çakışan yüzler ve paletin dışında 3 malzeme buldu. · .agents\\skills\\blender-asset-qa`,
  `- ${stamp(6)} · Kadın kıyafeti 1 kaydı · Kasabası ve Minik planlarına onaylı kart ve tanım eklendi. · inbox\\kiyafet.png`,
  `- ${stamp(7)} · Minik planı taşındı · Plan Ağı'nda: 5 karakter kartı, 48 istem, 12 duraklı yol. · atolye://plan-agi/minik`,
  `- ${stamp(8)} · Beyin kutusu maketi · İki yerleşim çizildi: A tek akış, B sekmeler ve balon. · workspace/maketler/atolye/kutu.html`,
  `- ${stamp(9)} · GitHub paket incelemesi · İki inceleme taslağı yazıldı. · beyin\\taslaklar\\inceleme.md`,
];
const before = [
  `- ${yesterday('18:05')} · Telefon testi (Redmi Note 14 Pro) · 15 noktanın 9'u 60 FPS altında; en kötüsü 46,7 FPS.`,
  `- ${yesterday('14:15')} · Arşiv Denetçisi · Kasabası taraması · 5 yeni çelişki ve 3 bayat kayıt buldu.`,
];
const file = path.join(repo, 'beyin/bitenler.md');
await writeFile(file, `# Bitenler\n\nBiten her iş: tarih saat · iş · sonuç · bağlantı/yol. En yenisi üstte.\n\n${today.join('\n')}\n\n${before.join('\n')}\n`);

// Beyin asks about the Blender check (fake-claude.mjs FAKE_CLAUDE_SCRIPT).
const script = {
  'Nerede kalmıştık?': { say: "**Blender model kontrolü** Mescit_v2'de çakışan yüzler ve paletin dışında 3 malzeme buldu.", ask: { questions: [{ question: 'Düzeltme işi açayım mı, yoksa önce raporu mu görmek istersin?', header: 'Blender kontrolü', multiSelect: false, options: [{ label: 'İş aç', description: '' }, { label: 'Raporu göster', description: '' }] }] }, then: 'Tamam: {answer}.' },
};
const scriptFile = path.join(base, 'script.json');
await writeFile(scriptFile, JSON.stringify(script));
process.env.FAKE_CLAUDE_SCRIPT = scriptFile;

let service, browser;
try {
  service = await createService({ repo, uiDir, mcpOptions: { home, env: {} }, guiBinary: () => ({ file: process.execPath, args: [path.join(here, 'fake-claude.mjs')] }) });
  const call = async (method, url, data) => {
    const response = await fetch(`${service.origin}/api${url}`, { method, headers: { Authorization: `Bearer ${service.token}`, 'Content-Type': 'application/json' }, body: data === undefined ? undefined : JSON.stringify(data) });
    const value = await response.json();
    assert.equal(response.ok, true, `${url}: ${response.status} ${value.error || ''}`);
    return value;
  };
  const until = async (check, timeout = 10000) => { const end = Date.now() + timeout; while (!(await check())) { if (Date.now() > end) throw new Error('Timed out'); await sleep(50); } };
  const unread = async () => (await call('GET', '/bitenler')).unread;

  const beyin = await service.sessions.create({ agent: 'claude', view: 'gui', name: 'Beyin', cwd: repo });
  await call('PATCH', `/sessions/${beyin.id}`, { conductor: true });
  await call('POST', '/settings', { theme: 'murdum-sarayi', appearance: 'gamer', colorScheme: 'dark', accentColor: '#ff5b6e', chatStyle: 'akis' });
  await call('POST', `/gui/${beyin.id}/send`, { text: 'Nerede kalmıştık?' });
  await until(async () => (await call('GET', `/gui/${beyin.id}`)).messages.some(message => message.permission?.status === 'pending'));
  // The first time only today's lines are new.
  assert.equal(await unread(), 5);

  browser = await chromium.launch({ headless: true, channel: process.env.ATOLYE_TEST_BROWSER || 'msedge' });
  const context = await browser.newContext({ viewport: { width: 1000, height: 760 }, deviceScaleFactor: 1.5 });
  const page = await context.newPage();
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  page.setDefaultTimeout(10000);
  // The box's own picture: the panel and the pill, as the mockup's frames show them.
  const boxShot = async name => {
    if (!shots) return;
    await page.waitForTimeout(350);
    const box = await page.locator('.voice-dock').boundingBox();
    await page.screenshot({ path: path.join(shots, name), clip: { x: Math.max(0, box.x - 18), y: Math.max(0, box.y - 16), width: box.width + 36, height: box.height + 30 } });
  };
  await page.goto(`${service.urls.workspace}#/maketler`);
  const nose = page.locator('.voice-nose'), panel = page.locator('.voice-panel');
  const tab = name => panel.locator('.voice-tabs button', { hasText: name });
  const list = panel.locator('.bt-list'), item = title => list.locator('.bt-item', { hasText: title });

  // Günlük: today's finished work, newest first, five new, the count in red on the tab.
  await nose.click();
  await tab('Günlük').click();
  await item('Blender model kontrolü becerisi').waitFor();
  assert.equal(await tab('Günlük').locator('span.new').innerText(), '5');
  assert.match(await panel.locator('.bt-head').innerText(), /Bitenler\s*5 yeni[\s\S]*Tümü okundu[\s\S]*Bugün[\s\S]*Tümü/);
  assert.match(await list.locator('.bt-day').first().innerText(), /^Bugün\s+.+ · 5 iş$/);
  assert.equal(await list.locator('.bt-day').count(), 1, 'Bugün shows today only');
  assert.deepEqual((await list.locator('.bt-hd b').allInnerTexts()).slice(0, 3), ['Blender model kontrolü becerisi', 'Kadın kıyafeti 1 kaydı', 'Minik planı taşındı']);
  assert.equal(await list.locator('.bt-item.new').count(), 5);
  assert.equal(await list.locator('.bt-nw').first().innerText(), 'yeni');
  // A picture: the image itself; a mockup: its screenshot from the "-gorseller" folder; else the type's icon.
  assert.match(await item('Kadın kıyafeti').locator('.bt-th img').getAttribute('src'), /kiyafet\.png$/);
  assert.match(await item('Beyin kutusu maketi').locator('.bt-th img').getAttribute('src'), /kutu-gorseller\/kutu\.png$/);
  assert.equal(await item('Blender model').locator('.bt-th.icon').innerText(), 'klasör');
  assert.equal(await item('Minik planı').locator('.bt-th.icon').innerText(), 'plan');
  assert.equal(await item('GitHub paket').locator('.bt-th.icon').innerText(), 'dosya');
  await until(() => item('Kadın kıyafeti').locator('.bt-th img').evaluate(image => image.complete && image.naturalWidth > 0));
  // "Cevapla" only on the work Beyin asked about.
  assert.deepEqual(await item('Blender model').locator('.bt-btn').allInnerTexts(), ['Aç', 'Cevapla']);
  assert.deepEqual(await item('Kadın kıyafeti').locator('.bt-btn').allInnerTexts(), ['Aç']);
  await list.locator('.bt-more', { hasText: "Önceki günler için Tümü'ne geç." }).waitFor();
  // Every text in the list is 12 px or more.
  const smallest = await panel.locator('.beyin-done').evaluate(element => Math.min(...[...element.querySelectorAll('*')].filter(node => node.childNodes.length && [...node.childNodes].some(child => child.nodeType === 3 && child.textContent.trim())).map(node => parseFloat(getComputedStyle(node).fontSize))));
  assert.ok(smallest >= 12, `smallest text ${smallest}px`);
  await boxShot('01-B-kutu-gunluk-bugun.png');

  // Seen is not read: after a while, and with the box closed and opened again, the five are still new.
  await page.waitForTimeout(600);
  await panel.getByRole('button', { name: 'Kapat' }).click();
  await nose.click();
  await tab('Günlük').click();
  await item('Blender model').waitFor();
  assert.equal(await list.locator('.bt-item.new').count(), 5);
  assert.equal(await unread(), 5);

  // Tümü: yesterday too, under "Dün".
  await panel.locator('.bt-seg button', { hasText: 'Tümü' }).click();
  await list.locator('.bt-day', { hasText: 'Dün' }).waitFor();
  assert.match(await list.locator('.bt-day').nth(1).innerText(), /^Dün\s+.+ · 2 iş$/);
  assert.equal(await item('Telefon testi').locator('.bt-nw').count(), 0, 'earlier days were not new the first time');
  assert.match(await item('Arşiv Denetçisi').locator('.bt-hd b').innerText(), /Arşiv Denetçisi/);
  await list.evaluate(element => { element.scrollTop = element.scrollHeight });
  await boxShot('02-B-kutu-gunluk-tumu.png');
  await panel.locator('.bt-seg button', { hasText: 'Bugün' }).click();

  // "Aç" on a picture: it opens in the viewer and only that line becomes read.
  await item('Kadın kıyafeti').getByRole('button', { name: 'Aç' }).click();
  await page.locator('.file-preview', { hasText: 'kiyafet.png' }).waitFor();
  await until(async () => await unread() === 4);
  await nose.click();
  await tab('Günlük').click();
  await item('Kadın kıyafeti').and(page.locator(':not(.new)')).waitFor();
  assert.equal(await tab('Günlük').locator('span.new').innerText(), '4');
  // "Aç" on an atolye link: its screen.
  await item('Minik planı').getByRole('button', { name: 'Aç' }).click();
  await until(() => page.evaluate(() => location.hash === '#/plan-agi/minik'));
  await until(async () => await unread() === 3);
  await page.evaluate(() => { location.hash = '#/maketler' });

  // Beyin adds a line: it shows at once, on top and new, without opening anything again.
  await nose.click();
  await tab('Günlük').click();
  await item('Blender model').waitFor();
  const text = await readFile(file, 'utf8');
  await writeFile(file, text.replace('\n- ', `\n- ${stamp(0)} · Tasarım denetimi becerisi (impeccable) · Yalnız denetim modu kuruldu; Beyin kutusu maketinde küçük yazı ve iç içe kart buldu. · .agents\\skills\\yok-boyle-bir-klasor\n- `));
  await item('Tasarım denetimi').waitFor();
  assert.equal(await list.locator('.bt-hd b').first().innerText(), 'Tasarım denetimi becerisi (impeccable)');
  assert.equal(await item('Tasarım denetimi').locator('.bt-nw').count(), 1);
  assert.equal(await tab('Günlük').locator('span.new').innerText(), '4');
  assert.equal(await item('Tasarım denetimi').getByRole('button', { name: 'Aç' }).count(), 0, 'nothing to open where the path is missing');

  // "Cevapla": Senden beklenen, the question about that work lit, under "Beyin'in sorduğu".
  await item('Blender model').getByRole('button', { name: 'Cevapla' }).click();
  const question = panel.locator('.beyin-q');
  await question.and(page.locator('.bt-ask-flash')).waitFor();
  assert.equal(await tab('Senden beklenen').getAttribute('aria-selected'), 'true');
  assert.match(await panel.locator('.beyin-exp-list .beyin-sep').innerText(), /Beyin'in sorduğu\s*1/);
  assert.match(await question.locator('.bt-src').innerText(), /Blender model kontrolü becerisi · \d\d:\d\d\s*Bitenlerde gör/);
  assert.match(await question.innerText(), /Düzeltme işi açayım mı/);
  assert.deepEqual(await question.locator('.beyin-btn').allInnerTexts(), ['İş aç', 'Raporu göster', 'Sonra']);
  await boxShot('06-cevapla-sonrasi.png');
  await page.waitForTimeout(1900);
  await boxShot('03-kutu-senden-beklenen.png');
  // "Bitenlerde gör": back to the work, lit.
  await question.getByRole('button', { name: 'Bitenlerde gör' }).click();
  await item('Blender model').and(page.locator('.flash')).waitFor();
  assert.equal(await tab('Günlük').getAttribute('aria-selected'), 'true');
  await panel.getByRole('button', { name: 'Kapat' }).click();

  // Ultra Takip: a Bitenler button in the top bar opens the list under it; "Cevapla" opens the Beyin chat on the right,
  // its waiting question lit (2026-11-11: the Beyin panel and strip are gone, the chat stands on the right).
  const ultra = await context.newPage();
  ultra.on('pageerror', error => errors.push(error.message));
  await ultra.setViewportSize({ width: 1280, height: 800 });
  await ultra.goto(`${service.urls.workspace}#/ultra-takip`);
  const button = ultra.locator('.ub-done-btn');
  await button.waitFor();
  assert.equal(await button.innerText(), 'Bitenler\n4');
  await ultra.locator('.ub-toggle').click();
  await ultra.locator('#ultra-beyin-chat').waitFor({ state: 'detached' });
  await button.click();
  const drop = ultra.locator('.ub-drop.ub-done');
  await drop.locator('.bt-item', { hasText: 'Blender model' }).waitFor();
  assert.equal(await drop.locator('.bt-item.new').count(), 4);
  assert.match(await drop.locator('.ub-drop-h').innerText(), /Bitenler\s*4 yeni[\s\S]*Tümü okundu/);
  await ultra.waitForTimeout(400);
  if (shots) await ultra.screenshot({ path: path.join(shots, '04-B-ultra-bitenler.png'), clip: { x: 0, y: 0, width: 1280, height: 620 } });
  // One read state: a line opened elsewhere (the Workshop's one window would follow its screen; here the box's page
  // stays) is read here too, live.
  const mockup = (await call('GET', '/bitenler')).entries.find(entry => entry.title === 'Beyin kutusu maketi');
  assert.equal(mockup.kind, 'mockup');
  await call('POST', '/bitenler/read', { ids: [mockup.id] });
  await until(async () => await unread() === 3);
  await drop.locator('.bt-item.new').nth(3).waitFor({ state: 'detached' });
  assert.equal(await drop.locator(`[data-biten="${mockup.id}"] .bt-nw`).count(), 0);
  assert.equal(await button.locator('.ub-nb').innerText(), '3');
  // "Cevapla" opens the Beyin chat with the question it asked lit, pinned above the message box.
  await drop.locator('.bt-item', { hasText: 'Blender model' }).getByRole('button', { name: 'Cevapla' }).click();
  await drop.waitFor({ state: 'detached' });
  await ultra.locator('#ultra-beyin-chat.ub-lit .agent-pinned-ask button', { hasText: 'İş aç' }).waitFor();
  // "Tümü okundu": nothing new anywhere.
  await button.click();
  await drop.getByRole('button', { name: 'Tümü okundu' }).click();
  await until(async () => await unread() === 0);
  await button.locator('.ub-nb').waitFor({ state: 'detached' });
  assert.equal(await drop.locator('.bt-item.new').count(), 0);
  await page.bringToFront();
  await tab('Günlük').locator('span.new').waitFor({ state: 'detached' });
  // Kept in the service state, not in the file.
  assert.doesNotMatch(await readFile(file, 'utf8'), /okundu|read/i);

  assert.deepEqual(errors, []);
  console.log(`Bitenler UI checks passed.${shots ? ` Pictures: ${shots}` : ''}`);
} catch (error) {
  console.error(error); process.exitCode = 1;
} finally {
  await browser?.close();
  await service?.close();
}
