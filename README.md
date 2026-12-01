# 🐦 Blink Bird

**Flappy Bird you play with your face.** Blink to flap. Smile and the bird turns into a monster (hard mode). Play solo, co-op with a friend on the same camera, or race someone on another device. No keyboard, mouse or touch needed.

Everything you see happens **on your device**: the webcam video never leaves the browser. Face and hand tracking run locally with MediaPipe.

---

## Features

| | |
|---|---|
| 👁 **Blink controls** | Eye Aspect Ratio (EAR) from 478 face landmarks, with debounce + hysteresis so one blink = one flap |
| 🎯 **Personal blink calibration** | A 12-second guided test measures *your* eyes open vs closed, picks your own threshold and shows a report: histogram, blink-test trace, accuracy before/after |
| ⚡ **Predictive flaps** | Fires while the eyelid is still closing (EAR velocity + position), so flaps land tens of ms sooner |
| 😈 **Smile → monster** | Face blendshapes detect a smile → dialogue → cutscene → harder, faster game |
| 👥 **Automatic co-op** | A second face appears → the game switches to 2 players (left face P1, right face P2); a crashed bird is carried in a rescue net for 7s |
| 🫶 **Heart gestures** | In co-op, hand tracking recognises 3 heart gestures (hand heart, finger heart 🫰, palm heart) → lover mode |
| 💍 **Life stages** | Lover, wedding, eggs, chicks, midlife crisis (rock music!), old age, grandkids; each crash sacrifices the latest one instead of ending the run |
| 🌐 **Online races** | Race a friend on another device with a 4-letter room code; same pipes, server-refereed result |
| 🏆 **Global leaderboard** | Top scores per mode + race wins, via a REST API |
| 🔊 **Generated audio** | All music and sound effects are synthesized with the Web Audio API: no audio files |

---

## Architecture

```mermaid
flowchart LR
  subgraph Browser["Browser (client/)"]
    CAM[Webcam] --> VISION["vision/<br/>face.js · blink.js · hands.js<br/>(MediaPipe, on-device)"]
    VISION --> GAME["game/game.js<br/>state · physics · rendering · loop"]
    GAME --> AUDIO["audio/sound.js<br/>Web Audio synth"]
    GAME <--> NET["net/transports.js<br/>server · P2P · same-computer"]
    GAME <--> API["api/leaderboard.js"]
    GAME <--> UI["ui/lobby.js"]
    NET --- SHARED["shared/<br/>protocol.js · referee.js"]
  end
  subgraph Server["Node.js server (server/)"]
    HTTP["index.js<br/>Express: static + REST"] --> LB["leaderboard.js<br/>JSON store"]
    WS["rooms.js<br/>WebSocket rooms"] --- REF["shared/referee.js<br/>(same file as the browser)"]
    WS --> LB
  end
  NET <-->|"wss /ws"| WS
  API <-->|"GET/POST /api"| HTTP
  NET <-.->|"WebRTC (PeerJS) fallback"| NET2["Rival's browser"]
```

| Layer | Folder | Responsibility |
|---|---|---|
| **Presentation** | `client/index.html`, `css/`, `ui/`, `platform/` | Canvas, screen fitting, fullscreen, the online lobby |
| **Perception** | `client/js/vision/` | Webcam + MediaPipe, EAR maths, calibration profiles, blink detection, heart-gesture recognition |
| **Game logic** | `client/js/game/` | Game state machine, physics, life stages, cutscenes, rendering, fixed-timestep loop |
| **Audio** | `client/js/audio/` | Synthesized SFX + procedural music themes |
| **Networking** | `client/js/net/` | One interface over three transports (WebSocket server, PeerJS, BroadcastChannel) |
| **Shared domain** | `client/js/shared/` | Message protocol, seeded RNG, **match referee**: imported by both browser and server |
| **API client** | `client/js/api/` | Leaderboard REST calls (silently disabled when there's no server) |
| **Backend** | `server/` | Express static hosting, REST API, WebSocket rooms, leaderboard persistence |

### How the online race hides network lag

The same ideas big games use, adapted to a two-player race:

1. **Each device owns its own bird** (like Roblox's *network ownership*): your blinks move your bird instantly, never waiting for the network.
2. **The server owns the match**: the referee decides when it starts, generates the shared random seed, and declares the winner. The *same* `referee.js` runs inside each server room, and in the host's browser for peer-to-peer play.
3. **Same seed → same pipes** (like lockstep strategy games): pipe heights are never sent; both devices generate identical pipes from the seed (`mulberry32` PRNG).
4. **Dead reckoning** (like racing games): only ~15 tiny state messages per second are sent; between them the rival is drawn where physics *predicts* it is, then smoothly corrected.
5. **Predictive blink detection** removes more local latency on top.

### How blink calibration works

1. Eyes open for 2.5s → distribution of your open-eye EAR (median + std-dev).
2. Eyes closed until the beep → your closed-eye EAR.
3. Personal threshold = midpoint, kept ≥ 2.5 σ below normal open-eye wobble; re-arm level adds hysteresis.
4. Predictive trigger: eyelid already 30% of the way down **and** closing faster than 4× your open/closed range per second.
5. Blink 5 times → the recorded signal is replayed through the default detector, your personal one, and the predictive one, and compared: frame accuracy, blinks caught, false flaps, and how many ms sooner the predictive flap fires.

Example from testing, for a player whose eyes never dip below the default threshold (e.g. glasses glare): **default caught 0 blinks → personal caught all of them; frame accuracy 60% → 100%.**

---

## Run it

Requires **Node.js 18+**.

```bash
npm install
npm start            # http://localhost:3000
npm test             # 15 unit tests: referee, protocol, leaderboard
```

Open http://localhost:3000, allow the camera, and **click once** (browsers keep game audio muted until the page is clicked).

> Camera access needs `https://` or `localhost`. Opening `client/index.html` as a file works for solo/co-op, but the camera may be blocked in some browsers.

### Play on phones / other laptops

**Option A: deploy the server (recommended, everything works):**
1. Push this repo to GitHub.
2. On [Render](https://render.com) → *New* → *Blueprint* → pick the repo (uses `render.yaml`), or *New Web Service* with build `npm install` and start `npm start`.
3. Open the `https://…onrender.com` link on any device.

Free Render instances sleep when idle: **open the site a minute before you demo.** The leaderboard is stored in a JSON file, which resets when the free instance restarts or redeploys.

**Option B: no server (GitHub Pages):** publish the `client/` folder. Solo, co-op and calibration work; online races fall back to peer-to-peer (PeerJS), and the leaderboard is hidden.

**Option C: hackathon fallback:** run `npm start` on your laptop and connect other devices to the same network (camera on other devices needs https, so prefer Option A for phones).

---

## Controls

Everything is hands-free; keys are optional extras.

| Action | Face | Keyboard / mouse |
|---|---|---|
| Flap / start / restart / ready up | Blink | Space or click (P2: ↑) |
| Monster mode | Smile | M |
| Co-op | A second face appears | 1 / 2 (no camera) |
| Lover mode (co-op) | Heart gesture 🫶 | H |
| Blink calibration | | C or 🎯 button |
| Online race | | O or 🌐 button |
| Mute / fullscreen | | N / F, or the corner buttons |

---

## Project structure

```
client/
  index.html            page + lobby markup
  css/style.css
  js/
    main.js             entry point
    game/game.js        game state machine, physics, rendering, main loop
    vision/             face.js (camera + EAR), blink.js (calibration + detection), hands.js (heart gestures)
    audio/sound.js      synthesized SFX + music
    net/transports.js   WebSocket / PeerJS / BroadcastChannel transports
    shared/             protocol.js + referee.js (also used by the server)
    api/leaderboard.js  REST client
    ui/lobby.js         online lobby
    platform/canvas.js  canvas sizing, fullscreen
server/
  index.js              Express + WebSocket server
  rooms.js              race rooms
  leaderboard.js        scores + wins, JSON persistence
test/                   node:test unit tests
render.yaml             one-click deploy
```

## Tech

MediaPipe Tasks Vision (FaceLandmarker + blendshapes, HandLandmarker) · Canvas 2D · Web Audio API · WebSocket (`ws`) · WebRTC via PeerJS · Express · Node.js test runner. No frameworks, no build step.
