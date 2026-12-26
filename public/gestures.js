// Touch gestures. Every gesture also has a visible button, so nothing is hidden from anyone.

/** Swipe a row. `left` and `right` are the actions; a short swipe springs back. */
export function swipe(row, inner, { left, right }, hold) {
  let x0, y0, dx = 0, active = false, on = false;
  const FAR = 96;
  inner.addEventListener("pointerdown", (e) => {
    if (e.pointerType === "mouse" || e.target.closest("button")) return;
    [x0, y0, dx, active, on] = [e.clientX, e.clientY, 0, true, false];
    hold(true); // from the first touch, so a refresh cannot replace the row under the finger
  });
  inner.addEventListener("pointermove", (e) => {
    if (!active) return;
    dx = e.clientX - x0;
    if (!on) {
      if (Math.abs(dx) < 10) return;
      if (Math.abs(e.clientY - y0) > Math.abs(dx)) { // this is a scroll
        active = false;
        return hold(false);
      }
      on = true;
      inner.setPointerCapture(e.pointerId);
      row.classList.add("swiping");
    }
    const allowed = dx < 0 ? left : right;
    inner.style.transform = `translateX(${allowed ? dx : dx / 6}px)`;
    row.dataset.side = dx < 0 ? "left" : "right";
    row.classList.toggle("ready", Boolean(allowed) && Math.abs(dx) > FAR);
  });
  const end = (e) => {
    if (!active) return;
    active = false;
    if (!on) return hold(false);
    const action = e.type === "pointerup" && Math.abs(dx) > FAR ? (dx < 0 ? left : right) : null;
    row.classList.remove("swiping");
    inner.style.transform = action ? `translateX(${dx < 0 ? -110 : 110}%)` : "";
    hold(false);
    if (action) setTimeout(action, 160);
  };
  inner.addEventListener("pointerup", end);
  inner.addEventListener("pointercancel", end);
}

/** Drag a bottom sheet down by its handle to close it. */
export function sheet(panel, grip, close) {
  let y0 = null, dy = 0;
  grip.addEventListener("pointerdown", (e) => {
    y0 = e.clientY;
    grip.setPointerCapture(e.pointerId);
    panel.classList.add("dragging");
  });
  grip.addEventListener("pointermove", (e) => {
    if (y0 === null) return;
    dy = Math.max(0, e.clientY - y0);
    panel.style.transform = `translateY(${dy}px)`;
  });
  const end = () => {
    if (y0 === null) return;
    y0 = null;
    panel.classList.remove("dragging");
    panel.style.transform = "";
    if (dy > 90) close();
    dy = 0;
  };
  grip.addEventListener("pointerup", end);
  grip.addEventListener("pointercancel", end);
}
