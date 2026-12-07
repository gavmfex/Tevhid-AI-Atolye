import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { mondayOf, parseReport, splitItem, weekLabel, WorkReports } from '../is-raporu.mjs';

const WEEK = `# İş raporu · 23–29 Kasım 2026

> Her akşam iş kapatılırken o günün bölümüne yazılır.

## 23 Kasım Pazartesi

### Örnek Oyun
- Manav: Varlıklar kaydı güncellendi
- **Mescit**: v9 Unity'de asıl
- Atölye'de proje kartı açıldı

### Atölye
- Soru kartı düzeltmesi: kuruldu

## 27 Kasım Cuma

- Gruba girmemiş satır

### Eğitim
- 2 kitap eğitim listesine eklendi

## 28 Kasım Cumartesi

## Hafta özeti

- Kasaba binaları bitti
Gelecek hafta: animasyon
`;

test('a week of the report: days, their dates, project groups and the summary', () => {
  const report = parseReport(WEEK, '2026-11-23');
  assert.equal(report.title, 'İş raporu · 23–29 Kasım 2026');
  assert.equal(report.note, 'Her akşam iş kapatılırken o günün bölümüne yazılır.');
  assert.deepEqual(report.days.map(day => [day.heading, day.date]), [['23 Kasım Pazartesi', '2026-11-23'], ['27 Kasım Cuma', '2026-11-27'], ['28 Kasım Cumartesi', '2026-11-28']]);
  assert.deepEqual(report.days[0].groups.map(group => [group.name, group.items.length]), [['Örnek Oyun', 3], ['Atölye', 1]]);
  assert.deepEqual(report.days[0].groups[0].items, [
    { lead: 'Manav', text: 'Varlıklar kaydı güncellendi' },
    { lead: 'Mescit', text: "v9 Unity'de asıl" },
    { lead: '', text: "Atölye'de proje kartı açıldı" },
  ]);
  assert.deepEqual(report.days[1].groups.map(group => group.name), ['', 'Eğitim'], 'a line before any ### goes to a group without a name');
  assert.deepEqual(report.days[2].groups, []);
  assert.deepEqual(report.summary, ['Kasaba binaları bitti', 'Gelecek hafta: animasyon']);
});

test('week names, Mondays and lines across months and years', () => {
  assert.equal(weekLabel('2026-11-23'), '23–29 Kasım 2026');
  assert.equal(weekLabel('2026-11-23', false), '23–29 Kasım');
  assert.equal(weekLabel('2026-11-30'), '30 Kasım – 6 Aralık 2026');
  assert.equal(weekLabel('2025-12-29'), '29 Aralık 2025 – 4 Ocak 2026');
  assert.equal(mondayOf(new Date(2026, 10, 27, 15)), '2026-11-23');
  assert.equal(mondayOf(new Date(2026, 10, 29, 23)), '2026-11-23', 'Sunday belongs to the week before');
  assert.equal(mondayOf(new Date(2026, 10, 30, 1)), '2026-11-30');
  assert.equal(parseReport('## 1 Aralık Salı\n- a', '2026-11-30').days[0].date, '2026-12-01');
  assert.equal(parseReport('## 2 Ocak Cuma\n- a', '2025-12-29').days[0].date, '2026-01-02');
  assert.equal(parseReport('## Pazartesi\n- a', '2026-11-23').days[0].date, null);
  assert.deepEqual(splitItem('Saat 10: toplantı'), { lead: 'Saat 10', text: 'toplantı' });
  assert.deepEqual(splitItem('Bir çok uzun cümle '.repeat(8) + ': son'), { lead: '', text: ('Bir çok uzun cümle '.repeat(8) + ': son').trim() });
});

test('the folder: weeks newest first, this week always there, a week read in full and watched', async () => {
  const repo = await mkdtemp(path.join(os.tmpdir(), 'is-raporu-'));
  const reports = new WorkReports({ repo, now: () => new Date(2026, 10, 27, 15, 46) });
  try {
    const empty = await reports.weeks();
    assert.equal(empty.current, '2026-11-23');
    assert.deepEqual(empty.weeks.map(week => [week.id, week.missing]), [['2026-11-23', true]], 'no folder yet: this week, empty');

    const dir = path.join(repo, 'workspace', 'is-raporu');
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, '2026-11-23.md'), WEEK);
    await writeFile(path.join(dir, '2026-11-16.md'), '# İş raporu · 16–22 Kasım 2026\n\n## 16 Kasım Pazartesi\n\n### Atölye\n- Bir iş\n');
    await writeFile(path.join(dir, 'notlar.md'), 'not a week');
    const list = await reports.weeks();
    assert.deepEqual(list.weeks.map(week => [week.id, week.label, week.count, week.current]), [['2026-11-23', '23–29 Kasım', 6, true], ['2026-11-16', '16–22 Kasım', 1, false]]);
    assert.ok(list.weeks[0].updated);

    const week = await reports.week('2026-11-23');
    assert.equal(week.missing, false);
    assert.equal(week.today, '2026-11-27');
    assert.equal(week.text, WEEK);
    assert.equal(week.count, 6);
    assert.equal(week.title, '23–29 Kasım 2026');
    assert.equal(week.heading, 'İş raporu · 23–29 Kasım 2026');
    const none = await reports.week('2026-11-09');
    assert.equal(none.missing, true);
    assert.deepEqual(none.days.map(day => day.date), ['2026-11-09', '2026-11-10', '2026-11-11', '2026-11-12', '2026-11-13', '2026-11-14', '2026-11-15']);
    assert.equal(none.days[0].heading, '9 Kasım Pazartesi');
    await assert.rejects(reports.week('../../x'), /YYYY-AA-GG/);

    reports.start();
    const changed = new Promise(resolve => reports.once('changed', resolve));
    await new Promise(resolve => setTimeout(resolve, 100));
    await writeFile(path.join(dir, '2026-11-23.md'), `${WEEK}\n- yeni`);
    await Promise.race([changed, new Promise((_, reject) => setTimeout(() => reject(new Error('no change event')), 4000))]);
  } finally {
    reports.close();
    await rm(repo, { recursive: true, force: true });
  }
});
