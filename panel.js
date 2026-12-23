/* Student view, shown in the toolbar popup and in the drawer over the exam page. Read-only apart from joining. */
const $ = id => document.getElementById(id);
const span = ms => { const s = Math.max(0, Math.round(ms / 1000)); return `${Math.floor(s / 3600)}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; };
let botKey = '';
let chatting = '';
const inDrawer = window.parent !== window; // the toolbar popup cannot hold a chat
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
  const e = v.exam, now = Date.now() + v.offset;
  const phase = !e ? 'none' : now >= e.endAt ? 'ended' : now < e.startAt ? 'scheduled' : v.active ? 'active' : 'running';
  $('status').textContent = {none:'No exam scheduled', ended:'Exam finished', scheduled:'Starts in ' + (e ? span(e.startAt - now) : ''), active:'Exam running · ' + (e ? span(e.endAt - now) : '') + ' left', running:'Exam open: go to the exam page'}[phase];
  $('status').className = 'status ' + phase;
  $('detail').textContent = e && phase !== 'ended' ? e.title : phase === 'ended' ? 'AI restrictions are lifted.' : '';
  if (phase === 'scheduled') $('detail').textContent += '. Chatbots open when the exam starts.';
  if (v.joined && (phase === 'scheduled' || phase === 'active' || phase === 'running')) $('detail').textContent += v.screen === 'unlocked' ? ' Your examiner has unlocked your screen.'
    : v.screen === 'locked' ? ' Your examiner has locked your screen: Chrome stays on the test until you are unlocked or the exam ends.'
    : ' After you press Start on the test, Chrome stays on it in full screen until the exam ends. Attempts to leave are reported to your examiner.';
  if (v.error) $('detail').textContent = 'Cannot reach the exam server. ' + (phase === 'active' ? 'The limits stay in force.' : 'Check your connection.');
  if (v.signedOut && !v.joined) $('detail').textContent = 'You were signed out. Join again, or ask your examiner.';
  $('join').hidden = v.joined;
  $('usage').hidden = !(e && v.joined && phase !== 'ended');
  if (!$('usage').hidden) {
    const l = e.limits, s = v.examState, wait = Math.ceil((s.lastSentAt + l.cooldownSeconds * 1000 - Date.now()) / 1000);
    $('prompts').textContent = Math.max(0, l.maxPrompts - s.used);
    $('chars').textContent = Math.max(0, l.totalChars - s.charsUsed);
    $('rules').textContent = (s.lastSentAt && wait > 0 ? `Next prompt in ${wait} s. ` : '') + `Each prompt: up to ${l.maxChars} characters, ${Math.min(l.maxPaste, l.maxChars)} of them pasted. No file uploads.`;
  }
  $('bots').hidden = !(e && v.joined && phase === 'active');
  const key = e ? e.bots.join() : '';
  if ($('bots').hidden || key !== botKey) { if (chatting) showChat(''); $('chatFrames').replaceChildren(); }
  $('botHint').textContent = inDrawer ? 'Opens here in the panel. Sign in to your chatbot in Chrome before the exam: signing in does not work inside the panel.' : 'Open your chatbots from the panel on the exam page.';
  $('botList').hidden = !inDrawer;
  if (key !== botKey) {
    botKey = key;
    $('botList').replaceChildren(...(e?.bots || []).map(domain => {
      const button = document.createElement('button'); button.type = 'button'; button.textContent = 'Open ' + domain;
      button.onclick = () => openChat(domain);
      return button;
    }));
  }
  $('who').textContent = v.joined && v.student ? `Joined as ${v.student.name} (${v.student.studentId})` : '';
}
async function refresh() {
  try { const r = await chrome.runtime.sendMessage({type:'panel-state'}); if (r.ok) render(r); else $('message').textContent = r.error; }
  catch { /* the service worker is restarting */ }
}
$('join').addEventListener('submit', async e => {
  e.preventDefault(); $('joinBtn').disabled = true;
  const r = await chrome.runtime.sendMessage({type:'join', name:$('name').value, studentId:$('studentId').value, joinCode:$('joinCode').value});
  $('joinBtn').disabled = false; $('message').textContent = r.ok ? '' : r.error; refresh();
});
refresh(); setInterval(refresh, 1000);
