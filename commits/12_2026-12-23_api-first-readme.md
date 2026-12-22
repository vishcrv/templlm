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


# Update: API-First README, Screenshots, Quiet Chrome

**Date:** December 23, 2026

## 1. README leads with the API
**Why:** templlm's main job is exposing the logged-in ChatGPT and Claude tabs as endpoints you can send requests to. The old README read like a terminal wrapper with an API on the side.
**How:**
- Title, intro, logos and examples now start from `POST /chatgpt/ask` and `POST /claude/ask`; the terminal chat moved to its own section further down.
- Documented what was missing: `system` and `raw`, the new-chat-by-default behaviour, the `/{site}/chats` endpoints and `/api`.
- Fixed false claims: `new_chat` was listed as defaulting to `false`, and requests without a `session` were said to continue whatever chat the tab was on. Both stopped being true when requests started opening a new chat by default.
- Short curl examples use `--json`; plain `-d` without a JSON content type gets a 422.
- Rewritten in plainer language (no emoji table, no filler).

## 2. Screenshots
- `assets/api.png`, `assets/chat.png`, `assets/commands.png`: terminal frames rendered as a fixed-width cell grid in JetBrains Mono and photographed at 2x by headless Chromium. The chat ones come from the real TUI, fed a sample answer through a stubbed API. Regenerate with `node assets/screenshots.js`.

## 3. Terminal chat
- Click the site name in the header to switch Claude and ChatGPT; the mouse wheel scrolls. Text selection now needs Shift+drag.
- Long chat titles are cut to fit, so the status on the right of the header stays visible.

## 4. Chrome stays out of the way
- templlm minimizes its Chrome over CDP after starting it (Chrome ignores `--start-minimized` when the profile restores its window), opens its tabs in the background, and starts Chrome with flags that stop background tabs from being throttled.
- `templlm stop` matches the server path case-insensitively on Windows. A server started from `...\templlm\` had kept running old code because the stop only matched `...\tempLLM\`.
