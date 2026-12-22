import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { HttpError } from "../http.js";

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function errorPage(title: string, detail: string): string {
  return `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(title)}</title>
<style>body{margin:0;display:flex;align-items:center;justify-content:center;min-height:100vh;background:#080808;color:#e5e5e5;font:13px/1.6 system-ui,sans-serif;padding:24px}.card{max-width:420px;border:1px solid #262626;border-radius:14px;background:#111;padding:20px}h1{margin:0 0 8px;font-size:14px;color:#f87171}p{margin:0;color:#a3a3a3;word-break:break-word}</style>
</head><body><div class="card"><h1>${escapeHtml(title)}</h1><p>${escapeHtml(detail)}</p></div></body></html>`;
}

/* Runs inside the proxied page before its own scripts. It routes same-origin
   API requests through the local proxy (so CORS/cookies don't break SPAs) and
   forwards SPA history navigation to the parent browser panel. */
const BROWSER_RUNTIME = `(function (targetUrl) {
  var target;
  try { target = new URL(targetUrl); } catch (error) { return; }
  var proxyBase = window.location.origin + "/api/browser/proxy?raw=1&url=";
  function toProxy(input) {
    try {
      var raw = typeof input === "string" ? input : input && typeof input.url === "string" ? input.url : String(input);
      var absolute = new URL(raw, target.href);
      if (absolute.origin !== target.origin) return null;
      return proxyBase + encodeURIComponent(absolute.toString());
    } catch (error) { return null; }
  }
  if (typeof window.fetch === "function") {
    var originalFetch = window.fetch;
    window.fetch = function (input, init) {
      try {
        if (typeof input === "string" || (typeof URL !== "undefined" && input instanceof URL)) {
          var proxied = toProxy(String(input));
          if (proxied) input = proxied;
        } else if (typeof Request !== "undefined" && input instanceof Request) {
          var proxiedRequest = toProxy(input.url);
          if (proxiedRequest) {
            input = new Request(proxiedRequest, {
              method: input.method,
              headers: input.headers,
              body: input.body,
              signal: input.signal
            });
          }
        }
      } catch (error) {}
      return originalFetch.call(this, input, init);
    };
  }
  if (typeof XMLHttpRequest !== "undefined" && XMLHttpRequest.prototype) {
    var originalOpen = XMLHttpRequest.prototype.open;
    XMLHttpRequest.prototype.open = function (method, url) {
      var args = Array.prototype.slice.call(arguments);
      try {
        var proxied = toProxy(String(url));
        if (proxied) args[1] = proxied;
      } catch (error) {}
      return originalOpen.apply(this, args);
    };
  }
  function notify(url) {
    try {
      var absolute = new URL(url, target.href).toString();
      if (absolute.split("#")[0] === target.href.split("#")[0]) return;
      window.parent.postMessage({ type: "i1lite:navigate", url: absolute }, "*");
    } catch (error) {}
  }
  try {
    history.pushState = function (state, title, url) {
      if (url !== undefined && url !== null) notify(String(url));
    };
    history.replaceState = function (state, title, url) {
      if (url !== undefined && url !== null) notify(String(url));
    };
  } catch (error) {}
})(__TARGET_URL__);`;

function injectBrowserRuntime(html: string, url: string): string {
  const cleaned = html
    .replace(/<meta\b[^>]*http-equiv\s*=\s*["']?content-security-policy["']?[^>]*>/gi, "")
    .replace(/<meta\b[^>]*http-equiv\s*=\s*["']?refresh["']?[^>]*>/gi, "")
    .replace(/<base\b[^>]*>/gi, "");
  const targetLiteral = JSON.stringify(url).replace(/</g, "\\u003c");
  const runtime = `<script>${BROWSER_RUNTIME.replace("__TARGET_URL__", targetLiteral)}</script>`;
  const base = `<base href="${escapeHtml(url)}">`;
  const injected = `${runtime}${base}`;
  const head = /<head\b[^>]*>/i.exec(cleaned);
  if (head && head.index !== undefined) {
    const at = head.index + head[0].length;
    return `${cleaned.slice(0, at)}${injected}${cleaned.slice(at)}`;
  }
  const htmlTag = /<html\b[^>]*>/i.exec(cleaned);
  if (htmlTag && htmlTag.index !== undefined) {
    const at = htmlTag.index + htmlTag[0].length;
    return `${cleaned.slice(0, at)}<head>${injected}</head>${cleaned.slice(at)}`;
  }
  return `${injected}${cleaned}`;
}

function parseTargetUrl(raw: string): URL {
  let input = raw.trim();
  if (!input) throw new HttpError(400, "Missing url");
  if (/^(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(:\d+)?(\/|$)/i.test(input)) {
    input = `http://${input}`;
  } else if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(input)) {
    input = `https://${input}`;
  }
  let target: URL;
  try {
    target = new URL(input);
  } catch {
    throw new HttpError(400, `Invalid URL: ${raw}`);
  }
  if (target.protocol !== "http:" && target.protocol !== "https:") {
    throw new HttpError(400, "Only http and https URLs can be opened");
  }
  return target;
}

async function handleProxy(request: FastifyRequest, reply: FastifyReply): Promise<void> {
  const query = request.query as { url?: string; raw?: string };
  const target = parseTargetUrl(String(query.url ?? ""));
  const raw = query.raw === "1" || query.raw === "true";
  const method = request.method.toUpperCase();

  const headers: Record<string, string> = {
    "user-agent":
      "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36",
    accept: String(request.headers.accept ?? "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8"),
    "accept-language": "en-US,en;q=0.8",
  };
  if (request.headers["content-type"]) headers["content-type"] = String(request.headers["content-type"]);
  if (request.headers["x-requested-with"]) headers["x-requested-with"] = String(request.headers["x-requested-with"]);

  let body: string | Uint8Array | undefined;
  if (method !== "GET" && method !== "HEAD") {
    const incoming = request.body;
    if (typeof incoming === "string") body = incoming;
    else if (Buffer.isBuffer(incoming)) body = new Uint8Array(incoming);
    else if (incoming !== undefined && incoming !== null) {
      if (!headers["content-type"]) headers["content-type"] = "application/json";
      body = JSON.stringify(incoming);
    }
  }

  let upstream: Response;
  try {
    upstream = await fetch(target.toString(), {
      method,
      redirect: "follow",
      signal: AbortSignal.timeout(30_000),
      headers,
      body,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    reply.type("text/html; charset=utf-8").send(errorPage("Could not open page", message));
    return;
  }

  const finalUrl = upstream.url || target.toString();
  const contentType = upstream.headers.get("content-type") ?? "text/html";
  const contentTypeLower = contentType.toLowerCase();

  if (raw) {
    const buffer = Buffer.from(await upstream.arrayBuffer());
    reply
      .status(upstream.status || 200)
      .header("content-type", contentType)
      .header("cache-control", "no-store")
      .send(buffer);
    return;
  }

  if (contentTypeLower.includes("text/html") || contentTypeLower.includes("application/xhtml+xml")) {
    const html = await upstream.text();
    const status = upstream.ok ? 200 : upstream.status;
    reply
      .status(status)
      .header("content-type", "text/html; charset=utf-8")
      .header("cache-control", "no-store")
      .send(injectBrowserRuntime(html, finalUrl));
    return;
  }

  if (contentTypeLower.includes("application/json") || contentTypeLower.startsWith("text/")) {
    const text = await upstream.text();
    reply
      .status(upstream.ok ? 200 : upstream.status)
      .type("text/html; charset=utf-8")
      .send(`<!doctype html><html><head><meta charset="utf-8"><style>body{margin:0;background:#0b0b0b;color:#ddd;font:12px/1.5 ui-monospace,monospace}pre{margin:0;padding:16px;white-space:pre-wrap;word-break:break-word}</style></head><body><pre>${escapeHtml(text)}</pre></body></html>`);
    return;
  }

  // Binary content (images, PDFs, etc.): pass through so the iframe can display it.
  const buffer = Buffer.from(await upstream.arrayBuffer());
  reply
    .status(upstream.ok ? 200 : upstream.status)
    .header("content-type", contentType)
    .header("cache-control", "no-store")
    .send(buffer);
}

export async function registerBrowserRoutes(app: FastifyInstance): Promise<void> {
  if (!app.hasContentTypeParser("application/x-www-form-urlencoded")) {
    app.addContentTypeParser("application/x-www-form-urlencoded", { parseAs: "string" }, (_request, body, done) => {
      done(null, body);
    });
  }
  app.route({
    method: ["GET", "POST", "PUT", "PATCH", "DELETE"],
    url: "/api/browser/proxy",
    handler: handleProxy,
  });
}
