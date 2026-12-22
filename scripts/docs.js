"use strict";

// Terminal API reference & contracts (`templlm docs` and `/docs` in TUI).

const { c, I } = require("./ui");
const { PORT } = require("./deps");

function apiDocsLines() {
  const base = `http://127.0.0.1:${PORT}`;
  const h = t => `${c.bold}${c.accent}${t}${c.reset}`;
  const ep = (m, p, d) => `  ${c.green}${m.padEnd(7)}${c.reset}${c.text}${p.padEnd(26)}${c.reset}${c.dim}${d}${c.reset}`;
  const f = (k, d) => `  ${c.peach}${k.padEnd(14)}${c.reset}${c.dim}${d}${c.reset}`;

  return [
    `${c.bold}${c.accent}templlm REST API${c.reset}  ${c.dim}local-only · ${base} · Swagger UI: ${base}/docs${c.reset}`,
    "",
    h("Core Behavior"),
    `  ${c.dim}${I.bullet} Auto new-chat:${c.reset} ${c.text}First hit without chat_id or session opens a fresh chat & returns chat_id.${c.reset}`,
    `  ${c.dim}${I.bullet} API mode (default):${c.reset} ${c.text}Prompts are framed as a stateless LLM API call (direct answer, no chat filler/memories; web search still works).${c.reset}`,
    `  ${c.dim}${I.bullet} Overrides:${c.reset} ${c.text}Pass "system": "..." for custom instructions, or "raw": true for normal chat.${c.reset}`,
    "",
    h("Endpoints"),
    ep("POST", "/ask", "Prompt default site (JSON)"),
    ep("POST", "/ask/stream", "Prompt default site (SSE stream)"),
    ep("POST", "/{site}/ask", "Prompt chatgpt or claude (JSON)"),
    ep("POST", "/{site}/ask/stream", "Prompt chatgpt or claude (SSE stream)"),
    ep("GET", "/{site}/chats", "List live account chats (?limit=50&q=...)"),
    ep("GET", "/{site}/chats/{id}", "Get chat title & message history"),
    ep("PATCH", "/{site}/chats/{id}", "Rename chat ({title})"),
    ep("DELETE", "/{site}/chats/{id}", "Delete chat from account"),
    ep("GET", "/usage", "Account quota (?refresh=true)"),
    ep("GET", "/sessions", "List named sessions (DELETE /sessions/{name})"),
    ep("GET", "/health", "Server & browser status (?check_login=true)"),
    ep("GET", "/api", "Machine-readable API contract JSON"),
    "",
    h("Request Body (AskRequest)"),
    f("prompt", "string (required) — the prompt to send"),
    f("system", "string? — custom system instructions (replaces API mode)"),
    f("raw", "boolean — true disables API mode framing (default false)"),
    f("chat_id", "string? — continue an existing chat"),
    f("new_chat", "boolean? — force new chat (defaults true if no chat_id/session)"),
    f("session", "string? — named session key (remembers chat_id per site)"),
    f("provider", "'chatgpt' | 'claude' (for /ask and /ask/stream)"),
    "",
    h("Response (AskResponse) & SSE Events"),
    `  ${c.dim}JSON:${c.reset} ${c.text}{ status, provider, session, chat_id, response, error }${c.reset}`,
    `  ${c.dim}SSE :${c.reset} ${c.text}event: start  ->  event: message ({delta})  ->  event: done ({full_response, chat_id})${c.reset}`,
    "",
    h("Examples"),
    `  ${c.dim}# New stateless API call (Claude):${c.reset}`,
    `  ${c.sky}curl -s ${base}/claude/ask -H "Content-Type: application/json" -d '{"prompt":"Return 3 JSON tags for Rust"}'${c.reset}`,
    "",
    `  ${c.dim}# Continue that chat using returned chat_id:${c.reset}`,
    `  ${c.sky}curl -s ${base}/claude/ask -H "Content-Type: application/json" -d '{"prompt":"Make them uppercase","chat_id":"<id>"}'${c.reset}`,
    "",
    `  ${c.dim}# Custom system prompt + SSE streaming (ChatGPT):${c.reset}`,
    `  ${c.sky}curl -N ${base}/chatgpt/ask/stream -H "Content-Type: application/json" -d '{"system":"Reply only in SQL","prompt":"Top 5 users"}'${c.reset}`,
  ];
}

function printApiDocs() {
  console.log("\n" + apiDocsLines().join("\n") + "\n");
}

module.exports = { apiDocsLines, printApiDocs };
