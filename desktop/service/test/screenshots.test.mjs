import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Screenshots, screenshotKind } from '../screenshots.mjs';
import { createService } from '../server.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../..');
const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

async function fixture() {
  await mkdir(path.join(root, '.cache'), { recursive: true });
  const base = await mkdtemp(path.join(root, '.cache', 'screenshots-'));
  const repo = path.join(base, 'repo'), day = path.join(repo, 'inbox', 'attachments', '2026-10-09');
  await mkdir(day, { recursive: true });
  for (const name of ['Ekran alani-095441-f3bf2ed8.png', 'Atlye ekran grnts isaretli-095454-d73c814c.png', 'image-055335-becd72cb.png', 'kayit-pixel-101010.mp4', 'notes.txt']) await writeFile(path.join(day, name), png);
  return { base, repo, day };
}

test('Screenshots: the kind comes from the name the Workshop gave the file', () => {
  assert.equal(screenshotKind('Ekran alani-095441-f3bf2ed8.png'), 'capture');
  assert.equal(screenshotKind('Atlye ekran grnts isaretli-095454-d73c814c.png'), 'marked');
  assert.equal(screenshotKind('image-055335-becd72cb.png'), 'pasted');
  assert.equal(screenshotKind('kayit-pixel-101010.mp4'), 'recording');
  assert.equal(screenshotKind('kayit-pixel-101010-kareler.png'), 'frames');
  // Telefon Ekranı's pictures and their marked copies (2026-11-25).
  assert.equal(screenshotKind('Telefon-101010-abcd1234.png'), 'phone');
  assert.equal(screenshotKind('Telefon-101010-abcd1234-101500-ef567890.png'), 'phone');
});

test('Screenshots: lists the media and recycles only files under inbox/attachments', async () => {
  const { repo, day, base } = await fixture();
  const recycled = [];
  const shots = new Screenshots({ repo, viewUrl: file => `view:${path.basename(file)}`, recycle: async files => { recycled.push(...files); for (const file of files) await unlink(file); } });
  const { items } = await shots.list();
  assert.deepEqual(items.map(item => item.kind).sort(), ['capture', 'marked', 'pasted', 'recording']);
  assert.ok(items.every(item => item.folder === '2026-10-09' && item.url.startsWith('view:')));

  const outside = path.join(base, 'outside.png');
  await writeFile(outside, png);
  await assert.rejects(shots.remove([outside]), /inbox\/attachments/);
  await assert.rejects(shots.remove([path.join(repo, 'inbox', 'attachments')]), /inbox\/attachments/);
  assert.deepEqual(recycled, []);

  const capture = items.find(item => item.kind === 'capture').path;
  assert.deepEqual(await shots.remove([capture, path.join(day, 'already-gone.png')]), { deleted: 1 });
  assert.equal((await shots.list()).items.length, 3);

  // The day folder goes once its last file does (notes.txt is not media, so remove it first).
  await unlink(path.join(day, 'notes.txt'));
  await shots.remove((await shots.list()).items.map(item => item.path));
  assert.deepEqual(await readdir(path.join(repo, 'inbox', 'attachments')), []);
});

test('Screenshots: the service lists them with loadable URLs', async () => {
  const { repo, base } = await fixture();
  await mkdir(path.join(repo, 'workspace'), { recursive: true }); await mkdir(path.join(repo, 'ui'), { recursive: true });
  await writeFile(path.join(repo, 'ui', 'index.html'), '<html></html>');
  await writeFile(path.join(repo, 'workspace', 'workspace.json'), JSON.stringify({ entities: [] }));
  const home = path.join(base, 'home');
  const service = await createService({ repo, uiDir: path.join(repo, 'ui'), stateDir: path.join(base, 'state'), mcpOptions: { home, env: { CODEX_HOME: path.join(home, '.codex') } } });
  try {
    const response = await fetch(service.origin + '/api/screenshots', { headers: { Authorization: `Bearer ${service.token}` } });
    assert.equal(response.status, 200);
    const { items } = await response.json();
    assert.equal(items.length, 4);
    const image = await fetch(items.find(item => item.kind === 'capture').url);
    assert.equal(image.status, 200);
    assert.equal(image.headers.get('content-type'), 'image/png');
  } finally { await service.close(); }
});
