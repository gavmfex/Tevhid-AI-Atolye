import test from 'node:test';
import assert from 'node:assert/strict';
import { closingReport } from '../closing-report.mjs';

test('a closing report gathers what the closed chats did, their files, time and cost', async () => {
  const chats = [
    { id: 'a', name: 'Menü', firstPrompt: 'Ana menüyü  yap', createdAt: '2026-10-15T10:00:00.000Z', result: { summary: ['Menü eklendi.', 'İkonlar yerleşti'] }, spend: { ms: 60000, usd: 0.2, tokens: 1000, turns: 2 } },
    { id: 'b', name: 'Ses', firstPrompt: 'Sesleri ekle', createdAt: '2026-10-15T09:00:00.000Z', preview: 'Sesler  eklendi', spend: null },
  ];
  const files = { a: [{ path: 'Assets/menu.cs', status: 'A' }, { path: 'Assets/ui.png', status: 'M' }], b: [{ path: 'Assets/menu.cs', status: 'M' }] };
  const report = await closingReport(chats, async chat => { if (chat.id === 'c') throw new Error('no project'); return files[chat.id]; });
  assert.deepEqual(report.chats.map(chat => [chat.id, chat.asked, chat.done, chat.files]), [['a', 'Ana menüyü yap', ['Menü eklendi.', 'İkonlar yerleşti'], 2], ['b', 'Sesleri ekle', ['Sesler eklendi'], 1]]);
  assert.deepEqual(report.files, [{ path: 'Assets/menu.cs', status: 'A' }, { path: 'Assets/ui.png', status: 'M' }]);
  assert.equal(report.fileCount, 2);
  assert.deepEqual(report.spend, { ms: 60000, usd: 0.2, tokens: 1000, turns: 2 });
  assert.ok(report.elapsedMs >= Date.parse(report.at) - Date.parse('2026-10-15T09:00:00.000Z') - 1);
  // The report the agent gave in its last answer is what was done, as it said it (no AI call).
  const told = await closingReport([chats[0]], async () => [], async () => 'Yapılanlar:\n- **Menü** eklendi.\n\n2. Testler geçti.');
  assert.deepEqual(told.chats[0].done, ['Yapılanlar:', 'Menü eklendi.', 'Testler geçti.']);
  // A chat whose files cannot be read still gets its line.
  assert.deepEqual((await closingReport([{ id: 'c', name: 'X' }], async () => { throw new Error('no project'); })).chats[0].files, 0);
});
