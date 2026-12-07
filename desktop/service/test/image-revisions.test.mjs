import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ImageRevisions } from '../image-revisions.mjs';
import { createService } from '../server.mjs';
import { feedbackMessage, moveMark, primitives, svgShapes, tidyStroke } from '../../../src/desktop/annotate.ts';
import { revisionBlock, splitRevisions, visibleNotes, withRevisions } from '../../../src/desktop/revisionText.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
async function fixture() {
  await mkdir(path.join(root, '.cache'), { recursive: true });
  const dir = await mkdtemp(path.join(root, '.cache/image-revisions-'));
  return { dir, data: { scope: 'chat-one', identity: 'https://example.test/hero.png', source: path.join(dir, 'original.png'), width: 640, height: 360, note: 'Genel revize', marks: [{ tool: 'text', x1: 20, y1: 30, x2: 20, y2: 30, note: 'Başlığı büyüt' }] } };
}
test('revisions survive a fresh store and exported copies reopen the original editable marks in the same chat', async () => {
  const { dir, data } = await fixture(), output = path.join(dir, 'marked.png');
  const store = new ImageRevisions(dir);
  await store.save({ ...data, output });
  const reopened = await new ImageRevisions(dir).get(data.scope, output);
  assert.deepEqual(reopened.marks, data.marks); assert.equal(reopened.source, data.source); assert.equal(reopened.note, data.note);
  assert.equal(await store.get('another-chat', output), null);
  await store.save({ ...data, note: 'İkinci revize' });
  assert.equal((await store.get(data.scope, output)).note, 'İkinci revize');
});
test('revision writes stay ordered and reject invalid tools, coordinates, oversized images and text', async () => {
  const { dir, data } = await fixture(), store = new ImageRevisions(dir);
  await Promise.all(Array.from({ length: 12 }, (_, index) => store.save({ ...data, note: String(index) })));
  assert.equal((await store.get(data.scope, data.identity)).note, '11');
  for (const bad of [{ width: 0 }, { height: 32769 }, { width: 32768, height: 32768 }, { source: '../outside.png' }, { note: 'x'.repeat(2001) }, { marks: [{ ...data.marks[0], tool: 'script' }] }, { marks: [{ ...data.marks[0], x1: Infinity }] }, { marks: [{ ...data.marks[0], y2: 361 }] }, { marks: Array(101).fill(data.marks[0]) }]) {
    assert.throws(() => store.save({ ...data, ...bad }), /Görsel revizesi|Invalid image revision/);
  }
  assert.equal((await store.get(data.scope, data.identity)).note, '11');
});
test('revision endpoint needs authentication and persists drawings across a service restart', async () => {
  const { dir, data } = await fixture(), repo = path.join(dir, 'repo'), stateDir = path.join(dir, 'state');
  await mkdir(path.join(repo, 'workspace'), { recursive: true }); await writeFile(path.join(repo, 'workspace/workspace.json'), '{"entities":[]}');
  let service = await createService({ repo, uiDir: repo, stateDir });
  try {
    assert.equal((await fetch(`${service.origin}/api/image-revisions?image=test`)).status, 401);
    const headers = { Authorization: `Bearer ${service.token}`, 'Content-Type': 'application/json' };
    assert.equal((await fetch(`${service.origin}/api/image-revisions`, { method: 'POST', headers, body: JSON.stringify(data) })).status, 200);
    await service.close(); service = await createService({ repo, uiDir: repo, stateDir });
    const result = await fetch(`${service.origin}/api/image-revisions?scope=${data.scope}&image=${encodeURIComponent(data.identity)}`, { headers: { Authorization: `Bearer ${service.token}` } });
    assert.deepEqual((await result.json()).draft.marks, data.marks);
  } finally { await service.close(); }
});
test('moving clamps coordinates to the source and text is escaped in selectable SVG', () => {
  const mark = { tool: 'arrow', x1: 10, y1: 20, x2: 30, y2: 40, note: '' };
  assert.deepEqual(moveMark(mark, -1000, 1000, 640, 360), { ...mark, x1: 0, x2: 20, y1: 340, y2: 360 });
  const text = { ...mark, tool: 'text', note: '<script>alert("x")</script> & revize' };
  const svg = svgShapes([text], 640, 360, true, 0);
  assert.ok(svg.includes('&lt;script&gt;')); assert.ok(!svg.includes('<script>'));
  assert.ok(svg.includes('data-mark="0"')); assert.ok(svg.includes('stroke-dasharray'));
});
test('the paint layer is saved apart from the marks and validated', async () => {
  const { dir, data } = await fixture(), store = new ImageRevisions(dir);
  const strokes = [{ mode: 'paint', color: '#34c759', size: 12, points: [[10, 10], [40, 30], [80, 60]] }, { mode: 'erase', color: '#34c759', size: 6, points: [[40, 30]] }];
  const marks = [{ tool: 'arrow', x1: 1, y1: 1, x2: 50, y2: 50, note: '', color: '#0a84ff', size: 2 }];
  await store.save({ ...data, marks, strokes });
  const saved = await store.get(data.scope, data.identity);
  assert.deepEqual(saved.strokes, strokes); assert.deepEqual(saved.marks, marks);
  await store.save(data);
  assert.equal((await store.get(data.scope, data.identity)).strokes, undefined, 'No paint layer, no field.');
  const line = strokes[0];
  for (const bad of [{ strokes: [{ ...line, mode: 'fill' }] }, { strokes: [{ ...line, color: 'red' }] }, { strokes: [{ ...line, size: 0 }] }, { strokes: [{ ...line, size: 41 }] }, { strokes: [{ ...line, points: [] }] },
    { strokes: [{ ...line, points: [[641, 1]] }] }, { strokes: [{ ...line, points: Array(4001).fill([1, 1]) }] }, { strokes: Array(601).fill(line) }, { strokes: Array(40).fill({ ...line, points: Array(4000).fill([1, 1]) }) },
    { marks: [{ ...marks[0], color: 'blue' }] }, { marks: [{ ...marks[0], tool: 'draw' }] }]) {
    assert.throws(() => store.save({ ...data, ...bad }), /Görsel revizesi|Invalid image revision/);
  }
});
test('marks take any colour and size, older marks stay red, strokes are tidied and the message only says it was drawn on', () => {
  const [halo, line] = primitives([{ tool: 'circle', x1: 10, y1: 10, x2: 60, y2: 60, note: '', color: '#ffffff', size: 12 }], 640, 360);
  assert.equal(line.color, '#ffffff'); assert.equal(halo.color, 'rgba(0,0,0,.55)', 'Light colours get a dark outline.');
  const classic = primitives([{ tool: 'circle', x1: 10, y1: 10, x2: 60, y2: 60, note: '' }], 640, 360)[1];
  assert.equal(classic.color, '#ff3b30'); assert.ok(line.width > classic.width * 3);
  assert.match(svgShapes([{ tool: 'rect', x1: 1, y1: 1, x2: 9, y2: 9, note: '', color: '#34c759' }], 640, 360), /fill="rgba\(52,199,89,0.12\)"/);
  const tidy = tidyStroke({ mode: 'paint', color: '#000000', size: 3, points: [[1, 1], [1.1, 1.1], [1.2, 1.2], [30, 30], [700, -5]] }, 640, 360);
  assert.deepEqual(tidy.points, [[1, 1], [30, 30], [640, 0]], 'Near points dropped, ends kept, clamped to the image.');
  const base = { label: 'Oyun', marked: 'C:/m.png', source: 'C:/s.png', marks: [{ tool: 'arrow', x1: 1, y1: 1, x2: 5, y2: 5, note: 'Buraya' }], note: '', kinds: { arrow: 'Ok' } };
  const text = feedbackMessage({ ...base, strokes: [{ mode: 'paint', color: '#000000', size: 3, points: [[1, 1]] }, { mode: 'paint', color: '#ffffff', size: 3, points: [[2, 2]] }] });
  assert.match(text, /İşaretler:\n1\. Ok — Buraya\n\nÜzerine çizim yapıldı\.$/); assert.equal(text.split('çizim').length, 2, 'One line for the whole drawing.');
  assert.ok(!feedbackMessage({ ...base, strokes: [{ mode: 'erase', color: '#000000', size: 3, points: [[1, 1]] }] }).includes('çizim'));
});
test('revision blocks keep every path for the agent and split back into cards in order', () => {
  const first = revisionBlock({ name: 'kadin_v3.png', marked: 'C:\\inbox\\kadin isaretli.png', source: 'C:\\Konsept\\kadin_v3.png', notes: '1. Ok — Peçe ayrı olsun\n\nÜzerine çizim yapıldı.' });
  assert.equal(first, 'Görsel revizesi: kadin_v3.png\nİşaretli görüntü: C:\\inbox\\kadin isaretli.png\nKaynak görsel: C:\\Konsept\\kadin_v3.png\n1. Ok — Peçe ayrı olsun\nÜzerine çizim yapıldı.');
  const second = revisionBlock({ name: 'erkek.png', marked: 'C:\\inbox\\erkek isaretli.png', source: 'C:\\Konsept\\erkek.png', notes: '' });
  const parts = splitRevisions(`İki modele de uygula.\n\n${first}\n\n${second}\n\nSonra kaydet.`);
  assert.deepEqual(parts.map(part => part.kind), ['text', 'revision', 'revision', 'text']);
  assert.deepEqual(parts[1].revision, { name: 'kadin_v3.png', marked: 'C:\\inbox\\kadin isaretli.png', source: 'C:\\Konsept\\kadin_v3.png', notes: ['1. Ok — Peçe ayrı olsun', 'Üzerine çizim yapıldı.'] });
  assert.deepEqual(parts[2].revision.notes, []); assert.equal(parts[3].text, 'Sonra kaydet.');
  assert.deepEqual(splitRevisions('Görsel revizesi: tek satır, yol yok'), [{ kind: 'text', text: 'Görsel revizesi: tek satır, yol yok' }], 'Not a block without its marked image.');
});
test('the message box shows only the notes; sending gives the agent the marked and the source path again', () => {
  const marked = 'C:\\inbox\\Telefon-1-isaretli.png', source = 'C:\\inbox\\Telefon-1.png';
  const block = revisionBlock({ name: 'Telefon-1.png', marked, source, notes: '1. Alan — Logo giriş ekranındaki gibi olsun' });
  const shown = visibleNotes(block);
  assert.equal(shown, '1. Alan — Logo giriş ekranındaki gibi olsun');
  for (const hidden of [marked, source, 'Görsel revizesi:', 'İşaretli görüntü:', 'Kaynak görsel:']) assert.ok(!shown.includes(hidden), hidden);
  // Typed text around the notes stays where it was; the notes get their heading and both paths back in place.
  const sent = withRevisions(`Şuna bak.\n\n${shown}\n\nSonra kaydet.`, [block]);
  assert.equal(sent, `Şuna bak.\n\n${block}\n\nSonra kaydet.`);
  const [, card] = splitRevisions(sent);
  assert.deepEqual(card.revision, { name: 'Telefon-1.png', marked, source, notes: ['1. Alan — Logo giriş ekranındaki gibi olsun'] }, 'The agent tells the marked image from the source.');
  // Edited or deleted notes: the heading and both paths still go along; an older draft with the whole block is kept as it is.
  const edited = withRevisions('Logoyu büyüt.', [block]);
  assert.ok(edited.includes(`İşaretli görüntü: ${marked}`) && edited.includes(`Kaynak görsel: ${source}`) && !edited.includes('giriş ekranındaki'));
  assert.equal(withRevisions(`Eski taslak\n\n${block}`, [block]), `Eski taslak\n\n${block}`);
  // A revision without notes shows nothing in the box and still reaches the agent.
  const bare = revisionBlock({ name: 'a.png', marked: 'C:\\a-isaretli.png', source: 'C:\\a.png', notes: '' });
  assert.equal(visibleNotes(bare), ''); assert.equal(withRevisions('', [bare]), bare);
  // Notes typed right after other text on the same line still start their own line, so the chat shows a card.
  assert.equal(splitRevisions(withRevisions(`Bak: ${shown}`, [block]))[1].kind, 'revision');
});
