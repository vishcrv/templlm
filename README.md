<img width="1536" height="864" alt="templlm: ChatGPT and Claude as a local REST API, through your own logged-in browser, with no API key" src="https://github.com/user-attachments/assets/9fb68a90-5b8f-4845-b92b-74d36db0f921" />

<div align="center">
  <h1>templlm: ChatGPT &amp; Claude as a local REST API, no API key</h1>
  <p><strong>your browser is the API key.</strong></p>
  <p>templlm turns the ChatGPT and Claude tabs you're already logged into into HTTP endpoints on <code>localhost</code>.<br />Anything that can send a request can use them: a Python script, a Node app, <code>curl</code>, a cron job.</p>
  <p><code>no API key · no billing · no SDK · both sites in parallel</code></p>
  <br />

  [![npm version](https://img.shields.io/npm/v/templlm?style=flat-square&color=black)](https://www.npmjs.com/package/templlm)
  [![npm downloads](https://img.shields.io/npm/dm/templlm?style=flat-square&color=black)](https://www.npmjs.com/package/templlm)
  [![license](https://img.shields.io/npm/l/templlm?style=flat-square&color=black)](./LICENSE)
  [![node](https://img.shields.io/badge/node-18.3%2B-black?style=flat-square)](https://nodejs.org)
  [![python](https://img.shields.io/badge/python-3.10%2B-black?style=flat-square)](https://python.org)
</div>

<br />

<div align="center">
  <table>
    <tr>
      <td align="center" width="140">
        <img src="./assets/openai.svg" width="28" height="28" alt="ChatGPT logo" /><br />
        <strong>ChatGPT</strong><br />
        <sub>POST /chatgpt/ask</sub>
      </td>
      <td align="center" width="140">
        <img src="./assets/claude-color.svg" width="28" height="28" alt="Claude logo" /><br />
        <strong>Claude</strong><br />
        <sub>POST /claude/ask</sub>
      </td>
    </tr>
  </table>
</div>

```bash
npm install -g templlm
templlm init        # log in to ChatGPT and/or Claude once, in templlm's own Chrome
curl -s localhost:8000/claude/ask --json '{"prompt": "explain this regex: ^\\d{3}-\\d{4}$"}'
```

> [!WARNING]
> templlm automates the regular chatgpt.com and claude.ai web apps with Playwright. It's meant for education, experiments and personal use. It isn't affiliated with or endorsed by OpenAI or Anthropic, and you're responsible for following each site's Terms of Service. For production or commercial work, use the official APIs.

---

## What is templlm?

A small server on your machine. It keeps a Chrome window (where you're logged in to chatgpt.com and claude.ai) in the background, and exposes each site's chat as a REST endpoint. A request comes in, templlm types the prompt into the real chat, reads the answer back as markdown and returns it as JSON or a stream.

```
your script / app / curl  →  localhost:8000  →  templlm  →  Chrome tab (your login)  →  ChatGPT · Claude
```

<p align="center">
  <img src="./assets/api.png" width="860" alt="Terminal showing curl calls to localhost:8000/claude/ask and /chatgpt/ask returning JSON, and an SSE stream from /claude/ask/stream" />
</p>

You're using your existing chat accounts, so there's no API key to create and nothing billed per token. Your plan's normal limits still apply, and templlm reads them from the sites so you can see where you stand.

It also has a terminal chat for when you just want to ask something ([see below](#terminal)), but the endpoints are the main thing.

### What you get

| | |
|---|---|
| **REST endpoints per site** | `POST /chatgpt/ask` and `POST /claude/ask`, answering in JSON or as a Server-Sent Events stream. |
| **Both sites in parallel** | Each site has its own tab, so a ChatGPT request and a Claude request run at the same time. |
| **API-style answers** | Each request starts a fresh chat with short "answer like an API" instructions. Pass your own `system` text, or `raw: true` to send the prompt untouched. |
| **Named sessions** | `"session": "my-app"` keeps continuing one chat per site, across restarts and alongside other projects. |
| **Your chat history over HTTP** | List, search, read, rename and delete the chats in your accounts. |
| **Real usage limits** | Claude's 5-hour and weekly windows and ChatGPT's per-feature quotas, read from the sites themselves. |
| **Local only** | Listens on `127.0.0.1` with no CORS. Your traffic goes to the two sites and nowhere else. |

### templlm vs the official APIs

| | templlm | OpenAI / Anthropic API |
|---|---|---|
| API key | none, it uses your logged-in browser | required |
| Cost | your existing ChatGPT / Claude plan (free works) | pay per token |
| Limits | your plan's chat limits (`GET /usage`) | API rate limits and quotas |
| Models | whatever the chat app gives your account | any API model you pick |
| Throughput | one tab per site, so one request per site at a time | high throughput, production SLAs |
| Good for | personal tools, scripts, prototypes | production and commercial apps |

---

## Quick start

```bash
npm install -g templlm
templlm init
```

The setup wizard installs the Python packages and Playwright's Chromium, opens one Chrome window with ChatGPT and Claude tabs for you to log in, then checks each login and sets your default site. You only do this once; the logins stay in templlm's own Chrome profile.

After that, any `templlm` command starts the server if it isn't running. Chrome starts minimized and templlm opens its tabs in the background, so it never jumps in front of what you're doing. Check it's up:

```bash
curl localhost:8000/health
```

Need Python, Node or Chrome first? See [installation](#installation).

---

## Call ChatGPT or Claude from your code

Each site has its own endpoint. ChatGPT and Claude answer in parallel; requests to the same site wait their turn.

<details open>
<summary><b>Python</b></summary>
<br />

```python
import requests

API = "http://localhost:8000"

r = requests.post(f"{API}/claude/ask", json={"prompt": "summarise this in 3 bullet points: ..."}).json()
print(r["response"])

# keep a conversation going under a name, even across restarts
requests.post(f"{API}/claude/ask", json={"prompt": "here's my schema: ...", "session": "my-app"})
r = requests.post(f"{API}/claude/ask", json={"prompt": "now add an index", "session": "my-app"}).json()
```

</details>

<details>
<summary><b>JavaScript / Node</b></summary>
<br />

```javascript
const res = await fetch("http://localhost:8000/chatgpt/ask", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ prompt: "refactor this function: ...", system: "Reply with code only" }),
});

const { response, chat_id } = await res.json();
```

</details>

<details>
<summary><b>Streaming (Server-Sent Events)</b></summary>
<br />

```javascript
const res = await fetch("http://localhost:8000/claude/ask/stream", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ prompt: "write me a sorting algorithm" }),
});

let event = "", buf = "";
for await (const chunk of res.body) {
  buf += new TextDecoder().decode(chunk);
  const lines = buf.split("\n");
  buf = lines.pop();
  for (const line of lines) {
    if (line.startsWith("event:")) event = line.slice(6).trim();
    else if (line.startsWith("data:") && event === "message") {
      process.stdout.write(JSON.parse(line.slice(5)).delta);
    }
  }
}
```

Each `data:` line is JSON; see [streaming format](#streaming-format).

</details>

<details>
<summary><b>curl</b></summary>
<br />

```bash
# a one-off question
curl -s localhost:8000/chatgpt/ask -H "Content-Type: application/json" \
  -d '{"prompt": "give me a bubble sort in Python"}'

# continue that chat: send back the chat_id from the answer
curl -s localhost:8000/chatgpt/ask -H "Content-Type: application/json" \
  -d '{"prompt": "now in Go", "chat_id": "<chat_id>"}'

# stream it
curl -N localhost:8000/claude/ask/stream -H "Content-Type: application/json" \
  -d '{"prompt": "explain Raft in 4 bullets"}'
```

</details>

### How a request is answered

- No `chat_id` and no `session`: templlm opens a **new chat**, answers, and returns its `chat_id`. Requests don't leak into each other.
- Send `chat_id` back to continue that exact chat, or use a [`session`](#sessions) name and let templlm remember it for you.
- Your prompt goes in with short instructions to answer like an API: no greetings, no memory of your other chats, web search when it needs current facts. Pass `"system": "..."` to use your own instructions instead, or `"raw": true` to send the prompt exactly as written.

### Sessions

A session is a name, such as `"my-app"`, that remembers one chat per site. Ask with it and templlm continues that session's chat on that site; if there isn't one yet, it starts one and remembers it. Your code never has to store a `chat_id`, and its context never mixes with another project's.

- It survives server restarts, `templlm init` and closed terminals. Sessions live in `~/.templlm/sessions/<name>.json`.
- ChatGPT and Claude stay separate conversations. The session holds one chat on each, and neither sees the other.
- If you delete the remembered chat on the site, the next request starts a new one and remembers that instead.
- `"new_chat": true` with a session restarts that session's chat on that site.
- Names use letters, digits and `_ . -`, up to 64 characters.

### Your chats, over HTTP

The same tabs give you your account's chat history:

```bash
curl -s "localhost:8000/claude/chats?limit=20&q=postgres"         # list or search
curl -s localhost:8000/claude/chats/<chat_id>                      # title + every message
curl -s -X PATCH localhost:8000/claude/chats/<chat_id> \
  -H "Content-Type: application/json" -d '{"title": "Postgres indexes"}'
curl -s -X DELETE localhost:8000/claude/chats/<chat_id>
```

A listed chat looks like `{"id", "title", "updated_at"}`. Reading one returns `{"id", "provider", "title", "messages": [{"role": "user" | "assistant", "content"}]}`.

### Account limits

templlm reads your account's quota from the sites' own responses, the same data their apps show. It doesn't count anything itself.

| Site | What you get | Where it comes from |
|------|--------------|---------------------|
| Claude | 5-hour and weekly windows: % used, reset time, status | the `message_limit` event in every Claude reply, plus the org usage API on paid plans |
| ChatGPT | plan, quota left per feature (thinking, images, deep research, uploads) with reset times, and model limits when they apply | `conversation/init` and `wham/usage`, which chatgpt.com loads itself |

`GET /usage` returns the last known numbers instantly (they're saved in `~/.templlm/usage.json`). `GET /usage?refresh=true` fetches fresh ones in a separate tab without disturbing a running chat. These come from internal site responses, so they can change without notice.

---

## API reference

| Method | Endpoint | What it does |
|--------|----------|--------------|
| `POST` | `/chatgpt/ask` · `/claude/ask` | ask that site, full answer as JSON |
| `POST` | `/chatgpt/ask/stream` · `/claude/ask/stream` | ask that site, streamed as SSE |
| `POST` | `/ask` · `/ask/stream` | ask the site named in `provider`, or your default site |
| `GET` | `/{site}/chats` | your recent chats on that site (`?limit=50&q=search`) |
| `GET` | `/{site}/chats/{chat_id}` | one chat's title and messages |
| `PATCH` | `/{site}/chats/{chat_id}` | rename it (`{"title": "..."}`) |
| `DELETE` | `/{site}/chats/{chat_id}` | delete it from your account |
| `GET` | `/usage` · `/{site}/usage` | account limits; `?refresh=true` fetches them now |
| `GET` | `/sessions` | named sessions and the chat each one remembers per site |
| `DELETE` | `/sessions/{name}` | forget a session (its chats stay in your accounts) |
| `GET` | `/health` | server and browser status; `?check_login=true` also checks each login |
| `GET` | `/api` | a JSON summary of these endpoints with ready-to-run curl examples |

`{site}` is `chatgpt` or `claude`. Interactive Swagger docs are at `http://localhost:8000/docs`, and `templlm docs` prints the same cheat sheet in your terminal.

**Request body** (every `ask` endpoint):

| Field | Type | Default | Meaning |
|-------|------|---------|---------|
| `prompt` | string | required | 1 to 100,000 characters |
| `system` | string | API-mode instructions | your own instructions, sent ahead of the prompt |
| `raw` | bool | `false` | `true` sends the prompt exactly as written, with no instructions added |
| `chat_id` | string | none | continue this chat (the `chat_id` from an earlier answer); wins over `session` and `new_chat` |
| `session` | string | none | continue that session's chat on this site, or start it |
| `new_chat` | bool | `true` without `chat_id` or `session` | start a fresh chat; with a `session`, restart that session's chat on this site |
| `provider` | `chatgpt` / `claude` | your default site | only for `/ask` and `/ask/stream` |

**`ask` response:** `{"status": "ok", "provider": "claude", "session": null, "chat_id": "...", "response": "..."}`, or `{"status": "error", "provider": "...", "error": "..."}` when something failed. Unknown sites and malformed names or ids get a `422`.

**`/health` response:** `status` (`ok` / `degraded`), `browser_alive`, `default_provider`, `headless`, `session_exists`, and `sites.<site>.tab_open` (plus `logged_in` and `error` with `?check_login=true`).

### Streaming format

`/…/ask/stream` sends Server-Sent Events, and every `data:` line is one JSON object:

| Event | Data | When |
|-------|------|------|
| `start` | `{"status": "started", "provider": "...", "session": "..."}` | prompt accepted |
| `message` | `{"delta": "..."}` | the next piece of the answer; append it as is |
| `done` | `{"full_response": "...", "provider": "...", "session": "...", "chat_id": "..."}` | the answer is finished |
| `error` | `{"error": "..."}` | something failed |

Pieces arrive a paragraph or block at a time, not word by word. The chat sites re-render the page while they type, so templlm only sends a block once it has stopped changing.

### Answers are markdown

templlm turns the page back into plain markdown. Headings keep their `#`, lists keep `1.` and `-`, inline code keeps its backticks, and code blocks come back fenced with their language (` ```python `). Bold and italics come through as plain text, and the sites' code-block buttons (Copy, Run) are dropped.

---

## Terminal

The same server gives you ChatGPT and Claude in your terminal.

```bash
templlm "what's the difference between Promise.all and Promise.allSettled?"   # your default site
templlm -c "write a debounce function in TypeScript"                          # Claude
templlm -g "explain what EXPLAIN ANALYZE does in Postgres"                    # ChatGPT
templlm -c "summarise this file: $(cat notes.txt)"                             # feed it a file
templlm -g "write a README for this script" > README.draft.md                 # piped: plain markdown
```

Run `templlm` with nothing after it for a full-screen chat. Answers stream in as rendered markdown, the header shows the site, the chat and your 5-hour quota, and the input box grows for multi-line prompts.

<p align="center">
  <img src="./assets/chat.png" width="860" alt="templlm's full-screen chat: a question about retrying fetch, Claude's answer with a TypeScript code block and bullet points, and the input box" />
</p>

Each site keeps its own conversation, so switching back picks up where you left off. Type `/` for the command palette:

<p align="center">
  <img src="./assets/commands.png" width="860" alt="templlm's welcome screen with the slash command palette open, listing /new, /resume, /rename, /delete, /copy, /export, /session and /claude" />
</p>

| In the chat | Does |
|---|---|
| `/gpt` · `/claude`, or click the site name | switch site |
| `/new` | fresh chat on the current site |
| `/resume` | search your account's chats and open one, history included |
| `/rename <title>` · `/delete` | rename or delete the current chat in your account |
| `/copy` | copy the last answer to the clipboard |
| `/export [file]` | save the chat as markdown |
| `/session my-app` | tie the chat to a [session](#sessions); `/session off` leaves it |
| `/usage` | quota bars for both accounts (`r` refreshes) |
| `/docs` · `/clear` · `/exit` | REST API cheat sheet, clear the screen, leave |
| `!git status` | run a shell command inline (PowerShell on Windows) |
| `?` | every keyboard shortcut |

Enter sends. Ctrl+J or Alt+Enter adds a line, and pasted text keeps its line breaks. Ctrl+P and Ctrl+N step through your earlier prompts (kept in `~/.templlm/history.json`). PgUp, PgDn and the mouse wheel scroll. Hold Shift to select text with the mouse. Ctrl+C clears the input, and quits when it's already empty.

### CLI reference

```
templlm "prompt"          ask your default site (fresh chat)
templlm -c "prompt"       ask Claude   (--claude)
templlm -g "prompt"       ask ChatGPT  (--gpt)
templlm -s my-app "…"     continue a named session's chat (works with -c / -g, or no prompt for the chat)
templlm -- "-x prompt"    a prompt that starts with "-"
templlm                   full-screen chat: / commands, ! shell, ? keys
templlm docs              REST API endpoints and curl examples
templlm init              setup wizard: Chrome, logins, default site (also: setup)
templlm use <site>        set the default site: chatgpt | claude
templlm usage             account limits for both sites (-r / --refresh to fetch now)
templlm sessions          named sessions (sessions forget <name>)
templlm status            check the server, start or stop it
templlm stop              stop the server and templlm's Chrome
templlm logs              follow the server log
templlm --version         print the version
templlm --help            all commands
```

In a terminal, answers are rendered with headings, bullets, highlighted inline code, boxed code blocks, a spinner while it thinks, and a footer with the time taken and your quota. The colours are neutral greys with white and cool-blue accents, made for dark terminals.

- Piped (`templlm -c "…" > notes.md`), you get plain markdown with no colours, spinner or footer.
- `NO_COLOR=1` turns colours off and `FORCE_COLOR=1` forces them on.
- `TEMPLLM_ICONS=nerd` uses Nerd Font icons, if your font has them.

---

## How it works

### Mode A: your Chrome (recommended)

templlm starts Google Chrome with its own profile (`~/.templlm/chrome-profile`), separate from your everyday browser, and connects to it with Playwright over the Chrome DevTools Protocol (`--remote-debugging-port=9222`). You log in to ChatGPT and/or Claude in that window once.

- Chrome starts minimized, and templlm opens one background tab per site the first time that site is used. It doesn't touch any other tabs. `templlm stop` closes the server and that Chrome.
- Logins stay in that profile across restarts and upgrades.
- If a site shows a Cloudflare "verify you are human" check, templlm brings that tab to the front and asks you to complete it. It never clicks through it for you.

### Mode B: headless

Playwright launches its own Chromium in the background, so no Chrome install is needed. It suits servers and CI. It never logs in by itself: it needs a valid `~/.templlm/session.json` (Playwright storage state, which can hold both sites), and without one, requests to a site fail with a clear error.

### Switching between ChatGPT and Claude

Both sites are always available. Use `/claude/ask` or `/chatgpt/ask`, or set `"provider"` on `/ask`. In the terminal, use `-c` / `-g`, or `/claude` / `/gpt` in the chat.

The default site (for `/ask` and plain `templlm "…"`) is `PROVIDER` in `~/.templlm/.env`. Change it with `templlm use claude`. The CLI picks it up right away; `/ask` picks it up after the next server start.

### Security

The API has no authentication, so anything that can reach it can use your logged-in chat accounts. That's why, by default, the server listens only on `127.0.0.1` (other machines on your network can't reach it) and sends no CORS headers (web pages you visit can't call it from your browser). Call it from scripts, servers and apps on the same machine; a web frontend on another origin won't be able to use it.

---

## Configuration

Everything user-specific lives in `~/.templlm` (or `$TEMPLLM_HOME`), so `npm update -g` never wipes it:

| File | What |
|------|------|
| `.env` | the settings below; written by `templlm init` and `templlm use` |
| `chrome-profile/` | templlm's Chrome profile, with your logins |
| `sessions/` | named sessions |
| `usage.json` | last known account limits |
| `history.json` | prompts you sent from the terminal chat |
| `server.log` | the server log (`templlm logs`) |
| `session.json` | mode B login state (you provide it) |

Upgrading from 1.0 moves your old `.env` and Chrome profile here automatically on first run.

```dotenv
PROVIDER=chatgpt                # default site: chatgpt | claude
CDP_URL=http://127.0.0.1:9222   # blank = headless mode
HEADLESS=false                  # show or hide the browser in headless mode
SESSION_FILE=~/.templlm/session.json
RESPONSE_TIMEOUT=120            # seconds to wait for one answer
HOST=127.0.0.1                  # keep it local: the API has no auth
PORT=8000
```

`HOST` and `PORT` only apply when you run the server yourself (`python run.py`). The `templlm` CLI always uses `127.0.0.1:8000`.

---

## FAQ

### Can I use ChatGPT without an API key?
Yes. templlm uses the ChatGPT account you're logged into at chatgpt.com, so you don't need an OpenAI API key. Claude works the same way through claude.ai, with no Anthropic API key.

### Can I call ChatGPT or Claude from Python or JavaScript for free?
If your plan is free, yes. `POST localhost:8000/chatgpt/ask` with `{"prompt": "..."}` from any language and you get the answer back as JSON. You're limited by your plan's chat limits, not by token billing.

### Is it an OpenAI-compatible API?
Not directly. templlm has its own small JSON API (`{"prompt": "..."}` in, `{"response": "..."}` out). An adapter to the OpenAI format is a few lines in any language.

### Does it work with the free ChatGPT and Claude plans?
Yes. It uses whatever your account has, free or paid. `GET /usage` (or `templlm usage`) shows your plan's limits.

### Can I use ChatGPT and Claude at the same time?
Yes. Each site has its own tab, so a request to ChatGPT and one to Claude run in parallel, even from two different projects.

### How does my project keep its conversation context?
Use a [named session](#sessions). With `"session": "my-app"`, every request continues the same chat on that site, across restarts and alongside other projects.

### Is there a ChatGPT or Claude CLI too?
Yes. `templlm -c "…"` asks Claude, `templlm -g "…"` asks ChatGPT, and plain `templlm` opens the full-screen chat.

### Is it free?
templlm is free and open source (MIT). It runs on your existing ChatGPT and Claude plans, so there's no per-token cost, but your plan's usage limits apply.

### What happens when ChatGPT or Claude change their website?
templlm reads the page, so a redesign can break it until it's updated. The selectors live in one table (`PROVIDERS` in `app/browser.py`), so fixes are usually small. Please open an issue if a site stops working.

### Is this allowed?
templlm drives the normal web apps the way you would by hand, and automating them may conflict with a site's Terms of Service. Use it for personal and experimental work, and use the official APIs for production or commercial work.

### Does it work on Windows, macOS and Linux?
Yes, with Node 18.3+, Python 3.10+ and Google Chrome (for the recommended mode).

---

## Troubleshooting

| You see | Do this |
|---|---|
| `Claude is not logged in` (or ChatGPT) | Log in again in templlm's Chrome window, or run `templlm init` |
| `Cloudflare 'verify you are human' check` | Tick the box yourself in templlm's Chrome window, then ask again |
| Stuck, or answers look wrong | `templlm stop`, then ask again. Everything restarts fresh |
| `templlm stop` warns that port 8000 is still in use | another program (or an old templlm from a different folder) holds the port; stop it, then ask again |
| `Chrome not found` | Install [Google Chrome](https://google.com/chrome), then run `templlm init` |
| Something else | `templlm logs` shows the server live, and `templlm status` shows what's running |

---

## Installation

<details>
<summary><b>Linux</b></summary>
<br />

```bash
# arch / manjaro
sudo pacman -S python python-pip nodejs npm
yay -S google-chrome

# ubuntu / debian
sudo apt install python3 python3-pip nodejs npm
# chrome: https://google.com/chrome

# fedora
sudo dnf install python3 python3-pip nodejs npm
sudo dnf install google-chrome-stable
```

> On some distros, npm's global bins land in `~/.local/bin`:
> ```bash
> echo 'export PATH="$HOME/.local/bin:$PATH"' >> ~/.bashrc && source ~/.bashrc
> ```

</details>

<details>
<summary><b>macOS</b></summary>
<br />

```bash
brew install python node
brew install --cask google-chrome
```

</details>

<details>
<summary><b>Windows</b></summary>
<br />

```powershell
winget install Python.Python.3
winget install OpenJS.NodeJS
winget install Google.Chrome
```

> Run PowerShell as Administrator for global npm installs, or:
> ```powershell
> npm config set prefix "$env:APPDATA\npm"
> ```

</details>

Then:

```bash
npm install -g templlm
templlm init
```

---

## Contributing

```bash
git clone https://github.com/vishcrv/templlm && cd templlm
npm link        # the global `templlm` now runs this checkout; edits apply immediately
templlm init
npm test        # markdown renderer + a headless run of the terminal chat
```

Issues and PRs are welcome, especially selector fixes when ChatGPT or Claude change their UI. The screenshots above are generated from the real terminal chat by `node assets/screenshots.js`. Each update is described in [`commits/`](./commits).

If templlm saves you time, a star helps other people find it.

---

<div align="center">
  <sub>templlm · local ChatGPT API · local Claude API · ChatGPT and Claude without an API key · CLI included · built with Playwright, FastAPI and the Chrome DevTools Protocol · MIT</sub>
</div>
