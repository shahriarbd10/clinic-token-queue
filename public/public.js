import { $, clock, h, plural, poll, typeChip, waitText } from "./shared.js";

let data = null;
const clean = (t) => {
  const m = /^\s*([wa])\s*-?\s*0*(\d{1,3})\s*$/i.exec(t ?? "");
  return m ? `${m[1].toUpperCase()}-${m[2].padStart(2, "0")}` : (t ?? "").trim().toUpperCase();
};
let mine = clean(new URLSearchParams(location.search).get("t"));

function myCard() {
  if (!mine) return h("p", { class: "hint" }, "Type the number on your token to see your place and your waiting time.");
  const say = (title, text) => h("div", { class: "answer" }, h("p", { class: "answer-token" }, mine), h("p", { class: "answer-title" }, title), text && h("p", {}, text));
  if (data.current === mine) return say("It is your turn", "Please go in now.");
  const w = data.waiting.find((p) => p.token === mine);
  if (w) {
    const ahead = w.ahead ? `${plural(w.ahead, "person", "people")} before you.` : "You are next.";
    const booked = w.bookedAhead ? ` ${plural(w.bookedAhead, "booked visit", "booked visits")} may also come before you.` : "";
    return say(`Wait: ${waitText(w.wait).replace("Up", "up")}`, ahead + booked);
  }
  const b = data.booked.find((p) => p.token === mine);
  if (b) return say(`Booked for ${clock(b.apptAt)}`, `Please tell the desk when you arrive. You keep your place up to ${data.lateMinutes} minutes late.`);
  if (data.missed.some((p) => p.token === mine)) return say("We called you", "Please go to the desk now. You can still go next, one time only.");
  const d = data.done.findLast((p) => p.token === mine);
  if (d) return d.result === "seen" ? say("Your visit is finished", "Thank you.") : say("This token is closed", "Please ask the desk if you still need to be seen.");
  return say("Token not found", "Check the number on your token, for example W-04, or ask the desk.");
}

function lineRow(p) {
  return h("li", { class: p.token === mine ? "row row-mine" : "row" },
    h("span", { class: "token" }, p.token),
    typeChip(p.type),
    h("span", { class: "wait" }, waitText(p.wait)));
}

function show(fresh) {
  const changed = data?.current !== fresh.current;
  data = fresh;
  $("clock").textContent = clock(data.now);
  if (changed) $("current").textContent = data.current ?? "Nobody yet";
  const card = myCard();
  if ($("mine").textContent !== card.textContent) $("mine").replaceChildren(card);
  $("line-title").textContent = data.waiting.length ? `Waiting: ${data.waiting.length}, in the expected order` : "Waiting";
  $("line").replaceChildren(data.waiting.length ? h("ol", { class: "rows" }, data.waiting.map(lineRow)) : h("p", { class: "empty" }, "Nobody is waiting."));
  $("rule").textContent = `Appointments go first when their time comes. After ${plural(data.maxInRow, "appointment", "appointments")} in a row, one waiting person is called. An appointment more than ${plural(data.lateMinutes, "minute", "minutes")} late joins the normal line. So your place can move.`;
  document.title = mine && data.current === mine ? `Your turn: ${mine}` : "Clinic queue";
}

$("token").value = mine;
$("find").addEventListener("submit", (e) => {
  e.preventDefault();
  mine = clean($("token").value);
  $("token").value = mine;
  history.replaceState(null, "", mine ? `?t=${encodeURIComponent(mine)}` : location.pathname);
  if (data) show(data);
});

poll("/api/public", show);
