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
  overlay:   ["#7f849c", 90], surface: ["#45475a", 90],
};

function fg([hex, basic]) {
  if (!color) return "";
  if (!truecolor) return `\x1b[${basic}m`;
  const n = parseInt(hex.slice(1), 16);
  return `\x1b[38;2;${n >> 16};${(n >> 8) & 255};${n & 255}m`;
}

const c = Object.fromEntries(Object.entries(MOCHA).map(([k, v]) => [k, fg(v)]));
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
  `${c.bold}${c.mauve}▀█▀ █▀▀ █▀▄▀█ █▀█ █   █   █▀▄▀█${c.reset}`,
  `${c.bold}${c.lavender} █  ██▄ █ ▀ █ █▀▀ █▄▄ █▄▄ █ ▀ █${c.reset}`,
];

module.exports = { c, I, SITES, LOGO, siteTag, color, stripAnsi, width, spinner, prompt, confirm };
