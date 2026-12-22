"use strict";

const http   = require("http");
const net    = require("net");
const fs     = require("fs");
const path   = require("path");
const { execSync, spawn } = require("child_process");
const { readEnv, profileDir } = require("./home");

const CDP_PORT = 9222;

function isPortOpen(port) {
  return new Promise(resolve => {
    const s = net.createConnection(port, "127.0.0.1");
    s.on("connect", () => { s.destroy(); resolve(true); });
    s.on("error",   () => resolve(false));
  });
}

function getMode() {
  return readEnv().CDP_URL ? "cdp" : "headless";
}

function detectChrome() {
  const win32 = [
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
  ];
  if (process.env.LOCALAPPDATA) {
    win32.push(path.join(process.env.LOCALAPPDATA, "Google", "Chrome", "Application", "chrome.exe"));
  }

  const candidates = {
    win32,
    darwin: ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"],
    linux:  [
      "/usr/bin/google-chrome-stable",
      "/usr/bin/google-chrome",
      "/usr/bin/chromium",
      "/usr/bin/chromium-browser",
      "/snap/bin/chromium",
    ],
  };

  for (const p of (candidates[process.platform] || candidates.linux)) {
    if (fs.existsSync(p)) return p;
  }

  const lookupCmd = process.platform === "win32" ? "where" : "which";
  for (const bin of ["google-chrome-stable", "google-chrome", "chromium", "chromium-browser"]) {
    try { execSync(`${lookupCmd} ${bin}`, { stdio: "ignore" }); return bin; } catch {}
  }
  return null;
}

function launchChrome(chromePath, visible = false) {
  const args = [
    `--remote-debugging-port=${CDP_PORT}`,
    `--user-data-dir=${profileDir()}`,
    // templlm's tabs live in the background / a minimized window: don't throttle them
    "--disable-background-timer-throttling",
    "--disable-backgrounding-occluded-windows",
    "--disable-renderer-backgrounding",
  ];
  if (!visible) args.push("--start-minimized");
  const child = spawn(chromePath, args, {
    detached: true,
    stdio: "ignore",
    windowsHide: !visible,
  });
  child.on("error", () => {}); // missing binary: ensureBrowser's port poll reports it
  child.unref();
}

async function ensureBrowser({ visible = false } = {}) {
  if (await isPortOpen(CDP_PORT)) return true;

  const chromePath = detectChrome();
  if (!chromePath) return false;

  launchChrome(chromePath, visible);

  for (let i = 0; i < 20; i++) {
    await new Promise(r => setTimeout(r, 500));
    if (await isPortOpen(CDP_PORT)) {
      if (!visible) await minimizeWindows();
      return true;
    }
  }
  return false;
}

// Chrome ignores --start-minimized when the profile restores its last window placement,
// so minimize its windows over CDP; otherwise it pops up over everything you're doing.
// ponytail: uses the global WebSocket (Node 22+); on older Node the window stays up
async function minimizeWindows() {
  if (typeof WebSocket !== "function") return;
  const base = `http://127.0.0.1:${CDP_PORT}`;
  let ws;
  try {
    let pages = [];
    for (let i = 0; i < 20 && !pages.length; i++) {   // the first window can lag the port
      pages = (await (await fetch(`${base}/json/list`)).json()).filter(t => t.type === "page");
      if (!pages.length) await new Promise(r => setTimeout(r, 250));
    }
    ws = new WebSocket((await (await fetch(`${base}/json/version`)).json()).webSocketDebuggerUrl);
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
    let id = 0;
    const send = (method, params) => new Promise(res => {
      const my = ++id;
      ws.addEventListener("message", function on(e) {
        const m = JSON.parse(e.data);
        if (m.id === my) { ws.removeEventListener("message", on); res(m.result || {}); }
      });
      ws.send(JSON.stringify({ id: my, method, params }));
    });
    const windows = new Set();
    for (const p of pages) windows.add((await send("Browser.getWindowForTarget", { targetId: p.id })).windowId);
    for (const windowId of windows) {
      if (windowId != null) await send("Browser.setWindowBounds", { windowId, bounds: { windowState: "minimized" } });
    }
  } catch {} finally { ws?.close(); }
}

// Open a tab in templlm's Chrome (CDP /json/new); resolves false if it isn't running
function openTab(url) {
  return new Promise(resolve => {
    const req = http.request(
      { host: "127.0.0.1", port: CDP_PORT, method: "PUT", path: "/json/new?" + encodeURI(url) },
      res => { res.resume(); resolve(res.statusCode === 200); });
    req.on("error", () => resolve(false));
    req.end();
  });
}

module.exports = { isPortOpen, getMode, detectChrome, ensureBrowser, openTab, CDP_PORT };
