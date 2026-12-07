import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:http';
import { Files } from '../files.mjs';
import { ImageDownloads } from '../image-downloads.mjs';
import { createService } from '../server.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const bytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64');
async function fixture() {
  await mkdir(path.join(root, '.cache'), { recursive: true });
  const base = await mkdtemp(path.join(root, '.cache/image-downloads-'));
  const repo = path.join(base, 'repo'), folder = path.join(base, 'Downloads');
  await mkdir(path.join(repo, 'workspace'), { recursive: true });
  await writeFile(path.join(repo, 'workspace/workspace.json'), '{"entities":[]}');
  const image = path.join(base, 'üretilen görsel.png'); await writeFile(image, bytes);
  const files = new Files(repo); files.origin = 'http://127.0.0.1:12345';
  return { base, repo, folder, image, files, downloads: new ImageDownloads(files, folder) };
}

test('desktop image download writes exact bytes, preserving the source and concurrent names', async () => {
  const { folder, image, files, downloads } = await fixture();
  const results = await Promise.all([downloads.save({ url: files.url(image) }), downloads.save({ url: files.url(image) })]);
  assert.equal(new Set(results.map(item => item.path)).size, 2);
  for (const result of results) { assert.equal(path.dirname(result.path), folder); assert.deepEqual(await readFile(result.path), bytes); }
  assert.deepEqual(await readFile(image), bytes);
  assert.ok(results.some(item => item.name === 'üretilen görsel (2).png'));
});

test('download rejects private paths, invalid grants, non-image files and executable schemes', async () => {
  const { base, repo, folder, files, downloads, image } = await fixture();
  const text = path.join(repo, 'notes.txt'); await writeFile(text, 'not an image');
  const hidden = path.join(base, '.private.png'); await writeFile(hidden, bytes);
  for (const url of ['file:///C:/Windows/test.png', 'javascript:alert(1)', 'data:image/png,test', 'http://127.0.0.1:12345/view/bogus/hero.png', files.url(text), files.url(hidden)]) {
    await assert.rejects(downloads.save({ url }));
  }
  await assert.rejects(downloads.save({ url: files.url(image), name: '../escaped.png' }));
  assert.deepEqual(await readdir(folder).catch(() => []), []);
});

test('remote images save without browser CORS and HTML or oversized responses leave no file', async () => {
  const { downloads, folder } = await fixture();
  const server = createServer((request, response) => {
    if (request.url === '/image') { response.writeHead(200, { 'Content-Type': 'image/png' }); response.end(bytes); }
    else if (request.url === '/huge') { response.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': 100 * 1024 * 1024 + 1 }); response.end(); }
    else { response.writeHead(200, { 'Content-Type': 'text/html' }); response.end('<h1>Not an image</h1>'); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  try {
    const saved = await downloads.save({ url: `${origin}/image` });
    assert.equal(saved.name, 'image.png'); assert.deepEqual(await readFile(saved.path), bytes);
    await assert.rejects(downloads.save({ url: `${origin}/html` }));
    await assert.rejects(downloads.save({ url: `${origin}/huge` }));
    assert.deepEqual(await readdir(folder), ['image.png']);
  } finally { await new Promise(resolve => server.close(resolve)); }
});

test('desktop save endpoint requires authentication and reports a real saved path', async () => {
  const { repo, image, folder } = await fixture();
  const service = await createService({ repo, uiDir: repo, downloadDir: folder });
  try {
    const endpoint = `${service.origin}/api/files/download-image`;
    const auth = { Authorization: `Bearer ${new URL(service.urls.workspace).searchParams.get('token')}`, 'Content-Type': 'application/json' };
    assert.equal((await fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).status, 401);
    const preview = await (await fetch(`${service.origin}/api/preview?path=${encodeURIComponent(image)}`, { headers: auth })).json();
    const result = await fetch(endpoint, { method: 'POST', headers: auth, body: JSON.stringify({ url: preview.url }) });
    assert.equal(result.status, 201);
    const saved = await result.json(); assert.equal(path.dirname(saved.path), folder); assert.deepEqual(await readFile(saved.path), bytes);
  } finally { await service.close(); }
});

test('image import requires authentication and saves only an attachment copy', async () => {
  const { repo, image } = await fixture();
  const service = await createService({ repo, uiDir: repo });
  try {
    const endpoint = `${service.origin}/api/files/import-image`;
    const auth = { Authorization: `Bearer ${new URL(service.urls.workspace).searchParams.get('token')}`, 'Content-Type': 'application/json' };
    assert.equal((await fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).status, 401);
    const preview = await (await fetch(`${service.origin}/api/preview?path=${encodeURIComponent(image)}`, { headers: auth })).json();
    const response = await fetch(endpoint, { method: 'POST', headers: auth, body: JSON.stringify({ url: preview.url }) });
    assert.equal(response.status, 201);
    const saved = await response.json();
    assert.ok(saved.path.startsWith(path.join(repo, 'inbox', 'attachments') + path.sep));
    assert.deepEqual(await readFile(saved.path), bytes); assert.deepEqual(await readFile(image), bytes);
    const invalid = await fetch(endpoint, { method: 'POST', headers: auth, body: JSON.stringify({ url: 'file:///private.png' }) });
    assert.equal(invalid.ok, false);
  } finally { await service.close(); }
});
