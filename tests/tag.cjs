/* End to end: the exam tag, Start buttons and test-like addresses of earlier versions no longer begin
   anything. Only a test question on a listed platform website does. node tests/tag.cjs */
const launch=require('./browser.cjs'), createServer=require('../server/server.js');
const assert=require('node:assert/strict'), fs=require('node:fs'), os=require('node:os'), path=require('node:path'), {execFileSync}=require('node:child_process');
(async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'pg-tag-'));let passed=0,failed=0,student;
  const server=createServer({dataDir:path.join(dir,'data'),password:'correct-horse-1',log:()=>{}});
  await new Promise(r=>server.listen(0,'127.0.0.1',r));const admin=`http://127.0.0.1:${server.address().port}`;
  execFileSync(process.execPath,[path.join(__dirname,'..','server','pack.js'),admin,path.join(dir,'ext')]);
  const check=async(name,fn)=>{try{await fn();passed++;console.log('PASS '+name)}catch(e){failed++;console.log('FAIL '+name+' :: '+e.message.split('\n').slice(0,6).join(' | '))}};
  const until=async(fn,what,ms=45000)=>{const end=Date.now()+ms;for(;;){try{if(await fn())return}catch{}if(Date.now()>end)throw Error('timed out: '+what);await new Promise(r=>setTimeout(r,500))}};
  try{
    student=await launch(path.join(dir,'ext'),{student:true});const {context,popup,id}=student;
    const panelOf=page=>page.frames().find(f=>f.url().startsWith(`chrome-extension://${id}/panel.html`));
    const send=m=>popup.evaluate(x=>chrome.runtime.sendMessage(x),m);
    const locked=()=>popup.evaluate(async()=>(await chrome.storage.local.get('lock')).lock);
    const teacher=await context.browser().newContext();const desk=await teacher.newPage();
    const question='<h2>Question 1 of 2</h2><p>Which is a prime number?</p><label><input type="radio" name="a">4</label><label><input type="radio" name="a">7</label><button type="button">Next</button>';
    const tagged=`<meta name="ai-exam" content="MTI3LjAuMC4x.forged"><h1>Unit test</h1><button type="button" data-exam-start>Start Test</button>`;
    const page=body=>r=>r.fulfill({contentType:'text/html',body:`<!doctype html><meta charset=utf-8><title>Portal</title>${body}`});
    await context.route(admin+'/old/tagged',page(tagged));
    await context.route(admin+'/exam/attempt/1',page('<h1>Instructions</h1><p>This test has 20 questions.</p><button type="button">Start Test</button>'));
    await context.route('https://quiz.example.test/**',page(question));
    await context.route(admin+'/course/test',page(`<button type="button" id="go">Start Test</button><div id="body"></div><script>go.onclick=()=>{body.innerHTML='${question}';go.remove()}</script>`));
    await check('the examiner saves the platform and the student registers',async()=>{
      await desk.goto(admin);await desk.fill('#password','correct-horse-1');await desk.click('#login button');await desk.waitForSelector('#app:not([hidden])');
      await desk.fill('#platforms','127.0.0.1');await desk.fill('#collegeDomains','college.edu');await desk.click('#saveExam');
      await desk.waitForFunction(()=>document.querySelector('#status').textContent==='Setup saved');
      await popup.goto(`chrome-extension://${id}/popup.html`);await popup.waitForURL(/panel\.html/);await until(async()=>popup.locator('#register').isVisible(),'register form');
      await popup.fill('#name','Asha Rao');await popup.fill('#college','City College');await popup.fill('#email','asha@college.edu');await popup.fill('#studentId','S-101');
      await popup.fill('#password','battery staple 101');await popup.fill('#joinCode',(await desk.textContent('#joinCode')).trim());await popup.check('#consent');await popup.click('#registerBtn');
      await popup.waitForFunction(()=>document.querySelector('#who').textContent.includes('Asha'));
    });
    const exam=await context.newPage();
    const nothing=async()=>{
      await exam.waitForTimeout(2500);assert.equal(await exam.locator('promptguard-panel').count(),0,'panel showing');
      assert.equal(await locked(),undefined,'locked');assert.notEqual((await send({type:'get-policy'})).settings.mode,'exam');
    };
    await check('an exam tag and its Start button do nothing',async()=>{
      await exam.goto(admin+'/old/tagged');await nothing();await exam.click('[data-exam-start]');await nothing();
    });
    await check('a test-like address with a Start button and no question does nothing',async()=>{
      await exam.goto(admin+'/exam/attempt/1');await exam.click('text=Start Test');await nothing();
    });
    await check('a question on a website the examiner did not list does nothing',async()=>{
      await exam.goto('https://quiz.example.test/test/1');await nothing();
    });
    await check('once a question is on screen on a listed website, the panel, lock and limits begin',async()=>{
      await exam.goto(admin+'/course/test');await nothing();await exam.click('#go');
      await until(()=>panelOf(exam),'panel frame');await until(async()=>(await locked())?.engaged,'tab lock');
      assert.equal((await send({type:'get-policy'})).settings.mode,'exam');
    });
  }finally{
    if(student)await student.close();server.close();server.closeAllConnections();fs.rmSync(dir,{recursive:true,force:true});
    console.log(`\n${passed} passed, ${failed} failed`);process.exitCode=failed?1:0;
  }
})();
