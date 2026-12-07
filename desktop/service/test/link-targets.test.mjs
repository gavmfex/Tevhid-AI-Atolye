import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm, realpath } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { pathToFileURL } from 'node:url';
import { Files } from '../files.mjs';
import { openExternal } from '../open-editor.mjs';
import { localFilePath, nativeFilePath, webHref, terminalFileRegex } from '../../../src/desktop/linkTargets.ts';
import { linkPathText } from '../../../src/desktop/remarkChatPaths.ts';
import { parseHash } from '../../../src/lib/route.ts';
import { registerFileLinks } from '../../../src/desktop/terminalFileLinks.ts';
import xterm from '@xterm/headless';
const { Terminal } = xterm;

test('classifies encoded Windows paths, file URIs, local web addresses and external URLs', () => {
  for (const [href, expected] of [
    ['C:/Çizimler/yeni model.blend:2', 'C:/Çizimler/yeni model.blend:2'],
    ['C:%5CCizimler%5Cyeni%20model.blend', 'C:\\Cizimler\\yeni model.blend'],
    ['file:///C:/%C3%87izimler/yeni%20model.blend#L7', 'C:/Çizimler/yeni model.blend#L7'],
    ['/C:/Cizimler/notlar.md', 'C:/Cizimler/notlar.md'],
    ['../dosya%20adi.txt', '../dosya adi.txt'],
    ['C:/100%25/dosya.txt', 'C:/100%/dosya.txt'],
  ]) assert.equal(localFilePath(href), expected);
  for (const href of ['javascript:alert(1)', 'data:text/html,test', 'mailto:a@example.com', 'tel:+90123', 'atolye://plan-agi', 'file://server/share/model.blend', 'https://example.com/a', '//example.com/a', 'localhost:5173/test', '#baslik']) assert.equal(localFilePath(href), null, href);
  assert.equal(webHref('localhost:5173/test?q=a#bolum'), 'http://localhost:5173/test?q=a#bolum');
  assert.equal(webHref('//example.com/test'), 'https://example.com/test');
  for (const href of ['C:/model.blend', 'javascript:alert(1)', 'file:///C:/not.md']) assert.equal(webHref(href), null);
  for (const file of ['Karakter.blend', 'yedek.BLEND1', 'belge.docx', 'çizim.psd']) assert.ok(nativeFilePath(file));
  assert.equal(nativeFilePath('Hero.cs'), false);
  for (const file of ['Modeller/Çocuk.blend', 'Çocuk.blend', 'Assets/Hero.cs:42']) assert.equal(file.match(terminalFileRegex)?.[0], file);
});

test('prose preserves standalone paths with spaces, quoted paths, file URIs and localhost queries', () => {
  for (const value of ['C:/Users/Oyun Atölyesi/Çocuk modeli.blend', '"C:/Users/Oyun Atölyesi/Çocuk modeli.blend"', 'file:///C:/Users/Oyun%20At%C3%B6lyesi/model.blend', 'localhost:5173/test?q=1#part']) {
    const nodes = linkPathText(value);
    assert.equal(nodes.length, 1, value);
    assert.equal(nodes[0].type, 'link', value);
    assert.equal(nodes[0].url, value.startsWith('localhost:') ? `http://${value}` : value.replace(/^"|"$/g, ''), value);
  }
  assert.deepEqual(linkPathText('https://example.com/model.blend'), [{ type: 'text', value: 'https://example.com/model.blend' }]);
});

test('document links use the source document folder; missing files and foreign document URLs fail', async t => {
  // Windows may spell the temporary folder with its short name. Resolve it before comparing paths.
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), 'atolye-link-target-')));
  t.after(() => rm(root, { recursive: true, force: true }));
  const folder = path.join(root, 'Belgeler'); await mkdir(folder);
  const source = path.join(folder, 'rapor.md'), note = path.join(folder, 'notlar.md'), blend = path.join(root, 'Çocuk modeli.blend');
  for (const file of [source, note, blend]) await writeFile(file, 'fixture');
  const files = new Files(root); files.origin = 'http://127.0.0.1:12345';
  const base = files.url(source);
  for (const href of ['notlar.md', './notlar.md#bolum', 'notlar.md#L4', pathToFileURL(note).href + '#L4', files.url(note) + '#L4']) {
    const found = await files.resolveLink(href, base);
    assert.equal(found.path, note, href); assert.equal(found.line, href.endsWith('#L4') ? 4 : null);
  }
  assert.equal((await files.resolveLink('../%C3%87ocuk%20modeli.blend', base)).path, blend);
  assert.equal((await files.resolveLink(pathToFileURL(blend).href, base)).path, blend);
  assert.equal((await files.resolveLink('..', base)).folder, true);
  await assert.rejects(files.resolveLink('olmayan.md', base), { status: 404 });
  for (const href of ['javascript:alert(1)', 'data:text/html,test', 'https://example.com/model.blend', 'file://server/share/model.blend']) await assert.rejects(files.resolveLink(href, base));
  await assert.rejects(files.resolveLink('notlar.md', 'https://example.com/rapor.md'));
  await assert.rejects(files.resolveLink('notlar.md', files.origin + '/view/unknown/rapor.md'));
});

test('mail and telephone handlers receive an argument, never a shell command; other protocols fail', async () => {
  const calls = [];
  for (const href of ['mailto:a@example.com?subject=Oyun&body=Merhaba', 'tel:+905551234567']) {
    await openExternal(href, async (file, args) => calls.push({ file, args }));
    assert.deepEqual(calls.at(-1), { file: 'rundll32.exe', args: ['url.dll,FileProtocolHandler', href] });
  }
  for (const href of ['javascript:alert(1)', 'data:text/html,test', 'file:///C:/test.exe', 'cmd:calc', '', 'mailto:a@example.com\nother']) await assert.rejects(openExternal(href, async () => assert.fail('Invalid protocol launched')));
});

test('malformed percent escapes in a route cannot crash the Workshop', () => {
  const previous = globalThis.window;
  try {
    globalThis.window = { location: { hash: '#/hatali%/varliklar' } };
    assert.deepEqual(parseHash(), { id: 'hatali%', step: -2 });
    globalThis.window.location.hash = '#/%C3%87ocuk/2';
    assert.deepEqual(parseHash(), { id: 'Çocuk', step: 2 });
  } finally { if (previous) globalThis.window = previous; else delete globalThis.window; }
});

test('wrapped terminal paths with spaces and Unicode keep one clickable range across rows', async () => {
  const terminal = new Terminal({ cols: 24, rows: 20, allowProposedApi: true });
  let provider, disposed = false;
  // The older headless package supplies buffer cells; browser-only registration events are adapted here.
  terminal.onWriteParsed = () => ({ dispose() {} });
  terminal.registerLinkProvider = value => { provider = value; return { dispose() { disposed = true; } }; };
  const handlers = registerFileLinks(terminal, () => {});
  try {
    const value = '"C:/Users/Oyun Atölyesi/Modeller/Çocuk modeli.blend"';
    await new Promise(resolve => terminal.write(value + '\r\n', resolve));
    for (const row of [1, 2]) provider.provideLinks(row, links => {
      assert.equal(links.length, 1); assert.equal(links[0].text, value);
      assert.deepEqual(links[0].range.start, { x: 1, y: 1 });
      assert.ok(links[0].range.end.y > 1);
    });
  } finally { handlers.dispose(); terminal.dispose(); }
  assert.equal(disposed, true);
});
