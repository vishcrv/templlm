#!/usr/bin/env node
"use strict";

const { detectPython } = require("./python");
const { ensureDeps }   = require("./deps");
const { c }            = require("./ui");

console.log(`
${c.bold}${c.cyan}┌────────────────────────────────────────┐
│         templlm installed!              │
└────────────────────────────────────────┘${c.reset}
`);

const py = detectPython();
if (!py) {
  console.warn(`${c.yellow}Python 3.10+ not found.${c.reset} Install it, then run:`);
  console.warn(`  pip install -r requirements.txt`);
  console.warn(`  python -m playwright install chromium\n`);
  console.log(`Then run ${c.cyan}templlm init${c.reset} to get started.\n`);
  process.exit(0);
}

console.log(`${c.dim}Using Python ${py.version} (${py.bin})${c.reset}`);

// ensureDeps returns false (never exits) on failure, so `npm install -g` never fails here
if (ensureDeps(py.bin)) {
  console.log(`
${c.green}${c.bold}✓ Ready!${c.reset}

${c.bold}Get started:${c.reset}
  ${c.cyan}templlm init${c.reset}      ← run this first to set up your browser & login
  ${c.cyan}templlm --help${c.reset}    ← all commands
`);
} else {
  console.error(`\nThen run ${c.cyan}templlm init${c.reset} to get started.\n`);
}
