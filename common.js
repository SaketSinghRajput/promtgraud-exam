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
  // An exam page is written as host plus an optional path prefix, e.g. exam.school.edu/test
  function normalizeExamUrl(raw) {
    const value = String(raw || '').trim();
    if (!value) return null;
    try {
      const url = new URL(value.includes('://') ? value : `https://${value}`);
      if (!['https:','http:'].includes(url.protocol) || url.username || url.password) return null;
      const host = url.hostname.replace(/\.$/, '');
      if (!normalizeDomain(host) && !/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return null;
      return host + url.pathname.replace(/\/+$/, '');
    } catch { return null; }
  }
  // Spellings a server treats as the same page must match: trailing dot, percent-encoding, letter case.
  const plainHost = host => String(host || '').toLowerCase().replace(/\.+$/, '');
  const plainPath = path => String(path).replace(/%([0-9a-f]{2})/gi, (m, hex) => String.fromCharCode(parseInt(hex, 16))).replace(/\/{2,}/g, '/').toLowerCase();
  function matchesExamUrl(href, list) {
    let url;
    try { url = new URL(href); } catch { return false; }
    if (!['https:','http:'].includes(url.protocol)) return false;
    return (list || []).some(entry => {
      const slash = entry.indexOf('/'), host = slash < 0 ? entry : entry.slice(0, slash), prefix = slash < 0 ? '' : entry.slice(slash);
      const path = plainPath(url.pathname), want = plainPath(prefix);
      return plainHost(url.hostname) === plainHost(host) && (!want || path === want || path.startsWith(want + '/'));
    });
  }
  function normalizeSettings(value = {}) {
    const hosts = list => (Array.isArray(list) ? list : []).map(normalizeDomain).filter(Boolean);
    return {
      mode: value.mode === 'exam' ? 'exam' : 'block',
      exam: normalizeExam(value.exam),
      enabled: value.enabled !== false,
      strict: value.strict !== false,
      detectUnknown: value.detectUnknown !== false,
      examUrls: (Array.isArray(value.examUrls) ? value.examUrls : []).map(normalizeExamUrl).filter(Boolean),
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
  globalThis.PromptGuard = {normalizeExamUrl,matchesExamUrl,EXAM_DEFAULTS,EXAM_RANGES,LOCK_GRACE_MS,normalizeExam,normalizeExamState,exhausted,checkPrompt,DEFAULT_DOMAINS,DEFAULTS,normalizeDomain,normalizeSettings,domains,matchesDomain,notAllowed,makeRules,frameRule};
})();
