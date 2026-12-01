// Shared between the browser and the Node.js server.
// Everything here must run in both environments: no DOM, no Node APIs.

/** Messages a player sends (to the server, or to the P2P host's referee). */
export const C2S = {
  CREATE: "create",   // { name }            -> server replies ROOM
  JOIN: "join",       // { code, name }      -> both players get JOINED, or ERROR
  QUICK: "quick",     // { name }            -> paired with someone waiting (JOINED), or a new room to wait in (ROOM)
  READY: "ready",     // blink on the start / game-over screen
  STATE: "st",        // { y, vy, score, dist, monster, alive }  ~15x per second
  DEAD: "dead",       // { score }
  PING: "ping"        // { t }
};

/** Messages the referee sends to players. */
export const S2C = {
  ROOM: "room",             // { code }
  JOINED: "joined",         // { rivalName }
  RIVAL_READY: "rivalReady",
  START: "start",           // { seed, delay }  identical pipes from the same seed
  STATE: "st",              // rival's bird, relayed
  DEAD: "dead",             // { score } rival crashed
  RESULT: "result",         // { you, rival, outcome: "win" | "lose" | "draw" }
  LEFT: "left",             // rival disconnected
  PONG: "pong",             // { t }
  ERROR: "error"            // { message }
};

export const START_DELAY_MS = 1200;   // time from "both ready" to the countdown, so both devices begin together
export const MAX_SCORE = 9999;

/** Small, fast, seedable PRNG: same seed => same pipe heights on every device. */
export function mulberry32(seed) {
  let a = seed | 0;
  return function () {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 4-letter room code without easily-confused letters (no I, L, O). */
/**
 * Room codes are 4 hand signs, so they can be "typed" with no keyboard: each letter
 * is one sign (F fist, O one finger, V peace, W three fingers, P open palm, T thumbs up).
 * 6^4 = 1296 codes; a keyboard user can still type the letters.
 */
export const SIGNS = {
  F: { id: "fist", name: "Fist" },
  O: { id: "point", name: "One finger" },
  V: { id: "peace", name: "Peace" },
  W: { id: "three", name: "Three fingers" },
  P: { id: "palm", name: "Open palm" },
  T: { id: "thumbsUp", name: "Thumbs up" }
};
export const SIGN_LETTERS = Object.keys(SIGNS).join("");
export const letterForSign = id => Object.keys(SIGNS).find(k => SIGNS[k].id === id) || "";

export function roomCode(random = Math.random) {
  let code = "";
  for (let i = 0; i < 4; i++) code += SIGN_LETTERS[Math.floor(random() * SIGN_LETTERS.length)];
  return code;
}

export function normalizeCode(code) {
  return String(code || "").toUpperCase().replace(/[^A-Z]/g, "").slice(0, 4);
}

/** Display names: printable, trimmed, max 16 characters. */
export function sanitizeName(name) {
  const clean = String(name || "").replace(/[^\p{L}\p{N} _\-.!?']/gu, "").trim().slice(0, 16);
  return clean || "Bird";
}

export function clampScore(score) {
  const n = Math.floor(Number(score));
  return Number.isFinite(n) ? Math.max(0, Math.min(MAX_SCORE, n)) : 0;
}
