// A question card that carries its own context (soru-karti-baglam.html, option A), on the real screen: the status,
// pictures and links scroll above, the question, its choices and the buttons stay in view; each question has its
// own context; a plain question looks as before. Fake Claude Code, a home of its own.
// QUESTION_CONTEXT_SHOTS=<folder> keeps 2560×1440 and 1280×800 screenshots; QUESTION_CONTEXT_PICTURES=<folder> takes
// kadin-karakter-on.png, panel-a-2560.png and panel-b-2560.png from there instead of one-pixel pictures.
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { copyFile, mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { deflateSync, crc32 } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { createService } from '../server.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../..');
await mkdir(path.join(root, '.cache'), { recursive: true });
const base = await mkdtemp(path.join(root, '.cache/question-context-ui-'));
const repo = path.join(base, 'repo'), home = path.join(base, 'home'), game = path.join(base, 'Oyun');
await mkdir(path.join(repo, 'workspace'), { recursive: true }); await mkdir(path.join(game, 'gorseller'), { recursive: true });
await writeFile(path.join(repo, 'workspace/workspace.json'), '{"entities":[]}');
const shots = process.env.QUESTION_CONTEXT_SHOTS, pictures = process.env.QUESTION_CONTEXT_PICTURES;
const onePixel = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M/wHwAEAQH/7yMK/gAAAABJRU5ErkJggg==', 'base64');
const picture = name => path.join(game, 'gorseller', name);
for (const name of ['kadin-karakter-on.png', 'panel-a-2560.png', 'panel-b-2560.png']) {
  if (pictures) await copyFile(path.join(pictures, name), picture(name)); else await writeFile(picture(name), onePixel);
}
// A real-sized screenshot (2026-11-23): whether the context overflows depends on the picture, as in the user's card.
const png = (width, height) => {
  const chunk = (type, data) => { const length = Buffer.alloc(4), crc = Buffer.alloc(4); length.writeUInt32BE(data.length); crc.writeUInt32BE(crc32(Buffer.concat([Buffer.from(type), data]))); return Buffer.concat([length, Buffer.from(type), data, crc]); };
  const header = Buffer.alloc(13); header.writeUInt32BE(width, 0); header.writeUInt32BE(height, 4); header[8] = 8; header[9] = 2;
  const rows = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) rows.set(y < height / 2 ? [40, 44, 52] : [92, 74, 62], y * (width * 3 + 1) + 1 + x * 3);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
};
await writeFile(picture('ultra-takip-harita.png'), png(1200, 720));
const mockup = path.join(game, 'beyin-is-sirasi-paneli.html');
await writeFile(mockup, '<!doctype html><title>Maket</title><p>Maket</p>');

// What an agent sends: the context in the question's own text, the question after ## Soru, the recommendation marked.
const palette = ['## 📊 Durum', '**Yapılan:** Kadın karakterin önden renkli önizlemesi incelendi.', '**Sonuç:** Ten alanı görünüyor; kahve ve ten renginin ortak palete eklenmesi kararı bekliyor.', '**Önerim:** İki rengi ekleyelim; sonraki karakterlerde aynı tonları kullanabiliriz.', '',
  `![Kadın karakter · önden](${picture('kadin-karakter-on.png')})`, '', '[Örnek Oyun projesini aç](atolye://sohbetler)', '', '---', '',
  '**Bu kararın kapsamı:** Bu örnekte palete ekleme kararı soruluyor. Görsel mevcut dosyadan alındı; yeni renk denemesi veya karakter üretimi yapılmadı.', '',
  ...Array.from({ length: 6 }, (_, index) => `- Not ${index + 1}: palet kararı yalnız bu karakterin tonlarını değil, sonraki karakterlerin ortak renklerini de belirler.`), '',
  '## Soru', 'Kadın karakter için palete kahve ve ten rengi ekleyelim mi?'].join('\n');
const panel = ['## 📊 Durum', '**Yapılan:** İş Sırası panelinin iki düzeni hazırlandı.', '**Sonuç:** A bütün iş kümelerini gösteriyor; B ilk kararı öne çıkarıyor.', '**Önerim:** A · Görünür liste; bekleyen işleri birlikte takip etmek daha kolay.', '',
  picture('panel-a-2560.png'), picture('panel-b-2560.png'), '', `[Maketi aç](${mockup})`, '',
  'İş Sırası panelinde A düzenini mi, B düzenini mi kullanalım?'].join('\n');
const contextAsk = { questions: [
  { question: palette, header: 'Karakter paleti', multiSelect: false, options: [{ label: 'İki rengi ekle (Önerilen)', description: 'Seçersen kahve ve ten rengi ortak palete eklenmek üzere ajana iletilir.' }, { label: 'Paleti koru', description: 'Seçersen palete yeni renk eklenmeden mevcut renklerle devam edilir.' }] },
  { question: panel, header: 'Panel düzeni', multiSelect: false, options: [{ label: 'A · Görünür liste (Önerilen)', description: 'Seçersen bütün iş kümelerinin göründüğü panelle devam edilir.' }, { label: 'B · Tek odak', description: 'Seçersen ilk kararı öne çıkaran panelle devam edilir.' }] },
] };
const shotAsk = { questions: [{ question: ['🏁 Masa görünümü Ultra Takip’ten kaldırıldı. Ultra Takip artık doğrudan Harita ile açılıyor.', 'Aşağıdaki görüntü deneme verisiyle çekildi:', picture('ultra-takip-harita.png'), '', '## Soru', 'Masa’nın kaldırılması kurulsun mu?'].join('\n'), header: 'Kurulum', multiSelect: false, options: [{ label: 'Evet, kur (Önerilen)', description: 'Kurulur.' }, { label: 'Kurma', description: 'Kurulmaz.' }] }] };
const scriptFile = path.join(base, 'script.json');
await writeFile(scriptFile, JSON.stringify({
  'Bağlamlı sor': { ask: contextAsk, then: 'Tamam: {answer}' },
  'Görselli sor': { ask: shotAsk, then: 'Tamam: {answer}' },
  'Üç soru sor': { ask: { questions: [
    { question: 'Hangi motor?', header: 'Motor', multiSelect: false, options: [{ label: 'Unity', description: '' }, { label: 'Godot', description: '' }] },
    { question: 'Hangi platform?', header: 'Platform', multiSelect: false, options: [{ label: 'Android', description: '' }, { label: 'PC', description: '' }] },
    { question: 'Hangi renk?', header: 'Renk', multiSelect: false, options: [{ label: 'Mavi', description: '' }, { label: 'Yeşil', description: '' }] },
  ] }, then: 'Tamam: {answer}' },
  'Düz sor': { ask: { questions: [{ question: 'Hangi motor?', header: 'Motor', multiSelect: false, options: [{ label: 'Unity', description: 'C#' }, { label: 'Godot', description: 'GDScript' }] }] }, then: 'Tamam: {answer}' },
}));
process.env.FAKE_CLAUDE_SCRIPT = scriptFile;

let service, browser;
try {
  service = await createService({ repo, uiDir: process.env.ATOLYE_TEST_UI || path.join(root, 'dist'), mcpOptions: { home, env: {} }, guiBinary: () => ({ file: process.execPath, args: [path.join(here, 'fake-claude.mjs')] }) });
  await service.sessions.create({ agent: 'claude', view: 'gui', name: 'Arayüz · Soru kartının bağlamı', cwd: game });
  browser = await chromium.launch({ headless: true, channel: process.env.ATOLYE_TEST_BROWSER || 'msedge' });
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage(); page.setDefaultTimeout(10000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(`${service.urls.workspace}#/sohbetler`);
  const box = page.locator('.ac-input-row textarea');
  await box.waitFor();

  await box.fill('Bağlamlı sor'); await box.press('Enter');
  const card = page.locator('form.cf-question.has-context');
  await card.waitFor();
  const requestId = await card.getAttribute('data-question-id');
  assert.ok(requestId, 'the card can be found from outside by its request');
  assert.equal(await page.locator(`[data-question-id="${requestId}"][data-question-status="pending"]`).count(), 1);

  // The context: its status, picture and link above; the question alone below, without its heading.
  const status = card.locator('.cf-context');
  await status.getByText('Kadın karakterin önden renkli önizlemesi incelendi.').waitFor();
  await status.locator('.chat-image img').waitFor();
  assert.equal(await status.getByText('📊 Durum').count(), 0, 'the Durum heading becomes the card label');
  await status.locator('a.agent-path-link', { hasText: 'Örnek Oyun projesini aç' }).waitFor();
  const legend = card.locator('.cf-ask legend .cf-ask-text');
  assert.equal(await legend.innerText(), 'Kadın karakter için palete kahve ve ten rengi ekleyelim mi?');
  assert.equal(await card.locator('legend').getByText('Bu kararın kapsamı').count(), 0, 'the context stays out of the question');
  // The recommendation is a badge; the label reads without its mark.
  const first = card.locator('.cf-chip', { hasText: 'İki rengi ekle' });
  assert.equal(await first.locator('.cf-recommended').innerText(), 'Önerilen');
  assert.equal((await first.innerText()).includes('(Önerilen)'), false);
  assert.equal(await first.locator('small').isVisible(), true, 'what choosing it does shows before it is chosen');

  // Long context scrolls; the question, choices and buttons stay in view.
  assert.ok(await status.evaluate(element => element.scrollHeight > element.clientHeight + 10), 'the long context scrolls inside the card');
  await card.locator('.cf-scroll-hint .cf-link').waitFor();
  const inView = locator => locator.evaluate(element => { const box = element.getBoundingClientRect(); return box.top >= 0 && box.bottom <= innerHeight; });
  await card.locator('footer').scrollIntoViewIfNeeded();
  assert.equal(await inView(card.locator('.cf-ask legend')), true);
  assert.equal(await inView(card.locator('footer button[type=submit]')), true);
  if (shots) { await mkdir(shots, { recursive: true }); await page.screenshot({ path: path.join(shots, 'soru-karti-1280.png') }); }

  // A picture opens large and closes back to the card.
  await status.locator('.chat-image-open').first().click();
  await page.locator('dialog.mak-lightbox').waitFor();
  await page.keyboard.press('Escape');
  await page.locator('dialog.mak-lightbox').waitFor({ state: 'detached' }).catch(() => page.locator('dialog.mak-lightbox').waitFor({ state: 'hidden' }));

  // The second question has its own context.
  await first.click();
  await legend.getByText('İş Sırası panelinde A düzenini mi, B düzenini mi kullanalım?').waitFor();
  await status.getByText('İş Sırası panelinin iki düzeni hazırlandı.').waitFor();
  assert.equal(await status.getByText('Kadın karakterin').count(), 0, 'one question, one context');
  await status.locator('.chat-image img').nth(1).waitFor();
  await status.locator('a.agent-path-link', { hasText: 'Maketi aç' }).waitFor();
  if (shots) {
    await page.setViewportSize({ width: 2560, height: 1440 });
    await page.locator('.cf-step').first().click();
    await page.waitForTimeout(300);
    await page.screenshot({ path: path.join(shots, 'soru-karti-2560.png') });
    await page.locator('.cf-step').nth(1).click();
    await page.waitForTimeout(300);
    await page.screenshot({ path: path.join(shots, 'soru-karti-2560-soru-2.png') });
    await page.setViewportSize({ width: 1280, height: 800 });
  }
  await card.locator('.cf-chip', { hasText: 'B · Tek odak' }).click();
  await card.locator('button', { hasText: 'Yanıtla' }).click();
  // The answer goes back keyed by the original text, the chosen label as written.
  await page.getByText('Tamam: İki rengi ekle (Önerilen), B · Tek odak').waitFor();
  const done = page.locator(`.cf-question.done[data-question-id="${requestId}"]`);
  await done.waitFor();
  assert.equal((await done.innerText()).includes('Bu kararın kapsamı'), false, 'the answered card is short');
  // Folded it shows each question with its answer; opened, the whole question comes back (2026-11-26).
  assert.deepEqual(await done.locator('dt').allInnerTexts(), ['Kadın karakter için palete kahve ve ten rengi ekleyelim mi?', 'İş Sırası panelinde A düzenini mi, B düzenini mi kullanalım?']);
  assert.deepEqual(await done.locator('dd').allInnerTexts(), ['İki rengi ekle (Önerilen)', 'B · Tek odak']);
  const fold = done.locator('button.cf-fold');
  assert.equal(await fold.getAttribute('aria-expanded'), 'false');
  await fold.click();
  assert.equal(await fold.getAttribute('aria-expanded'), 'true');
  const asked = done.locator('.cf-asked');
  await asked.getByText('Bu kararın kapsamı', { exact: false }).waitFor();
  await asked.getByText('İş Sırası panelinin iki düzeni hazırlandı.').waitFor();
  assert.equal(await asked.locator('.cf-asked-context .chat-image img').count(), 3, 'the pictures come back with the question');
  assert.equal(await asked.locator('.cf-asked-options li.on').count(), 2, 'the choice taken is marked');
  assert.equal(await asked.locator('.cf-asked-options li.on', { hasText: 'İki rengi ekle' }).count(), 1);
  assert.equal(await asked.locator('.cf-asked-options li.on', { hasText: 'B · Tek odak' }).count(), 1);
  assert.equal(await asked.locator('.cf-asked-options li').count(), 4);
  await asked.locator('.chat-image-open').first().click();
  await page.locator('dialog.mak-lightbox').waitFor();
  await page.keyboard.press('Escape');
  await page.locator('dialog.mak-lightbox').waitFor({ state: 'detached' }).catch(() => page.locator('dialog.mak-lightbox').waitFor({ state: 'hidden' }));
  if (shots) await done.screenshot({ path: path.join(shots, 'soru-karti-yanitlandi-acik.png') });
  await fold.click();
  assert.equal(await done.locator('.cf-asked').count(), 0, 'it folds back');
  if (shots) await done.screenshot({ path: path.join(shots, 'soru-karti-yanitlandi-katli.png') });

  // A short context with one large picture (the user's card, 2026-11-23): the picture opens large and stays open until
  // closed, and the context and its "more below" bar hold still instead of blinking.
  await box.fill('Görselli sor'); await box.press('Enter');
  const shotCard = page.locator(`form.cf-question.has-context[data-question-status="pending"]`);
  await shotCard.waitFor();
  const shotStatus = shotCard.locator('.cf-context');
  await shotStatus.locator('.chat-image img').waitFor();
  await shotStatus.locator('.chat-image img').evaluate(image => image.complete || new Promise(done => { image.onload = done; }));
  assert.ok(await shotStatus.evaluate(element => element.scrollHeight > element.clientHeight + 10), 'the picture makes the context overflow');
  const watchStill = () => shotCard.evaluate(form => new Promise(done => {
    const hint = form.querySelector('.cf-scroll-hint'), image = form.querySelector('.cf-context .chat-image img');
    const seen = new Set([hint.textContent]); let swapped = false, loading = 0;
    const changes = new MutationObserver(() => { seen.add(hint.textContent); if (form.querySelector('.cf-context .chat-image img') !== image) swapped = true; if (form.querySelector('.cf-context .chat-image-loading')) loading++; });
    changes.observe(form, { subtree: true, childList: true, characterData: true, attributes: true });
    setTimeout(() => { changes.disconnect(); done({ texts: [...seen], swapped, loading }); }, 3000);
  }));
  const still = await watchStill();
  assert.deepEqual(still, { texts: [still.texts[0]], swapped: false, loading: 0 }, 'the bar and the picture hold still for three seconds');
  assert.match(still.texts[0], /aşağıda/i, 'the bar says more context is below');
  await shotStatus.locator('.chat-image-open').click();
  const lightbox = page.locator('dialog.mak-lightbox');
  await lightbox.waitFor();
  await page.waitForTimeout(2000);
  assert.equal(await lightbox.isVisible(), true, 'the large picture stays open until it is closed');
  await page.keyboard.press('Escape');
  await lightbox.waitFor({ state: 'detached' }).catch(() => lightbox.waitFor({ state: 'hidden' }));
  await shotCard.locator('.cf-chip', { hasText: 'Kurma' }).click();
  await shotCard.locator('button', { hasText: 'Yanıtla' }).click();
  await page.getByText('Tamam: Kurma').waitFor();

  // A plain question looks as it did.
  await box.fill('Düz sor'); await box.press('Enter');
  const plain = page.locator('form.cf-question');
  await plain.getByText('Hangi motor?').waitFor();
  assert.equal(await plain.locator('.cf-context').count(), 0);
  assert.equal(await plain.evaluate(form => form.classList.contains('has-context')), false);
  await plain.locator('.cf-chip', { hasText: 'Unity' }).click();
  await plain.locator('button', { hasText: 'Yanıtla' }).click();
  await page.getByText('Tamam: Unity').waitFor();

  // Three questions, the middle one skipped (2026-11-25): the other two answers still reach the agent, the skipped one
  // goes back marked as skipped instead of the whole card coming back unanswered.
  await box.fill('Üç soru sor'); await box.press('Enter');
  const three = page.locator('form.cf-question[data-question-status="pending"]');
  await three.getByText('Hangi motor?').waitFor();
  const threeId = await three.getAttribute('data-question-id');
  await three.locator('.cf-chip', { hasText: 'Unity' }).click();
  await three.getByText('Hangi platform?').waitFor();
  await three.locator('button', { hasText: 'Bu soruyu atla' }).click();
  await three.getByText('Hangi renk?').waitFor();
  assert.equal(await three.locator('.cf-step.skipped').count(), 1, 'the skipped question is marked in the steps');
  await three.locator('.cf-chip', { hasText: 'Mavi' }).click();
  await three.locator('button', { hasText: 'Yanıtla' }).click();
  await page.getByText('Tamam: Unity, (The user skipped this question.), Mavi').waitFor();
  const threeDone = page.locator(`.cf-question.done[data-question-id="${threeId}"]`);
  await threeDone.waitFor();
  assert.equal(await threeDone.locator('h3').innerText(), 'Yanıtladın');
  assert.deepEqual(await threeDone.locator('dd').allInnerTexts(), ['Unity', 'Atlandı', 'Mavi']);

  assert.deepEqual(errors, []);
  console.log('question context UI ok');
} finally {
  await browser?.close();
  await service?.close();
}
