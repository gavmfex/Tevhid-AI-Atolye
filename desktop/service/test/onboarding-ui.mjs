// İlk açılış tanıtımı in a real browser: hidden from automated browsers unless a test asks. The first tour sets up
// first (Claude, Codex: done when signed in, else "Bağladım" or "Şimdilik geç"); the first Beyin chat opens by itself
// as soon as Claude signs in (first-beyin.mjs, once only), and Beyin's step on the Command Center opens its chat and
// sends it "Bana Atölye'yi tanıt" by itself, once. Started again from Settings it opens no second Beyin and sends
// nothing again; a Beyin the user took away is not forced back. The screens one by one are a second tour.
// Run after a UI build (npm run build, or ATOLYE_UI_DIR). No AI is called: the agents' sign-in is faked and the chats
// run on fake-claude.mjs. ATOLYE_EVIDENCE_DIR keeps screenshots.
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, cp, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createService } from '../server.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const uiDir = path.resolve(process.env.ATOLYE_UI_DIR || path.join(root, 'dist'));
await mkdir(path.join(root, '.cache'), { recursive: true });
const repo = await mkdtemp(path.join(root, '.cache/onboarding-ui-'));
for (const dir of ['workspace', 'inbox']) await mkdir(path.join(repo, dir), { recursive: true });
await writeFile(path.join(repo, 'workspace/workspace.json'), JSON.stringify({ entities: [] }));
if (uiDir !== path.join(root, 'dist')) await cp(path.join(root, 'public/assets'), path.join(uiDir, 'assets'), { recursive: true });
// The agents this computer has: changed by the test as the user would sign in.
const signed = { claude: false, codex: false };
const readinessOptions = {
  find: name => ['claude', 'codex'].includes(name) ? `/fake/${name}` : null,
  binary: name => ({ file: `/fake/${name}`, args: [] }),
  refreshPath: async () => {},
  exec: async (file, args) => {
    const name = path.basename(String(file));
    if (name === 'claude' && args.includes('auth')) return JSON.stringify({ loggedIn: signed.claude });
    if (name === 'codex' && args.includes('login')) { if (signed.codex) return 'Logged in'; throw new Error('not signed in'); }
    throw new Error('not here');
  },
};
const here = path.dirname(fileURLToPath(import.meta.url));
const service = await createService({ repo, uiDir, readinessOptions, mcpOptions: { home: path.join(repo, 'fake-home'), env: {} },
  guiBinary: () => ({ file: process.execPath, args: [path.join(here, 'fake-claude.mjs')] }), codexGuiBinary: () => ({ file: process.execPath, args: [path.join(here, 'fake-codex.mjs')] }) });
const shots = process.env.ATOLYE_EVIDENCE_DIR ? path.resolve(process.env.ATOLYE_EVIDENCE_DIR) : null;
if (shots) await mkdir(shots, { recursive: true });
const call = (route, data, method = data ? 'POST' : 'GET') => fetch(`${service.origin}/api${route}`, { method, headers: { Authorization: `Bearer ${service.token}`, 'Content-Type': 'application/json' }, ...(data ? { body: JSON.stringify(data) } : {}) }).then(response => response.json());
const tour = () => call('/readiness/tour');
const chats = async () => (await call('/bootstrap')).sessions;
const beyins = async () => (await chats()).filter(chat => chat.conductor);

let browser;
try {
  browser = await chromium.launch({ headless: true, channel: process.env.ATOLYE_TEST_BROWSER || 'msedge' });
  assert.equal((await tour()).seen, false, 'a new computer has not seen the tour');

  // Every other UI test runs like this: no flag, so the tour stays away even though it was never seen.
  const plain = await (await browser.newContext({ viewport: { width: 1400, height: 900 } })).newPage();
  await plain.goto(`${service.urls.workspace}#/`);
  await plain.locator('.desktop-root').waitFor();
  await plain.waitForTimeout(800);
  assert.equal(await plain.locator('.ob-card').count(), 0, 'automated browsers do not get the tour');
  await plain.close();

  const context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  await context.addInitScript(() => localStorage.setItem('atolye.onboarding.test', '1'));
  const page = await context.newPage(); page.setDefaultTimeout(10000);
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await page.goto(`${service.urls.workspace}#/`);
  const dialog = page.locator('.ob-card');
  // İlk açılış animasyonu: the film plays first; the tour waits behind it until it is skipped.
  const film = page.locator('[data-intro-animation]');
  await film.waitFor();
  assert.equal(await dialog.count(), 0, 'the tour waits for the introduction film');
  assert.match(await film.locator('h1').innerText(), /Atölye’ye hoş geldin/);
  if (shots) {
    await film.getByRole('button', { name: 'İş dağılımı' }).click();
    await page.waitForTimeout(900);
    await page.screenshot({ path: path.join(shots, 'tur-0-animasyon.png') });
  }
  await film.getByRole('button', { name: 'Tanıtımı atla' }).click();
  await film.waitFor({ state: 'detached' });
  await dialog.waitFor();
  assert.match(await dialog.locator('h2').innerText(), /hoş geldin/);
  assert.equal(await dialog.locator('.ob-road li').count(), 4, 'the welcome card shows the road: connect, labels and shortcuts, Command Center, Beyin');
  assert.equal(await dialog.locator('[data-onboarding-hero]').count(), 1, 'the welcome card keeps a place for the animated introduction');
  if (shots) await page.screenshot({ path: path.join(shots, 'tur-1-hos-geldin.png') });
  await page.waitForTimeout(400);
  assert.equal((await beyins()).length, 0, 'no agent signed in: no Beyin yet');

  const title = () => dialog.locator('h2').innerText();
  const button = name => dialog.getByRole('button', { name, exact: true });
  const next = () => button('İleri').click();
  const ringed = async () => { await page.locator('.ob-ring').waitFor(); return true };

  // Set up first: Claude. Not signed in, it offers "Bağladım" and "Şimdilik geç"; signed in, the step is done.
  await next(); assert.equal(await title(), 'Claude\'u bağla');
  await page.waitForFunction(() => location.hash.startsWith('#/hazirlik')); assert.ok(await ringed());
  await dialog.locator('.ob-agent[data-agent="claude"]').waitFor();
  assert.ok(await button('Bağladım').isVisible()); assert.ok(await button('Şimdilik geç').isVisible());
  signed.claude = true;
  await button('Yeniden denetle').click();
  await dialog.locator('[data-connected]').waitFor();
  assert.match(await title(), /Bağlı/, 'a signed-in agent marks the step done');
  assert.equal(await dialog.locator('.ob-dots i.ok').count(), 0, 'the current step shows as current');
  // Claude signed in: the first Beyin opens by itself straight away, before the tour reaches it.
  for (let tries = 0; (await beyins()).length === 0 && tries < 50; tries++) await page.waitForTimeout(100);
  const first = await beyins();
  assert.equal(first.length, 1, 'one Beyin opened as Claude signed in'); assert.equal(first[0].agent, 'claude'); assert.equal(first[0].name, 'Beyin'); assert.equal(first[0].view, 'gui');
  if (shots) { await page.waitForTimeout(700); await page.screenshot({ path: path.join(shots, 'tur-2-claude-baglandi.png') }); }

  // Codex: not signed in, skipped for now.
  await next(); assert.equal(await title(), 'Codex\'i bağla');
  assert.equal(await dialog.locator('.ob-dots i.ok').count(), 1, 'Claude\'s dot is green');
  await button('Şimdilik geç').click();

  // Labels and the first shortcuts, on the Labels page, before Beyin.
  assert.equal(await title(), 'Etiketler ve kısayollar');
  await page.waitForFunction(() => location.hash === '#/etiketler'); assert.ok(await ringed());
  assert.equal(await dialog.locator('[data-onboarding-keys] kbd').count(), 5, 'the first five shortcuts');
  assert.match(await dialog.innerText(), /Ctrl\+Shift\+L/);
  if (shots) { await page.waitForTimeout(500); await page.screenshot({ path: path.join(shots, 'tur-3-etiketler-kisayollar.png') }); }
  await next();

  // Set up done: Beyin's step on the Command Center, its chat open beside the card and the introduction sent by itself.
  assert.match(await title(), /En etkili\s*Beyin ile tanış/);
  assert.ok(await dialog.evaluate(element => element.classList.contains('wide')), 'Beyin\'s step stands out');
  await page.waitForFunction(() => location.hash === '#/ultra-takip');
  await page.locator('#ultra-beyin-chat').waitFor();
  await dialog.locator('[data-onboarding-sent]').waitFor();
  assert.match(await dialog.innerText(), /Claude ile açıldı/);
  await page.locator('#ultra-beyin-chat').getByText('Bana Atölye\'yi tanıt').first().waitFor();
  const firstBeyinFile = JSON.parse(await readFile(path.join(repo, '.atolye-durum', 'first-beyin.json'), 'utf8'));
  assert.equal(firstBeyinFile.id, first[0].id); assert.ok(firstBeyinFile.introduced, 'the introduction is remembered');
  if (shots) { await page.waitForTimeout(1200); await page.screenshot({ path: path.join(shots, 'tur-4-beyin-tanitiyor.png') }); }
  await button('Bitir').click();
  await dialog.waitFor({ state: 'detached' });
  assert.equal((await tour()).seen, true, 'finishing is remembered by the service');
  const sentCount = () => page.locator('#ultra-beyin-chat').getByText('Bana Atölye\'yi tanıt', { exact: true }).count();
  await page.reload();
  await page.locator('.desktop-root').waitFor();
  await page.waitForTimeout(800);
  assert.equal(await page.locator('.ob-card').count(), 0, 'seen once, not shown again');

  // Settings › General starts it again: Beyin is there, so no second one opens and nothing is sent again.
  const again = async () => {
    await page.locator('.ws-foot').getByRole('button', { name: 'Ayarlar', exact: true }).click();
    await page.getByRole('dialog', { name: 'Ayarlar' }).getByRole('button', { name: 'Tanıtımı yeniden başlat' }).click();
    await film.waitFor(); // the film plays again; its last frame's "Başlayalım" starts the tour
    await film.getByRole('button', { name: 'Kurulum' }).click();
    await film.getByRole('button', { name: 'Başlayalım' }).click();
    await film.waitFor({ state: 'detached' });
    await dialog.waitFor();
    assert.match(await dialog.locator('h2').innerText(), /hoş geldin/, 'it starts again from the first step');
  };
  const before = (await chats()).length;
  await again();
  await next(); await next(); await button('Şimdilik geç').click(); await next(); // Codex is still not signed in; past labels
  assert.match(await title(), /Beyin ile tanış/);
  await dialog.locator('[data-onboarding-ask]').waitFor();
  await page.waitForTimeout(500);
  assert.equal(await dialog.locator('[data-onboarding-sent]').count(), 0, 'the introduction goes by itself only once');
  assert.equal(await sentCount(), 1, 'nothing sent again');
  assert.equal((await chats()).length, before, 'no new chat'); assert.equal((await beyins()).length, 1);
  await button('Bitir').click();
  await dialog.waitFor({ state: 'detached' });
  await page.waitForFunction(() => document.querySelector('#ultra-beyin-chat textarea')?.value === 'Bana Atölye\'yi tanıt');

  // The user takes the mark away: the tour does not force a Beyin back, it offers one.
  await call(`/sessions/${first[0].id}`, { conductor: false }, 'PATCH');
  await again();
  await next(); await next(); await button('Şimdilik geç').click(); await next(); // Codex is still not signed in; past labels
  await dialog.locator('[data-onboarding-beyin]').waitFor();
  await page.waitForTimeout(500);
  assert.equal((await beyins()).length, 0, 'a Beyin the user took away is not opened again by itself');
  await dialog.locator('[data-onboarding-beyin]').click();
  await dialog.locator('[data-onboarding-ask]').waitFor();
  assert.equal((await beyins()).length, 1, 'the click opens one');
  assert.equal(await dialog.locator('[data-onboarding-sent]').count(), 0, 'a Beyin opened by the click is not sent the introduction by itself');

  // The screens one by one: a second tour from the last step.
  await dialog.getByRole('button', { name: 'Ekranları tek tek gezmek istiyorum' }).click();
  assert.equal(await title(), 'Ana sayfa'); assert.ok(await ringed());
  assert.match(await dialog.locator('.ob-count').innerText(), /Ekranlar · 1 \/ 10/);
  await next(); assert.equal(await title(), 'Sohbetler')
  await page.waitForFunction(() => location.hash === '#/sohbetler'); assert.ok(await ringed())
  await next(); assert.match(await title(), /En etkili\s*Atölye Beyni/)
  assert.ok(await dialog.evaluate(element => element.classList.contains('wide')), 'Beyin\'s step stands out')
  assert.equal(await dialog.locator('.ob-beyin-list li').count(), 5)
  await button('Geri').click(); assert.equal(await title(), 'Sohbetler')
  await next(); await next(); assert.equal(await title(), 'Komuta Merkezi')
  await page.waitForFunction(() => location.hash === '#/ultra-takip')
  await next(); assert.equal(await title(), 'Etiketler ve kısayollar'); await page.waitForFunction(() => location.hash === '#/etiketler')
  await next(); assert.equal(await title(), 'Yapılacaklar')
  assert.match(await dialog.innerText(), /Bir proje ekleyince/, 'without a project the step only explains')
  await next(); assert.equal(await title(), 'Plan Ağı'); await page.waitForFunction(() => location.hash === '#/plan-agi')
  await next(); assert.equal(await title(), 'Varlıklar')
  await next(); assert.equal(await title(), 'Prototipler ve Maketler'); await page.waitForFunction(() => location.hash.startsWith('#/prototipler'))
  await next(); assert.equal(await title(), 'İşe başla')
  await dialog.locator('[data-onboarding-chat]').click();
  await dialog.waitFor({ state: 'detached' });

  // Settings › General opens the screens tour straight away, too.
  await page.locator('.ws-foot').getByRole('button', { name: 'Ayarlar', exact: true }).click();
  await page.getByRole('dialog', { name: 'Ayarlar' }).getByRole('button', { name: 'Ekranları gez' }).click();
  await dialog.waitFor();
  assert.equal(await title(), 'Ana sayfa'); assert.ok(await ringed());
  assert.match(await dialog.locator('.ob-count').innerText(), /Ekranlar · 1 \/ 10/);
  await dialog.getByRole('button', { name: 'Atla' }).click();
  await dialog.waitFor({ state: 'detached' });
  assert.deepEqual(errors, []);
  console.log('Onboarding UI checks passed.');
} catch (error) {
  console.error(error); process.exitCode = 1;
} finally {
  await browser?.close();
  await service.close();
}
