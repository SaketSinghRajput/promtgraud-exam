/* Writes a student copy of the extension bound to one exam server: node server/pack.js https://exam.example.com */
'use strict';
const fs = require('node:fs'), path = require('node:path');
const root = path.join(__dirname, '..');
let url;
try { url = new URL(process.argv[2]); } catch { console.error('Usage: node server/pack.js <server address>'); process.exit(1); }
const privateHost = /^(localhost|127\.0\.0\.1|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(url.hostname);
if (url.protocol !== 'https:' && !(url.protocol === 'http:' && privateHost)) { console.error('Use an https address (http is allowed only on your own network).'); process.exit(1); }
const out = path.resolve(process.argv[3] || path.join(root, 'dist', 'student-extension'));
if (fs.existsSync(out) && !fs.existsSync(path.join(out, 'config.js')) && fs.readdirSync(out).length) { console.error('Refusing to overwrite ' + out); process.exit(1); }
fs.rmSync(out, {recursive:true, force:true});
fs.mkdirSync(out, {recursive:true});
for (const name of ['manifest.json','managed-schema.json','common.js','background.js','remote.js','lock.js','content.js','exam-guard.js','popup.html','popup.css','popup.js','panel.html','panel.css','panel.js','icons']) {
  fs.cpSync(path.join(root, name), path.join(out, name), {recursive:true});
}
fs.writeFileSync(path.join(out, 'config.js'), `globalThis.PG_CONFIG = ${JSON.stringify({server:url.origin})};\n`);
console.log('Student extension written to ' + out);
