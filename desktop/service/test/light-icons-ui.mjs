// Three independent checks: chat labels, agent identity, and live activity.
// Everything runs in an isolated service with dummy terminals; no accounts/UI automation.
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createService } from '../server.mjs';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../../..');
const base=await mkdtemp(path.join(root,'.cache/light-icons-')), repo=path.join(base,'repo');
await mkdir(path.join(repo,'workspace'),{recursive:true});
await writeFile(path.join(repo,'workspace/workspace.json'),'{"entities":[]}');
let service,browser;
try {
 service=await createService({repo,uiDir:path.join(root,'dist'),mcpOptions:{home:path.join(base,'home'),env:{}}});
 const examples=[
  ['claude','Claude çalışıyor','running','working',false,'cyan'],
  ['codex','Codex hazır','running','idle',false,'yellow'],
  ['kimi','Kimi onay bekliyor','running','waiting',false,'red'],
  ['claude','Claude yeni sonuç','running','idle',true,null],
  ['shell','Kapalı terminal','stopped','idle',false,null],
 ];
 for(const [index,[agent,name,status,activity,unread,mark]] of examples.entries()) {
  const session=service.sessions.make({id:`icons-${index}`,agent,name,cwd:repo,view:'terminal',status,activity,unread,mark,tags:['blue','reference'],open:true,pinned:true,createdAt:new Date().toISOString(),cols:80,rows:24});
  service.sessions.items.set(session.id,session);await service.sessions.hydrate(session);
  if(status==='running')session.process={write(){},resize(){},kill(){}};
 }
 const settings=async patch=>{const response=await fetch(service.origin+'/api/settings',{method:'POST',headers:{Authorization:`Bearer ${service.token}`,'Content-Type':'application/json'},body:JSON.stringify(patch)});assert.equal(response.status,200);};
 // Light mode is the colour scheme, set apart from the appearance since the appearance redesign.
 await settings({appearance:'gamer',colorScheme:'light'});
 browser=await chromium.launch({headless:true,channel:'msedge'});
 const page=await browser.newPage({viewport:{width:1440,height:1000},deviceScaleFactor:2});page.setDefaultTimeout(12000);
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto(service.urls.workspace+'#/sohbetler');
 const row=name=>page.locator('.side-chat').filter({hasText:name});
 const logo=name=>row(name).locator('.session-logo');
 await row(examples[0][1]).locator('.side-chat-open').click();
 for(const theme of ['terminal','gamer']) {
  await settings({appearance:theme,colorScheme:'light'});await page.waitForFunction(id=>document.documentElement.dataset.appearance===id&&document.documentElement.dataset.scheme==='light',theme);await page.waitForTimeout(200);
  // Preserve the original silhouettes and transparent backgrounds, including selections.
  const marks=page.locator('.side-filter.mark .chat-mark-glyph');assert.equal(await marks.count(),6);
  for(const mark of await marks.all())assert.equal(await mark.evaluate(el=>getComputedStyle(el).strokeWidth),'2px');
  assert.equal(await page.locator('.side-filter.mark.empty').first().evaluate(el=>getComputedStyle(el).opacity),'1');
  for(const el of await page.locator('.session-logo,.chat-mark-icon').all()) {
   const style=await el.evaluate(el=>({background:getComputedStyle(el).backgroundColor,shadow:getComputedStyle(el).boxShadow}));
   assert.equal(style.background,'rgba(0, 0, 0, 0)',theme+' transparent glyph background');
   assert.equal(style.shadow,'none',theme+' no added plate or outline');
  }
  const colors=[];
  for(const [,name] of examples)colors.push(await logo(name).locator('svg').evaluate(el=>getComputedStyle(el).color));
  assert.equal(new Set(colors.slice(0,3)).size,3,'agent identity colours stay distinct');
  assert.equal(await logo(examples[0][1]).locator('svg').evaluate(el=>getComputedStyle(el).strokeWidth),'2.5px');
  assert.equal(await logo(examples[1][1]).locator('svg').evaluate(el=>getComputedStyle(el).strokeWidth),'1.9px');
  const working=logo(examples[0][1]);
  assert.equal(await working.locator('svg').evaluate(el=>getComputedStyle(el).animationName),'agent-glow','original neon glow');
  const glow=await working.evaluate(el=>{const s=getComputedStyle(el,'::before');return {animation:s.animationName,filter:s.filter,border:s.borderTopWidth,point:getComputedStyle(el,'::after').content}});
  assert.equal(glow.animation,'agent-halo');assert.equal(glow.filter,'blur(6px)');assert.equal(glow.border,'0px');assert.equal(glow.point,'none','no new activity dot');
  const pulse=await row(examples[0][1]).locator('.side-agent').evaluate(el=>el.getAnimations().flatMap(a=>a.effect.getKeyframes()).filter(k=>k.opacity!==undefined).map(k=>Number(k.opacity)));
  assert.ok(pulse.length>0&&Math.min(...pulse)>=.7,'neon pulse stays visible');
  assert.equal(await logo(examples[2][1]).locator('.session-waiting').innerText(),'?');
  assert.equal(await logo(examples[3][1]).locator('.session-unread').count(),1);
  assert.equal(await page.locator('.chat-tab-dot.working').evaluate(el=>getComputedStyle(el).animationName),'chat-tab-blink','original status-dot animation');
  await page.screenshot({path:path.join(base,theme+'-ikonlar.png')});
  await page.locator('.side-filters').screenshot({path:path.join(base,theme+'-isaretler.png')});
  await page.locator('.side-scroll .side-section').first().screenshot({path:path.join(base,theme+'-ajanlar.png')});
  await page.locator('.chat-headline').screenshot({path:path.join(base,theme+'-sekmeler.png')});
  const session=service.sessions.items.get('icons-0');session.activity='idle';service.sessions.changed(session);
  await page.waitForFunction(el=>!el.classList.contains('is-working'),await working.elementHandle());
  assert.equal(await working.evaluate(el=>getComputedStyle(el,'::before').content),'none');
  session.activity='working';service.sessions.changed(session);await page.waitForFunction(el=>el.classList.contains('is-working'),await working.elementHandle());
 }
 await page.emulateMedia({reducedMotion:'reduce'});
 assert.equal(await logo(examples[0][1]).evaluate(el=>getComputedStyle(el,'::before').animationName),'none');
 assert.equal(await logo(examples[0][1]).locator('svg').evaluate(el=>getComputedStyle(el).animationName),'none');
 await page.emulateMedia({reducedMotion:'no-preference'});
 // Existing dark themes keep their original colours, strokes and animations.
 await settings({colorScheme:'dark'});await page.waitForFunction(()=>document.documentElement.dataset.scheme==='dark');
 assert.equal(await page.locator('.side-filter.mark .chat-mark-green').evaluate(el=>getComputedStyle(el).color),'rgb(95, 207, 143)');
 assert.equal(await page.locator('.side-filter.mark .chat-mark-green').evaluate(el=>getComputedStyle(el).strokeWidth),'1.5px');
 assert.equal(await logo(examples[0][1]).locator('svg').evaluate(el=>getComputedStyle(el).animationName),'agent-glow');
 await settings({colorScheme:'light'});await page.waitForFunction(()=>document.documentElement.dataset.scheme==='light');
 await page.setViewportSize({width:720,height:800});await page.screenshot({path:path.join(base,'dar-pencere.png')});
 assert.equal(await page.locator('html').evaluate(el=>el.scrollWidth>innerWidth),false);
 assert.deepEqual(errors,[]);console.log(`Light icon checks passed: original neon design, transparent glyphs, heavier strokes, activity and dark-theme preservation. Screenshots: ${base}`);
} finally {await browser?.close();await service?.close()}
