// Telefon Ekranı in a real browser (2026-11-25), with a fake adb and a fake Claude (no phone, no AI). The phone
// button beside a chat's message box (Claude and Codex chats, also in Ultra Takip's chat panel) puts the phone's
// screen into that box; with two phones it asks which one; without one it warns in Turkish. The left menu's
// Telefon Ekranı shows the phone, takes a screenshot, sets the shortcut and lists the phone pictures by day.
// Run after a UI build (npm run build). ATOLYE_SHOTS=<folder> saves sohbet-telefon-dugmesi.png,
// sohbet-telefon-eklendi.png, sohbet-telefon-isaretli.png, codex-telefon-dugmesi.png, ultra-telefon-dugmesi.png,
// telefon-ekrani.png, telefon-isaretle-onizleme.png, codex-telefon-isaretli.png and codex-telefon-gonderildi.png.
// A marked phone picture shows only its notes in the box; the agent still gets the marked and the source path.
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createService } from '../server.mjs';

const here = path.dirname(fileURLToPath(import.meta.url)), root = path.resolve(here, '../../..');
await mkdir(path.join(root, '.cache'), { recursive: true });
const base = await mkdtemp(path.join(root, '.cache', 'phone-screen-ui-'));
const shots = process.env.ATOLYE_SHOTS ? path.resolve(process.env.ATOLYE_SHOTS) : null;
if (shots) await mkdir(shots, { recursive: true });
const shot = async (page, name) => { if (shots) { await page.waitForTimeout(400); await page.screenshot({ path: path.join(shots, name) }); } };
const repo = path.join(base, 'repo'), home = path.join(base, 'home');
for (const dir of [path.join(repo, 'workspace'), path.join(repo, 'inbox')]) await mkdir(dir, { recursive: true });
await writeFile(path.join(repo, 'workspace/workspace.json'), '{"entities":[]}');

let service, browser;
try {
  browser = await chromium.launch({ headless: true, channel: process.env.ATOLYE_TEST_BROWSER || 'msedge' });
  // A phone-sized picture for the fake adb to return, so the evidence shows a real looking screen.
  const painter = await browser.newPage({ viewport: { width: 360, height: 740 } });
  await painter.setContent('<body style="margin:0;height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:18px;background:linear-gradient(#7dd3fc,#fde68a);font:700 34px sans-serif;color:#14532d"><div style="font-size:90px">🕌</div><div>Örnek Oyun</div><div style="padding:14px 34px;border-radius:30px;background:#22c55e;color:#fff;font-size:26px">Oyna</div></body>');
  const phonePicture = path.join(base, 'phone.png');
  await painter.screenshot({ path: phonePicture });
  await painter.close();
  Object.assign(process.env, { FAKE_ADB_DEVICES: 'R58M1 device SM_A505F', FAKE_ADB_SHOT: 'png', FAKE_ADB_FILE: phonePicture, FAKE_ADB_LOG: '' });

  service = await createService({ repo, uiDir: process.env.ATOLYE_TEST_UI || path.join(root, 'dist'), stateDir: path.join(base, 'state'), mcpOptions: { home, env: {} },
    phoneAdb: { file: process.execPath, prefix: [path.join(here, 'fake-adb.mjs')] },
    guiBinary: () => ({ file: process.execPath, args: [path.join(here, 'fake-claude.mjs')] }),
    codexGuiBinary: () => ({ file: process.execPath, args: [path.join(here, 'fake-codex.mjs')] }) });
  const call = async (route, data) => {
    const response = await fetch(`${service.origin}/api${route}`, { method: data === undefined ? 'GET' : 'POST', headers: { Authorization: `Bearer ${service.token}`, 'Content-Type': 'application/json' }, body: data === undefined ? undefined : JSON.stringify(data) });
    const value = await response.json();
    assert.ok(response.ok, `${route}: ${value.error || response.status}`);
    return value;
  };
  const claude = await service.sessions.create({ agent: 'claude', view: 'gui', name: 'Örnek Oyun telefon testi', cwd: repo });
  const codex = await service.sessions.create({ agent: 'codex', view: 'gui', name: 'Codex telefon testi', cwd: repo });

  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  page.setDefaultTimeout(15000);
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await call(`/sessions/${claude.id}/focus`, {});
  await page.goto(`${service.urls.workspace}#/sohbetler`);

  // Claude chat: the button sits beside the area capture button, with its tooltip.
  const phoneButton = page.getByRole('button', { name: 'Telefondan ekran görüntüsü al', exact: true });
  await phoneButton.waitFor();
  assert.equal(await phoneButton.getAttribute('title'), 'Telefondan ekran görüntüsü al');
  const tools = await page.locator('.ac-tool').evaluateAll(list => list.map(item => item.getAttribute('aria-label')));
  assert.equal(tools[tools.indexOf('Ekrandan alan yakala') + 1], 'Telefondan ekran görüntüsü al', 'right after the area capture button');
  await phoneButton.hover();
  await shot(page, 'sohbet-telefon-dugmesi.png');
  await phoneButton.click();
  const images = page.locator('.ac-attachments img');
  await images.first().waitFor();
  assert.match(await page.locator('.ac-attachments img').first().getAttribute('alt'), /^Telefon-\d{6}-[0-9a-f]{8}\.png$/);
  await shot(page, 'sohbet-telefon-eklendi.png');

  // Marking the phone picture in the box (2026-11-25): the box shows the picture and the user's notes only;
  // the revision heading and both paths stay out of sight and join the message on sending.
  const draw = async canvas => { const r = await canvas.boundingBox(); await page.mouse.move(r.x + r.width * .2, r.y + r.height * .15); await page.mouse.down(); await page.mouse.move(r.x + r.width * .8, r.y + r.height * .35, { steps: 8 }); await page.mouse.up(); };
  const marker = page.getByRole('dialog', { name: 'Ekran görüntüsünü işaretle', exact: true });
  const markArea = async (note, finish) => {
    const canvas = marker.locator('.annotator-frame svg'); await canvas.waitFor();
    await marker.getByRole('button', { name: 'Alan', exact: true }).click(); await draw(canvas);
    await marker.getByRole('textbox', { name: 'Not 1', exact: true }).fill(note);
    await finish();
  };
  const box = page.locator('.ac-input-row textarea').first();
  // The marked copy (Telefon-…-<time>-<id>.png) takes the original's place beside the text.
  const markedThumb = selector => page.waitForFunction(selector => [...document.querySelectorAll(selector)].some(image => /^Telefon-\d{6}-[0-9a-f]{8}-.+\.png$/.test(image.alt)), selector);
  const pathLike = /Görsel revizesi:|İşaretli görüntü:|Kaynak görsel:|[A-Z]:\\/;
  await page.locator('.ac-attachments .ac-mark').first().click();
  await markArea('Bu logo giriş ekranındaki gibi olsun', () => marker.getByRole('button', { name: 'Bitti · mesaja dön' }).click());
  await marker.waitFor({ state: 'detached' });
  assert.equal(await box.inputValue(), '1. Alan — Bu logo giriş ekranındaki gibi olsun', 'only the notes in the box');
  await markedThumb('.ac-attachments img');
  await shot(page, 'sohbet-telefon-isaretli.png');

  // Two phones: a short choice; the picked one is used.
  process.env.FAKE_ADB_DEVICES = 'AAA device Galaxy_S21|BBB device Redmi_Note';
  await phoneButton.click();
  const menu = page.locator('.ac-pop[role="menu"]').filter({ hasText: 'Hangi telefon?' });
  await menu.waitFor();
  await menu.getByRole('menuitem', { name: 'Redmi Note' }).click();
  await images.nth(1).waitFor();
  // No phone: a short Turkish warning.
  process.env.FAKE_ADB_DEVICES = '';
  await phoneButton.click();
  await page.getByText('Telefon bulunamadı. Telefonun bağlı ve USB hata ayıklamanın açık olduğuna bak.').first().waitFor();
  process.env.FAKE_ADB_DEVICES = 'R58M1 device SM_A505F';

  // Codex chat: the same button.
  await call(`/sessions/${codex.id}/focus`, {});
  await page.locator('.ac-input-row textarea').first().waitFor();
  await page.waitForFunction(() => document.querySelector('[data-agent="codex"]'));
  await phoneButton.waitFor();
  await shot(page, 'codex-telefon-dugmesi.png');

  // Ultra Takip's chat panel: the chat's composer there has it too.
  await call('/settings', { colorScheme: 'dark', ultra: { chats: [claude.id], beyinChat: false } });
  await page.goto(`${service.urls.workspace}#/ultra-takip`);
  await page.locator(`.ut-world .ut-node[data-chat-id="${claude.id}"] .ut-hub`).click();
  const panel = page.locator('#ultra-chat-side');
  await panel.waitFor();
  await panel.getByRole('button', { name: 'Telefondan ekran görüntüsü al', exact: true }).waitFor();
  await shot(page, 'ultra-telefon-dugmesi.png');
  // The same box in the panel: the marked picture and its notes, no paths.
  await markedThumb('#ultra-chat-side .ac-attachments img');
  const panelText = await panel.locator('.ac-input-row textarea').inputValue();
  assert.ok(panelText.includes('1. Alan — Bu logo giriş ekranındaki gibi olsun') && !pathLike.test(panelText), `Ultra panel box: ${panelText}`);

  // The narrow icon rail (Ultra Takip, Chats, Home): Telefon Ekranı has its own icon with its tooltip, right
  // after Maketler, and it is highlighted on its own screen (2026-11-25: the user looked for it there).
  await page.locator('.work-sidebar.ws-narrow').waitFor();
  const railPhone = page.locator('.work-sidebar.ws-narrow a.ws-row[href="#/telefon"]');
  assert.equal(await railPhone.getAttribute('title'), 'Telefon Ekranı');
  const railBox = await railPhone.locator('svg').boundingBox();
  assert.ok(railBox && railBox.width >= 14 && railBox.height >= 14, 'the phone icon is drawn in the rail');
  const railOrder = await page.locator('.work-sidebar.ws-narrow nav a.ws-row').evaluateAll(list => list.map(item => item.getAttribute('title')));
  assert.equal(railOrder[railOrder.indexOf('Maketler') + 1], 'Telefon Ekranı', 'after Maketler in the rail');
  await railPhone.hover();
  await shot(page, 'dar-serit-telefon.png');
  await railPhone.click();
  await page.locator('.ph-screen').waitFor();
  await page.locator('.work-sidebar a.ws-row.active[href="#/telefon"][aria-current="page"]').waitFor();
  // The narrowed menu on Telefon Ekranı itself: the icon is there and highlighted.
  await page.locator('.work-sidebar .ws-brand .ws-head-btn').last().click();
  await page.locator('.work-sidebar.ws-narrow a.ws-row.active[href="#/telefon"]').waitFor();
  await shot(page, 'dar-serit-telefon-etkin.png');
  await page.locator('.work-sidebar .ws-brand .ws-head-btn').last().click();
  await page.locator('.work-sidebar:not(.ws-narrow)').waitFor();

  // Telefon Ekranı from the left menu: the phone, the take button, the shortcut and the phone pictures by day.
  await page.goto(`${service.urls.workspace}#/sohbetler`);
  await page.locator('.ws-row', { hasText: 'Telefon Ekranı' }).click();
  await page.locator('.ph-screen').waitFor();
  assert.ok(page.url().endsWith('#/telefon'));
  await page.locator('.ph-device.on', { hasText: 'SM A505F' }).waitFor();
  await page.getByRole('button', { name: 'Ekran görüntüsü al', exact: true }).click();
  await page.getByText(/^Kaydedildi: Telefon-/).waitFor();
  // Three phone pictures and the marked copy of the first (its name starts with the phone picture's).
  await page.locator('.ph-shot').nth(3).waitFor();
  assert.equal(await page.locator('.ph-shot').count(), 4, 'every phone picture, not the other screenshots');
  assert.equal(await page.locator('.ph-hotkey kbd').textContent(), 'Ctrl+Alt+P');
  // Changing the shortcut: press the new keys.
  await page.locator('.ph-hotkey').getByRole('button', { name: 'Değiştir' }).click();
  await page.keyboard.press('Control+Alt+KeyO');
  await page.locator('.ph-hotkey kbd', { hasText: 'Ctrl+Alt+O' }).waitFor();
  assert.equal((await call('/phone')).hotkey.keys, 'Ctrl+Alt+O');
  await call('/settings', { phoneHotkey: 'Ctrl+Alt+P' });
  await page.locator('.ph-hotkey kbd', { hasText: 'Ctrl+Alt+P' }).waitFor();
  // "To the last chat" puts it into the chat last written in.
  await page.evaluate(id => localStorage.setItem('atolye.snap.lastChat', id), claude.id);
  await page.locator('.ph-shot').first().getByRole('button', { name: 'Son sohbete' }).click();
  await page.getByText('Son sohbete eklendi. Sohbetten gönder.').waitFor();
  assert.ok(page.url().endsWith('#/telefon'), '"To the last chat" stays on Telefon Ekranı');
  // "Send to a chat…" from here: the picker sends it and the user stays on Telefon Ekranı.
  await page.locator('.ph-shot').first().getByRole('button', { name: 'Sohbete gönder…' }).click();
  const phonePicker = page.locator('.snap-picker');
  await phonePicker.waitFor();
  await phonePicker.getByRole('button', { name: /^Gönder/ }).click();
  await phonePicker.waitFor({ state: 'detached' });
  await page.locator('.screen-snap-note').getByRole('button', { name: 'Sohbete git' }).waitFor();
  await new Promise(resolve => setTimeout(resolve, 400));
  assert.ok(page.url().endsWith('#/telefon'), 'sending to a chat stays on Telefon Ekranı');
  await shot(page, 'telefon-ekrani.png');
  // Enlarged, with delete.
  await page.locator('.ph-shot .ss-thumb').first().click();
  await page.locator('.ss-viewer').getByRole('button', { name: 'Sil' }).waitFor();
  // "Mark up and send" to the Codex chat: the preview and its box show the notes only; the sent message is one
  // card, and the agent gets the heading with the marked and the source path, each on its own line.
  await page.locator('.ss-viewer').getByRole('button', { name: 'İşaretle ve gönder' }).click();
  await markArea('Başlık daha büyük olsun', async () => {
    await marker.getByLabel('Gönderilecek sohbet').selectOption(codex.id);
    await marker.getByRole('button', { name: 'Önizleme' }).click();
  });
  assert.equal(await marker.locator('.annotator-message').innerText(), '1. Alan — Başlık daha büyük olsun');
  await shot(page, 'telefon-isaretle-onizleme.png');
  await marker.getByRole('button', { name: 'Sohbete ekle' }).click();
  await marker.waitFor({ state: 'detached' });
  await call(`/sessions/${codex.id}/focus`, {});
  await page.goto(`${service.urls.workspace}#/sohbetler`);
  await page.waitForFunction(() => document.querySelector('[data-agent="codex"]'));
  await page.locator('.ac-attachments img').first().waitFor();
  const codexText = await box.inputValue();
  assert.ok(!pathLike.test(codexText), `Codex box: ${codexText}`);
  await shot(page, 'codex-telefon-isaretli.png');
  const sending = page.waitForRequest(request => /\/api\/gui\/[^/]+\/send$/.test(request.url()) && request.method() === 'POST');
  await box.press('Enter');
  const sent = (await sending).postDataJSON().text;
  const sentMarked = /^İşaretli görüntü: (.+\.png)$/m.exec(sent)?.[1], sentSource = /^Kaynak görsel: (.+\.png)$/m.exec(sent)?.[1];
  assert.match(sent, /^Görsel revizesi: Telefon-\d{6}-[0-9a-f]{8}\.png\nİşaretli görüntü: .+\nKaynak görsel: .+\n1\. Alan — Başlık daha büyük olsun$/m, sent);
  assert.ok(sentMarked && sentSource && sentMarked !== sentSource && /^Telefon-\d{6}-[0-9a-f]{8}\.png$/.test(path.basename(sentSource)), 'marked and source are two files');
  const bubble = page.locator('.agent-row.user').filter({ hasText: 'Başlık daha büyük olsun' }).last();
  await bubble.locator('.chat-revision img').waitFor();
  const shown = await bubble.innerText();
  assert.ok(shown.includes('Alan — Başlık daha büyük olsun') && !pathLike.test(shown), `bubble: ${shown}`);
  await shot(page, 'codex-telefon-gonderildi.png');

  // Ekran Görüntüleri: the phone pictures carry the "Telefon" kind (a copy marked on the viewer stays "İşaretli").
  const now = new Date(), today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  await page.goto(`${service.urls.workspace}#/ekran-goruntuleri/${today}`);
  await page.locator('.ss-shot').first().waitFor();
  const kindsShown = await page.locator('.ss-shot figcaption i').allTextContents();
  assert.ok(kindsShown.filter(kind => kind === 'Telefon').length >= 4 && kindsShown.every(kind => ['Telefon', 'İşaretli'].includes(kind)), `kinds: ${kindsShown}`);
  await page.locator('.pt-seg button', { hasText: 'Telefon' }).waitFor();
  await shot(page, 'ekran-goruntuleri-telefon.png');

  assert.deepEqual(errors, []);
  console.log('phone screen UI: ok');
} finally {
  await browser?.close();
  await service?.close();
}
