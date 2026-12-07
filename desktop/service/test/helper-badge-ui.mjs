// The badge on a chat's logo while its sub-agents work: in the sub-agent's own agent colour, whatever the
// row's colour, leaving the logo itself alone. A question comes first and the red dot waits for them.
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createService } from '../server.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
await mkdir(path.join(root, '.cache'), { recursive: true });
const base = await mkdtemp(path.join(root, '.cache/helper-badge-')), repo = path.join(base, 'repo');
await mkdir(path.join(repo, 'workspace'), { recursive: true });
await writeFile(path.join(repo, 'workspace/workspace.json'), '{"entities":[]}');
const helper = (agent = null) => ({ id: `h-${agent}`, agent, kind: 'Explore', task: 'tara', state: 'working', startedAt: new Date().toISOString() });
const examples = [
  ['Claude sade', 'claude', 'idle', false, []],
  ['Claude bitti', 'claude', 'idle', true, []],
  ['Claude alt ajan', 'claude', 'idle', true, [helper()]],
  ['Codex alt ajan', 'codex', 'idle', false, [helper()]],
  ['Codex içinde Claude', 'codex', 'idle', false, [helper('claude')]],
  ['Claude içinde Codex', 'claude', 'idle', false, [helper('codex')]],
  ['İki ajan', 'claude', 'working', false, [helper(), helper('codex')]],
  ['Soru önce', 'claude', 'waiting', false, [helper()]],
  ['Arka plan işi', 'claude', 'idle', false, [], 1],
  ['Arka plan ve sonuç', 'claude', 'idle', true, [], 1],
  ['Arka plan ve alt ajan', 'claude', 'idle', false, [helper()], 2],
  ['Arka plan ve soru', 'claude', 'waiting', false, [], 1],
];
let service, browser;
try {
  service = await createService({ repo, uiDir: path.join(root, 'dist'), mcpOptions: { home: path.join(base, 'home'), env: {} } });
  for (const [index, [name, agent, activity, unread, helpers, background = 0]] of examples.entries()) {
    const session = service.sessions.make({ id: `b-${index}`, agent, name, cwd: repo, view: 'terminal', status: 'running', activity, unread, open: true, pinned: true, createdAt: new Date().toISOString(), cols: 80, rows: 24, tabColor: index === 2 ? '#ff00aa' : null });
    service.sessions.items.set(session.id, session); await service.sessions.hydrate(session);
    session.process = { write() {}, resize() {}, kill() {} }; session.helpers = helpers; session.backgroundTasks = background;
  }
  browser = await chromium.launch({ headless: true, channel: 'msedge' });
  const page = await browser.newPage({ viewport: { width: 1200, height: 800 }, deviceScaleFactor: 3 }); page.setDefaultTimeout(12000);
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await page.goto(service.urls.workspace + '#/sohbetler');
  const logo = name => page.locator('.side-chat').filter({ hasText: name }).locator('.session-logo');
  const seen = name => logo(name).evaluate(element => ({
    dots: [...element.querySelectorAll('.session-helpers')].map(dot => getComputedStyle(dot).backgroundColor), blink: [...element.querySelectorAll('.session-helpers')].map(dot => getComputedStyle(dot).animationName),
    unread: !!element.querySelector('.session-unread'), question: !!element.querySelector('.session-waiting'), glow: element.classList.contains('is-working'), icon: getComputedStyle(element.querySelector('svg')).color,
  }));
  await logo('Claude sade').waitFor();
  const claude = 'rgb(219, 166, 140)', codex = 'rgb(136, 216, 191)';
  assert.deepEqual((await seen('Claude sade')).dots, [], 'no sub-agent, no badge');
  assert.equal((await seen('Claude bitti')).unread, true);
  const pink = await seen('Claude alt ajan');
  assert.deepEqual(pink.dots, [claude], 'the row colour does not touch the badge'); assert.equal(pink.unread, false); assert.equal(pink.glow, false, 'the logo stays still');
  assert.deepEqual(pink.blink, ['session-helpers-blink']);
  assert.deepEqual((await seen('Codex alt ajan')).dots, [codex]);
  assert.deepEqual((await seen('Codex içinde Claude')).dots, [claude], 'a Claude run inside a Codex chat');
  assert.deepEqual((await seen('Claude içinde Codex')).dots, [codex], 'a Codex run inside a Claude chat');
  const both = await seen('İki ajan');
  assert.deepEqual(both.dots, [claude, codex]); assert.equal(both.glow, true, 'the logo glows while its own agent works too');
  const asking = await seen('Soru önce');
  assert.deepEqual(asking.dots, []); assert.equal(asking.question, true);
  assert.equal(await logo('Soru önce').locator('.session-waiting').innerText(), '?');
  // Work in the background: the chat's own dot, without making the logo glow or holding a result back.
  const alone = await seen('Arka plan işi');
  assert.deepEqual(alone.dots, [claude]); assert.equal(alone.glow, false);
  assert.equal(await logo('Arka plan işi').getAttribute('title'), '1 iş arka planda çalışıyor');
  const result = await seen('Arka plan ve sonuç');
  assert.deepEqual(result.dots, [claude]); assert.equal(result.unread, true);
  assert.deepEqual((await seen('Arka plan ve alt ajan')).dots, [claude], 'one dot per agent');
  assert.deepEqual((await seen('Arka plan ve soru')).dots, [], 'a question comes first');
  // A still picture of every state, with the row's test colour gone.
  const session = service.sessions.items.get('b-2'); session.tabColor = null; service.sessions.changed(session);
  await page.waitForTimeout(300); await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.locator('.side-scroll .side-section').first().screenshot({ path: path.join(root, '.cache/helper-badge.png') });
  // The last sub-agent ends: the badge goes and the red dot of the waiting result returns.
  session.helpers = []; service.sessions.changed(session);
  await logo('Claude alt ajan').locator('.session-unread').waitFor();
  assert.deepEqual((await seen('Claude alt ajan')).dots, []);
  assert.deepEqual(errors, []);
  console.log('Sub-agent badge checks passed.');
} finally { await browser?.close(); await service?.close(); }
