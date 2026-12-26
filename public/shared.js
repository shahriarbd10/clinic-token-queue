const dhaka = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Dhaka" });
export const clock = (ms) => dhaka.format(ms);
export const $ = (id) => document.getElementById(id);

/** Builds an element. Text always goes in as text, never as HTML. */
export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === "onclick") el.addEventListener("click", v);
    else el.setAttribute(k, v === true ? "" : v);
  }
  el.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
  return el;
}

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

/** Asks the server every five seconds while the page is open and visible. */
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
  setInterval(() => document.hidden || tick(), 5000);
  document.addEventListener("visibilitychange", () => document.hidden || tick());
  tick();
  return { skip: () => { turn++; } };
}
