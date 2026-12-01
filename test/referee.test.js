// Run with: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { createReferee } from "../client/js/shared/referee.js";
import { mulberry32, roomCode, normalizeCode, sanitizeName, clampScore } from "../client/js/shared/protocol.js";

// A referee wired to an inbox per player
function setup() {
  const inbox = { a: [], b: [] };
  const results = [];
  const ref = createReferee({
    send: (id, msg) => inbox[id].push(msg),
    onResult: (players, winner) => results.push({ players, winner }),
    random: () => 0.5
  });
  const last = (id, type) => inbox[id].filter(m => m.type === type).at(-1);
  return { ref, inbox, results, last };
}

test("second player joining tells both who their rival is", () => {
  const { ref, last } = setup();
  ref.add("a", "Ana");
  assert.equal(last("a", "joined"), undefined);
  ref.add("b", "Ben");
  assert.equal(last("a", "joined").rivalName, "Ben");
  assert.equal(last("b", "joined").rivalName, "Ana");
});

test("a room holds at most two players", () => {
  const { ref } = setup();
  assert.equal(ref.add("a", "A"), true);
  assert.equal(ref.add("b", "B"), true);
  assert.equal(ref.add("c", "C"), false);
});

test("race starts only when both are ready, with the same seed for both", () => {
  const { ref, last } = setup();
  ref.add("a", "A"); ref.add("b", "B");
  ref.handle("a", { type: "ready" });
  assert.equal(last("a", "start"), undefined);
  assert.ok(last("b", "rivalReady"));
  ref.handle("b", { type: "ready" });
  assert.ok(last("a", "start"));
  assert.equal(last("a", "start").seed, last("b", "start").seed);
});

test("bird state is relayed (sanitised) only during a race", () => {
  const { ref, inbox, last } = setup();
  ref.add("a", "A"); ref.add("b", "B");
  ref.handle("a", { type: "st", y: 100 });
  assert.equal(inbox.b.filter(m => m.type === "st").length, 0);
  ref.handle("a", { type: "ready" }); ref.handle("b", { type: "ready" });
  ref.handle("a", { type: "st", y: "123.5", vy: -6.8, score: 99999, dist: 40, evil: "<script>" });
  const st = last("b", "st");
  assert.equal(st.y, 123.5);
  assert.equal(st.score, 9999);           // clamped
  assert.equal(st.evil, undefined);       // unknown fields dropped
});

test("winner is decided when both have crashed; each gets their own view", () => {
  const { ref, results, last } = setup();
  ref.add("a", "Ana"); ref.add("b", "Ben");
  ref.handle("a", { type: "ready" }); ref.handle("b", { type: "ready" });
  ref.handle("a", { type: "dead", score: 4 });
  assert.equal(last("b", "dead").score, 4);
  assert.equal(last("a", "result"), undefined);
  ref.handle("b", { type: "dead", score: 9 });
  assert.deepEqual(last("a", "result"), { type: "result", you: 4, rival: 9, outcome: "lose" });
  assert.deepEqual(last("b", "result"), { type: "result", you: 9, rival: 4, outcome: "win" });
  assert.equal(results[0].winner, "Ben");
});

test("a draw has no winner", () => {
  const { ref, results, last } = setup();
  ref.add("a", "A"); ref.add("b", "B");
  ref.handle("a", { type: "ready" }); ref.handle("b", { type: "ready" });
  ref.handle("a", { type: "dead", score: 5 }); ref.handle("b", { type: "dead", score: 5 });
  assert.equal(last("a", "result").outcome, "draw");
  assert.equal(results[0].winner, null);
});

test("dying twice doesn't change your score", () => {
  const { ref, last } = setup();
  ref.add("a", "A"); ref.add("b", "B");
  ref.handle("a", { type: "ready" }); ref.handle("b", { type: "ready" });
  ref.handle("a", { type: "dead", score: 3 });
  ref.handle("a", { type: "dead", score: 50 });
  ref.handle("b", { type: "dead", score: 1 });
  assert.equal(last("b", "result").rival, 3);
});

test("leaving tells the other player", () => {
  const { ref, last } = setup();
  ref.add("a", "A"); ref.add("b", "B");
  ref.remove("b");
  assert.ok(last("a", "left"));
  assert.equal(ref.size, 1);
});

test("ping is answered with the same timestamp", () => {
  const { ref, last } = setup();
  ref.add("a", "A");
  ref.handle("a", { type: "ping", t: 1234.5 });
  assert.equal(last("a", "pong").t, 1234.5);
});

test("same seed gives the same pipe sequence on every device", () => {
  const r1 = mulberry32(42), r2 = mulberry32(42), r3 = mulberry32(43);
  const a = Array.from({ length: 20 }, r1), b = Array.from({ length: 20 }, r2), c = Array.from({ length: 20 }, r3);
  assert.deepEqual(a, b);
  assert.notDeepEqual(a, c);
  assert.ok(a.every(x => x >= 0 && x < 1));
});

test("protocol helpers", () => {
  assert.match(roomCode(), /^[A-HJ-KM-NP-Z]{4}$/);
  assert.equal(normalizeCode(" ab-c1d "), "ABCD");
  assert.equal(sanitizeName("  <b>Shriya</b>!!  "), "bShriyab!!");
  assert.equal(sanitizeName(""), "Bird");
  assert.equal(sanitizeName("x".repeat(40)).length, 16);
  assert.equal(clampScore(-5), 0);
  assert.equal(clampScore("12.9"), 12);
  assert.equal(clampScore("nope"), 0);
});

test("rematch: a 'ready' from a player who crashed first is remembered", () => {
  const { ref, inbox, last } = setup();
  ref.add("a", "A"); ref.add("b", "B");
  ref.handle("a", { type: "ready" }); ref.handle("b", { type: "ready" });
  ref.handle("a", { type: "dead", score: 3 });
  ref.handle("a", { type: "ready" });                       // thumbs up while B is still flying
  assert.ok(last("b", "rivalReady"));
  ref.handle("b", { type: "ready" });                       // B is still alive: ignored
  ref.handle("b", { type: "dead", score: 6 });
  assert.equal(inbox.a.filter(m => m.type === "start").length, 1);   // no rematch yet: B hasn't asked
  ref.handle("b", { type: "ready" });
  assert.equal(inbox.a.filter(m => m.type === "start").length, 2);
  assert.equal(inbox.b.filter(m => m.type === "start").length, 2);
});

test("rematch starts straight away if both asked before the race was decided", () => {
  const { ref, inbox } = setup();
  ref.add("a", "A"); ref.add("b", "B");
  ref.handle("a", { type: "ready" }); ref.handle("b", { type: "ready" });
  ref.handle("a", { type: "dead", score: 1 }); ref.handle("a", { type: "ready" });
  ref.handle("b", { type: "dead", score: 2 });
  const order = inbox.b.map(m => m.type).filter(t => t === "result" || t === "start");
  assert.deepEqual(order, ["start", "result"]);
  ref.handle("b", { type: "ready" });
  assert.equal(inbox.b.filter(m => m.type === "start").length, 2);
});

test("flaps are relayed during a race only", () => {
  const { ref, last } = setup();
  ref.add("a", "A"); ref.add("b", "B");
  ref.handle("a", { type: "fl", y: 100, vy: -6.8, dist: 5 });
  assert.equal(last("b", "fl"), undefined);
  ref.handle("a", { type: "ready" }); ref.handle("b", { type: "ready" });
  ref.handle("a", { type: "fl", y: "120", vy: -6.8, dist: 40, evil: 1 });
  assert.deepEqual(last("b", "fl"), { type: "fl", y: 120, vy: -6.8, dist: 40, tk: 0 });
});
