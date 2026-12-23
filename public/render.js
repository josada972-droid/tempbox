// Builds the sandboxed srcdoc for an email body. Everything remote (scripts, images,
// styles, fonts, forms) is blocked by CSP; inline styles and data: images still render.
const CSP = "default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:; form-action 'none'";
const BASE_STYLE =
  "html{background:#fff}body{margin:0;padding:18px;background:#fff;color:#161616;font:15px/1.55 -apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif}pre{margin:0;white-space:pre-wrap;overflow-wrap:anywhere;font:inherit}a{color:#0b57d0}";

const HTML_START_RE = /^\s*<(?:!doctype|html|head|body|div|table|pre|p|br|span|a|img|style|meta|center|font|ul|ol|h[1-6]|blockquote|hr)\b/i;
const HTML_ANY_RE = /<(?:html|body|table|div|style)\b/i;

export function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);
}

export function isHtmlContent(contentType, body) {
  const type = String(contentType || "");
  if (/html/i.test(type)) return true;
  if (/plain/i.test(type)) return false;
  // Guerrilla Mail reports generic "text" for HTML bodies, so sniff the body.
  const text = String(body || "");
  return HTML_START_RE.test(text) || HTML_ANY_RE.test(text);
}

export function buildSrcDoc(contentType, body) {
  const raw = String(body ?? "");
  const headBits = `<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${CSP}"><base target="_blank"><style>${BASE_STYLE}</style>`;

  if (!isHtmlContent(contentType, raw)) {
    const text = raw.trim() ? escapeHtml(raw) : "(empty message)";
    return `<!doctype html><html><head>${headBits}</head><body><pre>${text}</pre></body></html>`;
  }

  if (/<head[^>]*>/i.test(raw)) return raw.replace(/<head[^>]*>/i, (tag) => tag + headBits);
  if (/<html[^>]*>/i.test(raw)) return raw.replace(/<html[^>]*>/i, (tag) => `${tag}<head>${headBits}</head>`);
  return `<!doctype html><html><head>${headBits}</head><body>${raw || "(empty message)"}</body></html>`;
}
