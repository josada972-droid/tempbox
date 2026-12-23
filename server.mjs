import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

// import.meta.url is empty when the server is bundled to CJS for the .exe build
const MODULE_URL = import.meta.url;
const ROOT = MODULE_URL ? path.dirname(fileURLToPath(MODULE_URL)) : process.cwd();
const PUBLIC_DIR = path.join(ROOT, "public");
const UPSTREAM = "https://api.guerrillamail.com/ajax.php";
const USER_AGENT = "TempBox/1.0 (local disposable inbox)";
const USERNAME_RE = /^[a-z0-9][a-z0-9._-]{1,28}[a-z0-9]$/;
const SID_RE = /^[a-z0-9]{8,64}$/i;
const ID_RE = /^\d{1,20}$/;

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".ico": "image/x-icon",
};

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

async function upstream(params) {
  const url = new URL(UPSTREAM);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  let res;
  try {
    res = await fetch(url, {
      headers: { "user-agent": USER_AGENT, accept: "application/json" },
      signal: AbortSignal.timeout(15000),
    });
  } catch {
    throw new HttpError(502, "Could not reach the mail service. Check your internet connection.");
  }
  if (!res.ok) throw new HttpError(502, `The mail service responded with ${res.status}.`);
  try {
    return await res.json();
  } catch {
    throw new HttpError(502, "The mail service returned an unexpected response.");
  }
}

function sendJson(res, status, body) {
  const data = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "content-length": Buffer.byteLength(data),
  });
  res.end(data);
}

async function readJson(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 4096) throw new HttpError(413, "Request body is too large.");
    chunks.push(chunk);
  }
  if (chunks.length === 0) return {};
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    return value && typeof value === "object" && !Array.isArray(value) ? value : {};
  } catch {
    throw new HttpError(400, "Request body must be valid JSON.");
  }
}

async function createInbox(req, res) {
  const body = await readJson(req);
  const username = typeof body.username === "string" ? body.username.trim().toLowerCase() : "";
  if (username && !USERNAME_RE.test(username)) {
    throw new HttpError(400, "Username must be 3–30 characters: letters, numbers, dots, dashes or underscores.");
  }

  const created = await upstream({ f: "get_email_address", lang: "en" });
  if (!created.email_addr || !created.sid_token) {
    throw new HttpError(502, "The mail service did not return an address.");
  }
  let address = String(created.email_addr);
  const sid = String(created.sid_token);

  if (username) {
    const renamed = await upstream({ f: "set_email_user", lang: "en", email_user: username, sid_token: sid });
    const assigned = String(renamed.email_addr || "").split("@")[0].toLowerCase();
    if (renamed.alias_error || assigned !== username) {
      throw new HttpError(409, renamed.alias_error || "That username is not available. Try another one.");
    }
    address = String(renamed.email_addr);
  }

  sendJson(res, 200, { address, sid });
}

async function listMessages(sid, res) {
  const data = await upstream({ f: "check_email", seq: "0", sid_token: sid });
  if (data.error || !Array.isArray(data.list)) {
    throw new HttpError(410, "This inbox is no longer active. Get a new address.");
  }
  const messages = data.list.map((m) => ({
    id: String(m.mail_id),
    from: String(m.mail_from || ""),
    subject: String(m.mail_subject || ""),
    excerpt: String(m.mail_excerpt || "").replace(/\s+/g, " ").trim().slice(0, 180),
    timestamp: Number(m.mail_timestamp) || 0,
    date: String(m.mail_date || ""),
    read: String(m.mail_read) === "1",
    attachments: Number(m.att) > 0,
  }));
  sendJson(res, 200, { messages });
}

async function getMessage(sid, id, res) {
  const m = await upstream({ f: "fetch_email", email_id: id, sid_token: sid });
  if (!m || typeof m !== "object" || m === false || (m.auth && m.auth.success === false) || !("mail_body" in m)) {
    throw new HttpError(404, "Message not found. It may have been deleted.");
  }
  sendJson(res, 200, {
    id: String(m.mail_id ?? id),
    from: String(m.mail_from || ""),
    to: String(m.mail_recipient || ""),
    subject: String(m.mail_subject || ""),
    timestamp: Number(m.mail_timestamp) || 0,
    date: String(m.mail_date || ""),
    contentType: String(m.content_type || ""),
    body: String(m.mail_body ?? ""),
    attachments: Number(m.att) > 0,
  });
}

async function serveStatic(req, res, pathname, assets) {
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.writeHead(405, { allow: "GET, HEAD", "content-type": "text/plain; charset=utf-8" });
    res.end("Method not allowed");
    return;
  }
  let rel;
  try {
    rel = decodeURIComponent(pathname);
  } catch {
    throw new HttpError(400, "Bad path.");
  }
  if (rel === "/") rel = "/index.html";

  let data = null;
  if (assets) {
    if (Object.hasOwn(assets, rel)) data = Buffer.from(assets[rel], "utf8");
  } else {
    const file = path.resolve(PUBLIC_DIR, "." + rel);
    if (file === PUBLIC_DIR || file.startsWith(PUBLIC_DIR + path.sep)) {
      try {
        data = await readFile(file);
      } catch {
        data = null;
      }
    }
  }
  if (!data) {
    res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
    res.end("Not found");
    return;
  }
  res.writeHead(200, {
    "content-type": MIME[path.extname(rel).toLowerCase()] || "application/octet-stream",
    "content-length": data.length,
    "cache-control": "no-cache",
  });
  res.end(req.method === "HEAD" ? undefined : data);
}

async function route(req, res, assets) {
  const { pathname } = new URL(req.url, "http://localhost");

  if (pathname === "/api/inbox") {
    if (req.method !== "POST") throw new HttpError(405, "Use POST to create an inbox.");
    await createInbox(req, res);
    return;
  }

  let match = pathname.match(/^\/api\/inbox\/([^/]+)$/);
  if (match) {
    if (req.method !== "GET") throw new HttpError(405, "Use GET to read an inbox.");
    if (!SID_RE.test(match[1])) throw new HttpError(400, "Invalid inbox id.");
    await listMessages(match[1], res);
    return;
  }

  match = pathname.match(/^\/api\/inbox\/([^/]+)\/messages\/([^/]+)$/);
  if (match) {
    if (req.method !== "GET") throw new HttpError(405, "Use GET to read a message.");
    if (!SID_RE.test(match[1]) || !ID_RE.test(match[2])) throw new HttpError(400, "Invalid inbox or message id.");
    await getMessage(match[1], match[2], res);
    return;
  }

  if (pathname.startsWith("/api/")) throw new HttpError(404, "Unknown API endpoint.");
  await serveStatic(req, res, pathname, assets);
}

// `assets` maps URL paths (e.g. "/index.html") to file contents; when omitted, public/ is read from disk.
export function createAppServer(assets = null) {
  return createServer(async (req, res) => {
    try {
      await route(req, res, assets);
    } catch (err) {
      if (res.headersSent) {
        res.destroy();
        return;
      }
      if (err instanceof HttpError) {
        sendJson(res, err.status, { error: err.message });
      } else {
        console.error(err);
        sendJson(res, 500, { error: "Something went wrong on the server." });
      }
    }
  });
}

export function start() {
  const port = Number(process.env.PORT) || 3000;
  const host = process.env.HOST || "127.0.0.1";
  const server = createAppServer();
  server.on("error", (err) => {
    if (err.code === "EADDRINUSE") console.error(`Port ${port} is already in use. Try: PORT=${port + 1} npm start`);
    else console.error(err);
    process.exit(1);
  });
  server.listen(port, host, () => {
    const shown = host === "0.0.0.0" || host === "::" ? "localhost" : host;
    console.log(`TempBox is running at http://${shown}:${port}`);
  });
}

if (process.argv[1] && MODULE_URL && path.resolve(process.argv[1]) === fileURLToPath(MODULE_URL)) start();
