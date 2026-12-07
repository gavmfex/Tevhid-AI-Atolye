// The Work net's panels around the tree (WorkPanels.tsx; mockup workspace/maketler/atolye/calisma-agi-netlik.html):
// on top what waits for the user, each waiting chat answered right there (Allow on a permission, the options
// of a question), its card saying what it asks; in the header the counts in the four lights, no panel under
// the tree; a finished card's marks are the chat's own (its tab shows the same). Run after a UI build.
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { cp, mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createService } from '../server.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../..');
const uiDir = path.resolve(process.env.ATOLYE_UI_DIR || path.join(root, 'dist'));
const shots = process.env.ATOLYE_EVIDENCE_DIR ? path.resolve(process.env.ATOLYE_EVIDENCE_DIR) : null;
await mkdir(path.join(root, '.cache'), { recursive: true });
const base = await mkdtemp(path.join(root, '.cache/workpanels-ui-'));
const repo = path.join(base, 'repo'), home = path.join(base, 'home'), game = path.join(base, 'Oyun');
await mkdir(path.join(repo, 'workspace'), { recursive: true }); await mkdir(game, { recursive: true });
await writeFile(path.join(repo, 'workspace/workspace.json'), JSON.stringify({ entities: [{ id: 'proje-oyun', title: 'Müslimo', type: 'standalone', folder: 'projeler/oyun', steps: [], project: { path: game, kind: 'unity' } }] }));
if (uiDir !== path.join(root, 'dist')) await cp(path.join(root, 'public/assets'), path.join(uiDir, 'assets'), { recursive: true });
const service = await createService({ repo, uiDir, stateDir: path.join(base, 'state'), mcpOptions: { home, env: { CODEX_HOME: path.join(home, '.codex') } }, guiBinary: () => ({ file: process.execPath, args: [path.join(here, 'fake-claude.mjs')] }), summarizer: async () => '- Ana menü hazırlandı.' });
const call = (route, data) => fetch(service.origin + '/api' + route, { method: data ? 'POST' : 'GET', headers: { Authorization: `Bearer ${service.token}`, 'Content-Type': 'application/json' }, body: data ? JSON.stringify(data) : undefined }).then(response => response.json());
const until = async (check, label, ms = 10000) => { for (const end = Date.now() + ms; Date.now() < end; await new Promise(resolve => setTimeout(resolve, 80))) if (await check()) return; assert.fail(`timed out: ${label}`); };

let browser;
try {
  // One net: a chat asking to write a file (a permission), one asking a question, one that just answers.
  const { network, chats } = await call('/networks', { goal: 'Müslimo demosunu emülatörde oynanır hâle getir.', projectId: 'proje-oyun', branches: [
    { agent: 'claude', text: 'Ana menü dosyasını yaz' }, { agent: 'claude', text: 'ask-question: hangi motor?' }, { agent: 'claude', text: 'echo:Envanter hazır.' },
  ] });

  browser = await chromium.launch({ headless: true, channel: process.env.ATOLYE_TEST_BROWSER || 'msedge' });
  const tab = await browser.newPage({ viewport: { width: 1600, height: 950 } });
  // Finished tasks in the notifications have their own test (worknet-ui.mjs).
  await tab.addInitScript(() => localStorage.setItem('atolye.worknet.resultsSince', '9999'));
  await tab.goto(service.urls.workspace);
  await tab.locator('.ws-row[href="#/calisma-agi"]').click();
  // The tree stays the screen; the strip sits above it, the counts in the header, nothing under it.
  await tab.locator('.wn-root').waitFor();
  await tab.locator('.wn-head .wp-sum').waitFor();
  assert.equal(await tab.locator('.wp-dock').count(), 0, 'no panel under the tree');

  // Both requests reach the strip on top, each with its own buttons.
  await tab.locator('.wp-ask').nth(1).waitFor({ timeout: 15000 });
  const permission = tab.locator(`.wp-ask[data-chat="${chats[0]}"]`), question = tab.locator(`.wp-ask[data-chat="${chats[1]}"]`);
  await permission.locator('.wp-q', { hasText: 'İzin istiyor' }).waitFor();
  assert.match(await question.locator('.wp-q').textContent(), /Hangi motor\?/);
  assert.match(await tab.locator('.wp-chip.waiting').textContent(), /^2 cevap ya da izin$/);
  // The waiting cards say what they ask, in orange; "Answer" lights the request up in the strip.
  const asking = tab.locator(`.wn-chat.waiting[data-node="${chats[0]}"]`);
  await until(async () => /İzin istiyor/.test(await asking.locator('.wn-sum').textContent()), 'the card says what it asks');
  await asking.locator('.wn-foot button.ask').click();
  await tab.locator(`.wp-ask.wn-flash[data-chat="${chats[0]}"]`).waitFor();
  if (shots) await tab.screenshot({ path: path.join(shots, 'panel-1-bekleyenler.png') });

  // Allow, right there: the chat goes on and leaves the strip.
  await permission.locator('.wn-btn', { hasText: 'İzin ver' }).click();
  await permission.waitFor({ state: 'detached', timeout: 10000 });
  // A question opens its options in the card, sent with Answer.
  await question.locator('.wn-btn', { hasText: 'Yanıtla' }).click();
  await question.locator('.cf-chip', { hasText: 'Unity' }).click();
  await question.locator('.cf-chip', { hasText: 'Android' }).click();
  await question.locator('button[type="submit"]').click();
  // Nothing waits any more: the notifications fold to their calm line.
  await tab.locator('.wp-inbox:not(.hot)').waitFor({ timeout: 10000 });
  assert.equal(await tab.locator('.wp-ask[data-chat]').count(), 0);
  await until(async () => (await call('/bootstrap')).sessions.filter(item => item.netId === network.id && item.activity !== 'working').length === 3, 'the agents finished');

  // The counts in the header, in the four lights.
  const counts = tab.locator('.wn-head .wp-sum');
  await until(async () => /3\s*bitti/.test(await counts.textContent()), 'three finished in the counts');
  // A count is a button: a click lights the next card in that state up, the next click the one after it.
  const finished = counts.locator('button.done');
  await finished.click();
  await tab.locator('.wn-chat.flash').waitFor();
  const firstShown = await tab.locator('.wn-chat.flash').getAttribute('data-node');
  await tab.waitForTimeout(1200);
  await finished.click();
  await until(async () => { const now = await tab.locator('.wn-chat.flash').getAttribute('data-node').catch(() => null); return now && now !== firstShown }, 'the next finished card');
  if (shots) await tab.screenshot({ path: path.join(shots, 'panel-2-su-an.png') });

  // A finished card opens the shared label picker; selecting the same review state clears it.
  const card = tab.locator(`.wn-chat[data-node="${chats[2]}"]`);
  await card.getByRole('button', { name: 'Etiketler', exact: true }).click();
  const marks = tab.locator('.mark-picker-menu');
  await marks.getByRole('menuitemradio', { name: 'Sonra', exact: true }).click();
  await until(async () => (await call('/bootstrap')).sessions.find(item => item.id === chats[2]).mark === 'yellow', 'the chat is marked');
  await marks.getByRole('menuitemradio', { name: 'Sonra', exact: true, checked: true }).waitFor();
  assert.equal(await card.locator('.chat-mark-icon[aria-label="Sonra"]').count(), 1);
  // A second click clears it.
  await marks.getByRole('menuitemradio', { name: 'Sonra', exact: true }).click();
  await until(async () => !(await call('/bootstrap')).sessions.find(item => item.id === chats[2]).mark, 'the mark is cleared');
  console.log('Work net panels UI: ok');
} finally { await browser?.close(); await service.close(); }
