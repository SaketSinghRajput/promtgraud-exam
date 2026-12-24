/* Student view, shown in the toolbar popup and in the drawer over the exam page. Read-only apart from the account forms. */
const $ = id => document.getElementById(id);
let botKey = '';
let chatting = '';
const inDrawer = window.parent !== window; // the toolbar popup cannot hold a chat
// The welcome board is only for the tab opened on install, never for the drawer over a page.
let welcome = !inDrawer && location.hash === '#welcome';
let form = 'register';
let seenSignOut = false;
// After an update Chrome can keep running the old background script, which cannot serve this panel.
const STALE = 'PromptGuard was updated. Open chrome://extensions, press reload on PromptGuard, then refresh this page.';
function showChat(domain) {
  chatting = domain;
  document.body.classList.toggle('chatting', !!domain);
  $('chat').hidden = !domain;
  for (const f of $('chatFrames').children) f.hidden = f.dataset.domain !== domain;
  // Tells the page only that a chat is showing, so the drawer can widen.
  if (inDrawer) window.parent.postMessage({promptguardChat:!!domain}, '*');
}
async function openChat(domain) {
  const r = await chrome.runtime.sendMessage({type:'open-bot', domain});
  $('message').textContent = !r.ok ? r.error : r.url ? '' : STALE;
  if (!r.ok || !r.url) return;
  // Each chat keeps its own frame, so going back and switching does not lose a conversation.
  if (![...$('chatFrames').children].some(f => f.dataset.domain === domain)) {
    const f = document.createElement('iframe');
    f.dataset.domain = domain; f.title = domain; f.allow = 'clipboard-write';
    // No popups and no top navigation: a chat cannot open a tab or window, or leave the exam page.
    f.sandbox = 'allow-scripts allow-same-origin allow-forms';
    f.src = r.url;
    $('chatFrames').append(f);
  }
  showChat(domain);
}
$('back').onclick = () => showChat('');
$('reload').onclick = async () => {
  const f = [...$('chatFrames').children].find(x => x.dataset.domain === chatting);
  if (!f) return;
  const r = await chrome.runtime.sendMessage({type:'open-bot', domain:chatting});
  if (r.ok && r.url) f.src = r.url; else $('message').textContent = r.ok ? STALE : r.error;
};
function render(v) {
  const e = v.exam;
  const phase = !e ? 'none' : v.inTest ? 'active' : 'ready';
  $('status').textContent = {none:'No exam set up', active:'Test in progress', ready:'No test question on screen'}[phase];
  $('status').className = 'status ' + phase;
  $('detail').textContent = !e ? 'Your examiner has not saved the exam setup yet.'
    : !v.joined ? (v.inTest ? 'AI tools stay blocked until you sign in.' : 'Register or sign in before your test.')
    : v.screen === 'unlocked' && v.inTest ? 'Your examiner has unlocked your screen.'
    : v.screen === 'locked' && v.inTest ? 'Your examiner has locked your screen. Wait until it is unlocked.'
    : v.inTest ? 'Chrome stays on this test in full screen until you submit it. Attempts to leave are reported to your examiner.'
    : 'Chatbots open inside a test. When a test question appears on your exam website, Chrome stays on it in full screen until you submit. Attempts to leave are reported to your examiner.';
  if (v.error) $('detail').textContent = 'Cannot reach the exam server. ' + (v.inTest ? 'The limits stay in force.' : 'Check your connection.');
  $('domainHint').textContent = e ? `Use your college email address (${(e.collegeDomains || []).map(d => '@' + d).join(' or ')}). No email is sent.` : '';
  if (v.signedOut && !v.joined) {
    $('detail').textContent = 'You were signed out. ' + (v.inTest ? 'AI tools stay blocked until you sign in.' : 'Sign in again, or ask your examiner.');
    if (!seenSignOut) form = 'signin';
  }
  seenSignOut = v.signedOut && !v.joined;
  const board = welcome && !v.joined;
  $('welcome').hidden = !board;
  if (v.server) $('asExaminer').href = v.server.replace(/\/*$/, '/');
  $('register').hidden = v.joined || board || form !== 'register';
  $('signin').hidden = v.joined || board || form !== 'signin';
  $('insecure').hidden = v.joined || board || !v.insecure;
  // Signing out is for between tests. The server refuses it otherwise.
  $('signOut').hidden = !v.joined || v.inTest;
  $('usage').hidden = !(e && v.joined && v.inTest);
  if (!$('usage').hidden) {
    const l = e.limits, s = v.examState, wait = Math.ceil((s.lastSentAt + l.cooldownSeconds * 1000 - Date.now()) / 1000);
    $('prompts').textContent = Math.max(0, l.maxPrompts - s.used);
    $('chars').textContent = Math.max(0, l.totalChars - s.charsUsed);
    $('rules').textContent = (s.lastSentAt && wait > 0 ? `Next prompt in ${wait} s. ` : '') + `Each prompt: up to ${l.maxChars} characters, ${Math.min(l.maxPaste, l.maxChars)} of them pasted. No file uploads.`;
  }
  $('bots').hidden = !(e && v.joined && v.inTest && v.active);
  const key = e ? e.bots.join() : '';
  if ($('bots').hidden || key !== botKey) { if (chatting) showChat(''); $('chatFrames').replaceChildren(); }
  $('botHint').textContent = inDrawer ? 'Opens here in the panel. Sign in to your chatbot in Chrome before the test: signing in does not work inside the panel.' : 'Open your chatbots from the panel on the test page.';
  $('botList').hidden = !inDrawer;
  if (key !== botKey) {
    botKey = key;
    $('botList').replaceChildren(...(e?.bots || []).map(domain => {
      const button = document.createElement('button'); button.type = 'button'; button.textContent = 'Open ' + domain;
      button.onclick = () => openChat(domain);
      return button;
    }));
  }
  $('who').textContent = v.joined && v.student ? `Signed in as ${v.student.name} (${v.student.studentId})` : '';
}
async function refresh() {
  try { const r = await chrome.runtime.sendMessage({type:'panel-state'}); if (r.ok) render(r); else $('message').textContent = r.error; }
  catch { /* the service worker is restarting */ }
}
// The message goes to the background script, which talks to the server. The password is not stored.
async function account(button, message, done) {
  $(button).disabled = true;
  $('message').textContent = 'Please wait. When many students sign in together this can take two minutes.';
  const r = await chrome.runtime.sendMessage(message).catch(() => null);
  $(button).disabled = false;
  if (r?.ok) { $('message').textContent = ''; done(); } else $('message').textContent = r?.error || STALE;
  refresh();
}
function show(next) { form = next; welcome = false; $('message').textContent = ''; refresh(); }
$('asStudent').onclick = () => show('register');
$('toSignIn').onclick = () => show('signin');
$('toRegister').onclick = () => show('register');
$('register').addEventListener('submit', e => {
  e.preventDefault();
  account('registerBtn', {type:'register', name:$('name').value, college:$('college').value, email:$('email').value, studentId:$('studentId').value,
    password:$('password').value, consent:$('consent').checked, joinCode:$('joinCode').value}, () => $('register').reset());
});
$('signin').addEventListener('submit', e => {
  e.preventDefault();
  account('loginBtn', {type:'login', email:$('loginEmail').value, password:$('loginPassword').value}, () => $('signin').reset());
});
$('signOut').onclick = () => account('signOut', {type:'logout'}, () => { form = 'signin'; welcome = false; });
refresh(); setInterval(refresh, 1000);
