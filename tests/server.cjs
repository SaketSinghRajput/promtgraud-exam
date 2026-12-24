/* Exam server API: node tests/server.cjs */
const assert=require('node:assert/strict'), fs=require('node:fs'), os=require('node:os'), path=require('node:path');
const createServer=require('../server/server.js');
(async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'pg-server-'));let clock=Date.now(),passed=0,failed=0;
  const server=createServer({dataDir:dir,password:'correct-horse-1',log:()=>{},now:()=>clock});
  await new Promise(r=>server.listen(0,'127.0.0.1',r));const base=`http://127.0.0.1:${server.address().port}`;
  const call=async(url,body,headers={})=>{const r=await fetch(base+url,body===undefined?{headers}:{method:'POST',headers:{'Content-Type':'application/json',...headers},body:typeof body==='string'?body:JSON.stringify(body)});return {status:r.status,headers:r.headers,data:await r.json().catch(()=>null)};};
  const check=async(name,fn)=>{try{await fn();passed++;console.log('PASS '+name)}catch(e){failed++;console.log('FAIL '+name+' :: '+e.message.split('\n').slice(0,4).join(' | ')+(e.cause?' '+e.cause.code:''))}};
  let admin,token,code;
  const SITE='student.seedingminds.in';
  const plan={platforms:[SITE],collegeDomains:['college.edu'],bots:['claude.ai'],limits:{maxPrompts:3}};
  const sync=(body={},t=token)=>call('/api/sync',body,{Authorization:'Bearer '+t});
  const state=async()=>(await call('/api/admin/state',undefined,admin)).data;
  const row=async id=>(await state()).students.find(s=>s.studentId.toLowerCase()===id.toLowerCase());
  const from=ip=>ip?{'X-Forwarded-For':ip}:{};
  const person=(studentId,name,more={})=>({name,college:'City College',email:studentId.toLowerCase()+'@college.edu',studentId,password:'battery staple '+studentId,consent:true,joinCode:code,...more});
  const register=(who,ip)=>call('/api/register',who,from(ip));
  const login=(email,password,ip)=>call('/api/login',{email,password},from(ip));
  const stored=async()=>{await new Promise(r=>setTimeout(r,500));return fs.readFileSync(path.join(dir,'state.json'),'utf8');};
  // One attempt at a test, as the extension reports it.
  let tests=0;
  const attempt=(number,more={})=>{const at=`${SITE}/test/attempt/${number}`;return {id:'t'+(++tests),host:SITE,url:'https://'+at,key:number===null?null:at,...more};};
  const beat=(test,used=0,more={},t=token)=>sync({instance:'a',test,used,chars:used*25,log:[],...more},t);
  await check('admin API needs a session',async()=>{for(const p of ['state','exam','reset-login','release','screen','clear-students'])assert.equal((await call('/api/admin/'+p,p==='state'?undefined:{})).status,401,p);});
  await check('wrong passwords lock the address out',async()=>{for(let i=0;i<5;i++)assert.equal((await call('/api/admin/login',{password:'nope'},{'X-Forwarded-For':'9.9.9.9'})).status,403);
    assert.equal((await call('/api/admin/login',{password:'correct-horse-1'},{'X-Forwarded-For':'9.9.9.9'})).status,429);});
  await check('outsiders cannot lock the examiner out',async()=>{
    for(let i=0;i<60;i++)await call('/api/admin/login',{password:'nope'},{'X-Forwarded-For':'10.0.'+i+'.1','CF-Connecting-IP':'127.0.0.1'});
    assert.equal((await call('/api/admin/login',{password:'correct-horse-1'})).status,200);});
  await check('a made-up client address header does not reset the lock',async()=>{const before=clock;clock+=61000;
    for(let i=0;i<5;i++)await call('/api/admin/login',{password:'nope'},{'X-Forwarded-For':'7.7.7.7','CF-Connecting-IP':'1.2.3.'+i});
    assert.equal((await call('/api/admin/login',{password:'nope'},{'X-Forwarded-For':'7.7.7.7','CF-Connecting-IP':'1.2.3.9'})).status,429);clock=before;});
  await check('sign in sets a protected cookie',async()=>{const r=await call('/api/admin/login',{password:'correct-horse-1'},{'X-Forwarded-Proto':'https'});assert.equal(r.status,200);
    const c=r.headers.get('set-cookie');for(const flag of ['HttpOnly','SameSite=Strict','Secure'])assert.ok(c.includes(flag),flag);admin={Cookie:c.split(';')[0]};});
  await check('the admin adds examiners, who run the exam but cannot manage examiners',async()=>{
    const before=clock;clock+=61000;const who={name:'Ravi',email:'Ravi@College.edu',password:'examiner-pass-1'},sign=(email,password,ip='20.0.0.1')=>call('/api/admin/login',{email,password},{'X-Forwarded-For':ip});
    for(const bad of [{name:''},{email:'ravi'},{password:'short'},{password:'ravi@college.edu'}])assert.equal((await call('/api/admin/add-examiner',{...who,...bad},admin)).status,400,JSON.stringify(bad));
    const added=await call('/api/admin/add-examiner',who,admin);assert.equal(added.status,200);assert.equal(added.data.role,'admin');
    assert.deepEqual(added.data.examiners,[{name:'Ravi',email:'ravi@college.edu'}]);
    assert.equal((await call('/api/admin/add-examiner',who,admin)).status,400);
    assert.ok(!(await stored()).includes(who.password),'only a hash is kept');
    for(const [email,password] of [[who.email,'wrong-password'],['other@college.edu',who.password],[who.email,'correct-horse-1'],['',who.password]])assert.equal((await sign(email,password)).status,403,email);
    const r=await sign(' RAVI@college.edu ',who.password);assert.equal(r.status,200);const mine={Cookie:r.headers.get('set-cookie').split(';')[0]};
    const seen=(await call('/api/admin/state',undefined,mine)).data;assert.equal(seen.role,'examiner');assert.equal(seen.examiners,undefined);
    const done=await call('/api/admin/registration',{closed:false},mine);assert.equal(done.status,200);assert.equal(done.data.examiners,undefined);
    for(const p of ['add-examiner','remove-examiner'])assert.equal((await call('/api/admin/'+p,{...who,email:'x@college.edu'},mine)).status,403,p);
    assert.equal((await call('/api/admin/remove-examiner',{email:who.email},admin)).status,200);
    assert.equal((await call('/api/admin/state',undefined,mine)).status,401,'signed out at once');
    assert.equal((await sign(who.email,who.password)).status,403);clock=before;});
  await check('signing in as an examiner gives no more guesses at the admin password',async()=>{const before=clock;clock+=61000;const at={'X-Forwarded-For':'20.0.0.2'};
    await call('/api/admin/add-examiner',{name:'Mia',email:'mia@college.edu',password:'examiner-pass-2'},admin);
    for(let i=0;i<4;i++)await call('/api/admin/login',{password:'nope'},at);
    assert.equal((await call('/api/admin/login',{email:'mia@college.edu',password:'examiner-pass-2'},at)).status,200);
    assert.equal((await call('/api/admin/login',{password:'nope'},at)).status,403);
    assert.equal((await call('/api/admin/login',{password:'correct-horse-1'},at)).status,429);
    await call('/api/admin/remove-examiner',{email:'mia@college.edu'},admin);clock=before;});
  await check('form-encoded posts are refused',async()=>{assert.equal((await call('/api/admin/release','a=1',{...admin,'Content-Type':'text/plain'})).status,415);});
  await check('nobody can register before the examiner has set up',async()=>{code=(await state()).joinCode;const r=await register(person('1','A'));assert.equal(r.status,409);assert.match(r.data.error,/not finished setting up/);assert.equal((await call('/api/info')).data.exam,null);});
  await check('bad exam settings are refused',async()=>{
    for(const change of [{bots:[]},{platforms:[]},{collegeDomains:[]},{platforms:['my school']},{platforms:['exam.example.com','http//school exam']},{collegeDomains:['my college']},{collegeDomains:['co.in']},{customDomains:['my bot']},
      {platforms:['chatgpt.com']},{platforms:['chat.openai.com']},{platforms:['google.com']},{platforms:['co.in']},{platforms:['ac.in']},{platforms:['github.io']},{platforms:['mybot.example'],customDomains:['chat.mybot.example']}])
      assert.equal((await call('/api/admin/exam',{...plan,...change},admin)).status,400,JSON.stringify(change));});
  await check('the setup is saved with no timing, and clamped limits',async()=>{
    const r=await call('/api/admin/exam',{...plan,platforms:['https://Student.SeedingMinds.in/login',SITE],collegeDomains:['@College.edu'],limits:{maxPrompts:99999},startAt:1,minutes:5},admin);
    assert.equal(r.status,200);assert.ok(r.data.exam.limits.maxPrompts<99999);
    await call('/api/admin/exam',plan,admin);const {exam}=(await call('/api/info')).data;
    assert.deepEqual(Object.keys(exam).sort(),['bots','collegeDomains','customDomains','limits','platforms']);
    assert.deepEqual([exam.platforms,exam.collegeDomains,exam.limits.maxPrompts,exam.limits.cooldownSeconds],[[SITE],['college.edu'],3,60]);});
  await check('the join, tag and start and stop calls are gone',async()=>{
    for(const p of ['start','stop','extend','tag'])assert.equal((await call('/api/admin/'+p,{},admin)).status,404,p);
    for(const p of ['/api/join','/api/tag'])assert.equal((await call(p,{})).status,404,p);
    for(const p of ['/demo-exam','/demo-tag'])assert.equal((await fetch(base+p)).status,404,p);});
  await check('registering needs the class join code, shown only to the examiner',async()=>{code=(await state()).joinCode;assert.match(code,/^[A-HJ-NP-Z2-9]{8}$/);
    assert.ok(!JSON.stringify((await call('/api/info')).data).includes(code));
    for(const joinCode of [undefined,'','WRONG234']){const r=await register(person('S1','Asha',{joinCode}));assert.equal(r.status,403);assert.match(r.data.error,/join code/);}});
  await check('wrong codes pause registering from that address only, never signing in or syncing',async()=>{const before=clock;
    assert.equal((await register(person('J1','Jo',{joinCode:code.toLowerCase()}),'16.0.0.1')).status,200);
    for(let i=0;i<100;i++)assert.equal((await register(person('J2','Jo',{joinCode:'WRONG234'}),'16.0.0.1')).status,403,String(i));
    const more=await register(person('J2','Jo',{joinCode:'WRONG234'}),'16.0.0.1');assert.equal(more.status,429);
    assert.equal((await register(person('J5','Jo'),'16.0.0.1')).status,200,'the right code still gets in');
    const signed=await login('j1@college.edu','battery staple J1','16.0.0.1');assert.equal(signed.status,200);assert.equal((await call('/api/sync',{},{Authorization:'Bearer '+signed.data.token,...from('16.0.0.1')})).status,200);
    assert.equal((await register(person('J3','Jo'),'16.0.0.2')).status,200);clock+=61000;
    assert.equal((await register(person('J2','Jo',{joinCode:'WRONG234'}),'16.0.0.1')).status,403);assert.equal((await register(person('J2','Jo'),'16.0.0.1')).status,200);
    const old=code;code=(await call('/api/admin/new-code',{},admin)).data.joinCode;assert.notEqual(code,old);
    assert.equal((await register(person('J4','Jo',{joinCode:old}))).status,403);assert.equal((await login('j1@college.edu','battery staple J1')).status,200);
    await call('/api/admin/clear-students',{},admin);assert.equal((await state()).joinCode,code);clock=before;});
  await check('registering needs a college email address',async()=>{
    for(const email of ['s1@gmail.com','s1@college.edu.evil.com','s1@evilcollege.edu']){const r=await register(person('S1','Asha',{email}));assert.equal(r.status,403,email);assert.match(r.data.error,/@college\.edu/);}
    const r=await register(person('S1','Asha'));assert.equal(r.status,200);token=r.data.token;
    assert.deepEqual(r.data.student,{name:'Asha',studentId:'S1'});const s=await row('S1');assert.deepEqual([s.email,s.college,s.state,s.inTest],['s1@college.edu','City College','ready',false]);
    assert.equal((await register(person('S2','Bina',{email:'bina@cs.college.edu'}))).status,200);});
  await check('students cannot control the exam',async()=>{assert.equal((await call('/api/admin/release',{studentId:'S1'},{Authorization:'Bearer '+token})).status,401);assert.equal((await sync({},'wrong')).status,401);});
  await check('a test is begun only on the exam website',async()=>{
    for(const test of [null,'x',{},attempt(1,{id:''}),attempt(1,{host:'evil.com'}),attempt(1,{url:'javascript:alert(1)'})]){const r=await beat(test);assert.equal(r.status,200);assert.equal(r.data.test,null,JSON.stringify(test));}
    assert.equal((await row('S1')).inTest,false);});
  const first=attempt(81);
  await check('usage is counted per test and a counter reset is undone and flagged',async()=>{
    let r=await beat(first,2,{log:[{at:clock,chars:25},{at:clock,chars:25}]});assert.deepEqual([r.data.restore,r.data.test],[null,first]);
    r=await beat(first,0);assert.equal(r.data.restore.used,2);
    const s=await row('S1');assert.deepEqual([s.used,s.chars,s.state],[2,50,'in test']);assert.match(s.flags.at(-1).message,/went back/);});
  await check('a single refund is accepted',async()=>{assert.equal((await beat(first,1)).data.restore,null);assert.equal((await row('S1')).used,1);});
  await check('the same attempt after a reinstall or on another browser keeps its count',async()=>{
    let r=await beat(attempt(81),0,{instance:'reinstalled'});assert.deepEqual([r.data.test.id,r.data.restore.used],[first.id,1]);
    r=await beat(null,0,{instance:'other browser'});assert.deepEqual([r.data.test.id,r.data.restore.used],[first.id,1]);
    r=await beat(first,0,{instance:'b'});assert.equal(r.data.restore.used,1);assert.equal((await row('S1')).used,1);});
  await check('a new attempt starts fresh, and going back to an old one does not',async()=>{
    const second=attempt(82);let r=await beat(second,0);assert.deepEqual([r.data.restore,r.data.test.id],[null,second.id]);assert.equal((await row('S1')).used,0);
    r=await beat(attempt(81),0);assert.equal(r.data.restore.used,1);});
  await check('a test ends when the extension says so, and stays ended',async()=>{
    const last=(await beat(null)).data.test;
    let r=await beat(null,0,{ended:[{id:last.id,used:2,chars:60,log:[]}]});assert.equal(r.data.test,null);
    let s=await row('S1');assert.deepEqual([s.inTest,s.state,s.used],[false,'ready',2]);
    assert.equal((await beat(last,2)).data.test,null,'the ended test came back');
    r=await beat(attempt(81),0);assert.equal(r.data.restore.used,2,'the attempt was counted again from zero');
    await beat(null,0,{ended:[{id:r.data.test.id,used:2,chars:60,log:[]}]});});
  await check('a test begun by Start takes the count of the attempt it turns out to be',async()=>{
    const started=attempt(null,{url:`https://${SITE}/assessments/9`});await beat(started,1);
    const r=await beat({...started,key:`${SITE}/test/attempt/81`,url:`https://${SITE}/test/attempt/81`},1);
    assert.equal(r.data.restore.used,3);await beat(null,0,{ended:[{id:started.id,used:3,chars:85,log:[]}]});});
  const running=attempt(90);
  await check('silence during a test shows offline and is flagged on return',async()=>{await beat(running,1);clock+=120000;
    assert.equal((await row('S1')).state,'offline in test');await beat(running,1);assert.match((await row('S1')).flags.at(-1).message,/No contact/);});
  await check('the examiner can release a stuck student',async()=>{
    assert.equal((await call('/api/admin/release',{studentId:'nobody'},admin)).status,400);
    assert.equal((await call('/api/admin/release',{studentId:'s2'},admin)).status,400,'not in a test');
    assert.equal((await call('/api/admin/release',{studentId:'s1'},admin)).status,200);
    assert.equal((await beat(running,1)).data.test,null);const s=await row('S1');assert.equal(s.inTest,false);assert.match(s.flags.at(-1).message,/Released/);});
  await check('the examiner locks and unlocks screens, and the next test starts unlocked',async()=>{
    assert.equal((await call('/api/admin/screen',{all:true,screen:'locked'},admin)).status,400,'no test running');
    const t=(await register(person('R7','Ravi'))).data.token, ravi=attempt(5);
    const mine=(more={})=>beat(ravi,2,more,t);
    assert.equal((await mine()).data.screen,'auto');
    assert.equal((await call('/api/admin/screen',{studentId:'R7',screen:'locked'})).status,401);
    for(const bad of [{studentId:'nobody',screen:'locked'},{studentId:'S1',screen:'locked'},{studentId:'R7',screen:'open'}])assert.equal((await call('/api/admin/screen',bad,admin)).status,400,JSON.stringify(bad));
    await call('/api/admin/screen',{studentId:'r7',screen:'locked'},admin);
    assert.equal((await mine({locked:true})).data.screen,'locked');assert.equal((await row('R7')).locked,true);
    await call('/api/admin/screen',{all:true,screen:'unlocked'},admin);
    assert.equal((await mine({locked:false})).data.screen,'unlocked');assert.equal((await row('R7')).locked,false);
    const next=attempt(6);assert.equal((await beat(next,0,{},t)).data.screen,'auto');
    await beat(null,0,{ended:[{id:next.id,used:0,chars:0,log:[]}]},t);assert.equal((await row('R7')).screen,'auto');});
  await check('a classmate cannot take over an ID',async()=>{
    const other=person('s1','Other',{email:'other@college.edu'});
    assert.equal((await register(other)).status,409);assert.equal((await sync()).status,200);
    assert.match((await row('S1')).flags.at(-1).message,/tried to register with this roll number as "Other"/);});
  const exam=attempt(91);
  await check('reset login erases the account and keeps the test and its usage',async()=>{await beat(exam,2);
    assert.equal((await call('/api/admin/reset-login',{studentId:'nobody'},admin)).status,400);
    assert.equal((await call('/api/admin/reset-login',{studentId:'s1'},admin)).status,200);
    assert.equal((await sync()).status,401);assert.equal((await login('s1@college.edu','battery staple S1')).status,403);
    let s=await row('S1');assert.deepEqual([s.email,s.college,s.used,s.inTest],['','',2,true]);
    assert.ok(!(await stored()).includes('s1@college.edu'),'the email is still on disk');
    const r=await register(person('S1','Asha'));assert.equal(r.status,200);token=r.data.token;
    s=await row('S1');assert.deepEqual([s.email,s.used,s.inTest],['s1@college.edu',2,true]);});
  await check('a new sign-in signs out the old device, gets the running test and warns',async()=>{
    const r=await login('S1@College.edu','battery staple S1');assert.equal(r.status,200);assert.equal((await sync()).status,401);token=r.data.token;
    const again=await beat(null,0,{instance:'new'});assert.deepEqual([again.data.test.id,again.data.restore.used],[exam.id,2]);
    assert.ok((await row('S1')).flags.some(f=>/Signed in again/.test(f.message)));});
  await check('a restart of the server keeps the running test and its count',async()=>{await stored();
    const s=createServer({dataDir:dir,log:()=>{}});await new Promise(r=>s.listen(0,'127.0.0.1',r));
    const r=await fetch(`http://127.0.0.1:${s.address().port}/api/sync`,{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:'{}'});
    const data=await r.json();assert.deepEqual([data.test.id,data.restore.used],[exam.id,2]);s.close();s.closeAllConnections();await new Promise(r=>setTimeout(r,500));});
  await check('sign out is refused only inside a test',async()=>{const bye=()=>call('/api/logout',{},{Authorization:'Bearer '+token});
    assert.equal((await bye()).status,409);await beat(null,0,{ended:[{id:exam.id,used:2,chars:50,log:[]}]});
    assert.equal((await bye()).status,200);assert.equal((await sync()).status,401);assert.equal((await bye()).status,401);
    const r=await login('s1@college.edu','battery staple S1');assert.equal(r.status,200);token=r.data.token;});
  await check('registration checks what it is given',async()=>{
    for(const more of [{consent:undefined},{consent:'yes'},{name:''},{college:''},{studentId:''},{email:'nobody'},{email:'a b@c.de'},{password:'short12'},{password:'x'.repeat(129)},{password:12345678},
      {password:'password123'},{password:'Q7@College.edu'},{studentId:'Roll-000777',password:'roll-000777'}])
      assert.equal((await register(person('Q7','Q',more))).status,400,JSON.stringify(more));
    assert.equal((await row('Q7')),undefined);
    const long=' spaces are kept '+'y'.repeat(80)+' ';assert.equal((await register(person('Q8','Long',{password:long}))).status,200);
    assert.equal((await login('q8@college.edu',long.trim())).status,403,'the password was trimmed');assert.equal((await login('q8@college.edu',long)).status,200);});
  await check('one account for each email and roll number, also when sent together',async()=>{
    const all=await Promise.all([1,2,3,4,5,6].map(()=>register(person('P1','Twin'))));
    assert.deepEqual(all.map(r=>r.status).sort(),[200,409,409,409,409,409]);
    assert.equal((await register(person('P2','Copy',{email:'P1@college.edu'}))).status,409);
    const [a,b]=await Promise.all(['one','two'].map(n=>register(person('P3',n,{email:n+'@college.edu'}))));assert.deepEqual([a.status,b.status].sort(),[200,409]);});
  await check('a wrong password and an unknown email look the same',async()=>{
    const wrong=await login('p1@college.edu','not the password'),unknown=await login('ghost@college.edu','not the password');
    assert.equal(wrong.status,403);assert.deepEqual([unknown.status,unknown.data],[wrong.status,wrong.data]);
    for(const email of ['__proto__','constructor','toString'])assert.equal((await login(email,'not the password')).status,403,email);});
  await check('guessing is slowed for one address and email, not for the class',async()=>{
    for(let i=0;i<5;i++)assert.equal((await login('p1@college.edu','guess number '+i,'5.5.5.5')).status,403);
    assert.equal((await login('p1@college.edu','battery staple P1','5.5.5.5')).status,429);
    assert.equal((await login('q8@college.edu','wrong password','5.5.5.5')).status,403,'another student behind the same router');
    assert.equal((await login('p1@college.edu','battery staple P1','6.6.6.6')).status,200,'the owner elsewhere');
    const burst=await Promise.all(Array.from({length:20},(_,i)=>login('p1@college.edu','burst '+i,'4.4.4.4')));
    assert.equal(burst.filter(r=>r.status===403).length,5);assert.equal(burst.filter(r=>r.status===429).length,15);
    const before=clock;clock+=31000;assert.equal((await login('p1@college.edu','battery staple P1','5.5.5.5')).status,200);clock=before;});
  await check('after 100 misses an address gets one try at a time, and the owner still gets in',async()=>{
    const misses=await Promise.all(Array.from({length:100},(_,i)=>login('q8@college.edu','miss '+i,'11.0.'+i+'.1')));assert.ok(misses.every(r=>r.status===403));
    assert.equal((await login('q8@college.edu','one more','12.0.0.1')).status,403);assert.equal((await login('q8@college.edu','and another','12.0.0.1')).status,429);
    assert.equal((await login('q8@college.edu',' spaces are kept '+'y'.repeat(80)+' ','12.0.0.2')).status,200);});
  await check('the admin panel is never sent a password, hash or token',async()=>{const seen=JSON.stringify(await state());
    for(const word of ['battery staple','"salt"','"hash"','"token"','"password"'])assert.ok(!seen.includes(word),word);});
  await check('the demo test has a start, a test page and a result page',async()=>{
    for(const [p,wanted] of [['/demo/test',/Start test/],['/demo/test/attempt/1',/Submit test/],['/demo/test/result',/was submitted/]]){const r=await fetch(base+p);assert.equal(r.status,200,p);assert.match(await r.text(),wanted,p);}});
  await check('oversized and malformed bodies are refused',async()=>{assert.equal((await call('/api/register','{"a":"'+'x'.repeat(70000)+'"}').catch(()=>({status:413}))).status,413);assert.equal((await call('/api/register','{')).status,400);assert.equal((await call('/api/register','null')).status,400);});
  await check('only listed files are served',async()=>{for(const p of ['/../server.js','/%2e%2e/server.js','/data/state.json','/server.js','/__proto__','/constructor'])assert.ok((await fetch(base+p)).status>=400,p);
    const r=await fetch(base+'/');assert.equal(r.status,200);assert.match(r.headers.get('content-security-policy'),/frame-ancestors 'none'/);});
  await check('no password or token is stored in clear',async()=>{await new Promise(r=>setTimeout(r,400));const saved=await stored();assert.ok(!saved.includes('correct-horse-1'));assert.ok(!saved.includes('battery staple'));assert.ok(!saved.includes(token));
    for(const a of Object.values(JSON.parse(saved).accounts))assert.deepEqual([a.hash.length,a.salt.length,a.N,a.r,a.p],[64,32,16384,8,5]);});
  await check('removing all students is refused while one is inside a test, and removes their accounts',async()=>{const test=attempt(95);await beat(test,0);
    const no=await call('/api/admin/clear-students',{},admin);assert.equal(no.status,400);assert.match(no.data.error,/inside a test/);
    await beat(null,0,{ended:[{id:test.id,used:0,chars:0,log:[]}]});assert.equal((await call('/api/admin/clear-students',{},admin)).status,200);
    assert.equal((await login('p1@college.edu','battery staple P1','14.0.0.1')).status,403);const saved=await stored();
    assert.deepEqual([JSON.parse(saved).accounts,JSON.parse(saved).students],[{},{}]);assert.ok(!saved.includes('@college.edu'));});
  await check('a state file from version 1.7, with its timing, still loads',async()=>{const old=fs.mkdtempSync(path.join(os.tmpdir(),'pg-old-'));
    fs.writeFileSync(path.join(old,'state.json'),JSON.stringify({joinCode:'OLDCODE2',tagKey:'k',exam:{id:'e1',title:'Old',examUrls:['exam.school.edu/test'],platforms:[SITE],bots:['claude.ai'],customDomains:[],startAt:1,endAt:2,minutes:30,limits:{maxPrompts:3}},
      students:{'id:old1':{studentId:'OLD1',name:'Old',token:'abc',examId:'e1',used:2,chars:9,log:[],flags:[],instance:null,active:true,mayRejoin:true,lastSeen:0}}}));
    const s=createServer({dataDir:old,password:'correct-horse-1',log:()=>{}});await new Promise(r=>s.listen(0,'127.0.0.1',r));const u=`http://127.0.0.1:${s.address().port}`;
    const post=(p,body,headers={})=>fetch(u+p,{method:'POST',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify(body)});
    const {exam}=await (await fetch(u+'/api/info')).json();assert.deepEqual([exam.platforms,exam.collegeDomains,exam.startAt,exam.endAt,exam.title],[[SITE],[],undefined,undefined,undefined]);
    assert.equal((await post('/api/register',person('OLD1','Old',{joinCode:'OLDCODE2'}))).status,409);
    assert.equal((await post('/api/sync',{},{Authorization:'Bearer abc'})).status,401,'a 1.7 token still works');
    const cookie=(await post('/api/admin/login',{password:'correct-horse-1'})).headers.get('set-cookie').split(';')[0];
    assert.equal((await post('/api/admin/exam',plan,{Cookie:cookie})).status,200);assert.equal((await post('/api/register',person('OLD1','Old',{joinCode:'OLDCODE2'}))).status,200);
    s.close();s.closeAllConnections();await new Promise(r=>setTimeout(r,500));
    const saved=JSON.parse(fs.readFileSync(path.join(old,'state.json'),'utf8'));assert.equal(Object.keys(saved.students).length,1);assert.ok(saved.accounts['old1@college.edu']);
    assert.deepEqual([saved.joinCode,saved.tagKey,saved.students['id:old1'].used,saved.students['id:old1'].test],['OLDCODE2',undefined,2,null]);fs.rmSync(old,{recursive:true,force:true});});
  await check('registrations from one address are capped for a minute',async()=>{const own=fs.mkdtempSync(path.join(os.tmpdir(),'pg-cap-'));
    const s=createServer({dataDir:own,password:'correct-horse-1',log:()=>{},registerPerMinute:120});await new Promise(r=>s.listen(0,'127.0.0.1',r));const u=`http://127.0.0.1:${s.address().port}`;
    const post=(p,body,headers={})=>fetch(u+p,{method:'POST',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify(body)});
    const cookie=(await post('/api/admin/login',{password:'correct-horse-1'})).headers.get('set-cookie').split(';')[0];await post('/api/admin/exam',plan,{Cookie:cookie});
    const {joinCode}=await (await fetch(u+'/api/admin/state',{headers:{Cookie:cookie}})).json();
    const all=[];for(let i=0;i<125;i+=40)all.push(...await Promise.all(Array.from({length:Math.min(40,125-i)},(_,j)=>post('/api/register',person('C'+(i+j),'C',{joinCode}),from('15.0.0.1')).then(r=>r.status))));
    assert.deepEqual([all.filter(x=>x===200).length,all.filter(x=>x===429).length],[120,5]);
    assert.equal((await post('/api/register',person('LATE','L',{joinCode}),from('15.0.0.2'))).status,200);
    s.close();s.closeAllConnections();await new Promise(r=>setTimeout(r,500));fs.rmSync(own,{recursive:true,force:true});});
  // A server of its own for each of the following, with one student signed in.
  async function fresh(run){
    const own=fs.mkdtempSync(path.join(os.tmpdir(),'pg-fix-'));let time=Date.now();
    const s=createServer({dataDir:own,password:'correct-horse-1',log:()=>{},now:()=>time});await new Promise(r=>s.listen(0,'127.0.0.1',r));const u=`http://127.0.0.1:${s.address().port}`;
    const send=async(p,body,headers={})=>{try{const r=await fetch(u+p,body===undefined?{headers}:{method:'POST',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify(body)});return {status:r.status,data:await r.json().catch(()=>null)};}catch{return {status:0,data:null};}};
    const Cookie=(await fetch(u+'/api/admin/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({password:'correct-horse-1'})})).headers.get('set-cookie').split(';')[0];
    const staff=(p,body)=>send('/api/admin/'+p,body,{Cookie});
    await staff('exam',plan);const {joinCode}=(await staff('state')).data;
    const join=(id,more={},ip)=>send('/api/register',person(id,id,{joinCode,...more}),from(ip));
    const me=(await join('W1',{instance:'own-browser'})).data.token;
    const as=(body,t=me)=>send('/api/sync',body,{Authorization:'Bearer '+t});
    const ping=(test,used=0,more={},t=me)=>as({instance:'a',test,used,chars:used*25,log:[],...more},t);
    const one=async id=>(await staff('state')).data.students.find(x=>x.studentId===id);
    try{await run({send,staff,join,as,ping,one,later:ms=>time+=ms});}
    finally{s.close();s.closeAllConnections();await new Promise(r=>setTimeout(r,500));fs.rmSync(own,{recursive:true,force:true});}
  }
  const practice=()=>attempt(1,{url:`https://${SITE}/practice/5`,key:null});
  await check('re-registering a roll number cannot push out other warnings, and is rate limited',()=>fresh(async({join,ping,one})=>{
    const test=attempt(1);await ping(test,2);await ping(test,0);
    for(let i=0;i<25;i++)assert.equal((await join('W1',{email:`again${i}@college.edu`})).status,409);
    const messages=(await one('W1')).flags.map(f=>f.message);assert.equal(messages.length,2,messages.join(' | '));
    assert.match(messages[0],/went back/);assert.match(messages[1],/25 times/);
    const more=[];for(let i=0;i<600;i++)more.push((await join('W1',{email:`more${i}@college.edu`})).status);assert.ok(more.includes(429));}));
  await check('one address cannot fill the password queue and stop others signing in',()=>fresh(async({send,join})=>{
    for(let i=0;i<100;i+=20)await Promise.all(Array.from({length:20},(_,j)=>join('F'+(i+j),{},'21.0.0.'+i)));
    const unknown=Array.from({length:100},(_,i)=>send('/api/login',{email:`nobody${i}@college.edu`,password:'whatever 123'},from('20.0.0.1')));
    await new Promise(r=>setTimeout(r,100)); // Windows refuses more than about 200 connections opened at once
    const known=Array.from({length:90},(_,i)=>send('/api/login',{email:`f${i}@college.edu`,password:'whatever 123'},from('20.0.0.2')));
    await new Promise(r=>setTimeout(r,100));const started=Date.now();
    const honest=await Promise.all([1,2,3,4].map(n=>send('/api/login',{email:'w1@college.edu',password:'battery staple W1'},from('22.0.0.'+n))));
    assert.deepEqual(honest.map(r=>r.status),[200,200,200,200]);assert.ok(Date.now()-started<8000,'slower than the extension waits');
    assert.ok((await Promise.all(unknown)).filter(r=>r.status===403).length<=40);assert.ok((await Promise.all(known)).every(r=>r.status===403||r.status===429));assert.ok([...await Promise.all(unknown),...await Promise.all(known)].every(r=>r.status));}));
  await check('a sign-in that waits too long is told the server is busy, and that is not a wrong password',async()=>{const own=fs.mkdtempSync(path.join(os.tmpdir(),'pg-busy-'));
    const open=async options=>{const s=createServer({dataDir:own,password:'correct-horse-1',log:()=>{},...options});await new Promise(r=>s.listen(0,'127.0.0.1',r));const u=`http://127.0.0.1:${s.address().port}`;
      return {s,post:(p,body,headers={})=>fetch(u+p,{method:'POST',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify(body)}),u};};
    const shut=async s=>{s.closeAllConnections();await new Promise(r=>s.close(r));};
    let {s,post,u}=await open({});const Cookie=(await post('/api/admin/login',{password:'correct-horse-1'})).headers.get('set-cookie').split(';')[0];await post('/api/admin/exam',plan,{Cookie});
    const {joinCode}=await (await fetch(u+'/api/admin/state',{headers:{Cookie}})).json();const who=person('B1','B',{joinCode});assert.equal((await post('/api/register',who)).status,200);await shut(s);
    ({s,post}=await open({hashWaitMs:-1}));const again={email:who.email,password:who.password};
    for(let i=0;i<8;i++)assert.equal((await post('/api/login',again)).status,503,'try '+i);await shut(s);
    ({s,post}=await open({}));assert.equal((await post('/api/login',again)).status,200);await shut(s);fs.rmSync(own,{recursive:true,force:true});});
  await check('the examiner can remove one student or the idle ones, and close registration',()=>fresh(async({send,staff,join,ping,one})=>{
    await join('IDLE1');await join('FAKE1');const test=attempt(2);await ping(test,1);
    assert.equal((await staff('delete-student',{studentId:'W1'})).status,400,'inside a test');
    assert.equal((await staff('delete-student',{studentId:'FAKE1'})).status,200);assert.equal(await one('FAKE1'),undefined);
    assert.equal((await send('/api/login',{email:'fake1@college.edu',password:'battery staple FAKE1'})).status,403);
    assert.equal((await staff('remove-idle',{})).status,200);assert.deepEqual((await staff('state')).data.students.map(s=>s.studentId),['W1']);
    assert.equal((await join('IDLE1')).status,200,'removing frees the roll number');
    assert.equal((await staff('registration',{closed:true})).data.closed,true);
    const no=await join('LATE1');assert.equal(no.status,409);assert.match(no.data.error,/closed/);
    assert.equal((await send('/api/login',{email:'w1@college.edu',password:'battery staple W1'})).status,200);
    await staff('registration',{closed:false});assert.equal((await join('LATE1')).status,200);}));
  await check('forged counts cannot win back more than one prompt, and the server names the attempt itself',()=>fresh(async({ping,one})=>{
    const test=attempt(700);await ping(test,3);
    for(const used of [2,1,0])await ping(test,used);
    assert.equal((await one('W1')).used,2);await ping(test,2,{chars:0});assert.equal((await one('W1')).chars,50);
    for(let i=0;i<60;i++)await ping(attempt(800+i,{key:'invented'}),1);
    assert.equal((await ping(attempt(700,{key:`${SITE}/test/attempt/999`}),0)).data.restore.used,2);}));
  await check('use in a test the server never saw is kept',()=>fresh(async({ping})=>{
    const lost=attempt(777);await ping(null,0,{ended:[{...lost,used:2,chars:50,log:[]}]});
    assert.equal((await ping(attempt(777),0)).data.restore.used,2);}));
  await check('finished attempts cannot bloat the state file with their logs',async()=>{
    const own=fs.mkdtempSync(path.join(os.tmpdir(),'pg-log-'));
    const s=createServer({dataDir:own,password:'correct-horse-1',log:()=>{}});await new Promise(r=>s.listen(0,'127.0.0.1',r));const u=`http://127.0.0.1:${s.address().port}`;
    try{
      const send=async(p,body,headers={})=>{const r=await fetch(u+p,{method:'POST',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify(body)});return {data:await r.json(),cookie:r.headers.get('set-cookie')};};
      const Cookie=(await send('/api/admin/login',{password:'correct-horse-1'})).cookie.split(';')[0];
      await send('/api/admin/exam',plan,{Cookie});const {joinCode}=(await (await fetch(u+'/api/admin/state',{headers:{Cookie}})).json());
      const {token}=(await send('/api/register',person('LOG1','Log',{joinCode}))).data;
      const log=Array.from({length:100},(_,i)=>({at:Date.now()-i,chars:1}));
      await send('/api/sync',{instance:'a',test:null,ended:[{...attempt(5),used:100,chars:100,log}]},{Authorization:'Bearer '+token});
      await new Promise(r=>setTimeout(r,500));const kept=Object.values(Object.values(JSON.parse(fs.readFileSync(path.join(own,'state.json'),'utf8')).students)[0].history);
      assert.equal(kept.length,1);assert.equal(kept[0].used,100);assert.ok(kept[0].log.length<=1,'the whole log was stored');
    }finally{s.close();s.closeAllConnections();await new Promise(r=>setTimeout(r,500));fs.rmSync(own,{recursive:true,force:true});}
  });
  await check('a page without an attempt number keeps its count until the whole test was submitted',()=>fresh(async({ping})=>{
    const end=async(test,over)=>ping(null,0,{ended:[{...test,used:2,chars:50,log:[],over}]});
    const a=practice();await ping(a,2);await end(a,false);
    const b=practice();const again=(await ping(b,0)).data;assert.equal(again.restore.used,2);await end(b,true);
    assert.equal((await ping(practice(),0)).data.restore,null);}));
  await check('lookalike roll numbers are one student, and odd values are refused, not a crash',()=>fresh(async({join})=>{
    for(const studentId of ['W\u00ad1','W1\u2060','\uff371',' w 1 '])assert.equal((await join('W1',{studentId,email:'other@college.edu'})).status,409,JSON.stringify(studentId));
    assert.equal((await join('X1',{studentId:'W\u04001'})).status,400);
    for(const more of [{name:{toString:null}},{studentId:{toString:null}},{email:[]},{college:{valueOf:1,toString:2}}])assert.equal((await join('X2',more)).status,400,JSON.stringify(more));}));
  await check('a classmate on the same network delays a sign-in only briefly, and not on the own browser',()=>fresh(async({send,later})=>{
    const sign=(password,instance)=>send('/api/login',{email:'w1@college.edu',password,instance},from('30.0.0.1'));
    for(let i=0;i<5;i++)assert.equal((await sign('wrong guess '+i,'classmate')).status,403);
    assert.equal((await sign('battery staple W1','classmate')).status,429);
    assert.equal((await sign('battery staple W1','own-browser')).status,200);
    later(31000);assert.equal((await sign('battery staple W1','another')).status,200);}));
  await check('a device signed out during a test can learn that it was released',()=>fresh(async({send,staff,ping})=>{
    const test=attempt(3);await ping(test,0);const ask=async id=>(await send('/api/info?test='+id)).data.released;
    assert.equal(await ask(test.id),undefined);await staff('reset-login',{studentId:'W1'});assert.equal(await ask(test.id),undefined);
    await staff('release',{studentId:'W1'});assert.equal(await ask(test.id),true);assert.equal((await staff('remove-idle',{})).status,200);assert.equal(await ask(test.id),true);}));
  await check('local-only mode hides the admin panel from tunnel visitors',async()=>{const s=createServer({dataDir:dir,adminLocalOnly:true,log:()=>{}});await new Promise(r=>s.listen(0,'127.0.0.1',r));const u=`http://127.0.0.1:${s.address().port}`;
    assert.equal((await fetch(u+'/')).status,200);assert.equal((await fetch(u+'/',{headers:{'X-Forwarded-For':'8.8.8.8'}})).status,403);assert.equal((await fetch(u+'/api/info',{headers:{'X-Forwarded-For':'8.8.8.8'}})).status,200);s.close();});
  server.close();server.closeAllConnections();fs.rmSync(dir,{recursive:true,force:true});
  console.log(`\n${passed} passed, ${failed} failed`);process.exit(failed?1:0);
})();
