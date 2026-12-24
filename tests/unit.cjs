const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const src=name=>fs.readFileSync(path.join(__dirname,'..',name),'utf8');
const policy=vm.createContext({URL});vm.runInContext(src('common.js'),policy);const G=policy.PromptGuard;
const tests=[];function test(name,fn){fn();tests.push(name);console.log('PASS '+name)}
test('default protection and 26 predefined chatbot domains',()=>{assert.equal(G.DEFAULT_DOMAINS.length,26);const s=G.normalizeSettings();assert.equal(s.enabled,true);assert.equal(s.strict,true);assert.equal(s.detectUnknown,true)});
test('URL and wildcard normalization',()=>{assert.equal(G.normalizeDomain('https://AI.example.com/chat'),'ai.example.com');assert.equal(G.normalizeDomain('*.chat.example.com'),'chat.example.com');assert.equal(G.normalizeDomain('localhost'),'localhost');assert.equal(G.normalizeDomain('javascript:alert(1)'),null);assert.equal(G.normalizeDomain('https://user:pass@example.com'),null)});
test('subdomains match but deceptive suffixes do not',()=>{assert.equal(G.matchesDomain('beta.chatgpt.com',G.DEFAULT_DOMAINS),true);assert.equal(G.matchesDomain('chatgpt.com.evil.com',G.DEFAULT_DOMAINS),false);assert.equal(G.matchesDomain('evilchatgpt.com',G.DEFAULT_DOMAINS),false)});
test('domain deduplication and filtering',()=>{const s=G.normalizeSettings({customDomains:['chatgpt.com','https://EXAMPLE.com','example.com','invalid']});assert.deepEqual([...s.customDomains],['example.com']);assert.equal(G.domains(s).length,27)});
test('network policies follow enabled and strict flags',()=>{assert.equal(G.makeRules(G.normalizeSettings({enabled:false})).length,0);assert.equal(G.makeRules(G.normalizeSettings({strict:false})).length,0);const rules=G.makeRules(G.normalizeSettings({customDomains:['private-ai.example.com']}));assert.equal(rules.length,2);assert.equal(rules[0].action.type,'block');assert.ok(rules[0].condition.initiatorDomains.includes('private-ai.example.com'));assert.ok(rules[0].condition.requestMethods.includes('post'));assert.ok(rules[1].condition.resourceTypes.includes('websocket'))});
// Minimal DOM and Chrome mocks: exercise event handlers independent of Chromium.
class Element{constructor(tag,attrs={},parent=null){this.tagName=tag.toUpperCase();this.attrs=attrs;this.parentElement=parent;this.children=[];this.textContent=attrs.text||'';this.style={};this.dataset={};if(parent)parent.children.push(this)}getAttribute(k){return this.attrs[k]??null}hasAttribute(k){return k in this.attrs}matches(selector){return selector.split(',').some(x=>{x=x.trim();if(x==='textarea')return this.tagName==='TEXTAREA';if(x==='button')return this.tagName==='BUTTON';if(x==='input')return this.tagName==='INPUT';if(x.startsWith('input:not'))return this.tagName==='INPUT'&&!this.attrs.type;if(x.startsWith('input[type'))return this.tagName==='INPUT'&&x.includes('"'+this.attrs.type+'"');if(x.startsWith('[type='))return this.attrs.type==='submit';if(x.startsWith('[role='))return x.includes('"'+this.attrs.role+'"');if(x.startsWith('[contenteditable='))return x.includes('"'+this.attrs.contenteditable+'"');return false})}querySelectorAll(s){return this.children.flatMap(x=>[...(x.matches(s)?[x]:[]),...x.querySelectorAll(s)])}remove(){}setAttribute(){}append(){}attachShadow(){return {append(){}}}}
class Form extends Element{constructor(){super('form')}}
function harness(host,config={}){
 const events={};let changed,attempts=0;const document={documentElement:null,body:null,addEventListener(){}};
 const ctx=vm.createContext({URL,Element,HTMLFormElement:Form,location:{hostname:host,ancestorOrigins:[]},document,window:{addEventListener:(t,fn)=>events[t]=fn},Date,console,setTimeout,setInterval:()=>0,clearInterval(){},chrome:{runtime:{sendMessage(){attempts++;return Promise.resolve()}},storage:{local:{get:()=>Promise.resolve({settings:config})},onChanged:{addListener:fn=>changed=fn}}}});
 vm.runInContext(src('common.js'),ctx);vm.runInContext(src('content.js'),ctx);
 const change=s=>changed({settings:{newValue:s}},'local');change(config);
 const dispatch=(type,target,extra={})=>{const e={type,key:'Enter',button:0,target,composedPath:()=>[target],preventDefault(){this.prevented=true},stopImmediatePropagation(){this.stopped=true},...extra};events[type](e);return !!e.prevented};return {dispatch,change,get attempts(){return attempts}};
}
test('configured chatbot blocks send key, not Shift+Enter or IME',()=>{const h=harness('chatgpt.com');const editor=new Element('textarea',{placeholder:'Message'});assert.equal(h.dispatch('keydown',editor),true);assert.equal(h.dispatch('keydown',editor,{shiftKey:true}),false);assert.equal(h.dispatch('keydown',editor,{isComposing:true}),false);assert.equal(h.dispatch('keydown',editor,{key:' '}),false)});
test('generic AI composer is caught while ordinary textarea is not',()=>{const h=harness('example.com');assert.equal(h.dispatch('keydown',new Element('textarea',{placeholder:'Ask AI anything'})),true);assert.equal(h.dispatch('keydown',new Element('textarea',{placeholder:'Your email message'})),false)});
test('generic send button and form are blocked; ordinary form stays usable',()=>{const h=harness('example.com');const form=new Form();new Element('textarea',{placeholder:'Ask AI anything'},form);const button=new Element('button',{text:'Send message',type:'submit'},form);assert.equal(h.dispatch('click',button),true);assert.equal(h.dispatch('submit',form),true);const normal=new Form();new Element('input',{placeholder:'Your name'},normal);const save=new Element('button',{text:'Save',type:'submit'},normal);assert.equal(h.dispatch('click',save),false);assert.equal(h.dispatch('submit',normal),false)});
test('policy changes apply immediately and restore normal submission',()=>{const h=harness('chatgpt.com');const editor=new Element('textarea');h.change({enabled:false});assert.equal(h.dispatch('keydown',editor),false);h.change({enabled:true});assert.equal(h.dispatch('keydown',editor),true)});
test('unknown-chat detection can be disabled',()=>{const h=harness('example.com',{detectUnknown:false});assert.equal(h.dispatch('keydown',new Element('textarea',{placeholder:'Ask AI anything'})),false)});
test('exam limits: count, length, total and cooldown',()=>{const e=G.normalizeExam(),s=G.normalizeExamState();assert.equal(G.checkPrompt(e,s,500,1000),null);assert.match(G.checkPrompt(e,s,501,1000),/limit is 500/);assert.match(G.checkPrompt(e,{...s,used:10},5,1000),/are used/);assert.match(G.checkPrompt(e,{...s,charsUsed:2990},11,1000),/10 characters remain/);assert.match(G.checkPrompt(e,{...s,used:1,lastSentAt:1000},5,31000),/Wait 30 seconds/);assert.equal(G.checkPrompt(e,{...s,used:1,lastSentAt:1000},5,61000),null)});
test('exam limits are clamped to safe ranges',()=>{const e=G.normalizeExam({maxPrompts:0,maxChars:1e9,totalChars:'x'});assert.equal(e.maxPrompts,1);assert.equal(e.maxChars,4000);assert.equal(e.totalChars,3000)});
test('exam network rules: URL prompts always blocked, the rest once spent',()=>{const s=G.normalizeSettings({mode:'exam'});assert.deepEqual([...G.makeRules(s).map(r=>r.id)],[3]);assert.deepEqual([...G.makeRules(s,true).map(r=>r.id)],[3,1,2])});
const SITES=['seedingminds.in'],at=path=>'https://student.seedingminds.in'+path;
test('a question on screen is recognised: multiple choice, written and coding',()=>{
  const coding='Two Sum\nProblem Statement\nGiven an array, print two indices.\nConstraints\n1 <= n <= 100\nSample Input\n2 7\nSample Output\n0 1';
  for(const page of [
    {text:'Question 1 of 3\nWhich is a prime?',choices:true,radios:true,buttons:['Next']},
    {text:'Q. 2/30\nExplain inertia.',field:true,buttons:[]},
    {text:'Question 4 of 10\nPick one',buttons:['Previous','Save & Next']},
    {text:'Which of these is a solution? Select the correct answer.',choices:true,radios:true,buttons:['Mark for Review','Clear Response']},
    {text:'Question 3\nPick one',choices:true,radios:true,buttons:['Next']},
    {text:coding,editor:true,buttons:['Run Code','Submit']},
    {text:'Question 1 of 2\nReverse a string.',editor:true,buttons:['Compile & Run']},
    {text:'Constraints\nn <= 10\nReverse a string.',editor:true,buttons:['Submit Code']},
  ])assert.equal(G.isQuestion(page),true,page.text);
});
test('less common layouts are recognised: an answer label, no question number, Hindi, a bare counter',()=>{
  for(const page of [
    {text:'Question 2 of 5\nExplain inertia.\nYour answer:',field:true,buttons:['Submit']},
    {text:'Explain inertia.\nQ. 2 of 5\nYour Answer',editor:true,buttons:['Next']},
    {text:'Which is a prime?',choices:true,radios:true,buttons:['Next','Submit']},
    {text:'1 / 30\nPick one',choices:true,radios:true,buttons:['Next']},
    {text:'प्रश्न 1 / 10\nकौन सा अभाज्य है?',choices:true,radios:true,buttons:['अगला']},
    {text:'Two Sum\nDescription\nGiven an array, print two indices.',editor:true,buttons:['Run Code','Submit']},
    // What is printed or typed beside a problem being solved does not turn it into a result page.
    {text:'Question 1 of 2\nYour score: 1\nCorrect answer: 2',editor:true,buttons:['Run','Submit']},
  ])assert.equal(G.isQuestion(page),true,page.text);
  for(const page of [
    {text:'Question 1 of 3\nYour answer: B',buttons:['Next']},
    {text:'1 / 30\nLecture slides',buttons:['Next']},
    {text:'Course feedback',choices:true,radios:true,buttons:['Next','Submit Feedback']},
    {text:'Discussion\nDescription',editor:true,buttons:['Submit']},
  ])assert.equal(G.isQuestion(page),false,page.text);
});
test('list, details, dashboard, course, result and review pages are not questions',()=>{
  for(const page of [
    {text:'My assessments\n30 Questions\nAll Pending Completed',choices:true,radios:true,field:true,buttons:['Start','Previous','Next']},
    {text:'Aptitude test\nTotal questions: 30\nI agree to the rules',choices:true,field:false,buttons:['Start Test']},
    {text:'Welcome back\nTests completed: 5',field:true,buttons:['Resume','View report']},
    {text:'Lesson 3: loops\nExample 1\nfor (;;) {}',editor:true,buttons:['Run','Next lesson']},
    {text:'Online compiler',editor:true,buttons:['Run','Submit']},
    {text:'Your score: 8\nQuestion 1 of 10',choices:true,radios:true,buttons:['Next']},
    {text:'Question 1 of 10\nWhich is prime?\nYour Answer: 4\nCorrect Answer: 7',choices:true,radios:true,buttons:['Next']},
    {text:'Question 1 of 10',buttons:[]},
    {text:'Test instructions\nThere are 3 sections.',buttons:['Next']},
  ])assert.equal(G.isQuestion(page),false,page.text);
});
test('whole-page quizzes and single written questions count; forms and problem lists do not',()=>{
  const q={choices:true,radios:true,buttons:['Submit']},w={field:true,essay:true,buttons:['Submit']};
  for(const page of [
    {...q,text:'Weekly quiz\n1. Why does ice float?\nLess dense\n2. What is 2+2?\n3. Largest planet?'},
    {...q,text:'Chapter 3\n1. Why does ice float?\n2. What is 2+2?'},
    {...w,text:'Written test\nExplain why ice floats on water.'},
    {...w,text:'Physics exam\nWhy does ice float? (5 marks)'},
  ])assert.equal(G.isQuestion(page),true,page.text);
  for(const page of [
    {...q,text:'Complete your profile (step 1)\nGender\nFemale\nMale',buttons:['Next','Submit']},
    {...q,text:'Problem list\nDifficulty\nEasy\nTwo Sum\n1 / 5',buttons:['Previous','Next']},
    {...q,text:'Account\nNewsletter\nWeekly\nDaily',buttons:['Next','Submit']},
    {...w,text:'Contact us\nHow can we help?'},
    {...w,text:'Course notes\nExplain your doubt below.'},
    {...w,text:'Test centre\nSend us a message\nWhich test is this about?'},
  ])assert.equal(G.isQuestion(page),false,page.text);
});
test('help forms, test lists, system checks and declarations do not start a test',()=>{
  const q={choices:true,radios:true,buttons:['Previous','Next','Submit']},w={field:true,essay:true,buttons:['Submit']};
  for(const page of [
    {...q,text:'Your tests\nAll\nCompleted\nPhysics mock test\n1 / 5'},
    {...w,text:'Ask a doubt\nWhat is your question about the exam?'},
    {...w,text:'Support\nHow can we help you with your test?'},
    {...q,text:'Before the test\nDo you have a stable connection?\nYes\nNo'},
    {choices:true,buttons:['Submit'],text:'Exam instructions\nWhat do you need to know about this test?\nWhy is a webcam required?\nI have read the rules'},
    {...q,listed:true,text:'Physics quiz\nWhy does ice float?'},
  ])assert.equal(G.isQuestion(page),false,page.text);
});
test('the platform saying a test is over is recognised, a status on a list is not',()=>{
  for(const t of ['Your test has been submitted.','Assessment submitted successfully','Thank you for taking the quiz'])assert.equal(G.finishedText(t),true,t);
  for(const t of ['Assessment completed','Tests completed: 5','Once the test is submitted you cannot return','Question 1 of 3'])assert.equal(G.finishedText(t),false,t);
});
test('list and result pages are told by their address',()=>{
  assert.equal(G.listPage(at('/assessments'),SITES),true);assert.equal(G.listPage(at('/quiz/1'),SITES),false);
  assert.equal(G.resultPage(at('/test/result'),SITES),true);assert.equal(G.resultPage('https://evil-seedingminds.in/result',SITES),false);
});
test('an attempt address names one attempt',()=>{
  const key='student.seedingminds.in/user/assessment/attempt/81';
  for(const u of [at('/user/assessment/attempt/81'),at('/user/assessment/attempt/81/question/2?x=1'),at('/User/Assessment/Attempt/81/')])assert.equal(G.attemptKey(u,SITES),key,u);
  for(const u of [at('/test/attempt'),at('/test/attempt/81/result'),at('/user/assessment/42'),'https://evil.com/test/attempt/1'])assert.equal(G.attemptKey(u,SITES),null,u)});
test('list pages and result pages are told apart from a running test',()=>{
  assert.equal(G.listPage(at('/assessments'),SITES),true);assert.equal(G.listPage(at('/practice'),SITES),true);assert.equal(G.listPage(at('/assessments/42'),SITES),false);
  assert.equal(G.resultPage(at('/test/attempt/1/result'),SITES),true);assert.equal(G.resultPage(at('/thank-you'),SITES),true);assert.equal(G.resultPage(at('/test/attempt/1'),SITES),false);assert.equal(G.resultPage('https://evil.com/result',SITES),false);
  assert.deepEqual([...G.normalizeSettings({platforms:['https://Student.SeedingMinds.in/login','bad']}).platforms],['student.seedingminds.in'])});
test('percent-encoded prompt parameters are blocked',()=>{const re=new RegExp(G.makeRules(G.normalizeSettings({mode:'exam'}))[0].condition.regexFilter,'i');for(const u of ['?q=a','?prompt=a','?%71=a','?x=1&pr%6Fmpt=a'])assert.equal(re.test('https://chatgpt.com/'+u),true,u);assert.equal(re.test('https://chatgpt.com/?faq=a'),false)});
test('an allowed chatbot under a blocked parent stays usable',()=>{const s=G.normalizeSettings({mode:'exam',blockedDomains:['google.com','claude.ai'],allowedDomains:['gemini.google.com']});assert.equal(G.notAllowed('gemini.google.com',s),false);assert.equal(G.notAllowed('aistudio.google.com',s),true);assert.equal(G.notAllowed('claude.ai',s),true);assert.equal(G.notAllowed('example.com',s),false);assert.deepEqual([...G.makeRules(s).find(r=>r.id===4).condition.excludedRequestDomains],['gemini.google.com'])});
console.log(`${tests.length} unit tests passed.`);
