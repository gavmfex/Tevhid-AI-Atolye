import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createService } from '../server.mjs';
import { parsePrompts, formatPrompts } from '../prompts.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

test('the prompt library starts with Turkish examples, stays editable Markdown and round-trips', async () => {
  await mkdir(path.join(root, '.cache'), { recursive: true });
  const repo = await mkdtemp(path.join(root, '.cache', 'prompts-test-'));
  await mkdir(path.join(repo, 'ui')); await writeFile(path.join(repo, 'ui', 'index.html'), '<html>Test</html>');
  const service = await createService({ repo, uiDir: path.join(repo, 'ui') });
  const call = async (body, method = body ? 'POST' : 'GET') => {
    const response = await fetch(service.origin + '/api/prompts', { method, headers: { Authorization: `Bearer ${service.token}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    return { status: response.status, data: await response.json() };
  };
  try {
    const first = (await call()).data;
    assert.ok(first.groups.some(group => group.name === 'Unity'));
    assert.ok(first.groups.flatMap(group => group.prompts).some(prompt => prompt.title === 'Konsol hatalarını düzelt'));
    const file = path.join(repo, 'context', 'hazir-komutlar.md');
    assert.match(await readFile(file, 'utf8'), /^<!-- Hazır komutlar/);

    const added = await call({ group: 'unity', title: 'Sahneyi kur', text: 'Tüm sahneleri kur.\nSonra testleri çalıştır.' });
    assert.equal(added.status, 201); assert.equal(added.data.id, 'unity/sahneyi-kur');
    let groups = (await call()).data.groups;
    assert.equal(groups.filter(group => group.name.toLowerCase() === 'unity').length, 1, 'An existing group is reused regardless of case.');
    assert.equal(groups.find(group => group.name === 'Unity').prompts.at(-1).text, 'Tüm sahneleri kur.\nSonra testleri çalıştır.');

    assert.equal((await call({ group: 'Unity', title: 'Sahneyi kur', text: 'Güncel metin.' })).data.text, 'Güncel metin.');
    assert.equal((await call()).data.groups.find(group => group.name === 'Unity').prompts.filter(prompt => prompt.title === 'Sahneyi kur').length, 1, 'Same name updates instead of duplicating.');
    assert.equal((await call({ title: '', text: 'x' })).status, 400);
    assert.equal((await call({ title: 'Başlık', text: '# kırık' })).status, 400);

    assert.equal((await call({ id: 'unity/sahneyi-kur' }, 'DELETE')).status, 200);
    assert.equal((await call({ id: 'unity/sahneyi-kur' }, 'DELETE')).status, 400);

    // A hand-edited file is read back as written.
    await writeFile(file, '# Kendi\n\n## İlk\n\nMetin bir.\n\n## Boş\n\n# Diğer\n## İkinci\nİki satır\nvar.\n');
    groups = (await call()).data.groups;
    assert.deepEqual(groups.map(group => [group.name, group.prompts.map(prompt => prompt.title)]), [['Kendi', ['İlk']], ['Diğer', ['İkinci']]]);
    assert.deepEqual(parsePrompts(formatPrompts(groups)), groups);
  } finally { await service.close(); }
});
