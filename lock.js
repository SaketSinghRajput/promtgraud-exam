/* While a student is inside a test, their browser is held on that tab until the test ends or the
   examiner unlocks them.
   Loaded by background.js. An extension cannot block Alt+Tab or the Windows key, so leaving Chrome is
   pulled back where Windows permits it, and reported to the examiner in every case. */
'use strict';
let lockQueue = Promise.resolve();
const lockJob = job => (lockQueue = lockQueue.then(job).catch(console.error));
const getLock = async () => (await chrome.storage.local.get('lock')).lock || null;
const saveLock = lock => chrome.storage.local.set({lock});

/* The lock and test, if the lock applies right now. */
async function held() {
  const lock = await getLock();
  if (!lock) return null;
  const remote = await getRemote();
  if (remote.screen === 'unlocked' || remote.test?.id !== lock.testId || (await getSettings()).mode !== 'exam') return null;
  return {lock, remote};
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

/* A question is on screen in this tab: it is the one to hold. */
function armLock(tab) {
  return lockJob(async () => {
    const remote = await getRemote(), {test} = remote;
    if (!onTestSite(tab.url, remote)) return;
    const old = await getLock();
    if (old?.testId === test.id && old.tabId === tab.id) return updateLock();
    await saveLock({testId:test.id, tabId:tab.id, windowId:tab.windowId, url:tab.url, exits:old?.testId === test.id ? old.exits : 0, engaged:false});
    await updateLock();
  });
}
/* A test with no tab to hold (begun by its address, taken over from another device, or the browser
   was restarted): take the tab showing it, or open it again. */
async function takeTab(remote, exits) {
  const {test, screen} = remote, address = t => t.pendingUrl || t.url;
  const tabs = (await chrome.tabs.query({url:['http://*/*','https://*/*']})).filter(t => hostOf(address(t)) === test.host);
  let tab = tabs.find(t => address(t) === test.url) || tabs.find(t => t.active) || tabs[0];
  if (!tab && screen !== 'unlocked') tab = await retry(() => chrome.tabs.create({url:test.url, active:true}));
  if (!tab) return null;
  const lock = {testId:test.id, tabId:tab.id, windowId:tab.windowId, url:address(tab) || test.url, exits, engaged:false};
  await saveLock(lock);
  return lock;
}
/* Engages or releases the lock to match the test. Runs inside lockJob(). */
async function updateLock() {
  let lock = await getLock();
  const remote = await getRemote(), {test, screen} = remote;
  const release = async () => { if (lock?.engaged) await retry(() => chrome.windows.update(lock.windowId, {state:'maximized'})); };
  if (!test || (await getSettings()).mode !== 'exam') {
    await chrome.storage.local.remove('lock');
    return release();
  }
  if (lock?.testId !== test.id || !await chrome.tabs.get(lock.tabId).catch(() => null)) lock = await takeTab(remote, lock?.testId === test.id ? lock.exits : 0);
  if (!lock) return;
  // Unlocked by the examiner: keep the record so the lock can engage again.
  if (screen === 'unlocked') {
    if (!lock.engaged) return;
    await saveLock({...lock, engaged:false});
    return release();
  }
  if (lock.engaged) return;
  await saveLock({...lock, engaged:true});
  return bringBack(lock);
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
  const {lock, remote} = now;
  let tab = created;
  // A test that opens in its own tab or window starts out blank; give it a moment to show its address.
  if (tab.openerTabId === lock.tabId && !onTestSite(tab.pendingUrl || tab.url, remote)) {
    await new Promise(r => setTimeout(r, 1000));
    tab = await chrome.tabs.get(created.id).catch(() => null);
    if (!tab) return;
  }
  if (tab.openerTabId === lock.tabId && onTestSite(tab.pendingUrl || tab.url, remote)) {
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
    if (onTestSite(url, now.remote)) {
      // Closing the tab reopens the last test page, not whatever else the website showed since.
      const {key} = now.remote.test, {platforms} = now.remote.exam;
      if (url !== now.lock.url && (key ? G.attemptKey(url, platforms) === key : !G.listPage(url, platforms) && !G.resultPage(url, platforms))) await saveLock({...now.lock, url});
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
