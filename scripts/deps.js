"use strict";

const { execSync, spawn } = require("child_process");
const http = require("http");
const path = require("path");
const fs   = require("fs");
const { c, I, spinner } = require("./ui");
const { detectPython } = require("./python");
const { isPortOpen }   = require("./browser");
const { LOG_FILE }     = require("./home");

const ROOT     = path.join(__dirname, "..");
const HOST     = "127.0.0.1";
const PORT     = 8000;

/**
 * Ensure fastapi, uvicorn, playwright are installed.
 * Returns false on failure (caller decides whether to exit).
 * @param {string} python - python binary name
 */
function ensureDeps(python) {
  try {
    execSync(`${python} -c "import fastapi, uvicorn, playwright"`,
      { stdio: "pipe", cwd: ROOT, timeout: 10000 });
    return true; // already installed
  } catch {}

  console.log(`${c.yellow}First run — installing dependencies...${c.reset}`);
  try {
    try {
      execSync(`${python} -m pip --version`, { stdio: "ignore" });
    } catch {
      console.log(`${c.yellow}Installing pip...${c.reset}`);
      execSync(`${python} -m ensurepip --upgrade`, { stdio: "inherit" });
    }
    execSync(
      `${python} -m pip install -r requirements.txt --quiet`,
      { stdio: "inherit", cwd: ROOT, timeout: 300000 }
    );
    console.log(`${c.yellow}Installing browser (chromium)...${c.reset}`);
    execSync(
      `${python} -m playwright install chromium`,
      { stdio: "inherit", cwd: ROOT, timeout: 300000 }
    );
    return true;
  } catch {
    console.error(`${c.red}Dependency install failed.${c.reset} Run manually:`);
    console.error(`  ${python} -m pip install -r requirements.txt`);
    console.error(`  ${python} -m playwright install chromium`);
    return false;
  }
}

/**
 * Spawn `python run.py` detached, logging to LOG_FILE, and wait for the port.
 * Prints the log tail and returns false on failure.
 */
async function startServer() {
  const runPy = path.join(ROOT, "run.py");
  if (!fs.existsSync(runPy)) {
    console.error(`${c.red}Error:${c.reset} run.py not found. Reinstall: npm install -g templlm`);
    return false;
  }

  const python = (detectPython() || {}).bin || "python";
  if (!ensureDeps(python)) return false;

  const logFd = fs.openSync(LOG_FILE, "w");
  const child = spawn(python, [runPy], {
    detached:    true,
    stdio:       ["ignore", logFd, logFd],
    cwd:         ROOT,
    windowsHide: true,
    // UTF-8 log on Windows too (else "—" lands as cp1252 bytes); Playwright's Node
    // driver inherits this env, so its deprecation warnings stay out of the log
    env:         { ...process.env, PYTHONUTF8: "1", PYTHONIOENCODING: "utf-8", NODE_NO_WARNINGS: "1" },
  });
  child.unref();
  fs.closeSync(logFd);

  // uvicorn binds the port only after app startup, so open port == ready
  const spin = spinner("starting templlm");
  let ready = false;
  for (let i = 0; i < 180 && !ready; i++) {
    await new Promise(r => setTimeout(r, 500));
    ready = await isPortOpen(PORT);
  }
  spin.stop();
  if (ready) return true;

  console.error(`${c.red}${I.err} Server failed to start.${c.reset}`);
  if (fs.existsSync(LOG_FILE)) {
    const log = fs.readFileSync(LOG_FILE, "utf8").trim().split("\n").slice(-20).join("\n");
    if (log) {
      console.error(`\n${c.dim}── server log ──${c.reset}`);
      console.error(log);
      console.error(`${c.dim}────────────────${c.reset}\n`);
    }
  }
  console.error(`Full log: ${c.dim}${LOG_FILE}${c.reset}`);
  return false;
}

// Call the local API. Resolves the raw response (for SSE) or, with json=true, the parsed body.
function api(method, urlPath, body, { json = true } = {}) {
  return new Promise((resolve, reject) => {
    const data = body ? JSON.stringify(body) : "";
    const req  = http.request({
      host: HOST, port: PORT, path: urlPath, method,
      headers: { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(data) },
    }, res => {
      if (!json) return resolve(res);
      let buf = "";
      res.on("data", d => buf += d);
      res.on("end", () => { try { resolve(JSON.parse(buf)); } catch (e) { reject(new Error(`Bad response from server: ${buf.slice(0, 200)}`)); } });
    });
    req.on("error", reject);
    req.end(data);
  });
}

// Read an /ask/stream SSE response: onDelta(text) per chunk, resolves with the `done` event's data
function readSSE(res, onDelta) {
  return new Promise((resolve, reject) => {
    let event = "", buf = "";
    res.on("data", chunk => {
      buf += chunk.toString();
      const lines = buf.split("\n");
      buf = lines.pop();
      for (const line of lines) {
        const t = line.trim();
        if (t.startsWith("event:")) { event = t.slice(6).trim(); continue; }
        if (!t.startsWith("data:")) continue;
        let data;
        try { data = JSON.parse(t.slice(5)); } catch { continue; }
        if (event === "message") onDelta(data.delta ?? "");
        else if (event === "done") resolve(data);
        else if (event === "error") reject(new Error(data.error || "Server error"));
      }
    });
    res.on("end", () => resolve({}));
    res.on("error", reject);
  });
}

module.exports = { ensureDeps, startServer, api, readSSE, PORT };
