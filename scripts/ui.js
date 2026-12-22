"use strict";

// Look & feel shared by every command: Catppuccin Mocha colours, icons,
// spinner and readline helpers. Colour only on a TTY; NO_COLOR turns it off,
// FORCE_COLOR turns it on. Truecolor where the terminal says it has it,
// basic 16 colours otherwise. TEMPLLM_ICONS=nerd switches to Nerd Font glyphs.

const env   = process.env;
const color = env.FORCE_COLOR ? env.FORCE_COLOR !== "0" : !!process.stdout.isTTY && !("NO_COLOR" in env);
const truecolor = color && (/truecolor|24bit/i.test(env.COLORTERM || "") || !!env.WT_SESSION
  || /vscode|iTerm|WezTerm|ghostty/i.test(env.TERM_PROGRAM || "") || /kitty|alacritty/.test(env.TERM || ""));

// Catppuccin Mocha, with the closest basic ANSI colour as fallback
const MOCHA = {
  rosewater: ["#f5e0dc", 97], mauve:   ["#cba6f7", 95], red:      ["#f38ba8", 91],
  peach:     ["#fab387", 33], yellow:  ["#f9e2af", 93], green:    ["#a6e3a1", 92],
  teal:      ["#94e2d5", 96], sky:     ["#89dceb", 96], blue:     ["#89b4fa", 94],
  lavender:  ["#b4befe", 94], text:    ["#cdd6f4", 97], subtext:  ["#a6adc8", 37],
  overlay:   ["#7f849c", 90], surface: ["#45475a", 90], surface0: ["#313244", 90],
  mantle:    ["#181825", 30], crust:   ["#11111b", 30], pink:     ["#f5c2e7", 95],
};

const rgb = hex => { const n = parseInt(hex.slice(1), 16); return [n >> 16, (n >> 8) & 255, n & 255]; };
// layer 38 = foreground, 48 = background (basic code + 10)
function sgr([hex, basic], layer = 38) {
  if (!color) return "";
  if (!truecolor) return `\x1b[${layer === 38 ? basic : basic + 10}m`;
  return `\x1b[${layer};2;${rgb(hex).join(";")}m`;
}

const c  = Object.fromEntries(Object.entries(MOCHA).map(([k, v]) => [k, sgr(v)]));
const bg = Object.fromEntries(Object.entries(MOCHA).map(([k, v]) => [k, sgr(v, 48)]));

// Colour each character along a left→right gradient of Mocha colours
function gradient(text, stops = ["mauve", "pink", "blue"]) {
  if (!truecolor) return `${c[stops[0]]}${text}${color ? "\x1b[0m" : ""}`;
  const cols = stops.map(s => rgb(MOCHA[s][0]));
  const n = Math.max(1, [...text].length - 1);
  return [...text].map((ch, i) => {
    const t = (i / n) * (cols.length - 1), k = Math.min(cols.length - 2, Math.floor(t)), f = t - k;
    const mix = cols[k].map((v, j) => Math.round(v + (cols[k + 1][j] - v) * f));
    return ch === " " ? ch : `\x1b[38;2;${mix.join(";")}m${ch}`;
  }).join("") + "\x1b[0m";
}
Object.assign(c, {
  reset:  color ? "\x1b[0m" : "",
  bold:   color ? "\x1b[1m" : "",
  italic: color ? "\x1b[3m" : "",
  dim:    c.overlay,
  cyan:   c.sky,
  codebg: truecolor ? "\x1b[48;2;49;50;68m" : "",   // surface0, inline code background
});

const nerd = env.TEMPLLM_ICONS === "nerd";
const I = nerd
  ? { ok: "", err: "", warn: "", info: "", prompt: "", bullet: "", clock: "",
      chatgpt: String.fromCodePoint(0xf06a9), claude: String.fromCodePoint(0xf0674) }
  : { ok: "✓", err: "✗", warn: "!", info: "i", prompt: "❯", bullet: "•", clock: "◷", chatgpt: "●", claude: "●" };

const SITES = {
  chatgpt: { name: "ChatGPT", color: c.green, icon: I.chatgpt },
  claude:  { name: "Claude",  color: c.peach, icon: I.claude },
};
const siteTag = id => `${SITES[id].color}${I[id]} ${SITES[id].name}${c.reset}`;

const stripAnsi = s => s.replace(/\x1b\[[0-9;]*m/g, "");
const width = () => Math.max(40, Math.min(process.stdout.columns || 80, 100));

// ── Spinner (stderr, TTY only): "⠹ thinking  3s" until stop() ────────────────
function spinner(label, colour = c.mauve) {
  const out = process.stderr;
  if (!out.isTTY) return { stop() {} };
  const frames = "⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏";
  const t0 = Date.now();
  let i = 0;
  const draw = () => {
    const s = Math.floor((Date.now() - t0) / 1000);
    out.write(`\r${colour}${frames[i++ % frames.length]}${c.reset} ${c.subtext}${label}${c.reset}${s ? `  ${c.dim}${s}s${c.reset}` : ""}\x1b[K`);
  };
  draw();
  const timer = setInterval(draw, 80);
  return { stop() { clearInterval(timer); out.write("\r\x1b[K"); } };
}

// ── Readline helpers ──────────────────────────────────────────────────────────
function prompt(rl, question) {
  return new Promise(resolve => rl.question(question, resolve));
}

async function confirm(rl, question, defaultYes = true) {
  const hint = defaultYes ? "(Y/n)" : "(y/N)";
  const ans  = (await prompt(rl, `${c.bold}${question}${c.reset} ${c.dim}${hint}${c.reset} `)).trim().toLowerCase();
  if (!ans) return defaultYes;
  return ans === "y" || ans === "yes";
}

const LOGO = [
  c.bold + gradient("▀█▀ █▀▀ █▀▄▀█ █▀█ █   █   █▀▄▀█"),
  c.bold + gradient(" █  ██▄ █ ▀ █ █▀▀ █▄▄ █▄▄ █ ▀ █"),
];

// ── Times & account limits (shared by `templlm usage` and the TUI) ───────────

// "5m ago" from an ISO string or epoch seconds; "in 2h 5m" style via fmtIn
function fmtAgo(t) {
  const ms = typeof t === "number" ? t * 1000 : Date.parse(t);
  if (!ms) return "never";
  const m = Math.round((Date.now() - ms) / 60000);
  return m < 1 ? "just now" : m < 60 ? `${m}m ago` : m < 1440 ? `${Math.round(m / 60)}h ago` : `${Math.round(m / 1440)}d ago`;
}

function fmtIn(iso) {
  const ms = Date.parse(iso) - Date.now();
  if (!(ms > 0)) return "";
  const m = Math.round(ms / 60000), d = Math.floor(m / 1440), h = Math.floor(m % 1440 / 60);
  return d ? `${d}d ${h}h` : h ? `${h}h ${m % 60}m` : `${m}m`;
}

const LABELS = {
  "5h": "5-hour window", five_hour: "5-hour window", "7d": "weekly", seven_day: "weekly",
  reason: "thinking", image_gen: "images", deep_research: "deep research", file_upload: "file uploads",
  paste_text_to_file: "long pastes", codex_primary: "codex", codex_secondary: "codex (2nd)",
};

const pctColor = p => p >= 90 ? c.red : p >= 70 ? c.yellow : c.green;

// ━━━━━━──── bar for a percentage
const bar = (pct, w) => {
  const fill = Math.round(Math.max(0, Math.min(100, pct)) / 100 * w);
  return `${pctColor(pct)}${"━".repeat(fill)}${c.surface}${"─".repeat(w - fill)}${c.reset}`;
};

// The 5-hour window (Claude) or thinking count (ChatGPT) from a site's usage entry
function quotaHint(u) {
  const l = u?.limits || {};
  const w = l["5h"] || l.five_hour;
  if (w?.used_percent != null) return `${pctColor(w.used_percent)}${Math.round(w.used_percent)}%${c.reset}${c.dim} of 5h${c.reset}`;
  if (l.reason?.remaining != null) return `${c.dim}${l.reason.remaining} thinking left${c.reset}`;
  return "";
}

// Lines describing both sites' limits, as `templlm usage` and the TUI's /usage show them
function usageLines(data, indent = "") {
  const out = [];
  for (const site of Object.keys(SITES)) {
    const u = data[site] || {};
    const tags = [u.plan && `${u.plan} plan`, u.status?.replace(/_/g, " "), `updated ${fmtAgo(u.updated_at)}`].filter(Boolean);
    out.push("", `${indent}${c.bold}${siteTag(site)}  ${c.dim}${tags.join(" · ")}${c.reset}`);
    if (u.error) out.push(`${indent}  ${c.red}${I.err} ${u.error.split("\n")[0]}${c.reset}`);
    // windows (% used) first, then per-feature counts
    const limits = Object.entries(u.limits || {}).sort(([, a], [, b]) => (b.used_percent != null) - (a.used_percent != null));
    if (!limits.length) out.push(`${indent}  ${c.dim}no data yet: ask it something, or refresh${c.reset}`);
    for (const [k, v] of limits) {
      const label = (LABELS[k] || k.replace(/_/g, " ")).padEnd(15);
      const reset = fmtIn(v.resets_at);
      const amount = v.used_percent != null
        ? `${bar(v.used_percent, 20)} ${pctColor(v.used_percent)}${String(Math.round(v.used_percent)).padStart(3)}%${c.reset}`
        : `${v.remaining === 0 ? c.red : c.text}${String(v.remaining ?? "?").padStart(25)}${c.reset} ${c.dim}left${c.reset}`;
      out.push(`${indent}  ${c.subtext}${label}${c.reset} ${amount}  ${c.dim}${reset && `${I.clock} ${reset}`}${c.reset}`);
    }
    if (u.model_limits) out.push(`${indent}  ${c.dim}model limits: ${JSON.stringify(u.model_limits)}${c.reset}`);
  }
  return out;
}

module.exports = { c, bg, I, SITES, LOGO, siteTag, color, stripAnsi, width, spinner, prompt, confirm,
                   gradient, fmtAgo, fmtIn, pctColor, bar, quotaHint, usageLines };
