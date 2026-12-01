// Canvas, screen fitting and fullscreen. The game world is always 600 units tall
// and as wide as the screen's shape allows; VW/VH are live-updated exports.

export const video = document.getElementById("webcam");
export const canvas = document.getElementById("game");
export const ctx = canvas.getContext("2d");

// Safari < 16 has no canvas roundRect
if (!CanvasRenderingContext2D.prototype.roundRect) {
  CanvasRenderingContext2D.prototype.roundRect = function (x, y, w, h, r) {
    r = Math.min(typeof r === "number" ? r : (r && r[0]) || 0, w / 2, h / 2);
    this.moveTo(x + r, y);
    this.arcTo(x + w, y, x + w, y + h, r);
    this.arcTo(x + w, y + h, x, y + h, r);
    this.arcTo(x, y + h, x, y, r);
    this.arcTo(x, y, x + w, y, r);
    this.closePath();
    return this;
  };
}

// Fill the window: the game world is always 600 units tall and as wide as the screen's
// shape allows (400–1100 units), rendered sharply at the device's pixel density.
export let VW = 400, VH = 600;
export const resizeHooks = [];
function fitCanvas() {
  const iw = window.innerWidth, ih = window.innerHeight;
  VH = 600;
  VW = Math.round(Math.min(1100, Math.max(400, VH * iw / ih)));
  const scale = Math.min(iw / VW, ih / VH);
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.style.width = Math.round(VW * scale) + "px";
  canvas.style.height = Math.round(VH * scale) + "px";
  canvas.width = Math.round(VW * scale * dpr);
  canvas.height = Math.round(VH * scale * dpr);
  ctx.setTransform(scale * dpr, 0, 0, scale * dpr, 0, 0);
  resizeHooks.forEach(fn => fn());
}
fitCanvas();
window.addEventListener("resize", fitCanvas);
window.addEventListener("orientationchange", () => setTimeout(fitCanvas, 200));

export function toggleFullscreen() {
  const d = document, el = d.documentElement;
  if (d.fullscreenElement || d.webkitFullscreenElement) {
    (d.exitFullscreen || d.webkitExitFullscreen).call(d);
  } else {
    const req = el.requestFullscreen || el.webkitRequestFullscreen;
    if (req) { const r = req.call(el); if (r && r.catch) r.catch(() => {}); }
  }
}
export const canFullscreen = !!(document.documentElement.requestFullscreen || document.documentElement.webkitRequestFullscreen);
