// Global leaderboard: best scores per mode + online race wins.
// Stored as a JSON file (simple, no database to set up). Writes are debounced.

import { promises as fs } from "node:fs";
import path from "node:path";
import { clampScore, sanitizeName } from "../client/js/shared/protocol.js";

const MODES = ["solo", "coop", "race"];
const KEEP_PER_MODE = 50;
const TOP_N = 10;

export async function createLeaderboard(file) {
  let data = { scores: { solo: [], coop: [], race: [] }, wins: {} };
  try {
    const loaded = JSON.parse(await fs.readFile(file, "utf8"));
    if (loaded && loaded.scores && loaded.wins) data = loaded;
    for (const m of MODES) data.scores[m] = Array.isArray(data.scores[m]) ? data.scores[m] : [];
  } catch { /* first run: start empty */ }

  let saveTimer = null;
  function save() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(async () => {
      try {
        await fs.mkdir(path.dirname(file), { recursive: true });
        await fs.writeFile(file + ".tmp", JSON.stringify(data));
        await fs.rename(file + ".tmp", file);              // atomic replace
      } catch (e) { console.error("leaderboard save failed:", e.message); }
    }, 500);
  }

  return {
    /** Add a score; returns its rank (1 = best) in that mode. */
    addScore({ name, score, mode, hard }) {
      if (!MODES.includes(mode)) throw new Error("bad mode");
      const entry = { name: sanitizeName(name), score: clampScore(score), hard: !!hard, at: Date.now() };
      const list = data.scores[mode];
      list.push(entry);
      list.sort((a, b) => b.score - a.score || a.at - b.at);
      list.length = Math.min(list.length, KEEP_PER_MODE);
      save();
      const rank = list.indexOf(entry) + 1;
      return rank > 0 ? rank : null;                        // null: didn't make the list
    },

    /** Called by the race rooms when a match ends. */
    addRaceResult(players, winner) {
      for (const p of players) if (p.score > 0) this.addScore({ name: p.name, score: p.score, mode: "race" });
      if (winner) data.wins[winner] = (data.wins[winner] || 0) + 1;
      save();
    },

    top() {
      const out = {};
      for (const m of MODES) out[m] = data.scores[m].slice(0, TOP_N).map(({ name, score, hard }) => ({ name, score, hard }));
      out.wins = Object.entries(data.wins).sort((a, b) => b[1] - a[1]).slice(0, TOP_N).map(([name, wins]) => ({ name, wins }));
      return out;
    }
  };
}




//palm finger loosiening too high, even just holding a backpack strap registers as an open palm
//waiting for your rival text shows up and after both do thumbs up they just continue showing 'waiting for your rival' text
//online multiplayer doesnt show the second bird
//create gestures for every single button in the game, we're going for the no keyboard no mouse track. this includes the online race button, calibrate button. create a navigation track that operates on swiping fingers in the air if needed, only for the homescreen buttons.
//the second bird is jittery and laggy in online race, render for smoothness (add spoofing)
