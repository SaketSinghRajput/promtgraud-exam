const $ = id => document.getElementById(id);
const LIMITS = ['maxPrompts','maxChars','totalChars','cooldownSeconds','maxPaste'];
let state = null, dirty = false, offset = 0, timer = null;

function message(text, error = false) { $('message').textContent = text; $('message').className = text ? (error ? 'error' : 'ok') : ''; }
async function call(path, body) {
  const r = await fetch('/api/admin/' + path, body === undefined ? {} : {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(body)});
  const data = await r.json().catch(() => ({}));
  if (r.status === 401) signedOut();
  if (!r.ok) throw Error(data.error || `Request failed (${r.status})`);
  return data;
}
function signedOut() { clearInterval(timer); state = null; dirty = false; $('app').hidden = $('logout').hidden = true; $('login').hidden = false; }
function signedIn(data) { $('login').hidden = true; $('app').hidden = $('logout').hidden = false; render(data); clearInterval(timer); timer = setInterval(refresh, 3000); }
const OFFLINE = 'Cannot reach the exam server. Is its window still open?';
const explain = e => e instanceof TypeError ? OFFLINE : e.message;
async function refresh() {
  try { render(await call('state')); if ($('message').textContent === OFFLINE) message(''); }
  catch (e) { message(explain(e), true); }
}

const local = ms => new Date(ms - new Date(ms).getTimezoneOffset() * 60000).toISOString().slice(0, 16);
const lines = id => $(id).value.split('\n').map(v => v.trim()).filter(Boolean);
const el = (tag, text, cls) => { const node = document.createElement(tag); node.textContent = text; if (cls) node.className = cls; return node; };

function renderBots(exam, custom) {
  const chosen = new Set(exam ? exam.bots : ['chatgpt.com','claude.ai','gemini.google.com']);
  $('bots').replaceChildren(...[...state.defaults.domains, ...custom].map(d => {
    const label = el('label', ''), box = document.createElement('input');
    box.type = 'checkbox'; box.value = d; box.checked = chosen.has(d);
    label.append(box, ' ' + d); return label;
  }));
}
// Sites typed under "Other AI sites" get a tick box at once, already ticked.
$('customDomains').addEventListener('change', () => {
  const old = new Map([...$('bots').querySelectorAll('input')].map(b => [b.value, b.checked]));
  const custom = [...new Set(lines('customDomains').map(v => v.toLowerCase().replace(/^[a-z]+:\/\//, '').replace(/^\*\./, '').split('/')[0]))]
    .filter(d => /^[a-z0-9.-]+$/.test(d) && !state.defaults.domains.includes(d));
  renderBots({bots:[...state.defaults.domains, ...custom].filter(d => old.get(d) ?? true)}, custom);
});
function fill() {
  const exam = state.exam, limits = exam?.limits || state.defaults.limits;
  for (const id of LIMITS) { [$(id).min, $(id).max] = state.defaults.ranges[id]; $(id).value = limits[id]; }
  $('title').value = exam?.title || '';
  $('examUrls').value = exam?.examUrls.join('\n') || '';
  $('customDomains').value = exam?.customDomains.join('\n') || '';
  $('startAt').value = local(exam ? exam.startAt : Date.now() + 10 * 60000);
  $('minutes').value = exam ? exam.minutes || Math.round((exam.endAt - exam.startAt) / 60000) : 60;
  renderBots(exam, exam?.customDomains || []);
}
function render(data) {
  const examChanged = !state || JSON.stringify(state.exam) !== JSON.stringify(data.exam);
  state = data; offset = data.now - Date.now();
  if (examChanged && !dirty) fill();
  $('joinCode').textContent = data.joinCode;
  const running = data.status === 'running';
  $('status').textContent = {none:'No exam set', scheduled:'Scheduled', running:'Running', ended:'Ended'}[data.status];
  $('status').className = data.status;
  $('start').disabled = running || !data.exam;
  $('extend').disabled = !running;
  $('stop').disabled = !['running','scheduled'].includes(data.status);
  $('saveNote').hidden = !running; $('saveExam').disabled = running; $('clear').disabled = running;
  const open = ['running','scheduled'].includes(data.status);
  $('lockAll').disabled = $('unlockAll').disabled = !open || !data.students.length;
  tick();
  $('students').replaceChildren(...data.students.map(s => {
    const row = document.createElement('tr');
    const seen = Math.max(0, Math.round((data.now - s.lastSeen) / 1000));
    const warnings = el('td', s.flags.length ? `${s.flags.length}: ${s.flags.at(-1).message}` : '', s.flags.length ? 'warn' : '');
    warnings.title = s.flags.map(f => `${new Date(f.at).toLocaleTimeString()} ${f.message}`).join('\n');
    const id = el('td', s.studentId);
    {
      const allow = el('button', s.mayRejoin ? 'Can rejoin' : 'Allow rejoin', 'quiet');
      allow.type = 'button'; allow.disabled = s.mayRejoin;
      allow.onclick = () => act('allow-rejoin', {studentId:s.studentId}, `${s.name} can join again, for example on another computer.`);
      id.append(' ', allow);
    }
    const screen = el('td', s.screen === 'unlocked' ? 'Unlocked' : s.locked ? 'Locked' : s.screen === 'locked' ? 'Locking…' : 'Not locked');
    for (const [label, value] of [['Lock','locked'], ['Unlock','unlocked']]) {
      const button = el('button', label, 'quiet');
      button.type = 'button'; button.disabled = !open || s.screen === value;
      button.setAttribute('aria-label', `${label} the screen of ${s.name}`);
      button.onclick = () => act('screen', {studentId:s.studentId, screen:value}, `${label} sent to ${s.name}. It takes effect within about 30 seconds.`);
      screen.append(' ', button);
    }
    row.append(el('td', s.name), id, el('td', s.state, running && s.state !== 'in exam' ? 'warn' : ''), screen,
      el('td', String(s.used)), el('td', String(s.chars)), el('td', seen < 90 ? `${seen} s ago` : new Date(s.lastSeen).toLocaleString()), warnings);
    return row;
  }));
}
function tick() {
  if (!state?.exam) { $('clock').textContent = ''; return; }
  const now = Date.now() + offset, {startAt, endAt, title} = state.exam;
  const span = ms => { const s = Math.max(0, Math.round(ms / 1000)); return `${Math.floor(s / 3600)}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; };
  $('clock').textContent = `${title} · ` + (now < startAt ? `starts in ${span(startAt - now)}` : now < endAt ? `${span(endAt - now)} left` : `ended ${new Date(endAt).toLocaleString()}`);
}
setInterval(tick, 1000);

async function act(path, body, done) {
  try { const data = await call(path, body); if (path === 'exam') dirty = false; render(data); message(done); }
  catch (e) { message(explain(e), true); }
}
$('login').addEventListener('submit', async e => {
  e.preventDefault();
  try { await call('login', {password:$('password').value}); $('password').value = ''; message(''); signedIn(await call('state')); }
  catch (err) { message(explain(err), true); }
});
$('logout').onclick = async () => { await call('logout', {}).catch(() => {}); signedOut(); };
$('examForm').addEventListener('input', () => { dirty = true; });
$('examForm').addEventListener('submit', e => {
  e.preventDefault();
  act('exam', {title:$('title').value, examUrls:lines('examUrls'), customDomains:lines('customDomains'),
    startAt:new Date($('startAt').value).getTime(), minutes:Number($('minutes').value),
    bots:[...$('bots').querySelectorAll('input:checked')].map(b => b.value),
    limits:Object.fromEntries(LIMITS.map(id => [id, Number($(id).value)]))}, 'Exam saved.');
});
$('tagForm').addEventListener('submit', async e => {
  e.preventDefault();
  try {
    const {host, token} = await call('tag', {site:$('tagSite').value});
    $('tagText').value = `<meta name="ai-exam" content="${token}">`; $('tagBox').hidden = false;
    // The demo page lives on this server, so it only accepts a tag made for this server's address.
    $('tagDemo').hidden = host !== location.hostname;
    $('tagDemo').firstElementChild.href = '/demo-tag?token=' + token;
    message(`Tag for ${host} is ready.`);
  } catch (err) { message(explain(err), true); }
});
$('start').onclick = () => dirty ? message('Save your changes first.', true) : act('start', {}, 'Exam started. Students follow within about 30 seconds.');
$('stop').onclick = () => confirm('Stop the exam for everyone now?') && act('stop', {}, 'Exam stopped.');
$('extend').onclick = () => act('extend', {minutes:5}, 'Added 5 minutes.');
$('lockAll').onclick = () => act('screen', {all:true, screen:'locked'}, 'Lock sent to all joined students.');
$('unlockAll').onclick = () => act('screen', {all:true, screen:'unlocked'}, 'Unlock sent to all joined students.');
$('newCode').onclick = () => act('new-code', {}, 'New join code created. Students already joined stay joined.');
$('clear').onclick = () => confirm('Remove every student and their usage record?') && act('clear-students', {}, 'Students removed.');
$('csv').onclick = () => {
  // A leading = + - @ would be run as a formula by spreadsheet programs.
  const cell = v => `"${String(v).replace(/^([=+\-@\t\r])/, "'$1").replace(/"/g, '""')}"`;
  const rows = [['Name','Roll number','State','Prompts','Characters','Warnings'], ...state.students.map(s => [s.name, s.studentId, s.state, s.used, s.chars, s.flags.map(f => f.message).join('; ')])];
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([rows.map(r => r.map(cell).join(',')).join('\r\n')], {type:'text/csv'}));
  link.download = 'exam-students.csv'; link.click(); URL.revokeObjectURL(link.href);
};
call('state').then(signedIn).catch(() => signedOut());
