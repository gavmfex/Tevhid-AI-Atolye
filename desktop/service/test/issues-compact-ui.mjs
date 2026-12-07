// Third layout in a private fixture; no real issues, accounts or agent calls.
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createService } from '../server.mjs';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../../..');
await mkdir(path.join(root,'.cache'),{recursive:true});
const base=await mkdtemp(path.join(root,'.cache/issues-compact-')),repo=path.join(base,'repo'),game=path.join(base,'Oyun');
await mkdir(path.join(repo,'workspace'),{recursive:true});await mkdir(game,{recursive:true});
await writeFile(path.join(repo,'workspace/workspace.json'),JSON.stringify({entities:[{id:'proje-oyun',title:'Örnek oyun',type:'standalone',folder:'projeler/oyun',steps:[],project:{path:game,kind:'unity'}}]}));
const service=await createService({repo,stateDir:path.join(base,'state'),uiDir:process.env.ATOLYE_TEST_UI||path.join(root,'dist'),mcpOptions:{home:path.join(base,'home'),env:{}}});
service.muslimo.close??=()=>{};
const call=async(route,data)=>{const r=await fetch(service.origin+'/api/'+route,{method:data?'POST':'GET',headers:{Authorization:`Bearer ${service.token}`,'Content-Type':'application/json'},body:data?JSON.stringify(data):undefined});assert(r.ok,`${route}: ${r.status}`);return r.json()};
let browser;
try{
 const names=['Kayıt menüsünü düzelt','Karakterin yürümesini ayarla','Yeni bölümün akışını kontrol et','Rozet ikonlarını tamamla','Menü seslerini düzenle','Hareket geçişlerini kontrol et','Yardım ekranındaki yazıları kısalt','Harita renklerini karşılaştır','Oyuncu kartındaki taşmayı düzelt','Dokunma alanlarını büyüt','Bölüm açılışını gözden geçir','Eski dosyaları incele'];
 const states=['todo','in_progress','in_review','done','todo','backlog','todo','in_progress','todo','todo','in_review','canceled'];
 for(let index=0;index<names.length;index++)await call('issues',{title:names[index],description:'Görünüm örneği: başlık, açıklama, durum, öncelik ve işaretler birlikte kontrol edilir.',projectId:'proje-oyun',status:states[index],priority:index%5,labels:index===0?['hata','ozellik','iyilestirme']:[],assignee:index%2?'agent:codex':null});
 const suggestions=['Sohbet satırlarını düzenle','Uzun açıklamaların görünümünü kontrol et'];
 for(const title of suggestions)await call('issues',{title,description:'Seçilen liste görünümü önerilere ve kabul edilen işlere birlikte uygulansın; açıklamanın tamamı ayrıntı panelinden okunabilsin.',plain:'Seçilen liste görünümü önerilere ve kabul edilen işlere birlikte uygulansın.',projectId:'proje-oyun',suggested:true,labels:['iyilestirme']});
 await call('settings',{appearance:'gamer',colorScheme:'dark',accentColor:'#c4b5fd'});
 browser=await chromium.launch({channel:'msedge',headless:true});const page=await browser.newPage({viewport:{width:1500,height:1000}});page.setDefaultTimeout(15000);
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto(service.urls.workspace+'#/proje-oyun/yapilacaklar');await page.locator('.lin-list .lin-row').first().waitFor();
 const row=()=>page.locator('.lin-row').filter({hasText:names[0]});
 const marker=async container=>container.locator('.lin-marker').evaluateAll(nodes=>nodes.map(node=>({colour:getComputedStyle(node).getPropertyValue('--c'),icon:node.querySelector('svg')?.innerHTML})));
 const initialHeight=(await row().boundingBox()).height,initialMarkers=await marker(row());
 const suggested=()=>page.locator('.lin-suggestion').first();
 const initialSuggestionHeight=(await suggested().boundingBox()).height;
 assert.equal(await suggested().locator('.lin-suggest-plain').count(),1);
 const openDisplay=async()=>{if(!await page.locator('.lin-display').isVisible())await page.locator('.lin-toolbar').getByRole('button',{name:'Görünüm',exact:true}).click()};
 const choose=async(name,id)=>{await openDisplay();await page.locator('.lin-layouts').getByRole('button',{name,exact:true}).click();await page.locator(`.lin-root[data-layout="${id}"]`).waitFor();await page.keyboard.press('Escape')};
 await openDisplay();assert.deepEqual(await page.locator('.lin-layouts button').allTextContents(),['Liste','Pano','Sık liste']);
 await page.screenshot({path:path.join(base,'gorunum-secimi.png')});await page.keyboard.press('Escape');
 await page.screenshot({path:path.join(base,'liste.png')});
 await choose('Sık liste','compact');assert.equal(await page.locator('.lin-dense-row').count(),names.length+suggestions.length);
 const suggestionHeight=(await suggested().boundingBox()).height;
 assert(suggestionHeight<=46&&suggestionHeight<initialSuggestionHeight/2,'Suggestions use the compact density too');
 assert.equal(await suggested().locator('.lin-suggest-plain').count(),0);
 assert.match(await suggested().locator('.lin-title').getAttribute('title'),/liste görünümü/,'The full summary remains available');
 const denseHeight=(await row().boundingBox()).height;assert(denseHeight<=46&&denseHeight<initialHeight/2,`dense ${denseHeight}px vs list ${initialHeight}px`);
 assert.deepEqual(await marker(row()),initialMarkers,'status and priority retain the same colour and glyph');
 assert.equal(await row().locator('.lin-row-description').count(),0);
 await row().getByRole('checkbox').check();await page.locator('.lin-bulk').waitFor();assert.equal(await row().getAttribute('aria-selected'),'true');await row().getByRole('checkbox').uncheck();
 await row().locator('.lin-title').click();await page.locator('.lin-detail').waitFor();assert.equal(await page.locator('.lin-detail-title').inputValue(),names[0]);await page.locator('.lin-detail-close').click();
 await row().locator('.g-status').click();await page.getByRole('option',{name:/Yapılıyor/}).click();await page.waitForFunction(title=>[...document.querySelectorAll('.lin-dense-row')].find(row=>row.textContent.includes(title))?.dataset.status==='in_progress',names[0]);
 await page.reload();await page.locator('.lin-root[data-layout=compact]').waitFor();assert.equal(await page.locator('.lin-dense-row').count(),names.length+suggestions.length);
 await choose('Pano','board');await page.locator('.lin-card').first().waitFor();assert.equal(await page.locator('.lin-card').count(),names.length);await page.screenshot({path:path.join(base,'pano.png')});
 await choose('Liste','list');assert((await row().boundingBox()).height>denseHeight*2,'ordinary list keeps its larger layout');
 await choose('Sık liste','compact');
 for(const scheme of ['dark','light']){
  await call('settings',{colorScheme:scheme});await page.waitForFunction(value=>document.documentElement.dataset.scheme===value,scheme);
  for(const width of [1500,820,520]){
   await page.setViewportSize({width,height:1000});assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
   const box=await row().boundingBox(),titleBox=await row().locator('.lin-title').boundingBox(),actions=await row().locator('.lin-row-actions').boundingBox();
   const suggestionBox=await suggested().boundingBox(),suggestionTitle=await suggested().locator('.lin-title').boundingBox(),suggestionActions=await suggested().locator('.lin-suggest-actions').boundingBox();
   assert(suggestionBox.height<=46,'Suggestions and tasks stay compact at every width');
   assert(suggestionTitle.width>45,`suggestion title readable at ${width}`);
   assert(suggestionActions.x+suggestionActions.width<=suggestionBox.x+suggestionBox.width+1,`suggestion actions fit at ${width}`);
   assert(titleBox.width>45,`title readable at ${width}`);assert(actions.x+actions.width<=box.x+box.width+1,`actions fit at ${width}`);
   await page.screenshot({path:path.join(base,`sik-liste-${scheme}-${width}.png`)});
  }
 }
 await page.setViewportSize({width:1500,height:1000});
 await suggested().locator('.lin-title').click();await page.locator('.lin-detail').waitFor();await page.locator('.lin-detail-close').click();
 await suggested().locator('.lin-suggest-yes').click();await page.waitForFunction(()=>document.querySelectorAll('.lin-suggestion').length===1);
 assert.equal(await page.locator('.lin-list .lin-dense-row').count(),names.length+1,'Accepting keeps the same selected density');
 assert.equal(await page.locator('.lin-detail').count(),0,'Accept does not open details');
 await suggested().getByRole('button',{name:/Reddet|At|Throw away/i}).click();await page.locator('.lin-suggestions').waitFor({state:'detached'});
 assert.deepEqual(errors,[]);console.log(JSON.stringify({passed:true,ordinaryRow:initialHeight,compactRow:denseHeight,evidence:base,checks:['third layout','same markers','selection','detail','inline status','saved choice','list/board retained','dark/light','narrow screen','suggestions match selected density','accept/reject in compact layout']},null,2));
}finally{await browser?.close();await service.close()}
