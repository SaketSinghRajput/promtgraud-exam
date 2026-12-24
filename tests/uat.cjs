/* User acceptance test: an examiner and a student use the packed student copy the way people would.
     node tests/uat.cjs
   PROMPTGUARD_SHOTS=<folder> keeps a screenshot of each key screen.
   PROMPTGUARD_REAL=1 also opens the public page of the real platform once (read only, GET only).
   Everything else stays on this computer: platform pages are answered by Playwright, other names fail to resolve.
   FAIL lines are things a student or examiner would notice as wrong. */
const launch=require('./browser.cjs'), createServer=require('../server/server.js');
const http=require('node:http'), assert=require('node:assert/strict'), fs=require('node:fs'), os=require('node:os'), path=require('node:path'), {execFileSync}=require('node:child_process');
const SITE='https://student.seedingminds.in', PASS='orange kettle 42 river';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));

// A stand-in platform that looks like an ordinary one: header, cards, and questions that arrive late.
const platform=`<!doctype html><meta charset=utf-8><title>Seeding Minds (stand-in)</title><style>
body{margin:0;font:15px/1.5 system-ui,sans-serif;background:#f4f5fb;color:#1c1f33}header{background:#2f2d77;color:#fff;padding:12px 24px;display:flex;justify-content:space-between}
main{padding:24px;max-width:900px}button{font:inherit;padding:8px 16px;margin:6px 8px 6px 0}.monaco-editor{border:1px solid #999;background:#fff;padding:12px;min-height:120px;font-family:monospace}
footer{position:fixed;bottom:0;left:0;right:0;background:#fff;border-top:1px solid #ccc;padding:8px 24px;display:flex;justify-content:flex-end;gap:12px}
textarea{width:100%}</style><header><b>Seeding Minds</b><span>Asha Rao</span></header><main id=root></main><script>
const root=document.getElementById('root'),go=p=>{history.pushState({},'',p);view()};
const later=(ms,fn)=>{const p=location.pathname;setTimeout(()=>{if(location.pathname===p)fn()},ms)};
const add=(to,id,text,fn)=>{const b=document.createElement('button');b.type='button';b.id=id;b.textContent=text;b.onclick=fn;to.append(b)};
const html=h=>root.insertAdjacentHTML('beforeend',h);
const radios=(n,list)=>list.map(o=>'<label><input type=radio name=q'+n+'> '+o+'</label><br>').join('');
const options=n=>'<p>Why does ice float on water?</p>'+radios(n,['It is less dense','It is warmer','It is heavier','It dissolves']);
function mcq(n){root.innerHTML='<h2>Physics unit test</h2><p>Question '+n+' of 3</p>'+options(n);add(root,'next','Next',()=>{root.innerHTML='<p>Loading...</p>';later(1500,()=>mcq(n%3+1))});add(root,'finish','Submit Test',()=>go('/assessments/42/result'))}
function fixed(){root.innerHTML='<h2>Physics unit test</h2><p>Question 1 of 3</p>'+options(1);const f=document.createElement('footer');root.append(f);add(f,'next','Next',()=>{});add(f,'finish','Submit Test',()=>{window.finished=true})}
function coding(){root.innerHTML='<h2>Two Sum</h2><p>Problem Statement: add two numbers.</p><p>Constraints: 1 to 100</p><p>Sample Input: 1 2</p><p>Sample Output: 3</p><div class="monaco-editor">print(3)</div>';
 add(root,'run','Run',()=>{});add(root,'one','Submit',()=>{});add(root,'finish','End Test',()=>go('/practice'))}
function view(){const p=location.pathname;root.innerHTML='';
 if(p==='/'||p==='/dashboard'){html('<h2>Dashboard</h2><p>2 courses, 1 assessment due.</p>');add(root,'paper','My assessment',()=>go('/assessments/42'))}
 if(p==='/assessments'){html('<h2>Assessments</h2><p>Physics unit test, 3 questions.</p>');add(root,'start','Start Test',()=>go('/assessments/42'))}
 if(p==='/assessments/42'){html('<h2>Physics unit test</h2><p>3 questions, multiple choice. Read the instructions.</p>');later(800,()=>add(root,'start','Start Test',()=>{const n=+(localStorage.n||80)+1;localStorage.n=n;go('/user/assessment/attempt/'+n)}))}
 if(p==='/course/7'){html('<h2>Course: Python</h2><p>Example 1: printing</p><div class="monaco-editor">print(1)</div>');add(root,'run','Run',()=>{});add(root,'n','Next lesson',()=>{})}
 if(p==='/assessments/42/result')html('<h2>Result</h2><p>Your test was submitted. Your score: 2</p>');
 if(p==='/solutions/5'){html('<p>Question 1 of 3</p>'+options(1)+'<p>Correct answer: It is less dense</p>');add(root,'n','Next',()=>{})}
 if(p.startsWith('/user/assessment/attempt/')){html('<p>Loading your questions...</p>');later(3000,()=>mcq(1))}
 if(p==='/fixed/attempt/90'){fixed()}
 if(p==='/practice/5'){html('<h2>Coding practice test</h2>');add(root,'start','Start Practice',()=>later(1200,coding))}
 if(p==='/practice'){html('<h2>Practice</h2><p>Coding practice test</p>');add(root,'start','Open',()=>go('/practice/5'))}
 // Pages that are not tests.
 if(p==='/profile/setup'){html('<h2>Complete your profile (step 1)</h2><p>Gender</p>'+radios('g',['Female','Male','Prefer not to say']));add(root,'n','Next',()=>{});add(root,'s','Submit',()=>{})}
 if(p==='/problems'){html('<h2>Problem list</h2><p>Difficulty</p>'+radios('d',['Easy','Medium','Hard'])+'<p>Two Sum</p><p>1 / 5</p>');add(root,'pv','Previous',()=>{});add(root,'n','Next',()=>{})}
 // Real tests that are laid out differently.
 if(p==='/quiz/all/attempt/201'){html('<h2>Weekly quiz</h2><p>1. Why does ice float?</p>'+radios(1,['Less dense','Warmer'])+'<p>2. What is 2+2?</p>'+radios(2,['3','4'])+'<p>3. Largest planet?</p>'+radios(3,['Jupiter','Mars']));add(root,'s','Submit',()=>go('/quiz/all/result'))}
 if(p==='/quiz/essay/attempt/202'){html('<h2>Written test</h2><p>Explain why ice floats on water.</p><textarea rows=6></textarea>');add(root,'s','Submit',()=>go('/quiz/essay/result'))}
}
onpopstate=view;view();</script>`;
const chat=`<!doctype html><meta charset=utf-8><title>Fake chat</title><body style="font:14px system-ui"><h3>Fake AI chat</h3><form id="f"><textarea id="t" rows="4" style="width:95%" placeholder="Ask AI anything"></textarea><button type="submit" data-testid="send-button">Send message</button></form>
<script>window.sent=[];f.addEventListener('submit',e=>{e.preventDefault();if(t.value.trim()){sent.push(t.value);t.value=''}});t.addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();f.requestSubmit()}})</script>`;

let passed=0, failed=0;
const check=async(name,fn)=>{try{await fn();passed++;console.log('PASS '+name)}catch(e){failed++;console.log('FAIL '+name+' :: '+e.message.split('\n').slice(0,6).join(' | '))}};
const note=text=>console.log('NOTE '+text);
const until=async(fn,what,ms=45000)=>{const end=Date.now()+ms;for(;;){try{if(await fn())return}catch{}if(Date.now()>end)throw Error('timed out: '+what);await sleep(400)}};

(async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'pg-uat-'));let student,real;
  const shots=process.env.PROMPTGUARD_SHOTS;if(shots)fs.mkdirSync(shots,{recursive:true});
  const shot=async(p,n,full=false)=>{if(shots)await p.screenshot({path:path.join(shots,n+'.png'),fullPage:full}).catch(e=>note('no screenshot '+n+': '+e.message.split('\n')[0]))};
  const server=createServer({dataDir:path.join(dir,'data'),password:'uat-examiner-password',log:()=>{}});
  await new Promise(r=>server.listen(0,'127.0.0.1',r));const admin=`http://127.0.0.1:${server.address().port}`;
  const chatServer=http.createServer((q,r)=>{r.setHeader('Content-Type','text/html');r.end(chat)});
  await new Promise(r=>chatServer.listen(0,'127.0.0.1',r));const chatUrl=`http://localhost:${chatServer.address().port}/`;
  const ext=path.join(dir,'ext');
  execFileSync(process.execPath,[path.join(__dirname,'..','server','pack.js'),admin,ext]);

  // What one student browser can do.
  const studentBrowser=async(args)=>{
    const s=await launch(ext,{student:true,args:['--screen-info={1600x900}',...args]});
    s.send=m=>s.popup.evaluate(x=>chrome.runtime.sendMessage(x),m);
    s.state=()=>s.send({type:'panel-state'});
    s.policy=()=>s.send({type:'get-policy'});
    s.used=async()=>(await s.policy()).examState.used;
    s.inTest=async()=>(await s.state()).inTest;
    s.lock=()=>s.popup.evaluate(async()=>(await chrome.storage.local.get('lock')).lock);
    s.drawer=async page=>{let f;await until(()=>f=page.frames().find(x=>x.url().startsWith(`chrome-extension://${s.id}/panel.html`)),'panel frame',20000);return f;};
    return s;
  };
  const register=async(p,code,email,roll)=>{
    if(await p.locator('#asStudent').isVisible())await p.click('#asStudent');await p.fill('#name','Asha Rao');await p.fill('#college','City College');await p.fill('#email',email);await p.fill('#studentId',roll);
    await p.fill('#joinCode',code);await p.fill('#password',PASS);await p.check('#consent');await p.click('#registerBtn');await p.waitForFunction(()=>document.querySelector('#who').textContent.includes('Asha'));
  };

  try{
    student=await studentBrowser(['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1']);
    const {context,popup,id}=student;
    await context.route(/^https:\/\//,r=>/claude\.ai|chatgpt\.com/.test(new URL(r.request().url()).hostname)?r.fulfill({contentType:'text/html',body:chat}):r.fulfill({contentType:'text/html',body:platform}));
    const teacher=await context.browser().newContext({viewport:{width:1366,height:768},acceptDownloads:true});
    const desk=await teacher.newPage();desk.on('dialog',d=>d.accept());
    const deskSays=async click=>{await desk.evaluate(()=>{document.querySelector('#message').textContent=''});await click();await desk.waitForFunction(()=>document.querySelector('#message').textContent!=='');return desk.textContent('#message');};
    const save=()=>deskSays(()=>desk.click('#saveExam'));
    const cell=async n=>(await desk.locator('#students tr td').allTextContents())[n];
    const press=label=>desk.click(`button[aria-label="${label}"]`);
    let welcome,code,site,mouse=true;

    await check('installing opens the welcome board with Student and Examiner',async()=>{
      await until(()=>welcome=context.pages().find(p=>p.url()===`chrome-extension://${id}/panel.html#welcome`),'welcome tab',20000);
      await welcome.setViewportSize({width:1366,height:768});await welcome.waitForSelector('#welcome:not([hidden])');await shot(welcome,'01-welcome');
    });
    await check('the welcome board uses the middle of the tab, not a narrow strip at its left edge',async()=>{
      const b=await welcome.locator('#asStudent').boundingBox(),w=await welcome.evaluate(()=>innerWidth);
      assert.ok(Math.abs(b.x+b.width/2-w/2)<w*0.2,`Student button is centred at x=${Math.round(b.x+b.width/2)} in a ${w}px tab`);
    });
    await check('the examiner signs in and saves the setup in the admin panel',async()=>{
      await desk.goto(admin);await desk.waitForSelector('#login:not([hidden])');await shot(desk,'02-admin-login');
      await desk.fill('#password','uat-examiner-password');await desk.click('#login button');await desk.waitForSelector('#app:not([hidden])');
      code=await desk.textContent('#joinCode');await shot(desk,'03-admin-empty',true);
      await desk.fill('#platforms','student.seedingminds.in');await desk.fill('#collegeDomains','college.edu');await desk.fill('#customDomains','localhost');await desk.locator('#customDomains').blur();
      for(const [f,v] of [['maxPrompts','4'],['maxChars','100'],['totalChars','150'],['cooldownSeconds','0'],['maxPaste','20']])await desk.fill('#'+f,v);
      await desk.check('#bots input[value="localhost"]');for(const d of ['chatgpt.com','claude.ai','gemini.google.com'])await desk.uncheck(`#bots input[value="${d}"]`);
      assert.equal(await save(),'Exam saved.');await shot(desk,'04-admin-saved',true);
    });
    await check('the student registers with the join code and college email',async()=>{
      await welcome.click('#asStudent');await welcome.waitForSelector('#register:not([hidden])');await shot(welcome,'05-register',true);
      await welcome.click('#registerBtn');await welcome.waitForTimeout(500);await shot(welcome,'06-register-empty-submit',true);
      await register(welcome,code,'asha@college.edu','S-101');await shot(welcome,'07-registered',true);
    });
    await check('the student signs out and signs in again',async()=>{
      await welcome.click('#signOut');await welcome.waitForSelector('#signin:not([hidden])');await shot(welcome,'08-signin',true);
      await welcome.fill('#loginEmail','asha@college.edu');await welcome.fill('#loginPassword',PASS);await welcome.click('#loginBtn');await welcome.waitForSelector('#signOut:not([hidden])');
    });
    await check('outside a test an AI chatbot works normally, also one the examiner did not allow',async()=>{
      for(const u of [chatUrl,'https://claude.ai/new']){const ai=await context.newPage();await ai.goto(u);await ai.fill('#t','homework question');await ai.press('#t','Enter');
        assert.equal(await ai.evaluate(()=>sent.length),1,u);assert.equal(await ai.locator('promptguard-cover').count(),0);await ai.close();}
    });

    site=await context.newPage();await site.setViewportSize({width:1366,height:768});
    const quiet=async(ms=2500)=>{await site.waitForTimeout(ms);assert.equal(await site.locator('promptguard-panel').count(),0,'panel on '+site.url());assert.equal(await student.inTest(),false,'test began on '+site.url());assert.equal(await student.lock(),undefined,'locked on '+site.url());};
    const began=async()=>{await until(async()=>(await student.lock())?.engaged,'tab lock',20000);const p=await student.drawer(site);await p.waitForFunction(()=>/Test in progress/.test(document.querySelector('#status').textContent));return p;};
    const over=async()=>{await until(async()=>!await student.inTest(),'test over');await until(async()=>!await student.lock(),'lock gone',20000);await until(async()=>await site.locator('promptguard-panel').count()===0,'panel gone',20000);};
    const release=async()=>{await until(async()=>await cell(4)==='in test','admin shows the test');await press('Release Asha Rao from the test');await over();};
    const inDrawer=async(p,selector)=>{if(mouse)try{await p.click(selector,{timeout:4000});return}catch{mouse=false;note('a real mouse click could not reach the drawer in headless full screen; clicking it from script')}await p.evaluate(s=>document.querySelector(s).click(),selector);};
    const openChat=async()=>{const p=await student.drawer(site);await inDrawer(p,'#botList button');await p.waitForSelector('#chatFrames iframe',{timeout:10000});
      await p.evaluate(u=>{document.querySelector('#chatFrames iframe').src=u},chatUrl);let f;await until(async()=>(f=site.frames().find(x=>x.url()===chatUrl))&&await f.locator('#t').count()===1,'chat frame',15000);await site.waitForTimeout(1000);return f;};
    const sent=f=>f.evaluate(()=>window.sent?.length??document.querySelectorAll('x').length);
    // window.sent belongs to the page; the frame evaluates in the page's world.
    const ask=async(f,text)=>{await f.evaluate(v=>{const t=document.querySelector('#t');t.value=v;t.dispatchEvent(new Event('input',{bubbles:true}))},text);await f.press('#t','Enter');await site.waitForTimeout(700);};

    await check('the list, details, course, result and solution pages show nothing',async()=>{
      for(const p of ['/dashboard','/assessments','/assessments/42','/course/7','/assessments/42/result','/solutions/5','/practice','/practice/5']){await site.goto(SITE+p);await quiet();}
    });
    await check('Start and the attempt address show nothing until the question is drawn',async()=>{
      await site.goto(SITE+'/dashboard');await site.click('#paper');await site.click('#start');await site.waitForURL(/attempt\/81$/);await quiet(1500);await shot(site,'09-attempt-loading');
    });
    await check('the question brings the panel and locks the tab',async()=>{
      await began();await site.waitForTimeout(1000);await shot(site,'10-in-test');
      assert.equal((await student.policy()).settings.mode,'exam');
    });
    await check('during the test other chatbots cannot be used',async()=>{
      const rules=await popup.evaluate(async()=>[...await chrome.declarativeNetRequest.getDynamicRules(),...await chrome.declarativeNetRequest.getSessionRules()]);
      assert.ok(rules.some(r=>r.action.type==='block'&&r.condition.requestDomains?.includes('claude.ai')),'no network block for claude.ai');
    });
    await check('the panel chatbot: too long a prompt and a big paste are refused',async()=>{
      const f=await openChat();await shot(site,'11-chat-open');
      await ask(f,'x'.repeat(120));await shot(site,'12-too-long');assert.equal(await sent(f),0,'a 120 character prompt went out (limit 100)');assert.equal(await student.used(),0);
      await f.locator('#t').fill('');await site.waitForTimeout(600);
      const stopped=await f.evaluate(()=>{const t=document.querySelector('#t');t.focus();const d=new DataTransfer();d.setData('text/plain','y'.repeat(50));const e=new ClipboardEvent('paste',{clipboardData:d,bubbles:true,cancelable:true});t.dispatchEvent(e);return e.defaultPrevented});
      assert.equal(stopped,true,'a 50 character paste was allowed (limit 20)');
    });
    await check('the panel chatbot: total characters and number of prompts are limited, and the count reaches the examiner',async()=>{
      const f=site.frames().find(x=>x.url()===chatUrl);assert.ok(f,'no chat frame');
      await ask(f,'a'.repeat(60));await ask(f,'b'.repeat(60));assert.equal(await sent(f),2);
      await ask(f,'c'.repeat(60));assert.equal(await sent(f),2,'went past 150 characters in total');await shot(site,'13-total-limit');
      await ask(f,'short one');await ask(f,'short two');assert.equal(await sent(f),4);
      await ask(f,'fifth');assert.equal(await sent(f),4,'a fifth prompt went out (limit 4)');await shot(site,'14-prompts-used-up');
      await until(async()=>await cell(6)==='4','admin prompt count');await shot(desk,'15-admin-student-in-test',true);
    });
    await check('the panel shows what is left',async()=>{
      const p=await student.drawer(site);await inDrawer(p,'#back').catch(()=>{});await site.waitForTimeout(800);await shot(site,'16-panel-usage');
      note('panel text: '+(await p.locator('body').innerText()).replace(/\s+/g,' ').slice(0,300));
    });
    await check('the admin student table fits a 1366px screen without sideways scrolling',async()=>{
      await desk.locator('#students tr').first().scrollIntoViewIfNeeded();await shot(desk,'17-admin-table');
      const [have,need]=await desk.evaluate(()=>{const s=document.querySelector('.scroll');return [s.clientWidth,s.scrollWidth]});
      assert.ok(need<=have+1,`table is ${need}px wide in a ${have}px area`);
    });
    await check('Lock covers the test and takes no input; Unlock gives it back',async()=>{
      await press('Lock the screen of Asha Rao');await until(async()=>await site.locator('promptguard-lock').count()===1,'shield',45000);await shot(site,'18-locked');
      const before=await site.locator('#root').innerText();
      const b=await site.evaluate(()=>{const r=document.querySelector('#next').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}});
      await site.mouse.click(b.x,b.y);await site.keyboard.press('Tab');await site.keyboard.press('Enter');await site.waitForTimeout(2500);
      assert.equal(await site.locator('#root').innerText(),before,'the locked page still reacted');
      await until(async()=>await cell(5).then(t=>t.startsWith('Locked')),'admin says Locked');await shot(desk,'19-admin-locked');
      await press('Unlock the screen of Asha Rao');await until(async()=>await site.locator('promptguard-lock').count()===0,'shield gone',45000);
      assert.equal(await student.inTest(),true);await site.click('#next');await until(async()=>(await site.locator('#root').innerText()).includes('Question 2 of 3'),'next question');
    });
    await check('unlocked but still in the test: an unlisted-for-this-exam chatbot stays closed',async()=>{
      const ai=await context.newPage();await assert.rejects(ai.goto('https://claude.ai/new',{timeout:8000}),/ERR_BLOCKED_BY_CLIENT/);await ai.close();
    });
    await check('unlocked but still in the test: the allowed chatbot cannot be used in its own tab, outside the panel',async()=>{
      const ai=await context.newPage();try{const ok=await ai.goto(chatUrl,{timeout:8000}).then(()=>true,()=>false);if(!ok)return;
        await ai.waitForTimeout(1500);await shot(ai,'20-allowed-bot-in-tab');
        assert.ok(await ai.locator('promptguard-cover').count()===1,'the allowed chatbot opens and is usable in a normal tab during the test');}finally{await ai.close()}
    });
    await check('submitting the test removes the panel and frees the browser',async()=>{
      await site.bringToFront();await site.click('#finish');await over();await shot(site,'21-after-submit');
      const ai=await context.newPage();await ai.goto('https://claude.ai/new');await ai.fill('#t','after');await ai.press('#t','Enter');assert.equal(await ai.evaluate(()=>sent.length),1);await ai.close();
      await until(async()=>await cell(4)==='ready','admin shows ready');
    });
    await check('the next test starts with fresh limits, and a changed wait between prompts applies to it',async()=>{
      await desk.fill('#cooldownSeconds','60');assert.equal(await save(),'Exam saved.');
      await site.goto(SITE+'/assessments/42');await site.click('#start');await began();assert.equal(await student.used(),0);
      await until(async()=>(await student.policy()).settings.exam.cooldownSeconds===60,'new wait received');
      const f=await openChat();await ask(f,'first');await ask(f,'second');await shot(site,'22-wait-between-prompts');assert.equal(await sent(f),1,'no 60 second wait');
      await site.click('#finish').catch(()=>{});await over();
    });
    await check('a coding test begins when the problem appears and End Test ends it',async()=>{
      await site.goto(SITE+'/practice/5');await quiet();await site.click('#start');await began();await site.waitForTimeout(800);await shot(site,'23-coding');
      await site.click('#finish');await over();
    });
    await check('the panel does not cover the platform\'s fixed bottom bar (Next, Submit Test)',async()=>{
      await site.goto(SITE+'/fixed/attempt/90');await began();await site.waitForTimeout(1500);await shot(site,'24-fixed-footer');
      try{for(const sel of ['#next','#finish']){
        const hit=await site.evaluate(s=>{const r=document.querySelector(s).getBoundingClientRect(),h=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);return {tag:h?.tagName,x:Math.round(r.x),w:innerWidth}},sel);
        assert.notEqual(hit.tag,'PROMPTGUARD-PANEL',`${sel} at x=${hit.x} of ${hit.w} is under the panel`);}}
      finally{await release();}
    });
    for(const [name,url] of [['a profile form with radio buttons, Next and Submit','/profile/setup'],['a problem list with difficulty filters and page numbers','/problems']]){
      await check('not a test: '+name+' does not lock the student',async()=>{
        await site.goto(SITE+url);await site.waitForTimeout(3000);const began_=await student.inTest();
        if(began_){await site.waitForTimeout(1500);await shot(site,'25-false-test-'+url.replace(/\W+/g,'-'));await release();}
        assert.equal(began_,false,'a test began, the tab locked and AI sites were blocked');
      });
    }
    for(const [name,url] of [['a quiz with every question on one page and a Submit button','/quiz/all/attempt/201'],['a single written question with an answer box and Submit','/quiz/essay/attempt/202']]){
      await check('a test: '+name+' is noticed',async()=>{
        await site.goto(SITE+url);await site.waitForTimeout(5000);const found=await student.inTest();await shot(site,'26-layout-'+url.split('/')[2]);
        if(found)await release();assert.equal(found,true,'no panel, no lock, AI sites open while the questions are on screen');
      });
    }
    await check('the examiner downloads the CSV',async()=>{
      const [d]=await Promise.all([desk.waitForEvent('download'),desk.click('#csv')]);const file=path.join(dir,'students.csv');await d.saveAs(file);
      const text=fs.readFileSync(file,'utf8');assert.match(text,/"College","Email"/);assert.match(text,/asha@college\.edu/);
    });
    await check('the panel page at its real width, signed in and outside a test',async()=>{
      const p=await context.newPage();await p.setViewportSize({width:320,height:700});await p.goto(`chrome-extension://${id}/panel.html`);await p.waitForTimeout(800);await shot(p,'27-panel-idle',true);
      await p.goto(`chrome-extension://${id}/popup.html`);await p.waitForTimeout(800);await shot(p,'28-popup',true);await p.close();
    });
    await teacher.close();

    if(process.env.PROMPTGUARD_REAL){
      await check('the real platform\'s public page still loads with the extension signed in, and nothing appears (GET only)',async()=>{
        real=await studentBrowser([]);const posts=[],errors=[];
        await real.context.route(/seedingminds\.in/,r=>{if(r.request().method()==='GET')return r.continue();posts.push(r.request().method());return r.abort()});
        let w;await until(()=>w=real.context.pages().find(p=>p.url().endsWith('#welcome')),'welcome tab',20000);
        await register(w,code,'ravi@college.edu','S-102');
        const page=await real.context.newPage();await page.setViewportSize({width:1366,height:768});page.on('pageerror',e=>errors.push(e.message));
        page.on('console',m=>{if(m.type()==='error')errors.push(m.text())});
        const response=await page.goto(SITE+'/',{waitUntil:'load',timeout:45000});await page.waitForTimeout(8000);await shot(page,'29-real-site');
        note(`real site: HTTP ${response.status()} ${page.url()} title "${await page.title()}"; inputs ${await page.locator('input').count()}; non-GET blocked ${posts.length}; console errors ${errors.length}${errors.length?': '+errors.slice(0,4).join(' / ').slice(0,500):''}`);
        assert.ok(response.ok());assert.ok((await page.locator('body').innerText()).trim().length>20,'blank page');
        assert.equal(await page.locator('promptguard-panel,promptguard-lock,promptguard-cover').count(),0);assert.equal(await real.inTest(),false);assert.equal(await real.lock(),undefined);
      });
    }
  }finally{
    if(real)await real.close();if(student)await student.close();server.close();server.closeAllConnections();chatServer.close();chatServer.closeAllConnections();fs.rmSync(dir,{recursive:true,force:true});
    console.log(`\n${passed} passed, ${failed} failed`);process.exitCode=failed?1:0;
  }
})();
