import { $, alertText, call, clock, counted, draw, h, icon, MIN, nothing, plural, poll, svg, typeChip, waitText } from "./shared.js";
import { pageFor, qr } from "./qr.js";
import { sheet, swipe } from "./gestures.js";

let data = null;
let gotAt = 0; // when the last answer came, so the visit timer runs without waiting for the server
let busy = null; // the action the server is working on
let pending = null; // one more press made meanwhile
let holding = false; // a finger is on a row: do not redraw under it
let later = null;

const WHY = {
  back: () => "Missed the call earlier and came back",
  due: () => "This appointment is due",
  turn: () => `${plural(data.settings.maxInRow, "appointment", "appointments")} in a row, so one person from the line goes now`,
  line: () => "First in the line, and no appointment is due",
  early: () => "Nobody else is waiting, so this early appointment can go now",
};
const now = () => data.now + (performance.now() - gotAt);

async function send(body, after) {
  if (busy) {
    // A press during a slow answer waits its turn. A second press on Call, or the same press twice, counts once.
    if ((body.id || body.name) && JSON.stringify(body) !== JSON.stringify(busy)) pending = [body, after];
    return;
  }
  busy = body;
  document.body.classList.add("busy");
  updates.skip();
  try {
    const fresh = await call("/api/staff", body);
    updates.skip();
    await show(fresh);
    alertText("");
    toast(body.action === "undo" ? null : data.undo?.label);
    after?.();
  } catch (e) {
    alertText(e.message);
    if (e.status === 409) call("/api/staff").then(show, () => {});
  } finally {
    busy = null;
    document.body.classList.remove("busy");
    const next = pending;
    pending = null;
    if (next) send(...next);
  }
}
const undo = () => data?.undo && send({ action: "undo", undoAt: data.undo.at }, () => $("ticket").replaceChildren());

let toastTimer;
function toast(label) {
  clearTimeout(toastTimer);
  $("undo").hidden = !label;
  if (!label) return;
  $("undo-label").textContent = label;
  toastTimer = setTimeout(() => { $("undo").hidden = true; }, 12_000);
}

const button = (key, label, onclick, props = {}, ...more) => h("button", { type: "button", "data-key": key, onclick, ...props }, label, ...more);
const iconButton = (key, name, label, onclick) => h("button", { type: "button", class: "icon-button", "data-key": key, onclick, "aria-label": label, title: label }, icon(name));

// ---------- with the doctor ----------

const R = 52;
const ROUND = 2 * Math.PI * R;
function ring() {
  return h("div", { class: "ring", id: "ring" },
    svg("svg", { viewBox: "0 0 120 120", "aria-hidden": "true" },
      svg("circle", { cx: 60, cy: 60, r: R, class: "ring-base" }),
      svg("circle", { cx: 60, cy: 60, r: R, class: "ring-go", "stroke-dasharray": ROUND, transform: "rotate(-90 60 60)" })),
    h("p", {}, h("strong", { id: "ring-time" }), h("span", {}, `of about ${Math.round(data.visit.minutes)}\u00a0min`)));
}
function tick() {
  if (!data?.current || !$("ring")) return;
  const ms = Math.max(0, now() - data.current.calledAt);
  const part = ms / (data.visit.minutes * MIN);
  $("ring-time").textContent = `${Math.floor(ms / MIN)}:${String(Math.floor(ms / 1000) % 60).padStart(2, "0")}`;
  $("ring").querySelector(".ring-go").style.strokeDashoffset = ROUND * (1 - Math.min(1, part));
  $("ring").classList.toggle("over", part > 1);
}
setInterval(tick, 1000);

function nowPanel() {
  const { current: c, next: n } = data;
  const act = (action) => () => send({ action, expect: c?.id ?? null });
  const main = n
    ? button("call", icon("arrow-right"), act("call"), { class: "call" }, h("span", {}, c ? "Finish and call " : "Call ", h("b", {}, n.token)), h("kbd", {}, "N"))
    : c && button("call", icon("check"), act("finish"), { class: "call" }, h("span", {}, "Finish the visit"), h("kbd", {}, "N"));
  return [
    h("div", { class: "stage-now" },
      c
        ? h("div", { class: "who" },
            h("p", { class: "label" }, "With the doctor"),
            h("p", { class: "big-token", moves: `t-${c.id}` }, c.token),
            h("p", { class: "who-name" }, c.name),
            c.missedOnce
              ? h("p", { class: "who-more second" }, "Second call. If not here now, the serial is closed.")
              : h("p", { class: "who-more" }, c.type === "A" ? `Appointment ${clock(c.apptAt)}` : "Walk-in", `, called at ${clock(c.calledAt)}`))
        : h("div", { class: "who" }, h("p", { class: "label" }, "With the doctor"), h("p", { class: "nobody" }, "The doctor is free")),
      c && ring()),
    h("div", { class: "next" },
      h("div", { class: "next-text" },
        h("p", { class: "label" }, "Next"),
        n
          ? [h("p", { class: "next-who" }, h("strong", {}, `${n.token} ${n.name}`)), h("p", { class: "next-why" }, WHY[n.why]())]
          : h("p", { class: "next-who" }, "Nobody is waiting to be called")),
      h("div", { class: "buttons" },
        main,
        c && button("nothere", n ? "Not here, call next" : "Not here", act("notHere")),
        c && n && button("finish", "Finish only", act("finish")))),
  ];
}

// ---------- the next hour ----------

function planBar() {
  const { current: c, visit } = data;
  const len = visit.minutes;
  const at = (ms) => (ms - data.now) / MIN;
  const blocks = [];
  if (c) blocks.push({ id: c.id, token: c.token, from: 0, len: Math.max(3, len + at(c.calledAt)), kind: "now" });
  for (const p of data.waiting) blocks.push({ id: p.id, token: p.token, from: at(p.startsAt), len, kind: p.type === "A" ? "a" : "w" });
  for (const p of data.booked) if (p.startsAt) blocks.push({ id: p.id, token: p.token, from: at(p.startsAt), len, kind: "b" });
  const total = Math.max(60, ...blocks.map((b) => b.from + b.len)) + 2;
  const scale = Math.max(50 / len, ($("plan").clientWidth - 2) / total); // a visit is at least wide enough for its token
  const step = [15, 30, 60, 120, 240].find((m) => m * scale >= 50) ?? 480;
  const place = (el, from, width) => { el.style.left = `${from * scale}px`; if (width) el.style.width = `${width * scale - 3}px`; return el; };
  const ticks = [];
  for (let t = Math.ceil(data.now / (15 * MIN)) * 15 * MIN; at(t) < total - 3; t += step * MIN) if (at(t) * scale > 50) ticks.push(place(h("span", { class: "tick" }, clock(t)), at(t)));
  const inner = h("div", { class: "track-in" }, h("span", { class: "tick tick-now" }, "Now"), ticks,
    blocks.map((b) => place(h("span", { class: `block block-${b.kind}`, moves: `b-${b.id}` }, b.len * scale > 38 ? b.token : b.kind === "now" && b.len * scale > 22 && icon("user-round")), b.from, b.len)));
  inner.style.width = `${total * scale}px`;
  return inner;
}

// ---------- the lists ----------

const remove = (p) => () => send({ action: "remove", id: p.id });
const arrive = (p) => () => send({ action: "arrive", id: p.id });
const back = (p) => () => send({ action: "back", id: p.id });

function row(p, inner, gestures) {
  const box = h("div", { class: "row-in" }, inner);
  const li = h("li", { class: "row", moves: `r-${p.id}` },
    h("span", { class: "swipe-right", "aria-hidden": "true" }, icon("check"), gestures.right && gestures.word),
    h("span", { class: "swipe-left", "aria-hidden": "true" }, "Remove", icon("trash-2")), box);
  swipe(li, box, gestures, (on) => {
    holding = on;
    // What waited is drawn now, but never over a newer queue.
    if (!on && later) { const d = later; later = null; setTimeout(() => { if (d.now >= data.now) show(d); }, 400); }
  });
  return li;
}
const person = (p, chip, more, note) => h("div", { class: "row-main" }, h("p", { class: "name" }, p.name), h("p", { class: "more" }, chip && typeChip(p.type), more && h("span", {}, more), note && h("span", { class: "note" }, note)));
const token = (p) => h("span", { class: "token", moves: `t-${p.id}` }, p.token);

function waitingRow(p) {
  const more = p.type === "A" ? `Booked ${clock(p.apptAt)}, came ${clock(p.arrivedAt)}` : `Came ${clock(p.arrivedAt)}`;
  const note = p.back ? "Came back after a missed call" : p.late ? "Late, so in the normal line" : null;
  const before = [p.ahead ? `${plural(p.ahead, "person", "people")} before` : "Next", p.bookedAhead > 0 && h("span", { class: "maybe" }, `, maybe ${plural(p.bookedAhead, "booking", "bookings")}`)];
  return row(p, [token(p), person(p, true, more, note),
    h("div", { class: "row-wait" }, h("p", { class: "wait" }, waitText(p.wait)), h("p", { class: "before" }, before)),
    h("div", { class: "row-act" }, iconButton(`remove-${p.id}`, "trash-2", `Remove ${p.token} ${p.name}`, remove(p)))], { left: remove(p) });
}
function bookedRow(p) {
  const late = Math.floor((data.now - p.apptAt) / MIN);
  return row(p, [token(p), person(p, false, `Booked ${clock(p.apptAt)}`, p.overdue && (late < 1 ? "Due now" : `${late} min late`)),
    h("div", { class: "row-act" },
      button(`arrive-${p.id}`, "Arrived", arrive(p), { "aria-label": `${p.token} ${p.name} has arrived` }),
      iconButton(`remove-${p.id}`, "trash-2", `Remove ${p.token} ${p.name}`, remove(p)))], { left: remove(p), right: arrive(p), word: "Arrived" });
}
function missedRow(p) {
  return row(p, [token(p), person(p, true),
    h("div", { class: "row-act" },
      button(`back-${p.id}`, "Is back", back(p), { "aria-label": `${p.token} ${p.name} is back` }),
      iconButton(`remove-${p.id}`, "trash-2", `Remove ${p.token} ${p.name}`, remove(p)))], { left: remove(p), right: back(p), word: "Is back" });
}
const list = (items, make, empty) => (items.length ? h("ol", { class: "rows" }, items.map(make)) : empty);

// ---------- drawing ----------

const order = (d) => d && [d.current?.id, ...[d.waiting, d.booked, d.missed].map((x) => x.map((p) => p.id).join())].join("|");

async function show(fresh) {
  if (holding) return void (later = fresh);
  const moved = data !== null && order(data) !== order(fresh);
  await draw(() => render(fresh), moved);
}

function render(fresh) {
  data = fresh;
  gotAt = performance.now();
  const focused = document.activeElement?.dataset?.key;
  const scroll = $("plan").scrollLeft;
  $("clock").textContent = clock(data.now);
  for (const el of document.querySelectorAll(".if-new")) el.replaceChildren(icon("clock-3"), h("span", {}, "Current walk-in wait ", h("b", {}, waitText(data.ifNew).replace("Up", "up"))));
  $("now").replaceChildren(...nowPanel().flat().filter(Boolean));
  tick();
  $("plan").replaceChildren(planBar());
  $("plan").scrollLeft = scroll;
  $("waiting-title").replaceChildren(...counted("Waiting", data.waiting.length));
  $("waiting").replaceChildren(list(data.waiting, waitingRow, nothing("user-round", "Nobody is waiting", "Give the first serial to start.")));
  $("booked-title").replaceChildren(...counted("Booked, not here yet", data.booked.length));
  $("booked").replaceChildren(list(data.booked, bookedRow, nothing("calendar-clock", "No more appointments today")));
  $("missed-section").hidden = !data.missed.length;
  $("missed-title").replaceChildren(...counted("Missed the call", data.missed.length));
  $("missed").replaceChildren(list(data.missed, missedRow, ""));
  const { minutes, learned, count } = data.visit;
  $("visit-hint").textContent = learned
    ? `Now using ${Math.round(minutes * 10) / 10} min, the average of the last ${count} visits`
    : `Used until 3 visits are measured, ${count} so far`;
  const { maxInRow, lateMinutes } = data.settings;
  const fact = (name, value) => h("span", { class: "fact" }, `${name} `, h("b", {}, value));
  $("rule-now").replaceChildren(fact("Order", `${plural(maxInRow, "appointment", "appointments")}, then 1 waiting person`), fact("Late limit", lateMinutes ? `${lateMinutes} min` : "none"));
  if (!$("settings").contains(document.activeElement))
    for (const [k, v] of Object.entries(data.settings)) $("settings").elements[k].value = v;
  if (focused) document.querySelector(`[data-key="${focused}"]`)?.focus({ preventScroll: true });
}

// ---------- add a customer ----------

const form = $("add");
const narrow = matchMedia("(max-width: 900px)");
function openAdd(type) {
  if (type) form.elements.type.value = type;
  form.dispatchEvent(new Event("change"));
  $("ticket").replaceChildren();
  if (narrow.matches) {
    document.body.classList.add("sheet");
    $("shade").hidden = false;
    for (const el of document.querySelectorAll(".top, .stage, .work, .arrivals, .foot")) el.inert = true;
  }
  form.elements.name.focus();
}
function closeAdd() {
  if (!document.body.classList.contains("sheet")) return;
  document.body.classList.remove("sheet");
  $("shade").hidden = true;
  for (const el of document.querySelectorAll("[inert]")) el.inert = false;
  $("open-add").focus();
}
$("open-add").addEventListener("click", () => openAdd());
$("shade").addEventListener("click", closeAdd);
sheet($("add-panel"), $("grip"), closeAdd);

function slots() {
  const first = Math.ceil((data ? now() : Date.now()) / (15 * MIN)) * 15 * MIN;
  $("slots").replaceChildren(...[0, 1, 2, 3].map((i) => {
    const t = clock(first + i * 15 * MIN);
    return h("button", { type: "button", onclick: () => { form.elements.time.value = t; } }, t);
  }));
}
form.addEventListener("change", (e) => {
  if (e.target.name === "type") $("ticket").replaceChildren(); // on to the next customer
  const appt = form.elements.type.value === "A";
  if (appt && $("appt").hidden) slots();
  $("appt").hidden = !appt;
});

function ticket(token) {
  const p = [...data.waiting, ...data.booked].find((x) => x.token === token);
  if (!p) return;
  $("ticket").replaceChildren(h("div", { class: "stub" },
    h("div", {}, h("p", { class: "stub-token" }, p.token), h("p", { class: "stub-name" }, p.name),
      h("p", { class: "more" }, p.wait ? waitText(p.wait) : `Booked ${clock(p.apptAt)}`)),
    h("a", { href: pageFor(p.token), target: "_blank", rel: "noopener", "aria-label": `Open the page of ${p.token}` }, qr(pageFor(p.token))),
    h("p", { class: "hint" }, "The customer scans this to follow the line on their own phone."),
    h("button", { type: "button", class: "stub-done", onclick: closeAdd }, "Done")));
}

form.addEventListener("submit", (e) => {
  e.preventDefault();
  const { type, name, time, here } = form.elements;
  const body = type.value === "A"
    ? { action: "addAppointment", name: name.value, time: time.value, here: here.checked }
    : { action: "addWalkIn", name: name.value };
  $("ticket").replaceChildren();
  send(body, () => {
    ticket(data.undo.label.split(" ")[1]);
    name.value = "";
    time.value = "";
    here.checked = false;
    if (!narrow.matches) {
      name.focus({ preventScroll: true });
      $("ticket").scrollIntoView({ block: "nearest" });
    }
    else document.activeElement?.blur();
  });
});

$("settings").addEventListener("submit", (e) => {
  e.preventDefault();
  send({ action: "settings", ...Object.fromEntries(new FormData(e.target)) }, () => e.target.querySelector("button").focus());
});
const rule = $("settings-panel");
document.addEventListener("pointerdown", (e) => { if (!narrow.matches && !rule.contains(e.target)) rule.open = false; });
$("undo-button").addEventListener("click", undo);
$("sample").addEventListener("click", () => send({ action: "sample" }));
$("clear").addEventListener("click", () => send({ action: "clear" }));

// Keyboard for a busy desk: N next, W walk-in, A appointment, U undo
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    if (rule.open) { rule.open = false; rule.querySelector("summary").focus(); }
    return closeAdd();
  }
  if (e.ctrlKey || e.metaKey || e.altKey || e.repeat || e.target.closest("input, select, textarea")) return;
  const run = { n: () => document.querySelector("[data-key=call]")?.click(), w: () => openAdd("W"), a: () => openAdd("A"), u: undo }[e.key.toLowerCase()];
  if (run) { e.preventDefault(); run(); }
});
let resized;
addEventListener("resize", () => { clearTimeout(resized); resized = setTimeout(() => { if (!narrow.matches) closeAdd(); if (data) $("plan").replaceChildren(planBar()); }, 150); });

const updates = poll("/api/staff", show);
