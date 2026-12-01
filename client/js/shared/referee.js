// The match referee for an online race.
//
// Runs on the Node.js server for every room, and in the browser of the host
// when playing peer-to-peer (PeerJS / two tabs), so both paths follow exactly
// the same rules.
//
// Authority model (like Roblox "network ownership"):
//   - each player's device owns its own bird (no input lag),
//   - the referee owns the MATCH: who is in it, when it starts, the shared
//     pipe seed, and who won.

import { S2C, START_DELAY_MS, clampScore, sanitizeName } from "./protocol.js";

/**
 * @param {object} opts
 * @param {(playerId: string, msg: object) => void} opts.send  deliver a message to one player
 * @param {(players: {name: string, score: number}[], winner: string|null) => void} [opts.onResult]
 * @param {() => number} [opts.random]
 */
export function createReferee({ send, onResult, random = Math.random }) {
  const players = [];   // { id, name, ready, dead, score }
  let racing = false;

  const find = id => players.find(p => p.id === id);
  const other = id => players.find(p => p.id !== id);

  function startRace() {
    const seed = Math.floor(random() * 2 ** 31);
    racing = true;
    for (const p of players) {
      p.ready = false;
      p.dead = false;
      p.score = 0;
      send(p.id, { type: S2C.START, seed, delay: START_DELAY_MS });
    }
  }

  function finishRace() {
    racing = false;
    const rematch = players.length === 2 && players.every(q => q.ready);
    const [a, b] = players;
    for (const p of players) {
      const o = other(p.id);
      send(p.id, {
        type: S2C.RESULT,
        you: p.score,
        rival: o.score,
        outcome: p.score > o.score ? "win" : p.score < o.score ? "lose" : "draw"
      });
    }
    if (onResult) onResult(players.map(p => ({ name: p.name, score: p.score })), a.score === b.score ? null : a.score > b.score ? a.name : b.name);
    // both asked for a rematch while the race was finishing: go again
    if (rematch) startRace();
  }

  return {
    get size() { return players.length; },
    get racing() { return racing; },

    /** Add a player; when the second one arrives, both are told the match is on. */
    add(id, name) {
      if (players.length >= 2 || find(id)) return false;
      players.push({ id, name: sanitizeName(name), ready: false, dead: false, score: 0 });
      if (players.length === 2) {
        for (const p of players) send(p.id, { type: S2C.JOINED, rivalName: other(p.id).name });
      }
      return true;
    },

    remove(id) {
      const i = players.findIndex(p => p.id === id);
      if (i < 0) return;
      players.splice(i, 1);
      racing = false;
      for (const p of players) {
        p.ready = false;
        send(p.id, { type: S2C.LEFT });
      }
    },

    /** Handle one message from a player. Unknown or malformed messages are ignored. */
    handle(id, msg) {
      const p = find(id);
      if (!p || !msg || typeof msg.type !== "string") return;
      const o = other(id);
      switch (msg.type) {
        case "ping":
          send(id, { type: S2C.PONG, t: Number(msg.t) || 0 });
          break;

        case "ready":
          // During a race only a player who has already crashed can ask for a rematch;
          // it's remembered and the rematch starts as soon as the race is decided.
          if (players.length < 2 || (racing && !p.dead) || p.ready) break;
          p.ready = true;
          if (o) send(o.id, { type: S2C.RIVAL_READY });
          if (!racing && players.every(q => q.ready)) startRace();
          break;

        case "fl":
          // a flap, relayed the instant it happens so the rival's copy of your bird flaps in step
          if (o && racing) send(o.id, { type: "fl", y: Number(msg.y) || 0, vy: Number(msg.vy) || 0, dist: Number(msg.dist) || 0, tk: Number(msg.tk) || 0 });
          break;

        case "st":
          // relay the bird state, after sanitising it
          if (o && racing) {
            send(o.id, {
              type: S2C.STATE,
              y: Number(msg.y) || 0,
              vy: Number(msg.vy) || 0,
              score: clampScore(msg.score),
              dist: Number(msg.dist) || 0,
              sp: Number(msg.sp) || 0,
              tk: Number(msg.tk) || 0,
              monster: !!msg.monster,
              alive: msg.alive !== false
            });
          }
          break;

        case "dead":
          if (!racing || p.dead) break;
          p.dead = true;
          p.score = clampScore(msg.score);
          if (o) send(o.id, { type: S2C.DEAD, score: p.score });
          if (players.length === 2 && players.every(q => q.dead)) finishRace();
          break;
      }
    }
  };
}
