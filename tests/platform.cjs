/* End to end: student accounts and tests on a stand-in for student.seedingminds.in. node tests/platform.cjs
   Nothing leaves this computer: the pages are answered by Playwright and every other host name fails to resolve. */
const launch=require('./browser.cjs'), createServer=require('../server/server.js');
const http=require('node:http'), assert=require('node:assert/strict'), fs=require('node:fs'), os=require('node:os'), path=require('node:path'), {execFileSync}=require('node:child_process');
const SITE='https://student.seedingminds.in';
// A single-page app like the real platform: it changes its address without loading a page, and draws questions late.
const app=`<!doctype html><meta charset=utf-8><title>Platform</title><div id=root></div><script>
const root=document.getElementById('root'),go=p=>{history.pushState({},'',p);view()};
const later=(ms,fn)=>{const p=location.pathname;setTimeout(()=>{if(location.pathname===p)fn()},ms)};
const add=(id,text,fn)=>{const b=document.createElement('button');b.type='button';b.id=id;b.innerHTML='<span>'+text+'</span>';b.onclick=fn;root.append(b)};
const html=h=>root.insertAdjacentHTML('beforeend',h);
const options='<p>Why does ice float on water?</p><label><input type=radio name=a> It is less dense</label><br><label><input type=radio name=a> It is warmer</label><br>';
function mcq(n){root.innerHTML='<p>Question '+n+' of 3</p>'+options;add('one','Submit',()=>{});
 add('next','Next',()=>{root.innerHTML='<p>Loading...</p>';later(1500,()=>mcq(n%3+1))});add('finish','Submit Test',()=>{if(localStorage.ask&&!confirm('Submit the test?'))return;go('/assessments/42/result')})}
function coding(){root.innerHTML='<h2>Two Sum</h2><p>Problem Statement: add two numbers.</p><p>Constraints: 1 to 100</p><p>Sample Input: 1 2</p><div class="monaco-editor">print(3)</div>';
 add('run','Run',()=>{});add('one','Submit',()=>{});add('finish','End Test',()=>go('/practice'))}
function view(){const p=location.pathname;root.innerHTML='<h1>'+p+'</h1>';
 if(p==='/dashboard'){add('open','Open my course',()=>go('/course/7'));add('paper','My assessment',()=>go('/assessments/42'));add('reports','My reports',()=>go('/reports/report'))}
 if(p==='/exams'||p==='/assessments'||p==='/practice'){html('<p>Your tests: Physics, 30 questions, 60 minutes.</p>');add('start','Start Test',()=>{})}
 if(p==='/course/7')add('start','Start Course',()=>root.append(' started'));
 if(p==='/assessments/42'){html('<p>30 questions. Multiple choice and coding. Read the constraints before you start.</p>');later(1200,()=>add('start','Start Test',()=>{const n=+(localStorage.n||80)+1;localStorage.n=n;go('/user/assessment/attempt/'+n)}))}
 if(p==='/assessments/42/result'||p==='/solutions/5'){html('<p>Question 1 of 3</p>'+options+'<p>Your answer: It is less dense</p><p>Correct answer: It is less dense</p>');add('next','Next',()=>{})}
 if(p==='/problems/9'){html('<h2>Code playground</h2><div class="monaco-editor">print(1)</div>');add('run','Run',()=>{})}
 if(p.startsWith('/user/assessment/attempt/')){html('<p>Loading...</p>');later(4000,()=>mcq(1))}
 if(p==='/practice/5'){html('<p>Coding practice test.</p>');add('start','Start Practice',()=>later(1500,coding))}
}
onpopstate=view;view();</script>`;
const chat=`<!doctype html><meta charset=utf-8><title>Fake chat</title><form id="f"><textarea id="t" placeholder="Ask AI anything"></textarea><button type="submit" data-testid="send-button">Send message</button></form>
<script>window.sent=[];f.addEventListener('submit',e=>{e.preventDefault();if(t.value.trim()){sent.push(t.value);t.value=''}});t.addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();f.requestSubmit()}})</script>`;
(async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'pg-platform-'));let passed=0,failed=0,student;
  const server=createServer({dataDir:path.join(dir,'data'),password:'correct-horse-1',log:()=>{}});
  await new Promise(r=>server.listen(0,'127.0.0.1',r));const admin=`http://127.0.0.1:${server.address().port}`;
  const chatServer=http.createServer((q,r)=>{r.setHeader('Content-Type','text/html');r.end(chat)});
  await new Promise(r=>chatServer.listen(0,'127.0.0.1',r));const chatUrl=`http://localhost:${chatServer.address().port}/`;
  execFileSync(process.execPath,[path.join(__dirname,'..','server','pack.js'),admin,path.join(dir,'ext')]);
  const check=async(name,fn)=>{try{await fn();passed++;console.log('PASS '+name)}catch(e){failed++;console.log('FAIL '+name+' :: '+e.message.split('\n').slice(0,6).join(' | '))}};
  const until=async(fn,what,ms=60000)=>{const end=Date.now()+ms;for(;;){try{if(await fn())return}catch{}if(Date.now()>end)throw Error('timed out: '+what);await new Promise(r=>setTimeout(r,500))}};
  try{
    student=await launch(path.join(dir,'ext'),{student:true,args:['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1']});const {context,popup,id}=student;
    await context.route(/^https:\/\//,r=>r.fulfill({contentType:'text/html',body:app}));
    const panelOf=page=>page.frames().find(f=>f.url().startsWith(`chrome-extension://${id}/panel.html`));
    const send=m=>popup.evaluate(x=>chrome.runtime.sendMessage(x),m);
    const mode=async()=>(await send({type:'get-policy'})).settings.mode;
    const used=async()=>(await send({type:'get-policy'})).examState.used;
    const inTest=async()=>(await send({type:'panel-state'})).inTest;
    const locked=()=>popup.evaluate(async()=>(await chrome.storage.local.get('lock')).lock);
    const tabs=()=>popup.evaluate(async()=>(await chrome.tabs.query({})).map(t=>({id:t.id,url:t.pendingUrl||t.url||''})));
    const teacher=await context.browser().newContext();const desk=await teacher.newPage();desk.on('dialog',d=>d.accept());
    const shots=process.env.PROMPTGUARD_SHOTS;const shot=async(p,n)=>shots&&p.screenshot({path:path.join(shots,n+'.png'),fullPage:true});
    const cell=async n=>(await desk.locator('#students tr td').allTextContents())[n];
    const save=async()=>{await desk.evaluate(()=>{document.querySelector('#message').textContent=''});await desk.click('#saveExam');await desk.waitForFunction(()=>document.querySelector('#message').textContent!=='');return desk.textContent('#message');};
    let site=await context.newPage();
    const nothing=async(p=site,ms=2500)=>{await p.waitForTimeout(ms);assert.equal(await p.locator('promptguard-panel').count(),0,'panel showing on '+p.url());assert.equal(await inTest(),false,'a test began on '+p.url());assert.equal(await locked(),undefined,'locked on '+p.url());};
    const questions=(text,p=site)=>until(async()=>(await p.locator('body').innerText()).includes(text),'"'+text+'" on the page',20000);
    const drawer=async(p=site)=>{await until(()=>panelOf(p),'panel frame',20000);return panelOf(p);};
    const released=async()=>{await until(async()=>!await inTest(),'test over');await until(async()=>!await locked(),'tab lock removed',15000);await until(async()=>await site.locator('promptguard-panel').count()===0,'panel removed',20000);assert.notEqual(await mode(),'exam');};
    const startTest=async()=>{await site.goto(SITE+'/assessments/42');await site.click('#start');await until(async()=>(await locked())?.engaged,'tab lock',20000);await site.waitForURL(/\/attempt\/\d+$/);};
    const startCoding=async()=>{await site.click('#start');await until(async()=>(await locked())?.engaged,'tab lock',20000);};
    const register=async(p,email,password)=>{await p.fill('#name','Asha Rao');await p.fill('#college','City College');await p.fill('#email',email);await p.fill('#studentId','S-101');await p.fill('#password',password);await p.fill('#joinCode',code);await p.click('#registerBtn');};
    let welcome,code;
    await check('installing the student copy opens the welcome board',async()=>{
      await until(()=>welcome=context.pages().find(p=>p.url()===`chrome-extension://${id}/panel.html#welcome`),'welcome tab',20000);
      await welcome.waitForSelector('#welcome:not([hidden])');await welcome.waitForFunction(()=>document.querySelector('#asExaminer').href!=='');
      assert.equal(await welcome.locator('#asExaminer').getAttribute('href'),admin+'/');assert.equal(await welcome.locator('#asExaminer').getAttribute('target'),'_blank');
      assert.equal(await welcome.locator('#register,#signin').evaluateAll(f=>f.filter(x=>!x.hidden).length),0);
      await shot(welcome,'welcome');
    });
    await check('Examiner opens the server admin panel',async()=>{
      const [tab]=await Promise.all([context.waitForEvent('page'),welcome.click('#asExaminer')]);await tab.waitForSelector('#login:not([hidden])');
      assert.equal(tab.url(),admin+'/');await tab.close();
    });
    await check('the examiner sets websites, college domains and chatbots; nothing to start or time',async()=>{
      await desk.goto(admin);await desk.fill('#password','correct-horse-1');await desk.click('#login button');await desk.waitForSelector('#app:not([hidden])');
      assert.equal(await desk.locator('#start,#stop,#extend,#startAt,#minutes,#examUrls,#tagForm').count(),0);
      code=await desk.textContent('#joinCode');assert.match(code,/^[A-HJ-NP-Z2-9]{8}$/);
      await desk.fill('#collegeDomains','college.edu');await desk.fill('#platforms','google.com');assert.match(await save(),/AI site/);
      await desk.fill('#platforms',SITE+'/login');await desk.fill('#customDomains','localhost');await desk.fill('#cooldownSeconds','0');await desk.fill('#maxPrompts','3');await desk.fill('#maxChars','100');
      assert.equal(await save(),'Exam saved.');assert.equal(await desk.inputValue('#platforms'),'student.seedingminds.in');
      await desk.check('#bots input[value="localhost"]');for(const d of ['chatgpt.com','claude.ai','gemini.google.com'])await desk.uncheck(`#bots input[value="${d}"]`);
      assert.equal(await save(),'Exam saved.');await shot(desk,'setup');
    });
    await check('registering needs the join code, a college email and the consent box; the password is kept nowhere',async()=>{
      await welcome.click('#asStudent');await welcome.waitForSelector('#register:not([hidden])');
      await register(welcome,'asha@college.edu','battery staple 101');await welcome.waitForTimeout(800);
      assert.equal(await welcome.textContent('#who'),'','registered without consent');
      await welcome.check('#consent');const right=code;code='WRONG234';await register(welcome,'asha@college.edu','battery staple 101');
      await welcome.waitForFunction(()=>/Wrong join code/.test(document.querySelector('#message').textContent));code=right;
      await register(welcome,'asha@gmail.com','battery staple 101');
      await welcome.waitForFunction(()=>/college email/.test(document.querySelector('#message').textContent));await shot(welcome,'register');
      await register(welcome,'asha@college.edu','battery staple 101');await welcome.waitForFunction(()=>document.querySelector('#who').textContent.includes('Asha'));
      const kept=await popup.evaluate(async()=>JSON.stringify([await chrome.storage.local.get(null),await chrome.storage.session.get(null)]));
      assert.ok(!kept.includes('battery staple'),'the password is kept in the browser');assert.equal(await welcome.inputValue('#password'),'');
    });
    await check('outside a test the student can sign out and in again',async()=>{
      await welcome.click('#signOut');await welcome.waitForSelector('#signin:not([hidden])');
      await welcome.fill('#loginEmail','asha@college.edu');await welcome.fill('#loginPassword','wrong password');await welcome.click('#loginBtn');
      await welcome.waitForFunction(()=>/Wrong email or password/.test(document.querySelector('#message').textContent));
      await welcome.fill('#loginPassword','battery staple 101');await welcome.click('#loginBtn');await welcome.waitForSelector('#signOut:not([hidden])');
    });
    await check('list, details, dashboard, course, result, solution and playground pages show nothing',async()=>{
      for(const p of ['/login','/dashboard','/exams','/assessments','/practice','/course/7','/assessments/42','/assessments/42/result','/solutions/5','/problems/9']){await site.goto(SITE+p);await nothing();}
      await site.goto(SITE+'/dashboard');await site.click('#open');await site.click('#start');await nothing();assert.equal(await mode(),'block');
    });
    await check('the same questions on look-alike hosts are not the platform',async()=>{
      for(const u of ['https://evil-seedingminds.in/user/assessment/attempt/1','https://student.seedingminds.in.evil.com/user/assessment/attempt/1','https://student.seedingminds.in@evil.com/user/assessment/attempt/1']){
        await site.goto(u);await questions('Question 1 of 3');await nothing();}
    });
    let first;
    await check('Start and the attempt address show nothing; the panel and lock come with the question',async()=>{
      await site.goto(SITE+'/dashboard');await site.click('#paper');await nothing();
      await site.click('#start');await site.waitForURL(/\/attempt\/81$/);await nothing(site,1500);first=site.url();
      await until(async()=>(await locked())?.engaged,'tab lock',20000);await questions('Question 1 of 3');
      const p=await drawer();await p.waitForFunction(()=>/Test in progress/.test(document.querySelector('#status').textContent));
      assert.equal(await mode(),'exam');assert.equal(await p.locator('#welcome').isHidden(),true,'welcome board in the panel');
      assert.equal(await p.locator('#signOut').isHidden(),true);const r=await send({type:'logout'});assert.equal(r.ok,false);assert.match(r.error,/after your test/);
      await until(async()=>await cell(4)==='in test','admin shows the test');assert.equal(await desk.isDisabled('#clear'),true);await shot(site,'in-test');
    });
    await check('the panel stays while the next question loads',async()=>{
      await site.evaluate(()=>{window.gone=0;new MutationObserver(()=>{if(!document.querySelector('promptguard-panel'))gone++}).observe(document.documentElement,{childList:true,subtree:true})});
      await site.click('#next');await questions('Question 2 of 3');await site.waitForTimeout(1500);
      assert.equal(await site.evaluate(()=>window.gone),0,'the panel went away');assert.equal(await inTest(),true);
    });
    await check('a prompt in the panel chatbot is counted on the server',async()=>{
      const p=await drawer();
      // Headless Chrome's full screen is 800px wide while the page is drawn 1280px wide, so a mouse cannot reach the drawer. Click it directly.
      await p.evaluate(()=>document.querySelector('#botList button').click());await p.waitForSelector('#chatFrames iframe',{timeout:10000});
      await p.evaluate(u=>{document.querySelector('#chatFrames iframe').src=u},chatUrl);
      let frame;await until(async()=>(frame=site.frames().find(f=>f.url()===chatUrl))&&await frame.locator('#t').count()===1,'chat frame',15000);
      await site.waitForTimeout(1000);await frame.fill('#t','question one');await frame.press('#t','Enter');
      await until(async()=>await used()===1,'counted',10000);await until(async()=>await cell(6)==='1','admin count');
    });
    await check('another address, a new tab or closing the tab does not end the test',async()=>{
      await site.goto(SITE+'/dashboard');await drawer();await site.waitForTimeout(10000);assert.equal(await inTest(),true,'a typed address ended the test');
      const l=await locked();await popup.evaluate(([t,u])=>chrome.tabs.update(t,{url:u}),[l.tabId,'https://evil-seedingminds.in/']);
      await until(()=>site.url().startsWith(SITE),'sent back',15000);
      const count=(await tabs()).length;await popup.evaluate(()=>chrome.tabs.create({}));await until(async()=>(await tabs()).length===count,'new tab closed',15000);
      const before=await locked();await site.close();
      await until(async()=>{const n=await locked();return n&&n.tabId!==before.tabId&&(await tabs()).some(t=>t.id===n.tabId&&t.url.startsWith(SITE))},'test reopened',20000);
      await until(()=>site=context.pages().find(p=>p.url().startsWith(SITE)),'reopened page',10000);
      await drawer();assert.equal(await inTest(),true);assert.equal(await used(),1);
    });
    await check('reloading keeps the count; submitting one answer does not end the test',async()=>{
      await site.goto(first);await drawer();await site.reload();await drawer();assert.equal(await used(),1);
      await questions('Question 1 of 3');await site.click('#one');await site.waitForTimeout(2500);assert.equal(await inTest(),true);
    });
    await check('submitting the test removes the panel, lock and blocking',async()=>{
      await site.click('#finish');await released();await until(async()=>await cell(4)==='ready','admin shows the test over');
      const ai=await context.newPage();await ai.goto(chatUrl);await ai.fill('#t','after the test');await ai.press('#t','Enter');assert.equal(await ai.evaluate(()=>sent.length),1);await ai.close();
      await site.goBack();await questions('Question 1 of 3');await nothing();
    });
    let other;
    await check('a new attempt starts with fresh limits',async()=>{
      other=await context.newPage();await other.goto(SITE+'/dashboard');await startTest();await drawer();assert.match(site.url(),/\/attempt\/82$/);assert.equal(await used(),0);
    });
    await check('Release in the admin panel frees a stuck student, and the question still on screen does not begin the test again',async()=>{
      await until(async()=>await cell(4)==='in test','admin shows the test');await desk.click('button[aria-label="Release Asha Rao from the test"]');
      await released();await site.waitForTimeout(12000);assert.equal(await inTest(),false,'the released test began again');await other.close();
    });
    await check('going back to the questions of an attempt begins it again, with the count it already had',async()=>{
      await site.goto(SITE+'/dashboard');await site.waitForTimeout(1500);
      await site.goto(first);await until(async()=>(await locked())?.engaged,'tab lock',20000);await drawer();await until(async()=>await used()===1,'count restored',20000);
    });
    await check('Reset login during a test signs the device out; AI stays blocked until the student is back',async()=>{
      await until(async()=>await cell(4)==='in test','admin shows the test');await desk.click('button[aria-label="Unlock the screen of Asha Rao"]');await until(async()=>!(await locked())?.engaged,'unlocked');
      await desk.click('button[aria-label="Reset the login of Asha Rao"]');await until(async()=>await cell(3)==='','account erased');
      await until(async()=>!(await send({type:'panel-state'})).joined,'signed out');
      const ai=await context.newPage();await assert.rejects(ai.goto(chatUrl,{timeout:8000}),/ERR_BLOCKED_BY_CLIENT/);
      await site.bringToFront();const p=await drawer();await p.waitForSelector('#signin:not([hidden])');assert.match(await p.textContent('#detail'),/blocked until you sign in/);
      await p.click('#toRegister');await p.check('#consent');await register(p,'asha@college.edu','battery staple 102');
      await p.waitForFunction(()=>document.querySelector('#who').textContent.includes('Asha'));assert.equal(await inTest(),true);assert.equal(await used(),1);
      await until(async()=>{await ai.goto(chatUrl,{timeout:8000});return true},'allowed chatbot open again',20000);
      await assert.rejects(ai.goto('https://claude.ai/new',{timeout:8000}),/ERR_BLOCKED_BY_CLIENT/);await ai.close();
      await desk.click('button[aria-label="Release Asha Rao from the test"]');await released();
    });
    await check('a coding test without an attempt number begins when the problem appears',async()=>{
      await site.goto(SITE+'/practice/5');await nothing();await startCoding();const p=await drawer();
      await p.waitForFunction(()=>/Test in progress/.test(document.querySelector('#status').textContent));assert.equal(await used(),0);
    });
    await check('a Submit click made by the page does not end it',async()=>{
      await site.evaluate(()=>document.querySelector('#finish').click());await site.waitForTimeout(10000);assert.equal(await inTest(),true);
      await site.goto(SITE+'/practice/5');await startCoding();
    });
    await check('pressing End Test ends it, and the next test on the same website is noticed at once',async()=>{
      await site.click('#finish');await released();await site.goto(SITE+'/practice/5');await startCoding();await drawer();
      await site.click('#finish');await released();
    });
    // One prompt's worth of usage, reported the way the content script reports it.
    const spend=async()=>{const n=await used();await welcome.evaluate(()=>chrome.runtime.sendMessage({type:'exam-record',length:5}));await until(async()=>await used()===n+1,'prompt counted',10000);};
    const stillInTest=async(why,ms=10000)=>{await site.waitForTimeout(ms);assert.equal(await inTest(),true,why);assert.equal((await locked())?.engaged,true,why);};
    let kept;
    await check('words saying the test is over end nothing unless Submit was pressed',async()=>{
      await site.goto(SITE+'/practice/5');await startCoding();await drawer();await questions('Two Sum');await spend();await spend();kept=await used();
      await site.evaluate(()=>{document.querySelector('#root').innerHTML='<p>Test submitted successfully</p>'});await stillInTest('the wording alone ended the test');
    });
    await check('what the student types in the code editor cannot end the test',async()=>{
      await site.goto(SITE+'/practice/5');await startCoding();await questions('Two Sum');
      await site.evaluate(()=>{document.querySelector('.monaco-editor').textContent='# your score 1 - test submitted successfully'});await site.click('#one');
      await stillInTest('a typed comment ended the test');assert.equal(await used(),kept);
    });
    await check('submitting one answer, then typing another address or following a link to a report, neither ends the test nor gives new limits',async()=>{
      await site.goto(SITE+'/practice/5');await startCoding();await questions('Two Sum');await site.click('#one');
      await site.goto(SITE+'/dashboard');await stillInTest('a typed address ended the test');
      await site.click('#reports');await site.waitForURL(/\/reports\/report$/);await stillInTest('a link to a report ended the test',5000);assert.equal(await used(),kept);
      await site.goto(SITE+'/practice/5');await startCoding();await questions('Two Sum');await site.click('#finish');await released();
      // The list page is not a result page, so this test keeps what it had spent.
      await site.goto(SITE+'/practice/5');await startCoding();await until(async()=>await used()===kept,'count kept',20000);
      await site.click('#finish');await released();
    });
    await check('cancelling the Submit dialog, leaving and pressing Back begins the same attempt again with its count',async()=>{
      await site.goto(SITE+'/dashboard');await startTest();await questions('Question 1 of 3');await drawer();await spend();
      await site.evaluate(()=>{localStorage.ask='1'});await site.click('#finish');await site.waitForTimeout(1500);assert.equal(await inTest(),true);
      await site.evaluate('go("/dashboard")');await released();
      await site.goBack();await until(async()=>(await locked())?.engaged,'tab lock again',20000);await until(async()=>await used()===1,'count restored',20000);
      await questions('Question 1 of 3');await site.evaluate(()=>{delete localStorage.ask});await site.click('#finish');await released();
    });
    await check('after Release on a test without numbers, leaving and coming back is noticed',async()=>{
      await site.goto(SITE+'/practice/5');await startCoding();await until(async()=>await cell(4)==='in test','admin shows the test');
      await desk.click('button[aria-label="Release Asha Rao from the test"]');await released();await site.waitForTimeout(5000);assert.equal(await inTest(),false);
      await site.goto(SITE+'/dashboard');await site.goto(SITE+'/practice/5');await startCoding();
      await desk.click('button[aria-label="Release Asha Rao from the test"]');await released();
    });
    await check('Release reaches a device that Reset login signed out during a test',async()=>{
      await site.goto(SITE+'/dashboard');await startTest();await drawer();await until(async()=>await cell(4)==='in test','admin shows the test');
      await desk.click('button[aria-label="Reset the login of Asha Rao"]');await until(async()=>{await send({type:'tick'});return !(await send({type:'panel-state'})).joined},'signed out');
      assert.equal(await inTest(),true);await desk.click('button[aria-label="Release Asha Rao from the test"]');
      await until(async()=>{await send({type:'tick'});return !await inTest()},'released while signed out');await released();
    });
    await check('Remove all students erases the account and signs the device out',async()=>{
      await until(async()=>!await desk.isDisabled('#clear'),'clear enabled');await desk.click('#clear');await until(async()=>await desk.locator('#students tr').count()===0,'table empty');
      await until(async()=>{await send({type:'tick'});return !(await send({type:'panel-state'})).joined},'signed out');
      assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir,'data','state.json'),'utf8')).accounts,{});
    });
  }finally{
    if(student)await student.close();server.close();server.closeAllConnections();chatServer.close();chatServer.closeAllConnections();fs.rmSync(dir,{recursive:true,force:true});
    console.log(`\n${passed} passed, ${failed} failed`);process.exitCode=failed?1:0;
  }
})();
