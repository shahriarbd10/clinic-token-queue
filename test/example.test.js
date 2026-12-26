// The worked example from the write-up: three ways to serve the same five people.
import assert from "node:assert/strict";
import { test } from "node:test";
import { act, emptyState, MIN } from "../lib/queue.js";

const T = Date.parse("2026-12-26T04:00:00Z"); // 10:00 in Dhaka
const at = (min) => T + min * MIN;

function serve(maxInRow) {
  let s = emptyState(at(-10));
  const go = (min, input) => { s = act(s, { expect: s.current?.id ?? null, ...input }, at(min)); };
  go(-10, { action: "settings", visitMinutes: 10, lateMinutes: 10, maxInRow });
  go(-10, { action: "addWalkIn", name: "First walk-in" });
  go(-5, { action: "addWalkIn", name: "Second walk-in" });
  for (const time of ["10:00", "10:10", "10:20"]) go(-5, { action: "addAppointment", name: time, time, here: true });
  const starts = {};
  for (let min = 5; min < 55; min += 10) {
    go(min, { action: "call" });
    starts[s.current.token] = min;
  }
  return starts;
}

test("two in a row: the first walk-in starts at 10:25, the third appointment is 15 minutes late", () => {
  assert.deepEqual(serve(2), { "A-01": 5, "A-02": 15, "W-01": 25, "A-03": 35, "W-02": 45 });
});

test("appointments always first: the first walk-in starts at 10:35", () => {
  assert.deepEqual(serve(10), { "A-01": 5, "A-02": 15, "A-03": 25, "W-01": 35, "W-02": 45 });
});
