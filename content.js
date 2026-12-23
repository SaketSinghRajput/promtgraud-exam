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
  // The examiner's own pages are never gated, so typing and pasting answers there costs nothing.
  const off = () => !settings.enabled || G.matchesExamUrl(location.href,settings.examUrls) || inExamFrame();
  // Editors embedded in the exam page (often from another host) belong to the exam too, unless they are an AI site.
  function inExamFrame() {
    const top = location.ancestorOrigins?.[location.ancestorOrigins.length-1];
    // Anything inside a panel chatbot belongs to the chatbot, never to the exam.
    if (!top || isListed() || [...location.ancestorOrigins].includes(chrome.runtime.getURL('').slice(0,-1))) return false;
    try { const host = new URL(top).hostname.replace(/\.+$/,''); return (settings.examUrls||[]).some(u=>u.split('/')[0]===host); } catch { return false; }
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
  function barred() {
    if (!settings.enabled || !examMode()) return false;
    let host = location.hostname;
    if (!host) { try { host = new URL(location.ancestorOrigins[0]).hostname; } catch {} }
    return G.notAllowed(host, settings);
  }
  let cover=null, covering=null;
  function enforceBarred() {
    if (!barred()) { cover?.remove(); cover=null; clearInterval(covering); covering=null; return; }
    covering ??= setInterval(enforceBarred,1000);
    if (!document.documentElement || cover?.isConnected) return;
    document.activeElement?.blur?.();
    cover=document.createElement('promptguard-cover');
    cover.textContent='PromptGuard: this AI chatbot is not allowed in this exam.';
    cover.style.cssText='all:initial;position:fixed;inset:0;z-index:2147483647;display:flex;align-items:center;justify-content:center;padding:24px;background:#10251e;color:#fff;font:600 16px system-ui,sans-serif;text-align:center;';
    document.documentElement.append(cover);
  }
  function bar(e) { if (barred()) stop(e); }
  ['keydown','keypress','keyup','pointerdown','pointerup','mousedown','mouseup','click','submit','beforeinput','paste','drop'].forEach(t=>window.addEventListener(t,bar,true));
  // An AI frame that was open before the exam has no file-picker guard yet.
  function askForGuard() { if (examMode() && settings.enabled && isListed()) chrome.runtime.sendMessage({type:'guard'}).catch(()=>{}); }
  /* The examiner pressed Lock: the exam page and the AI panel are covered and take no input until Unlock. */
  let frozenUntil=0, shield=null, shielding=null;
  const inert=new Set();
  function frozen() {
    if (Date.now()>=frozenUntil) return false;
    let host=location.hostname;
    const top=location.ancestorOrigins?.[location.ancestorOrigins.length-1];
    if (top) { try { host=new URL(top).hostname; } catch {} }
    return (settings.examUrls||[]).some(u=>u.split('/')[0]===host.replace(/\.+$/,''));
  }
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
    if (open && window.innerWidth>=900) { margin ??= style.getPropertyValue('margin-right'); style.setProperty('margin-right',(panelWidth()+34)+'px','important'); }
    else if (margin!==null) { style.setProperty('margin-right',margin); margin=null; }
  }
  const tick = () => chrome.runtime.sendMessage({type:'tick'}).catch(()=>{});
  // Pressing Start on the exam page locks the browser to it. Only a real press counts, not one made by a script.
  const STARTS = /^\s*(?:start|begin|resume)\b/i;
  function startPressed(e) {
    if (!e.isTrusted) return;
    // An exam website can mark its page with a tag instead of being listed by address.
    const token=window===window.top && document.querySelector('meta[name="ai-exam" i]')?.getAttribute('content');
    if (!token && !G.matchesExamUrl(location.href,settings.examUrls)) return;
    const control=firstMatch(e,'button,a,[role="button"],input[type="submit" i],input[type="button" i]');
    const label=control && [control.textContent,control.value,control.getAttribute('aria-label')].some(t=>STARTS.test(String(t||'').slice(0,60)));
    if (label || path(e).some(el=>el.matches('[data-exam-start]'))) chrome.runtime.sendMessage({type:'lock',...(token?{token}:{})}).catch(()=>{});
  }
  window.addEventListener('click',startPressed,true);
  chrome.runtime.onMessage?.addListener(message=>{
    if (message?.type==='left-exam' && window===window.top) showNotice('Stay on the exam','Leaving this tab is not allowed. It has been reported to your examiner.',false);
  });
  function panel() {
    // An exam page inside a frame starts the limits too; only the top page gets the drawer.
    const wanted = G.matchesExamUrl(location.href,settings.examUrls);
    if (!wanted) { if (pinging) { drawer?.remove(); drawer=null; makeRoom(false); clearInterval(pinging); pinging=null; } return; }
    if (!pinging) { pinging=setInterval(()=>{ tick(); panel(); },5000); tick(); }
    if (window!==window.top || !document.documentElement) return;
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
  chrome.storage.local.get(['settings','examState','frozenUntil']).then(({settings:s,examState,frozenUntil:f})=>{frozenUntil=Number(f)||0;settings=G.normalizeSettings(s);exam=G.normalizeExamState(examState);ready();askForGuard();}).catch(()=>{});
  function ready() { const run=()=>{panel();enforceBarred();enforceFrozen();}; if (document.readyState==='loading') document.addEventListener('DOMContentLoaded',run,{once:true}); else run(); }
  // Single-page exam sites change address without loading a new document.
  let lastHref=location.href;
  setInterval(()=>{ if(location.href!==lastHref){lastHref=location.href;panel();} },1000);
  chrome.storage.onChanged.addListener((changes,area)=>{
    if(area!=='local')return;
    if(changes.settings){settings=G.normalizeSettings(changes.settings.newValue);verdict=null;ready();askForGuard();}
    if(changes.frozenUntil){frozenUntil=Number(changes.frozenUntil.newValue)||0;ready();}
    if(changes.examState)exam=G.normalizeExamState(changes.examState.newValue);
  });
})();
