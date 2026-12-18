#!/usr/bin/env node
"use strict";

const fs       = require("fs");
const readline = require("readline");
const { parseArgs } = require("util");
const { c }    = require("../scripts/ui");
const { isPortOpen, getMode, ensureBrowser } = require("../scripts/browser");
const { startServer, api, PORT } = require("../scripts/deps");
const { ENV_PATH, LOG_FILE, USAGE_FILE, migrate, readEnv, setEnv } = require("../scripts/home");
const { version } = require("../package.json");

const SITES = { chatgpt: "ChatGPT", claude: "Claude" };
const ALIAS = { gpt: "chatgpt", chatgpt: "chatgpt", claude: "claude" };

// ── Server management ─────────────────────────────────────────────────────────

async function ensureBackend() {
  if (getMode() === "cdp" && !(await ensureBrowser())) {
    console.error(`${c.red}Chrome not found or won't start.${c.reset} Run \`templlm init\` to reconfigure.`);
    process.exit(1);
  }
  if (!(await isPortOpen(PORT)) && !(await startServer())) process.exit(1);
}

// ── Streaming response ────────────────────────────────────────────────────────

// Prints the answer as it streams; resolves with the `done` event (chat_id, full_response)
async function streamResponse(site, prompt, extra) {
  const res = await api("POST", `/${site}/ask/stream`, { prompt, ...extra }, { json: false });
  let event = "";
  let buf   = "";

  return new Promise((resolve, reject) => {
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

        if      (event === "message") process.stdout.write(data.delta ?? "");
        else if (event === "done")    { process.stdout.write("\n"); resolve(data); }
        else if (event === "error")   reject(new Error(data.error || "Server error"));
      }
    });

    res.on("end", () => resolve({}));
    res.on("error", reject);
  });
}

// ── Usage ─────────────────────────────────────────────────────────────────────

function fmtIn(iso) {
  const ms = Date.parse(iso) - Date.now();
  if (!(ms > 0)) return "";
  const m = Math.round(ms / 60000), d = Math.floor(m / 1440), h = Math.floor(m % 1440 / 60);
  return "resets in " + (d ? `${d}d ${h}h` : h ? `${h}h ${m % 60}m` : `${m}m`);
}

function fmtAgo(iso) {
  const m = Math.round((Date.now() - Date.parse(iso)) / 60000);
  return !iso ? "never" : m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`;
}

function printUsage(data) {
  for (const [site, name] of Object.entries(SITES)) {
    const u = data[site] || {};
    const tags = [u.plan && `plan: ${u.plan}`, u.status, `updated ${fmtAgo(u.updated_at)}`].filter(Boolean);
    console.log(`\n${c.bold}${name}${c.reset}  ${c.dim}${tags.join(" · ")}${c.reset}`);
    if (u.error) console.log(`  ${c.red}${u.error.split("\n")[0]}${c.reset}`);
    const limits = Object.entries(u.limits || {});
    if (!limits.length) console.log(`  ${c.dim}no data yet: send it a prompt, or run templlm usage --refresh${c.reset}`);
    for (const [k, v] of limits) {
      let amount;
      if (v.used_percent != null) {
        const pct  = Math.max(0, Math.min(100, v.used_percent));
        const col  = pct >= 90 ? c.red : pct >= 70 ? c.yellow : c.green;
        const fill = Math.round(pct / 10);
        amount = `${col}${"█".repeat(fill)}${c.dim}${"░".repeat(10 - fill)}${c.reset} ${String(pct).padStart(5)}% used`;
      } else {
        amount = `${String(v.remaining ?? "?").padStart(16)} left`;
      }
      console.log(`  ${k.padEnd(20)} ${amount}  ${c.dim}${fmtIn(v.resets_at)}${c.reset}`);
    }
    if (u.model_limits) console.log(`  ${c.dim}model limits: ${JSON.stringify(u.model_limits)}${c.reset}`);
  }
  console.log();
}

async function usage(refresh) {
  if (!refresh) {
    let data = {};
    try { data = JSON.parse(fs.readFileSync(USAGE_FILE, "utf8")); } catch {}
    return printUsage(data);
  }
  await ensureBackend();
  process.stderr.write(`${c.dim}Fetching account limits...${c.reset}\n`);
  printUsage(await api("GET", "/usage?refresh=true"));
}

// ── Interactive REPL ──────────────────────────────────────────────────────────

const REPL_HELP = `${c.dim}/gpt /claude switch site · /new fresh chat · /usage limits · /exit${c.reset}`;

async function repl(startSite) {
  let site    = startSite;
  const chats = {};   // site → chat_id, so this session never continues another project's chat

  console.log(`${c.bold}${c.cyan}templlm${c.reset} ${c.dim}— talking to ${SITES[site]}${c.reset}  ${REPL_HELP}\n`);
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const setPrompt = () => rl.setPrompt(`${c.green}${site} ›${c.reset} `);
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
    if (ALIAS[cmd.slice(1)] && cmd.startsWith("/")) {
      site = ALIAS[cmd.slice(1)];
      console.log(`${c.dim}→ ${SITES[site]}${chats[site] ? " (continuing your chat)" : ""}${c.reset}`);
      setPrompt(); rl.prompt(); return;
    }
    if (cmd === "/new")   { chats[site] = null; console.log(`${c.dim}→ new ${SITES[site]} chat${c.reset}`); rl.prompt(); return; }
    if (cmd === "/help")  { console.log(REPL_HELP); rl.prompt(); return; }

    try {
      if (cmd === "/usage") {
        let data = {};
        try { data = JSON.parse(fs.readFileSync(USAGE_FILE, "utf8")); } catch {}
        printUsage(data);
      } else {
        process.stdout.write(`\n${c.cyan}`);
        const done = await streamResponse(site, input, chats[site] ? { chat_id: chats[site] } : { new_chat: true });
        if (done.chat_id) chats[site] = done.chat_id;
        process.stdout.write(`${c.reset}\n`);
      }
    } catch (err) {
      console.error(`\n${c.red}Error: ${err.message}${c.reset}\n`);
    }
    rl.prompt();
  }

  rl.on("close", () => queue.then(() => {
    console.log(`\n${c.dim}Bye!${c.reset}`);
    process.exit(0);
  }));
}

// ── Help ──────────────────────────────────────────────────────────────────────

function showHelp() {
  console.log(`
${c.bold}${c.cyan}templlm${c.reset} v${version} — ChatGPT and Claude in your terminal and on localhost

${c.bold}Prompts:${c.reset}
  ${c.cyan}templlm "prompt"${c.reset}          ask your default site (new chat)
  ${c.cyan}templlm -c "prompt"${c.reset}       ask Claude      ${c.dim}(--claude)${c.reset}
  ${c.cyan}templlm -g "prompt"${c.reset}       ask ChatGPT     ${c.dim}(--gpt)${c.reset}
  ${c.cyan}templlm${c.reset}                   interactive chat ${c.dim}(/gpt /claude /new /usage /exit)${c.reset}

${c.bold}Setup & server:${c.reset}
  ${c.cyan}templlm init${c.reset}              setup wizard: Chrome, logins, default site
  ${c.cyan}templlm use <site>${c.reset}        set the default site (chatgpt | claude)
  ${c.cyan}templlm usage${c.reset}             account limits for both sites ${c.dim}(-r / --refresh to fetch now)${c.reset}
  ${c.cyan}templlm status${c.reset}            check the server, start or stop it
  ${c.cyan}templlm stop${c.reset}              stop the server and templlm's Chrome
  ${c.cyan}templlm logs${c.reset}              follow the server log

  ${c.cyan}-v, --version${c.reset}  ${c.cyan}-h, --help${c.reset}

${c.dim}Config, Chrome profile, log and usage live in ${ENV_PATH.replace(/[\\/]\.env$/, "")}
API: http://127.0.0.1:${PORT}/docs  ·  /chatgpt/ask  /claude/ask  /usage${c.reset}
`);
}

// ── Logs ──────────────────────────────────────────────────────────────────────

function tailLogs() {
  if (!fs.existsSync(LOG_FILE)) {
    console.log(`${c.dim}No log file found. Start the server first.${c.reset}`);
    return;
  }

  process.stdout.write(fs.readFileSync(LOG_FILE, "utf8"));

  let size = fs.statSync(LOG_FILE).size;
  console.log(`\n${c.dim}─── watching for new output (Ctrl+C to exit) ───${c.reset}`);

  const watcher = fs.watch(LOG_FILE, () => {
    try {
      const newSize = fs.statSync(LOG_FILE).size;
      if (newSize <= size) return;
      const fd  = fs.openSync(LOG_FILE, "r");
      const buf = Buffer.alloc(newSize - size);
      fs.readSync(fd, buf, 0, buf.length, size);
      fs.closeSync(fd);
      process.stdout.write(buf.toString());
      size = newSize;
    } catch {}
  });

  process.on("SIGINT", () => { watcher.close(); process.exit(0); });
}

// ── Entry point ───────────────────────────────────────────────────────────────

let opt, words;
try {
  ({ values: opt, positionals: words } = parseArgs({
    allowPositionals: true,
    options: {
      claude:  { type: "boolean", short: "c" },
      gpt:     { type: "boolean", short: "g" },
      chatgpt: { type: "boolean" },
      refresh: { type: "boolean", short: "r" },
      help:    { type: "boolean", short: "h" },
      version: { type: "boolean", short: "v" },
    },
  }));
} catch (e) {
  console.error(`${c.red}${e.message}${c.reset}\nA prompt that starts with "-" goes after --:  templlm -- "-1 explained"`);
  process.exit(2);
}

if (opt.help)    { showHelp(); process.exit(0); }
if (opt.version) { console.log(`templlm v${version}`); process.exit(0); }

migrate();
const [cmd, ...rest] = words;
const wantClaude = opt.claude, wantGpt = opt.gpt || opt.chatgpt;
if (wantClaude && wantGpt) {
  console.error(`${c.red}Pick one site: -c (Claude) or -g (ChatGPT).${c.reset}`);
  process.exit(2);
}
const site = wantClaude ? "claude" : wantGpt ? "chatgpt" : ALIAS[readEnv().PROVIDER] || "chatgpt";

const commands = {
  init:   () => require("../scripts/init.js"),
  setup:  () => require("../scripts/init.js"),
  status: () => require("../scripts/status.js").run(),
  stop:   async () => { await require("../scripts/status").stopAll(getMode()); process.exit(0); },
  logs:   () => tailLogs(),
  usage:  () => usage(opt.refresh),
  use:    () => {
    const s = ALIAS[(rest[0] || "").toLowerCase()];
    if (!s) { console.error(`Usage: templlm use chatgpt|claude`); process.exit(2); }
    setEnv("PROVIDER", s);
    console.log(`${c.green}✓${c.reset} Default site: ${SITES[s]}  ${c.dim}(CLI now; POST /ask after the next server start)${c.reset}`);
  },
};

(async () => {
  try {
    if (commands[cmd]) return await commands[cmd]();

    if (!fs.existsSync(ENV_PATH)) {
      console.log(`\n${c.bold}Welcome to templlm!${c.reset}`);
      console.log(`Run ${c.cyan}templlm init${c.reset} first to set things up.\n`);
      process.exit(0);
    }
    await ensureBackend();
    const prompt = words.join(" ");
    if (prompt) await streamResponse(site, prompt, { new_chat: true });
    else        await repl(site);
  } catch (err) {
    console.error(`${c.red}Error: ${err.message}${c.reset}`);
    process.exit(1);
  }
})();
