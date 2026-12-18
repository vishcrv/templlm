#!/usr/bin/env node
"use strict";

const path     = require("path");
const readline = require("readline");
const { spawnSync } = require("child_process");
const { c, confirm } = require("./ui");
const { isPortOpen, getMode, ensureBrowser, CDP_PORT } = require("./browser");
const { startServer, PORT } = require("./deps");

const ROOT = path.join(__dirname, "..");

// Kill processes whose command line contains `text` (literal match, no shell).
function killMatching(text) {
  if (process.platform === "win32") {
    spawnSync("powershell.exe", [
      "-NoProfile", "-Command",
      "Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -and $_.CommandLine.Contains($env:TEMPLLM_KILL) } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }",
    ], { stdio: "ignore", env: { ...process.env, TEMPLLM_KILL: text } });
  } else {
    spawnSync("pkill", ["-f", "--", text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")], { stdio: "ignore" });
  }
}

const killServer  = () => killMatching(path.join(ROOT, "run.py"));
const killBrowser = () => killMatching(`--remote-debugging-port=${CDP_PORT}`);

async function stopAll(mode) {
  process.stdout.write(`${c.dim}Stopping server...${c.reset}`);
  killServer();
  for (let i = 0; i < 10; i++) {
    if (!(await isPortOpen(PORT))) { process.stdout.write(` ${c.green}✓${c.reset}\n`); break; }
    await new Promise(r => setTimeout(r, 500));
  }
  if (mode === "cdp") {
    process.stdout.write(`${c.dim}Stopping browser...${c.reset}`);
    killBrowser();
    process.stdout.write(` ${c.green}✓${c.reset}\n`);
  }
}

async function run() {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });

  const mode      = getMode();
  const serverUp  = await isPortOpen(PORT);
  const browserUp = mode === "cdp" ? await isPortOpen(CDP_PORT) : true;
  const active    = serverUp && browserUp;

  console.log(`\n${c.bold}templlm status${c.reset}  ${c.dim}(mode: ${mode})${c.reset}`);

  if (active) {
    console.log(`API: ${c.green}● ACTIVE${c.reset}`);
    if (mode === "cdp") {
      console.log(`  ${c.dim}server :${PORT} ✓   browser CDP :${CDP_PORT} ✓${c.reset}`);
    } else {
      console.log(`  ${c.dim}server :${PORT} ✓${c.reset}`);
    }
    console.log();

    const turnOff = await confirm(rl, "Turn it off?", false);
    rl.close();
    if (turnOff) await stopAll(mode);
    return;

  } else if (serverUp && !browserUp) {
    console.log(`API: ${c.yellow}◑ PARTIAL${c.reset}  ${c.dim}(server up, browser missing on :${CDP_PORT})${c.reset}\n`);

    const fix = await confirm(rl, "Start the browser?", true);
    rl.close();
    if (fix) {
      const ok = await ensureBrowser();
      if (ok) {
        console.log(`${c.green}✓ Browser started. API is now ACTIVE.${c.reset}`);
        _supervisor(mode);
      } else {
        console.log(`${c.red}✗ Could not start browser. Run \`templlm init\` to reconfigure.${c.reset}`);
      }
    }
    return;

  } else {
    console.log(`API: ${c.dim}○ DOWN${c.reset}\n`);

    const turnOn = await confirm(rl, "Start it?", true);
    rl.close();
    if (!turnOn) { console.log(`${c.dim}Stayed off.${c.reset}`); return; }

    if (mode === "cdp") {
      const browserOk = await ensureBrowser();
      if (!browserOk) {
        console.log(`${c.red}Chrome not found. Run \`templlm init\` to configure.${c.reset}`);
        return;
      }
    }
    const serverOk = await startServer();
    if (!serverOk) {
      if (mode === "cdp") killBrowser();
      return;
    }
    console.log(`\n${c.green}● API is ACTIVE${c.reset}`);
    _supervisor(mode);
  }
}

function _supervisor(mode) {
  console.log(`${c.dim}[Supervisor] Monitoring... Ctrl+C to stop.${c.reset}`);
  setInterval(async () => {
    const sUp = await isPortOpen(PORT);
    const bUp = mode === "cdp" ? await isPortOpen(CDP_PORT) : true;
    if (!sUp || !bUp) {
      console.log(`\n${c.red}${!bUp ? "Browser" : "Server"} went down — shutting everything off.${c.reset}`);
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
