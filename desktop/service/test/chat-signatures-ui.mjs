// Independent settings, fake agents and a fresh browser. Never uses a real account.
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createService } from '../server.mjs';

const here=path.dirname(fileURLToPath(import.meta.url)), root=path.resolve(here,'../../..');
await mkdir(path.join(root,'.cache'),{recursive:true});
const base=await mkdtemp(path.join(root,'.cache/chat-signatures-')), repo=path.join(base,'repo'), stateDir=path.join(base,'state');
await mkdir(path.join(repo,'workspace'),{recursive:true});
await writeFile(path.join(repo,'workspace/workspace.json'),'{"entities":[]}');
const options={repo,stateDir,uiDir:path.join(root,'dist'),mcpOptions:{home:path.join(base,'home'),env:{}},guiBinary:()=>({file:process.execPath,args:[path.join(here,'fake-claude.mjs')]}),codexGuiBinary:()=>({file:process.execPath,args:[path.join(here,'fake-codex.mjs')]})};
let service=await createService(options), browser;
const call=async (route,body) => {
  const response=await fetch(service.origin+'/api/'+route,{method:body?'POST':'GET',headers:{Authorization:`Bearer ${service.token}`,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});
  assert.equal(response.status,200,route); return response.json();
};
try {
  const defaults=(await call('bootstrap')).settings;
  for(const key of ['claudeChatTheme','codexChatTheme','kimiChatTheme']) assert.equal(defaults[key],false);
  let settings=await call('settings',{claudeChatTheme:'true',codexChatTheme:1,kimiChatTheme:null});
  for(const key of ['claudeChatTheme','codexChatTheme','kimiChatTheme']) assert.equal(settings[key],false,'only booleans accepted');
  // Save and reopen before creating chats, to verify the server's disk loading.
  await call('settings',{claudeChatTheme:true});
  await service.close(); service=await createService(options);
  assert.equal((await call('bootstrap')).settings.claudeChatTheme,true);
  await call('settings',{claudeChatTheme:false});
  const claude=await service.sessions.create({agent:'claude',view:'gui',name:'Claude ile tasarım',cwd:repo});
  const codex=await service.sessions.create({agent:'codex',view:'gui',name:'Codex ile geliştirme',cwd:repo});
  for(const [agent,name] of [['kimi','Kimi ile inceleme'],['shell','Deneme terminali']]) {
    const session=service.sessions.make({id:`test-${agent}`,agent,name,cwd:repo,view:'terminal',status:'running',open:true,createdAt:new Date().toISOString(),cols:80,rows:24});
    service.sessions.items.set(session.id,session); await service.sessions.hydrate(session);
    session.process={write(){},resize(){},kill(){}};
    await new Promise(resolve=>session.terminal.write('Deneme çalışma alanı\r\n',resolve));
  }
  browser=await chromium.launch({headless:true,channel:'msedge'});
  const context=await browser.newContext({viewport:{width:1440,height:1000}}), page=await context.newPage(); page.setDefaultTimeout(15000);
  const errors=[]; page.on('pageerror',error=>errors.push(error.message));
  await page.goto(service.urls.workspace+'#/sohbetler'); await page.locator('.desktop-root').waitFor();
  const choose=async name=>{await page.locator('.side-chat-open').filter({hasText:name}).click();};
  const pane=page.locator('.chat-pane.primary');
  const settingsScreen=page.getByRole('dialog',{name:'Ayarlar'});
  const openSettings=async()=>{await page.locator('.ws-foot').getByRole('button',{name:'Ayarlar',exact:true}).click();await settingsScreen.getByRole('navigation').getByRole('button',{name:'Sohbetler',exact:true}).click();};
  const closeSettings=async()=>{await page.keyboard.press('Escape');await settingsScreen.waitFor({state:'detached'});};
  const toggle=async(label,key,on)=>{
    const control=settingsScreen.getByRole('switch',{name:label});
    if(await control.isChecked()!==on){const saved=page.waitForResponse(r=>r.url().endsWith('/api/settings')&&r.request().method()==='POST');await control.click();assert.equal((await(await saved).json())[key],on);}
  };
  const rootLook=()=>page.evaluate(()=>{const s=getComputedStyle(document.documentElement);return ['--page','--card','--accent','--accent-fill'].map(key=>s.getPropertyValue(key));});
  await choose(claude.name);
  await pane.locator('textarea').fill('echo:## Tasarım hazır\n\nAna ekranın düzeni tamamlandı. Kartların yerleşimini ve son renkleri inceleyebilirsin.\n\n**Sonraki adım:** ilk bölümü deneyelim.');
  await pane.locator('textarea').press('Enter'); await pane.getByRole('heading',{name:'Tasarım hazır'}).waitFor();
  await choose(codex.name);
  await pane.locator('.ac-input-row textarea').fill('Testleri kontrol et'); await pane.locator('.ac-input-row textarea').press('Enter');
  await pane.locator('.agent-permission-actions .allow').click(); await pane.getByText('Testler geçti.',{exact:true}).waitFor();
  await choose(claude.name);
  const baseLook=await rootLook();
  // The look the page started with, to restore it at the end (appearance, light or dark, accent colour).
  const baseAxes=await page.evaluate(()=>{const d=document.documentElement.dataset;return {appearance:d.appearance,colorScheme:d.scheme,accentColor:d.accentColor};});
  const baseBorder=await pane.locator('.agent-row.assistant').evaluate(el=>getComputedStyle(el).borderLeftColor);
  assert.equal(await page.locator('[data-chat-signature]').count(),0);
  await openSettings();
  for(const label of ['Claude sohbet teması kullan','Codex sohbet teması kullan','Kimi sohbet teması kullan']) assert.equal(await settingsScreen.getByRole('switch',{name:label}).isChecked(),false);
  await toggle('Claude sohbet teması kullan','claudeChatTheme',true); await closeSettings();
  await pane.locator('.chat-signature-mark').waitFor(); assert.equal(await pane.getAttribute('data-chat-signature'),'claude');
  assert.deepEqual(await rootLook(),baseLook,'global theme stays unchanged');
  await choose(codex.name); assert.equal(await pane.getAttribute('data-chat-signature'),null,'Claude setting does not affect Codex');
  await openSettings(); await toggle('Codex sohbet teması kullan','codexChatTheme',true); await toggle('Kimi sohbet teması kullan','kimiChatTheme',true);
  await settingsScreen.getByRole('searchbox').fill('Codex sohbet teması');
  assert.equal(await settingsScreen.getByRole('switch').count(),1,'signature setting is searchable');
  await settingsScreen.getByRole('searchbox').fill('');
  await settingsScreen.getByRole('switch',{name:'Codex sohbet teması kullan'}).scrollIntoViewIfNeeded();
  await page.screenshot({path:path.join(base,'ayarlar.png')}); await closeSettings();
  const colours={};
  for(const [appearance,colorScheme,accentColor] of [['terminal','light','#6daeff'],['terminal','dark','#bbd5da'],['gamer','dark','#ff5b6e'],['gamer','light','#cf8bff']]) {
    const theme=appearance+'-'+colorScheme;
    await call('settings',{appearance,colorScheme,accentColor}); await page.waitForFunction(([a,s,c])=>{const d=document.documentElement.dataset;return d.appearance===a&&d.scheme===s&&d.accentColor===c;},[appearance,colorScheme,accentColor]);
    const look=await rootLook();
    for(const [name,id] of [[claude.name,'claude'],[codex.name,'codex']]) {
      await choose(name); await page.waitForFunction(id=>document.querySelector('.chat-pane.primary')?.dataset.chatSignature===id,id);
      assert.deepEqual(await rootLook(),look);
      assert.equal(await pane.locator('.chat-signature-mark').count(),1);
      // Actual signature label contrast on its tinted background.
      const ratio=await pane.locator('.chat-signature-mark').evaluate(el=>{const context=document.createElement('canvas').getContext('2d');const l=css=>{context.fillStyle=css;context.fillRect(0,0,1,1);const [r,g,b]=Array.from(context.getImageData(0,0,1,1).data).slice(0,3).map(c=>{c/=255;return c<=.04045?c/12.92:((c+.055)/1.055)**2.4});return .2126*r+.7152*g+.0722*b};const s=getComputedStyle(el),a=l(s.color),b=l(s.backgroundColor);return(Math.max(a,b)+.05)/(Math.min(a,b)+.05)});
      assert.ok(ratio>=4.5,`${theme}/${id} signature label: ${ratio}`);
      colours[id]=await pane.locator('.chat-signature-mark').evaluate(el=>getComputedStyle(el).color);
      if(colorScheme==='light') await page.screenshot({path:path.join(base,`${theme}-${id}.png`)});
    }
    assert.notEqual(colours.claude,colours.codex);
  }
  // Side-by-side chats keep their own agent signature.
  await call('settings',{appearance:'gamer',colorScheme:'light'}); await choose(claude.name);
  await page.getByRole('button',{name:'Yan yana görünüm',exact:true}).click();
  await page.getByRole('combobox',{name:'Sağdaki sohbet',exact:true}).selectOption(codex.id);
  assert.equal(await page.locator('.chat-pane.primary').getAttribute('data-chat-signature'),'claude');
  await page.locator('.chat-pane.secondary[data-chat-signature=codex]').waitFor();
  await page.screenshot({path:path.join(base,'yan-yana.png')});
  await openSettings(); await toggle('Claude sohbet teması kullan','claudeChatTheme',false); await closeSettings();
  assert.equal(await page.locator('.chat-pane.primary').getAttribute('data-chat-signature'),null);
  assert.equal(await page.locator('.chat-pane.secondary').getAttribute('data-chat-signature'),'codex');
  await page.getByRole('button',{name:'Yan yana görünümü kapat',exact:true}).click();
  await choose('Kimi ile inceleme'); await pane.locator('.chat-signature-mark').waitFor(); assert.equal(await pane.getAttribute('data-chat-signature'),'kimi');
  await choose('Deneme terminali'); assert.equal(await pane.getAttribute('data-chat-signature'),null);
  await page.reload(); await page.locator('.desktop-root').waitFor(); await openSettings();
  assert.equal(await settingsScreen.getByRole('switch',{name:'Claude sohbet teması kullan'}).isChecked(),false);
  assert.equal(await settingsScreen.getByRole('switch',{name:'Codex sohbet teması kullan'}).isChecked(),true);
  await toggle('Codex sohbet teması kullan','codexChatTheme',false); await toggle('Kimi sohbet teması kullan','kimiChatTheme',false); await closeSettings();
  await call('settings',baseAxes); await page.waitForFunction(b=>{const d=document.documentElement.dataset;return d.appearance===b.appearance&&d.scheme===b.colorScheme&&d.accentColor===b.accentColor;},baseAxes); await choose(claude.name);
  assert.equal(await pane.locator('.chat-signature-mark').count(),0);
  assert.equal(await pane.locator('.agent-row.assistant').evaluate(el=>getComputedStyle(el).borderLeftColor),baseBorder,'disabling restores the original border');
  assert.deepEqual(await rootLook(),baseLook);
  const disk=JSON.parse(await readFile(path.join(stateDir,'settings.json'),'utf8'));
  assert.equal(disk.codexChatTheme,false); assert.equal(disk.claudeChatTheme,false);
  await page.setViewportSize({width:620,height:800}); await call('settings',{claudeChatTheme:true});
  await pane.locator('.chat-signature-mark').waitFor();
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  await page.screenshot({path:path.join(base,'dar-pencere.png')});
  // A confirmed response applies without a websocket event; an ignored setting must not say Saved.
  await page.setViewportSize({width:1440,height:1000});
  await choose(codex.name); await openSettings();
  const current=(await call('bootstrap')).settings;
  await page.route('**/api/settings',route=>route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({...current,codexChatTheme:true})}));
  await toggle('Codex sohbet teması kullan','codexChatTheme',true); await closeSettings();
  assert.equal(await pane.getAttribute('data-chat-signature'),'codex','confirmed response updates the pane even without an event');
  await page.unroute('**/api/settings'); await page.reload(); await page.locator('.desktop-root').waitFor(); await choose(codex.name); await openSettings();
  await page.route('**/api/settings',route=>route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({...current,codexChatTheme:false})}));
  await settingsScreen.getByRole('switch',{name:'Codex sohbet teması kullan'}).click();
  await settingsScreen.getByText('Sohbet teması kaydedilemedi. Çalışan Atölye sürümünün yenilenmesi gerekebilir.',{exact:true}).waitFor();
  assert.equal(await settingsScreen.getByText('Kaydedildi',{exact:true}).count(),0);
  assert.equal(await settingsScreen.getByRole('switch',{name:'Codex sohbet teması kullan'}).isChecked(),false);
  await page.unroute('**/api/settings');
  assert.deepEqual(errors,[]);
  console.log(`Chat signature checks passed. Screenshots: ${base}`);
} finally { await browser?.close(); await service.close(); }
