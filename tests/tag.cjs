/* End to end: an exam website found by its tag, with no exam link in the admin panel. node tests/tag.cjs */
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
    const teacher=await context.browser().newContext();const desk=await teacher.newPage();desk.on('dialog',d=>d.accept());
    let code,tagged;
    await check('examiner saves an exam without a link and copies the tag',async()=>{
      await desk.goto(admin);await desk.fill('#password','correct-horse-1');await desk.click('#login button');await desk.waitForSelector('#app:not([hidden])');
      await desk.fill('#title','Tagged test');await desk.fill('#maxPrompts','3');await desk.fill('#maxChars','100');
      const local=new Date(Date.now()+3600000-new Date().getTimezoneOffset()*60000).toISOString().slice(0,16);await desk.fill('#startAt',local);
      await desk.click('#saveExam');await desk.waitForFunction(()=>document.querySelector('#message').textContent==='Exam saved.');
      code=await desk.textContent('#joinCode');
      await desk.fill('#tagSite','127.0.0.1');await desk.click('#tagForm button');await desk.waitForSelector('#tagBox:not([hidden])');
      const token=(await desk.inputValue('#tagText')).match(/^<meta name="ai-exam" content="([\w.-]+)">$/)[1];
      tagged=`${admin}/demo-tag?token=${token}`;
      assert.equal(await desk.locator('#tagDemo a').getAttribute('href'),'/demo-tag?token='+token);
    });
    const exam=await context.newPage();
    const nothing=async()=>{await exam.waitForTimeout(2500);assert.equal(await exam.locator('promptguard-panel').count(),0,'panel showing');};
    await check('a forged tag shows nothing, even after Start',async()=>{
      await exam.goto(admin+'/demo-tag?token=MTI3LjAuMC4x.forged');assert.equal(await exam.locator('meta[name="ai-exam"]').count(),1);
      await exam.click('[data-exam-start]');await nothing();assert.equal(await locked(),undefined);
    });
    await check('a tagged page shows nothing until the student presses Start',async()=>{await exam.goto(tagged);await nothing();});
    await check('a click made by the page itself does not count',async()=>{await exam.evaluate(()=>document.querySelector('[data-exam-start]').click());await nothing();});
    await check('pressing Start shows the panel, and the student joins there',async()=>{
      await exam.click('[data-exam-start]');await until(()=>panelOf(exam),'panel frame');const p=panelOf(exam);
      await p.fill('#name','Asha Rao');await p.fill('#studentId','S-101');await p.fill('#joinCode',code);await p.click('#joinBtn');
      await p.waitForFunction(()=>document.querySelector('#who').textContent.includes('Asha'));
    });
    await check('once the exam runs, pressing Start turns on the limits and the tab lock',async()=>{
      await desk.click('#start');await until(async()=>(await send({type:'get-policy'})).settings.mode==='exam','exam mode',60000);
      await exam.click('[data-exam-start]');await until(async()=>(await locked())?.url===tagged,'tab lock');
    });
    await check('the panel stays on the next page of the same website',async()=>{
      await exam.goto(admin+'/demo-exam');await until(()=>panelOf(exam),'panel frame');
      await panelOf(exam).waitForFunction(()=>/Exam running/.test(document.querySelector('#status').textContent));
    });
    await check('stopping the exam releases the page',async()=>{
      await desk.click('#stop');await until(async()=>(await send({type:'get-policy'})).settings.mode!=='exam','exam over',60000);
      await until(async()=>await exam.locator('promptguard-panel').count()===0,'panel removed');assert.equal(await locked(),undefined);
    });
  }finally{
    if(student)await student.close();server.close();server.closeAllConnections();fs.rmSync(dir,{recursive:true,force:true});
    console.log(`\n${passed} passed, ${failed} failed`);process.exitCode=failed?1:0;
  }
})();
