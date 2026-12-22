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


# Update: Hero Logo, Cool Palette, Ember Screenshots

**Date:** December 23, 2026

## 1. Logo
- The welcome screen and `templlm init` show the README hero's lettering: ANSI Shadow, TEMP over LLM, white blocks with a dim box-line shadow. On a short terminal the welcome falls back to a one-line `templlm`.
- The welcome tagline is the hero's: "turn any llm chat into a rest api".

## 2. Palette
**Why:** the purple and pink read as generic AI styling.
**How:** mauve and lavender are gone. White is the accent (brand pill, headings, selection, spinner) and a cool sky blue marks your messages, sessions and the input box. The greys are neutral instead of purple-tinted. Red, peach, yellow and green stay, so Claude and ChatGPT keep their colours.

## 3. Screenshots
- Ember backdrop: black with the hero's blurred crimson glow and fine grain, chosen from three options (Frost, Graphite, Ember).
- The terminal window is frosted glass, so the glow shows through, blurred.
- Full blocks are painted as solid cells and box-drawing glyphs are stretched to the row height, so the logo and borders join with no seams.
- The palette frame is taller so the full logo fits.

## 4. Fix
- The highlighted row in the command palette no longer paints over the palette's right border.
