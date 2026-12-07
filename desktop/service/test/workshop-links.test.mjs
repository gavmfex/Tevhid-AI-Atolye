import test from 'node:test';
import assert from 'node:assert/strict';
import { workshopRoute } from '../../../src/desktop/workshopLinks.ts';

test('Workshop links preserve exact card, report, asset-page and encoded mockup destinations', () => {
  for (const [link, route] of [
    ['atolye://plan-agi/oyun/binalar/cami', '#/plan-agi/oyun/binalar/cami'],
    ['atolye://proje-oyun/0', '#/proje-oyun/0'],
    ['atolye://proje-oyun/varliklar?sayfa=avatarlar', '#/proje-oyun/varliklar?sayfa=avatarlar'],
    ['atolye://maketler/oyun/%40ana%20sayfa.html?k=ana', '#/maketler/oyun/%40ana%20sayfa.html?k=ana'],
    ['atolye://maketler?proje=proje-oyun', '#/maketler?proje=proje-oyun'],
    ['atolye://ozellikler/', '#/ozellikler'],
    ['#/plan-agi/oyun', '#/plan-agi/oyun'],
  ]) assert.equal(workshopRoute(link), route);
});

test('only this app origin can turn an HTTP URL into an internal route', () => {
  const origin = 'http://127.0.0.1:3009';
  assert.equal(workshopRoute(`${origin}/?desktop=1#/ozellikler`, origin), '#/ozellikler');
  for (const link of ['http://127.0.0.1:3010/#/ozellikler', 'https://example.com/#/ozellikler', `${origin}/report.html`]) assert.equal(workshopRoute(link, origin), null);
});

test('unrelated protocols, malformed addresses and credential-bearing Workshop links cannot navigate', () => {
  for (const link of ['javascript:alert(1)', 'data:text/html,test', 'file:///C:/test.md', 'atolye:///plan-agi', 'atolye://user:secret@plan-agi/oyun', 'atolye://plan-agi:3009/oyun', 'atolye://plan-agi/oyun#other', 'not a link']) assert.equal(workshopRoute(link), null, link);
});
