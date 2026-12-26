import { RuleError } from "./queue.js";

export function send(res, status, body) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(body));
}

export async function readJson(req) {
  if (!String(req.headers["content-type"] ?? "").startsWith("application/json")) throw new RuleError("Send JSON.", 415);
  if (req.body && typeof req.body === "object") return req.body; // Vercel has already read it
  let text = "";
  for await (const chunk of req) {
    text += chunk;
    if (text.length > 4000) throw new RuleError("The request is too large.", 413);
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new RuleError("Send JSON.");
  }
}

export async function guard(res, work) {
  try {
    send(res, 200, await work());
  } catch (e) {
    if (e instanceof RuleError) return send(res, e.status, { error: e.message });
    console.error(e);
    send(res, 500, { error: "The queue could not be reached. Please try again." });
  }
}
