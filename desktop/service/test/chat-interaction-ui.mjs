// A question whose options carry previews, a sub-agent's steps in the tasks pane and the chat's cost in the usage
// menu, on the real screen. Fake Claude Code, a home of its own. CHAT_INTERACTION_SHOTS=<folder> keeps screenshots;
// ATOLYE_TEST_UI points at another UI build.
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createService } from '../server.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../..');
await mkdir(path.join(root, '.cache'), { recursive: true });
const base = await mkdtemp(path.join(root, '.cache/chat-interaction-ui-'));
const repo = path.join(base, 'repo'), home = path.join(base, 'home'), game = path.join(base, 'Oyun');
await mkdir(path.join(repo, 'workspace'), { recursive: true }); await mkdir(game, { recursive: true });
await writeFile(path.join(repo, 'workspace/workspace.json'), '{"entities":[]}');
const shots = process.env.CHAT_INTERACTION_SHOTS;
const shot = async (page, name) => { if (shots) { await mkdir(shots, { recursive: true }); await page.screenshot({ path: path.join(shots, `${name}.png`) }); } };
process.env.FAKE_CLAUDE_COST = '0.25';

let service, browser;
try {
  service = await createService({ repo, uiDir: process.env.ATOLYE_TEST_UI || path.join(root, 'dist'), mcpOptions: { home, env: {} }, guiBinary: () => ({ file: process.execPath, args: [path.join(here, 'fake-claude.mjs')] }) });
  await service.sessions.create({ agent: 'claude', view: 'gui', name: 'Etkileşim', cwd: game });
  browser = await chromium.launch({ headless: true, channel: process.env.ATOLYE_TEST_BROWSER || 'msedge' });
  const page = await (await browser.newContext({ viewport: { width: 1400, height: 860 } })).newPage(); page.setDefaultTimeout(10000);
  const errors = [], blocked = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (/Refused to (frame|load)/.test(message.text())) blocked.push(message.text()); });
  await page.goto(`${service.urls.workspace}#/sohbetler`);
  const box = page.locator('.ac-input-row textarea');
  await box.waitFor();
  const title = await page.title();

  // A preview is drawn, runs nothing, and a click anywhere on its card picks the option.
  await box.fill('ask-preview'); await box.press('Enter');
  const cards = page.locator('.cf-preview');
  await cards.first().waitFor();
  assert.equal(await cards.count(), 2);
  await page.frameLocator('.cf-preview iframe').first().locator('#kompakt').waitFor();
  assert.equal(await page.locator('.cf-preview iframe').first().getAttribute('sandbox'), '');
  assert.equal(await page.title(), title, 'a script in a preview does not run');
  assert.deepEqual(blocked, [], 'the page lets the preview frame load');
  assert.equal(await page.locator('.cf-chips .cf-chip', { hasText: 'Fark etmez' }).count(), 1, 'an option without a preview stays a button');
  assert.equal(await page.locator('.cf-chips.rows .cf-chip small', { hasText: 'Sen seç' }).isVisible(), true, 'what an option means shows before it is chosen');
  assert.equal(await page.locator('.agent-tool button', { hasText: 'Sana soru' }).count(), 0, 'no second line for the same question');
  const answer = page.locator('.cf-question button[type=submit]');
  assert.equal(await answer.isDisabled(), true);
  await page.locator('.cf-preview iframe').nth(1).click({ force: true });
  await page.locator('.cf-preview.on', { hasText: 'Geniş' }).waitFor();
  await shot(page, 'soru-onizleme');
  await answer.click();
  await page.getByText('Tamam:').first().waitFor();

  // The steps of a finished sub-agent.
  await box.fill('sub-agent-steps'); await box.press('Enter');
  await page.getByText('Alt ajan bitti.').waitFor();
  await page.keyboard.press('Control+Shift+KeyB').catch(() => {});
  await page.evaluate(() => { const id = document.querySelector('.side-chat[data-chat-id].selected')?.getAttribute('data-chat-id'); window.dispatchEvent(new CustomEvent('atolye-chat-tasks', { detail: { id } })); });
  const subAgent = page.locator('.agent-task-row', { hasText: 'Sahneyi incele' });
  await subAgent.locator('small').filter({ hasText: / · Haiku · / }).waitFor();
  await subAgent.click();
  await page.locator('.agent-task-steps li', { hasText: 'sahne.json' }).waitFor();
  assert.equal(await page.locator('.agent-task-steps li.failed', { hasText: 'ls eksik' }).count(), 1);
  assert.equal(await page.locator('.agent-task-steps li.said', { hasText: 'Sahneye bakıyorum.' }).count(), 1);
  await shot(page, 'alt-ajan-adimlari');

  // The chat's cost: the fake's running total ends at 1.00 (its question counts as a turn too); adding its three results would give 2.25.
  await box.fill('echo:tamam'); await box.press('Enter');
  await page.getByText('tamam', { exact: true }).first().waitFor();
  await page.waitForFunction(() => !document.querySelector('.agent-spinner.turn'), null, { timeout: 3000 }).catch(() => {});
  await page.locator('.ac-anchor button[aria-label]').last().click();
  await page.locator('.ac-pop.usage .ac-usage-row', { hasText: '$1.00' }).waitFor();
  await shot(page, 'sohbet-maliyeti');

  // Several questions come one at a time: a single choice moves on, Back returns, the answer goes at the end.
  await page.keyboard.press('Escape');
  await box.fill('ask-question'); await box.press('Enter');
  const asking = page.locator('form.cf-question');
  await asking.locator('.cf-ask').waitFor();
  assert.equal(await asking.locator('.cf-ask').count(), 1, 'one question in view');
  await asking.getByText('Hangi motor?').waitFor();
  assert.equal(await asking.locator('.cf-step').count(), 2);
  assert.equal(await asking.locator('.cf-step').nth(1).isDisabled(), true, 'the next question waits for this one');
  assert.equal(await asking.locator('button', { hasText: 'Yanıtla' }).count(), 0, 'nothing to send before the last question');
  await shot(page, 'soru-1');
  await asking.locator('.cf-chip', { hasText: 'Unity' }).click();
  await asking.getByText('Hangi platformlar?').waitFor();
  await asking.locator('button', { hasText: 'Geri' }).click();
  await asking.locator('.cf-chip.on', { hasText: 'Unity' }).waitFor();
  await asking.locator('button', { hasText: 'Sonraki' }).click();
  const send = asking.locator('button', { hasText: 'Yanıtla' });
  assert.equal(await send.isDisabled(), true, 'the last question needs its answer too');
  await asking.locator('.cf-chip', { hasText: 'Android' }).click();
  await asking.locator('.cf-chip', { hasText: 'PC' }).click();
  await shot(page, 'soru-2');
  await send.click();
  await page.getByText('Tamam: {"Hangi motor?":"Unity","Hangi platformlar?":"Android, PC"}').waitFor();

  // "Other" takes files: a native drop and a browser drop on the card choose it, a file can be removed, the answer carries the paths.
  await box.fill('ask-question'); await box.press('Enter');
  await asking.getByText('Hangi motor?').waitFor();
  const shotFile = path.join(game, 'ekran.png'), noteFile = path.join(game, 'silinecek.png');
  const onePixel = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M/wHwAEAQH/7yMK/gAAAABJRU5ErkJggg==', 'base64');
  await writeFile(shotFile, onePixel); await writeFile(noteFile, onePixel);
  const nativeDrop = paths => asking.evaluate((form, paths) => { const box = form.getBoundingClientRect(); window.dispatchEvent(new CustomEvent('atolye-file-drop', { detail: { phase: 'drop', paths, x: box.left + 40, y: box.bottom - 40 } })); }, paths);
  await nativeDrop([shotFile, noteFile]);
  await asking.locator('.ac-attachment.image').nth(1).waitFor();
  assert.equal(await asking.locator('.cf-chip.on', { hasText: 'Diğer' }).count(), 1, 'a dropped file chooses Other');
  await asking.locator('.ac-attachment').nth(1).locator('button').click();
  await asking.locator('.cf-own').fill('Şuna benzesin');
  await asking.locator('button', { hasText: 'Sonraki' }).click();
  await asking.getByText('Hangi platformlar?').waitFor();
  await asking.evaluate(form => { const data = new DataTransfer(); data.items.add(new File([Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M/wHwAEAQH/7yMK/gAAAABJRU5ErkJggg=='), c => c.charCodeAt(0))], 'birakilan.png', { type: 'image/png' })); form.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: data })); });
  await asking.locator('.ac-attachment.image').waitFor();
  await shot(page, 'soru-diger-dosya');
  await asking.locator('button', { hasText: 'Yanıtla' }).click();
  const done = page.locator('.cf-question.done').last();
  await done.locator('.chat-image img').first().waitFor();
  assert.equal(await done.locator('.chat-image img').count(), 2, 'both pictures show in the answer');
  assert.equal((await done.innerText()).includes('Şuna benzesin'), true);
  assert.equal((await done.innerText()).includes(noteFile), false, 'the removed file is gone');
  await page.getByText(/Tamam:.*Şuna benzesin.*ekran\.png/).waitFor();

  // Two question calls at once: the second waits for the first.
  await box.fill('ask-twice'); await box.press('Enter');
  await asking.getByText('Birinci hangisi?').waitFor();
  assert.equal(await page.locator('form.cf-question').count(), 1, 'one card at a time');
  await asking.locator('.cf-chip', { hasText: 'Evet' }).click();
  await asking.locator('button', { hasText: 'Yanıtla' }).click();
  await asking.getByText('İkinci hangisi?').waitFor();
  await asking.locator('.cf-chip', { hasText: 'Hayır' }).click();
  await asking.locator('button', { hasText: 'Yanıtla' }).click();
  await page.getByText('İkisi de tamam.').waitFor();

  // A turn the agent starts by itself: after an answer in own words the chat still shows it at work, not as stopped.
  await box.fill('self-turn'); await box.press('Enter');
  await asking.getByText('Hangi renk?').waitFor();
  await asking.locator('.cf-chip', { hasText: 'Diğer' }).click();
  await asking.locator('.cf-own').fill('Yeşil olsun');
  await asking.locator('button', { hasText: 'Yanıtla' }).click();
  await page.locator('.agent-working', { hasText: 'çalışıyor' }).waitFor();
  assert.equal(await page.locator('.agent-suggestions').count(), 0, 'no quick replies while it works');
  await shot(page, 'kendiliginden-tur');
  await page.getByText(/Tamam:.*Yeşil olsun/).waitFor();
  await page.locator('.agent-working').waitFor({ state: 'detached' });

  // A picture in a tool's result opens with its card.
  await box.fill('tool-image'); await box.press('Enter');
  await page.getByText('Baktım.').waitFor();
  await page.locator('.agent-tool button', { hasText: /ekran/ }).last().click();
  await page.locator('.agent-tool .chat-image img').waitFor();

  // What the user attached: a picture draws without its path, a Blender file stays a link.
  const picture = path.join(game, 'kale.png'), model = path.join(game, 'kale.blend');
  await writeFile(picture, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M/wHwAEAQH/7yMK/gAAAABJRU5ErkJggg==', 'base64'));
  await writeFile(model, 'blend');
  await box.fill(`echo:bak\n\n${picture}\n${model}`); await box.press('Enter');
  const bubble = page.locator('.agent-row.user .agent-bubble').last();
  // The folder here starts with a dot (.cache), like .codex: Markdown must not eat the backslash before it.
  await bubble.locator('.chat-image img').waitFor();
  assert.equal((await bubble.innerText()).includes(picture), false, 'the picture path is not written out');
  await bubble.locator('a.agent-path-link', { hasText: 'kale.blend' }).waitFor();
  await shot(page, 'ekli-resim-ve-blender');

  assert.deepEqual(errors, []);
  console.log('chat interaction UI ok');
} finally {
  await browser?.close();
  await service?.close();
}
