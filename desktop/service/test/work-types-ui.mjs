// Isolated service, fake agents and persisted settings. No real AI or live Workshop state.
import assert from 'node:assert/strict';
import { chromium } from '@playwright/test';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createService } from '../server.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../..');
await mkdir(path.join(root, '.cache'), { recursive: true });
const repo = await mkdtemp(path.join(root, '.cache/work-types-ui-'));
const home = path.join(repo, 'home'), game = path.join(repo, 'Örnek Oyun');
for (const dir of ['workspace', 'knowledge', 'Örnek Oyun', 'home/.codex']) await mkdir(path.join(repo, dir), { recursive: true });
await writeFile(path.join(repo, 'workspace/workspace.json'), JSON.stringify({ entities: [{ id: 'kasaba', title: 'Örnek Oyun', type: 'standalone', folder: 'projeler/kasaba', steps: [], project: { path: game, kind: 'unity' } }] }));
await writeFile(path.join(repo, 'knowledge/proje-rehberi-ornek-oyun.md'), '# Test rehberi');
await writeFile(path.join(home, '.codex/config.toml'), '[mcp_servers.blender]\ncommand="test-blender"\n[mcp_servers.other]\ncommand="test-other"\n');
let service, browser;
try {
  service = await createService({ repo, uiDir: path.join(root, 'dist'), mcpOptions: { home, env: {} }, guiBinary: () => ({ file: process.execPath, args: [path.join(here, 'fake-claude.mjs')] }), codexGuiBinary: () => ({ file: process.execPath, args: [path.join(here, 'fake-codex.mjs')] }) });
  browser = await chromium.launch({ headless: true, channel: process.env.ATOLYE_TEST_BROWSER || 'msedge' });
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 1100 } })).newPage();
  page.setDefaultTimeout(10000);
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await page.goto(`${service.urls.workspace}#/sohbetler`);
  const start = page.locator('.chat-start');
  const kinds = start.getByRole('group', { name: 'İş türü seçimi' });
  const box = start.getByLabel('İlk mesaj');
  await kinds.getByRole('button', { name: /Konsept çizim/ }).waitFor();
  assert.equal(await kinds.getByRole('button').count(), 6);
  await start.locator('.cs-place').click();
  await page.getByRole('menuitemradio', { name: /Örnek Oyun/ }).click();
  for (const [name, skill] of [['Konsept çizim', 'is-konsept-cizim'], ['UI/UX tasarım', 'is-ui-ux'], ['Animasyon', 'is-animasyon'], ['Ses', 'is-ses'], ['3B modelleme', 'is-3b-modelleme']]) {
    await kinds.getByRole('button', { name: new RegExp(name.replace('/', '\\/')) }).click();
    assert.ok((await box.inputValue()).includes(skill));
    assert.ok((await box.inputValue()).includes(path.join(repo, 'knowledge/proje-rehberi-ornek-oyun.md')));
    assert.ok((await box.inputValue()).endsWith('Tek hedef: '));
    assert.equal(await start.getByLabel('Bu sohbetin araçları').inputValue(), ['Animasyon', '3B modelleme'].includes(name) ? 'blender' : '');
    assert.equal(await start.getByRole('radio', { name: /Codex/ }).getAttribute('aria-checked'), 'true');
    assert.match(await start.getByTitle('İzin modu').innerText(), /Tam erişim/);
  }
  await start.getByLabel('Bu sohbetin araçları').press('End');
  await start.getByLabel('Bu sohbetin araçları').pressSequentially(', other');
  assert.equal(await start.getByLabel('Bu sohbetin araçları').inputValue(), 'blender, other');
  await box.fill(`${await box.inputValue()}Yeni bina hazırla.`);
  await page.reload();
  await start.waitFor();
  assert.match(await box.inputValue(), /Yeni bina hazırla\.$/);
  assert.equal(await kinds.getByRole('button', { name: /3B modelleme/ }).getAttribute('aria-pressed'), 'true');
  assert.equal(await start.getByLabel('Bu sohbetin araçları').inputValue(), 'blender, other');
  // A different place refreshes the guide but preserves the user's goal.
  await start.locator('.cs-place').click();
  await page.getByRole('menuitemradio', { name: /Projesiz/ }).click();
  await page.waitForFunction(() => document.querySelector('.cs-composer textarea').value.includes('AGENTS.md'));
  assert.match(await box.inputValue(), /Yeni bina hazırla\.$/);
  await start.locator('.cs-place').click();
  await page.getByRole('menuitemradio', { name: /Örnek Oyun/ }).click();
  await page.waitForFunction(() => document.querySelector('.cs-composer textarea').value.includes('proje-rehberi-ornek-oyun.md'));
  await start.getByLabel('Bu sohbetin araçları').fill('blender');
  if (process.env.WORK_TYPES_SHOTS) {
    await mkdir(process.env.WORK_TYPES_SHOTS, { recursive: true });
    await page.screenshot({ path: path.join(process.env.WORK_TYPES_SHOTS, 'yeni-sohbet.png'), fullPage: true });
  }
  // The edit shortcut opens the correct settings category and keeps the unsent chat intact.
  await start.getByRole('button', { name: 'İş türlerini düzenle' }).click();
  const settings = page.getByRole('dialog', { name: 'Ayarlar' });
  await settings.getByRole('heading', { name: 'İş türleri', exact: true }).waitFor();
  await settings.getByRole('button', { name: /3B modelleme/ }).click();
  if (process.env.WORK_TYPES_SHOTS) {
    await settings.locator('.settings-scroll').evaluate(node => { node.scrollTop = 24; });
    await page.screenshot({ path: path.join(process.env.WORK_TYPES_SHOTS, 'is-turleri-ayarlari.png'), fullPage: true });
  }
  await settings.getByLabel('İş türünün adı').fill('Model çalışması');
  await settings.getByLabel('Ajan', { exact: true }).selectOption('claude');
  assert.equal(await settings.getByLabel('İzin', { exact: true }).inputValue(), 'bypassPermissions');
  await settings.getByLabel('İlk mesaj şablonu').fill('Önce `{beceri}` oku ve uygula.\nProje rehberi: {projeRehberi}\nTek hedef: ');
  await settings.getByRole('button', { name: 'Değişiklikleri kaydet' }).click();
  await settings.getByRole('status').getByText(/Kaydedildi/).waitFor();
  // Add, save, reload, remove, save: empty and custom lists are not reset to defaults.
  await settings.getByRole('button', { name: '+ İş türü ekle' }).click();
  await settings.getByLabel('İş türünün adı').fill('Özel iş');
  await settings.getByRole('button', { name: 'Değişiklikleri kaydet' }).click();
  await settings.getByRole('status').getByText(/Kaydedildi/).waitFor();
  await page.keyboard.press('Escape'); await settings.waitFor({ state: 'detached' });
  await page.reload();
  await kinds.getByRole('button', { name: /Özel iş/ }).waitFor();
  await start.getByRole('button', { name: 'İş türlerini düzenle' }).click();
  await settings.getByRole('button', { name: 'Özel iş' }).click();
  await settings.getByRole('button', { name: 'İş türünü sil' }).click();
  await settings.getByRole('button', { name: 'Değişiklikleri kaydet' }).click();
  await settings.getByRole('status').getByText(/Kaydedildi/).waitFor();
  await page.keyboard.press('Escape'); await settings.waitFor({ state: 'detached' });
  assert.equal(await kinds.getByRole('button').count(), 6);
  await kinds.getByRole('button', { name: /Serbest/ }).click();
  assert.equal(await start.getByLabel('Giriş becerisi').inputValue(), '');
  await kinds.getByRole('button', { name: /Model çalışması/ }).click();
  assert.match(await start.getByTitle('İzin modu').innerText(), /İzinleri atla/);
  // User overrides beat the preset; real launch arguments are checked by the unit tests.
  await start.getByTitle('İzin modu').click();
  await page.getByRole('button', { name: /Manuel/ }).click();
  await start.getByLabel('Bu sohbetin araçları').fill('blender');
  await box.fill(`${await box.inputValue()}Onaylı kaynağı incele.`);
  const before = new Set(service.sessions.items.keys());
  await box.press('Enter');
  await start.waitFor({ state: 'detached' });
  const chat = [...service.sessions.items.values()].find(item => !before.has(item.id));
  assert.equal(chat.agent, 'claude'); assert.equal(chat.permissionMode, 'default');
  assert.deepEqual(chat.mcpAllow, ['blender']); assert.equal(chat.workType, '3b-modelleme');
  assert.deepEqual(errors, []);
  console.log('Work types UI passed: selection, overrides, draft, guide, settings CRUD and launch.');
} finally { await browser?.close(); await service?.close(); }
