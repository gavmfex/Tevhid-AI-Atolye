import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Issues } from '../issues.mjs';

// Sub-issues (parentId) and waiting (blockedBy): validation, loops, delete/restore and old data.
const dirs = [];
const folder = async () => { const dir = await mkdtemp(path.join(os.tmpdir(), 'issues-rel-')); dirs.push(dir); return dir; };
const made = [];
const make = async (dir) => { const issues = await new Issues({ stateDir: dir || await folder() }).init(); made.push(issues); return issues; };
test.after(async () => { await Promise.all(made.map(issues => issues.writes)); await Promise.all(dirs.map(dir => rm(dir, { recursive: true, force: true, maxRetries: 5 }))); });

test('a parent and waited-for issues are set, cleared and logged; unknown ids are dropped', async () => {
  const issues = await make();
  const a = issues.create({ title: 'Ana iş' }), b = issues.create({ title: 'Alt iş', parentId: a.id }), c = issues.create({ title: 'Ses' });
  assert.equal(a.parentId, ''); assert.deepEqual(a.blockedBy, []);
  assert.equal(b.parentId, a.id);
  issues.update(c.id, { blockedBy: [a.id, b.id, a.id, 'yok', c.id] });
  assert.deepEqual(c.blockedBy, [a.id, b.id]);
  assert.equal(c.activity.at(-1).kind, 'blockedBy');
  issues.update(b.id, { parentId: 'yok' });
  assert.equal(b.parentId, '');
  assert.deepEqual(b.activity.at(-1), { at: b.activity.at(-1).at, kind: 'parent', from: a.id, to: null, by: 'user' });
  issues.update(b.id, { parentId: a.id });
  issues.update(b.id, { parentId: null });
  assert.equal(b.parentId, '');
  issues.update(c.id, { blockedBy: [] });
  assert.deepEqual(c.blockedBy, []);
  assert.throws(() => issues.update(c.id, { blockedBy: 'a' }));
  // Bulk edits never touch relations.
  issues.update(b.id, { parentId: a.id });
  issues.bulk([b.id], { parentId: '', blockedBy: [c.id], priority: 2 });
  assert.equal(b.parentId, a.id); assert.deepEqual(b.blockedBy, []); assert.equal(b.priority, 2);
});

test('loops are refused: own parent, a parent under the issue, waiting in a circle', async () => {
  const issues = await make();
  const a = issues.create({ title: 'A' }), b = issues.create({ title: 'B', parentId: a.id }), c = issues.create({ title: 'C', parentId: b.id });
  assert.throws(() => issues.update(a.id, { parentId: a.id }), /kendi|own/);
  assert.throws(() => issues.update(a.id, { parentId: c.id }), /döngü|loop/);
  assert.equal(a.parentId, '');
  issues.update(a.id, { blockedBy: [a.id] });
  assert.deepEqual(a.blockedBy, [], 'waiting for itself is dropped');
  issues.update(b.id, { blockedBy: [a.id] });
  issues.update(c.id, { blockedBy: [b.id] });
  assert.throws(() => issues.update(a.id, { blockedBy: [c.id] }), /döngü|loop/);
  assert.deepEqual(a.blockedBy, []);
});

test('deleting unlinks sub-issues and waiting issues; restoring links them back', async () => {
  const issues = await make();
  const a = issues.create({ title: 'A' }), b = issues.create({ title: 'B', parentId: a.id }), c = issues.create({ title: 'C', blockedBy: [a.id, b.id] });
  issues.remove([a.id]);
  assert.equal(b.parentId, '');
  assert.deepEqual(c.blockedBy, [b.id]);
  assert.ok(!issues.list().issues.some(item => item.id === a.id));
  issues.restore([a.id]);
  assert.equal(b.parentId, a.id);
  assert.deepEqual(c.blockedBy, [b.id, a.id]);
  assert.equal(a.unlinked, undefined);
  // A link that would now make a loop is not put back.
  const p = issues.create({ title: 'P' });
  issues.update(a.id, { parentId: p.id });
  issues.remove([a.id]);
  issues.update(p.id, { parentId: b.id });
  issues.restore([a.id]);
  assert.equal(a.parentId, p.id);
  assert.equal(b.parentId, '', 'b stays loose: under a it would be its own ancestor');
  assert.deepEqual(c.blockedBy, [b.id, a.id]);
});

test('issues saved before relations load with none; broken links are dropped', async () => {
  const dir = await folder();
  await writeFile(path.join(dir, 'issues.json'), JSON.stringify({ next: 5, labels: [], issues: [
    { id: 'eski1', number: 1, title: 'Eski', status: 'todo', priority: 0, projectId: '', assignee: '', labels: [], sortOrder: 0, createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', completedAt: null, chats: [], activity: [] },
    { id: 'eski2', number: 2, title: 'Yetim', status: 'todo', priority: 0, projectId: '', assignee: '', labels: [], parentId: 'silinmis', blockedBy: ['eski1', 'silinmis', 'eski2'], sortOrder: 0, createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', completedAt: null, chats: [], activity: [] },
    { id: 'dong1', number: 3, title: 'Döngü 1', status: 'todo', priority: 0, projectId: '', assignee: '', labels: [], parentId: 'dong2', sortOrder: 0, createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', completedAt: null, chats: [], activity: [] },
    { id: 'dong2', number: 4, title: 'Döngü 2', status: 'todo', priority: 0, projectId: '', assignee: '', labels: [], parentId: 'dong1', sortOrder: 0, createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', completedAt: null, chats: [], activity: [] },
  ] }));
  const issues = await make(dir);
  const [old, orphan, loop1, loop2] = issues.list().issues;
  assert.equal(old.parentId, ''); assert.deepEqual(old.blockedBy, []);
  assert.equal(orphan.parentId, ''); assert.deepEqual(orphan.blockedBy, ['eski1']);
  assert.ok(!(loop1.parentId && loop2.parentId), 'the hand-written loop is broken');
  issues.update(old.id, { parentId: orphan.id });
  assert.equal(old.parentId, orphan.id);
});
