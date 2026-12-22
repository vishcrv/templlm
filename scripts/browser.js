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
    if (await isPortOpen(CDP_PORT)) return true;
  }
  return false;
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
