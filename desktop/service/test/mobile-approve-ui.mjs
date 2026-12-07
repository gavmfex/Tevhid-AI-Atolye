// Atölye Cepte approvals and the pulse for notifications, in a real browser at phone size (2026-11-30), with an
// isolated service and a fake Claude. A worker that wants to write a file and one that offers a plan wait on the
// phone's home screen; in the chat the card shows what is asked with İzin ver / Reddet (a plan: its text and
// Planı onayla), and a tap lets the work go on. /api/pulse, which the Android app checks while it is closed, counts
// the wait and then the finished turn. Needs no UI build. ATOLYE_SHOTS=<folder> saves cepte-onay-*.png.
// CEPTE_HOLD=<port> keeps the service on that port afterwards (for the emulator), until Ctrl+C.
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createService } from '../server.mjs';
import { sleep } from '../util.mjs';

const here = path.dirname(fileURLToPath(import.meta.url)), root = path.resolve(here, '../../..');
await mkdir(path.join(root, '.cache'), { recursive: true });
const base = await mkdtemp(path.join(root, '.cache', 'mobile-approve-ui-'));
const shots = process.env.ATOLYE_SHOTS ? path.resolve(process.env.ATOLYE_SHOTS) : null;
if (shots) await mkdir(shots, { recursive: true });
const shot = async (page, name) => { if (shots) await page.screenshot({ path: path.join(shots, name) }); };
const repo = path.join(base, 'repo'), game = path.join(repo, 'oyun');
const freePort = () => new Promise(resolve => { const server = net.createServer().listen(0, '127.0.0.1', () => { const { port } = server.address(); server.close(() => resolve(port)); }); });
for (const dir of ['workspace', 'beyin', 'oyun/ProjectSettings']) await mkdir(path.join(repo, dir), { recursive: true });
await writeFile(path.join(game, 'ProjectSettings/ProjectVersion.txt'), 'm_EditorVersion: 6000.0.1f1\n');
const today = new Date().toISOString().slice(0, 10);
await writeFile(path.join(repo, 'workspace/workspace.json'), JSON.stringify({ entities: [{ id: 'ornek-oyun', title: 'Örnek Oyun', description: 'Oyun', folder: 'projeler/ornek-oyun', category: 'game', created: today, updated: today, status: 'active', type: 'standalone', steps: [], project: { path: game, kind: 'unity' } }] }));

const port = Number(process.env.CEPTE_HOLD) || await freePort();
let service, browser;
try {
  service = await createService({ repo, uiDir: path.join(root, 'dist'), stateDir: path.join(base, 'state'), mcpOptions: { home: path.join(base, 'home'), env: {} }, mobileOptions: { port, tailscale: async () => ({ name: '' }) }, guiBinary: () => ({ file: process.execPath, args: [path.join(here, 'fake-claude.mjs')] }) });
  const call = async (method, url, data) => {
    const response = await fetch(`${service.origin}/api${url}`, { method, headers: { Authorization: `Bearer ${service.token}`, 'Content-Type': 'application/json' }, body: data === undefined ? undefined : JSON.stringify(data) });
    const value = await response.json();
    assert.equal(response.ok, true, `${url}: ${response.status} ${value.error || ''}`);
    return value;
  };
  const until = async (check, timeout = 10000) => { const end = Date.now() + timeout; while (!(await check())) { if (Date.now() > end) throw new Error('Timed out'); await sleep(60); } };
  await call('POST', '/mobile', { pin: '482913' });
  await call('POST', '/mobile', { enabled: true });

  const beyin = await call('POST', '/sessions', { agent: 'claude', name: 'Beyin', cwd: repo });
  await call('PATCH', `/sessions/${beyin.id}`, { conductor: true });
  const writer = await call('POST', '/sessions', { agent: 'claude', name: 'Tabela dosyası', cwd: game });
  const planner = await call('POST', '/sessions', { agent: 'claude', name: 'Işık düzeni', cwd: game });
  for (const chat of [writer, planner]) await call('POST', `/gui/${chat.id}/settings`, { permissionMode: 'default' });

  browser = await chromium.launch({ headless: true, channel: process.env.ATOLYE_TEST_BROWSER || 'msedge' });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'tr-TR' });
  const page = await context.newPage();
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  const phone = `http://127.0.0.1:${port}`;
  await page.goto(phone);
  await page.fill('#pin', '482913'); await page.getByRole('button', { name: 'Bağlan' }).click();
  await page.locator('.metrics').waitFor();
  const pulse = () => page.evaluate(async () => (await fetch('/api/pulse')).json());
  const before = (await pulse()).chats.find(item => item.id === writer.id);
  assert.deepEqual([before.status, before.waiting, before.done], ['done', 0, 0], 'The pulse: a few fields per chat.');

  await call('POST', `/gui/${writer.id}/send`, { text: 'Tabelayı yaz.' });
  await call('POST', `/gui/${planner.id}/send`, { text: 'plan-me' });
  await until(async () => (await pulse()).chats.filter(item => item.waiting === 1).length === 2);
  assert.equal((await pulse()).chats.find(item => item.id === writer.id).status, 'question', 'A waiting approval counts as waiting for the user.');

  // Home: both wait on top, counted with the questions.
  await page.locator('.waitCard').filter({ hasText: 'İzin bekliyor: Dosya yazma' }).waitFor();
  await page.locator('.waitCard').filter({ hasText: 'Plan onayı bekliyor' }).waitFor();
  assert.equal(await page.locator('.metric.wait strong').textContent(), '2');
  await shot(page, 'cepte-onay-1-acilis.png');

  // A tool's permission: the file, İzin ver; the work goes on.
  await page.locator('.waitCard').filter({ hasText: 'Dosya yazma' }).click();
  const card = page.locator('.approval');
  await card.waitFor();
  assert.match(await card.locator('.approvalDetail').textContent(), /merhaba\.txt/);
  await shot(page, 'cepte-onay-2-izin.png');
  await card.getByRole('button', { name: 'İzin ver' }).click();
  await page.locator('.reply').filter({ hasText: 'Dosya hazır.' }).waitFor({ timeout: 15000 });
  await page.locator('.note').filter({ hasText: 'İzin verildi: Write' }).waitFor();
  assert.equal(await page.locator('.approval').count(), 0, 'Given, the card becomes a line.');
  await until(async () => { const item = (await pulse()).chats.find(chat => chat.id === writer.id); return item.waiting === 0 && item.done === 1 && item.status === 'done'; });

  // A plan: its text, Planı onayla.
  await page.getByRole('button', { name: 'Geri' }).click();
  await page.locator('.waitCard').filter({ hasText: 'Plan onayı bekliyor' }).click();
  await page.locator('.approval .planText').filter({ hasText: 'Işığı düzelt' }).waitFor();
  await shot(page, 'cepte-onay-3-plan.png');
  await page.locator('.approval').getByRole('button', { name: 'Planı onayla' }).click();
  await page.locator('.reply').filter({ hasText: 'Tamam: "onay"' }).waitFor({ timeout: 15000 });

  // Refused: an approval no longer waiting, or a decision the phone does not give.
  const stale = await page.evaluate(async id => (await fetch(`/api/chats/${id}/approve`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ requestId: 'yok', decision: 'allow' }) })).status, writer.id);
  assert.equal(stale, 409);
  await call('POST', `/gui/${writer.id}/send`, { text: 'Bir daha yaz.' });
  await until(async () => (await pulse()).chats.find(item => item.id === writer.id).waiting === 1);
  const { requestId } = (await page.evaluate(async id => (await fetch(`/api/chats/${id}`)).json(), writer.id)).approvals[0];
  const always = await page.evaluate(async ({ id, requestId }) => (await fetch(`/api/chats/${id}/approve`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ requestId, decision: 'always' }) })).status, { id: writer.id, requestId });
  assert.equal(always, 400, '"Always allow" stays a decision for the computer.');
  assert.deepEqual(errors, []);
  console.log('mobile-approve-ui: ok');
  if (process.env.CEPTE_HOLD) { console.log(`holding on ${port}; Beyin ${beyin.id}, writer ${writer.id}`); globalThis.cepte = { call, writer, planner, beyin }; await browser.close(); browser = null; await new Promise(() => {}); }
} finally {
  await browser?.close();
  await service?.close();
}
