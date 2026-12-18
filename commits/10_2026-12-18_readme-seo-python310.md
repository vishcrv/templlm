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

# Update: README for Discovery, Python 3.10 Requirement

**Date:** December 18, 2026

## 1. README rewritten for search and a clear niche
**Why:** More people should find templlm when they search for what it does ("ChatGPT CLI", "Claude CLI", "use ChatGPT without an API key", "local ChatGPT API"). The old README led with the slogan, not with what it is.
**How:**
- The title and first paragraph say what it is in those words. The hero image (from main) got descriptive alt text, and the logos got alt text too.
- Search-shaped headings: "How do I use ChatGPT and Claude from the terminal?", "How do I call ChatGPT or Claude from my code without an API key?".
- New sections: *What is templlm*, *Who it's for*, a feature table, **templlm vs the official APIs** (honest about limits and scale), and an **FAQ** whose questions are headings GitHub indexes.
- Troubleshooting is now a table, Contributing links the `commits/` changelog, and the footer carries the key phrases.
- The Terms-of-Service warning stays near the top. No "unlimited" or "no limits" claims.
- `package.json`: a description and 20 keywords that npm search ranks on (chatgpt-cli, claude-cli, chatgpt-api, claude-api, no-api-key, …).

## 2. Python 3.10+, not 3.8+
**Why:** The README badge, the installer messages and `scripts/python.js` said Python 3.8+. The server uses `X | None` annotations, including ones that predate this work, so it can't start on 3.8 or 3.9.
**How:** `detectPython` now requires 3.10, and the messages and README say 3.10+.

easy to understand:
1. the readme now says up front that templlm is a chatgpt and claude cli and local api with no api key, has an faq and a comparison table, and uses the words people search for, so it's easier to find on github, google and npm.
2. templlm actually needs python 3.10 or newer; the docs said 3.8, which was wrong. fixed everywhere.
