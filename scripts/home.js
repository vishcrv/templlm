"use strict";

// TEMPLLM_HOME (default ~/.templlm) holds everything user-specific: .env,
// Chrome profile, server log, usage.json. It survives `npm update -g`.
// app/config.py resolves the same folder.

const fs   = require("fs");
const os   = require("os");
const path = require("path");

const HOME        = process.env.TEMPLLM_HOME || path.join(os.homedir(), ".templlm");
const ENV_PATH    = path.join(HOME, ".env");
const LOG_FILE    = path.join(HOME, "server.log");
const USAGE_FILE  = path.join(HOME, "usage.json");
const PROFILE     = path.join(HOME, "chrome-profile");
const OLD_ENV     = path.join(__dirname, "..", ".env");
const OLD_PROFILE = path.join(os.tmpdir(), "chrome-cdp-profile");

// One-time move from v1.0 locations: .env in the package folder, Chrome
// profile in the OS temp folder. The rename fails while that Chrome is
// running (or across drives); profileDir() keeps using the old one then.
function migrate() {
  fs.mkdirSync(HOME, { recursive: true });
  if (!fs.existsSync(ENV_PATH) && fs.existsSync(OLD_ENV)) fs.copyFileSync(OLD_ENV, ENV_PATH);
  if (!fs.existsSync(PROFILE) && fs.existsSync(OLD_PROFILE)) {
    try { fs.renameSync(OLD_PROFILE, PROFILE); } catch {}
  }
}

function profileDir() {
  return fs.existsSync(PROFILE) || !fs.existsSync(OLD_PROFILE) ? PROFILE : OLD_PROFILE;
}

function readEnv() {
  const env = {};
  try {
    for (const line of fs.readFileSync(ENV_PATH, "utf8").split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/);
      if (m) env[m[1]] = m[2];
    }
  } catch {}
  return env;
}

// Set KEY=value in .env, replacing an existing line or appending one
function setEnv(key, value) {
  fs.mkdirSync(HOME, { recursive: true });
  let env = fs.existsSync(ENV_PATH) ? fs.readFileSync(ENV_PATH, "utf8") : "";
  const line = `${key}=${value}`;
  const re   = new RegExp(`^${key}=.*$`, "m");
  env = re.test(env) ? env.replace(re, line) : `${env}${env && !env.endsWith("\n") ? "\n" : ""}${line}\n`;
  fs.writeFileSync(ENV_PATH, env);
}

const readJson = (file, fallback) => { try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return fallback; } };
const readUsage = () => readJson(USAGE_FILE, {});

// Named sessions, read straight from ~/.templlm/sessions (no server needed)
const SESSIONS_DIR = path.join(HOME, "sessions");
const SESSION_RE   = /^[A-Za-z0-9_][\w.-]{0,63}$/;   // same rule as the API
function readSessions() {
  const out = {};
  try {
    for (const f of fs.readdirSync(SESSIONS_DIR)) {
      if (f.endsWith(".json")) out[f.slice(0, -5)] = readJson(path.join(SESSIONS_DIR, f), {});
    }
  } catch {}
  return out;
}

module.exports = { HOME, ENV_PATH, LOG_FILE, USAGE_FILE, SESSIONS_DIR, SESSION_RE, migrate, profileDir,
                   readEnv, setEnv, readJson, readUsage, readSessions };
