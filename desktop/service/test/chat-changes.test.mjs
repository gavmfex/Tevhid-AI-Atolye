import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { patchOf } from '../gui-chat.mjs';
import { resolvePaths } from '../file-mention.mjs';
import { Files } from '../files.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

test('an edit keeps Claude Code\'s line-numbered patch with its counts; a new file is all added lines', () => {
  const edit = patchOf('Edit', { filePath: 'a.cs', structuredPatch: [{ oldStart: 2, oldLines: 3, newStart: 2, newLines: 3, lines: [' a', '-b', '+B', ' c'] }] });
  assert.deepEqual(edit, { created: false, added: 1, deleted: 1, hunks: [{ oldStart: 2, newStart: 2, lines: [' a', '-b', '+B', ' c'] }], cut: false });
  const made = patchOf('Write', { type: 'create', filePath: 'n.txt', content: 'bir\niki\n', structuredPatch: [] });
  assert.equal(made.created, true); assert.equal(made.added, 2); assert.deepEqual(made.hunks[0].lines, ['+bir', '+iki']);
  // Long changes keep their first lines and their full count; other tools have no patch.
  const long = patchOf('Edit', { structuredPatch: [{ oldStart: 1, newStart: 1, lines: Array.from({ length: 4000 }, (_, index) => `+${index}`) }] });
  assert.equal(long.added, 4000); assert.equal(long.cut, true); assert.ok(long.hunks[0].lines.length < 4000);
  assert.equal(patchOf('Read', { structuredPatch: [] }), null);
  assert.equal(patchOf('Edit', null), null);
});

test('paths in an answer resolve in the chat\'s folders, with their line; other text does not', async () => {
  await mkdir(path.join(root, '.cache'), { recursive: true });
  const base = await mkdtemp(path.join(root, '.cache', 'chat-paths-'));
  const game = path.join(base, 'Oyun'), extra = path.join(base, 'Ekler');
  await mkdir(path.join(game, 'Assets/Scripts'), { recursive: true }); await mkdir(extra, { recursive: true });
  await writeFile(path.join(game, 'Assets/Scripts/Hero.cs'), 'class Hero {}'); await writeFile(path.join(extra, 'notlar.md'), '# Not');
  const found = await resolvePaths([game, extra], ['Assets/Scripts/Hero.cs:42', 'Assets\\Scripts\\Hero.cs#L7', 'notlar.md', 'Assets/Scripts', path.join(game, 'Assets/Scripts/Hero.cs'), 'console.log', 'yok.txt', 'https://example.com/a.js']);
  assert.deepEqual(found['Assets/Scripts/Hero.cs:42'], { path: path.join(game, 'Assets/Scripts/Hero.cs'), folder: false, line: 42 });
  assert.equal(found['Assets\\Scripts\\Hero.cs#L7'].line, 7);
  assert.equal(found['notlar.md'].path, path.join(extra, 'notlar.md'));
  assert.equal(found['Assets/Scripts'].folder, true);
  assert.equal(found[path.join(game, 'Assets/Scripts/Hero.cs')].line, null);
  for (const text of ['console.log', 'yok.txt', 'https://example.com/a.js']) assert.equal(found[text], undefined, text);
});

test('the file pane reads code files it has no name for and saves them only over the copy it read', async () => {
  const base = await mkdtemp(path.join(root, '.cache', 'chat-file-'));
  const files = new Files(base);
  const file = path.join(base, 'Hero.cs');
  await writeFile(file, 'class Hero {}\n');
  const shown = await files.preview(file);
  assert.equal(shown.kind, 'text'); assert.match(shown.revision, /^[a-f0-9]{64}$/);
  const saved = await files.saveText({ path: file, text: 'class Hero { int hp; }\n', revision: shown.revision });
  assert.equal(await readFile(file, 'utf8'), 'class Hero { int hp; }\n'); assert.notEqual(saved.revision, shown.revision);
  // A copy read before the last save is refused, and the file stays as it is.
  await assert.rejects(files.saveText({ path: file, text: 'eski', revision: shown.revision }), /changed on disk|diskte değişti/);
  assert.equal(await readFile(file, 'utf8'), 'class Hero { int hp; }\n');
  // A file with zero bytes is not shown as text.
  await writeFile(path.join(base, 'veri.bin2'), Buffer.from([1, 0, 2, 3]));
  assert.equal((await files.preview(path.join(base, 'veri.bin2'))).kind, 'unsupported');
});
