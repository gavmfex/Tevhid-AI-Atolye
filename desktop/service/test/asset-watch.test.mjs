import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { AssetWatch } from '../asset-watch.mjs';
import { chatInstructions, REPLY_STYLE, WORKSHOP_LINKS } from '../reply-style.mjs';

test('a new asset in a followed project says changed once, after a quiet time', async () => {
  const repo = await mkdtemp(path.join(os.tmpdir(), 'varlik-izle-'));
  const game = path.join(repo, 'oyun');
  await mkdir(path.join(game, 'assets', 'avatars'), { recursive: true });
  await mkdir(path.join(game, 'node_modules'), { recursive: true });
  await mkdir(path.join(repo, 'workspace', 'projeler', 'oyun'), { recursive: true });
  const entity = { id: 'proje-oyun', folder: 'projeler/oyun', project: { path: game } };
  const watch = new AssetWatch({ repo, projects: { card: async () => entity }, quiet: 150 });
  try {
    const folders = await watch.follow('proje-oyun');
    assert.deepEqual(folders, [path.join(game, 'assets'), path.join(repo, 'workspace', 'projeler', 'oyun')]);
    assert.deepEqual(await watch.follow('proje-oyun'), folders, 'following twice adds no watcher');
    const seen = [];
    watch.on('changed', id => seen.push(id));
    await writeFile(path.join(game, 'node_modules', 'x.png'), 'x');
    await writeFile(path.join(game, 'assets', 'avatars', 'yeni.png'), 'x');
    await writeFile(path.join(game, 'assets', 'avatars', 'yeni-2.png'), 'x');
    await new Promise(resolve => setTimeout(resolve, 600));
    assert.deepEqual(seen, ['proje-oyun']);
    // The project moves to another folder: the old one is no longer watched.
    const moved = path.join(repo, 'oyun-yeni');
    await mkdir(path.join(moved, 'Assets'), { recursive: true });
    entity.project = { path: moved };
    assert.deepEqual((await watch.follow('proje-oyun')).sort(), [path.join(moved, 'Assets'), path.join(repo, 'workspace', 'projeler', 'oyun')].sort());
    // macOS (FSEvents) reports the just-made Assets folder to its new watcher right after it starts;
    // let that settle past the quiet time before watching for the old folder.
    await new Promise(resolve => setTimeout(resolve, 400));
    seen.length = 0;
    await writeFile(path.join(game, 'assets', 'avatars', 'eski.png'), 'x');
    await new Promise(resolve => setTimeout(resolve, 400));
    assert.deepEqual(seen, [], 'A change in the old folder says nothing.');
  } finally { watch.close(); await rm(repo, { recursive: true, force: true }); }
});

test('every chat is told where the plan and the asset pages of its game are', () => {
  assert.equal(chatInstructions(null), `${REPLY_STYLE}\n\n${WORKSHOP_LINKS}`);
  const root = path.join('C:', 'Atolye');
  const text = chatInstructions(root);
  assert.ok(text.startsWith(REPLY_STYLE));
  assert.ok(text.includes(path.join(root, 'workspace', 'planlar', '<plan id>', 'plan.json')));
  assert.match(text, /varliklar\.json/);
  // The plan is kept current on its own only when Settings turn it on; otherwise only when asked.
  assert.match(text, /only when the user asks/);
  assert.match(chatInstructions(root, true), /without being asked/);
  assert.match(text, /Pictures you make or capture/);
  assert.match(text, /atolye:\/\/plan-agi\/<plan-id>\/<section-id>\/<card-id>/);
  assert.match(text, /varliklar\?sayfa=<page-id>/);
  // Terminal chats pass it through PowerShell and a TOML literal string.
  assert.doesNotMatch(text, /['"`]/);
});
