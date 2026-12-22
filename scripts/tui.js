"use strict";

// Full-screen chat TUI: alternate screen, raw-mode keys, bracketed paste, SGR mouse
// (click the site pill to switch, wheel scrolls; Shift+drag still selects text).
// Pure Node ANSI, zero npm deps.

const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const readline = require("readline");
const { c, bg, I, SITES, LOGO, stripAnsi, fmtAgo, quotaHint, usageLines } = require("./ui");
const { renderLines } = require("./render");
const { apiDocsLines } = require("./docs");
const { api, readSSE } = require("./deps");
const { HOME, SESSION_RE, readJson, readUsage, readSessions } = require("./home");
const { version } = require("../package.json");

const COMMANDS = [
  { cmd: "/new",     desc: "Start a fresh chat" },
  { cmd: "/resume",  desc: "Search & open a chat from your account" },
  { cmd: "/rename",  desc: "Rename this chat", arg: "title" },
  { cmd: "/delete",  desc: "Delete this chat from your account" },
  { cmd: "/copy",    desc: "Copy the last answer to the clipboard" },
  { cmd: "/export",  desc: "Save this chat as a markdown file", arg: "file" },
  { cmd: "/session", desc: "Use a named session  (off to leave it)", arg: "name" },
  { cmd: "/claude",  desc: "Switch to Claude" },
  { cmd: "/gpt",     desc: "Switch to ChatGPT" },
  { cmd: "/usage",   desc: "Account quota bars" },
  { cmd: "/docs",    desc: "REST API endpoints & curl examples" },
  { cmd: "/clear",   desc: "Clear the screen (the chat continues)" },
  { cmd: "/help",    desc: "Keyboard shortcuts" },
  { cmd: "/exit",    desc: "Quit templlm" },
];
// Commands that are fine while an answer is still streaming
const WHILE_BUSY = new Set(["/help", "/usage", "/docs", "/copy", "/export", "/clear", "/exit", "/quit"]);

const HISTORY_FILE = path.join(HOME, "history.json");
const SPIN = "⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏";
const SHELL = process.platform === "win32" ? "powershell" : path.basename(process.env.SHELL || "sh");
const SITE_BG = { chatgpt: bg.green, claude: bg.peach };

// Pad or truncate an ANSI string to an exact visible width
function fitAnsi(str, maxW) {
  if (maxW <= 0) return "";
  let vis = 0, out = "", i = 0;
  while (i < str.length) {
    if (str[i] === "\x1b") {
      const m = str.slice(i).match(/^\x1b\[[0-9;?]*[A-Za-z]/);
      if (m) { out += m[0]; i += m[0].length; continue; }
    }
    if (vis >= maxW) break;
    out += str[i];
    vis++;
    i++;
  }
  return out + (vis < maxW ? " ".repeat(maxW - vis) : "") + c.reset;
}

// Keep a background colour on across the resets inside `str`
const onBg = (str, b) => b && c.reset ? b + str.split(c.reset).join(c.reset + b) : str;
const pill = (text, b, f = c.crust) => `${b}${f}${c.bold} ${text} ${c.reset}`;
const vlen = s => stripAnsi(s).length;
const center = (s, w) => " ".repeat(Math.max(0, Math.floor((w - vlen(s)) / 2))) + s;
const clock = t => new Date(t).toTimeString().slice(0, 5);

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
      while (line.length > maxW) { out.push(line.slice(0, maxW)); line = line.slice(maxW); }
    }
    if (line) out.push(line);
  }
  return out.length ? out : [""];
}

// Input text → hard-wrapped display lines, each remembering where it starts in the text
function layoutInput(text, w) {
  const lines = [];
  let start = 0;
  for (const seg of text.split("\n")) {
    if (!seg.length) lines.push({ start, text: "" });
    for (let i = 0; i < seg.length; i += w) lines.push({ start: start + i, text: seg.slice(i, i + w) });
    start += seg.length + 1;
  }
  return lines;
}

// Clipboard: clip.exe wants UTF-16 with a BOM; elsewhere pbcopy or the OSC 52 escape
function copyToClipboard(text, out) {
  return new Promise(resolve => {
    const osc = () => { out.write(`\x1b]52;c;${Buffer.from(text).toString("base64")}\x07`); resolve(); };
    if (process.platform !== "win32" && process.platform !== "darwin") return osc();
    const proc = spawn(process.platform === "win32" ? "clip" : "pbcopy", [], { stdio: ["pipe", "ignore", "ignore"] });
    proc.on("error", osc);
    proc.on("close", code => code === 0 ? resolve() : osc());
    proc.stdin.end(process.platform === "win32"
      ? Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, "utf16le")])
      : text);
  });
}

async function runTui(startSite, startSession) {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    throw new Error("Interactive TUI requires a TTY terminal.");
  }

  // Per-site chat so switching /claude <-> /gpt keeps each conversation.
  // fresh: in a named session, the next message starts a new chat instead of continuing it.
  const blank = () => ({ chatId: null, title: "New chat", items: [], fresh: false });
  const stateBySite = { chatgpt: blank(), claude: blank() };
  const cur = () => stateBySite[site];

  let site = startSite;
  let session = startSession || null;
  let input = "";
  let cursor = 0;
  let scrollOffset = 0;   // lines scrolled up from the bottom (0 = follow the newest)
  let busy = null;        // null | { label, t0 }
  let spinIdx = 0;
  let paletteIdx = 0;
  let bashMode = false;
  let pasting = false, pastedCR = false;
  let modal = null;       // null | { type: help | usage | resume | rename | confirm_delete, ... }
  let toast = null;       // { text, col }
  let toastTimer = null;
  let renderScheduled = false;
  let lastViewH = 10;
  let sitePillCols = [0, 0];   // header columns of the clickable site pill
  let mouseBuf = null;         // an SGR mouse report being read: ESC [ < b ; x ; y M|m

  const history = readJson(HISTORY_FILE, []);
  let histIdx = null, histDraft = "";

  const out = process.stdout;
  const cwdShort = () => {
    const home = os.homedir();
    const p = process.cwd();
    return p.startsWith(home) ? "~" + p.slice(home.length) : p;
  };

  function showToast(text, col = c.green) {
    toast = { text, col };
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toast = null; scheduleRender(); }, 3000);
    scheduleRender();
  }

  const setBusy = label => { busy = label ? { label, t0: Date.now() } : null; scheduleRender(); };

  function addItem(item, st = cur()) {
    st.items.push(item);
    scrollOffset = 0;
    scheduleRender();
  }

  const info = text => addItem({ type: "info", lines: [text] });

  // ── Screen setup ───────────────────────────────────────────────────────────
  out.write("\x1b[?1049h\x1b[?2004h\x1b[?1000h\x1b[?1006h\x1b[2J");   // alternate screen, bracketed paste, mouse
  readline.emitKeypressEvents(process.stdin);
  process.stdin.setRawMode(true);
  process.stdin.resume();

  const spinTimer = setInterval(() => {
    if (busy) { spinIdx = (spinIdx + 1) % SPIN.length; scheduleRender(); }
  }, 90);

  // ── Viewport content ───────────────────────────────────────────────────────

  function welcomeLines(cols, viewH) {
    const q = quotaHint(readUsage()[site]);
    const tip = (k, d) => `${c.accent}${k.padEnd(9)}${c.reset}${c.subtext}${d.padEnd(22)}${c.reset}`;
    const rest = [
      center(`${c.subtext}turn any llm chat into a rest api${c.reset}  ${c.dim}v${version}${c.reset}`, cols),
      "",
      center(`${pill(SITES[site].name, SITE_BG[site])}${session ? `  ${c.cool}◆ ${session}${c.reset}` : ""}${q ? `  ${q}` : ""}`, cols),
      "",
      "",
      center(`${tip("/resume", "open a past chat")}  ${tip("/usage", "quota bars")}`, cols),
      center(`${tip("/new", "fresh chat")}  ${tip("/session", "named session")}`, cols),
      center(`${tip("!cmd", `run in ${SHELL}`)}  ${tip("?", "all shortcuts")}`, cols),
    ];
    // the full logo when the screen has room for it, else a one-line wordmark
    const head = LOGO.length + 1 + rest.length <= viewH ? [...LOGO.map(l => center(l, cols)), ""]
               : [center(`${c.bold}${c.text}templlm${c.reset}`, cols)];
    const lines = [...head, ...rest];
    const top = Math.max(0, Math.floor((viewH - lines.length) / 2) - 1);
    return [...Array(top).fill(""), ...lines];
  }

  // Rendered lines for one item; markdown is cached until the text or width changes
  function itemLines(it, w) {
    const lines = [];
    if (it.type === "user") {
      for (const l of wrapPlain(it.text, w - 4)) {
        lines.push(`  ${bg.surface0}${c.cool}▌${c.reset}${bg.surface0} ${c.text}${l}${" ".repeat(Math.max(0, w - 3 - l.length))}${c.reset}`);
      }
    } else if (it.type === "assistant") {
      const s = SITES[it.provider];
      lines.push(`  ${s.color}${I[it.provider]}${c.reset} ${c.bold}${c.text}${s.name}${c.reset}${it.at ? `  ${c.dim}${clock(it.at)}${c.reset}` : ""}`);
      if (it.text) {
        const key = `${w}|${it.text.length}`;
        if (it._key !== key) { it._key = key; it._lines = renderLines(it.text, w); }
        lines.push(...it._lines);
        if (it.streaming) lines[lines.length - 1] += ` ${c.accent}▍${c.reset}`;
      } else if (it.streaming) {
        lines.push(`  ${c.accent}${SPIN[spinIdx]}${c.reset} ${c.dim}thinking · ${Math.floor((Date.now() - it.at) / 1000)}s${c.reset}`);
      }
      if (it.meta) lines.push(`  ${c.dim}${it.meta}${c.reset}`);
    } else if (it.type === "bash") {
      const badge = it.code == null ? `${c.yellow}${SPIN[spinIdx]} running${c.reset}`
                  : it.code === 0   ? `${c.green}${I.ok} 0${c.reset}` : `${c.red}${I.err} ${it.code}${c.reset}`;
      lines.push(`  ${c.peach}${c.bold}$${c.reset} ${c.text}${c.bold}${it.cmd}${c.reset}  ${badge}${it.ms != null ? `  ${c.dim}${(it.ms / 1000).toFixed(1)}s${c.reset}` : ""}`);
      if (it.output) {
        const key = `${w}|${it.output.length}`;
        if (it._key !== key) { it._key = key; it._lines = wrapPlain(it.output, w - 4); }
        for (const ol of it._lines) lines.push(`  ${c.surface}│${c.reset} ${c.subtext}${ol}${c.reset}`);
      }
    } else if (it.type === "info") {
      for (const l of it.lines) lines.push(`  ${l}`);
    } else if (it.type === "error") {
      for (const l of wrapPlain(it.text, w - 4)) lines.push(`  ${c.red}${I.err} ${l}${c.reset}`);
    }
    lines.push("");
    return lines;
  }

  function viewportLines(w, viewH) {
    const items = cur().items;
    if (!items.length) return welcomeLines(w, viewH);
    return ["", ...items.flatMap(it => itemLines(it, w))];
  }

  function paletteMatches() {
    if (bashMode || !input.startsWith("/") || /\s/.test(input)) return [];
    const q = input.toLowerCase();
    return COMMANDS.filter(x => x.cmd.startsWith(q));
  }

  // ── Modals ─────────────────────────────────────────────────────────────────

  function modalContent(rows, innerW) {
    const content = [];
    if (modal.type === "help") {
      const row = (k, d) => `${c.peach}${k.padEnd(17)}${c.reset}${c.text}${d}${c.reset}`;
      content.push(`${c.bold}${c.blue}Keys${c.reset}`);
      content.push(row("Enter", "send  ·  Ctrl+J / Alt+Enter new line"));
      content.push(row("Ctrl+P / Ctrl+N", "previous / next from history"));
      content.push(row("PgUp / PgDn", "scroll  ·  wheel, or ↑/↓ on empty input"));
      content.push(row("Click site", "switch Claude ⇄ ChatGPT  ·  Shift+drag selects"));
      content.push(row("End", "jump to the newest message"));
      content.push(row("Ctrl+W / Ctrl+U", "delete word / to line start"));
      content.push(row("Ctrl+L", "redraw the screen"));
      content.push(row("Esc", "clear input  ·  leave shell mode"));
      content.push(row("Ctrl+C", "clear input, then quit"));
      content.push(row("!", `shell mode (${SHELL}, in ${cwdShort()})`));
      content.push("");
      content.push(`${c.bold}${c.blue}Commands${c.reset}  ${c.dim}type / to see what each does${c.reset}`);
      for (let i = 0; i < COMMANDS.length; i += 4) {
        content.push(COMMANDS.slice(i, i + 4).map(x => `${c.accent}${x.cmd.padEnd(Math.floor(innerW / 4))}${c.reset}`).join(""));
      }
      content.push("");
      content.push(`${c.dim}any key to close${c.reset}`);
    } else if (modal.type === "confirm_delete") {
      content.push(`${c.text}Permanently delete ${c.bold}"${cur().title}"${c.reset}${c.text} from your ${SITES[site].name} account?${c.reset}`);
      content.push("");
      content.push(`${pill("y", bg.red)} ${c.text}delete${c.reset}     ${pill("n", bg.surface)} ${c.dim}keep it${c.reset}`);
    } else if (modal.type === "rename") {
      content.push(`${c.dim}was  ${cur().title}${c.reset}`);
      content.push(`${c.cool}${I.prompt}${c.reset} ${c.text}${modal.value}${c.reset}${c.accent}▏${c.reset}`);
      content.push("");
      content.push(`${c.dim}Enter save · Esc cancel${c.reset}`);
    } else if (modal.type === "resume") {
      content.push(`${c.sky}⌕${c.reset} ${c.text}${modal.query}${c.reset}${c.accent}▏${c.reset}${modal.query ? "" : `${c.dim}type to filter${c.reset}`}`);
      content.push(`${c.surface}${"─".repeat(innerW)}${c.reset}`);
      if (modal.loading) content.push(`${c.accent}${SPIN[spinIdx]}${c.reset} ${c.dim}fetching chats from ${SITES[site].name}…${c.reset}`);
      else if (modal.error) content.push(`${c.red}${I.err} ${modal.error}${c.reset}`);
      else if (!modal.filtered.length) content.push(`${c.dim}No matching chats.${c.reset}`);
      else {
        const maxShow = Math.min(12, Math.max(4, rows - 14));
        const start = Math.max(0, Math.min(modal.idx - Math.floor(maxShow / 2), modal.filtered.length - maxShow));
        modal.filtered.slice(start, start + maxShow).forEach((ch, i) => {
          const sel = start + i === modal.idx;
          const ago = fmtAgo(ch.updated_at);
          const t = (ch.title || "Untitled").slice(0, innerW - 12).padEnd(innerW - 12);
          const line = `${sel ? `${c.accent}${I.prompt} ${c.bold}${c.text}` : `  ${c.subtext}`}${t}${c.reset} ${c.dim}${ago.padStart(9)}${c.reset}`;
          content.push(sel ? onBg(fitAnsi(line, innerW), bg.surface0) : line);
        });
      }
      content.push("");
      content.push(`${c.dim}↑/↓ select · Enter open · Esc cancel${c.reset}`);
    } else if (modal.type === "usage") {
      if (modal.loading) content.push("", `${c.accent}${SPIN[spinIdx]}${c.reset} ${c.dim}fetching account limits…${c.reset}`);
      else if (modal.error) content.push("", `${c.red}${I.err} ${modal.error}${c.reset}`);
      else content.push(...usageLines(modal.data));
      content.push("", `${c.dim}r refresh live · Esc close${c.reset}`);
      if (content[0] === "") content.shift();
    }
    return content;
  }

  const MODAL_TITLE = {
    help: () => "Shortcuts", usage: () => "Account usage", rename: () => "Rename chat",
    confirm_delete: () => "Delete chat", resume: () => `Resume a ${SITES[site].name} chat${modal.loading ? "" : `  ${modal.filtered.length}/${modal.chats.length}`}`,
  };

  function drawModal(buf, rows, cols) {
    const boxW = Math.min(cols - 4, 80);
    const left = Math.max(1, Math.floor((cols - boxW) / 2) + 1);
    const innerW = boxW - 4;
    const content = modalContent(rows, innerW).slice(0, rows - 4);
    const border = modal.type === "confirm_delete" ? c.red : c.accent;
    const title = ` ${MODAL_TITLE[modal.type]()} `;
    const boxH = content.length + 2;
    const top = Math.max(1, Math.floor((rows - boxH) / 2));
    const edge = (row, l, r, label = "") =>
      buf.push(`\x1b[${row};${left}H${bg.mantle}${border}${l}─${c.bold}${label}${c.reset}${bg.mantle}${border}${"─".repeat(Math.max(0, boxW - 3 - vlen(label)))}${r}${c.reset}`);
    edge(top, "╭", "╮", title);
    content.forEach((line, i) => {
      buf.push(`\x1b[${top + 1 + i};${left}H${bg.mantle}${border}│${c.reset}${onBg(` ${fitAnsi(line, innerW)} `, bg.mantle)}${border}│${c.reset}`);
    });
    edge(top + boxH - 1, "╰", "╯");
  }

  // ── Frame ──────────────────────────────────────────────────────────────────

  function render() {
    renderScheduled = false;
    const cols = Math.max(50, out.columns || 80);
    const rows = Math.max(16, out.rows || 24);
    const W = cols - 1;                   // last column is the scrollbar
    const st = cur();
    const isBash = bashMode || input.startsWith("!");

    // Input box layout (grows with the text, up to 8 lines)
    const innerW = cols - 10;
    const inLines = layoutInput(input, innerW);
    let curLine = 0;
    inLines.forEach((l, i) => { if (l.start <= cursor) curLine = i; });
    const shownN = Math.min(8, inLines.length);
    const firstShown = Math.max(0, Math.min(curLine - shownN + 1, inLines.length - shownN));

    const palette = modal ? [] : paletteMatches();
    if (paletteIdx >= palette.length) paletteIdx = 0;
    const palN = Math.min(8, palette.length);
    const paletteH = palN ? palN + 2 : 0;

    const viewTop = 2;
    const viewH = Math.max(3, rows - 1 - paletteH - (shownN + 2) - 1);
    lastViewH = viewH;

    const all = viewportLines(W, viewH);
    const maxScroll = Math.max(0, all.length - viewH);
    scrollOffset = Math.max(0, Math.min(scrollOffset, maxScroll));
    const endIdx = all.length - scrollOffset;
    const startIdx = Math.max(0, endIdx - viewH);
    const visible = all.slice(startIdx, endIdx);

    const buf = ["\x1b[?25l"];

    // 1. Header bar
    const q = quotaHint(readUsage()[site]);
    const status = toast ? `${toast.col}${toast.text}${c.reset}`
      : busy ? `${c.accent}${SPIN[spinIdx]} ${busy.label}${c.reset} ${c.dim}${Math.floor((Date.now() - busy.t0) / 1000)}s${c.reset}`
      : `${c.green}●${c.reset} ${c.dim}ready${c.reset}`;
    sitePillCols = [12, 13 + SITES[site].name.length];   // after " " + 9-wide templlm pill + " "
    const rightHdr = `${q ? `${q}  ${c.surface}│${c.reset}  ` : ""}${status} `;
    const pills = ` ${pill("templlm", bg.accent)} ${pill(SITES[site].name, SITE_BG[site])}`
      + `${session ? ` ${c.cool}◆ ${session}${c.reset}` : ""}  `;
    const idTag = st.chatId ? ` ${c.dim}${st.chatId.slice(0, 8)}${c.reset}` : "";
    // the title gets whatever room is left, so the status on the right never falls off
    const room = Math.max(3, cols - vlen(pills) - vlen(idTag) - vlen(rightHdr) - 1);
    const title = st.title.length > room ? st.title.slice(0, room - 1) + "…" : st.title;
    const leftHdr = `${pills}${c.text}${title}${c.reset}${idTag}`;
    const gap = Math.max(1, cols - vlen(leftHdr) - vlen(rightHdr));
    buf.push(`\x1b[1;1H${fitAnsi(onBg(leftHdr + " ".repeat(gap) + rightHdr, bg.mantle), cols)}`);

    // 2. Viewport + scrollbar (dimmed behind a modal)
    const thumbH = all.length > viewH ? Math.max(1, Math.round(viewH * viewH / all.length)) : 0;
    const thumbTop = thumbH ? Math.round((viewH - thumbH) * (startIdx / maxScroll)) : 0;
    for (let i = 0; i < viewH; i++) {
      const line = visible[i] ?? "";
      const body = modal ? `${c.surface}${stripAnsi(line)}` : line;
      const sb = !thumbH ? " " : i >= thumbTop && i < thumbTop + thumbH ? `${c.accent}┃${c.reset}` : `${c.surface0}│${c.reset}`;
      buf.push(`\x1b[${viewTop + i};1H${fitAnsi(body, W)}${sb}`);
    }
    if (scrollOffset > 0 && !modal) {
      const tag = ` ↓ ${scrollOffset} more · End `;
      buf.push(`\x1b[${viewTop + viewH - 1};${Math.max(1, W - tag.length - 1)}H${bg.surface0}${c.yellow}${tag}${c.reset}`);
    }

    // 3. Slash command palette
    let row = viewTop + viewH;
    if (palN) {
      const pW = Math.min(cols - 4, 66);
      const first = Math.max(0, Math.min(paletteIdx - palN + 1, palette.length - palN));
      buf.push(`\x1b[${row++};1H${fitAnsi(`  ${c.surface}╭─${c.reset}${c.dim} commands ${c.reset}${c.surface}${"─".repeat(pW - 13)}╮${c.reset}`, cols)}`);
      palette.slice(first, first + palN).forEach((item, k) => {
        const sel = first + k === paletteIdx;
        const name = item.cmd + (item.arg ? ` ${c.dim}<${item.arg}>` : "");
        let txt = `${sel ? `${c.accent}${I.prompt}` : " "} ${c.bold}${sel ? c.accent : c.text}${fitAnsi(name, 18)}${c.dim}${item.desc}${c.reset}`;
        txt = fitAnsi(txt, pW - 4);
        if (sel) txt = onBg(txt, bg.surface0) + c.reset;   // highlight stops before the border
        buf.push(`\x1b[${row++};1H${fitAnsi(`  ${c.surface}│${c.reset} ${txt} ${c.surface}│${c.reset}`, cols)}`);
      });
      buf.push(`\x1b[${row++};1H${fitAnsi(`  ${c.surface}╰${"─".repeat(pW - 2)}╯${c.reset}`, cols)}`);
    }

    // 4. Input box, labelled in its borders
    const boxCol = isBash ? c.peach : busy ? c.surface : c.cool;
    const boxW = cols - 4;
    const label = isBash ? `${c.peach}${c.bold}$ ${SHELL}${c.reset}` : `${SITES[site].color}${I[site]} ${SITES[site].name}${c.reset}`;
    const rLabel = isBash ? `${c.dim}${cwdShort()}${c.reset}`
                 : input.length > 200 ? `${c.dim}${input.length} chars${c.reset}`
                 : session ? `${c.cool}◆ ${session}${c.reset}` : "";
    const edge = (l, r, a = "", b = "") => {
      const fill = Math.max(1, boxW - 4 - (a ? vlen(a) + 2 : 0) - (b ? vlen(b) + 2 : 0));
      return `  ${boxCol}${l}─${c.reset}${a ? ` ${a} ` : ""}${boxCol}${"─".repeat(fill)}${c.reset}${b ? ` ${b} ` : ""}${boxCol}─${r}${c.reset}`;
    };
    const inputTop = row;
    buf.push(`\x1b[${row++};1H${fitAnsi(edge("╭", "╮", label, rLabel), cols)}`);
    for (let k = 0; k < shownN; k++) {
      const li = firstShown + k;
      const mark = li === 0 ? (isBash ? `${c.peach}${c.bold}!` : `${SITES[site].color}${c.bold}${I.prompt}`) : `${c.surface}┊`;
      let body = `${c.text}${inLines[li].text}`;
      if (!input && li === 0) {
        body = busy ? `${c.dim}${busy.label}… type ahead, send when it's done${c.reset}`
             : bashMode ? `${c.dim}${SHELL} command · Esc to leave${c.reset}`
             : `${c.dim}Ask ${SITES[site].name} anything · / commands · ! shell · ? keys${c.reset}`;
      }
      buf.push(`\x1b[${row++};1H${fitAnsi(`  ${boxCol}│${c.reset} ${mark}${c.reset} ${fitAnsi(body, innerW)} ${boxCol}│${c.reset}`, cols)}`);
    }
    const hint = inLines.length > shownN ? `${c.dim}${inLines.length} lines${c.reset}` : `${c.dim}⏎ send · ^J newline${c.reset}`;
    buf.push(`\x1b[${row++};1H${fitAnsi(edge("╰", "╯", "", hint), cols)}`);

    // 5. Footer keycaps (one column short: writing the bottom-right cell can scroll)
    const key = (k, d) => `${bg.surface0}${c.text} ${k} ${c.reset} ${c.dim}${d}${c.reset}`;
    const footer = `  ${key("?", "keys")}  ${key("/", "commands")}  ${key("!", "shell")}  ${key("^P", "history")}  ${key("PgUp", "scroll")}  ${key("^C", "quit")}`;
    buf.push(`\x1b[${rows};1H${fitAnsi(footer, cols - 1)}`);

    // 6. Modal on top
    if (modal) drawModal(buf, rows, cols);

    // Cursor in the input box
    if (!modal) {
      const col = 7 + (cursor - inLines[curLine].start);
      buf.push(`\x1b[${inputTop + 1 + curLine - firstShown};${Math.min(cols - 2, col)}H\x1b[?25h`);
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
    const st = cur(), s = site;   // the answer belongs to this site even if you switch mid-stream
    addItem({ type: "user", text, at: Date.now() }, st);
    const msg = { type: "assistant", provider: s, text: "", streaming: true, meta: "", at: Date.now() };
    addItem(msg, st);
    setBusy(`${SITES[s].name} thinking`);

    try {
      // Named session: continue its chat unless /new asked for a fresh one
      const target = st.chatId ? { chat_id: st.chatId } : session && !st.fresh ? {} : { new_chat: true };
      const res = await api("POST", `/${s}/ask/stream`, { prompt: text, raw: true, ...target, ...(session && { session }) }, { json: false });
      const done = await readSSE(res, delta => {
        if (!msg.text && busy) busy.label = `${SITES[s].name} writing`;
        msg.text += delta;
        scheduleRender();
      });
      if (done.chat_id) {
        st.chatId = done.chat_id;
        if (st.title === "New chat") st.title = text.replace(/\s+/g, " ").slice(0, 42);
      }
      st.fresh = false;
      const words = msg.text.trim().split(/\s+/).filter(Boolean).length;
      msg.meta = `${((Date.now() - msg.at) / 1000).toFixed(1)}s · ${words} words`;
    } catch (err) {
      if (!msg.text) st.items.splice(st.items.indexOf(msg), 1);
      addItem({ type: "error", text: err.message }, st);
    } finally {
      msg.streaming = false;
      setBusy(null);
    }
  }

  function runBash(cmd) {
    const item = { type: "bash", cmd, output: "", code: null };
    addItem(item);
    setBusy(`running ${cmd.split(/\s+/)[0]}`);
    const t0 = Date.now();
    const child = process.platform === "win32"
      ? spawn("powershell.exe", ["-NoProfile", "-Command", cmd], { cwd: process.cwd() })
      : spawn(cmd, { shell: true, cwd: process.cwd() });
    const append = d => {
      item.output += d.toString().replace(/\r\n/g, "\n");
      if (item.output.length > 20000) item.output = item.output.slice(-20000);
      scheduleRender();
    };
    const finish = code => {
      if (item.code != null) return;
      item.output = item.output.trimEnd();
      item.code = code ?? 0;
      item.ms = Date.now() - t0;
      setBusy(null);
    };
    child.stdout.on("data", append);
    child.stderr.on("data", append);
    child.on("close", finish);
    child.on("error", err => { item.output += `\n${err.message}`; finish(1); });
  }

  async function openUsageModal(refresh = false) {
    modal = { type: "usage", loading: true, data: null, error: null };
    scheduleRender();
    try {
      const data = await api("GET", `/usage${refresh ? "?refresh=true" : ""}`);
      if (modal?.type === "usage") Object.assign(modal, { loading: false, data });
    } catch (err) {
      if (modal?.type === "usage") Object.assign(modal, { loading: false, error: err.message });
    }
    scheduleRender();
  }

  async function openResumeModal() {
    modal = { type: "resume", loading: true, chats: [], filtered: [], query: "", idx: 0, error: null };
    scheduleRender();
    try {
      const data = await api("GET", `/${site}/chats?limit=50`);
      if (modal?.type === "resume") Object.assign(modal, { loading: false, chats: data.chats || [], filtered: data.chats || [] });
    } catch (err) {
      if (modal?.type === "resume") Object.assign(modal, { loading: false, error: err.message });
    }
    scheduleRender();
  }

  function filterResume() {
    const q = modal.query.toLowerCase();
    modal.filtered = modal.chats.filter(ch => (ch.title || "").toLowerCase().includes(q));
    modal.idx = 0;
    scheduleRender();
  }

  async function loadChat(id) {
    const st = cur(), s = site;
    setBusy("loading chat");
    try {
      const data = await api("GET", `/${s}/chats/${id}`);
      st.chatId = data.id;
      st.title = data.title || "Untitled";
      st.fresh = false;
      st.items = (data.messages || []).map(m => m.role === "user"
        ? { type: "user", text: m.content || "" }
        : { type: "assistant", provider: s, text: m.content || "" });
      scrollOffset = 0;
    } catch (err) {
      addItem({ type: "error", text: err.message }, st);
    } finally {
      setBusy(null);
    }
  }

  // In a named session, show the chat it remembers for this site
  function attachSession() {
    const st = cur();
    if (!session || st.chatId || st.items.length || st.fresh) return;
    const id = readSessions()[session]?.chats?.[site];
    if (id) loadChat(id);
  }

  async function doRename(newTitle) {
    const t = newTitle.trim();
    if (!t) return;
    const st = cur();
    if (!st.chatId) {
      st.title = t;
      showToast(`${I.ok} Title set (the site names the chat once it starts)`);
      return;
    }
    setBusy("renaming chat");
    try {
      await api("PATCH", `/${site}/chats/${st.chatId}`, { title: t });
      st.title = t;
      showToast(`${I.ok} Renamed to ${t}`);
    } catch (err) {
      addItem({ type: "error", text: err.message }, st);
    } finally {
      setBusy(null);
    }
  }

  async function doDelete() {
    const st = cur();
    setBusy("deleting chat");
    try {
      await api("DELETE", `/${site}/chats/${st.chatId}`);
      Object.assign(st, blank());
      scrollOffset = 0;
      showToast(`${I.ok} Deleted · fresh ${SITES[site].name} chat`);
    } catch (err) {
      addItem({ type: "error", text: err.message }, st);
    } finally {
      setBusy(null);
    }
  }

  async function doCopy() {
    const last = [...cur().items].reverse().find(it => it.type === "assistant" && it.text);
    if (!last) { showToast(`${I.warn} No answer to copy yet`, c.yellow); return; }
    await copyToClipboard(last.text, out);
    showToast(`${I.ok} Copied ${last.text.length} chars`);
  }

  function doExport(file) {
    const st = cur();
    const msgs = st.items.filter(it => (it.type === "user" || it.type === "assistant") && it.text);
    if (!msgs.length) { showToast(`${I.warn} Nothing to export yet`, c.yellow); return; }
    const slug = st.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "chat";
    const target = path.resolve(file || `templlm-${slug}.md`);
    const md = [`# ${st.title}`, ""];
    for (const it of msgs) md.push(`**${it.type === "user" ? "You" : SITES[it.provider].name}:**`, "", it.text.trim(), "");
    try {
      fs.writeFileSync(target, md.join("\n"));
      showToast(`${I.ok} Saved ${path.basename(target)}`);
      info(`${c.green}${I.ok}${c.reset} ${c.dim}exported ${msgs.length} messages to${c.reset} ${c.text}${target}${c.reset}`);
    } catch (err) {
      addItem({ type: "error", text: err.message });
    }
  }

  function doSession(arg) {
    if (!arg) {
      const known = Object.keys(readSessions());
      info(`${session ? `${c.cool}◆ ${session}${c.reset}` : `${c.dim}no named session${c.reset}`}  ${c.dim}· /session <name> · /session off${known.length ? ` · known: ${known.join(", ")}` : ""}${c.reset}`);
      return;
    }
    if (arg.toLowerCase() === "off") {
      session = null;
      showToast(`${I.ok} Left the named session`);
      return;
    }
    if (!SESSION_RE.test(arg)) {
      addItem({ type: "error", text: "Session names: letters, digits, _ . - (up to 64, not starting with . or -)" });
      return;
    }
    session = arg;
    stateBySite.chatgpt = blank();
    stateBySite.claude = blank();
    scrollOffset = 0;
    showToast(`${I.ok} Session ◆ ${arg}`);
    attachSession();
  }

  async function handleCommand(raw) {
    const cmd = raw.trim().split(/\s+/)[0].toLowerCase();
    const arg = raw.trim().slice(cmd.length).trim();
    if (busy && !WHILE_BUSY.has(cmd)) { showToast(`${I.warn} Wait for ${busy.label} to finish`, c.yellow); return; }

    switch (cmd) {
      case "/exit": case "/quit": return quit();
      case "/help": modal = { type: "help" }; return scheduleRender();
      case "/new":
        Object.assign(cur(), blank(), { fresh: !!session });
        scrollOffset = 0;
        return scheduleRender();
      case "/claude": case "/gpt": case "/chatgpt":
        site = cmd === "/claude" ? "claude" : "chatgpt";
        scrollOffset = 0;
        scheduleRender();
        return attachSession();
      case "/resume": return openResumeModal();
      case "/rename":
        if (arg) return doRename(arg);
        modal = { type: "rename", value: cur().title === "New chat" ? "" : cur().title };
        return scheduleRender();
      case "/delete":
        if (!cur().chatId) { showToast(`${I.warn} No ${SITES[site].name} chat to delete yet`, c.yellow); return; }
        modal = { type: "confirm_delete" };
        return scheduleRender();
      case "/clear": cur().items = []; scrollOffset = 0; return scheduleRender();
      case "/copy": return doCopy();
      case "/export": return doExport(arg);
      case "/session": return doSession(arg);
      case "/docs": case "/api": return addItem({ type: "info", lines: apiDocsLines() });
      case "/usage": return openUsageModal(arg === "-r");
    }
    addItem({ type: "error", text: `Unknown command ${cmd} · type / to see them all` });
  }

  function submit() {
    const val = input.trim();
    const shell = bashMode || val.startsWith("!");
    if (!val) { bashMode = false; return scheduleRender(); }
    if (busy && !val.startsWith("/")) { showToast(`${I.warn} Still busy: ${busy.label}`, c.yellow); return; }

    if (history[history.length - 1] !== (bashMode ? `!${val}` : val)) history.push(bashMode ? `!${val}` : val);
    if (history.length > 200) history.splice(0, history.length - 200);
    histIdx = null;
    input = ""; cursor = 0; paletteIdx = 0; bashMode = false;

    if (shell) { const cmd = val.replace(/^!/, "").trim(); if (cmd) runBash(cmd); }
    else if (val.startsWith("/")) handleCommand(val);
    else sendPrompt(val);
    scheduleRender();
  }

  function quit() {
    clearInterval(spinTimer);
    try { fs.writeFileSync(HISTORY_FILE, JSON.stringify(history)); } catch {}
    out.write("\x1b[?1006l\x1b[?1000l\x1b[?2004l\x1b[?1049l\x1b[?25h");
    try { process.stdin.setRawMode(false); } catch {}
    console.log(`\n  ${c.dim}bye ${I.prompt}${c.reset}\n`);
    process.exit(0);
  }

  // ── Input editing ──────────────────────────────────────────────────────────

  const setInput = (v, pos = v.length) => { input = v; cursor = pos; scheduleRender(); };
  const lineStart = pos => pos > 0 ? input.lastIndexOf("\n", pos - 1) + 1 : 0;
  const insert = s => { setInput(input.slice(0, cursor) + s + input.slice(cursor), cursor + s.length); paletteIdx = 0; histIdx = null; };
  const wordLeft = () => { let i = cursor; while (i > 0 && /\s/.test(input[i - 1])) i--; while (i > 0 && !/\s/.test(input[i - 1])) i--; return i; };
  const wordRight = () => { let i = cursor; while (i < input.length && /\s/.test(input[i])) i++; while (i < input.length && !/\s/.test(input[i])) i++; return i; };

  function historyStep(dir) {
    if (!history.length) return;
    if (histIdx == null) { if (dir > 0) return; histDraft = input; histIdx = history.length; }
    histIdx += dir;
    if (histIdx < 0) histIdx = 0;
    if (histIdx >= history.length) { histIdx = null; return setInput(histDraft); }
    setInput(history[histIdx]);
  }

  // Up/Down inside a multi-line input: same column on the previous/next line
  function moveLine(dir) {
    const start = lineStart(cursor);
    const col = cursor - start;
    if (dir < 0) {
      if (!start) return false;
      cursor = Math.min(lineStart(start - 1) + col, start - 1);
    } else {
      const next = input.indexOf("\n", cursor);
      if (next < 0) return false;
      const nextEnd = input.indexOf("\n", next + 1);
      cursor = Math.min(next + 1 + col, nextEnd < 0 ? input.length : nextEnd);
    }
    scheduleRender();
    return true;
  }

  function modalKey(str, key) {
    if (modal.type === "help") { modal = null; return; }
    if (modal.type === "usage") {
      if (["escape", "q", "return"].includes(key.name)) modal = null;
      else if (str === "r" && !modal.loading) openUsageModal(true);
      return;
    }
    if (modal.type === "confirm_delete") {
      if (key.name === "y") { modal = null; doDelete(); }
      else if (["n", "escape", "return"].includes(key.name)) modal = null;
      return;
    }
    const field = modal.type === "rename" ? "value" : "query";
    if (key.name === "escape") { modal = null; return; }
    if (modal.type === "resume" && key.name === "up") { modal.idx = Math.max(0, modal.idx - 1); return; }
    if (modal.type === "resume" && key.name === "down") { modal.idx = Math.min(Math.max(0, modal.filtered.length - 1), modal.idx + 1); return; }
    if (key.name === "return") {
      if (modal.type === "rename") { const v = modal.value; modal = null; doRename(v); }
      else { const picked = modal.filtered[modal.idx]; if (picked) { modal = null; loadChat(picked.id); } }
      return;
    }
    if (key.name === "backspace") modal[field] = modal[field].slice(0, -1);
    else if (str && !key.ctrl && !key.meta && str >= " ") modal[field] += str;
    else return;
    if (modal.type === "resume") filterResume();
  }

  function onMouse(report, pressed) {
    const [b, x, y] = report.split(";").map(Number);
    if (b === 64 || b === 65) {   // wheel
      const dir = b === 64 ? 1 : -1;
      if (modal?.type === "resume") modal.idx = Math.max(0, Math.min(modal.filtered.length - 1, modal.idx - dir));
      else if (!modal) scrollOffset = Math.max(0, scrollOffset + dir * 3);
      return scheduleRender();
    }
    if (b === 0 && pressed && !modal && y === 1 && x >= sitePillCols[0] && x <= sitePillCols[1]) {
      handleCommand(site === "claude" ? "/gpt" : "/claude");
    }
  }

  process.stdin.on("keypress", (str, key) => {
    if (!key) return;

    // readline splits mouse reports into single keys: gather them back up
    if (key.code === "[<") { mouseBuf = ""; return; }
    if (mouseBuf != null) {
      if (str === "M" || str === "m") { onMouse(mouseBuf, str === "M"); mouseBuf = null; }
      else if (str && /^[\d;]$/.test(str) && mouseBuf.length < 20) mouseBuf += str;
      else mouseBuf = null;
      return;
    }

    // Bracketed paste: newlines go into the input instead of sending it
    if (key.name === "paste-start") { pasting = true; pastedCR = false; return; }
    if (key.name === "paste-end") { pasting = false; return; }
    if (pasting) {
      if (modal) return;
      if (key.name === "return") { pastedCR = true; insert("\n"); }
      else if (key.name === "enter") { if (!pastedCR) insert("\n"); pastedCR = false; }
      else if (str) { pastedCR = false; insert(str === "\t" ? "  " : str); }
      return;
    }

    if (key.ctrl && key.name === "c") {
      if (input || bashMode) { bashMode = false; return setInput(""); }
      return quit();
    }
    if (modal) { modalKey(str, key); return scheduleRender(); }
    if (key.ctrl && key.name === "l") { out.write("\x1b[2J"); return scheduleRender(); }

    // Scrolling
    const page = Math.max(3, lastViewH - 2);
    if (key.name === "pageup") { scrollOffset += page; return scheduleRender(); }
    if (key.name === "pagedown") { scrollOffset = Math.max(0, scrollOffset - page); return scheduleRender(); }
    if (key.ctrl && key.name === "home") { scrollOffset = Infinity; return scheduleRender(); }
    if ((key.ctrl && key.name === "end") || (key.name === "end" && !input)) { scrollOffset = 0; return scheduleRender(); }

    // Command palette
    const palette = paletteMatches();
    if (palette.length) {
      if (key.name === "up") { paletteIdx = (paletteIdx - 1 + palette.length) % palette.length; return scheduleRender(); }
      if (key.name === "down") { paletteIdx = (paletteIdx + 1) % palette.length; return scheduleRender(); }
      if (key.name === "tab" || (key.name === "return" && input !== palette[paletteIdx].cmd)) {
        const p = palette[paletteIdx];
        if (p.arg) return setInput(p.cmd + " ");     // let the argument be typed
        input = p.cmd;
        return submit();
      }
    }

    // History & multi-line cursor movement
    if (key.ctrl && key.name === "p") return historyStep(-1);
    if (key.ctrl && key.name === "n") return historyStep(1);
    if (key.name === "up" || key.name === "down") {
      const dir = key.name === "up" ? -1 : 1;
      if (histIdx != null) return historyStep(dir);
      if (input.includes("\n") && moveLine(dir)) return;
      if (!input) { scrollOffset = Math.max(0, scrollOffset - dir * 3); return scheduleRender(); }
      return;
    }

    if (!input && !bashMode && str === "?") { modal = { type: "help" }; return scheduleRender(); }
    if (!input && !bashMode && str === "!") { bashMode = true; return scheduleRender(); }
    if (key.name === "escape") { bashMode = false; histIdx = null; return setInput(""); }

    // Send, or a new line with Ctrl+J / Alt+Enter
    if (key.name === "enter" || (key.name === "return" && key.meta)) return insert("\n");
    if (key.name === "return") return submit();

    // Line editing
    if (key.name === "left") { cursor = key.ctrl || key.meta ? wordLeft() : Math.max(0, cursor - 1); return scheduleRender(); }
    if (key.name === "right") { cursor = key.ctrl || key.meta ? wordRight() : Math.min(input.length, cursor + 1); return scheduleRender(); }
    if (key.name === "home" || (key.ctrl && key.name === "a")) { cursor = lineStart(cursor); return scheduleRender(); }
    if (key.name === "end" || (key.ctrl && key.name === "e")) { const e = input.indexOf("\n", cursor); cursor = e < 0 ? input.length : e; return scheduleRender(); }
    if (key.ctrl && key.name === "u") return setInput(input.slice(cursor), 0);
    if (key.ctrl && key.name === "k") return setInput(input.slice(0, cursor), cursor);
    if ((key.ctrl && key.name === "w") || (key.meta && key.name === "backspace")) { const i = wordLeft(); return setInput(input.slice(0, i) + input.slice(cursor), i); }
    if (key.name === "backspace") {
      if (cursor > 0) return setInput(input.slice(0, cursor - 1) + input.slice(cursor), cursor - 1);
      if (bashMode) { bashMode = false; scheduleRender(); }
      return;
    }
    if (key.name === "delete") return setInput(input.slice(0, cursor) + input.slice(cursor + 1), cursor);
    if (str && !key.ctrl && !key.meta && str >= " ") insert(str);
  });

  out.on("resize", () => { out.write("\x1b[2J"); scheduleRender(); });
  process.on("SIGINT", quit);
  process.on("SIGTERM", quit);
  scheduleRender();
  attachSession();
}

module.exports = { runTui };
