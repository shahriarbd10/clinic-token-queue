import { publicView, RuleError } from "../lib/queue.js";
import { defaultStore, run } from "../lib/store.js";
import { guard } from "../lib/http.js";

// Public view: token numbers only, never names.
export default function handler(req, res) {
  return guard(res, async () => {
    if (req.method !== "GET") throw new RuleError("Use GET.", 405);
    const { state, now } = await run(defaultStore(), null);
    return publicView(state, now);
  });
}
