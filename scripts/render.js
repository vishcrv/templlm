"use strict";

// Streamed markdown → styled terminal text. Fed the answer in pieces, it keeps
// state across them (open code fence, half-received last line). Only used on
// a TTY: piped output stays raw markdown so scripts still get markdown.

const { c, I, stripAnsi, width } = require("./ui");

const M = "  ";   // left margin for the whole answer

// `code` and **bold**, restoring the line's base colour after each span
const inline = (s, base) => s
  .replace(/`([^`]+)`/g, (_, t) => `${c.codebg}${c.peach}${t}${c.reset}${base}`)
  .replace(/\*\*(.+?)\*\*/g, (_, t) => `${c.bold}${t}${c.reset}${base}`);

const visible = t => t.replace(/`|\*\*/g, "").length;

// Word-wrap to the terminal, hanging-indented under `first`; inline spans stay whole
function wrap(text, first, rest, base, max = width() - 1) {
  const out = [];
  let line = first, len = stripAnsi(first).length;
  // a word = run of non-space where `code` / **bold** spans stay whole, so "`x`." keeps its dot
  for (const tok of text.match(/(?:`[^`]*`|\*\*.+?\*\*|[^\s`]|`)+/g) || []) {
    const n = visible(tok);
    if (len + n + 1 > max && len > stripAnsi(rest).length) {
      out.push(line);
      line = rest; len = stripAnsi(rest).length;
    } else if (len > stripAnsi(first).length && line !== rest) {
      line += " "; len += 1;
    }
    line += base + inline(tok, base) + c.reset; len += n;
  }
  out.push(line);
  return out.join("\n") + "\n";
}

function createRenderer(write = s => process.stdout.write(s), maxWidth = null) {
  const w = () => maxWidth || width();
  // gap: force one blank line next (after headings and code boxes, whatever the source had)
  let buf = "", fence = null, blank = false, gap = false, prevList = false, wrote = false;

  function line(l) {
    if (fence !== null) {
      if (/^```\s*$/.test(l)) {
        write(`${M}${c.surface}╰${"─".repeat(Math.min(40, w() - 6))}${c.reset}\n`);
        fence = null;
        gap = true;
      } else {
        write(`${M}${c.surface}│${c.reset} ${c.text}${l}${c.reset}\n`);
      }
      return;
    }
    if (!l.trim()) { blank = true; return; }

    const item = l.match(/^(\s*)(?:([-*+])|(\d+)\.)\s+(.*)$/);
    // one blank line between blocks; loose lists' blank line between items is dropped
    if (wrote && (gap || /^```/.test(l) || (blank && !(item && prevList)))) write("\n");
    blank = gap = false;
    prevList = !!item;
    wrote = true;

    let m;
    if ((m = l.match(/^```\s*([\w+#.-]*)/))) {
      fence = m[1];
      const label = fence ? ` ${fence} ` : "";
      write(`${M}${c.surface}╭─${c.reset}${c.subtext}${label}${c.reset}${c.surface}${"─".repeat(Math.max(2, Math.min(40, w() - 8) - label.length))}${c.reset}\n`);
    } else if ((m = l.match(/^(#{1,6})\s+(.*)/))) {
      const col = m[1].length <= 2 ? c.accent : c.blue;
      write(`${M}${c.bold}${col}${inline(m[2], c.bold + col)}${c.reset}\n`);
      gap = true;
    } else if (item) {
      const pad    = M + " ".repeat(item[1].length);
      const marker = item[2] ? I.bullet : `${item[3]}.`;
      wrap(item[4], `${pad}${c.accent}${marker}${c.reset} `, pad + " ".repeat(marker.length + 1), c.text, w() - 1)
        .split("\n").forEach((s, i, a) => i < a.length - 1 && write(s + "\n"));
    } else if ((m = l.match(/^>\s?(.*)/))) {
      write(wrap(m[1], `${M}${c.surface}▍${c.reset} `, `${M}${c.surface}▍${c.reset} `, c.italic + c.subtext, w() - 1));
    } else {
      write(wrap(l.trim(), M, M, c.text, w() - 1));
    }
  }

  return {
    push(chunk) {
      buf += chunk;
      let i;
      while ((i = buf.indexOf("\n")) >= 0) { line(buf.slice(0, i)); buf = buf.slice(i + 1); }
    },
    end() {
      if (buf) line(buf);
      buf = "";
      if (fence !== null) line("```");
    },
  };
}

function renderLines(md, maxWidth = null) {
  let out = "";
  const r = createRenderer(s => { out += s; }, maxWidth);
  r.push(md || "");
  r.end();
  return out.replace(/\n$/, "").split("\n");
}

module.exports = { createRenderer, renderLines };

if (require.main === module) {
  // Self-check: render a sample and assert the structure survives
  let out = "";
  const r = createRenderer(s => out += s);
  const md = "## Title\n\nSome `code`, and **bold** text.\n\n- one\n\n- two\n\n1. first\n\n```python\nx = 1\n\ny = 2\n```\n\n> quoted";
  // feed in awkward pieces to exercise the buffering
  for (let i = 0; i < md.length; i += 7) r.push(md.slice(i, i + 7));
  r.end();
  const plain = stripAnsi(out);
  const want = ["Title", "code, and", "bold text.", `${I.bullet} one`, `${I.bullet} two`, "1. first", "╭─ python", "│ x = 1", "│ y = 2", "╰", "▍ quoted"];
  for (const w of want) if (!plain.includes(w)) throw new Error(`missing "${w}" in:\n${plain}`);
  if (/\n\n\s+• two/.test(plain)) throw new Error("blank line kept between list items");
  if (plain.includes("**") || plain.includes("`")) throw new Error("markdown markers leaked");
  process.stdout.write(out);
  console.log("\nrender ok");
}
