/* Shared launcher. Uses installed Chrome (or CHROME_CHANNEL=msedge) with a throwaway profile. */
const {chromium}=require('playwright'); const path=require('node:path'), fs=require('node:fs'), os=require('node:os');
module.exports=async function launch(extension=path.resolve(__dirname,'..'),{student=false,args=[]}={}){
  const profile=fs.mkdtempSync(path.join(os.tmpdir(),'promptguard-'));
  const context=await chromium.launchPersistentContext(profile,{channel:process.env.CHROME_CHANNEL||'chrome',headless:true,ignoreDefaultArgs:['--disable-extensions'],args:['--enable-unsafe-extension-debugging',...args]});
  const cdp=await context.browser().newBrowserCDPSession();
  const {id}=await cdp.send('Extensions.loadUnpacked',{path:extension});
  const popup=await context.newPage();await popup.goto(`chrome-extension://${id}/popup.html`);
  if(!student)await popup.waitForFunction(()=>!document.querySelector('#enabled').disabled||document.querySelector('#status').textContent==='Exam mode');
  const close=async()=>{await context.close();fs.rmSync(profile,{recursive:true,force:true});};
  return {context,popup,id,close};
};
