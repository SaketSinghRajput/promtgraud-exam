// Regression tests for ways a student tried to get around the exam limits.
const assert=require('node:assert/strict');
const {chromium}=require('playwright'),createServer=require('../server/server.js');
const http=require('node:http'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{execFileSync}=require('node:child_process');
const P=path.join(__dirname,'..')+path.sep;
const chat=`<!doctype html><meta charset=utf-8><title>chat</title><form id="f"><textarea id="t" placeholder="Ask AI anything"></textarea><button id="s" type="submit">Send message</button></form>
<script>window.sent=[];window.up=[];f.addEventListener('submit',e=>{e.preventDefault();if(t.value.trim()){sent.push(t.value);t.value=''}});t.addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();f.requestSubmit()}});
const q=new URLSearchParams(location.search).get('q');if(q)sent.push('URL:'+q);</script>`;
const swjs=`self.addEventListener('install',e=>{self.skipWaiting();e.waitUntil(caches.open('a').then(c=>c.add('/')))});self.addEventListener('activate',e=>e.waitUntil(clients.claim()));self.addEventListener('fetch',e=>{if(e.request.mode==='navigate')e.respondWith(caches.match('/'))});`;
const account=(studentId,name)=>({name,college:'City College',email:name.toLowerCase()+'@college.edu',studentId,password:'battery staple '+name,consent:true});
const paper='<title>exam</title><h2>Question 1 of 1</h2><textarea id=a></textarea><p><button type=button>Submit test</button></p>';
const listen=(s,p=0)=>new Promise(r=>s.listen(p,'127.0.0.1',()=>r(s.address().port)));
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function run(fn,{exam={},limits={},start=true,join=true}={}){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'promptguard-attacks-'));
  const server=createServer({dataDir:path.join(dir,'data'),password:'correct-horse-1',log:()=>{}});
  const port=await listen(server),base=`http://127.0.0.1:${port}`;
  const web=http.createServer((q,r)=>{
    const u=new URL(q.url,'http://x');
    if(u.pathname==='/sw.js'){r.setHeader('Content-Type','text/javascript');return r.end(swjs);}
    if(u.pathname==='/up'){let b='';q.on('data',c=>b+=c);q.on('end',()=>r.end('ok'));return;}
    r.setHeader('Content-Type','text/html');
    const h=q.headers.host;
    if(h.startsWith('exam.'))return /^\/test\/attempt\/\d+$/.test(u.pathname)?r.end(paper):r.end('<title>exam</title><h1>My tests</h1><a href="/test/attempt/1">Start test</a>');
    if(h.startsWith('plain.')){const s=u.searchParams.get('src');return r.end('<title>plain</title><p>hello</p>'+(s?`<iframe id=i width=600 height=400 src="${s}"></iframe>`:''));}
    r.end(chat+(u.searchParams.has('bu')?'<script>addEventListener("beforeunload",e=>{e.preventDefault();e.returnValue="x"})</script>':''));
  });
  const wp=await listen(web);const U=(h,p='/')=>`http://${h}.localhost:${wp}${p}`;
  execFileSync(process.execPath,[P+'server/pack.js',base,path.join(dir,'ext')]);
  let cookie='';const api=async(p,b)=>{const r=await fetch(base+'/api/'+p,{method:b?'POST':'GET',headers:{'Content-Type':'application/json',cookie},body:b&&JSON.stringify(b)});if(r.headers.get('set-cookie'))cookie=r.headers.get('set-cookie').split(';')[0];const j=await r.json();if(!r.ok)throw Error(p+': '+j.error);return j;};
  await api('admin/login',{password:'correct-horse-1'});
  await api('admin/exam',{title:'T',platforms:['exam.localhost'],collegeDomains:['college.edu'],customDomains:['ai.localhost','bad.localhost'],bots:['ai.localhost'],limits:{maxPrompts:3,maxChars:100,totalChars:3000,cooldownSeconds:0,maxPaste:50,...limits},...exam});
  const st=await api('admin/state');
  const ctx=await chromium.launchPersistentContext(path.join(dir,'prof'),{channel:'chrome',headless:true,ignoreDefaultArgs:['--disable-extensions','--disable-back-forward-cache'],args:['--enable-unsafe-extension-debugging']});
  try{
    const cdp=await ctx.browser().newBrowserCDPSession();const {id}=await cdp.send('Extensions.loadUnpacked',{path:path.join(dir,'ext')});
    const popup=await ctx.newPage();await popup.goto(`chrome-extension://${id}/panel.html`);
    const send=m=>popup.evaluate(x=>chrome.runtime.sendMessage(x),m);
    const sync=async()=>{await sleep(5100);await send({type:'tick'});await sleep(400);};
    const pol=async()=>{const r=await send({type:'get-policy'});return{mode:r.settings.mode,used:r.examState.used,rules:await popup.evaluate(async()=>(await chrome.declarativeNetRequest.getDynamicRules()).map(r=>r.id))};};
    const row=async()=>{const s=(await api('admin/state')).students[0];return s&&{state:s.state,used:s.used,flags:s.flags.map(f=>f.message)};};
    await sync();
    if(join){const r=await send({type:'register',...account('S1','A'),joinCode:st.joinCode});if(!r.ok)throw Error(r.error);}
    const T={ctx,popup,send,sync,pol,row,api,U,sleep,id,base,code:st.joinCode,wp,unlock:async()=>{await sync();await api('admin/screen',{studentId:'S1',screen:'unlocked'});await sync();},
      latch:async()=>{const e=await ctx.newPage();await e.goto(U('exam','/test/attempt/1'));await sleep(1500);return e;}};
    if(start){T.exam=await T.latch();assert.equal((await pol()).mode,'exam','the question must start the test');}
    await fn(T);
  }finally{await ctx.close();server.close();server.closeAllConnections();web.close();web.closeAllConnections();await sleep(500);fs.rmSync(dir,{recursive:true,force:true,maxRetries:5,retryDelay:300});}
};

const one=async(p,s)=>{await p.fill('#t',s);await p.press('#t','Enter');};
const blocked=(p,u)=>assert.rejects(p.goto(u,{timeout:8000}),/ERR_BLOCKED_BY_CLIENT/);
// During a test an allowed chatbot works only in the panel on the test page.
const panelChat=async x=>{
  const find=async f=>{for(let i=0;i<100;i++){const found=x.exam.frames().find(f);if(found)return found;await x.sleep(100);}throw Error('frame not found');};
  await x.exam.bringToFront();const panel=await find(f=>f.url().startsWith(`chrome-extension://${x.id}/panel.html`));
  await panel.waitForSelector('#botList button',{state:'attached'});await panel.evaluate(()=>document.querySelector('#botList button').click());
  await panel.waitForSelector('#chatFrames iframe',{state:'attached'});await panel.evaluate(u=>{document.querySelector('#chatFrames iframe').src=u},x.U('ai'));
  const chat=await find(f=>f.url()===x.U('ai'));await chat.waitForSelector('#t',{state:'attached'});await x.sleep(500);return chat;};
const T=[];const t=(n,o,f)=>T.push([n,o,f]);
t('Shift+Enter after sending does not refund the prompt',{},async x=>{await x.unlock();const p=await panelChat(x),box=p.locator('#t');
  for(let i=0;i<6;i++){await box.press('Control+A');await box.pressSequentially('question '+i);await box.press('Enter',{delay:50});await x.sleep(70);await box.press('Shift+Enter');await x.sleep(400);}
  assert.equal((await p.evaluate(()=>sent.length)),3);assert.equal((await x.pol()).used,3);});
t('other spellings of addresses are still limited or blocked',{},async x=>{await x.unlock();const p=await x.ctx.newPage();await blocked(p,`http://bad.localhost.:${x.wp}/`);await blocked(p,x.U('ai','/?%71=hello'));});
t('a test inside another page still starts the limits',{start:false},async x=>{const p=await x.ctx.newPage();
  await p.goto(x.U('plain','/?src='+encodeURIComponent(x.U('exam','/test/attempt/1'))));await x.sleep(2000);assert.equal((await x.pol()).mode,'exam');});
t('pages opened before the test: barred chatbot takes no input, file picker is blocked',{start:false},async x=>{
  const bad=await x.ctx.newPage();await bad.goto(x.U('plain','/?src='+encodeURIComponent(x.U('bad'))));
  const ai=await x.ctx.newPage();await ai.goto(x.U('plain','/?src='+encodeURIComponent(x.U('ai'))));
  assert.equal((await x.pol()).mode,'block');await x.latch();await x.sleep(1000);
  await bad.bringToFront();const f=bad.frames()[1];await f.press('#t','Enter');await f.locator('promptguard-cover').waitFor({timeout:5000});assert.equal(await f.evaluate(()=>sent.length),0);
  await ai.bringToFront();const g=ai.frames()[1];const picker=ai.waitForEvent('filechooser',{timeout:3000}).then(()=>true,()=>false);
  await g.locator('promptguard-cover').waitFor({timeout:5000});await g.locator('promptguard-cover').click();await g.evaluate(()=>{const i=document.createElement('input');i.type='file';i.click();});assert.equal(await picker,false);});
t('a new attempt lifts the network lock of the last one and starts fresh',{},async x=>{await x.unlock();const p=await x.ctx.newPage();await p.goto(x.U('ai'));const chat=await panelChat(x);for(let i=0;i<3;i++){await one(chat,'q'+i);await x.sleep(300);}
  await x.sleep(35000);assert.ok((await x.pol()).rules.includes(1));
  await x.exam.bringToFront();await x.exam.evaluate(()=>{location.href='/test/attempt/2';});await x.sleep(2000);await x.sync();
  const now=await x.pol();assert.equal(now.mode,'exam');assert.equal(now.used,0);assert.deepEqual(now.rules,[3,4]);assert.equal(await p.evaluate(()=>fetch('/up',{method:'POST',body:'x'}).then(r=>r.text(),String)),'ok');});
t('closing the test tab or opening another address does not end the test',{},async x=>{await x.exam.close();await x.sleep(3000);
  const again=x.ctx.pages().find(p=>p.url().endsWith('/test/attempt/1'));assert.ok(again,'the test tab is opened again');
  await again.goto(x.U('exam','/'));await x.sleep(10000);await x.sync();assert.equal((await x.pol()).mode,'exam');assert.equal((await x.row()).state,'in test');});
t('a tab opened during a test is closed',{},async x=>{const p=await x.ctx.newPage();await x.sleep(3000);assert.equal(p.isClosed(),true);await x.sync();assert.ok((await x.row()).flags.some(m=>/Tried to leave the test tab/.test(m)));});
t('a second person cannot take over a student ID',{},async x=>{const r=await x.send({type:'register',...account('S1','B'),joinCode:x.code});assert.equal(r.ok,false);assert.match(r.error,/already registered/);});
(async()=>{let failed=0;for(const [name,options,fn] of T){try{await run(fn,options);console.log('PASS '+name);}catch(e){failed++;console.log('FAIL '+name+': '+e.message.split('\n')[0]);}}
  console.log(`\n${T.length-failed} passed, ${failed} failed`);process.exitCode=failed?1:0;})();
