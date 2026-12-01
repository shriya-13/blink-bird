// Blink Bird server
//   - serves the game (client/)
//   - REST API: leaderboard + score submission
//   - WebSocket /ws: online race rooms, refereed by the server
//
// Run:  npm install && npm start   ->  http://localhost:3000

import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import { WebSocketServer } from "ws";
import { attachRooms } from "./rooms.js";
import { createLeaderboard } from "./leaderboard.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PORT = Number(process.env.PORT) || 3000;
const CLIENT_DIR = process.env.CLIENT_DIR ? path.resolve(process.env.CLIENT_DIR) : path.join(ROOT, "client");
const DATA_FILE = process.env.LEADERBOARD_FILE || path.join(ROOT, "data", "leaderboard.json");

const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

const leaderboard = await createLeaderboard(DATA_FILE);
const app = express();
app.disable("x-powered-by");
app.use(express.json({ limit: "2kb" }));

// --- REST API ---------------------------------------------------------------
app.get("/api/health", (req, res) => res.json({ ok: true, rooms: rooms.roomCount, uptime: Math.round(process.uptime()) }));

app.get("/api/leaderboard", (req, res) => {
  res.set("Cache-Control", "no-store");
  res.json(leaderboard.top());
});

// one score per IP every 2 seconds is plenty for a game
const lastPost = new Map();
app.post("/api/scores", (req, res) => {
  const ip = req.ip;
  const now = Date.now();
  if (now - (lastPost.get(ip) || 0) < 2000) return res.status(429).json({ error: "slow down" });
  lastPost.set(ip, now);
  if (lastPost.size > 10_000) lastPost.clear();

  const { name, score, mode, hard } = req.body || {};
  if (!["solo", "coop", "race"].includes(mode)) return res.status(400).json({ error: "mode must be solo, coop or race" });
  if (!Number.isFinite(Number(score))) return res.status(400).json({ error: "score must be a number" });
  const rank = leaderboard.addScore({ name, score, mode, hard });
  res.status(201).json({ rank });
});

app.use("/api", (req, res) => res.status(404).json({ error: "not found" }));

// --- the game itself --------------------------------------------------------
app.use(express.static(CLIENT_DIR, { extensions: ["html"] }));

// --- WebSocket race rooms ---------------------------------------------------
const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: "/ws", maxPayload: 4096 });
const rooms = attachRooms(wss, {
  log,
  onRaceResult: (players, winner) => {
    leaderboard.addRaceResult(players, winner);
    log(`race finished: ${players.map(p => `${p.name} ${p.score}`).join(" vs ")} -> ${winner || "draw"}`);
  }
});

server.listen(PORT, () => log(`Blink Bird running at http://localhost:${PORT}`));
