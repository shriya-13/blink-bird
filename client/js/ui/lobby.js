// The online-race lobby: an HTML overlay for creating / joining rooms.
// Pure UI: it calls back into the game for the actual networking.

import { sanitizeName, normalizeCode } from "../shared/protocol.js";
import { SVG } from "./icons.js";

const NAME_KEY = "blinkBirdName";

export function createLobby({ onCreate, onJoin }) {
  const $ = id => document.getElementById(id);
  const root = $("lobby");
  $("lobbyIcon").outerHTML = SVG.globe;

  // player name, remembered between visits
  let name = "";
  try { name = localStorage.getItem(NAME_KEY) || ""; } catch (e) {}
  if (!name) name = "Bird-" + Math.floor(1000 + Math.random() * 9000);
  $("playerName").value = name;
  $("playerName").addEventListener("change", () => {
    name = sanitizeName($("playerName").value);
    $("playerName").value = name;
    try { localStorage.setItem(NAME_KEY, name); } catch (e) {}
  });

  let lastVia = "server";
  $("lobbyClose").onclick = () => api.hide();
  $("createRoom").onclick = () => onCreate();
  $("joinRoom").onclick = () => onJoin(normalizeCode($("roomInput").value));
  $("roomInput").addEventListener("keydown", e => { if (e.key === "Enter") $("joinRoom").click(); });
  $("copyLink").onclick = () => {
    const inp = $("shareLink");
    inp.select();
    (navigator.clipboard ? navigator.clipboard.writeText(inp.value) : Promise.reject()).catch(() => document.execCommand("copy"));
    api.setStatus("Link copied: send it to your rival");
  };

  const api = {
    show() { root.classList.remove("hidden"); },
    hide() { root.classList.add("hidden"); },
    get open() { return !root.classList.contains("hidden"); },
    getName: () => sanitizeName($("playerName").value || name),
    sameComputer: () => $("sameComputer").checked,
    setSameComputer: v => { $("sameComputer").checked = !!v; },
    setCode: code => { $("roomInput").value = code; },
    setStatus(text, bad) {
      const el = $("lobbyStatus");
      el.textContent = text || "";
      el.className = bad ? "bad" : "";
    },
    setVia(hasServer) {
      $("lobbyVia").innerHTML = hasServer
        ? `${SVG.satellite}<span>Matches run on the Blink Bird server</span>`
        : `${SVG.link}<span>No game server found: using peer-to-peer (PeerJS)</span>`;
    },
    showShare(code, via) {
      lastVia = via || lastVia;
      $("shareBox").classList.remove("hidden");
      $("roomCode").textContent = code;
      const extra = lastVia === "local" ? "&local=1" : lastVia === "p2p" ? "&p2p=1" : "";
      $("shareLink").value = `${location.origin}${location.pathname}?room=${code}${extra}`;
    }
  };
  return api;
}
