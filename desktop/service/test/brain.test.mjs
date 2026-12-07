import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Brain, brainFolder, parseGuide, tokens } from '../brain.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const folder = async () => { await mkdir(path.join(root, '.cache'), { recursive: true }); return mkdtemp(path.join(root, '.cache', 'brain-test-')); };
const log = n => Array.from({ length: n }, (_, i) => `- **Dilim ${i + 1} (2026-09-${String(10 + i).padStart(2, '0')}):** ${'uzun bir oturum notu, ayrıntılar ve kararlar '.repeat(12)}`).join('\n');
const guide = [
  '# Örnek Oyun', '', 'Çocuklar için mini oyunlar.', '',
  '## Proje Durumu', '', '- Unity sürümü: **6000.5.1f1**, 2D URP (2026-07-14).', '- **Input:** yalnızca yeni Input System.', log(20), '',
  '## Mimari', '', 'Giriş satırı.', '', '### Alt gezinme kuralı (kuralı bozma)', 'Kenardan kenara düzen korunur.', '', '### Oyun modülleri', 'x'.repeat(9000), '',
  '## Kodlama', '', '- Kod İngilizce, arayüz Türkçe.', '',
].join('\n');

test('a long guide keeps short rules in every chat and moves logs to on-demand files', async () => {
  const dir = await folder();
  await writeFile(path.join(dir, 'CLAUDE.md'), guide);
  const brain = new Brain(dir);
  const before = await brain.status();
  assert.equal(before.managed, false);
  assert.equal(before.agents, null);
  const durum = before.sections.find(section => section.title === 'Proje Durumu');
  assert.equal(durum.units.length, 22, 'a long list is offered item by item');
  assert.deepEqual(durum.units.slice(0, 3).map(unit => unit.place), ['core', 'core', 'file'], 'short dated facts stay, dated logs move');
  assert.deepEqual(before.sections.find(section => section.title === 'Mimari').units.map(unit => unit.place), ['core', 'core', 'file']);

  const result = await brain.apply();
  assert.ok(result.after < result.before / 3, `${result.after} < ${result.before}`);
  const claude = await readFile(path.join(dir, 'CLAUDE.md'), 'utf8');
  assert.equal(await readFile(path.join(dir, 'AGENTS.md'), 'utf8'), claude, 'Codex gets the same guide');
  assert.match(claude, /Unity sürümü/);
  assert.match(claude, /Alt gezinme kuralı/);
  assert.doesNotMatch(claude, /Dilim 3 /);
  assert.match(claude, /- `\.atolye\/bilgi\/proje-durumu\.md` — Proje Durumu: 20 tarihli kayıt \(en yenisi sonda\)/);
  assert.match(claude, /`\.atolye\/bilgi\/mimari\.md` — Mimari: Bölümler: Oyun modülleri/);
  assert.match(await readFile(path.join(dir, '.atolye/bilgi/proje-durumu.md'), 'utf8'), /^# Proje Durumu\n\n- \*\*Dilim 1 /);
  const backups = await readdir(path.join(dir, '.atolye/yedek'));
  assert.ok(backups.some(name => name.startsWith('CLAUDE-')));
  assert.equal(await readFile(path.join(dir, '.atolye/yedek', backups.find(name => name.startsWith('CLAUDE-'))), 'utf8'), guide, 'the original is kept word for word');
  assert.equal(await readFile(path.join(dir, '.atolye/yedek/.gitignore'), 'utf8'), '*\n');

  const after = await brain.status();
  assert.equal(after.managed, true);
  assert.equal(after.sync, 'same');
  assert.equal(after.index.length, 2);

  // An agent appends more dated notes to the core; splitting again appends to the same file.
  await writeFile(path.join(dir, 'CLAUDE.md'), claude.replace('- **Input:** yalnızca yeni Input System.', `- **Input:** yalnızca yeni Input System.\n${log(3).replaceAll('Dilim', 'Yeni dilim')}`));
  await brain.sync();
  await brain.apply();
  const again = await readFile(path.join(dir, 'CLAUDE.md'), 'utf8');
  assert.doesNotMatch(again, /Yeni dilim/);
  assert.match(again, /Proje Durumu: 23 tarihli kayıt/);
  assert.equal((await readdir(path.join(dir, '.atolye/bilgi'))).filter(name => name.startsWith('proje-durumu')).length, 1);
  assert.match(await readFile(path.join(dir, '.atolye/bilgi/proje-durumu.md'), 'utf8'), /Dilim 20 [^\n]+\n- \*\*Yeni dilim 1 /);
});

test('CLAUDE.md and AGENTS.md follow whichever one an agent edited, and never overwrite both-sided edits', async () => {
  const dir = await folder();
  const brain = new Brain(dir);
  assert.deepEqual(await brain.sync(), { action: 'unmanaged' });
  await brain.create({ name: 'Rafi', description: 'Unity 6000.4.5f1 projesi' });
  const start = await readFile(path.join(dir, 'CLAUDE.md'), 'utf8');
  assert.match(start, /^<!-- atolye:beyin -->\n\n# Rafi/);
  assert.ok(tokens(start) < 200);
  await assert.rejects(brain.create({ name: 'Rafi', description: '' }), /zaten|already/);

  await writeFile(path.join(dir, 'CLAUDE.md'), start + '- Claude ekledi\n');
  assert.equal((await brain.status()).sync, 'copy-to-agents');
  assert.deepEqual(await brain.sync(), { action: 'copied-to-agents' });
  assert.match(await readFile(path.join(dir, 'AGENTS.md'), 'utf8'), /Claude ekledi/);

  const synced = await readFile(path.join(dir, 'AGENTS.md'), 'utf8');
  await writeFile(path.join(dir, 'AGENTS.md'), synced + '- Codex ekledi\n');
  assert.deepEqual(await brain.sync(), { action: 'copied-to-claude' });
  assert.match(await readFile(path.join(dir, 'CLAUDE.md'), 'utf8'), /Codex ekledi/);

  const both = await readFile(path.join(dir, 'CLAUDE.md'), 'utf8');
  await writeFile(path.join(dir, 'CLAUDE.md'), both + '- A\n');
  await writeFile(path.join(dir, 'AGENTS.md'), both + '- B\n');
  assert.deepEqual(await brain.sync(), { action: 'conflict' });
  assert.match(await readFile(path.join(dir, 'AGENTS.md'), 'utf8'), /- B\n$/, 'nothing is overwritten on a conflict');
  assert.deepEqual(await brain.sync({ prefer: 'CLAUDE.md' }), { action: 'copied-to-agents' });
  assert.match(await readFile(path.join(dir, 'AGENTS.md'), 'utf8'), /- A\n$/);
  assert.ok((await readdir(path.join(dir, '.atolye/yedek'))).some(name => name.startsWith('AGENTS-')), 'the discarded side is backed up');

  assert.equal(await brainFolder(path.join(dir, 'Assets', 'Scripts'), [dir]), dir);
  assert.equal(await brainFolder(path.join(root, '.cache'), [dir]), null);
});

test('a different AGENTS.md survives as a detail file', async () => {
  const dir = await folder();
  await writeFile(path.join(dir, 'CLAUDE.md'), '# Oyun\n\n## Kurallar\n- Kısa kural.\n');
  await writeFile(path.join(dir, 'AGENTS.md'), '# Codex notları\n- Eski kural.\n');
  await new Brain(dir).apply();
  const agents = await readFile(path.join(dir, 'AGENTS.md'), 'utf8');
  assert.match(agents, /`\.atolye\/bilgi\/codex-notlari\.md` — Eski AGENTS\.md/);
  assert.equal(await readFile(path.join(dir, '.atolye/bilgi/codex-notlari.md'), 'utf8'), '# Codex notları\n- Eski kural.\n');
  assert.equal(parseGuide(agents).sections.length, 1);
});

test('the workshop tools line is regenerated, never offered as a section', async () => {
  const dir = await folder();
  const brain = new Brain(dir, { tools: ['Hata ayıklarken önce çalıştır: `node "C:/x/hatalar.mjs"`'] });
  await brain.create({ name: 'Oyun', description: 'Unity projesi' });
  const text = await readFile(path.join(dir, 'CLAUDE.md'), 'utf8');
  assert.match(text, /## Atölye araçları\n<!-- atolye:araclar -->\n- Hata ayıklarken önce çalıştır: `node "C:\/x\/hatalar\.mjs"`\n$/);
  assert.deepEqual((await brain.status()).sections.map(section => section.title), ['Kurallar']);
  await brain.apply();
  assert.equal((await readFile(path.join(dir, 'CLAUDE.md'), 'utf8')).match(/Atölye araçları/g).length, 1);
});

test('scoped rules: Claude loads them by file pattern, Codex gets one line each', async () => {
  const dir = await folder();
  const brain = new Brain(dir, { tools: ['Araç satırı'] });
  await brain.create({ name: 'Oyun', description: 'Unity projesi' });
  await mkdir(path.join(dir, '.claude', 'rules'), { recursive: true });
  await writeFile(path.join(dir, '.claude', 'rules', 'atolye-benim.md'), '# Kullanıcının kendi kuralı\n');
  const saved = await brain.saveRule({ name: 'C# betikleri', globs: 'Assets/**/*.cs, ../dışarı/*.cs, C:/mutlak/*.cs', text: 'Yalnızca yeni Input System kullan.' });
  assert.equal(saved.codex, 'listed');
  assert.deepEqual(saved.rules.map(rule => [rule.slug, rule.globs]), [['c-betikleri', ['Assets/**/*.cs']]], 'paths outside the project are dropped');
  const mirror = await readFile(path.join(dir, '.claude/rules/atolye-c-betikleri.md'), 'utf8');
  assert.match(mirror, /^---\npaths:\n {2}- "Assets\/\*\*\/\*\.cs"\n---\n/);
  assert.match(mirror, /# C# betikleri\n\nYalnızca yeni Input System kullan\.\n$/);
  const claude = await readFile(path.join(dir, 'CLAUDE.md'), 'utf8');
  assert.equal(await readFile(path.join(dir, 'AGENTS.md'), 'utf8'), claude);
  assert.match(claude, /## Kapsamlı kurallar\n<!-- atolye:kurallar -->\n.*\n- `Assets\/\*\*\/\*\.cs` → `\.atolye\/kurallar\/c-betikleri\.md` \(C# betikleri\)\n\n## Atölye araçları/);
  assert.deepEqual((await brain.status()).sections.map(section => section.title), ['Kurallar'], 'the rule list is not offered as a section');
  assert.equal((await brain.sync()).action, 'same', 'writing the list keeps the pair in sync');

  // Splitting the guide again keeps one list; editing a rule replaces it in place.
  await brain.apply();
  await brain.saveRule({ slug: 'c-betikleri', name: 'C# betikleri', globs: ['Assets/**/*.cs', 'Packages/**/*.cs'], text: 'Yeni metin.' });
  const again = await readFile(path.join(dir, 'CLAUDE.md'), 'utf8');
  assert.equal(again.match(/## Kapsamlı kurallar/g).length, 1);
  assert.match(again, /`Assets\/\*\*\/\*\.cs`, `Packages\/\*\*\/\*\.cs` →/);

  await brain.deleteRule('c-betikleri');
  assert.doesNotMatch(await readFile(path.join(dir, 'CLAUDE.md'), 'utf8'), /Kapsamlı kurallar/);
  assert.deepEqual(await readdir(path.join(dir, '.claude/rules')), ['atolye-benim.md'], "the user's own rule file is never removed");
});

test('a guide the workshop does not manage still gets Claude rules but is not rewritten', async () => {
  const dir = await folder();
  await writeFile(path.join(dir, 'CLAUDE.md'), '# Kendi rehberim\n');
  const result = await new Brain(dir).saveRule({ name: 'Sahneler', globs: ['Assets/Scenes/*.unity'], text: 'Sahneyi kaydetmeden önce sor.' });
  assert.equal(result.codex, 'unmanaged');
  assert.equal(await readFile(path.join(dir, 'CLAUDE.md'), 'utf8'), '# Kendi rehberim\n');
  assert.match(await readFile(path.join(dir, '.claude/rules/atolye-sahneler.md'), 'utf8'), /Sahneyi kaydetmeden önce sor\./);
});
