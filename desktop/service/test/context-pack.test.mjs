import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createService } from '../server.mjs';
import { redact, secretFile } from '../context-pack.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

test('secret-looking values and files are kept out', () => {
  const result = redact('api_key = "abcdef123456"\nOPENAI=sk-abcdefghijklmnopqrstu\ntoken sayısı 5\nAuthorization: Bearer abcdefghijklmnopqrstuvwx\n-----BEGIN RSA PRIVATE KEY-----\nMIIE\n-----END RSA PRIVATE KEY-----');
  assert.equal(result.count, 4);
  assert.equal(result.text, 'api_key = [gizli değer çıkarıldı]\nOPENAI=[gizli değer çıkarıldı]\ntoken sayısı 5\nAuthorization: [gizli değer çıkarıldı]\n[gizli değer çıkarıldı]');
  for (const file of ['C:/oyun/.env', 'C:/oyun/.env.local', 'C:/a/id_rsa', 'C:/a/imza.keystore', 'C:/a/credentials.json']) assert.equal(secretFile(file), true, file);
  for (const file of ['C:/oyun/Assets/Player.cs', 'C:/oyun/environment.md']) assert.equal(secretFile(file), false, file);
});

test('a task package holds only what the user picked, and the preview is what is sent', async () => {
  await mkdir(path.join(root, '.cache'), { recursive: true });
  const repo = await mkdtemp(path.join(root, '.cache', 'context-test-'));
  const game = path.join(repo, 'oyun');
  for (const dir of ['workspace/gorev', 'workspace/projeler/oyun', 'ui', 'oyun/Assets', 'oyun/.atolye/bilgi', 'oyun/.atolye/kurallar', 'oyun/.atolye/devir']) await mkdir(path.join(repo, dir), { recursive: true });
  await writeFile(path.join(repo, 'ui', 'index.html'), '<html>Test</html>');
  await writeFile(path.join(game, 'Assets', 'Player.cs'), 'class Player {\n  const string api_key = "abcdef123456";\n  float jumpForce = 7f;\n}\n');
  await writeFile(path.join(game, '.env'), 'OPENAI_API_KEY=sk-gercekanahtar1234567890\n');
  await writeFile(path.join(game, '.atolye', 'bilgi', 'zıplama-kararları.md'), '# Zıplama kararları\n\nZıplama kuvveti 7; çift zıplama yok.\n');
  await writeFile(path.join(game, '.atolye', 'bilgi', 'ses-ayarlari.md'), '# Ses ayarları\n\nMüzik %60.\n');
  await writeFile(path.join(game, '.atolye', 'kurallar', 'oyuncu.md'), '---\nad: Oyuncu kodu\nkapsam: Assets/Player*.cs\n---\nFizik FixedUpdate içinde.\n');
  await writeFile(path.join(game, '.atolye', 'devir', '2026-10-05-1200-ziplama.md'), '# Devir notu: zıplama\n\nGecikme ölçüldü.\n');
  await writeFile(path.join(repo, 'workspace', 'workspace.json'), JSON.stringify({ entities: [
    { id: 'proje-oyun', title: 'Oyun', folder: 'projeler/oyun', steps: [], status: 'active', project: { path: game, kind: 'unity', version: '6000.0.1f1' } },
    { id: 'ziplama', title: 'Zıplama hissi', folder: 'gorev', steps: [], status: 'active', task: { state: 'working', goal: 'Karakter zıplama tuşuna gecikmesiz tepki versin.', criteria: [{ text: 'Space ile zıplar', done: true }], reference: 'https://ornek.test/video', owner: '', kind: 'game', projectId: 'proje-oyun', files: ['Assets/Player.cs', '.env', 'Assets/Yok.cs'], chats: [], evidence: [], feedback: [{ id: 'g1', image: 'a.png', source: 'b.png', note: 'Ekran görüntüsü üzerinde geri bildirim\n1. Alan — düğme', at: '2026-10-05T12:00:00.000Z' }], approval: null, history: [] } },
  ] }));
  const service = await createService({ repo, uiDir: path.join(repo, 'ui') });
  const writes = [];
  const session = service.sessions.make({ id: 'sohbet', name: 'Kod', agent: 'claude', cwd: game, status: 'running', open: true, pinned: false, createdAt: new Date().toISOString(), cols: 90, rows: 30 });
  service.sessions.items.set('sohbet', session); await service.sessions.hydrate(session);
  session.process = { write: data => writes.push(data), resize() {}, kill() {}, onExit: () => ({ dispose() {} }) };
  const call = async (pathname, body, method = 'POST') => {
    const response = await fetch(service.origin + '/api/workspace/cards/ziplama/context' + pathname, { method, headers: { Authorization: `Bearer ${service.token}`, 'Content-Type': 'application/json' }, body: method === 'GET' ? undefined : JSON.stringify(body) });
    return { status: response.status, data: await response.json() };
  };
  try {
    const { items } = (await call('', null, 'GET')).data;
    const item = id => items.find(entry => entry.id === id);
    assert.deepEqual(items.filter(entry => entry.selected).map(entry => entry.id), ['task'], 'Only the task is selected by default.');
    assert.equal(item('brain:.atolye/bilgi/zıplama-kararları.md').suggested, true);
    assert.equal(item('brain:.atolye/bilgi/ses-ayarlari.md').suggested, false);
    assert.equal(item('rule:.atolye/kurallar/oyuncu.md').label, 'Oyuncu kodu');
    assert.match(item('file:.env').blocked, /anahtar|keys/);
    assert.equal(item('file:Assets/Yok.cs').missing, true);
    assert.ok(item('file:Assets/Player.cs').contentTokens > 0);
    assert.equal(item('reference:https://ornek.test/video').link, true);
    assert.ok(item('handoff:2026-10-05-1200-ziplama.md')); assert.ok(item('feedback:g1'));

    const selection = { task: true, 'file:Assets/Player.cs': 'content', 'brain:.atolye/bilgi/zıplama-kararları.md': true, 'reference:https://ornek.test/video': true, 'file:.env': 'content', 'file:Assets/Yok.cs': true };
    const preview = (await call('/preview', { selection })).data;
    assert.match(preview.text, /## Görev: Zıplama hissi[\s\S]*- Durum: Çalışılıyor[\s\S]*- \[x\] Space ile zıplar/);
    assert.match(preview.text, /## Dosya: Assets\/Player\.cs[\s\S]*api_key = \[gizli değer çıkarıldı\][\s\S]*jumpForce = 7f/);
    assert.match(preview.text, /Zıplama kuvveti 7; çift zıplama yok\./);
    assert.match(preview.text, /- Referans: https:\/\/ornek\.test\/video/);
    for (const absent of [/Müzik %60/, /sk-gercekanahtar/, /OPENAI_API_KEY/, /Yok\.cs/, /Gecikme ölçüldü/, /Fizik FixedUpdate/, /1\. Alan — düğme/]) assert.doesNotMatch(preview.text, absent, `Not picked or not allowed: ${absent}`);
    assert.equal(preview.removed, 1); assert.equal(preview.message, preview.text); assert.ok(preview.tokens > 50 && preview.tokens < 400);

    // Stale preview: nothing is sent.
    assert.equal((await call('/send', { selection, hash: 'eski', sessionId: 'sohbet' })).status, 409);
    assert.deepEqual(writes, []);
    const sent = await call('/send', { selection, hash: preview.hash, sessionId: 'sohbet' });
    assert.equal(sent.status, 200); assert.equal(sent.data.submitted, false);
    const delivered = writes.join('');
    assert.equal(delivered, `\x1b[200~${preview.text.replaceAll('\r', '')}\x1b[201~`, 'The chat received exactly the previewed text, without Enter.');

    // File mode: the preview names the file, sending writes exactly the previewed package there.
    writes.length = 0;
    const filePreview = (await call('/preview', { selection: { task: true, 'handoff:2026-10-05-1200-ziplama.md': true }, mode: 'file' })).data;
    assert.equal(filePreview.file, path.join(game, '.atolye', 'baglam', `ziplama-${filePreview.hash}.md`));
    assert.match(filePreview.message, new RegExp(`Önce şu dosyayı oku: ${filePreview.file.replace(/[\\.]/g, ch => `\\${ch}`)}`));
    await writeFile(path.join(game, '.atolye', 'devir', '2026-10-05-1200-ziplama.md'), '# Devir notu: zıplama\n\nGüncellendi.\n');
    assert.equal((await call('/send', { selection: { task: true, 'handoff:2026-10-05-1200-ziplama.md': true }, mode: 'file', hash: filePreview.hash, sessionId: 'sohbet' })).status, 409, 'A file changed after the preview.');
    const fresh = (await call('/preview', { selection: { task: true, 'handoff:2026-10-05-1200-ziplama.md': true }, mode: 'file' })).data;
    await call('/send', { selection: { task: true, 'handoff:2026-10-05-1200-ziplama.md': true }, mode: 'file', hash: fresh.hash, sessionId: 'sohbet', submit: true });
    assert.equal(await readFile(fresh.file, 'utf8'), fresh.text);
    assert.ok(writes.join('').includes(fresh.file));
  } finally { await service.close(); }
});
