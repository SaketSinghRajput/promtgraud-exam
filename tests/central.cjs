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
    const signInDesk=async()=>{await desk.fill('#password','correct-horse-1');await desk.click('#login button');await desk.waitForSelector('#app:not([hidden])');};
    const mode=async()=>(await send({type:'get-policy'})).settings.mode;
    const used=async()=>(await send({type:'get-policy'})).examState.used;
    const tabs=()=>popup.evaluate(async()=>(await chrome.tabs.query({})).map(t=>({id:t.id,windowId:t.windowId,url:t.pendingUrl||t.url||'',active:t.active})));
    const locked=()=>popup.evaluate(async()=>(await chrome.storage.local.get('lock')).lock);
    const cells=()=>desk.locator('#students tr td').allTextContents();
    const covers=p=>p.locator('promptguard-lock').count();
    const attempt=admin+'/demo/test/attempt/1';
    // During a test the tab lock closes new tabs, so the examiner unlocks before another tab is used.
    const unlock=async()=>{await desk.click('button[aria-label="Unlock the screen of Asha Rao"]');await until(async()=>!(await locked())?.engaged,'unlocked');};
    const lock=async()=>{await desk.click('button[aria-label="Lock the screen of Asha Rao"]');await until(async()=>(await locked())?.engaged,'locked');};
    const relock=async page=>{await lock();await until(async()=>await covers(page)===1,'lock screen');await desk.click('button[aria-label="Unlock the screen of Asha Rao"]');await until(async()=>await covers(page)===0,'lock screen removed');};
    await check('examiner signs in and saves the setup: platform, college domain, chatbot and limits, with no timing',async()=>{
      await desk.goto(admin);await signInDesk();
      assert.equal(await desk.locator('#startAt,#start,#stop,#examUrls,#tagForm').count(),0);
      assert.equal(await desk.textContent('#status'),'Not set up','an empty setup must not look saved');
      await desk.fill('#platforms','127.0.0.1');await desk.fill('#collegeDomains','college.edu');
      await desk.fill('#customDomains','localhost');await desk.fill('#cooldownSeconds','0');await desk.fill('#maxPrompts','3');await desk.fill('#maxChars','100');
      await desk.click('#saveExam');await desk.waitForFunction(()=>document.querySelector('#status').textContent==='Setup saved');
      await desk.check('#bots input[value="localhost"]');for(const d of ['chatgpt.com','claude.ai','gemini.google.com'])await desk.uncheck(`#bots input[value="${d}"]`);
      await desk.click('#saveExam');await desk.waitForTimeout(800);
      code=(await desk.textContent('#joinCode')).trim();assert.ok(code.length>3,'join code shown');
    });
    await check('student popup has no start, stop or settings controls',async()=>{
      await popup.goto(`chrome-extension://${id}/popup.html`);await popup.waitForURL(/panel\.html/);
      assert.equal(await popup.locator('#enabled,#examBtn,#pin,#strict').count(),0);
      for(const type of ['set-policy','start-exam','end-exam']){const r=await send({type,settings:{enabled:false},pin:'123456'});assert.equal(r.ok,false,type);assert.match(r.error,/examiner/);}
    });
    await check('the student registers with the join code and a college email',async()=>{
      await until(async()=>popup.locator('#register').isVisible(),'register form');
      await popup.fill('#name','Asha Rao');await popup.fill('#college','=City College');await popup.fill('#email','asha@college.edu');await popup.fill('#studentId','S-101');
      await popup.fill('#password','battery staple 101');await popup.fill('#joinCode',code);await popup.check('#consent');await popup.click('#registerBtn');
      await popup.waitForFunction(()=>document.querySelector('#who').textContent.includes('Asha'));
    });
    const bot=await context.newPage();await bot.goto(chatUrl);
    const exam=await context.newPage();
    await check('nothing shows or is limited outside a test, and no chatbot can be opened in the panel',async()=>{
      await exam.goto(admin+'/demo/test');await exam.waitForTimeout(3000);
      assert.equal(await exam.locator('promptguard-panel').count(),0,'panel on the list page');assert.equal(await locked(),undefined);
      for(let i=0;i<4;i++){await bot.fill('#t','early '+i);await bot.press('#t','Enter');}assert.equal(await bot.evaluate(()=>sent.length),4);
      const r=await send({type:'open-bot',domain:'localhost'});assert.equal(r.ok,false);assert.match(r.error,/only inside a test/);
    });
    await bot.goto(chatUrl+'login'); // the student signs in to the chatbot before the test
    await check('a question on screen begins the test: panel, lock and limits',async()=>{
      await exam.click('text=Start test');await exam.locator('textarea').first().fill('my half written answer');
      await until(async()=>await mode()==='exam','student enters exam mode');await until(()=>panelOf(exam),'panel frame');
      await until(async()=>(await locked())?.engaged,'lock engaged',10000);
      await panelOf(exam).waitForFunction(()=>/Test in progress/.test(document.querySelector('#status').textContent));
      await shot(exam,'exam');
    });
    await check('the test page is not reloaded and its answer boxes are not limited',async()=>{
      assert.equal(await exam.locator('textarea').first().inputValue(),'my half written answer');
      await exam.locator('textarea').first().fill('y'.repeat(600));assert.equal((await exam.locator('textarea').first().inputValue()).length,600);
      assert.equal(await used(),0);
    });
    await check('the panel never covers the test page on a wide screen, and starts closed on a small one',async()=>{
      const size=()=>exam.evaluate(()=>({page:document.body.getBoundingClientRect().right}));
      await exam.setViewportSize({width:1280,height:720});await exam.reload();await until(()=>panelOf(exam),'panel frame');await exam.waitForTimeout(500);
      const wide=await size();assert.ok(wide.page<=1280-354,'page under panel: '+JSON.stringify(wide));
      await exam.setViewportSize({width:390,height:700});await exam.reload();await until(async()=>await exam.locator('promptguard-panel').count()===1,'panel tab');
      assert.ok(await exam.evaluate(()=>document.querySelector('promptguard-panel').offsetWidth<60),'panel open on a small screen');
      await exam.setViewportSize({width:1280,height:720});await exam.reload();await until(()=>panelOf(exam),'panel frame');await exam.waitForTimeout(500);
    });
    let inPanel;
    await check('an allowed chatbot opens inside the panel, not in a new window or tab',async()=>{
      const p=panelOf(exam),pages=context.pages().length;
      await until(async()=>await p.locator('#botList button').count()===1,'chat button');
      assert.deepEqual(await p.locator('#botList button').allTextContents(),['Open localhost']);
      // Headless fullscreen is narrower than the test viewport, so the mouse cannot reach the drawer.
      await p.evaluate(()=>document.querySelector('#botList button').click());await p.waitForSelector('#chatFrames iframe',{timeout:10000});
      // The fake chat runs on its own port; it refuses framing exactly like the real services.
      await p.evaluate(u=>{document.querySelector('#chatFrames iframe').src=u},chatUrl);
      await until(async()=>(inPanel=exam.frames().find(f=>f.url()===chatUrl))&&await inPanel.locator('#t').count()===1,'chat frame',10000);
      assert.equal(context.pages().length,pages);
      assert.equal(await popup.evaluate(async()=>(await chrome.windows.getAll({windowTypes:['popup']})).length),0);
      await until(async()=>await exam.evaluate(()=>parseInt(document.documentElement.style.marginRight)>354),'wider panel',5000);
      await exam.waitForTimeout(1000);await shot(exam,'chat');
    });
    const copies=()=>popup.evaluate(async()=>(await chrome.cookies.getAll({partitionKey:{}})).filter(c=>c.partitionKey));
    await check('the chat in the panel is signed in with the student\'s own session',async()=>{
      assert.equal(await inPanel.evaluate(()=>fetch('/whoami').then(r=>r.text())),'session=student');
      const [copy,...more]=await copies();assert.equal(more.length,0);assert.equal(copy.partitionKey.topLevelSite,'http://127.0.0.1');assert.ok(copy.expirationDate<Date.now()/1000+6*3600+60,'copy outlives the test');
      assert.equal(await popup.evaluate(async u=>(await chrome.cookies.get({url:u,name:'session'})).sameSite,chatUrl),'lax','original changed');
    });
    await check('a chat in the panel cannot open a tab or window, or leave the test page',async()=>{
      const pages=context.pages().length,url=exam.url();
      assert.equal(await inPanel.evaluate(u=>window.open(u)===null,chatUrl),true);
      await inPanel.evaluate(u=>{const a=document.createElement('a');a.href=u;a.target='_blank';a.textContent='new';document.body.append(a);a.click()},chatUrl);
      await inPanel.evaluate(u=>{try{window.top.location=u}catch{}},chatUrl);await exam.waitForTimeout(1500);
      assert.equal(context.pages().length,pages);assert.equal(exam.url(),url);
    });
    await check('prompts typed in the panel chatbot are limited and counted',async()=>{
      await inPanel.evaluate(()=>{t.value='';});await inPanel.fill('#t','z'.repeat(101)).catch(()=>{});await inPanel.press('#t','Enter');await exam.waitForTimeout(500);
      assert.equal(await inPanel.evaluate(()=>sent.length),0,'over-long prompt sent from panel');
      await inPanel.fill('#t','from the panel');await inPanel.press('#t','Enter');await until(async()=>await used()===1,'counted',10000);
    });
    await check('chatbots that are not allowed cannot be opened, and only the test tab may frame one',async()=>{
      assert.equal((await send({type:'open-bot',domain:'chatgpt.com'})).ok,false);
      assert.equal((await send({type:'open-bot',domain:'localhost'})).ok,false,'popup must not grant framing');
      const rules=await popup.evaluate(()=>chrome.declarativeNetRequest.getSessionRules());
      assert.equal(rules.length,1);assert.deepEqual(rules[0].condition.requestDomains,['localhost']);assert.equal(rules[0].condition.tabIds.length,1);
      await unlock();
      const other=await context.newPage();await assert.rejects(other.goto('https://chatgpt.com/'),/ERR_BLOCKED/);await other.close();
      const site=await context.newPage();
      await site.goto(admin);await site.evaluate(u=>{const f=document.createElement('iframe');f.src=u;document.body.append(f)},chatUrl);await site.waitForTimeout(1500);
      assert.equal(await Promise.all(site.frames().slice(1).map(f=>f.locator('#t').count().catch(()=>0))).then(n=>n.reduce((a,b)=>a+b,0)),0,'framed outside the test');
      await site.close();
    });
    await check('an allowed chatbot in its own tab is covered; the panel keeps the examiner\'s limits',async()=>{
      await bot.goto(chatUrl);await bot.waitForTimeout(800);
      assert.equal(await bot.locator('promptguard-cover').count(),1);
      await bot.press('#t','Enter').catch(()=>{});await bot.keyboard.type('question');await bot.keyboard.press('Enter');
      assert.equal(await bot.evaluate(()=>sent.length),0);assert.equal(await used(),1);
      for(let i=0;i<4;i++){await inPanel.fill('#t','question '+i).catch(()=>{});await inPanel.press('#t','Enter').catch(()=>{});await exam.waitForTimeout(500);}
      assert.equal(await inPanel.evaluate(()=>sent.length),3);assert.equal(await used(),3);
    });
    await check('admin panel shows the student and their usage',async()=>{
      await until(async()=>{const c=await cells();return c[0]==='Asha Rao'&&c[2]==='=City College'&&c[3]==='asha@college.edu'&&c[4]==='in test'&&c[6]==='3'},'admin row');
      await shot(desk,'admin');
    });
    await check('the CSV has college and email, and cannot run a formula',async()=>{
      const [download]=await Promise.all([desk.waitForEvent('download'),desk.click('#csv')]);const csv=fs.readFileSync(await download.path(),'utf8');
      assert.match(csv,/^"Name","Roll number","College","Email","State"/);assert.ok(csv.includes(`"Asha Rao","S-101","'=City College","asha@college.edu"`),csv);
    });
    await check('the examiner can remove one student, remove the idle ones and close registration',async()=>{
      const register=(n,college='City College')=>fetch(admin+'/api/register',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({name:'Extra '+n,college,email:'extra'+n+'@college.edu',studentId:'S-20'+n,password:'battery staple 20'+n,consent:true,joinCode:code})});
      const has=async name=>(await cells()).includes(name);
      assert.equal((await register(1)).status,200);assert.equal((await register(2,'y;=1+1;z')).status,200);
      await until(async()=>await has('Extra 1')&&await has('Extra 2'),'new rows',15000);
      const [download]=await Promise.all([desk.waitForEvent('download'),desk.click('#csv')]);const csv=fs.readFileSync(await download.path(),'utf8');
      assert.ok(csv.includes(`"y;'=1+1;z"`),'a formula after a semicolon is not neutralised');
      await desk.click('button[aria-label="Remove Extra 2"]');await until(async()=>!await has('Extra 2'),'one student removed',15000);assert.equal(await has('Extra 1'),true);
      await desk.click('#clearIdle');await until(async()=>!await has('Extra 1'),'idle student removed',15000);assert.equal(await has('Asha Rao'),true);
      await desk.click('#registration');await until(async()=>await desk.textContent('#registration')==='Open registration','closed',10000);
      assert.notEqual((await register(3)).status,200);
      await desk.click('#registration');await until(async()=>await desk.textContent('#registration')==='Close registration','open again',10000);
    });
    await check('closing the test tab does not lift the limits',async()=>{
      await exam.close();await new Promise(r=>setTimeout(r,12000));assert.equal(await mode(),'exam');
    });
    await check('wiping the browser counter is restored by the server',async()=>{
      await popup.evaluate(()=>chrome.storage.local.set({examState:{used:0,charsUsed:0,lastSentAt:0,startedAt:Date.now(),log:[]}}));
      await until(async()=>await used()===3,'counter restored');
    });
    await check('server going away does not lift the limits',async()=>{
      server.close();server.closeAllConnections();await new Promise(r=>setTimeout(r,35000));assert.equal(await mode(),'exam');
      server=start();await new Promise(r=>server.listen(port,'127.0.0.1',r));
      await desk.reload();await desk.waitForSelector('#login:not([hidden])');await signInDesk();
    });
    let test;
    await check('locking again reopens the closed test tab',async()=>{
      await lock();
      await until(async()=>{const l=await locked();return (await tabs()).some(t=>t.id===l.tabId&&t.url===attempt)},'test reopened',15000);
      await until(async()=>Boolean(test=context.pages().find(p=>p.url()===attempt)),'test page',10000);
      await desk.click('button[aria-label="Unlock the screen of Asha Rao"]');await until(async()=>/^Unlocked/.test((await cells())[5]),'admin shows unlocked');
      await desk.click('button[aria-label="Lock the screen of Asha Rao"]');await until(async()=>/^Locked/.test((await cells())[5]),'admin shows locked');
      await until(async()=>await covers(test)===1,'lock screen shown');await shot(test,'locked-screen');
    });
    const active=async()=>{const l=await locked();return (await tabs()).some(t=>t.id===l.tabId&&t.active)};
    await check('Lock covers the test page and blocks mouse and keyboard until Unlock',async()=>{
      await test.bringToFront();
      await test.evaluate(()=>{const i=document.createElement('input');i.id='typed';const b=document.createElement('button');b.type='button';b.id='hit';b.textContent='Mark';b.onclick=()=>{window.hits=(window.hits||0)+1};document.body.prepend(i,b)});
      const box=await test.locator('#hit').boundingBox();await test.keyboard.type('abc');await test.mouse.click(box.x+3,box.y+3);
      assert.equal(await test.inputValue('#typed'),'','typing reached the page');
      assert.equal(await test.evaluate(()=>window.hits||0),0,'a click reached the page');
      assert.equal(await test.evaluate(()=>document.elementFromPoint(innerWidth-20,innerHeight/2).tagName),'PROMPTGUARD-LOCK','the AI panel is not covered');
      await test.reload();await until(async()=>await covers(test)===1,'lock screen after reload',15000);
      await unlock();await until(async()=>await covers(test)===0,'lock screen removed');
      await test.evaluate(()=>{const i=document.createElement('input');i.id='typed';document.body.prepend(i)});
      await test.fill('#typed','ok');assert.equal(await test.inputValue('#typed'),'ok');
    });
    await check('Lock all and Unlock all reach the student, and limits stay',async()=>{
      await desk.click('#lockAll');await until(async()=>await covers(test)===1&&(await locked())?.engaged,'locked');
      await desk.click('#unlockAll');await until(async()=>await covers(test)===0&&!(await locked())?.engaged,'unlocked');
      const free=await context.newPage();await free.waitForTimeout(1500);assert.equal(free.isClosed(),false,'new tab closed after Unlock');await free.close();
      assert.equal(await mode(),'exam');await relock(test);await desk.click('#lockAll');await until(async()=>await covers(test)===1,'locked again');
      await desk.click('#unlockAll');await until(async()=>await covers(test)===0,'unlocked again');
    });
    await check('once locked, a new tab or window is closed and another tab cannot be selected',async()=>{
      await desk.click('#lockAll');await until(async()=>(await locked())?.engaged&&await covers(test)===1,'locked');
      await desk.click('#unlockAll');await until(async()=>await covers(test)===0,'unlocked');
      // Unlock lasts for this test. Release it, and the question begins it again in another tab.
      await desk.click('button[aria-label="Release Asha Rao from the test"]');await until(async()=>await mode()!=='exam','student released');
      // A released attempt is left alone while a tab still shows it.
      await test.close();await new Promise(r=>setTimeout(r,5500));await send({type:'tick'});await new Promise(r=>setTimeout(r,1000));
      test=await context.newPage();await test.goto(attempt);
      await until(async()=>await mode()==='exam'&&(await locked())?.engaged,'locked by the question',60000);
      const count=(await tabs()).length;
      await popup.evaluate(u=>chrome.tabs.create({url:u}),chatUrl);await popup.evaluate(()=>chrome.tabs.create({}));
      await popup.evaluate(u=>chrome.windows.create({url:u}),chatUrl);
      await until(async()=>(await tabs()).length===count,'new tabs closed',10000);
      const l=await locked(),other=(await tabs()).find(t=>t.id!==l.tabId&&t.windowId===l.windowId);
      assert.ok(other,'no other tab to try');await popup.evaluate(id=>chrome.tabs.update(id,{active:true}),other.id);
      await until(active,'test tab selected again',10000);
    });
    await check('the locked tab cannot be taken to another site, a typed address does not end the test, and closing it brings the test back',async()=>{
      let l=await locked();
      await popup.evaluate(([id,u])=>chrome.tabs.update(id,{url:u}),[l.tabId,chatUrl]);
      await until(async()=>(await tabs()).find(t=>t.id===l.tabId).url===attempt,'sent back',15000);
      await test.waitForLoadState('load');await test.goto(admin+'/demo/test');await test.waitForTimeout(3000);
      assert.equal(await mode(),'exam','typing another address ended the test');assert.ok((await locked())?.engaged);
      await test.click('text=Start test');await test.waitForTimeout(1500);await test.close();
      await until(async()=>{const n=await locked();return n.tabId!==l.tabId&&(await tabs()).some(t=>t.id===n.tabId&&t.url===attempt)},'test reopened',15000);
      await until(async()=>Boolean(test=context.pages().find(p=>p.url()===attempt)),'test page',10000);
    });
    await check('returning to a released attempt keeps its count',async()=>{assert.equal(await used(),3);});
    await check('attempts to leave are shown to the examiner',async()=>{
      await until(async()=>/Tried to leave the test tab/.test(await desk.textContent('#students')),'flag shown');
      await shot(desk,'admin');
    });
    await check('submitting the test releases the student',async()=>{
      await test.waitForTimeout(1500);await test.click('text=Submit test');
      await until(async()=>await mode()!=='exam','student released');
      await until(async()=>!await locked(),'tab lock removed',10000);
      await until(async()=>await test.locator('promptguard-panel').count()===0,'panel removed',10000);
      const free=await context.newPage();await free.waitForTimeout(1500);assert.equal(free.isClosed(),false,'new tab still closed after submit');await free.close();
      await until(async()=>(await copies()).length===0,'sign-in copies removed',10000);
      await bot.goto(chatUrl);await bot.fill('#t','after');await bot.press('#t','Enter');assert.equal(await bot.evaluate(()=>sent.length),1);
    });
    await check('the next attempt starts with fresh limits, and Release frees a stuck student',async()=>{
      const second=admin+'/demo/test/attempt/2';
      await context.route(second,r=>r.fulfill({contentType:'text/html',body:'<!doctype html><title>Test</title><h2>Question 1 of 1</h2><textarea></textarea>'}));
      await test.goto(second);
      await until(async()=>await mode()==='exam'&&await used()===0&&(await locked())?.engaged,'fresh attempt',60000);
      await until(async()=>{const c=await cells();return c[4]==='in test'&&c[6]==='0'&&c[7]==='0'},'admin shows zero usage');
      await desk.click('button[aria-label="Release Asha Rao from the test"]');await until(async()=>await mode()!=='exam','student released');
      await until(async()=>!await locked(),'tab lock removed',10000);
      await test.waitForTimeout(5000);assert.notEqual(await mode(),'exam','the same question locked the student again');
      await until(async()=>(await cells())[4]==='ready','admin shows ready');
    });
    await check('the panel still opens with a setup stored by version 1.7',async()=>{
      server.close();server.closeAllConnections();
      await popup.evaluate(async()=>{const {remote}=await chrome.storage.local.get('remote');delete remote.exam.collegeDomains;await chrome.storage.local.set({remote})});
      const page=await context.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));
      await page.goto(`chrome-extension://${id}/panel.html`);await page.waitForFunction(()=>document.querySelector('#status').textContent!=='');
      await page.waitForTimeout(1500);assert.deepEqual(errors,[]);assert.match(await page.textContent('#domainHint'),/college email/);await page.close();
    });
  }finally{
    if(student)await student.close();server.close();server.closeAllConnections();chatServer.close();chatServer.closeAllConnections();fs.rmSync(dir,{recursive:true,force:true});
    console.log(`\n${passed} passed, ${failed} failed`);process.exitCode=failed?1:0;
  }
})();
