"use strict";

// Renders the README screenshots as SVG: the real TUI (fed sample answers through a
// stubbed API) and a terminal of example API calls. Run after UI changes:
//   node assets/screenshots.js      → assets/api.svg, assets/chat.svg, assets/commands.svg

const fs = require("fs");
const os = require("os");
const path = require("path");
const { PassThrough } = require("stream");

const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "templlm-shots-"));
Object.assign(process.env, { TEMPLLM_HOME: HOME, FORCE_COLOR: "1", COLORTERM: "truecolor", TEMPLLM_ICONS: "" });
fs.writeFileSync(path.join(HOME, "usage.json"), JSON.stringify({
  claude: { plan: "pro", limits: { "5h": { used_percent: 23, resets_at: new Date(Date.now() + 3 * 3600e3).toISOString() } } },
}));

const COLS = 100, ROWS = 30;
const BASE = "#1e1e2e", TEXT = "#cdd6f4";

// ── Terminal emulator with colours ───────────────────────────────────────────
function Screen() {
  const blank = () => ({ ch: " ", fg: TEXT, bg: null, bold: false });
  let grid = [], r = 0, col = 0, st = { fg: TEXT, bg: null, bold: false };
  const clear = () => { grid = Array.from({ length: ROWS }, () => Array.from({ length: COLS }, blank)); };
  clear();
  const basic = n => ["#45475a", "#f38ba8", "#a6e3a1", "#f9e2af", "#89b4fa", "#f5c2e7", "#94e2d5", "#bac2de"][n % 10];
  function sgr(params) {
    const p = params.split(";").map(Number);
    for (let i = 0; i < p.length; i++) {
      const n = p[i] || 0;
      if (n === 0) st = { fg: TEXT, bg: null, bold: false };
      else if (n === 1) st.bold = true;
      else if (n === 38 || n === 48) {
        const hex = "#" + p.slice(i + 2, i + 5).map(v => v.toString(16).padStart(2, "0")).join("");
        if (n === 38) st.fg = hex; else st.bg = hex;
        i += 4;
      } else if (n >= 30 && n <= 37) st.fg = basic(n);
      else if (n >= 90 && n <= 97) st.fg = basic(n);
    }
  }
  return {
    write(s) {
      for (let i = 0; i < s.length; i++) {
        const ch = s[i];
        if (ch === "\x1b") {
          if (s[i + 1] === "]") { i = s.indexOf("\x07", i); continue; }
          const m = s.slice(i).match(/^\x1b\[([0-9;?]*)([A-Za-z~])/);
          if (!m) continue;
          i += m[0].length - 1;
          if (m[2] === "H") { const [a, b] = m[1].split(";"); r = (+a || 1) - 1; col = (+b || 1) - 1; }
          else if (m[2] === "J" && m[1] === "2") clear();
          else if (m[2] === "m") sgr(m[1]);
          continue;
        }
        if (ch === "\n") { r++; col = 0; continue; }
        if (ch === "\r") { col = 0; continue; }
        if (r < ROWS && col < COLS) grid[r][col] = { ch, ...st };
        col++;
      }
    },
    grid: () => grid,
  };
}

// ── SVG: a terminal window; every run of cells is pinned to its columns ──────
const esc = s => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
function toSvg(grid, title, rows = ROWS) {
  const CW = 8.6, LH = 20, PX = 18, TOP = 44;
  const W = Math.round(COLS * CW + PX * 2), H = TOP + rows * LH + 16;
  const out = [];
  grid.slice(0, rows).forEach((line, y) => {
    let x = 0;
    while (x < COLS) {
      const c0 = line[x];
      let end = x + 1;
      while (end < COLS && line[end].fg === c0.fg && line[end].bg === c0.bg && line[end].bold === c0.bold) end++;
      const text = line.slice(x, end).map(c => c.ch).join("");
      const px = (PX + x * CW).toFixed(1), py = TOP + y * LH;
      if (c0.bg) out.push(`<rect x="${px}" y="${py}" width="${((end - x) * CW).toFixed(1)}" height="${LH}" fill="${c0.bg}"/>`);
      if (text.trim()) {
        out.push(`<text x="${px}" y="${py + 15}" fill="${c0.fg}"${c0.bold ? ' font-weight="700"' : ""} textLength="${((end - x) * CW).toFixed(1)}" lengthAdjust="spacingAndGlyphs">${esc(text)}</text>`);
      }
      x = end;
    }
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(title)}">
<rect width="${W}" height="${H}" rx="12" fill="${BASE}"/>
<rect width="${W}" height="32" rx="12" fill="#181825"/><rect y="20" width="${W}" height="12" fill="#181825"/>
<circle cx="20" cy="16" r="6" fill="#f38ba8"/><circle cx="40" cy="16" r="6" fill="#f9e2af"/><circle cx="60" cy="16" r="6" fill="#a6e3a1"/>
<text x="${W / 2}" y="21" fill="#7f849c" text-anchor="middle" font-family="ui-sans-serif, system-ui, sans-serif" font-size="13">${esc(title)}</text>
<g font-family="ui-monospace, SFMono-Regular, Menlo, Consolas, 'Liberation Mono', monospace" font-size="14.5" xml:space="preserve">
${out.join("\n")}
</g>
</svg>
`;
}

const save = (name, svg) => { fs.writeFileSync(path.join(__dirname, name), svg); process.stderr.write(`wrote assets/${name}\n`); };

// ── 1. API calls ─────────────────────────────────────────────────────────────
function apiShot() {
  const { c } = require("../scripts/ui");
  const s = Screen();
  const $ = cmd => s.write(`${c.green}$${c.reset} ${c.text}${cmd}${c.reset}\n`);
  const j = (k, v, last) => `${c.blue}"${k}"${c.reset}: ${v}${last ? "" : ", "}`;
  const str = v => `${c.green}"${v}"${c.reset}`;
  s.write("\n");
  $(`curl -s localhost:8000/claude/ask --json '{"prompt": "3 names for a CLI tool, JSON array"}'`);
  s.write(`{ ${j("status", str("ok"))}${j("provider", str("claude"))}${j("chat_id", str("8c1e40d2-..."))}\n`);
  s.write(`  ${j("response", str('[\\"termwise\\", \\"askr\\", \\"shellsage\\"]'), true)} }\n\n`);
  $(`curl -s localhost:8000/chatgpt/ask --json '{"prompt": "now make them rhyme", "session": "my-app"}'`);
  s.write(`{ ${j("status", str("ok"))}${j("provider", str("chatgpt"))}${j("session", str("my-app"))}${j("chat_id", str("6763f1a9-..."))}\n`);
  s.write(`  ${j("response", str('[\\"termflow\\", \\"askflow\\", \\"shellflow\\"]'), true)} }\n\n`);
  $(`curl -N localhost:8000/claude/ask/stream --json '{"prompt": "Raft in 2 bullets"}'`);
  const ev = (e, d) => s.write(`${c.mauve}event:${c.reset} ${c.peach}${e}${c.reset}\n${c.mauve}data:${c.reset} ${c.subtext}${d}${c.reset}\n\n`);
  ev("start", '{"status": "started", "provider": "claude", "session": null}');
  ev("message", '{"delta": "- **Leader election**: nodes vote; a majority picks one leader.\\n"}');
  ev("message", '{"delta": "- **Log replication**: the leader appends, followers copy.\\n"}');
  ev("done", '{"full_response": "- **Leader election**: ...", "chat_id": "b2f7..."}');
  $("");
  save("api.svg", toSvg(s.grid(), "templlm · REST API on localhost:8000", 24));
}

// ── 2 & 3. The TUI ───────────────────────────────────────────────────────────
async function tuiShots() {
  const s = Screen();
  const out = process.stdout;
  Object.defineProperty(out, "isTTY", { value: true });
  Object.defineProperty(out, "columns", { value: COLS });
  Object.defineProperty(out, "rows", { value: ROWS });
  out.write = d => { s.write(String(d)); return true; };
  Object.defineProperty(process.stdin, "isTTY", { value: true });
  process.stdin.setRawMode = () => {};

  const ANSWER = [
    "Wrap `fetch` in a loop that waits twice as long after each failure:",
    "",
    "```ts",
    "async function fetchRetry(url: string, tries = 4): Promise<Response> {",
    "  for (let i = 0; ; i++) {",
    "    const res = await fetch(url).catch(() => null);",
    "    if (res?.ok || i === tries - 1) return res ?? Promise.reject(\"offline\");",
    "    await new Promise(r => setTimeout(r, 2 ** i * 250));",
    "  }",
    "}",
    "```",
    "",
    "- Delays go **250 ms, 500 ms, 1 s**, then it gives up.",
    "- Add jitter (`* Math.random()`) if many clients retry at once.",
  ].join("\n");

  const deps = require("../scripts/deps");
  deps.api = async (method, url) => {
    if (url.endsWith("/ask/stream")) {
      const res = new PassThrough();
      setTimeout(() => {
        res.write(`event: message\ndata: ${JSON.stringify({ delta: ANSWER })}\n\n`);
        res.write(`event: done\ndata: ${JSON.stringify({ chat_id: "4f1c9a2e-77d0" })}\n\n`);
        res.end();
      }, 2300);   // so the answer footer shows a believable time
      return res;
    }
    return {};
  };
  const { runTui } = require("../scripts/tui");
  const tick = (ms = 60) => new Promise(r => setTimeout(r, ms));
  const key = (str, k = {}) => process.stdin.emit("keypress", str, { name: str?.length === 1 ? str.toLowerCase() : undefined, sequence: str, ...k });
  const type = async t => { for (const ch of t) key(ch); await tick(); };

  runTui("claude", "my-app");
  await tick();
  await type("/");
  save("commands.svg", toSvg(s.grid(), "templlm · command palette"));
  key(undefined, { name: "escape" }); await tick();

  await type("how do I retry a fetch with exponential backoff in TypeScript?");
  key(undefined, { name: "return" });
  await tick(2600);
  save("chat.svg", toSvg(s.grid(), "templlm · full-screen chat"));
}

(async () => {
  apiShot();
  await tuiShots();
  fs.rmSync(HOME, { recursive: true, force: true });
  process.reallyExit(0);
})();
