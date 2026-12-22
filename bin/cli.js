#!/usr/bin/env node
"use strict";

const fs       = require("fs");
const path     = require("path");
const readline = require("readline");
const { parseArgs } = require("util");
const { c, I, SITES, siteTag, spinner, width } = require("../scripts/ui");
const { createRenderer } = require("../scripts/render");
const { runTui } = require("../scripts/tui");
const { printApiDocs } = require("../scripts/docs");
const { isPortOpen, getMode, ensureBrowser } = require("../scripts/browser");
const { startServer, api, PORT } = require("../scripts/deps");
const { HOME, ENV_PATH, LOG_FILE, USAGE_FILE, migrate, readEnv, setEnv } = require("../scripts/home");
const { version } = require("../package.json");

const ALIAS = { gpt: "chatgpt", chatgpt: "chatgpt", claude: "claude" };
// Rendered answers + footer on a terminal (or FORCE_COLOR); raw markdown when piped
const TTY   = process.stdout.isTTY || !!process.env.FORCE_COLOR;

// ── Messages ──────────────────────────────────────────────────────────────────

// An error with the next step spelled out
function fail(msg) {
  const hint = /not logged in/i.test(msg)  ? "log in to it in templlm's Chrome window, or run templlm init"
             : /cloudflare/i.test(msg)     ? "tick the check in templlm's Chrome window, then ask again"
             : /ECONNREFUSED|socket hang up/i.test(msg) ? "the server stopped; ask again to restart it, or see templlm logs"
             : "";
  console.error(`${c.red}${I.err} ${msg.split("\n")[0]}${c.reset}`);
  if (hint) console.error(`  ${c.dim}${I.info} ${hint}${c.reset}`);
}

// ── Server management ─────────────────────────────────────────────────────────

async function ensureBackend() {
  if (getMode() === "cdp" && !(await ensureBrowser())) {
    fail("Chrome not found or won't start");
    console.error(`  ${c.dim}${I.info} run templlm init to reconfigure${c.reset}`);
    process.exit(1);
  }
  if (!(await isPortOpen(PORT)) && !(await startServer())) process.exit(1);
}

// ── Usage data ────────────────────────────────────────────────────────────────

const readUsage = () => { try { return JSON.parse(fs.readFileSync(USAGE_FILE, "utf8")); } catch { return {}; } };

// Named sessions, read straight from ~/.templlm/sessions (no server needed)
const SESSIONS_DIR = path.join(HOME, "sessions");
function readSessions() {
  const out = {};
  try {
    for (const f of fs.readdirSync(SESSIONS_DIR)) {
      if (f.endsWith(".json")) try { out[f.slice(0, -5)] = JSON.parse(fs.readFileSync(path.join(SESSIONS_DIR, f), "utf8")); } catch {}
    }
  } catch {}
  return out;
}

function sessionsCmd(sub, name) {
  if (sub === "forget" || sub === "rm") {
    if (!name || !fs.existsSync(path.join(SESSIONS_DIR, `${name}.json`))) { fail(`no session named ${name || "?"}`); process.exit(2); }
    fs.unlinkSync(path.join(SESSIONS_DIR, `${name}.json`));
    console.log(`${c.green}${I.ok}${c.reset} forgot ${c.lavender}◆ ${name}${c.reset}  ${c.dim}(its chats stay in your accounts)${c.reset}`);
    return;
  }
  const all = Object.entries(readSessions()).sort(([, a], [, b]) => (b.updated_at || "").localeCompare(a.updated_at || ""));
  if (!all.length) {
    console.log(`\n  ${c.dim}No sessions yet. Start one:${c.reset}  ${c.text}templlm -s my-app${c.reset}  ${c.dim}or "session": "my-app" in the API${c.reset}\n`);
    return;
  }
  console.log();
  for (const [n, s] of all) {
    const sites = Object.keys(s.chats || {}).map(k => SITES[k] ? `${SITES[k].color}${SITES[k].name}${c.reset}` : k).join(`${c.dim}, ${c.reset}`);
    console.log(`  ${c.lavender}◆ ${n.padEnd(20)}${c.reset} ${sites}  ${c.dim}${fmtAgo(s.updated_at)}${c.reset}`);
  }
  console.log(`\n  ${c.dim}continue one: templlm -s <name>  ·  forget one: templlm sessions forget <name>${c.reset}\n`);
}

const LABELS = {
  "5h": "5-hour window", "7d": "weekly", reason: "thinking", image_gen: "images",
  deep_research: "deep research", file_upload: "file uploads", paste_text_to_file: "long pastes",
  codex_primary: "codex", codex_secondary: "codex (2nd)",
};

const pctColor = p => p >= 90 ? c.red : p >= 70 ? c.yellow : c.green;

// One-line quota hint for the answer footer
function quotaHint(site) {
  const l = readUsage()[site]?.limits || {};
  const w = l["5h"] || l.five_hour;
  if (w?.used_percent != null) return `${pctColor(w.used_percent)}${w.used_percent}%${c.reset}${c.dim} of 5h used`;
  if (l.reason?.remaining != null) return `${l.reason.remaining} thinking left`;
  return "";
}

function fmtIn(iso) {
  const ms = Date.parse(iso) - Date.now();
  if (!(ms > 0)) return "";
  const m = Math.round(ms / 60000), d = Math.floor(m / 1440), h = Math.floor(m % 1440 / 60);
  return d ? `${d}d ${h}h` : h ? `${h}h ${m % 60}m` : `${m}m`;
}

function fmtAgo(iso) {
  if (!iso) return "never";
  const m = Math.round((Date.now() - Date.parse(iso)) / 60000);
  return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`;
}

function printUsage(data) {
  for (const site of Object.keys(SITES)) {
    const u = data[site] || {};
    const tags = [u.plan && `${u.plan} plan`, u.status?.replace(/_/g, " "), `updated ${fmtAgo(u.updated_at)}`].filter(Boolean);
    console.log(`\n  ${c.bold}${siteTag(site)}  ${c.dim}${tags.join(" · ")}${c.reset}`);
    if (u.error) console.log(`    ${c.red}${I.err} ${u.error.split("\n")[0]}${c.reset}`);
    // windows (% used) first, then per-feature counts
    const limits = Object.entries(u.limits || {}).sort(([, a], [, b]) => (b.used_percent != null) - (a.used_percent != null));
    if (!limits.length) console.log(`    ${c.dim}no data yet: ask it something, or run templlm usage --refresh${c.reset}`);
    for (const [k, v] of limits) {
      const label = (LABELS[k] || k.replace(/_/g, " ")).padEnd(15);
      const reset = fmtIn(v.resets_at);
      let amount;
      if (v.used_percent != null) {
        const pct  = Math.max(0, Math.min(100, v.used_percent));
        const fill = Math.round(pct / 5);
        amount = `${pctColor(pct)}${"━".repeat(fill)}${c.surface}${"─".repeat(20 - fill)}${c.reset} ${pctColor(pct)}${String(Math.round(pct)).padStart(3)}%${c.reset}`;
      } else {
        const n = v.remaining ?? "?";
        amount = `${n === 0 ? c.red : c.text}${String(n).padStart(25)}${c.reset} ${c.dim}left${c.reset}`;
      }
      console.log(`    ${c.subtext}${label}${c.reset} ${amount}  ${c.dim}${reset && `${I.clock} ${reset}`}${c.reset}`);
    }
    if (u.model_limits) console.log(`    ${c.dim}model limits: ${JSON.stringify(u.model_limits)}${c.reset}`);
  }
  console.log();
}

async function usage(refresh) {
  if (!refresh) return printUsage(readUsage());
  await ensureBackend();
  const spin = spinner("fetching account limits");
  try { printUsage(await api("GET", "/usage?refresh=true")); } finally { spin.stop(); }
}

// ── Streaming response ────────────────────────────────────────────────────────

// Prints the answer as it streams; resolves with the `done` event (chat_id, full_response).
// On a terminal: spinner, rendered markdown, footer. Piped: raw markdown only.
async function streamResponse(site, prompt, extra) {
  const t0   = Date.now();
  const spin = spinner(`${SITES[site].name} is thinking`, SITES[site].color);
  const r    = TTY ? createRenderer() : { push: s => process.stdout.write(s), end() {} };
  let res;
  try {
    res = await api("POST", `/${site}/ask/stream`, { prompt, ...extra }, { json: false });
  } catch (e) { spin.stop(); throw e; }

  let event = "", buf = "", started = false;

  const done = await new Promise((resolve, reject) => {
    res.on("data", chunk => {
      buf += chunk.toString();
      const lines = buf.split("\n");
      buf = lines.pop();

      for (const line of lines) {
        const t = line.trim();
        if (t.startsWith("event:")) { event = t.slice(6).trim(); continue; }
        if (!t.startsWith("data:"))  continue;

        let data;
        try { data = JSON.parse(t.slice(5)); } catch { continue; }

        if (event === "message") {
          if (!started) { spin.stop(); started = true; if (TTY) process.stdout.write("\n"); }
          r.push(data.delta ?? "");
        }
        else if (event === "done")  resolve(data);
        else if (event === "error") { spin.stop(); reject(new Error(data.error || "Server error")); }
      }
    });
    res.on("end", () => resolve({}));
    res.on("error", e => { spin.stop(); reject(e); });
  });

  spin.stop();
  r.end();
  if (TTY) {
    const secs = ((Date.now() - t0) / 1000).toFixed(1);
    const bits = [siteTag(site) + c.dim, extra.session && `${c.lavender}◆ ${extra.session}${c.reset}${c.dim}`,
                  `${secs}s`, quotaHint(site)].filter(Boolean);
    process.stdout.write(`\n  ${c.dim}${bits.join(` ${c.surface}·${c.reset}${c.dim} `)}${c.reset}\n`);
  } else {
    process.stdout.write("\n");
  }
  return done;
}

// ── Interactive REPL ──────────────────────────────────────────────────────────

const REPL_CMDS = [["/gpt", "ChatGPT"], ["/claude", "Claude"], ["/new", "fresh chat"], ["/session", "name it"],
                   ["/usage", "limits"], ["/exit", "leave"]];
const replHelp  = () => REPL_CMDS.map(([k, v]) => `${c.mauve}${k}${c.reset} ${c.dim}${v}${c.reset}`).join(`${c.surface}  ·  ${c.reset}`);
const SESSION_RE = /^[A-Za-z0-9_][\w.-]{0,63}$/;   // same rule as the API

async function repl(startSite, startSession) {
  if (process.stdin.isTTY && process.stdout.isTTY) {
    return runTui(startSite, startSession);
  }
  let site    = startSite;
  let session = startSession || null;
  // Unnamed: this run's chat per site (never another project's chat).
  // Named: the server remembers the chats; `fresh` makes the next message start one anew.
  let chats   = {};
  const fresh = {};

  const rule = `${c.surface}${"─".repeat(Math.min(width() - 2, 60))}${c.reset}`;
  const sessionTag = () => session ? `  ${c.lavender}◆ ${session}${c.reset}` : "";
  console.log(`\n  ${c.bold}${c.mauve}templlm${c.reset}  ${c.dim}v${version} · talking to${c.reset} ${siteTag(site)}${sessionTag()}`);
  console.log(`  ${replHelp()}`);
  console.log(`  ${rule}\n`);

  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const setPrompt = () => rl.setPrompt(
    `${session ? `${c.lavender}${session}${c.reset} ` : ""}${SITES[site].color}${c.bold}${site} ${I.prompt}${c.reset} `);
  setPrompt();
  rl.prompt();

  // One line at a time: pasted or piped lines would otherwise all run at once
  let queue = Promise.resolve();
  rl.on("line", line => { queue = queue.then(() => handle(line)); });

  async function handle(line) {
    const input = line.trim();
    const cmd   = input.toLowerCase();
    if (!input) { rl.prompt(); return; }
    if (cmd === "/exit" || cmd === "exit" || cmd === "quit") { rl.close(); return; }
    if (cmd.startsWith("/") && ALIAS[cmd.slice(1)]) {
      site = ALIAS[cmd.slice(1)];
      const cont = session ? readSessions()[session]?.chats?.[site] : chats[site];
      console.log(`  ${c.dim}${I.prompt}${c.reset} ${siteTag(site)}${c.dim}${cont && !fresh[site] ? "  continuing your chat" : ""}${c.reset}`);
      setPrompt(); rl.prompt(); return;
    }
    if (cmd === "/new") {
      if (session) fresh[site] = true; else chats[site] = null;
      console.log(`  ${c.dim}${I.prompt} new ${SITES[site].name} chat${session ? ` in ◆ ${session}` : ""}${c.reset}`);
      rl.prompt(); return;
    }
    if (cmd === "/session" || cmd.startsWith("/session ")) {
      const name = input.slice(8).trim();
      if (!name) {
        console.log(`  ${c.dim}${session ? `session ◆ ${session}` : "no named session"} · /session <name> to use one · /session off${c.reset}`);
      } else if (name.toLowerCase() === "off") {
        session = null; chats = {};
        console.log(`  ${c.dim}${I.prompt} unnamed chat (not remembered after you exit)${c.reset}`);
      } else if (!SESSION_RE.test(name)) {
        console.log(`  ${c.yellow}${I.warn} session names: letters, digits, _ . - (up to 64)${c.reset}`);
      } else {
        session = name;
        const known = readSessions()[name];
        console.log(`  ${c.dim}${I.prompt}${c.reset} ${c.lavender}◆ ${name}${c.reset}  ${c.dim}${known
          ? `continuing: ${Object.keys(known.chats).map(k => SITES[k]?.name || k).join(", ")}`
          : "new session; its chats are remembered"}${c.reset}`);
      }
      setPrompt(); rl.prompt(); return;
    }
    if (cmd === "/help") { console.log(`  ${replHelp()}`); rl.prompt(); return; }
    if (cmd === "/usage") { printUsage(readUsage()); rl.prompt(); return; }
    if (/^\/\w+$/.test(cmd)) { console.log(`  ${c.yellow}${I.warn} unknown command ${input}${c.reset}  ${replHelp()}`); rl.prompt(); return; }

    try {
      const extra = session ? { session, ...(fresh[site] && { new_chat: true }) }
                  : chats[site] ? { chat_id: chats[site] } : { new_chat: true };
      const done = await streamResponse(site, input, extra);
      if (session) fresh[site] = false;
      else if (done.chat_id) chats[site] = done.chat_id;
    } catch (err) {
      fail(err.message);
    }
    console.log();
    rl.prompt();
  }

  rl.on("close", () => queue.then(() => {
    console.log(`\n  ${c.dim}bye ${I.prompt}${c.reset}\n`);
    process.exit(0);
  }));
}

// ── Help ──────────────────────────────────────────────────────────────────────

function showHelp() {
  const row  = (cmd, desc) => `    ${c.text}${cmd.padEnd(24)}${c.reset}${c.dim}${desc}${c.reset}`;
  const head = t => `\n  ${c.bold}${c.mauve}${t}${c.reset}`;
  console.log(`
  ${c.bold}${c.mauve}templlm${c.reset} ${c.dim}v${version}${c.reset}  ${c.subtext}ChatGPT and Claude in your terminal and on localhost${c.reset}
${head("Ask")}
${row('templlm "question"', "your default site, new chat")}
${row('templlm -c "question"', "Claude")}
${row('templlm -g "question"', "ChatGPT")}
${row("templlm", "full-screen chat: /resume /rename /clear /delete /new /docs · ? shortcuts · ! bash")}
${row('templlm -s my-app …', "named session: continue its chats (with a prompt, -c, -g, or chat)")}
${head("Manage & API")}
${row("templlm docs", "REST API endpoints, contracts & curl examples")}
${row("templlm init", "setup: Chrome, logins, default site")}
${row("templlm use <site>", "default site: chatgpt | claude")}
${row("templlm usage", "account limits  (-r to fetch fresh)")}
${row("templlm sessions", "named sessions  (sessions forget <name>)")}
${row("templlm status", "is it running? start or stop it")}
${row("templlm stop", "stop the server and templlm's Chrome")}
${row("templlm logs", "follow the server log")}
${head("Tips")}
    ${c.dim}${I.bullet} piping keeps plain markdown:${c.reset}  ${c.text}templlm -c "…" > notes.md${c.reset}
    ${c.dim}${I.bullet} prompt starting with "-"? use --:${c.reset}  ${c.text}templlm -- "-5°C in °F"${c.reset}
    ${c.dim}${I.bullet} Nerd Font icons:${c.reset}  ${c.text}$env:TEMPLLM_ICONS="nerd"${c.reset}

  ${c.dim}config ${HOME}  ·  API http://127.0.0.1:${PORT}/docs${c.reset}
`);
}

// ── Logs ──────────────────────────────────────────────────────────────────────

const LEVEL = { INFO: c.blue, WARNING: c.yellow, ERROR: c.red, DEBUG: c.dim };

// Colour one log line; drop Node's deprecation chatter from Playwright's driver
function logLine(l) {
  if (/DeprecationWarning|trace-deprecation/.test(l)) return null;
  const m = l.match(/^(\d{4}-\d\d-\d\d )(\d\d:\d\d:\d\d),\d+ \[(\w+)\] (\w+) \S+ (.*)$/);
  if (m) return `${c.dim}${m[2]}${c.reset} ${LEVEL[m[3]] || ""}${m[3].padEnd(7)}${c.reset} ${c.subtext}${m[4].padEnd(9)}${c.reset} ${m[3] === "INFO" ? c.text : LEVEL[m[3]]}${m[5]}${c.reset}`;
  const u = l.match(/^(INFO|WARNING|ERROR):\s+(.*)$/);   // uvicorn
  if (u) return `${c.dim}${"".padEnd(8)} ${u[1].padEnd(7)} uvicorn   ${u[2]}${c.reset}`;
  return l && `${c.dim}${l}${c.reset}`;
}

function tailLogs() {
  if (!fs.existsSync(LOG_FILE)) {
    console.log(`${c.dim}No log yet. It starts with the server: ask something first.${c.reset}`);
    return;
  }
  const show = text => text.split(/\r?\n/).map(logLine).filter(l => l != null).forEach(l => console.log(l));

  show(fs.readFileSync(LOG_FILE, "utf8"));
  let size = fs.statSync(LOG_FILE).size;
  console.log(`\n${c.surface}── ${c.reset}${c.dim}watching ${LOG_FILE}  (Ctrl+C to exit)${c.reset}`);

  const watcher = fs.watch(LOG_FILE, () => {
    try {
      const newSize = fs.statSync(LOG_FILE).size;
      if (newSize < size) size = 0;   // server restarted: the log was rewritten
      if (newSize <= size) return;
      const fd  = fs.openSync(LOG_FILE, "r");
      const buf = Buffer.alloc(newSize - size);
      fs.readSync(fd, buf, 0, buf.length, size);
      fs.closeSync(fd);
      show(buf.toString().replace(/\n$/, ""));
      size = newSize;
    } catch {}
  });

  process.on("SIGINT", () => { watcher.close(); process.exit(0); });
}

// ── Entry point ───────────────────────────────────────────────────────────────

// Common spellings of help that parseArgs would read as bundled short flags
const argv = process.argv.slice(2).map(a => /^(-help|-\?|\/\?|help)$/i.test(a) ? "--help" : a);

let opt, words;
try {
  ({ values: opt, positionals: words } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      claude:  { type: "boolean", short: "c" },
      gpt:     { type: "boolean", short: "g" },
      chatgpt: { type: "boolean" },
      refresh: { type: "boolean", short: "r" },
      session: { type: "string",  short: "s" },
      help:    { type: "boolean", short: "h" },
      version: { type: "boolean", short: "v" },
    },
  }));
} catch (e) {
  const bad = (e.message.match(/'([^']+)'/) || [])[1] || "";
  fail(`unknown option ${bad}`);
  console.error(`  ${c.dim}${I.info} see templlm --help · a prompt that starts with "-" goes after --:  templlm -- "-5 explained"${c.reset}`);
  process.exit(2);
}

if (opt.help)    { showHelp(); process.exit(0); }
if (opt.version) { console.log(`templlm v${version}`); process.exit(0); }

migrate();
const [cmd, ...rest] = words;
if (opt.claude && (opt.gpt || opt.chatgpt)) {
  fail("pick one site: -c (Claude) or -g (ChatGPT)");
  process.exit(2);
}
const site = opt.claude ? "claude" : opt.gpt || opt.chatgpt ? "chatgpt" : ALIAS[readEnv().PROVIDER] || "chatgpt";
if (opt.session != null && !SESSION_RE.test(opt.session)) {
  fail("session names: letters, digits, _ . - (up to 64, not starting with . or -)");
  process.exit(2);
}

const commands = {
  init:   () => require("../scripts/init.js"),
  setup:  () => require("../scripts/init.js"),
  status: () => require("../scripts/status.js").run(),
  stop:   async () => { await require("../scripts/status").stopAll(getMode()); process.exit(0); },
  logs:   () => tailLogs(),
  usage:  () => usage(opt.refresh),
  docs:   () => printApiDocs(),
  api:    () => printApiDocs(),
  sessions: () => sessionsCmd(rest[0], rest[1]),
  use:    () => {
    const s = ALIAS[(rest[0] || "").toLowerCase()];
    if (!s) { fail("usage: templlm use chatgpt|claude"); process.exit(2); }
    setEnv("PROVIDER", s);
    console.log(`${c.green}${I.ok}${c.reset} default site: ${siteTag(s)}  ${c.dim}(CLI now · POST /ask after the next server start)${c.reset}`);
  },
};

(async () => {
  try {
    if (commands[cmd]) return await commands[cmd]();

    // `templlm /gpt` etc. only mean something inside the chat; don't spend a message on them.
    // Git Bash rewrites a leading "/" into a Windows path (C:/Program Files/Git/gpt), so match that too.
    const slash = words.length === 1 && (cmd.match(/^\/(\w+)$/) || cmd.match(/^[A-Za-z]:[\\/].*[\\/](gpt|chatgpt|claude|new|usage|exit|help)$/i));
    if (slash) {
      const s = ALIAS[slash[1].toLowerCase()];
      console.error(`${c.yellow}${I.warn} /${slash[1]} works inside the chat.${c.reset}`);
      const direct = s ? `ask ${SITES[s].name} directly: templlm ${s === "claude" ? "-c" : "-g"} "question"  ·  `
                   : slash[1].toLowerCase() === "usage" ? "run: templlm usage  ·  " : "";
      console.error(`  ${c.dim}${I.info} ${direct}start the chat with: templlm${c.reset}`);
      process.exit(2);
    }

    if (!fs.existsSync(ENV_PATH)) {
      console.log(`\n  ${c.bold}${c.mauve}Welcome to templlm!${c.reset}`);
      console.log(`  Run ${c.text}templlm init${c.reset} first to set things up.\n`);
      process.exit(0);
    }
    await ensureBackend();
    const prompt = words.join(" ");
    if (prompt) await streamResponse(site, prompt, opt.session ? { session: opt.session, raw: true } : { new_chat: true, raw: true });
    else        await repl(site, opt.session);
  } catch (err) {
    fail(err.message);
    process.exit(1);
  }
})();
