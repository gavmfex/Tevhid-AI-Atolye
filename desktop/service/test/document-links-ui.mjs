// All fixtures and launches are isolated; no user chats, browser destinations or desktop apps are opened.
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const { createService } = await import(process.env.ATOLYE_TEST_SERVICE ? pathToFileURL(process.env.ATOLYE_TEST_SERVICE).href : new URL('../server.mjs', import.meta.url).href);

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
await mkdir(path.join(root, '.cache'), { recursive: true });
const repo = await mkdtemp(path.join(root, '.cache/document-links-ui-'));
const folder = path.join(repo, 'workspace/baglantilar'); await mkdir(folder, { recursive: true });
const blend = path.join(folder, 'Çocuk modeli.blend');
const image = path.join(folder, 'Örnek resim.png');
await writeFile(image, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6UAAAAABJRU5ErkJggg==', 'base64'));
await writeFile(blend, Buffer.from([1, 0, 2, 3]));
await writeFile(path.join(folder, 'notlar.md'), '# Doğru dosya açıldı\n\nNot içeriği.');
await writeFile(path.join(folder, 'ikinci.html'), '<!doctype html><h1>İkinci sayfa</h1>');
await writeFile(path.join(folder, 'rapor.html'), `<!doctype html><html><head><meta charset="utf-8"></head><body><h1>HTML bağlantıları</h1><a href="notlar.md">Göreli not</a><a href="${pathToFileURL(blend).href}">Blender kaynağı</a><a href="atolye://ozellikler">Atölye ekranı</a><a href="#bolum">Sayfa bölümü</a><h2 id="bolum">Bölüm</h2><a href="ikinci.html">Diğer HTML</a><a href="mailto:deneme@example.com">E-posta</a><a href="notlar.md" download>İndir</a></body></html>`);
await writeFile(path.join(folder, 'rapor.md'), `# Markdown bağlantıları\n\n[Göreli not](notlar.md)\n\n[Blender kaynağı](<${blend.replace(/\\/g, '/')}>)\n\n[Dosya adresi](<${pathToFileURL(blend).href}>)\n\n[Atölye ekranı](atolye://ozellikler)\n\n[Başlığa git](#deneme-başlığı)\n\n[E-posta](mailto:deneme@example.com)\n\n[Telefon](tel:+905551234567)\n\n[Kayıp dosya](kayip.txt)\n\n[Engelli](javascript:alert%281%29)\n\n## Deneme başlığı\n\nAyrıntı.\n\nDipnot[^bir].\n\n[^bir]: Dipnot metni.`);
await writeFile(path.join(folder, 'resimler.md'), `# Resim bağlantıları\n\n![Göreli resim](<Örnek resim.png>)\n\n![Dosya resmi](<${pathToFileURL(image).href}>)\n\n![Windows resmi](<${image.replace(/\\/g, '/')}>)`);
await writeFile(path.join(repo, 'workspace/workspace.json'), JSON.stringify({ entities: [{ id: 'baglantilar', title: 'Bağlantılar', folder: 'baglantilar', status: 'active', steps: [{ name: 'HTML', path: 'rapor.html' }, { name: 'Markdown', path: 'rapor.md' }, { name: 'Resimler', path: 'resimler.md' }] }] }));
let service, browser;
try {
  service = await createService({ repo, uiDir: process.env.ATOLYE_TEST_UI || path.join(root, 'dist'), stateDir: path.join(repo, 'state'), mcpOptions: { home: path.join(repo, 'home'), env: {} } });
  browser = await chromium.launch({ headless: true, channel: process.env.ATOLYE_TEST_BROWSER || 'msedge' });
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } }); page.setDefaultTimeout(10000);
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  const opened = [];
  for (const endpoint of ['open-editor', 'open-external']) await page.route(`**/api/${endpoint}`, async route => {
    opened.push({ endpoint, ...route.request().postDataJSON() });
    await route.fulfill({ json: { opened: true } });
  });
  async function openApp(click, endpoint, expected) {
    const response = page.waitForResponse(response => response.url().endsWith(`/api/${endpoint}`));
    await click(); await response;
    assert.equal(opened.at(-1)[endpoint === 'open-editor' ? 'path' : 'href'], expected);
  }
  const go = async step => { await page.goto(`${service.urls.workspace}#/baglantilar/${step}`); };
  await go(1);
  const markdown = page.locator('.mak-markdown');
  await markdown.getByRole('heading', { name: 'Markdown bağlantıları' }).waitFor();
  await markdown.getByRole('link', { name: 'Göreli not', exact: true }).click();
  await page.locator('.file-preview').getByRole('heading', { name: 'Doğru dosya açıldı' }).waitFor();
  await page.locator('.file-preview > header button').last().click();
  await openApp(() => markdown.getByRole('link', { name: 'Blender kaynağı', exact: true }).click(), 'open-editor', blend);
  await openApp(() => markdown.getByRole('link', { name: 'Dosya adresi', exact: true }).click(), 'open-editor', blend);
  await markdown.getByRole('link', { name: 'Başlığa git', exact: true }).click();
  assert.ok(page.url().endsWith('#/baglantilar/1'));
  assert.equal(await markdown.getByRole('heading', { name: 'Deneme başlığı' }).getAttribute('id'), 'deneme-başlığı');
  await markdown.locator('a[href="#user-content-fn-bir"]').click();
  assert.ok(page.url().endsWith('#/baglantilar/1'), 'Footnotes preserve the app route');
  await openApp(() => markdown.getByRole('link', { name: 'E-posta', exact: true }).click(), 'open-external', 'mailto:deneme@example.com');
  await openApp(() => markdown.getByRole('link', { name: 'Telefon', exact: true }).click(), 'open-external', 'tel:+905551234567');
  assert.equal(await markdown.getByText('Engelli', { exact: true }).getAttribute('href'), null);
  await markdown.getByRole('link', { name: 'Kayıp dosya', exact: true }).click();
  await page.locator('.desktop-error').filter({ hasText: 'Dosya bulunamadı' }).waitFor();
  await page.locator('.desktop-error button').click();
  await markdown.getByRole('link', { name: 'Atölye ekranı', exact: true }).click();
  await page.waitForURL(url => url.hash === '#/ozellikler');

  await go(0);
  let frame = page.frameLocator('iframe.report-frame');
  await frame.getByRole('heading', { name: 'HTML bağlantıları' }).waitFor();
  await frame.getByRole('link', { name: 'Göreli not', exact: true }).click();
  await page.locator('.file-preview').getByRole('heading', { name: 'Doğru dosya açıldı' }).waitFor();
  await page.locator('.file-preview > header button').last().click();
  await openApp(() => frame.getByRole('link', { name: 'Blender kaynağı', exact: true }).click(), 'open-editor', blend);
  await frame.getByRole('link', { name: 'Sayfa bölümü', exact: true }).click();
  assert.ok(page.url().endsWith('#/baglantilar/0'));
  assert.equal(await frame.getByRole('link', { name: 'İndir', exact: true }).getAttribute('target'), null);
  await openApp(() => frame.getByRole('link', { name: 'E-posta', exact: true }).click(), 'open-external', 'mailto:deneme@example.com');
  await frame.getByRole('link', { name: 'Diğer HTML', exact: true }).click();
  await frame.getByRole('heading', { name: 'İkinci sayfa' }).waitFor();
  await go(0); frame = page.frameLocator('iframe.report-frame');
  await frame.getByRole('link', { name: 'Atölye ekranı', exact: true }).click();
  await page.waitForURL(url => url.hash === '#/ozellikler');
  await go(2);
  for (const label of ['Göreli resim', 'Dosya resmi', 'Windows resmi']) {
    await page.getByRole('img', { name: label, exact: true }).waitFor();
    await page.waitForFunction(label => [...document.querySelectorAll('.mak-markdown img')].some(img => img.alt === label && img.naturalWidth > 0), label);
  }
  assert.deepEqual(errors, []);
  console.log('Document links UI passed: Markdown/HTML relative files, Windows paths, file URIs, desktop apps, Workshop routes, headings, footnotes, mail/phone handlers, missing files and nested HTML navigation.');
} finally { await browser?.close(); await service?.close(); }
