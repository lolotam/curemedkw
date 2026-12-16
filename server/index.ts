import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { publicStore } from "./catalog";
import { render } from "./render";
import { absoluteUrl } from "../src/lib/siteSeo";

const shell = readFileSync(process.env.STORE_SHELL || "dist/index.html", "utf8");
const store = publicStore(
  process.env.RUNTIME_SUPABASE_URL?.trim() || import.meta.env.VITE_SUPABASE_URL,
  process.env.RUNTIME_SUPABASE_ANON_KEY?.trim() || import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY,
);

// Only nginx and local tests connect here. Static files and private SPA routes
// stay in nginx. The public catalog is identical for browsers and crawlers.
createServer(async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.writeHead(405, { Allow: "GET, HEAD" }).end();
    return;
  }
  const target = req.url || "/";
  const path = target.split("?")[0];
  try {
    const result = await render(shell, path, store);
    const www = req.headers["x-store-host"] === "www.curemedkw.com";
    const destination = result.location || (www && result.status === 200 ? absoluteUrl(path) : null);
    if (destination) {
      res.writeHead(301, { Location: destination + target.slice(path.length) }).end();
      return;
    }
    res.setHeader("Content-Type", (result.xml ? "application/xml" : "text/html") + "; charset=utf-8");
    res.writeHead(result.status).end(result.body);
  } catch {
    // A failed public read must not turn current products into permanent 404s
    // or publish a partial sitemap. JS clients can still recover from the shell.
    res.writeHead(503, { "Retry-After": "60", "Content-Type": "text/html; charset=utf-8" })
      .end(path === "/sitemap.xml" ? "" : shell);
  }
}).listen(Number(process.env.STORE_PORT || 4174), "127.0.0.1");
