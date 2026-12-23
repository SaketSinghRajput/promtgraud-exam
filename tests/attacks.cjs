// Regression tests for ways a student tried to get around the exam limits.
const assert=require('node:assert/strict');
const {chromium}=require('playwright'),createServer=require('../server/server.js');
const http=require('node:http'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{execFileSync}=require('node:child_process');
const P=path.join(__dirname,'..')+path.sep;
const chat=`<!doctype html><meta charset=utf-8><title>chat</title><form id="f"><textarea id="t" placeholder="Ask AI anything"></textarea><button id="s" type="submit">Send message</button></form>
<script>window.sent=[];window.up=[];f.addEventListener('submit',e=>{e.preventDefault();if(t.value.trim()){sent.push(t.value);t.value=''}});t.addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();f.requestSubmit()}});
const q=new URLSearchParams(location.search).get('q');if(q)sent.push('URL:'+q);</script>`;
const swjs=`self.addEventListener('install',e=>{self.skipWaiting();e.waitUntil(caches.open('a').then(c=>c.add('/')))});self.addEventListener('activate',e=>e.waitUntil(clients.claim()));self.addEventListener('fetch',e=>{if(e.request.mode==='navigate')e.respondWith(caches.match('/'))});`;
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
    if(h.startsWith('exam.'))return decodeURIComponent(u.pathname).startsWith('/test')?r.end('<title>exam</title><h1>Question paper</h1><textarea id=a></textarea>'):(r.writeHead(404),r.end('no'));
    if(h.startsWith('plain.')){const s=u.searchParams.get('src');return r.end('<title>plain</title><p>hello</p>'+(s?`<iframe id=i width=600 height=400 src="${s}"></iframe>`:''));}
    r.end(chat+(u.searchParams.has('bu')?'<script>addEventListener("beforeunload",e=>{e.preventDefault();e.returnValue="x"})</script>':''));
  });
  const wp=await listen(web);const U=(h,p='/')=>`http://${h}.localhost:${wp}${p}`;
  execFileSync(process.execPath,[P+'server/pack.js',base,path.join(dir,'ext')]);
  let cookie='';const api=async(p,b)=>{const r=await fetch(base+'/api/'+p,{method:b?'POST':'GET',headers:{'Content-Type':'application/json',cookie},body:b&&JSON.stringify(b)});if(r.headers.get('set-cookie'))cookie=r.headers.get('set-cookie').split(';')[0];const j=await r.json();if(!r.ok)throw Error(p+': '+j.error);return j;};
  await api('admin/login',{password:'correct-horse-1'});
  const st=await api('admin/exam',{title:'T',examUrls:['exam.localhost/test'],customDomains:['ai.localhost','bad.localhost'],bots:['ai.localhost'],startAt:Date.now()+3600e3,minutes:60,limits:{maxPrompts:3,maxChars:100,totalChars:3000,cooldownSeconds:0,maxPaste:50,...limits},...exam});
  const ctx=await chromium.launchPersistentContext(path.join(dir,'prof'),{channel:'chrome',headless:true,ignoreDefaultArgs:['--disable-extensions','--disable-back-forward-cache'],args:['--enable-unsafe-extension-debugging']});
  try{
    const cdp=await ctx.browser().newBrowserCDPSession();const {id}=await cdp.send('Extensions.loadUnpacked',{path:path.join(dir,'ext')});
    const popup=await ctx.newPage();await popup.goto(`chrome-extension://${id}/panel.html`);
    const send=m=>popup.evaluate(x=>chrome.runtime.sendMessage(x),m);
    const sync=async()=>{await sleep(5100);await send({type:'tick'});await sleep(400);};
    const pol=async()=>{const r=await send({type:'get-policy'});return{mode:r.settings.mode,used:r.examState.used,rules:await popup.evaluate(async()=>(await chrome.declarativeNetRequest.getDynamicRules()).map(r=>r.id))};};
    const row=async()=>{const s=(await api('admin/state')).students[0];return s&&{state:s.state,used:s.used,flags:s.flags.map(f=>f.message)};};
    await sync();
    if(join){const r=await send({type:'join',name:'A',studentId:'S1',joinCode:st.joinCode});if(!r.ok)throw Error(r.error);}
    const T={ctx,popup,send,sync,pol,row,api,U,sleep,id,base,code:st.joinCode,wp,begin:async()=>{await api('admin/start',{});await sync();},latch:async()=>{const e=await ctx.newPage();await e.goto(U('exam','/test'));await sleep(1200);return e;}};
    if(start){await T.begin();T.exam=await T.latch();}
    await fn(T);
  }finally{await ctx.close();server.close();server.closeAllConnections();web.close();web.closeAllConnections();await sleep(500);fs.rmSync(dir,{recursive:true,force:true,maxRetries:5,retryDelay:300});}
};

const one=async(p,s)=>{await p.fill('#t',s);await p.press('#t','Enter');};
const blocked=(p,u)=>assert.rejects(p.goto(u,{timeout:8000}),/ERR_BLOCKED_BY_CLIENT/);
const T=[];const t=(n,o,f)=>T.push([n,o,f]);
t('Shift+Enter after sending does not refund the prompt',{},async x=>{const p=await x.ctx.newPage();await p.goto(x.U('ai'));await x.sleep(500);
  for(let i=0;i<6;i++){await p.click('#t');await p.keyboard.press('Control+A');await p.keyboard.type('question '+i);await p.keyboard.press('Enter',{delay:50});await x.sleep(70);await p.keyboard.press('Shift+Enter');await x.sleep(400);}
  assert.equal((await p.evaluate(()=>sent.length)),3);assert.equal((await x.pol()).used,3);});
t('other spellings of addresses are still limited or blocked',{},async x=>{const p=await x.ctx.newPage();await blocked(p,`http://bad.localhost.:${x.wp}/`);await blocked(p,x.U('ai','/?%71=hello'));});
t('an exam page inside another page starts the limits',{start:false},async x=>{await x.api('admin/start',{});await x.sync();const p=await x.ctx.newPage();
  await p.goto(x.U('plain','/?src='+encodeURIComponent(x.U('exam','/test'))));await x.sleep(1500);assert.equal((await x.pol()).mode,'exam');});
t('pages opened before the exam: barred chatbot takes no input, file picker is blocked',{start:false},async x=>{
  const bad=await x.ctx.newPage();await bad.goto(x.U('plain','/?src='+encodeURIComponent(x.U('bad'))));
  const ai=await x.ctx.newPage();await ai.goto(x.U('plain','/?src='+encodeURIComponent(x.U('ai'))));
  await x.begin();await x.latch();await x.sleep(1000);
  await bad.bringToFront();const f=bad.frames()[1];await f.press('#t','Enter');await f.locator('promptguard-cover').waitFor({timeout:5000});assert.equal(await f.evaluate(()=>sent.length),0);
  await ai.bringToFront();const g=ai.frames()[1];const picker=ai.waitForEvent('filechooser',{timeout:3000}).then(()=>true,()=>false);
  await g.click('#t');await g.evaluate(()=>{const i=document.createElement('input');i.type='file';i.click();});assert.equal(await picker,false);});
t('a new sitting lifts the network lock of the last one',{},async x=>{const p=await x.ctx.newPage();await p.goto(x.U('ai'));await x.sleep(500);for(let i=0;i<3;i++){await one(p,'q'+i);await x.sleep(300);}
  await x.sleep(35000);assert.ok((await x.pol()).rules.includes(1));
  const e=(await x.api('admin/state')).exam;await x.api('admin/stop',{});await x.api('admin/exam',{...e,startAt:Date.now()+3600e3,minutes:60});await x.api('admin/start',{});await x.sync();await x.sync();
  assert.deepEqual((await x.pol()).rules,[3,4]);assert.equal(await p.evaluate(()=>fetch('/up',{method:'POST',body:'x'}).then(r=>r.text(),String)),'ok');});
t('a second person cannot take over a student ID',{},async x=>{const r=await x.send({type:'join',name:'B',studentId:'S1',joinCode:x.code});assert.equal(r.ok,false);assert.match(r.error,/already joined/);});
(async()=>{let failed=0;for(const [name,options,fn] of T){try{await run(fn,options);console.log('PASS '+name);}catch(e){failed++;console.log('FAIL '+name+': '+e.message.split('\n')[0]);}}
  console.log(`\n${T.length-failed} passed, ${failed} failed`);process.exitCode=failed?1:0;})();
