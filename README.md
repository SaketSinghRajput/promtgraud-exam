# PromptGuard — AI Prompt Blocker

**Version 1.8.0 • Chrome Manifest V3 • Chrome 132+**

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

The examiner runs a small server on their own computer. It holds the setup (test platform websites, college email domains, allowed chatbots and limits), the student accounts and the usage counts, and can lock, unlock or release a student's screen. There is no start time, duration, countdown, start or stop: once saved, the setup applies whenever a student is inside a test. Student copies have no start, stop or settings controls.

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

### 4. Set up the tests

1. In the dashboard, enter the test platform websites (for example `student.seedingminds.in`), your college email domains, the limits and the allowed chatbots. Save.
2. Give students the class join code shown at the top. Each [registers](#student-accounts) once, then stays signed in. **New code** replaces the code; students already registered stay registered. When the class has registered, press **Close registration** so nobody else can; **Open registration** allows it again.
3. That is all. Students open their test as usual. When a test question is on screen, the limits, the screen lock and a side panel begin. The panel shows prompts and characters left and a button for each allowed chatbot. The chatbot opens inside the panel, which widens to make room; **Back** returns to the status view and keeps the conversation. Students must sign in to their chatbots in Chrome **before the test**; the panel uses that sign-in, and signing in inside the panel does not work.
4. If a student forgets their password, or someone else registered their roll number or email, press **Reset login** beside their name, then they register again. **Remove** deletes one student with their account and record (refused while they are signed in and inside a test). **Remove students with no activity** deletes everyone who has never used a prompt or been inside a test. A student who changes computer or reinstalls only signs in.
5. Limits are per test attempt and counted on the server: a new attempt starts fresh; reloading, reinstalling or signing in on another computer within the same attempt does not. The attempt is read from the page address. Where the address has no attempt number, the count belongs to that page and is kept until the platform shows that the whole test was submitted (**Submit Test**, **Finish** or **End Test**, followed by a result page or a "test submitted" message). On a platform whose last button only says **Submit**, a retake on the same page keeps the old count. The server remembers the last 200 attempts per student and warns you if it has to drop older ones.

### Student accounts

Installing a student copy opens a welcome board with **Student** and **Examiner**. **Examiner** is only a link to the server's admin panel; the admin password is typed there, never into the extension. With `ADMIN_LOCAL_ONLY=1` the link works only on the examiner's computer. The panel on a test page shows the student side only.

- **Register** takes name, college, email, registration/roll number, password and the class join code, after the student ticks the consent box. The email must be at one of your college domains (subdomains count). Only the domain is checked: **no email is sent**, so it does not prove the address belongs to the student. Email and roll number must each be unique. A roll number may hold only letters, digits and `- / _ .`; spaces are removed, and invisible or full-width characters are normalised so that look-alikes count as the same number.
- **Sign in** takes email and password. Signing in on another computer signs out the old one, keeps the usage and adds a warning.
- **Sign out** is refused only while that student is inside a test. **Remove all students** is refused only while a signed-in student is inside a test.
- A student copy that is not signed in gets no chatbots, and has all listed AI sites blocked during a test.
- Passwords are 8 to 128 characters, spaces and pasting allowed, with no composition rules. A short list of very common passwords, the email and the roll number are refused. The minimum of 8 is below the 15 that [NIST SP 800-63B](https://pages.nist.gov/800-63-4/sp800-63b.html) asks of a password used on its own.
- Five wrong passwords for one email from one address hold that pair back for 30 seconds. The browser the account last signed in on is counted separately, so a classmate on the same network cannot keep its owner out. After 100 misses on an account from anywhere, each address gets one try per 30 seconds until a sign-in succeeds. Wrong join codes are limited to 100 a minute per address; the correct code is still accepted. One address can register 120 times a minute, and its password checks wait in their own queue, so it cannot fill up sign-in for others.
- There is no self-service password reset. Anyone with the join code and a made-up address at your domain can register a roll number before its owner does, or register under a made-up one and get a fresh allowance. Compare the student table with your class list, **Remove** the extra rows, and close registration once everyone is in.
- These accounts belong to this exam server only. They are not your college's sign-in (SSO/LTI is not supported), so tell students to use a password they use nowhere else: any web page can draw a fake panel that asks for one.

### When a test begins and ends

Nothing is visible on any page until a test question is on screen. On the platform websites you listed (subdomains included; AI sites, domains that contain one and shared suffixes such as `co.in` are refused), the extension reads the page and looks for more than one sign of a question, for example:

- a "Question 1 of 3" counter together with answer options, an answer box or Next/Previous buttons
- answer options together with buttons such as **Save & Next** or **Mark for review**
- a code editor with **Run** or **Submit** beside a problem statement, constraints or sample input
- every question on one page: answer options, two or more lines that ask something, and **Submit**
- one written question: a text box and **Submit**, on a page that mentions a test, quiz, exam, assessment or marks

A Start button or an address alone shows nothing. List, details, dashboard, course, result and solution pages are meant not to count. Questions that arrive late, or change without loading a new page, are noticed. The page is read on the student's computer only: page text is never sent to the server or stored, and the screen is not captured. Old exam tags, exam page addresses and `data-exam-start` no longer do anything.

The test ends when the platform itself moves the test page to its result page (without attempt numbers, only after Submit, Finish or End was pressed), when it says the test was submitted after the student pressed Submit (or Finish or End), or when the student presses one of these and the page then leaves the attempt. Where addresses have no attempt number, a plain **Submit** (which may be for one question) needs a result or list page. A question disappearing between questions does not end it, and neither does typing another address, following a link to a report, closing the tab, restarting Chrome or typing "test submitted" into an answer box or code editor.

- After a result page or "submitted" message, pressing Back does not lock the student again for 2 minutes. After that, a platform that shows a submitted attempt's questions again starts the lock again; **Release** frees the student. A test that ended because the student left the page after pressing Submit begins again if they go back to its questions, with the same count.
- Weak points: on a numbered platform, pressing Submit, cancelling the platform's "are you sure" box and then opening another page ends the test until the student returns. Without attempt numbers, doing the same with **Submit Test** and then following a link to a result page within 5 minutes ends it with a fresh count. A test that the platform submits by itself, without a button press, needs a result page on a numbered platform and **Release** on an unnumbered one.
- **Release** (beside a student in the dashboard) ends the test for a stuck student, including on a device that has since been signed out. That attempt is left alone while a tab still shows it; opening it again later locks the screen again, with the same count. On platforms whose addresses do not number attempts, only the released tab is left alone.
- **These are guesses about page layouts.** Try your platform with a mock test first. They were tested on stand-in pages, including ones at `student.seedingminds.in`, not on the real signed-in platform, whose test pages are unknown. A platform page that looks different may not be detected, or an ordinary page may be taken for a question. Questions drawn inside a frame from another website or inside shadow DOM are not seen. A test that runs in Safe Exam Browser does not run this extension.
- Pages of the platform itself are not controlled: an AI tutor or code helper built into it, or one it shows in a frame from a site that is not on your chatbot list, is neither blocked, limited nor counted. Turn such features off on the platform.

To try it without an exam site, add the host of your server address (for example `localhost`) as a platform website and open `your-server-address/demo/test`.

### Screen lock

While a student is inside a test, Chrome stays on the test tab in full screen: other tabs cannot be selected, new tabs and windows are closed, a closed test tab is reopened, and other sites in that tab are sent back. Attempts to leave appear in **Warnings**. Allowed chatbots are used inside the panel.

- **Lock** (one student) and **Lock all screens** also cover the test page and the AI panel with a lock message that blocks mouse and keyboard. The platform's own timer keeps running.
- **Unlock** or **Unlock all screens** frees the student from the lock and the message; the limits stay until the test ends. The "all" buttons apply to students who are inside a test at that moment.
- An extension cannot block Alt+Tab or the Windows key. Chrome is pulled forward again where Windows allows it. Other browsers, private windows, other profiles and phones are not controlled. For a full lockdown use a kiosk browser such as [Safe Exam Browser](https://safeexambrowser.org/about_overview_en.html).

Chatbots you did not allow are blocked while a student is inside a test. One that was already open is covered and takes no input. Allowed chatbots work only in the panel: in their own tab or window they are covered too, also after **Unlock**. Outside a test nothing is blocked or counted.

### What it can and cannot enforce

- Once a test has begun, closing the tab or losing the connection does not lift the limits. A change of setup or a Release reaches only connected students.
- AI sites refuse to be embedded in another page. To show them in the panel, PromptGuard removes their `X-Frame-Options` and `Content-Security-Policy` response headers, only for allowed chatbots, only for frames in a test tab where the student opened one. This also removes the other protections in that security policy for those frames. Check that each provider's terms allow embedding.
- A provider can still refuse in other ways. In the panel, ChatGPT and Gemini loaded signed out; Claude showed a human-verification check. Sign-in providers such as Google refuse to be embedded, so signing in inside the panel is not supported.
- Because the panel sits inside the test website, Chrome holds back the chatbot's sign-in cookies. PromptGuard copies the allowed chatbot's own cookies into a partition that only that website can use, leaves the originals unchanged, and removes the copies when the test ends. While they exist, the chatbot's usual protection against cross-site requests does not apply to pages of that website, so list only websites you trust.
- A student can still remove or disable an extension, use another browser, a private window or a second device. The dashboard shows who is offline, but cannot prevent it.
- Usage figures and the start and end of a test come from each student's browser. The server accepts only small downward corrections and works out the attempt from the address itself, but a student who edits their copy can still report no use or claim that the test ended while using AI freely, so a low count is not proof of compliance.
- To stop students disabling it, install it with the Chrome policy [ExtensionInstallForcelist](https://chromeenterprise.google/policies/#ExtensionInstallForcelist) on devices you manage (this needs a Web Store or self-hosted package and, on Windows, an enrolled or domain-joined computer). Policy can also set `serverUrl`, which overrides the packed address. This cannot be forced onto a student's personal computer.
- The server stores [personal data](#privacy) in `server/data`. It never receives prompt text or page text. Tell students this, and use **Remove all students** once you no longer need the records.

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
- `node tests/server.cjs` — exam server: registration, sign-in, rate limits, per-attempt usage, forged counts, lock, release and removing students. Node.js only.
- `node tests/central.cjs` — the admin panel and a packed student copy together in the browser.
- `node tests/tag.cjs` — exam tags, Start buttons and test-like addresses of earlier versions no longer begin anything.
- `node tests/platform.cjs` — welcome board, accounts and question detection (multiple choice and coding tests), on a stand-in for `student.seedingminds.in` (nothing is sent to the real site).
- `node tests/attacks.cjs` — ways a student might try to get around the limits. Takes about two minutes.
- `node tests/integration.cjs` — browser test of blocking mode: extension loading, UI interception, ordinary forms, policy changes and network blocking against a local server.

The browser tests need Node.js, `npm install playwright` in this folder, and an installed Google Chrome. They load the extension into a temporary profile. Set `CHROME_CHANNEL` to use a different Chrome channel.

Build validation for 1.8.0: 23 unit tests, 53 server checks, 28 exam checks, 29 central-control checks, 5 tag checks, 27 platform checks, 8 attack checks, 27 acceptance checks (uat.cjs) and the integration suite passed with Chrome 159 on Windows 11. The sign-in copy was tested against a local fake chatbot. Signed-in use of the real ChatGPT, Claude and Gemini in the drawer has not been verified. The screen lock was tested in headless Chrome; full screen and window focus have not been verified on a visible Windows desktop. Access from a real student device on another network was not tested. The signed-in pages of `student.seedingminds.in` were not tested, so question detection and the end-of-test rules are unverified there.

## Limitations and deployment

This is a prototype, **not a guarantee that all AI prompts can be prevented**. Chrome extensions cannot universally identify AI chatbots, arbitrary API endpoints, prompts encoded in GET or novel protocols, requests from unrecognized frames/origins, already-open sockets, AI in other apps, private browsing where the extension is not enabled, or other browsers. Page interfaces change; heuristics can miss AI chat composers or incorrectly identify a normal input. Some sites send drafts while users type; UI interception alone does not prevent that. Network enforcement is broad and only covers the declared rules.

An end user can switch off or remove this unpacked extension. For a company/school deployment, an administrator should use managed Chrome installation and policy, restrict other browsers/AI applications, and use a centrally managed secure web gateway or network policy if the threat model requires enforceable blocking. The exam server controls limits; it is not endpoint monitoring or tamper resistance.

## Upgrading from 1.7

1. Close the server window and start it again; a running server keeps the old code but shows the new dashboard, which will not work with it.
2. Open the dashboard, which shows **Not set up** until you save your platform websites and college email domains. Nothing is enforced before that. Old exam times, page addresses and tags are ignored.
3. Build the student copy again and have every student reload it. Older copies can no longer join.
4. Sign-ins from 1.7 are dropped. Students register with their old roll number and keep their usage record.

## Privacy

The extension requests access to HTTP(S) pages to detect chat controls. In blocking mode it examines control metadata and send-button labels, not the value of the prompt. In exam mode it also measures the length of typed and pasted text and keeps the time and length of each counted prompt; the text itself is never stored or sent. Settings, custom domain names, a numeric blocked-action count, the usage record and a salted hash of the examiner PIN remain in Chrome's local extension storage. Standalone use involves no server, account or telemetry. A student copy sends its examiner's server the registration details and sign-in password, the join code, prompt counts, times and lengths, the address of the test page while inside a test, whether the screen is locked and how often the student tried to leave; never prompt text, page text or browsing history. The password is not kept in the browser.

**Personal data on the exam server** (`server/data/state.json`, on the examiner's computer):

| Data | Erased by |
|---|---|
| Name, college, email, roll number, salted scrypt hash of the password, time of registration, hash of a random identifier of the browser last signed in | **Reset login** or **Remove** (that student), or **Remove all students** |
| Name, roll number, prompt times and lengths, addresses of the current and recent test attempts, warnings, last contact | **Remove** (that student) or **Remove all students** |

- The file is not encrypted apart from the password hashes. Protect that computer and any copy of the folder, and tell students and the authorities if it is exposed.
- Use HTTPS (for example Tailscale Funnel). Over plain http on a network, passwords and sign-in tokens can be read; the sign-in form warns about this.
- The college or examiner is responsible for this data. Under India's Digital Personal Data Protection Act 2023, give students a notice with a contact for access, correction and erasure, erase the data when its purpose ends, and report breaches. Processing data of anyone under 18 needs verifiable parental consent, subject to exemptions for educational institutions that have not been checked for this product; the tick box is not enough. This is not legal advice.

## Files

- `manifest.json`: Manifest V3 registration and permissions
- `common.js`: policy defaults, domain matching and network rule construction
- `background.js`: policy synchronization, attempt counter, standalone exam start/end and usage record
- `exam-guard.js`: blocks script-opened file pickers on AI sites during an exam
- `content.js`: submission event interception, blocked notification and question detection
- `popup.html`, `popup.css`, `popup.js`: extension controls (standalone use)
- `remote.js`, `config.js`, `managed-schema.json`: student copies following the exam server
- `lock.js`: holds a student's browser on the test tab
- `panel.html`, `panel.css`, `panel.js`: welcome board, student view and side panel
- `server/`: exam server, admin dashboard and `pack.js`
- `icons/`: extension icons
- `tests/`: policy and browser integration tests
