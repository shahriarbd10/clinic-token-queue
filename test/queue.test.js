import assert from "node:assert/strict";
import { test } from "node:test";
import { act, emptyState, forecast, freshen, MIN, pickNext, publicView, RuleError, sampleState, staffView, visitLength, waitRange } from "../lib/queue.js";
import { memoryStore, run } from "../lib/store.js";

const T = Date.parse("2026-12-26T04:00:00Z"); // 10:00 in Dhaka
const at = (min) => T + min * MIN;

/** Runs a list of [minute, action, fields] and returns the final state. */
function play(steps, state = emptyState(T)) {
  for (const [min, action, fields] of steps) {
    const expect = state.current?.id ?? null;
    state = act(state, { action, expect, ...fields }, at(min));
  }
  return state;
}
const walk = (min, name = "Walk") => [min, "addWalkIn", { name }];
const appt = (min, time, here = true, name = "Appt") => [min, "addAppointment", { name, time, here }];
const order = (state, min, count) => {
  const out = [];
  for (let i = 0; i < count; i++) {
    state = act(state, { action: "call", expect: state.current?.id ?? null }, at(min + i * 10));
    out.push(state.current?.token);
  }
  return out;
};

test("walk-ins alone are called in order of arrival", () => {
  assert.deepEqual(order(play([walk(0), walk(1), walk(2)]), 3, 3), ["W-01", "W-02", "W-03"]);
});

test("a due appointment goes before a walk-in who came earlier", () => {
  const s = play([walk(0), appt(1, "10:05")]);
  assert.equal(pickNext(s, at(4)).person.token, "W-01"); // not due yet
  assert.equal(pickNext(s, at(5)).person.token, "A-01"); // due now
  assert.equal(pickNext(s, at(5)).why, "due");
});

test("after two appointments in a row, one waiting person is called", () => {
  const s = play([walk(0), walk(0), appt(0, "10:00"), appt(0, "10:01"), appt(0, "10:02"), appt(0, "10:03"), appt(0, "10:04")]);
  assert.deepEqual(order(s, 5, 7), ["A-01", "A-02", "W-01", "A-03", "A-04", "W-02", "A-05"]);
});

test("the limit does not leave the doctor idle when only appointments wait", () => {
  const s = play([appt(0, "10:00"), appt(0, "10:01"), appt(0, "10:02")]);
  assert.deepEqual(order(s, 5, 3), ["A-01", "A-02", "A-03"]);
});

test("due appointments are called by their booked time, not by arrival", () => {
  const s = play([appt(0, "10:10"), appt(1, "10:05")]);
  assert.deepEqual(order(s, 12, 2), ["A-02", "A-01"]);
});

test("10 minutes late keeps priority, 11 minutes late joins the normal line", () => {
  const base = play([walk(0), appt(0, "10:05", false)]);
  const ok = play([[15, "arrive", { id: "A-01" }]], base);
  assert.equal(pickNext(ok, at(15)).person.token, "A-01");
  const late = play([[16, "arrive", { id: "A-01" }]], base);
  assert.equal(late.people.find((p) => p.id === "A-01").late, true);
  assert.deepEqual(order(late, 16, 2), ["W-01", "A-01"]);
});

test("the late limit can be changed by the clinic", () => {
  const s = play([[0, "settings", { visitMinutes: 10, lateMinutes: 20, maxInRow: 2 }], walk(0), appt(0, "10:05", false), [16, "arrive", { id: "A-01" }]]);
  assert.equal(pickNext(s, at(16)).person.token, "A-01");
});

test("an early appointment waits for its time, but is seen early if nobody else is here", () => {
  const s = play([appt(0, "10:30"), walk(1)]);
  assert.deepEqual(order(s, 2, 2), ["W-01", "A-01"]);
});

test("a booked customer who has not arrived is never called", () => {
  const s = play([appt(0, "10:05", false)]);
  assert.equal(pickNext(s, at(6)), null);
  assert.throws(() => play([[6, "call"]], s), /Nobody is waiting/);
});

test("not here: the next one is called, and a return goes next one time only", () => {
  let s = play([walk(0), walk(1), walk(2), [3, "call"], [4, "notHere"]]);
  assert.equal(s.current.token, "W-02");
  s = play([[5, "back", { id: "W-01" }]], s);
  assert.equal(pickNext(s, at(5)).person.token, "W-01");
  s = play([[14, "call"], [15, "notHere"]], s);
  assert.equal(s.current.token, "W-03");
  assert.equal(s.people.length, 0); // the second chance is used
  assert.deepEqual(s.done.at(-1), { token: "W-01", result: "left" });
});

test("a missed appointment does not use up an appointment turn", () => {
  const s = play([walk(0), appt(0, "10:00"), appt(0, "10:01"), appt(0, "10:02"), [3, "call"], [4, "notHere"]]);
  assert.equal(s.current.token, "A-02");
  assert.equal(s.inRow, 1);
  assert.equal(pickNext(s, at(14)).person.token, "A-03");
});

test("the visit time starts at 10 minutes and becomes the real average after three visits", () => {
  let s = play([walk(0), walk(0), walk(0), walk(0), [0, "call"], [6, "call"], [12, "call"]]);
  assert.deepEqual(visitLength(s), { minutes: 10, learned: false, count: 2 });
  s = play([[18, "call"]], s);
  assert.deepEqual(visitLength(s), { minutes: 6, learned: true, count: 3 });
});

test("a wrong tap and a forgotten tap do not change the average", () => {
  const s = play([walk(0), walk(0), walk(0), [0, "call"], [0.2, "call"], [90, "call"]]);
  assert.deepEqual(s.visits, []);
});

test("the estimate follows the same order as the Call next button", () => {
  let s = play([walk(0), walk(0), appt(0, "10:00"), appt(0, "10:01"), appt(0, "10:02"), appt(0, "10:25", false)]);
  const plan = forecast(s, at(5)).map((x) => x.id);
  s = play([[5, "call"], [15, "call"], [25, "arrive", { id: "A-04" }]], s);
  const real = ["A-01", "A-02", ...order(s, 25, 4)];
  assert.deepEqual(plan, real);
});

test("the estimate counts the time left of the current visit and shows a range", () => {
  const s = play([walk(0), walk(0), walk(0), [0, "call"]]);
  const plan = forecast(s, at(4));
  assert.deepEqual(plan.map((x) => (x.startsAt - at(4)) / MIN), [6, 16]);
  assert.deepEqual(waitRange(at(20), at(0), 10), { from: 20, to: 30 });
  assert.deepEqual(waitRange(at(16), at(0), 10), { from: 15, to: 30 });
  assert.deepEqual(waitRange(at(0), at(0), 10), { from: 0, to: 10 });
});

test("an appointment still to come is counted, an overdue one is not", () => {
  const s = play([walk(0), walk(0), appt(0, "10:05", false)]);
  assert.deepEqual(forecast(s, at(0)).map((x) => x.id), ["W-01", "A-01", "W-02"]);
  assert.deepEqual(forecast(s, at(6)).map((x) => x.id), ["W-01", "W-02"]);
});

test("the wait for one more walk-in is the wait that walk-in then gets", () => {
  const s = play([walk(0), walk(0), appt(0, "10:05"), [0, "call"]]);
  const before = staffView(s, at(4)).ifNew;
  const after = staffView(play([walk(4)], s), at(4)).waiting.at(-1);
  assert.equal(after.token, "W-03");
  assert.deepEqual(before, after.wait);
});

test("the public view has tokens and no names", () => {
  const s = sampleState(T);
  const text = JSON.stringify(publicView(s, T));
  for (const p of [...s.people, s.current]) assert.ok(!text.includes(p.name), p.name);
  assert.ok(text.includes("W-04"));
  assert.ok(JSON.stringify(staffView(s, T)).includes("Rahim Uddin"));
});

test("wrong input is refused with a clear message", () => {
  const s = emptyState(T);
  assert.throws(() => play([walk(0, "   ")], s), /name/);
  assert.throws(() => play([walk(0, "x".repeat(41))], s), /too long/);
  assert.throws(() => play([appt(0, "25:00")], s), /appointment time/);
  assert.throws(() => play([appt(0, "09:30", false)], s), /already passed/);
  assert.throws(() => play([[0, "settings", { visitMinutes: 0, lateMinutes: 5, maxInRow: 2 }]], s), /whole number/);
  assert.throws(() => play([[0, "settings", { visitMinutes: 10, lateMinutes: "", maxInRow: 2 }]], s), /whole number/);
  assert.throws(() => play([[0, "toString"]], s), /Unknown/);
});

test("undo brings the queue back exactly, once", () => {
  const before = play([walk(0), walk(1)]);
  const called = play([[2, "call"]], before);
  const undone = act(called, { action: "undo", undoAt: called.undo.at }, at(3));
  assert.deepEqual(undone.people, before.people);
  assert.equal(undone.current, null);
  assert.throws(() => act(undone, { action: "undo" }, at(4)), /nothing to undo/);
});

test("two phones press Call next together: only one succeeds", async () => {
  const store = memoryStore();
  await run(store, { action: "clear" }, () => T);
  for (const name of ["One", "Two", "Three"]) await run(store, { action: "addWalkIn", name }, () => T);
  const press = () => run(store, { action: "call", expect: null }, () => at(1));
  const results = await Promise.allSettled([press(), press()]);
  assert.deepEqual(results.map((r) => r.status).sort(), ["fulfilled", "rejected"]);
  const failed = results.find((r) => r.status === "rejected").reason;
  assert.ok(failed instanceof RuleError && failed.status === 409);
  const { state } = await run(store, null, () => at(1));
  assert.equal(state.current.token, "W-01");
  assert.equal(state.people.length, 2);
});

test("customers added at the same moment on many phones are all kept", async () => {
  const store = memoryStore();
  await run(store, { action: "clear" }, () => T);
  await Promise.all(Array.from({ length: 6 }, (_, i) => run(store, { action: "addWalkIn", name: `P${i}` }, () => T)));
  const { state } = await run(store, null, () => T);
  assert.equal(new Set(state.people.map((p) => p.token)).size, 6);
});

test("demo data returns on a new day or after three quiet hours", () => {
  const s = play([[0, "clear"]]);
  assert.equal(freshen(s, at(60)), s);
  assert.equal(freshen(s, at(181)).current.token, "A-02");
  assert.equal(freshen(s, at(60 * 15)).day, "2026-12-27");
});
