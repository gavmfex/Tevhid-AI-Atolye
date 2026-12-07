// Oyun Sesleri: the shared sound library by category, the filters, playing a sound in the window and the
// ?kategori= address. Run after a UI build. ATOLYE_SOUNDS_FROM=<a ses-kutuphanesi folder> shows that library instead
// of the small test one (used for the screen's picture); ATOLYE_EVIDENCE_DIR saves screenshots there.
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { cp, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createService } from '../server.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../..');
const shots = process.env.ATOLYE_EVIDENCE_DIR ? path.resolve(process.env.ATOLYE_EVIDENCE_DIR) : null;
const real = process.env.ATOLYE_SOUNDS_FROM ? path.resolve(process.env.ATOLYE_SOUNDS_FROM) : null;
await mkdir(path.join(root, '.cache'), { recursive: true });
const base = await mkdtemp(path.join(root, '.cache/sounds-ui-'));
const repo = path.join(base, 'repo'), home = path.join(base, 'home'), library = path.join(repo, 'ses-kutuphanesi');
await mkdir(path.join(repo, 'workspace'), { recursive: true });
await writeFile(path.join(repo, 'workspace/workspace.json'), JSON.stringify({ entities: [] }));

// A short silent WAV the browser can play.
function silentWav(seconds = 0.2, rate = 8000) {
  const samples = Math.round(seconds * rate), data = Buffer.alloc(samples * 2), head = Buffer.alloc(44);
  head.write('RIFF', 0); head.writeUInt32LE(36 + data.length, 4); head.write('WAVE', 8); head.write('fmt ', 12);
  head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22); head.writeUInt32LE(rate, 24);
  head.writeUInt32LE(rate * 2, 28); head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34); head.write('data', 36); head.writeUInt32LE(data.length, 40);
  return Buffer.concat([head, data]);
}

if (real) await cp(real, library, { recursive: true });
else {
  await mkdir(path.join(library, 'darbe-ve-kirilma'), { recursive: true });
  await mkdir(path.join(library, 'agiz-ve-pop'), { recursive: true });
  await writeFile(path.join(library, 'darbe-ve-kirilma', 'cam.wav'), silentWav());
  await writeFile(path.join(library, 'agiz-ve-pop', 'pop.wav'), silentWav());
  await writeFile(path.join(library, 'sesler.json'), JSON.stringify({ sesler: [
    { id: 'cam', ad: 'Cam şişe kırılması', dosya: 'darbe-ve-kirilma/cam.wav', kategori: 'darbe-ve-kirilma', durum: 'indirildi', oyunlar: [],
      kaynak: { site: 'Zapsplat', kimlik: '96254', baglanti: 'https://www.zapsplat.com' }, lisans: 'Zapsplat standart lisans', atif: { gerekli: true, eklendi: false }, sure: 0.6 },
    { id: 'pop', ad: 'Hurma: bonus pop', dosya: 'agiz-ve-pop/pop.wav', kategori: 'agiz-ve-pop', durum: 'onaylı', oyunlar: [{ oyun: 'Helal ve Temiz', yer: 'hurma' }],
      kaynak: { site: 'Freesound', kimlik: '258269' }, lisans: 'CC0', atif: { gerekli: false }, sure: 1.34 },
  ] }));
}
const service = await createService({ repo, uiDir: path.join(root, 'dist'), stateDir: path.join(base, 'state'), mcpOptions: { home, env: { CODEX_HOME: path.join(home, '.codex') } } });

let browser;
try {
  browser = await chromium.launch({ headless: true, channel: process.env.ATOLYE_TEST_BROWSER || 'msedge', args: ['--autoplay-policy=no-user-gesture-required'] });
  const tab = await browser.newPage({ viewport: { width: 1500, height: 1000 } });
  await tab.goto(service.urls.workspace);
  // The left menu leads to the screen.
  await tab.locator('.work-sidebar a', { hasText: 'Oyun Sesleri' }).click();
  await tab.locator('.snd-screen h1', { hasText: 'Oyun Sesleri' }).waitFor();
  if (real) {
    await tab.locator('.snd-row').first().waitFor();
    if (shots) { await mkdir(shots, { recursive: true }); await tab.screenshot({ path: path.join(shots, 'oyun-sesleri.png'), fullPage: true }); }
    console.log(`Game sounds UI (real library): ${await tab.locator('.snd-row').count()} sounds shown`);
  } else {
    const row = name => tab.locator('.snd-row', { hasText: name });
    await row('Cam şişe kırılması').waitFor();
    assert.deepEqual(await tab.locator('.snd-group h2 a').allInnerTexts(), ['Darbe ve kırılma', 'Ağız ve pop'], 'categories in the order of the list');
    assert.match(await row('Cam şişe kırılması').innerText(), /Atıf gerekli, eklenmedi/);
    assert.match(await row('Cam şişe kırılması').innerText(), /Oyunda kullanılmıyor/);
    assert.match(await row('Hurma: bonus pop').innerText(), /Onaylı[\s\S]*Helal ve Temiz · hurma/);
    assert.match(await tab.locator('.snd-summary').innerText(), /1 atıf eksik/);
    // Filters: state, game and search.
    await tab.locator('.snd-filters .pt-seg button', { hasText: 'Onaylı' }).click();
    assert.equal(await tab.locator('.snd-row').count(), 1);
    await tab.locator('.snd-filters .pt-seg button', { hasText: 'Tümü' }).click();
    await tab.locator('.snd-select').selectOption('Helal ve Temiz');
    assert.equal(await tab.locator('.snd-row').count(), 1);
    await tab.locator('.snd-select').selectOption('');
    await tab.locator('.snd-search input').fill('zapsplat');
    assert.equal(await tab.locator('.snd-row').count(), 1);
    await tab.locator('.snd-search input').fill('');
    // ▶ plays the file inside the window.
    await row('Hurma: bonus pop').locator('.snd-play').click();
    await row('Hurma: bonus pop').locator('.snd-play[aria-pressed="true"]').waitFor();
    await row('Hurma: bonus pop').locator('.snd-play[aria-pressed="false"]').waitFor({ timeout: 5000 });
    // atolye://oyun-sesleri?kategori= opens one category.
    await tab.evaluate(() => { location.hash = '#/oyun-sesleri?kategori=agiz-ve-pop' });
    await tab.locator('.snd-cats a[aria-current="page"]', { hasText: 'Ağız ve pop' }).waitFor();
    assert.equal(await tab.locator('.snd-row').count(), 1);
    // A record added on disk shows without a reload.
    await writeFile(path.join(library, 'agiz-ve-pop', 'yeni.wav'), silentWav());
    const index = JSON.parse(await readFile(path.join(library, 'sesler.json'), 'utf8'));
    index.sesler.push({ id: 'yeni', ad: 'Zemzem: yeni pop', dosya: 'agiz-ve-pop/yeni.wav', kategori: 'agiz-ve-pop', durum: 'reddedildi' });
    await writeFile(path.join(library, 'sesler.json'), JSON.stringify(index));
    await row('Zemzem: yeni pop').waitFor({ timeout: 8000 });
    assert.match(await row('Zemzem: yeni pop').innerText(), /Reddedildi/);
    if (shots) { await mkdir(shots, { recursive: true }); await tab.screenshot({ path: path.join(shots, 'oyun-sesleri-test.png') }); }
    console.log('Game sounds UI: ok');
  }
} finally {
  await browser?.close();
  await service.close();
}
