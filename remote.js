/* Managed (student) mode: the exam server decides when limits apply. Loaded by background.js. */
'use strict';
const remoteDefaults = {token:null, instance:null, student:null, exam:null, offset:0, error:null, syncedAt:0, latched:null, stateFor:null, signedOut:false, screen:'auto', tagged:null};
async function getRemote() {
  const {remote} = await chrome.storage.local.get('remote');
  const value = {...remoteDefaults, ...remote};
  if (!value.instance) { value.instance = crypto.randomUUID(); await chrome.storage.local.set({remote:value}); }
  // Websites recognised by their exam tag count as exam pages, for that sitting only.
  if (value.exam && value.tagged?.examId === value.exam.id) value.exam = {...value.exam, examUrls:[...new Set([...value.exam.examUrls, ...value.tagged.hosts])]};
  return value;
}
async function serverUrl() {
  // Administrator policy wins over the address written into the student copy.
  const managed = await chrome.storage.managed?.get('serverUrl').catch(() => ({}));
  return String(managed?.serverUrl || globalThis.PG_CONFIG.server || '').replace(/\/+$/, '');
}
async function request(path, body, token) {
  const base = await serverUrl();
  const r = await fetch(base + path, {signal:AbortSignal.timeout(8000), cache:'no-store', credentials:'omit',
    ...(body ? {method:'POST', headers:{'Content-Type':'application/json', ...(token ? {Authorization:'Bearer ' + token} : {})}, body:JSON.stringify(body)} : {})});
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(Error(data.error || `Server error ${r.status}`), {status:r.status});
  return data;
}
const examRunning = remote => { const e = remote.exam, now = Date.now() + remote.offset; return !!e && now >= e.startAt && now < e.endAt; };

async function reloadAiTabs(list) {
  const tabs = await chrome.tabs.query({url:['http://*/*','https://*/*']});
  // Only AI tabs: reloading the exam page would throw away the student's answers.
  await Promise.all(tabs.filter(t => { try { return G.matchesDomain(new URL(t.url).hostname, list); } catch { return false; } })
    .map(t => chrome.tabs.reload(t.id).catch(() => {})));
}
/* Turns the latest server answer into the local policy. Runs inside serialized(). */
async function reconcile() {
  const remote = await getRemote();
  const exam = remote.exam, current = await getSettings();
  const newSitting = !!exam && remote.stateFor !== exam.id;
  if (newSitting) {
    remote.stateFor = exam.id;
    await chrome.storage.local.set({examState:G.normalizeExamState({startedAt:exam.startAt})});
  }
  const running = examRunning(remote);
  if (running && remote.latched !== exam.id) {
    const tabs = await chrome.tabs.query({url:['http://*/*','https://*/*']});
    if (tabs.some(t => G.matchesExamUrl(t.url, exam.examUrls))) remote.latched = exam.id;
  }
  // The examiner's Lock covers the exam page until Unlock; the end time releases it even if nothing else runs.
  await chrome.storage.local.set({remote, frozenUntil:running && remote.latched === exam.id && remote.screen === 'locked' ? exam.endAt - remote.offset : 0});
  await pruneFrameRules();
  // Once the exam page has been seen, the limits last until the exam ends, even if the tab is closed.
  const active = running && remote.latched === exam.id;
  const all = exam ? [...G.DEFAULT_DOMAINS, ...exam.customDomains] : [];
  const next = G.normalizeSettings({
    mode:active ? 'exam' : 'block', enabled:active, strict:true, detectUnknown:true,
    exam:exam?.limits, customDomains:exam?.customDomains || [],
    examUrls:exam && Date.now() + remote.offset < exam.endAt ? exam.examUrls : [],
    blockedDomains:active ? all.filter(d => !exam.bots.includes(d)) : [],
    allowedDomains:active ? exam.bots : []
  });
  const changed = JSON.stringify(next) !== JSON.stringify(current);
  // A new sitting resets the usage, so the network lock from the last one must be lifted even if settings match.
  if (changed || newSitting) await applyPolicy(next);
  if ((current.mode === 'exam') !== active) await reloadAiTabs(G.domains(next));
  refreshLock(); // not awaited: the lock queue must not hold up the policy queue
  if (exam) {
    const edge = [exam.startAt, exam.endAt].map(t => t - remote.offset).find(t => t > Date.now());
    if (edge) await chrome.alarms.create('remote-edge', {when:edge + 250});
  }
}
let syncing = null;
function sync() {
  syncing ??= (async () => {
    const before = await getRemote();
    const state = await getExamState(), settings = await getSettings();
    let update;
    try {
      const data = before.token
        ? await request('/api/sync', {examId:before.stateFor, instance:before.instance, used:state.used, chars:state.charsUsed, log:state.log.slice(-100), exits:(await getLock())?.exits || 0, locked:!!(await getLock())?.engaged, active:settings.mode === 'exam'}, before.token)
        : await request('/api/info');
      update = {exam:data.exam, offset:data.now - Date.now(), screen:data.screen || 'auto', error:null, syncedAt:Date.now(), ...(data.student ? {student:data.student} : {})};
      await serialized(async () => {
        await chrome.storage.local.set({remote:{...await getRemote(), ...update}});
        if (data.restore) await chrome.storage.local.set({examState:G.normalizeExamState({...await getExamState(), ...data.restore, lastSentAt:data.restore.log.at(-1)?.at || 0})});
        if (data.restore) await applyPolicy(await getSettings());
      });
    } catch (e) {
      // Unreachable server: keep the last schedule, so going offline does not lift the limits.
      await serialized(async () => chrome.storage.local.set({remote:{...await getRemote(), error:String(e.message || e), ...(e.status === 401 ? {token:null, student:null, signedOut:true} : {})}}));
    }
    await serialized(reconcile);
  })().finally(() => { syncing = null; });
  return syncing;
}
let lastTick = 0;
function tick() { if (Date.now() - lastTick < 5000) return Promise.resolve(); lastTick = Date.now(); return sync(); }

/* Start was pressed on a page with an exam tag. The server says whether the tag belongs to that website. */
async function adoptTag(token, pageUrl) {
  const before = await getRemote();
  if (!before.exam || Date.now() - before.syncedAt > 10000) await sync();
  // Only the website's address is sent, not the page's path.
  const {host} = await request('/api/tag', {token:String(token).slice(0, 600), url:new URL(pageUrl).origin});
  await serialized(async () => {
    const remote = await getRemote(), {exam} = remote;
    if (!exam || Date.now() + remote.offset >= exam.endAt) return;
    const hosts = remote.tagged?.examId === exam.id ? remote.tagged.hosts : [];
    await chrome.storage.local.set({remote:{...remote, tagged:{examId:exam.id, hosts:[...new Set([...hosts, host])]}}});
    await reconcile();
  });
}
/* A frame or tab reports that it is showing something; start the limits if it is the exam page. */
async function examSeen(url) {
  const remote = await getRemote();
  if (!examRunning(remote) || remote.latched === remote.exam.id || !G.matchesExamUrl(url, remote.exam.examUrls)) return tick();
  await serialized(async () => {
    await chrome.storage.local.set({remote:{...await getRemote(), latched:remote.exam.id}});
    await reconcile();
  });
  return sync();
}
async function panelState() {
  const remote = await getRemote();
  if (Date.now() - remote.syncedAt > 10000) tick().catch(console.error);
  return {joined:!!remote.token, student:remote.student, exam:remote.exam, offset:remote.offset, screen:remote.screen, error:remote.error, signedOut:remote.signedOut,
    active:(await getSettings()).mode === 'exam', examState:await getExamState()};
}
async function join({name, studentId, joinCode}) {
  const {token} = await request('/api/join', {name, studentId, joinCode});
  await serialized(async () => chrome.storage.local.set({remote:{...await getRemote(), token, signedOut:false, student:{name, studentId}}}));
  await sync(); // first call learns the exam id
  await sync(); // second reports usage against it
}
/* Lets the panel on one exam tab show an allowed chatbot, and returns the address to load. */
async function openBot(domain, tab) {
  const remote = await getRemote(), {exam, offset} = remote;
  if (!exam?.bots.includes(domain)) throw Error('That chatbot is not allowed in this exam');
  // Prompts are counted only while the exam runs, so a chat opened earlier would be free.
  if (!examRunning(remote) || (await getSettings()).mode !== 'exam') throw Error('Chatbots open only while the exam is running');
  if (!tab || !G.matchesExamUrl(tab.url, exam.examUrls)) throw Error('Open chatbots from the panel on the exam page');
  await chrome.declarativeNetRequest.updateSessionRules({removeRuleIds:[tab.id], addRules:[G.frameRule(tab.id, exam.bots, chrome.runtime.id)]});
  await mirrorSignIn(tab.id, exam.bots, Math.ceil((exam.endAt - offset) / 1000) + 60);
  return {url:`${domain === 'localhost' ? 'http' : 'https'}://${domain}/`};
}
/* The panel's chat sits inside the exam site, so Chrome holds back the chatbot's sign-in cookies from the
   chat's own requests. Copies are stored in a partition that only this exam site can use. They are removed
   with the frame permission, and expire with the exam in any case. The originals are not changed. */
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
/* Frame permissions end when the exam ends, the chatbot list changes, or the tab leaves the exam page. */
async function pruneFrameRules() {
  const rules = await chrome.declarativeNetRequest.getSessionRules();
  if (!rules.length) return unmirrorSignIn();
  const {exam, offset} = await getRemote();
  const live = !!exam && Date.now() + offset < exam.endAt;
  const stale = [];
  for (const rule of rules) {
    const tab = await chrome.tabs.get(rule.id).catch(() => null);
    if (!live || !tab || !G.matchesExamUrl(tab.url, exam.examUrls) || rule.condition.requestDomains.join() !== exam.bots.join()) stale.push(rule.id);
  }
  if (stale.length) await chrome.declarativeNetRequest.updateSessionRules({removeRuleIds:stale});
  if (stale.length === rules.length) await unmirrorSignIn();
}
chrome.tabs.onRemoved.addListener(() => { pruneFrameRules().catch(console.error); });
chrome.alarms.onAlarm.addListener(alarm => { if (alarm.name.startsWith('remote')) sync().catch(console.error); });
chrome.tabs.onUpdated.addListener((id, change) => {
  if (change.url) pruneFrameRules().catch(console.error);
  if (change.url) getRemote().then(r => { if (examRunning(r) && G.matchesExamUrl(change.url, r.exam.examUrls)) return serialized(reconcile).then(sync); }).catch(console.error);
});
async function startRemote() {
  if (!await serverUrl()) return false;
  if (!await chrome.alarms.get('remote-poll')) await chrome.alarms.create('remote-poll', {periodInMinutes:0.5});
  return true;
}
