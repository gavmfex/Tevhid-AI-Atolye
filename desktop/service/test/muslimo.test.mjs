import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Muslimo } from '../muslimo.mjs';
import { expectedOf } from '../toast.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

async function setup(chats, answers) {
  await mkdir(path.join(root, '.cache'), { recursive: true });
  const stateDir = await mkdtemp(path.join(root, '.cache', 'muslimo-test-'));
  const make = () => new Muslimo({ stateDir, chats: () => chats, answerOf: async chat => answers[chat.id] || '' }).init();
  return { muslimo: await make(), make };
}

test('the line an answer leaves to the user comes from its heading', () => {
  assert.equal(expectedOf('### ✅ Yapılanlar\nEklendi.\n### 👉 Senden beklenen\n[Binaları aç](atolye://proje/varliklar) ve bak.'), 'Binaları aç ve bak.');
  assert.equal(expectedOf('👉 **Senden beklenen:** "kur" dersen kurayım.'), '"kur" dersen kurayım.');
  assert.equal(expectedOf('✅ Yapılanlar: Bitti.\n❓ Soru: Hangisi olsun?'), 'Hangisi olsun?');
  assert.equal(expectedOf('✅ Yapılanlar: Bitti.'), '');
  assert.equal(expectedOf(''), '');
});

test('open chats that wait on the user are listed, newest first; working chats and shells are not', async () => {
  const chats = [
    { id: 'a', name: 'Eski', updatedAt: '2026-11-01T10:00:00Z', activity: 'idle' },
    { id: 'b', name: 'Yeni', updatedAt: '2026-11-02T10:00:00Z', activity: 'idle' },
    { id: 'c', name: 'Çalışan', updatedAt: '2026-11-03T10:00:00Z', activity: 'working' },
    { id: 'd', name: 'Bitti', updatedAt: '2026-11-03T10:00:00Z', activity: 'idle' },
    { id: 'e', name: 'Kabuk', updatedAt: '2026-11-03T10:00:00Z', activity: 'idle', agent: 'shell' },
  ];
  const wait = '👉 Senden beklenen: Dene.';
  const { muslimo } = await setup(chats, { a: wait, b: wait, c: wait, d: '✅ Yapılanlar: Tamam.', e: wait });
  assert.deepEqual((await muslimo.expected()).map(item => [item.name, item.text]), [['Yeni', 'Dene.'], ['Eski', 'Dene.']]);
});

test('a line marked done stays hidden, across a restart, until the chat says something else', async () => {
  const answers = { a: '👉 Senden beklenen: Dene.' };
  const { muslimo, make } = await setup([{ id: 'a', name: 'Ağaç', activity: 'idle' }], answers);
  await muslimo.done('a');
  assert.deepEqual(await muslimo.expected(), []);
  assert.deepEqual(await (await make()).expected(), [], 'a restart does not bring it back');
  answers.a = '👉 Senden beklenen: Şimdi kur.';
  assert.deepEqual((await muslimo.expected()).map(item => item.text), ['Şimdi kur.']);
  await muslimo.done('yok');
  assert.equal((await muslimo.expected()).length, 1, 'an unknown chat changes nothing');
});

test('the Workshop no longer greets, suggests or forwards: the routes are gone and the list answers', async () => {
  const { createService } = await import('../server.mjs');
  await mkdir(path.join(root, '.cache'), { recursive: true });
  const base = await mkdtemp(path.join(root, '.cache', 'muslimo-service-'));
  const repo = path.join(base, 'repo');
  await mkdir(path.join(repo, 'ui'), { recursive: true });
  const { writeFile } = await import('node:fs/promises');
  await writeFile(path.join(repo, 'ui', 'index.html'), '<html></html>');
  const service = await createService({ repo, uiDir: path.join(repo, 'ui'), stateDir: path.join(base, 'state'), mcpOptions: { home: path.join(base, 'home'), env: {} } });
  const call = (route, data) => fetch(service.origin + '/api' + route, { method: data ? 'POST' : 'GET', headers: { Authorization: `Bearer ${service.token}`, 'Content-Type': 'application/json' }, body: data ? JSON.stringify(data) : undefined });
  try {
    assert.deepEqual(await (await call('/muslimo/expected')).json(), { items: [] });
    assert.equal((await call('/muslimo/here', {})).status, 404);
    assert.equal((await call('/muslimo/action', { id: 'x', action: 'dismiss' })).status, 404);
  } finally { await service.close(); }
});
