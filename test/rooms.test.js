// Quick match over a real WebSocket server (no room code to type)
import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { WebSocketServer, WebSocket } from "ws";
import { attachRooms } from "../server/rooms.js";

function startServer() {
  const server = http.createServer();
  const wss = new WebSocketServer({ server, path: "/ws" });
  attachRooms(wss);
  return new Promise(res => server.listen(0, () => res({ server, wss, port: server.address().port })));
}

function client(port) {
  const ws = new WebSocket(`ws://localhost:${port}/ws`);
  const inbox = [];
  const waiters = [];
  ws.on("message", d => {
    const m = JSON.parse(d);
    inbox.push(m);
    waiters.splice(0).forEach(w => w());
  });
  const next = type => new Promise((res, rej) => {
    const t = setTimeout(() => rej(new Error("timed out waiting for " + type)), 2000);
    const check = () => {
      const m = inbox.find(x => x.type === type);
      if (m) { clearTimeout(t); res(m); } else waiters.push(check);
    };
    check();
  });
  return new Promise(res => ws.on("open", () => res({ ws, inbox, next, send: m => ws.send(JSON.stringify(m)) })));
}

test("quick match pairs two waiting players without a code", async () => {
  const { server, wss, port } = await startServer();
  const a = await client(port), b = await client(port), c = await client(port);
  try {
    a.send({ type: "quick", name: "Ana" });
    const room = await a.next("room");
    assert.equal(room.quick, true);
    b.send({ type: "quick", name: "Ben" });
    assert.equal((await a.next("joined")).rivalName, "Ben");
    assert.equal((await b.next("joined")).rivalName, "Ana");
    // a third player doesn't barge into the full room: they get a new one to wait in
    c.send({ type: "quick", name: "Cat" });
    const room2 = await c.next("room");
    assert.notEqual(room2.code, room.code);
  } finally {
    [a, b, c].forEach(x => x.ws.close());
    wss.close(); server.close();
  }
});

test("quick match never joins a private (code) room", async () => {
  const { server, wss, port } = await startServer();
  const a = await client(port), b = await client(port);
  try {
    a.send({ type: "create", name: "Ana" });
    const priv = await a.next("room");
    b.send({ type: "quick", name: "Ben" });
    const r = await b.next("room");
    assert.notEqual(r.code, priv.code);
    assert.equal(a.inbox.some(m => m.type === "joined"), false);
  } finally {
    [a, b].forEach(x => x.ws.close());
    wss.close(); server.close();
  }
});
