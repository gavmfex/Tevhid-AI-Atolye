import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Bitenler, linkRoute, parseBitenler } from '../bitenler.mjs';

const FILE = `# Bitenler

Biten her iş: tarih saat · iş · sonuç · bağlantı/yol. En yenisi üstte.

- 2026-11-10 12:25 · Kadın kıyafetleri kaydı · üç kıyafet referans kart olarak · atolye://plan-agi/ornek-oyun/tk-karakterler

- 2026-11-10 12:20 · Şablon kontrolü · beceri sayısı sabiti kaldırıldı (a30ac4c); orada çalışmaz
- 2026-11-10 11:10 · Tasarım denetimi becerisi · yalnız denetim · modu kuruldu · .agents\\skills\\impeccable-denetim
- 2026-11-10 10:50 · Eski kalıntı temizliği · ~18 GB açıldı, yedek Desktop\\OyunDenemeleri\\_Yedek
- 2026-11-10 10:30 · Minik planı taşındı · atolye://plan-agi/minik
- 2026-11-09 9:05 · Maket · iki yerleşim · workspace/maketler/atolye/kutu.html
- 2026-11-09 08:00 · Görsel · kıyafet · inbox/k.png
- 2026-11-09 07:00 · Kayıp · yok · inbox/yok.png
not a line
`;

test('the lines of bitenler.md: fields, an optional link, the order kept', () => {
  const entries = parseBitenler(FILE);
  assert.equal(entries.length, 8);
  assert.deepEqual(entries.map(entry => entry.time), ['12:25', '12:20', '11:10', '10:50', '10:30', '09:05', '08:00', '07:00']);
  assert.deepEqual(entries[0], { id: entries[0].id, date: '2026-11-10', time: '12:25', title: 'Kadın kıyafetleri kaydı', result: 'üç kıyafet referans kart olarak', target: 'atolye://plan-agi/ornek-oyun/tk-karakterler' });
  assert.equal(entries[1].target, '', 'no link: all of it is the result');
  assert.equal(entries[2].result, 'yalnız denetim · modu kuruldu', 'a · inside the result stays');
  assert.equal(entries[2].target, '.agents\\skills\\impeccable-denetim');
  assert.equal(entries[3].target, '', 'a sentence with a path in it is the result');
  assert.equal(entries[4].result, '');
  assert.equal(entries[4].target, 'atolye://plan-agi/minik');
  assert.equal(new Set(entries.map(entry => entry.id)).size, 8);
  assert.equal(parseBitenler(FILE)[0].id, entries[0].id, 'the id stays the same');
  assert.equal(linkRoute('atolye://plan-agi/minik'), '#/plan-agi/minik');
});

test('targets, pictures, read state only on open, and the file watched', async () => {
  const base = await mkdtemp(path.join(os.tmpdir(), 'bitenler-'));
  try {
    const repo = path.join(base, 'repo'), state = path.join(base, 'state');
    for (const dir of ['beyin', 'state', '.agents/skills/impeccable-denetim', 'workspace/maketler/atolye/kutu-gorseller', 'inbox']) await mkdir(path.join(repo, dir), { recursive: true });
    await mkdir(state, { recursive: true });
    await writeFile(path.join(repo, 'workspace/maketler/atolye/kutu.html'), '<html></html>');
    await writeFile(path.join(repo, 'workspace/maketler/atolye/kutu-gorseller/kutu.png'), 'png');
    await writeFile(path.join(repo, 'inbox/k.png'), 'png');
    await writeFile(path.join(repo, 'beyin/bitenler.md'), FILE);
    const now = () => new Date(2026, 10, 10, 13, 0);
    const bitenler = await new Bitenler({ repo, stateDir: state, viewUrl: file => `view:${path.relative(repo, file).replaceAll('\\', '/')}`, now }).init();
    const list = await bitenler.list();
    const by = time => list.entries.find(entry => entry.time === time);
    assert.equal(by('12:25').kind, 'plan');
    assert.equal(by('12:25').route, '#/plan-agi/ornek-oyun/tk-karakterler');
    assert.equal(by('11:10').kind, 'folder');
    assert.equal(by('09:05').kind, 'mockup');
    assert.equal(by('09:05').thumb, 'view:workspace/maketler/atolye/kutu-gorseller/kutu.png');
    assert.equal(by('08:00').kind, 'image');
    assert.equal(by('08:00').thumb, 'view:inbox/k.png');
    assert.equal(by('07:00').missing, true);
    assert.equal(by('12:20').kind, 'none');
    // The first time only today's lines are new; seeing them changes nothing.
    assert.equal(list.unread, 5);
    assert.equal(by('09:05').read, true);
    assert.equal((await bitenler.list()).unread, 5);
    const target = await bitenler.opened(by('12:25').id);
    assert.equal(target.route, '#/plan-agi/ornek-oyun/tk-karakterler');
    assert.equal((await bitenler.list()).unread, 4);
    // Kept in the service state, not in the file; a new start reads it again.
    const again = await new Bitenler({ repo, stateDir: state, now }).init();
    assert.equal((await again.list()).unread, 4);
    await again.markRead('all');
    assert.equal((await again.list()).unread, 0);
    // A line Beyin adds comes as a change, new.
    bitenler.start();
    const changed = new Promise(resolve => bitenler.once('changed', resolve));
    await writeFile(path.join(repo, 'beyin/bitenler.md'), FILE.replace('\n- 2026-11-10 12:25', '\n- 2026-11-10 12:50 · Yeni iş · bitti\n- 2026-11-10 12:25'));
    await changed;
    const fresh = await again.list();
    assert.equal(fresh.entries[0].title, 'Yeni iş');
    assert.equal(fresh.unread, 1);
    bitenler.close();
  } finally { await rm(base, { recursive: true, force: true }); }
});

test('a second line of the same minute and title written on top does not take the first line\'s id', () => {
  const first = parseBitenler('- 2026-11-25 10:00 · Kapı modeli · ilk teslim');
  const both = parseBitenler('- 2026-11-25 10:00 · Kapı modeli · ikinci teslim\n- 2026-11-25 10:00 · Kapı modeli · ilk teslim');
  assert.equal(both[1].id, first[0].id, 'The line already there keeps its id and so its read state.');
  assert.notEqual(both[0].id, first[0].id);
});
