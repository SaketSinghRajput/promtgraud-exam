/* PromptGuard exam server: admin dashboard + student sync API. Node standard library only.
   node server/server.js            listen on port 8787
   node server/server.js --reset-password
   Environment: PORT, HOST (127.0.0.1 behind a proxy), DATA_DIR, ADMIN_PASSWORD, ADMIN_LOCAL_ONLY=1 */
'use strict';
const http = require('node:http'), fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
require('../common.js');
const G = globalThis.PromptGuard;

const STALE_MS = 75000, SESSION_MS = 8 * 3600e3, MAX_STUDENTS = 1000;
const PUBLIC = path.join(__dirname, 'public');
const PRIVACY = path.join(PUBLIC, 'privacy.html');
const FILES = {'/': ['admin.html','text/html'], '/admin.js': ['admin.js','text/javascript'], '/admin.css': ['admin.css','text/css']};
const sha = v => crypto.createHash('sha256').update(String(v)).digest('hex');
const same = (a, b) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
// Anything but a string or a number counts as empty: String() of an object can throw.
const text = (v, max) => (typeof v === 'string' || typeof v === 'number' ? String(v) : '').replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e]/g, ' ').trim().slice(0, max);
// What a person types about themselves: lookalike forms and invisible characters must not make a second identity.
const typed = (v, max) => text(typeof v === 'string' ? v.normalize('NFKC').replace(/\p{Cf}/gu, '').replace(/\s+/g, ' ') : v, max);
const count = (v, max = 1e6) => Math.min(max, Math.max(0, Math.round(Number(v) || 0)));
// Too widely shared to belong to any one college; as an exam platform each would take in every website under it.
const PUBLIC_SUFFIXES = new Set(('co.in ac.in edu.in org.in net.in gov.in res.in nic.in co.uk ac.uk org.uk com.au edu.au ' +
  'github.io gitlab.io vercel.app netlify.app herokuapp.com web.app firebaseapp.com pages.dev workers.dev azurewebsites.net appspot.com onrender.com').split(' '));
// The most common passwords of 8 characters or more.
const COMMON_PASSWORDS = new Set(('password password1 password123 passw0rd p@ssw0rd 12345678 123456789 1234567890 11111111 00000000 87654321 ' +
  'qwerty123 qwertyuiop 1q2w3e4r 1qaz2wsx abc12345 abcd1234 iloveyou sunshine princess football baseball welcome1 welcome123 admin123 india123 student123').split(' '));
const SCRYPT = {N:16384, r:8, p:5};
const scrypt = (pw, salt, {N, r, p}) => new Promise((resolve, reject) => crypto.scrypt(pw, salt, 32, {N, r, p}, (e, key) => e ? reject(e) : resolve(key)));
const rowId = studentId => 'id:' + String(studentId).toLowerCase();
// Usage is remembered for this many earlier attempts, so going back to one does not start it again.
const HISTORY = 200;
// Password hashing: how many run at once, and how many may wait from one address or altogether.
// A whole lab shares one address, so one address may queue a large class. Nobody waits longer than HASH_WAIT_MS:
// after that they are told the server is busy, and the extension tries again.
const HASHERS = 4, LANE_MAX = 400, UNKNOWN_MAX = 20, QUEUE_MAX = 600, HASH_WAIT_MS = 20000, REGISTER_PER_MINUTE = 600;

const newCode = () => Array.from({length:8}, () => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[crypto.randomInt(32)]).join('');

function createServer({dataDir = path.join(__dirname, 'data'), password, adminLocalOnly = false, log = console.log, now = Date.now, hashWaitMs = HASH_WAIT_MS, registerPerMinute = REGISTER_PER_MINUTE} = {}) {
  fs.mkdirSync(dataDir, {recursive:true});
  const file = path.join(dataDir, 'state.json');
  let db = {admin:null, exam:null, students:{}};
  if (fs.existsSync(file)) db = JSON.parse(fs.readFileSync(file, 'utf8'));
  db.accounts ||= {}; // email -> {name, college, email, studentId, salt, hash, N, r, p, createdAt}
  db.examiners ||= {}; // email -> {name, email, salt, hash, createdAt}. Added by the admin only.
  db.released ||= []; // ids of tests that are over, so a signed-out device can be told to let go
  // State from 1.7 and earlier: the timing and exam tag are dropped. The join code and student rows are kept.
  db.joinCode ||= newCode();
  delete db.tagKey;
  if (db.exam) {
    const {platforms = [], collegeDomains = [], bots = [], customDomains = [], limits} = db.exam;
    db.exam = {platforms, collegeDomains, bots, customDomains, limits:G.normalizeExam(limits)};
  }
  const emptyRow = () => ({used:0, chars:0, high:0, log:[], flags:[], exits:0, instance:null, test:null, history:{}, closed:[]});
  for (const [id, row] of Object.entries(db.students)) {
    const {examId, active, mayRejoin, ...rest} = row;
    db.students[id] = {...emptyRow(), ...rest};
    // A device signed in before there were accounts has to register, which checks the email.
    if (!Object.values(db.accounts).some(a => rowId(a.studentId) === id)) db.students[id].token = null;
  }
  let pending = null;
  const flush = () => {
    clearTimeout(pending); pending = null;
    fs.writeFileSync(file + '.tmp', JSON.stringify(db)); fs.renameSync(file + '.tmp', file);
  };
  const save = () => { pending ??= setTimeout(flush, 200); };
  const hashPassword = (pw, salt) => crypto.scryptSync(pw, salt, 32).toString('hex');
  if (password || !db.admin) {
    const pw = password || crypto.randomBytes(12).toString('base64url');
    if (pw.length < 10) throw Error('ADMIN_PASSWORD must be at least 10 characters');
    const salt = crypto.randomBytes(16).toString('hex');
    db.admin = {salt, hash:hashPassword(pw, salt)};
    if (!password) log(`\nNew admin password (shown once): ${pw}\n`);
  }
  flush();

  const sessions = new Map(); // sha(token) -> {until, email}; no email means the admin
  const failures = new Map(); // key -> {n, until}
  const locked = key => (failures.get(key)?.until || 0) > now();
  function failed(key, limit, ms) {
    if (failures.size >= 5000 && !failures.has(key)) {
      // Never wipe every counter: drop the ones that lock nobody, then the oldest.
      for (const [k, f] of failures) if (f.until <= now()) failures.delete(k);
      while (failures.size >= 5000) failures.delete(failures.keys().next().value);
    }
    const f = failures.get(key) || {n:0, until:0};
    f.n++; if (f.n >= limit) { f.n = 0; f.until = now() + ms; }
    failures.set(key, f);
  }

  const publicExam = () => db.exam && {...db.exam};

  function cleanExam(body) {
    const list = v => Array.isArray(v) ? v : [];
    const email = v => String(v).trim().replace(/^@/, '');
    for (const [values, what] of [[list(body.platforms), 'a website address'], [list(body.collegeDomains).map(email), 'an email domain'], [list(body.customDomains), 'a website address']]) {
      const bad = values.find(v => !G.normalizeDomain(v));
      if (bad !== undefined) throw Error(`"${text(bad, 80)}" is not ${what}`);
    }
    const hosts = (values, max) => [...new Set(values.map(G.normalizeDomain).filter(Boolean))].slice(0, max);
    const customDomains = hosts(list(body.customDomains), 1e4).filter(d => !G.DEFAULT_DOMAINS.includes(d)).slice(0, 50);
    const all = [...G.DEFAULT_DOMAINS, ...customDomains];
    const bots = [...new Set(list(body.bots).map(G.normalizeDomain))].filter(d => all.includes(d));
    if (!bots.length) throw Error('Allow at least one AI chatbot');
    const platforms = hosts(list(body.platforms), 20), collegeDomains = hosts(list(body.collegeDomains).map(email), 20);
    if (!platforms.length) throw Error('Add your test platform website');
    if (!collegeDomains.length) throw Error('Add your college email domain');
    for (const host of platforms) {
      // Refused in both directions: google.com would take in gemini.google.com.
      if (G.matchesDomain(host, all) || all.some(d => G.matchesDomain(d, [host]))) throw Error(`${host} is or includes an AI site and cannot be an exam platform`);
      if (PUBLIC_SUFFIXES.has(host)) throw Error(`${host} is shared by many websites. Enter your platform's own domain.`);
    }
    for (const host of collegeDomains) if (PUBLIC_SUFFIXES.has(host)) throw Error(`${host} is shared by many colleges. Enter your college's own domain.`);
    return {platforms, collegeDomains, bots, customDomains, limits:G.normalizeExam(body.limits)};
  }

  // What the examiner asked for this student's screen. It belongs to one test, so the next one starts at 'auto'.
  const screenOf = s => s.test && s.screen?.testId === s.test.id ? s.screen.value : 'auto';

  // A test is one attempt: its usage is counted here, whichever device or installation reports it.
  const testOf = v => {
    if (!v || typeof v !== 'object' || !db.exam) return null;
    const id = text(v.id, 60), host = G.normalizeDomain(v.host), url = text(v.url, 500);
    if (!id || !host || !G.matchesDomain(host, db.exam.platforms) || !/^https?:\/\//i.test(url)) return null;
    // Which attempt this is comes from the address, not from what the device calls it.
    return {id, host, url, key:G.attemptKey(url, db.exam.platforms)};
  };
  // Where a test's count is filed: its attempt, or its page when the address has no attempt number.
  const slotOf = test => { try { const u = new URL(test.url); return test.key || u.hostname + u.pathname; } catch { return test.key || null; } };
  const earlier = (s, key) => key && Object.hasOwn(s.history, key) ? s.history[key] : null;
  // Only what was used is kept, and of the log only the last prompt, which the cooldown needs.
  function keepCount(s, slot, {used, chars, log}) {
    if (!slot || !(used || chars)) return;
    delete s.history[slot]; s.history[slot] = {used, chars, log:log.slice(-1)};
    const extra = Object.keys(s.history).slice(0, -HISTORY);
    for (const old of extra) delete s.history[old];
    if (extra.length) flag(s, 'So many attempts that the oldest counts were dropped', 'history');
  }
  // "over": the platform showed that the test was submitted, so its page starts fresh next time.
  function closeTest(s, over = false) {
    const {id, key} = s.test, slot = s.test.slot || slotOf(s.test);
    if (over && !key) delete s.history[slot]; else keepCount(s, slot, s);
    db.released = [...db.released.slice(-499), id];
    Object.assign(s, {test:null, locked:false, closed:[...s.closed.slice(-19), id]});
  }
  function openTest(s, test) {
    if (s.test) closeTest(s);
    const slot = slotOf(test), {used = 0, chars = 0, log = []} = earlier(s, slot) || {};
    Object.assign(s, {test:{...test, slot, startedAt:now()}, used, chars, high:used, log, exits:0, instance:null});
  }
  const usageOf = body => ({used:count(body.used, 1000), chars:count(body.chars), log:(Array.isArray(body.log) ? body.log : []).slice(-100).map(e => ({at:count(e?.at, 1e14), chars:count(e?.chars)}))});

  function syncStudent(student, body) {
    if (student.test && now() - student.lastSeen > STALE_MS) flag(student, `No contact for ${Math.round((now() - student.lastSeen) / 1000)} s during a test`, 'contact');
    // Tests the extension saw finish, with the last count of each.
    for (const done of (Array.isArray(body.ended) ? body.ended : []).slice(-20)) {
      const id = text(done?.id, 60);
      if (!id || student.closed.includes(id)) continue;
      const usage = usageOf(done);
      if (student.test?.id !== id) {
        // A test the server never saw, e.g. taken wholly offline: what was used in it still counts.
        const unseen = testOf(done), slot = unseen && slotOf(unseen);
        if (slot && !(done.over === true && !unseen.key) && usage.used > (earlier(student, slot)?.used || 0)) keepCount(student, slot, usage);
        student.closed = [...student.closed.slice(-19), id]; continue;
      }
      if (usage.used >= student.used) Object.assign(student, usage);
      closeTest(student, done.over === true);
    }
    const id = text(body.test?.id, 60), given = testOf(body.test);
    if (id && student.test?.id === id) {
      if (given) {
        student.test.url = given.url;
        if (!student.test.key && given.key) {
          student.test.key = student.test.slot = given.key;
          // Back in an attempt that was counted before: what was used then still counts.
          const before = earlier(student, given.key);
          if (before) Object.assign(student, {used:student.used + before.used, chars:student.chars + before.chars, high:student.used + before.used, log:[...before.log, ...student.log].slice(-100), instance:null});
        }
      }
    } else if (given && !student.closed.includes(given.id) && (!student.test || (given.key && student.test.key && given.key !== student.test.key))) {
      openTest(student, given);
    }
    if (!student.test) return null;
    const server = {used:student.used, charsUsed:student.chars, log:student.log};
    // Another test is running for this student: the extension takes it over, with its count.
    if (student.test.id !== id) return server;
    const usage = usageOf(body), instance = text(body.instance, 60);
    const changed = student.instance !== instance;
    // A refund gives back the last prompt, so the count may be one below the highest seen, never lower.
    const high = student.high || student.used;
    if (usage.used < (changed ? student.used : high - 1)) {
      if (!changed) flag(student, `Prompt counter went back from ${student.used} to ${usage.used}`, 'counter');
      return server;
    }
    // Characters only go down with a refunded prompt, and by no more than one prompt's worth.
    usage.chars = Math.max(usage.chars, student.chars - (usage.used < student.used ? db.exam?.limits.maxChars || 0 : 0));
    Object.assign(student, usage, {instance, high:Math.max(high, usage.used)});
    const exits = count(body.exits, 100000);
    if (exits > student.exits) flag(student, `Tried to leave the test tab (${exits} ${exits === 1 ? 'time' : 'times'} so far)`, 'exits');
    student.exits = exits;
    student.locked = body.locked === true;
    return null;
  }

  const examinerList = () => Object.values(db.examiners).map(({name, email}) => ({name, email})).sort((a, b) => a.name.localeCompare(b.name));
  // Who the examiners are is for the admin only.
  function adminState(user) {
    const accounts = new Map(Object.values(db.accounts).map(a => [rowId(a.studentId), a]));
    return {now:now(), role:user ? 'examiner' : 'admin', ...(user ? {} : {examiners:examinerList()}), joinCode:db.joinCode, closed:!!db.closed, exam:publicExam(), defaults:{domains:G.DEFAULT_DOMAINS, limits:G.EXAM_DEFAULTS, ranges:G.EXAM_RANGES},
      students:Object.values(db.students).map(s => {
        const online = now() - s.lastSeen < STALE_MS, inTest = !!s.test;
        const account = accounts.get(rowId(s.studentId));
        const flags = s.flags.map(f => ({at:f.at, message:f.times > 1 && f.kind !== 'exits' ? `${f.message} (${f.times} times)` : f.message}));
        return {studentId:s.studentId, name:s.name, college:account?.college || '', email:account?.email || '', lastSeen:s.lastSeen, inTest,
          state:inTest ? (online ? 'in test' : 'offline in test') : online ? 'ready' : 'offline',
          used:s.used, chars:s.chars, flags, screen:screenOf(s), locked:online && inTest && !!s.locked};
      }).sort((a, b) => a.name.localeCompare(b.name))};
  }

  // One warning of each kind, with how often it happened, so repeating one cannot push the others out.
  const flag = (student, message, kind) => {
    const before = student.flags.find(f => f.kind === kind);
    student.flags = [...student.flags.filter(f => f !== before).slice(-19), {at:now(), message, kind, times:(before?.times || 0) + 1}];
  };
  const accountFor = studentId => Object.values(db.accounts).find(a => rowId(a.studentId) === rowId(studentId));
  const full = studentId => !db.students[rowId(studentId)] && Object.keys(db.students).length >= MAX_STUDENTS;

  // Passwords are taken exactly as typed: no trimming, no cutting short.
  const passwordOf = body => typeof body.password === 'string' && body.password.length <= 128 ? body.password.normalize('NFC') : '';
  // One queue per address, served in turn, so a flood from one place does not hold up everyone else.
  // A turn that comes too late is given up, so the answer arrives before the extension stops waiting.
  const lanes = new Map(); // lane -> waiting turns
  let hashing = 0, waiting = 0;
  const nextHash = () => {
    while (hashing < HASHERS && waiting) {
      const [lane, queue] = lanes.entries().next().value;
      lanes.delete(lane);
      const turn = queue.shift();
      if (queue.length) lanes.set(lane, queue); // to the back of the line
      waiting--; hashing++; turn();
    }
  };
  async function slowHash(lane, max, password, salt, params) {
    const queue = lanes.get(lane) || [];
    const busy = () => Object.assign(Error('The server is busy. Try again in a moment.'), {status:503}), queuedAt = Date.now();
    if (queue.length >= max || waiting >= QUEUE_MAX) throw busy();
    await new Promise(turn => { queue.push(turn); lanes.set(lane, queue); waiting++; nextHash(); });
    try {
      if (Date.now() - queuedAt > hashWaitMs) throw busy();
      return await scrypt(password, salt, params);
    } finally { hashing--; nextHash(); }
  }
  // Unknown emails are checked against this, so they take as long to refuse as a wrong password.
  const nobody = {salt:crypto.randomBytes(16).toString('hex'), hash:crypto.randomBytes(32).toString('hex'), ...SCRYPT};

  // One device per account: a new sign-in replaces the old token. Usage stays with the roll number.
  function signIn(account, device) {
    // Remembered so that wrong passwords sent by others cannot delay this student's own browser.
    if (device) account.device = sha(device);
    const id = rowId(account.studentId), old = db.students[id];
    const token = crypto.randomBytes(24).toString('base64url');
    const student = {...(old || emptyRow()), studentId:account.studentId, name:account.name, token:sha(token), lastSeen:now()};
    if (old?.token) flag(student, 'Signed in again; the previous device was signed out', 'signin');
    db.students[id] = student; save();
    return {token, student:{name:student.name, studentId:student.studentId}};
  }

  async function register(body, ip) {
    if (body.consent !== true) return [400, {error:'Tick the box to agree before registering'}];
    if (db.closed) return [409, {error:'Registration is closed. Ask your examiner.'}];
    // Only wrong codes are held back: a whole class can share one address, and one person must not stop the rest.
    const codeKey = 'code:' + ip;
    if (!same(sha(text(body.joinCode, 20).toUpperCase()), sha(db.joinCode))) {
      if (locked(codeKey)) return [429, {error:'Too many wrong join codes. Wait a minute.'}];
      failed(codeKey, 100, 60000); return [403, {error:'Wrong join code'}];
    }
    const name = typed(body.name, 60), college = typed(body.college, 100), studentId = typed(body.studentId, 80).replace(/ /g, '').slice(0, 40), email = typed(body.email, 255).toLowerCase();
    if (!name || !college || !studentId) return [400, {error:'Enter your name, college and roll number'}];
    if (!/^[A-Za-z0-9\/_.-]+$/.test(studentId)) return [400, {error:'Use only letters, digits and - / _ . in your roll number'}];
    if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return [400, {error:'Enter a valid email address'}];
    // A check of the address only: no email is sent, so it does not prove who owns it.
    const domains = db.exam?.collegeDomains || [], host = email.split('@')[1];
    if (!domains.length) return [409, {error:'Your examiner has not finished setting up yet'}];
    if (G.normalizeDomain(host) !== host || !G.matchesDomain(host, domains)) return [403, {error:`Use your college email address (@${domains.join(' or @')})`}];
    const password = passwordOf(body);
    if (password.length < 8) return [400, {error:'Use a password of 8 to 128 characters'}];
    if (COMMON_PASSWORDS.has(password.toLowerCase()) || [email, email.split('@')[0], studentId.toLowerCase()].includes(password.toLowerCase())) return [400, {error:'That password is too easy to guess. Choose another.'}];
    const taken = () => {
      const byRoll = accountFor(studentId);
      if (!Object.hasOwn(db.accounts, email) && !byRoll) return null;
      const row = byRoll && db.students[rowId(studentId)];
      if (row) { flag(row, `Someone tried to register with this roll number as "${name}"`, 'register'); save(); }
      return [409, {error:'That email or roll number is already registered. Sign in, or ask your examiner to reset your login.'}];
    };
    // High and short: a whole class can share one address. It only slows a script that fills the class list.
    // Before the "already registered" answer, so that cannot be asked without limit either.
    const key = 'register:' + ip;
    if (locked(key)) return [429, {error:'Too many registrations from this network. Wait a minute.'}];
    failed(key, registerPerMinute, 60000);
    const early = taken();
    if (early) return early;
    const salt = crypto.randomBytes(16).toString('hex');
    const hash = (await slowHash(ip, LANE_MAX, password, salt, SCRYPT)).toString('hex');
    // Checked again: another request may have registered while the password was being hashed.
    const late = taken();
    if (late) return late;
    if (full(studentId) || Object.keys(db.accounts).length >= MAX_STUDENTS) return [409, {error:'Class is full'}];
    const account = db.accounts[email] = {name, college, email, studentId, salt, hash, ...SCRYPT, createdAt:now()};
    return [200, signIn(account, text(body.instance, 60))];
  }

  async function login(body, ip) {
    const email = typed(body.email, 255).toLowerCase().slice(0, 254), password = passwordOf(body);
    const account = Object.hasOwn(db.accounts, email) ? db.accounts[email] : null;
    // Addresses with no account are refused unhashed after many tries. Real students are not affected.
    const unknown = 'unknown:' + ip;
    if (!account && locked(unknown)) return [429, {error:'Too many wrong passwords. Wait a few minutes.'}];
    // Keyed by address and email, so nobody can lock the rest of the school out. The browser this account
    // last signed in on is counted by itself, so a classmate on the same network cannot keep its owner out.
    const device = text(body.instance, 60), own = !!device && account?.device === sha(device);
    const key = `login:${own ? 'own' : ip}|${email}`, total = 'account:' + email;
    if (locked(key)) return [429, {error:'Too many wrong passwords. Wait half a minute.'}];
    // After 100 misses from anywhere, each address gets one try at a time. The account is never shut to its owner.
    // Counted before the slow hash, so requests sent side by side cannot slip past the limit.
    const before = failures.has(key) ? {...failures.get(key)} : null;
    failed(key, failures.get(total)?.n >= 100 ? 1 : 5, 30000);
    failed(total, Infinity, 0);
    if (!account) failed(unknown, 100, 60000);
    const {salt, hash, N, r, p} = account || nobody;
    let given;
    try { given = await slowHash(account ? ip : ip + ' unknown', account ? LANE_MAX : UNKNOWN_MAX, password, salt, {N, r, p}); }
    catch (e) {
      // "Busy" is not a wrong password, so trying again must not lock the student out.
      if (e.status === 503) { if (before) failures.set(key, before); else failures.delete(key); }
      throw e;
    }
    // The account may have been reset while the password was being hashed.
    if (!account || db.accounts[email] !== account || !crypto.timingSafeEqual(given, Buffer.from(hash, 'hex'))) return [403, {error:'Wrong email or password'}];
    failures.delete(key); failures.delete(total);
    if (full(account.studentId)) return [409, {error:'Class is full'}];
    return [200, signIn(account, device)];
  }

  async function api(req, res, url, ip, secure, direct) {
    const route = `${req.method} ${url.pathname}`;
    const send = (code, body, headers = {}) => { res.writeHead(code, {'Content-Type':'application/json', 'Cache-Control':'no-store', ...headers}); res.end(JSON.stringify(body)); };
    let body = {};
    if (req.method === 'POST') {
      // A JSON content type cannot be sent cross-site without a preflight, which this server never grants.
      if (!String(req.headers['content-type']).startsWith('application/json')) return send(415, {error:'JSON only'});
      const chunks = []; let size = 0;
      for await (const c of req) { size += c.length; if (size > 65536) return send(413, {error:'Too large'}); chunks.push(c); }
      try { body = JSON.parse(Buffer.concat(chunks).toString() || '{}'); } catch { return send(400, {error:'Bad JSON'}); }
      if (!body || typeof body !== 'object') return send(400, {error:'Bad JSON'});
    }

    // A device that was signed out during a test asks here whether that test is over. Test ids are random.
    if (route === 'GET /api/info') return send(200, {now:now(), exam:publicExam(), ...(db.released.includes(url.searchParams.get('test')) ? {released:true} : {})});
    if (route === 'POST /api/register' || route === 'POST /api/login') {
      try { return send(...await (url.pathname === '/api/register' ? register : login)(body, ip)); }
      catch (e) { if (e.status) return send(e.status, {error:e.message}); throw e; }
    }
    const bearer = () => {
      const given = String(req.headers.authorization || '').replace(/^Bearer /, ''), token = sha(given);
      return given && Object.values(db.students).find(s => s.token && same(s.token, token));
    };
    if (route === 'POST /api/logout') {
      const student = bearer();
      if (!student) return send(401, {error:'Sign in again'});
      // Checked here and not only in the extension: signing out would drop the student from a test.
      if (student.test) return send(409, {error:'You can sign out after your test'});
      student.token = null; save();
      return send(200, {ok:true});
    }
    if (route === 'POST /api/sync') {
      const student = bearer();
      if (!student) return send(401, {error:'Sign in again'});
      const restore = syncStudent(student, body);
      student.lastSeen = now(); save();
      const {id, key, host, url:page} = student.test || {};
      return send(200, {now:now(), exam:publicExam(), test:id ? {id, key, host, url:page} : null, restore, screen:screenOf(student), student:{name:student.name, studentId:student.studentId}});
    }

    if (!url.pathname.startsWith('/api/admin/')) return send(404, {error:'Not found'});
    if (route === 'POST /api/admin/login') {
      // Sign-in on this computer has its own counter and skips the shared one, so outsiders cannot lock the examiner out.
      // An email means an examiner; without one it is the admin password. Each is counted apart,
      // so signing in to one account does not give more guesses at another.
      const email = text(body.email, 254).toLowerCase();
      const key = (direct ? 'admin-direct' : 'admin:' + ip) + (email ? ' ' + email : '');
      if (locked(key) || (!direct && locked('admin:*'))) return send(429, {error:'Too many wrong passwords. Wait a few minutes.'});
      const account = !email ? db.admin : Object.hasOwn(db.examiners, email) ? db.examiners[email] : null;
      const password = email ? passwordOf(body) : String(body.password || '').slice(0, 200);
      // An unknown email is hashed too, so it takes as long to refuse as a wrong password.
      const right = same(hashPassword(password, (account || nobody).salt), (account || nobody).hash);
      if (!account || !right) {
        failed(key, 5, 5 * 60000); if (!direct) failed('admin:*', 50, 60000);
        return send(403, {error:email ? 'Wrong email or password' : 'Wrong password'});
      }
      failures.delete(key);
      const session = crypto.randomBytes(24).toString('base64url');
      sessions.set(sha(session), {until:now() + SESSION_MS, email});
      return send(200, {ok:true}, {'Set-Cookie':`pg=${session}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_MS / 1000}${secure ? '; Secure' : ''}`});
    }
    const session = sha(/(?:^|;\s*)pg=([\w-]+)/.exec(req.headers.cookie || '')?.[1] || '');
    const signedIn = sessions.get(session);
    if (!(signedIn?.until > now())) return send(401, {error:'Sign in'});
    const user = signedIn.email;
    if (route === 'GET /api/admin/state') return send(200, adminState(user));
    if (route === 'POST /api/admin/logout') { sessions.delete(session); return send(200, {ok:true}); }
    try {
      const row = () => {
        const id = 'id:' + text(body.studentId, 40).toLowerCase();
        if (!Object.hasOwn(db.students, id)) throw Error('No such student');
        return db.students[id];
      };
      const testing = () => Object.values(db.students).filter(s => s.test);
      if (user && /-examiner$/.test(route)) return send(403, {error:'Only the admin can manage examiners'});
      if (route === 'POST /api/admin/add-examiner') {
        const name = typed(body.name, 60), email = typed(body.email, 255).toLowerCase(), password = passwordOf(body);
        if (!name) throw Error("Enter the examiner's name");
        if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw Error('Enter a valid email address');
        if (password.length < 10) throw Error('Use a password of 10 to 128 characters');
        if (COMMON_PASSWORDS.has(password.toLowerCase()) || password.toLowerCase() === email) throw Error('That password is too easy to guess. Choose another.');
        if (Object.hasOwn(db.examiners, email)) throw Error('That examiner already exists. Remove them first to set a new password.');
        if (Object.keys(db.examiners).length >= 50) throw Error('There is room for 50 examiners');
        const salt = crypto.randomBytes(16).toString('hex');
        db.examiners[email] = {name, email, salt, hash:hashPassword(password, salt), createdAt:now()};
      } else if (route === 'POST /api/admin/remove-examiner') {
        const email = text(body.email, 254).toLowerCase();
        if (!Object.hasOwn(db.examiners, email)) throw Error('No such examiner');
        delete db.examiners[email];
        for (const [token, s] of sessions) if (s.email === email) sessions.delete(token);
      } else if (route === 'POST /api/admin/exam') {
        db.exam = cleanExam(body);
      } else if (route === 'POST /api/admin/reset-login') {
        const student = row(), account = accountFor(student.studentId);
        if (account) delete db.accounts[account.email];
        student.token = null;
        flag(student, 'Login reset by the examiner', 'reset');
      } else if (route === 'POST /api/admin/release') {
        const student = row();
        if (!student.test) throw Error('That student is not in a test');
        closeTest(student);
        flag(student, 'Released from the test by the examiner', 'released');
      } else if (route === 'POST /api/admin/screen') {
        if (!['locked','unlocked'].includes(body.screen)) throw Error('Choose lock or unlock');
        const targets = body.all === true ? testing() : [row()].filter(s => s.test);
        if (!targets.length) throw Error(body.all === true ? 'No student is in a test' : 'That student is not in a test');
        for (const student of targets) student.screen = {testId:student.test.id, value:body.screen};
      } else if (route === 'POST /api/admin/delete-student') {
        const student = row();
        // Signed in and inside a test: removing the row would take the limits with it.
        if (student.test && student.token) throw Error('That student is inside a test. Release them or reset their login first.');
        const account = accountFor(student.studentId);
        if (account) delete db.accounts[account.email];
        delete db.students[rowId(student.studentId)];
      } else if (route === 'POST /api/admin/remove-idle') {
        // Students with nothing to lose: never used a prompt, not inside a test.
        for (const [id, s] of Object.entries(db.students)) {
          if (s.test || s.used || s.chars || Object.keys(s.history).length) continue;
          const account = accountFor(s.studentId);
          if (account) delete db.accounts[account.email];
          delete db.students[id];
        }
      } else if (route === 'POST /api/admin/registration') {
        db.closed = body.closed === true;
      } else if (route === 'POST /api/admin/new-code') {
        db.joinCode = newCode();
      } else if (route === 'POST /api/admin/clear-students') {
        if (testing().length) throw Error('A student is inside a test. Wait for the test to end, or release the student first.');
        db.students = {}; db.accounts = {};
      } else return send(404, {error:'Not found'});
    } catch (e) { return send(400, {error:e.message}); }
    save();
    return send(200, adminState(user));
  }

  const server = http.createServer((req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Content-Security-Policy', "default-src 'self'; frame-ancestors 'none'; form-action 'self'; base-uri 'none'");
    const local = ['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress);
    // Forwarding headers are trusted only from a tunnel running on this computer, and only the last
    // X-Forwarded-For entry, which the tunnel writes. A visitor can send any other header.
    const forwarded = local ? String(req.headers['x-forwarded-for'] || '').split(',').pop().trim() : '';
    const ip = forwarded || req.socket.remoteAddress;
    let url;
    try { url = new URL(req.url, 'http://x'); } catch { res.writeHead(400); return res.end(); }
    const isAdmin = url.pathname in FILES || url.pathname.startsWith('/api/admin/');
    const direct = local && !forwarded && /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(req.headers.host || '');
    if (adminLocalOnly && isAdmin && !direct) { res.writeHead(403); return res.end('The admin panel is only available on the examiner\'s computer.'); }
    if (req.method === 'GET' && Object.hasOwn(FILES, url.pathname)) {
      const [name, type] = FILES[url.pathname];
      res.writeHead(200, {'Content-Type':`${type}; charset=utf-8`, 'Cache-Control':'no-cache'});
      return res.end(fs.readFileSync(path.join(PUBLIC, name)));
    }
    // Public whatever the admin setting: the Chrome Web Store and students must be able to read it.
    if (req.method === 'GET' && url.pathname === '/privacy' && fs.existsSync(PRIVACY)) {
      res.writeHead(200, {'Content-Type':'text/html; charset=utf-8', 'Cache-Control':'no-cache'});
      return res.end(fs.readFileSync(PRIVACY));
    }
    // A pretend test platform to try the setup with: a list page, one attempt with a question, and its result page.
    const demo = {'/demo/test':'<p><a href="/demo/test/attempt/1">Start test</a></p>',
      '/demo/test/attempt/1':'<h2>Question 1 of 1</h2><p><label>Why does ice float on water?<br><textarea rows="5" style="width:100%"></textarea></label></p><p><a href="/demo/test/result">Submit test</a></p>', '/demo/test/result':'<p>Your test was submitted.</p>'};
    if (req.method === 'GET' && Object.hasOwn(demo, url.pathname)) {
      // The extension reads the page the student came from to tell a submit from a typed address.
      res.writeHead(200, {'Content-Type':'text/html; charset=utf-8', 'Referrer-Policy':'same-origin'});
      return res.end(fs.readFileSync(path.join(PUBLIC, 'demo-exam.html'), 'utf8').replace('</h1>', '</h1>\n' + demo[url.pathname]));
    }
    api(req, res, url, ip, req.headers['x-forwarded-proto'] === 'https', direct).catch(e => { log(e); if (!res.headersSent) res.writeHead(500); res.end(); });
  });
  server.requestTimeout = 15000;
  server.on('close', () => { if (pending) flush(); });
  return server;
}
module.exports = createServer;

if (require.main === module) {
  const dataDir = process.env.DATA_DIR || path.join(__dirname, 'data');
  const port = Number(process.env.PORT) || 8787;
  const inUse = e => {
    console.error(e.code === 'EADDRINUSE' ? `Port ${port} is in use. If the exam server is already running, close its window first.` : e.message);
    process.exit(1);
  };
  // Check the port before touching saved data: a running server would overwrite a reset password.
  const probe = http.createServer().on('error', inUse).listen(port, () => probe.close(main));
  function main() {
  if (process.argv.includes('--reset-password')) {
    const file = path.join(dataDir, 'state.json');
    if (fs.existsSync(file)) fs.writeFileSync(file, JSON.stringify({...JSON.parse(fs.readFileSync(file, 'utf8')), admin:null}));
  }
  const server = createServer({dataDir, password:process.env.ADMIN_PASSWORD, adminLocalOnly:process.env.ADMIN_LOCAL_ONLY === '1'});
  server.on('error', inUse).listen(port, process.env.HOST || undefined, () => {
    console.log(`Admin panel:  http://localhost:${port}/`);
    for (const list of process.env.HOST ? [] : Object.values(require('node:os').networkInterfaces())) {
      for (const a of list) if (a.family === 'IPv4' && !a.internal) console.log(`Same network: http://${a.address}:${port}/`);
    }
  });
  for (const signal of ['SIGINT','SIGTERM']) process.on(signal, () => { server.close(); server.closeAllConnections(); });
  }
}
