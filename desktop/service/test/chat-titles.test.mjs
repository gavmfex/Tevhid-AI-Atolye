import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promptTitle, cleanTitle, automaticName, restoredTitle } from '../titles.mjs';
import { suggestionsFrom, titleFrom } from '../ai-title.mjs';
import { userPrompt } from '../native-events.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

test('a first prompt becomes a short tab title', () => {
  assert.equal(promptTitle('Karakterin zıplama animasyonunu düzelt'), 'Karakterin zıplama animasyonunu düzelt');
  assert.equal(promptTitle('Ana menüdeki başlat düğmesi ortada değil, sağa kaymış ve küçük ekranda taşıyor. Düzeltir misin?'), 'Ana menüdeki başlat düğmesi ortada değil, sağa…');
  assert.equal(promptTitle('# Görev\n\nŞu dosyaya bak: C:\\Users\\MSI\\oyun\\Assets\\Player.cs'), 'Görev');
  assert.equal(promptTitle('<system-reminder>gizli</system-reminder>\nSes ayarlarını kontrol et'), 'Ses ayarlarını kontrol et');
  assert.equal(promptTitle('Привет мир'), null, 'A prompt in letters chat names cannot hold gives no title.');
  assert.equal(promptTitle('   '), null);
  assert.equal(promptTitle('sohbetleri silebileyim'), 'Sohbetleri silebileyim', 'A title starts with a capital letter.');
  assert.equal(promptTitle('ışıkları kapat'), 'Işıkları kapat');
  assert.equal(promptTitle('https://github.com/a/b.git , bu repoyu incele'), 'Bu repoyu incele', 'A title does not start with the comma left after a link.');
  assert.equal(cleanTitle('Fix jump animation 🚀'), 'Fix jump animation');
  assert.equal(automaticName('Sohbet 3'), true); assert.equal(automaticName('Conversation 12'), true); assert.equal(automaticName('Yeni sohbet'), true);
  assert.equal(automaticName('Sohbet planı'), false); assert.equal(automaticName('Zıplama'), false);
});

test('a summary answer becomes a clean title; shortened titles survive a restart', () => {
  assert.equal(titleFrom('"Unity zıplama hatası"\n'), 'Unity zıplama hatası');
  assert.equal(titleFrom('Başlık: Sohbet silme ve otomatik başlık.'), 'Sohbet silme ve otomatik başlık');
  assert.equal(titleFrom(''), null);
  assert.equal(titleFrom('Üzgünüm, bunu yapamam'), null, 'An answer is not a title.');
  assert.equal(titleFrom('ışık ayarı'), 'Işık ayarı');
  assert.equal(titleFrom('Ad: Mescid kubbe modeli'), 'Mescid kubbe modeli');
  assert.equal(titleFrom('Sohbet adı önerisi: Sohbet etiket tasarımı'), 'Sohbet etiket tasarımı');
  assert.equal(titleFrom('Atölye Sohbet Adı: Sohbet kalıntıları'), 'Sohbet kalıntıları');
  assert.equal(titleFrom('Bu mesaj için bir başlık önermem gerekirse şunu söyleyebilirim ki oldukça uzun bir cümle olur'), null, 'A sentence is not a title.');
  const long = promptTitle('Ana menüdeki başlat düğmesi ortada değil, sağa kaymış ve küçük ekranda taşıyor.');
  assert.equal(restoredTitle(long, 4), long, 'A title ending in … is kept after a restart, not turned into "Sohbet 5".');
  assert.equal(restoredTitle('Ses 🎵 ayarı', 2), 'Ses ayarı');
});

test('terminal transcripts give the user prompt, not tool results or harness text', () => {
  assert.equal(userPrompt({ type: 'user', message: { content: 'Merhaba, menüyü düzelt' } }, 'claude'), 'Merhaba, menüyü düzelt');
  assert.equal(userPrompt({ type: 'user', message: { content: [{ type: 'text', text: 'Ses ayarı' }] } }, 'claude'), 'Ses ayarı');
  assert.equal(userPrompt({ type: 'user', message: { content: [{ type: 'tool_result', content: 'çıktı' }] } }, 'claude'), null);
  assert.equal(userPrompt({ type: 'user', isMeta: true, message: { content: 'meta' } }, 'claude'), null);
  assert.equal(userPrompt({ type: 'user', message: { content: '<command-name>/clear</command-name>' } }, 'claude'), null);
  assert.equal(userPrompt({ type: 'event_msg', payload: { type: 'user_message', message: 'Codex isteği' } }, 'codex'), 'Codex isteği');
});

test('chats take their title from the first prompt, then from the agent; names the user gives stay', async () => {
  await mkdir(path.join(root, '.cache'), { recursive: true });
  const base = await mkdtemp(path.join(root, '.cache', 'chat-titles-'));
  const repo = path.join(base, 'repo'), claudeHome = path.join(base, 'claude'), codexHome = path.join(base, 'codex');
  for (const dir of [path.join(repo, 'workspace'), path.join(repo, 'ui'), codexHome]) await mkdir(dir, { recursive: true });
  await writeFile(path.join(repo, 'ui', 'index.html'), '<html>Test</html>');
  await writeFile(path.join(repo, 'workspace', 'workspace.json'), JSON.stringify({ entities: [] }));
  const previous = { claude: process.env.CLAUDE_CONFIG_DIR, codex: process.env.CODEX_HOME };
  process.env.CLAUDE_CONFIG_DIR = claudeHome; process.env.CODEX_HOME = codexHome;
  const { createService } = await import('../server.mjs');
  let service = await createService({ repo, uiDir: path.join(repo, 'ui') });
  const make = (id, agent, name, extra = {}) => {
    const session = service.sessions.make({ id, name, agent, cwd: repo, status: 'running', open: true, pinned: false, createdAt: new Date().toISOString(), cols: 90, rows: 30, nativeId: extra.nativeId || null, ...extra });
    service.sessions.items.set(id, session);
    return session;
  };
  try {
    const nativeId = '11111111-2222-4333-8444-555555555555';
    const claude = make('c1', 'claude', 'Sohbet 1', { autoName: true, nativeId });
    service.sessions.nativeEvent(claude, { kind: 'prompt', text: 'Ana menüdeki başlat düğmesini ortala' });
    assert.equal(claude.name, 'Ana menüdeki başlat düğmesini ortala');
    service.sessions.nativeEvent(claude, { kind: 'prompt', text: 'Bir şey daha' });
    assert.equal(claude.name, 'Ana menüdeki başlat düğmesini ortala', 'Later prompts do not rename the chat.');

    // Claude's own title, read from its transcript after a turn.
    const folder = path.join(claudeHome, 'projects', repo.replace(/[^a-zA-Z0-9]/g, '-'));
    await mkdir(folder, { recursive: true });
    await writeFile(path.join(folder, `${nativeId}.jsonl`), [JSON.stringify({ type: 'user', message: { content: 'x' } }), JSON.stringify({ type: 'ai-title', aiTitle: 'Center main menu start button', sessionId: nativeId }), ''].join('\n'));
    await service.sessions.refreshAgentTitle(claude);
    assert.equal(claude.name, 'Center main menu start button');
    assert.equal(claude.titleSource, 'agent');

    // Codex's thread name.
    const codexId = '99999999-8888-4777-8666-555555555555';
    await writeFile(path.join(codexHome, 'session_index.jsonl'), JSON.stringify({ id: codexId, thread_name: 'Unity derleme hatası' }) + '\n');
    const codex = make('x1', 'codex', 'Sohbet 2', { autoName: true, nativeId: codexId });
    await service.sessions.refreshAgentTitle(codex);
    assert.equal(codex.name, 'Unity derleme hatası');

    // A name the user gave is never replaced; renaming stops automatic titles.
    const named = make('n1', 'claude', 'Benim adım', { autoName: false, nativeId });
    service.sessions.nativeEvent(named, { kind: 'prompt', text: 'Başka bir konu' });
    await service.sessions.refreshAgentTitle(named);
    assert.equal(named.name, 'Benim adım');
    const renamed = make('r1', 'codex', 'Sohbet 4', { autoName: true });
    service.sessions.rename('r1', 'Seçtiğim ad');
    service.sessions.nativeEvent(renamed, { kind: 'prompt', text: 'Yeni konu' });
    assert.equal(renamed.name, 'Seçtiğim ad');

    // Deleting removes a chat from the list and History, together with its saved screen.
    const removed = [];
    service.sessions.on('removed', event => removed.push(event.id));
    const deletable = await service.sessions.create({ agent: 'claude', view: 'gui', cwd: repo });
    assert.equal(deletable.autoName, true, 'A chat opened without a name takes its title from the first message.');
    await service.sessions.delete(deletable.id);
    assert.equal(service.sessions.items.has(deletable.id), false);
    assert.deepEqual(removed, [deletable.id]);
    assert.equal(service.sessions.list().some(item => item.id === deletable.id), false);

    // Chats from before this change named "Sohbet 5" are treated as automatic.
    const old = make('o1', 'codex', 'Sohbet 5');
    service.sessions.nativeEvent(old, { kind: 'prompt', text: 'Ses efektlerini ekle' });
    assert.equal(old.name, 'Ses efektlerini ekle');

    // The first message is also summarised once; the summary replaces the prompt title and stays.
    const asked = [];
    service.sessions.titler = async text => { asked.push(text); return 'Sohbet silme ve otomatik başlık'; };
    const summed = make('s1', 'claude', 'Sohbet 6', { autoName: true, nativeId });
    service.sessions.nativeEvent(summed, { kind: 'prompt', text: 'Sohbetleri silebileyim ve yeni açtığım sohbetler ismini ilk prompttan alsın' });
    assert.equal(summed.name, 'Sohbetleri silebileyim ve yeni açtığım…');
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(summed.name, 'Sohbet silme ve otomatik başlık');
    assert.equal(summed.titleSource, 'ai');
    service.sessions.nativeEvent(summed, { kind: 'prompt', text: 'Bir de şunu yap' });
    await service.sessions.refreshAgentTitle(summed);
    assert.equal(summed.name, 'Sohbet silme ve otomatik başlık', 'Neither later prompts nor the agent title replace the summary.');
    assert.equal(asked.length, 1, 'Only the first message is summarised.');
    const failing = make('s2', 'claude', 'Sohbet 7', { autoName: true });
    service.sessions.titler = async () => { throw new Error('offline'); };
    service.sessions.nativeEvent(failing, { kind: 'prompt', text: 'Ses efektleri' });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(failing.name, 'Ses efektleri', 'Without a summary the prompt title stays.');

    // The title also reads the first answer, once; a failed call tries again after the next turn; four turns later it looks once more.
    const asks = [];
    let reply = async () => 'Mescid duvar süslemesi';
    service.sessions.titler = text => { asks.push(text); return reply(text); };
    const refined = make('t1', 'claude', 'Sohbet 10', { autoName: true });
    const turn = n => service.sessions.nativeEvent(refined, { kind: 'turn-completed', id: `turn-${n}`, preview: `Cevap ${n}` });
    const settled = () => new Promise(resolve => setImmediate(resolve));
    service.sessions.nativeEvent(refined, { kind: 'prompt', text: 'Bu notu oku ve devam et' });
    await settled();
    assert.match(asks.at(-1), /<ilk_mesaj>\nBu notu oku ve devam et\n<\/ilk_mesaj>/, 'The message goes in tagged, as data.');
    assert.doesNotMatch(asks.at(-1), /ajanin_cevabi/);
    reply = async () => { throw new Error('offline'); };
    turn(1); await settled();
    assert.equal(refined.titleChecks || 0, 0, 'A failed call does not count.');
    reply = async () => 'Mescid minare modeli';
    turn(2); await settled();
    assert.match(asks.at(-1), /<ajanin_cevabi>\nCevap 2\n/);
    assert.equal(refined.name, 'Mescid minare modeli');
    assert.equal(refined.titleChecks, 1);
    const before = asks.length;
    turn(3); turn(4); turn(5); await settled();
    assert.equal(asks.length, before, 'No more calls until four turns have passed.');
    service.sessions.nativeEvent(refined, { kind: 'prompt', text: 'Şimdi kubbeye geçelim' });
    turn(6); await settled();
    assert.match(asks.at(-1), /<son_mesaj>\nŞimdi kubbeye geçelim\n/);
    assert.match(asks.at(-1), /<mevcut_ad>\nMescid minare modeli\n/, 'The later look is shown the current name, so a good one stays.');
    assert.equal(refined.titleChecks, 2);
    turn(7); turn(8); turn(9); turn(10); turn(11); await settled();
    assert.equal(asks.at(-1).includes('Cevap 11'), false, 'Two looks are the limit.');

    // A slow first answer does not replace a newer one; a renamed chat is left alone.
    let slow;
    service.sessions.titler = text => text.includes('ajanin_cevabi') ? Promise.resolve('Yeni ad') : new Promise(resolve => { slow = resolve; });
    const raced = make('t2', 'claude', 'Sohbet 11', { autoName: true });
    service.sessions.nativeEvent(raced, { kind: 'prompt', text: 'Hızlı istek' });
    service.sessions.nativeEvent(raced, { kind: 'turn-completed', id: 'r1', preview: 'Bitti' });
    await settled(); slow('Eski ad'); await settled();
    assert.equal(raced.name, 'Yeni ad');
    service.sessions.rename('t2', 'Benim adım');
    service.sessions.nativeEvent(raced, { kind: 'turn-completed', id: 'r2', preview: 'Bitti' });
    await settled();
    assert.equal(raced.name, 'Benim adım');

    // A first call that failed is asked once more on its own, and a chat left with a cut-off title gets another try at start.
    service.sessions.titleRetryMs = 1;
    let tries = 0;
    service.sessions.titler = async () => { if (!tries++) throw new Error('busy'); return 'İkinci deneme'; };
    const retried = make('t3', 'claude', 'Sohbet 12', { autoName: true });
    service.sessions.nativeEvent(retried, { kind: 'prompt', text: 'Ses efektleri ekle' });
    await new Promise(resolve => setTimeout(resolve, 30));
    assert.equal(retried.name, 'İkinci deneme');
    service.sessions.titleRetryMs = 15000;
    const leftover = make('t4', 'codex', 'Örnek Oyun arazisini düzenlemeye devam…', { autoName: true, titleSource: 'prompt', firstPrompt: 'Örnek Oyun arazisini düzenlemeye devam ediyoruz' });
    const kept = make('t5', 'codex', 'Kendi adım', { autoName: false, titleSource: 'prompt', firstPrompt: 'Başka iş' });
    service.sessions.titler = async () => 'Arazi düzenleme';
    await service.sessions.retitleLeftovers();
    assert.equal(leftover.name, 'Arazi düzenleme');
    assert.equal(leftover.titleSource, 'ai');
    assert.equal(kept.name, 'Kendi adım');
    service.sessions.titler = null;

    // A new chat without a name is automatic; with a name it is not.
    const created = await service.sessions.create({ agent: 'shell', cwd: repo });
    assert.equal(service.sessions.items.get(created.id).autoName, true);
    const given = await service.sessions.create({ agent: 'shell', cwd: repo, name: 'Konsol' });
    assert.equal(service.sessions.items.get(given.id).autoName, false);

    // A visual chat saved as "Sohbet N" takes a title from its first saved message on restart.
    make('g1', 'claude', 'Sohbet 9', { autoName: true, view: 'gui' });
    await mkdir(path.join(service.sessions.stateDir, 'gui'), { recursive: true });
    await writeFile(path.join(service.sessions.stateDir, 'gui', 'g1.json'), JSON.stringify({ messages: [{ role: 'user', text: 'Emülatörü atölyede çalıştır' }, { role: 'assistant', blocks: [] }] }));

    // After a restart the agent's title is kept: a prompt does not replace it.
    await service.sessions.persist();
    await service.close();
    service = await createService({ repo, uiDir: path.join(repo, 'ui'), restoreSessions: false });
    const restored = service.sessions.items.get('c1');
    assert.ok(restored, 'The chat is restored from sessions.json.');
    {
      assert.equal(restored.titleSource, 'agent');
      service.sessions.nativeEvent(restored, { kind: 'prompt', text: 'Yepyeni bir istek' });
      assert.equal(restored.name, 'Center main menu start button');
    }
    assert.equal(service.sessions.items.get('s1').name, 'Sohbet silme ve otomatik başlık', 'Summaries are kept after a restart.');
    assert.equal(service.sessions.items.get('g1').name, 'Emülatörü atölyede çalıştır');
  } finally {
    await service.close();
    if (previous.claude === undefined) delete process.env.CLAUDE_CONFIG_DIR; else process.env.CLAUDE_CONFIG_DIR = previous.claude;
    if (previous.codex === undefined) delete process.env.CODEX_HOME; else process.env.CODEX_HOME = previous.codex;
  }
});

test('suggestions come back as at most three clean lines', () => {
  assert.deepEqual(suggestionsFrom('1. "Testleri çalıştır"\n- Değişiklikleri kaydet\n\nÖneriler:\n* testleri çalıştır\nOyunu aç\nFazlası'), ['Testleri çalıştır', 'Değişiklikleri kaydet', 'Oyunu aç']);
  assert.deepEqual(suggestionsFrom(''), []);
  for (const line of ['Hangisini tercih edersin?', 'Dener misin', 'Bakayım', 'İstersen yayınlarım', 'Griyi öneririm']) assert.deepEqual(suggestionsFrom(line), [], line);
  assert.deepEqual(suggestionsFrom('Gri olsun'), ['Gri olsun']);
});
