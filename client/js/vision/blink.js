// Blink detection maths: personal calibration profiles, a replayable detector
// (used for the calibration report), and the live detector used in the game.

export const BLINK_THRESHOLD = 0.21;   // default "eyes closed" EAR, before calibration
export const HYSTERESIS = 0.03;        // eyes must reopen past threshold + this to re-arm

export const median = a => { const s = a.slice().sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : 0; };
export const stdev = a => { const m = a.reduce((x, y) => x + y, 0) / (a.length || 1); return Math.sqrt(a.reduce((x, y) => x + (y - m) ** 2, 0) / (a.length || 1)); };
export function makeProfile(openS, closedS) {
  const o = openS.map(s => s.ear);
  const c = closedS.slice(Math.floor(closedS.length * 0.25)).map(s => s.ear);   // skip the moment of closing
  if (o.length < 10 || c.length < 8) return null;
  const open = median(o), closed = median(c), range = open - closed;
  if (range < 0.04) return null;                     // can't tell open from closed (light, angle, glasses glare)
  const sd = stdev(o);
  let thr = closed + 0.5 * range;
  thr = Math.min(thr, open - 2.5 * sd);              // stay clear of normal open-eye wobble
  thr = Math.max(thr, closed + 0.2 * range);
  return {
    open, closed, sd, thr,
    rearm: thr + 0.35 * (open - thr),                // hysteresis: eyes must clearly reopen
    drop: open - 0.3 * range,                        // predictive flap: lid already falling past here…
    vel: 4 * range                                   // …and closing faster than this (EAR per second)
  };
}

// Replays a stream of EAR samples through a blink detector and returns the flaps it would fire
export function runDetector(samples, thr, rearm, pred) {
  let blinking = false, last = null;
  const events = [];
  for (const s of samples) {
    const vel = last ? (s.ear - last.ear) / Math.max(0.001, (s.t - last.t) / 1000) : 0;
    let fire = null;
    if (!blinking) {
      if (s.ear < thr) fire = "thr";
      else if (pred && vel < -pred.vel && s.ear < pred.drop) fire = "pred";
    }
    if (fire) { blinking = true; events.push({ t: s.t, kind: fire }); }
    else if (s.ear >= rearm) blinking = false;
    last = s;
  }
  return events;
}
// Live blink detection used in the game: personal threshold + hysteresis,
// plus a predictive trigger that fires while the eyelid is still closing.
export function detectBlink(f) {
  const now = performance.now();
  const p = f.profile;
  const thr = p ? p.thr : BLINK_THRESHOLD;
  const rearm = p ? p.rearm : BLINK_THRESHOLD + HYSTERESIS;
  const vel = f.lastT ? (f.ear - f.lastEar) / Math.max(0.001, (now - f.lastT) / 1000) : 0;
  f.lastT = now; f.lastEar = f.ear;
  if (!f.isBlinking) {
    if (f.ear < thr) { f.isBlinking = true; return true; }
    if (p && vel < -p.vel && f.ear < p.drop) { f.isBlinking = true; f.predictive = (f.predictive || 0) + 1; return true; }
  } else if (f.ear >= rearm) {
    f.isBlinking = false;
  }
  return false;
}
