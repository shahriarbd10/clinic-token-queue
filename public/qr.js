import { qrcode } from "./vendor/qrcode.js";
import { svg } from "./shared.js";

/** A QR code as one SVG path, so it stays sharp at any size. */
export function qr(text) {
  const q = qrcode(0, "M");
  q.addData(text);
  q.make();
  const n = q.getModuleCount();
  let d = "";
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (q.isDark(y, x)) d += `M${x} ${y}h1v1h-1z`;
  return svg("svg", { class: "qr", viewBox: `-2 -2 ${n + 4} ${n + 4}`, role: "img", "aria-label": "QR code for this page" }, svg("path", { d, fill: "currentColor", "shape-rendering": "crispEdges" }));
}
export const pageFor = (token) => `${location.origin}/queue${token ? `?t=${token}` : ""}`;
