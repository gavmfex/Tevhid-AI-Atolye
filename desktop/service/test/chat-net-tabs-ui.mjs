// Chats and the work net (knowledge/atolye-uyum.md): the chat list keeps every open chat, whichever is
// picked, each with its state dot. The pin in the chat's top bar shows and hides its first request.
// The chats can move to the separate Chats window and back.
// Run after a UI build.
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createService } from '../server.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../..');
await mkdir(path.join(root, '.cache'), { recursive: true });
const base = await mkdtemp(path.join(root, '.cache/chat-net-tabs-ui-'));
const repo = path.join(base, 'repo'), home = path.join(base, 'home');
await mkdir(path.join(repo, 'workspace'), { recursive: true });
await writeFile(path.join(repo, 'workspace/workspace.json'), '{"entities":[]}');
const service = await createService({ repo, uiDir: path.resolve(process.env.ATOLYE_UI_DIR || path.join(root, 'dist')), stateDir: path.join(base, 'state'), mcpOptions: { home, env: { CODEX_HOME: path.join(home, '.codex') } }, guiBinary: () => ({ file: process.execPath, args: [path.join(here, 'fake-claude.mjs')] }) });
const call = (route, data) => fetch(service.origin + '/api' + route, { method: data ? 'POST' : 'GET', headers: { Authorization: `Bearer ${service.token}`, 'Content-Type': 'application/json' }, body: data ? JSON.stringify(data) : undefined }).then(response => response.json());

let browser;
try {
  // Otherwise bringing the chats back shows a new computer's Connections screen first.
  await call('/readiness/seen', {});
  const { chats } = await call('/networks', { goal: 'Ana menüyü bitir.', branches: [{ agent: 'claude', text: 'Menü düğmelerini yerleştir' }, { agent: 'claude', text: 'Menü müziğini ekle' }] });
  // A terminal chat outside every net.
  const outside = service.sessions.make({ id: 'disarida', agent: 'codex', name: 'Dışarıdaki sohbet', cwd: repo, status: 'running', open: true, createdAt: new Date().toISOString(), cols: 80, rows: 30 });
  service.sessions.items.set(outside.id, outside); await service.sessions.hydrate(outside);
  outside.process = { write() {}, resize() {}, kill() {} };

  browser = await chromium.launch({ headless: true, channel: process.env.ATOLYE_TEST_BROWSER || 'msedge' });
  const page = await browser.newPage({ viewport: { width: 1300, height: 820 } });
  page.setDefaultTimeout(8000);
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  // Chats open beside the Work net (2026-10-12).
  await page.goto(`${service.urls.workspace}#/calisma-agi`);
  await page.locator('.chat-sidebar').waitFor();
  const rowIds = () => page.locator('.chat-sidebar .side-chat[data-chat-id]').evaluateAll(items => items.map(item => item.dataset.chatId).sort());
  const waitRows = async expected => {
    for (const end = Date.now() + 5000; JSON.stringify(await rowIds()) !== JSON.stringify([...expected].sort()) && Date.now() < end;) await page.waitForTimeout(50);
    assert.deepEqual(await rowIds(), [...expected].sort());
  };
  const pick = async id => {
    const name = (await call('/bootstrap')).sessions.find(item => item.id === id).name;
    // Picked from "Find a chat" (Ctrl+Shift+P), which lists every open chat.
    await page.keyboard.press('Control+Shift+P');
    await page.locator('.chat-switcher .switcher-list button', { hasText: name }).first().click();
    await page.locator(`.side-chat.selected[data-chat-id="${id}"]`).waitFor();
  };

  const every = [...chats, outside.id];
  // A chat of a net: every open chat keeps its row, with its state dot.
  await pick(chats[0]);
  await waitRows(every);
  assert.equal(await page.locator(`.side-chat[data-chat-id="${chats[0]}"] .side-agent`).count(), 1);

  // The chat outside every net: the other rows stay.
  await pick(outside.id);
  await waitRows(every);
  await pick(chats[1]);
  await waitRows(every);

  // The first request: hidden until the pin in the top bar shows it, and hidden again from there.
  for (const end = Date.now() + 5000; !(await call('/bootstrap')).sessions.find(item => item.id === chats[1]).firstPrompt && Date.now() < end;) await page.waitForTimeout(50);
  assert.equal(await page.locator('.chat-first').count(), 0);
  const pin = page.getByRole('button', { name: 'İlk istek', exact: true });
  await pin.click();
  assert.match(await page.locator('.chat-first p').textContent(), /Menü müziğini ekle/);
  await pin.click();
  await page.locator('.chat-first').waitFor({ state: 'detached' });

  // To the separate Chats window: the panel leaves the Workshop and the window holds the chats; then back.
  await call('/settings', { chatsDocked: false });
  await page.locator('.chats-surface.docked').waitFor({ state: 'detached' });
  const window = await browser.newPage({ viewport: { width: 900, height: 700 } });
  window.on('pageerror', error => errors.push(error.message));
  await window.goto(service.urls.chats);
  await window.locator('.chats-surface:not(.docked) .chat-sidebar').waitFor();
  assert.equal(await window.locator('.docked-notice').count(), 0);
  await call('/settings', { chatsDocked: true });
  await window.locator('.docked-notice').waitFor();
  await page.locator('.chats-surface.docked').waitFor();
  assert.deepEqual(errors, []);
  console.log('chat-net-tabs-ui: ok');
} finally {
  await browser?.close();
  await service.close?.();
}
