// Online race rooms over WebSocket.
// Each room runs the same referee the browser uses for peer-to-peer play.

import { randomUUID } from "node:crypto";
import { createReferee } from "../client/js/shared/referee.js";
import { roomCode, normalizeCode, sanitizeName } from "../client/js/shared/protocol.js";

const MAX_MESSAGE_BYTES = 2048;
const MAX_MESSAGES_PER_SECOND = 60;    // a client sends ~16/s; anything far above is abuse
const HEARTBEAT_MS = 30_000;

/**
 * @param {import("ws").WebSocketServer} wss
 * @param {{ onRaceResult?: Function, log?: Function }} opts
 */
export function attachRooms(wss, { onRaceResult, log = () => {} } = {}) {
  const rooms = new Map();   // code -> { code, sockets: Map<id, ws>, referee, created }

  const send = (ws, msg) => { if (ws.readyState === 1) ws.send(JSON.stringify(msg)); };

  function createRoom(quick = false) {
    let code;
    do code = roomCode(); while (rooms.has(code));
    const room = { code, quick, sockets: new Map(), created: Date.now() };
    room.referee = createReferee({
      send: (id, msg) => { const s = room.sockets.get(id); if (s) send(s, msg); },
      onResult: (players, winner) => onRaceResult && onRaceResult(players, winner)
    });
    rooms.set(code, room);
    log(`room ${code} created (${rooms.size} open)`);
    return room;
  }

  function join(ws, room, name) {
    room.sockets.set(ws.id, ws);
    ws.room = room;
    room.referee.add(ws.id, sanitizeName(name));
  }

  function leave(ws) {
    const room = ws.room;
    if (!room) return;
    ws.room = null;
    room.sockets.delete(ws.id);
    room.referee.remove(ws.id);
    if (room.sockets.size === 0) {
      rooms.delete(room.code);
      log(`room ${room.code} closed (${rooms.size} open)`);
    }
  }

  wss.on("connection", ws => {
    ws.id = randomUUID();
    ws.room = null;
    ws.alive = true;
    ws.window = { start: Date.now(), count: 0 };
    ws.on("pong", () => { ws.alive = true; });

    ws.on("message", raw => {
      // basic abuse protection
      if (raw.length > MAX_MESSAGE_BYTES) return;
      const now = Date.now();
      if (now - ws.window.start > 1000) ws.window = { start: now, count: 0 };
      if (++ws.window.count > MAX_MESSAGES_PER_SECOND) return;

      let msg;
      try { msg = JSON.parse(raw); } catch { return; }
      if (!msg || typeof msg.type !== "string") return;

      if (msg.type === "create") {
        leave(ws);
        const room = createRoom();
        join(ws, room, msg.name);
        send(ws, { type: "room", code: room.code });
      } else if (msg.type === "quick") {
        // Quick match (no code to type: made for the hands-free controls). Pair with
        // someone already waiting in a quick-match room, otherwise open one and wait.
        leave(ws);
        const waiting = [...rooms.values()].find(r => r.quick && r.sockets.size === 1 && !r.referee.racing);
        if (waiting) join(ws, waiting, msg.name);
        else {
          const room = createRoom(true);
          join(ws, room, msg.name);
          send(ws, { type: "room", code: room.code, quick: true });
        }
      } else if (msg.type === "join") {
        const room = rooms.get(normalizeCode(msg.code));
        if (!room) return send(ws, { type: "error", message: "No room with that code: check it, or ask your rival to create one" });
        if (room.sockets.size >= 2 && !room.sockets.has(ws.id)) return send(ws, { type: "error", message: "That room is already full" });
        leave(ws);
        join(ws, room, msg.name);
      } else if (ws.room) {
        ws.room.referee.handle(ws.id, msg);
      }
    });

    ws.on("close", () => leave(ws));
    ws.on("error", () => leave(ws));
  });

  // Drop connections that silently died (laptop lid closed, Wi-Fi gone)
  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (!ws.alive) { ws.terminate(); continue; }
      ws.alive = false;
      ws.ping();
    }
  }, HEARTBEAT_MS);
  wss.on("close", () => clearInterval(heartbeat));

  return { get roomCount() { return rooms.size; } };
}
