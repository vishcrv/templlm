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

# Update: Both Sites at Once, Account Limits, ~/.templlm, v1.1.0

**Date:** December 18, 2026

## 1. ChatGPT and Claude at the same time
**Why:** One server could only talk to one site, chosen at startup. Using both meant restarting, and two projects couldn't use the two sites in parallel.
**How:**
- `ChatBrowser` keeps one Playwright connection and a `Site` per provider: its own tab (opened on first use, login-checked) and its own lock. Different sites run in parallel; the same site queues.
- New endpoints `/chatgpt/ask`, `/claude/ask` and their `/stream` versions. `/ask` stays and takes an optional `provider`, defaulting to `PROVIDER`.
- Answers return a `chat_id`; sending it back continues that exact chat even if the tab moved to another chat in between, so projects sharing one site don't mix conversations.
- A tab that dies is reopened and retried, but only if no text went out yet, so clients never get an answer twice.

## 2. Real account limits
**Why:** See how much quota each account has left, the way she-llac's claude-counter does for Claude.
**How:** `app/usage.py` parses the sites' own responses, captured on templlm's tabs:
- Claude: the `message_limit` SSE event in every reply (5h / 7d windows: utilization, reset time, status), plus `/api/organizations/{org}/usage` on paid plans (all null on free).
- ChatGPT: `POST /backend-api/conversation/init` (`limits_progress` per feature, `model_limits`), `GET /backend-api/wham/usage` (plan + Codex window).
- Saved to `~/.templlm/usage.json`. `GET /usage` returns it; `?refresh=true` reloads in a throwaway tab so a running chat isn't disturbed. `templlm usage` prints bars and reset countdowns.

## 3. ~/.templlm
**Why:** `.env` and logs lived in the package folder, which a normal `npm install -g` replaces on every upgrade; the Chrome profile lived in the OS temp folder.
**How:** `scripts/home.js` and `app/config.py` both use `TEMPLLM_HOME` (default `~/.templlm`) for `.env`, `chrome-profile/`, `server.log`, `usage.json`, `session.json`, screenshots. On first run the old `.env` is copied and the old profile moved (logins kept); if that Chrome is still running, the move waits for the next run.

## 4. Smoother setup and CLI
- `templlm init`: installs packages up front, opens one Chrome window with both login pages, restarts the server, checks each site's login for real, says why one failed, offers to re-check, and sets the default (automatically if only one site is logged in).
- Cloudflare "verify you are human" pages are detected: the tab is brought to the front and the error says to complete it. templlm never clicks it.
- CLI uses `util.parseArgs`: `-c/--claude`, `-g/--gpt`, `templlm use <site>`, `templlm usage [-r]`, `--` before a prompt starting with `-`. REPL: `/claude`, `/gpt`, `/new`, `/usage`; each site keeps its own `chat_id`.
- REPL lines are handled strictly in order (pasted or piped lines used to run all at once, and `/exit` cut off answers still streaming).

## 5. Packaging
- v1.1.0, Node ≥ 18.3 (`util.parseArgs`), repository/homepage/bugs fields, MIT `LICENSE` file (the README badge linked to a missing file).
- `__pycache__` no longer ships: the `files` whitelist overrode `.npmignore`; now `!**/__pycache__`. Package: 22 files, 26.8 kB.
- Installed on this machine with `npm link`.

## Tested
Live, through the real `templlm` command from the home folder: migration of the old `.env` and Chrome profile (logins kept); `-g` and `-c` prompts; two `templlm` processes on different sites at once; REPL with switching and chat continuity (ChatGPT remembered a word across a Claude detour); `usage` offline and `--refresh`; `init` end to end. Server API: parallel sites (24.1 s together vs 37.9 s back to back), `chat_id` continuation after the tab moved, `provider` on `/ask`, 422 for unknown site and bad `chat_id`, README Python example as written. The Cloudflare detection compiled and is wired in, but no live challenge appeared while testing it.

easy to understand:
1. one server now does chatgpt and claude together, so two projects can use both at the same time. each has its own address: /chatgpt/ask and /claude/ask.
2. answers come with a chat_id. send it back and you continue that exact chat, even if another project used the same site in between.
3. `templlm usage` shows how much of your real chatgpt and claude limits you've used and when they reset.
4. settings, logins and logs now live in ~/.templlm, so updating templlm doesn't lose them. your old setup was moved there automatically.
5. `templlm -c "..."` asks claude, `-g` asks chatgpt, and in the chat you can type /claude or /gpt to switch.
