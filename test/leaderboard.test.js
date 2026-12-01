import { test } from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { promises as fs } from "node:fs";
import { createLeaderboard } from "../server/leaderboard.js";

const tmpFile = () => path.join(os.tmpdir(), `bb-lb-${process.pid}-${Math.random().toString(36).slice(2)}.json`);

test("scores are ranked per mode, best first", async () => {
  const lb = await createLeaderboard(tmpFile());
  assert.equal(lb.addScore({ name: "A", score: 5, mode: "solo" }), 1);
  assert.equal(lb.addScore({ name: "B", score: 9, mode: "solo" }), 1);
  assert.equal(lb.addScore({ name: "C", score: 7, mode: "solo" }), 2);
  lb.addScore({ name: "D", score: 100, mode: "coop" });
  const top = lb.top();
  assert.deepEqual(top.solo.map(e => e.name), ["B", "C", "A"]);
  assert.equal(top.coop[0].name, "D");
});

test("bad modes are rejected and names/scores are cleaned", async () => {
  const lb = await createLeaderboard(tmpFile());
  assert.throws(() => lb.addScore({ name: "A", score: 1, mode: "hacker" }));
  lb.addScore({ name: "<img onerror=x>", score: 1e9, mode: "solo" });
  const e = lb.top().solo[0];
  assert.equal(e.score, 9999);
  assert.ok(!e.name.includes("<"));
});

test("race results count wins", async () => {
  const lb = await createLeaderboard(tmpFile());
  lb.addRaceResult([{ name: "Ana", score: 3 }, { name: "Ben", score: 8 }], "Ben");
  lb.addRaceResult([{ name: "Ana", score: 9 }, { name: "Ben", score: 2 }], "Ana");
  lb.addRaceResult([{ name: "Ana", score: 4 }, { name: "Ben", score: 1 }], "Ana");
  const top = lb.top();
  assert.deepEqual(top.wins, [{ name: "Ana", wins: 2 }, { name: "Ben", wins: 1 }]);
  assert.equal(top.race[0].score, 9);
});

test("scores survive a restart (saved to disk)", async () => {
  const file = tmpFile();
  const lb = await createLeaderboard(file);
  lb.addScore({ name: "Keeper", score: 42, mode: "solo" });
  await new Promise(r => setTimeout(r, 700));          // writes are debounced
  const again = await createLeaderboard(file);
  assert.equal(again.top().solo[0].name, "Keeper");
  await fs.rm(file, { force: true });
});
