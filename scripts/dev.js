// Local server: the same pages and API as on Vercel, with the queue kept in memory.
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import publicApi from "../api/public.js";
import staffApi from "../api/staff.js";

const root = fileURLToPath(new URL("../public/", import.meta.url));
const rules = JSON.parse(await readFile(new URL("../vercel.json", import.meta.url), "utf8"));
const types = { ".html": "text/html", ".css": "text/css", ".js": "text/javascript", ".svg": "image/svg+xml" };
const port = Number(process.env.PORT ?? 4310);

createServer(async (req, res) => {
  const { pathname } = new URL(req.url, "http://localhost");
  for (const { key, value } of rules.headers[0].headers) res.setHeader(key, value);
  if (pathname === "/api/staff") return staffApi(req, res);
  if (pathname === "/api/public") return publicApi(req, res);
  const path = normalize(pathname === "/" ? "/index.html" : extname(pathname) ? pathname : `${pathname}.html`);
  try {
    const file = await readFile(join(root, path));
    res.setHeader("Content-Type", `${types[extname(path)] ?? "application/octet-stream"}; charset=utf-8`);
    res.end(file);
  } catch {
    res.statusCode = 404;
    res.end("Not found");
  }
}).listen(port, "127.0.0.1", () => console.log(`http://localhost:${port}`));
