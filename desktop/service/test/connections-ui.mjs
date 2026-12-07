// AI connections in a real browser: on the Connections screen a key is pasted, saved to .env, shown as
// connected without ever showing the key again, and removed. No AI is called and no network is reached.
// Run after a UI build (npm run build, or ATOLYE_UI_DIR).
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, cp } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createService } from '../server.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const uiDir = path.resolve(process.env.ATOLYE_UI_DIR || path.join(root, 'dist'));
await mkdir(path.join(root, '.cache'), { recursive: true });
const repo = await mkdtemp(path.join(root, '.cache/connections-ui-'));
for (const dir of ['workspace', 'inbox']) await mkdir(path.join(repo, dir), { recursive: true });
await writeFile(path.join(repo, 'workspace/workspace.json'), JSON.stringify({ entities: [] }));
if (uiDir !== path.join(root, 'dist')) await cp(path.join(root, 'public/assets'), path.join(uiDir, 'assets'), { recursive: true });
const service = await createService({ repo, uiDir, mcpOptions: { home: path.join(repo, 'fake-home'), env: {} } });
const KEY = 'sk-ui-test-0123456789abcdef';

let browser;
try {
  browser = await chromium.launch({ headless: true, channel: process.env.ATOLYE_TEST_BROWSER || 'msedge' });
  const page = await (await browser.newContext({ viewport: { width: 1400, height: 1000 } })).newPage(); page.setDefaultTimeout(10000);
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await page.goto(`${service.urls.workspace}#/hazirlik`);
  const section = page.locator('.ai-conn');
  await section.waitFor();
  const card = name => section.locator('.ai-card', { hasText: name });

  assert.equal(await card('OpenAI').locator('.ai-dot').getAttribute('title'), 'Bağlı değil');
  await card('OpenAI').getByRole('button', { name: 'Bağlan' }).click();
  const form = section.locator('.ai-form');
  assert.equal(await form.getByRole('button', { name: 'Kaydet' }).isDisabled(), true, 'Save waits for a key');
  await form.getByLabel('Anahtar').fill('short');
  await form.getByRole('button', { name: 'Kaydet' }).click();
  await section.getByRole('alert').waitFor();
  await form.getByLabel('Anahtar').fill(KEY);
  await form.getByRole('button', { name: 'Kaydet' }).click();
  await card('OpenAI').getByText('Kaydedildi.').waitFor();
  assert.equal(await card('OpenAI').locator('.ai-dot').getAttribute('title'), 'Bağlı');
  assert.match(await readFile(path.join(repo, '.env'), 'utf8'), new RegExp(`OPENAI_API_KEY="${KEY}"`));
  assert.equal((await page.content()).includes(KEY), false, 'the key is never drawn again');
  // The agents' own accounts stand in the same section; Codex signs in with a ChatGPT account.
  await page.locator('.rd-sum').waitFor();
  await card('Codex').getByText('ChatGPT hesabı', { exact: true }).waitFor();
  assert.equal(await page.locator('.rd-group:not(.ai-conn) .rd-row', { hasText: 'Codex' }).count(), 0, 'not listed twice');
  if (process.env.CONNECTIONS_SHOT) await page.screenshot({ path: path.join(process.env.CONNECTIONS_SHOT, 'baglantilar.png') });

  // Another AI by its address, without a key.
  await card('Başka bir yapay zeka').getByRole('button', { name: 'Ekle' }).click();
  await form.getByLabel('Ad', { exact: true }).fill('Yerel Araç');
  await form.getByLabel('MCP adresi').fill('http://127.0.0.1:9/mcp');
  if (process.env.CONNECTIONS_SHOT) await page.screenshot({ path: path.join(process.env.CONNECTIONS_SHOT, 'baglantilar-ekle.png') });
  await form.getByRole('button', { name: 'Kaydet' }).click();
  await card('Yerel Araç').waitFor();
  assert.equal(await card('Yerel Araç').locator('.ai-dot').getAttribute('title'), 'Bağlı');

  // Removing asks twice and clears the key from .env.
  await card('OpenAI').getByRole('button', { name: 'OpenAI bağlantısını kaldır' }).click();
  await card('OpenAI').getByRole('button', { name: 'Evet, kaldır' }).click();
  await card('OpenAI').locator('.ai-dot[title="Bağlı değil"]').waitFor();
  assert.equal((await readFile(path.join(repo, '.env'), 'utf8')).includes('OPENAI_API_KEY'), false);
  assert.deepEqual(errors, []);
  console.log('connections-ui: ok');
} finally {
  await browser?.close();
  await service.close();
}
