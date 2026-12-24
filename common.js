/* Shared policy. This file does not access prompt contents. */
(() => {
  const DEFAULT_DOMAINS = Object.freeze([
    'chatgpt.com','chat.openai.com','claude.ai','gemini.google.com',
    'copilot.microsoft.com','perplexity.ai','poe.com','grok.com',
    'chat.deepseek.com','chat.mistral.ai','meta.ai','chat.qwen.ai',
    'chat.z.ai','kimi.com','you.com','character.ai','duck.ai',
    'notebooklm.google.com','aistudio.google.com','pi.ai','blackbox.ai',
    'lmarena.ai','chat.lmsys.org','t3.chat','chatglm.cn','chat.cohere.com'
  ]);
  const DEFAULTS = Object.freeze({enabled:true, strict:true, detectUnknown:true, customDomains:[]});
  // Open-book exam limits. No official standard exists; these are configurable starting points.
  const EXAM_DEFAULTS = Object.freeze({maxPrompts:10, maxChars:500, totalChars:3000, cooldownSeconds:60, maxPaste:200});
  const EXAM_RANGES = Object.freeze({maxPrompts:[1,100], maxChars:[50,4000], totalChars:[100,50000], cooldownSeconds:[0,600], maxPaste:[0,4000]});
  // Delay before the network lock, so the last allowed prompt can finish sending.
  const LOCK_GRACE_MS = 30000;
  function normalizeExam(value) {
    const out = {};
    for (const [name, [min, max]] of Object.entries(EXAM_RANGES)) {
      const n = Number((value || {})[name] ?? EXAM_DEFAULTS[name]);
      out[name] = Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : EXAM_DEFAULTS[name];
    }
    return out;
  }
  function normalizeExamState(value) {
    const v = value || {};
    return {used:Number(v.used)||0, charsUsed:Number(v.charsUsed)||0, lastSentAt:Number(v.lastSentAt)||0, startedAt:Number(v.startedAt)||0, log:Array.isArray(v.log)?v.log.slice(-200):[]};
  }
  function exhausted(exam, state) { return state.used >= exam.maxPrompts || state.charsUsed >= exam.totalChars; }
  /* Returns null when a prompt of this length may be sent, otherwise the reason. Takes a length only, never text. */
  function checkPrompt(exam, state, length, now) {
    if (state.used >= exam.maxPrompts) return `All ${exam.maxPrompts} prompts for this exam are used.`;
    if (length > exam.maxChars) return `Prompt is ${length} characters. The limit is ${exam.maxChars}.`;
    if (state.charsUsed + length > exam.totalChars) return `Only ${Math.max(0, exam.totalChars - state.charsUsed)} characters remain for this exam.`;
    const wait = Math.ceil((state.lastSentAt + exam.cooldownSeconds * 1000 - now) / 1000);
    if (state.lastSentAt && wait > 0) return `Wait ${wait} seconds before the next prompt.`;
    return null;
  }
  function normalizeDomain(raw) {
    const value = String(raw || '').trim().toLowerCase().replace(/^\*\./, '');
    if (!value) return null;
    try {
      const url = new URL(value.includes('://') ? value : `https://${value}`);
      if (!['https:','http:'].includes(url.protocol) || url.username || url.password) return null;
      const host = url.hostname.replace(/\.$/, '');
      if (host === 'localhost') return host;
      if (!/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(host)) return null;
      return host;
    } catch { return null; }
  }
  // Spellings a server treats as the same page must match: trailing dot, percent-encoding, letter case.
  const plainHost = host => String(host || '').toLowerCase().replace(/\.+$/, '');
  const plainPath = path => String(path).replace(/%([0-9a-f]{2})/gi, (m, hex) => String.fromCharCode(parseInt(hex, 16))).replace(/\/{2,}/g, '/').toLowerCase();
  // On a test platform, the words in an address say what the page is. Only whole words count.
  const LIST_PAGE = /^(practices?|tests|exams|quizzes|assessments|attempts)$/;
  const RESULT_PAGE = /^(results?|scorecard|report|submitted|completed|thank-?you|analysis)$/;
  const word = part => part.replace(/\.(php|html?|jsp|aspx)$/, '');
  function pageOf(href, platforms) {
    let url;
    try { url = new URL(href); } catch { return null; }
    const host = plainHost(url.hostname);
    if (!['https:','http:'].includes(url.protocol) || !matchesDomain(host, platforms || [])) return null;
    const parts = plainPath(url.pathname).split('/').filter(Boolean);
    return {host, parts, result:parts.some(p => RESULT_PAGE.test(word(p)))};
  }
  const listPage = (href, platforms) => LIST_PAGE.test(word(pageOf(href, platforms)?.parts.at(-1) || ''));
  const resultPage = (href, platforms) => !!pageOf(href, platforms)?.result;
  // One attempt at a test, e.g. /test/attempt/81: host and path up to the attempt's number.
  function attemptKey(href, platforms) {
    const page = pageOf(href, platforms), i = page ? page.parts.indexOf('attempt') : -1;
    return i >= 0 && !page.result && page.parts[i + 1] ? `${page.host}/${page.parts.slice(0, i + 2).join('/')}` : null;
  }
  /* What tells a test question apart from a list, details, course or result page: always more than
     one signal. It reads the page on the student's own computer; none of it is sent or stored. */
  const REVIEW = /^\s*(correct|right) answer\s*(:|$)|\b(your score|you scored|marks obtained)\b\s*[:\-]?\s*\d/im;
  // Also the label of an unanswered short-answer box, so it means a review only where nothing can be answered.
  const ANSWERED = /^\s*your answer\s*(:|$)/im;
  const FINISHED = /\b(test|exam|assessment|quiz) (has been|was) (successfully )?(submitted|completed)\b|\b(test|exam|assessment|quiz) (submitted|completed) successfully\b|\bsuccessfully (submitted|completed) (the|your) (test|exam|assessment|quiz)\b|\bthank you for (taking|attempting|completing)\b/i;
  const finishedText = text => FINISHED.test(text);
  // A line that asks something, numbered or not.
  const ASKS = /^\s*(?:(?:q(?:uestion)?\s*\.?\s*)?\d{1,3}\s*[.):]\s*)?(?:(?:which|what|why|how|who|when|where|select|choose|pick|explain|describe|discuss|define|state|calculate|evaluate|identify|compare|write|fill in|match|solve|prove|derive)\b.*\s.+|.*[?？]\s*(?:[([]?\s*\d+\s*marks?\s*[)\]]?)?\s*$)/i;
  const NUMBERED = /^\s*(?:q(?:uestion)?\s*\.?\s*)?\d{1,3}\s*[.):]/i;
  const TEST_WORDS = /\b(test|quiz|exam|examination|assessment|mcqs?|marks?|answer all)\b|परीक्षा|प्रश्न/i;
  // Forms and lists that have radio buttons, answer boxes or page numbers of their own.
  const NOT_A_TEST = /\b(complete your profile|edit (your )?profile|profile setup|registration form|survey|feedback form|date of birth|gender|problem list|all problems|send us a message|contact us|how can we help|ask (a |your )?doubt|raise (a )?(doubt|ticket|query)|support (ticket|request)|system (check|compatibility)|before (the|your) (test|exam|assessment)|(your|my) (tests|assessments|exams|quizzes)|i have read|declaration)\b/i;
  function isQuestion({text = '', buttons = [], choices, radios, field, essay, editor, listed}) {
    const has = words => buttons.some(b => words.test(b));
    const counter = /\b(question|q)\s*\.?\s*(no\.?|number|#)?\s*\d{1,3}\s*(of|\/|out of)\s*\d{1,3}\b/i.test(text)
      || /प्रश्न\s*(संख्या\s*)?\d{1,3}\s*(\/|of|में से)\s*\d{1,3}/.test(text);
    const next = has(/^\s*(next\b|अगला)/i), send = has(/^\s*(submit\b(?!\s*feedback)|सबमिट|जमा करें)/i);
    const answering = has(/^\s*(mark for review|save\s*(&|and)\s*next|clear (response|selection|answer)|(submit|end|finish) (the )?(test|exam|assessment|quiz))\b/i);
    const moving = answering || next || has(/^\s*(previous\b|prev\b|पिछला)/i);
    const parts = !editor ? 0 : [/problem statement/i, /\bconstraints\b/i, /\bsample (input|output)\b/i, /\b(input|output) format\b/i, /\bexample\s*\d/i].filter(r => r.test(text)).length;
    const run = !!editor && has(/^\s*(run|compile)\b/i);
    // A problem with an editor, Run and Submit is being worked on, whatever words it contains.
    if (run && send && (counter || parts || /^\s*description\s*$/im.test(text))) return true;
    if (REVIEW.test(text) || (ANSWERED.test(text) && !choices && !field && !editor)) return false;
    if (editor && (run || send) && (counter || parts >= 2 || (parts && send))) return true;
    if (counter && (choices || field || moving)) return true;
    if (choices && answering) return true;
    if (radios && moving && /^\s*(question|q)\s*\.?\s*(no\.?|number|#)?\s*\d{1,3}\b/im.test(text)) return true;
    // The signs below are weaker, so the words on the page have to read like a test as well.
    if (listed || NOT_A_TEST.test(text)) return false;
    const asked = text.split('\n').filter(line => line.length <= 500 && ASKS.test(line));
    const testing = TEST_WORDS.test(text);
    // A multiple choice question that is not numbered "Question N": options with both Next and Submit, or a bare "3 / 30".
    if (radios && (asked.length || testing) && ((next && send) || (moving && /^\s*\d{1,3}\s*\/\s*\d{1,3}\s*$/m.test(text)))) return true;
    // Every question on one page.
    if (choices && send && asked.length >= 2 && (testing || asked.filter(line => NUMBERED.test(line)).length >= 2)) return true;
    // One written question with an answer box.
    return !!essay && send && asked.length > 0 && testing;
  }
  function normalizeSettings(value = {}) {
    const hosts = list => (Array.isArray(list) ? list : []).map(normalizeDomain).filter(Boolean);
    return {
      mode: value.mode === 'exam' ? 'exam' : 'block',
      exam: normalizeExam(value.exam),
      enabled: value.enabled !== false,
      strict: value.strict !== false,
      detectUnknown: value.detectUnknown !== false,
      platforms: hosts(value.platforms),
      blockedDomains: hosts(value.blockedDomains),
      allowedDomains: hosts(value.allowedDomains),
      customDomains: [...new Set((Array.isArray(value.customDomains) ? value.customDomains : []).map(normalizeDomain).filter(Boolean))].filter(d => !DEFAULT_DOMAINS.includes(d)).slice(0, 200)
    };
  }
  function domains(s) { return [...DEFAULT_DOMAINS, ...s.customDomains]; }
  function matchesDomain(host, list) {
    const h = String(host || '').toLowerCase().replace(/\.$/, '');
    return list.some(d => h === d || h.endsWith('.' + d));
  }
  // The most specific entry wins, so an allowed chatbot under a blocked parent domain stays usable.
  function notAllowed(host, s) {
    const longest = list => Math.max(0, ...(list || []).filter(d => matchesDomain(host, [d])).map(d => d.length));
    return longest(s.blockedDomains) > longest(s.allowedDomains);
  }
  function makeRules(s, locked = false) {
    if (!s.enabled) return [];
    if (s.mode === 'exam') {
      // A prompt carried in the address (?q=...) would bypass the chat box, so it is blocked for the whole exam.
      const urlPrompt = {id:3, priority:1, action:{type:'block'}, condition:{requestDomains:domains(s), regexFilter:'[?&](q|%71|(p|%70)(r|%72)(o|%6f)(m|%6d)(p|%70)(t|%74))=', resourceTypes:['main_frame','sub_frame']}};
      // Other network blocking starts only once the allowance is spent.
      // Chatbots the examiner did not allow cannot be opened at all.
      const excluded = (s.allowedDomains || []).filter(a => (s.blockedDomains || []).some(b => a.endsWith('.' + b)));
      const others = s.blockedDomains?.length ? [{id:4, priority:1, action:{type:'block'}, condition:{requestDomains:s.blockedDomains, ...(excluded.length ? {excludedRequestDomains:excluded} : {}), resourceTypes:['main_frame','sub_frame']}}] : [];
      return [urlPrompt, ...others, ...(locked ? blockRules(s) : [])];
    }
    return s.strict ? blockRules(s) : [];
  }
  /* AI sites refuse to be framed. The refusal is lifted only for allowed chatbots, only in frames
     opened by the extension's panel (or by the chat itself), and only in one exam tab. */
  function frameRule(tabId, bots, extensionId) {
    return {id:tabId, priority:1,
      action:{type:'modifyHeaders', responseHeaders:['x-frame-options','content-security-policy'].map(header => ({header, operation:'remove'}))},
      condition:{tabIds:[tabId], requestDomains:bots, initiatorDomains:[extensionId, ...bots], resourceTypes:['sub_frame']}};
  }
  function blockRules(s) {
    const initiatorDomains = domains(s);
    return [
      {id:1, priority:1, action:{type:'block'}, condition:{initiatorDomains, requestMethods:['post','put','patch','delete'], resourceTypes:['xmlhttprequest','ping','other','main_frame','sub_frame']}},
      {id:2, priority:1, action:{type:'block'}, condition:{initiatorDomains, resourceTypes:['websocket','webtransport']}}
    ];
  }
  globalThis.PromptGuard = {isQuestion,finishedText,listPage,resultPage,attemptKey,EXAM_DEFAULTS,EXAM_RANGES,LOCK_GRACE_MS,normalizeExam,normalizeExamState,exhausted,checkPrompt,DEFAULT_DOMAINS,DEFAULTS,normalizeDomain,normalizeSettings,domains,matchesDomain,notAllowed,makeRules,frameRule};
})();
