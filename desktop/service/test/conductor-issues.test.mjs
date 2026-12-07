import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Issues } from '../issues.mjs';
import { conductorMessage, conductorRunner, conductorTools } from '../conductor.mjs';

// Beyin's to-do tools (2026-11-10): it reads the list and moves an item's status or leaves a note, through the
// same Issues the screen uses, and cannot delete.
const setup = async () => {
  const stateDir = await mkdtemp(path.join(os.tmpdir(), 'conductor-issues-'));
  const issues = await new Issues({ stateDir }).init();
  const run = conductorRunner({ sessions: {}, createChat: null, briefChat: null, follow: null, taskTitle: text => text, issues, projectList: async () => [{ id: 'proje-kasaba', title: 'Örnek Oyun' }] });
  return { stateDir, issues, call: (name, args = {}) => run({ id: 'beyin', name: 'Beyin', conductor: true }, name, args) };
};

test('list_issues shows open items by default and filters by project and status', async () => {
  const { issues, call } = await setup();
  const open = issues.create({ title: 'Kapı modeli', description: 'Uzun   açıklama\nikinci satır', projectId: 'proje-kasaba' });
  issues.create({ title: 'Bitmiş iş', status: 'done', projectId: 'proje-kasaba' });
  const workshop = issues.create({ title: 'Atölye işi', status: 'backlog' });
  const sub = issues.create({ title: 'Alt iş', projectId: 'proje-kasaba', parentId: open.id, suggested: true });

  const all = await call('list_issues');
  assert.deepEqual(all.map(item => item.key), [`TOA-${sub.number}`, `TOA-${workshop.number}`, `TOA-${open.number}`], 'Newest first, done and canceled left out.');
  const door = all.find(item => item.key === `TOA-${open.number}`);
  assert.deepEqual(door, { key: `TOA-${open.number}`, title: 'Kapı modeli', status: 'todo', project: 'Örnek Oyun', projectId: 'proje-kasaba', description: 'Uzun açıklama ikinci satır' });
  assert.equal(all.find(item => item.title === 'Alt iş').parent, `TOA-${open.number}`);
  assert.equal(all.find(item => item.title === 'Alt iş').suggested, true);

  assert.deepEqual((await call('list_issues', { project: 'Örnek Oyun', status: ['done'] })).map(item => item.title), ['Bitmiş iş'], 'A project by its title, a status filter.');
  assert.deepEqual((await call('list_issues', { project: 'proje-kasaba' })).map(item => item.title), ['Alt iş', 'Kapı modeli']);
  assert.deepEqual((await call('list_issues', { project: 'workshop' })).map(item => item.title), ['Atölye işi'], 'Items without a project.');
  issues.create({ title: 'Uzun', description: 'x'.repeat(500) });
  assert.ok((await call('list_issues')).every(item => item.description.length <= 200), 'Descriptions are short.');
});

test('update_issue sets a status and adds a note, recorded as Beyin and saved like a change by hand', async () => {
  const { stateDir, issues, call } = await setup();
  const item = issues.create({ title: 'Kapı modeli', projectId: 'proje-kasaba' });
  let broadcasts = 0, finished = 0;
  issues.on('changed', () => broadcasts++);
  issues.on('finished', () => finished++);

  const after = await call('update_issue', { key: `TOA-${item.number}`, status: 'in_review', note: '  Kapı modeli Unity\'ye girdi.  ' });
  assert.equal(after.status, 'in_review');
  assert.equal(issues.get(item.id).status, 'in_review');
  assert.deepEqual(issues.get(item.id).notes.map(note => [note.by, note.text]), [['beyin', "Kapı modeli Unity'ye girdi."]]);
  assert.deepEqual(issues.get(item.id).activity.slice(-2).map(entry => [entry.kind, entry.by]), [['status', 'beyin'], ['note', 'beyin']]);
  assert.ok(broadcasts >= 2, 'The screen hears about it as about a change by hand.');

  await call('update_issue', { key: String(item.number), status: 'done' });
  assert.equal(finished, 1, 'Done takes its chats off the work net, as by hand.');
  assert.ok(issues.get(item.id).completedAt);
  await call('update_issue', { key: item.id, note: 'İkinci not' });
  assert.equal(issues.get(item.id).notes.length, 2);
  await issues.writes;
  const saved = JSON.parse(await readFile(path.join(stateDir, 'issues.json'), 'utf8'));
  assert.equal(saved.issues[0].notes.length, 2, 'Notes are kept in the list file.');

  await assert.rejects(call('update_issue', { key: 'TOA-999', status: 'todo' }), /not found|bulunamadı/);
  await assert.rejects(call('update_issue', { key: `TOA-${item.number}` }), /status or a note|durum ya da not/);
  await assert.rejects(call('update_issue', { key: `TOA-${item.number}`, status: 'deleted' }), /Unknown status|Bilinmeyen durum/);
  issues.remove(item.id);
  await assert.rejects(call('update_issue', { key: `TOA-${item.number}`, note: 'çöpte' }), /not found|bulunamadı/, 'An item in the trash is not touched.');
});

test('there is no tool to delete or create items', async () => {
  const names = conductorTools.map(item => item.name);
  assert.ok(names.includes('list_issues') && names.includes('update_issue'));
  // delete_chat (2026-11-24) deletes chats into the chat trash; no tool deletes or creates to-do items.
  assert.ok(!names.filter(name => name !== 'delete_chat').some(name => /delete|remove|create_issue|add_issue/.test(name)));
  const answer = await conductorMessage({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'delete_issue', arguments: { key: 'TOA-1' } } }, { refusal: () => null, run: async () => 'ran' });
  assert.equal(answer.result.isError, true);
  // Notes are capped, so the file stays small.
  const { issues } = await setup();
  const item = issues.create({ title: 'Çok not' });
  for (let n = 0; n < 60; n++) issues.note(item.id, `not ${n}`, 'beyin');
  assert.equal(issues.get(item.id).notes.length, 50);
  assert.equal(issues.get(item.id).notes.at(-1).text, 'not 59');
});
