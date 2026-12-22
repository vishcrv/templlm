#!/usr/bin/env node
"use strict";

const readline = require("readline");
const { detectPython } = require("./python");
const { detectChrome, ensureBrowser, openTab, isPortOpen, CDP_PORT } = require("./browser");
const { ensureDeps, startServer, api, PORT } = require("./deps");
const { killServer } = require("./status");
const { HOME, migrate, profileDir, readEnv, setEnv } = require("./home");
const { c, I, LOGO, prompt, confirm, spinner } = require("./ui");

const CDP_URL = `http://127.0.0.1:${CDP_PORT}`;
const SITES   = [
  { id: "chatgpt", name: "ChatGPT", login: "https://chatgpt.com/" },
  { id: "claude",  name: "Claude",  login: "https://claude.ai/login" },
];

const ok    = `${c.green}${I.ok}${c.reset}`;
const warn  = `${c.yellow}${I.warn}${c.reset}`;
const err   = `${c.red}${I.err}${c.reset}`;
const arrow = `${c.accent}${I.prompt}${c.reset}`;

async function choose(rl, question, options, def = 0) {
  console.log(`\n${c.bold}${question}${c.reset}`);
  options.forEach((o, i) => console.log(`  ${c.cyan}${i + 1}${c.reset}  ${o}`));
  while (true) {
    const ans = (await prompt(rl, `\n${arrow} ${c.dim}[${def + 1}]${c.reset} `)).trim();
    if (!ans) return def;
    const n = parseInt(ans, 10);
    if (n >= 1 && n <= options.length) return n - 1;
    console.log(`${warn}  Enter a number between 1 and ${options.length}`);
  }
}

const step = (n, text) => console.log(`\n  ${c.bold}${c.accent}${n}.${c.reset} ${c.bold}${c.text}${text}${c.reset}`);

async function run() {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  rl.on("close", () => process.exit(0));
  migrate();

  console.log(`\n${LOGO.map(l => `  ${l}`).join("\n")}\n\n  ${c.dim}setup · ${HOME}${c.reset}`);

  // ── 1. Python + packages (installed now so the first prompt is fast) ──
  step(1, "Python");
  const py = detectPython();
  if (!py) {
    console.log(`${err}  Python 3.10+ not found. Install it: https://python.org/downloads`);
    console.log(`   Then re-run: ${c.cyan}templlm init${c.reset}`);
    rl.close(); return;
  }
  console.log(`${ok}  Python ${py.version} ${c.dim}(${py.bin})${c.reset}`);
  if (!ensureDeps(py.bin)) { rl.close(); return; }
  console.log(`${ok}  Python packages + Playwright Chromium installed`);

  // ── 2. Browser + logins ──
  step(2, "Browser");
  const modeIdx = await choose(rl, "How should templlm reach the chat sites?", [
    `${c.bold}Your Chrome${c.reset} ${c.dim}(recommended)${c.reset}  templlm's own Chrome window, you log in once`,
    `${c.bold}Headless${c.reset}                    Playwright Chromium with a saved session.json`,
  ]);

  if (modeIdx === 0) {
    const chrome = detectChrome();
    if (!chrome) {
      console.log(`  ${err}  Chrome not found. Install it: https://google.com/chrome`);
      rl.close(); return;
    }
    console.log(`\n  ${c.dim}${I.info} templlm will open its own Chrome window (CDP) so you can log in${c.reset}`);
    console.log(`  ${c.dim}  to ChatGPT and/or Claude. Your logins stay saved for future runs.${c.reset}\n`);
    if (!(await confirm(rl, "  Open templlm's Chrome window now to log in?", true))) {
      console.log(`  ${warn}  Setup paused. Re-run ${c.cyan}templlm init${c.reset} when ready to log in.`);
      rl.close(); return;
    }
    if (!(await ensureBrowser({ visible: true }))) {
      console.log(`  ${err}  Could not start Chrome. Start it yourself, then re-run init:`);
      console.log(`     ${c.cyan}"${chrome}" --remote-debugging-port=${CDP_PORT} --user-data-dir="${profileDir()}"${c.reset}`);
      rl.close(); return;
    }
    setEnv("CDP_URL", CDP_URL);
    for (const s of SITES) await openTab(s.login);
    console.log(`  ${ok}  Chrome is open with ChatGPT and Claude tabs ${c.dim}(profile: ${profileDir()})${c.reset}`);
    console.log(`  ${c.dim}   Log in to one or both in that window, then come back here.${c.reset}`);
    await prompt(rl, `\n  ${c.bold}Press Enter once you've logged in...${c.reset} `);
  } else {
    setEnv("CDP_URL", "");
    console.log(`${ok}  Headless mode. templlm never logs in by itself: it needs a`);
    console.log(`   Playwright storage-state file at ${c.cyan}${readEnv().SESSION_FILE || HOME + "/session.json"}${c.reset}`);
  }

  // ── 3. Check logins with a fresh server (it reads .env at start) ──
  step(3, "Checking logins");
  if (await isPortOpen(PORT)) {
    killServer();
    for (let i = 0; i < 20 && await isPortOpen(PORT); i++) await new Promise(r => setTimeout(r, 250));
  }
  if (!(await startServer())) { rl.close(); return; }
  let ready;
  while (true) {
    const spin = spinner("checking ChatGPT & Claude logins");
    let health;
    try { health = await api("GET", "/health?check_login=true"); } finally { spin.stop(); }
    ready = SITES.filter(s => health.sites?.[s.id]?.logged_in);
    for (const s of SITES) {
      const why = (health.sites?.[s.id]?.error || "").split(/ — |\. /)[0];
      console.log(ready.includes(s) ? `  ${ok}  ${s.name} logged in` : `  ${err}  ${why || `${s.name} not logged in`}`);
    }
    if (ready.length === SITES.length || !(await confirm(rl, "\n  Fix that in the Chrome window and check again?", true))) break;
  }

  // ── 4. Default site ──
  step(4, "Default site");
  if (!ready.length) {
    console.log(`${warn}  No site is logged in yet. Log in, then run ${c.cyan}templlm init${c.reset} again.`);
    rl.close(); return;
  }
  const current = readEnv().PROVIDER;
  const pick    = ready.length === 1 ? ready[0] : ready[await choose(rl,
    "Which site should plain `templlm \"...\"` and POST /ask use?",
    ready.map(s => s.name), Math.max(0, ready.findIndex(s => s.id === current)))];
  setEnv("PROVIDER", pick.id);
  console.log(`${ok}  Default: ${pick.name}  ${c.dim}(change any time: templlm use chatgpt|claude)${c.reset}`);

  console.log(`\n${c.green}${c.bold}✓ Setup complete${c.reset}\n`);
  console.log(`  ${c.cyan}templlm "hello"${c.reset}        ask ${pick.name}`);
  if (ready.length > 1) {
    console.log(`  ${c.cyan}templlm -c "hello"${c.reset}     ask Claude   ${c.dim}(-g for ChatGPT)${c.reset}`);
  }
  console.log(`  ${c.cyan}templlm${c.reset}                chat  ${c.dim}(/claude, /gpt to switch)${c.reset}`);
  console.log(`  ${c.cyan}templlm usage${c.reset}          account limits\n`);
  rl.close();
}

run().catch(e => { console.error(e.message); process.exit(1); });
