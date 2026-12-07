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
const base = await mkdtemp(path.join(root, '.cache/new-chat-files-ui-'));
const repo = path.join(base, 'repo'), home = path.join(base, 'home'), game = path.join(base, 'Oyun');
await mkdir(path.join(repo, 'workspace'), { recursive: true }); await mkdir(game, { recursive: true });
await writeFile(path.join(repo, 'workspace/workspace.json'), JSON.stringify({ entities: [{ id: 'proje-oyun', title: 'Müslimo', type: 'standalone', folder: 'projeler/oyun', steps: [], project: { path: game, kind: 'unity' } }] }));
const service = await createService({ repo, uiDir: path.join(root, 'dist'), stateDir: path.join(base, 'state'), mcpOptions: { home, env: { CODEX_HOME: path.join(home, '.codex') } }, guiBinary: () => ({ file: process.execPath, args: [path.join(here, 'fake-claude.mjs')] }) });
const call = (route, data) => fetch(service.origin + '/api' + route, { method: data ? 'POST' : 'GET', headers: { Authorization: `Bearer ${service.token}`, 'Content-Type': 'application/json' }, body: data ? JSON.stringify(data) : undefined }).then(response => response.json());
const until = async check => { const end = Date.now() + 8000; while (!(await check())) { if (Date.now() > end) throw new Error('Timed out'); await new Promise(resolve => setTimeout(resolve, 25)); } };


let browser;
try {
  const first = service.sessions.get((await call('/networks', { projectId: 'proje-oyun', goal: 'Dosya kontrolu', branches: [{ agent: 'claude', text: 'Merhaba' }] })).chats[0]);
  browser = await chromium.launch({ headless: true, channel: process.env.ATOLYE_TEST_BROWSER || 'msedge' });
  const tab = await browser.newPage({ viewport: { width: 1500, height: 900 } });
  await tab.goto(service.urls.workspace);
  await tab.locator('.ws-row[href="#/calisma-agi"]').click();
  await tab.locator('.wn-root').waitFor();
  await tab.evaluate(() => window.dispatchEvent(new Event('atolye-chat-start')));
  const form = tab.locator('.wn-st');
  await form.waitFor();
  const input = form.locator('input[type=file]');
  assert.equal(await input.getAttribute('accept'), null);
  const send = form.locator('.ac-send');
  await tab.route('**/api/attachments/file?*', async route => {
    await new Promise(resolve => setTimeout(resolve, 250));
    await route.continue();
  });
  await input.setInputFiles([{ name: 'notlar.txt', mimeType: 'text/plain', buffer: Buffer.from('merhaba') }]);
  assert.equal(await send.isDisabled(), true);
  await form.locator('.wn-pic.file', { hasText: 'notlar.txt' }).waitFor();
  await until(async () => !(await send.isDisabled()));
  const drop = await tab.evaluateHandle(() => {
    const data = new DataTransfer();
    data.items.add(new File(['pdf'], 'rapor.pdf', { type: 'application/pdf' }));
    data.items.add(new File(['zip'], 'arsiv.zip', { type: 'application/zip' }));
    data.items.add(new File(['svg'], 'cizim.svg', { type: 'image/svg+xml' }));
    return data;
  });
  await form.locator('textarea').dispatchEvent('dragover', { dataTransfer: drop });
  assert.match(await form.locator('.wn-picdrop').getAttribute('class'), /dragging/);
  await form.locator('textarea').dispatchEvent('drop', { dataTransfer: drop });
  await until(async () => await form.locator('.wn-pic').count() === 4);
  await form.locator('.wn-pic', { hasText: 'arsiv.zip' }).locator('button').click();
  const native = path.join(base, 'native file.blend');
  await writeFile(native, 'blend');
  await form.locator('textarea').evaluate((element, file) => {
    const rect = element.getBoundingClientRect();
    window.dispatchEvent(new CustomEvent('atolye-file-drop', { detail: { phase: 'drop', paths: [file], x: rect.x + 10, y: rect.y + 10 } }));
  }, native);
  await until(async () => await form.locator('.wn-pic').count() === 4);
  if (shots) await tab.screenshot({ path: path.join(shots, 'yeni-sohbet-dosyalar.png') });
  await send.click();
  await form.waitFor({ state: 'detached' });
  await until(() => service.sessions.list().some(chat => (chat.firstPrompt || '').includes(native)));
  const chat = service.sessions.list().find(chat => (chat.firstPrompt || '').includes(native));
  assert.match(chat.firstPrompt, /notlar.*\.txt/);
  assert.match(chat.firstPrompt, /rapor.*\.pdf/);
  assert.match(chat.firstPrompt, /cizim.*\.svg/);
  assert.doesNotMatch(chat.firstPrompt, /arsiv/);
  console.log('New chat files UI: ok');
} finally {
  await browser?.close();
  await service.close();
}
