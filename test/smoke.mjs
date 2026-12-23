import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createAppServer } from "../server.mjs";
import { buildSrcDoc } from "../public/render.js";

let server;
let base;

test.before(async () => {
  server = createAppServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

test.after(() => new Promise((resolve) => server.close(resolve)));

const post = (path, body) =>
  fetch(base + path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

test("serves the app shell and blocks path traversal", async () => {
  const res = await fetch(base + "/");
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-type"), /text\/html/);
  const html = await res.text();
  assert.match(html, /<title>TempBox/);
  assert.match(html, /id="reader-frame"[^>]*sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"/);
  assert.doesNotMatch(html, /sandbox="[^"]*allow-scripts/);

  const js = await fetch(base + "/app.js");
  assert.equal(js.status, 200);
  assert.match(js.headers.get("content-type"), /text\/javascript/);

  assert.equal((await fetch(base + "/%2e%2e/package.json")).status, 404);
  assert.equal((await fetch(base + "/nope.html")).status, 404);
  assert.equal((await fetch(base + "/api/nope")).status, 404);
});

test("creates a real inbox and reads its contents", async () => {
  const res = await post("/api/inbox", {});
  assert.equal(res.status, 200);
  const inbox = await res.json();
  assert.match(inbox.address, /^[^@\s]+@[^@\s]+\.[a-z]+$/i);
  assert.match(inbox.sid, /^[a-z0-9]+$/i);
  console.log(`  live inbox: ${inbox.address}`);

  const listRes = await fetch(`${base}/api/inbox/${inbox.sid}`);
  assert.equal(listRes.status, 200);
  const { messages } = await listRes.json();
  assert.ok(Array.isArray(messages));
  for (const m of messages) {
    assert.equal(typeof m.id, "string");
    assert.equal(typeof m.subject, "string");
    assert.equal(typeof m.timestamp, "number");
  }

  if (messages.length > 0) {
    const msgRes = await fetch(`${base}/api/inbox/${inbox.sid}/messages/${messages[0].id}`);
    assert.equal(msgRes.status, 200);
    const msg = await msgRes.json();
    assert.equal(msg.id, messages[0].id);
    assert.equal(typeof msg.body, "string");
    assert.ok(msg.body.length > 0, "message body should not be empty");
  }
});

test("creates a custom username", async () => {
  const username = `tempbox${Date.now().toString(36).slice(-6)}`;
  const res = await post("/api/inbox", { username });
  assert.equal(res.status, 200);
  const inbox = await res.json();
  assert.equal(inbox.address.split("@")[0].toLowerCase(), username);
});

test("rejects invalid input without hitting the mail service", async () => {
  const bad = await post("/api/inbox", { username: "a!" });
  assert.equal(bad.status, 400);
  assert.match((await bad.json()).error, /Username/);

  const badJson = await fetch(base + "/api/inbox", { method: "POST", body: "{nope" });
  assert.equal(badJson.status, 400);

  const wrongMethod = await fetch(base + "/api/inbox");
  assert.equal(wrongMethod.status, 405);

  const badSid = await fetch(base + "/api/inbox/..%2f..%2fetc");
  assert.equal(badSid.status, 400); // encoded slashes stay in the id segment and fail validation

  const badSid2 = await fetch(base + "/api/inbox/short");
  assert.equal(badSid2.status, 400);

  const badMessage = await fetch(base + "/api/inbox/abcdefghijklmnop/messages/abc");
  assert.equal(badMessage.status, 400);
});

test("reports an unknown inbox as gone", async () => {
  const res = await fetch(base + "/api/inbox/zzzzzzzzzzzzzzzzzzzz");
  assert.equal(res.status, 410);
  assert.match((await res.json()).error, /no longer active/);
});

test("plain-text bodies are escaped and locked down by CSP", () => {
  const doc = buildSrcDoc("text/plain", '<script>alert("x")</script>\nhello');
  assert.ok(!doc.includes("<script>"));
  assert.ok(doc.includes("&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;"));
  assert.ok(doc.includes("default-src 'none'"));
  assert.ok(doc.includes("form-action 'none'"));
  assert.ok(doc.includes("<pre>"));
});

test("HTML bodies keep their markup, get CSP injected once, and cannot run scripts", () => {
  const html = '<!doctype html><html><head><title>Hi</title><style>p{color:red}</style></head><body><p>Hello</p><script>alert(1)</script></body></html>';
  const doc = buildSrcDoc("text/html", html);
  assert.equal(doc.match(/Content-Security-Policy/g).length, 1);
  assert.ok(doc.includes('<meta charset="utf-8"><meta http-equiv="Content-Security-Policy"'));
  assert.ok(doc.indexOf("Content-Security-Policy") < doc.indexOf("<title>"));
  assert.ok(doc.includes("<p>Hello</p>"));
  assert.ok(doc.includes("<style>p{color:red}</style>"));
  assert.ok(doc.includes('<base target="_blank">'));
});

test("Guerrilla's generic 'text' type with HTML body is treated as HTML", () => {
  const doc = buildSrcDoc("text", "<pre>Dear Random User</pre>");
  assert.ok(doc.includes("<pre>Dear Random User</pre>"));
  assert.equal(doc.match(/Content-Security-Policy/g).length, 1);

  const fragment = buildSrcDoc("", "<p>fragment</p>");
  assert.ok(fragment.includes("<body><p>fragment</p></body>"));
  assert.equal(fragment.match(/Content-Security-Policy/g).length, 1);
});

test("index.html loads the module app script and has no inline scripts", async () => {
  const html = await readFile(new URL("../public/index.html", import.meta.url), "utf8");
  assert.match(html, /<script type="module" src="\/app\.js"><\/script>/);
  assert.equal(html.match(/<script/g).length, 1);
});
