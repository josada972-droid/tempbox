# TempBox

A disposable inbox that lives for 10 minutes — a small, self-hosted take on 10minutemail.

Generate a temporary address, copy it, and watch mail arrive on its own. When the timer runs out the inbox pauses; add 10 minutes or grab a fresh address. No signup, no tracking, no build step, no dependencies.

![Node.js 20+](https://img.shields.io/badge/node-%E2%89%A520-c9f661?style=flat-square) ![License MIT](https://img.shields.io/badge/license-MIT-c9f661?style=flat-square)

## Features

- **Instant address** — a random inbox is created on first load, or pick your own username (3–30 characters).
- **10-minute timer** — big countdown, progress bar, "Add 10 min" and "New address" buttons. The inbox pauses at 00:00.
- **Live inbox** — polls every 8 seconds, shows sender, subject, preview and unread state; click to read.
- **Safe reading** — HTML emails render inside a sandboxed frame with scripts, remote images, remote styles and forms blocked, so tracking pixels and malicious markup can't run.
- **Stays put** — your address, timer and read state survive a page reload via `localStorage`.
- **Works on phones** — single responsive page, keyboard accessible, respects `prefers-reduced-motion`.
- **Ships as a single .exe** — `TempBox.exe` for Windows embeds the Node runtime, the server and the whole UI. No install, no Node required.

## Windows .exe

Download **[TempBox.exe](https://github.com/josada972-droid/tempbox/releases/latest)** and double-click it. No installation and no Node.js needed.

- A console window opens with the address; your default browser opens `http://127.0.0.1:3000`. If port 3000 is busy, the next free port up to 3010 is used.
- **Keep the console window open** while you use the app — closing it stops the inbox.
- Options: run `TempBox.exe --no-open` to skip launching the browser. `PORT` and `HOST` environment variables work the same as with `npm start`.
- The .exe is about 96 MB (it carries the Node.js 26 runtime) and is **unsigned**, so Windows SmartScreen may warn the first time: choose *More info → Run anyway*. It currently uses the default Node.js icon.
- Built for 64-bit Windows. The executable is not committed to git; it is attached to each GitHub release.

### Build the .exe yourself

Requires Node.js 26 or newer (for `node --build-sea`) and `npm install` for the one build-time dev dependency, esbuild.

```bash
npm install
npm run build:exe
# → dist/TempBox.exe
```

How the build works: `scripts/build-exe.mjs` bundles `scripts/sea-entry.mjs` (the server plus `public/` files inlined as strings via esbuild's text loader) into one CommonJS file, then runs `node --build-sea build/sea-config.json` to fuse that bundle with the running `node.exe`. At runtime the server serves the embedded assets from memory instead of reading `public/` from disk.

## Run it from source

Requires **Node.js 20 or newer**. Nothing to install to run the app itself.

```bash
npm start
# → TempBox is running at http://127.0.0.1:3000
```

Change the port or bind address with environment variables:

```bash
PORT=4000 npm start
HOST=0.0.0.0 PORT=4000 npm start   # reachable from other devices on your network
```

> The server binds to `127.0.0.1` by default and has no authentication. Only set `HOST=0.0.0.0` on a network you trust.

## Test

```bash
npm test
```

The smoke test starts the server on a random port and checks the real flow against Guerrilla Mail's live API (create inbox, custom username, list messages, fetch a message), plus input validation, path-traversal blocking and the email sandboxing/CSP logic. It needs an internet connection.

## How it works

```
server.mjs            zero-dependency Node HTTP server + API proxy
public/
  index.html          single page
  style.css           dark theme
  app.js              state, timer, polling, reader
  render.js           builds the sandboxed srcdoc for an email body
scripts/
  sea-entry.mjs       launcher used only by the .exe build (embedded assets, port fallback, opens browser)
  build-exe.mjs       bundles everything with esbuild, then calls `node --build-sea`
test/
  smoke.mjs           node:test suite
```

- The browser only talks to the local server. `server.mjs` talks to [Guerrilla Mail's public API](https://www.guerrillamail.com/GuerrillaMailAPI.html) and normalizes the responses.
- `public/render.js` wraps every body with a strict CSP (`default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:; form-action 'none'`) and the app renders it in an `<iframe sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox">` — no `allow-scripts`, so nothing in an email can execute.
- Email list items are built with DOM APIs and `textContent`, never `innerHTML`.

### Local API

| Method | Path | Purpose |
| ------ | ---- | ------- |
| `POST` | `/api/inbox` | Create an inbox. Body: `{}` or `{"username": "jane.doe"}`. Returns `{ address, sid }`. |
| `GET` | `/api/inbox/:sid` | List messages (metadata only). Returns `{ messages: [...] }`. `410` if the inbox is no longer active. |
| `GET` | `/api/inbox/:sid/messages/:id` | Fetch one message with its body. `404` if it no longer exists. |

Errors are returned as `{ "error": "message" }` with an appropriate status code.

## Notes and limits

- **Powered by Guerrilla Mail.** Addresses live on their domains (currently `guerrillamailblock.com`) and their service rules and availability apply. Some sites block disposable domains outright.
- **The timer is a UI countdown.** It pauses polling and the inbox at 00:00, but Guerrilla Mail decides how long an address really stays alive. "Add 10 min" simply resumes the session.
- **Attachments aren't downloaded.** Messages that have them show a note instead.
- **Polling, not push.** New mail shows up within ~8 seconds (or immediately when you hit refresh / return to the tab).
- **Images and remote CSS are blocked** when reading mail, so HTML emails render as text and inline styles only. That's deliberate.
- **No accounts, no database.** The only storage is your browser's `localStorage`.
- **The .exe is Windows-only and unsigned.** It runs the same code as `npm start`; it just bundles Node.js inside it. Expect a SmartScreen prompt on first launch.
- **Don't use it for anything you care about** — banking, password resets for important accounts, or mail you need to keep.

## License

[MIT](LICENSE)
