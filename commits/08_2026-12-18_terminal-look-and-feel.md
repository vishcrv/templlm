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

# Update: Terminal Look & Feel

**Date:** December 18, 2026

## 1. Theme
**Why:** Make templlm feel good to use in the terminal, following the "prettier shell" layers (font → theme → tools), applied inside templlm instead of the user's shell.
**How:** `scripts/ui.js` holds one Catppuccin Mocha palette. Truecolor is used when the terminal says it supports it (Windows Terminal, VS Code, iTerm, WezTerm, kitty, …), basic ANSI otherwise. `NO_COLOR` / `FORCE_COLOR` are honoured, and there are no colours when piped. Every existing screen picked it up through the shared `c` map. Sites have colours: ChatGPT green, Claude peach. Icons are plain symbols by default; `TEMPLLM_ICONS=nerd` switches to Nerd Font glyphs.

## 2. Rendered answers
**Why:** Answers printed as raw markdown (`**`, backticks, fences).
**How:** `scripts/render.js` is a streaming markdown → ANSI renderer. It keeps state across pieces (open code fence, partial line) and handles:
- headings, `•` / numbered lists with hanging-indent wrapping, quotes
- inline `code` and **bold**
- code blocks boxed with their language
- one blank line between blocks
Piped output stays raw markdown. A self-check runs with `node scripts/render.js`.

## 3. Feel
- A "thinking" spinner with a seconds counter until the first text arrives. A spinner while the server starts, instead of dots.
- An answer footer: site, time taken, current quota (Claude's 5-hour %, ChatGPT's thinking quota left).
- Chat: a banner, a coloured `claude ❯` / `chatgpt ❯` prompt, and a warning for unknown `/commands`.
- `templlm usage`: friendly names (5-hour window, weekly, thinking, images…), 20-step bars coloured green → yellow → red, and reset countdowns.
- `templlm status`: a panel of server, Chrome and each site's tab, plus which site is the default.
- `templlm logs`: coloured levels, aligned columns, and Node deprecation chatter filtered out.
- `templlm --help`: grouped into Ask / Manage / Tips.

## 4. Fixes from the user's log
- `templlm -help` read as `-h -e -l -p`, giving "unknown option -e". Now `-help`, `-?`, `/?` and `help` all show help, and unknown options get a short friendly error.
- The log showed `�` for every "—": Python wrote the redirected log in cp1252. The server now starts with `PYTHONUTF8=1` / `PYTHONIOENCODING=utf-8`.
- Playwright's Node driver printed a `url.parse()` DeprecationWarning into the log: `NODE_NO_WARNINGS=1`.
- `templlm /gpt` (only meaningful inside the chat) was sent to the default site as a question. Now it prints a hint and sends nothing, including Git Bash's rewritten form `C:/Program Files/Git/gpt`.

## Tested
Renderer self-check (fed in 7-character pieces) and a tight-source case. Real answers both piped (raw markdown) and rendered (FORCE_COLOR), each with footer. `-help`, `-x`, and `/gpt` / `/usage` in PowerShell and in Git Bash. `usage` with and without colour. `status` panel. Scripted chat session (/help, unknown /foo, answer, /gpt, /new, /exit). Server log after restart: 0 garbled bytes, 0 deprecation lines.

easy to understand:
1. templlm now has proper colours (catppuccin) and answers look formatted in the terminal: real bullets, highlighted code, boxed code blocks.
2. while it thinks you see a little spinner with a timer, and after each answer a line showing how long it took and how much of your limit you've used.
3. `templlm usage`, `status`, `logs` and `--help` all look much nicer and are easier to read.
4. `templlm -help` works now, the weird `�` symbols in the logs are gone, and typing `templlm /gpt` outside the chat just tells you how to use it instead of wasting a message.
5. if you pipe the output into a file, you still get clean plain markdown.
