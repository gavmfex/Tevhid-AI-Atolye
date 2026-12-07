import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { createService } from '../server.mjs';
import { rehypeResultSections, finalResultIndex, completedResultIds, wantsResultCard, resultHeadings, RESULT_CARD } from '../../../src/desktop/chatResult.ts';
import { remarkAppEmoji } from '../../../src/desktop/appEmoji.ts';
import { remarkLinkAnchors } from '../../../src/desktop/remarkLinkAnchors.ts';

const markdown='Giriş metni.\n\n## ✅ Yapılanlar\n- **Menü** düzeltildi.\n\n[Kontrol](#dikkat) ve [dosya](atolye://proje-atolye).\n\n```txt\n## ⚠️ Dikkat\nBu bir kod örneği.\n```\n\n| Ad | Değer |\n|---|---|\n| Kart | 2 |\n\n## ⚠️ Dikkat\nTelefon kontrolü bekliyor.\n\n## 👉 Senden beklenen\nMenüyü aç.\n\n![Örnek](resim.png)\n\n## Ek bilgi\nBu bölüm de korunmalı.';
const render=(text,theme)=>renderToStaticMarkup(React.createElement(ReactMarkdown,{remarkPlugins:[remarkGfm,remarkAppEmoji,remarkLinkAnchors],rehypePlugins:[[rehypeResultSections,{theme}]]},text));
test('all themes preserve content, fenced headings, tables, images and stable anchors',()=>{
 for(const theme of ['liste','kartlar','oncelik','cizgi','sade']){
  const html=render(markdown,theme);
  assert.equal((html.match(/class="cr-section"/g)||[]).length,4);
  for(const content of ['Giriş metni.','<strong>Menü</strong>','<table>','Bu bir kod örneği.','Telefon kontrolü bekliyor.','Menüyü aç.','Bu bölüm de korunmalı.','src="resim.png"','href="#dikkat"'])assert(html.includes(content),`${theme}: ${content}`);
  const original=renderToStaticMarkup(React.createElement(ReactMarkdown,{remarkPlugins:[remarkGfm,remarkAppEmoji,remarkLinkAnchors]},markdown));
  assert.deepEqual([...html.matchAll(/ id="([^"]+)"/g)].map(m=>m[1]).sort(),[...original.matchAll(/ id="([^"]+)"/g)].map(m=>m[1]).sort());
  if(theme==='oncelik')assert(html.indexOf('data-result-kind="next"')<html.indexOf('data-result-kind="warning"'));
  assert(!render('<script>alert(1)</script>',theme).includes('<script>'));
 }
});
test('bold and plain labels work; unfamiliar replies retain ordinary Markdown',()=>{
 assert(render('**✅ Yapılanlar**\n\nTamam.\n\n👉 Senden beklenen\n\nKontrol et.','liste').includes('data-result-kind="next"'));
 assert(!render('## Açıklama\n\nNormal bir yanıt.','kartlar').includes('cr-section'));
 assert(!render('```\n## ✅ Yapılanlar\n```','liste').includes('cr-section'));
});
test('a label and its sentence on one line become a section, as agents write them',()=>{
 const count=html=>(html.match(/class="cr-section"/g)||[]).length;
 const lines=render('✅ Yapılanlar: Menü düzeltildi.\n⚠️ Dikkat: Telefon `kontrolü` bekliyor.\n👉 Senden beklenen: Menüyü aç.','oncelik');
 assert.equal(count(lines),3);
 for(const content of ['Menü düzeltildi.','<code>kontrolü</code> bekliyor.','Menüyü aç.'])assert(lines.includes(content),content);
 assert(lines.indexOf('data-result-kind="next"')<lines.indexOf('data-result-kind="warning"'));
 assert(lines.indexOf('data-result-kind="warning"')<lines.indexOf('data-result-kind="done"'));
 assert(!lines.includes('Yapılanlar:'),'the separator goes with the label');
 const bold=render('⏳ **Kalanlar:** Düzeltme hazır.\n\n👉 **Senden beklenen:** Dene.\nİkinci satır.','liste');
 assert.equal(count(bold),2);
 for(const content of ['class="cr-heading"><span data-emoji="⏳">⏳</span> <strong>Kalanlar</strong>','<p>Düzeltme hazır.</p>','<p>Dene.\nİkinci satır.</p>'])assert(bold.includes(content),content);
 assert.equal(count(render('**✅ Yapılanlar**\nTamam.','liste')),1);
 assert.equal(count(render('🔍 İnceleme — Sorun yok.','liste')),1);
 assert.equal(count(render('Giriş cümlesi.\n✅ Yapılanlar: Tamam.','liste')),1);
 for(const text of ['Soru: bu neden böyle?','Bugün ✅ Yapılanlar: listesine baktım.','**Dikkat: hepsi kalın bir cümle.**','- ✅ Yapılanlar: liste içinde kalır.','✅ Tamam: başka bir başlık.'])assert.equal(count(render(text,'liste')),0,text);
});
test('only completed final text following the last tool is eligible',()=>{
 const blocks=[{type:'text',text:'İnceliyorum'},{type:'tool'},{type:'text',text:'Sonuç'}];
 assert.equal(finalResultIndex(blocks,false),-1);assert.equal(finalResultIndex(blocks,true),2);
 assert.equal(finalResultIndex(blocks.slice(0,2),true),-1);assert.equal(finalResultIndex([],true),-1);
});
test('imported history works without durations while active and pending turns stay ordinary',()=>{
 const text=id=>({id,role:'assistant',blocks:[{type:'text',text:'## ✅ Yapılanlar\nTamam.\n\n## 👉 Senden beklenen\nDene.'}]});
 const messages=[{id:'u1',role:'user'},text('a1'),{id:'u2',role:'user'},text('a2')];
 assert.deepEqual([...completedResultIds(messages,true)],['a1']);assert.deepEqual([...completedResultIds(messages,false)],['a1','a2']);
 assert.deepEqual([...completedResultIds([...messages,{id:'p',role:'permission',permission:{status:'pending'}}],false)],['a1']);
 assert.deepEqual([...completedResultIds([...messages,{id:'t',role:'assistant',blocks:[{type:'tool'}]}],false)],['a1']);
});
test('a result card only where it is needed: a request, two headings or a real result',()=>{
 assert.equal(RESULT_CARD.minHeadings,2);
 // Short or ordinary replies stay plain messages.
 for(const text of ['Tamam.','Tamam, hallettim.','✅ Yapılanlar: Menü düzeltildi.','## Açıklama\nNormal bir yanıt.','Soru: bu neden böyle?','- 👉 Senden beklenen: liste içinde kalır.','```\n## 👉 Senden beklenen\n## ⚠️ Dikkat\n```'])assert.equal(wantsResultCard(text),false,text);
 // (a) The user is asked for something.
 for(const text of ['👉 Senden beklenen: Menüyü aç.','❓ **Soru:** Hangisi?','## ⚠️ Dikkat\nTelefon bekliyor.','**Dikkat:** Yedek yok.'])assert.equal(wantsResultCard(text),true,text);
 // (b) Two familiar headings.
 assert.equal(wantsResultCard('✅ Yapılanlar: Menü düzeltildi.\n⏳ Kalanlar: Ses.'),true);
 assert.deepEqual(resultHeadings('## ✅ Yapılanlar\nTamam.\n\n**⏳ Kalanlar**\nSes.'),['yapılanlar','kalanlar']);
 // (c) A real result: a 🏁 Bitti line, a picture or changed files.
 assert.equal(wantsResultCard('🏁 **Bitti · Menü · 14:05:** Menü hazır.'),true);
 assert.equal(wantsResultCard('Görsel hazır.\n\n![Ön](C:/oyun/on.png)'),true);
 assert.equal(wantsResultCard(String.raw`Görsel hazır:
C:\Users\Ben\Oyun Atölyesi\render.png`),true);
 assert.equal(wantsResultCard('Tamam.',{image:true}),true);assert.equal(wantsResultCard('Tamam.',{changes:true}),true);
 assert.equal(wantsResultCard('render.png dosyasına baktım.'),false,'a file name inside a sentence is not a picture');
});
test('completed turns become cards only when they need one',()=>{
 const reply=(id,text,extra=[])=>({id,role:'assistant',seconds:3,blocks:[...extra,{type:'text',text}]});
 const messages=[{id:'u1',role:'user'},reply('short','Tamam.'),{id:'u2',role:'user'},reply('ask','👉 Senden beklenen: Dene.'),{id:'u3',role:'user'},reply('edit','Düzelttim.',[{type:'tool',name:'Edit'}]),{id:'u4',role:'user'},{id:'pic',role:'assistant',blocks:[{type:'image',path:'a.png'}]},reply('after-pic','İşte.')];
 assert.deepEqual([...completedResultIds(messages,false)],['ask','after-pic']);
 assert.deepEqual([...completedResultIds(messages,false,new Set(['edit']))],['ask','edit','after-pic']);
 // A picture belongs to its own turn only.
 assert.deepEqual([...completedResultIds([{id:'u1',role:'user'},{id:'p',role:'assistant',blocks:[{type:'image',path:'a.png'}]},{id:'u2',role:'user'},reply('next','Tamam.')],false)],[]);
});
test('result preferences validate, persist and normalise old invalid data',async()=>{
 const base=await mkdtemp(path.join(os.tmpdir(),'atolye-result-settings-')),repo=path.join(base,'repo'),stateDir=path.join(base,'state');
 await mkdir(path.join(repo,'workspace'),{recursive:true});await writeFile(path.join(repo,'workspace/workspace.json'),'{"entities":[]}');
 const options={repo,stateDir,mcpOptions:{home:path.join(base,'home'),env:{}}};
 // The current service calls a missing no-op close on Muslimo; keep this unrelated fixture issue local.
 const start=async()=>{const service=await createService(options);service.muslimo.close??=()=>{};return service};let service=await start();
 const call=async(route,body)=>{const response=await fetch(service.origin+'/api/'+route,{method:body?'POST':'GET',headers:{Authorization:`Bearer ${service.token}`,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});assert.equal(response.status,200);return response.json()};
 try{
  const defaults=(await call('bootstrap')).settings;assert.equal(defaults.chatResultTheme,'liste');assert.equal(defaults.chatResultDensity,'comfortable');
  for(const theme of ['liste','kartlar','oncelik','cizgi','sade'])assert.equal((await call('settings',{chatResultTheme:theme})).chatResultTheme,theme);
  let saved=await call('settings',{chatResultTheme:'oncelik',chatResultDensity:'compact'});assert.equal(saved.chatResultDensity,'compact');
  saved=await call('settings',{chatResultTheme:'<script>',chatResultDensity:true});assert.equal(saved.chatResultTheme,'oncelik');assert.equal(saved.chatResultDensity,'compact');
  const disk=JSON.parse(await readFile(path.join(stateDir,'settings.json'),'utf8'));assert.equal(disk.chatResultTheme,'oncelik');
  await service.close();service=await start();assert.equal((await call('bootstrap')).settings.chatResultTheme,'oncelik');
  await service.close();await writeFile(path.join(stateDir,'settings.json'),JSON.stringify({...disk,chatResultTheme:'retired',chatResultDensity:42}));service=await start();
  const normalised=(await call('bootstrap')).settings;assert.equal(normalised.chatResultTheme,'liste');assert.equal(normalised.chatResultDensity,'comfortable');
 }finally{await service.close()}
});
