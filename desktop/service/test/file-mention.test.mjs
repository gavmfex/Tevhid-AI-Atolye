import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { mentionFiles } from '../file-mention.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

test('@ finds files and folders by name, skipping build output and hidden folders', async () => {
  await mkdir(path.join(root, '.cache'), { recursive: true });
  const base = await mkdtemp(path.join(root, '.cache', 'file-mention-'));
  const game = path.join(base, 'Oyun'), extra = path.join(base, 'Ekler');
  for (const file of ['Assets/Scripts/HeroController.cs', 'Assets/Scripts/Enemy.cs', 'Assets/Art/hero.png', 'README.md', 'Library/HeroCache.bin', '.git-like/hero.txt', 'node_modules/hero/index.js']) {
    await mkdir(path.dirname(path.join(game, file)), { recursive: true }); await writeFile(path.join(game, file), 'x');
  }
  await mkdir(extra, { recursive: true }); await writeFile(path.join(extra, 'hero-notlari.md'), 'x');

  const found = await mentionFiles([game, extra], 'hero');
  const paths = found.map(item => item.path);
  // The name's start comes first; the chat's own folder is relative, an added folder is full.
  assert.deepEqual(paths.slice(0, 2).sort(), ['Assets/Art/hero.png', 'Assets/Scripts/HeroController.cs'].sort());
  assert.ok(paths.includes(path.join(extra, 'hero-notlari.md').replace(/\\/g, '/')));
  assert.ok(!paths.some(file => /Library|node_modules|\.git-like/.test(file)), paths.join(', '));
  // Folders are offered too, and letters in order still match.
  assert.ok((await mentionFiles([game], 'scr')).some(item => item.folder && item.path === 'Assets/Scripts'));
  assert.ok((await mentionFiles([game], 'hrcntr')).some(item => item.path.endsWith('HeroController.cs')));
  // A bare @ lists the top of the folder.
  assert.deepEqual((await mentionFiles([game], '')).map(item => item.path), ['Assets', 'README.md']);
});
