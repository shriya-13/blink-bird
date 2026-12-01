// Blink Bird icon set: small vector icons drawn on the canvas, in the game's palette
// and outline style (instead of system emoji, which look different on every device).
//
//   drawIcon(ctx, "heart", x, y, size)
//   drawRichText(ctx, "Pillar 7 · :hearts: Found a lover", x, y, { font, color })
//
// In text, write an icon as :name: and it is drawn inline at the text's size.

const OUT = "#111";
const PAL = {
  yellow: "#f7d51d", gold: "#ffd166", pink: "#ff5c8a", rose: "#ff8fab", teal: "#00f5d4",
  blue: "#4cc9f0", navy: "#1a2238", cream: "#fff4dc", skin: "#ffcf9e", red: "#d90429",
  green: "#06d6a0", white: "#ffffff", grey: "#9aa4b2", dark: "#2b0a1e", orange: "#f25c19"
};

// All icons are drawn in a 20x20 box centred on (0,0).
function heartPath(c, s = 1, dx = 0, dy = 0) {
  c.beginPath();
  c.moveTo(dx, dy + 7 * s);
  c.bezierCurveTo(dx - 10 * s, dy, dx - 8 * s, dy - 9 * s, dx, dy - 4 * s);
  c.bezierCurveTo(dx + 8 * s, dy - 9 * s, dx + 10 * s, dy, dx, dy + 7 * s);
  c.closePath();
}
const fillStroke = (c, fill, lw = 1.6) => { c.fillStyle = fill; c.fill(); c.lineWidth = lw; c.strokeStyle = OUT; c.stroke(); };
function miniBird(c, body, wing, { horns = false } = {}) {
  if (horns) { c.fillStyle = PAL.red; c.beginPath(); c.moveTo(-5, -5); c.lineTo(-7, -11); c.lineTo(-1, -6.5); c.moveTo(1, -7); c.lineTo(4, -12); c.lineTo(5.5, -5); c.fill(); }
  c.beginPath(); c.arc(0, 0, 8, 0, Math.PI * 2); fillStroke(c, body);
  c.beginPath(); c.ellipse(-3, 1.5, 4, 2.6, 0.3, 0, Math.PI * 2); fillStroke(c, wing, 1.2);
  c.beginPath(); c.arc(3.2, -2.6, 2.6, 0, Math.PI * 2); fillStroke(c, PAL.white, 1.2);
  c.fillStyle = OUT; c.beginPath(); c.arc(3.9, -2.4, 1.1, 0, Math.PI * 2); c.fill();
  c.beginPath(); c.moveTo(6.5, 0); c.lineTo(11, 1.5); c.lineTo(6.5, 3.5); c.closePath(); fillStroke(c, PAL.orange, 1.1);
}
function hand(c) { c.lineJoin = "round"; c.lineCap = "round"; }
// a hand sign seen from the front: which of index/middle/ring/pinky are up, with optional V spread
function handSign(c, upMask, spread = 0) {
  hand(c);
  c.fillStyle = PAL.skin; c.strokeStyle = OUT; c.lineWidth = 1.4;
  const xs = [-4.8, -1.6, 1.6, 4.8];
  xs.forEach((x, i) => {
    c.save();
    if (upMask[i]) {
      c.translate(x, -1); c.rotate(spread * (i === 0 ? -1 : i === 1 ? 1 : 0));
      c.beginPath(); c.roundRect(-1.5, -9.5, 3, 10, 1.5); c.fill(); c.stroke();
    } else {
      c.beginPath(); c.roundRect(x - 1.55, -3.2, 3.1, 4.4, 1.55); c.fill(); c.stroke();   // folded knuckle
    }
    c.restore();
  });
  c.beginPath(); c.roundRect(-6.6, -1.5, 13.2, 10.5, 3.5); c.fill(); c.stroke();          // palm
  c.save(); c.translate(-5.2, 4); c.rotate(0.9);                                          // thumb tucked across
  c.beginPath(); c.roundRect(-1.6, -5.5, 3.2, 7, 1.6); c.fill(); c.stroke(); c.restore();
}

export const ICONS = {
  heart: c => { heartPath(c); fillStroke(c, PAL.pink); c.fillStyle = "rgba(255,255,255,0.55)"; c.beginPath(); c.ellipse(-4, -3, 1.6, 1.1, -0.6, 0, Math.PI * 2); c.fill(); },
  hearts: c => { heartPath(c, 0.7, 3.5, -2.5); fillStroke(c, PAL.rose, 1.3); heartPath(c, 0.85, -2.5, 2); fillStroke(c, PAL.pink, 1.4); },
  heartDark: c => { heartPath(c); c.fillStyle = PAL.dark; c.fill(); c.lineWidth = 1.8; c.strokeStyle = PAL.pink; c.stroke(); },
  heartBroken: c => {
    c.save(); c.translate(-1, 0); c.rotate(-0.12); heartPath(c); c.save(); c.clip(); c.fillStyle = PAL.pink; c.fillRect(-11, -10, 11, 20); c.restore(); c.restore();
    c.save(); c.translate(1.2, 0.5); c.rotate(0.12); heartPath(c); c.save(); c.clip(); c.fillStyle = PAL.pink; c.fillRect(0, -10, 11, 20); c.restore(); c.restore();
    c.strokeStyle = PAL.white; c.lineWidth = 1.8; c.beginPath(); c.moveTo(0, -4); c.lineTo(-1.5, -0.5); c.lineTo(1.2, 1.5); c.lineTo(-0.5, 5.5); c.stroke();
    c.strokeStyle = OUT; c.lineWidth = 1.3; heartPath(c); c.stroke();
  },
  heartHands: c => { heartPath(c, 0.95, 0, 1); fillStroke(c, PAL.pink); c.strokeStyle = PAL.skin; c.lineWidth = 3; hand(c); c.beginPath(); c.moveTo(-8.5, 4); c.quadraticCurveTo(-10, -4, -4, -7); c.moveTo(8.5, 4); c.quadraticCurveTo(10, -4, 4, -7); c.stroke(); },
  ring: c => { c.beginPath(); c.arc(0, 3, 6, 0, Math.PI * 2); c.lineWidth = 4.4; c.strokeStyle = OUT; c.stroke(); c.lineWidth = 2.6; c.strokeStyle = PAL.gold; c.stroke(); c.beginPath(); c.moveTo(0, -9); c.lineTo(4, -5); c.lineTo(0, -2); c.lineTo(-4, -5); c.closePath(); fillStroke(c, "#bde0fe", 1.2); },
  egg: c => { c.beginPath(); c.ellipse(0, 1, 6.5, 8.5, 0, 0, Math.PI * 2); fillStroke(c, PAL.cream); c.fillStyle = "rgba(255,255,255,0.8)"; c.beginPath(); c.ellipse(-2.5, -2.5, 1.5, 2.4, -0.3, 0, Math.PI * 2); c.fill(); },
  hatch: c => { c.save(); c.translate(0, -1); miniBird(c, PAL.yellow, "#f4c430"); c.restore(); c.beginPath(); c.moveTo(-8, 3); c.lineTo(-5, 0); c.lineTo(-2, 3); c.lineTo(1, 0); c.lineTo(4, 3); c.lineTo(7, 0); c.lineTo(8, 3); c.lineTo(7, 8); c.quadraticCurveTo(0, 12, -7, 8); c.closePath(); fillStroke(c, PAL.cream, 1.3); },
  chick: c => miniBird(c, PAL.yellow, "#f4c430"),
  friedEgg: c => { c.beginPath(); c.moveTo(-9, 1); c.bezierCurveTo(-10, -7, -2, -9, 3, -7); c.bezierCurveTo(10, -6, 10, 3, 6, 6); c.bezierCurveTo(2, 10, -7, 9, -9, 1); fillStroke(c, PAL.white, 1.3); c.beginPath(); c.arc(0, 0, 3.8, 0, Math.PI * 2); fillStroke(c, "#ffb703", 1.2); },
  wing: c => { c.beginPath(); c.moveTo(-8, 6); c.quadraticCurveTo(-9, -6, 2, -8); c.quadraticCurveTo(9, -8, 9, -4); c.quadraticCurveTo(4, -3, 7, 0); c.quadraticCurveTo(2, 0, 5, 3); c.quadraticCurveTo(0, 4, 1, 7); c.closePath(); fillStroke(c, PAL.white); c.strokeStyle = "#b8c4d6"; c.lineWidth = 1; c.beginPath(); c.moveTo(-5, 4); c.quadraticCurveTo(-4, -3, 3, -5); c.stroke(); },
  feather: c => { c.save(); c.rotate(-0.6); c.beginPath(); c.moveTo(0, -10); c.quadraticCurveTo(6, -3, 2, 7); c.lineTo(-2, 7); c.quadraticCurveTo(-6, -3, 0, -10); fillStroke(c, PAL.white); c.strokeStyle = "#9aa4b2"; c.lineWidth = 1.2; c.beginPath(); c.moveTo(0, -8); c.lineTo(0, 10); c.stroke(); c.restore(); },
  shades: c => { c.fillStyle = OUT; c.beginPath(); c.roundRect(-9.5, -4, 8.5, 6.5, [1, 1, 4, 4]); c.roundRect(1, -4, 8.5, 6.5, [1, 1, 4, 4]); c.fill(); c.lineWidth = 1.8; c.strokeStyle = OUT; c.beginPath(); c.moveTo(-1, -2.5); c.lineTo(1, -2.5); c.stroke(); c.strokeStyle = "rgba(255,255,255,0.7)"; c.lineWidth = 1.1; c.beginPath(); c.moveTo(-7.5, -2.5); c.lineTo(-5, 0.5); c.moveTo(3, -2.5); c.lineTo(5.5, 0.5); c.stroke(); },
  glasses: c => { c.lineWidth = 1.8; c.strokeStyle = "#3a3a4a"; c.fillStyle = "rgba(190,230,255,0.5)"; c.beginPath(); c.arc(-4.8, 0, 4, 0, Math.PI * 2); c.fill(); c.stroke(); c.beginPath(); c.arc(4.8, 0, 4, 0, Math.PI * 2); c.fill(); c.stroke(); c.beginPath(); c.moveTo(-0.8, -0.5); c.quadraticCurveTo(0, -1.8, 0.8, -0.5); c.stroke(); },
  thumb: c => {                                         // fist with the thumb up, sleeve cuff on the left
    hand(c);
    c.beginPath(); c.roundRect(-9.5, -1, 4, 10.5, 1.2); fillStroke(c, PAL.blue, 1.4);            // cuff
    c.beginPath(); c.roundRect(-6.5, -2.5, 8, 12, 3); fillStroke(c, PAL.skin, 1.5);              // back of the hand
    for (let k = 0; k < 4; k++) { c.beginPath(); c.roundRect(-0.5, -2.5 + k * 3, 8.5, 3.1, 1.55); fillStroke(c, PAL.skin, 1.3); }  // curled fingers
    c.save(); c.translate(-2.2, -4); c.rotate(0.18);
    c.beginPath(); c.roundRect(-2.4, -6.5, 4.8, 9, 2.4); fillStroke(c, PAL.skin, 1.5);           // thumb
    c.strokeStyle = "rgba(0,0,0,0.3)"; c.lineWidth = 0.9; c.beginPath(); c.moveTo(-1, -4.6); c.lineTo(1.2, -4.6); c.stroke();  // nail line
    c.restore();
  },
  palm: c => { hand(c); c.fillStyle = PAL.skin; c.strokeStyle = OUT; c.lineWidth = 1.5; [[-5, -9], [-1.7, -10.5], [1.7, -10], [5, -8]].forEach(([x, top]) => { c.beginPath(); c.roundRect(x - 1.5, top, 3, 9, 1.5); c.fill(); c.stroke(); }); c.beginPath(); c.roundRect(-6.5, -2, 13, 11, 4); c.fill(); c.stroke(); c.save(); c.translate(-6.5, 3); c.rotate(-0.8); c.beginPath(); c.roundRect(-1.5, -7, 3, 7, 1.5); c.fill(); c.stroke(); c.restore(); },
  fist: c => handSign(c, [0, 0, 0, 0]),
  point: c => handSign(c, [1, 0, 0, 0]),
  peace: c => handSign(c, [1, 1, 0, 0], 0.28),
  three: c => handSign(c, [1, 1, 1, 0]),
  pause: c => { c.fillStyle = PAL.white; c.strokeStyle = OUT; c.lineWidth = 1.6; c.beginPath(); c.roundRect(-7, -8, 5, 16, 1.5); c.roundRect(2, -8, 5, 16, 1.5); c.fill(); c.stroke(); },
  target: c => { [[9, PAL.red], [6.3, PAL.white], [3.6, PAL.red]].forEach(([r, f]) => { c.beginPath(); c.arc(0, 0, r, 0, Math.PI * 2); fillStroke(c, f, 1.2); }); c.fillStyle = PAL.white; c.beginPath(); c.arc(0, 0, 1.2, 0, Math.PI * 2); c.fill(); },
  eye: c => { c.beginPath(); c.moveTo(-9.5, 0); c.quadraticCurveTo(0, -8.5, 9.5, 0); c.quadraticCurveTo(0, 8.5, -9.5, 0); fillStroke(c, PAL.white); c.beginPath(); c.arc(0, 0, 3.6, 0, Math.PI * 2); fillStroke(c, PAL.blue, 1.1); c.fillStyle = OUT; c.beginPath(); c.arc(0, 0, 1.6, 0, Math.PI * 2); c.fill(); },
  eyeClosed: c => { c.strokeStyle = OUT; c.lineWidth = 2; c.lineCap = "round"; c.beginPath(); c.moveTo(-9, -1); c.quadraticCurveTo(0, 7, 9, -1); c.stroke(); c.lineWidth = 1.5; c.beginPath(); c.moveTo(-5, 3); c.lineTo(-6.5, 6); c.moveTo(0, 4.5); c.lineTo(0, 8); c.moveTo(5, 3); c.lineTo(6.5, 6); c.stroke(); },
  bell: c => { c.beginPath(); c.moveTo(-7, 5); c.quadraticCurveTo(-6, 4, -6, -1); c.quadraticCurveTo(-6, -8, 0, -8); c.quadraticCurveTo(6, -8, 6, -1); c.quadraticCurveTo(6, 4, 7, 5); c.closePath(); fillStroke(c, PAL.gold); c.beginPath(); c.arc(0, 7, 2, 0, Math.PI * 2); fillStroke(c, PAL.gold, 1.2); },
  skull: c => { c.beginPath(); c.arc(0, -2, 8, Math.PI * 0.85, Math.PI * 2.15); c.lineTo(4.5, 7); c.lineTo(-4.5, 7); c.closePath(); fillStroke(c, PAL.white); c.fillStyle = OUT; c.beginPath(); c.arc(-3.2, -1.5, 2.2, 0, Math.PI * 2); c.arc(3.2, -1.5, 2.2, 0, Math.PI * 2); c.fill(); c.fillRect(-2.5, 4, 1.2, 3); c.fillRect(1.3, 4, 1.2, 3); },
  globe: c => { c.beginPath(); c.arc(0, 0, 9, 0, Math.PI * 2); fillStroke(c, PAL.teal); c.strokeStyle = "rgba(0,60,60,0.7)"; c.lineWidth = 1.1; c.beginPath(); c.ellipse(0, 0, 4, 9, 0, 0, Math.PI * 2); c.moveTo(-9, 0); c.lineTo(9, 0); c.moveTo(-7.5, -4.5); c.lineTo(7.5, -4.5); c.moveTo(-7.5, 4.5); c.lineTo(7.5, 4.5); c.stroke(); },
  trophy: c => { c.lineWidth = 1.6; c.strokeStyle = OUT; c.fillStyle = PAL.gold; c.beginPath(); c.moveTo(-6, -8); c.lineTo(6, -8); c.lineTo(5, 0); c.quadraticCurveTo(0, 4, -5, 0); c.closePath(); c.fill(); c.stroke(); c.beginPath(); c.arc(-7, -4, 2.8, Math.PI * 0.5, Math.PI * 1.5); c.moveTo(7, -6.8); c.arc(7, -4, 2.8, -Math.PI * 0.5, Math.PI * 0.5); c.stroke(); c.beginPath(); c.rect(-1.2, 2, 2.4, 4); c.fill(); c.stroke(); c.beginPath(); c.roundRect(-5, 6, 10, 3, 1); c.fill(); c.stroke(); },
  devil: c => { c.fillStyle = PAL.red; c.beginPath(); c.moveTo(-6, -5); c.lineTo(-8, -11); c.lineTo(-2, -7.5); c.moveTo(2, -7.5); c.lineTo(8, -11); c.lineTo(6, -5); c.fill(); c.beginPath(); c.arc(0, 1, 8, 0, Math.PI * 2); fillStroke(c, "#5a189a"); c.fillStyle = PAL.gold; c.beginPath(); c.moveTo(-5.5, -1.5); c.lineTo(-1.5, 0.5); c.lineTo(-5, 1.5); c.closePath(); c.moveTo(5.5, -1.5); c.lineTo(1.5, 0.5); c.lineTo(5, 1.5); c.closePath(); c.fill(); c.strokeStyle = PAL.white; c.lineWidth = 1.4; c.beginPath(); c.arc(0, 3.5, 3.5, 0.2, Math.PI - 0.2); c.stroke(); },
  swords: c => { c.lineCap = "round"; [1, -1].forEach(k => { c.save(); c.scale(k, 1); c.strokeStyle = OUT; c.lineWidth = 3.6; c.beginPath(); c.moveTo(-7, -7); c.lineTo(6, 6); c.stroke(); c.strokeStyle = "#dfe7f2"; c.lineWidth = 2; c.stroke(); c.strokeStyle = PAL.gold; c.lineWidth = 2.6; c.beginPath(); c.moveTo(2.5, 7); c.lineTo(7, 2.5); c.stroke(); c.restore(); }); },
  check: c => { c.beginPath(); c.arc(0, 0, 9, 0, Math.PI * 2); fillStroke(c, PAL.green); c.strokeStyle = PAL.white; c.lineWidth = 2.6; c.lineCap = "round"; c.lineJoin = "round"; c.beginPath(); c.moveTo(-4.5, 0.5); c.lineTo(-1.2, 4); c.lineTo(5, -3.5); c.stroke(); },
  smile: c => { c.beginPath(); c.arc(0, 0, 9, 0, Math.PI * 2); fillStroke(c, PAL.yellow); c.fillStyle = OUT; c.beginPath(); c.arc(-3.2, -2.5, 1.3, 0, Math.PI * 2); c.arc(3.2, -2.5, 1.3, 0, Math.PI * 2); c.fill(); c.strokeStyle = OUT; c.lineWidth = 1.6; c.lineCap = "round"; c.beginPath(); c.arc(0, 1, 4.6, 0.25, Math.PI - 0.25); c.stroke(); },
  ko: c => { c.beginPath(); c.arc(0, 0, 9, 0, Math.PI * 2); fillStroke(c, PAL.rose); c.strokeStyle = OUT; c.lineWidth = 1.6; c.lineCap = "round"; c.beginPath(); [-3.5, 3.5].forEach(x => { c.moveTo(x - 1.8, -4.3); c.lineTo(x + 1.8, -0.7); c.moveTo(x + 1.8, -4.3); c.lineTo(x - 1.8, -0.7); }); c.moveTo(-3, 4.5); c.quadraticCurveTo(0, 2, 3, 4.5); c.stroke(); },
  tie: c => { c.beginPath(); c.arc(0, 0, 9, 0, Math.PI * 2); fillStroke(c, PAL.gold); c.strokeStyle = OUT; c.lineWidth = 2.2; c.lineCap = "round"; c.beginPath(); c.moveTo(-4.5, -2); c.lineTo(4.5, -2); c.moveTo(-4.5, 2.5); c.lineTo(4.5, 2.5); c.stroke(); },
  person: c => { c.beginPath(); c.arc(0, -4.5, 4, 0, Math.PI * 2); fillStroke(c, PAL.yellow, 1.4); c.beginPath(); c.moveTo(-7.5, 9); c.quadraticCurveTo(-7.5, 1, 0, 1); c.quadraticCurveTo(7.5, 1, 7.5, 9); c.closePath(); fillStroke(c, PAL.yellow, 1.4); },
  people: c => { c.save(); c.translate(4, -1); c.scale(0.8, 0.8); c.beginPath(); c.arc(0, -4.5, 4, 0, Math.PI * 2); fillStroke(c, PAL.blue, 1.6); c.beginPath(); c.moveTo(-7.5, 9); c.quadraticCurveTo(-7.5, 1, 0, 1); c.quadraticCurveTo(7.5, 1, 7.5, 9); c.closePath(); fillStroke(c, PAL.blue, 1.6); c.restore(); c.save(); c.translate(-3.5, 1); c.scale(0.85, 0.85); c.beginPath(); c.arc(0, -4.5, 4, 0, Math.PI * 2); fillStroke(c, PAL.yellow, 1.6); c.beginPath(); c.moveTo(-7.5, 9); c.quadraticCurveTo(-7.5, 1, 0, 1); c.quadraticCurveTo(7.5, 1, 7.5, 9); c.closePath(); fillStroke(c, PAL.yellow, 1.6); c.restore(); },
  warning: c => { c.lineJoin = "round"; c.beginPath(); c.moveTo(0, -9); c.lineTo(9.5, 8); c.lineTo(-9.5, 8); c.closePath(); fillStroke(c, PAL.gold); c.fillStyle = OUT; c.fillRect(-1.1, -3.5, 2.2, 6.5); c.beginPath(); c.arc(0, 5.6, 1.3, 0, Math.PI * 2); c.fill(); },
  speakerOff: c => { c.beginPath(); c.moveTo(-8, -3); c.lineTo(-4, -3); c.lineTo(1, -7.5); c.lineTo(1, 7.5); c.lineTo(-4, 3); c.lineTo(-8, 3); c.closePath(); fillStroke(c, PAL.white, 1.4); c.strokeStyle = PAL.pink; c.lineWidth = 2; c.lineCap = "round"; c.beginPath(); c.moveTo(4, -3.5); c.lineTo(9, 3.5); c.moveTo(9, -3.5); c.lineTo(4, 3.5); c.stroke(); },
  speaker: c => { c.beginPath(); c.moveTo(-8, -3); c.lineTo(-4, -3); c.lineTo(1, -7.5); c.lineTo(1, 7.5); c.lineTo(-4, 3); c.lineTo(-8, 3); c.closePath(); fillStroke(c, PAL.white, 1.4); c.strokeStyle = PAL.white; c.lineWidth = 1.8; c.lineCap = "round"; c.beginPath(); c.arc(1, 0, 5, -0.8, 0.8); c.moveTo(1 + 8.5 * Math.cos(-0.8), 8.5 * Math.sin(-0.8)); c.arc(1, 0, 8.5, -0.8, 0.8); c.stroke(); },
  bird: c => miniBird(c, PAL.yellow, "#f0a30a"),
  birdBlue: c => miniBird(c, PAL.blue, "#4361ee"),
  monster: c => miniBird(c, "#3b0a2a", "#5c1040", { horns: true }),
  satellite: c => { c.save(); c.rotate(-0.6); c.fillStyle = PAL.blue; c.strokeStyle = OUT; c.lineWidth = 1.3; c.beginPath(); c.rect(-10, -3, 6, 6); c.rect(4, -3, 6, 6); c.fill(); c.stroke(); c.beginPath(); c.roundRect(-3.5, -4, 7, 8, 2); fillStroke(c, PAL.white, 1.3); c.restore(); },
  link: c => { c.lineWidth = 2.6; c.strokeStyle = OUT; c.lineCap = "round"; c.save(); c.rotate(-0.7); c.beginPath(); c.roundRect(-9, -3.5, 10, 7, 3.5); c.roundRect(-1, -3.5, 10, 7, 3.5); c.stroke(); c.strokeStyle = PAL.teal; c.lineWidth = 1.4; c.stroke(); c.restore(); }
};

/** Draw one icon centred at (x, y), `size` pixels tall. */
export function drawIcon(c, name, x, y, size = 20, alpha = 1) {
  const fn = ICONS[name];
  if (!fn) return;
  c.save();
  c.translate(x, y);
  c.scale(size / 20, size / 20);
  if (alpha !== 1) c.globalAlpha *= alpha;
  c.lineJoin = "round";
  fn(c);
  c.restore();
}

const TOKEN = /:([a-zA-Z]+):/g;

/** Split "a :heart: b" into [{text:"a "}, {icon:"heart"}, {text:" b"}] (unknown names stay as text). */
export function parseRich(text) {
  const parts = [];
  let last = 0, m;
  TOKEN.lastIndex = 0;
  while ((m = TOKEN.exec(text))) {
    if (!ICONS[m[1]]) continue;
    if (m.index > last) parts.push({ text: text.slice(last, m.index) });
    parts.push({ icon: m[1] });
    last = m.index + m[0].length;
  }
  if (last < text.length) parts.push({ text: text.slice(last) });
  return parts;
}

const fontPx = font => { const m = /(\d+(?:\.\d+)?)px/.exec(font); return m ? parseFloat(m[1]) : 14; };

/** Width of rich text in the given font. */
export function measureRich(c, text, font) {
  c.save(); c.font = font;
  const px = fontPx(font), iconW = px * 1.25;
  const w = parseRich(String(text)).reduce((sum, p) => sum + (p.icon ? iconW : c.measureText(p.text).width), 0);
  c.restore();
  return w;
}

/**
 * Text with inline icons. Options: font, color, align ("left" | "center" | "right"),
 * outline (black outline like the rest of the game's text), lineWidth, maxWidth (shrinks to fit).
 */
export function drawRichText(c, text, x, y, { font = "14px sans-serif", color = "#fff", align = "center", outline = true, lineWidth = 4, maxWidth = 0 } = {}) {
  text = String(text);
  const parts = parseRich(text);
  c.save();
  c.font = font;
  const px = fontPx(font), iconSize = px * 1.12, iconW = px * 1.25;
  const widths = parts.map(p => (p.icon ? iconW : c.measureText(p.text).width));
  let total = widths.reduce((a, b) => a + b, 0);
  let k = 1;
  if (maxWidth && total > maxWidth) { k = maxWidth / total; }
  c.translate(x, y);
  c.scale(k, k);
  let cx = align === "center" ? -total / 2 : align === "right" ? -total : 0;
  c.textAlign = "left";
  c.textBaseline = "alphabetic";
  c.lineJoin = "round";
  parts.forEach((p, i) => {
    if (p.icon) {
      drawIcon(c, p.icon, cx + iconW / 2, -px * 0.36, iconSize);
    } else {
      if (outline) { c.lineWidth = lineWidth; c.strokeStyle = "#000"; c.strokeText(p.text, cx, 0); }
      c.fillStyle = color;
      c.fillText(p.text, cx, 0);
    }
    cx += widths[i];
  });
  c.restore();
}

/** Same icons as inline SVG for the HTML lobby. */
export const SVG = {
  globe: '<svg viewBox="-10 -10 20 20" width="22" height="22" aria-hidden="true"><circle r="9" fill="#00f5d4" stroke="#111" stroke-width="1.6"/><ellipse rx="4" ry="9" fill="none" stroke="rgba(0,60,60,.7)" stroke-width="1.1"/><path d="M-9 0H9M-7.5-4.5H7.5M-7.5 4.5H7.5" stroke="rgba(0,60,60,.7)" stroke-width="1.1"/></svg>',
  satellite: '<svg viewBox="-10 -10 20 20" width="16" height="16" aria-hidden="true"><g transform="rotate(-34)"><rect x="-10" y="-3" width="6" height="6" fill="#4cc9f0" stroke="#111" stroke-width="1.3"/><rect x="4" y="-3" width="6" height="6" fill="#4cc9f0" stroke="#111" stroke-width="1.3"/><rect x="-3.5" y="-4" width="7" height="8" rx="2" fill="#fff" stroke="#111" stroke-width="1.3"/></g></svg>',
  link: '<svg viewBox="-10 -10 20 20" width="16" height="16" aria-hidden="true"><g transform="rotate(-40)" fill="none" stroke-linecap="round"><rect x="-9" y="-3.5" width="10" height="7" rx="3.5" stroke="#00f5d4" stroke-width="2"/><rect x="-1" y="-3.5" width="10" height="7" rx="3.5" stroke="#00f5d4" stroke-width="2"/></g></svg>'
};
