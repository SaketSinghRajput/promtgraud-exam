const $ = id => document.getElementById(id);
const LIMITS = ['maxPrompts','maxChars','totalChars','cooldownSeconds','maxPaste'];
let state = null, dirty = false, timer = null;

function message(text, error = false) { $('message').textContent = text; $('message').className = text ? (error ? 'error' : 'ok') : ''; }
async function call(path, body) {
  const r = await fetch('/api/admin/' + path, body === undefined ? {} : {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(body)});
  const data = await r.json().catch(() => ({}));
  if (r.status === 401) signedOut();
  if (!r.ok) throw Error(data.error || `Request failed (${r.status})`);
  return data;
}
function signedOut() { clearInterval(timer); state = null; dirty = false; $('app').hidden = $('logout').hidden = true; $('login').hidden = false; $('signup').hidden = true; $('who').textContent = ''; }
function signedIn(data) { $('login').hidden = true; $('app').hidden = $('logout').hidden = false; render(data); clearInterval(timer); timer = setInterval(refresh, 3000); }
const OFFLINE = 'Cannot reach the exam server. Is its window still open?';
const explain = e => e instanceof TypeError ? OFFLINE : e.message;
async function refresh() {
  try { render(await call('state')); if ($('message').textContent === OFFLINE) message(''); }
  catch (e) { message(explain(e), true); }
}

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
  for (const id of ['platforms','collegeDomains','customDomains']) $(id).value = (exam?.[id] || []).join('\n');
  renderBots(exam, exam?.customDomains || []);
}
function render(data) {
  const examChanged = !state || JSON.stringify(state.exam) !== JSON.stringify(data.exam);
  state = data;
  $('who').textContent = data.role === 'examiner' ? 'Examiner' : data.role === 'admin' ? 'Admin' : '';
  // Absent for an examiner.
  $('examinerSection').hidden = !data.examiners;
  $('examiners').replaceChildren(...(data.examiners || []).map(x => {
    const row = document.createElement('tr'), cell = document.createElement('td'), remove = el('button', 'Remove', 'quiet');
    remove.type = 'button'; remove.setAttribute('aria-label', `Remove examiner ${x.name}`);
    remove.onclick = () => confirm(`Remove the examiner ${x.name}? They are signed out at once.`)
      && act('remove-examiner', {email:x.email}, `${x.name} was removed.`);
    cell.append(remove); row.append(el('td', x.name), el('td', x.email), cell); return row;
  }));
  if (examChanged && !dirty) fill();
  $('joinCode').textContent = data.joinCode;
  // A setup carried over from an older version has no platforms yet, and nothing applies until it does.
  $('status').textContent = data.exam?.platforms.length && data.exam.collegeDomains.length ? 'Setup saved' : 'Not set up';
  $('registration').textContent = data.closed ? 'Open registration' : 'Close registration';
  const testing = data.students.some(s => s.inTest);
  $('lockAll').disabled = $('unlockAll').disabled = !testing;
  // A student inside a test cannot be removed, or the limits would go with them.
  $('clear').disabled = testing;
  $('clearIdle').disabled = !data.students.length;
  $('students').replaceChildren(...data.students.map(s => {
    const row = document.createElement('tr');
    const seen = Math.max(0, Math.round((data.now - s.lastSeen) / 1000));
    const warnings = el('td', s.flags.length ? `${s.flags.length}: ${s.flags.at(-1).message}` : '', s.flags.length ? 'warn' : '');
    warnings.title = s.flags.map(f => `${new Date(f.at).toLocaleTimeString()} ${f.message}`).join('\n');
    const id = el('td', s.studentId);
    const reset = el('button', 'Reset login', 'quiet');
    reset.type = 'button'; reset.setAttribute('aria-label', `Reset the login of ${s.name}`);
    reset.onclick = () => confirm(`Delete the account of ${s.name} and sign the device out? Usage is kept, and the student can register again.`)
      && act('reset-login', {studentId:s.studentId}, `${s.name} can register again.`);
    const remove = el('button', 'Remove', 'quiet');
    remove.type = 'button'; remove.setAttribute('aria-label', `Remove ${s.name}`);
    remove.onclick = () => confirm(`Remove ${s.name}, their account and their usage record?`)
      && act('delete-student', {studentId:s.studentId}, `${s.name} was removed.`);
    id.append(' ', reset, ' ', remove);
    const screen = el('td', s.screen === 'unlocked' ? 'Unlocked' : s.locked ? 'Locked' : s.screen === 'locked' ? 'Locking…' : 'Not locked');
    for (const [label, value] of [['Lock','locked'], ['Unlock','unlocked']]) {
      const button = el('button', label, 'quiet');
      button.type = 'button'; button.disabled = !s.inTest || s.screen === value;
      button.setAttribute('aria-label', `${label} the screen of ${s.name}`);
      button.onclick = () => act('screen', {studentId:s.studentId, screen:value}, `${label} sent to ${s.name}. It takes effect within about 30 seconds.`);
      screen.append(' ', button);
    }
    const release = el('button', 'Release', 'quiet');
    release.type = 'button'; release.disabled = !s.inTest; release.setAttribute('aria-label', `Release ${s.name} from the test`);
    release.onclick = () => confirm(`End the test of ${s.name}? The panel, lock and blocking go away. Their usage on this attempt is kept.`)
      && act('release', {studentId:s.studentId}, `${s.name} was released. It takes effect within about 30 seconds.`);
    screen.append(' ', release);
    row.append(el('td', s.name), id, el('td', s.college), el('td', s.email), el('td', s.state, s.state === 'offline in test' ? 'warn' : ''), screen,
      el('td', String(s.used)), el('td', String(s.chars)), el('td', seen < 90 ? `${seen} s ago` : new Date(s.lastSeen).toLocaleString()), warnings);
    return row;
  }));
}
async function act(path, body, done) {
  try { const data = await call(path, body); if (path === 'exam') dirty = false; render(data); message(done); }
  catch (e) { message(explain(e), true); }
}
$('login').addEventListener('submit', async e => {
  e.preventDefault();
  try { await call('login', {email:$('email').value.trim(), password:$('password').value}); $('password').value = ''; message(''); signedIn(await call('state')); }
  catch (err) { message(explain(err), true); }
});
const showSignup = on => { $('signup').hidden = !on; $('login').hidden = on; message(''); };
$('toSignup').onclick = () => showSignup(true);
$('toLogin').onclick = () => { $('signup').reset(); showSignup(false); };
// The admin password approves the account: it signs in, adds the examiner and signs out again.
$('signup').addEventListener('submit', async e => {
  e.preventDefault();
  const email = $('newEmail').value.trim();
  try {
    await call('login', {password:$('approve').value});
    try { await call('add-examiner', {name:$('newName').value, email, password:$('newPassword').value}); }
    finally { await call('logout', {}); }
    $('signup').reset(); showSignup(false); $('email').value = email; $('password').value = '';
    message('Account created. Sign in with the new password.');
  } catch (err) { $('approve').value = ''; message(explain(err), true); }
});
$('logout').onclick = async () => { await call('logout', {}).catch(() => {}); message(''); signedOut(); };
$('examForm').addEventListener('input', () => { dirty = true; });
$('examForm').addEventListener('submit', e => {
  e.preventDefault();
  act('exam', {platforms:lines('platforms'), collegeDomains:lines('collegeDomains'), customDomains:lines('customDomains'),
    bots:[...$('bots').querySelectorAll('input:checked')].map(b => b.value),
    limits:Object.fromEntries(LIMITS.map(id => [id, Number($(id).value)]))}, 'Exam saved.');
});
$('examinerForm').addEventListener('submit', async e => {
  e.preventDefault();
  try {
    render(await call('add-examiner', {name:$('examinerName').value, email:$('examinerEmail').value, password:$('examinerPassword').value}));
    $('examinerForm').reset(); message('Examiner added. Give them their email and password.');
  } catch (err) { message(explain(err), true); }
});
$('lockAll').onclick = () => act('screen', {all:true, screen:'locked'}, 'Lock sent to all students inside a test.');
$('unlockAll').onclick = () => act('screen', {all:true, screen:'unlocked'}, 'Unlock sent to all students inside a test.');
$('newCode').onclick = () => act('new-code', {}, 'New join code created. Students already registered stay registered.');
$('registration').onclick = () => act('registration', {closed:!state.closed}, state.closed ? 'Registration is open.' : 'Registration is closed. Students already registered can still sign in.');
$('clearIdle').onclick = () => confirm('Remove every student who has never used a prompt or been inside a test, with their accounts?') && act('remove-idle', {}, 'Students with no activity removed.');
$('clear').onclick = () => confirm('Remove every student, their account and their usage record?') && act('clear-students', {}, 'Students removed.');
$('csv').onclick = () => {
  // A leading = + - @ would be run as a formula by spreadsheet programs.
  // Where spreadsheets split on ";" the text after one starts a cell of its own.
  const cell = v => `"${String(v).replace(/^([=+\-@\t\r])/, "'$1").replace(/([;,\t\r\n]\s*)([=+\-@])/g, "$1'$2").replace(/"/g, '""')}"`;
  const rows = [['Name','Roll number','College','Email','State','Prompts','Characters','Warnings'], ...state.students.map(s => [s.name, s.studentId, s.college, s.email, s.state, s.used, s.chars, s.flags.map(f => f.message).join('; ')])];
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([rows.map(r => r.map(cell).join(',')).join('\r\n')], {type:'text/csv'}));
  link.download = 'exam-students.csv'; link.click(); URL.revokeObjectURL(link.href);
};
call('state').then(signedIn).catch(() => signedOut());
