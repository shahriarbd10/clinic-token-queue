import { RuleError, staffView } from "../lib/queue.js";
import { defaultStore, run } from "../lib/store.js";
import { guard, readJson } from "../lib/http.js";

// Staff view, with names. There is no login in this demo: see "What is missing" in the README.
export default function handler(req, res) {
  return guard(res, async () => {
    if (req.method !== "GET" && req.method !== "POST") throw new RuleError("Use GET or POST.", 405);
    const input = req.method === "POST" ? await readJson(req) : null;
    if (req.method === "POST" && !input?.action) throw new RuleError("Unknown action.");
    const { state, now } = await run(defaultStore(), input);
    return staffView(state, now);
  });
}
