import { $, alertText, call, clock, h, plural, poll, typeChip, waitText } from "./shared.js";

let data = null;
let busy = false;

const WHY = {
  back: () => "Missed the call earlier and came back.",
  due: () => "This appointment is due.",
  turn: () => `${plural(data.settings.maxInRow, "appointment was", "appointments were")} called in a row, so one person from the line goes now.`,
  line: () => "First in the line. No appointment is due.",
  early: () => "Nobody else is waiting, so this early appointment can go now.",
};

async function send(body, after) {
  if (busy) return;
  busy = true;
  document.body.classList.add("busy");
  updates.skip();
  try {
    show(await call("/api/staff", body));
    alertText("");
    after?.();
    return true;
  } catch (e) {
    alertText(e.message);
    if (e.status === 409) call("/api/staff").then(show, () => {});
  } finally {
    busy = false;
    document.body.classList.remove("busy");
  }
}

const button = (key, label, onclick, props = {}) => h("button", { type: "button", "data-key": key, onclick, ...props }, label);
const minutesAgo = (ms) => {
  const m = Math.max(0, Math.floor((data.now - ms) / 60000));
  return m < 1 ? "just now" : `${m} min ago`;
};

function nowPanel() {
  const { current: c, next: n } = data;
  const expect = c?.id ?? null;
  const act = (action) => () => send({ action, expect });
  const doNext = n
    ? button("call", c ? `Finish and call ${n.token}` : `Call ${n.token}`, act("call"), { class: "primary" })
    : c && button("call", "Finish visit", act("finish"), { class: "primary" });
  return [
    c
      ? h("div", { class: "who" },
          h("p", { class: "big-token" }, c.token),
          h("div", {},
            h("p", { class: "who-name" }, c.name),
            h("p", { class: "who-more" }, `${c.type === "A" ? `Appointment ${clock(c.apptAt)}` : "Walk-in"}, called ${minutesAgo(c.calledAt)}`)))
      : h("p", { class: "nobody" }, "Nobody is with the doctor."),
    h("div", { class: "next" },
      n
        ? [h("p", { class: "next-who" }, "Next: ", h("strong", {}, `${n.token} ${n.name}`)), h("p", { class: "next-why" }, WHY[n.why]())]
        : h("p", { class: "next-who" }, "Nobody is waiting to be called.")),
    h("div", { class: "buttons" },
      doNext,
      c && button("nothere", n ? "Not here, call next" : "Not here", act("notHere")),
      c && n && button("finish", "Finish only", act("finish"))),
    c?.missedOnce && h("p", { class: "next-why" }, `This is the second call for ${c.token}. If the customer is not here, the token is closed.`),
  ];
}

const removeButton = (p) => button(`remove-${p.id}`, "Remove", () => send({ action: "remove", id: p.id }), { class: "quiet", "aria-label": `Remove ${p.token} ${p.name}` });

function waitingRow(p, i) {
  const booked = p.type === "A" ? `Booked ${clock(p.apptAt)}, came ${clock(p.arrivedAt)}` : `Came ${clock(p.arrivedAt)}`;
  const note = p.back ? "Came back after a missed call" : p.late ? "Late, so in the normal line" : null;
  const before = [
    p.ahead ? `${plural(p.ahead, "person", "people")} before` : "Next",
    p.bookedAhead ? `${plural(p.bookedAhead, "booking", "bookings")} may come first` : null,
  ].filter(Boolean).join(", ");
  return h("li", { class: "row" },
    h("span", { class: "token" }, p.token),
    h("div", { class: "row-main" },
      h("p", { class: "name" }, p.name, " ", typeChip(p.type)),
      h("p", { class: "more" }, booked, note && h("span", { class: "note" }, `. ${note}`))),
    h("div", { class: "row-wait" }, h("p", { class: "wait" }, waitText(p.wait)), h("p", { class: "more" }, before)),
    h("div", { class: "row-act" }, removeButton(p)));
}

function bookedRow(p) {
  const late = Math.floor((data.now - p.apptAt) / 60000);
  return h("li", { class: "row" },
    h("span", { class: "token" }, p.token),
    h("div", { class: "row-main" },
      h("p", { class: "name" }, p.name),
      h("p", { class: "more" }, `Booked ${clock(p.apptAt)}`, p.overdue && h("span", { class: "note" }, late < 1 ? ". Due now" : `. ${late} min late`))),
    h("div", { class: "row-act" },
      button(`arrive-${p.id}`, "Has arrived", () => send({ action: "arrive", id: p.id }), { "aria-label": `${p.token} ${p.name} has arrived` }),
      removeButton(p)));
}

function missedRow(p) {
  return h("li", { class: "row" },
    h("span", { class: "token" }, p.token),
    h("div", { class: "row-main" }, h("p", { class: "name" }, p.name, " ", typeChip(p.type)), h("p", { class: "more" }, "Goes next if back, one time only")),
    h("div", { class: "row-act" },
      button(`back-${p.id}`, "Is back", () => send({ action: "back", id: p.id }), { "aria-label": `${p.token} ${p.name} is back` }),
      removeButton(p)));
}

const list = (items, row, empty) => (items.length ? h("ol", { class: "rows" }, items.map(row)) : h("p", { class: "empty" }, empty));

function show(fresh) {
  data = fresh;
  const focused = document.activeElement?.dataset?.key;
  $("clock").textContent = clock(data.now);
  $("now").replaceChildren(...nowPanel().flat().filter(Boolean));
  $("waiting-title").textContent = `Waiting: ${data.waiting.length}`;
  $("waiting").replaceChildren(list(data.waiting, waitingRow, "Nobody is waiting. Add a customer to start."));
  $("booked").replaceChildren(list(data.booked, bookedRow, "No more appointments today."));
  $("missed-section").hidden = !data.missed.length;
  $("missed").replaceChildren(list(data.missed, missedRow, ""));
  $("undo").hidden = !data.undo;
  if (data.undo && $("undo-label").textContent !== data.undo.label) $("undo-label").textContent = data.undo.label;
  const { minutes, learned, count } = data.visit;
  $("visit-hint").textContent = learned
    ? `Now using ${Math.round(minutes * 10) / 10} min, the average of the last ${count} visits.`
    : `Used until 3 visits are measured. So far: ${count}.`;
  if (!$("settings").contains(document.activeElement))
    for (const [k, v] of Object.entries(data.settings)) $("settings").elements[k].value = v;
  if (focused) document.querySelector(`[data-key="${focused}"]`)?.focus();
}

const form = $("add");
form.addEventListener("change", () => { $("appt").hidden = form.elements.type.value !== "A"; });
form.addEventListener("submit", async (e) => {
  e.preventDefault();
  const { type, name, time, here } = form.elements;
  const body = type.value === "A"
    ? { action: "addAppointment", name: name.value, time: time.value, here: here.checked }
    : { action: "addWalkIn", name: name.value };
  $("add-note").textContent = "";
  await send(body, () => {
    $("add-note").textContent = `${data.undo.label}. Give this number to ${name.value.trim()}.`;
    name.value = "";
    time.value = "";
    here.checked = false;
    name.focus();
  });
});

$("settings").addEventListener("submit", (e) => {
  e.preventDefault();
  send({ action: "settings", ...Object.fromEntries(new FormData(e.target)) }, () => e.target.querySelector("button").focus());
});
$("undo-button").addEventListener("click", () => send({ action: "undo", undoAt: data.undo.at }, () => { $("add-note").textContent = ""; }));
$("sample").addEventListener("click", () => send({ action: "sample" }));
$("clear").addEventListener("click", () => send({ action: "clear" }));

const updates = poll("/api/staff", show);
