import { buildSrcDoc } from "./render.js";

const POLL_MS = 8000;
const SESSION_MS = 10 * 60 * 1000;
const STORE_KEY = "tempbox.session.v1";
const USERNAME_RE = /^[a-z0-9][a-z0-9._-]{1,28}[a-z0-9]$/;

const $ = (selector) => document.querySelector(selector);
const els = {
  addressCard: $("#address-card"),
  address: $("#address"),
  copyBtn: $("#copy-btn"),
  copyLabel: $("#copy-label"),
  timer: $("#timer"),
  timerText: $("#timer-text"),
  progress: $("#progress-fill"),
  expireNote: $("#expire-note"),
  newBtn: $("#new-btn"),
  extendBtn: $("#extend-btn"),
  userForm: $("#user-form"),
  userInput: $("#user-input"),
  userBtn: $("#user-btn"),
  listView: $("#list-view"),
  readerView: $("#reader-view"),
  list: $("#mail-list"),
  empty: $("#empty-state"),
  emptyTitle: $("#empty-title"),
  emptySub: $("#empty-sub"),
  count: $("#count-pill"),
  status: $("#status"),
  statusText: $("#status-text"),
  refresh: $("#refresh-btn"),
  back: $("#back-btn"),
  subject: $("#reader-subject"),
  from: $("#reader-from"),
  to: $("#reader-to"),
  date: $("#reader-date"),
  attNote: $("#reader-att"),
  readerError: $("#reader-error"),
  frameWrap: $("#frame-wrap"),
  frame: $("#reader-frame"),
  toast: $("#toast"),
};

const state = {
  address: "",
  sid: "",
  expiresAt: 0,
  messages: [],
  seen: new Set(),
  openId: null,
  loading: false,
  creating: false,
  offline: false,
  dead: false,
};

let toastTimer = 0;
let copyTimer = 0;

function toast(message) {
  els.toast.textContent = message;
  els.toast.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => els.toast.classList.remove("show"), 2800);
}

function save() {
  try {
    localStorage.setItem(
      STORE_KEY,
      JSON.stringify({ address: state.address, sid: state.sid, expiresAt: state.expiresAt, seen: [...state.seen] }),
    );
  } catch {
    /* storage can be unavailable (private mode); the inbox just won't survive a reload */
  }
}

function restore() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORE_KEY) || "null");
    if (
      !saved ||
      typeof saved.address !== "string" ||
      typeof saved.sid !== "string" ||
      typeof saved.expiresAt !== "number"
    ) {
      return false;
    }
    state.address = saved.address;
    state.sid = saved.sid;
    state.expiresAt = saved.expiresAt;
    state.seen = new Set(Array.isArray(saved.seen) ? saved.seen.filter((id) => typeof id === "string") : []);
    return true;
  } catch {
    return false;
  }
}

function isExpired() {
  return state.dead || (state.expiresAt > 0 && state.expiresAt <= Date.now());
}

function h(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key === "class") node.className = value;
    else if (key === "text") node.textContent = value;
    else if (key.startsWith("on")) node.addEventListener(key.slice(2), value);
    else node.setAttribute(key, value);
  }
  for (const child of children) if (child != null) node.append(child);
  return node;
}

function formatTime(message) {
  if (message.timestamp > 0) {
    const date = new Date(message.timestamp * 1000);
    if (date.toDateString() === new Date().toDateString()) {
      return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    }
    return date.toLocaleDateString([], { month: "short", day: "numeric" });
  }
  return message.date || "";
}

function formatFullTime(message) {
  if (message.timestamp > 0) {
    return new Date(message.timestamp * 1000).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
  }
  return message.date || "Unknown";
}

function renderAddress() {
  const node = els.address;
  node.replaceChildren();
  if (!state.address) return;
  node.classList.remove("is-placeholder");
  const at = state.address.lastIndexOf("@");
  if (at > 0) {
    node.append(
      h("span", { text: state.address.slice(0, at) }),
      h("span", { class: "at", text: "@" }),
      h("span", { class: "dom", text: state.address.slice(at + 1) }),
    );
  } else {
    node.textContent = state.address;
  }
  node.setAttribute("aria-label", `Temporary email address: ${state.address}`);
}

function isUnread(message) {
  return !message.read && !state.seen.has(message.id);
}

function renderList() {
  const list = els.list;
  const active = document.activeElement;
  const focusId = active && active.classList.contains("mail-btn") && list.contains(active) ? active.dataset.id : null;

  list.replaceChildren();
  const total = state.messages.length;
  const unread = state.messages.filter(isUnread).length;
  els.empty.hidden = total > 0;
  els.count.textContent = String(total);
  els.count.classList.toggle("has-unread", unread > 0);
  els.count.setAttribute(
    "aria-label",
    `${total} ${total === 1 ? "message" : "messages"}${unread ? `, ${unread} unread` : ""}`,
  );
  document.title = unread ? `(${unread}) TempBox — 10-minute email` : "TempBox — 10-minute email";

  const fragment = document.createDocumentFragment();
  for (const message of state.messages) {
    const unreadItem = isUnread(message);
    fragment.append(
      h(
        "li",
        { class: "mail" },
        h(
          "button",
          {
            class: "mail-btn",
            type: "button",
            "data-unread": String(unreadItem),
            "data-id": message.id,
            onclick: () => openMessage(message.id),
          },
          h("span", { class: "dot", "aria-hidden": "true" }),
          h(
            "span",
            { class: "mail-main" },
            h(
              "span",
              { class: "mail-top" },
              h("span", { class: "mail-from", text: message.from || "Unknown sender" }),
              h("span", { class: "mail-time", text: formatTime(message) }),
            ),
            h("span", { class: "mail-subject", text: message.subject || "(no subject)" }),
            message.excerpt ? h("span", { class: "mail-excerpt", text: message.excerpt }) : null,
          ),
        ),
      ),
    );
  }
  list.append(fragment);

  if (focusId) list.querySelector(`.mail-btn[data-id="${CSS.escape(focusId)}"]`)?.focus();
}

function setStatus() {
  let mode = "live";
  let text = "Live";
  if (!state.sid) {
    mode = "pending";
    text = "Connecting…";
  } else if (isExpired()) {
    mode = "paused";
    text = state.dead ? "Expired — get a new address" : "Paused — time's up";
  } else if (state.loading) {
    mode = "pending";
    text = "Checking…";
  } else if (state.offline) {
    mode = "offline";
    text = "Offline — retrying";
  }
  els.status.dataset.mode = mode;
  els.statusText.textContent = text;
}

function tick() {
  const has = Boolean(state.sid) && state.expiresAt > 0;
  const remaining = has ? Math.max(0, state.expiresAt - Date.now()) : 0;
  const expired = has && isExpired();
  const totalSeconds = Math.ceil(remaining / 1000);

  els.timerText.textContent = has
    ? `${String(Math.floor(totalSeconds / 60)).padStart(2, "0")}:${String(totalSeconds % 60).padStart(2, "0")}`
    : "--:--";
  els.timer.dataset.state = !has ? "idle" : expired ? "expired" : remaining <= 60_000 ? "low" : "ok";
  els.progress.style.width = has ? `${Math.min(100, (remaining / SESSION_MS) * 100)}%` : "0%";
  els.addressCard.dataset.expired = String(expired);
  els.expireNote.hidden = !expired;
  els.expireNote.textContent = state.dead
    ? "This inbox has expired. Get a new address to keep going."
    : "Time's up. This inbox is paused — add 10 minutes or start fresh.";
  els.emptyTitle.textContent = expired ? "Inbox paused" : "Waiting for your first email";
  els.emptySub.textContent = expired
    ? "Time's up. Add 10 minutes or start a fresh address to keep receiving mail."
    : "Send something to your address above. It will show up here on its own — no need to refresh.";
  els.extendBtn.disabled = !has || state.dead;
  els.refresh.disabled = !has;
  setStatus();
}

async function poll() {
  if (!state.sid || state.loading || isExpired()) return;
  state.loading = true;
  els.refresh.classList.add("spin");
  setStatus();
  try {
    const res = await fetch(`/api/inbox/${encodeURIComponent(state.sid)}`);
    const data = await res.json().catch(() => ({}));
    if (res.status === 410) {
      state.dead = true;
      state.offline = false;
      toast(data.error || "This inbox has expired. Get a new address.");
      return;
    }
    if (!res.ok) throw new Error(data.error || "Mail check failed");
    state.offline = false;
    state.messages = Array.isArray(data.messages) ? data.messages : [];
    renderList();
  } catch {
    state.offline = true;
  } finally {
    state.loading = false;
    els.refresh.classList.remove("spin");
    tick();
  }
}

async function createInbox(username = "") {
  if (state.creating) return false;
  state.creating = true;
  els.newBtn.disabled = true;
  els.userBtn.disabled = true;
  try {
    const res = await fetch("/api/inbox", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(username ? { username } : {}),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || "Could not create an address.");

    Object.assign(state, {
      address: data.address,
      sid: data.sid,
      expiresAt: Date.now() + SESSION_MS,
      messages: [],
      seen: new Set(),
      openId: null,
      offline: false,
      dead: false,
    });
    save();
    showListView();
    renderAddress();
    renderList();
    tick();
    poll();
    return true;
  } catch (err) {
    toast(err.message || "Could not create an address.");
    if (!state.sid) {
      els.address.textContent = "Mail service unavailable — try again";
      els.address.classList.add("is-placeholder");
    }
    return false;
  } finally {
    state.creating = false;
    els.newBtn.disabled = false;
    els.userBtn.disabled = false;
    tick();
  }
}

function showListView() {
  els.readerView.hidden = true;
  els.listView.hidden = false;
  els.frame.srcdoc = "";
  els.frame.style.height = "220px";
}

function fitFrame() {
  try {
    const doc = els.frame.contentDocument;
    if (!doc) return;
    const height = Math.max(doc.documentElement.scrollHeight, doc.body ? doc.body.scrollHeight : 0, 160);
    els.frame.style.height = `${Math.min(height + 4, 8000)}px`;
  } catch {
    els.frame.style.height = "70vh";
  }
}

async function loadMessage(id) {
  try {
    const res = await fetch(
      `/api/inbox/${encodeURIComponent(state.sid)}/messages/${encodeURIComponent(id)}`,
    );
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || "Could not load this message.");
    if (state.openId !== id) return;

    els.subject.textContent = data.subject || "(no subject)";
    els.from.textContent = data.from || "Unknown sender";
    const domain = state.address.split("@")[1] || "";
    els.to.textContent = !data.to ? state.address : data.to.includes("@") ? data.to : `${data.to}@${domain}`;
    els.date.textContent = formatFullTime(data);
    els.attNote.hidden = !data.attachments;
    els.frameWrap.hidden = false;
    els.frame.style.height = "220px";
    els.frame.onload = fitFrame;
    els.frame.srcdoc = buildSrcDoc(data.contentType, data.body);
  } catch (err) {
    if (state.openId !== id) return;
    els.subject.textContent = "Couldn't open this message";
    els.readerError.textContent = err.message || "Could not load this message.";
    els.readerError.hidden = false;
  }
}

function openMessage(id) {
  if (!state.sid) return;
  state.openId = id;
  state.seen.add(id);
  save();
  renderList();

  els.listView.hidden = true;
  els.readerView.hidden = false;
  els.readerError.hidden = true;
  els.frameWrap.hidden = true;
  els.attNote.hidden = true;
  els.subject.textContent = "Loading message…";
  els.from.textContent = "";
  els.to.textContent = "";
  els.date.textContent = "";
  els.frame.srcdoc = "";

  els.subject.focus({ preventScroll: true });
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  els.readerView.scrollIntoView({ behavior: reducedMotion ? "auto" : "smooth", block: "nearest" });
  loadMessage(id);
}

function closeReader() {
  const lastId = state.openId;
  state.openId = null;
  showListView();
  renderList();
  const target = lastId ? els.list.querySelector(`.mail-btn[data-id="${CSS.escape(lastId)}"]`) : null;
  (target || els.refresh).focus();
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    /* fall through to the legacy path (e.g. plain http on a LAN address) */
  }
  const area = document.createElement("textarea");
  area.value = text;
  area.setAttribute("readonly", "");
  area.style.position = "fixed";
  area.style.opacity = "0";
  document.body.append(area);
  area.select();
  let ok = false;
  try {
    ok = document.execCommand("copy");
  } catch {
    ok = false;
  }
  area.remove();
  return ok;
}

async function copyAddress() {
  if (!state.address) {
    toast("No address to copy yet.");
    return;
  }
  const ok = await copyText(state.address);
  if (!ok) {
    toast("Couldn't copy — select the address and copy it manually.");
    return;
  }
  toast("Address copied to clipboard");
  els.copyLabel.textContent = "Copied";
  els.copyBtn.classList.add("is-done");
  clearTimeout(copyTimer);
  copyTimer = setTimeout(() => {
    els.copyLabel.textContent = "Copy";
    els.copyBtn.classList.remove("is-done");
  }, 1600);
}

els.copyBtn.addEventListener("click", copyAddress);

els.newBtn.addEventListener("click", async () => {
  if (await createInbox()) toast("New address ready — you have 10 minutes");
});

els.extendBtn.addEventListener("click", () => {
  if (!state.sid || state.dead) {
    toast(state.dead ? "This inbox has expired. Get a new address." : "No inbox yet.");
    return;
  }
  state.expiresAt = Math.max(Date.now(), state.expiresAt) + SESSION_MS;
  save();
  tick();
  toast("Added 10 minutes");
  poll();
});

els.refresh.addEventListener("click", () => {
  if (isExpired()) {
    toast(state.dead ? "This inbox has expired. Get a new address." : "Inbox is paused. Add 10 minutes first.");
    return;
  }
  poll();
});

els.userForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const username = els.userInput.value.trim().toLowerCase();
  if (!USERNAME_RE.test(username)) {
    toast("Use 3–30 characters: letters, numbers, dots, dashes or underscores.");
    els.userInput.focus();
    return;
  }
  if (await createInbox(username)) {
    els.userInput.value = "";
    toast(`You're now ${state.address}`);
  }
});

els.back.addEventListener("click", closeReader);

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && state.openId && !els.readerView.hidden && !(event.target instanceof HTMLInputElement)) {
    closeReader();
  }
});

document.addEventListener("visibilitychange", () => {
  if (!document.hidden) {
    tick();
    poll();
  }
});

if (restore()) {
  renderAddress();
  renderList();
  tick();
  poll();
} else {
  tick();
  createInbox();
}
setInterval(() => {
  tick();
  if (!document.hidden) poll();
}, POLL_MS);
setInterval(tick, 250);
