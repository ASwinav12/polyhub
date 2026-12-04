// Development server for PolyHub (npm run dev).
//
// The workspace preview reaches this server through a proxied *.e2b.app host
// and embeds it in a sandboxed iframe. In that setup the browser sends
// /_next/* requests (client bundles, HMR socket) as cross-site requests, often
// without a usable Origin or Referer. Next.js 16 answers those with 403 unless
// the source host is listed in `allowedDevOrigins`. A blocked HMR socket is
// worse than no hot reload: in development React only finishes hydrating once
// the debug channel carried over that socket closes, so the page stays on its
// server-rendered state, where every reveal animation starts at opacity 0.
//
// For requests that arrive through a proxied host the fetch-metadata headers
// and Origin are therefore removed before Next.js sees them, and font files get
// a CORS header because a sandboxed frame loads them cross-origin. Requests
// made directly to localhost keep the built-in cross-site protection.
//
// `npm run dev:next` starts the stock `next dev` CLI instead. With this server
// next.config.ts is not watched: restart after changing it.
import { createServer } from "node:http";
import next from "next";

const port = Number(process.env.PORT || 3000);
const hostname = process.env.HOST || "0.0.0.0";

const LOCAL_HOST = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;
const INTERNAL_PATH = /^\/_next\/|\/__nextjs/;
const FONT_PATH = /^\/_next\/static\/media\/|^\/__nextjs_font\//;
const RELAXED_HEADERS = ["sec-fetch-mode", "sec-fetch-site", "sec-fetch-dest", "sec-fetch-user", "origin"];

function firstHeader(value) {
  const raw = Array.isArray(value) ? value[0] : value;
  return raw ? raw.split(",")[0].trim() : "";
}

function isProxied(req) {
  const host = firstHeader(req.headers["x-forwarded-host"]) || firstHeader(req.headers.host);
  return Boolean(host) && !LOCAL_HOST.test(host);
}

function relaxProxiedRequest(req) {
  if (!isProxied(req) || !INTERNAL_PATH.test(req.url ?? "")) return;
  for (const header of RELAXED_HEADERS) delete req.headers[header];
}

const app = next({ dev: true, hostname, port });
const handleRequest = app.getRequestHandler();
await app.prepare();
const handleUpgrade = app.getUpgradeHandler();

const server = createServer((req, res) => {
  relaxProxiedRequest(req);
  if (isProxied(req) && FONT_PATH.test(req.url ?? "")) {
    res.setHeader("Access-Control-Allow-Origin", "*");
  }
  handleRequest(req, res);
});

server.on("upgrade", (req, socket, head) => {
  relaxProxiedRequest(req);
  handleUpgrade(req, socket, head);
});

server.listen(port, hostname, () => {
  console.log(`> PolyHub dev server ready on http://${hostname}:${port}`);
});
