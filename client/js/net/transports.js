// How race messages travel between players. Three interchangeable transports:
//
//   "server"  WebSocket to the Blink Bird server, which runs the referee.
//             Works on almost any network (it's just https/wss).
//   "p2p"     PeerJS (WebRTC browser-to-browser). The host's browser runs the
//             same referee. Used when the game is hosted without our server
//             (e.g. GitHub Pages).
//   "local"   Two tabs on one computer (BroadcastChannel); host runs the referee.
//
// All three expose the same tiny interface: { send(msg), close(), kind }.
// Incoming messages go to onMessage(msg); progress/errors go to onStatus(text, isError).

import { createReferee } from "../shared/referee.js";
import { roomCode, normalizeCode } from "../shared/protocol.js";

const PEERJS_URL = "https://cdn.jsdelivr.net/npm/peerjs@1.5.4/dist/peerjs.min.js";

/**
 * @param {{ via: "server"|"p2p"|"local", action: "create"|"join", code?: string, name: string,
 *           onMessage: (msg: object) => void, onStatus: (text: string, bad?: boolean) => void }} opts
 */
export async function openRace(opts) {
  if (opts.via === "server") return serverTransport(opts);
  return peerToPeer(opts);
}

// ---------------------------------------------------------------- server ----
function serverTransport({ action, code, name, onMessage, onStatus }) {
  return new Promise((resolve, reject) => {
    const url = new URL("ws", location.href);
    url.protocol = location.protocol === "https:" ? "wss:" : "ws:";
    const ws = new WebSocket(url);
    let opened = false;
    const t = {
      kind: "server",
      send: m => { if (ws.readyState === 1) ws.send(JSON.stringify(m)); },
      close: () => { try { ws.close(); } catch (e) {} }
    };
    ws.onopen = () => {
      opened = true;
      if (action === "create") t.send({ type: "create", name });
      else if (action === "quick") t.send({ type: "quick", name });
      else t.send({ type: "join", code: normalizeCode(code), name });
      resolve(t);
    };
    ws.onmessage = e => { try { onMessage(JSON.parse(e.data)); } catch (err) {} };
    ws.onclose = () => { if (opened) onMessage({ type: "left", reason: "server" }); };
    ws.onerror = () => {
      if (!opened) { onStatus("Can't reach the Blink Bird server", true); reject(new Error("ws failed")); }
    };
  });
}

// ------------------------------------------------------------ peer-to-peer --
// A "link" is a raw two-way pipe between host and guest; the referee sits on the host.
async function peerToPeer({ via, action, code, name, onMessage, onStatus }) {
  const host = action === "create";
  code = host ? roomCode() : normalizeCode(code);
  const deliver = m => queueMicrotask(() => onMessage(m));

  let link;
  if (via === "local") link = localLink(code, host);
  else link = await peerLink(code, host, onStatus);

  if (host) {
    // the host's browser is the referee for this match
    const referee = createReferee({
      send: (id, m) => (id === "host" ? deliver(m) : link.send(m))
    });
    referee.add("host", name);
    link.onData = m => {
      if (m && m.type === "hello") referee.add("guest", m.name);
      else referee.handle("guest", m);
    };
    link.onClose = () => referee.remove("guest");
    deliver({ type: "room", code });
    return { kind: via === "local" ? "same computer" : "peer-to-peer", code, send: m => referee.handle("host", m), close: () => link.close() };
  }

  link.onData = m => onMessage(m);
  link.onClose = () => onMessage({ type: "left" });
  link.onOpen = () => link.send({ type: "hello", name });
  if (link.isOpen) link.onOpen();
  return { kind: via === "local" ? "same computer" : "peer-to-peer", code, send: m => link.send(m), close: () => link.close() };
}

function localLink(code, isHost) {
  const bc = new BroadcastChannel("blinkbird-race-" + code);
  const me = isHost ? "host" : "guest";
  const link = {
    isOpen: true, onData: null, onClose: null, onOpen: null,
    send: m => bc.postMessage({ from: me, m }),
    close: () => { bc.postMessage({ from: me, bye: true }); bc.close(); }
  };
  bc.onmessage = e => {
    const { from, m, bye } = e.data || {};
    if (from === me) return;
    if (bye) { if (link.onClose) link.onClose(); return; }
    if (link.onData) link.onData(m);
  };
  return link;
}

function loadPeerJS() {
  return new Promise((res, rej) => {
    if (window.Peer) return res();
    const s = document.createElement("script");
    s.src = PEERJS_URL;
    s.onload = () => res();
    s.onerror = () => rej(new Error("Couldn't download PeerJS"));
    document.head.appendChild(s);
  });
}

async function peerLink(code, isHost, onStatus) {
  await loadPeerJS();
  const id = "blinkbird-race-" + code.toLowerCase();
  return new Promise((resolve, reject) => {
    const peer = isHost ? new window.Peer(id) : new window.Peer();
    let conn = null;
    const link = {
      isOpen: false, onData: null, onClose: null, onOpen: null,
      send: m => { if (conn && conn.open) conn.send(m); },
      close: () => { try { peer.destroy(); } catch (e) {} }
    };
    const wire = c => {
      conn = c;
      c.on("open", () => { link.isOpen = true; if (link.onOpen) link.onOpen(); });
      c.on("data", d => { if (link.onData) link.onData(d); });
      c.on("close", () => { if (link.onClose) link.onClose(); });
      c.on("error", () => { if (link.onClose) link.onClose(); });
    };
    peer.on("open", () => {
      if (!isHost) wire(peer.connect(id, { reliable: true }));
      resolve(link);
    });
    peer.on("connection", c => { if (conn) { c.close(); return; } wire(c); });
    peer.on("error", err => {
      const type = err && err.type;
      const msg = type === "unavailable-id" ? "That room code is already taken: create a new room"
        : type === "peer-unavailable" ? "No room with that code: check it, or ask your rival to create one"
        : ["network", "server-error", "socket-error", "socket-closed"].includes(type) ? "Can't reach the matchmaking server: check the internet, or try a phone hotspot"
        : "Connection problem (" + type + ")";
      onStatus(msg, true);
      reject(err);
    });
  });
}
