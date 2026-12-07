import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Sessions } from '../sessions.mjs';
import { isCustomFlag, isCustomStatus, knownCustomMark, labelsFromIssue, mergeChatTags, normalizeChatTags, validChatLabels } from '../chat-labels.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

test('a first run gets the starting groups, labels and views, with the agent row and the plain list', () => {
  const tags = normalizeChatTags(undefined);
  assert.equal(tags.top, 'agent');
  assert.equal(tags.list, 'off');
  assert.equal(tags.topNames, true);
  assert.equal(tags.listNames, true);
  assert.deepEqual(tags.groups.map(group => group.id), ['priority', 'area', 'kind', 'topic', 'note']);
  assert.equal(tags.labels.filter(label => label.group === 'area').length, 12);
  assert.equal(tags.labels.filter(label => label.group === 'topic').length, 0, 'topics belong to the user');
  assert.equal(tags.views.length, 3);
});

test('label names migrate as visible and can be saved independently in each panel', () => {
  const older = normalizeChatTags({ top: 'strip', list: 'chips' });
  const hiddenTop = mergeChatTags(older, { topNames: false }).next;
  assert.equal(hiddenTop.topNames, false);
  assert.equal(hiddenTop.listNames, true);
  const bothHidden = mergeChatTags(hiddenTop, { listNames: false }).next;
  const restored = normalizeChatTags(JSON.parse(JSON.stringify(bothHidden)));
  assert.equal(restored.topNames, false);
  assert.equal(restored.listNames, false);
  assert.equal(restored.top, 'strip');
  assert.equal(restored.list, 'chips');
  assert.deepEqual(restored.labels, older.labels);
  const shownTop = mergeChatTags(restored, { topNames: true }).next;
  assert.equal(shownTop.topNames, true);
  assert.equal(shownTop.listNames, false);
});

test('saved values are cleaned, and the starting groups cannot be removed', () => {
  const tags = normalizeChatTags({
    top: 'nonsense', list: 'chips', listGroups: ['area', 'gone'],
    groups: [{ id: 'g1', name: ' Platform ', glyph: 'phone', multi: true }, { id: 'g1', name: 'twice' }, { id: 'bad id', name: 'x' }, { id: 'topic', name: 'Konu', multi: false }],
    labels: [{ id: 'l1', group: 'g1', name: 'Telefon', glyph: '<svg>', color: 'plaid' }, { id: 'l2', group: 'missing', name: 'x' }, { id: 'l3', group: 'g1', name: '  ' }],
    views: [{ id: 'v1', name: 'Mine', filters: { g1: ['l1', 'l1', 3], empty: [], odd: 'x' } }],
  });
  assert.equal(tags.top, 'agent');
  assert.equal(normalizeChatTags({ top: 'summary' }).top, 'agent', 'the view that was removed falls back');
  assert.equal(tags.list, 'chips');
  assert.deepEqual(tags.listGroups, ['area']);
  assert.deepEqual(tags.groups[0], { id: 'g1', name: 'Platform', glyph: 'phone', multi: true });
  assert.equal(tags.groups.find(group => group.id === 'topic').multi, true, 'a chat can always have several topics');
  assert.ok(['priority', 'area', 'kind', 'note'].every(id => tags.groups.some(group => group.id === id)));
  assert.deepEqual(tags.labels, [{ id: 'l1', group: 'g1', name: 'Telefon', glyph: 'tag', color: 'muted' }]);
  assert.deepEqual(tags.views[0].filters, { g1: ['l1'] });
});

test('a group that takes one label keeps the last one; unknown labels are dropped', () => {
  const tags = normalizeChatTags(undefined);
  assert.deepEqual(validChatLabels(['concept', 'model', 'nope', 'decision', 'reuse'], tags), ['model', 'decision', 'reuse']);
  assert.deepEqual(validChatLabels('x', tags), []);
});

test('removing labels tells which ones left and takes them out of saved views', () => {
  const current = normalizeChatTags(undefined);
  const { next, removed } = mergeChatTags(current, { labels: current.labels.filter(label => label.id !== 'urgent' && label.id !== 'high' && label.id !== 'concept') });
  assert.deepEqual(removed.sort(), ['concept', 'high', 'urgent']);
  const urgent = next.views.find(view => view.id === 'urgent');
  assert.deepEqual(urgent.filters, {});
  assert.deepEqual(next.views.find(view => view.id === 'art').filters.area, ['model', 'material']);
  assert.equal(mergeChatTags(current, { top: 'strip' }).next.top, 'strip');
  assert.deepEqual(mergeChatTags(current, { top: 'strip' }).removed, []);
});

test('a chat from a to-do item carries its priority and matching labels', () => {
  const tags = normalizeChatTags(undefined);
  const issueLabels = [{ id: 'hata', name: 'Hata' }, { id: 'tasarim', name: 'Tasarım' }, { id: 'yok', name: 'Bilinmeyen' }];
  const names = (values, list = tags) => values.map(id => list.labels.find(label => label.id === id).id);
  assert.deepEqual(names(labelsFromIssue({ priority: 1, labels: ['tasarim', 'yok'] }, issueLabels, tags)), ['urgent', 'ui']);
  assert.deepEqual(labelsFromIssue({ priority: 3, labels: [] }, issueLabels, tags), [], 'medium stays empty');
  assert.deepEqual(labelsFromIssue({ priority: 0 }, issueLabels, tags), []);
  const archived = { ...tags, labels: tags.labels.map(label => label.id === 'urgent' ? { ...label, archived: true } : label) };
  assert.deepEqual(labelsFromIssue({ priority: 1 }, issueLabels, archived), [], 'an archived label is not given to a new chat');
});

test('labels and the two later review states live on the chat, and leave it with the catalog', async () => {
  await mkdir(path.join(root, '.cache'), { recursive: true });
  const repo = await mkdtemp(path.join(root, '.cache', 'chat-labels-'));
  const state = path.join(repo, 'state');
  await mkdir(state);
  await writeFile(path.join(state, 'sessions.json'), JSON.stringify([
    { id: 'old', name: 'Eski sohbet', agent: 'claude', view: 'gui', open: false },
    { id: 'kept', name: 'Etiketli', agent: 'codex', view: 'gui', open: false, labels: ['model', 'decision', 7], mark: 'blocked' },
  ]));
  const sessions = await new Sessions(repo, state).init();
  try {
    assert.deepEqual(sessions.list().find(chat => chat.id === 'old').labels, []);
    assert.deepEqual(sessions.list().find(chat => chat.id === 'kept').labels, ['model', 'decision']);
    assert.equal(sessions.get('kept').mark, 'blocked');
    assert.equal(sessions.mark('old', 'dropped').mark, 'dropped');
    assert.deepEqual(sessions.setLabels('old', ['urgent']).labels, ['urgent']);
    assert.equal(sessions.get('old').mark, 'dropped', 'labels do not touch the review state');
    sessions.dropLabels(['decision', 'urgent']);
    assert.deepEqual(sessions.get('kept').labels, ['model']);
    assert.deepEqual(sessions.get('old').labels, []);
    sessions.setLabels('old', ['reuse']);
  } finally { await sessions.close(); }
  const restored = await new Sessions(repo, state).init();
  try {
    assert.deepEqual(restored.list().find(chat => chat.id === 'old').labels, ['reuse']);
    assert.equal(restored.get('old').mark, 'dropped');
  } finally { await restored.close(); }
});

test('review and flag presentation survives saves without changing IDs, labels or saved filters', () => {
  const before = normalizeChatTags(undefined);
  assert.deepEqual(before.marks, {});
  const { next, removed } = mergeChatTags(before, { marks: {
    red: { name: ' Yeniden bak ', glyph: 'wrench', color: 'purple', id: 'green', tag: true },
    blue: { name: 'Gözde', glyph: 'heart', color: 'pink' },
    unknown: { name: 'Not a review state' },
    green: { name: ' ', glyph: '<svg>', color: 'invalid' },
    yellow: null,
  } });
  assert.deepEqual(next.marks, { red: { name: 'Yeniden bak', glyph: 'wrench', color: 'purple' }, blue: { name: 'Gözde', glyph: 'heart', color: 'pink' } });
  assert.deepEqual(removed, []);
  assert.deepEqual(next.views, before.views);
  assert.deepEqual(next.labels, before.labels);
  const restored = normalizeChatTags(JSON.parse(JSON.stringify(mergeChatTags(next, { listNames: false }).next)));
  assert.deepEqual(restored.marks, next.marks);
  const reset = mergeChatTags(restored, { marks: { blue: restored.marks.blue } }).next;
  assert.deepEqual(reset.marks, { blue: next.marks.blue });
  assert.equal(normalizeChatTags({ marks: { red: { name: 'x'.repeat(80) } } }).marks.red.name.length, 32);
});

test('the user\'s own statuses and flags stay valid, leave saved views when deleted and never pose as another kind', () => {
  const before = normalizeChatTags(undefined);
  assert.deepEqual(before.customMarks, []);
  const added = mergeChatTags(before, { customMarks: [
    { id: 'ms-a', name: ' Bekliyor ', glyph: 'clock', color: 'pink', tag: true },
    { id: 'mf-b', name: 'Favori', glyph: '<svg>', color: 'invalid', archived: true },
    { id: 'ms-a', name: 'Aynı kimlik' }, { id: 'green', name: 'Yerleşik' }, { id: 'ms-c', name: ' ' },
  ] }).next;
  assert.deepEqual(added.customMarks, [{ id: 'ms-a', name: 'Bekliyor', glyph: 'clock', color: 'pink' }, { id: 'mf-b', name: 'Favori', glyph: 'tag', color: 'muted', archived: true }]);
  assert.deepEqual(normalizeChatTags(JSON.parse(JSON.stringify(added))).customMarks, added.customMarks);
  assert.equal(isCustomStatus('ms-a'), true);
  assert.equal(isCustomStatus('mf-b'), false);
  assert.equal(isCustomFlag('mf-b'), true);
  assert.equal(knownCustomMark('ms-z', added), false);
  const viewed = { ...added, views: [{ id: 'v', name: 'Görünüm', filters: { status: ['ms-a'], flag: ['blue', 'mf-b'] } }] };
  const { next, removed } = mergeChatTags(viewed, { customMarks: [] });
  assert.deepEqual(removed, ['ms-a', 'mf-b']);
  assert.deepEqual(next.views[0].filters, { flag: ['blue'] });
});

test('top groups and compact layout migrate, persist independently and follow new or removed groups', () => {
  const first = normalizeChatTags();
  assert.equal(first.topCompact, false);
  assert.deepEqual(first.topGroups, first.groups.map(group => group.id));
  const chosen = mergeChatTags(first, { topGroups: ['area', 'note', 'area', 'missing'], topCompact: true }).next;
  assert.deepEqual(chosen.topGroups, ['area', 'note']);
  assert.deepEqual(chosen.listGroups, first.listGroups);
  const listChange = mergeChatTags(chosen, { listGroups: ['priority'] }).next;
  assert.deepEqual(listChange.topGroups, ['area', 'note']);
  assert.equal(listChange.topCompact, true);
  const added = mergeChatTags(listChange, { groups: [...listChange.groups, { id: 'custom', name: 'Platform', glyph: 'phone' }] }).next;
  assert.deepEqual(added.topGroups, ['area', 'note', 'custom']);
  const hiddenAll = mergeChatTags(added, { topGroups: [] }).next;
  assert.deepEqual(normalizeChatTags(JSON.parse(JSON.stringify(hiddenAll))).topGroups, []);
  assert.deepEqual(mergeChatTags(added, { groups: first.groups }).next.topGroups, ['area', 'note']);
  assert.equal(normalizeChatTags({ topCompact: 'true' }).topCompact, false);
  assert.deepEqual(added.labels, first.labels);
});
