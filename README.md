<img width="1536" height="864" alt="templlm: use ChatGPT and Claude from the terminal and as a local REST API, through your own logged-in browser, with no API key" src="https://github.com/user-attachments/assets/9fb68a90-5b8f-4845-b92b-74d36db0f921" />

<div align="center">
  <h1>templlm: ChatGPT &amp; Claude CLI and local API, no API key</h1>
  <p><strong>your browser is the API key.</strong></p>
  <p>Use the ChatGPT and Claude accounts you're already logged into, from your <b>terminal</b> and from <b>any code on localhost</b>.</p>
  <p><code>no API key · no billing · no SDK · both sites at once</code></p>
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
        <sub>chatgpt.com</sub>
      </td>
      <td align="center" width="140">
        <img src="./assets/claude-color.svg" width="28" height="28" alt="Claude logo" /><br />
        <strong>Claude</strong><br />
        <sub>claude.ai</sub>
      </td>
    </tr>
  </table>
</div>

```bash
npm install -g templlm
templlm init                                  # log in to ChatGPT and/or Claude once
templlm -c "explain this regex: ^\d{3}-\d{4}$" # ask Claude from your terminal
curl -s localhost:8000/chatgpt/ask -H "Content-Type: application/json" -d '{"prompt":"hi"}'
```

> [!WARNING]
> templlm automates the regular **chatgpt.com** and **claude.ai** web apps with Playwright. It is for **education, experiments and personal use**. It is not affiliated with or endorsed by OpenAI or Anthropic, and you are responsible for following each site's Terms of Service. For production or commercial workloads, use the official APIs.

---

## What is templlm?

**templlm is a ChatGPT CLI, a Claude CLI, and a local ChatGPT/Claude REST API in one npm package.** It runs a small server on your machine that drives a Chrome window where *you* are logged in to chatgpt.com and claude.ai. It types your prompt into the real chat, reads the answer back as clean markdown, and hands it to your terminal or to your code.

```
your terminal / your app  →  localhost:8000  →  templlm  →  Chrome (your logins)  →  ChatGPT · Claude
```

Because it uses your existing chat accounts, there is **no API key to create and no per-token bill**. Your plan's normal usage limits still apply, and templlm shows you exactly where you stand.

### Who it's for

- **Developers who live in the terminal** and want `ChatGPT` or `Claude` one command away: `templlm -c "…"`.
- **Side projects, scripts and prototypes** that need an LLM call without setting up API billing.
- **Students and tinkerers** on the free ChatGPT or Claude plan who want to script against what they already have.
- **Anyone comparing answers**: ask ChatGPT and Claude the same thing, in parallel.

### Features

| | |
|---|---|
| 🖥️ **Terminal chat** | One-shot prompts or an interactive chat, with rendered markdown, code boxes, a thinking spinner and a Catppuccin theme. Pipe it and you get plain markdown. |
| 🔌 **Local REST API** | `POST /chatgpt/ask`, `POST /claude/ask`, JSON or **streaming (SSE)**. Any language that can call `localhost`. |
| ⚡ **Both sites at once** | ChatGPT and Claude each get their own tab, so two projects can use them in parallel. |
| 🧠 **Named sessions** | `"session": "my-app"` keeps continuing the same chat across restarts and other projects. No `chat_id` bookkeeping. |
| 📊 **Real usage limits** | Claude's 5-hour and weekly windows, ChatGPT's per-feature quotas, read from the sites themselves: `templlm usage`. |
| 🔒 **Local only** | Listens on `127.0.0.1`, no CORS, nothing leaves your machine except your normal traffic to the two sites. |
| 🪄 **One-command setup** | `templlm init` installs what it needs, opens Chrome, checks each login and picks your default. |

### templlm vs the official APIs

| | templlm | OpenAI / Anthropic API |
|---|---|---|
| API key | none, uses your logged-in browser | required |
| Cost | your existing ChatGPT / Claude plan (free works) | pay per token |
| Limits | your plan's chat limits (shown by `templlm usage`) | API rate limits and quotas |
| Models | whatever the chat app gives your account | you pick any API model |
| Speed and scale | one chat tab per site, so a few requests at a time | high throughput, production SLAs |
| Best for | personal tools, scripts, prototypes, terminal use | production apps and commercial use |

---

## Quick start

```bash
npm install -g templlm
templlm init
```

The setup wizard:
1. Installs the Python packages and Playwright's Chromium.
2. Opens **one Chrome window** with ChatGPT and Claude tabs. Log in to one or both, as you normally would.
3. Checks each login (✓ / ✗ with the reason) and sets your **default site**.

After that, the background server starts by itself on your first prompt, from any folder. Your logins are kept, so you only do this once.

Need Python, Node or Chrome first? See [installation](#installation).

---

## How do I use ChatGPT and Claude from the terminal?

```bash
templlm "what's the difference between Promise.all and Promise.allSettled?"   # your default site
templlm -c "write a debounce function in TypeScript"                          # Claude
templlm -g "explain what EXPLAIN ANALYZE does in Postgres"                    # ChatGPT
templlm -c "summarise this file: $(cat notes.txt)"                             # feed it a file
templlm -g "write a README for this script" > README.draft.md                 # piped: plain markdown
```

**Interactive chat.** Run `templlm` with nothing after it for a full-screen chat: streamed markdown answers, a header with the site, chat title and 5-hour quota, and an input box that grows for multi-line prompts. Context is kept across messages, and each site keeps its own conversation, so switching back continues where you left off.

| In the chat | Does |
|---|---|
| `/` | command palette (↑/↓ to pick, Tab to complete) |
| `/gpt` · `/claude` | switch site |
| `/new` | fresh chat on the current site |
| `/resume` | search your account's chats and open one, history included |
| `/rename <title>` · `/delete` | rename or delete the current chat in your account |
| `/copy` | copy the last answer to the clipboard |
| `/export [file]` | save the chat as markdown |
| `/session my-app` | remember this chat under a name ([sessions](#sessions)); `/session off` to leave |
| `/usage` | quota bars for both accounts (`r` refreshes) |
| `/docs` · `/clear` · `/exit` | REST API cheat sheet · clear the screen · leave |
| `!git status` | run a shell command inline (PowerShell on Windows) |
| `?` | all keyboard shortcuts |

Keys: click the site name in the top-left to switch Claude ⇄ ChatGPT (Shift+drag selects text), Enter sends, Ctrl+J or Alt+Enter adds a line (pasted text keeps its lines), Ctrl+P / Ctrl+N walk your prompt history (kept in `~/.templlm/history.json`), PgUp / PgDn or the wheel scroll, Ctrl+C clears the input and quits on an empty one.

---

## How do I call ChatGPT or Claude from my code without an API key?

Start templlm once (any `templlm` command does it), then call it from anything. Each site has its own endpoint, and **ChatGPT and Claude answer in parallel**. Requests to the same site wait their turn.

<details open>
<summary><b>Python</b></summary>
<br />

```python
import requests

API = "http://localhost:8000"

r = requests.post(f"{API}/claude/ask", json={"prompt": "summarise this in 3 bullet points: ...",
                                              "session": "my-app"}).json()
print(r["response"])

# later (even after a restart, or other projects using Claude): same session, same chat
r = requests.post(f"{API}/claude/ask", json={"prompt": "now make it 1 bullet", "session": "my-app"}).json()
```

</details>

<details>
<summary><b>JavaScript / Node</b></summary>
<br />

```javascript
const res = await fetch("http://localhost:8000/chatgpt/ask", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ prompt: "refactor this function: ...", session: "my-app" })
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
  body: JSON.stringify({ prompt: "write me a sorting algorithm" })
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

Each `data:` line is JSON, see [streaming format](#streaming-format).

</details>

<details>
<summary><b>curl</b></summary>
<br />

```bash
curl -X POST http://localhost:8000/chatgpt/ask \
  -H "Content-Type: application/json" \
  -d '{"prompt": "give me a bubble sort in Python"}'

curl http://localhost:8000/usage
```

</details>

### Sessions

A session is a name, such as `"my-app"`, that remembers **one chat per site**. Ask with it and templlm continues that session's ChatGPT or Claude chat. If the session has no chat on that site yet, templlm starts one and remembers it. Your project never tracks a `chat_id`, and its context never mixes with another project's.

- Survives server restarts, `templlm init`, and closing the terminal. Sessions are saved in `~/.templlm/sessions/<name>.json`.
- ChatGPT and Claude stay **separate conversations**: the session holds one chat on each, and neither sees the other's.
- If a remembered chat was deleted on the site, the next ask starts a new one and remembers it.
- Names: letters, digits, `_ . -`, up to 64 characters.
- CLI: `templlm -s my-app -c "…"`, or `templlm -s my-app` for a chat tied to it. `templlm sessions` lists them; `templlm sessions forget <name>` removes one.

> **Several projects sharing a site? Use a `session`.** Without `session`, `chat_id` or `new_chat`, you continue whatever chat that site's tab is on, which may be another project's.

### Account limits

templlm reads your **real account quota** from the sites' own responses, the same data their apps use. It doesn't count anything itself.

| Site | What you get | Where it comes from |
|------|--------------|---------------------|
| Claude | 5-hour and weekly windows: % used, reset time, status | the `message_limit` event in every Claude reply; the org usage API on paid plans |
| ChatGPT | plan; quota left per feature (thinking, images, deep research, uploads…) with reset times; model limits when they apply | `conversation/init` and `wham/usage`, which chatgpt.com loads itself |

```
$ templlm usage
  ● ChatGPT  free plan · updated just now
    thinking                               44 left  ◷ 4h 16m
    images                                 19 left  ◷ 23h 59m
  ● Claude  within limit · updated just now
    5-hour window   ━━━─────────────────  12%  ◷ 3h 38m
    weekly          ────────────────────   1%  ◷ 1d 19h
```

Limits update whenever you use a site and are saved to `~/.templlm/usage.json`. `templlm usage` reads that file instantly. `templlm usage --refresh` (or `GET /usage?refresh=true`) fetches fresh numbers in a separate tab without touching a running chat. They come from internal site responses, so they can change without notice.

---

## API reference

| Method | Endpoint | What it does |
|--------|----------|--------------|
| `POST` | `/chatgpt/ask` · `/claude/ask` | ask that site, full response as JSON |
| `POST` | `/chatgpt/ask/stream` · `/claude/ask/stream` | ask that site, streamed via SSE |
| `POST` | `/ask` · `/ask/stream` | ask the site in `provider`, or your default site |
| `GET` | `/usage` · `/chatgpt/usage` · `/claude/usage` | account limits; `?refresh=true` fetches them now |
| `GET` | `/sessions` | named sessions and the chat each remembers per site |
| `DELETE` | `/sessions/{name}` | forget a session (its chats stay in your accounts) |
| `GET` | `/health` | server + browser status; `?check_login=true` also checks each site's login |

> interactive docs (Swagger UI) → `http://localhost:8000/docs`

**Request body** (every `ask` endpoint):

| Field | Type | Default | Meaning |
|-------|------|---------|---------|
| `prompt` | string | required | 1 to 100,000 characters |
| `session` | string | none | named session: continue that session's chat on this site, or start it |
| `chat_id` | string | none | continue this exact chat (the `chat_id` from an earlier answer); wins over `session` and `new_chat` |
| `new_chat` | bool | `false` | `true` starts a fresh chat (within a `session`: restarts that session's chat on this site) |
| `provider` | `chatgpt` / `claude` | default site | only for `/ask` and `/ask/stream` |

**`ask` response:** `{"status": "ok", "provider": "claude", "session": "my-app", "chat_id": "...", "response": "..."}`, or `{"status": "error", "provider": "...", "error": "..."}`. Unknown sites and malformed names or ids get a `422`.

**`/health` response:** `status` (`ok` / `degraded`), `browser_alive`, `default_provider`, `headless`, `session_exists`, and `sites.<site>.tab_open` (plus `logged_in` / `error` with `?check_login=true`).

### Streaming format

`/…/ask/stream` sends Server-Sent Events. Every `data:` line is one JSON object:

| Event | Data | When |
|-------|------|------|
| `start` | `{"status": "started", "provider": "...", "session": "..."}` | prompt accepted |
| `message` | `{"delta": "..."}` | next piece of the answer, append it as-is |
| `done` | `{"full_response": "...", "provider": "...", "session": "...", "chat_id": "..."}` | answer finished, the full text |
| `error` | `{"error": "..."}` | something failed |

Pieces arrive **a paragraph or block at a time**, not word by word. The chat sites re-render their page while they type, so templlm only sends a block once it has stopped changing.

### Answers are markdown

templlm turns the page back into plain markdown: headings keep their `#`, lists keep `1.` / `-`, inline code keeps its backticks, and code blocks come back fenced with their language (` ```python `). Bold and italics come through as plain text, and code-block buttons (Copy, Run) are dropped.

---

## CLI reference

```
templlm "prompt"          ask your default site (fresh chat)
templlm -c "prompt"       ask Claude   (--claude)
templlm -g "prompt"       ask ChatGPT  (--gpt)
templlm -s my-app "…"     continue a named session's chat (works with -c / -g, or no prompt for a chat)
templlm -- "-x prompt"    a prompt that starts with "-"
templlm                   full-screen chat: / commands, ! shell, ? keys
templlm init              setup wizard: Chrome, logins, default site (also: setup)
templlm use <site>        set the default site: chatgpt | claude
templlm usage             account limits for both sites (-r / --refresh to fetch now)
templlm sessions          named sessions (sessions forget <name>)
templlm status            check the server, start or stop it
templlm stop              stop the server and templlm's Chrome
templlm logs              follow the server log
templlm --version         print version
templlm --help            all commands
```

**Output.** In a terminal, answers are rendered: headings, `•` bullets, highlighted `inline code`, boxed code blocks, a thinking spinner, and a footer with time taken and your current quota. Colours are Catppuccin Mocha, in truecolor where the terminal supports it.

- **Piped** (`templlm -c "…" > notes.md`), you get plain markdown with no colours, spinner or footer, so scripts stay clean.
- `NO_COLOR=1` turns colours off and `FORCE_COLOR=1` forces them on.
- `TEMPLLM_ICONS=nerd` uses Nerd Font icons, if your terminal font has them.

---

## How it works

### Mode A: your Chrome *(recommended)*

templlm starts Google Chrome with its own profile (`~/.templlm/chrome-profile`), separate from your everyday browser, and connects to it over the **Chrome DevTools Protocol** (`--remote-debugging-port=9222`) with Playwright. You log in to ChatGPT and/or Claude in that window once.

- **Tabs:** templlm opens one tab per site the first time that site is used, and never touches your other tabs. `templlm stop` closes the server and that Chrome.
- **Logins** stay in that profile across restarts and upgrades.
- **Cloudflare checks:** if a site shows a **"verify you are human"** check, templlm brings that tab to the front and asks you to complete it. It never clicks through it for you.

### Mode B: headless

Playwright launches its own Chromium in the background. No Chrome install is needed.

- **Good for** servers and CI.
- **Never logs in by itself:** it needs a valid `~/.templlm/session.json` (Playwright storage state, can hold both sites). Without one, requests to a site fail with a clear error.

### Switching between ChatGPT and Claude

Both sites are always available, with no restart and no config change:

- **CLI:** `-c` / `-g` per command, or `/claude` / `/gpt` inside the chat.
- **API:** `/claude/ask` or `/chatgpt/ask`, or `"provider"` on `/ask`.

The **default site** (plain `templlm "…"` and `/ask`) is `PROVIDER` in `~/.templlm/.env`. Change it with `templlm use claude`. The CLI picks it up immediately; `/ask` picks it up after the next server start.

### Security

The API has **no authentication**: anything that can reach it can use your logged-in chat accounts. So by default:

- **Local only:** the server listens on `127.0.0.1`, so other machines on your network can't reach it.
- **No CORS:** web pages you visit can't call it from your browser.

Call it from scripts, servers and apps on the same machine. A web frontend on another origin won't be able to use it.

---

## Configuration

Everything user-specific lives in **`~/.templlm`** (or `$TEMPLLM_HOME`), so `npm update -g` never wipes it:

| File | What |
|------|------|
| `.env` | settings below; written by `templlm init` / `templlm use` |
| `chrome-profile/` | templlm's Chrome profile with your logins |
| `sessions/` | named sessions |
| `usage.json` | last known account limits |
| `server.log` | server log (`templlm logs`) |
| `session.json` | mode B login state (you provide it) |

Upgrading from 1.0 moves your old `.env` and Chrome profile here automatically on first run.

```dotenv
PROVIDER=chatgpt                # default site: chatgpt | claude
CDP_URL=http://127.0.0.1:9222   # blank = headless mode
HEADLESS=false                  # show/hide browser in headless mode
SESSION_FILE=~/.templlm/session.json
RESPONSE_TIMEOUT=120            # seconds to wait for one answer
HOST=127.0.0.1                  # keep local: the API has no auth
PORT=8000
```

`HOST` and `PORT` only apply when you run the server yourself (`python run.py`). The `templlm` CLI always uses `127.0.0.1:8000`.

---

## FAQ

### Can I use ChatGPT without an API key?
Yes. templlm uses the ChatGPT account you're logged into at chatgpt.com, so you don't need an OpenAI API key. The same goes for Claude at claude.ai: no Anthropic API key needed.

### Is there a Claude CLI or a ChatGPT CLI for the terminal?
templlm is both: `templlm -c "…"` asks Claude, `templlm -g "…"` asks ChatGPT, and plain `templlm` opens an interactive chat where `/claude` and `/gpt` switch between them.

### Does it work with the free ChatGPT and Claude plans?
Yes. It uses whatever your account has, free or paid. `templlm usage` shows the limits for your plan.

### Is it free?
templlm itself is free and open source (MIT). It uses your existing ChatGPT and Claude plans, so there's no per-token cost. Your plan's normal usage limits apply.

### Can I use ChatGPT and Claude at the same time?
Yes. Each site gets its own tab, so a request to ChatGPT and one to Claude run in parallel, even from two different projects.

### Can I use it as an OpenAI-compatible API?
Not directly. templlm has its own simple JSON API (`POST /chatgpt/ask` with `{"prompt": "…"}`), shown above. A thin adapter is a few lines in any language.

### How does my project keep its conversation context?
Use a [named session](#sessions): `"session": "my-app"` keeps continuing the same chat on each site, across restarts and alongside other projects.

### What happens when ChatGPT or Claude change their website?
templlm reads the page, so a redesign can break it until it's updated. The selectors live in one table (`PROVIDERS` in `app/browser.py`), so fixes are usually small. Please open an issue if a site stops working.

### Is this allowed?
templlm drives the normal web apps the way you would by hand. Automating them may conflict with a site's Terms of Service. Use it for personal and experimental purposes, and use the official APIs for anything production or commercial.

### Does it work on Windows, macOS and Linux?
Yes, with Node 18.3+, Python 3.10+ and Google Chrome (for the recommended mode).

---

## Troubleshooting

| You see | Do this |
|---|---|
| `Claude is not logged in` (or ChatGPT) | Log in again in templlm's Chrome window, or run `templlm init` |
| `Cloudflare 'verify you are human' check` | Tick the box yourself in templlm's Chrome window, then ask again |
| Stuck, or answers look wrong | `templlm stop`, then ask again: everything restarts fresh |
| `Chrome not found` | Install [Google Chrome](https://google.com/chrome), then `templlm init` |
| Something else | `templlm logs` shows the server live; `templlm status` shows what's running |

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
# chrome → https://google.com/chrome

# fedora
sudo dnf install python3 python3-pip nodejs npm
sudo dnf install google-chrome-stable
```

> **PATH:** npm global bins land in `~/.local/bin` on some distros.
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

> run PowerShell as Administrator for global npm installs, or:
> ```powershell
> npm config set prefix "$env:APPDATA\npm"
> ```

</details>

then:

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
```

Issues and PRs are welcome, especially selector fixes when ChatGPT or Claude change their UI. Each update is described in [`commits/`](./commits).

If templlm saves you some time, a ⭐ helps other people find it.

---

<div align="center">
  <sub>templlm · ChatGPT CLI · Claude CLI · local LLM API without an API key · built with Playwright, FastAPI and the Chrome DevTools Protocol · MIT</sub>
</div>
