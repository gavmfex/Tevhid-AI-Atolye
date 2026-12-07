import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { ComposerFiles } from '../composer-files.mjs';

async function fixture(t) {
  const folder = await mkdtemp(path.join(tmpdir(), 'composer-files-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const file = name => path.join(folder, name);
  await writeFile(file('a.png'), 'a'); await writeFile(file('b.png'), 'b');
  return { file, store: await new ComposerFiles(file('state.json')).init() };
}

test('the files of a message box stay in order, once each, and survive a restart', async t => {
  const { file, store } = await fixture(t);
  await store.change('chat', { add: [{ path: file('a.png') }, { path: file('b.png'), notes: 'Görseldeki işaretler' }, { path: file('a.png') }] });
  assert.deepEqual(await store.files('chat'), [{ path: file('a.png') }, { path: file('b.png'), notes: 'Görseldeki işaretler' }]);
  const again = await new ComposerFiles(file('state.json')).init();
  assert.deepEqual((await again.files('chat')).map(item => item.path), [file('a.png'), file('b.png')]);
  await again.change('chat', { remove: [file('a.png')] });
  assert.deepEqual((await again.files('chat')).map(item => item.path), [file('b.png')]);
  assert.deepEqual(await again.files('other chat'), []);
});

test('a file deleted meanwhile leaves the box and a bad path is not kept', async t => {
  const { file, store } = await fixture(t);
  await store.change('chat', { add: [{ path: file('a.png') }, { path: file('gone.png') }, { path: 'göreli/yol.png' }, null] });
  assert.deepEqual((await store.files('chat')).map(item => item.path), [file('a.png')]);
  assert.equal(store.chats.chat.files.length, 1);
  assert.throws(() => store.change('chat', { add: 'a.png' }));
});

test('a waiting request is handed over once, after the one before it', async t => {
  const { file, store } = await fixture(t);
  await store.addText('chat', 'Bunu düzelt');
  await store.addText('chat', 'Şunu da');
  const again = await new ComposerFiles(file('state.json')).init();
  assert.equal(again.takeText('chat'), 'Bunu düzelt\n\nŞunu da');
  assert.equal(again.takeText('chat'), '');
  assert.equal(again.chats.chat, undefined);
  await again.saving;
});

test('a deleted chat leaves nothing behind', async t => {
  const { file, store } = await fixture(t);
  await store.change('chat', { add: [{ path: file('a.png') }] });
  store.forget('chat');
  await store.saving;
  assert.deepEqual((await new ComposerFiles(file('state.json')).init()).chats, {});
});
