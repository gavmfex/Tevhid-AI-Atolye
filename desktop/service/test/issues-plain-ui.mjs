// A to-do suggestion's plain note: one line under its row, and on top of its panel with the technical text folded
// below; clicking the technical text edits it. A suggestion with no note looks as before. Run after a UI build.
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
const base = await mkdtemp(path.join(root, '.cache/issues-plain-ui-'));
const repo = path.join(base, 'repo'), home = path.join(base, 'home'), game = path.join(base, 'Oyun');
await mkdir(path.join(repo, 'workspace'), { recursive: true }); await mkdir(game, { recursive: true });
await writeFile(path.join(repo, 'workspace/workspace.json'), JSON.stringify({ entities: [{ id: 'proje-oyun', title: 'Müslimo', type: 'standalone', folder: 'proje-oyun', project: { path: game }, steps: [] }] }));
const service = await createService({ repo, uiDir: path.join(root, 'dist'), stateDir: path.join(base, 'state'), mcpOptions: { home, env: { CODEX_HOME: path.join(home, '.codex') } } });
const call = (route, data) => fetch(service.origin + '/api' + route, { method: data ? 'POST' : 'GET', headers: { Authorization: `Bearer ${service.token}`, 'Content-Type': 'application/json' }, body: data ? JSON.stringify(data) : undefined }).then(response => response.json());

const NOTE = 'Çocuk bir harfi yanlışlıkla yandaki tuşa basarsa cevap yine doğru sayılıyor. Yapıldı ama telefonda denenmedi; "Folap" yazıp "Dolap" olarak kabul edildiğini görmek yeterli.';
let browser;
try {
  await call('/issues', { title: 'Yazım payı: ilk harf yan tuş toleransını telefonda dene', description: 'src/utils/answerMatch.js isTypoOf + nearWords (HÇ +28, BB +17).', plain: NOTE, projectId: 'proje-oyun', suggested: true });
  await call('/issues', { title: 'Notu olmayan öneri', description: 'Teknik metin.', projectId: 'proje-oyun', suggested: true });

  browser = await chromium.launch({ headless: true, channel: process.env.ATOLYE_TEST_BROWSER || 'msedge' });
  const tab = await browser.newPage({ viewport: { width: 1500, height: 900 } });
  await tab.goto(service.urls.workspace);
  await tab.evaluate(() => { location.hash = '#/proje-oyun/yapilacaklar' });
  const row = title => tab.locator('.lin-suggestion', { hasText: title });
  const panel = tab.locator('.lin-detail');

  await row('Yazım payı').waitFor();
  assert.equal(await row('Yazım payı').locator('.lin-suggest-plain').textContent(), NOTE);
  assert.equal(await row('Notu olmayan').locator('.lin-suggest-plain').textContent(), 'Teknik metin.', 'Without a separate note the normal list previews the description.');
  const size = (await row('Yazım payı').boundingBox()).height;
  assert.ok(size > (await row('Notu olmayan').boundingBox()).height, 'The note adds a line to the row.');
  const meta = await row('Yazım payı').locator('.lin-suggest-yes').boundingBox();
  assert.ok(meta.x + meta.width <= 1500, 'A long note leaves Accept in view.');
  if (shots) await tab.screenshot({ path: path.join(shots, 'oneri-listede.png') });

  await row('Yazım payı').locator('.lin-title').click();
  await panel.locator('.lin-plain').waitFor();
  assert.match(await panel.locator('.lin-plain').textContent(), /Bu ne demek\?/);
  const details = panel.locator('details.lin-tech');
  assert.equal(await details.evaluate(element => element.open), false, 'The technical text starts folded.');
  assert.equal(await panel.locator('.lin-detail-desc').isVisible(), false);
  await details.locator('summary').click();
  assert.equal(await panel.locator('.lin-detail-desc').isVisible(), true);
  if (shots) await tab.screenshot({ path: path.join(shots, 'oneri-acik.png') });
  await panel.locator('.lin-detail-desc').click();
  assert.match(await panel.locator('textarea.lin-detail-desc').inputValue(), /answerMatch/, 'A click edits the technical text.');

  await row('Notu olmayan').locator('.lin-title').click();
  await panel.locator('.lin-detail-desc.view', { hasText: 'Teknik metin.' }).waitFor();
  assert.equal(await panel.locator('.lin-plain').count(), 0);
  assert.equal(await panel.locator('details.lin-tech').count(), 0, 'No note: the description shows as before.');
  console.log('Issues plain note UI: ok');
} finally {
  await browser?.close();
  await service.close();
}
