/* PromptGuard exam server: admin dashboard + student sync API. Node standard library only.
   node server/server.js            listen on port 8787
   node server/server.js --reset-password
   Environment: PORT, DATA_DIR, ADMIN_PASSWORD, ADMIN_LOCAL_ONLY=1 */
'use strict';
const http = require('node:http'), fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
require('../common.js');
const G = globalThis.PromptGuard;

const STALE_MS = 75000, SESSION_MS = 8 * 3600e3, MAX_STUDENTS = 1000;
const PUBLIC = path.join(__dirname, 'public');
const FILES = {'/': ['admin.html','text/html'], '/admin.js': ['admin.js','text/javascript'], '/admin.css': ['admin.css','text/css']};
const sha = v => crypto.createHash('sha256').update(String(v)).digest('hex');
const same = (a, b) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
const text = (v, max) => String(v ?? '').replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e]/g, ' ').trim().slice(0, max);
const count = (v, max = 1e6) => Math.min(max, Math.max(0, Math.round(Number(v) || 0)));
const newCode = () => Array.from({length:8}, () => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[crypto.randomInt(32)]).join('');

function createServer({dataDir = path.join(__dirname, 'data'), password, adminLocalOnly = false, log = console.log, now = Date.now} = {}) {
  fs.mkdirSync(dataDir, {recursive:true});
  const file = path.join(dataDir, 'state.json');
  let db = {admin:null, joinCode:newCode(), exam:null, students:{}};
  if (fs.existsSync(file)) db = JSON.parse(fs.readFileSync(file, 'utf8'));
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
  // Signs the tag an exam website puts on its page. It lasts across exams, so a site adds it once.
  db.tagKey ||= crypto.randomBytes(32).toString('hex');
  flush();
  const signature = host => crypto.createHmac('sha256', db.tagKey).update(host).digest('base64url');
  const aiSite = host => G.matchesDomain(host, [...G.DEFAULT_DOMAINS, ...(db.exam?.customDomains || [])]);
  const tagFor = host => `${Buffer.from(host).toString('base64url')}.${signature(host)}`;
  // The website a tag was made for, if the page showing it is on that website.
  function taggedHost(token, pageUrl) {
    const [encoded, mac, extra] = String(token || '').slice(0, 600).split('.');
    const host = Buffer.from(encoded || '', 'base64url').toString();
    let page;
    try { page = new URL(pageUrl).hostname.replace(/\.+$/, ''); } catch { return null; }
    return host && mac && extra === undefined && same(mac, signature(host)) && page === host && !aiSite(host) ? host : null;
  }

  const sessions = new Map();
  const failures = new Map(); // key -> {n, until}
  const locked = key => (failures.get(key)?.until || 0) > now();
  function failed(key, limit, ms) {
    if (failures.size > 5000) failures.clear();
    const f = failures.get(key) || {n:0, until:0};
    f.n++; if (f.n >= limit) { f.n = 0; f.until = now() + ms; }
    failures.set(key, f);
  }

  const status = () => !db.exam ? 'none' : now() < db.exam.startAt ? 'scheduled' : now() < db.exam.endAt ? 'running' : 'ended';
  const publicExam = () => db.exam && {...db.exam};

  function cleanExam(body) {
    for (const [list, read, what] of [[body.examUrls, G.normalizeExamUrl, 'an exam page address'], [body.customDomains, G.normalizeDomain, 'a website address']]) {
      const bad = (Array.isArray(list) ? list : []).find(v => !read(v));
      if (bad !== undefined) throw Error(`"${text(bad, 80)}" is not ${what}`);
    }
    const examUrls = [...new Set((Array.isArray(body.examUrls) ? body.examUrls : []).map(G.normalizeExamUrl).filter(Boolean))].slice(0, 20);
    const customDomains = [...new Set((Array.isArray(body.customDomains) ? body.customDomains : []).map(G.normalizeDomain).filter(Boolean))]
      .filter(d => !G.DEFAULT_DOMAINS.includes(d)).slice(0, 50);
    const all = [...G.DEFAULT_DOMAINS, ...customDomains];
    const bots = [...new Set((Array.isArray(body.bots) ? body.bots : []).map(G.normalizeDomain))].filter(d => all.includes(d));
    if (!bots.length) throw Error('Allow at least one AI chatbot');
    for (const u of examUrls) if (G.matchesDomain(u.split('/')[0], all)) throw Error(`${u} is an AI site and cannot be an exam page`);
    const startAt = Number(body.startAt), minutes = Number(body.minutes);
    if (!Number.isFinite(startAt) || startAt <= 0) throw Error('Set a start time');
    if (!Number.isFinite(minutes) || minutes < 1 || minutes > 720) throw Error('Duration must be 1 to 720 minutes');
    if (startAt + Math.round(minutes) * 60000 <= now()) throw Error('That exam would already be over. Choose a later start time.');
    return {title:text(body.title, 100) || 'Exam', examUrls, bots, customDomains, limits:G.normalizeExam(body.limits), minutes:Math.round(minutes), startAt, endAt:startAt + Math.round(minutes) * 60000};
  }

  // What the examiner asked for this student's screen. It belongs to one sitting, so a new test starts at 'auto'.
  const screenOf = s => db.exam && s.screen?.examId === db.exam.id ? s.screen.value : 'auto';

  function adminState() {
    const running = status() === 'running';
    return {now:now(), status:status(), joinCode:db.joinCode, exam:publicExam(), defaults:{domains:G.DEFAULT_DOMAINS, limits:G.EXAM_DEFAULTS, ranges:G.EXAM_RANGES},
      students:Object.values(db.students).map(s => {
        const current = s.examId === db.exam?.id;
        const online = now() - s.lastSeen < STALE_MS;
        return {studentId:s.studentId, name:s.name, lastSeen:s.lastSeen,
          mayRejoin:!!s.mayRejoin, state:!online ? 'offline' : current && s.active ? 'in exam' : running ? 'not on exam page' : 'ready',
          used:current ? s.used : 0, chars:current ? s.chars : 0, flags:s.flags,
          screen:screenOf(s), locked:online && current && !!s.locked};
      }).sort((a, b) => a.name.localeCompare(b.name))};
  }

  const flag = (student, message) => { student.flags = [...student.flags.slice(-19), {at:now(), message}]; };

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

    if (route === 'GET /api/info') return send(200, {now:now(), exam:publicExam()});
    if (route === 'POST /api/tag') {
      const host = taggedHost(body.token, body.url);
      return host ? send(200, {host}) : send(403, {error:'This page does not carry a valid exam tag'});
    }
    if (route === 'POST /api/join') {
      const key = 'join:' + ip;
      if (locked(key)) return send(429, {error:'Too many wrong codes. Wait a few minutes.'});
      if (!same(sha(text(body.joinCode, 20).toUpperCase()), sha(db.joinCode))) {
        // No class-wide lock: anyone could trip it and keep the class out. The code has 32^8 values.
        failed(key, 20, 5 * 60000); return send(403, {error:'Wrong join code'});
      }
      // A whole school can share one address, so earlier typing mistakes must not add up.
      failures.delete(key);
      const studentId = text(body.studentId, 40), name = text(body.name, 60);
      if (!studentId || !name) return send(400, {error:'Enter your name and roll number'});
      const id = 'id:' + studentId.toLowerCase();
      const old = db.students[id];
      if (!old && Object.keys(db.students).length >= MAX_STUDENTS) return send(409, {error:'Class is full'});
      // With one shared join code, anyone could otherwise take over a classmate's ID.
      if (old && !old.mayRejoin) {
        flag(old, `Someone tried to join with this ID as "${name}"`); save();
        return send(409, {error:'This roll number has already joined. Ask your examiner to allow it again.'});
      }
      const token = crypto.randomBytes(24).toString('base64url');
      const student = {...(old || {examId:null, used:0, chars:0, log:[], flags:[], instance:null, active:false}), studentId, name, token:sha(token), lastSeen:now(), mayRejoin:false};
      if (old) flag(student, `Joined again as "${name}" (previous device signed out)`);
      db.students[id] = student; save();
      return send(200, {token});
    }
    if (route === 'POST /api/sync') {
      const token = sha(String(req.headers.authorization || '').replace(/^Bearer /, ''));
      const student = Object.values(db.students).find(s => same(s.token, token));
      if (!student) return send(401, {error:'Join again'});
      let restore = null;
      if (db.exam && body.examId === db.exam.id) {
        const used = count(body.used, 1000), chars = count(body.chars);
        const instance = text(body.instance, 60);
        if (student.examId !== db.exam.id) Object.assign(student, {examId:db.exam.id, used:0, chars:0, log:[], exits:0, instance});
        const changed = student.instance !== instance;
        // A single refund can lower the count by one. Anything more means the browser's counter was reset.
        if (used < student.used - (changed ? 0 : 1)) {
          if (!changed) flag(student, `Prompt counter went back from ${student.used} to ${used}`);
          restore = {used:student.used, charsUsed:student.chars, log:student.log};
        } else {
          Object.assign(student, {used, chars, log:(Array.isArray(body.log) ? body.log : []).slice(-100).map(e => ({at:count(e?.at, 1e14), chars:count(e?.chars)}))});
        }
        student.instance = instance;
        const exits = count(body.exits, 100000);
        if (exits > (student.exits || 0)) flag(student, `Tried to leave the exam tab (${exits} ${exits === 1 ? 'time' : 'times'} so far)`);
        student.exits = exits;
        student.locked = body.locked === true;
        if (status() === 'running' && student.active && now() - student.lastSeen > STALE_MS) {
          flag(student, `No contact for ${Math.round((now() - student.lastSeen) / 1000)} s during the exam`);
        }
      }
      student.active = body.active === true; student.lastSeen = now(); save();
      return send(200, {now:now(), exam:publicExam(), restore, screen:screenOf(student), student:{name:student.name, studentId:student.studentId}});
    }

    if (!url.pathname.startsWith('/api/admin/')) return send(404, {error:'Not found'});
    if (route === 'POST /api/admin/login') {
      // Sign-in on this computer has its own counter and skips the shared one, so outsiders cannot lock the examiner out.
      const key = direct ? 'admin-direct' : 'admin:' + ip;
      if (locked(key) || (!direct && locked('admin:*'))) return send(429, {error:'Too many wrong passwords. Wait a few minutes.'});
      if (!same(hashPassword(String(body.password || '').slice(0, 200), db.admin.salt), db.admin.hash)) {
        failed(key, 5, 5 * 60000); if (!direct) failed('admin:*', 50, 60000); return send(403, {error:'Wrong password'});
      }
      failures.delete(key);
      const session = crypto.randomBytes(24).toString('base64url');
      sessions.set(sha(session), now() + SESSION_MS);
      return send(200, {ok:true}, {'Set-Cookie':`pg=${session}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_MS / 1000}${secure ? '; Secure' : ''}`});
    }
    const session = sha(/(?:^|;\s*)pg=([\w-]+)/.exec(req.headers.cookie || '')?.[1] || '');
    if (!(sessions.get(session) > now())) return send(401, {error:'Sign in'});
    if (route === 'GET /api/admin/state') return send(200, adminState());
    if (route === 'POST /api/admin/logout') { sessions.delete(session); return send(200, {ok:true}); }
    if (route === 'POST /api/admin/tag') {
      const host = G.normalizeExamUrl(text(body.site, 300))?.split('/')[0];
      if (!host) return send(400, {error:'Enter the exam website, for example exam.myschool.edu'});
      if (aiSite(host)) return send(400, {error:`${host} is an AI site and cannot be an exam website`});
      return send(200, {host, token:tagFor(host)});
    }
    try {
      if (route === 'POST /api/admin/exam') {
        if (status() === 'running') throw Error('Stop the running exam before changing it');
        db.exam = {id:crypto.randomUUID(), ...cleanExam(body)};
      } else if (route === 'POST /api/admin/start') {
        if (!db.exam) throw Error('Save an exam first');
        if (status() === 'running') throw Error('The exam is already running');
        // Stop moves endAt, so the length comes from the saved duration.
        const length = (db.exam.minutes || Math.max(1, Math.round((db.exam.endAt - db.exam.startAt) / 60000))) * 60000;
        // Restarting a finished exam is a new sitting, so usage starts again.
        db.exam = {...db.exam, id:status() === 'ended' ? crypto.randomUUID() : db.exam.id, startAt:now(), endAt:now() + length};
      } else if (route === 'POST /api/admin/stop') {
        if (!['running','scheduled'].includes(status())) throw Error('No exam to stop');
        db.exam = {...db.exam, startAt:Math.min(db.exam.startAt, now()), endAt:now()};
      } else if (route === 'POST /api/admin/extend') {
        if (status() !== 'running') throw Error('No exam is running');
        db.exam.endAt += Math.min(120, Math.max(1, count(body.minutes) || 5)) * 60000;
      } else if (route === 'POST /api/admin/allow-rejoin') {
        const id = 'id:' + text(body.studentId, 40).toLowerCase();
        if (!Object.hasOwn(db.students, id)) throw Error('No such student');
        db.students[id].mayRejoin = true;
      } else if (route === 'POST /api/admin/screen') {
        if (!['running','scheduled'].includes(status())) throw Error('Start the exam first');
        if (!['locked','unlocked'].includes(body.screen)) throw Error('Choose lock or unlock');
        const id = 'id:' + text(body.studentId, 40).toLowerCase();
        if (body.all !== true && !Object.hasOwn(db.students, id)) throw Error('No such student');
        for (const student of body.all === true ? Object.values(db.students) : [db.students[id]]) student.screen = {examId:db.exam.id, value:body.screen};
      } else if (route === 'POST /api/admin/new-code') {
        db.joinCode = newCode();
      } else if (route === 'POST /api/admin/clear-students') {
        if (status() === 'running') throw Error('Stop the exam first');
        db.students = {};
      } else return send(404, {error:'Not found'});
    } catch (e) { return send(400, {error:e.message}); }
    save();
    return send(200, adminState());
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
    // The demo pages: one matched by its address, one by the tag passed to it.
    if (req.method === 'GET' && ['/demo-exam','/demo-tag'].includes(url.pathname)) {
      let page = fs.readFileSync(path.join(PUBLIC, 'demo-exam.html'), 'utf8');
      const token = url.searchParams.get('token') || '';
      if (url.pathname === '/demo-tag' && /^[\w-]{1,400}\.[\w-]{1,100}$/.test(token)) {
        page = page.replace('</head>', `<meta name="ai-exam" content="${token}"></head>`).replace('</h1>', '</h1>\n<p><button type="button" data-exam-start>Start exam</button></p>');
      }
      res.writeHead(200, {'Content-Type':'text/html; charset=utf-8'});
      return res.end(page);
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
  server.on('error', inUse).listen(port, () => {
    console.log(`Admin panel:  http://localhost:${port}/`);
    for (const list of Object.values(require('node:os').networkInterfaces())) {
      for (const a of list) if (a.family === 'IPv4' && !a.internal) console.log(`Same network: http://${a.address}:${port}/`);
    }
  });
  for (const signal of ['SIGINT','SIGTERM']) process.on(signal, () => { server.close(); server.closeAllConnections(); });
  }
}
