import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { WorkshopBrowser, browserTools, siteDomain, trustEntry } from '../browser.mjs';
import { conductorMessage, toolsFor } from '../conductor.mjs';

test('browser site approval belongs to the calling chat and can be revoked', async t => {
  const stateDir = await mkdtemp(path.join(os.tmpdir(), 'workshop-browser-test-'));
  t.after(() => rm(stateDir, { recursive: true, force: true }));
  const calls = [];
  const reply = item => ({ type: 'browser-result', requestId: item.requestId, value: { url: item.url } });
  const options = {
    enabled: true, stateDir, publish: () => {}, projectRoot: () => stateDir, chatWindow: () => 'workspace',
    native: item => { calls.push(item); queueMicrotask(() => browser.receive(reply(item))); },
  };
  const browser = await new WorkshopBrowser(options).init();
  t.after(() => browser.close());
  const owner = { id: 'owner' }, other = { id: 'other' };
  const opening = browser.tool(owner, 'browser_open', { url: 'https://example.org/' });
  const [approval] = browser.state(owner.id).approvals;
  assert.equal(browser.state(other.id).approvals.length, 0);
  await browser.decide(other, approval.id, true);
  assert.equal(calls.length, 0);
  assert.equal(browser.state(owner.id).approvals.length, 1);
  await browser.decide(owner, approval.id, 'always');
  const tab = await opening;
  assert.equal(tab.url, 'https://example.org/');
  assert.deepEqual(calls.map(item => item.op), ['open', 'navigate']);
  await assert.rejects(browser.tool(other, 'browser_close', { tab: tab.id }), /tab|sekme/i);
  await assert.rejects(browser.tool(owner, 'browser_navigate', { tab: tab.id, url: 'https://127.0.0.1/' }), /HTTPS/);
  assert.deepEqual((await new WorkshopBrowser(options).init()).siteList().map(item => item.host), ['example.org']);
  await browser.revoke('https://example.org');
  assert.deepEqual(JSON.parse(await readFile(path.join(stateDir, 'browser-sites.json'), 'utf8')).sites, []);
  assert.equal((await browser.tool(owner, 'browser_tabs', {}))[0].url, '');
  const native = browser.native;
  browser.native = item => {
    if (item.op === 'navigate' && !item.origins.includes('https://example.net')) {
      queueMicrotask(() => browser.receive({ ...reply(item), value: { redirect: 'https://example.net' } }));
    } else native(item);
  };
  const navigating = browser.tool(owner, 'browser_navigate', { tab: tab.id, url: 'https://example.org/' });
  await browser.decide(owner, browser.state(owner.id).approvals[0].id, 'once');
  await new Promise(resolve => setImmediate(resolve));
  const [redirect] = browser.state(owner.id).approvals;
  assert.equal(redirect.origin, 'https://example.net');
  await browser.decide(owner, redirect.id, 'once');
  assert.equal((await navigating).url, 'https://example.org/');
});

test('Claude and Codex share browser tool definitions only for desktop-enabled sessions', async () => {
  for (const lead of [true, false]) {
    assert.equal(toolsFor(lead).some(tool => tool.name.startsWith('browser_')), false);
    assert.deepEqual(toolsFor(lead, true).slice(-browserTools.length), browserTools);
  }
  const message = { id: 1, method: 'tools/call', params: { name: 'browser_tabs' } };
  const run = async name => name;
  const enabled = await conductorMessage(message, { tools: toolsFor(false, true), refusal: () => null, run });
  assert.equal(enabled.result.content[0].text, 'browser_tabs');
  const outside = await conductorMessage(message, { tools: toolsFor(false, true), refusal: () => 'Turn ended', run });
  assert.equal(outside.result.isError, true);
  const disabled = await conductorMessage(message, { tools: toolsFor(false), refusal: () => null, run });
  assert.equal(disabled.result.isError, true);
});

const quietNative = browser => item => queueMicrotask(() => browser.receive({ type: 'browser-result', requestId: item.requestId, value: { url: item.url } }));
async function makeBrowser(t, extra = {}) {
  const stateDir = await mkdtemp(path.join(os.tmpdir(), 'workshop-browser-trust-'));
  t.after(() => rm(stateDir, { recursive: true, force: true }));
  const calls = [];
  const browser = await new WorkshopBrowser({ enabled: true, stateDir, publish: () => {}, projectRoot: () => stateDir, chatWindow: () => 'workspace', chatName: id => 'Sohbet ' + id,
    native: item => { calls.push(item); quietNative(browser)(item); }, ...extra }).init();
  t.after(() => browser.close());
  return { browser, stateDir, calls };
}

test('trusted sites: domain level, optional subdomains, HTTPS public names only', async t => {
  assert.equal(siteDomain('docs.unity3d.com'), 'unity3d.com');
  assert.equal(siteDomain('www.meb.gov.tr'), 'meb.gov.tr');
  assert.equal(siteDomain('someone.github.io'), 'someone.github.io');
  for (const bad of ['http://example.com', 'file:///C:/x', '127.0.0.1', '10.0.0.5', 'https://172.16.1.4', 'printer.lan', 'nas.local', 'localhost', 'co.uk', 'github.io', 'ftp://example.com'])
    assert.throws(() => trustEntry(bad, true), /HTTPS|yerel|Yerel|uzantı|herkese açık|Herkese/i, bad);
  assert.deepEqual(trustEntry('https://WWW.Example.com/yol'), { host: 'example.com', subdomains: false });
  const { browser, stateDir } = await makeBrowser(t);
  await browser.trust('unity3d.com', true);
  await browser.trust('example.org', false);
  assert.ok(browser.allows('a', 'https://docs.unity3d.com'));
  assert.ok(browser.allows('a', 'https://www.example.org'));
  assert.ok(!browser.allows('a', 'https://cdn.example.org'));
  assert.ok(!browser.allows('a', 'https://evilunity3d.com'));
  const saved = JSON.parse(await readFile(path.join(stateDir, 'browser-sites.json'), 'utf8'));
  assert.deepEqual(saved.sites.map(item => [item.host, item.subdomains]), [['example.org', false], ['unity3d.com', true]]);
  // The old format (a list of origins) still loads.
  const { writeFile } = await import('node:fs/promises');
  await writeFile(path.join(stateDir, 'browser-sites.json'), JSON.stringify(['https://old.example.com', 'http://bad.example.com', 'https://10.0.0.1']));
  const reloaded = await new WorkshopBrowser({ enabled: true, stateDir, publish: () => {}, native: () => {}, projectRoot: () => stateDir, chatWindow: () => 'x' }).init();
  assert.deepEqual(reloaded.siteList().map(item => item.host), ['old.example.com']);
  await browser.revoke('unity3d.com');
  assert.ok(!browser.allows('a', 'https://docs.unity3d.com'));
  // Agents have no tool that changes the list.
  assert.equal(browserTools.some(item => /trust|site/i.test(item.name)), false);
});

test('once is for one chat; always with subdomains covers the domain; a wait tells the agent and expires', async t => {
  const { browser } = await makeBrowser(t, { siteWait: 300, waitChunk: 60 });
  const one = { id: 'one' }, two = { id: 'two' };
  const first = browser.tool(one, 'browser_open', { url: 'https://docs.unity3d.com/Manual' });
  const [request] = browser.state('one').approvals;
  assert.equal(request.host, 'docs.unity3d.com');
  assert.equal(request.domain, 'unity3d.com');
  assert.equal(request.chatName, 'Sohbet one');
  assert.ok(Date.parse(request.expires) > Date.now());
  await browser.decide(one, request.id, 'once');
  await first;
  assert.ok(browser.allows('one', 'https://docs.unity3d.com'));
  assert.ok(!browser.allows('two', 'https://docs.unity3d.com'));
  browser.release('one');
  assert.ok(!browser.allows('one', 'https://docs.unity3d.com'));
  // Unanswered: the call returns "waiting" while the request stays open, then a clear expiry error.
  await assert.rejects(browser.tool(two, 'browser_open', { url: 'https://learn.unity3d.com/' }), /onayı bekleniyor|Waiting for the user/);
  assert.equal(browser.pendingSites().length, 1);
  await assert.rejects(browser.tool(two, 'browser_open', { url: 'https://learn.unity3d.com/' }), /onayı bekleniyor|Waiting for the user/);
  assert.equal(browser.pendingSites().length, 1, 'a retry joins the same request');
  await new Promise(resolve => setTimeout(resolve, 320));
  assert.equal(browser.pendingSites().length, 0);
  const retry = browser.tool(two, 'browser_open', { url: 'https://learn.unity3d.com/' });
  await browser.decide(two, browser.pendingSites()[0].id, 'always', { subdomains: true });
  await retry;
  assert.deepEqual(browser.siteList().map(item => [item.host, item.subdomains]), [['unity3d.com', true]]);
  assert.ok(browser.allows('anyone', 'https://forum.unity3d.com'));
  assert.ok(browser.origins('anyone').includes('https://learn.unity3d.com'));
});
