#!/usr/bin/env node
"use strict";

const { execSync } = require("child_process");
const readline = require("readline");
const path     = require("path");
const fs       = require("fs");
const { detectPython } = require("./python");
const { detectChrome, ensureBrowser, isPortOpen, CDP_PORT, CDP_PROFILE } = require("./browser");
const { PORT } = require("./deps");
const { killServer } = require("./status");
const { c, prompt, confirm } = require("./ui");

const ROOT     = path.join(__dirname, "..");
const ENV_PATH = path.join(ROOT, ".env");
const CDP_URL  = `http://127.0.0.1:${CDP_PORT}`;
const SITES    = [
  { id: "chatgpt", name: "ChatGPT", host: "chatgpt.com" },
  { id: "claude",  name: "Claude",  host: "claude.ai" },
];

const ok    = `${c.green}✓${c.reset}`;
const warn  = `${c.yellow}!${c.reset}`;
const err   = `${c.red}✗${c.reset}`;
const arrow = `${c.cyan}›${c.reset}`;

// ── Readline helper ───────────────────────────────────────────────────────────
async function choose(rl, question, options) {
  console.log(`\n${c.bold}${question}${c.reset}`);
  options.forEach((o, i) => console.log(`  ${c.cyan}${i + 1}${c.reset}  ${o}`));
  while (true) {
    const ans = (await prompt(rl, `\n${arrow} `)).trim();
    const n   = parseInt(ans, 10);
    if (n >= 1 && n <= options.length) return n - 1;
    console.log(`${warn}  Enter a number between 1 and ${options.length}`);
  }
}

// Set KEY=value in .env, replacing an existing line or appending one
function setEnv(key, value) {
  let env = fs.existsSync(ENV_PATH) ? fs.readFileSync(ENV_PATH, "utf8") : "";
  const line = `${key}=${value}`;
  const re   = new RegExp(`^${key}=.*$`, "m");
  env = re.test(env) ? env.replace(re, line) : `${env}${env && !env.endsWith("\n") ? "\n" : ""}${line}\n`;
  fs.writeFileSync(ENV_PATH, env);
}

// ── Main wizard ───────────────────────────────────────────────────────────────
async function run() {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  rl.on("close", () => process.exit(0));

  console.log(`\n${c.bold}${c.cyan}┌────────────────────────────────────────┐${c.reset}`);
  console.log(`${c.bold}${c.cyan}│          templlm  ·  setup wizard       │${c.reset}`);
  console.log(`${c.bold}${c.cyan}└────────────────────────────────────────┘${c.reset}\n`);

  // ── Python ──
  const py = detectPython();
  if (py) {
    console.log(`${c.dim}Python:${c.reset}       ${ok} ${py.version}  ${c.dim}(${py.bin})${c.reset}`);
    try {
      execSync(`${py.bin} -m pip --version`, { stdio: "ignore" });
    } catch {
      console.log(`${c.yellow}Installing pip...${c.reset}`);
      execSync(`${py.bin} -m ensurepip --upgrade`, { stdio: "inherit" });
    }
  } else {
    console.log(`${c.dim}Python:${c.reset}       ${err} not found`);
    console.log(`\n${c.yellow}Install Python 3.8+ first:${c.reset} https://python.org/downloads`);
    console.log(`\nThen re-run: ${c.cyan}templlm init${c.reset}`);
    rl.close(); return;
  }

  // ── Chat site ──
  const site = SITES[await choose(rl, "Which chat site?",
    SITES.map(s => `${c.bold}${s.name}${c.reset}  ${c.dim}${s.host}${c.reset}`))];
  setEnv("PROVIDER", site.id);
  console.log(`\n${ok}  .env updated — PROVIDER=${site.id}`);

  // ── Connection mode ──
  const modeIdx = await choose(rl,
    "Which connection mode?",
    [
      `${c.bold}Mode A — CDP${c.reset}  ${c.dim}(recommended)${c.reset}  Connect to your own Chrome with an active session`,
      `${c.bold}Mode B — Headless${c.reset}               Playwright launches Chromium in the background`,
    ]
  );

  if (modeIdx === 0) {
    // ── Mode A ──
    const chrome = detectChrome();
    if (chrome) {
      console.log(`\n${ok}  Chrome found: ${c.dim}${chrome}${c.reset}`);
    } else {
      console.log(`\n${warn}  Chrome not found.`);
      console.log(`${c.yellow}Install it:${c.reset} https://google.com/chrome`);

      const cont = await confirm(rl, "\nContinue anyway?", false);
      if (!cont) { rl.close(); return; }
    }

    console.log(`\n${c.bold}Step 1 — Opening Chrome with remote debugging...${c.reset}`);
    if (await ensureBrowser()) {
      console.log(`${ok}  Chrome launched with CDP on port ${CDP_PORT}`);
      console.log(`\n${c.dim}A Chrome window should have opened.${c.reset}`);
    } else {
      console.log(`${warn}  Could not auto-launch Chrome. Start it yourself with:\n`);
      console.log(`  ${c.cyan}<chrome> --remote-debugging-port=${CDP_PORT} --user-data-dir="${CDP_PROFILE}"${c.reset}`);
    }
    console.log(`\n${c.dim}Log in to ${site.name} (${site.host}) in that window, then come back here.${c.reset}`);

    await confirm(rl, "\nDone logging in?");

    setEnv("CDP_URL", CDP_URL);
    console.log(`\n${ok}  .env updated — CDP_URL=${CDP_URL}`);

  } else {
    // ── Mode B ──
    console.log(`\n${ok}  Mode B selected — no Chrome needed.`);
    console.log(`${c.dim}Playwright will manage its own Chromium browser.${c.reset}`);

    setEnv("CDP_URL", "");
    console.log(`${ok}  .env updated — CDP_URL cleared`);

    console.log(`${c.dim}Mode B never logs in: it needs a valid session.json (SESSION_FILE) for ${site.host}.${c.reset}`);
  }

  // A running server keeps its old PROVIDER/CDP_URL; the next prompt restarts it
  if (await isPortOpen(PORT)) killServer();

  console.log(`\n${c.green}${c.bold}✓ Setup complete!${c.reset}`);
  console.log(`\n${c.bold}Try it:${c.reset}`);
  console.log(`  ${c.cyan}templlm "hello"${c.reset}       one-shot prompt`);
  console.log(`  ${c.cyan}templlm${c.reset}               interactive chat\n`);
  console.log(`${c.dim}The server starts automatically — no extra steps needed.${c.reset}\n`);

  rl.close();
}

run().catch(e => { console.error(e.message); process.exit(1); });
