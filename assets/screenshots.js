"use strict";

// Renders the README screenshots as PNG: the real TUI (fed sample answers through a
// stubbed API) and a terminal of example API calls. Each frame becomes an HTML grid of
// fixed-width cells, which headless Chromium (Python Playwright, from requirements.txt)
// photographs at 2x. Run after UI changes:
//   node assets/screenshots.js      → assets/api.png, assets/chat.png, assets/commands.png

const { spawnSync } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { PassThrough } = require("stream");

const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "templlm-shots-"));
Object.assign(process.env, { TEMPLLM_HOME: HOME, FORCE_COLOR: "1", COLORTERM: "truecolor", TEMPLLM_ICONS: "" });
fs.writeFileSync(path.join(HOME, "usage.json"), JSON.stringify({
  claude: { plan: "pro", limits: { "5h": { used_percent: 23, resets_at: new Date(Date.now() + 3 * 3600e3).toISOString() } } },
}));

const COLS = 100, ROWS = 40;   // grid size; each frame says how many rows it shows
const TEXT = "#e4e7ec";   // the palette's text colour

// ── Terminal emulator with colours ───────────────────────────────────────────
function Screen() {
  const blank = () => ({ ch: " ", fg: TEXT, bg: null, bold: false });
  let grid = [], r = 0, col = 0, st = { fg: TEXT, bg: null, bold: false };
  const clear = () => { grid = Array.from({ length: ROWS }, () => Array.from({ length: COLS }, blank)); };
  clear();
  const basic = n => ["#3b4049", "#f38ba8", "#a6e3a1", "#f9e2af", "#89b4fa", "#7cc7e8", "#94e2d5", "#e4e7ec"][n % 10];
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

// ── HTML: a terminal window; every character sits in its own 1ch-wide cell ───
// Box-drawing and block glyphs are taller than the row, so borders and the logo join up.
const esc = s => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
// Dark cell backgrounds (header bar, cards) turn see-through so the glass shows; coloured pills stay solid
function cellBg(hex) {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
  return (r * 299 + g * 587 + b * 114) / 255000 < 0.3 ? `rgba(${r},${g},${b},.55)` : hex;
}
// Fine grain over the backdrop, like the README hero
const GRAIN = `url("data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="160" height="160"><filter id="n"><feTurbulence type="fractalNoise" baseFrequency=".9" numOctaves="2" stitchTiles="stitch"/><feColorMatrix values="0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  0 0 0 .06 0"/></filter><rect width="100%" height="100%" filter="url(#n)"/></svg>')}")`;
function toHtml(grid, title, rows = ROWS) {
  const body = grid.slice(0, rows).map(line => `<div class="r">${line.map(c =>
    // a full block is painted as the cell's background: glyphs leave hairline seams between cells
    c.ch === "█" ? `<i style="background:${c.fg}"> </i>` :
    `<i${/[─-▟]/.test(c.ch) ? ' class="bx"' : ""} style="color:${c.fg}${c.bg ? `;background:${cellBg(c.bg)}` : ""}${c.bold ? ";font-weight:700" : ""}">${esc(c.ch)}</i>`).join("")}</div>`).join("\n");
  return `<!doctype html><meta charset="utf-8">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@400;700&display=block">
<style>
  body { margin: 0; background: transparent; }
  /* Ember: black with a blurred crimson glow, as in the README hero */
  #shot { display: inline-block; padding: 56px 64px 64px; position: relative; isolation: isolate; overflow: hidden; background: #070507; }
  #shot::before { content: ""; position: absolute; inset: -20%; z-index: -2; filter: blur(60px);
    background: radial-gradient(40% 42% at 32% 30%, rgba(150,22,40,.6), transparent 70%),
                radial-gradient(30% 30% at 90% 90%, rgba(90,10,25,.3), transparent 70%); }
  #shot::after { content: ""; position: absolute; inset: 0; z-index: -1; background: ${GRAIN}; }
  /* the terminal is frosted glass: the glow shows through, blurred */
  .win { border-radius: 14px; overflow: hidden; background: rgba(14,15,18,.58);
         -webkit-backdrop-filter: blur(24px) saturate(1.3); backdrop-filter: blur(24px) saturate(1.3);
         box-shadow: inset 0 0 0 1px rgba(255,255,255,.09), 0 30px 80px rgba(0,0,0,.65); }
  .bar { height: 40px; background: rgba(8,9,11,.45); display: flex; align-items: center; padding: 0 16px; position: relative;
         border-bottom: 1px solid rgba(255,255,255,.06); }
  .dot { width: 12px; height: 12px; border-radius: 50%; margin-right: 8px; }
  .title { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center;
           color: #8a919c; font: 500 13px system-ui, sans-serif; }
  .term { padding: 14px 20px 20px; font: 15px/19px "JetBrains Mono", "Cascadia Mono", Consolas, monospace; }
  .r { height: 19px; white-space: pre; }
  .r i { display: inline-block; width: 1ch; height: 19px; font-style: normal; vertical-align: top; overflow: visible; }
  /* box-drawing and block glyphs are shorter than the row: stretch them so lines and the logo join */
  .r i.bx { transform: scaleY(1.34); }
</style>
<div id="shot"><div class="win">
  <div class="bar"><span class="dot" style="background:#f38ba8"></span><span class="dot" style="background:#f9e2af"></span><span class="dot" style="background:#a6e3a1"></span><div class="title">${esc(title)}</div></div>
  <div class="term">${body}</div>
</div></div>`;
}

// Frames are queued as HTML, then one Chromium run photographs them all
const queue = [];
const save = (name, html) => {
  const file = path.join(HOME, name.replace(/\.png$/, ".html"));
  fs.writeFileSync(file, html);
  queue.push(file, path.join(__dirname, name));
};
const PY = `
import sys
from playwright.sync_api import sync_playwright
with sync_playwright() as p:
    b = p.chromium.launch()
    page = b.new_page(device_scale_factor=2, viewport={"width": 1400, "height": 1000})
    for html, png in zip(sys.argv[1::2], sys.argv[2::2]):
        page.goto("file:///" + html.replace("\\\\", "/"), wait_until="networkidle")
        page.evaluate("document.fonts.ready.then(() => true)")
        page.locator("#shot").screenshot(path=png)
        print("wrote", png)
    b.close()
`;
function shoot() {
  const r = spawnSync(process.platform === "win32" ? "python" : "python3", ["-c", PY, ...queue], { encoding: "utf8" });
  process.stderr.write(r.stdout + r.stderr);
  if (r.status !== 0) process.reallyExit(1);
}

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
  const ev = (e, d) => s.write(`${c.cool}event:${c.reset} ${c.peach}${e}${c.reset}\n${c.cool}data:${c.reset} ${c.subtext}${d}${c.reset}\n\n`);
  ev("start", '{"status": "started", "provider": "claude", "session": null}');
  ev("message", '{"delta": "- **Leader election**: nodes vote; a majority picks one leader.\\n"}');
  ev("message", '{"delta": "- **Log replication**: the leader appends, followers copy.\\n"}');
  ev("done", '{"full_response": "- **Leader election**: ...", "chat_id": "b2f7..."}');
  $("");
  save("api.png", toHtml(s.grid(), "templlm · REST API on localhost:8000", 24));
}

// ── 2 & 3. The TUI ───────────────────────────────────────────────────────────
async function tuiShots() {
  const s = Screen();
  const out = process.stdout;
  Object.defineProperty(out, "isTTY", { value: true });
  Object.defineProperty(out, "columns", { value: COLS });
  let rows = 40;   // the palette frame needs room for the logo; the chat frame is shorter
  Object.defineProperty(out, "rows", { get: () => rows });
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
  save("commands.png", toHtml(s.grid(), "templlm · command palette", 40));
  key(undefined, { name: "escape" }); await tick();
  rows = 30; out.emit("resize"); await tick();

  await type("how do I retry a fetch with exponential backoff in TypeScript?");
  key(undefined, { name: "return" });
  await tick(2600);
  save("chat.png", toHtml(s.grid(), "templlm · full-screen chat", 30));
}

(async () => {
  apiShot();
  await tuiShots();
  shoot();
  fs.rmSync(HOME, { recursive: true, force: true });
  process.reallyExit(0);
})();
