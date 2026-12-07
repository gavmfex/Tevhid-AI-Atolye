// Real Markdown rendering, path resolution and file previews with an isolated fake agent.
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createService } from '../server.mjs';
import { createServer } from 'node:http';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../..');
await mkdir(path.join(root, '.cache'), { recursive: true });
const base = await mkdtemp(path.join(root, '.cache/local-links-ui-'));
const repo = path.join(base, 'repo'), game = path.join(base, 'Oyun Atölyesi');
const file = path.join(game, 'yerel notlar.md');
await mkdir(path.join(repo, 'workspace'), { recursive: true });
await mkdir(game, { recursive: true });
await writeFile(path.join(repo, 'workspace/workspace.json'), '{"entities":[]}');
await writeFile(file, 'Yerel dosya açıldı\nİkinci satır\nÜçüncü satır\n');
const blend = path.join(game, 'Çocuk modeli.blend'), document = path.join(game, 'Oyun notları.docx'), model = path.join(game, 'Karakter.fbx');
for (const name of [blend, document, model]) await writeFile(name, Buffer.from([1, 0, 2, 3]));
const absolute = file.replace(/\\/g, '/');
const localServer = createServer((request, response) => {
  if (request.url === '/test') { response.writeHead(302, { Location: '/page' }); response.end(); }
  else { response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); response.end('<h1>Yerel sayfa açıldı</h1>'); }
});
await new Promise(resolve => localServer.listen(0, '127.0.0.1', resolve));
const localUrl = `http://127.0.0.1:${localServer.address().port}/test`;
const links = [
  ['Windows yolu', `${absolute}:2`],
  // Escape literal backslashes for Markdown (the temporary folder starts with a dot).
  ['Ters eğik Windows yolu', `${file.replace(/\\/g, '\\\\')}:2`],
  ['Dosya adresi', `${pathToFileURL(file).href}#L2`],
  ['Başı eğik Windows yolu', `/${absolute}:2`],
  ['Göreli dosya', 'yerel%20notlar.md#L2'],
];
const markdown = links.map(([name, href]) => `[${name}](<${href}>)`).join('\n\n')
  + `\n\n[Atölye ekranı](#/ozellikler)\n\n[Yerel sayfa](${localUrl})`
  + '\n\n[Engellenen kod](javascript:alert%281%29)\n\n[Engellenen veri](data:text/html,test)'
  + `\n\n[Blender dosyası](<${blend.replace(/\\/g, '/')}>)\n\n[Belge](<${pathToFileURL(document).href}>)\n\n[Model](<${model.replace(/\\/g, '/')}>)\n\n\`${blend}\`\n\n${absolute}:2\n\n[Portlu sayfa](127.0.0.1:${localServer.address().port}/test)\n\n[Mesaj içi başlık](#ayrıntılar)\n\n## Ayrıntılar`;
let service, browser;
try {
  service = await createService({ repo, uiDir: process.env.ATOLYE_TEST_UI || path.join(root, 'dist'), stateDir: path.join(base, 'state'), mcpOptions: { home: path.join(base, 'home'), env: {} }, guiBinary: () => ({ file: process.execPath, args: [path.join(here, 'fake-claude.mjs')] }) });
  await service.sessions.create({ agent: 'claude', view: 'gui', name: 'Yerel bağlantılar', cwd: game });
  browser = await chromium.launch({ headless: true, channel: process.env.ATOLYE_TEST_BROWSER || 'msedge' });
  const page = await browser.newPage({ viewport: { width: 1400, height: 860 } });
  const launches = [];
  await page.route('**/api/open-editor', async route => {
    launches.push(route.request().postDataJSON());
    await route.fulfill({ json: { opened: 'Test application' } });
  });
  page.setDefaultTimeout(10000);
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await page.goto(`${service.urls.workspace}#/sohbetler`);
  const input = page.locator('.ac-input-row textarea');
  await input.fill(`echo:${markdown}`); await input.press('Enter');
  const reply = page.locator('.agent-markdown').filter({ hasText: 'Windows yolu' });
  await reply.waitFor();
  for (const [name] of links) {
    const link = reply.getByRole('link', { name, exact: true });
    await page.waitForFunction(label => [...document.querySelectorAll('.agent-markdown a.agent-path-link')].some(link => link.textContent === label), name);
    await link.click();
    await page.locator('.agent-file-code').filter({ hasText: 'Yerel dosya açıldı' }).waitFor();
    await page.locator('.agent-file-mark').waitFor();
    assert.ok(page.url().endsWith('#/sohbetler'), 'Opening a file preserves the chat');
    await page.locator('.agent-file').getByRole('button', { name: 'Kapat', exact: true }).click();
  }
  for (const name of ['Engellenen kod', 'Engellenen veri']) assert.equal(await reply.getByText(name, { exact: true }).getAttribute('href'), null);
  await reply.getByRole('link', { name: `${absolute}:2`, exact: true }).click();
  await page.locator('.agent-file-mark').waitFor();
  await page.locator('.agent-file').getByRole('button', { name: 'Kapat', exact: true }).click();
  await reply.getByRole('link', { name: 'Mesaj içi başlık', exact: true }).click();
  assert.ok(page.url().endsWith('#/sohbetler'));
  async function launch(click, expected) {
    const response = page.waitForResponse(response => response.url().endsWith('/api/open-editor'));
    await click(); await response;
    assert.equal(launches.at(-1)?.path, expected);
  }
  for (const [label, expected] of [['Blender dosyası', blend], ['Belge', document]]) {
    await launch(() => reply.getByRole('link', { name: label, exact: true }).click(), expected);
    assert.equal(await page.locator('.agent-file').count(), 0);
  }
  await launch(() => reply.locator('code.agent-path').filter({ hasText: blend }).click(), blend);
  await reply.getByRole('link', { name: 'Model', exact: true }).click();
  await launch(() => page.locator('.agent-file').getByRole('button', { name: 'Uygulamasında aç', exact: true }).last().click(), model);
  await page.locator('.agent-file').getByRole('button', { name: 'Kapat', exact: true }).click();
  await reply.getByRole('link', { name: 'Yerel sayfa', exact: true }).click();
  assert.equal(await page.locator('.agent-web-address input').inputValue(), localUrl);
  await page.frameLocator('.agent-web iframe').getByRole('heading', { name: 'Yerel sayfa açıldı' }).waitFor();
  await page.locator('.agent-web').getByRole('button', { name: 'Kapat', exact: true }).click();
  await reply.getByRole('link', { name: 'Portlu sayfa', exact: true }).click();
  await page.frameLocator('.agent-web iframe').getByRole('heading', { name: 'Yerel sayfa açıldı' }).waitFor();
  await page.locator('.agent-web').getByRole('button', { name: 'Kapat', exact: true }).click();
  await reply.getByRole('link', { name: 'Atölye ekranı', exact: true }).click();
  await page.waitForURL(url => url.hash === '#/ozellikler');
  assert.deepEqual(errors, []);
  console.log('Local links UI passed: Windows, file URI, leading slash and relative paths open at their line; localhost and Workshop routes work; executable URLs stay blocked.');
} finally {
  await browser?.close(); await service?.close();
  await new Promise(resolve => localServer.close(resolve));
}
