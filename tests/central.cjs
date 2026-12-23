/* End to end: examiner in the admin panel, student with the packed extension. node tests/central.cjs */
const launch=require('./browser.cjs'), createServer=require('../server/server.js');
const http=require('node:http'), assert=require('node:assert/strict'), fs=require('node:fs'), os=require('node:os'), path=require('node:path'), {execFileSync}=require('node:child_process');
const chat=`<!doctype html><meta charset=utf-8><title>Fake chat</title><form id="f"><textarea id="t" placeholder="Ask AI anything"></textarea><button id="s" type="submit" data-testid="send-button">Send message</button></form>
<script>window.sent=[];f.addEventListener('submit',e=>{e.preventDefault();if(t.value.trim()){sent.push(t.value);t.value=''}});t.addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();f.requestSubmit()}})</script>`;
const listen=s=>new Promise(r=>s.listen(0,'127.0.0.1',()=>r(s.address().port)));
(async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'pg-central-'));let passed=0,failed=0,student,server;
  const start=()=>createServer({dataDir:path.join(dir,'data'),password:'correct-horse-1',log:()=>{}});
  server=start();const port=await listen(server);const admin=`http://127.0.0.1:${port}`;
  const chatServer=http.createServer((q,r)=>{r.setHeader('Content-Type','text/html');r.setHeader('X-Frame-Options','DENY');r.setHeader('Content-Security-Policy',"frame-ancestors 'none'");
    if(q.url==='/login')r.setHeader('Set-Cookie','session=student; Path=/; HttpOnly; SameSite=Lax');
    r.end(q.url==='/whoami'?q.headers.cookie||'signed out':chat)});const chatUrl=`http://localhost:${await listen(chatServer)}/`;
  execFileSync(process.execPath,[path.join(__dirname,'..','server','pack.js'),admin,path.join(dir,'ext')]);
  const check=async(name,fn)=>{try{await fn();passed++;console.log('PASS '+name)}catch(e){failed++;console.log('FAIL '+name+' :: '+e.message.split('\n').slice(0,6).join(' | '))}};
  const until=async(fn,what,ms=45000)=>{const end=Date.now()+ms;for(;;){try{if(await fn())return}catch{}if(Date.now()>end)throw Error('timed out: '+what);await new Promise(r=>setTimeout(r,500))}};
  try{
    student=await launch(path.join(dir,'ext'),{student:true});const {context,popup,id}=student;
    const panelOf=page=>page.frames().find(f=>f.url().startsWith(`chrome-extension://${id}/panel.html`));
    const send=m=>popup.evaluate(x=>chrome.runtime.sendMessage(x),m);
    const teacher=await context.browser().newContext();const desk=await teacher.newPage();desk.on('dialog',d=>d.accept());
    const shots=process.env.PROMPTGUARD_SHOTS;const shot=async(p,n)=>shots&&p.screenshot({path:path.join(shots,n+'.png'),fullPage:n==='admin'});
    let code;
    await check('examiner signs in and saves an exam',async()=>{
      await desk.goto(admin);await desk.fill('#password','correct-horse-1');await desk.click('#login button');await desk.waitForSelector('#app:not([hidden])');
      await desk.fill('#examUrls',`127.0.0.1/demo-exam`);await desk.fill('#title','Physics test');
      await desk.fill('#customDomains','localhost');await desk.fill('#cooldownSeconds','0');await desk.fill('#maxPrompts','3');await desk.fill('#maxChars','100');
      const local=new Date(Date.now()+3600000-new Date().getTimezoneOffset()*60000).toISOString().slice(0,16);await desk.fill('#startAt',local);
      await desk.click('#saveExam');await desk.waitForFunction(()=>document.querySelector('#message').textContent==='Exam saved.');
      await desk.check('#bots input[value="localhost"]');for(const d of ['chatgpt.com','claude.ai','gemini.google.com'])await desk.uncheck(`#bots input[value="${d}"]`);await desk.click('#saveExam');await desk.waitForFunction(()=>document.querySelector('#status').textContent==='Scheduled'&&document.querySelector('#bots input[value="localhost"]').checked);
      code=await desk.textContent('#joinCode');
    });
    await check('student popup has no start, stop or settings controls',async()=>{
      await popup.goto(`chrome-extension://${id}/popup.html`);await popup.waitForURL(/panel\.html/);
      assert.equal(await popup.locator('#enabled,#examBtn,#pin,#strict').count(),0);
      for(const type of ['set-policy','start-exam','end-exam']){const r=await send({type,settings:{enabled:false},pin:'123456'});assert.equal(r.ok,false,type);assert.match(r.error,/examiner/);}
    });
    const exam=await context.newPage();
    await check('side panel appears on the exam page and the student joins there',async()=>{
      await exam.goto(admin+'/demo-exam');await until(()=>panelOf(exam),'panel frame');const p=panelOf(exam);
      await p.fill('#name','Asha Rao');await p.fill('#studentId','S-101');await p.fill('#joinCode',code);await p.click('#joinBtn');
      await p.waitForFunction(()=>document.querySelector('#who').textContent.includes('Asha'));await p.waitForFunction(()=>/Starts in/.test(document.querySelector('#status').textContent));
    });
    await check('no chatbot can be opened in the panel before the exam starts, so no prompt goes uncounted',async()=>{
      const p=panelOf(exam);assert.equal(await p.locator('#bots').isHidden(),true,'chat buttons showing');
      const r=await p.evaluate(()=>chrome.runtime.sendMessage({type:'open-bot',domain:'localhost'}));
      assert.equal(r.ok,false);assert.match(r.error,/while the exam is running/);
    });
    await check('the panel never covers the exam page on a wide screen, and starts closed on a small one',async()=>{
      const size=()=>exam.evaluate(()=>({page:document.body.getBoundingClientRect().right,panel:innerWidth-document.querySelector('promptguard-panel').offsetWidth,hit:document.elementFromPoint(innerWidth-600,20)?.tagName}));
      await exam.setViewportSize({width:1280,height:720});await exam.reload();await until(()=>panelOf(exam),'panel frame');await exam.waitForTimeout(500);
      const wide=await size();assert.ok(wide.page<=1280-354,'page under panel: '+JSON.stringify(wide));
      await exam.setViewportSize({width:390,height:700});await exam.reload();await exam.waitForTimeout(800);
      assert.ok(await exam.evaluate(()=>document.querySelector('promptguard-panel').offsetWidth<60),'panel open on a small screen');
      await exam.setViewportSize({width:1280,height:720});await exam.reload();await until(()=>panelOf(exam),'panel frame');await exam.waitForTimeout(500);
    });
    const bot=await context.newPage();await bot.goto(chatUrl);
    await check('nothing is limited before the exam starts',async()=>{
      for(let i=0;i<4;i++){await bot.fill('#t','early '+i);await bot.press('#t','Enter');}assert.equal(await bot.evaluate(()=>sent.length),4);
    });
    await bot.goto(chatUrl+'login'); // the student signs in before the exam
    await exam.locator('textarea').first().fill('my half written answer');
    await check('Start now in the admin panel starts the extension on the exam page',async()=>{
      await desk.click('#start');await until(async()=>(await send({type:'get-policy'})).settings.mode==='exam','student enters exam mode');
      await panelOf(exam).waitForFunction(()=>/Exam running/.test(document.querySelector('#status').textContent));
      await shot(exam,'exam');
    });
    await check('the exam page is not reloaded and its answer boxes are not limited',async()=>{
      assert.equal(await exam.locator('textarea').first().inputValue(),'my half written answer');
      await exam.locator('textarea').nth(1).fill('y'.repeat(600));assert.equal((await exam.locator('textarea').nth(1).inputValue()).length,600);
      assert.equal((await send({type:'get-policy'})).examState.used,0);
    });
    await check('AI tab follows the examiner limits',async()=>{
      await bot.waitForLoadState('load');await bot.waitForTimeout(800);
      for(let i=0;i<5;i++){await bot.fill('#t','question '+i).catch(()=>{});await bot.press('#t','Enter').catch(()=>{});await bot.waitForTimeout(300);}
      assert.equal(await bot.evaluate(()=>sent.length),3);assert.equal((await send({type:'get-policy'})).examState.used,3);
    });
    await check('chatbots that are not allowed cannot be opened',async()=>{
      const other=await context.newPage();await assert.rejects(other.goto('https://chatgpt.com/'),/ERR_BLOCKED/);await other.close();
      assert.equal((await send({type:'open-bot',domain:'chatgpt.com'})).ok,false);
    });
    let inPanel;
    await check('an allowed chatbot opens inside the panel, not in a new window or tab',async()=>{
      const p=panelOf(exam),pages=context.pages().length;
      assert.deepEqual(await p.locator('#botList button').allTextContents(),['Open localhost']);
      await p.click('#botList button');await p.waitForSelector('#chatFrames iframe',{timeout:10000});
      // The fake chat runs on its own port; it refuses framing exactly like the real services.
      await p.evaluate(u=>{document.querySelector('#chatFrames iframe').src=u},chatUrl);
      await until(async()=>(inPanel=exam.frames().find(f=>f.url()===chatUrl))&&await inPanel.locator('#t').count()===1,'chat frame',10000);
      assert.equal(context.pages().length,pages);
      assert.equal(await popup.evaluate(async()=>(await chrome.windows.getAll({windowTypes:['popup']})).length),0);
      await until(async()=>await exam.evaluate(()=>parseInt(document.documentElement.style.marginRight)>354),'wider panel',5000);
      await until(async()=>await p.evaluate(()=>document.querySelector('#chatFrames iframe').offsetWidth>400),'chat fills the panel: '+await p.evaluate(()=>[innerWidth,document.body.offsetWidth,document.body.className]),5000);
      await exam.waitForTimeout(1000);await shot(exam,'chat');
    });
    const copies=()=>popup.evaluate(async()=>(await chrome.cookies.getAll({partitionKey:{}})).filter(c=>c.partitionKey));
    await check('the chat in the panel is signed in with the student\'s own session',async()=>{
      assert.equal(await inPanel.evaluate(()=>fetch('/whoami').then(r=>r.text())),'session=student');
      const [copy,...more]=await copies();assert.equal(more.length,0);assert.equal(copy.partitionKey.topLevelSite,'http://127.0.0.1');assert.ok(copy.expirationDate<Date.now()/1000+7200,'copy outlives the exam');
      assert.equal(await popup.evaluate(async u=>(await chrome.cookies.get({url:u,name:'session'})).sameSite,chatUrl),'lax','original changed');
    });
    await check('a chat in the panel cannot open a tab or window, or leave the exam page',async()=>{
      const pages=context.pages().length,url=exam.url();
      assert.equal(await inPanel.evaluate(u=>window.open(u)===null,chatUrl),true);
      await inPanel.evaluate(u=>{const a=document.createElement('a');a.href=u;a.target='_blank';a.textContent='new';document.body.append(a)},chatUrl);await inPanel.click('text=new');
      await inPanel.evaluate(u=>{try{window.top.location=u}catch{}},chatUrl);await exam.waitForTimeout(1500);
      assert.equal(context.pages().length,pages);assert.equal(exam.url(),url);
    });
    await check('the framing permission is limited to the exam tab and allowed chatbots',async()=>{
      const rules=await popup.evaluate(()=>chrome.declarativeNetRequest.getSessionRules());
      assert.equal(rules.length,1);assert.deepEqual(rules[0].condition.requestDomains,['localhost']);assert.equal(rules[0].condition.tabIds.length,1);
      const outside=await context.newPage();await outside.goto(admin);
      await outside.evaluate(u=>{const f=document.createElement('iframe');f.src=u;document.body.append(f)},chatUrl);await outside.waitForTimeout(1500);
      assert.equal(await Promise.all(outside.frames().slice(1).map(f=>f.locator('#t').count().catch(()=>0))).then(n=>n.reduce((a,b)=>a+b,0)),0,'framed outside the exam');
      await outside.close();
      assert.equal((await send({type:'open-bot',domain:'localhost'})).ok,false,'popup must not grant framing');
    });
    await check('prompts typed in the panel chatbot are limited and counted',async()=>{
      await inPanel.fill('#t','z'.repeat(101));await inPanel.press('#t','Enter');await exam.waitForTimeout(500);
      assert.equal(await inPanel.evaluate(()=>sent.length),0,'over-long prompt sent from panel');
      // All three prompts were spent in the tab above, so the panel chat shares that allowance.
      await inPanel.fill('#t','one more');await inPanel.press('#t','Enter').catch(()=>{});await exam.waitForTimeout(500);
      assert.equal(await inPanel.evaluate(()=>sent.length),0);assert.equal((await send({type:'get-policy'})).examState.used,3);
    });
    await check('admin panel shows the student and their usage',async()=>{
      await until(async()=>{const cells=await desk.locator('#students tr td').allTextContents();return cells[0]==='Asha Rao'&&cells[2]==='in exam'&&cells[4]==='3';},'student row');
      await shot(desk,'admin');
    });
    await check('closing the exam tab does not lift the limits',async()=>{
      await exam.close();await new Promise(r=>setTimeout(r,6000));assert.equal((await send({type:'get-policy'})).settings.mode,'exam');
    });
    await check('wiping the browser counter is restored by the server',async()=>{
      await popup.evaluate(()=>chrome.storage.local.set({examState:{used:0,charsUsed:0,lastSentAt:0,startedAt:Date.now(),log:[]}}));
      await until(async()=>(await send({type:'get-policy'})).examState.used===3,'counter restored');
    });
    await check('server going away does not lift the limits',async()=>{
      server.close();server.closeAllConnections();await new Promise(r=>setTimeout(r,35000));assert.equal((await send({type:'get-policy'})).settings.mode,'exam');
      server=start();await new Promise(r=>server.listen(port,'127.0.0.1',r));
    });
    const tabs=()=>popup.evaluate(async()=>(await chrome.tabs.query({})).map(t=>({id:t.id,windowId:t.windowId,url:t.pendingUrl||t.url||'',active:t.active})));
    const locked=()=>popup.evaluate(async()=>(await chrome.storage.local.get('lock')).lock);
    let test;
    await check('pressing Start on the exam page locks the browser to that tab',async()=>{
      test=await context.newPage();await test.goto(admin+'/demo-exam');await until(()=>panelOf(test),'panel frame');
      await test.evaluate(()=>{const b=document.createElement('button');b.type='button';b.id='go';b.textContent='Start Test';document.body.prepend(b)});
      await test.evaluate(()=>document.querySelector('#go').click());await test.waitForTimeout(800);
      assert.equal(await locked(),undefined,'a click made by a script locked the student');
      await test.click('#go');await until(async()=>(await locked())?.engaged,'lock engaged',10000);
    });
    const active=async()=>{const l=await locked();return (await tabs()).some(t=>t.id===l.tabId&&t.active)};
    await check('a new tab or window is closed and another tab cannot be selected',async()=>{
      const count=(await tabs()).length;
      await popup.evaluate(u=>chrome.tabs.create({url:u}),chatUrl);await popup.evaluate(()=>chrome.tabs.create({}));
      await popup.evaluate(u=>chrome.windows.create({url:u}),chatUrl);
      await until(async()=>(await tabs()).length===count,'new tabs closed',10000);
      const l=await locked(),other=(await tabs()).find(t=>t.id!==l.tabId&&t.windowId===l.windowId);
      assert.ok(other,'no other tab to try');await popup.evaluate(id=>chrome.tabs.update(id,{active:true}),other.id);
      await until(active,'exam tab selected again',10000);
    });
    await check('the locked tab cannot be taken to another site, but the exam site stays usable',async()=>{
      const l=await locked();await popup.evaluate(([id,u])=>chrome.tabs.update(id,{url:u}),[l.tabId,chatUrl]);
      await until(async()=>(await tabs()).find(t=>t.id===l.tabId).url===admin+'/demo-exam','sent back',10000);
      await test.waitForLoadState('load');await test.goto(admin+'/demo-exam?page=2');await test.waitForTimeout(1500);
      assert.equal(test.url(),admin+'/demo-exam?page=2');
    });
    await check('closing the locked exam tab brings the exam back',async()=>{
      const l=await locked();await test.close();
      await until(async()=>{const n=await locked();return n.tabId!==l.tabId&&(await tabs()).some(t=>t.id===n.tabId&&t.url.startsWith(admin+'/demo-exam'))},'exam reopened',10000);
    });
    await check('attempts to leave are shown to the examiner',async()=>{
      await desk.reload();await desk.waitForSelector('#login:not([hidden])');await desk.fill('#password','correct-horse-1');await desk.click('#login button');await desk.waitForSelector('#app:not([hidden])');
      await until(async()=>/Tried to leave the exam tab/.test(await desk.textContent('#students')),'flag shown',45000);
    });
    await check('Unlock in the admin panel frees that student, and limits stay',async()=>{
      await desk.click('button[aria-label="Unlock the screen of Asha Rao"]');
      await until(async()=>!(await locked())?.engaged,'unlocked',45000);
      const free=await context.newPage();await free.waitForTimeout(1500);assert.equal(free.isClosed(),false,'new tab closed after Unlock');await free.close();
      assert.equal((await send({type:'get-policy'})).settings.mode,'exam');
      await until(async()=>/^Unlocked/.test((await desk.locator('#students tr td').allTextContents())[3]),'admin shows unlocked');
    });
    const covers=p=>p.locator('promptguard-lock').count();
    await check('Lock covers the exam page and blocks mouse and keyboard until Unlock',async()=>{
      const page=context.pages().find(p=>p.url().startsWith(admin+'/demo-exam'));await page.bringToFront();
      await page.evaluate(()=>{const i=document.createElement('input');i.id='answer';const b=document.createElement('button');b.type='button';b.id='hit';b.textContent='Next';b.onclick=()=>{window.hits=(window.hits||0)+1};document.body.prepend(i,b);i.focus()});
      await desk.click('button[aria-label="Lock the screen of Asha Rao"]');await until(async()=>await covers(page)===1,'lock screen shown',45000);
      await shot(page,'locked-screen');
      await page.keyboard.type('abc');const box=await page.locator('#hit').boundingBox();await page.mouse.click(box.x+3,box.y+3);
      assert.equal(await page.inputValue('#answer'),'','typing reached the page');
      assert.equal(await page.evaluate(()=>window.hits||0),0,'a click reached the page');
      assert.equal(await page.evaluate(()=>document.elementFromPoint(innerWidth-20,innerHeight/2).tagName),'PROMPTGUARD-LOCK','the AI panel is not covered');
      await page.reload();await until(async()=>await covers(page)===1,'lock screen after reload',15000);
      await desk.click('button[aria-label="Unlock the screen of Asha Rao"]');await until(async()=>await covers(page)===0,'lock screen removed',45000);
      await page.evaluate(()=>{const i=document.createElement('input');i.id='answer';document.body.prepend(i)});
      await page.fill('#answer','ok');assert.equal(await page.inputValue('#answer'),'ok');
    });
    await check('Lock in the admin panel holds the student on the exam tab without a Start click',async()=>{
      await popup.evaluate(()=>chrome.storage.local.remove('lock'));
      await desk.click('#lockAll');await until(async()=>(await locked())?.engaged,'locked again',45000);
      const count=(await tabs()).length;await popup.evaluate(()=>chrome.tabs.create({}));
      await until(async()=>(await tabs()).length===count,'new tab closed',10000);
      await until(async()=>/^Locked/.test((await desk.locator('#students tr td').allTextContents())[3]),'admin shows locked');
      await shot(desk,'admin');
    });
    await check('Stop in the admin panel releases the student',async()=>{
      await desk.click('#stop');await until(async()=>(await send({type:'get-policy'})).settings.mode!=='exam','student released');
      await until(async()=>!await locked(),'tab lock removed',10000);
      for(const p of context.pages().filter(p=>p.url().startsWith(admin+'/demo-exam')))await until(async()=>await covers(p)===0,'lock screen removed on Stop',10000);
      const free=await context.newPage();await free.waitForTimeout(1500);assert.equal(free.isClosed(),false,'new tab still closed after Stop');await free.close();
      await until(async()=>(await copies()).length===0,'sign-in copies removed',10000);
      await bot.waitForTimeout(1500);const before=await bot.evaluate(()=>sent.length);await bot.fill('#t','after');await bot.press('#t','Enter');assert.equal(await bot.evaluate(()=>sent.length),before+1);
    });
    await check('the next test starts with fresh limits and no lock',async()=>{
      await desk.click('#start');
      await until(async()=>{const p=await send({type:'get-policy'});return p.settings.mode==='exam'&&p.examState.used===0},'fresh limits',60000);
      await until(async()=>{const c=await desk.locator('#students tr td').allTextContents();return c[4]==='0'&&c[5]==='0'&&/^Not locked/.test(c[3])},'admin shows zero usage');
      assert.equal(await locked(),undefined);
    });
  }finally{
    if(student)await student.close();server.close();server.closeAllConnections();chatServer.close();chatServer.closeAllConnections();fs.rmSync(dir,{recursive:true,force:true});
    console.log(`\n${passed} passed, ${failed} failed`);process.exitCode=failed?1:0;
  }
})();
