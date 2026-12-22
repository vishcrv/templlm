"use strict";

// Full-screen dynamic agent-style TUI for templlm.
// Pure Node ANSI + raw-mode keypresses + SGR mouse wheel (zero npm deps).

const { spawn } = require("child_process");
const fs = require("fs");
const readline = require("readline");
const { PassThrough } = require("stream");
const { c, I, SITES, LOGO, stripAnsi } = require("./ui");
const { renderLines } = require("./render");
const { apiDocsLines } = require("./docs");
const { api, PORT } = require("./deps");
const { USAGE_FILE } = require("./home");
const { version } = require("../package.json");

const COMMANDS = [
  { cmd: "/new",     desc: "Start a new chat" },
  { cmd: "/resume",  desc: "Search & resume a chat from your account" },
  { cmd: "/rename",  desc: "Rename the current chat (/rename <title>)" },
  { cmd: "/clear",   desc: "Clear the terminal screen" },
  { cmd: "/delete",  desc: "Delete the current chat from your account" },
  { cmd: "/claude",  desc: "Switch to Claude" },
  { cmd: "/gpt",     desc: "Switch to ChatGPT" },
  { cmd: "/usage",   desc: "Show account quota limits" },
  { cmd: "/docs",    desc: "Show REST API endpoints & examples" },
  { cmd: "/help",    desc: "Show keyboard shortcuts" },
  { cmd: "/exit",    desc: "Quit templlm" },
];

// Pad or truncate an ANSI string to exact visible width
function fitAnsi(str, maxW) {
  if (maxW <= 0) return "";
  let vis = 0, out = "", i = 0;
  while (i < str.length) {
    if (str[i] === "\x1b") {
      const m = str.slice(i).match(/^\x1b\[[0-9;]*[A-Za-z]/);
      if (m) { out += m[0]; i += m[0].length; continue; }
    }
    if (vis >= maxW) break;
    out += str[i];
    vis++;
    i++;
  }
  return out + (vis < maxW ? " ".repeat(maxW - vis) : "") + c.reset;
}

function wrapPlain(text, maxW) {
  if (maxW < 10) return [text];
  const out = [];
  for (const rawLine of String(text).split(/\r?\n/)) {
    if (!rawLine) { out.push(""); continue; }
    let line = "";
    for (const word of rawLine.split(/(\s+)/)) {
      if (line.length + word.length > maxW && line.trim()) {
        out.push(line.trimEnd());
        line = word.trimStart();
      } else {
        line += word;
      }
    }
    if (line) out.push(line);
  }
  return out.length ? out : [""];
}

function readQuotaHint(site) {
  try {
    const u = JSON.parse(fs.readFileSync(USAGE_FILE, "utf8"));
    const l = u[site]?.limits || {};
    const w = l["5h"] || l.five_hour;
    if (w?.used_percent != null) {
      const p = Math.round(w.used_percent);
      const col = p >= 90 ? c.red : p >= 70 ? c.yellow : c.green;
      return `${col}${p}%${c.reset}${c.dim} 5h${c.reset}`;
    }
    if (l.reason?.remaining != null) return `${l.reason.remaining} thinking left`;
  } catch {}
  return "";
}

function fmtAgo(iso) {
  if (!iso) return "";
  const t = typeof iso === "number" ? iso * 1000 : Date.parse(iso);
  if (!t) return "";
  const m = Math.round((Date.now() - t) / 60000);
  return m < 1 ? "now" : m < 60 ? `${m}m` : m < 1440 ? `${Math.round(m / 60)}h` : `${Math.round(m / 1440)}d`;
}

async function runTui(startSite, startSession) {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    throw new Error("Interactive TUI requires a TTY terminal.");
  }

  // Per-site state so switching /claude <-> /gpt preserves each chat
  const stateBySite = {
    chatgpt: { chatId: null, title: "New chat", items: [] },
    claude:  { chatId: null, title: "New chat", items: [] },
  };

  let site = startSite;
  let session = startSession || null;
  let input = "";
  let cursor = 0;
  let scrollOffset = 0; // lines scrolled UP from bottom (0 = pinned to bottom)
  let busy = false;
  let busyLabel = "";
  let spinIdx = 0;
  let paletteIdx = 0;
  let bashMode = false;
  let modal = null; // null | { type: 'help' } | { type: 'resume', ... } | { type: 'confirm_clear' } | { type: 'rename', value }
  let toast = "";
  let toastTimer = null;
  let selStart = null; // { row, col } 1-indexed
  let selEnd = null;
  let viewTopRow = 3;
  let plainViewLines = [];
  let renderScheduled = false;

  const showToast = msg => {
    toast = msg;
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toast = ""; scheduleRender(); }, 3000);
    scheduleRender();
  };

  function copyText(text) {
    if (!text) return;
    const cmd = process.platform === "win32" ? "clip"
              : process.platform === "darwin" ? "pbcopy"
              : "xclip -selection clipboard";
    const done = () => showToast(`${I.ok} Copied ${text.length} chars`);
    try {
      const proc = spawn(cmd, { shell: true, stdio: ["pipe", "ignore", "ignore"] });
      proc.stdin.end(text);
      proc.on("close", code => {
        if (code !== 0) out.write(`\x1b]52;c;${Buffer.from(text).toString("base64")}\x07`);
        done();
      });
      proc.on("error", () => {
        out.write(`\x1b]52;c;${Buffer.from(text).toString("base64")}\x07`);
        done();
      });
    } catch {
      out.write(`\x1b]52;c;${Buffer.from(text).toString("base64")}\x07`);
      done();
    }
  }

  function normSelection() {
    if (!selStart || !selEnd) return null;
    if (selStart.row < selEnd.row || (selStart.row === selEnd.row && selStart.col <= selEnd.col)) {
      return { start: selStart, end: selEnd };
    }
    return { start: selEnd, end: selStart };
  }

  function extractSelection() {
    const sel = normSelection();
    if (!sel) return "";
    const parts = [];
    for (let r = sel.start.row; r <= sel.end.row; r++) {
      const idx = r - viewTopRow;
      if (idx < 0 || idx >= plainViewLines.length) continue;
      const line = plainViewLines[idx] || "";
      const c1 = r === sel.start.row ? Math.max(0, sel.start.col - 1) : 0;
      const c2 = r === sel.end.row ? Math.min(line.length, sel.end.col) : line.length;
      parts.push(line.slice(c1, c2).replace(/\s+$/, ""));
    }
    return parts.join("\n").trim();
  }

  const cur = () => stateBySite[site];

  // Enter alternate screen (keep mouse tracking off so native terminal selection & copy work)
  const out = process.stdout;
  const enterScreen = () => {
    out.write("\x1b[?1049h\x1b[?25h");
  };
  const leaveScreen = () => {
    out.write("\x1b[?1049l\x1b[?25h");
    if (process.stdin.isTTY) try { process.stdin.setRawMode(false); } catch {}
  };

  enterScreen();
  readline.emitKeypressEvents(process.stdin);
  process.stdin.setRawMode(true);
  process.stdin.resume();

  // Spinner tick when busy
  const spinFrames = "⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏";
  const spinTimer = setInterval(() => {
    if (busy) { spinIdx = (spinIdx + 1) % spinFrames.length; scheduleRender(); }
  }, 90);

  function addItem(item) {
    cur().items.push(item);
    scrollOffset = 0;
    scheduleRender();
  }

  function buildViewportLines(cols) {
    const contentW = Math.max(30, cols - 4);
    const items = cur().items;
    if (!items.length) {
      return [
        "",
        `  ${LOGO[0]}`,
        `  ${LOGO[1]}  ${c.dim}v${version}${c.reset}`,
        "",
        `  ${c.dim}Talking to${c.reset} ${siteTagInline(site)}${session ? `  ${c.lavender}◆ ${session}${c.reset}` : ""}  ${c.dim}·  ask anything, or:${c.reset}`,
        "",
        `    ${c.mauve}/resume${c.reset}   ${c.dim}search & open a chat from your ${SITES[site].name} account${c.reset}`,
        `    ${c.mauve}/new${c.reset}      ${c.dim}start a fresh chat${c.reset}`,
        `    ${c.mauve}/usage${c.reset}    ${c.dim}view account quota bars${c.reset}`,
        `    ${c.mauve}/docs${c.reset}     ${c.dim}view REST API endpoints & curl examples${c.reset}`,
        `    ${c.peach}!cmd${c.reset}      ${c.dim}run a shell command without leaving templlm${c.reset}`,
        `    ${c.sky}?${c.reset}         ${c.dim}keyboard shortcuts${c.reset}`,
        "",
      ];
    }

    const lines = [""];
    for (const it of items) {
      if (it.type === "user") {
        const wrapped = wrapPlain(it.text, contentW - 4);
        wrapped.forEach((l, idx) => {
          const prefix = idx === 0 ? `${c.lavender}${c.bold}❯ ${c.reset}` : "  ";
          lines.push(`  ${prefix}${c.text}${l}${c.reset}`);
        });
        lines.push("");
      } else if (it.type === "assistant") {
        const tag = `${SITES[it.provider || site].color}${I[it.provider || site]} ${SITES[it.provider || site].name}${c.reset}`;
        lines.push(`  ${tag}`);
        if (it.text) {
          for (const rl of renderLines(it.text, contentW)) lines.push(rl);
        } else if (it.streaming) {
          lines.push(`  ${c.dim}thinking...${c.reset}`);
        }
        if (it.meta) lines.push(`  ${c.dim}${it.meta}${c.reset}`);
        lines.push("");
      } else if (it.type === "bash") {
        const badge = it.code === 0 ? `${c.green}✓ 0${c.reset}` : it.code != null ? `${c.red}✗ ${it.code}${c.reset}` : `${c.yellow}running${c.reset}`;
        lines.push(`  ${c.peach}${c.bold}$ ${it.cmd}${c.reset}  ${badge}`);
        if (it.output) {
          for (const ol of wrapPlain(it.output, contentW - 4)) {
            lines.push(`  ${c.surface}│${c.reset} ${c.subtext}${ol}${c.reset}`);
          }
        }
        lines.push("");
      } else if (it.type === "info") {
        for (const l of (it.lines || [it.text])) {
          lines.push(`  ${l}`);
        }
        lines.push("");
      } else if (it.type === "error") {
        lines.push(`  ${c.red}${I.err} ${it.text}${c.reset}`);
        lines.push("");
      }
    }
    return lines;
  }

  function siteTagInline(s) {
    return `${SITES[s].color}${I[s]} ${SITES[s].name}${c.reset}`;
  }

  function getFilteredCommands() {
    if (!input.startsWith("/") || input.includes(" ")) return [];
    const q = input.toLowerCase();
    return COMMANDS.filter(x => x.cmd.startsWith(q));
  }

  function drawModal(buf, rows, cols) {
    if (!modal) return;
    const boxW = Math.min(cols - 6, 76);
    const left = Math.max(2, Math.floor((cols - boxW) / 2));
    const innerW = boxW - 4;
    const content = [];

    if (modal.type === "help") {
      content.push(`${c.bold}${c.mauve}Keyboard Shortcuts & Commands${c.reset}`);
      content.push("");
      const row = (k, d) => `${c.peach}${k.padEnd(18)}${c.reset}${c.text}${d}${c.reset}`;
      content.push(row("Enter", "Send message / run command"));
      content.push(row("PgUp / PgDn", "Scroll chat history up / down"));
      content.push(row("Mouse Wheel", "Scroll chat history"));
      content.push(row("Up / Down", "Scroll (when input empty) or pick command"));
      content.push(row("End", "Jump to bottom of chat"));
      content.push(row("?", "Toggle this shortcuts help (when empty)"));
      content.push(row("!<command>", "Run bash/shell command inline"));
      content.push(row("/<command>", "Open slash command palette"));
      content.push(row("Ctrl+C", "Quit templlm"));
      content.push("");
      content.push(`${c.bold}${c.blue}Slash Commands${c.reset}`);
      for (const x of COMMANDS) content.push(row(x.cmd, x.desc));
      content.push("");
      content.push(`${c.dim}Press Esc or any key to close${c.reset}`);
    } else if (modal.type === "confirm_clear") {
      content.push(`${c.bold}${c.red}Delete Chat?${c.reset}`);
      content.push("");
      content.push(`${c.text}This will permanently delete "${c.bold}${cur().title}${c.reset}${c.text}" from your ${SITES[site].name} account.${c.reset}`);
      content.push("");
      content.push(`${c.green}[y / Enter]${c.reset} ${c.text}Yes, delete chat${c.reset}    ${c.dim}[n / Esc] Cancel${c.reset}`);
    } else if (modal.type === "rename") {
      content.push(`${c.bold}${c.mauve}Rename Chat${c.reset}`);
      content.push("");
      content.push(`${c.dim}Current: ${cur().title}${c.reset}`);
      content.push(`${c.lavender}New title:${c.reset} ${c.text}${modal.value}${c.reset}${c.mauve}▏${c.reset}`);
      content.push("");
      content.push(`${c.dim}Enter to save · Esc to cancel${c.reset}`);
    } else if (modal.type === "resume") {
      content.push(`${c.bold}${c.mauve}Resume ${SITES[site].name} Chat${c.reset}  ${c.dim}(${modal.loading ? "loading..." : `${modal.filtered.length} chats`})${c.reset}`);
      content.push(`${c.sky}Search:${c.reset} ${c.text}${modal.query}${c.reset}${c.mauve}▏${c.reset}`);
      content.push(`${c.surface}${"─".repeat(innerW)}${c.reset}`);
      if (modal.loading) {
        content.push(`${c.dim}Fetching chats from ${SITES[site].name}...${c.reset}`);
      } else if (modal.error) {
        content.push(`${c.red}${I.err} ${modal.error}${c.reset}`);
      } else if (!modal.filtered.length) {
        content.push(`${c.dim}No matching chats found.${c.reset}`);
      } else {
        const maxShow = Math.min(12, Math.max(4, rows - 14));
        const start = Math.max(0, Math.min(modal.idx - Math.floor(maxShow / 2), modal.filtered.length - maxShow));
        const slice = modal.filtered.slice(start, start + maxShow);
        slice.forEach((ch, i) => {
          const realIdx = start + i;
          const sel = realIdx === modal.idx;
          const ago = fmtAgo(ch.updated_at);
          const titleMax = innerW - 10;
          const t = (ch.title || "Untitled").slice(0, titleMax);
          const line = `${sel ? `${c.mauve}❯ ` : "  "}${sel ? c.bold + c.text : c.subtext}${t.padEnd(titleMax)}${c.reset} ${c.dim}${ago.padStart(5)}${c.reset}`;
          content.push(line);
        });
      }
      content.push("");
      content.push(`${c.dim}↑/↓ select · Enter open · Esc cancel · type to filter${c.reset}`);
    } else if (modal.type === "usage") {
      const LABELS = {
        "5h": "5-hour window", five_hour: "5-hour window", "7d": "weekly", seven_day: "weekly",
        reason: "thinking", image_gen: "images", deep_research: "deep research",
        file_upload: "file uploads", paste_text_to_file: "long pastes",
        codex_primary: "codex", codex_secondary: "codex (2nd)",
      };
      const fmtReset = iso => {
        const ms = Date.parse(iso) - Date.now();
        if (!(ms > 0)) return "";
        const m = Math.round(ms / 60000), d = Math.floor(m / 1440), h = Math.floor((m % 1440) / 60);
        return d ? `${d}d ${h}h` : h ? `${h}h ${m % 60}m` : `${m}m`;
      };
      content.push(`${c.bold}${c.mauve}Account Usage & Quotas${c.reset}`);
      if (modal.loading) {
        content.push("");
        content.push(`${c.dim}Fetching account limits...${c.reset}`);
      } else if (modal.error) {
        content.push("");
        content.push(`${c.red}${I.err} ${modal.error}${c.reset}`);
      } else if (modal.data) {
        for (const k of Object.keys(SITES)) {
          const u = modal.data[k] || {};
          const tags = [u.plan && `${u.plan} plan`, u.updated_at && `updated ${fmtAgo(u.updated_at)}`].filter(Boolean).join(" · ");
          content.push("");
          content.push(`${siteTagInline(k)}  ${c.dim}${tags}${c.reset}`);
          if (u.error) content.push(`  ${c.red}${I.err} ${u.error.split("\n")[0]}${c.reset}`);
          const limits = Object.entries(u.limits || {}).sort(([, a], [, b]) => (b.used_percent != null) - (a.used_percent != null));
          if (!limits.length) {
            content.push(`  ${c.dim}No data yet — ask something or press r to refresh${c.reset}`);
          }
          for (const [lk, lv] of limits) {
            const label = (LABELS[lk] || lk.replace(/_/g, " ")).padEnd(15);
            const reset = lv.resets_at ? fmtReset(lv.resets_at) : "";
            if (lv.used_percent != null) {
              const pct = Math.max(0, Math.min(100, Math.round(lv.used_percent)));
              const barW = 22;
              const fill = Math.round((pct / 100) * barW);
              const col = pct >= 90 ? c.red : pct >= 70 ? c.yellow : c.green;
              const bar = `${col}${"█".repeat(fill)}${c.surface}${"░".repeat(barW - fill)}${c.reset}`;
              content.push(`  ${c.subtext}${label}${c.reset} ${bar} ${col}${String(pct).padStart(3)}%${c.reset}  ${c.dim}${reset ? `${I.clock} ${reset}` : ""}${c.reset}`);
            } else {
              const n = lv.remaining ?? "?";
              const col = n === 0 ? c.red : c.text;
              content.push(`  ${c.subtext}${label}${c.reset} ${col}${String(n).padStart(26)}${c.reset} ${c.dim}left  ${reset ? `${I.clock} ${reset}` : ""}${c.reset}`);
            }
          }
        }
      }
      content.push("");
      content.push(`${c.dim}Esc to close · r to refresh live${c.reset}`);
    }

    const boxH = content.length + 2;
    const top = Math.max(2, Math.floor((rows - boxH) / 2));
    const borderCol = c.mauve;

    buf.push(`\x1b[${top};${left}H${borderCol}╭${"─".repeat(boxW - 2)}╮${c.reset}`);
    content.forEach((line, i) => {
      buf.push(`\x1b[${top + 1 + i};${left}H${borderCol}│${c.reset} ${fitAnsi(line, innerW)} ${borderCol}│${c.reset}`);
    });
    buf.push(`\x1b[${top + boxH - 1};${left}H${borderCol}╰${"─".repeat(boxW - 2)}╯${c.reset}`);
  }

  function render() {
    renderScheduled = false;
    const cols = Math.max(50, out.columns || 80);
    const rows = Math.max(16, out.rows || 24);

    const allLines = buildViewportLines(cols);
    const palette = modal ? [] : getFilteredCommands();
    const paletteH = palette.length ? Math.min(palette.length, 8) + 2 : 0;

    const headerH = 2;
    const inputH = 3;
    const footerH = 1;
    const viewH = Math.max(4, rows - headerH - inputH - footerH - paletteH);

    const maxScroll = Math.max(0, allLines.length - viewH);
    if (scrollOffset > maxScroll) scrollOffset = maxScroll;
    if (scrollOffset < 0) scrollOffset = 0;

    const endIdx = allLines.length - scrollOffset;
    const startIdx = Math.max(0, endIdx - viewH);
    const visibleLines = allLines.slice(startIdx, endIdx);

    const buf = ["\x1b[?25l\x1b[H"];

    // 1. Header
    const idBadge = cur().chatId ? ` ${c.dim}[${cur().chatId.slice(0, 8)}]${c.reset}` : "";
    const sessionBadge = session ? ` ${c.lavender}◆ ${session}${c.reset}` : "";
    const quota = readQuotaHint(site);
    const statusBadge = toast
      ? `${c.green}${toast}${c.reset}`
      : busy
        ? `${c.mauve}${spinFrames[spinIdx]} ${busyLabel}${c.reset}`
        : scrollOffset > 0
          ? `${c.yellow}↑ ${scrollOffset} lines (End)${c.reset}`
          : `${c.dim}LIVE${c.reset}`;

    const leftHdr = `  ${c.bold}${c.mauve}templlm${c.reset}  ${siteTagInline(site)}${sessionBadge}  ${c.text}${cur().title}${c.reset}${idBadge}`;
    const rightHdr = `${quota ? quota + "  ·  " : ""}${statusBadge}  `;
    const gapW = Math.max(1, cols - stripAnsi(leftHdr).length - stripAnsi(rightHdr).length);
    buf.push(`\x1b[1;1H\x1b[2K${leftHdr}${" ".repeat(gapW)}${rightHdr}`);
    buf.push(`\x1b[2;1H\x1b[2K  ${c.surface}${"─".repeat(Math.max(10, cols - 4))}${c.reset}`);

    // 2. Viewport
    viewTopRow = headerH + 1;
    plainViewLines = [];
    const sel = normSelection();
    for (let i = 0; i < viewH; i++) {
      const rowNum = headerH + 1 + i;
      const line = visibleLines[i] ?? "";
      const plain = stripAnsi(line);
      plainViewLines.push(plain);
      if (sel && rowNum >= sel.start.row && rowNum <= sel.end.row) {
        const c1 = rowNum === sel.start.row ? Math.max(0, sel.start.col - 1) : 0;
        const c2 = rowNum === sel.end.row ? Math.min(plain.length, sel.end.col) : plain.length;
        const selBg = "\x1b[7m";
        const highlighted = `${c.text}${plain.slice(0, c1)}${selBg}${plain.slice(c1, c2)}\x1b[27m${plain.slice(c2)}${c.reset}`;
        buf.push(`\x1b[${rowNum};1H\x1b[2K${fitAnsi(highlighted, cols)}`);
      } else {
        buf.push(`\x1b[${rowNum};1H\x1b[2K${fitAnsi(line, cols)}`);
      }
    }

    // 3. Slash command palette (above input box)
    let nextRow = headerH + viewH + 1;
    if (palette.length) {
      const show = palette.slice(0, 8);
      if (paletteIdx >= show.length) paletteIdx = 0;
      const pW = Math.min(cols - 4, 62);
      buf.push(`\x1b[${nextRow};1H\x1b[2K  ${c.surface}╭${"─".repeat(pW - 2)}╮${c.reset}`);
      nextRow++;
      show.forEach((item, idx) => {
        const sel = idx === paletteIdx;
        const rowTxt = `${sel ? c.mauve + "❯ " : "  "}${c.bold}${sel ? c.mauve : c.text}${item.cmd.padEnd(11)}${c.reset} ${c.dim}${item.desc}${c.reset}`;
        buf.push(`\x1b[${nextRow};1H\x1b[2K  ${c.surface}│${c.reset} ${fitAnsi(rowTxt, pW - 4)} ${c.surface}│${c.reset}`);
        nextRow++;
      });
      buf.push(`\x1b[${nextRow};1H\x1b[2K  ${c.surface}╰${"─".repeat(pW - 2)}╯${c.reset}`);
      nextRow++;
    }

    // 4. Input box
    const isBash = bashMode || input.startsWith("!");
    const boxCol = isBash ? c.peach : busy ? c.surface : c.lavender;
    const promptChar = isBash ? `${c.peach}${c.bold}!${c.reset}` : `${SITES[site].color}${c.bold}❯${c.reset}`;
    const innerInputW = Math.max(10, cols - 8);
    const viewStart = Math.max(0, cursor - innerInputW + 1);
    const shownInput = input.slice(viewStart, viewStart + innerInputW);
    const placeholder = !input && !busy
      ? (bashMode ? `${c.dim}Enter bash/PowerShell command (Backspace to exit)...${c.reset}`
                  : `${c.dim}Ask ${SITES[site].name}, type / for commands, ! for bash, ? for shortcuts...${c.reset}`)
      : "";

    buf.push(`\x1b[${nextRow};1H\x1b[2K  ${boxCol}╭${"─".repeat(cols - 6)}╮${c.reset}`);
    const inputBody = input ? `${c.text}${shownInput}${c.reset}` : placeholder;
    buf.push(`\x1b[${nextRow + 1};1H\x1b[2K  ${boxCol}│${c.reset} ${promptChar} ${fitAnsi(inputBody, innerInputW)} ${boxCol}│${c.reset}`);
    buf.push(`\x1b[${nextRow + 2};1H\x1b[2K  ${boxCol}╰${"─".repeat(cols - 6)}╯${c.reset}`);

    // 5. Footer
    const footerRow = nextRow + 3;
    const footerTxt = `  ${c.dim}? shortcuts  ·  ! bash  ·  / commands  ·  /resume switch chat  ·  PgUp/PgDn scroll${c.reset}`;
    buf.push(`\x1b[${footerRow};1H\x1b[2K${fitAnsi(footerTxt, cols)}`);

    // 6. Modal overlay if active
    if (modal) drawModal(buf, rows, cols);

    // Position cursor inside input box (or hide when modal open)
    if (!modal && !busy) {
      const curCol = 6 + (cursor - viewStart);
      buf.push(`\x1b[${nextRow + 1};${Math.min(cols - 3, curCol)}H\x1b[?25h`);
    }

    out.write(buf.join(""));
  }

  function scheduleRender() {
    if (renderScheduled) return;
    renderScheduled = true;
    setImmediate(render);
  }

  // ── Actions ────────────────────────────────────────────────────────────────

  async function sendPrompt(text) {
    addItem({ type: "user", text });
    const msg = { type: "assistant", provider: site, text: "", streaming: true, meta: "" };
    addItem(msg);

    busy = true;
    busyLabel = `${SITES[site].name} thinking`;
    scheduleRender();
    const t0 = Date.now();

    try {
      const payload = {
        prompt: text,
        raw: true, // Interactive TUI uses natural chat mode
        ...(cur().chatId ? { chat_id: cur().chatId } : { new_chat: true }),
        ...(session ? { session } : {}),
      };
      const res = await api("POST", `/${site}/ask/stream`, payload, { json: false });
      let event = "", buf = "";
      await new Promise((resolve, reject) => {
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
            if (event === "message") {
              msg.text += data.delta ?? "";
              scheduleRender();
            } else if (event === "done") {
              if (data.chat_id) cur().chatId = data.chat_id;
              if (cur().title === "New chat" && data.chat_id) {
                cur().title = text.slice(0, 42).replace(/\s+/g, " ");
              }
              resolve();
            } else if (event === "error") {
              reject(new Error(data.error || "Server error"));
            }
          }
        });
        res.on("end", resolve);
        res.on("error", reject);
      });
      const secs = ((Date.now() - t0) / 1000).toFixed(1);
      msg.streaming = false;
      msg.meta = `${secs}s`;
    } catch (err) {
      msg.streaming = false;
      if (!msg.text) cur().items.pop();
      addItem({ type: "error", text: err.message });
    } finally {
      busy = false;
      busyLabel = "";
      scheduleRender();
    }
  }

  function runBash(cmd) {
    const item = { type: "bash", cmd, output: "", code: null };
    addItem(item);
    busy = true;
    busyLabel = `running ${cmd.split(/\s+/)[0]}`;
    scheduleRender();

    const child = process.platform === "win32"
      ? spawn("powershell.exe", ["-NoProfile", "-Command", cmd], { cwd: process.cwd() })
      : spawn(cmd, { shell: true, cwd: process.cwd() });
    const append = d => {
      item.output += d.toString().replace(/\r\n/g, "\n");
      if (item.output.length > 20000) item.output = item.output.slice(-20000);
      scheduleRender();
    };
    child.stdout.on("data", append);
    child.stderr.on("data", append);
    child.on("close", code => {
      item.output = item.output.trimEnd();
      item.code = code ?? 0;
      busy = false;
      busyLabel = "";
      scheduleRender();
    });
    child.on("error", err => {
      item.output += `\n${err.message}`;
      item.code = 1;
      busy = false;
      busyLabel = "";
      scheduleRender();
    });
  }

  async function openUsageModal(refresh = false) {
    modal = { type: "usage", loading: true, data: null, error: null };
    scheduleRender();
    try {
      const data = await api("GET", `/usage${refresh ? "?refresh=true" : ""}`);
      if (!modal || modal.type !== "usage") return;
      modal.loading = false;
      modal.data = data;
      scheduleRender();
    } catch (err) {
      if (!modal || modal.type !== "usage") return;
      modal.loading = false;
      modal.error = err.message;
      scheduleRender();
    }
  }

  async function openResumeModal() {
    modal = { type: "resume", loading: true, chats: [], filtered: [], query: "", idx: 0, error: null };
    scheduleRender();
    try {
      const data = await api("GET", `/${site}/chats?limit=50`);
      if (!modal || modal.type !== "resume") return;
      modal.loading = false;
      modal.chats = data.chats || [];
      modal.filtered = modal.chats;
      scheduleRender();
    } catch (err) {
      if (!modal || modal.type !== "resume") return;
      modal.loading = false;
      modal.error = err.message;
      scheduleRender();
    }
  }

  async function loadChatIntoViewport(chat) {
    modal = null;
    busy = true;
    busyLabel = `loading ${chat.title || "chat"}`;
    scheduleRender();
    try {
      const data = await api("GET", `/${site}/chats/${chat.id}`);
      cur().chatId = data.id;
      cur().title = data.title || "Untitled";
      cur().items = (data.messages || []).map(m => ({
        type: m.role === "user" ? "user" : "assistant",
        provider: site,
        text: m.content,
      }));
      scrollOffset = 0;
    } catch (err) {
      addItem({ type: "error", text: err.message });
    } finally {
      busy = false;
      busyLabel = "";
      scheduleRender();
    }
  }

  async function doRename(newTitle) {
    const t = newTitle.trim();
    if (!t) return;
    if (!cur().chatId) {
      cur().title = t;
      addItem({ type: "info", text: `${c.green}${I.ok}${c.reset} Title set to ${c.bold}${t}${c.reset} ${c.dim}(will sync once chat starts)${c.reset}` });
      return;
    }
    busy = true;
    busyLabel = "renaming chat";
    scheduleRender();
    try {
      await api("PATCH", `/${site}/chats/${cur().chatId}`, { title: t });
      cur().title = t;
      addItem({ type: "info", text: `${c.green}${I.ok}${c.reset} Renamed chat to ${c.bold}${t}${c.reset}` });
    } catch (err) {
      addItem({ type: "error", text: err.message });
    } finally {
      busy = false;
      busyLabel = "";
      scheduleRender();
    }
  }

  async function doClearChat() {
    const id = cur().chatId;
    if (id) {
      busy = true;
      busyLabel = "deleting chat";
      scheduleRender();
      try {
        await api("DELETE", `/${site}/chats/${id}`);
      } catch (err) {
        busy = false;
        busyLabel = "";
        addItem({ type: "error", text: err.message });
        return;
      }
      busy = false;
      busyLabel = "";
    }
    cur().chatId = null;
    cur().title = "New chat";
    cur().items = [];
    scrollOffset = 0;
    addItem({ type: "info", text: `${c.green}${I.ok}${c.reset} ${id ? `Deleted ${SITES[site].name} chat and started a fresh one.` : "Cleared chat."}` });
  }

  async function handleCommand(raw) {
    const parts = raw.trim().split(/\s+/);
    const cmd = parts[0].toLowerCase();
    const arg = raw.trim().slice(cmd.length).trim();

    if (cmd === "/exit" || cmd === "/quit") { quit(); return; }
    if (cmd === "/help") { modal = { type: "help" }; scheduleRender(); return; }
    if (cmd === "/new") {
      cur().chatId = null;
      cur().title = "New chat";
      cur().items = [];
      scrollOffset = 0;
      scheduleRender();
      return;
    }
    if (cmd === "/claude" || cmd === "/gpt" || cmd === "/chatgpt") {
      site = cmd === "/claude" ? "claude" : "chatgpt";
      scrollOffset = 0;
      scheduleRender();
      return;
    }
    if (cmd === "/resume") { await openResumeModal(); return; }
    if (cmd === "/rename") {
      if (arg) await doRename(arg);
      else { modal = { type: "rename", value: cur().title === "New chat" ? "" : cur().title }; scheduleRender(); }
      return;
    }
    if (cmd === "/clear") {
      cur().items = [];
      scrollOffset = 0;
      scheduleRender();
      return;
    }
    if (cmd === "/delete") {
      if (!cur().chatId) {
        addItem({ type: "info", text: `${c.dim}No active ${SITES[site].name} chat to delete — start or /resume a chat first.${c.reset}` });
        return;
      }
      modal = { type: "confirm_clear" };
      scheduleRender();
      return;
    }
    if (cmd === "/docs" || cmd === "/api") {
      addItem({ type: "info", lines: apiDocsLines() });
      return;
    }
    if (cmd === "/usage") {
      await openUsageModal(arg === "-r");
      return;
    }
    addItem({ type: "error", text: `Unknown command: ${cmd}. Type /help for commands.` });
  }

  function quit() {
    clearInterval(spinTimer);
    leaveScreen();
    console.log(`\n  ${c.dim}bye ${I.prompt}${c.reset}\n`);
    process.exit(0);
  }

  // ── Input handling ─────────────────────────────────────────────────────────

  process.stdin.on("keypress", (str, key) => {
    if (!key) return;
    if (key.ctrl && key.name === "c") { quit(); return; }

    // Modal key handling
    if (modal) {
      if (modal.type === "help") {
        modal = null; scheduleRender(); return;
      }
      if (modal.type === "usage") {
        if (key.name === "escape" || key.name === "q" || key.name === "return") { modal = null; scheduleRender(); return; }
        if (str === "r" && !modal.loading) { openUsageModal(true); return; }
        return;
      }
      if (modal.type === "confirm_clear") {
        if (key.name === "y" || key.name === "return") { modal = null; doClearChat(); }
        else if (key.name === "n" || key.name === "escape") { modal = null; scheduleRender(); }
        return;
      }
      if (modal.type === "rename") {
        if (key.name === "escape") { modal = null; scheduleRender(); return; }
        if (key.name === "return") { const v = modal.value; modal = null; doRename(v); return; }
        if (key.name === "backspace") { modal.value = modal.value.slice(0, -1); scheduleRender(); return; }
        if (str && !key.ctrl && !key.meta && str >= " ") { modal.value += str; scheduleRender(); }
        return;
      }
      if (modal.type === "resume") {
        if (key.name === "escape") { modal = null; scheduleRender(); return; }
        if (key.name === "up") { modal.idx = Math.max(0, modal.idx - 1); scheduleRender(); return; }
        if (key.name === "down") { modal.idx = Math.min(Math.max(0, modal.filtered.length - 1), modal.idx + 1); scheduleRender(); return; }
        if (key.name === "return") {
          const picked = modal.filtered[modal.idx];
          if (picked) loadChatIntoViewport(picked);
          return;
        }
        if (key.name === "backspace") {
          modal.query = modal.query.slice(0, -1);
          const q = modal.query.toLowerCase();
          modal.filtered = modal.chats.filter(ch => (ch.title || "").toLowerCase().includes(q));
          modal.idx = 0;
          scheduleRender();
          return;
        }
        if (str && !key.ctrl && !key.meta && str >= " ") {
          modal.query += str;
          const q = modal.query.toLowerCase();
          modal.filtered = modal.chats.filter(ch => (ch.title || "").toLowerCase().includes(q));
          modal.idx = 0;
          scheduleRender();
        }
        return;
      }
    }

    // Scrolling shortcuts
    if (key.name === "pageup" || (key.ctrl && key.name === "u")) { scrollOffset += 10; scheduleRender(); return; }
    if (key.name === "pagedown" || (key.ctrl && key.name === "d")) { scrollOffset = Math.max(0, scrollOffset - 10); scheduleRender(); return; }
    if (key.name === "end" && !input) { scrollOffset = 0; scheduleRender(); return; }

    if (busy) return;

    // Palette navigation
    const palette = getFilteredCommands();
    if (palette.length) {
      if (key.name === "up") { paletteIdx = (paletteIdx - 1 + palette.length) % palette.length; scheduleRender(); return; }
      if (key.name === "down") { paletteIdx = (paletteIdx + 1) % palette.length; scheduleRender(); return; }
      if (key.name === "tab") {
        input = palette[paletteIdx].cmd + (palette[paletteIdx].cmd === "/rename" ? " " : "");
        cursor = input.length;
        scheduleRender();
        return;
      }
      if (key.name === "escape") { input = ""; cursor = 0; scheduleRender(); return; }
    } else if (!input) {
      if (key.name === "up") { scrollOffset += 3; scheduleRender(); return; }
      if (key.name === "down") { scrollOffset = Math.max(0, scrollOffset - 3); scheduleRender(); return; }
    }

    // `?` on empty input opens shortcuts help; `!` on empty input enters bash mode
    if (str === "?" && !input && !bashMode) {
      modal = { type: "help" };
      scheduleRender();
      return;
    }
    if (str === "!" && !input && !bashMode) {
      bashMode = true;
      scheduleRender();
      return;
    }
    if (bashMode && key.name === "escape") {
      bashMode = false;
      input = "";
      cursor = 0;
      scheduleRender();
      return;
    }

    // Submit
    if (key.name === "return") {
      const val = input.trim();
      if (!val) { if (bashMode) { bashMode = false; scheduleRender(); } return; }
      if (palette.length && !val.includes(" ") && palette[paletteIdx] && val !== palette[paletteIdx].cmd) {
        const picked = palette[paletteIdx].cmd;
        input = ""; cursor = 0; paletteIdx = 0;
        if (picked === "/rename") { modal = { type: "rename", value: "" }; scheduleRender(); }
        else handleCommand(picked);
        return;
      }
      input = ""; cursor = 0; paletteIdx = 0;
      if (bashMode || val.startsWith("!")) {
        bashMode = false;
        const bashCmd = val.startsWith("!") ? val.slice(1).trim() : val;
        if (bashCmd) runBash(bashCmd);
      } else if (val.startsWith("/")) {
        handleCommand(val);
      } else {
        sendPrompt(val);
      }
      return;
    }

    // Line editing
    if (key.name === "left") { cursor = Math.max(0, cursor - 1); scheduleRender(); return; }
    if (key.name === "right") { cursor = Math.min(input.length, cursor + 1); scheduleRender(); return; }
    if (key.name === "home" || (key.ctrl && key.name === "a")) { cursor = 0; scheduleRender(); return; }
    if (key.name === "end" || (key.ctrl && key.name === "e")) { cursor = input.length; scheduleRender(); return; }
    if (key.ctrl && key.name === "u") { input = input.slice(cursor); cursor = 0; scheduleRender(); return; }
    if (key.name === "backspace") {
      if (cursor > 0) { input = input.slice(0, cursor - 1) + input.slice(cursor); cursor--; scheduleRender(); }
      else if (bashMode && !input) { bashMode = false; scheduleRender(); }
      return;
    }
    if (key.name === "delete") {
      if (cursor < input.length) { input = input.slice(0, cursor) + input.slice(cursor + 1); scheduleRender(); }
      return;
    }
    if (str && !key.ctrl && !key.meta && str >= " ") {
      input = input.slice(0, cursor) + str + input.slice(cursor);
      cursor += str.length;
      paletteIdx = 0;
      scheduleRender();
    }
  });

  out.on("resize", scheduleRender);
  process.on("SIGINT", quit);
  process.on("SIGTERM", quit);
  scheduleRender();
}

module.exports = { runTui };
