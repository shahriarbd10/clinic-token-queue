const dhaka = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Dhaka" });
export const clock = (ms) => dhaka.format(ms);
export const $ = (id) => document.getElementById(id);
export const MIN = 60_000;

/** Builds an element. Text always goes in as text, never as HTML. */
export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === "onclick") el.addEventListener("click", v);
    else if (k === "moves") el.style.viewTransitionName = v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  el.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
  return el;
}

const SVG = "http://www.w3.org/2000/svg";
export function svg(tag, props = {}, ...children) {
  const el = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(props)) el.setAttribute(k, v);
  el.append(...children);
  return el;
}
export const icon = (name) => svg("svg", { class: "icon", "aria-hidden": "true" }, svg("use", { href: `icons.svg#${name}` }));

/** A heading with its number, and what an empty list shows. */
export const counted = (title, n) => [title, n > 0 && h("span", { class: "count" }, n)].filter(Boolean);
export const nothing = (name, title, text) => h("div", { class: "empty" }, h("span", { class: "empty-icon" }, icon(name)), h("p", {}, h("b", {}, title)), text && h("p", {}, text));
export const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
export const waitText = ({ from, to }) => (from === 0 ? `Up to ${to} min` : `${from} to ${to} min`);
export const typeChip = (type) => h("span", { class: `chip ${type === "A" ? "chip-a" : "chip-w"}` }, type === "A" ? "Appointment" : "Walk-in");

export async function call(path, body) {
  const res = await fetch(path, body && { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error ?? "Something went wrong. Please try again."), { status: res.status });
  return data;
}

export function alertText(text) {
  $("alert").textContent = text ?? "";
  $("alert").hidden = !text;
}

/** A moving part is drawn above everything, so what is scrolled out of its panel must not move: it would cross the page. */
function inView() {
  for (const box of document.querySelectorAll(".scroll, .track")) {
    const b = box.getBoundingClientRect();
    for (const el of box.querySelectorAll("[style*=view-transition-name]")) {
      const r = el.getBoundingClientRect();
      if (r.top < b.top - 1 || r.bottom > b.bottom + 1 || r.left < b.left - 1 || r.right > b.right + 1) el.style.viewTransitionName = "none";
    }
  }
}
const still = matchMedia("(prefers-reduced-motion: reduce)");
/** Draws the page. When people have moved, their tokens travel to the new place (where the browser can do it). */
export async function draw(render, moved) {
  if (!moved || !document.startViewTransition || still.matches || document.hidden) return render();
  inView();
  const t = (moving = document.startViewTransition(() => { render(); inView(); }));
  t.finished.catch(() => {}).finally(() => { if (moving === t) moving = null; });
  t.ready.catch(() => {});
  await t.updateCallbackDone;
}
// A moving row cannot be pressed. So a press ends the movement at once and goes to what is under the finger.
let moving = null;
const CONTROL = "button, a, summary, input, label";
let pressed = false;
document.addEventListener("pointerdown", (e) => {
  pressed = Boolean(moving) && !e.target.closest(CONTROL);
  if (pressed) moving.skipTransition();
}, true);
document.addEventListener("click", (e) => {
  if (!pressed) return;
  pressed = false;
  if (!e.target.closest(CONTROL)) document.elementFromPoint(e.clientX, e.clientY)?.closest(CONTROL)?.click();
}, true);

/** Asks the server every four seconds while the page is open and visible. */
export function poll(path, show) {
  let failed = false;
  let turn = 0;
  async function tick() {
    const mine = ++turn;
    try {
      const data = await call(path);
      if (mine !== turn) return; // a newer answer is already on the screen
      if (failed) alertText("");
      failed = false;
      show(data);
    } catch {
      if (mine !== turn) return;
      failed = true;
      alertText("No connection to the queue. Trying again. What you see may be old.");
    }
  }
  setInterval(() => document.hidden || tick(), 4000);
  document.addEventListener("visibilitychange", () => document.hidden || tick());
  tick();
  return { skip: () => { turn++; } };
}
