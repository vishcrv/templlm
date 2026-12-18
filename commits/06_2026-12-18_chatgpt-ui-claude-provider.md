<style>
/* Apostrophe/pandoc preview fix.
   1. pandoc ships `.sourceCode { background-color: transparent }`, whose class
      specificity beats the app's `pre { background }` and erases the code box.
   2. pandoc's skylighting palette is hardcoded light-theme (dark greens/blues),
      unreadable on a dark page. Both are repainted below for the dark theme. */
div.sourceCode {
  background: #3a3a3a;
  border: 1px solid #4a4a4a;
  border-radius: 6px;
}
pre.sourceCode, pre.sourceCode code { color: #e6e6e6; }
pre.text, pre.text code { color: #e6e6e6; }

/* skylighting tokens, dark palette */
code span.kw, code span.cf           { color: #ff7b72; font-weight: 600; } /* keyword, control flow */
code span.op, code span.sc           { color: #ff7b72; font-weight: normal; } /* operator */
code span.st, code span.ch,
code span.vs, code span.ss           { color: #a5d6ff; } /* strings */
code span.dv, code span.bn,
code span.fl, code span.cn           { color: #79c0ff; } /* numbers, constants */
code span.fu, code span.bu           { color: #d2a8ff; } /* functions, builtins */
code span.dt, code span.va,
code span.at, code span.pp           { color: #ffa657; } /* types, vars, attrs */
code span.co, code span.do,
code span.an, code span.cv           { color: #9aa4ae; font-style: italic; } /* comments */
code span.al, code span.er,
code span.wa                         { color: #ff7b72; font-weight: 600; } /* alerts */
code span.im, code span.in,
code span.ot, code span.ex           { color: #e6e6e6; }
</style>

# Update: New ChatGPT UI, Claude Provider, Security & Cleanup

**Date:** December 18, 2026

## 1. ChatGPT UI changed
**Why:** ChatGPT shipped a new interface. `#prompt-textarea`, `data-message-author-role` and nearly every `data-testid` were gone, so templlm could no longer find the input box or the answer.
**How:**
- Mapped the new page live in Chrome: the composer is a ProseMirror box (`aria-label="Ask ChatGPT"`), the buttons are `aria-label="Send"` / `"Stop"`, the answer is `[data-markdown-text-style='assistant-message']`, and a turn is finished when its wrapper gets `data-final-response`.
- Old selectors stay as fallbacks after the new ones.

## 2. Answers come back as clean markdown
**Why:** Reading the answer with `innerText` broke on the new UI. List numbers are CSS markers (not text), code blocks carry "Python / Run / Copy" labels, and the page re-renders while it streams. The stream came out as `Mercuryenus` with a duplicated `lo")`.
**How:**
- `TO_MARKDOWN_JS` in `app/browser.py` copies the answer element, drops buttons and labels, puts the `1.` / `-` markers back on list items, adds `#` to headings and backticks to inline code, fences code blocks with their language, and reads the text.
- ChatGPT code is read line by line from CodeMirror's `.cm-line` elements, because `innerText` adds extra blank lines there.
- The stream only sends a block once a blank line follows it (or the answer is done), so text that is still re-rendering is never sent. If the final answer still disagrees with what was sent, the full answer is sent again with a `[re-rendered answer]` marker instead of being lost.

## 3. Claude provider
**Why:** Use claude.ai the same way as ChatGPT.
**How:**
- `PROVIDERS` table in `app/browser.py`: one entry per site with its URLs and selectors. `ChatGPTBrowser` became `ChatBrowser(provider=...)`.
- `PROVIDER=chatgpt|claude` in `.env` (`app/config.py`); one site per server.
- `templlm init` asks which site, writes `PROVIDER`, and stops a running server so it picks up the change.
- Claude selectors: `[data-testid='chat-input']`, `chat-input-send`, `chat-input-stop`, `[data-testid='assistant-message'] .standard-markdown`, streaming = `[data-is-streaming='true']`.

## 4. Mode A no longer takes over your tabs
**Why:** Mode A used whichever tab was open first. That could navigate one of your tabs away, or pick an old logged-out tab and fail with "not logged in".
**How:** Mode A opens its own tab, loads the site fresh, and closes that tab on shutdown.

## 5. Security
- Server listens on `127.0.0.1` by default, not `0.0.0.0` (it is an unauthenticated proxy to your logged-in account).
- Removed `CORSMiddleware(allow_origins=["*"])`, which let any website you visit use your session.
- Removed the unauthenticated `/screenshot` and `/session/invalidate` endpoints.
- `templlm stop` only kills this project's `run.py` (absolute path) and the Chrome on `--remote-debugging-port=9222`. It used to kill every process matching `run.py` (and on Windows anything containing `9222`). The match text goes through an environment variable, never pasted into a shell command.
- A missing Chrome binary no longer crashes the CLI (spawn `error` event is handled).

## 6. Cleanup
- One copy each of: Chrome detection/launch, server start (`scripts/deps.js`), port check, prompts and colours (`scripts/ui.js`).
- `postinstall` reuses `ensureDeps` and can never fail `npm install -g`.
- `requirements.txt` cut to its 4 direct dependencies (dropped a pasted `pip freeze` and the unused `asyncio-throttle`).
- Removed `test_client.py`, `SLOW_MO`, `safe_click`/`safe_fill`, the circular-import workaround in routes, and a manual `\n` escaping step on both server and client that corrupted literal `\n` in answers.
- Removed ~45 lines of per-distro install hint tables from the wizard.

## Tested
Live, through a logged-in CDP Chrome, for both ChatGPT and Claude: `/ask/stream` (deltas join exactly to the final answer, with headings, lists, inline code and two code blocks), `/ask`, `templlm "prompt"` with auto-start, and `templlm stop`.

easy to understand:
1. chatgpt changed its website, so templlm couldn't find the chat box anymore. found the new buttons and boxes and pointed templlm at them.
2. answers were coming out scrambled because the page keeps redrawing itself while typing. now templlm turns the answer into clean markdown and only sends a paragraph once it's finished.
3. added claude! pick it in `templlm init` or set `PROVIDER=claude`.
4. the server is now only reachable from your own computer, websites can't secretly use it, and `templlm stop` no longer kills your other python programs.
5. deleted a lot of copy-pasted and unused code (about 500 lines).
