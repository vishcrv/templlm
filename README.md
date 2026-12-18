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

The wizard asks which site to use (**ChatGPT** or **Claude**), opens a Chrome window, and waits while you log in once. After that the server starts automatically the first time you use it.

---

## terminal usage

No code needed. Use it straight from your terminal.

```bash
templlm "what's the difference between Promise.all and Promise.allSettled?"
templlm "write a debounce function in TypeScript with proper types"
templlm "explain what EXPLAIN ANALYZE does in Postgres"
```

**Interactive session** — context retained across messages:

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

Once the server is running, any project can talk to it.

<details>
<summary><b>Python</b></summary>
<br />

```python
import requests

response = requests.post("http://localhost:8000/ask", json={
    "prompt": "summarise this in 3 bullet points: ..."
})

print(response.json()["response"])
```

</details>

<details>
<summary><b>JavaScript / Node</b></summary>
<br />

```javascript
const res = await fetch("http://localhost:8000/ask", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ prompt: "refactor this function: ..." })
});

const { response } = await res.json();
```

</details>

<details>
<summary><b>Streaming (SSE)</b></summary>
<br />

```javascript
const res = await fetch("http://localhost:8000/ask/stream", {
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
curl -X POST http://localhost:8000/ask \
  -H "Content-Type: application/json" \
  -d '{"prompt": "give me a bubble sort in Python"}'
```

</details>

---

## endpoints

| Method | Endpoint | What it does |
|--------|----------|--------------|
| `POST` | `/ask` | full response as JSON |
| `POST` | `/ask/stream` | streaming response via SSE |
| `GET` | `/health` | server + browser status |

> interactive docs → `http://localhost:8000/docs`

**Request body** (both `/ask` endpoints):

| Field | Type | Default | Meaning |
|-------|------|---------|---------|
| `prompt` | string | required | 1 to 100,000 characters |
| `new_chat` | bool | `false` | `true` starts a fresh chat; `false` continues the current one |

**`/ask` response:** `{"status": "ok", "response": "..."}`, or `{"status": "error", "error": "..."}`.

**`/health` response:** `status` (`ok` / `degraded`), `browser_alive`, `headless`, `session_exists`.

### streaming format

`/ask/stream` sends Server-Sent Events. Every `data:` line is one JSON object:

| Event | Data | When |
|-------|------|------|
| `start` | `{"status": "started"}` | prompt accepted |
| `message` | `{"delta": "..."}` | next piece of the answer, append it as-is |
| `done` | `{"full_response": "..."}` | answer finished, the full text |
| `error` | `{"error": "..."}` | something failed |

Pieces arrive **a paragraph or block at a time**, not word by word. The chat sites re-render their page while they type, so templlm only sends a block once it has stopped changing.

### answers are markdown

templlm turns the page back into plain markdown: headings keep their `#`, lists keep their `1.` / `-` markers, inline code keeps its backticks, and code blocks come back fenced with their language (` ```python `). Bold and italics come through as plain text, and code-block buttons (Copy, Run) are dropped.

### security

The API has **no authentication**: anything that can reach it can use your logged-in chat account. So by default:

- the server listens on `127.0.0.1` only, so other machines on your network can't reach it
- there is no CORS, so web pages you visit can't call it from your browser

Call it from scripts, servers and apps on the same machine. A web frontend on another origin won't be able to use it.

---

## CLI reference

```
templlm init              setup wizard: pick ChatGPT or Claude, connection mode, log in
templlm setup             same as init (re-login when the session expired)
templlm status            check server — start or stop
templlm stop              stop the server (and templlm's Chrome in mode A)
templlm logs              tail the server log
templlm "prompt"          one-shot prompt (fresh chat)
templlm                   interactive REPL (context retained)
templlm --version         print version
templlm --help            all commands
```

---

## connection modes

### mode A — CDP *(recommended)*

Uses your installed Google Chrome over **Chrome DevTools Protocol** on `--remote-debugging-port=9222`. templlm starts Chrome with its own profile (`chrome-cdp-profile` in your OS temp folder), separate from your everyday one. You log in to ChatGPT and/or Claude once in that window.

templlm opens its own tab in that window and never touches your other tabs. `templlm stop` closes the server and that Chrome.

→ a real Chrome with real logins, so the most reliable
→ the login stays in that profile across restarts (unless your OS clears its temp folder)
→ log in to both sites there if you want to switch between them

### mode B — headless

Playwright spawns its own Chromium in the background. No Chrome install required.

→ good for servers or CI
→ never logs in by itself: it needs a valid `session.json` (Playwright storage state) for the site, or it refuses to start

---

## switching between ChatGPT and Claude

One server talks to one site at a time, set by `PROVIDER` in `.env`:

```bash
templlm init          # pick the other site, or edit PROVIDER=claude / PROVIDER=chatgpt in .env
templlm stop          # only needed after editing .env by hand; init stops it for you
templlm "hello"       # the next prompt restarts the server on the new site
```

Make sure you're logged in to that site in templlm's Chrome window (mode A) first.

**When a site changes its page**, the selectors to update are in the `PROVIDERS` table at the top of `app/browser.py`, one entry per site.

---

## configuration

`templlm init` writes this automatically. Edit if needed:

```dotenv
PROVIDER=chatgpt                # chatgpt | claude (one per server; `templlm stop` after changing)
CDP_URL=http://localhost:9222   # blank = headless mode
HEADLESS=false                  # show/hide browser in headless mode
SESSION_FILE=./session.json
RESPONSE_TIMEOUT=120            # seconds to wait for one answer
HOST=127.0.0.1                  # keep local: the API has no auth
PORT=8000
```

`HOST` and `PORT` only apply when you run the server yourself (`python run.py`). The `templlm` CLI always uses `127.0.0.1:8000`.

---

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