import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile, readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Training, fit, mp4Seconds, pair, parseCurriculum, parseLesson } from '../egitim.mjs';

const SOURCE = `Atölye kartı: atolye://egitim/0

# Eğitim notları ve okuma listesi

## Okunacaklar
- 2026-11-27 · Bir kitap. Görsel: x.png

## Level design (2026-12-01 eklendi)
- Deneme Bir, Environment Design as Spatial Framing: https://www.youtube.com/watch?v=fixture0001 (izlendi 2026-12-01)
- Four Steps for Level Design (Sample Toolkit (Deneme İki), 2015): https://www.youtube.com/watch?v=fixture0002 · Dört adım. ~5 dk
- Sample Design Workshop: Designing Orbit (Deneme Üç, 2017): https://www.youtube.com/watch?v=fixture0003 · 2B platform.
- An Approach to Holistic Map Design (Deneme Dört, 2017): https://www.youtube.com/watch?v=fixture0004 · Örnek dünya.
- Sample Design Workshop: Architecture in Map Design (Claire Hosking, 2016): https://www.youtube.com/watch?v=fixture0005 · Mimari.
- An Architectural Approach to Map Design: Creating an Art Theory for Sample Worlds (Deneme Beş, 2018): https://www.youtube.com/watch?v=fixture0006 · Kuram.

## Oyun hissi ve ses (2026-12-04 eklendi)
- All Style, All Substance: The Audio Journey of Sunset Overdrive (Kristen Quebe & Bryan Higa, GDC 2015): https://www.youtube.com/watch?v=fixture0010 · Ses.

## Sonraya (daha özel konular)
- Breaking Conventions in Maps (Örnek Etkinlik): https://www.youtube.com/watch?v=fixture0009 · Açık dünya.
`;

/** A minimal MP4: ftyp, then moov with an mvhd of the given length. */
function mp4(seconds) {
  const box = (type, body) => { const head = Buffer.alloc(8); head.writeUInt32BE(8 + body.length); head.write(type, 4, 'latin1'); return Buffer.concat([head, body]); };
  const mvhd = Buffer.alloc(100); mvhd.writeUInt32BE(1000, 12); mvhd.writeUInt32BE(seconds * 1000, 16);
  return Buffer.concat([box('ftyp', Buffer.from('isom0000')), box('free', Buffer.alloc(seconds % 997)), box('moov', box('mvhd', mvhd))]);
}

async function setup() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'egitim-'));
  const repo = path.join(root, 'repo'), videoDir = path.join(root, 'egitim'), dubDir = path.join(root, 'ciktilar'), stateDir = path.join(root, 'state');
  await Promise.all([mkdir(path.join(repo, 'beyin'), { recursive: true }), mkdir(videoDir), mkdir(dubDir), mkdir(stateDir)]);
  await writeFile(path.join(repo, 'beyin', 'egitim.md'), SOURCE);
  await writeFile(path.join(videoDir, "Four Steps for Level Design - Sample Toolkit (1080p, h264).mp4"), mp4(309));
  await writeFile(path.join(videoDir, 'Sample Design Workshop： Designing Orbit - Sample Video Festival (720p, h264).mp4'), mp4(1893));
  await writeFile(path.join(videoDir, 'An Approach to Holistic Map Design - Sample Video Festival (720p, h264).mp4'), mp4(2978));
  await writeFile(path.join(videoDir, 'Sample Design Workshop： Architecture in Map Design - Sample Video Festival (720p, h264).mp4'), mp4(1327));
  await writeFile(path.join(videoDir, 'An Architectural Approach to Map Design： Creating an Art Theory for Sample Worlds (and So Can You!) - Sample Video Festival (1080p, h264).mp4'), mp4(1742));
  await writeFile(path.join(dubDir, 'orbit_turkce.mp4'), mp4(1893));
  await writeFile(path.join(dubDir, 'orbit_metinler.json'), '{}');
  await writeFile(path.join(dubDir, "Four Steps for Level Design - Sample Toolkit (1080p, h264)_turkce.mp4"), mp4(60));
  await new Promise(resolve => setTimeout(resolve, 20));
  await writeFile(path.join(dubDir, "Four Steps for Level Design - Sample Toolkit (1080p, h264)_f7f20d_turkce.mp4"), mp4(309));
  return { repo, videoDir, dubDir, stateDir };
}

/** The dubbing interface: asks for a login first, then answers with the given jobs and records posted jobs. */
function dubbing(jobs, { down = false } = {}) {
  const posted = [], cancelled = [];
  const control = { down };
  let cookie = '';
  const fetchImpl = async (url, init = {}) => {
    if (control.down) throw new TypeError('fetch failed');
    const route = new URL(url).pathname;
    if (route === '/api/login') {
      const body = JSON.parse(init.body);
      if (body.password !== 'gizli') return new Response('{}', { status: 401 });
      return new Response('{"username":"admin"}', { status: 200, headers: { 'set-cookie': 'oturum=abc; HttpOnly; Path=/' } });
    }
    if (init.headers?.Cookie !== 'oturum=abc') return new Response('{"detail":"Oturum açman gerekiyor"}', { status: 401 });
    cookie = init.headers.Cookie;
    if (route === '/api/isler' && (init.method || 'GET') === 'GET') return Response.json({ motor: 'hazir', isler: jobs, yerel: [] });
    const stop = /^\/api\/isler\/([^/]+)\/iptal$/.exec(route);
    if (stop && init.method === 'POST') {
      const job = jobs.find(item => item.id === stop[1]);
      if (!job) return Response.json({ detail: 'İş bulunamadı' }, { status: 404 });
      cancelled.push(job.id); job.durum = 'iptal';
      return Response.json({ ok: true });
    }
    if (route === '/api/isler' && init.method === 'POST') { posted.push({ yol: init.body.get('yol'), ayarlar: JSON.parse(init.body.get('ayarlar')) }); return Response.json({ id: 'yeni123456' }); }
    return new Response('{}', { status: 404 });
  };
  return { fetchImpl, posted, cancelled, control, cookie: () => cookie };
}

test('lesson lines: speaker before a comma, author in brackets, watched date and note', () => {
  const bellard = parseLesson('- Deneme Bir, Environment Design as Spatial Framing: https://www.youtube.com/watch?v=fixture0001 (izlendi 2026-12-01)');
  assert.deepEqual([bellard.id, bellard.title, bellard.by, bellard.watched, bellard.note], ['fixture0001', 'Environment Design as Spatial Framing', 'Deneme Bir', '2026-12-01', '']);
  const mario = parseLesson("- Four Steps for Level Design (Sample Toolkit (Deneme İki), 2015): https://www.youtube.com/watch?v=fixture0002 · Dört adım. ~5 dk");
  assert.equal(mario.title, "Four Steps for Level Design");
  assert.equal(mario.by, "Sample Toolkit (Deneme İki), 2015");
  assert.equal(mario.note, 'Dört adım.');
  assert.equal(mario.watched, false);
  assert.equal(parseLesson('- All Style, All Substance: The Audio Journey (Kristen Quebe, GDC 2015): https://youtu.be/fixture0010 · Ses.').title, 'All Style, All Substance: The Audio Journey', 'a comma inside a bracketed-author title stays');
  assert.equal(parseLesson('- 2026-11-27 · Bir kitap. Görsel: x.png'), null);
});

test('fields: only sections with video links, in order; "Sonraya" is a later line', () => {
  const areas = parseCurriculum(SOURCE);
  assert.deepEqual(areas.map(area => [area.id, area.title, area.lessons.length, area.later]), [['level-design', 'Level design', 6, false], ['oyun-hissi-ve-ses', 'Oyun hissi ve ses', 1, false], ['sonraya', 'Sonraya', 1, true]]);
});

test('file names find their lessons, the close "Architecture" pair included', () => {
  const lessons = parseCurriculum(SOURCE)[0].lessons;
  const result = pair(lessons, ['Sample Design Workshop： Architecture in Map Design - Sample Video Festival (720p, h264).mp4', 'An Architectural Approach to Map Design： Creating an Art Theory for Sample Worlds (and So Can You!) - Sample Video Festival (1080p, h264).mp4', 'orbit', 'holistic-map-design']);
  assert.match(result.get('fixture0005'), /^Sample Design Workshop/);
  assert.match(result.get('fixture0006'), /^An Architectural/);
  assert.equal(result.get('fixture0003'), 'orbit');
  assert.equal(result.get('fixture0004'), 'holistic-map-design');
  assert.equal(fit(lessons[1], 'level-design'), 0, 'a name every title shares is no match');
});

test('mp4 length is read from the mvhd box', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'egitim-mp4-'));
  await writeFile(path.join(dir, 'a.mp4'), mp4(1327));
  await writeFile(path.join(dir, 'b.mp4'), 'not a video');
  assert.equal(await mp4Seconds(path.join(dir, 'a.mp4')), 1327);
  assert.equal(await mp4Seconds(path.join(dir, 'b.mp4')), 0);
});

test('state with the dubbing interface: ready, dubbing with its stage, failed, downloaded and to download', async () => {
  const folders = await setup();
  await writeFile(path.join(folders.stateDir, 'egitim-dublaj.json'), JSON.stringify({ url: 'http://dublaj.test', password: 'gizli' }));
  const holisticSize = (await readFile(path.join(folders.videoDir, 'An Approach to Holistic Map Design - Sample Video Festival (720p, h264).mp4'))).length;
  const remote = dubbing([
    { id: '2a12aabd78', ad: 'holistic-map-design.mp4', durum: 'calisiyor', asama: 'Seslendirme (323/431)', asama_no: 4, ilerleme: 0.678, girdi_boyut: holisticSize, video_sn: 2977.96, olusturma: '2026-12-05T21:51:38' },
    { id: '39ef4f9050', ad: 'architecture-in-map-design.mp4', durum: 'hata', asama: 'Çeviri', asama_no: 3, ilerleme: 0.43, hata: 'dublaj.py hata koduyla bitti (1)', olusturma: '2026-12-04T23:27:48' },
    { id: '573bcb992e', ad: 'orbit.mp4', durum: 'bitti', asama: 'Teslim edildi', asama_no: 7, ilerleme: 1, video_sn: 1893.36, olusturma: '2026-12-04T22:56:53' },
  ]);
  const training = new Training({ ...folders, files: { url: file => `/view/x/${path.basename(file)}` }, fetchImpl: remote.fetchImpl });
  const state = await training.state();
  assert.equal(state.dub.online, true);
  assert.equal(remote.cookie(), 'oturum=abc', 'logged in once with the saved password');
  const [level, feel, later] = state.areas;
  const by = Object.fromEntries(level.lessons.map(lesson => [lesson.id, lesson]));
  assert.equal(by.fixture0001.status, 'watched');
  assert.equal(by.fixture0002.status, 'ready');
  assert.equal(by.fixture0002.dub.name, "Four Steps for Level Design - Sample Toolkit (1080p, h264)_f7f20d_turkce.mp4", 'the newest dub wins');
  assert.equal(by.fixture0002.seconds, 309, 'length from the file when no job has it');
  assert.equal(by['fixture0003'].status, 'ready');
  assert.equal(by['fixture0003'].dub.url, '/view/x/orbit_turkce.mp4');
  assert.equal(by.fixture0004.status, 'dubbing');
  assert.deepEqual(by.fixture0004.stage, { index: 4, name: 'Seslendirme (323/431)', progress: 68, job: '2a12aabd78' });
  assert.equal(by.fixture0004.seconds, 2978);
  assert.equal(by.fixture0005.status, 'failed');
  assert.match(by.fixture0005.stage.error, /hata koduyla/);
  assert.equal(by.fixture0006.status, 'downloaded');
  assert.equal(by.fixture0006.seconds, 1742);
  assert.equal(feel.lessons[0].status, 'download');
  assert.equal(later.later, true);
});

test('dubbing interface closed: the folders still show what is downloaded and ready, sending is refused', async () => {
  const folders = await setup();
  await writeFile(path.join(folders.stateDir, 'egitim-dublaj.json'), JSON.stringify({ url: 'http://dublaj.test' }));
  const training = new Training({ ...folders, fetchImpl: dubbing([], { down: true }).fetchImpl });
  const state = await training.state();
  assert.equal(state.dub.online, false);
  assert.match(state.dub.error, /ulaşılamadı/);
  const level = state.areas[0].lessons;
  assert.deepEqual(level.map(lesson => lesson.status), ['watched', 'ready', 'ready', 'downloaded', 'downloaded', 'downloaded']);
  await assert.rejects(training.send('fixture0006', true), /ulaşılamadı/);
});

test('sending needs the confirm, a downloaded video and posts its path with the usual settings', async () => {
  const folders = await setup();
  await writeFile(path.join(folders.stateDir, 'egitim-dublaj.json'), JSON.stringify({ url: 'http://dublaj.test', password: 'gizli' }));
  const remote = dubbing([]);
  const training = new Training({ ...folders, fetchImpl: remote.fetchImpl });
  await assert.rejects(training.send('fixture0006'), /onay/);
  await assert.rejects(training.send('fixture0010', true), /henüz inmedi/);
  await assert.rejects(training.send('nope', true), /listede yok/);
  assert.equal(remote.posted.length, 0, 'nothing went out without a confirm');
  const result = await training.send('fixture0006', true);
  assert.equal(result.job, 'yeni123456');
  assert.equal(remote.posted.length, 1);
  assert.match(remote.posted[0].yol, /An Architectural Approach to Map Design/);
  assert.deepEqual(remote.posted[0].ayarlar, { model: 'sonnet', arka_plan: 'koru', hiz_siniri: 1.25, kesit_sn: 0 });
});

test('"İzledim" is kept in the state folder and can be undone; egitim.md is not written', async () => {
  const folders = await setup();
  const training = new Training({ ...folders, fetchImpl: dubbing([], { down: true }).fetchImpl });
  let state = await training.mark('fixture0003', true);
  let orbit = state.areas[0].lessons.find(lesson => lesson.id === 'fixture0003');
  assert.equal(orbit.status, 'watched');
  assert.equal(orbit.marked, true);
  state = await training.mark('fixture0003', false);
  orbit = state.areas[0].lessons.find(lesson => lesson.id === 'fixture0003');
  assert.equal(orbit.status, 'ready');
  assert.equal(await readFile(path.join(folders.repo, 'beyin', 'egitim.md'), 'utf8'), SOURCE);
});

test('positions survive reopening, preserve old marks and reject out-of-order saves', async () => {
  const folders = await setup();
  const original = { watched: { 'fixture0003': '2026-12-06' }, lengths: { 'fixture0003': 1893 } };
  const memory = path.join(folders.stateDir, 'egitim.json');
  await writeFile(memory, JSON.stringify(original));
  const options = { ...folders, fetchImpl: dubbing([], { down: true }).fetchImpl };
  const training = new Training(options);
  const lesson = (state, id) => state.areas.flatMap(area => area.lessons).find(item => item.id === id);
  assert.equal(lesson(await training.state(), 'fixture0003').position, 0);
  await Promise.all([
    training.savePosition('fixture0002', 74, 101),
    training.savePosition('fixture0002', 64, 100),
    training.savePosition('fixture0003', 25, 101),
    training.mark('fixture0004', true),
  ]);
  const reopened = new Training(options);
  const state = await reopened.state();
  assert.equal(lesson(state, 'fixture0002').position, 74);
  assert.equal(lesson(state, 'fixture0002').status, 'ready');
  assert.equal(lesson(state, 'fixture0003').watched, '2026-12-06');
  assert.equal(lesson(state, 'fixture0003').position, 0);
  assert.equal(lesson(state, 'fixture0001').watched, '2026-12-01');
  assert.equal(lesson(state, 'fixture0004').marked, true);
  assert.equal(JSON.parse(await readFile(memory, 'utf8')).lengths['fixture0003'], 1893);
  await reopened.savePosition('fixture0002', 0, 102);
  await reopened.savePosition('fixture0002', 70, 101);
  assert.equal(lesson(await reopened.state(), 'fixture0002').position, 0);
  await assert.rejects(reopened.savePosition('fixture0002', -1, 103), { status: 400 });
});

test('cancelling a queued or running dub needs the confirm, calls the job iptal and the video can be sent again', async () => {
  const folders = await setup();
  await writeFile(path.join(folders.stateDir, 'egitim-dublaj.json'), JSON.stringify({ url: 'http://dublaj.test', password: 'gizli' }));
  const remote = dubbing([
    { id: '2a12aabd78', ad: 'holistic-map-design.mp4', durum: 'sirada', asama: 'Hazırlık', asama_no: 0, ilerleme: 0, olusturma: '2026-12-05T21:51:38' },
    // A newer job whose name is close to the Holistic title: it belongs to the Architectural lesson only.
    { id: 'b7c1d2e3f4', ad: 'An Architectural Approach to Map Design： Creating an Art Theory for Sample Worlds (and So Can You!) - Sample Video Festival (1080p, h264).mp4', durum: 'calisiyor', asama: 'Çeviri', asama_no: 3, ilerleme: 0.4, olusturma: '2026-12-06T10:00:00' },
  ]);
  const training = new Training({ ...folders, fetchImpl: remote.fetchImpl });
  await assert.rejects(training.cancel('fixture0004'), /onay/);
  await assert.rejects(training.cancel('nope', true), /listede yok/);
  await assert.rejects(training.cancel('fixture0002', true), /sırada ya da çalışan/);
  assert.deepEqual(remote.cancelled, [], 'nothing cancelled without a confirm or a live job');
  const before = (await training.state()).areas[0].lessons;
  assert.equal(before.find(lesson => lesson.id === 'fixture0004').stage.job, '2a12aabd78', 'the close-named newer job is not the Holistic job');
  assert.equal(before.find(lesson => lesson.id === 'fixture0006').stage.job, 'b7c1d2e3f4');
  const result = await training.cancel('fixture0004', true);
  assert.equal(result.job, '2a12aabd78');
  assert.deepEqual(remote.cancelled, ['2a12aabd78']);
  const holistic = result.state.areas[0].lessons.find(lesson => lesson.id === 'fixture0004');
  assert.equal(holistic.status, 'downloaded', 'a cancelled video can go to dubbing again');
  assert.equal(holistic.cancelled, true);
  await assert.rejects(training.cancel('fixture0004', true), /sırada ya da çalışan/, 'a cancelled job is not cancelled twice');
  const again = await training.send('fixture0004', true);
  assert.equal(again.job, 'yeni123456');
});

test('cancelling while the dubbing interface is closed is refused with a message', async () => {
  const folders = await setup();
  await writeFile(path.join(folders.stateDir, 'egitim-dublaj.json'), JSON.stringify({ url: 'http://dublaj.test', password: 'gizli' }));
  const remote = dubbing([{ id: '2a12aabd78', ad: 'holistic-map-design.mp4', durum: 'calisiyor', asama: 'Çeviri', asama_no: 3, ilerleme: 0.2, olusturma: '2026-12-05T21:51:38' }]);
  const training = new Training({ ...folders, fetchImpl: remote.fetchImpl });
  assert.equal((await training.state()).areas[0].lessons.find(lesson => lesson.id === 'fixture0004').status, 'dubbing');
  remote.control.down = true;
  await assert.rejects(training.cancel('fixture0004', true), error => error.status === 503 && /ulaşılamadı/.test(error.message));
  assert.deepEqual(remote.cancelled, []);
});
