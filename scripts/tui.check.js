"use strict";

// Headless check for the TUI: fake TTY + stubbed server API, drives keys and
// asserts on an emulated screen.  Run: node scripts/tui.check.js

const fs = require("fs");
const os = require("os");
const path = require("path");
const { PassThrough } = require("stream");
const assert = require("assert");

process.env.TEMPLLM_HOME = fs.mkdtempSync(path.join(os.tmpdir(), "templlm-check-"));
process.env.FORCE_COLOR = "1";

// ── Screen emulator: cursor moves + printable text, styles ignored ───────────
const COLS = 110, ROWS = 32;
let grid, r = 0, col = 0;
const clear = () => { grid = Array.from({ length: ROWS }, () => Array(COLS).fill(" ")); };
clear();
function feed(s) {
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === "\x1b") {
      if (s[i + 1] === "]") { i = s.indexOf("\x07", i); continue; }
      const m = s.slice(i).match(/^\x1b\[([0-9;?]*)([A-Za-z~])/);
      if (!m) continue;
      i += m[0].length - 1;
      if (m[2] === "H") { const [a, b] = m[1].split(";"); r = (+a || 1) - 1; col = (+b || 1) - 1; }
      if (m[2] === "J" && m[1] === "2") clear();
      continue;
    }
    if (ch === "\n") { r++; col = 0; continue; }
    if (r < ROWS && col < COLS) grid[r][col] = ch;
    col++;
  }
}
const screen = () => grid.map(l => l.join("").trimEnd()).join("\n");

const out = process.stdout;
const realWrite = out.write.bind(out);
Object.defineProperty(out, "isTTY", { value: true });
Object.defineProperty(out, "columns", { value: COLS });
Object.defineProperty(out, "rows", { value: ROWS });
out.write = s => { feed(String(s)); return true; };
Object.defineProperty(process.stdin, "isTTY", { value: true });
process.stdin.setRawMode = () => {};
let exited = false;
process.exit = () => { exited = true; };

// ── Stub API ─────────────────────────────────────────────────────────────────
const calls = [];
const deps = require("./deps");
deps.api = async (method, url, body) => {
  calls.push({ method, url, body });
  if (url.endsWith("/ask/stream")) {
    const res = new PassThrough();
    setTimeout(() => {
      res.write('event: message\ndata: {"delta": "Here is **bold** and `code`.\\n\\n- one\\n"}\n\n');
      res.write('event: done\ndata: {"chat_id": "chat-123"}\n\n');
      res.end();
    }, 5);
    return res;
  }
  if (/\/chats\?/.test(url)) return { chats: [
    { id: "c1", title: "Rust lifetimes", updated_at: new Date().toISOString() },
    { id: "c2", title: "Pasta recipe", updated_at: new Date().toISOString() }] };
  if (/\/chats\/c1$/.test(url) && method === "GET") return { id: "c1", title: "Rust lifetimes",
    messages: [{ role: "user", content: "what is a lifetime" }, { role: "assistant", content: "A **scope** for refs." }] };
  if (url.startsWith("/usage")) return { claude: { plan: "pro", limits: { "5h": { used_percent: 42 } } }, chatgpt: {} };
  return {};
};

const { runTui } = require("./tui");
const tick = (ms = 40) => new Promise(res => setTimeout(res, ms));
const key = (str, k = {}) => process.stdin.emit("keypress", str, { name: str && str.length === 1 ? str.toLowerCase() : undefined, sequence: str, ...k });
const type = async s => { for (const ch of s) key(ch); await tick(); };
const press = async (name, mods = {}) => { key(undefined, { name, ...mods }); await tick(); };
const has = (txt, msg) => assert.ok(screen().includes(txt), `${msg || "missing"}: "${txt}"\n${screen()}`);
const hasNot = (txt, msg) => assert.ok(!screen().includes(txt), `${msg || "unexpected"}: "${txt}"\n${screen()}`);
const asks = () => calls.filter(c => c.url.endsWith("/ask/stream"));

(async () => {
  runTui("claude", null);
  await tick();
  has("templlm"); has("Claude"); has("Ask Claude anything"); has("commands"); has("████████╗███████╗███╗   ███╗██████╗"); has("╚══════╝╚══════╝╚═╝     ╚═╝");

  // palette
  await type("/re");
  has("/resume"); has("/rename");
  await press("escape");
  hasNot("/rename <title>");

  // prompt + streamed markdown
  await type("hello world");
  await press("return");
  await tick(80);
  assert.deepStrictEqual(asks()[0].body, { prompt: "hello world", raw: true, new_chat: true });
  has("hello world"); has("Here is bold and code."); has("• one"); has("words");
  hasNot("**");

  // bracketed paste keeps newlines in the input instead of sending
  await press("paste-start");
  await type("line1"); await press("return"); await press("enter"); await type("line2");
  await press("paste-end");
  assert.strictEqual(asks().length, 1, "paste must not send");
  has("line1"); has("line2");
  await press("c", { ctrl: true });
  hasNot("line2", "Ctrl+C clears input");
  assert.ok(!exited);

  // history
  await press("p", { ctrl: true });
  has("❯ hello world");
  await press("escape");

  // export
  const file = path.join(process.env.TEMPLLM_HOME, "out.md");
  await type(`/export ${file}`); await press("return");
  assert.ok(fs.readFileSync(file, "utf8").includes("**Claude:**"), "export file");

  // resume: filter, then open
  await type("/resume"); await press("return"); await tick();
  has("Resume a Claude chat"); has("Rust lifetimes"); has("Pasta recipe");
  await type("past");
  hasNot("Rust lifetimes"); has("Pasta recipe");
  await press("escape");
  await type("/resume"); await press("return"); await tick();
  await press("return"); await tick();
  has("Rust lifetimes"); has("A scope for refs."); has("what is a lifetime");

  // rename + delete
  await type("/rename Lifetimes 101"); await press("return"); await tick();
  assert.ok(calls.some(c => c.method === "PATCH" && c.url === "/claude/chats/c1" && c.body.title === "Lifetimes 101"));
  has("Lifetimes 101");
  await type("/delete"); await press("return");
  has("Delete chat");
  await type("y"); await tick();
  assert.ok(calls.some(c => c.method === "DELETE" && c.url === "/claude/chats/c1"));
  has("New chat");

  // named session: continue (no new_chat), then /new forces a fresh one
  await type("/session my-app"); await press("return"); await tick();
  has("◆ my-app");
  await type("hi"); await press("return"); await tick(80);
  assert.deepStrictEqual(asks().at(-1).body, { prompt: "hi", raw: true, session: "my-app" });
  await type("/new"); await press("return");
  await type("again"); await press("return"); await tick(80);
  assert.deepStrictEqual(asks().at(-1).body, { prompt: "again", raw: true, new_chat: true, session: "my-app" });
  await type("again2"); await press("return"); await tick(80);
  assert.deepStrictEqual(asks().at(-1).body, { prompt: "again2", raw: true, chat_id: "chat-123", session: "my-app" });

  // shell
  await type("!echo templlm-ok"); await press("return");
  for (let i = 0; i < 100 && !screen().includes("✓ 0"); i++) await tick(100);   // shell cold start
  has("$ echo templlm-ok"); has("templlm-ok"); has("✓ 0");

  // usage + help modals
  await type("/usage"); await press("return"); await tick();
  has("Account usage"); has("42%");
  await press("escape");
  await type("?");
  has("Shortcuts"); has("Ctrl+P / Ctrl+N");
  await press("x");
  hasNot("Shortcuts");

  // mouse: raw bytes through readline's parser, like a real terminal sends them
  const term = new PassThrough();
  require("readline").emitKeypressEvents(term);
  term.on("keypress", (s, k) => process.stdin.emit("keypress", s, k));
  const raw = async s => { term.write(s); await tick(); };
  await raw("\x1b[<0;3;1M\x1b[<0;3;1m");       // click the templlm pill: nothing
  has("Ask Claude anything");
  await raw("\x1b[<0;14;1M\x1b[<0;14;1m");     // click the Claude pill
  has("Ask ChatGPT anything");
  await raw("\x1b[<0;13;1M\x1b[<0;13;1m");     // click the ChatGPT pill
  has("again2");
  await type("/docs"); await press("return");  // enough lines to scroll
  await raw("\x1b[<64;20;10M");                // wheel up scrolls, no stray keys typed
  has("more · End");
  hasNot("64;20");
  await raw("\x1b[<65;20;10M");
  hasNot("more · End");

  // site switch keeps per-site chats
  await type("/gpt"); await press("return");
  has("ChatGPT"); has("Ask ChatGPT anything");
  await type("/claude"); await press("return");
  has("again chat-123");   // Claude chat title came back

  await type("/exit"); await press("return");
  assert.ok(exited, "/exit quits");
  assert.ok(JSON.parse(fs.readFileSync(path.join(process.env.TEMPLLM_HOME, "history.json"), "utf8")).includes("hello world"));

  realWrite("tui check ok\n");
  fs.rmSync(process.env.TEMPLLM_HOME, { recursive: true, force: true });

  process.reallyExit(0);
})().catch(e => { realWrite(`FAIL ${e.message}\n`); process.reallyExit(1); });
