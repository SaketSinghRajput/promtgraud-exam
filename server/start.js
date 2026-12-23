/* Run by start-admin.cmd: finds this computer's student address, builds the student zip for it,
   starts the exam server and opens the admin page. */
'use strict';
const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), net = require('node:net');
const {spawn, spawnSync, execFileSync} = require('node:child_process');
const readline = require('node:readline');
const root = path.join(__dirname, '..');
const port = Number(process.env.PORT) || 8787;

const tailscale = process.env.TAILSCALE_EXE ||
  [path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Tailscale', 'tailscale.exe')].find(f => fs.existsSync(f)) || 'tailscale';
const json = args => {
  try { return JSON.parse(execFileSync(tailscale, args, {encoding:'utf8', stdio:['ignore','pipe','ignore'], timeout:20000})); }
  catch { return null; }
};
const ask = question => new Promise(resolve => {
  const rl = readline.createInterface({input:process.stdin, output:process.stdout});
  rl.on('close', () => resolve(''));
  rl.question(question, answer => { resolve(answer.trim()); rl.close(); });
});
const portBusy = () => new Promise(resolve => {
  const probe = net.createServer().once('error', () => resolve(true)).once('listening', () => probe.close(() => resolve(false)));
  probe.listen(port);
});
const openPage = url => {
  if (process.env.NO_BROWSER || process.platform !== 'win32') return;
  spawn('cmd', ['/c', 'start', '', url], {stdio:'ignore', detached:true}).unref();
};

function lanAddress() {
  const found = [];
  for (const [name, list] of Object.entries(os.networkInterfaces())) {
    for (const a of list) {
      if (a.family !== 'IPv4' || a.internal || !/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(a.address)) continue;
      found.push({address:a.address, virtual:/vethernet|virtual|vmware|wsl|hyper-v/i.test(name)});
    }
  }
  return (found.find(a => !a.virtual) || found[0])?.address;
}

async function publicAddress() {
  const status = json(['status', '--json']);
  if (!status) {
    console.log('Tailscale was not found. Students on other networks need it: https://tailscale.com/download');
    return null;
  }
  const host = status.Self?.DNSName?.replace(/\.$/, '');
  if (status.BackendState !== 'Running' || !host) {
    console.log('Tailscale is installed but not signed in. Sign in, then run this again for students on other networks.');
    return null;
  }
  const isOn = () => {
    const serve = json(['funnel', 'status', '--json']);
    const at = `${host}:443`;
    return !!serve?.AllowFunnel?.[at] && Object.values(serve.Web?.[at]?.Handlers || {}).some(h => String(h.Proxy).endsWith(':' + port));
  };
  if (!isOn()) {
    console.log('\nPublic access lets students on other networks connect. It puts this exam server,');
    console.log('including the password-protected admin page, on the internet at https://' + host);
    if (!/^y/i.test(await ask('Turn it on? (y/n) '))) return null;
    spawnSync(tailscale, ['funnel', '--bg', String(port)], {stdio:'inherit'});
    if (!isOn()) { console.log('Public access did not turn on. Read the message above, then run this again.'); return null; }
  }
  return 'https://' + host;
}

function buildStudentZip(address) {
  const dist = path.join(root, 'dist'), folder = path.join(dist, 'student-extension'), zip = path.join(dist, 'PromptGuard-student.zip');
  execFileSync(process.execPath, [path.join(__dirname, 'pack.js'), address, folder], {stdio:'ignore'});
  fs.rmSync(zip, {force:true});
  // Windows tar writes a real zip with forward-slash paths. The full path avoids Git's tar.
  const tar = process.platform === 'win32' ? path.join(process.env.SystemRoot, 'System32', 'tar.exe') : 'bsdtar';
  execFileSync(tar, ['-a', '-c', '-f', zip, '-C', folder, ...fs.readdirSync(folder)], {stdio:'ignore'});
  return zip;
}

(async () => {
  if (await portBusy()) {
    console.log(`The exam server is already running, or another program uses port ${port}.`);
    openPage(`http://localhost:${port}/`);
    process.exit(1);
  }
  const lan = lanAddress();
  const open = await publicAddress();
  const address = open || `http://${lan || '127.0.0.1'}:${port}`;
  try {
    const zip = buildStudentZip(address);
    console.log('\nStudent zip:     ' + zip);
    console.log('It connects to:  ' + address);
    if (!open) console.log(lan ? 'Only students on this same network can connect.' : 'No network found: only this computer can connect.');
    console.log('A zip made on another computer does not connect here. Give students this one.\n');
  } catch (e) {
    console.log('The student zip could not be built: ' + e.message);
  }
  const server = spawn(process.execPath, [path.join(__dirname, 'server.js')], {stdio:'inherit'});
  server.on('exit', code => process.exit(code ?? 0));
  setTimeout(() => openPage(`http://localhost:${port}/`), 1500);
})();
