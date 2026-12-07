// Fake agent, isolated files and intercepted external URLs; no real account or generation.
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createService } from '../server.mjs';

const here = path.dirname(fileURLToPath(import.meta.url)), root = path.resolve(here, '../../..');
await mkdir(path.join(root, '.cache'), { recursive: true });
const base = await mkdtemp(path.join(root, '.cache/chat-media-ui-'));
const repo = path.join(base, 'repo'), game = path.join(base, 'Oyun Atölyesi');
await mkdir(path.join(repo, 'workspace'), { recursive: true });
await mkdir(path.join(game, 'resimler'), { recursive: true });
await writeFile(path.join(repo, 'workspace/workspace.json'), '{"entities":[]}');
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64');
const image = path.join(game, 'resimler', 'üretilen görsel.svg');
await writeFile(image, '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360" viewBox="0 0 640 360"><rect width="640" height="360" fill="#d8e8df"/><circle cx="320" cy="150" r="80" fill="#387458"/><text x="320" y="285" text-anchor="middle" font-family="sans-serif" font-size="28" fill="#244c3a">Atölye görsel önizleme</text></svg>');
await writeFile(path.join(game, 'notlar.md'), 'Birinci satır\nİkinci satır\n');
await writeFile(path.join(game, 'resimler', 'small.png'), png);
const external = 'https://media-check.example/page?a=1&b=2#detail';
const markdown = [
  `![Yerel üretim](<${image.replace(/\\/g, '/')}>)`,
  `![Dosya URI](<${pathToFileURL(image).href}>)`,
  '![Göreli resim](resimler/small.png)',
  '[Görsel dosyası](<resimler/üretilen görsel.svg>)',
  '`resimler/small.png`',
  'Düz yol: resimler/small.png.',
  'Düz metin dosyası: ./notlar.md:2',
  'Klasör: ./resimler/',
  'Yerel adres: localhost:54321/media',
  `![Web görseli](https://media-check.example/remote.png)`,
  '[![Bağlı resim](resimler/small.png)](https://media-check.example/page)',
  '![Eksik resim](resimler/yok.png)',
  '[Sonradan oluşacak](resimler/sonra.png)',
  '[Engellenen kod](javascript:alert%281%29)',
  '![Engellenen veri](data:image/svg+xml,test)',
  `[Web bağlantısı](${external})`,
  '```txt\nresimler/small.png\n```',
].join('\n\n');
let service, browser;
try {
  service = await createService({ repo, uiDir: process.env.ATOLYE_TEST_UI || path.join(root, 'dist'), stateDir: path.join(base, 'state'), downloadDir: path.join(base, 'Downloads'), mcpOptions: { home: path.join(base, 'home'), env: {} }, guiBinary: () => ({ file: process.execPath, args: [path.join(here, 'fake-claude.mjs')] }) });
  await service.sessions.create({ agent: 'claude', view: 'gui', name: 'Görsel ve bağlantı denemesi', cwd: game });
  browser = await chromium.launch({ headless: true, channel: process.env.ATOLYE_TEST_BROWSER || 'msedge' });
  const context = await browser.newContext({ viewport: { width: 1400, height: 900 }, acceptDownloads: true });
  await context.route('https://media-check.example/**', route => route.request().url().endsWith('.png') ? route.fulfill({ contentType: 'image/png', body: png }) : route.fulfill({ contentType: 'text/html', body: '<h1>Web açıldı</h1>' }));
  await context.route('http://localhost:54321/**', route => route.fulfill({ contentType: 'text/html', body: '<h1>Yerel sayfa</h1>' }));
  const page = await context.newPage(); page.setDefaultTimeout(10000);
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await page.goto(`${service.urls.workspace}#/sohbetler`);
  await page.locator('.ac-input-row textarea').fill(`echo:${markdown}`);
  await page.locator('.ac-input-row textarea').press('Enter');
  const reply = page.locator('.agent-row.assistant .agent-markdown').filter({ hasText: 'Sonradan oluşacak' });
  await reply.waitFor();
  await page.locator('.agent-row.user .chat-image img').first().waitFor();
  for (const name of ['Yerel üretim', 'Dosya URI', 'Göreli resim', 'Web görseli', 'Bağlı resim']) {
    await reply.getByRole('img', { name, exact: true }).waitFor();
    await page.waitForFunction(label => [...document.querySelectorAll('.agent-row.assistant .chat-image img')].some(img => img.alt === label && img.complete && img.naturalWidth > 0), name);
  }
  assert.equal(await reply.locator('a button, button button, pre .chat-image').count(), 0, 'No nested controls or previews in fenced code');
  assert.equal(await reply.locator('.chat-linked-image').getByRole('link', { name: 'Bağlantıyı aç' }).getAttribute('href'), 'https://media-check.example/page');
  await reply.getByRole('button', { name: 'Görseli aç: Yerel üretim', exact: true }).click();
  const dialog = page.getByRole('dialog'); await dialog.waitFor();
  await dialog.getByRole('button', { name: '1:1', exact: true }).click();
  await dialog.getByRole('status').filter({ hasText: image }).waitFor();
  const download = page.waitForResponse(response => response.url().endsWith('/api/files/download-image'));
  await dialog.getByRole('button', { name: 'İndir', exact: true }).click();
  const saved = await (await download).json();
  assert.equal(saved.path, path.join(base, 'Downloads', 'üretilen görsel.svg'));
  assert.deepEqual(await readFile(saved.path), await readFile(image));
  await dialog.getByRole('status').filter({ hasText: `Kaydedildi: ${saved.path}` }).waitFor();
  const revealDownloaded = page.waitForResponse(response => response.url().endsWith('/api/reveal'));
  await dialog.getByRole('button', { name: 'İndirilen dosyayı göster' }).click();
  assert.equal((await revealDownloaded).request().postDataJSON().path, saved.path);
  await page.screenshot({ path: path.join(base, 'gorsel-indirme-kaydi.png') });
  await page.route('**/api/files/download-image', route => route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'Deneme: dosya kaydedilemedi' }) }));
  await dialog.getByRole('button', { name: 'İndir', exact: true }).click();
  await dialog.getByRole('status').filter({ hasText: 'Deneme: dosya kaydedilemedi' }).waitFor();
  assert.equal(await dialog.getByRole('button', { name: 'İndirilen dosyayı göster' }).count(), 0, 'A failed save must not report success');
  await page.unroute('**/api/files/download-image');
  await page.keyboard.press('Escape'); await dialog.waitFor({ state: 'detached' });
  await reply.getByRole('link', { name: './notlar.md:2', exact: true }).click();
  await page.locator('.agent-file-code').filter({ hasText: 'İkinci satır' }).waitFor();
  await page.locator('.agent-file-mark').waitFor();
  await page.locator('.agent-file').getByRole('button', { name: 'Kapat', exact: true }).click();
  const revealed = page.waitForResponse(response => response.url().endsWith('/api/reveal') && response.request().method() === 'POST');
  await reply.getByRole('link', { name: './resimler/', exact: true }).click();
  assert.equal((await revealed).request().postDataJSON().path, path.join(game, 'resimler'));
  await reply.getByRole('link', { name: 'localhost:54321/media', exact: true }).click();
  await page.frameLocator('.agent-web iframe').getByRole('heading', { name: 'Yerel sayfa' }).waitFor();
  await page.locator('.agent-web').getByRole('button', { name: 'Kapat', exact: true }).click();
  await reply.locator('.chat-image').filter({ hasText: 'Eksik resim' }).getByRole('button', { name: 'Yeniden dene' }).waitFor();
  await writeFile(path.join(game, 'resimler', 'yok.png'), png);
  await reply.locator('.chat-image').filter({ hasText: 'Eksik resim' }).getByRole('button', { name: 'Yeniden dene' }).click();
  await reply.getByRole('img', { name: 'Eksik resim', exact: true }).waitFor();
  const missing = reply.getByRole('button', { name: /Sonradan oluşacak/ }); await missing.waitFor();
  await writeFile(path.join(game, 'resimler', 'sonra.png'), png);
  await missing.click();
  await reply.getByRole('link', { name: 'Sonradan oluşacak', exact: true }).waitFor();
  assert.equal(await reply.getByText('Engellenen kod', { exact: true }).getAttribute('href'), null);
  const popup = context.waitForEvent('page'); await reply.getByRole('link', { name: 'Web bağlantısı', exact: true }).click();
  const opened = await popup; await opened.waitForLoadState('domcontentloaded'); assert.equal(opened.url(), external); await opened.close();
  await reply.getByRole('button', { name: 'Görseli aç: Göreli resim', exact: true }).focus(); await page.keyboard.press('Enter');
  await dialog.waitFor(); await page.keyboard.press('Escape');
  assert.equal(await page.locator('.agent-rewind').count(), 0, 'Esc in an image must not open chat rewind');
  await reply.getByRole('img', { name: 'Yerel üretim', exact: true }).scrollIntoViewIfNeeded();
  await page.screenshot({ path: path.join(base, 'sohbet-gorselleri-genis.png') });
  await page.setViewportSize({ width: 600, height: 860 });
  await reply.getByRole('img', { name: 'Yerel üretim', exact: true }).scrollIntoViewIfNeeded();
  assert.ok(await reply.getByRole('img', { name: 'Yerel üretim', exact: true }).evaluate(img => img.getBoundingClientRect().right <= innerWidth));
  await page.screenshot({ path: path.join(base, 'sohbet-gorselleri.png'), fullPage: true });
  assert.deepEqual(errors, []);
  console.log(`Chat media UI passed: local/file/relative/remote images, inline paths, zoom, keyboard, download, retry, safe links and narrow layout. Screenshot: ${path.join(base, 'sohbet-gorselleri.png')}`);
} finally { await browser?.close(); await service?.close(); }
