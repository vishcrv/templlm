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

# Update: Named Sessions

**Date:** December 18, 2026

## Why
A project that keeps talking to ChatGPT or Claude needs the same context every time. Before this, it had to store `chat_id`s itself. Without one, it continued whatever chat the site's tab happened to be on, which could be another project's. The CLI chat session forgot its chats as soon as you exited.

## How
- `app/sessions.py`: one JSON file per name in `~/.templlm/sessions/`, holding the remembered chat per site (`chats.chatgpt`, `chats.claude`) and timestamps.
- `session` on every ask request, name-checked as `^[A-Za-z0-9_][\w.-]{0,63}$` so it can't contain a path. `routes/ask.py::_answer` resolves it:
  - The session has a chat on this site → continue it.
  - It has none yet → start a **new** chat, never the tab's current one, and remember it.
  - `new_chat: true` → restart that session's chat on this site.
  - `chat_id` given → wins over the session, and becomes the session's chat.
  - The remembered chat was deleted on the site → the navigation error is caught before any text is sent, a new chat is started, and that one is remembered.
- `GET /sessions`, `DELETE /sessions/{name}`. Answers and SSE `start` / `done` events carry `session`.
- ChatGPT and Claude stay separate conversations. Passing context between them was offered and not chosen.
- CLI:
  - `-s/--session <name>` works with a one-shot prompt, `-c` / `-g`, or a chat session.
  - Inside the chat: `/session <name>`, `/session off`, and `/new` restarts the session's chat on the current site.
  - The prompt and the answer footer show `◆ name`.
  - `templlm sessions` and `templlm sessions forget <name>` read the files directly, so they work with the server down.

## Tested
Live through the API:
1. Session `e2e-a` remembered a word on Claude and a colour on ChatGPT.
2. Other projects then moved both tabs elsewhere.
3. Both words still came back, from the same chats.
4. It still worked after a server restart.
5. A remembered chat replaced by a fake id was swapped for a new chat and remembered.
6. `new_chat` restarted the session's ChatGPT chat.
7. `/sessions` listed it and DELETE forgot the other session.

CLI: `-s demo -c` remembered "kiwi" across separate commands with an unrelated prompt in between. The chat session (`/session`, `/claude`, `/session off`), `templlm sessions`, `forget`, a bad-name rejection, and the README Python example as written all worked.

easy to understand:
1. give your project a session name (`"session": "my-app"` or `templlm -s my-app`) and it keeps talking in the same chat every time.
2. that works even after restarting templlm, and even if other projects used the same site in between.
3. each site has its own chat in the session; chatgpt and claude don't share what they've seen.
4. `templlm sessions` shows them; `templlm sessions forget my-app` removes one (the chats stay in your accounts).
