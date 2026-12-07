// Çalışma ağı with a net per project (mockup workspace/maketler/atolye/calisma-agi-proje-agi-sohbetler.html):
// the left bar becomes an icon rail beside the list of every project with its chats; the root card is the
// project, its chats run left to right and a follow-up hangs right of its chat; a card opens its chat in the
// chat panel beside the net and is the picked chat everywhere; Delete sends a chat to History with Undo; a
// finished task waits in the notifications (Details opens it); a new chat joins the project's net; a chat
// clicked elsewhere brings the Work net; pools gather chats from any project. Run after a UI build.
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
const base = await mkdtemp(path.join(root, '.cache/worknet-ui-'));
const repo = path.join(base, 'repo'), home = path.join(base, 'home'), game = path.join(base, 'Oyun');
await mkdir(path.join(repo, 'workspace'), { recursive: true }); await mkdir(game, { recursive: true });
await writeFile(path.join(repo, 'workspace/workspace.json'), JSON.stringify({ entities: [{ id: 'proje-oyun', title: 'Müslimo', type: 'standalone', folder: 'projeler/oyun', steps: [], project: { path: game, kind: 'unity' } }] }));
if (uiDir !== path.join(root, 'dist')) await cp(path.join(root, 'public/assets'), path.join(uiDir, 'assets'), { recursive: true });
const service = await createService({ repo, uiDir, stateDir: path.join(base, 'state'), mcpOptions: { home, env: { CODEX_HOME: path.join(home, '.codex') } }, guiBinary: () => ({ file: process.execPath, args: [path.join(here, 'fake-claude.mjs')] }), summarizer: async () => '- Ana menü ekranı hazırlandı.\n- Envanter düğmeleri yerleştirildi.' });
const call = (route, data) => fetch(service.origin + '/api' + route, { method: data ? 'POST' : 'GET', headers: { Authorization: `Bearer ${service.token}`, 'Content-Type': 'application/json' }, body: data ? JSON.stringify(data) : undefined }).then(response => response.json());

let browser;
try {
  const { network, chats } = await call('/networks', { goal: 'Müslimo demosunu emülatörde oynanır hâle getir: menüler, karakter ve 60 FPS.', projectId: 'proje-oyun', branches: [
    { agent: 'claude', text: 'Ana menü ve envanter ekranlarını oluştur' }, { role: 'modelleme', text: 'Müslimo karakterini modelle ve rigle' }, { agent: 'codex', text: 'Emülatörde FPS iyileştirmesi yap' },
  ] });
  await call(`/networks/${network.id}/branch`, { role: 'rig', text: 'Yürüme ve zıplama animasyonları', parentId: chats[1] });

  browser = await chromium.launch({ headless: true, channel: process.env.ATOLYE_TEST_BROWSER || 'msedge' });
  const tab = await browser.newPage({ viewport: { width: 1500, height: 900 } });
  // The panel under the tree has its own test (workpanels-ui.mjs); folded, it leaves the canvas its full height.
  await tab.addInitScript(() => localStorage.setItem('atolye.worknet.dock', 'closed'));
  await tab.goto(service.urls.workspace);
  await tab.locator('.ws-row[href="#/calisma-agi"]').click();
  await tab.locator('.wn-root').waitFor();
  assert.equal(await tab.locator('.wn-chat').count(), 4);
  // The net is the project's: its root card and the header carry the project's name.
  assert.equal((await tab.locator('.wn-head h1').textContent()).trim(), 'Müslimo');
  assert.match(await tab.locator('.wn-root .wn-ttl').textContent(), /Müslimo/);
  // With the chat panel open the screen is narrow: the list folds away and opens from the header.
  const side = async () => { await tab.locator('.wn-head').waitFor(); await tab.waitForTimeout(150); if (!(await tab.locator('.wn-side').count())) await tab.locator('.wn-side-toggle').click(); await tab.locator('.wn-side').waitFor() };
  if (!(await tab.locator('.wn-side').count()) && shots) await tab.screenshot({ path: path.join(shots, 'calisma-agi-0-dar.png') });
  await side();
  assert.match(await tab.locator('.wn-net.on').textContent(), /Müslimo/);
  // The left bar is a thin rail here, without a chat list of its own; the Work net's list holds every
  // project (and the Workshop) with its chats as a tree, with their lights.
  assert.equal(await tab.locator('.work-sidebar.ws-narrow').count(), 1, 'icon rail on the Work net');
  assert.equal(await tab.locator('.work-sidebar .ws-chat').count(), 0, 'no chat list in the left bar');
  assert.equal(await tab.locator('.wn-place').count(), 2, 'Müslimo and the Workshop');
  assert.equal(await tab.locator('.wn-net.on .wn-crow').count(), 4);
  assert.ok(await tab.locator('.wn-net.on .wn-lights .wn-dot').count() > 0, 'the project shows its lights');
  // The follow-up hangs to the right of the chat it came from, joined by a dotted line.
  const box = async id => tab.locator(`[data-node="${id}"]`).boundingBox()
  const follow = (await call('/bootstrap')).sessions.find(item => item.parentId === chats[1]);
  const [child, parent] = [await box(follow.id), await box(chats[1])];
  assert.ok(child.x > parent.x + parent.width, 'left to right');
  assert.ok(Math.abs(child.height - 112 * (child.width / 256)) < 2, 'small three-line cards as in the mockup');
  assert.equal(await tab.locator('.wn-e.follow').count(), 1, 'the follow-up’s line is dotted');
  if (shots) await tab.screenshot({ path: path.join(shots, 'calisma-agi-1-proje.png') });

  // A card opens its chat in the chat panel beside the net: it is the picked chat everywhere.
  await tab.locator(`[data-node="${chats[0]}"] .wn-card`).click();
  await tab.locator(`[data-node="${chats[0]}"].sel`).waitFor();
  for (const end = Date.now() + 3000; (await call('/bootstrap')).selectedId !== chats[0] && Date.now() < end;) await tab.waitForTimeout(50);
  assert.equal((await call('/bootstrap')).selectedId, chats[0]);
  await tab.locator('.chat-dock').waitFor();
  await side();
  await tab.locator(`.wn-crow.sel`, { hasText: 'Ana menü' }).waitFor();
  if (shots) await tab.screenshot({ path: path.join(shots, 'calisma-agi-2-secili.png') });

  // Delete on a card sends the chat and its follow-up to History; Undo brings them back.
  // The card's buttons show only under the pointer.
  await tab.mouse.move(4, 4);
  assert.equal(await tab.locator(`[data-node="${chats[1]}"] .wn-acts`).isVisible(), false);
  await tab.locator(`[data-node="${chats[1]}"] .wn-card`).hover();
  await tab.locator(`[data-node="${chats[1]}"] .wn-acts`).waitFor();
  await tab.locator(`[data-node="${chats[1]}"] .wn-acts button.del`).click();
  if (await tab.locator('.wn-modal').count()) await tab.locator('.wn-modal .wn-btn.primary').click();
  await tab.locator(`[data-node="${chats[1]}"]`).waitFor({ state: 'detached' });
  await side();
  assert.equal(await tab.locator('.wn-net.on .wn-crow').count(), 2);
  await tab.locator('.wn-toast button', { hasText: 'Geri al' }).last().click();
  await tab.locator(`[data-node="${chats[1]}"]`).waitFor();
  assert.equal(await tab.locator('.wn-net.on .wn-crow').count(), 4);

  // The first chat's task finishes (the fake agent asks to write a file): it comes to the notifications, no
  // window pops up; Details opens the chat beside the net with its result on top, and marks it seen.
  const ask = async () => (await call(`/gui/${chats[0]}`)).messages.find(message => message.permission?.status === 'pending');
  for (const end = Date.now() + 8000; !(await ask()) && Date.now() < end;) await tab.waitForTimeout(50);
  await call(`/gui/${chats[0]}/permission`, { requestId: (await ask()).permission.requestId, decision: 'allow' });
  const note = tab.locator(`.wp-done[data-result="${chats[0]}"]`);
  await note.locator('.wp-q', { hasText: 'Ana menü ekranı hazırlandı' }).waitFor();
  assert.equal(await tab.locator('.wn-result').count(), 0);
  await note.locator('.wn-btn', { hasText: 'Ayrıntı' }).click();
  await tab.locator('.chat-dock .chat-result li', { hasText: 'Envanter düğmeleri' }).waitFor();
  assert.equal(await tab.locator('.chat-dock .chat-result .mark-btn').count(), 3, 'the marks beside the result');
  if (shots) await tab.screenshot({ path: path.join(shots, 'calisma-agi-3-sonuc.png') });
  await note.waitFor({ state: 'detached' });
  assert.equal(await tab.locator('.wn-result').count(), 0, 'no window over the net');
  // The project card opens no panel on the right; under the pointer it offers a new chat or an existing one.
  await tab.locator('.wn-root .wn-card').first().click();
  await tab.locator('.wn-root .wn-card').first().hover();
  await tab.locator('.wn-root .wn-acts button', { hasText: 'Mevcut sohbeti' }).waitFor();
  assert.equal(await tab.locator('.wn-drawer').count(), 0);

  // A new chat with a picture: it joins the project's net, the picture goes with its message.
  await tab.locator('.wn-head .wn-btn.primary', { hasText: 'Yeni sohbet' }).click();
  await tab.locator('.wn-drawer textarea').fill('Bu ekrandaki menüyü yeniden tasarla');
  await tab.locator('.wn-drawer input[type=file]').setInputFiles(path.join(root, 'src-tauri', 'icons', '32x32.png'));
  await tab.locator('.wn-drawer .wn-pic img').first().waitFor();
  if (shots) await tab.screenshot({ path: path.join(shots, 'calisma-agi-4-yeni-sohbet.png') });
  await tab.locator('.wn-drawer .wn-dr-actions .wn-btn.primary').click();
  await tab.locator('.wn-drawer').waitFor({ state: 'detached' });
  await tab.waitForFunction(() => document.querySelectorAll('.wn-chat').length === 5);
  const fresh = (await call('/bootstrap')).sessions.find(item => item.netId === network.id && !chats.includes(item.id) && item.id !== follow.id);
  assert.equal(fresh.parentId, null, 'a new chat stands under the project');
  for (const end = Date.now() + 5000; !(await call('/bootstrap')).sessions.find(item => item.id === fresh.id).firstPrompt && Date.now() < end;) await tab.waitForTimeout(50);
  assert.match((await call('/bootstrap')).sessions.find(item => item.id === fresh.id).firstPrompt, /attachments.+32x32.*\.png/, 'the picture goes with the message');
  assert.equal((await call('/networks')).networks.filter(item => item.projectId === 'proje-oyun').length, 1, 'still one net for the project');

  // A finished task's details: what was done and the picture the agent checked by eye.
  const checked = path.join(root, 'src-tauri', 'icons', '128x128.png');
  const other = (await call('/networks', { branches: [{ agent: 'claude', text: `look-at:${checked} Kartları yeniden çiz` }] })).network;
  assert.equal(other.projectId, null, 'a chat without a project goes to the Workshop’s net');
  await tab.goto(`${service.urls.workspace.split('#')[0]}#/calisma-agi/${other.id}`);
  await tab.locator('.wp-done .wn-btn', { hasText: 'Ayrıntı' }).first().click();
  const last = tab.locator('.chat-dock .chat-result');
  await last.locator('img').waitFor();
  await last.locator('li', { hasText: 'Envanter düğmeleri' }).waitFor();
  if (shots) await tab.screenshot({ path: path.join(shots, 'calisma-agi-5-son-durum.png') });
  // The result folds to one line.
  await last.locator('.chat-result-t').click();
  await tab.locator('.chat-dock .chat-result.folded').waitFor();
  await last.locator('.chat-result-t').click();

  // A chat picked in another project's list brings that project's net, with the chat beside it.
  await side();
  await tab.locator('.wn-crow button', { hasText: 'Ana menü' }).first().click();
  await tab.waitForURL(url => url.hash.startsWith(`#/calisma-agi/${network.id}`));
  await tab.locator(`[data-node="${chats[0]}"].sel`).waitFor();

  // Elsewhere in the Workshop there is no chat panel; opening a chat brings the Work net.
  await tab.goto(`${service.urls.workspace.split('#')[0]}#/maketler`);
  await tab.locator('.ws-row[href="#/calisma-agi"]').waitFor();
  assert.equal(await tab.locator('.chat-dock').count(), 0, 'no chat panel outside the Work net');
  await tab.locator('.ws-tool[title*="Ctrl+B"]').click();
  await tab.waitForURL(url => url.hash.startsWith('#/calisma-agi'));
  await tab.locator('.chat-dock').waitFor();

  // A pool gathers chats from any project. Taking one out keeps it; removing the pool keeps every chat.
  await side();
  await tab.locator('.wn-pool-new').click();
  await tab.waitForURL(/#\/calisma-agi\/havuz\//);
  await tab.locator('.wn-empty h3', { hasText: 'Havuz 1' }).waitFor();
  await side();
  await tab.locator('.wn-crow', { hasText: 'Ana menü' }).first().click({ button: 'right' });
  await tab.locator('.wn-list-menu .chat-mark-item', { hasText: 'Havuz 1' }).click();
  await tab.locator('.wn-root').waitFor();
  await tab.locator('.wn-head .wn-btn', { hasText: 'Sohbet ekle' }).click();
  await tab.locator('.wn-pick-net', { hasText: 'Kartları yeniden çiz' }).click();
  await tab.locator('.wn-modal .wn-btn.primary', { hasText: 'Ekle (1)' }).click();
  await tab.waitForFunction(() => document.querySelectorAll('.wn-chat').length === 2);
  assert.match(await tab.locator('.wn-root .wn-sum').textContent(), /2 projeden 2 sohbet/);
  assert.equal(await tab.locator('.wn-chat .wn-badge').count(), 1, 'a chat of a project shows its badge');
  if (shots) await tab.screenshot({ path: path.join(shots, 'calisma-agi-6-havuz.png') });
  await tab.locator(`[data-node="${chats[0]}"] .wn-card`).dispatchEvent('click');
  await tab.locator(`[data-node="${chats[0]}"] .wn-acts button`, { hasText: 'Çıkar' }).dispatchEvent('click');
  await tab.waitForFunction(() => document.querySelectorAll('.wn-chat').length === 1);
  assert.ok((await call('/bootstrap')).sessions.some(item => item.id === chats[0] && !item.netHidden), 'taking a chat out of the pool keeps it');
  await tab.locator('.wn-head .wn-btn', { hasText: 'Havuzu kaldır' }).click();
  await tab.waitForURL(url => !/havuz/.test(url.hash));
  assert.equal((await call('/networks')).pools.length, 0);
  console.log('Work net UI: ok');
} finally { await browser?.close(); await service.close(); }
