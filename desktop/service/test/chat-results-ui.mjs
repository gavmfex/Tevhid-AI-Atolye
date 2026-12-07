// Isolated service and fake Claude/Codex; never calls an account or touches live chats.
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createService } from '../server.mjs';

const here=path.dirname(fileURLToPath(import.meta.url)),root=path.resolve(here,'../../..');
const base=await mkdtemp(path.join(root,'.cache-result-ui-')),repo=path.join(base,'repo'),stateDir=path.join(base,'state');
await mkdir(path.join(repo,'workspace'),{recursive:true});await writeFile(path.join(repo,'workspace/workspace.json'),'{"entities":[]}');
const service=await createService({repo,stateDir,uiDir:process.env.ATOLYE_TEST_UI||path.join(root,'dist'),mcpOptions:{home:path.join(base,'home'),env:{}},guiBinary:()=>({file:process.execPath,args:[path.join(here,'fake-claude.mjs')]}),codexGuiBinary:()=>({file:process.execPath,args:[path.join(here,'fake-codex.mjs')]})});
// Isolate the existing missing no-op close; production behaviour is unchanged by the test.
service.muslimo.close??=()=>{};
const call=async(route,body)=>{const r=await fetch(service.origin+'/api/'+route,{method:body?'POST':'GET',headers:{Authorization:`Bearer ${service.token}`,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});assert.equal(r.status,200,route);return r.json()};
let browser;
try{
 const session=await service.sessions.create({agent:'claude',view:'gui',name:'Sonuç teması denemesi',cwd:repo});
 browser=await chromium.launch({headless:true,channel:'msedge'});const context=await browser.newContext({viewport:{width:1440,height:1000}}),page=await context.newPage();page.setDefaultTimeout(15000);
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto(service.urls.workspace+'#/sohbetler');await page.locator('.desktop-root').waitFor();await page.locator('.side-chat-open').filter({hasText:session.name}).click();
 const pane=page.locator('.chat-pane.primary');
 const text='## ✅ Yapılanlar\n- **Menü** düzeltildi.\n- Kayıt korundu.\n\n## ⚠️ Dikkat\nTelefon kontrolü bekliyor.\n\n## 👉 Senden beklenen\nMenüyü açıp kontrol et.\n\n```txt\n## Başlık olarak ayrılmayan kod\n```';
 await pane.locator('.ac-input-row textarea').fill('echo:'+text);await pane.locator('.ac-input-row textarea').press('Enter');await pane.locator('.chat-result .cr-section').first().waitFor();
 const original=await pane.locator('.chat-result .cr-section').allTextContents();assert.equal(original.length,3);
 assert.equal(await pane.locator('.cr-picker,.cr-toggle').count(),0,'theme controls do not reserve a row above messages');
 const mainBox=await pane.locator('.agent-main').boundingBox(),messageBox=await pane.locator('.agent-messages').boundingBox();assert(Math.abs(mainBox.y-messageBox.y)<1,'messages use the full top of the chat');
 const settings=page.getByRole('dialog',{name:'Ayarlar'});
 const openSettings=async()=>{await page.locator('.ws-foot').getByRole('button',{name:'Ayarlar',exact:true}).click();await settings.getByRole('navigation').getByRole('button',{name:'Sohbetler',exact:true}).click()};
 await openSettings();
 const checkPreviewSpacing=async(scope,label)=>{
  const measure=async(density,name)=>{
   await scope.getByRole('radio',{name,exact:true}).click();
   await scope.locator('.cr-saved').getByText('Kaydedildi',{exact:true}).waitFor();
   const preview=scope.locator('.cr-preview .chat-result');
   assert.equal(await preview.getAttribute('data-result-density'),density);
   if(label==='settings / Çizgi')await scope.locator('.cr-preview').screenshot({path:path.join(base,`preview-${density}.png`)});
   return preview.evaluate(el=>({height:el.getBoundingClientRect().height,gap:parseFloat(getComputedStyle(el).getPropertyValue('--cr-gap')),padding:parseFloat(getComputedStyle(el).getPropertyValue('--cr-padding'))}));
  };
  const comfortable=await measure('comfortable','Rahat'),compact=await measure('compact','Sıkı');
  assert(compact.height<comfortable.height-10,`${label}: compact preview must visibly shrink (${comfortable.height} → ${compact.height})`);
  assert(compact.gap<comfortable.gap,`${label}: section spacing must respond`);
  assert(compact.padding<comfortable.padding,`${label}: card padding must respond`);
 };
 for(const [name,id] of [['Liste','liste'],['Kartlar','kartlar'],['Öncelik','oncelik'],['Çizgi','cizgi'],['Sade','sade']]){
  const radio=settings.getByRole('radio',{name:new RegExp('^'+name)});await radio.click();
  await page.waitForFunction(id=>document.querySelector('.agent-row.assistant .chat-result')?.dataset.resultTheme===id,id);
  await settings.getByText('Kaydedildi',{exact:true}).waitFor();assert.equal(await radio.isChecked(),true);
  assert.deepEqual((await pane.locator('.agent-row.assistant .chat-result .cr-section').allTextContents()).sort(),[...original].sort());
  for(const section of await pane.locator('.agent-row.assistant .chat-result .cr-section').all())assert(await section.isVisible());
  if(id==='oncelik')assert.equal(await pane.locator('.agent-row.assistant .cr-section').first().getAttribute('data-result-kind'),'next');
  await checkPreviewSpacing(settings,'settings / '+name);
 }
 await settings.getByRole('radio',{name:'Sıkı',exact:true}).click();await settings.getByText('Kaydedildi',{exact:true}).waitFor();assert.equal(await pane.locator('.agent-row.assistant .chat-result').getAttribute('data-result-density'),'compact');
 await page.keyboard.press('Escape');await settings.waitFor({state:'detached'});
 await page.reload();await page.locator('.desktop-root').waitFor();await pane.locator('.chat-result[data-result-theme=sade][data-result-density=compact]').waitFor();
 // The other window receives setting broadcasts without a reload.
 const second=await context.newPage();await second.goto(service.urls.workspace+'#/sohbetler');await second.locator('.desktop-root').waitFor();
 await call('settings',{chatResultTheme:'kartlar'});await pane.locator('.chat-result[data-result-theme=kartlar]').waitFor();await second.locator('.chat-result[data-result-theme=kartlar]').waitFor();await second.close();
 // Settings search and keyboard selection remain available.
 await openSettings();
 await settings.getByRole('radio',{name:/^Öncelik/}).click();await settings.locator('.cr-saved').getByText('Kaydedildi').waitFor();
 await settings.getByRole('searchbox').fill('sonuç teması');assert.equal(await settings.locator('.cr-settings').count(),1);
 await settings.getByRole('radio',{name:/^Öncelik/}).focus();await page.keyboard.press('ArrowRight');await settings.locator('.cr-saved').getByText('Kaydedildi').waitFor();assert.equal((await call('bootstrap')).settings.chatResultTheme,'cizgi');
 await page.keyboard.press('Escape');await page.keyboard.press('Escape');await settings.waitFor({state:'detached'});
 // Code copy and user text remain in their original renderers.
 assert.equal(await pane.locator('.agent-row.user .cr-section').count(),0);assert.equal(await pane.locator('.agent-row.assistant .agent-code pre').textContent(),'## Başlık olarak ayrılmayan kod\n');
 for(const scheme of ['dark','light']){
  await call('settings',{colorScheme:scheme,chatResultTheme:'oncelik',chatResultDensity:'comfortable'});await pane.locator('.chat-result[data-result-theme=oncelik]').waitFor();
  const colours=await pane.locator('.agent-row.assistant .cr-heading').evaluateAll(nodes=>nodes.map(node=>getComputedStyle(node).color));assert.equal(new Set(colours).size,3,'result headings keep semantic colours in '+scheme);
  for(const width of [1440,660]){await page.setViewportSize({width,height:1000});assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));await page.screenshot({path:path.join(base,`${scheme}-${width}.png`)});}
 }
 await page.setViewportSize({width:1440,height:1000});await openSettings();await page.screenshot({path:path.join(base,'tema-secimi.png')});
 // An older/failed server must not silently accept an unpersisted choice.
 const current=(await call('bootstrap')).settings;
 await page.route('**/api/settings',route=>route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(current)}));
 await settings.getByRole('radio',{name:/^Sade/}).click();await settings.getByRole('alert').waitFor();assert.equal(await settings.getByText('Kaydedildi',{exact:true}).count(),0);assert.equal(await settings.getByRole('radio',{name:/^Öncelik/}).isChecked(),true);await page.unroute('**/api/settings');
 await page.keyboard.press('Escape');
 // Replies as agents usually write them: label and sentence on one line, several labels in one paragraph.
 await pane.locator('.ac-input-row textarea').fill('echo:✅ Yapılanlar: Menü düzeltildi.\n⚠️ **Dikkat:** Telefon kontrolü bekliyor.\n👉 Senden beklenen: Menüyü aç.');await pane.locator('.ac-input-row textarea').press('Enter');
 const inline=pane.locator('.agent-row.assistant .chat-result').last();await inline.getByText('Menüyü aç.',{exact:true}).waitFor();
 assert.equal(await inline.locator('.cr-section').count(),3);assert.equal(await inline.locator('.cr-section').first().getAttribute('data-result-kind'),'next','priority order reaches one-line labels');
 await call('settings',{chatResultTheme:'cizgi',chatResultDensity:'compact'});await pane.locator('.chat-result[data-result-theme=cizgi]').first().waitFor();
 const inlineColours=await inline.locator('.cr-heading').evaluateAll(nodes=>nodes.map(node=>[getComputedStyle(node).color,getComputedStyle(node.querySelector('strong')||node).color]));for(const [heading,bold] of inlineColours)assert.equal(bold,heading,'a bold label keeps its section colour');
 await inline.screenshot({path:path.join(base,'tek-satir-cizgi.png')});
 // A short answer with nothing for the user and no result stays an ordinary message, not a card.
 const before=await pane.locator('.agent-row.assistant .chat-result').count();
 await pane.locator('.ac-input-row textarea').fill('echo:Tamam, hallettim.');await pane.locator('.ac-input-row textarea').press('Enter');
 await pane.locator('.agent-row.assistant .agent-markdown').getByText('Tamam, hallettim.',{exact:true}).waitFor();await page.waitForTimeout(300);
 assert.equal(await pane.locator('.agent-row.assistant .chat-result').count(),before,'a short reply is not a card');
 assert.equal(await pane.locator('.agent-row.assistant .agent-markdown').filter({hasText:'Tamam, hallettim.'}).getAttribute('data-result-theme'),null);await call('settings',{chatResultTheme:'oncelik',chatResultDensity:'comfortable'});
 const codex=await service.sessions.create({agent:'codex',view:'gui',name:'Codex sonuç denemesi',cwd:repo});
 await page.locator('.side-chat-open').filter({hasText:codex.name}).click();await pane.locator('.ac-input-row textarea').fill('Testleri kontrol et');await pane.locator('.ac-input-row textarea').press('Enter');await pane.locator('.agent-permission-actions .allow').click();await pane.locator('.chat-result').getByText('Testler geçti.',{exact:true}).waitFor();
 assert.equal(await pane.locator('.chat-result .cr-section').count(),0,'plain Codex answers retain their text without invented headings');assert.equal(await pane.locator('.chat-result .agent-tool').count(),0);
 const disk=JSON.parse(await readFile(path.join(stateDir,'settings.json'),'utf8'));assert.equal(disk.chatResultTheme,'oncelik');assert.deepEqual(errors,[]);
 console.log(JSON.stringify({passed:true,screenshots:base,checks:['5 tema','aynı içerik','kalıcı tercih','iki pencere','arama ve klavye','dar ekran','gece/gündüz','kaydetme hatası']},null,2));
}finally{await browser?.close();await service.close()}
