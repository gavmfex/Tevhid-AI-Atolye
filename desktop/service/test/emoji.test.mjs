import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateRawSync } from 'node:zlib';
import { EmojiSets, emojiFromName, readZip } from '../emoji.mjs';
import { createService } from '../server.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../..');
const svg = color => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" fill="${color}"/></svg>`);
const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0]);

async function fixture({ shipped = false } = {}) {
  await mkdir(path.join(root, '.cache'), { recursive: true });
  const base = await mkdtemp(path.join(root, '.cache', 'emoji-'));
  const repo = path.join(base, 'repo');
  const folder = path.join(repo, 'workspace', 'emoji');
  const marks = { '📌': ['konu', 'accent'], '✅': ['yapildi', 'green'], '⏳': ['kalan', null],
    '⚠': ['uyari', null], '👉': ['sirada', null], '⚡': ['hiz', 'accent2'] };
  for (const [id, extension, image] of [['atolye', 'svg', svg('#f00')], ['fluent-3d', 'png', png]]) {
    const destination = path.join(folder, id);
    await mkdir(destination, { recursive: true });
    const emojis = {};
    for (const [key, [name, color]] of Object.entries(marks)) {
      const file = `${name}.${extension}`;
      emojis[key] = { file, ...(color ? { color } : {}) };
      await writeFile(path.join(destination, file), image);
    }
    await writeFile(path.join(destination, 'set.json'), JSON.stringify({ name: id, emojis }));
  }
  await writeFile(path.join(folder, 'emoji.json'), JSON.stringify({ active: shipped ? 'fluent-3d' : 'atolye' }));
  return { base, repo, folder: path.join(repo, 'workspace', 'emoji') };
}
const sets = (repo, chat) => new EmojiSets({ repo, viewUrl: file => `view:${path.relative(repo, file).split(path.sep).join('/')}`, chat });

/** A ZIP with stored and deflated entries, as zip tools write them. */
function zip(entries) {
  const locals = [], centrals = []; let offset = 0;
  for (const [index, [name, data]] of entries.entries()) {
    const nameBytes = Buffer.from(name), deflate = index % 2 === 1, packed = deflate ? deflateRawSync(data) : data;
    const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(deflate ? 8 : 0, 8); local.writeUInt32LE(packed.length, 18); local.writeUInt32LE(data.length, 22); local.writeUInt16LE(nameBytes.length, 26);
    const central = Buffer.alloc(46); central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(0x800, 8); central.writeUInt16LE(deflate ? 8 : 0, 10); central.writeUInt32LE(packed.length, 20); central.writeUInt32LE(data.length, 24); central.writeUInt16LE(nameBytes.length, 28); central.writeUInt32LE(offset, 42);
    locals.push(local, nameBytes, packed); centrals.push(central, nameBytes); offset += 30 + nameBytes.length + packed.length;
  }
  const directory = Buffer.concat(centrals), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10); end.writeUInt32LE(directory.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

test('Emoji: pack file names say their emoji, as the emoji itself or its code points', () => {
  assert.equal(emojiFromName('📌.svg'), '📌');
  assert.equal(emojiFromName('⚠️.png'), '⚠');
  assert.equal(emojiFromName('1f4cc.svg'), '📌');
  assert.equal(emojiFromName('assets/1F680.svg'), '🚀');
  assert.equal(emojiFromName('emoji_u1f389.png'), '🎉');
  assert.equal(emojiFromName('26a0-fe0f.svg'), '⚠');
  assert.equal(emojiFromName('1f469-200d-1f4bb.svg'), '👩‍💻');
  assert.equal(emojiFromName('logo.png'), null);
  assert.equal(emojiFromName('0041.svg'), null);
});

test('Emoji: an imported active set can be switched and its colors are kept', async () => {
  const { repo } = await fixture({ shipped: true });
  const store = sets(repo);
  const list = await store.list();
  // Fluent 3D (Microsoft Fluent Emoji, MIT) is the default look since 2026-10-27.
  assert.equal(list.active, 'fluent-3d');
  assert.equal(list.sets[0].id, 'atolye');
  const fluent = await store.active();
  for (const emoji of ['📌', '✅', '⏳', '⚠', '👉']) assert.match(fluent.emojis[emoji].url, /^view:workspace\/emoji\/fluent-3d\/.+\.png$/, emoji);
  await store.setActive('atolye');
  const active = await store.active();
  for (const emoji of ['📌', '✅', '⏳', '⚠', '👉']) assert.match(active.emojis[emoji].url, /^view:workspace\/emoji\/atolye\/.+\.svg$/, emoji);
  assert.equal(active.emojis['✅'].color, 'green');
  // ⚡: the Work net's sub-agent badge (2026-10-13).
  assert.equal(active.emojis['⚡'].color, 'accent2');
  // Status headings plus everyday topics: bug, test, sound, release, lock, next step… (2026-10-27).
  assert.equal(Object.keys(active.emojis).length, 6);
});

test('Emoji: replace, re-colour, reset and remove an emoji; add a new one', async () => {
  const { repo, folder } = await fixture();
  const store = sets(repo);
  let set = await store.putImage('atolye', '📌', 'yeni pin.svg', svg('#f00'), '');
  const pin = set.emojis.find(item => item.emoji === '📌');
  assert.match(pin.file, /^yeni-pin-[0-9a-f]{6}\.svg$/);
  assert.equal(pin.color, null);
  assert.equal(pin.canReset, true);
  let stored = JSON.parse(await readFile(path.join(folder, 'atolye', 'set.json'), 'utf8'));
  assert.deepEqual(stored.originals['📌'], { file: 'konu.svg', color: 'accent' });

  // A second replacement keeps the first original and drops the in-between file.
  set = await store.putImage('atolye', '📌', 'pin.png', png, 'red');
  const second = set.emojis.find(item => item.emoji === '📌');
  assert.equal(second.color, 'red');
  assert.ok(!(await readdir(path.join(folder, 'atolye'))).includes(pin.file));

  set = await store.entry('atolye', { emoji: '📌', action: 'color', color: 'blue' });
  assert.equal(set.emojis.find(item => item.emoji === '📌').color, 'blue');
  set = await store.entry('atolye', { emoji: '📌', action: 'reset' });
  assert.deepEqual(set.emojis.find(item => item.emoji === '📌'), { emoji: '📌', file: 'konu.svg', url: 'view:workspace/emoji/atolye/konu.svg', color: 'accent', canReset: false });
  stored = JSON.parse(await readFile(path.join(folder, 'atolye', 'set.json'), 'utf8'));
  assert.equal(stored.originals, undefined);

  set = await store.putImage('atolye', '🐽', 'domuz.svg', svg('#fa0'), 'amber');
  assert.equal(set.emojis.find(item => item.emoji === '🐽').color, 'amber');
  set = await store.entry('atolye', { emoji: '🐽', action: 'remove' });
  assert.equal(set.emojis.some(item => item.emoji === '🐽'), false);
  assert.ok(!(await readdir(path.join(folder, 'atolye'))).some(name => name.startsWith('domuz')));

  await assert.rejects(store.putImage('atolye', 'ab', 'x.svg', svg('#000'), ''), /emoji/i);
  await assert.rejects(store.putImage('atolye', '🐽', 'x.svg', Buffer.from('not a picture'), ''), /SVG/);
  await assert.rejects(store.putImage('atolye', '🐽', 'x.svg', svg('#000'), 'pink'), /renk|colour/i);
  await assert.rejects(store.putImage('../x', '🐽', 'x.svg', svg('#000'), ''), /set/i);
  await assert.rejects(store.entry('atolye', { emoji: '📌', action: 'reset' }), /değiştirilmemiş|not been changed/);
});

test('Emoji: a ZIP pack becomes a new set; set.json in the pack maps names and colours', async () => {
  const { repo } = await fixture();
  const store = sets(repo);
  const pack = zip([['twemoji/1f680.svg', svg('#00f')], ['twemoji/1f389.svg', svg('#0f0')], ['readme.txt', Buffer.from('hi')], ['twemoji/notes.svg', svg('#000')]]);
  assert.equal(readZip(pack).length, 3);
  const result = await store.importZip('Twemoji kısmi.zip', pack);
  assert.deepEqual(result, { id: 'twemoji-kismi', count: 2, skipped: 1 });
  const set = await store.get('twemoji-kismi');
  assert.equal(set.name, 'Twemoji kısmi');
  assert.deepEqual(set.emojis.map(item => item.emoji).sort(), ['🎉', '🚀']);

  const mapped = zip([['paket/set.json', Buffer.from(JSON.stringify({ name: 'Benim setim', emojis: { '📌': { file: 'pin.svg', color: 'accent' }, '✅': 'tamam.png' } }))], ['paket/pin.svg', svg('#f00')], ['paket/tamam.png', png]]);
  const second = await store.importZip('x.zip', mapped);
  assert.deepEqual(second, { id: 'benim-setim', count: 2, skipped: 0 });
  assert.deepEqual((await store.active()).id, 'atolye');
  await store.setActive('benim-setim');
  assert.deepEqual((await store.active()).emojis['📌'], { url: 'view:workspace/emoji/benim-setim/pin.svg', color: 'accent' });

  await assert.rejects(store.importZip('bos.zip', zip([['logo.svg', svg('#000')]])), /tanınan emoji|No emoji pictures/);
  await assert.rejects(store.importZip('bozuk.zip', Buffer.from('nope')), /ZIP/);

  // Removing the active set moves it to .atolye-durum/emoji-cop and the Atölye set takes over.
  const list = await store.removeSet('benim-setim');
  assert.equal(list.active, 'atolye');
  assert.equal((await readdir(path.join(repo, '.atolye-durum', 'emoji-cop'))).length, 1);
  await assert.rejects(store.removeSet('atolye'), /Atölye/);
});

test('Emoji: a folder pack, a new empty set, and a chat that asks for an emoji', async () => {
  const { repo, base } = await fixture();
  const chats = [];
  const store = sets(repo, async request => { chats.push(request); return { chat: 'c1' }; });
  const pack = path.join(base, 'OpenMoji');
  await mkdir(path.join(pack, 'svg'), { recursive: true });
  await writeFile(path.join(pack, 'svg', '1F4A1.svg'), svg('#ff0'));
  await writeFile(path.join(pack, '🎮.png'), png);
  assert.deepEqual(await store.importFolder(pack), { id: 'openmoji', count: 2, skipped: 0 });

  const empty = await store.create({ name: 'Çizgi Seti' });
  assert.equal(empty.id, 'cizgi-seti');
  assert.deepEqual(empty.emojis, []);

  assert.deepEqual(await store.ask({ text: 'bir kalkan emojisi', agent: 'claude' }), { chat: 'c1' });
  assert.equal(chats[0].agent, 'claude');
  assert.match(chats[0].prompt, /emoji-olustur/);
  assert.match(chats[0].prompt, /bir kalkan emojisi/);
  assert.match(chats[0].prompt, /workspace\/emoji\/atolye/);
  await assert.rejects(store.ask({ text: '' }), /emoji/i);
});

test('Emoji: the service serves the active set, its pictures and uploads', async () => {
  const { repo, base } = await fixture();
  await mkdir(path.join(repo, 'ui'), { recursive: true });
  await writeFile(path.join(repo, 'ui', 'index.html'), '<html></html>');
  await writeFile(path.join(repo, 'workspace', 'workspace.json'), JSON.stringify({ entities: [] }));
  const home = path.join(base, 'home');
  const service = await createService({ repo, uiDir: path.join(repo, 'ui'), stateDir: path.join(base, 'state'), mcpOptions: { home, env: { CODEX_HOME: path.join(home, '.codex') } } });
  const auth = { Authorization: `Bearer ${service.token}` };
  try {
    const active = await (await fetch(service.origin + '/api/emoji/active', { headers: auth })).json();
    assert.equal(active.id, 'atolye');
    const picture = await fetch(active.emojis['✅'].url);
    assert.equal(picture.status, 200);
    assert.equal(picture.headers.get('content-type'), 'image/svg+xml');

    const upload = await fetch(`${service.origin}/api/emoji/sets/atolye/image?emoji=${encodeURIComponent('🎯')}&color=green`, { method: 'POST', headers: { ...auth, 'Content-Type': 'application/octet-stream', 'X-File-Name': encodeURIComponent('hedef.svg') }, body: svg('#000') });
    assert.equal(upload.status, 200);
    assert.ok((await upload.json()).emojis.some(item => item.emoji === '🎯' && item.color === 'green'));

    const chosen = await fetch(service.origin + '/api/emoji/active', { method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' }, body: JSON.stringify({ id: null }) });
    assert.equal((await chosen.json()).active, null);
    assert.deepEqual(await (await fetch(service.origin + '/api/emoji/active', { headers: auth })).json(), { id: null, emojis: {} });
  } finally { await service.close(); }
});
