// Atölye Cepte in a real browser at phone size (2026-11-28), with an isolated service and a fake Claude (no AI is
// called). Settings set a PIN and switch it on; the phone page asks for the PIN (a wrong one is refused), opens on
// Sohbetler with the working chat and the waiting question on top and every chat below (grouped, the archived one
// too), writes to Beyin and sees its reply with its picture (a tap makes it big), and answers the question full
// screen; the chat goes on with the answer. Needs no UI build. ATOLYE_SHOTS=<folder> saves cepte-1-pin.png,
// cepte-2-sohbetler.png, cepte-3-sohbet.png and cepte-4-soru.png.
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import { deflateSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { createService } from '../server.mjs';
import { sleep } from '../util.mjs';

const here = path.dirname(fileURLToPath(import.meta.url)), root = path.resolve(here, '../../..');
await mkdir(path.join(root, '.cache'), { recursive: true });
const base = await mkdtemp(path.join(root, '.cache', 'mobile-ui-'));
const shots = process.env.ATOLYE_SHOTS ? path.resolve(process.env.ATOLYE_SHOTS) : null;
if (shots) await mkdir(shots, { recursive: true });
const shot = async (page, name) => { if (shots) await page.screenshot({ path: path.join(shots, name) }); };
const repo = path.join(base, 'repo'), home = path.join(base, 'home'), game = path.join(repo, 'oyun');
const freePort = () => new Promise(resolve => { const server = net.createServer().listen(0, '127.0.0.1', () => { const { port } = server.address(); server.close(() => resolve(port)); }); });

/** A small two-colour PNG, so the picture in Beyin's reply is something to see. */
function png([r, g, b], [r2, g2, b2]) {
  const table = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = data => { let c = 0xffffffff; for (const byte of data) c = table[(c ^ byte) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const out = Buffer.alloc(12 + data.length); out.writeUInt32BE(data.length, 0); out.write(type, 4, 'latin1'); data.copy(out, 8); out.writeUInt32BE(crc(out.subarray(4, 8 + data.length)), 8 + data.length); return out; };
  const width = 160, height = 100, header = Buffer.alloc(13); header.writeUInt32BE(width, 0); header.writeUInt32BE(height, 4); header[8] = 8; header[9] = 2;
  const rows = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) rows.set(y > height * 0.62 || (x > 40 && x < 120 && y > 20 && y < 62) ? [r2, g2, b2] : [r, g, b], y * (width * 3 + 1) + 1 + x * 3);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
}

for (const dir of ['workspace', 'beyin', 'oyun/ProjectSettings', 'oyun/Assets/Binalar']) await mkdir(path.join(repo, dir), { recursive: true });
await writeFile(path.join(game, 'ProjectSettings/ProjectVersion.txt'), 'm_EditorVersion: 6000.0.1f1\n');
const picture = path.join(game, 'Assets/Binalar', 'Dernek_konsept.png');
await writeFile(picture, png([246, 214, 170], [233, 130, 72]));
const today = new Date().toISOString().slice(0, 10);
await writeFile(path.join(repo, 'workspace/workspace.json'), JSON.stringify({ entities: [{ id: 'ornek-oyun', title: 'Örnek Oyun', description: 'Oyun', folder: 'projeler/ornek-oyun', category: 'game', created: today, updated: today, status: 'active', type: 'standalone', steps: [], project: { path: game, kind: 'unity' } }] }));
const hhmm = new Date().toTimeString().slice(0, 5);
await writeFile(path.join(repo, 'beyin/bitenler.md'), `# Bitenler\n\n- ${today} ${hhmm} · Dernek modeli ayrıntılar · doğramalar ve vitrin rafları · ${picture}\n- ${today} ${hhmm} · Flux konsept denemesi · iki seviye karşılaştırıldı\n`);

const question = { questions: [{ question: 'Ön cephe tamam; vitrin rengi kararı bekliyor.\n\n## Soru\nDerneğin vitrinini hangi renkle yapalım?', header: 'Vitrin', multiSelect: false, options: [{ label: 'Sıcak turuncu (Önerilen)', description: 'Sicak Saat paletiyle uyumlu.' }, { label: 'Açık mavi', description: 'Komşu binalardan ayrışır.' }] }] };
const script = {
  'Derneğin son çizimini göster.': { say: `Derneğin son çizimi hazır. Vitrin, kapı ve çatıdaki pist son hâlinde.\n\n${picture}` },
  'Vitrine bak.': { say: `## 📊 Durum\nÖn cephe bitti, yalnız vitrin rengi kaldı.\n\n${picture}`, ask: question, then: 'Tamam: {answer}. Vitrini bu renkle boyuyorum.' },
};
const scriptFile = path.join(base, 'script.json');
await writeFile(scriptFile, JSON.stringify(script));
process.env.FAKE_CLAUDE_SCRIPT = scriptFile;

const port = await freePort();
let service, browser;
try {
  service = await createService({ repo, uiDir: path.join(root, 'dist'), stateDir: path.join(base, 'state'), mcpOptions: { home, env: {} }, mobileOptions: { port, tailscale: async () => ({ name: 'masaustu.tail1a2b.ts.net' }) }, guiBinary: () => ({ file: process.execPath, args: [path.join(here, 'fake-claude.mjs')] }) });
  const call = async (method, url, data) => {
    const response = await fetch(`${service.origin}/api${url}`, { method, headers: { Authorization: `Bearer ${service.token}`, 'Content-Type': 'application/json' }, body: data === undefined ? undefined : JSON.stringify(data) });
    const value = await response.json();
    assert.equal(response.ok, true, `${url}: ${response.status} ${value.error || ''}`);
    return value;
  };
  const until = async (check, timeout = 10000) => { const end = Date.now() + timeout; while (!(await check())) { if (Date.now() > end) throw new Error('Timed out'); await sleep(60); } };

  // Settings: a PIN, then on. The status names the Tailscale address and the one command.
  const status = await call('POST', '/mobile', { pin: '482913' });
  assert.equal(status.hasPin, true); assert.equal(status.running, false);
  const on = await call('POST', '/mobile', { enabled: true });
  assert.equal(on.running, true); assert.equal(on.tailscale.url, 'https://masaustu.tail1a2b.ts.net'); assert.equal(on.command, `tailscale serve --bg ${port}`);

  const beyin = await call('POST', '/sessions', { agent: 'claude', name: 'Beyin', cwd: repo });
  await call('PATCH', `/sessions/${beyin.id}`, { conductor: true });
  const dernek = await call('POST', '/sessions', { agent: 'claude', name: 'Yardımlaşma derneği modeli', cwd: game });
  const telefon = await call('POST', '/sessions', { agent: 'claude', name: 'Atölye telefon ekranı', cwd: repo });
  const flux = await call('POST', '/sessions', { agent: 'claude', name: 'Flux tek görsel denemesi', cwd: game });
  const eski = await call('POST', '/sessions', { agent: 'claude', name: 'Büfe tabela rengi', cwd: game });
  await call('POST', `/gui/${flux.id}/send`, { text: 'echo:İki görsel denendi, ikincisi seçildi.' });
  await call('POST', `/gui/${eski.id}/send`, { text: 'echo:Tabela turuncu oldu.' });
  await until(async () => (await call('GET', `/gui/${eski.id}`)).messages.length >= 2 && !(await call('GET', `/gui/${eski.id}`)).working);
  await call('PATCH', `/sessions/${eski.id}`, { archived: true });
  await call('POST', `/gui/${telefon.id}/send`, { text: 'interrupt-me' });
  await call('POST', `/gui/${dernek.id}/send`, { text: 'Vitrine bak.' });
  await until(async () => (await call('GET', `/gui/${dernek.id}`)).messages.some(message => message.permission?.status === 'pending'));

  browser = await chromium.launch({ headless: true, channel: process.env.ATOLYE_TEST_BROWSER || 'msedge' });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'tr-TR' });
  // The Android app's voice bridge (Voice.java), as the app adds it: start and stop are recorded.
  await context.addInitScript(() => { window.voiceCalls = []; window.AtolyeCepteSes = { start: language => window.voiceCalls.push(['start', language]), stop: () => window.voiceCalls.push(['stop']) } });
  const page = await context.newPage();
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  const phone = `http://127.0.0.1:${port}`;

  // PIN: a wrong one is refused, the right one opens Sohbetler.
  await page.goto(phone);
  await page.getByRole('heading', { name: 'Atölyene bağlan' }).waitFor();
  await page.fill('#pin', '482913');
  await shot(page, 'cepte-1-pin.png');
  await page.fill('#pin', '000000'); await page.getByRole('button', { name: 'Bağlan' }).click();
  await page.getByRole('alert').filter({ hasText: 'PIN yanlış' }).waitFor();
  await page.fill('#pin', '482913'); await page.getByRole('button', { name: 'Bağlan' }).click();

  // Sohbetler: the working chat and the question on top, Beyin, then every chat grouped (the archived one last).
  await page.locator('.metric.green strong').filter({ hasText: '1' }).waitFor();
  assert.equal(await page.locator('.metric.wait strong').textContent(), '1');
  assert.equal(await page.locator('.metric.done strong').textContent(), '2', 'Two lines finished today.');
  await page.locator('.waitCard').filter({ hasText: 'Vitrin' }).waitFor();
  assert.match(await page.locator('.sectionHead + .rows').first().textContent(), /Atölye telefon ekranı/, 'The working chat is on top.');
  await page.locator('.hero').filter({ hasText: 'Beyin' }).waitFor();
  const groups = await page.locator('.groupTitle').allTextContents();
  assert.ok(groups.some(title => title.startsWith('Örnek Oyun')), `Grouped by project: ${groups}`);
  assert.ok(groups.at(-1).startsWith('Arşiv'), 'Archived chats are listed too, last.');
  await shot(page, 'cepte-2-sohbetler.png');
  await page.fill('[data-search]', 'flux');
  assert.equal(await page.locator('.groupTitle ~ .rows .row').count(), 1, 'Search finds a chat by name.');
  await page.fill('[data-search]', '');

  // Beyin: write from the phone; the reply comes with its picture, which opens big.
  await page.locator('.hero').click();
  await page.getByRole('textbox', { name: 'Mesaj' }).fill('Derneğin son çizimini göster.');
  await page.getByRole('button', { name: 'Gönder' }).click();
  await page.locator('.reply').filter({ hasText: 'Derneğin son çizimi hazır' }).waitFor({ timeout: 15000 });
  const image = page.locator('.reply .preview img').first();
  await image.waitFor();
  await until(() => image.evaluate(element => element.complete && element.naturalWidth === 160));
  assert.equal(await page.getByRole('textbox', { name: 'Mesaj' }).inputValue(), '', 'The box empties once sent.');
  await shot(page, 'cepte-3-sohbet.png');
  // The picture is a small copy (asked by width); a look that finds nothing new keeps the same picture on screen.
  assert.match(await image.getAttribute('src'), /&w=960$/);
  await image.evaluate(element => { element.dataset.kept = '1' });
  await sleep(3200);
  assert.equal(await page.locator('.reply .preview img[data-kept="1"]').count(), 1, 'Polling does not draw the chat again.');
  // Voice in the app: the mic asks the app to listen; what it hears fills the box after what was typed.
  await page.getByRole('textbox', { name: 'Mesaj' }).fill('Not:');
  await page.getByRole('button', { name: 'Sesle yaz' }).click();
  assert.deepEqual(await page.evaluate(() => window.voiceCalls), [['start', 'tr-TR']]);
  assert.equal(await page.getByRole('button', { name: 'Sesle yaz' }).getAttribute('aria-pressed'), 'true');
  await page.evaluate(() => window.cepteSes({ type: 'partial', text: 'vitrin' }));
  assert.equal(await page.getByRole('textbox', { name: 'Mesaj' }).inputValue(), 'Not: vitrin');
  await page.evaluate(() => { window.cepteSes({ type: 'final', text: 'vitrini turuncu yap' }); window.cepteSes({ type: 'end' }) });
  assert.equal(await page.getByRole('textbox', { name: 'Mesaj' }).inputValue(), 'Not: vitrini turuncu yap');
  assert.equal(await page.getByRole('button', { name: 'Sesle yaz' }).getAttribute('aria-pressed'), 'false');
  await page.getByRole('button', { name: 'Sesle yaz' }).click();
  await page.evaluate(() => window.cepteSes({ type: 'error', error: 'permission' }));
  await page.getByRole('alert').filter({ hasText: 'mikrofon izni' }).waitFor();
  await page.getByRole('textbox', { name: 'Mesaj' }).fill('');
  await page.locator('.reply .preview').first().click();
  assert.equal(await page.locator('#zoom').evaluate(dialog => dialog.open), true, 'A tap makes the picture big.');
  assert.match(await page.locator('#zoomImage').getAttribute('src'), /&w=1600$/, 'Big, but still a copy.');
  await page.locator('#zoom [data-full-size]').click();
  assert.doesNotMatch(await page.locator('#zoomImage').getAttribute('src'), /&w=/, '"Tam boy" opens the original.');
  await page.locator('#zoom [data-close-zoom]').click();

  // The question full screen: its words without the summary heading, the summary's picture, the choices.
  await page.getByRole('button', { name: 'Geri' }).click();
  await page.locator('.waitCard').filter({ hasText: 'Vitrin' }).first().click();
  await page.getByRole('heading', { name: 'Derneğin vitrinini hangi renkle yapalım?' }).waitFor();
  await page.locator('.askPage .preview img').waitFor();
  assert.equal(await page.locator('.recommended').count(), 1, '(Önerilen) shows as a badge.');
  assert.equal(await page.getByRole('button', { name: /Yanıtı gönder/ }).isDisabled(), true, 'Nothing chosen, nothing to send.');
  await page.locator('.option').filter({ hasText: 'Sıcak turuncu' }).click();
  await shot(page, 'cepte-4-soru.png');
  await page.getByRole('button', { name: /Yanıtı gönder/ }).click();
  await page.locator('.reply').filter({ hasText: 'Tamam: Sıcak turuncu (Önerilen). Vitrini bu renkle boyuyorum.' }).waitFor({ timeout: 15000 });
  assert.equal((await call('GET', `/gui/${dernek.id}`)).messages.find(message => message.permission)?.permission.status, 'answered');

  // A terminal-less read: Bitenler lists today's lines with the picture.
  await page.goto(`${phone}/#/bitenler`);
  await page.locator('.reportItem').filter({ hasText: 'Dernek modeli ayrıntılar' }).waitFor();
  assert.deepEqual(errors, [], 'No page errors.');
  await call('POST', `/sessions/${telefon.id}/stop`, {}).catch(() => {});
  console.log('mobile-ui: ok');
} finally {
  await browser?.close();
  await service?.close();
}
