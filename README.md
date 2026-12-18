<div align="center">
  <br />
  <h1>tempLLM</h1>
  <p><strong>your browser is the API key.</strong></p>
  <p>pipe prompts through any LLM tab. get REST responses back.</p>
  <p><code>no key · no cost · no SDK</code></p>
  <br />
  
  [![npm version](https://img.shields.io/npm/v/templlm?style=flat-square&color=black)](https://www.npmjs.com/package/templlm)
  [![npm downloads](https://img.shields.io/npm/dm/templlm?style=flat-square&color=black)](https://www.npmjs.com/package/templlm)
  [![license](https://img.shields.io/npm/l/templlm?style=flat-square&color=black)](./LICENSE)
  [![node](https://img.shields.io/badge/node-18%2B-black?style=flat-square)](https://nodejs.org)
</div>

<br />

<div align="center">
  <table>
    <tr>
      <td align="center" width="140">
        <img src="./assets/openai.svg" width="28" height="28" alt="OpenAI" /><br />
        <strong>ChatGPT</strong><br />
        <sub>live</sub>
      </td>
      <td align="center" width="140">
        <img src="./assets/claude-color.svg" width="28" height="28" alt="Claude" /><br />
        <strong>Claude</strong><br />
        <sub>live</sub>
      </td>
    </tr>
  </table>
</div>

---

## overview

LLM providers give you their best models for free through a chat tab. Want the same models via API? That costs money. tempLLM bridges the gap.

It connects to your browser session via **Chrome DevTools Protocol**, types your prompt into the chat, reads the answer back as markdown, and exposes it as a local REST API. Any language, any framework, any project, if it can hit `localhost`, it can talk to your LLM.

```
your app  →  POST localhost:8000/ask  →  templlm  →  CDP  →  browser  →  ChatGPT / Claude  →  response
```

No API key. No billing page. Just a server you own, talking to a browser you own, using a session you already have. Your account's normal usage limits still apply.

> [!WARNING]
> tempLLM is built to explore browser automation via Playwright and CDP. **Educational and experimental use only.** Not affiliated with or endorsed by OpenAI or Anthropic. Users are responsible for complying with each platform's Terms of Service.

---

## quick start

```bash
npm install -g templlm
templlm init
```

The wizard installs what it needs, opens one Chrome window with **ChatGPT** and **Claude** tabs, waits while you log in to one or both, then checks each login and sets your default site. After that the server starts automatically the first time you use it, from any folder.

---

## terminal usage

No code needed. Use it straight from your terminal.

```bash
templlm "what's the difference between Promise.all and Promise.allSettled?"   # your default site
templlm -c "write a debounce function in TypeScript with proper types"         # Claude
templlm -g "explain what EXPLAIN ANALYZE does in Postgres"                    # ChatGPT
templlm usage                                                                  # account limits for both
```

**Interactive session**: context is kept across messages. `/claude` and `/gpt` switch sites mid-session, and each site keeps its own chat, so switching back continues where you were. `/new` starts a fresh chat, `/usage` shows limits.

```bash
$ templlm
```

```
you  ›  I'm getting "cannot read properties of undefined (reading 'map')" in React

llm  ›  You're likely rendering before your data loads.
        Add a guard: if (!data) return null

you  ›  state is initialised as undefined, would that cause it?

llm  ›  Yes. Change useState() to useState([])
        Undefined breaks .map() — an empty array won't.

you  ›  should I even use useEffect for fetching or is there something better?

llm  ›  Fine for simple cases. For anything serious, use React Query or SWR.
        They handle loading states, caching, and refetching out of the box.
```

---

## API usage

Once the server is running, any project can talk to it. Each site has its own endpoints, and **ChatGPT and Claude answer in parallel**, so two projects can use the two sites at the same time. Requests to the *same* site wait their turn, because each site has one chat tab.

<details>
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
  body: JSON.stringify({ prompt: "refactor this function: ..." })
});

const { response, chat_id } = await res.json();
```

</details>

<details>
<summary><b>Streaming (SSE)</b></summary>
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

---

## endpoints

| Method | Endpoint | What it does |
|--------|----------|--------------|
| `POST` | `/chatgpt/ask` · `/claude/ask` | ask that site, full response as JSON |
| `POST` | `/chatgpt/ask/stream` · `/claude/ask/stream` | ask that site, streamed via SSE |
| `POST` | `/ask` · `/ask/stream` | ask the site in `provider`, or your default site |
| `GET` | `/usage` · `/chatgpt/usage` · `/claude/usage` | account limits ([below](#account-limits)); `?refresh=true` fetches them now |
| `GET` | `/sessions` | named sessions and the chat each remembers per site ([below](#sessions)) |
| `DELETE` | `/sessions/{name}` | forget a session (its chats stay in your accounts) |
| `GET` | `/health` | server + browser status; `?check_login=true` also checks each site's login |

> interactive docs → `http://localhost:8000/docs`

**Request body** (every `ask` endpoint):

| Field | Type | Default | Meaning |
|-------|------|---------|---------|
| `prompt` | string | required | 1 to 100,000 characters |
| `session` | string | none | named session: continue that session's chat on this site, or start it ([below](#sessions)) |
| `chat_id` | string | none | continue this exact chat (the `chat_id` from an earlier answer); wins over `session` and `new_chat` |
| `new_chat` | bool | `false` | `true` starts a fresh chat (within a `session`: restarts that session's chat on this site) |
| `provider` | `chatgpt` / `claude` | default site | only for `/ask` and `/ask/stream` |

> **Projects sharing a site: use a `session`.** Without `session`, `chat_id` or `new_chat`, you continue whatever chat that site's tab is on, which may be another project's.

### sessions

A session is a name, such as `"my-app"`, that remembers **one chat per site**. Ask with it and templlm continues that session's ChatGPT or Claude chat. If the session has no chat on that site yet, templlm starts one and remembers it. Your project never has to track a `chat_id`, and its context never mixes with another project's.

- Survives server restarts, `templlm init`, and closing the terminal. Sessions are saved in `~/.templlm/sessions/<name>.json`.
- ChatGPT and Claude stay **separate conversations**: the session holds a chat on each, and neither sees the other's.
- If a remembered chat was deleted on the site, the next ask starts a new one and remembers that.
- Names: letters, digits, `_ . -`, up to 64 characters.
- CLI: `templlm -s my-app -c "…"`, or `templlm -s my-app` for a chat session tied to it (`/session <name>` switches inside it). `templlm sessions` lists them; `templlm sessions forget <name>` removes one.

**`ask` response:** `{"status": "ok", "provider": "claude", "chat_id": "...", "response": "..."}`, or `{"status": "error", "provider": "...", "error": "..."}`. Unknown sites and malformed `chat_id`s get a `422`.

**`/health` response:** `status` (`ok` / `degraded`), `browser_alive`, `default_provider`, `headless`, `session_exists`, and `sites.<site>.tab_open` (plus `logged_in` / `error` with `?check_login=true`).

### streaming format

`/ask/stream` sends Server-Sent Events. Every `data:` line is one JSON object:

| Event | Data | When |
|-------|------|------|
| `start` | `{"status": "started", "provider": "..."}` | prompt accepted |
| `message` | `{"delta": "..."}` | next piece of the answer, append it as-is |
| `done` | `{"full_response": "...", "provider": "...", "chat_id": "..."}` | answer finished, the full text |
| `error` | `{"error": "..."}` | something failed |

Pieces arrive **a paragraph or block at a time**, not word by word. The chat sites re-render their page while they type, so templlm only sends a block once it has stopped changing.

### answers are markdown

templlm turns the page back into plain markdown: headings keep their `#`, lists keep their `1.` / `-` markers, inline code keeps its backticks, and code blocks come back fenced with their language (` ```python `). Bold and italics come through as plain text, and code-block buttons (Copy, Run) are dropped.

### account limits

templlm reads your **real account quota** from the sites' own responses, the same data their apps use. It doesn't count anything itself.

| Site | What you get | Where it comes from |
|------|--------------|---------------------|
| Claude | 5-hour and 7-day windows: % used, reset time, status (`within_limit`, …) | the `message_limit` event in every Claude reply; the org usage API on paid plans |
| ChatGPT | plan; per-feature quotas left (`reason`, `image_gen`, `deep_research`, `file_upload`, …) with reset times; model limits when they apply; Codex window | `conversation/init` and `wham/usage`, which chatgpt.com loads itself |

```
$ templlm usage
ChatGPT  plan: free · updated just now
  reason                             44 left  resets in 4h 16m
  image_gen                          19 left  resets in 23h 59m
Claude  within_limit · updated just now
  5h                   █░░░░░░░░░     9% used  resets in 4h 17m
  7d                   ░░░░░░░░░░     1% used  resets in 1d 20h
```

Limits update whenever you use a site, and are saved to `~/.templlm/usage.json`. `templlm usage` reads that file instantly. `templlm usage --refresh` (or `GET /usage?refresh=true`) fetches them now in a separate tab, without touching a running chat. Claude only reports its windows inside replies, so on a free plan its numbers update after each prompt. These come from the sites' internal responses, so they may change without notice.

### security

The API has **no authentication**: anything that can reach it can use your logged-in chat account. So by default:

- the server listens on `127.0.0.1` only, so other machines on your network can't reach it
- there is no CORS, so web pages you visit can't call it from your browser

Call it from scripts, servers and apps on the same machine. A web frontend on another origin won't be able to use it.

---

## CLI reference

```
templlm "prompt"          ask your default site (fresh chat)
templlm -c "prompt"       ask Claude   (--claude)
templlm -g "prompt"       ask ChatGPT  (--gpt)
templlm -s my-app "…"     continue a named session's chat (works with -c / -g, or no prompt for a chat)
templlm -- "-x prompt"    a prompt that starts with "-"
templlm                   interactive chat: /gpt /claude /new /usage /exit
templlm init              setup wizard: Chrome, logins, default site (also: setup)
templlm use <site>        set the default site: chatgpt | claude
templlm usage             account limits for both sites (-r / --refresh to fetch now)
templlm sessions          named sessions (sessions forget <name>)
templlm status            check server — start or stop
templlm stop              stop the server and templlm's Chrome
templlm logs              follow the server log
templlm --version         print version
templlm --help            all commands
```

**Output.** In a terminal, answers are rendered: headings, `•` bullets, highlighted `inline code`, boxed code blocks, a "thinking" spinner, and a footer with time taken and your current quota. Colours are Catppuccin Mocha (truecolor where supported).

- **Piped** (`templlm -c "…" > notes.md`), you get plain markdown with no colours, spinner or footer, so scripts stay clean.
- `NO_COLOR=1` turns colours off and `FORCE_COLOR=1` forces them on.
- `TEMPLLM_ICONS=nerd` uses Nerd Font icons, if your terminal font has them.

---

## connection modes

### mode A — CDP *(recommended)*

Uses your installed Google Chrome over **Chrome DevTools Protocol** on `--remote-debugging-port=9222`. templlm starts Chrome with its own profile (`~/.templlm/chrome-profile`), separate from your everyday one. You log in to ChatGPT and/or Claude once in that window.

templlm opens one tab per site in that window, the first time each site is used, and never touches your other tabs. `templlm stop` closes the server and that Chrome.

→ a real Chrome with real logins, so the most reliable
→ logins stay in that profile across restarts and upgrades
→ if a site shows a Cloudflare **"verify you are human"** check, templlm brings that tab to the front and asks you to complete it. It never clicks through it for you.

### mode B — headless

Playwright spawns its own Chromium in the background. No Chrome install required.

→ good for servers or CI
→ never logs in by itself: it needs a valid `~/.templlm/session.json` (Playwright storage state, can hold both sites). Without one, requests to a site fail with a clear error.

---

## switching between ChatGPT and Claude

Both sites are always available, with no restart and no config change:

- **CLI:** `-c` / `-g` per command, or `/claude` / `/gpt` inside the chat session
- **API:** `/claude/ask` or `/chatgpt/ask`, or `"provider"` on `/ask`

The **default site** (plain `templlm "..."` and `/ask`) is `PROVIDER` in `~/.templlm/.env`. Change it with `templlm use claude`. The CLI picks it up immediately; `/ask` picks it up after the next server start.

**When a site changes its page**, the selectors to update are in the `PROVIDERS` table at the top of `app/browser.py`, one entry per site.

---

## configuration

Everything user-specific lives in **`~/.templlm`** (or `$TEMPLLM_HOME`), so `npm update -g` never wipes it:

| File | What |
|------|------|
| `.env` | settings below; written by `templlm init` / `templlm use` |
| `chrome-profile/` | templlm's Chrome profile with your logins |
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

## developing

```bash
git clone https://github.com/vishcrv/tempLLM && cd tempLLM
npm link        # the global `templlm` now runs this checkout; edits apply immediately
templlm init
```

## installation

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

<div align="center">
  <sub>built with playwright · fastapi · CDP</sub>
</div>