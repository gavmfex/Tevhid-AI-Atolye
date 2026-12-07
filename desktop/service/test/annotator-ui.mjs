// Screenshot mark-up in a real browser: drawing, undo/clear, positions after resizing, the exported
// copy, the preview, delivery to the chosen chat only, the task link and before/after. Run after a UI
// build (npm run build, or ATOLYE_UI_DIR). The screen source and chats are fakes; no AI is called.
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, writeFile, readFile, cp, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createService } from '../server.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const uiDir = path.resolve(process.env.ATOLYE_UI_DIR || path.join(root, 'dist'));
const shots = process.env.ATOLYE_EVIDENCE_DIR ? path.resolve(process.env.ATOLYE_EVIDENCE_DIR) : null;
await mkdir(path.join(root, '.cache'), { recursive: true });
const repo = await mkdtemp(path.join(root, '.cache/annotator-ui-'));
for (const dir of ['workspace/gorev', 'inbox']) await mkdir(path.join(repo, dir), { recursive: true });
await writeFile(path.join(repo, 'workspace/gorev/notlar.md'), '# Menü düğmesi\n');
const day = new Date().toISOString().slice(0, 10);
await writeFile(path.join(repo, 'workspace/workspace.json'), JSON.stringify({ entities: [
  { id: 'menu-dugmesi', title: 'Menü düğmesi', description: '', folder: 'gorev', category: 'task', created: day, updated: day, status: 'active', steps: [{ name: 'Notlar', path: 'notlar.md' }],
    task: { state: 'ready', goal: 'Başlat düğmesi ortada dursun', criteria: [], reference: '', owner: '', kind: 'other', projectId: '', files: [], chats: [], evidence: [], feedback: [], approval: null, history: [] } },
] }, null, 2));
if (uiDir !== path.join(root, 'dist')) await cp(path.join(root, 'public/assets'), path.join(uiDir, 'assets'), { recursive: true });
const service = await createService({ repo, uiDir });
const writes = {};
for (const agent of ['claude', 'codex']) {
  const session = service.sessions.make({ id: agent, name: agent === 'claude' ? 'Arayüz sohbeti' : 'Başka sohbet', agent, cwd: repo, status: 'running', open: true, pinned: false, createdAt: new Date().toISOString(), cols: 90, rows: 30 });
  service.sessions.items.set(agent, session); await service.sessions.hydrate(session);
  writes[agent] = []; session.process = { write: data => writes[agent].push(data), resize() {}, kill() {}, onExit: () => ({ dispose() {} }) };
}
const hash = async file => createHash('sha256').update(await readFile(file)).digest('hex');
const registry = async () => JSON.parse(await readFile(path.join(repo, 'workspace/workspace.json'), 'utf8')).entities[0];

let browser;
try {
  browser = await chromium.launch({ headless: true, channel: process.env.ATOLYE_TEST_BROWSER || 'msedge' });
  const context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const page = await context.newPage(); page.setDefaultTimeout(10000);
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  const calls = []; page.on('request', request => calls.push(`${request.method()} ${new URL(request.url()).pathname}`));

  // Two flat test screenshots made by the browser itself: "before" is blue, "after" is green.
  await page.goto(service.urls.workspace);
  const sources = {};
  for (const [name, color] of [['once', '#2050a0'], ['sonra', '#208050'], ['cizim', '#606060']]) {
    const data = await page.evaluate(fill => { const canvas = document.createElement('canvas'); canvas.width = 1600; canvas.height = 900; const context = canvas.getContext('2d'); context.fillStyle = fill; context.fillRect(0, 0, 1600, 900); context.fillStyle = '#fff'; context.fillRect(700, 400, 200, 100); return canvas.toDataURL('image/png').split(',')[1]; }, color);
    sources[name] = path.join(repo, 'inbox', `ekran-${name}.png`);
    await writeFile(sources[name], Buffer.from(data, 'base64'));
  }
  const originalHash = await hash(sources.once);
  let nextSource = sources.once;
  await page.route('**/api/screens', route => route.fulfill({ json: { windows: [{ hwnd: 7, title: 'Unity - Oyun', process: 'Unity', width: 1600, height: 900, minimized: false, kind: 'unity' }], android: [], avds: [], tools: {} } }));
  await page.route('**/api/screens/window/**', route => route.fulfill({ status: 503, json: { error: 'Test: akış yok' } }));
  await page.route('**/api/screens/snapshot', route => route.fulfill({ status: 201, json: { path: nextSource, name: path.basename(nextSource), size: 1 } }));
  await page.addInitScript(() => localStorage.setItem('atolye.screens', JSON.stringify([{ kind: 'window', hwnd: 7, label: 'Unity - Oyun', process: 'Unity' }])));
  await page.reload();
  await page.getByRole('button', { name: 'Ekranlar' }).first().click();

  const openAnnotator = async () => {
    await page.getByRole('button', { name: "AI'a göster" }).click();
    const dialog = page.getByRole('dialog', { name: 'Ekran görüntüsünü işaretle' });
    await dialog.locator('.annotator-frame svg').waitFor();
    return dialog;
  };
  let dialog = await openAnnotator();
  const svg = dialog.locator('.annotator-frame svg');
  const drag = async (tool, from, to) => {
    await dialog.getByRole('button', { name: tool, exact: true }).click();
    const box = await svg.boundingBox();
    await page.mouse.move(box.x + box.width * from[0], box.y + box.height * from[1]);
    await page.mouse.down();
    if (to) await page.mouse.move(box.x + box.width * to[0], box.y + box.height * to[1], { steps: 6 });
    await page.mouse.up();
  };
  const badges = () => svg.locator('[data-badge]').count();
  await drag('Alan', [0.25, 0.25], [0.5, 0.5]);
  await drag('Ok', [0.8, 0.2], [0.62, 0.42]);
  await drag('Not', [0.75, 0.75]);
  assert.equal(await badges(), 3);
  await dialog.getByRole('button', { name: 'Geri al' }).click();
  assert.equal(await badges(), 2, 'Undo removes the last mark.');
  await dialog.getByRole('button', { name: 'Temizle', exact: true }).click();
  assert.equal(await badges(), 0, 'Clear removes every mark.');
  await drag('Alan', [0.25, 0.25], [0.5, 0.5]);
  await drag('Daire', [0.6, 0.6], [0.7, 0.72]);
  await drag('Not', [0.85, 0.15]);
  assert.equal(await badges(), 3);

  // The marks live in image pixels: after a resize the number still sits at the same image spot.
  const relative = async () => { const box = await svg.boundingBox(); const badge = await svg.locator('[data-badge="1"] circle').boundingBox(); return { x: (badge.x + badge.width / 2 - box.x) / box.width, y: (badge.y + badge.height / 2 - box.y) / box.height, width: box.width }; };
  const wide = await relative();
  await page.setViewportSize({ width: 900, height: 700 });
  await page.waitForTimeout(200);
  const narrow = await relative();
  assert.ok(Math.abs(narrow.width - wide.width) > 50, 'The image was displayed at another size.');
  for (const [a, b] of [[wide.x, narrow.x], [wide.y, narrow.y]]) assert.ok(Math.abs(a - b) < 0.005, `Mark stayed in place (${a} vs ${b}).`);
  assert.ok(Math.abs(wide.x - 0.25) < 0.02 && Math.abs(wide.y - 0.25) < 0.03);
  await page.setViewportSize({ width: 1400, height: 900 });

  const notes = dialog.locator('.annotator-notes input');
  await notes.nth(0).fill('Bu alan boş kalsın');
  await notes.nth(2).fill('Başlat düğmesi buraya');
  await dialog.getByLabel('Genel not').fill('Menü ekranı');
  // The current chat is suggested now; explicitly clear it to exercise the no-target state.
  await dialog.getByLabel('Gönderilecek sohbet').selectOption('');
  assert.equal(await dialog.getByRole('button', { name: 'Önizleme' }).isDisabled(), true, 'Nothing is sent without a target.');
  await dialog.getByLabel('Gönderilecek sohbet').selectOption('claude');
  await dialog.getByLabel('Göreve bağla').selectOption('menu-dugmesi');
  assert.ok(!calls.some(call => /attachments|\/input$|feedback/.test(call)), 'Nothing is saved or sent while marking.');
  if (shots) { await mkdir(shots, { recursive: true }); await page.screenshot({ path: path.join(shots, 'isaretleme-genis.png') }); }

  await dialog.getByRole('button', { name: 'Önizleme' }).click();
  const message = await dialog.locator('.annotator-message').innerText();
  assert.match(message, /^Ekran görüntüsü üzerinde geri bildirim: Unity - Oyun\nİşaretli görüntü: .+isaretli.+\.png\nKaynak görüntü \(değiştirilmedi\): .+ekran-once\.png\nGörev: Menü düğmesi\n\nİşaretler:\n1\. Alan — Bu alan boş kalsın\n2\. Daire\n3\. Not — Başlat düğmesi buraya\n\nNot: Menü ekranı$/);
  const marked = /İşaretli görüntü: (.+)/.exec(message)[1];
  assert.ok((await stat(marked)).size > 1000, 'The marked copy is a separate file.');
  assert.equal(writes.claude.length + writes.codex.length, 0, 'The preview sends nothing.');
  // The exported copy: red stroke on the area's left edge, tint inside, original colour elsewhere.
  const pixels = await dialog.locator('.annotator-frame img').evaluate(async image => {
    await image.decode(); const canvas = document.createElement('canvas'); canvas.width = image.naturalWidth; canvas.height = image.naturalHeight;
    const context = canvas.getContext('2d'); context.drawImage(image, 0, 0);
    const at = (x, y) => [...context.getImageData(Math.round(x * canvas.width), Math.round(y * canvas.height), 1, 1).data];
    return { size: [canvas.width, canvas.height], edge: at(0.25, 0.375), inside: at(0.375, 0.32), outside: at(0.1, 0.9) };
  });
  assert.deepEqual(pixels.size, [1600, 900], 'Full resolution.');
  assert.ok(pixels.edge[0] > 200 && pixels.edge[1] < 100, `Red stroke on the edge (${pixels.edge}).`);
  assert.ok(pixels.inside[0] > 0x20 + 10 && pixels.inside[2] < 0xa0, `Tinted inside (${pixels.inside}).`);
  assert.deepEqual(pixels.outside.slice(0, 3), [0x20, 0x50, 0xa0], 'Untouched elsewhere.');
  if (shots) await page.screenshot({ path: path.join(shots, 'isaretleme-onizleme.png') });

  await dialog.getByRole('button', { name: 'Sohbete ekle' }).click();
  await dialog.waitFor({ state: 'detached' });
  const delivered = writes.claude.join('');
  assert.ok(delivered.includes(marked) && delivered.includes('1. Alan — Bu alan boş kalsın'), 'The chosen chat got the message.');
  assert.ok(!delivered.includes('\r'), 'Added to the message box without sending.');
  assert.deepEqual(writes.codex, [], 'Other chats got nothing.');
  let task = (await registry()).task;
  assert.equal(task.feedback.length, 1); assert.equal(task.feedback[0].source, sources.once); assert.equal(task.feedback[0].image, marked);
  assert.deepEqual(task.chats.map(chat => chat.id), ['claude']); assert.equal(task.state, 'ready');
  assert.equal(await hash(sources.once), originalHash, 'The source image is unchanged.');

  // Second round: the annotator offers before/after against the earlier feedback.
  nextSource = sources.sonra;
  dialog = await openAnnotator();
  await dialog.getByLabel('Göreve bağla').selectOption('menu-dugmesi');
  await dialog.getByRole('button', { name: 'Önce / sonra' }).click();
  await dialog.locator('.compare-images img').nth(1).waitFor();
  assert.equal(await dialog.locator('.compare-images img').count(), 2);
  if (shots) await page.screenshot({ path: path.join(shots, 'once-sonra.png') });
  await dialog.getByRole('button', { name: 'Kapat' }).click();

  // The task panel compares the first feedback with a later image evidence.
  await fetch(`${service.origin}/api/workspace/cards/menu-dugmesi/task/evidence`, { method: 'POST', headers: { Authorization: `Bearer ${service.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ text: 'Düzeltilmiş ekran', kind: 'image', path: sources.sonra }) });
  await page.goto(service.urls.workspace + '#/menu-dugmesi');
  const panel = page.locator('.task-panel');
  await panel.locator('.task-feedback img').waitFor();
  await panel.getByRole('button', { name: 'Önce / sonra' }).click();
  await page.locator('.task-compare-dialog .compare-images img').nth(1).waitFor();
  if (shots) await page.screenshot({ path: path.join(shots, 'gorev-once-sonra.png') });
  await page.keyboard.press('Escape');
  await page.locator('.task-compare-dialog button[aria-label="Kapat"]').click();

  // Paint-like pen: a drawing layer under the marks. Strokes get no number, the eraser wipes only the
  // drawing, undo/redo cover both, and the message says once that the image was drawn on.
  await page.goto(`${service.urls.workspace}#/`);
  await page.getByRole('button', { name: 'Ekranlar' }).first().click();
  nextSource = sources.cizim;
  dialog = await openAnnotator();
  const pen = dialog.locator('.annotator-frame svg');
  const stroke = async (points) => {
    await pen.waitFor(); const box = await pen.boundingBox(), at = ([x, y]) => [box.x + box.width * x, box.y + box.height * y];
    await page.mouse.move(...at(points[0])); await page.mouse.down();
    for (let i = 1; i < points.length; i++) await page.mouse.move(...at(points[i]), { steps: 4 });
    await page.mouse.up();
  };
  const wave = (x0, x1, y, amp) => Array.from({ length: 25 }, (_, i) => [x0 + (x1 - x0) * i / 24, y + Math.sin(i / 24 * Math.PI * 3) * amp]);
  // Pixels of the paint layer (image coordinates as fractions): alpha and colour.
  const layerAt = (...spots) => dialog.locator('canvas.annotator-paint').evaluate((canvas, spots) => { const context = canvas.getContext('2d'); return spots.map(([x, y]) => [...context.getImageData(Math.round(x * canvas.width), Math.round(y * canvas.height), 1, 1).data]); }, spots);
  await dialog.getByRole('button', { name: 'Kalem', exact: true }).click();
  await dialog.getByRole('button', { name: 'Sarı', exact: true }).click();
  await dialog.getByRole('slider', { name: 'Kalınlık' }).fill('14');
  await stroke(wave(0.12, 0.5, 0.3, 0.07));
  // A house drawn over the image: green walls, red roof, blue door, with the colour picker.
  await dialog.getByRole('button', { name: 'Yeşil', exact: true }).click();
  await dialog.getByRole('slider', { name: 'Kalınlık' }).fill('6');
  await stroke([[0.62, 0.8], [0.62, 0.55], [0.82, 0.55], [0.82, 0.8], [0.62, 0.8]]);
  await dialog.getByRole('button', { name: 'Kırmızı', exact: true }).click();
  await stroke([[0.6, 0.56], [0.72, 0.4], [0.84, 0.56]]);
  await dialog.getByLabel('Başka renk').fill('#3366ff');
  await stroke([[0.7, 0.8], [0.7, 0.67], [0.74, 0.67], [0.74, 0.8]]);
  assert.equal(await badges(), 0, 'Pen strokes are not numbered marks.');
  assert.equal(await dialog.locator('.annotator-notes input').count(), 0, 'Pen strokes ask for no note.');
  let [yellow, roof, door, empty] = await layerAt([0.12, 0.3], [0.66, 0.48], [0.7, 0.75], [0.3, 0.9]);
  assert.ok(yellow[3] > 200 && yellow[0] > 200 && yellow[1] > 180 && yellow[2] < 80, `Yellow brush (${yellow}).`);
  assert.ok(roof[3] > 200 && roof[0] > 200 && roof[1] < 100, `Red roof (${roof}).`);
  assert.ok(door[3] > 200 && door[2] > 200 && door[0] < 100, `Picked blue (${door}).`);
  assert.equal(empty[3], 0, 'The layer is clear elsewhere.');
  // A numbered arrow on top; the eraser goes over the arrow but only the drawing loses pixels.
  await drag('Ok', [0.9, 0.15], [0.5, 0.3]);
  assert.equal(await badges(), 1);
  if (shots) { await mkdir(shots, { recursive: true }); await page.screenshot({ path: path.join(shots, 'serbest-cizim-paint.png') }); await dialog.locator('.annotator-side').screenshot({ path: path.join(shots, 'serbest-cizim-arac-cubugu.png') }); }
  await dialog.getByRole('button', { name: 'Silgi', exact: true }).click();
  await dialog.getByRole('slider', { name: 'Kalınlık' }).fill('20');
  await stroke([[0.1, 0.3], [0.55, 0.3]]);
  [yellow] = await layerAt([0.12, 0.3]);
  assert.equal(yellow[3], 0, 'The eraser wiped the drawing.');
  assert.equal(await badges(), 1, 'The eraser leaves the marks alone.');
  await page.keyboard.press('Control+z');
  [yellow] = await layerAt([0.12, 0.3]);
  assert.ok(yellow[3] > 200, 'Undo brings the erased paint back.');
  await page.keyboard.press('Control+y');
  [yellow] = await layerAt([0.12, 0.3]);
  assert.equal(yellow[3], 0, 'Redo erases again.');
  await dialog.getByRole('button', { name: 'Geri al' }).click();
  await dialog.locator('.annotator-notes input').nth(0).fill('Ev buraya');
  await dialog.getByLabel('Gönderilecek sohbet').selectOption('claude');
  await dialog.getByRole('button', { name: 'Önizleme' }).click();
  const drawnText = await dialog.locator('.annotator-message').innerText();
  assert.match(drawnText, /\nİşaretler:\n1\. Ok — Ev buraya\n\nÜzerine çizim yapıldı\.$/, `One line for the drawing (${drawnText}).`);
  const exported = await dialog.locator('.annotator-frame img').evaluate(async image => {
    await image.decode(); const canvas = document.createElement('canvas'); canvas.width = image.naturalWidth; canvas.height = image.naturalHeight;
    const context = canvas.getContext('2d'); context.drawImage(image, 0, 0);
    const at = (x, y) => [...context.getImageData(Math.round(x * canvas.width), Math.round(y * canvas.height), 1, 1).data];
    return { yellow: at(0.12, 0.3), roof: at(0.66, 0.48), outside: at(0.3, 0.9) };
  });
  assert.ok(exported.yellow[0] > 200 && exported.yellow[2] < 80, `The exported image carries the drawing (${exported.yellow}).`);
  assert.ok(exported.roof[0] > 200 && exported.roof[1] < 100);
  assert.deepEqual(exported.outside.slice(0, 3), [0x60, 0x60, 0x60], 'Untouched elsewhere.');
  if (shots) await page.screenshot({ path: path.join(shots, 'serbest-cizim-onizleme.png') });
  await dialog.getByRole('button', { name: 'Düzenlemeye dön' }).click();
  // The drawing survives closing: the draft reopens with it.
  await dialog.getByRole('button', { name: 'Çizimi temizle' }).click();
  [roof] = await layerAt([0.66, 0.48]);
  assert.equal(roof[3], 0, 'Clear the drawing empties the layer.');
  assert.equal(await badges(), 1, 'and keeps the marks.');
  await page.keyboard.press('Control+z');
  await dialog.getByRole('button', { name: 'Kapat' }).click();
  await dialog.waitFor({ state: 'detached' });
  dialog = await openAnnotator();
  await page.waitForTimeout(200);
  [roof] = await layerAt([0.66, 0.48]);
  assert.ok(roof[3] > 200, 'The drawing came back with the draft.');
  await dialog.getByRole('button', { name: 'Kapat' }).click();
  await dialog.waitFor({ state: 'detached' });

  // Open first, then resize: the live-screen launcher is hidden in narrow windows.
  await page.goto(`${service.urls.workspace}#/`);
  await page.getByRole('button', { name: 'Ekranlar' }).first().click();
  nextSource = sources.once;
  dialog = await openAnnotator();
  await page.setViewportSize({ width: 420, height: 860 });
  await drag('Alan', [0.3, 0.3], [0.6, 0.6]);
  const columns = await dialog.locator('.annotator-body').evaluate(element => getComputedStyle(element).gridTemplateColumns.split(' ').length);
  assert.equal(columns, 1);
  if (shots) await page.screenshot({ path: path.join(shots, 'isaretleme-dar.png') });

  assert.ok(!calls.some(call => /coordinator|\/gui\/.+\/send/.test(call)), 'No AI call.');
  assert.equal(calls.filter(call => /\/sessions\/.+\/input$/.test(call)).length, 1, 'Exactly one delivery, to the chosen chat.');
  assert.deepEqual(errors, []);
  console.log('Annotator UI checks passed.');
} catch (error) {
  console.error(error); process.exitCode = 1
} finally {
  await browser?.close();
  await service.close();
}
