/* Capture submission events without reading editor values or sending them anywhere. */
(() => {
  if (globalThis.__promptGuardLoaded) return;
  globalThis.__promptGuardLoaded = true;
  const G = globalThis.PromptGuard;
  let settings = G.normalizeSettings();
  let lastNotice = 0;
  let exam = G.normalizeExamState();
  let verdict = null; // decision for the send gesture in progress
  const REUSE_MS = 1500;
  const tracked = new Map(); // composer -> length of the text currently typed in it
  let pasted = new WeakMap();
  let lastClick = '';
  const CLEARS = /\b(?:new chat|clear|discard|reset)\b/i;
  const OTHER_SEND = /^\s*(?:enviar(?: mensaje)?|envoyer|senden|invia|भेजें|发送|發送|送信|save(?: (?:and|&) submit)?|update)\s*$/i;
  const REGENERATE = /\b(?:regenerate|retry|try again|continue generating|new response)\b/i;
  const EDITOR = 'textarea,[contenteditable=""],[contenteditable="true" i],[contenteditable="plaintext-only" i],[role="textbox"],input:not([type]),input[type="text" i],input[type="search" i]';
  const BUTTON = 'button,[role="button"],[role="menuitem"],input[type="submit" i],input[type="button" i]';
  const AI_HINT = /(?:\bask\s+(?:ai|anything|chatgpt|claude|gemini|copilot|grok|assistant)\b|\b(?:ai|chatgpt|claude|gemini|copilot|grok)\s+(?:assistant|chat|prompt|message)\b|\b(?:message|chat with|talk to)\s+(?:ai|chatgpt|claude|gemini|copilot|grok|assistant)\b|\b(?:type|enter|write|describe)\s+(?:your\s+|a\s+|the\s+)?prompt\b|\bai[-_ ](?:composer|input|chat|prompt)\b|\bprompt[-_ ](?:input|textarea|editor|composer)\b|\b(?:generative ai|chatbot|ai assistant)\b)/i;
  const COMPOSER_HINT = /\b(?:message|prompt|ask|chat|composer|question|describe|query)\b/i;
  const ACCOUNT_HINT = /\b(?:search conversations|search chats|username|email|password|sign in|login|verification|rename|title|filter)\b/i;
  const SEND = /(?:^|\b)(?:send(?:\s+(?:message|prompt|chat))?|submit(?:\s+(?:message|prompt|question))?|ask(?:\s+ai)?|generate|regenerate|retry|try again|run(?:\s+prompt)?|continue generating|answer|new response)(?:\b|$)/i;
  const NOT_SEND = /\b(?:send feedback|resend code|feedback|share|copy|delete|cancel|stop|sign in|sign up|log in|upload|attach|settings|search chats|search conversations)\b/i;
  const ATTRS = ['aria-label','placeholder','data-placeholder','data-testid','title','id','name','class','autocomplete'];
  function identify(el) {
    if (!(el instanceof Element)) return '';
    return ATTRS.map(a=>el.getAttribute(a)||'').join(' ').replace(/[-_]+/g,' ');
  }
  function isListed() {
    // For sandbox/blank child frames, use the ancestor's origin when Chrome supplies it.
    let host = location.hostname;
    if (!host) { try { host = new URL(location.ancestorOrigins[0]).hostname; } catch {} }
    return G.matchesDomain(host,G.domains(settings));
  }
  function path(event) { return event.composedPath().filter(n=>n instanceof Element); }
  function firstMatch(event,selector) { return path(event).find(el=>el.matches(selector)) || null; }
  function editorFor(el) {
    if (!el || el.disabled || el.readOnly) return false;
    const info=identify(el);
    if (/^(?:email|username|current-password|new-password|one-time-code)$/i.test(el.getAttribute('autocomplete')||'')) return false;
    if (ACCOUNT_HINT.test(info)) return false;
    if (isListed()) return !el.matches('input') || COMPOSER_HINT.test(info) || el.getAttribute('type')==='search';
    if (!settings.detectUnknown) return false;
    if (AI_HINT.test(info)) return true;
    // Only inspect nearby metadata, not page text or prompt contents.
    let p=el.parentElement;
    for(let i=0;p && i<5;i++,p=p.parentElement) {
      if (AI_HINT.test(identify(p)) && COMPOSER_HINT.test(info+' '+identify(p))) return true;
    }
    return false;
  }
  function findEditorNear(el) {
    let root=el;
    for(let depth=0;root && depth<5;depth++,root=root.parentElement) {
      if (root===document.body || root===document.documentElement) break;
      if ([...root.querySelectorAll(EDITOR)].some(editorFor)) return true;
    }
    return false;
  }
  function isSendButton(btn) {
    const label=(btn.textContent||'').slice(0,120);
    const info=(identify(btn)+' '+label).trim();
    // Exclusion words are not matched against CSS classes: "share-enabled" must not unblock a Send button.
    const named=ATTRS.filter(a=>a!=='class').map(a=>btn.getAttribute(a)||'').join(' ').replace(/[-_]+/g,' ');
    if (NOT_SEND.test(named+' '+label)) return false;
    const near=findEditorNear(btn);
    if (examMode()) {
      // In an exam a history item or "Run code" far from the chat box must not cost a prompt.
      if (REGENERATE.test(info)) return isListed() || near;
      if (near && [btn.getAttribute('aria-label')||'',label].some(t=>OTHER_SEND.test(t))) return true;
      if (SEND.test(info)) return near;
    }
    if (SEND.test(info)) return isListed() || near || (settings.detectUnknown && AI_HINT.test(info));
    return (btn.matches('[type="submit" i]') || (btn.tagName==='BUTTON' && !btn.hasAttribute('type') && btn.form)) && near;
  }
  function showNotice(title='Prompt blocked', message='AI prompt submission is restricted by PromptGuard.', count=true) {
    const now=Date.now();
    if (count) {
      if (now-lastNotice<900) return;
      lastNotice=now;
      chrome.runtime.sendMessage({type:'blocked-attempt'}).catch(()=>{});
    }
    const attach=()=>{
      if (!document.documentElement) return;
      let old=document.querySelector('[data-promptguard-notice]');
      if(old) old.remove();
      const host=document.createElement('div');
      host.dataset.promptguardNotice='';
      host.style.cssText='all:initial;position:fixed;z-index:2147483647;right:20px;bottom:20px;width:min(350px,calc(100vw - 40px));pointer-events:none;';
      const root=host.attachShadow({mode:'closed'});
      const panel=document.createElement('div');
      panel.setAttribute('role','alert');
      panel.style.cssText='font:14px/1.5 system-ui,sans-serif;padding:15px 18px;background:#10251e;color:#fff;border:1px solid #4ade80;border-left:5px solid #4ade80;border-radius:12px;box-shadow:0 12px 35px #0005;';
      const headline=document.createElement('strong'); headline.textContent=title; headline.style.cssText='display:block;font-size:15px;margin-bottom:3px;';
      const detail=document.createElement('span'); detail.textContent=message;
      panel.append(headline,detail); root.append(panel); document.documentElement.append(host);
      setTimeout(()=>host.remove(),4500);
    };
    if (document.documentElement) attach(); else document.addEventListener('DOMContentLoaded',attach,{once:true});
  }
  function stop(e) { e.preventDefault();e.stopImmediatePropagation(); }
  const examMode = () => settings.mode==='exam';
  // The exam website is never gated, so typing and pasting answers there costs nothing.
  const onPlatform = host => G.matchesDomain(host,settings.platforms||[]);
  // A frame knows only the top page's site, not its address.
  function topHost() {
    const top = location.ancestorOrigins?.[location.ancestorOrigins.length-1];
    if (!top) return location.hostname;
    try { return new URL(top).hostname; } catch { return ''; }
  }
  const off = () => !settings.enabled || onPlatform(location.hostname) || inExamFrame();
  // Editors embedded in the test page (often from another host) belong to the test too, unless they are an AI site.
  function inExamFrame() {
    // Anything inside a panel chatbot belongs to the chatbot, never to the exam.
    if (!location.ancestorOrigins?.length || isListed() || inPanel()) return false;
    return onPlatform(topHost());
  }
  // Only the character count leaves this function; the text is never stored or sent.
  const lengthOf = el => String(el.value ?? el.innerText ?? el.textContent ?? '').replace(/\n{2,}/g,'\n').trim().length;
  function lengthNear(el) {
    let root=el;
    for(let depth=0;root && depth<5;depth++,root=root.parentElement) {
      if (root===document.body || root===document.documentElement) break;
      const found=[...root.querySelectorAll(EDITOR)].filter(editorFor);
      if (found.length) return Math.max(...found.map(lengthOf));
    }
    const all=[...(document.querySelectorAll?.(EDITOR)||[])].filter(editorFor);
    return all.length ? Math.max(...all.map(lengthOf)) : null;
  }
  function charge(chars) {
    exam={...exam,used:exam.used+1,charsUsed:exam.charsUsed+chars,lastSentAt:Date.now()};
    chrome.runtime.sendMessage({type:'exam-record',length:chars}).catch(()=>{});
    tracked.clear(); pasted=new WeakMap();
    showNotice('Prompt sent',`${exam.used} of ${settings.exam.maxPrompts} prompts used.`,false);
  }
  function refund() {
    if (!verdict || verdict.reason || verdict.refunded) return;
    verdict.refunded=true;
    exam={...exam,used:exam.used-1,charsUsed:exam.charsUsed-verdict.length,lastSentAt:0};
    chrome.runtime.sendMessage({type:'exam-refund'}).catch(()=>{});
  }
  function judge(length, regenerate) {
    if (length===null && !regenerate) return 'PromptGuard could not measure this prompt. Type it in the chat box.';
    if (!length && !regenerate) return 'Type a question first. File-only prompts are not allowed.';
    const reason=G.checkPrompt(settings.exam,exam,length||0,Date.now());
    if (reason) return reason;
    charge(length||0);
    return null;
  }
  /* One send produces several events (keydown, submit, click...). The first decides; the rest follow it. */
  function gate(e, fresh, source, length, regenerate) {
    const now=Date.now();
    const follows = !fresh && verdict && (now-verdict.at<REUSE_MS || (verdict.pointer===source && !verdict.clicked));
    if (!follows) {
      const size=length();
      verdict={at:now,reason:judge(size,regenerate),length:size||0,measure:length,pointer:e.type==='pointerdown'?source:null,clicked:false};
      if (verdict.reason) showNotice('Prompt blocked',verdict.reason);
    } else if (!verdict.reason && (e.type==='click'||e.type==='submit') && (length()||0)>verdict.length) {
      // Text added between pressing and releasing the button was never judged.
      verdict.reason='The text changed while sending. Press send again.';
      showNotice('Prompt blocked',verdict.reason);
    }
    verdict.at=now;
    if (e.type==='click') verdict.clicked=true;
    if (verdict.reason) stop(e);
  }
  const isRegenerate = btn => REGENERATE.test(identify(btn)+' '+(btn.textContent||'').slice(0,120));
  function key(e) {
    // Only a line break caused directly by this Enter shows that it did not send. Any later key ends that window.
    if (verdict && (e.type==='keyup' || (e.type==='keydown' && (e.key!=='Enter' || e.shiftKey)))) verdict.final=true;
    if (off() || !['Enter',' '].includes(e.key) || e.isComposing || e.keyCode===229 || (e.shiftKey&&!e.ctrlKey&&!e.metaKey)) return;
    const editor=firstMatch(e,EDITOR);
    const button=firstMatch(e,BUTTON);
    const fromEditor=e.key==='Enter'&&editor&&editorFor(editor);
    if (!fromEditor && !(button&&isSendButton(button))) return;
    if (!examMode()) { stop(e); if(e.type==='keydown')showNotice(); return; }
    if (e.repeat) { stop(e); return; } // a held key must not send repeatedly
    if (fromEditor) gate(e,e.type==='keydown',editor,()=>editor.isConnected===false?0:lengthOf(editor),false);
    else gate(e,e.type==='keydown',button,()=>lengthNear(button),isRegenerate(button));
  }
  function click(e) {
    if (e.type==='click' && !off() && examMode() && isFileInput(e)) { stop(e); showNotice('Upload blocked','File uploads to AI are not allowed during the exam.'); return; }
    if (off() || (e.button!=null&&e.button!==0)) return;
    const btn=firstMatch(e,BUTTON);
    if (e.type==='click'&&btn) lastClick=identify(btn)+' '+(btn.textContent||'').slice(0,60);
    // Pressed on Send but released elsewhere: no click follows, so give the prompt back if the text is still there.
    const held=verdict;
    if (e.type==='pointerup' && held?.pointer && !held.reason && !path(e).includes(held.pointer))
      setTimeout(()=>{ if(verdict===held && !held.clicked && held.measure()===held.length) refund(); },150);
    if (!btn || !isSendButton(btn)) return;
    if (!examMode()) { stop(e); if(e.type==='click'||e.type==='pointerdown')showNotice(); return; }
    gate(e,e.type==='pointerdown',btn,()=>lengthNear(btn),isRegenerate(btn));
  }
  function submit(e) {
    if(off()) return;
    const form=e.target;
    if (!(form instanceof HTMLFormElement && ([...form.querySelectorAll(EDITOR)].some(editorFor) || (e.submitter && isSendButton(e.submitter))))) return;
    if (!examMode()) { stop(e); showNotice(); return; }
    gate(e,false,form,()=>lengthNear(e.submitter||form),!!e.submitter&&isRegenerate(e.submitter));
  }
  function isFileInput(e) {
    return isListed() && path(e).some(el=>el.matches('input[type="file" i]'));
  }
  // Paste and drag-and-drop: no files, and no large blocks of text (such as a whole question paper).
  function insert(e) {
    if (off() || !examMode()) return;
    const data=e.clipboardData||e.dataTransfer;
    if (!data) return;
    const editor=firstMatch(e,EDITOR);
    const ai=isListed() || (editor && editorFor(editor));
    if (!ai) return;
    if (data.files && data.files.length) { stop(e); showNotice('Upload blocked','Files and images are not allowed during the exam.'); return; }
    const size=String(data.getData('text/plain')||'').length;
    const before=editor && lengthOf(editor) ? pasted.get(editor)||0 : 0;
    if (before+size>settings.exam.maxPaste) { stop(e); showNotice('Paste blocked',`Pasting is limited to ${settings.exam.maxPaste} characters per prompt.`); return; }
    if (editor && lengthOf(editor)+size-selected(editor)>settings.exam.maxChars) { stop(e); showNotice('Paste blocked',`A prompt is limited to ${settings.exam.maxChars} characters.`); return; }
    if (editor) pasted.set(editor,before+size);
  }
  const selected = el => typeof el.selectionStart==='number' ? el.selectionEnd-el.selectionStart : String(globalThis.getSelection?.()||'').length;
  // The chat box itself cannot grow past the limit, whichever control ends up sending it.
  function beforeInput(e) {
    if (off() || !examMode()) return;
    const editor=firstMatch(e,EDITOR);
    if (!editor || !editorFor(editor)) return;
    if (/^insert(?:LineBreak|Paragraph)$/.test(e.inputType)) {
      // The browser is adding a new line, so the Enter just charged did not send anything.
      if (e.isTrusted && verdict && !verdict.final && !verdict.pointer && Date.now()-verdict.at<200) refund();
      return;
    }
    if (e.inputType==='insertText' && e.data && lengthOf(editor)+e.data.length-selected(editor)>settings.exam.maxChars) {
      stop(e); showNotice('Limit reached',`A prompt is limited to ${settings.exam.maxChars} characters.`,false);
    }
  }
  /* Backstop for send controls this script does not recognise: if typed text disappears without the
     student deleting it, the page sent it, so charge for it. */
  let watching=null;
  function typed(e) {
    if (off() || !examMode() || !isListed()) return;
    const editor=firstMatch(e,EDITOR);
    if (!editor || !editorFor(editor)) return;
    const size=lengthOf(editor);
    if (size) tracked.set(editor,size); else tracked.delete(editor);
    watching ??= setInterval(sweep,250);
  }
  function sweep() {
    for (const [editor,size] of tracked) {
      if (editor.isConnected && lengthOf(editor)) continue;
      tracked.delete(editor);
      // A removed chat box usually means navigation, not sending.
      if (editor.isConnected && !CLEARS.test(lastClick)) charge(size);
    }
    if (!tracked.size) { clearInterval(watching); watching=null; }
  }
  function fileChosen(e) {
    if (off() || !examMode() || !isFileInput(e)) return;
    e.target.value=''; e.stopImmediatePropagation(); showNotice('Upload blocked','File uploads to AI are not allowed during the exam.');
  }
  /* A chatbot the examiner did not allow is covered and takes no input. Network rules alone miss pages already
     open, framed, or served from the site's own cache. */
  const pageHost = () => {
    if (location.hostname) return location.hostname;
    try { return new URL(location.ancestorOrigins[0]).hostname; } catch { return ''; }
  };
  const inPanel = () => [...(location.ancestorOrigins||[])].includes(chrome.runtime.getURL('').slice(0,-1));
  // With an exam platform set, an allowed chatbot is for the panel: not for its own tab, also after Unlock.
  const outsidePanel = host => settings.platforms?.length > 0 && !onPlatform(host) && G.matchesDomain(host, settings.allowedDomains || []) && !inPanel();
  function barred() {
    if (!settings.enabled || !examMode()) return false;
    const host = pageHost();
    return G.notAllowed(host, settings) || outsidePanel(host);
  }
  let cover=null, covering=null;
  function enforceBarred() {
    if (!barred()) { cover?.remove(); cover=null; clearInterval(covering); covering=null; return; }
    covering ??= setInterval(enforceBarred,1000);
    if (!document.documentElement || cover?.isConnected) return;
    document.activeElement?.blur?.();
    cover=document.createElement('promptguard-cover');
    cover.textContent=outsidePanel(pageHost()) ? 'PromptGuard: during a test, use this chatbot in the panel on the test page.' : 'PromptGuard: this AI chatbot is not allowed in this exam.';
    cover.style.cssText='all:initial;position:fixed;inset:0;z-index:2147483647;display:flex;align-items:center;justify-content:center;padding:24px;background:#10251e;color:#fff;font:600 16px system-ui,sans-serif;text-align:center;';
    document.documentElement.append(cover);
  }
  function bar(e) { if (barred()) stop(e); }
  ['keydown','keypress','keyup','pointerdown','pointerup','mousedown','mouseup','click','submit','beforeinput','paste','drop'].forEach(t=>window.addEventListener(t,bar,true));
  // An AI frame that was open before the exam has no file-picker guard yet.
  function askForGuard() { if (examMode() && settings.enabled && isListed()) chrome.runtime.sendMessage({type:'guard'}).catch(()=>{}); }
  /* The examiner pressed Lock: the exam page and the AI panel are covered and take no input until Unlock. */
  let screenLocked=false, shield=null, shielding=null;
  const inert=new Set();
  const frozen = () => screenLocked && onPlatform(topHost());
  function enforceFrozen() {
    if (!frozen()) {
      shield?.remove(); shield=null; clearInterval(shielding); shielding=null;
      inert.forEach(el=>{el.inert=false;}); inert.clear();
      return;
    }
    shielding ??= setInterval(enforceFrozen,500);
    if (window!==window.top || !document.documentElement) return;
    if (!shield?.isConnected) {
      shield=document.createElement('promptguard-lock');
      shield.textContent='Your examiner has locked your screen. Wait until it is unlocked.';
      shield.setAttribute('role','alert'); shield.popover='manual';
      shield.style.cssText='all:initial;position:fixed;inset:0;width:100%;height:100%;margin:0;border:0;box-sizing:border-box;z-index:2147483647;display:flex;align-items:center;justify-content:center;padding:24px;background:#10251e;color:#fff;font:600 20px system-ui,sans-serif;text-align:center;';
      document.documentElement.append(shield);
      // The top layer is above the page's own dialogs and full-screen elements.
      try { shield.showPopover(); } catch {}
    }
    // Inert takes the keyboard out of everything else, including chats in frames.
    for (const el of document.documentElement.children) if (el!==shield && !el.inert) { el.inert=true; inert.add(el); }
  }
  function freeze(e) { if (frozen()) stop(e); }
  ['keydown','keypress','keyup','pointerdown','pointerup','mousedown','mouseup','click','dblclick','contextmenu','submit','beforeinput','copy','cut','paste','drop','wheel','touchstart']
    .forEach(t=>window.addEventListener(t,freeze,{capture:true,passive:false}));
  /* The drawer over the exam page. It is an extension frame, so the page cannot read what is typed in it. */
  let drawer=null, frame=null, pinging=null, drawerOpen=null, margin=null, chatting=false;
  // A chat needs more room than the status view.
  const panelWidth = () => chatting ? Math.max(320, Math.min(460, Math.round(window.innerWidth*0.38))) : 320;
  // The open drawer takes its own column so it never sits on top of an answer box or the Submit button.
  function makeRoom(open) {
    const style=document.documentElement?.style; if (!style) return;
    const room = open && window.innerWidth>=900 ? panelWidth()+34 : 0, changed = room!==roomFor;
    if (changed) { restoreFixed(); roomFor=room; }
    if (open && window.innerWidth>=900) { margin ??= style.getPropertyValue('margin-right'); style.setProperty('margin-right',(panelWidth()+34)+'px','important'); }
    else if (margin!==null) { style.setProperty('margin-right',margin); margin=null; }
    if (changed) fitFixed();
  }
  /* The page margin does not move what the platform pins to the window, such as a bar with Next and
     Submit, so anything fixed that reaches under the panel is narrowed or pushed out from under it. */
  let roomFor=0;
  const nudged=new Map();
  const NUDGE=['box-sizing','min-width','max-width','transition','translate'];
  function restoreFixed() {
    nudged.forEach((saved,el)=>saved.forEach(([name,value,priority])=>el.style.setProperty(name,value,priority)));
    nudged.clear();
  }
  function fitFixed() {
    if (!roomFor || !document.elementsFromPoint) return;
    const width=document.documentElement.clientWidth, free=width-roomFor, found=new Set();
    for (const x of [width-2, free+roomFor/2, free+2]) for (let y=2;;y+=24) {
      const at=Math.min(y,window.innerHeight-2);
      for (let el of document.elementsFromPoint(x,at)) for (;el && el!==document.body && el!==document.documentElement;el=el.parentElement)
        if (!el.tagName.startsWith('PROMPTGUARD-') && getComputedStyle(el).position==='fixed') found.add(el);
      if (at>=window.innerHeight-2) break;
    }
    for (const el of found) {
      if (el.getBoundingClientRect().right<=free+1) continue;
      if (!nudged.has(el)) nudged.set(el,NUDGE.map(name=>[name,el.style.getPropertyValue(name),el.style.getPropertyPriority(name)]));
      const set=(name,value)=>el.style.setProperty(name,value,'important');
      set('transition','none'); set('box-sizing','border-box'); set('min-width','0'); set('max-width',free+'px'); set('translate','none');
      const over=el.getBoundingClientRect().right-free;
      if (over>0) set('translate',`${-over}px`);
    }
  }
  window.addEventListener('resize',()=>{ if (roomFor) { restoreFixed(); fitFixed(); } });

  const tick = () => chrome.runtime.sendMessage({type:'tick'}).catch(()=>{});
  /* On the exam website, pressing Start begins a test and pressing Submit says it is over. Only a real
     press counts, not one made by a script. The background decides whether this page can do either. */
  const ENDS = /^\s*(?:submit|finish|end)\b(?!\s*(?:code|answer|solution|query|response|feedback|doubt|question|section|module))/i;
  // Ends the whole test, unlike a "Submit" that may belong to one question.
  const ENDS_ALL = /^\s*(?:(?:submit|finish|end)\s+(?:(?:the|my|your|this)\s+)?(?:test|exam|assessment|quiz|attempt|contest|all)\b|(?:finish|end)\s*$)/i;
  const onExamWebsite = () => window===window.top && onPlatform(location.hostname);
  const tell = message => chrome.runtime.sendMessage(message).catch(()=>{});
  function endPressed(e) {
    if (!e.isTrusted || !examMode() || !onPlatform(location.hostname)) return;
    const control=firstMatch(e,'button,a,[role="button"],input[type="submit" i],input[type="button" i]');
    const labels = control ? [control.textContent,control.value,control.getAttribute('aria-label')].map(t=>String(t||'').slice(0,60)) : [];
    const marked = path(e).some(el=>el.matches('[data-exam-end]'));
    if (marked || labels.some(t=>ENDS.test(t))) tell({type:'submitted', whole:marked || labels.some(t=>ENDS_ALL.test(t)), shown:G.isQuestion(pageSignals())});
  }
  window.addEventListener('click',endPressed,true);
  /* Is a test question on screen? The page is read here and only the answer, yes or no, leaves it. */
  function pageSignals() {
    const all = selector => [...document.querySelectorAll(selector)].filter(el => !el.disabled && el.getAttribute('aria-disabled')!=='true'
      // Styled radio buttons hide the input itself, so its label is what counts.
      && (/^(radio|checkbox)$/.test(el.type) ? el.labels?.[0] || el.parentElement || el : el).checkVisibility({visibilityProperty:true}));
    const radios = all('input[type="radio" i],[role="radio"]').length >= 2;
    // What the student types must not read as the platform speaking.
    let text = document.body.innerText||'';
    for (const box of document.querySelectorAll('[contenteditable]:not([contenteditable="false"]),.monaco-editor,.CodeMirror,.cm-editor,.ace_editor')) {
      const typed = (box.innerText||'').trim();
      if (typed.length > 3) text = text.split(typed).join(' ');
    }
    return {text:text.slice(0,100000),
      radios, choices:radios || all('input[type="checkbox" i],[role="checkbox"]').length >= 2,
      field:all('textarea,input[type="text" i],input[type="number" i]').some(el=>!el.readOnly),
      essay:all('textarea').some(el=>!el.readOnly),
      editor:all('.monaco-editor,.CodeMirror,.cm-editor,.ace_editor').length > 0,
      buttons:all('button,[role="button"],a,input[type="submit" i],input[type="button" i]').slice(0,500).map(el=>String(el.innerText||el.value||el.getAttribute('aria-label')||'').slice(0,60))};
  }
  // A question has to be missing this long before it counts as gone, so loading the next one does not.
  const GONE_MS = 8000;
  let questionAt = Date.now(), goneTold = false, toldAt = 0, lookedInExam = false, looking = null, watcher = null;
  function look() {
    clearTimeout(looking); looking = null;
    // Frames of the platform are read too, so wrapping the test in another page does not hide it.
    if (!onPlatform(location.hostname) || !document.body) return;
    const now = Date.now(), signals = pageSignals(), shown = G.isQuestion({...signals, listed:G.listPage(location.href,settings.platforms)});
    // Said again when a test ends or begins: the background has to hear it from this tab afterwards.
    if (lookedInExam !== examMode()) { lookedInExam = examMode(); goneTold = false; }
    const done = !shown && G.finishedText(signals.text);
    if (shown) { questionAt = now; goneTold = false; }
    else if ((goneTold && !examMode()) || !(done || now - questionAt >= GONE_MS)) return;
    // Repeated now and then, in case the background could not act the first time.
    if (now - toldAt < (shown && examMode() ? 10000 : 3000)) return;
    toldAt = now; goneTold = !shown;
    if (!shown && window!==window.top) return; // only the page itself can say there is no question
    tell(shown ? {type:'question'} : {type:'noquestion',done});
  }
  // Questions often arrive after the page, and change without a new one.
  const lookSoon = () => { looking ??= setTimeout(look,400); };
  function watchQuestions() {
    if (!onPlatform(location.hostname)) return;
    if (!watcher && typeof MutationObserver==='function' && document.documentElement) {
      watcher = new MutationObserver(lookSoon);
      watcher.observe(document.documentElement,{subtree:true,childList:true,attributes:true,characterData:true});
    }
    lookSoon();
  }
  chrome.runtime.onMessage?.addListener(message=>{
    if (message?.type==='left-exam' && window===window.top) showNotice('Stay on the test','Leaving this tab is not allowed. It has been reported to your examiner.',false);
  });
  // The drawer is there only while a test is running (it begins when a question appears), and only on the exam website.
  function panel() {
    if (!(examMode() && settings.enabled && onExamWebsite())) { if (pinging) { drawer?.remove(); drawer=null; makeRoom(false); clearInterval(pinging); pinging=null; } return; }
    if (!pinging) { pinging=setInterval(()=>{ tick(); panel(); },5000); tick(); }
    if (!document.documentElement) return;
    if (drawer?.isConnected) return;
    drawer=document.createElement('promptguard-panel');
    drawer.style.cssText='all:initial;position:fixed;z-index:2147483646;top:0;right:0;height:100%;display:flex;pointer-events:none;';
    const root=drawer.attachShadow({mode:'closed'});
    const toggle=document.createElement('button'); toggle.type='button';
    toggle.style.cssText='pointer-events:auto;align-self:center;border:0;border-radius:10px 0 0 10px;padding:14px 8px;background:#163a2b;color:#fff;font:600 13px system-ui,sans-serif;cursor:pointer;';
    frame ??= document.createElement('iframe');
    chatting=false; frame.allow='clipboard-write';
    frame.src=chrome.runtime.getURL('panel.html'); frame.title='PromptGuard exam panel';
    frame.style.cssText='pointer-events:auto;width:320px;max-width:85vw;height:100%;border:0;border-left:1px solid #cbd8d1;background:#f7f9f8;box-shadow:-8px 0 24px #0002;';
    const show=open=>{frame.style.width=panelWidth()+'px';frame.style.display=open?'':'none';toggle.textContent=open?'AI ▸':'◂ AI';makeRoom(open);};
    toggle.onclick=()=>{drawerOpen=frame.style.display==='none';show(drawerOpen);chrome.storage.local.set({drawerOpen}).catch(()=>{});};
    root.append(toggle,frame); document.documentElement.append(drawer);
    frame.pgShow=()=>show(frame.style.display!=='none');
    // Small screens start closed. A student's own choice is kept from page to page.
    show(drawerOpen ?? window.innerWidth>=900);
    chrome.storage.local.get('drawerOpen').then(v=>{if(typeof v?.drawerOpen==='boolean'){drawerOpen=v.drawerOpen;show(drawerOpen);}}).catch(()=>{});
  }
  // The panel only says whether a chat is showing, so that it can be widened.
  window.addEventListener('message',e=>{
    if (!frame || e.source!==frame.contentWindow || e.origin+'/'!==chrome.runtime.getURL('')) return;
    chatting=e.data?.promptguardChat===true; frame.pgShow?.();
  });
  // Early capture keeps site listeners from observing the common submission events.
  ['keydown','keypress','keyup'].forEach(t=>window.addEventListener(t,key,true));
  ['pointerdown','pointerup','mousedown','mouseup','click'].forEach(t=>window.addEventListener(t,click,true));
  window.addEventListener('submit',submit,true);
  ['paste','drop'].forEach(t=>window.addEventListener(t,insert,true));
  ['input','change'].forEach(t=>window.addEventListener(t,fileChosen,true));
  window.addEventListener('beforeinput',beforeInput,true);
  window.addEventListener('input',typed,true);
  /* Tells the background which exam website page is showing. "from" is the page the website itself moved
     away from; it is empty for an address the student typed or a step back. */
  const moved = from => { if (onExamWebsite()) tell({type:'page',from}); };
  chrome.storage.local.get(['settings','examState','screenLocked']).then(({settings:s,examState,screenLocked:l})=>{screenLocked=!!l;settings=G.normalizeSettings(s);exam=G.normalizeExamState(examState);moved(document.referrer||'');ready();askForGuard();}).catch(()=>{});
  function ready() { const run=()=>{panel();enforceBarred();enforceFrozen();watchQuestions();}; if (document.readyState==='loading') document.addEventListener('DOMContentLoaded',run,{once:true}); else run(); }
  // Single-page exam sites change address without loading a new document.
  let lastHref=location.href;
  window.addEventListener('popstate',()=>{ if(location.href!==lastHref){lastHref=location.href;moved('');panel();} });
  setInterval(()=>{ if(location.href!==lastHref){const from=lastHref;lastHref=location.href;moved(from);panel();} look(); fitFixed(); },1000);
  chrome.storage.onChanged.addListener((changes,area)=>{
    if(area!=='local')return;
    if(changes.settings){settings=G.normalizeSettings(changes.settings.newValue);verdict=null;ready();askForGuard();}
    if(changes.screenLocked){screenLocked=!!changes.screenLocked.newValue;ready();}
    if(changes.examState)exam=G.normalizeExamState(changes.examState.newValue);
  });
})();
