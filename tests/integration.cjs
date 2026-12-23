/* Run with Node.js + Playwright + installed Chrome: node tests/integration.cjs */
const launch=require('./browser.cjs'); const http=require('node:http'); const assert=require('node:assert/strict');
const fixture=`<!doctype html><meta charset=utf-8><form id="ai"><textarea placeholder="Ask AI anything" id="prompt"></textarea><button type="submit" id="send">Send message</button></form><form id="ordinary"><input type="text" placeholder="Your name" id="name"><button type="submit" id="save">Save</button></form><script>window.aiCount=0;window.normalCount=0;const ai=document.querySelector('#ai');ai.addEventListener('submit',e=>{e.preventDefault();aiCount++});document.querySelector('#prompt').addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();aiCount++}});document.querySelector('#ordinary').addEventListener('submit',e=>{e.preventDefault();normalCount++});</script>`;
(async()=>{
 let posts=0;
 const server=http.createServer((req,res)=>{if(req.method==='POST'){posts++;res.end('ok')}else{res.setHeader('Content-Type','text/html');res.end(fixture)}});await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const port=server.address().port, base=`http://localhost:${port}`;
 let browser;
 try{
  browser=await launch();const {context,popup}=browser;
  const rules=()=>popup.evaluate(()=>chrome.declarativeNetRequest.getDynamicRules());
  await popup.waitForFunction(async()=>(await chrome.declarativeNetRequest.getDynamicRules()).length===2);console.log('PASS initial DNR rule installation');
  assert.equal(await popup.locator('#status').textContent(),'Protection active');
  if(process.env.PROMPTGUARD_SCREENSHOT)await popup.screenshot({path:process.env.PROMPTGUARD_SCREENSHOT});
  const page=await context.newPage();await page.goto(base);await page.locator('#prompt').fill('Test text');await page.locator('#prompt').press('Enter');assert.equal(await page.evaluate(()=>aiCount),0);console.log('PASS generic AI Enter intercepted');
  await page.locator('#prompt').press('Shift+Enter');assert.ok((await page.locator('#prompt').inputValue()).includes('\n'));console.log('PASS Shift+Enter still inserts newline');
  await page.locator('#send').click();assert.equal(await page.evaluate(()=>aiCount),0);console.log('PASS generic AI send click intercepted');
  await page.evaluate(()=>document.querySelector('#ai').requestSubmit());assert.equal(await page.evaluate(()=>aiCount),0);console.log('PASS generic AI form submit intercepted');
  await page.locator('#save').click();assert.equal(await page.evaluate(()=>normalCount),1);console.log('PASS ordinary non-AI form unaffected');
  await popup.locator('#domainInput').fill('localhost');await popup.locator('#addBtn').click();await popup.waitForFunction(()=>document.querySelector('#domainList').textContent.includes('localhost'));
  let result=await page.evaluate(async()=>{try{return await (await fetch('/submit',{method:'POST',body:'no prompt'})).text()}catch(e){return 'blocked'}});assert.equal(result,'blocked');assert.equal(posts,0);console.log('PASS configured-domain POST denied by Chromium DNR');
  await popup.locator('#detectUnknown').uncheck();await popup.waitForFunction(()=>!document.querySelector('#detectUnknown').disabled);
  await page.locator('#send').click();assert.equal(await page.evaluate(()=>aiCount),0);console.log('PASS configured domain still protected with discovery off');
  await popup.locator('#enabled').uncheck();await popup.waitForFunction(()=>document.querySelector('#status').textContent==='Protection paused');await page.waitForTimeout(100);
  await page.locator('#prompt').press('Enter');assert.equal(await page.evaluate(()=>aiCount),1);
  result=await page.evaluate(async()=>await(await fetch('/submit',{method:'POST',body:'test'})).text());assert.equal(result,'ok');assert.equal(posts,1);console.log('PASS pause restores UI and network submissions');
  assert.equal((await rules()).length,0);console.log('PASS pause removes dynamic rules');
  console.log('ALL TESTS PASSED');
 }finally{if(browser)await browser.close();server.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
