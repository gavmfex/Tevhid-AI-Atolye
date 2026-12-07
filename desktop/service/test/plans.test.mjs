import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Plans, imageType, normalizePlan } from '../plans.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../..');
const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0]);

async function fixture(chat = null) {
  await mkdir(path.join(root, '.cache'), { recursive: true });
  const repo = await mkdtemp(path.join(root, '.cache', 'plans-'));
  const plans = new Plans({ repo, chat });
  await mkdir(plans.root, { recursive: true });
  return { repo, plans, done: () => rm(repo, { recursive: true, force: true }) };
}

test('Plan Ağı: a new plan starts with the ready sections and is listed', async () => {
  const { plans, done } = await fixture();
  try {
    const doc = await plans.create({ title: 'Örnek Oyun', emoji: '🏘️', color: '#22c55e' });
    assert.equal(doc.id, 'ornek-oyun');
    assert.deepEqual(doc.plan.sections.map(item => item.kind), ['board', 'doc', 'cards', 'cards', 'cards', 'cards', 'doc', 'list', 'list', 'list', 'table']);
    assert.equal(doc.plan.sections[0].title, 'Plan Ağı');
    assert.deepEqual(doc.plan.sections[2].levelColumns, ['Seviye', 'Maliyet', 'Süre', 'Kazanç', 'Açılan']);
    const second = await plans.create({ title: 'Örnek Oyun', empty: true });
    assert.equal(second.id, 'ornek-oyun-2');
    assert.deepEqual(second.plan.sections.map(item => item.kind), ['board']);
    const { plans: list } = await plans.list();
    assert.deepEqual(list.map(item => item.id).sort(), ['ornek-oyun', 'ornek-oyun-2']);
    await assert.rejects(plans.create({ title: '  ' }), /ad/i);
  } finally { await done(); }
});

test('Plan Ağı: saving keeps the whole plan and refuses to overwrite a change made meanwhile', async () => {
  const { plans, done } = await fixture();
  try {
    const doc = await plans.create({ title: 'Oyun' });
    const plan = structuredClone(doc.plan);
    const cards = plan.sections.find(item => item.title === 'Binalar');
    cards.cards.push({ id: 'cami', title: 'Cami', values: { tur: 'İbadet' }, gallery: ['gorseller/cami.png'], model: 'modeller/cami.glb', levels: [['1', '100', '1 dk', '+5 yıldız', '']], prompt: 'a small mosque' });
    plan.sections[0].board.items.push({ id: 'a', type: 'image', x: 0, y: 0, w: 300, h: 200, z: 1, src: 'gorseller/cami.png', link: `${cards.id}/cami` }, { id: 'b', type: 'note', x: 400, y: 0, w: 200, h: 200, z: 2, text: 'Giriş' });
    plan.sections[0].board.links.push({ id: 'l', from: 'a', to: 'b' }, { id: 'broken', from: 'a', to: 'missing' });
    const saved = await plans.save(doc.id, { plan, rev: doc.rev });
    assert.ok(saved.rev);
    const again = await plans.read(doc.id);
    assert.equal(again.rev, saved.rev);
    const building = again.plan.sections.find(item => item.title === 'Binalar').cards[0];
    assert.equal(building.title, 'Cami');
    assert.equal(building.model, 'modeller/cami.glb', 'a card keeps its 3D model');
    assert.deepEqual(building.levels, [['1', '100', '1 dk', '+5 yıldız', '']]);
    assert.deepEqual(again.plan.sections[0].board.links.map(item => item.id), ['l'], 'an arrow to a removed item is dropped');
    // An agent writes plan.json by hand; a save based on the old file is refused.
    await new Promise(resolve => setTimeout(resolve, 20));
    await writeFile(path.join(plans.folder(doc.id), 'plan.json'), JSON.stringify({ ...again.plan, summary: 'ajan yazdı' }));
    await assert.rejects(plans.save(doc.id, { plan, rev: saved.rev }), error => error.status === 409);
    assert.equal((await plans.read(doc.id)).plan.summary, 'ajan yazdı');
  } finally { await done(); }
});

test('Plan Ağı: a hand-written plan loads leniently', () => {
  const plan = normalizePlan({ title: 'El yazısı', sections: [{ kind: 'list', title: 'Kurallar', entries: [{ title: 'Reklam yok', text: 'Hiç' }] }, { kind: 'bilinmeyen' }, { kind: 'table', rows: [[1, 2]] }] });
  assert.equal(plan.emoji, '🎮');
  assert.equal(plan.sections.length, 2);
  assert.ok(plan.sections[0].id && plan.sections[0].entries[0].id);
  assert.deepEqual(plan.sections[1].rows, [['1', '2']]);
});

test('Plan Ağı: the idea fields and notes are kept, and a save loses nothing it was given', async () => {
  const { plans, done } = await fixture();
  try {
    const doc = await plans.create({ title: 'Oyun', empty: true });
    const longText = 'Uzun açıklama. '.repeat(400);
    const longId = 'tk-pal-sporsalonu.json.2026-11-03_120104.on';
    const plan = { ...structuredClone(doc.plan),
      idea: { sentence: 'Bir cümle', play: '', look: 'Sıcak Saat', extra: 'atılır' },
      notes: [{ id: 'n1', date: '2026-11-06T12:00:00.000Z', kind: 'karar', text: 'Kamera 36', topic: 'Kamera', card: 'bina/cami' }, { id: 'n2', date: '2026-11-05', kind: 'bilinmeyen', text: 'Not' }, 'bozuk'],
      sections: [...doc.plan.sections,
        { id: 'bina', title: 'Binalar', emoji: '🏠', kind: 'cards', cards: [{ id: 'cami', title: 'Cami', text: longText }] },
        { id: 'liste', title: 'Promptlar', emoji: '📝', kind: 'list', entries: [{ id: longId, title: 'a', text: 'b' }] },
        { id: 'tk-kararlar', title: 'Karar', emoji: '✅', kind: 'table', columns: ['Tarih', 'Konu', 'Karar'], rows: [['2026-11-04', 'Arazi', 'Çim']] }] };
    await plans.save(doc.id, { plan, rev: doc.rev });
    const again = (await plans.read(doc.id)).plan;
    assert.deepEqual(again.idea, { sentence: 'Bir cümle', play: '', look: 'Sıcak Saat' }, 'an emptied field stays empty, an unknown one goes');
    assert.equal(again.notes.length, 2);
    assert.deepEqual(again.notes[0], plan.notes[0]);
    assert.equal(again.notes[1].kind, 'not', 'an unknown kind reads as a note');
    assert.equal(again.sections.find(item => item.id === 'bina').cards[0].text, longText, 'a card keeps its whole description');
    assert.equal(again.sections.find(item => item.id === 'liste').entries[0].id, longId, 'a long id is not cut');
    assert.deepEqual(again.sections.find(item => item.id === 'tk-kararlar').rows, [['2026-11-04', 'Arazi', 'Çim']]);
    // A plan without them stays without them.
    const plain = normalizePlan({ title: 'Sade', sections: [] });
    assert.ok(!('idea' in plain) && !('notes' in plain));
  } finally { await done(); }
});

test('Plan Ağı: the road is kept in order, bounded, and a stale current falls on a real stop', async () => {
  const { plans, done } = await fixture();
  try {
    const doc = await plans.create({ title: 'Oyun', empty: true });
    const road = { current: 'b', stops: [{ id: 'a', title: 'Arazi', done: true }, { id: 'b', title: 'Binalar', done: false, branch: [{ id: 'm', title: 'Mescit', done: true }, { id: 'e', title: 'Evler', done: false }] }, { id: 'c', title: 'Yayın', done: false }] };
    await plans.save(doc.id, { plan: { ...doc.plan, road }, rev: doc.rev });
    assert.deepEqual((await plans.read(doc.id)).plan.road, road);
    const fixed = normalizePlan({ road: { current: 'yok', stops: [{ id: 'a', title: 'A', done: true, extra: 1 }, { title: 'B', done: 'evet', branch: [] }, 'bozuk'] } }).road;
    assert.equal(fixed.stops.length, 2);
    assert.equal(fixed.current, fixed.stops[1].id, 'an unknown current falls on the first open stop');
    assert.equal(fixed.stops[1].done, false);
    assert.ok(fixed.stops[1].id && !('branch' in fixed.stops[1]) && !('extra' in fixed.stops[0]));
    assert.equal(normalizePlan({ road: { current: 'a', stops: [] } }).road, undefined, 'an empty road is not stored');
    assert.ok(!('road' in normalizePlan({ title: 'Sade' })), 'a plan without a road stays without one');
    assert.equal(normalizePlan({ road: { stops: Array.from({ length: 900 }, (_, index) => ({ id: `s${index}`, title: 'x'.repeat(500) })) } }).road.stops[0].title.length, 120);
  } finally { await done(); }
});

test('Plan Ağı: the format notes reach agents, and follow the format when it changes', async () => {
  const { plans, done } = await fixture();
  try {
    await plans.init();
    const readme = path.join(plans.root, 'README.md');
    assert.match(await readFile(readme, 'utf8'), /"idea"/);
    assert.match(await readFile(readme, 'utf8'), /"notes"/);
    await writeFile(readme, 'eski biçim');
    plans.close();
    await plans.init();
    assert.match(await readFile(readme, 'utf8'), /"idea"/);
    plans.close();
  } finally { await done(); }
});

test('Plan Ağı: pictures are stored by what they are, removal goes to the bin, ask opens a chat', async () => {
  const asked = [];
  const { repo, plans, done } = await fixture(async value => { asked.push(value); return { chat: 'c1' }; });
  try {
    const doc = await plans.create({ title: 'Resimli' });
    assert.equal(imageType(png), 'png');
    assert.equal(imageType(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>')), 'svg');
    const { file } = await plans.putImage(doc.id, 'Konsept Çizim.jpeg', png);
    assert.match(file, /^gorseller\/konsept-cizim-[0-9a-f]{6}\.png$/);
    assert.deepEqual(await readFile(path.join(plans.folder(doc.id), file)), png);
    await assert.rejects(plans.putImage(doc.id, 'not.png', Buffer.from('hello')), /resim/i);
    await assert.rejects(plans.read('../etc'), error => error.status === 404);

    const section = doc.plan.sections.find(item => item.title === 'Promptlar');
    assert.deepEqual(await plans.ask(doc.id, { text: 'Beş prompt yaz', agent: 'codex', section: section.id }), { chat: 'c1' });
    assert.equal(asked[0].agent, 'codex');
    assert.match(asked[0].prompt, /Promptlar/);
    assert.match(asked[0].prompt, /plan\.json/);

    await plans.remove(doc.id);
    assert.deepEqual((await plans.list()).plans, []);
    assert.equal((await readdir(path.join(repo, '.atolye-durum', 'plan-cop'))).length, 1);
  } finally { await done(); }
});
