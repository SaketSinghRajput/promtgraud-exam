/* Alpha test of exam mode against local fake chat pages: node tests/exam.cjs */
const launch=require('./browser.cjs'); const http=require('node:http'); const assert=require('node:assert/strict');
// Three common chat designs: a form, a contenteditable with a click handler, and send-on-mousedown.
const fixture=`<!doctype html><meta charset=utf-8><title>Fake chat</title>
<form id="f"><textarea id="t" placeholder="Ask AI anything"></textarea><button id="s" type="submit" data-testid="send-button">Send message</button></form>
<div id="c"><div id="e" contenteditable="true" role="textbox" aria-label="Message AI assistant"></div><button id="b" type="button" aria-label="Send message">&gt;</button></div>
<div id="m"><textarea id="mt" placeholder="Ask AI anything"></textarea><button id="mb" type="button" class="share-enabled stop-icon">Send</button></div>
<input type="file" id="file">
<script>
window.sent=[];
function send(el){const v=(el.value??el.innerText).trim();if(!v)return;sent.push(v.length);fetch('/chat',{method:'POST',body:'x'}).catch(()=>{});el.value!==undefined?el.value='':el.textContent='';}
f.addEventListener('submit',ev=>{ev.preventDefault();send(t)});
t.addEventListener('keydown',ev=>{if(ev.key==='Enter'&&!ev.shiftKey){ev.preventDefault();f.requestSubmit()}});
e.addEventListener('keydown',ev=>{if(ev.key==='Enter'&&!ev.shiftKey){ev.preventDefault();b.click()}});
b.addEventListener('click',()=>send(e));
mb.addEventListener('mousedown',()=>send(mt));
</script>`;
const PIN='examiner-42';
(async()=>{
 let posts=0, browser, passed=0, failed=0;
 const server=http.createServer((req,res)=>{if(req.method==='POST'){posts++;res.end('ok')}else{res.setHeader('Content-Type','text/html');res.end(fixture)}});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const base=`http://localhost:${server.address().port}`;
 const check=async(name,fn)=>{try{await fn();passed++;console.log('PASS '+name)}catch(err){failed++;console.log('FAIL '+name+' :: '+err.message.split('\n').slice(0,4).join(' | '))}};
 try{
  browser=await launch();const {context,popup}=browser;
  const send=msg=>popup.evaluate(m=>chrome.runtime.sendMessage(m),msg);
  const policy=()=>send({type:'get-policy'});
  const used=async()=>(await policy()).examState.used;
  const start=async exam=>{if((await policy()).settings.mode==='exam')assert.equal((await send({type:'end-exam',pin:PIN})).ok,true);const r=await send({type:'start-exam',pin:PIN,exam});assert.equal(r.ok,true,r.error);
   // Starting and ending an exam reloads every web tab; let that finish before driving the page.
   await new Promise(done=>setTimeout(done,1000));for(const p of context.pages())if(p.url().startsWith(base))await p.waitForLoadState('load');};
  await popup.locator('#domainInput').fill('localhost');await popup.locator('#addBtn').click();await popup.waitForFunction(()=>document.querySelector('#domainList').textContent.includes('localhost'));
  const page=await context.newPage();await page.goto(base);
  const count=()=>page.evaluate(()=>sent.length);
  const fresh=async()=>{await page.reload();await page.waitForTimeout(300);};
  const settle=()=>page.waitForTimeout(400);

  await check('examiner starts an exam from the popup',async()=>{
   await popup.locator('#cooldownSeconds').fill('0');await popup.locator('#maxChars').fill('100');await popup.locator('#maxPaste').fill('20');
   await popup.locator('#pin').fill(PIN);await popup.locator('#examBtn').click();
   await popup.waitForFunction(()=>document.querySelector('#status').textContent==='Exam mode');
   assert.equal(await popup.locator('#enabled').isDisabled(),true);
   if(process.env.PROMPTGUARD_SCREENSHOT)await popup.screenshot({path:process.env.PROMPTGUARD_SCREENSHOT,fullPage:true});
  });
  await fresh();
  const paths=[['Enter in a form',async()=>{await page.fill('#t','q one');await page.press('#t','Enter')}],
   ['click on a form send button',async()=>{await page.fill('#t','q two');await page.click('#s')}],
   ['Enter in a contenteditable',async()=>{await page.fill('#e','q three');await page.press('#e','Enter')}],
   ['click beside a contenteditable',async()=>{await page.fill('#e','q four');await page.click('#b')}],
   ['send-on-mousedown button',async()=>{await page.fill('#mt','q five');await page.click('#mb')}],
   ['Space on a focused send button',async()=>{await page.fill('#t','q six');await page.press('#s','Space')}],
   ['Enter on a focused send button',async()=>{await page.fill('#t','q seven');await page.press('#s','Enter')}]];
  for(const [name,act] of paths) await check(`allowed prompt counted exactly once: ${name}`,async()=>{
   const a=await count(),u=await used();await act();await settle();assert.equal(await count()-a,1,'sends');assert.equal(await used()-u,1,'counted');});

  await check('over-long prompt is blocked, not counted, text kept',async()=>{
   const a=await count(),u=await used();await page.evaluate(()=>{t.value='x'.repeat(101)});await page.press('#t','Enter');await page.click('#s');await settle();
   assert.equal(await count(),a);assert.equal(await used(),u);assert.equal((await page.inputValue('#t')).length,101);});
  await check('typing cannot grow the chat box past the limit',async()=>{
   await page.fill('#t','');await page.focus('#t');await page.keyboard.type('w'.repeat(105));assert.equal((await page.inputValue('#t')).length,100);await page.fill('#t','');});
  await check('unrecognised send control is still charged',async()=>{
   const u=await used();await page.evaluate(()=>{const d=document.createElement('div');d.id='odd';d.textContent='->';d.onclick=()=>send(t);document.body.append(d)});
   await page.fill('#t','sneaky');await page.click('#odd');await page.waitForTimeout(800);assert.equal(await used()-u,1);});
  await check('deleting a draft costs nothing',async()=>{
   const u=await used();await page.fill('#t','draft');await page.fill('#t','');await page.waitForTimeout(800);assert.equal(await used(),u);});
  await check('Enter that only adds a new line is refunded',async()=>{
   const u=await used();await page.evaluate(()=>{const n=document.createElement('textarea');n.id='nl';n.placeholder='Ask AI anything';document.body.append(n)});
   await page.fill('#nl','line');await page.press('#nl','Enter');await settle();assert.ok((await page.inputValue('#nl')).includes('\n'));assert.equal(await used(),u);await page.fill('#nl','');});
  await check('pressing Send and dragging away is refunded',async()=>{
   const u=await used();await page.fill('#t','drag');await page.hover('#s');await page.mouse.down();await page.mouse.move(700,500);await page.mouse.up();await settle();assert.equal(await used(),u);await page.fill('#t','');});
  await check('script-opened detached file picker is blocked',async()=>{
   let opened=false;const on=()=>{opened=true};page.on('filechooser',on);
   await page.evaluate(()=>{const i=document.createElement('input');i.type='file';i.click()});await page.waitForTimeout(500);page.off('filechooser',on);assert.equal(opened,false);});
  await check('prompt in the address bar is blocked',async()=>{
   const other=await context.newPage();await assert.rejects(other.goto(base+'/?q=answer+this'),/ERR_BLOCKED/);await other.close();});
  await check('repeated small pastes are limited per prompt',async()=>{
   await page.fill('#t','a');const results=await page.evaluate(()=>[0,1,2].map(()=>{const d=new DataTransfer();d.setData('text/plain','z'.repeat(15));return t.dispatchEvent(new ClipboardEvent('paste',{clipboardData:d,bubbles:true,cancelable:true}))}));
   assert.deepEqual(results,[true,false,false]);await page.fill('#t','');});
  await check('prompt of exactly the limit is allowed',async()=>{const a=await count();await page.fill('#t','x'.repeat(100));await page.press('#t','Enter');await settle();assert.equal(await count()-a,1);});
  await check('prompt limit is enforced, across a reload',async()=>{
   await start({maxPrompts:2,cooldownSeconds:0});await fresh();
   for(let i=0;i<2;i++){await page.fill('#t','hi '+i);await page.press('#t','Enter');await settle();}
   await fresh();await page.fill('#t','third');await page.press('#t','Enter');await page.click('#s');await settle();assert.equal(await count(),0);assert.equal(await used(),2);});
  await check('limit is shared across tabs',async()=>{
   const other=await context.newPage();await other.goto(base);await other.waitForTimeout(300);await other.fill('#t','again');await other.press('#t','Enter');await other.waitForTimeout(300);
   assert.equal(await other.evaluate(()=>sent.length),0);await other.close();});
  await check('total character budget is enforced',async()=>{
   await start({maxPrompts:10,totalChars:100,cooldownSeconds:0});await fresh();
   for(let i=0;i<2;i++){await page.fill('#t','y'.repeat(60));await page.press('#t','Enter');await settle();}assert.equal(await count(),1);});
  await check('cooldown blocks a second prompt, then allows it',async()=>{
   await start({cooldownSeconds:3});await fresh();await page.fill('#t','a');await page.press('#t','Enter');await settle();
   await page.fill('#t','b');await page.press('#t','Enter');await settle();assert.equal(await count(),1);
   await page.waitForTimeout(3000);await page.press('#t','Enter');await settle();assert.equal(await count(),2);});
  await check('large paste is blocked, small paste works',async()=>{
   await start({maxPaste:20,cooldownSeconds:0});await fresh();
   const paste=(size)=>page.evaluate(n=>{const d=new DataTransfer();d.setData('text/plain','z'.repeat(n));return document.querySelector('#t').dispatchEvent(new ClipboardEvent('paste',{clipboardData:d,bubbles:true,cancelable:true}))},size);
   assert.equal(await paste(21),false,'large paste not cancelled');assert.equal(await paste(20),true,'small paste cancelled');});
  await check('file upload is blocked on an AI site',async()=>{
   await page.setInputFiles('#file',{name:'paper.txt',mimeType:'text/plain',buffer:Buffer.from('q')});
   assert.equal(await page.evaluate(()=>file.files.length),0);});
  await check('settings switched off beforehand do not carry into an exam',async()=>{
   await send({type:'end-exam',pin:PIN});const s=(await policy()).settings;assert.equal((await send({type:'set-policy',settings:{...s,strict:false,detectUnknown:false}})).ok,true);
   await start({cooldownSeconds:0});const now=(await policy()).settings;assert.equal(now.strict,true);assert.equal(now.detectUnknown,true);
   // Ending restores what was set before; switch blocking back on for the checks below.
   await send({type:'end-exam',pin:PIN});const after=(await policy()).settings;assert.equal(after.strict,false);
   await send({type:'set-policy',settings:{...after,strict:true,detectUnknown:true}});await start({cooldownSeconds:0});});
  await check('settings are locked and a wrong PIN cannot end the exam',async()=>{
   assert.equal((await send({type:'set-policy',settings:{enabled:false}})).ok,false);
   assert.equal((await send({type:'end-exam',pin:'wrong-pin'})).ok,false);assert.equal((await policy()).settings.mode,'exam');});
  await check('network lock engages about 30 s after the last allowed prompt',async()=>{
   await start({maxPrompts:1,cooldownSeconds:0});await fresh();const p=posts;await page.fill('#t','last');await page.press('#t','Enter');await page.waitForTimeout(1000);
   assert.equal(posts-p,1,'last prompt must reach the server');
   await page.waitForTimeout(34000);const r=await page.evaluate(()=>fetch('/chat',{method:'POST',body:'x'}).then(()=>'sent',()=>'blocked'));assert.equal(r,'blocked');});
  await check('correct PIN ends the exam, keeps the record, restores blocking',async()=>{
   const r=await send({type:'end-exam',pin:PIN});assert.equal(r.ok,true,r.error);assert.equal(r.settings.mode,'block');assert.equal(r.examState.used,1);assert.equal(r.networkActive,true);});
 }finally{if(browser)await browser.close();server.close();}
 console.log(`${passed} passed, ${failed} failed`);if(failed)process.exitCode=1;
})().catch(e=>{console.error(e);process.exitCode=1});
