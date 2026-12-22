#!/usr/bin/env node
"use strict";

const path     = require("path");
const readline = require("readline");
const { spawnSync } = require("child_process");
const { c, I, SITES, confirm } = require("./ui");
const { isPortOpen, getMode, ensureBrowser, CDP_PORT } = require("./browser");
const { startServer, api, PORT } = require("./deps");

const ROOT = path.join(__dirname, "..");

// Kill processes whose command line contains `text` (literal match, no shell).
// Case-insensitive on Windows: the same run.py can be started as ...\tempLLM\ or ...\templlm\.
function killMatching(text) {
  if (process.platform === "win32") {
    spawnSync("powershell.exe", [
      "-NoProfile", "-Command",
      "Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -and $_.CommandLine.ToLower().Contains($env:TEMPLLM_KILL.ToLower()) } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }",
    ], { stdio: "ignore", env: { ...process.env, TEMPLLM_KILL: text } });
  } else {
    spawnSync("pkill", ["-f", "--", text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")], { stdio: "ignore" });
  }
}

const killServer  = () => killMatching(path.join(ROOT, "run.py"));
const killBrowser = () => killMatching(`--remote-debugging-port=${CDP_PORT}`);

async function stopAll(mode) {
  process.stdout.write(`  ${c.dim}stopping server${c.reset}`);
  killServer();
  for (let i = 0; i < 10; i++) {
    if (!(await isPortOpen(PORT))) break;
    await new Promise(r => setTimeout(r, 500));
  }
  process.stdout.write(await isPortOpen(PORT)
    ? `  ${c.yellow}${I.warn} port ${PORT} is still in use by another program${c.reset}\n`
    : `  ${c.green}${I.ok}${c.reset}\n`);
  if (mode === "cdp") {
    process.stdout.write(`  ${c.dim}stopping Chrome${c.reset}`);
    killBrowser();
    process.stdout.write(`  ${c.green}${I.ok}${c.reset}\n`);
  }
}

const row = (on, label, colour, detail) =>
  console.log(`    ${on ? c.green + "●" : c.surface + "○"}${c.reset} ${colour}${label.padEnd(9)}${c.reset} ${c.dim}${detail}${c.reset}`);

async function run() {
  const mode      = getMode();
  const serverUp  = await isPortOpen(PORT);
  const browserUp = mode === "cdp" ? await isPortOpen(CDP_PORT) : true;
  const active    = serverUp && browserUp;

  console.log(`\n  ${c.bold}${c.accent}templlm${c.reset}  ${c.dim}${mode === "cdp" ? "your Chrome (CDP)" : "headless Chromium"}${c.reset}\n`);
  row(serverUp, "server", c.text, serverUp ? `http://127.0.0.1:${PORT}` : "not running");
  if (mode === "cdp") row(browserUp, "chrome", c.text, browserUp ? `CDP :${CDP_PORT}` : "not running");
  if (serverUp) {
    try {
      const h = await api("GET", "/health");
      for (const [k, s] of Object.entries(h.sites || {})) {
        const def = h.default_provider === k ? `  ${c.accent}default${c.reset}` : "";
        row(s.tab_open, SITES[k].name, SITES[k].color, (s.tab_open ? "tab open" : "opens on first use") + def);
      }
    } catch {}
  }
  console.log();

  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });

  if (active) {
    const turnOff = await confirm(rl, "  Turn it off?", false);
    rl.close();
    if (turnOff) await stopAll(mode);
    return;

  } else if (serverUp && !browserUp) {
    console.log(`  ${c.yellow}${I.warn} the server is up but templlm's Chrome is not${c.reset}\n`);
    const fix = await confirm(rl, "  Start Chrome?", true);
    rl.close();
    if (fix) {
      if (await ensureBrowser()) {
        console.log(`  ${c.green}${I.ok} Chrome started, all running${c.reset}`);
        _supervisor(mode);
      } else {
        console.log(`  ${c.red}${I.err} could not start Chrome${c.reset}  ${c.dim}run templlm init to reconfigure${c.reset}`);
      }
    }
    return;

  } else {
    const turnOn = await confirm(rl, "  Start it?", true);
    rl.close();
    if (!turnOn) { console.log(`  ${c.dim}stayed off${c.reset}`); return; }

    if (mode === "cdp" && !(await ensureBrowser())) {
      console.log(`  ${c.red}${I.err} Chrome not found${c.reset}  ${c.dim}run templlm init to configure${c.reset}`);
      return;
    }
    if (!(await startServer())) {
      if (mode === "cdp") killBrowser();
      return;
    }
    console.log(`  ${c.green}${I.ok} templlm is running${c.reset}`);
    _supervisor(mode);
  }
}

function _supervisor(mode) {
  console.log(`  ${c.dim}watching it; Ctrl+C to stop watching (templlm keeps running)${c.reset}`);
  setInterval(async () => {
    const sUp = await isPortOpen(PORT);
    const bUp = mode === "cdp" ? await isPortOpen(CDP_PORT) : true;
    if (!sUp || !bUp) {
      console.log(`\n  ${c.red}${I.err} ${!bUp ? "Chrome" : "the server"} went down, shutting everything off${c.reset}`);
      await stopAll(mode);
      process.exit(1);
    }
  }, 3000);
}

module.exports = { killServer, killBrowser, stopAll, run };

// Auto-run when invoked directly (templlm status)
if (require.main === module) {
  run().catch(e => { console.error(e.message); process.exit(1); });
}
