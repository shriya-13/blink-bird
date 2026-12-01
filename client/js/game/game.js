// The game: state, physics, rendering and the main loop.
// Other layers it uses:
//   platform/ canvas + screen,  vision/ face, blink & hand tracking,  audio/ sound,
//   net/ race transports,  shared/ protocol + referee,  api/ leaderboard,  ui/ lobby

import { video, canvas, ctx, VW, VH, resizeHooks, toggleFullscreen, canFullscreen } from "../platform/canvas.js";
import { LEFT_EYE, RIGHT_EYE, dist, getEAR, setupVision, cameraProblem } from "../vision/face.js";
import { BLINK_THRESHOLD, HYSTERESIS, makeProfile, runDetector, detectBlink } from "../vision/blink.js";
import { createHandTracker, heartGesture, controlGesture, createSwipeDetector, signGesture } from "../vision/hands.js";
import { createSound } from "../audio/sound.js";
import { openRace } from "../net/transports.js";
import { mulberry32, SIGNS, letterForSign } from "../shared/protocol.js";
import { detectServer, hasServer, fetchLeaderboard, submitScore } from "../api/leaderboard.js";
import { createLobby } from "../ui/lobby.js";
import { drawIcon, drawRichText, measureRich } from "../ui/icons.js";

// COMPLETE GAME STATE, BLINK DEBOUNCE, PHYSICS, PIPES, AND RENDER LOOP BELOW
export function startGame() {
  // ---------- Config ----------
  const SMILE_THRESHOLD = 0.52;   // smile / jawOpen blendshape trigger
  const GRAVITY = 0.35;
  const FLAP_STRENGTH = -6.8;
  const MAX_FALL = 9;
  const PIPE_SPEED = 2.6;
  const PIPE_GAP = 152;           // slightly wider gap to accommodate 2P co-op & net carry
  const PIPE_WIDTH = 56;
  const PIPE_INTERVAL = 115;      // ticks between pipes

  // Hard mode: smiling turned you into a monster, so the world speeds up
  const HARD_SPEED = 3.7;         // pipes scroll ~40% faster
  const HARD_GAP = 136;           // tighter gaps
  const HARD_INTERVAL = 86;       // pipes come more often (still ~320px apart)
  const GROUND_H = 40;
  const RESTART_COOLDOWN = 700;   // ms after death before a blink can restart
  const STEP = 1000 / 60;         // fixed 60Hz physics: 1 tick = 1 frame

  // Multiplayer Rescue Net timing
  const REVIVE_TICKS = 420;       // 7.0 seconds at 60Hz

  // Tantrum timing (ticks)
  const TANTRUM_FLY_TICKS = 30;   // 0.5s
  const TANTRUM_SCOLD_TICKS = 108;// 1.8s
  const TANTRUM_TARGET_Y = 240;
  const GHOST_TICKS = 90;         // 1.5s post-tantrum / post-revive invulnerability

  // Transformation cutscene timeline (ticks)
  const TRANSFORM_DURATION = 110; // ~1.83s
  const SPLIT_END = 50;           // body split + old pipes retracted
  const TONGUE_START = 25;
  const TONGUE_FULL = 70;
  const BURST_FRAME = 80;         // skin explodes, monster revealed

  // Smile warning (before the cutscene) and smile arming
  const DIALOGUE = [
    { ominous: false, lines: [
      [ { t: "You're", s: 4 }, { t: "...", s: 12, p: 25 }, { t: " smiling?", s: 4, p: 35, em: true } ],
      [ { t: "While I flap for my ", s: 2 }, { t: "life?", s: 4, p: 40, em: true } ]
    ]},
    { ominous: true, crashout: true, lines: [          // pure rage, no words
      [ { t: "GRRRR", s: 2 }, { t: "AAAAHHH!!", s: 2, p: 8 } ],
      [ { t: "HYAAAAAAAAH!!!", s: 2, p: 40 } ]
    ]}
  ];
  // Shown when a second face shows up: the game switches itself into co-op
  const MP_DIALOGUE = [
    { style: "mp", lines: [
      [ { t: "A second face appeared!", s: 2, p: 20 } ],
      [ { t: "It's ", s: 2 }, { t: "MULTIPLAYER", s: 3 }, { t: " now!", s: 2, p: 55 } ]
    ]},
    { style: "mp", lines: [
      [ { t: "Left = P1 (yellow) · Right = P2 (blue)", s: 2, p: 20 } ],
      [ { t: "Stay in your own half of the camera!", s: 2, p: 95 } ]
    ]}
  ];

  // Precompute when each box starts/ends; returns the script's total length in ticks
  function prepareScript(script) {
    let t = 0;
    for (const box of script) {
      box.start = t;
      for (const line of box.lines) {
        line.full = line.map(seg => seg.t).join("");
        for (const seg of line) t += seg.t.length * seg.s + (seg.p || 0);
      }
      box.end = t;
    }
    return t;
  }
  const WARNING_DURATION = prepareScript(DIALOGUE);
  const MP_INTRO_DURATION = prepareScript(MP_DIALOGUE);

  // Face-count debounce for automatic mode switching (ticks)
  const JOIN_TICKS = 45;          // 2 faces for 0.75s -> co-op
  const LEAVE_TICKS = 120;        // 1 face for 2s (between rounds) -> solo

  function dialogueAt(t, script = DIALOGUE) {
    const box = script.find(b => t < b.end) || script[script.length - 1];
    let local = t - box.start;
    const shown = [];
    let cursorLine = box.lines.length - 1, typing = false, found = false;
    box.lines.forEach((line, li) => {
      let text = "";
      for (const seg of line) {
        if (found) break;
        const typeTime = seg.t.length * seg.s;
        if (local < typeTime) {
          text += seg.t.slice(0, Math.floor(local / seg.s) + 1);
          cursorLine = li; typing = true; found = true;
          break;
        }
        local -= typeTime;
        text += seg.t;
        const pause = seg.p || 0;
        if (local < pause) { cursorLine = li; found = true; break; }
        local -= pause;
      }
      shown.push(text);
    });
    return { box, shown, cursorLine, typing, boxT: t - box.start };
  }
  const CALM_THRESHOLD = SMILE_THRESHOLD - 0.15;
  const CALM_TICKS_TO_ARM = 30;

  const Sound = createSound();
  Sound.ensure();
  // Browsers only allow sound after a click, key press or tap on the page (a blink doesn't count).
  // Listen to every kind, including touchend/click which is what iPhone Safari requires.
  ["pointerdown", "pointerup", "mousedown", "click", "keydown", "keyup", "touchstart", "touchend"]
    .forEach(ev => window.addEventListener(ev, () => Sound.ensure(), { passive: true, capture: true }));
  document.addEventListener("visibilitychange", () => { if (!document.hidden) Sound.ensure(); });

  // ---------- Easing ----------
  const clamp01 = v => Math.max(0, Math.min(1, v));
  const easeInCubic = t => t * t * t;
  const easeOutCubic = t => 1 - Math.pow(1 - t, 3);
  const easeOutBack = t => { const c1 = 1.4, c3 = c1 + 1; return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2); };

  // ---------- Vision state ----------
  let landmarker = null;
  let visionStatus = "loading";   // loading | ready | error
  let lastVideoTime = -1;
  const faces = [
    { found: false, isBlinking: false, ear: 0.3, smileScore: 0 },
    { found: false, isBlinking: false, ear: 0.3, smileScore: 0 }
  ];

  // ---------- Game state ----------
  let playerMode = 1;             // 1 = Solo | 2 = 2P Co-Op (chosen automatically from faces seen)
  let state = "START";            // START | PLAYING | MP_INTRO | WARNING | TRANSFORMING | TANTRUM | GAMEOVER
  let seenFaces = 0;              // raw number of faces in the latest camera frame
  let twoFaceTicks = 0, oneFaceTicks = 0;
  let introTimer = 0, introReturn = "START";
  let countdownTimer = 0;
  let pipeSpeed = PIPE_SPEED, spawnTimer = 1;
  let family, toasts, floaters, visitor;
  let hitLabels = [];                                // "… took the hit" labels that follow the bird
  let rockTicks = 0;
  let board = null, lastRank = null;          // global leaderboard (see "global leaderboard" below)                                // midlife-crisis rock music countdown   // life stages (see "Life stages" below)
  let birds, pipes, particles, tick, score, deathTime;
  let rescue = { active: false, rescuerIdx: -1, victimIdx: -1, timer: 0, castAnim: 0 };
  let isMonster = false;
  let transformTimer = 0;
  let pipeAnimScale = 1;
  let pipeTheme = "DAY";
  let skyNightAlpha = 0;
  let screenShake = 0;
  let tantrumTimer = 0;
  let tantrumPhase = "FLY_OUT";
  let tantrumBirdIdx = 0;
  let warnTimer = 0;
  let warnBirdIdx = 0;
  let smileArmed = false;
  let calmTicks = 0;
  let best = 0;
  try { best = Number(localStorage.getItem("blinkBirdBest")) || 0; } catch (e) {}
  let groundOffset = 0;

  const stars = Array.from({ length: 80 }, () => ({
    x: Math.random(),                 // fraction of the width, so it survives resizing
    y: Math.random() * (VH - GROUND_H - 40),
    r: Math.random() * 1.6 + 0.5,
    t: Math.random() * Math.PI * 2
  }));

  function birdHomeX(i) { return Math.round(Math.max(100, Math.min(VW * 0.22, 240))) - i * 28; }
  resizeHooks.push(() => {
    if (!birds) return;
    birds.forEach((b, i) => { b.homeX = birdHomeX(i); if (state === "START") b.x = b.homeX; });
  });

  function createBirds() {
    const p1 = {
      id: 0, name: "P1", x: birdHomeX(0), homeX: birdHomeX(0), y: 245, vy: 0, r: 15,
      color: "#f7d51d", wingColor: "#f0a30a",
      monsterBody: "#3b0a2a", monsterStroke: "#ff2a6d", monsterHorn: "#d90429",
      status: "ALIVE", ghost: 0, stage: 0, members: [], trail: []
    };
    const p2 = {
      id: 1, name: "P2", x: birdHomeX(1), homeX: birdHomeX(1), y: 285, vy: 0, r: 15,
      color: "#4cc9f0", wingColor: "#4361ee",
      monsterBody: "#1d1145", monsterStroke: "#00f5d4", monsterHorn: "#7209b7",
      status: "ALIVE", ghost: 0, stage: 0, members: [], trail: []
    };
    birds = playerMode === 1 ? [p1] : [p1, p2];
    rescue = { active: false, rescuerIdx: -1, victimIdx: -1, timer: 0, castAnim: 0 };
  }

  function reset() {
    createBirds();
    resetFamily();
    pipes = [];
    particles = [];
    tick = 0;
    rockTicks = 0;
    lastRank = null;
    pipeSpeed = PIPE_SPEED;
    spawnTimer = 1;               // first pipe slides in right away instead of after ~2s
    score = 0;
    isMonster = false;
    transformTimer = 0;
    pipeAnimScale = 1;
    pipeTheme = "DAY";
    skyNightAlpha = 0;
    screenShake = 0;
    tantrumTimer = 0;
    tantrumBirdIdx = 0;
    warnTimer = 0;
    warnBirdIdx = 0;
    smileArmed = false;
    calmTicks = 0;
  }
  reset();

  // src: "blink" (camera) | "key" | "click". Keyboard and mouse always work; blinks are
  // reflexes, so on the home screen they don't start a run (thumbs up does).
  function flap(playerIdx = 0, src = "key") {
    if (state === "CALIBRATE") {                          // blink to leave the results screen
      if (calib && calib.phase === "results" && calib.t > 90) endCalibration();
      return;
    }
    if (lobby.open) return;                                   // nothing runs behind the online-race window
    if (state === "START" && intro) return;                   // the how-to-play cards are up
    if (state === "START" && src === "blink" && !handsFailed) return;
    if (state === "START" && omenu) return;                   // the online menu is open
    if (net.connected && state === "START") { setReady(); return; }   // online: "I'm ready"
    if (net.connected && state === "GAMEOVER") { if (handsFailed) restartRun(); return; }
    if (state === "START") {
      startRun();
    } else if (state === "PLAYING") {
      const targetIdx = playerMode === 1 ? 0 : playerIdx;
      const b = birds[targetIdx];
      if (b && b.status === "ALIVE") {
        b.vy = FLAP_STRENGTH;
        if (net.racing) netSend({ type: "fl", y: Math.round(b.y * 10) / 10, vy: FLAP_STRENGTH, dist: Math.round(localDist), tk: raceTick });
        Sound.fx.flap(targetIdx);
      }
    } else if (state === "GAMEOVER") {
      // Blinking is a reflex, so it no longer restarts: :thumb: does (blink only if hand tracking is unavailable)
      if (handsFailed) restartRun();
    }
  }

  let tipShown = false;
  function startRun() {
    reset();
    seedPipes();
    state = "PLAYING";
    birds.forEach(b => { b.vy = FLAP_STRENGTH; });
    Sound.fx.start();
    if (!tipShown && hands && !handsFailed) { tipShown = true; toast(":palm: Show your palm any time to pause", "#cde"); }
  }

  function restartRun() {
    if (state !== "GAMEOVER" || performance.now() - deathTime < RESTART_COOLDOWN) return;
    if (net.connected) { setReady(); return; }
    if (playerMode === 2 && visionStatus === "ready" && oneFaceTicks >= LEAVE_TICKS) playerMode = 1;
    reset();
    seedPipes();
    state = "PLAYING";
    birds.forEach(b => { b.vy = FLAP_STRENGTH; });
    Sound.fx.start();
  }

  // :palm: pause / :thumb: resume (not in online races: your rival can't pause)
  function pauseGame() {
    if (state !== "PLAYING") return;
    if (net.racing) { toast(":pause: Can't pause an online race", "#ffb3c6"); return; }
    state = "PAUSED";
    Sound.fx.uiClick();
  }
  function resumeGame() {
    if (state !== "PAUSED") return;
    birds.forEach(b => { if (b.status === "ALIVE") b.vy = 0; });
    state = "COUNTDOWN";
    countdownTimer = 0;
    Sound.fx.countBeep(false);
  }

  function gameOver() {
    if (state !== "PLAYING") return;
    state = "GAMEOVER";
    deathTime = performance.now();
    screenShake = Math.max(screenShake, 10);
    Sound.fx.crash();
    Sound.fx.gameOver(isMonster);
    if (net.racing) { net.myDead = true; netSend({ type: "dead", score }); }
    postScore();
    if (score > best) {
      best = score;
      try { localStorage.setItem("blinkBirdBest", best); } catch (e) {}
    }
  }

  function handleBirdHit(victimIdx) {
    if (state !== "PLAYING") return;
    const otherIdx = victimIdx === 0 ? 1 : 0;
    const rescuer = birds[otherIdx];
    const victim = birds[victimIdx];
    const teammateCanCatch = playerMode === 2 && rescuer && rescuer.status === "ALIVE";

    // Nobody to catch you: the latest life upgrade takes the hit instead (if you have one)
    if (!teammateCanCatch) {
      if (victim.stage > 0) sacrifice(victimIdx);
      else gameOver();
      return;
    }

    // Cast out the rescue net and tether the downed bird!
    victim.status = "NETTED";
    victim.vy = 0;
    rescue = {
      active: true,
      rescuerIdx: otherIdx,
      victimIdx: victimIdx,
      timer: 0,
      castAnim: 0
    };
    screenShake = Math.max(screenShake, 9);
    spawnDebris(victim.x, victim.y, 18, ["#ffffff", "#00f5d4", victim.color]);
    Sound.fx.hit();
    Sound.fx.net();
  }

  function spawnDebris(x, y, count, colors) {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const s = Math.random() * 7 + 2;
      particles.push({
        x, y,
        vx: Math.cos(a) * s,
        vy: Math.sin(a) * s - 2.5,
        size: Math.random() * 9 + 4,
        rot: Math.random() * Math.PI,
        vr: (Math.random() - 0.5) * 0.4,
        color: colors[i % colors.length],
        life: 60
      });
    }
  }

  function triggerSmile(playerIdx = 0) {
    if (isMonster || state !== "PLAYING" || lobby.open) return;
    const idx = (birds[playerIdx] && birds[playerIdx].status === "ALIVE")
      ? playerIdx
      : Math.max(0, birds.findIndex(b => b.status === "ALIVE"));
    warnBirdIdx = idx;
    state = "WARNING";
    warnTimer = 0;
    lastTyped = -1;
    Sound.fx.recordScratch();
    birds.forEach(b => { b.vy = 0; });
  }

  function startTransformation() {
    state = "TRANSFORMING";
    transformTimer = 0;
    Sound.fx.transform(TRANSFORM_DURATION / 60, BURST_FRAME / 60);
    screenShake = 8;
    birds.forEach(b => { b.vy = 0; });
  }

  // A second player showed up: switch to co-op and pause for the intro dialogue
  function goMultiplayer() {
    if (playerMode === 2) return;
    // Solo progress in solo terms, before the rules switch to co-op
    const soloStage = birds && birds[0] ? (birds[0].stage || 0) : 0;
    const hadLover = soloStage >= 1;
    playerMode = 2;
    faces[1].isBlinking = false;
    introReturn = state;
    introTimer = 0;
    if (state === "START") {
      createBirds();
    } else if (state === "PLAYING") {
      // P2 drops in next to P1 mid-run, briefly invulnerable
      const p1 = birds[0];
      createBirds();
      birds[0] = p1;
      const p2 = birds[1];
      p2.y = Math.max(90, Math.min(VH - GROUND_H - 90, p1.y + 40));
      p2.ghost = GHOST_TICKS;
      // Co-op has no built-in romance: P1 keeps everything after the lover & wedding
      p1.stage = Math.max(0, soloStage - 2);
      syncMembers(p1, !hadLover);
      if (hadLover) { toast(":heartBroken: Your lover saw your new buddy and flew off", "#ff8fab"); Sound.fx.slideAway(); }
      Sound.fx.dropIn();
    }
    // GAMEOVER: the next round simply starts with two birds
    state = "MP_INTRO";
    lastTyped = -1;
    Sound.fx.join();
  }

  function endMultiplayerIntro() {
    state = introReturn;
    if (state === "PLAYING") birds.forEach(b => { if (b.status === "ALIVE") b.vy = -2.5; });
  }

  // One blip per typed character; a dark hit when the ominous box appears
  let lastTyped = -1, lastBoxStart = -1;
  function typeSounds(d, style) {
    const typed = d.shown.join("");
    const key = d.box.start * 1000 + typed.length;
    if (d.box.start !== lastBoxStart) {
      lastBoxStart = d.box.start;
      if (d.box.crashout) Sound.fx.roar();
      else if (d.box.ominous) Sound.fx.ominousHit();
    }
    if (key !== lastTyped) {
      const ch = typed[typed.length - 1];
      if (lastTyped !== -1 && ch && ch !== " ") Sound.fx.blip(style || (d.box.crashout ? "crash" : d.box.ominous ? "ominous" : "normal"));
      lastTyped = key;
    }
  }

  function makePipe(x, grow) {
    const gap = (isMonster ? HARD_GAP : PIPE_GAP) + (family && anyOld() ? ELDER_GAP_BONUS : 0);
    const minTop = 60;
    const maxTop = VH - GROUND_H - gap - 60;
    const top = Math.floor(pipeRng() * (maxTop - minTop + 1)) + minTop;   // seeded in online races
    return { x, top, gap, grow, passed: false };
  }

  // At the start of a run, the first pipes grow up out of the ground already on screen,
  // so the first one reaches you in ~3s on any screen width instead of crossing the whole screen
  function seedPipes() {
    const spacing = PIPE_INTERVAL * PIPE_SPEED;
    let x = Math.min(VW, birdHomeX(0) + 520);
    let sprouted = 0;
    while (x < VW) { pipes.push(makePipe(x, 0)); x += spacing; sprouted++; }
    if (sprouted) Sound.fx.sprout(sprouted);
    spawnTimer = Math.max(1, Math.round((x - VW) / PIPE_SPEED));
  }

  // ---------- Life stages: every few pillars each bird's life moves on ----------
  // Solo: a love story. Co-op: two buddies who each raise chicks and grow old together
  // (romance in co-op only happens if the players make a heart with their hands).
  const SOLO_SEQ = ["lover", "wedding", "eggs", "hatch", "lessons", "shades", "old"];
  const COOP_SEQ = ["eggs", "hatch", "lessons", "shades", "old"];
  const SOLO_AT = [7, 10, 12, 16, 20, 25, 30];
  const COOP_AT = [12, 16, 20, 25, 30];
  const ELDER_GAP_BONUS = 14;         // old & wise: wider gaps
  const TOAST_TICKS = 170;
  const ICON = { lover: ":hearts:", wedding: ":ring:", eggs: ":egg:", hatch: ":hatch:", lessons: ":wing:", shades: ":shades:", old: ":glasses:", grand: ":chick:" };

  const seqFor = () => (playerMode === 2 ? COOP_SEQ : SOLO_SEQ);
  const maxStage = () => seqFor().length;          // life stops at old age (no grandkids)
  function itemsOf(b) {
    const seq = seqFor(), out = [];
    for (let k = 0; k < (b.stage || 0); k++) out.push(seq[Math.min(k, seq.length - 1)]);
    return out;
  }
  const has = (b, it) => itemsOf(b).includes(it);
  const grandCount = b => { const n = itemsOf(b).filter(i => i === "grand").length; return n ? n + 1 : 0; };
  const eggsShowing = b => has(b, "eggs") && !has(b, "hatch");
  const isOld = b => has(b, "old");
  const nestDrop = b => (eggsShowing(b) ? 16 : 0);      // the egg nest hangs below you
  const anyOld = () => !!(birds && birds.some(isOld));
  const isLifeMilestone = n => (playerMode === 2 ? COOP_AT : SOLO_AT).includes(n);
  const carrier = () => birds.find(b => b.status === "ALIVE") || birds[0];

  function resetFamily() {
    family = { fled: false, inLove: false };
    toasts = []; floaters = []; visitor = null; hitLabels = [];
    if (birds) birds.forEach(b => { b.stage = 0; b.members = []; b.trail = []; });
  }

  function toast(text, color = "#fff") { toasts.push({ text, color, t: 0 }); if (toasts.length > 2) toasts.shift(); }

  function gainText(item, b) {
    switch (item) {
      case "lover": return family.fled ? ":heartDark: Finally, someone who gets you!" : ":hearts: Found a lover!";
      case "wedding": return ":ring: Just married!";
      case "eggs": return ":egg: Eggs on the way! (the nest sticks out)";
      case "hatch": return ":hatch: The eggs hatched!";
      case "lessons": return ":wing: Flying lessons!";
      case "shades": return ":shades: Midlife crisis!";
      case "old": return playerMode === 2 ? ":glasses: Growing old together, buddies! (wider gaps)" : ":glasses: Old & wise: wider gaps";
      default: return grandCount(b) === 2 ? ":chick: Grandkids!" : ":chick: Another grandchick!";
    }
  }
  function lossOf(item) {
    return {
      lover: ["heartBroken", "Lover took the hit"],
      wedding: ["ring", "Marriage took the hit"],
      eggs: ["friedEgg", "Eggs took the hit"],
      hatch: ["egg", "Chicks went back in their eggs"],
      lessons: ["feather", "Flying lessons cancelled"],
      shades: ["shades", "Shades took the hit"],
      old: ["glasses", "Glasses took the hit"],
      grand: ["chick", "A grandchick took the hit"]
    }[item];
  }

  function wantedMembers(b) {
    const list = [];
    if (playerMode === 1 && has(b, "lover")) list.push("lover");
    if (has(b, "hatch")) list.push("chick", "chick", "chick");
    for (let i = 0; i < grandCount(b); i++) list.push("grand");
    return list;
  }
  function syncMembers(b, quiet) {
    if (!b.members) b.members = [];
    const pool = b.members.slice(), next = [];
    for (const kind of wantedMembers(b)) {
      const i = pool.findIndex(m => m.kind === kind);
      if (i >= 0) next.push(pool.splice(i, 1)[0]);
      else next.push({
        kind,
        x: kind === "chick" ? b.x : VW + 30 + next.length * 14,    // chicks pop out of the nest; others fly in
        y: kind === "chick" ? b.y + b.r + 12 : b.y - 60,
        flap: Math.random() * 6
      });
    }
    if (!quiet) pool.forEach(m => floaters.push({ text: m.kind === "lover" ? ":heartBroken:" : ":chick:", x: m.x, y: m.y, vx: -1, vy: -2.4, life: 60, size: 20 }));
    b.members = next;
  }

  function lifeMilestone() {
    const c = carrier();
    // Solo, smiled before finding love: the first suitor takes one look at the horns and bolts
    if (playerMode === 1 && isMonster && !birds[0].stage && !family.fled) {
      family.fled = true;
      visitor = { x: VW + 30, y: c.y - 70, t: 0 };
      toast(`Pillar ${score} · :heartBroken: One look at the horns and they flew off`, "#ff8fab");
      Sound.fx.flee();
      return;
    }
    const gained = [];
    birds.forEach(b => {
      if ((b.stage || 0) >= maxStage()) return;
      b.stage = (b.stage || 0) + 1;
      const item = itemsOf(b)[b.stage - 1];
      gained.push([b, item]);
      syncMembers(b);
      if (item === "lover") for (let i = 0; i < 6; i++) floaters.push({ text: isMonster ? ":heartDark:" : ":hearts:", x: b.x + (Math.random() - 0.5) * 60, y: b.y, vx: (Math.random() - 0.5) * 1.5, vy: -1.5 - Math.random(), life: 70, size: 16 });
      if (item === "wedding") spawnDebris(b.x, b.y - 20, 34, ["#ff8fab", "#ffd166", "#06d6a0", "#4cc9f0", "#ffffff"]);
      if (item === "hatch") spawnDebris(b.x, b.y + b.r + 12, 16, ["#fff4dc", "#f1e3c6", "#ffe066"]);
    });
    if (!gained.length) return;
    if (gained.some(g => g[1] === "shades")) rockTicks = 60 * 12;
    let text;
    if (playerMode === 1) text = gainText(gained[0][1], gained[0][0]);
    else if (gained.length === 2 && gained[0][1] === gained[1][1])
      text = gained[0][1] === "old" ? gainText("old") : "Both: " + gainText(gained[0][1], gained[0][0]);
    else text = gained.map(([b, it]) => `${b.name}: ${gainText(it, b)}`).join("  ·  ");
    toast(`Pillar ${score} · ${text}`, gained.some(g => g[1] === "shades") ? "#ffd166" : "#fff");
    const FX = { lover: "love", wedding: "bells", eggs: "plop", hatch: "hatch", lessons: "cheeps", shades: "riff", old: "creak", grand: "cheeps" };
    Sound.fx[FX[gained[gained.length - 1][1]]]();
  }

  // A crash costs that bird's most recent life upgrade instead of the run
  function sacrifice(idx) {
    const b = birds[idx];
    const item = itemsOf(b)[b.stage - 1];
    b.stage--;
    const [icon, text] = lossOf(item);
    hitLabels = hitLabels.filter(h => h.bird !== b);         // one label per bird
    hitLabels.push({ bird: b, icon, text, left: b.stage, t: 0 });
    floaters.push({ text: `:${icon}:`, x: b.x, y: b.y - 10, vx: -1.4, vy: -2.6, life: 75, size: 26 });
    spawnDebris(b.x, b.y, 22, ["#ff8fab", "#ffffff", "#ffd6e0", b.color]);
    syncMembers(b, true);
    // survive: glide into the nearest gap, briefly invulnerable
    b.ghost = GHOST_TICKS;
    b.glideTo = safeGapY(b);
    b.glide = 16;
    b.vy = 0;
    screenShake = Math.max(screenShake, 10);
    Sound.fx.sacrifice();
    setTimeout(() => Sound.fx.whoosh(), 250);
    if (b.stage === 0) Sound.fx.lastLife();
  }

  // Co-op romance: only when someone makes a heart with their hands
  function fallInLove(kind) {
    if (playerMode !== 2 || family.inLove) return;
    family.inLove = true;
    const label = { hand: "Hand heart", finger: "Finger heart :heartHands:", palm: "Palm heart" }[kind] || "Heart";
    toast(`:heartHands: ${label} spotted! P1 + P2 fell in love!`, "#ff8fab");
    Sound.fx.love();
    setTimeout(() => Sound.fx.bells(), 450);
    const mx = (birds[0].x + (birds[1] ? birds[1].x : birds[0].x)) / 2;
    const my = (birds[0].y + (birds[1] ? birds[1].y : birds[0].y)) / 2;
    for (let i = 0; i < 12; i++) floaters.push({ text: isMonster ? ":heartDark:" : ":hearts:", x: mx + (Math.random() - 0.5) * 80, y: my, vx: (Math.random() - 0.5) * 2, vy: -1.2 - Math.random() * 1.5, life: 80, size: 14 + Math.random() * 8 });
    spawnDebris(mx, my, 24, ["#ff8fab", "#ffd6e0", "#ffffff", "#ff5c8a"]);
  }

  function updateFamily() {
    if (!birds || !birds.length) return;
    const leftX = Math.min(...birds.map(b => b.x));
    birds.forEach((b, bi) => {
      if (!b.trail) b.trail = [];
      if (state === "PLAYING" || state === "COUNTDOWN") { b.trail.unshift(b.y); if (b.trail.length > 160) b.trail.length = 160; }
      const members = b.members || [];
      const n = members.length;
      const startX = (playerMode === 2 ? leftX : b.x) - (bi === 1 ? 12 : 0);
      const spacing = Math.min(26, Math.max(10, (startX - 14) / (n + 0.5)));
      const lessons = has(b, "lessons");
      members.forEach((m, k) => {
        const tx = startX - spacing * (k + 1) - (m.kind === "lover" ? 8 : 0);
        const ty = (b.trail[(k + 1) * 6] ?? b.y) + (m.kind === "lover" ? 3 : 9);
        m.x += (tx - m.x) * 0.12;
        m.y += (Math.max(20, Math.min(VH - GROUND_H - 10, ty)) - m.y) * 0.18;
        m.flap += m.kind === "lover" || lessons ? 0.55 : 0.15;
        m.lessons = lessons;
      });
    });
    if (state === "PLAYING" && tick % 150 === 75 && Math.random() < 0.6 && birds.some(b => has(b, "hatch"))) Sound.fx.chirpAmbient();
    if (state === "PLAYING" && tick % 45 === 0) {
      const lover = playerMode === 1 && (birds[0].members || []).find(m => m.kind === "lover");
      if (lover) floaters.push({ text: isMonster ? ":heartDark:" : ":heart:", x: lover.x, y: lover.y - 12, vx: 0, vy: -0.8, life: 50, size: 13 });
      else if (playerMode === 2 && family.inLove && birds[1]) floaters.push({ text: isMonster ? ":heartDark:" : ":heart:", x: (birds[0].x + birds[1].x) / 2, y: (birds[0].y + birds[1].y) / 2 - 10, vx: 0, vy: -0.8, life: 50, size: 13 });
    }
    floaters.forEach(f => { f.x += f.vx; f.y += f.vy; f.vy += 0.02; f.life--; });
    floaters = floaters.filter(f => f.life > 0);
    toasts.forEach(t => t.t++);
    hitLabels.forEach(h => h.t++);
    hitLabels = hitLabels.filter(h => h.t < HIT_TICKS);
    toasts = toasts.filter(t => t.t < TOAST_TICKS);
    if (visitor) {
      const c = carrier();
      visitor.t++;
      if (visitor.t < 45) { visitor.x += (c.x + 75 - visitor.x) * 0.09; visitor.y += (c.y - 45 - visitor.y) * 0.09; }
      else if (visitor.t > 70) { visitor.x += (visitor.t - 70) * 0.45; visitor.y -= (visitor.t - 70) * 0.35; }
      if (visitor.t > 140) visitor = null;
    }
  }

  // ---- family drawing ----
  function drawMiniBird(x, y, kind, flap, opts = {}) {
    const r = kind === "lover" ? 12 : kind === "chick" ? 7 : 5.5;
    const monster = isMonster && !opts.normal;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(Math.sin(flap * 0.2) * 0.08);
    const blue = opts.blue && kind !== "lover";            // P2's babies take after P2
    const body = monster ? (kind === "lover" ? "#3b0a2a" : "#4a1d6e") : (kind === "lover" ? "#ff8fab" : blue ? (kind === "chick" ? "#8fd8f5" : "#c4ecfb") : kind === "chick" ? "#ffe066" : "#fff3a3");
    const wing = monster ? "#5c1040" : (kind === "lover" ? "#ff5c8a" : blue ? "#4361ee" : "#f4c430");
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = monster ? "#ff2a6d" : "#000";
    if (monster) {                                         // tiny horns
      ctx.fillStyle = "#d90429";
      ctx.beginPath();
      ctx.moveTo(-r * 0.5, -r * 0.8); ctx.lineTo(-r * 0.8, -r * 1.6); ctx.lineTo(-r * 0.1, -r * 0.95);
      ctx.moveTo(r * 0.2, -r * 0.95); ctx.lineTo(r * 0.5, -r * 1.65); ctx.lineTo(r * 0.7, -r * 0.7);
      ctx.fill();
    }
    ctx.fillStyle = body;
    ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    const flapAmp = kind === "lover" || opts.lessons ? 0.45 : 0.15;
    ctx.fillStyle = wing;
    ctx.beginPath(); ctx.ellipse(-r * 0.3, Math.sin(flap) * r * flapAmp, r * 0.55, r * 0.35, 0.3, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    ctx.fillStyle = monster ? "#ffbe0b" : "#fff";
    ctx.beginPath(); ctx.arc(r * 0.4, -r * 0.3, r * 0.34, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = monster ? "#d90429" : "#000";
    ctx.beginPath(); ctx.arc(r * 0.48, -r * 0.3, r * 0.16, 0, Math.PI * 2); ctx.fill();
    if (kind === "lover" && !monster) {                    // lashes
      ctx.strokeStyle = "#000"; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(r * 0.3, -r * 0.62); ctx.lineTo(r * 0.2, -r * 0.85); ctx.moveTo(r * 0.5, -r * 0.62); ctx.lineTo(r * 0.55, -r * 0.88); ctx.stroke();
    }
    ctx.fillStyle = "#f25c19";
    ctx.beginPath(); ctx.moveTo(r * 0.75, -r * 0.05); ctx.lineTo(r * 1.35, r * 0.15); ctx.lineTo(r * 0.75, r * 0.35); ctx.closePath(); ctx.fill();
    if (kind === "lover" && opts.veil) {                   // wedding veil
      ctx.fillStyle = "rgba(255,255,255,0.75)";
      ctx.strokeStyle = "rgba(200,200,220,0.9)"; ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(-r * 0.1, -r * 1.05);
      ctx.quadraticCurveTo(-r * 1.1, -r * 0.9, -r * 1.6, r * 0.7);
      ctx.lineTo(-r * 0.7, r * 0.2);
      ctx.quadraticCurveTo(-r * 0.5, -r * 0.6, r * 0.3, -r * 0.95);
      ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.fillStyle = "#ffd166";
      ctx.beginPath(); ctx.arc(r * 0.05, -r * 1.05, 2.2, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
  }

  function drawNest(c) {
    const nx = c.x - 2, ny = c.y + c.r + 16;
    ctx.save();
    ctx.strokeStyle = "#6b4423"; ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(c.x - 7, c.y + c.r - 3); ctx.lineTo(nx - 11, ny - 5);
    ctx.moveTo(c.x + 5, c.y + c.r - 3); ctx.lineTo(nx + 11, ny - 5);
    ctx.stroke();
    const eggs = isMonster ? "#b388eb" : "#fff4dc";
    [[-7, -7], [7, -7], [0, -9]].forEach(([ex, ey]) => {
      ctx.fillStyle = eggs; ctx.strokeStyle = "#7a6a55"; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.ellipse(nx + ex, ny + ey, 4.5, 6, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      if (isMonster) { ctx.fillStyle = "#5c1040"; ctx.beginPath(); ctx.arc(nx + ex + 1, ny + ey - 1, 1.2, 0, Math.PI * 2); ctx.fill(); }
    });
    ctx.fillStyle = "#8b5a2b"; ctx.strokeStyle = "#5a3a1a"; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.ellipse(nx, ny - 4, 14, 9, 0, 0, Math.PI); ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.strokeStyle = "#c08a50"; ctx.lineWidth = 1;
    ctx.beginPath();
    for (let i = -10; i <= 10; i += 5) { ctx.moveTo(nx + i - 3, ny - 3); ctx.lineTo(nx + i + 3, ny + 2); }
    ctx.stroke();
    ctx.restore();
  }

  function drawFamily() {
    if (!family || !birds || !birds.length) return;
    birds.forEach((b, bi) => {
      if (eggsShowing(b)) drawNest(b);
      const veil = has(b, "wedding");
      (b.members || []).forEach(m => drawMiniBird(m.x, m.y, m.kind, m.flap, { lessons: m.lessons, veil, blue: playerMode === 2 && bi === 1 }));
    });
    if (visitor) {
      drawMiniBird(visitor.x, visitor.y, "lover", visitor.t * 0.6, { normal: true });
      if (visitor.t > 42 && visitor.t < 80) outlinedText("‼", visitor.x, visitor.y - 18, "900 20px sans-serif", "#ff2a6d");
    }
  }

  // Accessories on the main bird(s): wedding hat/veil, shades, reading glasses
  function drawAccessories(b, idx) {
    if (!family) return;
    const r = b.r;
    const hat = playerMode === 1 ? has(b, "wedding") : family.inLove && idx === 0;
    const veil = playerMode === 2 && family.inLove && idx === 1;
    if (veil) {
      ctx.fillStyle = "rgba(255,255,255,0.78)"; ctx.strokeStyle = "rgba(200,200,220,0.9)"; ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(-2, -r - 1);
      ctx.quadraticCurveTo(-r * 1.2, -r, -r * 1.7, r * 0.7);
      ctx.lineTo(-r * 0.8, r * 0.2);
      ctx.quadraticCurveTo(-r * 0.5, -r * 0.6, 5, -r);
      ctx.closePath(); ctx.fill(); ctx.stroke();
    }
    if (hat) {
      const hy = isMonster ? -r - 4 : -r + 1;
      ctx.fillStyle = "#111";
      ctx.fillRect(-7, hy - 12, 14, 12);
      ctx.fillRect(-10, hy - 1, 20, 3);
      ctx.fillStyle = "#d90429";
      ctx.fillRect(-7, hy - 4, 14, 2.5);
    }
    if (isOld(b)) {                                     // reading glasses
      ctx.strokeStyle = "#333"; ctx.lineWidth = 1.6;
      ctx.beginPath(); ctx.arc(7, -5, 5.5, 0, Math.PI * 2); ctx.moveTo(1.5, -5); ctx.lineTo(-6, -7); ctx.stroke();
    } else if (has(b, "shades")) {                      // midlife shades
      ctx.fillStyle = "#111";
      ctx.beginPath(); ctx.ellipse(7.5, -5, 6.8, 4.6, 0, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = "#111"; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(1, -6); ctx.lineTo(-7, -7.5); ctx.stroke();
      ctx.strokeStyle = "rgba(255,255,255,0.7)"; ctx.lineWidth = 1.2;
      ctx.beginPath(); ctx.moveTo(4.5, -7); ctx.lineTo(7, -4.5); ctx.stroke();
    }
  }

  function drawFloaters() {
    ctx.save();
    ctx.textAlign = "center";
    floaters.forEach(f => {
      ctx.globalAlpha = Math.min(1, f.life / 25);
      ctx.font = `${f.size}px sans-serif`;
      const m = /^:([a-zA-Z]+):$/.exec(f.text);
      if (m) drawIcon(ctx, m[1], f.x, f.y - f.size * 0.35, f.size);
      else ctx.fillText(f.text, f.x, f.y);
    });
    ctx.restore();
  }

  function drawLifeHud() {
    // Top-left: every icon is an extra life; the rightmost one (pulsing) is lost first
    ctx.save();
    ctx.textAlign = "left";
    ctx.lineWidth = 3; ctx.lineJoin = "round"; ctx.strokeStyle = "#000";
    const rows = playerMode === 2 ? birds.map(b => [b.name, b]) : [["LIVES", birds[0]]];
    let y = 26;
    rows.forEach(([label, b]) => {
      const items = itemsOf(b);
      if (!items.length && playerMode === 1) return;
      ctx.font = "bold 12px sans-serif";
      ctx.strokeText(label, 14, y); ctx.fillStyle = playerMode === 2 ? b.color : "#fff"; ctx.fillText(label, 14, y);
      ctx.font = "16px sans-serif";
      let x = playerMode === 2 ? 40 : 60;
      if (!items.length) { ctx.globalAlpha = 0.6; ctx.fillStyle = "#fff"; ctx.font = "11px sans-serif"; ctx.fillText("no extra lives yet", x, y); ctx.globalAlpha = 1; }
      items.forEach((it, i) => {
        ctx.globalAlpha = i === items.length - 1 ? 0.75 + 0.25 * Math.sin(performance.now() / 200) : 1;
        drawIcon(ctx, ICON[it].slice(1, -1), x + 8, y - 4, 17);
        x += 21;
      });
      ctx.globalAlpha = 1;
      y += 24;
    });
    if (playerMode === 2 && family.inLove) drawRichText(ctx, ":hearts: in love", 14, y + 2, { font: "bold 13px sans-serif", align: "left" });
    ctx.restore();
  }

  // "Lover took the hit · 3 lives left", in a small card just under the bird that crashed
  const HIT_TICKS = 150;
  function drawHitLabels() {
    const placed = [];                                   // co-op: stack cards instead of overlapping
    hitLabels.forEach(h => {
      const b = h.bird;
      const a = Math.min(1, h.t / 8, (HIT_TICKS - h.t) / 20);
      const sub = h.left > 0 ? `${h.left} ${h.left === 1 ? "life" : "lives"} left` : "last life!";
      ctx.save();
      ctx.globalAlpha = a;
      ctx.font = "600 13px sans-serif";
      const tw = ctx.measureText(h.text).width;
      ctx.font = "600 11px sans-serif";
      const sw = ctx.measureText(sub).width;
      const w = 30 + tw + 12 + sw + 14, hgt = 26;
      ctx.lineJoin = "round";
      const x = Math.max(8, Math.min(VW - w - 8, b.x - w / 2));
      const floor = VH - GROUND_H - hgt - 6;
      let y = Math.min(floor, b.y + b.r + 16 + (1 - Math.min(1, h.t / 10)) * 6);
      const hits = r => x < r.x + r.w && x + w > r.x && y < r.y + r.h + 6 && y + hgt + 6 > r.y;
      for (let guard = 0; guard < 4 && placed.some(hits); guard++) {
        const r = placed.find(hits);
        y = r.y + r.h + 6 <= floor ? r.y + r.h + 6 : r.y - hgt - 6;
      }
      placed.push({ x, y, w, h: hgt });
      ctx.fillStyle = "rgba(14,20,36,0.88)";
      ctx.strokeStyle = "rgba(255,255,255,0.22)";
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.roundRect(x, y, w, hgt, 8); ctx.fill(); ctx.stroke();
      // accent bar: the player's colour in co-op so you can tell whose card it is
      ctx.fillStyle = playerMode === 2 ? b.color : (h.left > 0 ? "#ff8fab" : "#ff5c8a");
      ctx.beginPath(); ctx.roundRect(x, y, 3, hgt, [8, 0, 0, 8]); ctx.fill();
      drawIcon(ctx, h.icon, x + 17, y + hgt / 2, 15);
      ctx.textAlign = "left"; ctx.textBaseline = "middle";
      ctx.fillStyle = "#f2f5fa"; ctx.font = "600 13px sans-serif";
      ctx.fillText(h.text, x + 30, y + hgt / 2 + 0.5);
      ctx.fillStyle = h.left > 0 ? "#9fb0c8" : "#ff8fab"; ctx.font = "600 11px sans-serif";
      ctx.fillText(sub, x + 30 + tw + 12, y + hgt / 2 + 0.5);
      ctx.restore();
    });
  }

  function drawToasts() {
    toasts.forEach((t, i) => {
      const y = 160 + (toasts.length - 1 - i) * 34;
      const a = Math.min(1, (TOAST_TICKS - t.t) / 25);
      const pop = easeOutBack(clamp01(t.t / 12));
      ctx.save();
      ctx.globalAlpha = a;
      ctx.translate(VW / 2, y);
      ctx.font = "bold 16px sans-serif";
      const w = measureRich(ctx, t.text, "bold 16px sans-serif") + 30;
      const fit = Math.min(1, (VW - 20) / w);            // shrink long co-op messages on narrow screens
      ctx.scale(pop * fit, pop * fit);
      ctx.fillStyle = "rgba(0,0,0,0.55)";
      ctx.beginPath(); ctx.roundRect(-w / 2, -20, w, 30, 15); ctx.fill();
      drawRichText(ctx, t.text, 0, 0, { font: "bold 16px sans-serif", color: t.color, outline: false });
      ctx.restore();
    });
  }

  // ---------- Heart gestures (co-op lover mode) ----------
  // A second MediaPipe model tracks up to 4 hands, only while in co-op and not yet in love.
  let hands = null, handsLoading = false, handsFailed = false, handFrame = 0, heartHold = 0, heartSeen = "";
  let ctrlHold = 0, ctrlSeen = "", ctrlCooldown = 0;
  let handsSeen = 0, gestureNow = "";            // live readout under the camera box
  // menus read the hand every camera frame (in-game: every other one), so holds there count double
  const holdNeed = g => (g === "palm" ? PALM_HOLD : CTRL_HOLD) * (state === "START" || state === "CALIBRATE" ? 2 : 1);
  const PALM_HOLD = 11;                          // ~0.75s: pausing should never happen by accident
  const CTRL_HOLD = 6;                           // ~0.4s of holding a :thumb: / :palm: before it counts
  const HEART_HOLD = 8;                          // detections in a row (~0.5s) before it counts
  async function loadHands() {
    if (hands || handsLoading) return;
    handsLoading = true;
    hands = await createHandTracker();
    if (!hands) handsFailed = true;              // fall back to blink-to-restart
  }

  // =====================================================================
  // Hands-free menus (the no keyboard, no mouse track)
  //   Home screen: swipe a hand left/right in the air to move the highlight,
  //   hold :thumb: to press it. Online race: Quick match / Create room /
  //   Join with code, where the code is 4 hand signs confirmed one at a time.
  // =====================================================================
  const swipe = createSwipeDetector();
  const nav = { idx: -1, idle: 0 };
  let omenu = null;          // { mode: "menu" | "waiting" | "code", status, code, entry }
  const NAV_IDLE = 480;      // ticks (~8s) before an untouched highlight fades away
  const SIGN_HOLD = 16;      // camera frames (~0.55s) a sign must be held before we ask about it
  const NAV_LABEL = {
    calib: () => faces[0].profile ? ":target: Recalibrate" : ":target: Calibrate", online: () => ":globe: Online race",
    sound: () => Sound.muted ? ":speakerOff: Sound off" : ":speaker: Sound on", leave: () => ":globe: Leave race",
    quick: () => ":swords: Quick match", create: () => ":link: Create room", join: () => ":palm: Join with code",
    back: () => "Back", cancel: () => "Cancel"
  };

  function navItems() {
    if (state !== "START" || lobby.open || handsFailed || intro) return [];
    if (omenu) {
      if (omenu.mode === "code") return [];
      if (omenu.mode === "waiting") return ["cancel"];
      return hasServer() ? ["quick", "create", "join", "back"] : ["create", "join", "back"];
    }
    return net.connected ? ["leave", "sound"] : ["calib", "online", "sound"];
  }

  // ---- How to play: cards shown while the page (camera + models) loads ----
  let intro = { i: 0, t: 0 };
  const INTRO_TICKS = 420;                         // ~7s per card, then it moves on by itself
  const INTRO = [
    { title: "Move around the menu",
      hands: ":point: Point a finger and flick it left or right to move the highlight",
      keys: "Mouse: click a button  ·  Keys: ← → arrows" },
    { title: "Press a button",
      hands: ":thumb: Hold a thumbs up to press the highlighted button",
      keys: "Mouse: click  ·  Keys: Enter" },
    { title: "Start, then blink to fly",
      hands: ":peace: Show a peace sign to start a run. Then every blink flaps!",
      keys: "Keys: Space to start and to flap  ·  Mouse: click" },
    { title: "Pause and resume",
      hands: ":palm: Show an open palm to pause  ·  :thumb: thumbs up to resume",
      keys: "Keys: P  ·  Mouse: click to resume" }
  ];
  function introStep(k) {
    if (!intro) return;
    const i = intro.i + k;
    if (i < 0) return;
    if (i >= INTRO.length) { endIntro(); return; }
    intro = { i, t: 0 };
    Sound.fx.blip();
  }
  function endIntro() { intro = null; nav.idx = -1; ctrlHold = 0; ctrlCooldown = 25; Sound.fx.uiClick(); }

  function drawIntro() {
    const c = INTRO[intro.i], cx = VW / 2, now = performance.now();
    const w = Math.min(560, VW - 24), h = 330, x = cx - w / 2, y = Math.max(70, VH / 2 - h / 2 - 20);
    ctx.save();
    ctx.fillStyle = "rgba(8,12,24,0.78)"; ctx.fillRect(-10, -10, VW + 20, VH + 20);
    ctx.shadowColor = "rgba(0,0,0,0.5)"; ctx.shadowBlur = 22; ctx.shadowOffsetY = 8;
    ctx.fillStyle = "#111829"; ctx.beginPath(); ctx.roundRect(x, y, w, h, 18); ctx.fill();
    ctx.shadowColor = "transparent";
    ctx.strokeStyle = "#00f5d4"; ctx.lineWidth = 2; ctx.stroke();
    drawRichText(ctx, "HOW TO PLAY", cx, y + 30, { font: "800 12px sans-serif", color: "#00f5d4", outline: false });
    drawRichText(ctx, c.title, cx, y + 60, { font: "800 24px sans-serif", color: "#eef2f8", outline: false });

    // little animated demo per card
    const dy = y + 130, T = now / 1000;
    if (intro.i === 0 || intro.i === 1) {
      const pw = 96, gap = 12, labels = ["Calibrate", "Online race", "Sound"];
      const sel = intro.i === 0 ? Math.floor(T / 1.1) % 3 : 1;
      labels.forEach((L, k) => {
        const px = cx - (3 * pw + 2 * gap) / 2 + k * (pw + gap);
        ctx.fillStyle = k === sel ? "#00f5d4" : "rgba(255,255,255,0.1)";
        ctx.beginPath(); ctx.roundRect(px, dy - 32, pw, 28, 14); ctx.fill();
        if (k === sel) { ctx.strokeStyle = "rgba(0,245,212,0.6)"; ctx.lineWidth = 3; ctx.beginPath(); ctx.roundRect(px - 4, dy - 36, pw + 8, 36, 18); ctx.stroke(); }
        drawRichText(ctx, L, px + pw / 2, dy - 13, { font: "bold 12px sans-serif", color: k === sel ? "#111" : "#cfd8e6", outline: false });
      });
      if (intro.i === 0) {
        const ph = (T % 1.1) / 1.1, fx = cx - 70 + Math.min(1, ph * 2.2) * 140;     // flick to the right, then repeat
        ctx.globalAlpha = ph < 0.6 ? 1 : 1 - (ph - 0.6) / 0.4;
        drawIcon(ctx, "point", fx, dy + 34, 40);
        ctx.globalAlpha = 1;
        drawRichText(ctx, "→", fx + 34, dy + 40, { font: "800 22px sans-serif", color: "#00f5d4", outline: false });
      } else {
        const p = (T % 1.6) / 1.2;
        drawIcon(ctx, "thumb", cx, dy + 34, 40);
        ctx.strokeStyle = "rgba(255,255,255,0.15)"; ctx.lineWidth = 4;
        ctx.beginPath(); ctx.arc(cx, dy + 34, 28, 0, Math.PI * 2); ctx.stroke();
        ctx.strokeStyle = "#00f5d4";
        ctx.beginPath(); ctx.arc(cx, dy + 34, 28, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.min(1, p)); ctx.stroke();
      }
    } else if (intro.i === 2) {
      drawIcon(ctx, "peace", cx - 110, dy + 4, 44);
      drawRichText(ctx, "→", cx - 55, dy + 12, { font: "800 24px sans-serif", color: "#9fb0c8", outline: false });
      const blink = (T % 0.9) < 0.15;
      const by = dy + 4 + (blink ? -10 : Math.sin(T * 4) * 3);
      ctx.save(); ctx.translate(cx + 10, by);
      ctx.fillStyle = "#f7d51d"; ctx.strokeStyle = "#000"; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(0, 0, 16, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.fillStyle = "#f0a30a"; ctx.beginPath(); ctx.ellipse(-6, blink ? -4 : 3, 8, 5, 0.3, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.fillStyle = "#fff"; ctx.beginPath(); ctx.arc(6, -5, 5, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.fillStyle = "#000"; ctx.beginPath(); ctx.arc(7.5, -4, 2.2, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = "#f25c19"; ctx.beginPath(); ctx.moveTo(12, 0); ctx.lineTo(22, 3); ctx.lineTo(12, 7); ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.restore();
      drawIcon(ctx, blink ? "eyeClosed" : "eye", cx + 90, dy + 4, 34);
      drawRichText(ctx, "blink = flap", cx + 90, dy + 40, { font: "bold 12px sans-serif", color: "#ffd166", outline: false });
    } else {
      const paused = (T % 3) < 1.5;
      drawIcon(ctx, paused ? "palm" : "thumb", cx - 60, dy + 4, 46);
      drawRichText(ctx, "→", cx, dy + 12, { font: "800 24px sans-serif", color: "#9fb0c8", outline: false });
      if (paused) drawIcon(ctx, "pause", cx + 60, dy + 4, 40);
      else { ctx.fillStyle = "#06d6a0"; ctx.strokeStyle = "#111"; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(cx + 46, dy - 14); ctx.lineTo(cx + 78, dy + 4); ctx.lineTo(cx + 46, dy + 22); ctx.closePath(); ctx.fill(); ctx.stroke(); }
      drawRichText(ctx, paused ? "paused" : "resume", cx + 60, dy + 44, { font: "bold 12px sans-serif", color: "#ffd166", outline: false });
    }

    drawRichText(ctx, c.hands, cx, y + 228, { font: "bold 15px sans-serif", color: "#eef2f8", outline: false, maxWidth: w - 30 });
    drawRichText(ctx, c.keys, cx, y + 254, { font: "13px sans-serif", color: "#9fb0c8", outline: false, maxWidth: w - 30 });
    // progress dots + how to move on
    INTRO.forEach((_, k) => {
      ctx.fillStyle = k === intro.i ? "#00f5d4" : "rgba(255,255,255,0.25)";
      ctx.beginPath(); ctx.arc(cx - (INTRO.length - 1) * 9 + k * 18, y + 284, k === intro.i ? 5 : 4, 0, Math.PI * 2); ctx.fill();
    });
    const bar = 1 - intro.t / INTRO_TICKS;
    ctx.fillStyle = "rgba(0,245,212,0.35)"; ctx.fillRect(x + 20, y + h - 4, (w - 40) * Math.max(0, bar), 2);
    drawRichText(ctx, ":point: flick or :thumb: / click / Space: next  ·  Esc: skip", cx, y + 312, { font: "12px sans-serif", color: "#9fb0c8", outline: false, maxWidth: w - 30 });
    ctx.restore();
  }

  function navMove(k) {
    const items = navItems();
    if (!items.length) return;
    nav.idx = nav.idx < 0 ? (k > 0 ? 0 : items.length - 1) : (nav.idx + k + items.length) % items.length;
    nav.idle = 0; ctrlHold = 0;
    Sound.fx.blip();
  }
  const PALETTE = ["fist", "point", "peace", "three", "palm", "thumbsUp"];
  function signPaletteRects() {
    const P = omenuBox(), size = 30, gap = 8, total = PALETTE.length * size + (PALETTE.length - 1) * gap;
    return PALETTE.map((_, i) => ({ x: VW / 2 - total / 2 + i * (size + gap), y: P.y + P.h - 40, w: size, h: size }));
  }
  function codeEntryAdd(id) {                      // a confirmed sign (or a typed / clicked letter)
    const e = omenu && omenu.entry;
    if (!e) return;
    e.seq.push(id); e.ask = ""; e.cand = ""; e.hold = 0; e.cooldown = 30;
    Sound.fx.score();
    if (e.seq.length === 4) {
      const code = e.seq.map(letterForSign).join("");
      omenu = { mode: "waiting", status: `Joining room ${code}…`, code };
      nav.idx = 0;
      connectRace("join", code, hasServer() ? "server" : "p2p");
    }
  }

  function openOnlineMenu(status = "") { omenu = { mode: "menu", status }; nav.idx = 0; nav.idle = 0; }
  function closeOnlineMenu() { omenu = null; nav.idx = 1; nav.idle = 0; }

  function activateNav(item) {
    Sound.fx.uiClick();
    nav.idle = 0;
    switch (item) {
      case "calib": nav.idx = -1; startCalibration(); break;
      case "online": openOnlineMenu(); break;
      case "sound": Sound.toggleMute(); break;
      case "leave": leaveRoom(); nav.idx = -1; break;
      case "quick": omenu = { mode: "waiting", status: "Looking for a rival…" }; nav.idx = 0; connectRace("quick", "", "server"); break;
      case "create": omenu = { mode: "waiting", status: "Opening a room…" }; nav.idx = 0; connectRace("create", "", hasServer() ? "server" : "p2p"); break;
      case "join": omenu = { mode: "code", entry: { seq: [], cand: "", hold: 0, ask: "", cooldown: 10 } }; swipe.reset(); break;
      case "back": closeOnlineMenu(); break;
      case "cancel": leaveRoom(true); openOnlineMenu(); break;
    }
  }

  // Swipes on the home screen + the room-code entry. Returns true when it owns the hands this frame.
  function handsFreeMenus(list) {
    if (state === "START" && intro) {               // the how-to cards: flick a finger to page through them
      const dir = swipe.update(list);
      if (dir) introStep(dir === "right" ? 1 : -1);
      return false;                                 // :thumb: still works (handled with the controls)
    }
    const items = navItems();
    const entering = state === "START" && omenu && omenu.mode === "code" && !lobby.open;
    if (!items.length && !entering) { swipe.reset(); return false; }
    const dir = swipe.update(list);
    if (!entering) {
      if (dir) navMove(dir === "right" ? 1 : -1);
      return false;
    }
    // ---- entering a code: show a sign, confirm it with a swipe ----
    const e = omenu.entry;
    if (e.cooldown > 0) e.cooldown--;
    if (e.ask) {
      if (dir === "right") {                              // yes
        codeEntryAdd(e.ask);
      } else if (dir === "left") {                        // no: show it again
        e.ask = ""; e.cand = ""; e.hold = 0; e.cooldown = 30;
        Sound.fx.boing();
      }
      return true;
    }
    if (dir === "left") {                                  // nothing being asked: swipe left = delete / back
      if (e.seq.length) { e.seq.pop(); e.cooldown = 10; Sound.fx.blip(); } else { openOnlineMenu(); nav.idx = 2; }
      return true;
    }
    if (dir) return true;
    const sg = e.cooldown ? "" : signGesture(list);
    if (sg && sg === e.cand) e.hold++;
    else { e.cand = sg; e.hold = sg ? 1 : 0; }
    if (e.hold >= SIGN_HOLD) { e.ask = sg; e.hold = 0; Sound.fx.blip(); }
    return true;
  }

  function navRect(item, i, items) {
    if (omenu) return omenuRects(items)[i];
    const B = startButtons();
    if (item === "calib") return B.calib;
    if (item === "online" || item === "leave") return B.online;
    if (item === "sound") return { x: 8, y: VH - GROUND_H / 2 - 13, w: 28, h: 30, round: true };
    return null;
  }

  function omenuBox() {
    const w = Math.min(440, VW - 24), h = 258;
    return { x: VW / 2 - w / 2, y: 178, w, h };
  }
  function omenuRects(items) {
    const P = omenuBox(), gap = 8;
    const w = Math.min(120, (P.w - 24 - gap * (items.length - 1)) / items.length), h = 34;
    const total = w * items.length + gap * (items.length - 1);
    return items.map((_, i) => ({ x: VW / 2 - total / 2 + i * (w + gap), y: P.y + (items.length === 1 ? P.h - 56 : 64), w, h }));
  }

  // glowing highlight around the selected button + how-to hint
  function drawNav() {
    if (state !== "START" || lobby.open || handsFailed || visionStatus !== "ready" || intro) return;
    if (omenu) drawOnlineMenu();
    const items = navItems();
    if (nav.idx >= items.length) nav.idx = items.length - 1;
    if (nav.idx >= 0 && items.length) {
      const r = navRect(items[nav.idx], nav.idx, items);
      if (r) {
        const pulse = 0.6 + 0.4 * Math.sin(performance.now() / 160);
        ctx.save();
        ctx.strokeStyle = `rgba(0,245,212,${pulse})`; ctx.lineWidth = 3.5;
        ctx.shadowColor = "#00f5d4"; ctx.shadowBlur = 14;
        ctx.beginPath();
        if (r.round) ctx.arc(r.x + r.w / 2, r.y + r.h / 2, 17, 0, Math.PI * 2);
        else ctx.roundRect(r.x - 4, r.y - 4, r.w + 8, r.h + 8, 19);
        ctx.stroke();
        ctx.restore();
        if (!omenu) {
        const below = r.round ? { x: r.x + 40, y: r.y + r.h / 2 + 4, align: "left" } : { x: r.x + r.w / 2, y: r.y + r.h + 20, align: "center" };
        drawRichText(ctx, ":thumb: hold to press", below.x, below.y, { font: "bold 11px sans-serif", color: "#00f5d4", align: below.align, lineWidth: 3 });
        }
      }
    }
    if (!omenu && hands && nav.idx < 0) {
      drawRichText(ctx, ":point: Point and swipe a finger to pick a button", VW / 2, 264, { font: "bold 12px sans-serif", color: "#fff", lineWidth: 3 });
    }
  }

  function drawOnlineMenu() {
    const P = omenuBox(), cx = VW / 2;
    ctx.save();
    ctx.shadowColor = "rgba(0,0,0,0.45)"; ctx.shadowBlur = 18; ctx.shadowOffsetY = 6;
    ctx.fillStyle = "#111829";
    ctx.beginPath(); ctx.roundRect(P.x, P.y, P.w, P.h, 16); ctx.fill();
    ctx.shadowColor = "transparent";
    ctx.strokeStyle = "#00f5d4"; ctx.lineWidth = 2; ctx.stroke();
    const title = omenu.mode === "code" ? ":palm: Enter the room code" : ":globe: Online race";
    drawRichText(ctx, title, cx, P.y + 34, { font: "800 20px sans-serif", color: "#eef2f8", outline: false });

    if (omenu.mode === "code") { drawCodeEntry(P); ctx.restore(); return; }

    const items = navItems();
    omenuRects(items).forEach((r, i) => {
      ctx.fillStyle = i === nav.idx ? "#00f5d4" : "rgba(255,255,255,0.1)";
      ctx.beginPath(); ctx.roundRect(r.x, r.y, r.w, r.h, 17); ctx.fill();
      drawRichText(ctx, NAV_LABEL[items[i]](), r.x + r.w / 2, r.y + 22, { font: "bold 13px sans-serif", color: i === nav.idx ? "#111" : "#eef2f8", outline: false, maxWidth: r.w - 10 });
    });

    if (omenu.mode === "waiting" && omenu.code) {
      // show the code as hand signs so a friend can copy it with their hand (or type the letters)
      const letters = omenu.code.split(""), size = 34, step = 74;
      letters.forEach((L, i) => {
        const x = cx - (letters.length - 1) * step / 2 + i * step, y = P.y + 82;
        ctx.fillStyle = "rgba(255,255,255,0.08)";
        ctx.beginPath(); ctx.roundRect(x - 30, y - 26, 60, 68, 10); ctx.fill();
        if (SIGNS[L]) drawIcon(ctx, SIGNS[L].id === "thumbsUp" ? "thumb" : SIGNS[L].id, x, y, size);
        drawRichText(ctx, `${L}`, x, y + 34, { font: "800 14px sans-serif", color: "#ffd166", outline: false });
      });
      drawRichText(ctx, "Your friend: Online race › Join with code, then copy these signs", cx, P.y + 140, { font: "12px sans-serif", color: "#9fb0c8", outline: false });
    }
    const status = omenu.status || (omenu.mode === "menu" ? ":point: Swipe a finger to choose · :thumb: hold to press" : "");
    if (status) drawRichText(ctx, status, cx, P.y + (omenu.mode === "waiting" && omenu.code ? 160 : 132), { font: "bold 14px sans-serif", color: "#ffd166", outline: false, maxWidth: P.w - 24 });
    ctx.restore();
  }

  function drawCodeEntry(P) {
    const e = omenu.entry, cx = VW / 2, step = 74;
    for (let i = 0; i < 4; i++) {
      const x = cx - 1.5 * step + i * step, y = P.y + 84;
      const cur = i === e.seq.length;
      ctx.fillStyle = cur ? "rgba(0,245,212,0.16)" : "rgba(255,255,255,0.07)";
      ctx.strokeStyle = cur ? "#00f5d4" : "rgba(255,255,255,0.25)"; ctx.lineWidth = cur ? 2 : 1;
      ctx.setLineDash(i < e.seq.length ? [] : [5, 4]);
      ctx.beginPath(); ctx.roundRect(x - 30, y - 28, 60, 60, 10); ctx.fill(); ctx.stroke();
      ctx.setLineDash([]);
      const id = e.seq[i] || (cur && e.ask);
      if (id) {
        ctx.globalAlpha = e.seq[i] ? 1 : 0.55;
        drawIcon(ctx, id === "thumbsUp" ? "thumb" : id, x, y + 2, 34);
        ctx.globalAlpha = 1;
      } else drawRichText(ctx, String(i + 1), x, y + 9, { font: "800 22px sans-serif", color: "rgba(255,255,255,0.3)", outline: false });
    }
    const name = id => (Object.values(SIGNS).find(v => v.id === id) || {}).name || id;
    if (e.ask) {
      // the confirmation dialogue
      const w = Math.min(360, P.w - 30), x = cx - w / 2, y = P.y + 128;
      ctx.fillStyle = "#0b1020"; ctx.strokeStyle = "#ffd166"; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.roundRect(x, y, w, 76, 12); ctx.fill(); ctx.stroke();
      drawRichText(ctx, `Are you showing :${e.ask === "thumbsUp" ? "thumb" : e.ask}: ${name(e.ask)}?`, cx, y + 30, { font: "bold 17px sans-serif", color: "#fff", outline: false, maxWidth: w - 20 });
      drawRichText(ctx, ":point: swipe a finger right = yes  ·  left = no", cx, y + 58, { font: "bold 13px sans-serif", color: "#ffd166", outline: false });
    } else {
      // the six signs (also clickable, or type F O V W P T)
      signPaletteRects().forEach((r, k) => {
        ctx.fillStyle = "rgba(255,255,255,0.08)";
        ctx.beginPath(); ctx.roundRect(r.x - 2, r.y - 2, r.w + 4, r.h + 4, 7); ctx.fill();
        drawIcon(ctx, PALETTE[k] === "thumbsUp" ? "thumb" : PALETTE[k], r.x + r.w / 2, r.y + r.h / 2, 24);
      });
      const seeing = e.cand ? `Seeing :${e.cand === "thumbsUp" ? "thumb" : e.cand}: ${name(e.cand)}… hold it` : `Show sign ${e.seq.length + 1} of 4 to the camera`;
      drawRichText(ctx, seeing, cx, P.y + 150, { font: "bold 15px sans-serif", color: e.cand ? "#00f5d4" : "#eef2f8", outline: false });
      if (e.cand) {
        const p = Math.min(1, e.hold / SIGN_HOLD);
        ctx.fillStyle = "rgba(255,255,255,0.15)"; ctx.fillRect(cx - 80, P.y + 162, 160, 5);
        ctx.fillStyle = "#00f5d4"; ctx.fillRect(cx - 80, P.y + 162, 160 * p, 5);
      }
      drawRichText(ctx, e.seq.length ? ":point: swipe a finger left to delete the last sign" : ":point: swipe a finger left to go back", cx, P.y + 198, { font: "12px sans-serif", color: "#9fb0c8", outline: false });
    }
  }

  function processHands() {
    if (!hands) { loadHands(); return; }
    // every other camera frame is plenty in-game; menus read every frame so air swipes feel instant
    if (++handFrame % 2 && state !== "START" && state !== "CALIBRATE") return;
    const res = hands.detectForVideo(video, performance.now());
    const list = res && res.landmarks && res.landmarks.length ? res.landmarks : null;

    // :thumb: / :palm: controls: what each one does depends on the screen you're on
    let ctrl = list ? controlGesture(list) : "";
    // on the home screen a :peace: peace sign starts a run (thumbs up is for pressing buttons)
    const homeFree = state === "START" && !intro && !omenu && !lobby.open;
    if (!ctrl && homeFree && list && signGesture(list) === "peace") ctrl = "peace";
    handsSeen = list ? list.length : 0;
    gestureNow = ctrl;
    if (handsFreeMenus(list)) { ctrlHold = 0; return; }       // entering a room code: hand signs mean letters, not commands
    const items = navItems();
    const calibDone = state === "CALIBRATE" && calib && calib.phase === "results" && calib.t > 30;
    const useful = !lobby.open && (
      (ctrl === "palm" && ((state === "PLAYING" && !net.racing) || state === "CALIBRATE")) ||
      (ctrl === "thumbsUp" && ((state === "GAMEOVER" && !(net.connected && net.ready)) || state === "PAUSED" || calibDone ||
        (state === "START" && (intro || (nav.idx >= 0 && nav.idx < items.length))))) ||
      (ctrl === "peace" && homeFree && !(net.connected && net.ready)));
    if (ctrlCooldown > 0) ctrlCooldown--;
    if (useful && ctrlCooldown === 0) {
      if (ctrl !== ctrlSeen) ctrlHold = 0;
      ctrlSeen = ctrl;
      ctrlHold++;
      if (ctrlHold >= holdNeed(ctrl)) {
        ctrlHold = 0; ctrlCooldown = 20;
        if (ctrl === "palm") {
          if (state === "CALIBRATE") {                     // :palm: cancels calibration, or redoes it from the results
            if (calib && calib.phase === "results") { state = "START"; startCalibration(); } else endCalibration();
          } else pauseGame();
        }
        else if (state === "PAUSED") resumeGame();
        else if (state === "CALIBRATE") endCalibration();
        else if (ctrl === "peace") { if (net.connected) setReady(); else startRun(); }
        else if (state === "START") {
          if (intro) introStep(1);
          else if (nav.idx >= 0 && nav.idx < items.length) activateNav(items[nav.idx]);
        }
        else restartRun();
      }
    } else ctrlHold = Math.max(0, ctrlHold - 1);

    // :heartHands: heart gestures: co-op only, until they fall in love
    if (playerMode !== 2 || family.inLove || !(state === "PLAYING" || state === "START" || state === "COUNTDOWN")) { heartHold = 0; return; }
    const kind = list ? heartGesture(list) : "";
    if (kind) { heartHold++; heartSeen = kind; Sound.fx.heartTick(heartHold / HEART_HOLD); }
    else heartHold = Math.max(0, heartHold - 1);
    if (heartHold >= HEART_HOLD) { heartHold = 0; fallInLove(heartSeen); }
  }

  // Small status line under the camera box: is hand tracking working, and what does it see?
  function drawHandStatus() {
    if (visionStatus !== "ready" || state === "CALIBRATE" || state === "MP_INTRO") return;
    const camW = playerMode === 2 ? 136 : 120, x = VW - 10 - camW / 2, y = 10 + 90 + (playerMode === 2 ? 34 : 16);
    const txt = handsFailed ? ":palm: hand tracking unavailable"
      : !hands ? ":palm: loading hand tracking…"
      : handsSeen === 0 ? ":palm: no hand in view"
      : gestureNow === "palm" ? ":palm: open palm"
      : gestureNow === "thumbsUp" ? ":thumb: thumbs up"
      : `:palm: ${handsSeen} hand${handsSeen > 1 ? "s" : ""} seen`;
    ctx.save();
    ctx.font = "bold 11px sans-serif"; ctx.textAlign = "center";
    ctx.lineWidth = 3; ctx.lineJoin = "round"; ctx.strokeStyle = "#000";
    ctx.fillStyle = gestureNow ? "#00f5d4" : handsFailed ? "#ff8fab" : "#fff";
    drawRichText(ctx, txt, x, y, { font: "bold 11px sans-serif", color: ctx.fillStyle, lineWidth: 3 });
    ctx.restore();
  }

  // Progress while a :thumb: / :palm: is being held
  function drawCtrlMeter() {
    if (ctrlHold <= 0) return;
    const p = Math.min(1, ctrlHold / holdNeed(ctrlSeen));
    const label = ctrlSeen === "palm" ? (state === "CALIBRATE" ? (calib && calib.phase === "results" ? ":palm: redo…" : ":palm: cancelling…") : ":palm: pausing…")
      : state === "PAUSED" ? ":thumb: resuming…" : state === "CALIBRATE" ? ":thumb: done…"
      : ctrlSeen === "peace" ? (net.connected ? ":peace: ready…" : ":peace: starting…")
      : state === "START" ? (intro ? ":thumb: next…" : ":thumb: pressing…") : net.connected ? ":thumb: rematch…" : ":thumb: restarting…";
    const w = 180, x = VW / 2 - w / 2, y = VH - GROUND_H - 78;
    ctx.save();
    ctx.fillStyle = "rgba(0,0,0,0.6)";
    ctx.beginPath(); ctx.roundRect(x, y, w, 26, 13); ctx.fill();
    ctx.fillStyle = "#00f5d4";
    ctx.beginPath(); ctx.roundRect(x + 3, y + 3, (w - 6) * p, 20, 10); ctx.fill();
    ctx.fillStyle = "#fff"; ctx.font = "bold 13px sans-serif"; ctx.textAlign = "center";
    drawRichText(ctx, label, VW / 2, y + 18, { font: "bold 13px sans-serif", outline: false });
    ctx.restore();
  }

  // While a heart is being held: a filling heart under the camera box
  function drawHeartMeter() {
    if (playerMode !== 2 || family.inLove) return;
    const camW = 136, x = VW - camW - 10, y = 10 + 90 + 6;
    if (heartHold > 0) {
      const p = heartHold / HEART_HOLD;
      ctx.save();
      ctx.fillStyle = "rgba(0,0,0,0.55)";
      ctx.beginPath(); ctx.roundRect(x, y, camW, 20, 10); ctx.fill();
      ctx.fillStyle = "#ff5c8a";
      ctx.beginPath(); ctx.roundRect(x + 2, y + 2, (camW - 4) * p, 16, 8); ctx.fill();
      ctx.font = "bold 11px sans-serif"; ctx.textAlign = "center"; ctx.fillStyle = "#fff";
      drawRichText(ctx, ":heartHands: hold that heart…", x + camW / 2, y + 14, { font: "bold 11px sans-serif", outline: false });
      ctx.restore();
    } else if (state === "PLAYING" && tick < 600) {
      ctx.save();
      ctx.font = "bold 11px sans-serif"; ctx.textAlign = "center";
      ctx.lineWidth = 3; ctx.lineJoin = "round"; ctx.strokeStyle = "#000"; ctx.fillStyle = "#ffb3c6";
      drawRichText(ctx, ":heartHands: make a heart to fall in love", x + camW / 2, y + 12, { font: "bold 11px sans-serif", color: "#ffb3c6", lineWidth: 3 });
      ctx.restore();
    }
  }

  // =====================================================================
  // Personal blink calibration ("blink profile")
  // Measures each player's eyes open vs closed, picks a personal threshold,
  // and tests it against the default with a short blink test.
  // =====================================================================
  const CALIB_PHASES = [["intro", 80], ["open", 150], ["closePrep", 80], ["closed", 130], ["testPrep", 70], ["test", 330], ["results", Infinity]];
  const TEST_BLINKS = 5;
  let calib = null;

  try { const saved = JSON.parse(localStorage.getItem("blinkBirdProfile") || "null"); if (saved && saved.thr) faces[0].profile = saved; } catch (e) {}

  function startCalibration() {
    if (visionStatus !== "ready" || (state !== "START" && state !== "GAMEOVER")) return;
    calib = { idx: 0, phase: "intro", t: 0, slots: {}, results: null };
    state = "CALIBRATE";
    Sound.fx.uiClick();
  }

  function calibSample(slot, ear) {
    const ph = calib.phase;
    if (ph !== "open" && ph !== "closed" && ph !== "test") return;
    const d = calib.slots[slot] || (calib.slots[slot] = { open: [], closed: [], test: [] });
    d[ph].push({ t: performance.now(), ear });
  }

  function computeProfiles() {
    for (const slot in calib.slots) {
      const d = calib.slots[slot];
      d.profile = makeProfile(d.open, d.closed);
    }
  }

  function finishCalibration() {
    calib.results = {};
    for (const slot in calib.slots) {
      const d = calib.slots[slot], p = d.profile;
      if (!p) { calib.results[slot] = { failed: true }; continue; }
      const test = d.test;
      const def = runDetector(test, BLINK_THRESHOLD, BLINK_THRESHOLD + HYSTERESIS, null);
      const per = runDetector(test, p.thr, p.rearm, null);
      const pre = runDetector(test, p.thr, p.rearm, p);
      // how much sooner the predictive trigger fires than waiting for the threshold
      const leads = [];
      per.forEach(ev => {
        const early = pre.find(q => q.t <= ev.t && ev.t - q.t < 300);
        if (early) leads.push(ev.t - early.t);
      });
      const openE = d.open.map(s => s.ear), closedE = d.closed.slice(Math.floor(d.closed.length * 0.25)).map(s => s.ear);
      const acc = th => Math.round(100 * (openE.filter(e => e >= th).length + closedE.filter(e => e < th).length) / Math.max(1, openE.length + closedE.length));
      calib.results[slot] = {
        p, test, def, per, pre,
        lead: leads.length ? Math.round(leads.reduce((a, b) => a + b, 0) / leads.length) : 0,
        defAcc: acc(BLINK_THRESHOLD), perAcc: acc(p.thr),
        defFalse: runDetector(d.open, BLINK_THRESHOLD, BLINK_THRESHOLD + HYSTERESIS, null).length,
        perFalse: runDetector(d.open, p.thr, p.rearm, p).length,
        hist: { open: openE, closed: closedE }
      };
      faces[slot].profile = p;
      if (+slot === 0) { try { localStorage.setItem("blinkBirdProfile", JSON.stringify(p)); } catch (e) {} }
    }
  }

  function updateCalibration() {
    calib.t++;
    if (calib.t >= CALIB_PHASES[calib.idx][1]) {
      calib.idx++;
      calib.t = 0;
      calib.phase = CALIB_PHASES[calib.idx][0];
      if (calib.phase === "closed") Sound.fx.countBeep(false);                 // "close now"
      if (calib.phase === "testPrep") { Sound.fx.countBeep(true); computeProfiles(); }   // beep: open your eyes
      if (calib.phase === "results") { finishCalibration(); Sound.fx.revive(); }
    }
  }

  function endCalibration() { calib = null; state = "START"; Sound.fx.uiClick(); }

  function drawCalibration() {
    const W = VW, H = VH, cx = W / 2;
    ctx.save();
    ctx.fillStyle = "rgba(8,12,24,0.88)";
    ctx.fillRect(-10, -10, W + 20, H + 20);
    if (calib.phase === "results") { drawCalibResults(); ctx.restore(); return; }

    const TEXT = {
      intro: [":target: Blink calibration", "Let's learn how YOUR eyes blink. Takes about 12 seconds."],
      open: [":eye: Keep your eyes OPEN", "Look at the screen normally"],
      closePrep: [":eyeClosed: Next: close your eyes", "Keep them closed until you hear the beep"],
      closed: [":eyeClosed: Eyes closed…", "wait for the beep"],
      testPrep: [":bell: Open your eyes!", `Now blink ${TEST_BLINKS} times, like you're flapping`],
      test: [":bird: Blink test", `Blink ${TEST_BLINKS} times, like you're flapping`]
    }[calib.phase];
    outlinedText(TEXT[0], cx, H * 0.3, "900 34px sans-serif");
    outlinedText(TEXT[1], cx, H * 0.3 + 36, "16px sans-serif", "#cde");

    // phase progress
    const steps = CALIB_PHASES.length - 1;
    const prog = (calib.idx + calib.t / CALIB_PHASES[calib.idx][1]) / steps;
    ctx.fillStyle = "rgba(255,255,255,0.15)";
    ctx.beginPath(); ctx.roundRect(cx - 160, H * 0.3 + 58, 320, 8, 4); ctx.fill();
    ctx.fillStyle = "#00f5d4";
    ctx.beginPath(); ctx.roundRect(cx - 160, H * 0.3 + 58, 320 * Math.min(1, prog), 8, 4); ctx.fill();

    // live eye-openness meter per face
    const slots = faces.map((f, i) => [f, i]).filter(([f]) => f.found);
    slots.forEach(([f, i], k) => {
      const y = H * 0.55 + k * 44, x0 = cx - 180, w = 360;
      ctx.font = "bold 12px sans-serif"; ctx.textAlign = "right"; ctx.fillStyle = i ? "#4cc9f0" : "#f7d51d";
      ctx.fillText(playerMode === 2 ? `P${i + 1}` : "you", x0 - 10, y + 13);
      ctx.fillStyle = "rgba(255,255,255,0.12)";
      ctx.beginPath(); ctx.roundRect(x0, y, w, 18, 9); ctx.fill();
      const v = Math.max(0, Math.min(1, f.ear / 0.45));
      ctx.fillStyle = f.ear < (calib.slots[i]?.profile?.thr ?? BLINK_THRESHOLD) ? "#ff5c8a" : "#06d6a0";
      ctx.beginPath(); ctx.roundRect(x0, y, Math.max(8, w * v), 18, 9); ctx.fill();
      ctx.textAlign = "left"; ctx.fillStyle = "#fff"; ctx.font = "11px monospace";
      ctx.fillText(`openness ${f.ear.toFixed(2)}`, x0 + w + 8, y + 13);
      if (calib.phase === "test") {
        const d = calib.slots[i], p = d && d.profile;
        const n = p ? runDetector(d.test, p.thr, p.rearm, p).length : 0;
        outlinedText(`${Math.min(n, TEST_BLINKS)} / ${TEST_BLINKS}`, cx, H * 0.3 + 110 + k * 30, "900 26px sans-serif", n >= TEST_BLINKS ? "#06d6a0" : "#ffd166");
      }
    });
    if (!slots.length) outlinedText("No face found: look at the camera", cx, H * 0.58, "bold 16px sans-serif", "#ff8fab");
    ctx.restore();
  }

  function drawCalibResults() {
    const W = VW, cx = W / 2;
    const entries = Object.entries(calib.results);
    const panelW = Math.min(W - 30, 760), x0 = (W - panelW) / 2;
    const panelH = entries.length > 1 ? 232 : 330;
    outlinedText(":target: Your blink profile", cx, 44, "900 26px sans-serif");
    entries.forEach(([slot, r], k) => {
      const top = 62 + k * (panelH + 12);
      ctx.fillStyle = "rgba(255,255,255,0.06)";
      ctx.strokeStyle = "rgba(255,255,255,0.18)"; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.roundRect(x0, top, panelW, panelH, 12); ctx.fill(); ctx.stroke();
      ctx.textAlign = "left"; ctx.font = "bold 14px sans-serif";
      ctx.fillStyle = +slot ? "#4cc9f0" : "#f7d51d";
      ctx.fillText(playerMode === 2 ? `P${+slot + 1}` : "You", x0 + 14, top + 22);
      if (r.failed) {
        ctx.fillStyle = "#ff8fab"; ctx.font = "14px sans-serif";
        ctx.fillText("Couldn't tell open from closed eyes. Try facing the camera with more light, then recalibrate.", x0 + 14, top + 50);
        return;
      }
      const chartH = panelH - 112, cy0 = top + 34;
      const gap = 18, cw = (panelW - 28 - gap) / 2;
      const MAXE = 0.45, ex = (e, x, w) => x + Math.max(0, Math.min(1, e / MAXE)) * w;

      // --- left: histogram of openness, eyes open vs closed
      const hx = x0 + 14, bins = 30;
      const count = arr => { const b = new Array(bins).fill(0); arr.forEach(e => { b[Math.min(bins - 1, Math.max(0, Math.floor(e / MAXE * bins)))]++; }); return b; };
      const bo = count(r.hist.open), bc = count(r.hist.closed);
      const mo = Math.max(1, ...bo), mc = Math.max(1, ...bc);
      ctx.fillStyle = "rgba(255,255,255,0.05)"; ctx.fillRect(hx, cy0, cw, chartH);
      for (let i = 0; i < bins; i++) {
        const bx = hx + i / bins * cw, bw = cw / bins - 1;
        ctx.fillStyle = "rgba(6,214,160,0.85)"; const ho = bo[i] / mo * (chartH - 14); ctx.fillRect(bx, cy0 + chartH - ho, bw, ho);
        ctx.fillStyle = "rgba(255,92,138,0.85)"; const hc = bc[i] / mc * (chartH - 14); ctx.fillRect(bx, cy0 + chartH - hc, bw, hc);
      }
      const vline = (e, color, dash, label, ly) => {
        const x = ex(e, hx, cw);
        ctx.strokeStyle = color; ctx.lineWidth = 2; ctx.setLineDash(dash);
        ctx.beginPath(); ctx.moveTo(x, cy0); ctx.lineTo(x, cy0 + chartH); ctx.stroke(); ctx.setLineDash([]);
        ctx.fillStyle = color; ctx.font = "bold 10px sans-serif"; ctx.textAlign = "center"; ctx.fillText(label, x, cy0 + ly);
      };
      vline(BLINK_THRESHOLD, "#aaa", [4, 3], "default", 10);
      vline(r.p.thr, "#ffd166", [], "yours", 22);
      ctx.font = "10px sans-serif"; ctx.textAlign = "left"; ctx.fillStyle = "#ff8fab"; ctx.fillText("■ eyes closed", hx, cy0 + chartH + 13);
      ctx.fillStyle = "#06d6a0"; ctx.fillText("■ eyes open", hx + 80, cy0 + chartH + 13);
      ctx.fillStyle = "#9ab"; ctx.textAlign = "right"; ctx.fillText("openness →", hx + cw, cy0 + chartH + 13);

      // --- right: the blink test trace with every detector's flaps
      const tx = hx + cw + gap;
      ctx.fillStyle = "rgba(255,255,255,0.05)"; ctx.fillRect(tx, cy0, cw, chartH);
      const t0 = r.test.length ? r.test[0].t : 0, t1 = r.test.length ? r.test[r.test.length - 1].t : 1;
      const X = t => tx + (t - t0) / Math.max(1, t1 - t0) * cw;
      const Y = e => cy0 + chartH - Math.max(0, Math.min(1, e / MAXE)) * chartH;
      const hline = (e, color, dash) => { ctx.strokeStyle = color; ctx.lineWidth = 1.5; ctx.setLineDash(dash); ctx.beginPath(); ctx.moveTo(tx, Y(e)); ctx.lineTo(tx + cw, Y(e)); ctx.stroke(); ctx.setLineDash([]); };
      hline(BLINK_THRESHOLD, "#aaa", [4, 3]);
      hline(r.p.thr, "#ffd166", []);
      ctx.strokeStyle = "#fff"; ctx.lineWidth = 1.5;
      ctx.beginPath(); r.test.forEach((s, i) => (i ? ctx.lineTo(X(s.t), Y(s.ear)) : ctx.moveTo(X(s.t), Y(s.ear)))); ctx.stroke();
      const marks = (evs, color, row, shape) => evs.forEach(ev => {
        ctx.fillStyle = color; const x = X(ev.t), y = cy0 + 8 + row * 11;
        ctx.beginPath();
        if (shape === "tri") { ctx.moveTo(x, y + 4); ctx.lineTo(x - 4, y - 3); ctx.lineTo(x + 4, y - 3); }
        else ctx.arc(x, y, 3.5, 0, Math.PI * 2);
        ctx.fill();
      });
      marks(r.def, "#aaa", 0, "dot"); marks(r.per, "#ffd166", 1, "dot"); marks(r.pre, "#00f5d4", 2, "tri");
      ctx.font = "10px sans-serif"; ctx.textAlign = "left";
      ctx.fillStyle = "#aaa"; ctx.fillText("● default", tx, cy0 + chartH + 13);
      ctx.fillStyle = "#ffd166"; ctx.fillText("● yours", tx + 58, cy0 + chartH + 13);
      ctx.fillStyle = "#00f5d4"; ctx.fillText("▼ predictive", tx + 106, cy0 + chartH + 13);
      ctx.fillStyle = "#9ab"; ctx.textAlign = "right"; ctx.fillText("blink test (time →)", tx + cw, cy0 + chartH + 13);

      // --- numbers
      const cap = n => `${n} blink${n === 1 ? "" : "s"}`;
      const lines = [
        `Eyes open ≈ ${r.p.open.toFixed(2)} · closed ≈ ${r.p.closed.toFixed(2)}  →  your threshold ${r.p.thr.toFixed(2)} (default ${BLINK_THRESHOLD.toFixed(2)})`,
        `Frame accuracy: default ${r.defAcc}% → yours ${r.perAcc}%   ·   Blink test: default caught ${cap(r.def.length)} → yours caught ${cap(r.per.length)}`,
        `False flaps while eyes open: default ${r.defFalse} → yours ${r.perFalse}   ·   Predictive flap fires ≈ ${r.lead} ms sooner`
      ];
      ctx.textAlign = "left"; ctx.font = "12.5px sans-serif"; ctx.fillStyle = "#e6f0ff";
      lines.forEach((l, i) => ctx.fillText(l, x0 + 14, cy0 + chartH + 34 + i * 18, panelW - 28));
    });
    const ready = calib.t > 90;
    drawRichText(ctx, ready ? ":thumb: Thumbs up / Space to continue  ·  :palm: Palm / C to recalibrate" : "…", cx, VH - 16, { font: "bold 15px sans-serif", color: ready ? "#fff" : "#888" });
  }

  // =====================================================================
  // Online race: the game side.
  // Transports (server WebSocket / PeerJS / two tabs) live in net/transports.js,
  // the match rules in shared/referee.js (run by the server, or the P2P host).
  // Each device simulates its own bird; the rival is dead-reckoned between
  // updates so network lag doesn't show.
  // =====================================================================
  const net = { transport: null, via: "", connected: false, ping: 0, racing: false, ready: false, rivalReady: false, kind: "", note: "", myDead: false, result: null, rivalName: "" };
  let rival = null, localDist = 0, pingTimer = null, raceTick = 0;   // raceTick: ticks since this race's countdown, same clock on both devices
  let pipeRng = Math.random;
  const netSend = m => { try { if (net.transport) net.transport.send(m); } catch (e) {} };
  const chooseVia = () => (lobby.sameComputer() ? "local" : hasServer() ? "server" : "p2p");

  async function connectRace(action, code, via = chooseVia()) {
    leaveRoom(true);
    net.via = via;
    net.host = action === "create";
    lobby.setStatus(action === "create" ? "Opening a room…" : `Joining room ${code}…`);
    try {
      net.transport = await openRace({ via, action, code, name: lobby.getName(), onMessage: onNet, onStatus: (t, bad) => lobby.setStatus(t, bad) });
      net.kind = net.transport.kind === "server" ? "online" : net.transport.kind;
      if (action === "create") lobby.setStatus("Waiting for your rival to join…");
    } catch (e) {
      net.transport = null;
    }
  }

  function leaveRoom(quiet) {
    if (net.transport) net.transport.close();
    clearInterval(pingTimer);
    Object.assign(net, { transport: null, connected: false, racing: false, ready: false, rivalReady: false, ping: 0, myDead: false, result: null });
    rival = null;
    pipeRng = Math.random;
    if (net.parkedProfile !== undefined) { faces[0].profile = net.parkedProfile; net.parkedProfile = undefined; }
    stopHiddenDriver();
    if (!quiet) net.note = "Left the online race";
  }

  function onNet(m) {
    if (!m || !m.type) return;
    switch (m.type) {
      case "room":
        lobby.showShare(m.code, net.via);
        if (omenu) omenu = { mode: "waiting", code: m.quick ? "" : m.code, status: m.quick ? "Looking for a rival… (quick match)" : "Waiting for your friend to join…" };
        break;
      case "joined": onConnected(m.rivalName); break;
      case "pong": { const rtt = performance.now() - m.t; net.ping = net.ping ? net.ping * 0.7 + rtt * 0.3 : rtt; break; }
      case "rivalReady": net.rivalReady = true; break;
      case "start": scheduleRace(m.seed, m.delay - net.ping / 2); break;
      case "st": updateRival(m, false); break;
      case "fl": updateRival(m, true); break;
      case "dead": if (rival) { rival.alive = false; rival.score = m.score; } break;
      case "result":
        net.result = m;
        if (rival) { rival.alive = false; rival.score = m.rival; }
        setTimeout(refreshBoard, 800);
        break;
      case "error":
        lobby.setStatus(m.message, true);
        if (omenu) { leaveRoom(true); openOnlineMenu(m.message); nav.idx = 2; }
        break;
      case "left": {
        const was = net.connected;
        leaveRoom(true);
        if (was) net.note = "Your rival left the race";
        if (state === "COUNTDOWN") state = "START";
        break;
      }
    }
  }

  function onConnected(rivalName) {
    net.connected = true;
    net.rivalName = rivalName || "Rival";
    net.note = "";
    lobby.hide();
    omenu = null; nav.idx = -1;
    // Online races are 1 bird per device. Two people at one laptop may have tripped
    // the automatic co-op (and its intro) before the race connected, so undo that.
    if (playerMode === 2 || state === "MP_INTRO") {
      playerMode = 1;
      faces[1].isBlinking = false;
      createBirds(); resetFamily();
      state = "START";
    }
    if (net.via === "local") {
      // Two tabs sharing one webcam: the saved calibration belongs to whoever ran it
      // (usually the room creator), so the joining tab uses the default threshold
      if (!net.host) { net.parkedProfile = faces[0].profile; faces[0].profile = null; }
      toast(`:people: Same camera: ${net.host ? "you're the LEFT face" : "you're the RIGHT face"}`, "#00f5d4");
    }
    if (state === "START" || state === "GAMEOVER") { createBirds(); resetFamily(); state = "START"; }
    Sound.fx.join();
    if (document.hidden) startHiddenDriver();
    clearInterval(pingTimer);
    pingTimer = setInterval(() => netSend({ type: "ping", t: performance.now() }), 1000);
    netSend({ type: "ping", t: performance.now() });
  }

  function setReady() {
    if (net.ready) return;
    net.ready = true;
    netSend({ type: "ready" });
    Sound.fx.uiClick();
  }

  function scheduleRace(seed, delay) {
    net.ready = net.rivalReady = false;
    net.result = null;
    setTimeout(() => beginRace(seed), Math.max(0, delay));
  }

  function beginRace(seed) {
    if (!net.connected) return;
    reset();
    pipeRng = mulberry32(seed);              // identical pipes on both devices
    seedPipes();
    net.racing = true; net.myDead = false;
    localDist = 0;
    raceTick = 0;
    rival = { y: 245, vy: 0, renderY: 245, dist: 0, sp: pipeSpeed, offY: 0, offX: 0, flapT: 0, alive: true, score: 0, monster: false };
    birds.forEach(b => { b.vy = 0; });
    state = "COUNTDOWN";
    countdownTimer = 0;
    Sound.fx.countBeep(false);
  }

  // ---- rival bird: client-side simulation ("spoofing") ----
  // Updates arrive ~15x/sec with jitter, so instead of chasing them we run the rival's
  // bird locally with the same physics every tick. Each update is moved forward by the
  // one-way network delay (it describes the bird ~ping/2 ago), becomes the new simulated
  // state, and the difference from what's on screen is blended out over a few frames.
  // Flaps are sent the instant they happen, so the copy flaps in step instead of late.
  const RIVAL_BLEND = 0.86;                                  // per tick: how fast a correction fades
  function rivalStep(r) {
    r.vy = Math.min(r.vy + GRAVITY, MAX_FALL);
    r.y = Math.max(10, Math.min(VH - GROUND_H - 15, r.y + r.vy));
    r.dist += r.sp;
  }
  function updateRival(m, isFlap) {
    if (!rival) rival = { y: m.y, vy: m.vy, dist: m.dist, sp: pipeSpeed, offY: 0, offX: 0, alive: true, score: 0, monster: false };
    if (!isFlap) {
      Object.assign(rival, { score: m.score, monster: m.monster });
      if (m.sp) rival.sp = m.sp;
      if (!m.alive) rival.alive = false;
    }
    const shownY = rival.y + rival.offY, shownX = rival.dist + rival.offX;
    const t = { y: m.y, vy: m.vy, dist: m.dist, sp: rival.sp };
    // ticks the message spent in flight: exact from the race clock both devices share
    // (falls back to half the ping if a message carries no tick)
    const lead = Math.max(0, Math.min(30, m.tk ? raceTick - m.tk : Math.round((net.ping / 2) / STEP)));
    if (state === "PLAYING" || state === "GAMEOVER") for (let k = 0; k < lead; k++) rivalStep(t);
    rival.y = t.y; rival.vy = t.vy; rival.dist = t.dist;
    // keep what's on screen where it was and fade the difference out; snap only if wildly off
    rival.offY = Math.abs(shownY - t.y) < 80 ? shownY - t.y : 0;
    rival.offX = Math.abs(shownX - t.dist) < 120 ? shownX - t.dist : 0;
    rival.flapT = isFlap ? 8 : rival.flapT;
  }

  // Every tick: send my bird ~15x/sec, and advance the rival's simulated bird
  function updateNet() {
    if (!net.connected) return;
    if (net.racing) raceTick++;
    if (net.racing && tick % 4 === 0 && birds[0]) {
      const b = birds[0];
      netSend({ type: "st", y: Math.round(b.y * 10) / 10, vy: Math.round(b.vy * 100) / 100, score, dist: Math.round(localDist), sp: pipeSpeed, tk: raceTick, monster: isMonster, alive: state !== "GAMEOVER" });
    }
    if (rival) {
      if (rival.alive && (state === "PLAYING" || state === "GAMEOVER")) rivalStep(rival);
      else if (!rival.alive) { rival.vy = Math.min(rival.vy + GRAVITY, MAX_FALL); rival.y = Math.min(VH - GROUND_H - 15, rival.y + rival.vy); }
      rival.offY *= RIVAL_BLEND; rival.offX *= RIVAL_BLEND;
      if (rival.flapT > 0) rival.flapT--;
      rival.renderY = rival.y + rival.offY;
    }
  }

  function drawRival() {
    if (!net.racing || !rival || !birds[0]) return;
    const me = birds[0];
    const ahead = (rival.dist + rival.offX) - localDist;
    const x = me.x - 22 + Math.max(-(me.x - 70), Math.min(VW - me.x - 50, ahead));   // a little behind you when level, so both stay visible
    const y = rival.renderY;
    ctx.save();
    ctx.globalAlpha = rival.alive ? 0.72 : 0.4;
    ctx.translate(x, y);
    ctx.lineWidth = 2;
    if (rival.monster) {
      ctx.fillStyle = "#d90429";
      ctx.beginPath(); ctx.moveTo(-8, -12); ctx.lineTo(-13, -26); ctx.lineTo(-1, -15); ctx.closePath(); ctx.moveTo(3, -16); ctx.lineTo(8, -28); ctx.lineTo(11, -12); ctx.closePath(); ctx.fill();
    }
    ctx.fillStyle = rival.monster ? "#1d1145" : "#4cc9f0";
    ctx.strokeStyle = rival.monster ? "#00f5d4" : "#000";
    ctx.beginPath(); ctx.arc(0, 0, 15, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    ctx.fillStyle = "#4361ee";
    ctx.beginPath(); ctx.ellipse(-5, rival.flapT > 0 || rival.vy < -2 ? -3 : 3, 8, 5, 0.3, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    ctx.fillStyle = "#fff"; ctx.beginPath(); ctx.arc(6, -5, 5, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    if (rival.alive) { ctx.fillStyle = "#000"; ctx.beginPath(); ctx.arc(7.5, -4, 2.2, 0, Math.PI * 2); ctx.fill(); }
    else { ctx.beginPath(); ctx.moveTo(3.5, -7.5); ctx.lineTo(8.5, -2.5); ctx.moveTo(8.5, -7.5); ctx.lineTo(3.5, -2.5); ctx.stroke(); }
    ctx.fillStyle = "#f25c19";
    ctx.beginPath(); ctx.moveTo(11, 0); ctx.lineTo(21, 3); ctx.lineTo(11, 7); ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.restore();
    outlinedText(rival.alive ? net.rivalName : net.rivalName + " :skull:", x, y - 22, "bold 10px sans-serif", "#4cc9f0");
  }

  function drawNetHud() {
    if (!net.connected) {
      if (net.note && (state === "START" || state === "GAMEOVER")) outlinedText(":globe: " + net.note, VW / 2, 470, "bold 13px sans-serif", "#ffb3c6");
      return;
    }
    const ms = Math.round(net.ping);
    const txt = `:globe: ${net.kind} vs ${net.rivalName} · ${ms} ms` + (net.racing && rival ? ` · rival ${rival.score}` : "");
    ctx.save();
    ctx.font = "bold 12px sans-serif";
    const w = measureRich(ctx, txt, "bold 12px sans-serif") + 20;
    const x = VW - w - 10, y = VH - GROUND_H - 34;
    ctx.fillStyle = "rgba(0,0,0,0.5)";
    ctx.beginPath(); ctx.roundRect(x, y, w, 24, 12); ctx.fill();
    ctx.fillStyle = ms < 80 ? "#06d6a0" : ms < 160 ? "#ffd166" : "#ff5c8a";
    ctx.beginPath(); ctx.arc(x + 10, y + 12, 4, 0, Math.PI * 2); ctx.fill();
    drawRichText(ctx, txt, x + 18, y + 16, { font: "bold 12px sans-serif", align: "left", outline: false });
    ctx.restore();
  }

  // ---- lobby + links ----
  const lobby = createLobby({
    onCreate: () => connectRace("create"),
    onJoin: code => {
      if (code.length !== 4) { lobby.setStatus("Room codes have 4 letters", true); return; }
      connectRace("join", code);
    }
  });
  function showLobby() { if (state === "START" || state === "GAMEOVER") { lobby.show(); Sound.fx.uiClick(); } }
  function hideLobby() { lobby.hide(); }

  // ---- global leaderboard (only when the Blink Bird server is behind this page) ----
  function refreshBoard() { fetchLeaderboard().then(b => { if (b) board = b; }); }
  function postScore() {
    if (net.racing || score <= 0) return;                // race results are recorded by the referee
    submitScore({ name: lobby.getName(), score, mode: playerMode === 2 ? "coop" : "solo", hard: isMonster })
      .then(r => { lastRank = r && r.rank; refreshBoard(); });
  }
  function drawLeaderboard() {
    if (!board || VW < 760) return;
    const rows = (board.solo || []).slice(0, 5), wins = (board.wins || []).slice(0, 3);
    const w = 220, x = VW - w - 18, y = 128;
    const h = 58 + Math.max(1, rows.length) * 18 + (wins.length ? 30 + wins.length * 18 : 0);
    ctx.save();
    ctx.fillStyle = "rgba(0,0,0,0.45)";
    ctx.beginPath(); ctx.roundRect(x, y, w, h, 14); ctx.fill();
    ctx.textAlign = "left";
    ctx.fillStyle = "#ffd166"; ctx.font = "bold 14px sans-serif";
    drawRichText(ctx, ":trophy: Global top scores", x + 14, y + 24, { font: "bold 14px sans-serif", color: "#ffd166", align: "left", outline: false });
    ctx.font = "13px sans-serif";
    if (!rows.length) { ctx.fillStyle = "#cde"; ctx.fillText("No scores yet: be the first!", x + 14, y + 48); }
    rows.forEach((r, i) => {
      ctx.fillStyle = "#fff";
      drawRichText(ctx, `${i + 1}. ${r.name}${r.hard ? " :devil:" : ""}`, x + 14, y + 48 + i * 18, { font: "13px sans-serif", align: "left", outline: false, maxWidth: w - 70 });
      ctx.textAlign = "right"; ctx.fillText(String(r.score), x + w - 14, y + 48 + i * 18); ctx.textAlign = "left";
    });
    if (wins.length) {
      const wy = y + 48 + Math.max(1, rows.length) * 18 + 10;
      ctx.fillStyle = "#00f5d4"; ctx.font = "bold 13px sans-serif";
      drawRichText(ctx, ":swords: Online race wins", x + 14, wy, { font: "bold 13px sans-serif", color: "#00f5d4", align: "left", outline: false });
      ctx.font = "13px sans-serif"; ctx.fillStyle = "#fff";
      wins.forEach((r, i) => {
        ctx.fillText(`${i + 1}. ${r.name}`, x + 14, wy + 20 + i * 18, w - 70);
        ctx.textAlign = "right"; ctx.fillText(String(r.wins), x + w - 14, wy + 20 + i * 18); ctx.textAlign = "left";
      });
    }
    ctx.restore();
  }

  // ---- find the server, then honour a shared ?room=CODE link ----
  detectServer().then(ok => {
    lobby.setVia(ok);
    if (ok) refreshBoard();
    const q = new URLSearchParams(location.search);
    const code = q.get("room");
    if (code) {
      const via = q.get("local") === "1" ? "local" : q.get("p2p") === "1" || !ok ? "p2p" : "server";
      lobby.setSameComputer(via === "local");
      lobby.setCode(code);
      lobby.show();
      connectRace("join", code.toUpperCase(), via);
    }
  });

  // Start-screen buttons (drawn on the canvas)
  function startButtons() {
    const w = Math.min(200, (VW - 40) / 2), h = 32, y = 196, cx = VW / 2;
    return { calib: { x: cx - w - 8, y, w, h }, online: { x: cx + 8, y, w, h } };
  }
  const hit = (r, x, y) => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;
  function drawStartButtons() {
    const B = startButtons();
    const pill = (r, label, color, enabled) => {
      ctx.globalAlpha = enabled ? 1 : 0.45;
      ctx.fillStyle = color; ctx.strokeStyle = "#000"; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.roundRect(r.x, r.y, r.w, r.h, 16); ctx.fill(); ctx.stroke();
      ctx.fillStyle = "#111"; ctx.font = "bold 13px sans-serif"; ctx.textAlign = "center";
      drawRichText(ctx, label, r.x + r.w / 2, r.y + 21, { font: "bold 13px sans-serif", color: "#111", outline: false, maxWidth: r.w - 12 });
      ctx.globalAlpha = 1;
    };
    ctx.save();
    pill(B.calib, faces[0].profile ? ":target: Recalibrate (C)" : ":target: Calibrate blinks (C)", "#ffd166", visionStatus === "ready");
    pill(B.online, net.connected ? ":globe: Leave online race (O)" : ":globe: Online race (O)", "#00f5d4", true);
    ctx.restore();
    if (faces[0].profile && !net.connected) outlinedText(`:check: Personal blink profile on (threshold ${faces[0].profile.thr.toFixed(2)})`, VW / 2, 246, "bold 12px sans-serif", "#ffd166");
  }

  function startTantrum(birdIdx) {
    state = "TANTRUM";
    tantrumBirdIdx = birdIdx;
    tantrumTimer = 0;
    tantrumPhase = "FLY_OUT";
    screenShake = 10;
    birds[birdIdx].vy = 0;
    Sound.fx.scream();
  }

  // ---------- Fallback & Mode Controls ----------
  window.addEventListener("keydown", e => {
    if (e.target && e.target.tagName === "INPUT") return;          // typing a room code
    if (state === "START" && intro) {                               // how-to-play cards
      if (e.code === "Escape") { endIntro(); return; }
      if (e.code === "ArrowLeft") { introStep(-1); return; }
      if (e.code === "Space" || e.code === "Enter" || e.code === "ArrowRight") { e.preventDefault(); introStep(1); return; }
    }
    if (e.code === "Escape") {
      hideLobby();
      if (state === "CALIBRATE") endCalibration();
      if (state === "START" && omenu) { if (omenu.mode === "waiting") leaveRoom(true); if (omenu.mode === "menu") closeOnlineMenu(); else openOnlineMenu(); }
      return;
    }
    if (lobby.open) return;                                         // keys belong to the online-race window
    if (state === "START" && omenu && omenu.mode === "code") {      // typing the code: F O V W P T, Backspace
      const L = e.key.toUpperCase();
      if (SIGNS[L]) { codeEntryAdd(SIGNS[L].id); return; }
      if (e.code === "Backspace") { if (omenu.entry.seq.length) omenu.entry.seq.pop(); else openOnlineMenu(); return; }
      return;
    }
    if (state === "START" && (e.code === "ArrowLeft" || e.code === "ArrowRight")) { e.preventDefault(); navMove(e.code === "ArrowRight" ? 1 : -1); return; }
    if (state === "START" && e.code === "Enter" && nav.idx >= 0 && nav.idx < navItems().length) { e.preventDefault(); activateNav(navItems()[nav.idx]); return; }
    if (state === "START" && omenu) return;                         // Space etc. don't start a run under the menu
    if (e.code === "KeyC" && (state === "START" || state === "GAMEOVER" || (state === "CALIBRATE" && calib && calib.phase === "results"))) { state = state === "CALIBRATE" ? "START" : state; startCalibration(); return; }
    if (e.code === "Space" && state === "CALIBRATE") { e.preventDefault(); if (calib && calib.phase === "results" && calib.t > 30) endCalibration(); return; }
    if (e.code === "KeyO" && (state === "START" || state === "GAMEOVER")) { if (net.connected) leaveRoom(); else showLobby(); return; }
    // Without a camera there are no faces to count, so 1/2 pick the mode by hand
    if (visionStatus !== "ready" && state === "START") {
      if (e.code === "Digit2") { goMultiplayer(); return; }
      if (e.code === "Digit1") { playerMode = 1; createBirds(); return; }
    }
    if (e.code === "Space") { e.preventDefault(); if (!e.repeat) { if (state === "GAMEOVER") restartRun(); else if (state === "PAUSED") resumeGame(); else flap(0); } }
    if (e.code === "KeyP") { if (state === "PLAYING") pauseGame(); else if (state === "PAUSED") resumeGame(); }
    if (e.code === "ArrowUp" || e.code === "Enter") {
      e.preventDefault();
      if (!e.repeat) flap(playerMode === 2 ? 1 : 0, "key");
    }
    if (e.code === "KeyM") triggerSmile(0);
    if (e.code === "KeyN") Sound.toggleMute();
    if (e.code === "KeyF") toggleFullscreen();
    if (e.code === "KeyH") fallInLove("hand");          // no camera: H stands in for the heart gesture
  });

  let pointerOnButton = false;
  canvas.addEventListener("pointermove", e => {
    if (state !== "START") { pointerOnButton = false; canvas.style.cursor = ""; return; }
    const rect = canvas.getBoundingClientRect();
    const x = (e.clientX - rect.left) * VW / rect.width, y = (e.clientY - rect.top) * VH / rect.height;
    const B = startButtons();
    pointerOnButton = hit(B.calib, x, y) || hit(B.online, x, y);
    canvas.style.cursor = pointerOnButton ? "pointer" : "";
  });
  canvas.addEventListener("pointerleave", () => { pointerOnButton = false; });
  canvas.addEventListener("pointerdown", e => {
    const rect = canvas.getBoundingClientRect();
    const cx = (e.clientX - rect.left) * VW / rect.width;
    const cy = (e.clientY - rect.top) * VH / rect.height;

    // speaker + fullscreen buttons in the bottom-left corner
    if (cy > VH - GROUND_H && cx < 46) { Sound.toggleMute(); return; }
    if (cy > VH - GROUND_H && cx < 82 && canFullscreen) { toggleFullscreen(); Sound.fx.uiClick(); return; }

    if (state === "START" && intro) { introStep(1); return; }
    if (state === "START" && omenu) {
      const items = navItems();
      const i = omenuRects(items).findIndex(r => hit(r, cx, cy));
      if (i >= 0) { activateNav(items[i]); return; }
      if (omenu.mode === "code") {
        const k = signPaletteRects().findIndex(r => hit(r, cx, cy));
        if (k >= 0) { codeEntryAdd(PALETTE[k]); return; }
      }
      const P = omenuBox();
      if (!hit(P, cx, cy)) { if (omenu.mode === "waiting") leaveRoom(true); closeOnlineMenu(); }
      return;
    }
    if (state === "START") {
      const B = startButtons();
      if (hit(B.calib, cx, cy)) { startCalibration(); return; }
      if (hit(B.online, cx, cy)) { if (net.connected) leaveRoom(); else showLobby(); return; }
    }
    if (state === "CALIBRATE") { if (calib && calib.phase === "results" && calib.t > 30) endCalibration(); return; }

    if (state === "GAMEOVER") { restartRun(); return; }
    if (state === "PAUSED") { resumeGame(); return; }
    if (playerMode === 2 && state === "PLAYING") {
      flap(cx < VW / 2 ? 0 : 1, "click");
    } else {
      flap(0, "click");
    }
  });

  // ---------- Vision boot ----------
  setupVision()
    .then(lm => { landmarker = lm; visionStatus = "ready"; Sound.ensure(); })
    .catch(err => { visionStatus = "error"; console.warn("Vision unavailable:", err); });

  function processVision() {
    if (visionStatus !== "ready" || video.readyState < 2 || video.currentTime === lastVideoTime) return;
    lastVideoTime = video.currentTime;
    const res = landmarker.detectForVideo(video, performance.now());

    faces[0].found = false;
    faces[1].found = false;
    seenFaces = res.faceLandmarks ? res.faceLandmarks.length : 0;
    try { processHands(); } catch (e) { console.warn(e); }

    if (!seenFaces) return;

    // Sort detected faces by mirrored screen X so Left Player = P1, Right Player = P2
    const sorted = res.faceLandmarks.map((lm, i) => ({
      lm,
      blendshapes: res.faceBlendshapes?.[i]?.categories || [],
      screenX: 1 - lm[1].x
    }));
    sorted.sort((a, b) => a.screenX - b.screenX);

    // Decide which player each detected face belongs to
    let assigned;
    if (playerMode === 1) {
      // Solo: only the closest face (widest eye span) controls the bird, so a
      // second person walking past can't flap or smile for you
      const span = it => dist(it.lm[33], it.lm[263]);
      if (net.connected && net.via === "local" && sorted.length >= 2) {
        // same-computer race: room creator = left face, joiner = right face
        assigned = [[0, net.host ? sorted[0] : sorted[sorted.length - 1]]];
      } else {
        assigned = [[0, sorted.reduce((a, b) => span(b) > span(a) ? b : a)]];
      }
    } else if (sorted.length === 1) {
      // Only one face visible in co-op: give it to whichever side of the camera it's on
      assigned = [[sorted[0].screenX < 0.5 ? 0 : 1, sorted[0]]];
    } else {
      assigned = [[0, sorted[0]], [1, sorted[1]]];
    }

    assigned.forEach(([pIdx, item]) => {
      const f = faces[pIdx];
      f.found = true;

      f.ear = (getEAR(item.lm, LEFT_EYE) + getEAR(item.lm, RIGHT_EYE)) / 2;
      if (state === "CALIBRATE") calibSample(pIdx, f.ear);
      if (detectBlink(f)) flap(pIdx, "blink");

      if (item.blendshapes.length) {
        const get = name => {
          const c = item.blendshapes.find(c => c.categoryName === name);
          return c ? c.score : 0;
        };
        const smile = (get("mouthSmileLeft") + get("mouthSmileRight")) / 2;
        f.smileScore = Math.max(smile, get("jawOpen"));
        if (f.smileScore > SMILE_THRESHOLD && smileArmed) triggerSmile(pIdx);
      }
    });
  }

  // ---------- Physics ----------
  function updateParticles() {
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.x += p.vx;
      p.y += p.vy;
      p.vy += 0.25;
      p.vx *= 0.98;
      p.rot += p.vr;
      if (--p.life <= 0) particles.splice(i, 1);
    }
  }

  function updateTransformation() {
    transformTimer++;
    const f = transformTimer;

    if (f <= SPLIT_END) {
      const p = f / SPLIT_END;
      pipeAnimScale = 1 - easeInCubic(p);
      skyNightAlpha = p * 0.6;
      if (f % 4 === 0) screenShake = Math.max(screenShake, 4);
    } else if (f < BURST_FRAME) {
      pipeAnimScale = 0;
      skyNightAlpha = 0.6 + ((f - SPLIT_END) / (BURST_FRAME - SPLIT_END)) * 0.4;
      if (f % 3 === 0) screenShake = Math.max(screenShake, 6);
    } else {
      if (f === BURST_FRAME) {
        Sound.fx.burst();
        isMonster = true;
        pipeTheme = "NIGHT";
        skyNightAlpha = 1;
        screenShake = 20;
        birds.forEach(b => {
          spawnDebris(b.x, b.y, 28, [b.color, "#ff2a6d", "#b81d48", b.color]);
        });
        pickSafeSpots();
      }
      const p = clamp01((f - BURST_FRAME) / (TRANSFORM_DURATION - BURST_FRAME));
      pipeAnimScale = Math.max(0, easeOutBack(p));
      // glide straight up/down into the middle of the gap
      birds.forEach(b => { if (b.status === "ALIVE" && b.safeY != null) b.y += (b.safeY - b.y) * 0.18; });
    }

    if (f >= TRANSFORM_DURATION) {
      pipeAnimScale = 1;
      skyNightAlpha = 1;
      birds.forEach(b => { if (b.status === "ALIVE") { if (b.safeY != null) b.y = b.safeY; b.vy = 0; } });
      state = "COUNTDOWN";
      countdownTimer = 0;
      Sound.fx.countBeep(false);                 // "3"
    }
  }

  // Centre of the gap the bird is lined up with (the pipe it's in, or the next one ahead)
  function safeGapY(b) {
    const ahead = pipes.filter(p => p.x + PIPE_WIDTH > b.x - b.r - 4).sort((a, c) => a.x - c.x)[0];
    return ahead ? ahead.top + ahead.gap / 2 : (VH - GROUND_H) / 2;
  }
  function pickSafeSpots() {
    const alive = birds.filter(b => b.status === "ALIVE");
    alive.forEach((b, k) => {
      const spread = alive.length === 2 ? (k === 0 ? -18 : 18) : 0;   // two birds share the gap
      b.safeY = safeGapY(b) + spread;
    });
  }

  const COUNT_STEP = 22;                         // ticks per number: 3 · 2 · 1 · GO! in ~1.3s
  const COUNTDOWN_TICKS = COUNT_STEP * 3 + 14;
  function updateCountdown() {
    countdownTimer++;
    if (countdownTimer % COUNT_STEP === 0 && countdownTimer <= COUNT_STEP * 3) Sound.fx.countBeep(countdownTimer === COUNT_STEP * 3);
    if (countdownTimer >= COUNTDOWN_TICKS) {
      birds.forEach(b => { if (b.status === "ALIVE") b.vy = -3; });
      state = "PLAYING";
      if (isMonster) Sound.fx.hardMode(); else Sound.fx.start();
    }
  }

  function updateTantrum() {
    tantrumTimer++;
    const b = birds[tantrumBirdIdx];
    if (tantrumPhase === "FLY_OUT") {
      b.y -= 9;
      if (tantrumTimer >= TANTRUM_FLY_TICKS) {
        tantrumPhase = "SCOLDING";
        Sound.fx.scold();
        tantrumTimer = 0;
        b.y = -40;
      }
    } else {
      b.y += (TANTRUM_TARGET_Y - b.y) * 0.12;
      if (tantrumTimer >= TANTRUM_SCOLD_TICKS) {
        b.y = TANTRUM_TARGET_Y;
        b.vy = -2;
        b.ghost = GHOST_TICKS;
        state = "PLAYING";
      }
    }
  }

  function update() {
    if (screenShake > 0) screenShake--;
    updateParticles();
    updateFamily();
    updateNet();
    if (intro) { if (state !== "START" || net.connected) intro = null; else if (++intro.t > INTRO_TICKS) introStep(1); }
    if (nav.idx >= 0 && !omenu && ++nav.idle > NAV_IDLE) nav.idx = -1;
    if (state !== "START" && (omenu || nav.idx >= 0)) { omenu = null; nav.idx = -1; }
    if (state === "CALIBRATE") { updateCalibration(); return; }

    // Automatic mode: two faces -> co-op (any time it's safe), one face -> solo (between rounds)
    if (visionStatus === "ready") {
      if (seenFaces >= 2) { twoFaceTicks++; oneFaceTicks = 0; }
      else if (seenFaces === 1) { oneFaceTicks++; twoFaceTicks = 0; }
      else { twoFaceTicks = 0; oneFaceTicks = 0; }

      if (playerMode === 1 && twoFaceTicks >= JOIN_TICKS && !net.connected && !lobby.open &&
          (state === "START" || state === "PLAYING" || state === "GAMEOVER")) {
        goMultiplayer();
      } else if (playerMode === 2 && state === "START" && oneFaceTicks >= LEAVE_TICKS) {
        playerMode = 1;
        createBirds();
      }
    }

    if (state === "MP_INTRO") {               // everything paused while the intro plays
      introTimer++;
      typeSounds(dialogueAt(introTimer, MP_DIALOGUE), "mp");
      if (introTimer >= MP_INTRO_DURATION) endMultiplayerIntro();
      return;
    }

    if (state === "WARNING") {
      warnTimer++;
      typeSounds(dialogueAt(warnTimer), null);
      if (warnTimer >= WARNING_DURATION) startTransformation();
      return;
    }
    if (state === "TRANSFORMING") { updateTransformation(); return; }
    if (state === "COUNTDOWN") { updateCountdown(); return; }       // gravity + pipes paused
    if (state === "PAUSED") return;
    if (state === "TANTRUM") { updateTantrum(); return; }

    if (state !== "PLAYING") {
      if (state === "START") {
        birds.forEach((b, i) => {
          b.y = (playerMode === 1 ? 260 : (i === 0 ? 235 : 268)) + Math.sin(performance.now() / 300 + i) * 6;
        });
        groundOffset = (groundOffset + PIPE_SPEED) % 24;
      }
      if (state === "GAMEOVER") {
        birds.forEach(b => {
          if (b.y + b.r < VH - GROUND_H) {
            b.vy = Math.min(b.vy + GRAVITY, MAX_FALL);
            b.y = Math.min(b.y + b.vy, VH - GROUND_H - b.r);
          }
        });
      }
      return;
    }

    tick++;

    // Wait for active players to show a relaxed face before smiles arm the transformation
    if (!smileArmed) {
      const activeFaces = faces.filter(f => f.found);
      const allCalm = activeFaces.length > 0 && activeFaces.every(f => f.smileScore < CALM_THRESHOLD);
      calmTicks = allCalm ? calmTicks + 1 : 0;
      if (calmTicks >= CALM_TICKS_TO_ARM) smileArmed = true;
    }

    // ease into hard-mode speed over ~1.5s after GO
    pipeSpeed += ((isMonster ? HARD_SPEED : PIPE_SPEED) - pipeSpeed) * 0.04;
    groundOffset = (groundOffset + pipeSpeed) % 24;
    localDist += pipeSpeed;

    // Update alive birds
    for (let idx = 0; idx < birds.length; idx++) {
      const b = birds[idx];
      if (b.ghost > 0) b.ghost--;
      if (b.status !== "ALIVE") continue;

      // after being towed in the net, ease back to this bird's own lane
      if (Math.abs(b.x - b.homeX) > 0.5) b.x += (b.homeX - b.x) * 0.05;

      // just sacrificed an upgrade: glide into the gap before gravity takes over again
      if (b.glide > 0) {
        b.glide--;
        b.y += (b.glideTo - b.y) * 0.3;
        if (b.glide === 0) b.vy = -3;
        continue;
      }

      b.vy = Math.min(b.vy + GRAVITY, MAX_FALL);
      b.y += b.vy;

      if (b.y < -15) {
        startTantrum(idx);
        return;
      }

      if (b.y + b.r + nestDrop(b) >= VH - GROUND_H) {
        if (b.ghost > 0) {
          b.y = VH - GROUND_H - b.r - nestDrop(b);
          b.vy = -5;
          Sound.fx.boing();
        } else {
          b.y = VH - GROUND_H - b.r;
          handleBirdHit(idx);
          if (state !== "PLAYING") return;
        }
      }
    }

    // Update Rescue Net & 7-Second Revival Carry
    if (rescue.active) {
      const rescuer = birds[rescue.rescuerIdx];
      const victim = birds[rescue.victimIdx];

      if (!rescuer || rescuer.status !== "ALIVE") {
        gameOver();
        return;
      }

      rescue.castAnim = Math.min(1, rescue.castAnim + 0.08);
      rescue.timer++;
      const left = REVIVE_TICKS - rescue.timer;
      if (left === 180 || left === 120 || left === 60) Sound.fx.netTick(left === 60);

      // Spring-damped tow rope physics: netted bird hangs 46px below & behind rescuer
      const targetX = rescuer.x - 16 + Math.sin(tick * 0.1) * 4;
      const targetY = Math.min(VH - GROUND_H - victim.r - 10, rescuer.y + 46);
      victim.x += (targetX - victim.x) * 0.16;
      victim.y += (targetY - victim.y) * 0.16;

      // 7.0 seconds reached -> Revive teammate!
      if (rescue.timer >= REVIVE_TICKS) {
        victim.status = "ALIVE";
        Sound.fx.revive();
        victim.vy = FLAP_STRENGTH;
        victim.ghost = GHOST_TICKS;
        rescue.active = false;
        screenShake = Math.max(screenShake, 8);
        spawnDebris(victim.x, victim.y, 26, ["#00ff88", "#ffffff", victim.color]);
      }
    }

    // Spawn pipes (hard mode: more often, with tighter gaps)
    if (--spawnTimer <= 0) {
      spawnTimer = isMonster ? HARD_INTERVAL : PIPE_INTERVAL;
      pipes.push(makePipe(VW, 1));
    }

    const leadX = Math.max(...birds.filter(b => b.status === "ALIVE").map(b => b.x), 80);

    for (let i = pipes.length - 1; i >= 0; i--) {
      const p = pipes[i];
      p.x -= pipeSpeed;
      if (p.grow < 1) p.grow = Math.min(1, p.grow + 0.045);

      if (!p.passed && p.x + PIPE_WIDTH < leadX) {
        p.passed = true;
        score++;
        Sound.fx.score();
        if (isLifeMilestone(score)) lifeMilestone();
      }

      // Only ALIVE birds collide with pipes; NETTED birds are shielded inside the net
      for (let idx = 0; idx < birds.length; idx++) {
        const b = birds[idx];
        if (b.status !== "ALIVE" || b.ghost > 0) continue;
        const r = b.r - 3;
        const inX = b.x + r > p.x && b.x - r < p.x + PIPE_WIDTH;
        const inY = b.y - r < p.top || b.y + r + nestDrop(b) > p.top + p.gap;
        if (inX && inY) {
          handleBirdHit(idx);
          if (state !== "PLAYING") return;
        }
      }

      if (p.x + PIPE_WIDTH < 0) pipes.splice(i, 1);
    }
  }

  // ---------- Rendering ----------
  function drawPipe(x, y, h, capAtBottom) {
    if (h <= 0.5) return;
    const capH = Math.min(22, h);
    const capY = capAtBottom ? y + h - capH : y;

    if (pipeTheme === "DAY") {
      ctx.fillStyle = "#73bf2e";
      ctx.strokeStyle = "#2d4c11";
      ctx.lineWidth = 2;
      ctx.fillRect(x, y, PIPE_WIDTH, h);
      ctx.strokeRect(x, y, PIPE_WIDTH, h);
      ctx.fillRect(x - 4, capY, PIPE_WIDTH + 8, capH);
      ctx.strokeRect(x - 4, capY, PIPE_WIDTH + 8, capH);
      ctx.fillStyle = "rgba(255,255,255,0.18)";
      ctx.fillRect(x + 6, y, 6, h);
      return;
    }

    const grad = ctx.createLinearGradient(x, 0, x + PIPE_WIDTH, 0);
    grad.addColorStop(0, "#2a0619");
    grad.addColorStop(0.45, "#4a0e2e");
    grad.addColorStop(1, "#240046");
    ctx.fillStyle = grad;
    ctx.strokeStyle = "#ff2a6d";
    ctx.lineWidth = 2;
    ctx.fillRect(x, y, PIPE_WIDTH, h);
    ctx.strokeRect(x, y, PIPE_WIDTH, h);
    ctx.fillStyle = "#4a0e2e";
    ctx.fillRect(x - 4, capY, PIPE_WIDTH + 8, capH);
    ctx.strokeRect(x - 4, capY, PIPE_WIDTH + 8, capH);

    ctx.fillStyle = "#ff2a6d";
    const start = capAtBottom ? y + 10 : y + capH + 10;
    const end = capAtBottom ? y + h - capH - 10 : y + h - 10;
    ctx.beginPath();
    for (let ty = start; ty < end; ty += 26) {
      ctx.moveTo(x, ty); ctx.lineTo(x - 8, ty + 6); ctx.lineTo(x, ty + 12);
      ctx.moveTo(x + PIPE_WIDTH, ty + 13); ctx.lineTo(x + PIPE_WIDTH + 8, ty + 19); ctx.lineTo(x + PIPE_WIDTH, ty + 25);
    }
    ctx.fill();

    ctx.beginPath();
    const tipDir = capAtBottom ? 1 : -1;
    const edge = capAtBottom ? y + h : y;
    for (let sx = x - 4; sx < x + PIPE_WIDTH + 4; sx += 12) {
      ctx.moveTo(sx, edge);
      ctx.lineTo(sx + 6, edge + 8 * tipDir);
      ctx.lineTo(sx + 12, edge);
    }
    ctx.fill();
  }

  function drawRescueNet() {
    if (!rescue.active) return;
    const rescuer = birds[rescue.rescuerIdx];
    const victim = birds[rescue.victimIdx];
    if (!rescuer || !victim) return;

    const endX = rescuer.x + (victim.x - rescuer.x) * rescue.castAnim;
    const endY = rescuer.y + (victim.y - rescuer.y) * rescue.castAnim;

    // Glowing cyan tow rope
    ctx.save();
    ctx.strokeStyle = "#00f5d4";
    ctx.lineWidth = 3;
    ctx.setLineDash([6, 4]);
    ctx.beginPath();
    ctx.moveTo(rescuer.x, rescuer.y + 6);
    ctx.quadraticCurveTo(
      (rescuer.x + endX) / 2 - 10,
      (rescuer.y + endY) / 2 + 12,
      endX,
      endY
    );
    ctx.stroke();
    ctx.setLineDash([]);

    if (rescue.castAnim > 0.55) {
      ctx.save();
      ctx.translate(victim.x, victim.y);

      // Woven net circle
      ctx.strokeStyle = "#00f5d4";
      ctx.fillStyle = "rgba(0, 245, 212, 0.2)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      if (family.inLove) {                    // they made a heart: the net is a heart
        const hs = victim.r + 17;
        ctx.moveTo(0, hs * 0.95);
        ctx.bezierCurveTo(-hs * 1.35, -hs * 0.05, -hs * 0.75, -hs * 1.25, 0, -hs * 0.45);
        ctx.bezierCurveTo(hs * 0.75, -hs * 1.25, hs * 1.35, -hs * 0.05, 0, hs * 0.95);
      } else {
        ctx.arc(0, 0, victim.r + 7, 0, Math.PI * 2);
      }
      ctx.fill();
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(-14, -14); ctx.lineTo(14, 14);
      ctx.moveTo(14, -14); ctx.lineTo(-14, 14);
      ctx.moveTo(-20, 0); ctx.lineTo(20, 0);
      ctx.moveTo(0, -20); ctx.lineTo(0, 20);
      ctx.stroke();

      // 7.0s circular revival countdown ring
      const progress = rescue.timer / REVIVE_TICKS;
      const remaining = Math.max(0, (REVIVE_TICKS - rescue.timer) / 60).toFixed(1);

      ctx.strokeStyle = "#00ff88";
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(0, 0, victim.r + 13, -Math.PI / 2, -Math.PI / 2 + progress * Math.PI * 2);
      ctx.stroke();

      // Countdown badge
      ctx.fillStyle = "rgba(0,0,0,0.8)";
      ctx.beginPath();
      ctx.roundRect(-22, victim.r + 16, 44, 15, 5);
      ctx.fill();
      ctx.fillStyle = "#00ff88";
      ctx.font = "bold 10px monospace";
      ctx.textAlign = "center";
      ctx.fillText(`${remaining}s`, 0, victim.r + 27);

      ctx.restore();
    }
    ctx.restore();
  }

  function drawMonsterBody(b, idx, mad) {
    const blinking = faces[idx]?.isBlinking;
    ctx.shadowColor = b.monsterStroke;
    ctx.shadowBlur = 14;
    ctx.fillStyle = mad ? "#7a0019" : b.monsterBody;
    ctx.strokeStyle = b.monsterStroke;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(0, 0, b.r + 2, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.shadowBlur = 0;

    // torn skin scraps still clinging on
    ctx.fillStyle = b.color;
    ctx.beginPath();
    ctx.moveTo(-14, 4); ctx.lineTo(-8, 8); ctx.lineTo(-12, 12); ctx.closePath();
    ctx.moveTo(-4, 14); ctx.lineTo(2, 11); ctx.lineTo(0, 17); ctx.closePath();
    ctx.fill();

    // horns
    ctx.fillStyle = b.monsterHorn;
    ctx.beginPath();
    ctx.moveTo(-8, -12); ctx.lineTo(-13, -26); ctx.lineTo(-1, -15); ctx.closePath();
    ctx.moveTo(3, -16); ctx.lineTo(8, -28); ctx.lineTo(11, -12); ctx.closePath();
    ctx.fill();

    // bat wing
    ctx.fillStyle = "#5c1040";
    ctx.beginPath();
    const wy = b.vy < -2 ? -8 : 2;
    ctx.moveTo(-4, 0); ctx.lineTo(-20, wy - 4); ctx.lineTo(-16, wy + 2);
    ctx.lineTo(-12, wy); ctx.lineTo(-10, wy + 6); ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // glowing eye
    ctx.shadowColor = "#ffbe0b";
    ctx.shadowBlur = 10;
    ctx.fillStyle = "#ffbe0b";
    ctx.beginPath(); ctx.arc(6, -5, 5, 0, Math.PI * 2); ctx.fill();
    ctx.shadowBlur = 0;
    if (b.status === "NETTED") {
      ctx.strokeStyle = "#d90429";
      ctx.beginPath();
      ctx.moveTo(3, -8); ctx.lineTo(9, -2);
      ctx.moveTo(9, -8); ctx.lineTo(3, -2);
      ctx.stroke();
    } else if (blinking && !mad && state !== "TRANSFORMING") {
      ctx.strokeStyle = "#d90429";
      ctx.beginPath(); ctx.moveTo(2, -5); ctx.lineTo(10, -5); ctx.stroke();
    } else {
      ctx.fillStyle = "#d90429";
      ctx.fillRect(6.5, -8, 2, 6);
    }

    // fangs
    const roar = state === "TRANSFORMING";
    if (roar) {
      ctx.fillStyle = "#1a0010";
      ctx.beginPath(); ctx.ellipse(12, 8, 7, 5, 0, 0, Math.PI * 2); ctx.fill();
    }
    ctx.fillStyle = "#fff";
    ctx.beginPath();
    ctx.moveTo(7, 5); ctx.lineTo(10, 12); ctx.lineTo(12, 5);
    ctx.moveTo(12, 5); ctx.lineTo(15, 12); ctx.lineTo(17, 5);
    if (roar) {
      ctx.moveTo(8, 13); ctx.lineTo(10.5, 8); ctx.lineTo(13, 13);
      ctx.moveTo(13, 13); ctx.lineTo(15.5, 8); ctx.lineTo(18, 13);
    }
    ctx.fill();
  }

  function jaggedEdge(fromX, toX, teethDir, offset) {
    const teeth = 6;
    const step = (toX - fromX) / teeth;
    for (let i = 1; i <= teeth; i++) {
      const midX = fromX + step * (i - 0.5);
      ctx.lineTo(midX, (5 * teethDir) + offset);
      ctx.lineTo(fromX + step * i, offset);
    }
  }

  function drawTongue(f) {
    if (f < TONGUE_START || f >= BURST_FRAME) return;
    const grow = easeOutCubic(clamp01((f - TONGUE_START) / (TONGUE_FULL - TONGUE_START)));
    const len = 12 + grow * 78;
    const w1 = Math.sin(f * 0.45) * 16 * grow;
    const w2 = Math.cos(f * 0.35) * 22 * grow;

    const P0 = { x: 2, y: 0 }, P1 = { x: len * 0.5, y: w1 }, P2 = { x: len, y: w2 };
    const pt = s => ({
      x: (1 - s) * (1 - s) * P0.x + 2 * (1 - s) * s * P1.x + s * s * P2.x,
      y: (1 - s) * (1 - s) * P0.y + 2 * (1 - s) * s * P1.y + s * s * P2.y
    });
    const tan = s => {
      const tx = 2 * (1 - s) * (P1.x - P0.x) + 2 * s * (P2.x - P1.x);
      const ty = 2 * (1 - s) * (P1.y - P0.y) + 2 * s * (P2.y - P1.y);
      const m = Math.hypot(tx, ty) || 1;
      return { x: tx / m, y: ty / m };
    };

    ctx.save();
    ctx.lineCap = "round";
    ctx.strokeStyle = "#8a0026";
    ctx.lineWidth = 9;
    ctx.beginPath();
    ctx.moveTo(P0.x, P0.y);
    ctx.quadraticCurveTo(P1.x, P1.y, P2.x, P2.y);
    ctx.stroke();
    ctx.strokeStyle = "#ff0a54";
    ctx.lineWidth = 6;
    ctx.stroke();
    ctx.strokeStyle = "#ff758f";
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.fillStyle = "#ffe5ec";
    let side = 1;
    for (let s = 0.25; s <= 0.92; s += 0.11) {
      const p = pt(s), t = tan(s);
      const nx = -t.y * side, ny = t.x * side;
      ctx.beginPath();
      ctx.moveTo(p.x - t.x * 3.5 + nx * 2, p.y - t.y * 3.5 + ny * 2);
      ctx.lineTo(p.x + t.x * 2 + nx * 10, p.y + t.y * 2 + ny * 10);
      ctx.lineTo(p.x + t.x * 3.5 + nx * 2, p.y + t.y * 3.5 + ny * 2);
      ctx.closePath();
      ctx.fill();
      side = -side;
    }

    const tip = pt(1), tt = tan(1);
    const nx = -tt.y, ny = tt.x;
    ctx.strokeStyle = "#ff0a54";
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(tip.x, tip.y);
    ctx.lineTo(tip.x + tt.x * 9 + nx * 6, tip.y + tt.y * 9 + ny * 6);
    ctx.moveTo(tip.x, tip.y);
    ctx.lineTo(tip.x + tt.x * 9 - nx * 6, tip.y + tt.y * 9 - ny * 6);
    ctx.stroke();
    ctx.restore();
  }

  function drawSplitBird(b) {
    const f = transformTimer;
    const r = b.r;
    const split = easeOutCubic(clamp01(f / SPLIT_END));
    const pulse = f > SPLIT_END ? Math.sin(f * 0.6) * 2 + (f - SPLIT_END) * 0.15 : 0;
    const gap = split * 16 + pulse;

    const amp = 2 + (f / BURST_FRAME) * 4;
    ctx.translate((Math.random() - 0.5) * amp, (Math.random() - 0.5) * amp);

    ctx.fillStyle = "#4a041c";
    ctx.beginPath();
    ctx.ellipse(0, 0, r * 0.95, Math.max(2, gap * 0.75 + 2), 0, 0, Math.PI * 2);
    ctx.fill();

    if (f > 35) {
      ctx.shadowColor = "#ffbe0b";
      ctx.shadowBlur = 8;
      ctx.fillStyle = "#ffbe0b";
      ctx.beginPath();
      ctx.arc(-4, 0, 1.6, 0, Math.PI * 2);
      ctx.arc(4, 0, 1.6, 0, Math.PI * 2);
      ctx.fill();
      ctx.shadowBlur = 0;
    }

    drawTongue(f);

    // top half of skin
    ctx.save();
    ctx.translate(0, -gap * 0.65);
    ctx.rotate(-split * 0.35);
    ctx.fillStyle = b.color;
    ctx.strokeStyle = "#000";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(0, 0, r, Math.PI, 0);
    jaggedEdge(r, -r, 1, 0);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = "#fff";
    ctx.beginPath(); ctx.arc(6, -6, 5.5, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    ctx.fillStyle = "#000";
    ctx.beginPath(); ctx.arc(7, -6, 1.3, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = "#f25c19";
    ctx.beginPath();
    ctx.moveTo(11, -2); ctx.lineTo(21, -1); ctx.lineTo(13, 1);
    ctx.closePath();
    ctx.fill(); ctx.stroke();
    ctx.restore();

    // bottom half of skin
    ctx.save();
    ctx.translate(0, gap * 0.65);
    ctx.rotate(split * 0.35);
    ctx.fillStyle = b.color;
    ctx.strokeStyle = "#000";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI);
    jaggedEdge(-r, r, -1, 0);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = b.wingColor;
    ctx.beginPath(); ctx.ellipse(-5, 6, 7, 4, 0.3, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    ctx.restore();
  }

  function drawSingleBird(b, idx) {
    const mad = state === "TANTRUM" && tantrumBirdIdx === idx && tantrumPhase === "SCOLDING";
    const screaming = state === "TANTRUM" && tantrumBirdIdx === idx && tantrumPhase === "FLY_OUT";
    const transforming = state === "TRANSFORMING";
    const warn = state === "WARNING" && warnBirdIdx === idx;
    const warnP = warn ? warnTimer / WARNING_DURATION : 0;
    const blinking = faces[idx]?.isBlinking;

    ctx.save();
    ctx.translate(b.x, b.y);

    if (transforming && !isMonster) {
      drawSplitBird(b);
      ctx.restore();
      return;
    }

    if (b.status === "NETTED") {
      ctx.rotate(Math.sin(tick * 0.22) * 0.35);
    } else if (mad || transforming) {
      const a = transforming ? 4 : 5;
      ctx.translate((Math.random() - 0.5) * a, (Math.random() - 0.5) * a);
    } else if (warn) {
      const a = 0.5 + warnP * warnP * 5;
      ctx.translate((Math.random() - 0.5) * a, (Math.random() - 0.5) * a);
      ctx.scale(1 + warnP * 0.12, 1 + warnP * 0.12);
    } else if (state === "COUNTDOWN") {
      ctx.translate(0, Math.sin(countdownTimer * 0.25 + idx) * 3);
    } else if (screaming) {
      ctx.rotate(-0.6);
    } else if (state !== "START") {
      ctx.rotate(Math.max(-0.5, Math.min(Math.PI / 2.5, b.vy * 0.07)));
    }

    if (transforming) {
      const p = clamp01((transformTimer - BURST_FRAME) / 12);
      const s = 0.6 + easeOutBack(p) * 0.4;
      ctx.scale(s, s);
    }
    if (b.ghost > 0 && Math.floor(b.ghost / 5) % 2 === 0) ctx.globalAlpha = 0.45;

    ctx.lineWidth = 2;

    if (!isMonster) {
      const flush = Math.min(1, warnP * 1.3);
      const warnColor = `rgb(${247 + (255 - 247) * flush | 0}, ${213 - (213 - 110) * flush | 0}, ${29 + (70 - 29) * flush | 0})`;
      const old = isOld(b);
      ctx.fillStyle = mad ? "#ff4d4d" : (warn ? warnColor : old ? "#cfcfcf" : b.color);
      ctx.strokeStyle = "#000";
      ctx.beginPath();
      ctx.arc(0, 0, b.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      const wingUp = b.vy < -2 || screaming;
      ctx.fillStyle = mad ? "#c92a2a" : old ? "#a5a5a5" : b.wingColor;
      ctx.beginPath();
      ctx.ellipse(-5, wingUp ? -3 : 3, 8, 5, wingUp ? -0.5 : 0.3, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = "#fff";
      ctx.beginPath();
      ctx.arc(6, -5, 5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      if (b.status === "NETTED") {
        // Dizzy X eye while inside the rescue net
        ctx.strokeStyle = "#000";
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(3.5, -7.5); ctx.lineTo(8.5, -2.5);
        ctx.moveTo(8.5, -7.5); ctx.lineTo(3.5, -2.5);
        ctx.stroke();
      } else if (warn) {
        ctx.fillStyle = "#000";
        ctx.beginPath(); ctx.arc(8.5, -7, 2.2, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = "#000";
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.moveTo(0, -11 + warnP * -1); ctx.lineTo(12, -9 + warnP * 3);
        ctx.stroke();
        ctx.lineWidth = 2;
      } else if (blinking && !mad) {
        ctx.beginPath(); ctx.moveTo(2, -5); ctx.lineTo(10, -5); ctx.stroke();
      } else {
        ctx.fillStyle = "#000";
        ctx.beginPath(); ctx.arc(7.5, -4, 2.2, 0, Math.PI * 2); ctx.fill();
      }

      ctx.fillStyle = "#f25c19";
      ctx.beginPath();
      if (screaming || mad) {
        ctx.moveTo(11, -1); ctx.lineTo(22, -2); ctx.lineTo(12, 3);
        ctx.moveTo(12, 5); ctx.lineTo(21, 9); ctx.lineTo(11, 9);
      } else {
        ctx.moveTo(11, 0); ctx.lineTo(21, 3); ctx.lineTo(11, 7);
      }
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    } else {
      drawMonsterBody(b, idx, mad);
    }
    drawAccessories(b, idx);

    if (mad) {
      ctx.strokeStyle = isMonster ? "#ff2a6d" : "#000";
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(0, -13); ctx.lineTo(12, -8);
      ctx.stroke();
      ctx.strokeStyle = "#d90429";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(-14, -16); ctx.lineTo(-10, -12);
      ctx.moveTo(-10, -16); ctx.lineTo(-14, -12);
      ctx.stroke();
    }
    ctx.restore();

    // Upright P1 / P2 badge above bird in 2P mode
    if (playerMode === 2 && state !== "TRANSFORMING") {
      outlinedText(b.name, b.x, b.y - b.r - 8, "bold 10px sans-serif", b.color);
    }
  }

  function drawSpotlight() {
    const focusBird = (state === "WARNING" || state === "TRANSFORMING") ? (birds[warnBirdIdx] || birds[0]) : birds[0];
    if (!focusBird) return;

    if (state === "WARNING") {
      const s = clamp01(warnTimer / 40) * (0.25 + 0.35 * (warnTimer / WARNING_DURATION));
      const grad = ctx.createRadialGradient(focusBird.x, focusBird.y, 30, focusBird.x, focusBird.y, 320);
      grad.addColorStop(0, "rgba(0,0,0,0)");
      grad.addColorStop(1, `rgba(15,0,20,${s})`);
      ctx.fillStyle = grad;
      ctx.fillRect(-10, -10, VW + 20, VH + 20);
      return;
    }
    if (state !== "TRANSFORMING") return;
    const f = transformTimer;
    const strength = clamp01(Math.min(f / 10, (TRANSFORM_DURATION - f) / 18));
    const pulse = f >= BURST_FRAME && f < BURST_FRAME + 6 ? 0.35 : 0;
    const grad = ctx.createRadialGradient(focusBird.x, focusBird.y, 22, focusBird.x, focusBird.y, 270);
    grad.addColorStop(0, "rgba(0,0,0,0)");
    grad.addColorStop(0.35, `rgba(15,0,20,${0.35 * strength})`);
    grad.addColorStop(1, `rgba(15,0,20,${0.82 * strength})`);
    ctx.fillStyle = grad;
    ctx.fillRect(-10, -10, VW + 20, VH + 20);
    if (pulse) {
      ctx.fillStyle = `rgba(255,42,109,${pulse * (1 - (f - BURST_FRAME) / 6)})`;
      ctx.fillRect(-10, -10, VW + 20, VH + 20);
    }
  }

  function drawDialogue(d) {
    const speaker = birds[warnBirdIdx] || birds[0];
    const { box, shown, cursorLine, typing, boxT } = d;
    const ominous = box.ominous;
    const crash = !!box.crashout;
    const bw = crash ? 330 : 310, bh = crash ? 86 : 70, pad = 16;
    const bx = Math.max(10, Math.min(VW - bw - 10, speaker.x - 90));
    const tailGap = 26;

    // Other birds the bubble shouldn't cover (co-op)
    const others = birds.filter(o => o !== speaker);
    let aboveY = speaker.y - speaker.r - tailGap - bh;
    for (const o of others) {
      if (o.y < speaker.y && o.y + o.r + 10 > aboveY) aboveY = Math.min(aboveY, o.y - o.r - 12 - bh);
    }
    const above = aboveY >= 104;
    let belowY = speaker.y + speaker.r + tailGap;
    for (const o of others) {
      if (o.y >= speaker.y && o.y - o.r - 10 < belowY + bh) belowY = Math.max(belowY, o.y + o.r + 14);
    }
    const by = above ? aboveY : Math.min(belowY, VH - GROUND_H - bh - 40);
    const edgeY = above ? by + bh : by;
    const tipY = above ? speaker.y - speaker.r - 6 : speaker.y + speaker.r + 6;

    const pop = easeOutBack(clamp01(boxT / 12));
    const fonts = crash ? ["900 24px sans-serif", "900 29px sans-serif"] : ["600 18px sans-serif", "500 16px sans-serif"];
    const calm = !ominous;                         // first box: a clean card in the game's UI style

    ctx.save();
    if (crash) ctx.translate((Math.random() - 0.5) * 5, (Math.random() - 0.5) * 5);  // the whole box shakes
    ctx.translate(bx + bw / 2, by + bh / 2);
    ctx.scale(pop, pop);
    ctx.translate(-(bx + bw / 2), -(by + bh / 2));

    const fill = ominous ? "#1a0010" : "rgba(17,24,41,0.94)";
    const stroke = ominous ? "#ff2a6d" : speaker.color || "#f7d51d";
    ctx.fillStyle = fill;
    ctx.strokeStyle = stroke;
    ctx.lineWidth = calm ? 2 : 2.5;

    const tx = Math.min(Math.max(speaker.x - 6, bx + 24), bx + bw - 48);
    const r = 14;
    ctx.beginPath();
    ctx.moveTo(bx + r, by);
    if (!above) { ctx.lineTo(tx, by); ctx.lineTo(speaker.x + 4, tipY); ctx.lineTo(tx + 22, by); }
    ctx.lineTo(bx + bw - r, by);
    ctx.arcTo(bx + bw, by, bx + bw, by + r, r);
    ctx.lineTo(bx + bw, by + bh - r);
    ctx.arcTo(bx + bw, by + bh, bx + bw - r, by + bh, r);
    if (above) { ctx.lineTo(tx + 22, edgeY); ctx.lineTo(speaker.x + 4, tipY); ctx.lineTo(tx, edgeY); }
    ctx.lineTo(bx + r, by + bh);
    ctx.arcTo(bx, by + bh, bx, by + bh - r, r);
    ctx.lineTo(bx, by + r);
    ctx.arcTo(bx, by, bx + r, by, r);
    ctx.closePath();
    if (ominous) { ctx.shadowColor = "#ff2a6d"; ctx.shadowBlur = 14; }
    else { ctx.shadowColor = "rgba(0,0,0,0.45)"; ctx.shadowBlur = 18; ctx.shadowOffsetY = 4; }
    ctx.fill();
    ctx.shadowBlur = 0; ctx.shadowOffsetY = 0;
    ctx.stroke();
    if (calm) {
      // speaker badge: the bird itself, sitting on the card's top-left corner
      ctx.fillStyle = "rgba(17,24,41,1)";
      ctx.beginPath(); ctx.arc(bx + 22, by, 13, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = stroke; ctx.lineWidth = 2; ctx.stroke();
      drawIcon(ctx, speaker.id === 1 ? "birdBlue" : "bird", bx + 22, by, 19);
    }

    ctx.textAlign = "left";
    ctx.textBaseline = "alphabetic";
    box.lines.forEach((line, i) => {
      ctx.font = fonts[i];
      const fullW = ctx.measureText(line.full).width;
      const x0 = bx + bw / 2 - Math.min(fullW, bw - pad * 2) / 2;
      const y = crash ? by + 35 + i * 34 : by + 29 + i * 24;
      const text = shown[i];
      if (crash) {
        // every letter jitters on its own
        let lx = x0;
        for (const ch of text) {
          ctx.fillStyle = i === 1 ? "#ff2a6d" : "#ff8fab";
          ctx.fillText(ch, lx + (Math.random() - 0.5) * 3, y + (Math.random() - 0.5) * 4);
          lx += ctx.measureText(ch).width;
        }
        return;
      }
      const shake = ominous && i === 1 ? (Math.random() - 0.5) * 1.2 : 0;
      // draw segment by segment so emphasised words can take the accent colour
      let lx = x0 + shake, rest = text;
      for (const seg of line) {
        if (!rest) break;
        const part = rest.slice(0, seg.t.length);
        rest = rest.slice(seg.t.length);
        ctx.fillStyle = ominous ? (i === 1 ? "#ff2a6d" : "#ffb3c6") : seg.em ? "#ffd166" : "#eef2f8";
        ctx.fillText(part, lx, y);
        lx += ctx.measureText(part).width;
      }

      if (i === cursorLine && (typing || Math.floor(boxT / 16) % 2 === 0)) {
        ctx.fillStyle = ominous ? "#ff2a6d" : "#ffd166";
        ctx.fillRect(lx + 2, y - 14, 2, 17);
      }
    });
    ctx.restore();
  }

  // "It's multiplayer now" box with a bouncing arrow pointing at the camera's divider line
  function drawMultiplayerIntro() {
    const W = VW, H = VH;
    const d = dialogueAt(introTimer, MP_DIALOGUE);
    const fadeIn = clamp01(introTimer / 15);
    const fadeOut = clamp01((MP_INTRO_DURATION - introTimer) / 15);
    const a = Math.min(fadeIn, fadeOut);

    // camera box geometry (matches drawWebcam in co-op)
    const camW = 136, camH = 90, camPad = 10;
    const camX = W - camW - camPad, camY = camPad;
    const dividerX = camX + camW / 2;

    ctx.save();
    ctx.globalAlpha = a;

    // dim the game but leave a bright window around the camera box
    ctx.fillStyle = "rgba(5,10,20,0.55)";
    ctx.beginPath();
    ctx.rect(0, 0, W, H);
    ctx.roundRect(camX - 6, camY - 6, camW + 12, camH + 12, 8);
    ctx.fill("evenodd");

    // dialogue box
    const bw = 330, bh = 76, by = 176;
    const camW0 = 136, camPad0 = 10;
    const bx = Math.max(10, Math.min(W - bw - 10, (W - camW0 - camPad0 + camW0 / 2) - bw + 70));
    const pop = easeOutBack(clamp01(d.boxT / 12));
    ctx.save();
    ctx.translate(bx + bw / 2, by + bh / 2);
    ctx.scale(pop, pop);
    ctx.translate(-(bx + bw / 2), -(by + bh / 2));
    ctx.fillStyle = "#fff";
    ctx.strokeStyle = "#00f5d4";
    ctx.lineWidth = 3;
    ctx.shadowColor = "#00f5d4";
    ctx.shadowBlur = 16;
    ctx.beginPath();
    ctx.roundRect(bx, by, bw, bh, 14);
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.stroke();

    // two little bird icons in the corners
    [[bx + 2, "#f7d51d"], [bx + bw - 2, "#4cc9f0"]].forEach(([ix, col]) => {
      ctx.fillStyle = col;
      ctx.strokeStyle = "#000";
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(ix, by + 2, 9, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    });

    const fonts = ["bold 16px sans-serif", "bold 14px sans-serif"];
    ctx.textAlign = "left";
    d.box.lines.forEach((line, i) => {
      ctx.font = fonts[i];
      const fullW = ctx.measureText(line.full).width;
      const x0 = bx + bw / 2 - Math.min(fullW, bw - 24) / 2;
      const ty = by + 31 + i * 25;
      const text = d.shown[i];
      ctx.fillStyle = i === 1 ? "#0a7f73" : "#222";
      ctx.fillText(text, x0, ty);
      if (i === d.cursorLine && (d.typing || Math.floor(d.boxT / 16) % 2 === 0)) {
        ctx.fillStyle = "#0a7f73";
        ctx.fillRect(x0 + ctx.measureText(text).width + 2, ty - 13, 2.5, 16);
      }
    });
    ctx.restore();

    // bouncing arrow from the box up to the divider line
    const bob = Math.sin(introTimer * 0.2) * 5;
    const tipY = camY + camH + 8 + bob;
    const tailY = by - 8;
    ctx.strokeStyle = "#00f5d4";
    ctx.fillStyle = "#00f5d4";
    ctx.lineWidth = 4;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(dividerX, tailY);
    ctx.lineTo(dividerX, tipY + 12);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(dividerX, tipY);
    ctx.lineTo(dividerX - 10, tipY + 14);
    ctx.lineTo(dividerX + 10, tipY + 14);
    ctx.closePath();
    ctx.fill();

    // side labels under the camera box
    ctx.font = "bold 11px sans-serif";
    ctx.lineWidth = 3;
    ctx.lineJoin = "round";
    ctx.strokeStyle = "#000";
    ctx.textAlign = "right";
    ctx.strokeText("◀ P1 side", dividerX - 10, camY + camH + 44);
    ctx.fillStyle = "#f7d51d";
    ctx.fillText("◀ P1 side", dividerX - 10, camY + camH + 44);
    ctx.textAlign = "left";
    ctx.strokeText("P2 side ▶", dividerX + 10, camY + camH + 44);
    ctx.fillStyle = "#4cc9f0";
    ctx.fillText("P2 side ▶", dividerX + 10, camY + camH + 44);
    ctx.restore();
  }

  function drawSpeech() {
    if (state === "WARNING") {
      drawDialogue(dialogueAt(warnTimer));
      const hintA = clamp01((warnTimer - 15) / 15);
      if (hintA > 0) {
        ctx.save();
        ctx.globalAlpha = hintA;
        outlinedText(playerMode === 2 ? `:smile: ${(birds[warnBirdIdx] || birds[0]).name}'s smile was spotted!` : ":smile: Your smile was spotted!", VW / 2, VH - GROUND_H - 22, "bold 15px sans-serif", "#ffb3c6");
        ctx.restore();
      }
      return;
    }
    if (state === "TRANSFORMING" && isMonster) {
      const lead = birds[warnBirdIdx] || birds[0];
      const p = clamp01((transformTimer - BURST_FRAME) / 10);
      ctx.save();
      ctx.translate(Math.min(lead.x + 75, VW - 80), Math.max(40, lead.y - 38));
      ctx.rotate(-0.08);
      const s = 0.5 + easeOutBack(p) * 0.5;
      ctx.scale(s, s);
      outlinedText("MUAHAHAHA!!", (Math.random() - 0.5) * 3, 0, "900 26px sans-serif", "#ff2a6d");
      ctx.restore();
      return;
    }
    if (state !== "TANTRUM") return;
    const b = birds[tantrumBirdIdx];
    if (tantrumPhase === "FLY_OUT") {
      const shake = (Math.random() - 0.5) * 4;
      outlinedText("AAAAAAA!!", b.x + 70 + shake, Math.max(48, b.y + 40), "bold 26px sans-serif", "#ff2a6d");
      return;
    }
    const bw = 260, bh = 44;
    const bx = Math.max(10, Math.min(VW - bw - 10, b.x - 60));
    const by = Math.max(110, b.y - 90);
    ctx.fillStyle = "#fff";
    ctx.strokeStyle = "#000";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(bx, by, bw, bh, 12);
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(bx + 40, by + bh - 1);
    ctx.lineTo(b.x + 8, b.y - b.r - 6);
    ctx.lineTo(bx + 64, by + bh - 1);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = "#fff";
    ctx.fillRect(bx + 41, by + bh - 3, 22, 4);

    ctx.fillStyle = "#d90429";
    ctx.font = "bold 15px sans-serif";
    ctx.textAlign = "center";
    const prefix = playerMode === 2 ? `${b.name}: ` : "";
    ctx.fillText(`${prefix}STOP BLINKING SO FAST!!`, bx + bw / 2 + (Math.random() - 0.5) * 2, by + 28);
  }

  function drawWebcam() {
    const w = playerMode === 2 ? 136 : 120, h = 90, pad = 10;
    const x = VW - w - pad, y = pad;

    ctx.fillStyle = "#000";
    ctx.fillRect(x, y, w, h);

    if (visionStatus === "ready") {
      ctx.save();
      ctx.translate(x + w, y);
      ctx.scale(-1, 1);
      ctx.drawImage(video, 0, 0, w, h);
      ctx.restore();

      // Center divider line for 2P split-camera zone
      if (playerMode === 2) {
        const intro = state === "MP_INTRO";
        if (intro) {
          // tint each player's half so it's obvious who owns which side
          const pulse = 0.18 + 0.1 * Math.sin(introTimer * 0.15);
          ctx.fillStyle = `rgba(247,213,29,${pulse})`;
          ctx.fillRect(x, y, w / 2, h);
          ctx.fillStyle = `rgba(76,201,240,${pulse})`;
          ctx.fillRect(x + w / 2, y, w / 2, h);
        }
        ctx.strokeStyle = intro ? "#fff" : "rgba(255,255,255,0.45)";
        ctx.lineWidth = intro ? 3 : 1;
        ctx.setLineDash(intro ? [] : [3, 3]);
        ctx.beginPath();
        ctx.moveTo(x + w / 2, y);
        ctx.lineTo(x + w / 2, y + h);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.font = "bold 10px sans-serif";
        ctx.textAlign = "left";
        ctx.lineWidth = 3;
        ctx.lineJoin = "round";
        ctx.strokeStyle = "#000";
        ctx.strokeText("P1", x + 4, y + 13);
        ctx.fillStyle = "#f7d51d";
        ctx.fillText("P1", x + 4, y + 13);
        ctx.textAlign = "right";
        ctx.strokeText("P2", x + w - 4, y + 13);
        ctx.fillStyle = "#4cc9f0";
        ctx.fillText("P2", x + w - 4, y + 13);
      }
    } else {
      ctx.fillStyle = "#bbb";
      ctx.font = "11px monospace";
      ctx.textAlign = "center";
      ctx.fillText(visionStatus === "loading" ? "Loading camera…" : "No camera", x + w / 2, y + h / 2 + 4);
    }

    const anyBlink = faces[0].isBlinking || (playerMode === 2 && faces[1].isBlinking);
    ctx.strokeStyle = anyBlink ? "#00ff66" : (isMonster ? "#ff2a6d" : "#ffffff");
    ctx.lineWidth = anyBlink ? 4 : 2;
    ctx.strokeRect(x, y, w, h);

    if (visionStatus === "ready") {
      ctx.fillStyle = "rgba(0,0,0,0.7)";
      ctx.fillRect(x, y + h - 16, w, 16);
      ctx.font = "10px monospace";
      ctx.textAlign = "left";

      if (playerMode === 1) {
        if (!faces[0].found) {
          ctx.fillStyle = "#ff7070";
          ctx.fillText("NO FACE", x + 5, y + h - 5);
        } else {
          ctx.fillStyle = faces[0].isBlinking ? "#00ff66" : "#fff";
          ctx.fillText(`EYE ${faces[0].ear.toFixed(2)}`, x + 4, y + h - 5);
          ctx.fillStyle = faces[0].smileScore > SMILE_THRESHOLD ? "#ff2a6d" : "#fff";
          ctx.textAlign = "right";
          ctx.fillText(`SMILE ${faces[0].smileScore.toFixed(2)}`, x + w - 4, y + h - 5);
        }
      } else {
        ctx.fillStyle = faces[0].found ? (faces[0].isBlinking ? "#00ff66" : "#f7d51d") : "#ff7070";
        ctx.fillText(faces[0].found ? `P1:${faces[0].ear.toFixed(2)}` : "P1:--", x + 4, y + h - 5);

        ctx.fillStyle = faces[1].found ? (faces[1].isBlinking ? "#00ff66" : "#4cc9f0") : "#ff7070";
        ctx.fillText(faces[1].found ? `P2:${faces[1].ear.toFixed(2)}` : "P2:--", x + w / 2 + 4, y + h - 5);
      }
    }
  }

  function outlinedText(text, x, y, font, fill = "#fff") {
    drawRichText(ctx, text, x, y, { font, color: fill });   // supports :icon: tokens
  }

  function drawSky(W, H) {
    if (skyNightAlpha < 1) {
      ctx.fillStyle = "#70c5ce";
      ctx.fillRect(-10, -10, W + 20, H + 20);
      ctx.fillStyle = "rgba(255,255,255,0.55)";
      for (let k = 0; k * 400 < W; k++) for (const [cx0, py, s] of [[60, 120, 1], [250, 80, 1.3], [180, 200, 0.8]]) {
        const px = cx0 + k * 400 + (k % 2) * 40;
        ctx.beginPath();
        ctx.arc(px, py, 18 * s, 0, Math.PI * 2);
        ctx.arc(px + 20 * s, py - 8 * s, 22 * s, 0, Math.PI * 2);
        ctx.arc(px + 42 * s, py, 16 * s, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    if (skyNightAlpha <= 0) return;

    ctx.save();
    ctx.globalAlpha = skyNightAlpha;
    ctx.fillStyle = "#0e061c";
    ctx.fillRect(-10, -10, W + 20, H + 20);
    const now = performance.now() / 600;
    for (const s of stars) {
      ctx.globalAlpha = skyNightAlpha * (0.5 + 0.5 * Math.sin(now + s.t));
      ctx.fillStyle = "#e0aaff";
      ctx.beginPath();
      ctx.arc(s.x * W, s.y, s.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = skyNightAlpha;
    ctx.shadowColor = "#9d4edd";
    ctx.shadowBlur = 30;
    ctx.fillStyle = "#9d4edd";
    ctx.beginPath(); ctx.arc(75, 110, 28, 0, Math.PI * 2); ctx.fill();
    ctx.shadowBlur = 0;
    ctx.fillStyle = "#0e061c";
    ctx.beginPath(); ctx.arc(86, 102, 24, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }

  function draw() {
    const W = VW, H = VH, cx = W / 2;
    const groundY = H - GROUND_H;

    ctx.save();
    if (screenShake > 0) {
      const m = Math.min(12, screenShake * 0.7);
      ctx.translate((Math.random() - 0.5) * m, (Math.random() - 0.5) * m);
    }

    drawSky(W, H);

    if (pipeAnimScale > 0.01) {
      for (const p of pipes) {
        const sc = pipeAnimScale * easeOutBack(p.grow == null ? 1 : p.grow);
        drawPipe(p.x, 0, p.top * sc, true);
        const fullBottomY = p.top + p.gap;
        const bh = (groundY - fullBottomY) * sc;
        drawPipe(p.x, groundY - bh, bh, false);
      }
    }

    const night = pipeTheme === "NIGHT";
    ctx.fillStyle = night ? "#1a051d" : "#ded895";
    ctx.fillRect(-10, groundY, W + 20, GROUND_H + 10);
    ctx.fillStyle = night ? "#7209b7" : "#73bf2e";
    ctx.fillRect(-10, groundY, W + 20, 8);
    ctx.fillStyle = night ? "#3c096c" : "#c9c27a";
    for (let gx = -groundOffset; gx < W; gx += 24) ctx.fillRect(gx, groundY + 14, 12, 4);

    drawSpotlight();

    for (const pt of particles) {
      ctx.save();
      ctx.globalAlpha = Math.min(1, pt.life / 20);
      ctx.translate(pt.x, pt.y);
      ctx.rotate(pt.rot);
      ctx.fillStyle = pt.color;
      ctx.beginPath();
      ctx.moveTo(-pt.size / 2, -pt.size * 0.3);
      ctx.lineTo(pt.size / 2, -pt.size * 0.4);
      ctx.lineTo(pt.size * 0.3, pt.size * 0.3);
      ctx.lineTo(-pt.size * 0.4, pt.size * 0.2);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    drawRescueNet();
    drawFamily();
    drawRival();
    birds.forEach((b, idx) => drawSingleBird(b, idx));
    drawHitLabels();
    drawFloaters();
    drawSpeech();

    // UI (during the multiplayer intro, draw whatever screen it paused)
    const uiState = state === "MP_INTRO" ? introReturn : state;
    if (uiState === "PLAYING" || uiState === "TANTRUM" || uiState === "TRANSFORMING" || uiState === "WARNING" || uiState === "COUNTDOWN" || uiState === "PAUSED") {
      if (uiState === "PAUSED") {
        ctx.fillStyle = "rgba(0,0,0,0.45)";
        ctx.fillRect(-10, -10, VW + 20, VH + 20);
        outlinedText(":pause: PAUSED", cx, VH * 0.4, "900 44px sans-serif");
        outlinedText(":thumb: Thumbs up to resume", cx, VH * 0.4 + 42, "bold 20px sans-serif", "#00f5d4");
      }
      if (uiState === "COUNTDOWN") drawCountdown();
      outlinedText(score, cx, 70, "bold 44px sans-serif");
      drawLifeHud();
      drawToasts();
      if (isMonster) {
        const pulse = 1 + Math.sin(performance.now() / 160) * 0.06;
        ctx.save();
        ctx.translate(cx, 96);
        ctx.scale(pulse, pulse);
        outlinedText(":devil: HARD MODE", 0, 0, "900 15px sans-serif", "#ff2a6d");
        ctx.restore();
      }
      if (rescue.active) {
        const rName = birds[rescue.rescuerIdx].name;
        const vName = birds[rescue.victimIdx].name;
        outlinedText(`${rName} CARRYING ${vName} IN NET!`, cx, 122, "bold 13px sans-serif", "#00f5d4");
      }
    } else if (uiState === "START") {
      ctx.fillStyle = "rgba(0,0,0,0.4)";
      ctx.fillRect(-10, -10, W + 20, H + 20);
      if (state !== "MP_INTRO") outlinedText("BLINK BIRD", cx, 165, "bold 40px sans-serif"); // makes room for the intro arrow
      if (state !== "MP_INTRO") { drawStartButtons(); drawLeaderboard(); }

      // Mode is picked automatically from the faces in front of the camera
      const pillW = 230, pillH = 34, pillX = cx - pillW / 2, pillY = 288;
      ctx.fillStyle = playerMode === 2 ? "#4cc9f0" : "#f7d51d";
      ctx.strokeStyle = "#000";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.roundRect(pillX, pillY, pillW, pillH, 17);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = "#000";
      ctx.font = "bold 14px sans-serif";
      ctx.textAlign = "center";
      drawRichText(ctx, playerMode === 2 ? ":people:  2 PLAYERS · CO-OP" : ":person:  1 PLAYER · SOLO", cx, pillY + 22, { font: "bold 14px sans-serif", color: "#000", outline: false });

      if (net.connected) {
        outlinedText(net.ready ? ":check: Ready! Waiting for your rival…" : (handsFailed ? ":globe: Rival connected: blink when you're ready" : ":globe: Rival connected: :peace: peace sign (or Space) when ready"), cx, 360, "bold 20px sans-serif", "#00f5d4");
        if (net.rivalReady && !net.ready) outlinedText("Your rival is ready!", cx, 336, "bold 14px sans-serif", "#ffd166");
      } else outlinedText(handsFailed ? "Blink or press Space to start" : visionStatus === "error" ? "Press Space to start" : ":peace: Peace sign to start", cx, 360, "bold 22px sans-serif");
      if (!net.connected && !handsFailed && visionStatus !== "error") outlinedText("or press Space / click", cx, 412, "12px sans-serif", "#cde");
      if (playerMode === 2) {
        outlinedText("Left face = P1 (yellow) · Right face = P2 (blue)", cx, 386, "12px sans-serif", "#4cc9f0");
        if (visionStatus === "ready") outlinedText(":heartHands: Make a heart with your hands to fall in love", cx, 406, "12px sans-serif", "#ffb3c6");
      } else if (!net.connected) {
        outlinedText("...and don't smile. Or else.", cx, 386, "italic 15px sans-serif", "#ffb3c6");
      }

      let sub = "";
      if (visionStatus === "loading") sub = "Loading face model…";
      if (visionStatus === "error") sub = "No camera: Space = P1 · ↑ = P2 · 1 / 2 = players · M = transform";
      if (sub) outlinedText(sub, cx, 434, "11px sans-serif");
      if (visionStatus === "error" && cameraProblem) outlinedText(":warning: " + cameraProblem, cx, 452, "bold 12px sans-serif", "#ffb3c6");
      outlinedText(`Best: ${best}`, cx, 468, "16px sans-serif");
    } else if (uiState === "GAMEOVER") {
      ctx.fillStyle = "rgba(0,0,0,0.45)";
      ctx.fillRect(-10, -10, W + 20, H + 20);
      if (isMonster) outlinedText("MUAHAHAHA!", cx, 220, "bold 40px sans-serif", "#ff2a6d");
      else outlinedText(birds.length === 2 ? "BOTH BIRDS DOWN!" : "GAME OVER", cx, 220, "bold 36px sans-serif");

      ctx.fillStyle = isMonster ? "#2a0619" : "#ded895";
      ctx.strokeStyle = isMonster ? "#ff2a6d" : "#543847";
      ctx.lineWidth = 3;
      ctx.fillRect(cx - 100, 250, 200, 90);
      ctx.strokeRect(cx - 100, 250, 200, 90);
      ctx.fillStyle = isMonster ? "#ffb3c6" : "#543847";
      ctx.textAlign = "center";
      ctx.font = "bold 20px sans-serif";
      ctx.fillText(`Score: ${score}`, cx, 285);
      ctx.fillText(`Best: ${best}`, cx, 318);

      if (net.racing || net.connected) {
        // online race result
        let head = "", col = "#fff";
        const outcome = net.result ? net.result.outcome : rival && !rival.alive ? (score > rival.score ? "win" : score < rival.score ? "lose" : "draw") : null;
        if (rival && rival.alive && !net.result) { head = `${net.rivalName} is still flying… (score ${rival.score})`; col = "#4cc9f0"; }
        else if (outcome) {
          head = { win: ":trophy: YOU WIN!", lose: `:ko: ${net.rivalName.toUpperCase()} WINS`, draw: ":tie: DRAW" }[outcome];
          col = { win: "#06d6a0", lose: "#ff5c8a", draw: "#ffd166" }[outcome];
        }
        if (head) outlinedText(head, cx, 375, "900 24px sans-serif", col);
        if (rival && !rival.alive) outlinedText(`You ${score} · ${net.rivalName} ${rival.score}`, cx, 400, "bold 15px sans-serif");
        const msg = net.ready ? ":check: Ready: waiting for your rival…" : net.rivalReady ? "Rival wants a rematch: :thumb: thumbs up!" : handsFailed ? "Blink for a rematch" : ":thumb: Thumbs up (or Space) for a rematch";
        if (performance.now() - deathTime >= RESTART_COOLDOWN) outlinedText(msg, cx, 428, "bold 17px sans-serif", net.ready ? "#00f5d4" : "#fff");
      } else if (performance.now() - deathTime >= RESTART_COOLDOWN) {
        outlinedText(handsFailed ? "Blink or press Space to restart" : ":thumb: Thumbs up (or Space) to restart", cx, 380, "bold 20px sans-serif");
      }
      if (lastRank) outlinedText(`:globe: #${lastRank} on the global leaderboard!`, cx, 455, "bold 16px sans-serif", "#ffd166");
    }
    ctx.restore();

    drawWebcam();
    drawHeartMeter();
    drawNetHud();
    drawCtrlMeter();
    drawHandStatus();
    if (state === "CALIBRATE") drawCalibration();
    if (state === "MP_INTRO") drawMultiplayerIntro();
    drawSoundButton();
    drawNav();
    if (intro && state === "START") drawIntro();
  }

  function drawCountdown() {
    const k = Math.min(3, Math.floor(countdownTimer / COUNT_STEP));
    const local = countdownTimer - k * COUNT_STEP;
    const label = k < 3 ? String(3 - k) : "GO!";
    const len = k < 3 ? COUNT_STEP : COUNTDOWN_TICKS - COUNT_STEP * 3;
    const pop = easeOutBack(clamp01(local / 7));
    const fade = clamp01((len - local) / 6);
    ctx.save();
    ctx.globalAlpha = fade;
    ctx.translate(VW / 2, VH * 0.42);
    ctx.scale(0.5 + pop * 0.9, 0.5 + pop * 0.9);
    ctx.shadowColor = "#ff2a6d";
    ctx.shadowBlur = 22;
    outlinedText(label, 0, 0, "900 84px sans-serif", k < 3 ? ["#ffbe0b", "#ff8c42", "#ff2a6d"][k] : "#00f5d4");
    ctx.restore();
  }

  function drawSoundButton() {
    const x = 22, y = VH - GROUND_H / 2 + 2;
    const off = Sound.muted || Sound.blocked;
    ctx.save();
    ctx.fillStyle = "rgba(0,0,0,0.45)";
    ctx.beginPath(); ctx.arc(x, y, 13, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = "#fff";
    ctx.beginPath();                                   // speaker body
    ctx.moveTo(x - 7, y - 3); ctx.lineTo(x - 3, y - 3); ctx.lineTo(x + 2, y - 7);
    ctx.lineTo(x + 2, y + 7); ctx.lineTo(x - 3, y + 3); ctx.lineTo(x - 7, y + 3);
    ctx.closePath(); ctx.fill();
    ctx.strokeStyle = off ? "#ff5c7a" : "#fff";
    ctx.lineWidth = 2;
    ctx.lineCap = "round";
    ctx.beginPath();
    if (off) { ctx.moveTo(x + 5, y - 4); ctx.lineTo(x + 10, y + 4); ctx.moveTo(x + 10, y - 4); ctx.lineTo(x + 5, y + 4); }
    else { ctx.arc(x + 3, y, 5, -0.9, 0.9); ctx.moveTo(x + 8.5, y - 7); ctx.arc(x + 3, y, 9, -0.9, 0.9); }
    ctx.stroke();
    if (canFullscreen) {                               // fullscreen button
      const fx = 62;
      ctx.fillStyle = "rgba(0,0,0,0.45)";
      ctx.beginPath(); ctx.arc(fx, y, 13, 0, Math.PI * 2); ctx.fill();
      const on = !!(document.fullscreenElement || document.webkitFullscreenElement);
      const k = on ? -1 : 1;
      ctx.strokeStyle = "#fff"; ctx.lineWidth = 2;
      ctx.beginPath();
      [[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach(([sx, sy]) => {
        const cx0 = fx + sx * 6, cy0 = y + sy * 6;
        ctx.moveTo(cx0, cy0 - sy * 4 * k); ctx.lineTo(cx0, cy0); ctx.lineTo(cx0 - sx * 4 * k, cy0);
      });
      ctx.stroke();
    }
    // Browsers keep sound off until the page gets one click / key press / tap (blinks don't count)
    if (Sound.blocked && !Sound.muted) {
      const hx = canFullscreen ? 82 : x + 18;
      ctx.font = "bold 12px sans-serif";
      ctx.textAlign = "left";
      ctx.lineWidth = 3; ctx.lineJoin = "round"; ctx.strokeStyle = "#000";
      drawRichText(ctx, ":speakerOff: click anywhere for sound", hx, y + 4, { font: "bold 12px sans-serif", color: "#ffd166", align: "left", lineWidth: 3 });
      if (state === "START" || state === "GAMEOVER") {
        const pulse = 1 + Math.sin(performance.now() / 220) * 0.04;
        const msg = ":speaker:  Click or press any key once to turn on sound";
        ctx.save();
        ctx.translate(VW / 2, VH - GROUND_H - 46);
        ctx.scale(pulse, pulse);
        ctx.font = "bold 16px sans-serif";
        const w = measureRich(ctx, msg, "bold 16px sans-serif") + 36;
        ctx.fillStyle = "#ffd166";
        ctx.strokeStyle = "#000"; ctx.lineWidth = 2.5;
        ctx.beginPath(); ctx.roundRect(-w / 2, -20, w, 36, 18); ctx.fill(); ctx.stroke();
        ctx.fillStyle = "#1a1a1a"; ctx.textAlign = "center";
        drawRichText(ctx, msg, 0, 4, { font: "bold 16px sans-serif", color: "#1a1a1a", outline: false });
        ctx.font = "11px sans-serif";
        ctx.fillStyle = "#fff"; ctx.strokeStyle = "#000"; ctx.lineWidth = 3;
        ctx.strokeText("(browsers block game audio until you do — blinks don't count)", 0, 32);
        ctx.fillText("(browsers block game audio until you do — blinks don't count)", 0, 32);
        ctx.restore();
      }
    }
    ctx.restore();
  }

  // Music level for each screen: quieter on menus, ducked under dialogue, silent for the cutscene
  const MUSIC_LEVEL = { PAUSED: 0.25, CALIBRATE: 0.25, COUNTDOWN: 0.8, START: 0.7, PLAYING: 1, MP_INTRO: 0.3, WARNING: 0.12, TRANSFORMING: 0, TANTRUM: 0.6, GAMEOVER: 0 };

  // ---------- Main loop (fixed timestep) ----------
  let last = performance.now();
  let acc = 0;
  function step(now) {
    processVision();
    acc += Math.min(now - last, 250);
    last = now;
    while (acc >= STEP) { update(); acc -= STEP; }
  }

  // requestAnimationFrame stops in a hidden tab. In a race that would freeze your bird
  // (e.g. two tabs on one computer), so keep reading the camera on a timer instead.
  // Chrome doesn't throttle timers in tabs that are playing sound, and the race has music.
  let hiddenDriver = null;
  function startHiddenDriver() {
    if (!hiddenDriver) hiddenDriver = setInterval(() => step(performance.now()), 1000 / 60);
  }
  function stopHiddenDriver() {
    if (hiddenDriver) { clearInterval(hiddenDriver); hiddenDriver = null; }
  }
  document.addEventListener("visibilitychange", () => {
    if (document.hidden && net.connected) startHiddenDriver(); else stopHiddenDriver();
  });

  function loop(now) {
    step(now);
    draw();
    if (rockTicks > 0 && state === "PLAYING") rockTicks--;
    Sound.tick(MUSIC_LEVEL[state] ?? 0, rockTicks > 0 ? "rock" : isMonster ? "night" : "day");
    requestAnimationFrame(loop);
  }
  requestAnimationFrame(loop);
}
