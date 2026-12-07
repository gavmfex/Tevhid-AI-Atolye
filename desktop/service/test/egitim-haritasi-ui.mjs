// Eğitim haritası in a real browser (2026-12-05): the Home "Eğitim" link opens the curriculum map: one line per field of
// beyin/egitim.md, a station per lesson coloured by its state; the first Turkish-ready lesson is chosen and plays with
// one click; "Dublaja gönder" asks first and only the confirm sends; with the dubbing interface closed the screen still
// shows the folders and the send button waits. A queued or running dub has "İptal et" (2026-12-06): it asks first, cancels
// the job and the video can be sent again; with the dubbing interface gone it shows an error and the screen stays.
// Run after a UI build (npm run build).
// ATOLYE_SHOTS=<folder> saves egitim-haritasi.png, -onay.png, -iptal.png, -iptal-onay.png and -kapali.png.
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
const base = await mkdtemp(path.join(root, '.cache', 'egitim-ui-'));

function mp4(seconds) {
  const box = (type, body) => { const head = Buffer.alloc(8); head.writeUInt32BE(8 + body.length); head.write(type, 4, 'latin1'); return Buffer.concat([head, body]); };
  const mvhd = Buffer.alloc(100); mvhd.writeUInt32BE(1000, 12); mvhd.writeUInt32BE(seconds * 1000, 16);
  return Buffer.concat([box('ftyp', Buffer.from('isom0000')), box('free', Buffer.alloc(seconds % 997)), box('moov', box('mvhd', mvhd))]);
}

// A real seekable media timeline without a codec download or a large fixture.
function silence(seconds) {
  const rate = 8000, samples = rate * seconds;
  const wav = Buffer.alloc(44 + samples * 2);
  wav.write('RIFF', 0); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(rate, 24); wav.writeUInt32LE(rate * 2, 28); wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(samples * 2, 40);
  return wav;
}
const SOURCE = `# Eğitim notları

## Level design (2026-12-01 eklendi)
- Deneme Bir, Environment Design as Spatial Framing: https://www.youtube.com/watch?v=fixture0001 (izlendi 2026-12-01)
- Four Steps for Level Design (Sample Toolkit (Deneme İki), 2015): https://www.youtube.com/watch?v=fixture0002 · Giriş, gelişme, sürpriz, sonuç.
- Sample Design Workshop: Designing Orbit (Deneme Üç, 2017): https://www.youtube.com/watch?v=fixture0003 · 2B platform bölümü.
- An Approach to Holistic Map Design (Deneme Dört, 2017): https://www.youtube.com/watch?v=fixture0004 · Örnek dünya.
- An Architectural Approach to Map Design: Creating an Art Theory for Sample Worlds (Deneme Beş, 2018): https://www.youtube.com/watch?v=fixture0006 · Mimari kuram.

## Oyun hissi ve ses (2026-12-04 eklendi)
- Secrets of Game Feedback (Sample Toolkit (Deneme İki), 2015): https://www.youtube.com/watch?v=fixture0007 · Görünmez etkenler.
- Feedback in Motion (Deneme Altı, 2012): https://www.youtube.com/watch?v=fixture0008 · Örnek oyun.

## Sonraya (daha özel konular)
- Breaking Conventions in Maps (Örnek Etkinlik): https://www.youtube.com/watch?v=fixture0009 · Açık dünya.
`;

async function folder(name, dubbingDown) {
  const repo = path.join(base, name), videoDir = path.join(repo, '_egitim'), dubDir = path.join(repo, '_ciktilar');
  const stateDir = path.join(repo, '.state');
  await mkdir(path.join(repo, 'beyin'), { recursive: true });
  await mkdir(path.join(repo, 'workspace'), { recursive: true });
  await mkdir(videoDir); await mkdir(dubDir);
  await writeFile(path.join(repo, 'beyin', 'egitim.md'), SOURCE);
  await writeFile(path.join(repo, 'workspace/workspace.json'), JSON.stringify({ entities: [
    { id: 'egitim', title: 'Eğitim', description: 'İzlenecek dersler ve okunacak kitaplar', folder: '2026-12-01_egitim', category: 'general', created: '2026-12-01', updated: '2026-12-05', status: 'active', type: 'standalone', steps: [{ title: 'Liste', file: 'egitim-listesi.md' }] },
  ] }));
  await mkdir(path.join(repo, 'workspace', '2026-12-01_egitim'));
  await writeFile(path.join(repo, 'workspace', '2026-12-01_egitim', 'egitim-listesi.md'), '# Eğitim listesi\n');
  await writeFile(path.join(videoDir, "Four Steps for Level Design - Sample Toolkit (1080p, h264).mp4"), mp4(309));
  await writeFile(path.join(videoDir, 'Sample Design Workshop： Designing Orbit - Sample Video Festival (720p, h264).mp4'), mp4(1893));
  await writeFile(path.join(videoDir, 'An Approach to Holistic Map Design - Sample Video Festival (720p, h264).mp4'), mp4(2978));
  await writeFile(path.join(videoDir, 'An Architectural Approach to Map Design： Creating an Art Theory for Sample Worlds (and So Can You!) - Sample Video Festival (1080p, h264).mp4'), mp4(1742));
  await writeFile(path.join(dubDir, 'orbit_turkce.mp4'), mp4(1893));
  await writeFile(path.join(dubDir, "Four Steps for Level Design - Sample Toolkit (1080p, h264)_turkce.mp4"), silence(60));
  await mkdir(stateDir);
  await writeFile(path.join(stateDir, 'egitim-dublaj.json'), JSON.stringify({ url: 'http://dublaj.test' }));
  await writeFile(path.join(stateDir, 'egitim.json'), JSON.stringify({ lengths: { fixture0002: 309 } }));
  const jobs = [{ id: '2a12aabd78', ad: 'holistic-map-design.mp4', durum: 'calisiyor', asama: 'Seslendirme (323/431)', asama_no: 4, ilerleme: 0.68, video_sn: 2978, olusturma: '2026-12-05T21:51:38' }];
  const posted = [], cancelled = [], control = { down: dubbingDown };
  const fetchImpl = async (url, init = {}) => {
    if (control.down) throw new TypeError('fetch failed');
    const route = new URL(url).pathname;
    const stop = /^\/api\/isler\/([^/]+)\/iptal$/.exec(route);
    if (stop && init.method === 'POST') {
      const job = jobs.find(item => item.id === stop[1]);
      if (job) { job.durum = 'iptal'; cancelled.push(job.id); }
      return job ? Response.json({ ok: true }) : Response.json({ detail: 'İş bulunamadı' }, { status: 404 });
    }
    if (route === '/api/isler' && init.method === 'POST') {
      posted.push(init.body.get('yol'));
      jobs.push({ id: 'yeni123456', ad: path.basename(init.body.get('yol')), durum: 'calisiyor', asama: 'Hazırlık', asama_no: 0, ilerleme: 0.01, olusturma: '2026-12-05T23:00:00' });
      return Response.json({ id: 'yeni123456' });
    }
    if (route === '/api/isler') return Response.json({ motor: 'hazir', isler: jobs, yerel: [] });
    return new Response('{}', { status: 404 });
  };
  if (path.join(root, 'dist') !== uiDir) await cp(path.join(root, 'public/assets'), path.join(uiDir, 'assets'), { recursive: true });
  const service = await createService({ repo, uiDir, stateDir, trainingOptions: { videoDir, dubDir, fetchImpl }, guiBinary: () => ({ file: process.execPath, args: [path.join(here, 'fake-claude.mjs')] }) });
  const call = (route, data) => fetch(`${service.origin}/api${route}`, { method: 'POST', headers: { Authorization: `Bearer ${service.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
  await call('/readiness/seen', {});
  await call('/settings', { appearance: 'mercan', colorScheme: 'dark' });
  return { service, posted, cancelled, control };
}

let browser;
const services = [];
try {
  const online = await folder('acik', false); services.push(online.service);
  const closed = await folder('kapali', true); services.push(closed.service);
  browser = await chromium.launch({ headless: true, channel: process.env.ATOLYE_TEST_BROWSER || 'msedge' });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  const errors = []; page.on('pageerror', error => errors.push(error.message));

  // Home: the big "Eğitim" link opens the map, not the card.
  await page.goto(`${online.service.urls.workspace}#/`);
  const link = page.locator('.hs-training');
  await link.waitFor();
  assert.equal(await link.getAttribute('href'), '#/egitim-haritasi');
  await link.click();
  await page.locator('.eh-root').waitFor();
  await page.locator('.eh-line').first().waitFor();

  // One line per field, Sonraya last and drawn as a later line; a station per lesson in order.
  const lines = page.locator('.eh-line');
  assert.equal(await lines.count(), 3);
  assert.deepEqual(await page.locator('.eh-line h2').allInnerTexts(), ['Level design', 'Oyun hissi ve ses', 'Sonraya']);
  assert.match(await lines.nth(2).getAttribute('class'), /later/);
  const level = lines.nth(0).locator('.eh-station');
  assert.equal(await level.count(), 5);
  assert.deepEqual(await level.evaluateAll(items => items.map(item => item.className.replace('eh-station ', ''))), ['s-watched', 's-ready', 's-ready', 's-dubbing', 's-downloaded']);
  assert.equal(await lines.nth(1).locator('.eh-station.s-download').count(), 2);
  assert.match(await lines.nth(0).locator('.eh-progress').innerText(), /%20[\s\S]*1\/5 izlendi · 2 hazır · 1 dublajda/);
  assert.equal(await page.locator('.eh-notice').count(), 0, 'no notice while the dubbing interface answers');
  assert.match(await page.locator('.eh-link').innerText(), /Okuma listesi/);

  // The first Turkish-ready lesson is chosen; one click plays the dub from this computer.
  assert.equal(await level.nth(1).getAttribute('aria-current'), 'true');
  const detail = page.locator('.eh-detail');
  assert.match(await detail.locator('h2').innerText(), /Four Steps for Level Design/);
  assert.match(await detail.innerText(), /Türkçe hazır[\s\S]*5 dk/);
  if (shots) { await page.waitForTimeout(300); await page.screenshot({ path: path.join(shots, 'egitim-haritasi.png') }); }
  await detail.getByRole('button', { name: 'Türkçe izle' }).last().click();
  const player = page.locator('.eh-player');
  await player.waitFor();
  const marioUrl = await player.locator('video').getAttribute('src');
  assert.match(marioUrl, /\/view\/.+_turkce\.mp4$/);
  const status = await page.evaluate(async src => (await fetch(src, { headers: { Range: 'bytes=0-15' } })).status, await player.locator('video').getAttribute('src'));
  assert.equal(status, 206, 'the dub is served with ranges, so the player can seek');
  await page.keyboard.press('Escape');
  await player.waitFor({ state: 'detached' });

  const showVideo = detail.getByRole('button', { name: 'Türkçe izle' }).last();
  const video = player.locator('video');
  const box = player.locator('.eh-player-box');
  const expectSaved = seconds => page.waitForResponse(response => response.url().endsWith('/api/egitim/konum')
    && response.ok() && response.request().postDataJSON().seconds === seconds);
  const seek = seconds => video.evaluate(async (node, time) => {
    node.currentTime = time;
    if (node.seeking) await new Promise(resolve => node.addEventListener('seeked', resolve, { once: true }));
  }, seconds);
  const time = () => video.evaluate(node => node.currentTime);
  const ready = () => page.waitForFunction(() => document.querySelector('.eh-player video')?.readyState >= 1);
  const paused = expected => page.waitForFunction(value => document.querySelector('.eh-player video')?.paused === value, expected);

  await page.clock.install();
  await showVideo.click();
  await ready();
  await paused(false);
  await page.keyboard.press('Space');
  await paused(true);
  await seek(4);
  await page.keyboard.press('ArrowLeft');
  assert.equal(await time(), 0);
  await page.keyboard.press('ArrowRight');
  assert.equal(await time(), 10);

  const markButton = player.getByRole('button', { name: 'İzledim' });
  await markButton.focus();
  await page.keyboard.press('ArrowRight');
  assert.equal(await time(), 10, 'buttons retain keyboard focus');
  await box.evaluate(node => {
    const field = document.createElement('input');
    node.append(field);
    field.focus();
  });
  await page.keyboard.press('Space');
  assert.equal(await player.locator('input').inputValue(), ' ');
  await paused(true);
  await player.locator('input').evaluate(node => node.remove());
  await box.focus();

  await video.evaluate(node => node.requestFullscreen());
  await video.focus();
  await video.evaluate(node => node.pause());
  await seek(10);
  // PCM seeks may land on a nearby decoder timestamp. Check the assigned offset.
  await video.evaluate(node => {
    const clock = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'currentTime');
    Object.defineProperty(node, 'currentTime', {
      configurable: true, get: clock.get,
      set(value) {
        this.dataset.seekDelta = (value - clock.get.call(this)).toFixed(6);
        clock.set.call(this, value);
      },
    });
  });
  await page.keyboard.press('ArrowRight');
  assert.equal(Number(await video.getAttribute('data-seek-delta')), 10);
  await page.keyboard.press('ArrowLeft');
  assert.equal(Number(await video.getAttribute('data-seek-delta')), -10);
  await page.keyboard.press('Space');
  await paused(false);
  await page.keyboard.press('Space');
  await paused(true);
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => document.fullscreenElement === null);
  assert.equal(await player.isVisible(), true);
  await box.focus();

  await seek(55);
  await page.keyboard.press('ArrowRight');
  assert.equal(await time(), 60);
  await seek(22);
  const writes = [];
  page.on('request', request => { if (request.url().endsWith('/api/egitim/konum')) writes.push(request.postDataJSON().seconds); });
  await page.keyboard.press('Space');
  await paused(false);
  await video.evaluate(node => node.dispatchEvent(new Event('timeupdate')));
  assert.deepEqual(writes, []);
  const checkpoint = page.waitForResponse(response => response.url().endsWith('/api/egitim/konum') && response.ok());
  await page.clock.fastForward(10_000);
  await video.evaluate(node => node.dispatchEvent(new Event('timeupdate')));
  await checkpoint;
  await seek(29);
  const pausedSave = expectSaved(29);
  await page.keyboard.press('Space');
  await pausedSave;
  await seek(34);
  const closeSave = expectSaved(34);
  await player.getByRole('button', { name: 'Kapat' }).focus();
  await page.keyboard.press('Space');
  await closeSave;
  await player.waitFor({ state: 'detached' });
  assert.equal(await showVideo.evaluate(node => node === document.activeElement), true);

  await showVideo.click();
  await ready();
  assert.ok(await time() >= 34 && await time() < 35, 'reopening resumes at the saved second');
  await seek(41);
  const beforeReload = await time();
  await page.reload();
  await showVideo.click();
  await ready();
  const afterReload = await time();
  assert.ok(afterReload >= 41 && afterReload < 42, `page exit saves the position before reopening (${beforeReload} -> ${afterReload}, writes: ${writes})`);

  const completed = expectSaved(0);
  await seek(59.9);
  await completed;
  const result = await fetch(online.service.origin + '/api/egitim', { headers: { Authorization: 'Bearer ' + online.service.token } });
  assert.equal((await result.json()).areas[0].lessons[1].position, 0);
  assert.equal(await level.nth(1).getAttribute('class'), 'eh-station s-ready', 'ending does not mark it watched');
  await page.keyboard.press('Escape');
  await showVideo.click();
  await ready();
  assert.ok(await time() < 1, 'a finished video starts over');
  await page.keyboard.press('Escape');

  // Dubbing: the stages with the current one marked.
  await level.nth(3).click();
  assert.match(await detail.locator('.eh-stages .now').innerText(), /Seslendirme \(323\/431\) · %68/);
  assert.equal(await detail.locator('.eh-stages .done').count(), 4);

  // "Dublaja gönder" asks first; "Vazgeç" sends nothing; "Evet, gönder" sends the downloaded file once.
  await level.nth(4).click();
  await detail.getByRole('button', { name: 'Dublaja gönder' }).click();
  const confirm = detail.locator('.eh-confirm');
  await confirm.waitFor();
  assert.match(await confirm.innerText(), /Dublaja gönderilsin mi\?[\s\S]*29 dk video · TA'da yaklaşık 25 dk sürer/);
  if (shots) await page.screenshot({ path: path.join(shots, 'egitim-haritasi-onay.png') });
  await confirm.getByRole('button', { name: 'Vazgeç' }).click();
  assert.equal(online.posted.length, 0, 'nothing sent without the confirm');
  await detail.getByRole('button', { name: 'Dublaja gönder' }).click();
  await detail.getByRole('button', { name: 'Evet, gönder' }).click();
  await page.waitForFunction(() => document.querySelectorAll('.eh-line')[0]?.querySelectorAll('.eh-station')[4]?.classList.contains('s-dubbing'));
  assert.equal(online.posted.length, 1);
  assert.match(online.posted[0], /An Architectural Approach to Map Design/);
  assert.match(await detail.locator('.eh-stages .now').innerText(), /Hazırlık/);

  // "İptal et" on a running dub asks first; "Vazgeç" cancels nothing; "Evet, iptal et" stops the job and the video can be
  // sent again.
  await level.nth(3).click();
  const stopButton = detail.getByRole('button', { name: 'İptal et' });
  await stopButton.waitFor();
  if (shots) { await stopButton.scrollIntoViewIfNeeded(); await page.screenshot({ path: path.join(shots, 'egitim-haritasi-iptal.png') }); }
  await stopButton.click();
  const stopConfirm = detail.locator('.eh-confirm.stop');
  await stopConfirm.waitFor();
  assert.match(await stopConfirm.innerText(), /“An Approach to Holistic Map Design” dublajı iptal edilsin mi\?/);
  if (shots) { await stopConfirm.scrollIntoViewIfNeeded(); await page.screenshot({ path: path.join(shots, 'egitim-haritasi-iptal-onay.png') }); }
  await stopConfirm.getByRole('button', { name: 'Vazgeç' }).click();
  assert.deepEqual(online.cancelled, [], 'nothing cancelled without the confirm');
  await stopButton.click();
  await detail.getByRole('button', { name: 'Evet, iptal et' }).click();
  await page.waitForFunction(() => document.querySelectorAll('.eh-line')[0]?.querySelectorAll('.eh-station')[3]?.classList.contains('s-downloaded'));
  assert.deepEqual(online.cancelled, ['2a12aabd78']);
  assert.match(await detail.innerText(), /Son dublaj iptal edildi/);
  assert.equal(await detail.getByRole('button', { name: 'Dublaja gönder' }).isEnabled(), true);

  // The dubbing interface goes away before the cancel: an error on the card, the map stays as it was.
  await level.nth(4).click();
  online.control.down = true;
  await detail.getByRole('button', { name: 'İptal et' }).click();
  await detail.getByRole('button', { name: 'Evet, iptal et' }).click();
  await detail.locator('.eh-error[role="alert"]').waitFor();
  assert.match(await detail.locator('.eh-error[role="alert"]').innerText(), /İptal edilemedi: .*ulaşılamadı/);
  assert.equal(await lines.count(), 3);
  assert.match(await level.nth(4).getAttribute('class'), /s-dubbing/);
  assert.equal(await detail.getByRole('button', { name: 'İptal et' }).isVisible(), true, 'the button comes back to try again');
  online.control.down = false;

  // "İzledim" in the player marks the lesson; the line's progress follows.
  await level.nth(2).click();
  await detail.getByRole('button', { name: 'Türkçe izle' }).last().click();
  await player.getByRole('button', { name: 'İzledim' }).click();
  await page.waitForFunction(() => document.querySelectorAll('.eh-line')[0]?.querySelectorAll('.eh-station')[2]?.classList.contains('s-watched'));
  assert.match(await lines.nth(0).locator('.eh-progress').innerText(), /2\/5 izlendi/);
  await detail.getByRole('button', { name: 'İzlenmedi say' }).click();
  await page.waitForFunction(() => document.querySelectorAll('.eh-line')[0]?.querySelectorAll('.eh-station')[2]?.classList.contains('s-ready'));

  // A lesson not downloaded yet opens on YouTube.
  await lines.nth(1).locator('.eh-station').first().click();
  assert.equal(await detail.getByRole('link', { name: "YouTube'da aç" }).getAttribute('href'), 'https://www.youtube.com/watch?v=fixture0007');

  // Dubbing interface closed: the folders still show downloads and dubs, a notice says why, sending waits.
  await page.goto(`${closed.service.urls.workspace}#/egitim-haritasi`);
  await page.locator('.eh-line').first().waitFor();
  assert.match(await page.locator('.eh-notice').innerText(), /ulaşılamadı/);
  assert.deepEqual(await page.locator('.eh-line').nth(0).locator('.eh-station').evaluateAll(items => items.map(item => item.className.replace('eh-station ', ''))), ['s-watched', 's-ready', 's-ready', 's-downloaded', 's-downloaded']);
  await page.locator('.eh-line').nth(0).locator('.eh-station').nth(4).click();
  assert.equal(await detail.getByRole('button', { name: 'Dublaja gönder' }).isDisabled(), true);
  if (shots) await page.screenshot({ path: path.join(shots, 'egitim-haritasi-kapali.png') });
  assert.equal(closed.posted.length, 0);

  assert.deepEqual(errors, []);
  console.log('egitim-haritasi-ui ok');
} finally {
  await browser?.close();
  for (const service of services) await service.close();
}
