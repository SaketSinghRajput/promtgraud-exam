/* Managed (student) mode: limits apply while the student is inside a test. Loaded by background.js. */
'use strict';
const remoteDefaults = {token:null, instance:null, student:null, exam:null, offset:0, error:null, syncedAt:0, stateFor:null, signedOut:false, screen:'auto',
  test:null,   // the attempt the student is inside: {id, key, host, url, submitted:{at, url, whole}}
  ended:[],    // finished attempts the server has not heard about yet, with their last count
  // The attempt just submitted, or the test the examiner released (with its tab and page), so the question
  // still on screen does not begin it again.
  closed:null, closedAt:0, closedTab:null, closedUrl:null};
const SUBMIT_MS = 5 * 60000;
const SIGNIN_MS = 120000;
async function getRemote() {
  const {remote} = await chrome.storage.local.get('remote');
  const value = {...remoteDefaults, ...remote};
  if (!value.instance) { value.instance = crypto.randomUUID(); await chrome.storage.local.set({remote:value}); }
  return value;
}
const setRemote = async change => chrome.storage.local.set({remote:{...await getRemote(), ...change}});
async function serverUrl() {
  // Administrator policy wins over the address written into the student copy.
  const managed = await chrome.storage.managed?.get('serverUrl').catch(() => ({}));
  return String(managed?.serverUrl || globalThis.PG_CONFIG.server || '').replace(/\/+$/, '');
}
async function request(path, body, token, wait = 8000) {
  const base = await serverUrl();
  const r = await fetch(base + path, {signal:AbortSignal.timeout(wait), cache:'no-store', credentials:'omit',
    ...(body ? {method:'POST', headers:{'Content-Type':'application/json', ...(token ? {Authorization:'Bearer ' + token} : {})}, body:JSON.stringify(body)} : {})});
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(Error(data.error || `Server error ${r.status}`), {status:r.status});
  return data;
}
const hostOf = url => { try { const u = new URL(url); return ['http:','https:'].includes(u.protocol) ? u.hostname.replace(/\.+$/, '') : ''; } catch { return ''; } };
/* A platform website, or the host the running test is on. */
const onTestSite = (url, remote) => !!hostOf(url) && !!remote.test && (G.matchesDomain(hostOf(url), remote.exam?.platforms || []) || hostOf(url) === remote.test.host);
const webTabs = () => chrome.tabs.query({url:['http://*/*','https://*/*']});

async function reloadAiTabs(list) {
  const tabs = await webTabs();
  // Only AI tabs: reloading the test page would throw away the student's answers.
  await Promise.all(tabs.filter(t => G.matchesDomain(hostOf(t.url), list)).map(t => chrome.tabs.reload(t.id).catch(() => {})));
}
const BACK_MS = 120000;
const pageName = url => { try { const u = new URL(url); return u.origin + u.pathname.replace(/\/+$/, ''); } catch { return ''; } };
const pressed = test => Date.now() - (test.submitted?.at || 0) < SUBMIT_MS;
const newTest = (url, exam) => ({id:crypto.randomUUID(), key:G.attemptKey(url, exam.platforms), host:hostOf(url), url});
/* What a finished test leaves behind: its attempt, or its website when the address has no attempt number. */
const markOf = (url, exam) => G.attemptKey(url, exam?.platforms) || hostOf(url);
/* Turns the latest server answer and the running test into the local policy. Runs inside serialized(). */
async function reconcile() {
  const remote = await getRemote();
  const {exam} = remote, current = await getSettings();
  if (remote.closed && !remote.test && !(Date.now() - remote.closedAt < BACK_MS) && !(await webTabs()).some(t => markOf(t.url, exam) === remote.closed)) remote.closed = null;
  const active = !!exam && !!remote.test;
  const fresh = active && remote.stateFor !== remote.test.id;
  if (fresh) {
    remote.stateFor = remote.test.id;
    await chrome.storage.local.set({examState:G.normalizeExamState({startedAt:Date.now()})});
  }
  // The examiner's Lock covers the test page until Unlock or the end of the test.
  await chrome.storage.local.set({remote, screenLocked:active && remote.screen === 'locked'});
  await pruneFrameRules();
  const all = exam ? [...G.DEFAULT_DOMAINS, ...exam.customDomains] : [];
  // Chatbots are for a signed-in student only. A signed-out device would otherwise get a second, unreported allowance.
  const bots = remote.token && exam ? exam.bots : [];
  const next = G.normalizeSettings({
    mode:active ? 'exam' : 'block', enabled:active, strict:true, detectUnknown:true,
    exam:exam?.limits, customDomains:exam?.customDomains || [],
    platforms:exam?.platforms || [],
    blockedDomains:active ? all.filter(d => !bots.includes(d)) : [],
    allowedDomains:active ? bots : []
  });
  const changed = JSON.stringify(next) !== JSON.stringify(current);
  // A new test resets the usage, so the network lock from the last one must be lifted even if settings match.
  if (changed || fresh) await applyPolicy(next);
  if ((current.mode === 'exam') !== active) await reloadAiTabs(G.domains(next));
  refreshLock(); // not awaited: the lock queue must not hold up the policy queue
}
let syncing = null;
function sync() {
  syncing ??= (async () => {
    // Read together, so the count sent belongs to the test sent.
    const [before, state, lock] = await serialized(async () => [await getRemote(), await getExamState(), await getLock()]);
    try {
      const data = before.token
        ? await request('/api/sync', {instance:before.instance, test:before.test, ended:before.ended, used:state.used, chars:state.charsUsed, log:state.log.slice(-100), exits:lock?.exits || 0, locked:!!lock?.engaged}, before.token)
        // Signed out during a test: only the server can say whether that test is over.
        : await request('/api/info' + (before.test ? '?test=' + encodeURIComponent(before.test.id) : ''));
      await serialized(() => applyAnswer(before, data));
    } catch (e) {
      // Unreachable server: keep the last setup and test, so going offline does not lift the limits.
      await serialized(async () => {
        const remote = await getRemote();
        // A refusal of an old token must not sign out a student who has signed in again meanwhile.
        const revoked = e.status === 401 && remote.token === before.token;
        await setRemote({error:e.status === 401 ? null : String(e.message || e), ...(revoked ? {token:null, student:null, signedOut:true} : {})});
      });
    }
    await serialized(reconcile);
  })().finally(() => { syncing = null; });
  return syncing;
}
/* The server counts each attempt. It can hand back a count, hand over a test begun on another
   device, or end one the examiner released. Runs inside serialized(). */
async function applyAnswer(before, data) {
  const remote = await getRemote();
  Object.assign(remote, {exam:data.exam, offset:data.now - Date.now(), screen:data.screen || 'auto', error:null, syncedAt:Date.now(), ...(data.student ? {student:data.student} : {})});
  let restore = null;
  if (data.student) {
    remote.ended = remote.ended.filter(e => !before.ended.some(sent => sent.id === e.id));
    // Nothing is taken over if a test began or ended here while the server was answering.
    if (remote.test?.id === before.test?.id) {
      const theirs = data.test;
      if (remote.test && theirs?.id !== remote.test.id) await markReleased(remote);
      remote.test = !theirs ? null : theirs.id === remote.test?.id ? {...theirs, ...remote.test, key:remote.test.key || theirs.key} : theirs;
      if (theirs) restore = data.restore;
    }
  } else if (data.released && remote.test && remote.test.id === before.test?.id) {
    await markReleased(remote);
    remote.test = null;
  }
  if (restore) {
    const state = remote.stateFor === remote.test.id ? await getExamState() : {startedAt:Date.now()};
    remote.stateFor = remote.test.id;
    await chrome.storage.local.set({examState:G.normalizeExamState({...state, ...restore, lastSentAt:restore.log.at(-1)?.at || 0})});
  }
  await chrome.storage.local.set({remote});
  if (restore) await applyPolicy(await getSettings());
}
/* The server ended this test: the question still on screen must not begin it again. */
async function markReleased(remote) {
  const lock = await getLock();
  Object.assign(remote, {closed:remote.test.key || remote.test.host, closedAt:0, closedTab:remote.test.key ? null : lock?.tabId ?? null, closedUrl:lock?.url || remote.test.url});
}
let lastTick = 0, lastAsked = 0;
function tick() { if (Date.now() - lastTick < 5000) return Promise.resolve(); lastTick = Date.now(); return sync(); }

/* The content script found a test question on a platform website: the test begins. The address comes
   from Chrome, never from the page. */
async function questionShown(pageUrl, tabId) {
  const onPlatform = exam => G.matchesDomain(hostOf(pageUrl), exam?.platforms || []);
  const before = await getRemote();
  // Ask the server only if the saved setup does not cover this page, so an outage does not delay the lock.
  if (!onPlatform(before.exam) && Date.now() - before.syncedAt > 10000) await sync();
  let began = false;
  await serialized(async () => {
    const remote = await getRemote(), {exam, test, closed, closedAt, closedTab} = remote;
    // A submitted attempt stays closed for a while, so pressing Back to it does not lock the student again.
    const lapsed = closedAt && Date.now() - closedAt >= BACK_MS;
    if (test || !onPlatform(exam) || (!lapsed && closed === markOf(pageUrl, exam) && (closedTab === null || tabId === closedTab))) return;
    await setRemote({test:newTest(pageUrl, exam), screen:'auto', closed:null});
    await reconcile();
    began = true;
  });
  return began;
}
/* The question has been gone for a while. That alone ends nothing: Submit was pressed and the platform
   then says the test is over. */
async function questionGone(url, done, tabId) {
  let ended = false;
  await serialized(async () => {
    const {test, closed, closedTab, exam} = await getRemote();
    if (!test) { if (closed && (closedTab === null || tabId === closedTab) && [markOf(url, exam), hostOf(url)].includes(closed)) await setRemote({closed:null}); return; }
    const lock = await getLock();
    if (lock && lock.tabId !== tabId) return;
    if (!done || !pressed(test)) return;
    await endTest({hold:true, over:test.submitted.whole}); await reconcile(); ended = true;
  });
  if (ended) await sync();
}
/* A trusted press of Submit inside the test. The test ends once the page then leaves it. */
async function submitPressed(tabId, url, whole, shown) {
  await serialized(async () => {
    const {test, exam} = await getRemote();
    if (!test || (await getLock())?.tabId !== tabId) return;
    // Only a press on the test itself counts: with a question on screen, or still on the test's page.
    const own = test.key ? G.attemptKey(url, exam?.platforms) === test.key : (pageName(url) + '/').startsWith(pageName(test.url) + '/');
    if (shown || own) await setRemote({test:{...test, submitted:{at:Date.now(), url, whole:whole || (pressed(test) && test.submitted.whole)}}});
  });
}
/* Runs inside serialized(). "hold": the platform showed the test is over, so Back to it does not begin it
   again. "over": and the whole test was submitted, so a page without an attempt number starts fresh next time. */
async function endTest({hold = false, over = false} = {}) {
  const remote = await getRemote(), state = await getExamState(), {id, key, host, url} = remote.test;
  await setRemote({ended:[...remote.ended, {id, host, url, over, used:state.used, chars:state.charsUsed, log:state.log.slice(-100)}].slice(-20), closed:hold ? key : null, closedAt:Date.now(), closedTab:null, test:null, screen:'auto'});
}
/* A platform page came up in a tab. "from" is the page the platform moved away from; it is empty for a
   typed address, a bookmark or a restored tab, none of which can end a test. */
async function pageShown(url, from, tabId) {
  let changed = false;
  await serialized(async () => {
    const remote = await getRemote(), {exam, test} = remote;
    if (!exam) return;
    const platforms = exam.platforms, key = G.attemptKey(url, platforms);
    if (!test) {
      // Where attempts are not numbered, a released tab counts again once it has moved to another page.
      if (tabId === remote.closedTab && url !== remote.closedUrl && remote.closed === hostOf(url)) await setRemote({closed:null});
      if (remote.closed) await reconcile();
      return;
    }
    // Only the test's own tab can end it or move it to another attempt.
    const lock = await getLock(), mine = !lock || lock.tabId === tabId;
    const submitted = pressed(test);
    // Without attempt numbers, only the page Submit was pressed on can lead out of the test.
    const inside = !!from && (test.key ? G.attemptKey(from, platforms) === test.key : submitted && pageName(from) === pageName(test.submitted.url));
    // Without attempt numbers a "Submit" may be for one question, so it takes a result or list page.
    const left = () => test.key ? key !== test.key : pageName(url) !== pageName(test.submitted.url) && (test.submitted.whole || G.listPage(url, platforms));
    const review = /\/(review|summary)(\/|$)/i.test(new URL(url).pathname), result = G.resultPage(url, platforms);
    if (mine && inside && (result || (submitted && (review || left())))) await endTest({hold:result, over:result && submitted && test.submitted.whole});
    else if (mine && inside && test.key && key && key !== test.key) { await endTest(); await setRemote({test:newTest(url, exam), closed:null}); }
    else if (key && !test.key) await setRemote({test:{...test, key, url}});
    else return;
    changed = true;
    await reconcile();
  });
  return changed ? sync() : tick();
}
async function panelState() {
  let remote = await getRemote();
  // Before sign-in the form needs the saved setup at once: it names the college email domains.
  if (!remote.token && !remote.exam && Date.now() - lastAsked > 2000) {
    lastAsked = Date.now();
    await sync().catch(console.error);
    remote = await getRemote();
  } else if (Date.now() - remote.syncedAt > 10000) tick().catch(console.error);
  const server = await serverUrl();
  // Plain http beyond this computer shows the password to the network, so the form says so.
  const insecure = /^http:\/\/(?!(localhost|127\.0\.0\.1|\[::1\])(:|\/|$))/i.test(server);
  return {server, insecure, joined:!!remote.token, student:remote.student, exam:remote.exam, inTest:!!remote.test, screen:remote.screen, error:remote.error, signedOut:remote.signedOut,
    active:(await getSettings()).mode === 'exam', examState:await getExamState()};
}
/* Register or sign in. The password goes to the server and is kept nowhere in the browser. */
async function signIn(path, fields) {
  const body = {...fields, instance:(await getRemote()).instance}, giveUp = Date.now() + SIGNIN_MS;
  let answer;
  // A whole class signs in at once: the server queues them, and says "busy" to those it cannot reach in time.
  while (!answer) {
    try { answer = await request(path, body, undefined, 28000); }
    catch (e) {
      if (e.status !== 503 || Date.now() > giveUp) throw e;
      await new Promise(r => setTimeout(r, 2000 + Math.random() * 4000));
    }
  }
  const {token, student} = answer;
  await serialized(() => setRemote({token, signedOut:false, student}));
  await sync(); // may only finish a request made before signing in
  await sync();
}
const register = ({name, college, email, studentId, password, consent, joinCode}) => signIn('/api/register', {name, college, email, studentId, password, consent, joinCode});
const login = ({email, password}) => signIn('/api/login', {email, password});
async function signOut() {
  await sync(); // the server hears of a finished test first
  const {token, test} = await getRemote();
  if (test) throw Error('You can sign out after your test');
  // The server decides, so an unreachable server keeps the student signed in.
  if (token) await request('/api/logout', {}, token).catch(e => { if (e.status !== 401) throw e; });
  await serialized(async () => {
    await setRemote({token:null, student:null, signedOut:false, ended:[]});
    await reconcile();
  });
}
/* Lets the panel on one exam tab show an allowed chatbot, and returns the address to load. */
async function openBot(domain, tab) {
  const remote = await getRemote(), {exam} = remote;
  if (!exam?.bots.includes(domain)) throw Error('That chatbot is not allowed in this test');
  // Prompts are counted only inside a test, so a chat opened outside one would be free.
  if (!remote.test || (await getSettings()).mode !== 'exam') throw Error('Chatbots open only inside a test');
  if (!remote.token) throw Error('Sign in to use the chatbots');
  if (!tab || !onTestSite(tab.url, remote)) throw Error('Open chatbots from the panel on the test page');
  await chrome.declarativeNetRequest.updateSessionRules({removeRuleIds:[tab.id], addRules:[G.frameRule(tab.id, exam.bots, chrome.runtime.id)]});
  // Removed with the frame permission when the test ends; this is only the longest they can last.
  await mirrorSignIn(tab.id, exam.bots, Math.ceil(Date.now() / 1000) + 6 * 3600);
  return {url:`${domain === 'localhost' ? 'http' : 'https'}://${domain}/`};
}
/* The panel's chat sits inside the exam site, so Chrome holds back the chatbot's sign-in cookies from the
   chat's own requests. Copies are stored in a partition that only this exam site can use. They are removed
   with the frame permission, and expire within hours in any case. The originals are not changed. */
let mirrorQueue = Promise.resolve();
const queued = job => (mirrorQueue = mirrorQueue.then(job).catch(console.error));
const getMirror = async () => (await chrome.storage.local.get('mirror')).mirror || {sites:[], bots:[], until:0, copies:[]};
const cookieHost = c => c.domain.replace(/^\./, '');
const sameCopy = (a, b) => a.url === b.url && a.name === b.name && a.partitionKey.topLevelSite === b.partitionKey.topLevelSite;
async function copyCookie(c, site, until) {
  if (c.partitionKey || c.sameSite === 'no_restriction') return null; // already reaches the frame
  const host = cookieHost(c);
  const where = {url:`${host === 'localhost' ? 'http' : 'https'}://${host}${c.path}`, name:c.name, partitionKey:{topLevelSite:site, hasCrossSiteAncestor:true}};
  const set = await chrome.cookies.set({...where, value:c.value, path:c.path, secure:true, httpOnly:c.httpOnly, sameSite:'no_restriction',
    storeId:c.storeId, expirationDate:Math.min(c.expirationDate || until, until), ...(c.hostOnly ? {} : {domain:c.domain})}).catch(console.error);
  return set ? {...where, storeId:c.storeId} : null;
}
function mirrorSignIn(tabId, bots, until) {
  return queued(async () => {
    const {partitionKey} = await chrome.cookies.getPartitionKey({tabId, frameId:0});
    const site = partitionKey?.topLevelSite;
    if (!site) return;
    const mirror = await getMirror();
    Object.assign(mirror, {sites:[...new Set([...mirror.sites, site])], bots, until});
    // Only cookies of the allowed chatbot's own domain, never a parent domain such as the whole of google.com.
    for (const domain of bots) for (const c of await chrome.cookies.getAll({domain})) {
      const copy = await copyCookie(c, site, until);
      if (copy && !mirror.copies.some(x => sameCopy(x, copy))) mirror.copies.push(copy);
    }
    await chrome.storage.local.set({mirror});
  });
}
function unmirrorSignIn() {
  return queued(async () => {
    // Checked here so that a chat opened while this job waited keeps its copies.
    if ((await chrome.declarativeNetRequest.getSessionRules()).length) return;
    const mirror = await getMirror();
    for (const copy of mirror.copies) await chrome.cookies.remove(copy).catch(console.error);
    await chrome.storage.local.remove('mirror');
  });
}
/* Keeps the copies in step when the chatbot renews or ends the sign-in. */
chrome.cookies.onChanged.addListener(({cookie, removed, cause}) => {
  if (cookie.partitionKey || (removed && cause === 'overwrite')) return;
  queued(async () => {
    const mirror = await getMirror();
    if (!G.matchesDomain(cookieHost(cookie), mirror.bots)) return;
    for (const site of mirror.sites) {
      if (removed) {
        for (const copy of mirror.copies.filter(x => x.name === cookie.name && x.partitionKey.topLevelSite === site && new URL(x.url).hostname === cookieHost(cookie))) await chrome.cookies.remove(copy);
      } else {
        const copy = await copyCookie(cookie, site, mirror.until);
        if (copy && !mirror.copies.some(x => sameCopy(x, copy))) mirror.copies.push(copy);
      }
    }
    await chrome.storage.local.set({mirror});
  });
});
/* Frame permissions end when the test ends, the chatbot list changes, or the tab leaves the test site. */
async function pruneFrameRules() {
  const rules = await chrome.declarativeNetRequest.getSessionRules();
  if (!rules.length) return unmirrorSignIn();
  const remote = await getRemote();
  const stale = [];
  for (const rule of rules) {
    const tab = await chrome.tabs.get(rule.id).catch(() => null);
    if (!tab || !onTestSite(tab.url, remote) || rule.condition.requestDomains.join() !== remote.exam.bots.join()) stale.push(rule.id);
  }
  if (stale.length) await chrome.declarativeNetRequest.updateSessionRules({removeRuleIds:stale});
  if (stale.length === rules.length) await unmirrorSignIn();
}
chrome.tabs.onRemoved.addListener(() => { pruneFrameRules().catch(console.error); });
chrome.alarms.onAlarm.addListener(alarm => { if (alarm.name.startsWith('remote')) sync().catch(console.error); });
chrome.tabs.onUpdated.addListener((id, change) => {
  if (!change.url) return;
  pruneFrameRules().catch(console.error);
  getRemote().then(r => { if (r.exam && !r.test && (r.closed || G.attemptKey(change.url, r.exam.platforms))) return serialized(reconcile).then(sync); }).catch(console.error);
});
async function startRemote() {
  if (!await serverUrl()) return false;
  if (!await chrome.alarms.get('remote-poll')) await chrome.alarms.create('remote-poll', {periodInMinutes:0.5});
  return true;
}
