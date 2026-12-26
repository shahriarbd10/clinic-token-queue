// One shared queue for every screen. On Vercel it is kept in Redis (Upstash). On a developer's computer it stays in memory.
import { act, freshen, RuleError } from "./queue.js";

const KEY = "clinic-token-queue";
const url = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;

// Saves only if nobody else saved first, so two staff phones can never overwrite each other.
const SAVE = `if (redis.call('HGET',KEYS[1],'v') or '0')==ARGV[1] then
redis.call('HSET',KEYS[1],'v',ARGV[2],'data',ARGV[3]) return 1 else return 0 end`;

async function redis(command) {
  const res = await fetch(url, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(command),
    signal: AbortSignal.timeout(8000),
  });
  const body = await res.json();
  if (!res.ok || body.error) throw new Error(`Redis: ${body.error ?? res.status}`);
  return body.result;
}

const redisStore = {
  async load() {
    const [v, data] = await redis(["HMGET", KEY, "v", "data"]);
    return { v: v ?? "0", state: data ? JSON.parse(data) : null };
  },
  async save(v, state) {
    return (await redis(["EVAL", SAVE, "1", KEY, v, String(Number(v) + 1), JSON.stringify(state)])) === 1;
  },
};

export function memoryStore() {
  let v = "0";
  let data = null;
  return {
    async load() {
      return { v, state: data ? JSON.parse(data) : null };
    },
    async save(seen, state) {
      if (seen !== v) return false;
      v = String(Number(v) + 1);
      data = JSON.stringify(state);
      return true;
    },
  };
}

export function defaultStore() {
  if (url && token) return redisStore;
  if (process.env.VERCEL) throw new Error("No Redis database is connected to this project.");
  return (globalThis.__queueStore ??= memoryStore());
}

/** Reads the queue, applies the action if there is one, and saves. If another screen saved first, it reads again. */
export async function run(store, input, clock = Date.now) {
  for (let attempt = 0; attempt < 8; attempt++) {
    const now = clock();
    const { v, state } = await store.load();
    let next = freshen(state, now);
    if (input) next = act(next, input, now);
    if (next === state || (await store.save(v, next))) return { state: next, now };
  }
  throw new RuleError("The queue is busy. Please try again.", 503);
}
