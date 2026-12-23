const G=globalThis.PromptGuard;const $=id=>document.getElementById(id);let current=null;let busy=true;let examState=G.normalizeExamState();
const LIMITS=Object.keys(G.EXAM_RANGES);const inExam=()=>current?.mode==='exam';
function setMessage(text,error=false){$('message').textContent=text;$('message').classList.toggle('error',error);}
function setBusy(v){busy=v;lockControls();}
function lockControls(){for(const id of ['enabled','strict','detectUnknown','addBtn',...LIMITS])$(id).disabled=busy||inExam();$('examBtn').disabled=busy;document.querySelectorAll('#domainList button').forEach(b=>{b.disabled=busy||inExam();});}
function renderExam(){
  const {used,charsUsed}=examState,e=current.exam;
  $('examStatus').textContent=inExam()?`Exam running: ${used} of ${e.maxPrompts} prompts and ${charsUsed} of ${e.totalChars} characters used.`:examState.startedAt?`Last exam: ${used} prompts, ${charsUsed} characters.`:'AI is allowed, with limits.';
  $('examBtn').textContent=inExam()?'End exam':'Start exam';
}
function render(response){
  current=response.settings;const {enabled,strict,detectUnknown,customDomains}=current;
  $('enabled').checked=enabled;$('strict').checked=strict;$('detectUnknown').checked=detectUnknown;
  $('hero').classList.toggle('off',!enabled);$('status').textContent=inExam()?'Exam mode':enabled?'Protection active':'Protection paused';
  examState=G.normalizeExamState(response.examState);for(const id of LIMITS)$(id).value=current.exam[id];renderExam();
  $('statusDetail').textContent=inExam()?'Limited AI prompts are allowed':enabled?(response.networkActive?'Page + network enforcement':'Page-level enforcement only'):'AI prompt submissions are allowed';
  $('count').textContent=Number(response.blockedCount||0).toLocaleString();$('domainCount').textContent=G.domains(current).length;
  $('domainList').replaceChildren();customDomains.forEach(domain=>{const p=document.createElement('div');p.className='domain';const span=document.createElement('span');span.textContent=domain;const btn=document.createElement('button');btn.type='button';btn.textContent='×';btn.setAttribute('aria-label',`Remove ${domain}`);btn.onclick=()=>save({...current,customDomains:current.customDomains.filter(d=>d!==domain)});p.append(span,btn);$('domainList').append(p);});
  lockControls();
}
async function load(){try{const r=await chrome.runtime.sendMessage({type:'get-policy'});if(!r.ok)throw Error(r.error);render(r);setBusy(false);}catch(e){setMessage('Unable to load policy: '+e.message,true);}}
async function save(next){if(busy)return;setBusy(true);setMessage('Applying policy…');try{const r=await chrome.runtime.sendMessage({type:'set-policy',settings:next});if(!r.ok)throw Error(r.error);render(r);setMessage('Policy saved. Refresh open AI tabs if needed.');}catch(e){setMessage('Policy not applied: '+e.message,true);await load();}finally{setBusy(false);}}
for(const id of ['enabled','strict','detectUnknown'])$(id).addEventListener('change',()=>save({...current,[id]:$(id).checked}));
$('domainForm').addEventListener('submit',e=>{e.preventDefault();if(!current||busy)return;const d=G.normalizeDomain($('domainInput').value);if(!d){setMessage('Enter a valid domain, e.g. ai.example.com.',true);return;}if(G.domains(current).includes(d)){setMessage('That domain is already configured.');return;}if(current.customDomains.length>=200){setMessage('Maximum 200 custom domains.',true);return;}$('domainInput').value='';save({...current,customDomains:[...current.customDomains,d]});});
$('examForm').addEventListener('submit',async e=>{
  e.preventDefault();if(!current||busy)return;setBusy(true);
  const type=inExam()?'end-exam':'start-exam';
  const exam=Object.fromEntries(LIMITS.map(id=>[id,Number($(id).value)]));
  try{const r=await chrome.runtime.sendMessage({type,pin:$('pin').value,exam});if(!r.ok)throw Error(r.error);$('pin').value='';render(r);setMessage(type==='start-exam'?'Exam started. Open web tabs were reloaded.':'Exam ended. Open web tabs were reloaded.');}
  catch(err){setMessage(err.message,true);}
  finally{setBusy(false);}
});
$('builtInCount').textContent=G.DEFAULT_DOMAINS.length;$('builtInList').replaceChildren(...G.DEFAULT_DOMAINS.map(domain=>{const el=document.createElement('span');el.textContent=domain;return el;}));
chrome.storage.onChanged.addListener((changes,area)=>{if(area==='local'&&changes.examState&&current){examState=G.normalizeExamState(changes.examState.newValue);renderExam();}if(area==='local'&&changes.blockedCount)$('count').textContent=Number(changes.blockedCount.newValue||0).toLocaleString();});
// Student copies show the read-only exam view instead of the controls.
(async()=>{
  const managed=await chrome.storage.managed?.get('serverUrl').catch(()=>({}));
  if(managed?.serverUrl||globalThis.PG_CONFIG.server) location.replace('panel.html'); else load();
})();
