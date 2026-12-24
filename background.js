importScripts('config.js', 'common.js', 'remote.js', 'lock.js');
const G = globalThis.PromptGuard;
let queue = Promise.resolve();
function serialized(task) {
  const next = queue.then(task, task);
  queue = next.catch(() => {});
  return next;
}
async function getSettings() {
  const {settings} = await chrome.storage.local.get('settings');
  return G.normalizeSettings(settings);
}
async function getExamState() {
  const {examState} = await chrome.storage.local.get('examState');
  return G.normalizeExamState(examState);
}
async function applyPolicy(value) {
  const settings = G.normalizeSettings(value);
  const existing = await chrome.declarativeNetRequest.getDynamicRules();
  const state = await getExamState();
  const spent = settings.mode === 'exam' && G.exhausted(settings.exam, state);
  const locked = spent && Date.now() - state.lastSentAt >= G.LOCK_GRACE_MS;
  await chrome.declarativeNetRequest.updateDynamicRules({removeRuleIds:existing.map(r => r.id),addRules:G.makeRules(settings, locked)});
  await syncGuard(settings);
  if (spent && !locked) await chrome.alarms.create('exam-lock', {when:state.lastSentAt + G.LOCK_GRACE_MS});
  await chrome.storage.local.set({settings});
  const exam = settings.mode === 'exam';
  await chrome.action.setBadgeText({text:exam?'EXAM':settings.enabled?'ON':'OFF'});
  await chrome.action.setBadgeBackgroundColor({color:exam?'#b45309':settings.enabled?'#047857':'#64748b'});
  return settings;
}
async function init() {
  if (await startRemote()) {
    // A student copy stays idle until the student is inside a test.
    await serialized(async () => { const {settings} = await chrome.storage.local.get('settings'); await applyPolicy(settings || {enabled:false}); });
    await sync();
  } else await serialized(async () => applyPolicy(await getSettings()));
}
chrome.runtime.onInstalled.addListener(details => {
  init().catch(console.error);
  // A new student copy opens on the welcome board, once. Updates and browser restarts do not.
  if (details.reason === 'install') serverUrl().then(url => url && chrome.tabs.create({url:chrome.runtime.getURL('panel.html#welcome')})).catch(console.error);
});
chrome.runtime.onStartup.addListener(() => { init().catch(console.error); });
chrome.alarms.onAlarm.addListener(alarm => { if (alarm.name === 'exam-lock') init().catch(console.error); });

async function syncGuard(settings) {
  const registered = await chrome.scripting.getRegisteredContentScripts({ids:['exam-guard']});
  if (registered.length) await chrome.scripting.unregisterContentScripts({ids:['exam-guard']});
  if (settings.mode !== 'exam') return;
  await chrome.scripting.registerContentScripts([{id:'exam-guard', js:['exam-guard.js'], world:'MAIN', runAt:'document_start', allFrames:true,
    matches:G.domains(settings).map(d => `*://*.${d}/*`)}]);
}
// Tabs opened before the extension loaded have no content script until they reload.
async function reloadTabs() {
  const tabs = await chrome.tabs.query({url:['http://*/*','https://*/*']});
  await Promise.all(tabs.map(t => chrome.tabs.reload(t.id).catch(() => {})));
}
/* The exam PIN is kept only as a salted PBKDF2 hash. */
async function hashPin(pin, salt) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({name:'PBKDF2', salt:new Uint8Array(salt), iterations:100000, hash:'SHA-256'}, key, 256);
  return Array.from(new Uint8Array(bits));
}
async function startExam(pin, exam) {
  const current = await getSettings();
  if (current.mode === 'exam') throw Error('An exam is already running');
  if (typeof pin !== 'string' || pin.length < 6) throw Error('PIN must be at least 6 characters');
  const salt = Array.from(crypto.getRandomValues(new Uint8Array(16)));
  await chrome.storage.local.set({
    examLock:{salt, hash:await hashPin(pin, salt), failures:0, retryAt:0, previous:current},
    examState:G.normalizeExamState({startedAt:Date.now()})
  });
  await chrome.alarms.clear('exam-lock');
  await applyPolicy({...current, mode:'exam', enabled:true, strict:true, detectUnknown:true, exam});
  await reloadTabs();
}
async function endExam(pin) {
  const current = await getSettings();
  if (current.mode !== 'exam') throw Error('No exam is running');
  const {examLock} = await chrome.storage.local.get('examLock');
  // Fail closed: a missing lock record must not end the exam without a PIN.
  if (!examLock) throw Error('Exam lock record is missing. Reinstall the extension to reset.');
  {
    if (Date.now() < examLock.retryAt) throw Error('Too many wrong PINs. Wait a minute.');
    const hash = await hashPin(String(pin || ''), examLock.salt);
    if (hash.join() !== examLock.hash.join()) {
      const failures = examLock.failures + 1;
      await chrome.storage.local.set({examLock:{...examLock, failures, retryAt:failures % 5 === 0 ? Date.now() + 60000 : 0}});
      throw Error('Wrong PIN');
    }
  }
  await chrome.alarms.clear('exam-lock');
  // The usage record stays for the examiner until the next exam starts.
  await chrome.storage.local.remove('examLock');
  await applyPolicy({...examLock.previous, mode:'block'});
  await reloadTabs();
}
async function recordPrompt(length) {
  const settings = await getSettings();
  if (settings.mode !== 'exam') return;
  const state = await getExamState();
  const now = Date.now();
  const chars = Math.max(0, Math.round(Number(length) || 0));
  const examState = G.normalizeExamState({...state, used:state.used + 1, charsUsed:state.charsUsed + chars, lastSentAt:now, log:[...state.log, {at:now, chars}]});
  await chrome.storage.local.set({examState});
  if (G.exhausted(settings.exam, examState)) await chrome.alarms.create('exam-lock', {when:now + G.LOCK_GRACE_MS});
}

// Undo a charge when the browser shows nothing was sent (Enter only added a line, or the click was dragged off).
async function refundPrompt() {
  const state = await getExamState();
  const last = state.log[state.log.length - 1];
  if (!last || Date.now() - last.at > 5000) return;
  const log = state.log.slice(0, -1);
  await chrome.storage.local.set({examState:G.normalizeExamState({...state, used:state.used - 1, charsUsed:state.charsUsed - last.chars, lastSentAt:log.length ? log[log.length - 1].at : 0, log})});
  await chrome.alarms.clear('exam-lock');
}

chrome.runtime.onMessage.addListener((message,sender,respond) => {
  if (!message || typeof message.type !== 'string') return;
  if (['get-policy','set-policy','start-exam','end-exam'].includes(message.type)) {
    // Only the extension's own pages may change/read control settings.
    if (!sender.url?.startsWith(chrome.runtime.getURL(''))) { respond({ok:false,error:'Not an extension page'}); return; }
    serialized(async () => {
      if (message.type !== 'get-policy' && await serverUrl()) throw Error('Your examiner controls this extension');
      if (message.type === 'set-policy') {
        const current = await getSettings();
        if (current.mode === 'exam') throw Error('Settings are locked during an exam');
        await applyPolicy({...message.settings, mode:'block'});
      }
      if (message.type === 'start-exam') await startExam(message.pin, message.exam);
      if (message.type === 'end-exam') await endExam(message.pin);
      const settings = await getSettings();
      const {blockedCount=0} = await chrome.storage.local.get('blockedCount');
      const rules = await chrome.declarativeNetRequest.getDynamicRules();
      return {settings,blockedCount,networkActive:rules.length>0,examState:await getExamState()};
    }).then(data=>respond({ok:true,...data}),e=>respond({ok:false,error:String(e.message||e)}));
    return true;
  }
  if (['panel-state','register','login','logout','open-bot'].includes(message.type)) {
    if (!sender.url?.startsWith(chrome.runtime.getURL(''))) { respond({ok:false,error:'Not an extension page'}); return; }
    const account = {register, login, logout:signOut}[message.type];
    const task = account ? account(message).then(()=>({})) : message.type === 'open-bot' ? openBot(message.domain, sender.tab) : panelState();
    task.then(data=>respond({ok:true,...data}),e=>respond({ok:false,error:String(e.message||e)}));
    return true;
  }
  if (['question','noquestion','submitted','page','tick'].includes(message.type) && sender.tab) {
    serverUrl().then(async url => {
      if (!url) return;
      if (message.type === 'tick') return tick();
      // A question or Submit counts in any frame of the platform; where the tab is, only the page itself says.
      if (sender.frameId !== 0 && !['question','submitted'].includes(message.type)) return;
      if (message.type === 'submitted') return submitPressed(sender.tab.id, sender.tab.url || sender.url, message.whole === true, message.shown === true);
      // sender.url stays at the address the document was loaded with; a single-page site moves on without one.
      const at = sender.frameId === 0 && sender.tab.url || sender.url;
      if (message.type === 'page') return pageShown(at, String(message.from || ''), sender.tab.id);
      if (message.type === 'noquestion') return questionGone(at, message.done === true, sender.tab.id);
      const began = await questionShown(at, sender.tab.id);
      // Also holds the tab when this test was taken over from the server and no tab is held yet.
      const {test} = await getRemote();
      if (test && (await getLock())?.testId !== test.id) await armLock(sender.tab);
      if (began) await sync();
    }).then(()=>respond({ok:true}),()=>respond({ok:false}));
    return true;
  }
  if (message.type === 'guard' && sender.tab) {
    getSettings().then(s => s.mode === 'exam' && G.matchesDomain(new URL(sender.url).hostname, G.domains(s))
      && chrome.scripting.executeScript({target:{tabId:sender.tab.id, frameIds:[sender.frameId]}, files:['exam-guard.js'], world:'MAIN'}))
      .then(()=>respond({ok:true}),()=>respond({ok:false}));
    return true;
  }
  if (message.type === 'exam-record' && sender.tab) {
    serialized(() => recordPrompt(message.length)).then(()=>respond({ok:true}),()=>respond({ok:false})).then(()=>serverUrl()).then(url => url && sync()).catch(()=>{});
    return true;
  }
  if (message.type === 'exam-refund' && sender.tab) {
    serialized(refundPrompt).then(()=>respond({ok:true}),()=>respond({ok:false}));
    return true;
  }
  if (message.type === 'blocked-attempt' && sender.tab) {
    // Only store an integer, not the prompt, domain, URL, or user identity.
    serialized(async () => {
      const {blockedCount=0} = await chrome.storage.local.get('blockedCount');
      await chrome.storage.local.set({blockedCount:(Number(blockedCount)||0)+1});
    }).then(()=>respond({ok:true}),()=>respond({ok:false}));
    return true;
  }
});
