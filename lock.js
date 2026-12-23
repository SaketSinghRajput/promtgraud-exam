/* After a student presses Start on the exam page, or the examiner presses Lock, their browser is held on
   that tab until the exam ends or the examiner unlocks them.
   Loaded by background.js. An extension cannot block Alt+Tab or the Windows key, so leaving Chrome is
   pulled back where Windows permits it, and reported to the examiner in every case. */
'use strict';
let lockQueue = Promise.resolve();
const lockJob = job => (lockQueue = lockQueue.then(job).catch(console.error));
const getLock = async () => (await chrome.storage.local.get('lock')).lock || null;
const saveLock = lock => chrome.storage.local.set({lock});
const hostOf = url => { try { const u = new URL(url); return /^https?:$/.test(u.protocol) ? u.hostname : ''; } catch { return ''; } };
const onExamSite = (url, exam) => !!hostOf(url) && exam.examUrls.some(e => e.split('/')[0] === hostOf(url));

/* The lock and exam, if the lock applies right now. */
async function held() {
  const lock = await getLock();
  if (!lock) return null;
  const {exam, offset, screen} = await getRemote();
  if (screen === 'unlocked' || exam?.id !== lock.examId || Date.now() + offset >= exam.endAt || (await getSettings()).mode !== 'exam') return null;
  return {lock, exam};
}
// Chrome refuses tab changes while a tab is being dragged, so try again shortly.
async function retry(action) {
  for (let i = 0; i < 10; i++) {
    try { return await action(); } catch (e) { if (!/dragging|cannot be edited/i.test(e.message)) return null; }
    await new Promise(r => setTimeout(r, 200));
  }
  return null;
}
async function bringBack(lock) {
  await retry(() => chrome.tabs.update(lock.tabId, {active:true}));
  await retry(() => chrome.windows.update(lock.windowId, {focused:true}));
  await retry(() => chrome.windows.update(lock.windowId, {state:'fullscreen'}));
}
async function left(lock) {
  if (Date.now() - (lock.leftAt || 0) < 2000) return; // one departure raises several events
  Object.assign(lock, {leftAt:Date.now(), exits:(lock.exits || 0) + 1});
  await saveLock(lock);
  chrome.tabs.sendMessage(lock.tabId, {type:'left-exam'}).catch(() => {});
  sync().catch(console.error);
}
async function reopen(lock, windowGone) {
  let tab = windowGone ? null : await retry(() => chrome.tabs.create({windowId:lock.windowId, url:lock.url, active:true}));
  tab ||= (await chrome.windows.create({url:lock.url, focused:true})).tabs[0];
  Object.assign(lock, {tabId:tab.id, windowId:tab.windowId});
  await saveLock(lock);
  await bringBack(lock);
}

/* The student pressed Start. Before the exam time the lock waits, and engages when the exam begins. */
function armLock(tab) {
  return lockJob(async () => {
    const {exam, offset} = await getRemote();
    if (!exam || Date.now() + offset >= exam.endAt || !onExamSite(tab.url, exam)) return;
    const old = await getLock();
    await saveLock({examId:exam.id, tabId:tab.id, windowId:tab.windowId, url:tab.url,
      exits:old?.examId === exam.id ? old.exits : 0, engaged:false});
    await updateLock();
  });
}
/* The examiner pressed Lock for a student who has not pressed Start: take the open exam tab. */
async function examinerLock() {
  const {exam, offset, screen} = await getRemote();
  if (screen !== 'locked' || !exam || Date.now() + offset >= exam.endAt || (await getSettings()).mode !== 'exam') return null;
  const tabs = (await chrome.tabs.query({url:['http://*/*','https://*/*']})).filter(t => G.matchesExamUrl(t.url, exam.examUrls));
  const tab = tabs.find(t => t.active) || tabs[0];
  if (!tab) return null;
  const lock = {examId:exam.id, tabId:tab.id, windowId:tab.windowId, url:tab.url, exits:0, engaged:false};
  await saveLock(lock);
  return lock;
}
/* Engages or releases the lock to match the exam. Runs inside lockJob(). */
async function updateLock() {
  const lock = await getLock() || await examinerLock();
  if (!lock) return;
  const now = await held();
  if (now) {
    if (!await chrome.tabs.get(lock.tabId).catch(() => null)) return reopen(now.lock, true); // browser was restarted
    if (lock.engaged) return;
    await saveLock({...lock, engaged:true});
    return bringBack(lock);
  }
  const {exam, offset, screen} = await getRemote();
  const sitting = exam?.id === lock.examId && Date.now() + offset < exam.endAt;
  // Not started yet, or unlocked by the examiner: keep the record so the lock can engage later.
  if (sitting && (!lock.engaged || screen === 'unlocked')) {
    if (!lock.engaged) return;
    await saveLock({...lock, engaged:false});
  } else await chrome.storage.local.remove('lock');
  if (lock.engaged) await retry(() => chrome.windows.update(lock.windowId, {state:'maximized'}));
}
const refreshLock = () => lockJob(updateLock);

chrome.tabs.onActivated.addListener(({tabId}) => lockJob(async () => {
  const now = await held();
  if (!now || tabId === now.lock.tabId) return;
  await bringBack(now.lock);
  await left(now.lock);
}));
chrome.tabs.onCreated.addListener(created => lockJob(async () => {
  const now = await held();
  if (!now || created.id === now.lock.tabId) return;
  const {lock, exam} = now;
  let tab = created;
  // A test that opens in its own tab or window starts out blank; give it a moment to show its address.
  if (tab.openerTabId === lock.tabId && !onExamSite(tab.pendingUrl || tab.url, exam)) {
    await new Promise(r => setTimeout(r, 1000));
    tab = await chrome.tabs.get(created.id).catch(() => null);
    if (!tab) return;
  }
  if (tab.openerTabId === lock.tabId && onExamSite(tab.pendingUrl || tab.url, exam)) {
    Object.assign(lock, {tabId:tab.id, windowId:tab.windowId, url:tab.pendingUrl || tab.url});
    await saveLock(lock);
    return bringBack(lock);
  }
  await retry(() => chrome.tabs.remove(tab.id));
  await bringBack(lock);
  await left(lock);
}));
chrome.tabs.onUpdated.addListener((tabId, change, tab) => {
  if (!change.url && !change.status) return;
  lockJob(async () => {
    const now = await held();
    if (!now || tabId !== now.lock.tabId) return;
    // Chrome hides the address of its own pages and local files from extensions, so no address means "elsewhere".
    const url = tab.pendingUrl || tab.url;
    if (onExamSite(url, now.exam)) {
      if (url !== now.lock.url) await saveLock({...now.lock, url});
      return;
    }
    await retry(() => chrome.tabs.update(tabId, {url:now.lock.url}));
    await left(now.lock);
  });
});
chrome.tabs.onRemoved.addListener((tabId, info) => lockJob(async () => {
  const now = await held();
  if (!now || tabId !== now.lock.tabId) return;
  await left(now.lock);
  await reopen(now.lock, info.isWindowClosing);
}));
chrome.windows.onFocusChanged.addListener(windowId => {
  // Chrome may report "no window" for an instant while focus moves, so look again before acting.
  setTimeout(() => lockJob(async () => {
    const now = await held();
    if (!now) return;
    const current = await chrome.windows.getLastFocused().catch(() => null);
    if (current?.focused && current.id === now.lock.windowId) return;
    await bringBack(now.lock);
    await left(now.lock);
  }), 300);
});
chrome.windows.onBoundsChanged.addListener(window => lockJob(async () => {
  const now = await held();
  if (now && window.id === now.lock.windowId && window.state !== 'fullscreen') await retry(() => chrome.windows.update(window.id, {state:'fullscreen'}));
}));
