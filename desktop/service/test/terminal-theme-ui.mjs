// Approved Terminal GUI theme: isolated service and fake agents, no user sessions.
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createService } from '../server.mjs';
import { Plans } from '../plans.mjs';

const here=path.dirname(fileURLToPath(import.meta.url)),root=path.resolve(here,'../../..');
await mkdir(path.join(root,'.cache'),{recursive:true});
const base=await mkdtemp(path.join(root,'.cache/terminal-theme-')),repo=path.join(base,'repo'),game=path.join(repo,'oyun'),folder=path.join(repo,'workspace/projeler/oyun'),stateDir=path.join(base,'state');
await mkdir(path.join(folder,'avatarlar'),{recursive:true});await mkdir(game,{recursive:true});
await writeFile(path.join(folder,'rapor.md'),'# Terminal tema raporu\n\nBağlantı doğru sekmeye açıldı.');
await writeFile(path.join(folder,'avatarlar/index.html'),'<!doctype html><meta charset="utf-8"><h1>Güncel avatarlar</h1>');
await writeFile(path.join(folder,'varliklar.json'),JSON.stringify({pages:[{id:'avatarlar',title:'Avatarlar',category:'avatars',page:'avatarlar/index.html'}]}));
await writeFile(path.join(repo,'workspace/workspace.json'),JSON.stringify({entities:[{id:'proje-oyun',title:'Oyun',folder:'projeler/oyun',status:'active',type:'standalone',steps:[{name:'Son rapor',path:'rapor.md'}],project:{path:game,kind:'unity'}}]}));
// Generate an image fixture without reading the user’s workspace.
const image=path.join(game,'avatar.png');
await writeFile(image,Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=','base64'));
const plans=new Plans({repo}),doc=await plans.create({title:'Oyun'}),section=doc.plan.sections.find(item=>item.kind==='cards');section.cards.push({id:'avatar',title:'Avatar'});await plans.save(doc.id,{plan:doc.plan,rev:doc.rev});
const planRoute=`#/plan-agi/${doc.id}/${section.id}/avatar`;
const markdown=`## ✅ Yapılanlar\n\nAvatar önizlemesi hazır. Görseli büyütebilir ve bağlantılardan ilgili ekrana gidebilirsin.\n\n![Avatar önizlemesi](avatar.png)\n\n[Plan kartını aç](atolye://plan-agi/${doc.id}/${section.id}/avatar) · [Avatarları aç](atolye://proje-oyun/varliklar?sayfa=avatarlar) · [Raporu aç](atolye://proje-oyun/0)\n\n> Görseller, bağlantılar ve dosyalar aynı sohbetin içinde.\n\n\`avatar.png\``;
const options={repo,stateDir,uiDir:path.join(root,'dist'),mcpOptions:{home:path.join(base,'home'),env:{}},guiBinary:()=>({file:process.execPath,args:[path.join(here,'fake-claude.mjs')]}),codexGuiBinary:()=>({file:process.execPath,args:[path.join(here,'fake-codex.mjs')]})};
let service=await createService(options),browser;const errors=[],checks=[];
const call=async(route,body)=>{const r=await fetch(service.origin+'/api/'+route,{method:body?'POST':'GET',headers:{Authorization:`Bearer ${service.token}`,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});assert.equal(r.status,200);return r.json();};
try{
 await call('settings',{theme:'grafit',claudeChatTheme:true,codexChatTheme:true});
 const claude=await service.sessions.create({agent:'claude',view:'gui',name:'Avatar önizlemesi',cwd:game});
 const codex=await service.sessions.create({agent:'codex',view:'gui',name:'Kod kontrolü',cwd:game});
 browser=await chromium.launch({headless:true,channel:'msedge'});const context=await browser.newContext({viewport:{width:1440,height:1000}}),page=await context.newPage();page.setDefaultTimeout(15000);page.on('pageerror',error=>errors.push(error.message));
 await page.goto(service.urls.workspace+'#/sohbetler');
 const settings=page.getByRole('dialog',{name:'Ayarlar'}),openSettings=async()=>{await page.locator('.ws-foot').getByRole('button',{name:'Ayarlar',exact:true}).click();await settings.waitFor();},closeSettings=async()=>{await page.keyboard.press('Escape');await settings.waitFor({state:'detached'});};
 const choose=async name=>{await page.locator('.side-chat-open').filter({hasText:name}).click();};
 const group=page.getByRole('radiogroup',{name:'Görünüm',exact:true}),led=page.getByRole('radiogroup',{name:'Renk',exact:true});
 const pick=async(name,hex)=>{const response=page.waitForResponse(r=>r.url().endsWith('/api/settings')&&r.request().method()==='POST'&&r.request().postDataJSON()?.accentColor===hex);await led.getByRole('radio',{name,exact:true}).click();const saved=await(await response).json();assert.equal(saved.accentColor,hex);await page.waitForFunction(hex=>document.documentElement.dataset.accentColor===hex,hex);assert.equal(await led.getByRole('radio',{name,exact:true}).getAttribute('aria-checked'),'true');};
 await openSettings();await group.getByRole('radio',{name:/^Terminal/}).click();await page.waitForFunction(()=>document.documentElement.dataset.palette==='terminal');
 for(const [name,hex] of [['Yeşil','#46ff98'],['Turuncu','#ff9a3d'],['Kırmızı','#ff5b6e'],['Turkuaz','#31efd7'],['Mavi','#6daeff'],['Mor','#cf8bff']])await pick(name,hex);
 assert.equal(await page.locator('.palette-editor').count(),0,'normalized LED palette keeps fixed terminal surfaces');
 checks.push('Altı LED rengi arayüzden seçilip sunucu yanıtında ve etkin temada doğrulandı.');
 await led.getByRole('radio',{checked:true}).focus();await page.keyboard.press('Home');await page.waitForFunction(()=>document.documentElement.dataset.accentColor==='#46ff98');await pick('Turuncu','#ff9a3d');await led.scrollIntoViewIfNeeded();
 await group.getByRole('radio',{name:/^Oyuncu/}).click();await page.waitForFunction(()=>document.documentElement.dataset.appearance==='gamer');await group.getByRole('radio',{name:/^Terminal/}).click();await page.waitForFunction(()=>document.documentElement.dataset.palette==='terminal');assert.equal(await led.getByRole('radio',{name:'Turuncu',exact:true}).getAttribute('aria-checked'),'true');
 await page.getByRole('radiogroup',{name:'Sohbet yazıları',exact:true}).getByRole('radio',{name:/^Akış/}).click();await page.waitForFunction(()=>!document.documentElement.hasAttribute('data-chat-card'));await closeSettings();await choose(claude.name);const input=page.locator('.chat-pane.primary .ac-input-row textarea');await input.fill('echo:'+markdown);await input.press('Enter');const reply=page.locator('.chat-pane.primary .agent-row.assistant .agent-markdown').filter({hasText:'Avatar önizlemesi hazır.'});await reply.waitFor();await reply.getByRole('img',{name:'Avatar önizlemesi',exact:true}).evaluate(img=>img.decode());
 assert.match(await input.evaluate(el=>getComputedStyle(el).fontFamily),/Consolas/);assert.equal(await page.locator('.agent-row.assistant').first().evaluate(el=>getComputedStyle(el).borderRadius),'0px');
 for(const [name,hex] of [['Turuncu','#ff9a3d'],['Yeşil','#46ff98'],['Kırmızı','#ff5b6e'],['Turkuaz','#31efd7']]){await openSettings();await pick(name,hex);await closeSettings();}
 await reply.getByRole('button',{name:'Görseli aç: Avatar önizlemesi',exact:true}).click();await page.getByRole('dialog').waitFor();await page.getByRole('dialog').getByRole('button',{name:'Kapat',exact:true}).click();checks.push('Gerçek sohbet bileşeninde avatar yüklendi ve büyütülüp kapatıldı.');
 await reply.getByRole('link',{name:'Plan kartını aç',exact:true}).click();await page.waitForURL(url=>url.hash===planRoute);assert.equal(await page.locator('.pl-card-name').inputValue(),'Avatar');
 const chat=async()=>{await page.goto(service.urls.workspace+'#/sohbetler');await choose(claude.name);await reply.waitFor();};
 await chat();await reply.getByRole('link',{name:'Avatarları aç',exact:true}).click();await page.frameLocator('.as-embed iframe').getByRole('heading',{name:'Güncel avatarlar'}).waitFor();
 await chat();await reply.getByRole('link',{name:'Raporu aç',exact:true}).click();await page.waitForURL(url=>url.hash==='#/proje-oyun/0');await page.getByRole('heading',{name:'Terminal tema raporu',exact:true}).waitFor();checks.push('Sohbetten gerçek Plan kartı, varlık sayfası ve rapor sekmesi açıldı.');
 await chat();await choose(codex.name);await input.fill('Testleri kontrol et');await input.press('Enter');await page.locator('.agent-permission-actions .allow').click();await page.getByText('Testler geçti.',{exact:true}).waitFor();assert.equal(await page.locator('.chat-pane.primary').getAttribute('data-chat-signature'),'codex');checks.push('Codex sohbetinde izin düğmesi ve yanıt akışı çalıştı; ajan imzaları korundu.');
 await choose(claude.name);await page.reload();await reply.waitFor();assert.equal(await page.locator('html').getAttribute('data-accent-color'),'#31efd7');await openSettings();assert.equal(await led.getByRole('radio',{name:'Turkuaz',exact:true}).getAttribute('aria-checked'),'true');
 for(const width of [760,390]){await page.setViewportSize({width,height:850});await led.scrollIntoViewIfNeeded();assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);}
 await closeSettings();await page.setViewportSize({width:620,height:850});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);checks.push('Yenileme sonrası LED seçimi korundu; 760 ve 390 piksel ayarlar, 620 piksel sohbet taşmadı.');
 const disk=JSON.parse(await readFile(path.join(stateDir,'settings.json'),'utf8'));assert.equal(disk.accentColor,'#31efd7');await browser.close();browser=null;await service.close();service=await createService({...options,restoreSessions:false});assert.equal((await call('bootstrap')).settings.accentColor,'#31efd7');checks.push('Renk, diskte normalleştirilmiş paletten ve ayrı deneme servisinin yeniden açılmasından sonra korundu.');
 assert.deepEqual(errors,[]);await writeFile(path.join(base,'kontrol.json'),JSON.stringify({checks,errors},null,2));console.log(JSON.stringify({base,checks,errors},null,2));
}finally{await browser?.close();await service.close();}
