# PromptGuard — AI Prompt Blocker

**Version 1.6.1 • Chrome Manifest V3 • Chrome 132+**

PromptGuard is a local-first Chrome extension prototype for preventing users from submitting prompts to web-based AI chatbots. By default it is enabled, has 26 predefined domain patterns, and enables both UI interception and network enforcement. It does not display, store, or transmit prompt text. Version 1.1.0 adds an [open-book exam mode](#open-book-exam-mode) that allows a limited amount of AI use.

## Install on Windows, macOS or Linux

1. Extract `PromptGuard_Chrome_Extension.zip`. You should see a `PromptGuard` folder containing `manifest.json`.
2. Launch Chrome and enter `chrome://extensions` in the address bar.
3. Enable **Developer mode** in the top-right corner.
4. Click **Load unpacked** and select the extracted `PromptGuard` folder itself.
5. Pin PromptGuard from the Extensions (puzzle piece) menu. Open its popup and verify that protection is active.
6. Refresh previously open chatbot tabs before testing.

This is an unpacked development extension, not a Chrome Web Store listing.

## How it works

### 1. Page-level send interception

An isolated content script runs early in HTTP(S) documents. It listens for keyboard, pointer, click and form submission events in the capture phase. On configured sites it recognizes typical chatbot editors and send controls. On other sites it looks for explicit AI-oriented editor metadata such as an "Ask AI" label or a prompt input. It prevents common send actions, shows a local warning and leaves the typed text intact. Shift+Enter for a newline and IME composition are allowed.

### 2. Network enforcement

A Manifest V3 service worker configures Chrome's `declarativeNetRequest` API. When enabled, rules deny selected HTTP write requests (POST, PUT, PATCH, DELETE) and new WebSocket/WebTransport connections initiated by configured domains, including subdomains. These rules do not inspect request bodies. Rules persist across Chrome sessions and are updated when you change the settings. The network layer does not classify the content of requests or automatically extend to unconfigured detected chat sites.

**Strict mode tradeoff:** necessary non-prompt POST requests can also fail. Login, chat history, uploads, live updates and some pages themselves may break. If you need read-only access to work better, disable Network enforcement and retain the weaker UI-only protection.

### 3. Control panel

- Protection toggle: turn the policy on/off.
- Network enforcement: control the stronger network layer.
- Detect other AI chats: enable best-effort detection of AI interfaces on non-configured websites.
- Additional domains: add a hostname or URL of a new chatbot. The normalized hostname and its subdomains are included. Only use chatbot-specific domains; avoid broad shared domains such as `google.com`.
- Blocked send attempts: local count of detected UI actions (rapid repeated events are de-duplicated; network-rule blocks are not counted).

## Open-book exam mode

AI chat is allowed during the exam, within limits the examiner sets.

| Limit | Default | Allowed range |
|---|---|---|
| Prompts per exam | 10 | 1–100 |
| Characters per prompt | 500 | 50–4000 |
| Characters in total | 3000 | 100–50000 |
| Seconds between prompts | 60 | 0–600 |
| Pasted characters per prompt | 200 | 0–4000 |

There is no official standard for these numbers. The defaults are a judgment call informed by a few studies of student AI use ([essay pilot](https://arxiv.org/pdf/2606.00250), [programming study](https://dl.gi.de/server/api/core/bitstreams/a3b34386-16f0-4e91-a126-53c5d7bcd692/content), [CS50 tutor limits](https://cs.harvard.edu/malan/publications/V1fp0567-liu.pdf)). Pilot them with a mock paper before a real exam.

**Running an exam**

1. Open the popup, set the limits, enter an examiner PIN of at least 6 characters and click **Start exam**. All open web tabs reload, so do this before students begin typing anywhere.
2. Settings are locked until the exam ends. Protection, network enforcement and AI-chat detection are forced on.
3. During the exam, file uploads and URL prompts (`?q=`, `?prompt=`) are blocked on listed AI sites.
4. When the prompts or total characters are used up, network blocking starts about 30 seconds later, so the last answer can arrive.
5. To finish, enter the PIN and click **End exam**. Earlier settings return and tabs reload again. The usage record (time and length of each prompt) is kept until the next exam starts.

Five wrong PIN attempts lock the PIN entry for 60 seconds. A lost PIN can only be cleared by reinstalling the extension.

**This is a deterrent, not secure enforcement.** A student can get round it by:

- disabling or removing the extension, or using DevTools;
- using another browser, a profile or Incognito window without the extension, a phone, or another device;
- changing the system clock (the wait between prompts);
- using an AI site that is not listed and not detected;
- clicking suggestion chips or other unlabelled elements that send without using the chat box (not counted);
- sending from two tabs in the same instant, which can exceed the limit by one;
- reusing a connection that was already open, or GET requests, after the network lock;
- typing with an input method (such as an IME) past the per-prompt cap and then using a send control the extension does not recognise (charged, but over length).

Notes prepared beforehand are not restricted. For an exam that matters, use managed devices with force-installed extension policy and a network allow-list, and keep an invigilator in the room.

## Central control: examiner dashboard

The examiner runs a small server on their own computer. It sets the exam time and limits, starts and stops the extension for every student, and locks or unlocks each student's screen. Student copies have no start, stop or settings controls.

The design follows Safe Exam Browser with SEB Server: one central configuration per exam, an exam address list, scheduled start and end, a heartbeat with a live student table, and remote stop.

### 1. Start the admin panel

Install Node.js 20 or newer, then double-click `start-admin.cmd`. On any Windows computer it:

- asks before turning on public access, if Tailscale is installed and signed in
- builds `dist/PromptGuard-student.zip` for that computer's address
- starts the exam server and opens the admin page

Each computer has its own admin password, join code, exam data and student zip.

To run only the server: `node server/server.js`. The first run prints an admin password once; keep it. Open `http://localhost:8787`. Lost it: `node server/server.js --reset-password`.

The window also shows a "Same network" address for devices on your Wi-Fi. If Windows asks about the firewall, allow private networks only.

To use another port or data folder, set `PORT` or `DATA_DIR`. To reset the password, close the server window first.

### 2. Let students on other networks reach it

Use a tunnel that gives your computer a fixed https address. [Tailscale Funnel](https://tailscale.com/docs/features/tailscale-funnel) is free, needs no domain, and students need no Tailscale account:

1. Install Tailscale on the examiner's computer and sign in.
2. Run `tailscale funnel --bg 8787`. It prints an address like `https://your-pc.your-tailnet.ts.net`.

The computer must stay on and awake during the exam. The sign-in page is then public, so keep the generated password. To keep the dashboard reachable only from your computer while students still connect, set `ADMIN_LOCAL_ONLY=1` before starting. A plain http address is for your own network only: it sends the password unencrypted.

### 3. Give students their copy

```
node server/pack.js https://your-pc.your-tailnet.ts.net
```

For students on your own Wi-Fi only, use the "Same network" address instead, for example `node server/pack.js http://192.168.1.20:8787`.

Share the folder `dist/student-extension`. Students load it unpacked (steps 2 to 4 of Install above, choosing that folder). Pack again if the address changes.

### 4. Run an exam

1. In the dashboard, enter the exam page address (for example `exam.school.edu/test`, or leave it empty if the site carries the [exam tag](#automatic-detection-exam-tag)), start time, duration, limits and allowed chatbots. Save.
2. Give students the join code. Each opens the exam page or the extension icon and enters name, roll number and code.
3. At the start time, or when you press **Start now**, the limits begin for each student as soon as their exam page is open. A drawer on the exam page shows time and prompts left, with a button (shown only while the exam is running) for each allowed chatbot. The chatbot opens inside the drawer, which widens to make room; **Back** returns to the status view and keeps the conversation. Students must sign in to their chatbots in Chrome **before the exam starts**; the panel uses that sign-in, and signing in inside the panel does not work. A chat in the panel cannot open new tabs or windows, so students stay on the exam page.
4. **Stop exam** lifts the limits and the screen locks. Changes reach students within about 30 seconds.
5. A roll number can be joined only once. If a student changes computer or reinstalls, press **Allow rejoin** beside their name, then they join again.
6. Every new test starts with fresh limits: prompts and characters used go back to zero and earlier locks or unlocks are forgotten. **+5 minutes** continues the same test. Warnings are kept until you press **Remove all students**.

### Automatic detection (exam tag)

If you control the exam website, you do not need to enter its page addresses. In the dashboard, under **Automatic detection**, enter the website (for example `exam.school.edu`), press **Get tag**, and paste the result into `<head>` on the exam page:

```html
<meta name="ai-exam" content="...">
```

When a student presses a button starting with "Start", "Begin" or "Resume" (or any element marked `data-exam-start`) on a tagged page, the extension sends the tag and the website's address to your server. If the server signed that tag for that website, the drawer opens and the website counts as an exam website until the exam ends, including its later pages.

- Nothing happens before that press. Pressing **Start now** in the dashboard does not reach a student who is on a tagged page until they press Start there, unless the address is also listed.
- A click made by the page's own script does not count.
- The tag is not secret, but it works only on the website it was made for. The same tag serves every later exam, as long as `server/data` is kept.
- A website you do not control cannot be tagged; enter its address instead. A short address such as `exam.school.edu/user/attempt` covers every page under it.

### Screen lock

While a student's screen is locked, Chrome stays on the exam tab in full screen: other tabs cannot be selected, new tabs and windows are closed, a closed exam tab is reopened, and other sites in that tab are sent back. Attempts to leave appear in **Warnings**.

- A screen locks when the student clicks a button starting with "Start", "Begin" or "Resume" on an exam page, or when you press **Lock** (one student) or **Lock all screens**. **Lock** needs the student to have an exam page open and the test running.
- **Lock** and **Lock all screens** also cover the exam page and the AI panel with a lock message that blocks mouse and keyboard. A lock from the Start button does not. The exam timer on the page keeps running.
- **Unlock** or **Unlock all screens** frees the student; the limits stay. The screen stays unlocked until you lock it again or the next test starts. The "all" buttons apply to students who have joined by then.
- Otherwise the lock ends only at the exam end time or **Stop exam**, even after the student has submitted.
- An extension cannot block Alt+Tab or the Windows key. Chrome is pulled forward again where Windows allows it. Other browsers, private windows, other profiles and phones are not controlled. For a full lockdown use a kiosk browser such as [Safe Exam Browser](https://safeexambrowser.org/about_overview_en.html).

Chatbots you did not allow are blocked. One that was already open before the exam is covered and takes no input.

To try it without an exam site, use `your-server-address/demo-exam` as the exam page.

### What it can and cannot enforce

- Once a student's exam page has been seen, closing it or losing the connection does not lift the limits before the scheduled end. A Stop or an added time reaches only connected students.
- AI sites refuse to be embedded in another page. To show them in the drawer, PromptGuard removes their `X-Frame-Options` and `Content-Security-Policy` response headers, only for allowed chatbots, only for frames in an exam tab where the student opened one. This also removes the other protections in that security policy for those frames. Check that each provider's terms allow embedding.
- A provider can still refuse in other ways. In the drawer, ChatGPT and Gemini loaded signed out; Claude showed a human-verification check. Sign-in providers such as Google refuse to be embedded, so signing in inside the drawer is not supported.
- Because the drawer sits inside the exam site, Chrome holds back the chatbot's sign-in cookies. PromptGuard copies the allowed chatbot's own cookies into a partition that only that exam site can use, leaves the originals unchanged, and removes the copies when the exam ends. While they exist, the chatbot's usual protection against cross-site requests does not apply to pages of the exam site, so use this only with an exam site you trust.
- A student can still remove or disable an extension, use another browser, a private window or a second device. The dashboard shows who is offline or not on the exam page, but cannot prevent it.
- Usage figures come from each student's browser. A student who edits their copy can report zero use while using AI freely, so a low count is not proof of compliance.
- To stop students disabling it, install it with the Chrome policy [ExtensionInstallForcelist](https://chromeenterprise.google/policies/#ExtensionInstallForcelist) on devices you manage (this needs a Web Store or self-hosted package and, on Windows, an enrolled or domain-joined computer). Policy can also set `serverUrl`, which overrides the packed address. This cannot be forced onto a student's personal computer.
- The server stores names, roll numbers, prompt times and lengths, and warnings in `server/data`. It never receives prompt text. Tell students this, and use **Remove all students** once you no longer need the records.

## Predefined coverage

ChatGPT, Claude, Gemini, Copilot, Perplexity, Poe, Grok, DeepSeek, Le Chat, Meta AI, Qwen, Z.ai, Kimi, You.com, Character.AI, Duck.ai, NotebookLM, Google AI Studio, Pi, Blackbox, LMArena, LMSYS Chat, T3 Chat, ChatGLM, and Cohere Chat. The 26 domain patterns are defined in `common.js`. These are configured targets, not a claim that each live provider has been individually browser-tested.

## Verify on your own computer

1. With protection enabled, open a configured chatbot and attempt to send a harmless prompt by pressing Enter and by using the send button. Expect the common actions to be intercepted with a notice. Do not test with confidential information.
2. Try Shift+Enter in a multiline editor. It should produce a newline rather than submit.
3. Visit a normal non-AI web form and confirm ordinary form submission works.
4. Add another chatbot domain from the popup. Refresh that tab and repeat the send test.
5. Pause the extension briefly only if you want to verify that submission is restored. Reenable it afterwards.
6. In stricter mode, open DevTools Network and verify blocked write requests show an extension/client blocking error. Some sites may not fully load because of network rules.

## Automated tests

- `node tests/unit.cjs` — no third-party dependencies; tests settings, domain coverage, rule generation and content-script handlers using a mock DOM/Chrome API.
- `node tests/exam.cjs` — alpha test of exam mode against local fake chat pages (not live AI services). Takes about a minute.
- `node tests/server.cjs` — exam server: sign-in, lockout, joining, usage records, start and stop. Node.js only.
- `node tests/central.cjs` — the admin panel and a packed student copy together in the browser.
- `node tests/tag.cjs` — an exam website found by its tag, with no exam address saved.
- `node tests/attacks.cjs` — ways a student might try to get around the limits. Takes about two minutes.
- `node tests/integration.cjs` — browser test of blocking mode: extension loading, UI interception, ordinary forms, policy changes and network blocking against a local server.

The browser tests need Node.js, `npm install playwright` in this folder, and an installed Google Chrome. They load the extension into a temporary profile. Set `CHROME_CHANNEL` to use a different Chrome channel.

Build validation for 1.6.0: 16 unit tests, 25 server checks, 28 exam checks, 28 central-control checks, 6 attack checks and the integration suite passed with Chrome 159 on Windows 11. The sign-in copy was tested against a local fake chatbot. Signed-in use of the real ChatGPT, Claude and Gemini in the drawer has not been verified. The screen lock was tested in headless Chrome; full screen and window focus have not been verified on a visible Windows desktop. Access from a real student device on another network was not tested.

## Limitations and deployment

This is a prototype, **not a guarantee that all AI prompts can be prevented**. Chrome extensions cannot universally identify AI chatbots, arbitrary API endpoints, prompts encoded in GET or novel protocols, requests from unrecognized frames/origins, already-open sockets, AI in other apps, private browsing where the extension is not enabled, or other browsers. Page interfaces change; heuristics can miss AI chat composers or incorrectly identify a normal input. Some sites send drafts while users type; UI interception alone does not prevent that. Network enforcement is broad and only covers the declared rules.

An end user can switch off or remove this unpacked extension. For a company/school deployment, an administrator should use managed Chrome installation and policy, restrict other browsers/AI applications, and use a centrally managed secure web gateway or network policy if the threat model requires enforceable blocking. The exam server controls schedule and limits; it is not endpoint monitoring or tamper resistance.

## Privacy

The extension requests access to HTTP(S) pages to detect chat controls. In blocking mode it examines control metadata and send-button labels, not the value of the prompt. In exam mode it also measures the length of typed and pasted text and keeps the time and length of each counted prompt; the text itself is never stored or sent. Settings, custom domain names, a numeric blocked-action count, the exam usage record and a salted hash of the examiner PIN remain in Chrome's local extension storage. Standalone use involves no server, account or telemetry. A student copy sends its examiner's server the name, roll number, join code, prompt counts, times and lengths, whether the exam page has been seen, whether the screen is locked and how often the student tried to leave; never prompt text or browsing history. When Start is pressed on a page with an exam tag, it also sends the tag and that website's address (not the page's path).

## Files

- `manifest.json`: Manifest V3 registration and permissions
- `common.js`: policy defaults, domain matching and network rule construction
- `background.js`: policy synchronization, attempt counter, exam start/end and usage record
- `exam-guard.js`: blocks script-opened file pickers on AI sites during an exam
- `content.js`: submission event interception and blocked notification
- `popup.html`, `popup.css`, `popup.js`: extension controls (standalone use)
- `remote.js`, `config.js`, `managed-schema.json`: student copies following the exam server
- `lock.js`: holds a student's browser on the exam tab
- `panel.html`, `panel.css`, `panel.js`: the student view and exam drawer
- `server/`: exam server, admin dashboard and `pack.js`
- `icons/`: extension icons
- `tests/`: policy and browser integration tests
