// Control from the Work net's cards: an issue's chat stands in its project's net; a follow-up of a chat at
// work waits as "Queued" with "Start now"; "± N" opens the files a chat changed on the right; a stuck chat
// has Stop / Stop and go on on its card and in the panel below. Run after a UI build.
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
const base = await mkdtemp(path.join(root, '.cache/worknet-control-ui-'));
const repo = path.join(base, 'repo'), home = path.join(base, 'home'), game = path.join(base, 'Oyun');
await mkdir(path.join(repo, 'workspace'), { recursive: true }); await mkdir(game, { recursive: true });
await writeFile(path.join(repo, 'workspace/workspace.json'), JSON.stringify({ entities: [{ id: 'proje-oyun', title: 'Müslimo', type: 'standalone', folder: 'projeler/oyun', steps: [], project: { path: game, kind: 'unity' } }] }));
const service = await createService({ repo, uiDir: path.join(root, 'dist'), stateDir: path.join(base, 'state'), mcpOptions: { home, env: { CODEX_HOME: path.join(home, '.codex') } }, guiBinary: () => ({ file: process.execPath, args: [path.join(here, 'fake-claude.mjs')] }) });
const call = (route, data) => fetch(service.origin + '/api' + route, { method: data ? 'POST' : 'GET', headers: { Authorization: `Bearer ${service.token}`, 'Content-Type': 'application/json' }, body: data ? JSON.stringify(data) : undefined }).then(response => response.json());
const until = async check => { const end = Date.now() + 8000; while (!(await check())) { if (Date.now() > end) throw new Error('Timed out'); await new Promise(resolve => setTimeout(resolve, 25)); } };

let browser;
try {
  // Texts avoid tool words (menü, sahne…): a finished turn would try to grab that tool's screen.
  const issue = await call('/issues', { title: 'Ses ayarları', description: 'Genel ses ve müzik düzeyi', projectId: 'proje-oyun', assignee: 'agent:claude' });
  const first = service.sessions.get((await call(`/issues/${issue.id}/send`, {})).chat);
  await until(() => first.firstPrompt && first.activity !== 'working');
  // The first chat works on (as far as the screen knows).
  Object.assign(first, { activity: 'working', status: 'running' }); service.sessions.changed(first);
  const follow = service.sessions.get((await call(`/networks/${first.netId}/branch`, { agent: 'claude', text: 'Ses düzeylerini dene', parentId: first.id, after: true })).chat);
  assert.ok(follow.queued);

  browser = await chromium.launch({ headless: true, channel: process.env.ATOLYE_TEST_BROWSER || 'msedge' });
  const tab = await browser.newPage({ viewport: { width: 1500, height: 900 } });
  await tab.clock.install();
  await tab.goto(service.urls.workspace);
  await tab.locator('.ws-row[href="#/calisma-agi"]').click();
  await tab.locator('.wn-root').waitFor();
  if (!(await tab.locator('.wn-side').count())) await tab.locator('.wn-side-toggle').click();

  // The issue's chat stands in its project's net: the root card is the project.
  assert.match(await tab.locator('.wn-root .wn-top').textContent(), /Proje/);
  // The follow-up waits for the first chat.
  const queued = tab.locator(`[data-node="${follow.id}"]`);
  await queued.locator('.wn-stt', { hasText: 'Sırada' }).waitFor();
  assert.match(await queued.locator('.wn-sum').textContent(), /bitince başlar/);
  assert.equal((await queued.locator('.wn-ttl').textContent()).trim(), 'Ses düzeylerini dene');
  const card = tab.locator(`[data-node="${first.id}"]`);
  // Ten quiet minutes later the working chat is stuck: red, Stop and go on, on its card; the header counts it.
  await tab.clock.fastForward('11:00');
  await card.locator('.wn-foot button[aria-label="Durdur, devam et"]').waitFor();
  await card.locator('.wn-stt .wn-dot.stall').waitFor();
  assert.match(await card.locator('.wn-stt').textContent(), /Takıldı.*\d+ dk sessiz/);
  await tab.locator('.wn-head .wp-sum button.stall').waitFor();
  if (shots) await tab.screenshot({ path: path.join(shots, 'calisma-agi-kontrol-2.png') });
  await card.locator('.wn-foot button[aria-label="Durdur, devam et"]').click();
  await tab.locator('.wn-toast', { hasText: 'devam etmesi söylendi' }).waitFor();

  // "Start now" sends the waiting message at once.
  await queued.locator('.wn-foot button[aria-label="Şimdi başlat"]').click();
  await until(() => !follow.queued && (follow.firstPrompt || '').startsWith('Ses düzeylerini dene'));

  // ↪ sends a card's result to a chat the user picks: its last answer with its last picture (TOA-28, TOA-41).
  const picture = path.join(base, 'son-durum.png');
  await writeFile(picture, 'png');
  service.sessions.setResult(first.id, { at: new Date().toISOString(), image: picture });
  await card.locator('button[aria-label="Sonucu gönder"]').click();
  const forward = tab.getByRole('dialog', { name: /sonucunu gönder/ });
  await forward.locator('p', { hasText: 'son durum resmi' }).waitFor();
  await forward.locator('.wn-pick-net', { hasText: 'Ses düzeylerini dene' }).click();
  await forward.locator('textarea').fill('Bunu kullan');
  if (shots) await tab.screenshot({ path: path.join(shots, 'calisma-agi-kontrol-3.png') });
  await forward.getByRole('button', { name: 'Gönder' }).click();
  await forward.waitFor({ state: 'detached' });
  const texts = async () => { const state = await call(`/gui/${follow.id}`); return [...(state.messages || []), ...(state.queue || [])].map(item => item.text || '').join('\n'); };
  await until(async () => (await texts()).includes(picture));

  console.log('Work net control UI: ok');
} finally {
  await browser?.close();
  await service.close();
}
