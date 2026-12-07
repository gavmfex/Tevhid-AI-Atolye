// The To-do screen's own lists and live chat state: "+ List" saves the tab, filters and a time window under
// a name, its tab brings them back after a built-in tab, and an item whose chat waits for the user shows it
// on its row and its page. Run after a UI build.
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createService } from '../server.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../..');
const shots = process.env.ATOLYE_EVIDENCE_DIR ? path.resolve(process.env.ATOLYE_EVIDENCE_DIR) : null;
await mkdir(path.join(root, '.cache'), { recursive: true });
const base = await mkdtemp(path.join(root, '.cache/issues-lists-ui-'));
const repo = path.join(base, 'repo'), home = path.join(base, 'home'), game = path.join(base, 'Oyun');
await mkdir(path.join(repo, 'workspace'), { recursive: true }); await mkdir(game, { recursive: true });
await writeFile(path.join(repo, 'workspace/workspace.json'), JSON.stringify({ entities: [{ id: 'proje-oyun', title: 'Müslimo', type: 'standalone', folder: 'projeler/oyun', steps: [], project: { path: game, kind: 'unity' } }] }));
const service = await createService({ repo, uiDir: path.join(root, 'dist'), stateDir: path.join(base, 'state'), mcpOptions: { home, env: { CODEX_HOME: path.join(home, '.codex') } }, guiBinary: () => ({ file: process.execPath, args: [path.join(here, 'fake-claude.mjs')] }) });
const call = (route, data) => fetch(service.origin + '/api' + route, { method: data ? 'POST' : 'GET', headers: { Authorization: `Bearer ${service.token}`, 'Content-Type': 'application/json' }, body: data ? JSON.stringify(data) : undefined }).then(response => response.json());

let browser;
try {
  await call('/issues', { title: 'Kayıt sistemi', projectId: 'proje-oyun', labels: ['ozellik'] });
  await call('/issues', { title: 'Zıplama sesi', projectId: 'proje-oyun', labels: ['hata'] });
  const sent = await call('/issues', { title: 'Menü düğmesi', projectId: 'proje-oyun' });
  const { chat } = await call(`/issues/${sent.id}/send`, { assignee: 'agent:claude' });

  browser = await chromium.launch({ headless: true, channel: process.env.ATOLYE_TEST_BROWSER || 'msedge' });
  const tab = await browser.newPage({ viewport: { width: 1500, height: 900 } });
  await tab.goto(service.urls.workspace);
  await tab.evaluate(() => { location.hash = '#/proje-oyun/yapilacaklar' });
  const row = title => tab.locator('.lin-row', { hasText: title });
  await row('Zıplama sesi').waitFor();

  // The fake AI asks for permission: its item says on its row that it waits for the user.
  await row('Menü düğmesi').locator('.lin-live.waiting').waitFor({ timeout: 15000 });
  await row('Menü düğmesi').locator('.lin-title').click();
  const panel = tab.locator('.lin-live-panel');
  await panel.waitFor();
  assert.match(await panel.locator('h3').innerText(), /Seni bekliyor/);
  if (shots) { await mkdir(shots, { recursive: true }); await tab.screenshot({ path: path.join(shots, 'yapilacaklar-canli-durum.png') }); }
  await tab.keyboard.press('Escape');
  assert.ok(chat);

  // Filter by a label, then save it as "Hatalar" for this week.
  await tab.evaluate(() => { location.hash = '#/proje-oyun/yapilacaklar' });
  await tab.locator('.lin-list-add').click();
  const form = tab.locator('.lin-list-save');
  await form.locator('input').first().fill('Bu hafta');
  await form.locator('.lin-list-when', { hasText: 'Bu hafta dokunulanlar' }).click();
  if (shots) await tab.screenshot({ path: path.join(shots, 'yapilacaklar-liste-kaydet.png') });
  await form.locator('button[type=submit]').click();
  const saved = tab.locator('.lin-list-tab', { hasText: 'Bu hafta' });
  await saved.waitFor();
  assert.match(await saved.getAttribute('class'), /active/, 'the new list is in force');
  assert.equal(await tab.locator('.lin-filter-chip', { hasText: 'Bu hafta dokunulanlar' }).count(), 1, 'its time window shows as a chip');
  assert.equal((await call('/issues')).lists.length, 1, 'kept by the service');

  // A built-in tab leaves the list; its tab brings it back.
  await tab.locator('.lin-views button', { hasText: 'Aktif' }).click();
  assert.doesNotMatch(await saved.getAttribute('class'), /active/);
  await saved.locator('button').first().click();
  assert.match(await saved.getAttribute('class'), /active/);
  if (shots) await tab.screenshot({ path: path.join(shots, 'yapilacaklar-kayitli-liste.png') });

  // Deleting it removes the tab and the stored list.
  await saved.locator('.lin-list-x').click();
  await saved.waitFor({ state: 'detached' });
  assert.equal((await call('/issues')).lists.length, 0);
  console.log('Issues lists UI: ok');
} finally {
  await browser?.close();
  await service.close();
}
