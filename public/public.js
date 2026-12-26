import { $, clock, draw, h, icon, plural, poll, typeChip, waitText } from "./shared.js";
import { pageFor, qr } from "./qr.js";

let data = null;
let changing = false;
/** "w4", "W-04" and "4" with a chosen type all mean the same serial. */
const clean = (text, type = "") => {
  const m = /^\s*([wa]?)\s*-?\s*0*(\d{1,3})\s*$/i.exec(text ?? "");
  return m && (m[1] || type) ? `${(m[1] || type).toUpperCase()}-${m[2].padStart(2, "0")}` : (text ?? "").trim().toUpperCase();
};
let mine = clean(new URLSearchParams(location.search).get("t"));

function state() {
  if (data.current === mine) return { kind: "turn", title: "It is your turn", text: "Please go in now." };
  const w = data.waiting.find((p) => p.token === mine);
  if (w) {
    const booked = w.bookedAhead ? ` ${plural(w.bookedAhead, "booked visit", "booked visits")} may also come before you.` : "";
    if (!w.ahead) return { kind: "soon", title: "You are next", text: `Please stay near the door. ${waitText(w.wait)}.${booked}` };
    const from = clock(data.now + w.wait.from * 60_000), to = clock(data.now + w.wait.to * 60_000);
    return { kind: "wait", title: waitText(w.wait), text: `Around ${from} to ${to}. ${plural(w.ahead, "person", "people")} before you.${booked}`, path: w.aheadTokens };
  }
  const b = data.booked.find((p) => p.token === mine);
  if (b) return { kind: "wait", title: `Booked for ${clock(b.apptAt)}`, text: `Tell the desk when you arrive. You keep your place up to ${data.lateMinutes} minutes late.` };
  if (data.missed.some((p) => p.token === mine)) return { kind: "alert", title: "We called you", text: "Please go to the desk now. You can still go next, one time only." };
  const d = data.done.findLast((p) => p.token === mine);
  if (d) return d.result === "seen" ? { kind: "done", title: "Your visit is finished", text: "Thank you." } : { kind: "done", title: "This serial is closed", text: "Please ask the desk if you still need to be seen." };
  return { kind: "alert", unknown: true, title: "Serial not found", text: "Check the number on your token, for example W-04, or ask the desk." };
}

/** The people before you, as steps to the door. */
function path(tokens) {
  const shown = tokens.slice(0, 5);
  return h("ol", { class: "path", "aria-hidden": "true" },
    data.current && h("li", { class: "in" }, data.current),
    shown.map((t) => h("li", {}, t)),
    tokens.length > shown.length && h("li", { class: "many" }, `+${tokens.length - shown.length}`),
    h("li", { class: "you" }, "You"));
}

function pass() {
  const s = state();
  const share = async () => {
    const url = pageFor(mine);
    try {
      if (navigator.share) await navigator.share({ title: `Serial ${mine}`, url });
      else { await navigator.clipboard.writeText(url); $("share-word").textContent = "Link copied"; }
    } catch { /* closed by the person */ }
  };
  return h("article", { class: `answer pass is-${s.kind}` },
    h("div", { class: "pass-top" }, h("p", { class: "label" }, "Your serial"), h("p", { class: "pass-token" }, mine)),
    h("div", { class: "pass-body" }, h("p", { class: "answer-title" }, s.title), h("p", { class: "answer-text" }, s.text), s.path && path(s.path)),
    h("div", { class: "pass-act" },
      !s.unknown && s.kind !== "done" && h("button", { type: "button", onclick: share }, icon("share-2"), h("span", { id: "share-word" }, "Share")),
      h("button", { type: "button", onclick: () => { changing = true; $("find").hidden = false; $("token").value = ""; $("token").focus(); } }, "Another serial")));
}

function lineRow(p) {
  return h("li", { class: p.token === mine ? "row row-mine" : "row", moves: `r-${p.token}` },
    h("span", { class: "token", moves: `t-${p.token}` }, p.token), typeChip(p.type), h("span", { class: "wait" }, waitText(p.wait)));
}

/** The wall screen cannot be scrolled by the people who read it, so it says how many are below. */
function more() {
  const end = $("line").getBoundingClientRect().bottom + 4;
  const n = [...document.querySelectorAll("#line .row")].filter((r) => r.getBoundingClientRect().bottom > end).length;
  $("line-more").textContent = n ? `${n} more below` : "";
}
$("line").addEventListener("scroll", more, { passive: true });
addEventListener("resize", more);

let last = "";
function render(fresh) {
  const seen = data !== null, wasTurn = data?.current === mine;
  data = fresh;
  $("clock").textContent = clock(data.now);
  if ($("current").textContent !== (data.current ?? "Free")) {
    $("current").textContent = data.current ?? "Free";
    $("current").style.viewTransitionName = data.current ? `t-${data.current}` : "";
  }
  const next = data.waiting[0];
  $("hall-next").replaceChildren(...(next ? ["Next ", h("b", {}, next.token)] : ["Nobody is waiting"]));
  if (mine) {
    const key = JSON.stringify([mine, state(), data.current]);
    if (key !== last) { $("mine").replaceChildren(pass()); last = key; }
  }
  $("find").hidden = Boolean(mine) && !changing;
  $("line-title").textContent = data.waiting.length ? `Waiting: ${data.waiting.length}` : "Waiting";
  $("line").replaceChildren(data.waiting.length ? h("ol", { class: "rows" }, data.waiting.map(lineRow)) : h("p", { class: "empty" }, "Nobody is waiting."));
  more();
  $("rule").textContent = `Appointments go first when their time comes. After ${plural(data.maxInRow, "appointment", "appointments")} in a row, one waiting person is called. An appointment more than ${plural(data.lateMinutes, "minute", "minutes")} late joins the normal line. Times are estimates, because some visits take longer.`;
  const turn = Boolean(mine) && data.current === mine;
  document.title = turn ? `Your turn: ${mine}` : "Serial: clinic queue";
  document.body.classList.toggle("turn", turn);
  if (turn && seen && !wasTurn && navigator.userActivation?.hasBeenActive) navigator.vibrate?.([220, 120, 220]);
}

const order = (d) => d && [d.current, ...d.waiting.map((p) => p.token)].join();
const show = (fresh) => draw(() => render(fresh), data !== null && order(data) !== order(fresh));

$("find").addEventListener("submit", (e) => {
  e.preventDefault();
  mine = clean($("token").value, $("find").elements.type.value);
  if (!mine) return $("token").focus();
  changing = false;
  history.replaceState(null, "", `?t=${encodeURIComponent(mine)}`);
  if (data) draw(() => render(data), true);
});
$("scan").append(qr(pageFor()), h("p", {}, "Follow the line on your phone"));
if (document.fullscreenEnabled) {
  $("full").hidden = false;
  $("full").addEventListener("click", () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()));
}
if (mine) $("find").hidden = true;

poll("/api/public", show);
