// Synthesized sound effects + generated chiptune soundtrack (Web Audio API, no audio files).

// ---------- Audio: synthesized SFX + generated chiptune soundtrack (no files needed) ----------
export function createSound() {
  let ac = null, master, comp, musicBus, sfx, noiseBuf;
  let muted = false;
  try { muted = localStorage.getItem("blinkBirdMuted") === "1"; } catch (e) {}

  let greeted = false;
  function ensure() {
    if (!ac) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      // iPhone/iPad: play through the ringer's silent switch like a game should
      try { if (navigator.audioSession) navigator.audioSession.type = "playback"; } catch (e) {}
      ac = new AC();
      comp = ac.createDynamicsCompressor();
      comp.threshold.value = -14; comp.ratio.value = 4;
      master = ac.createGain(); master.gain.value = muted ? 0 : 0.9;
      musicBus = ac.createGain(); musicBus.gain.value = 0;
      sfx = ac.createGain(); sfx.gain.value = 0.8;
      musicBus.connect(comp); sfx.connect(comp); comp.connect(master); master.connect(ac.destination);
      noiseBuf = ac.createBuffer(1, ac.sampleRate, ac.sampleRate);
      const d = noiseBuf.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    }
    // "interrupted" is Safari's state after a phone call / switching apps
    if (ac.state === "suspended" || ac.state === "interrupted") {
      ac.resume().then(() => {
        if (!greeted && ac.state === "running") { greeted = true; fx.soundOn(); }
      }).catch(() => {});
    }
    return ac;
  }
  const live = () => ac && ac.state === "running";
  const ok = () => live() && !muted;

  // --- building blocks ---
  function env(g, t, a, peak, d) {
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t + a);
    g.gain.exponentialRampToValueAtTime(0.0001, t + a + d);
  }
  function tone(type, f0, t, dur, vol, f1, dest = sfx, o = {}) {
    const osc = ac.createOscillator(), g = ac.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(f0, t);
    if (f1) osc.frequency.exponentialRampToValueAtTime(f1, t + dur);
    if (o.detune) osc.detune.value = o.detune;
    let node = osc;
    if (o.lp) { const f = ac.createBiquadFilter(); f.type = "lowpass"; f.frequency.value = o.lp; node.connect(f); node = f; }
    if (o.bp) { const f = ac.createBiquadFilter(); f.type = "bandpass"; f.frequency.value = o.bp; f.Q.value = o.q || 3; node.connect(f); node = f; }
    if (o.vib) { // vibrato
      const l = ac.createOscillator(), lg = ac.createGain();
      l.frequency.value = o.vib; lg.gain.value = o.vibDepth || 20;
      l.connect(lg).connect(osc.frequency); l.start(t); l.stop(t + dur + 0.1);
    }
    env(g, t, o.a || 0.005, vol, dur);
    node.connect(g).connect(dest);
    osc.start(t); osc.stop(t + (o.a || 0.005) + dur + 0.05);
  }
  function noise(t, dur, vol, type = "bandpass", f0 = 1000, f1, q = 1, dest = sfx, a = 0.005, lfo) {
    const s = ac.createBufferSource(); s.buffer = noiseBuf; s.loop = true;
    const f = ac.createBiquadFilter(); f.type = type; f.Q.value = q;
    f.frequency.setValueAtTime(f0, t);
    if (f1) f.frequency.exponentialRampToValueAtTime(f1, t + dur);
    if (lfo) { // wobbling filter = slithery / growly textures
      const l = ac.createOscillator(), lg = ac.createGain();
      l.frequency.value = lfo.rate; lg.gain.value = lfo.depth;
      l.connect(lg).connect(f.frequency); l.start(t); l.stop(t + dur + 0.1);
    }
    const g = ac.createGain(); env(g, t, a, vol, dur);
    s.connect(f).connect(g).connect(dest);
    s.start(t, Math.random() * 0.5); s.stop(t + a + dur + 0.05);
  }
  const now = () => ac.currentTime + 0.005;
  const midi = n => 440 * Math.pow(2, (n - 69) / 12);

  // --- sound effects ---
  const fx = {
    flap(i = 0) {
      if (!ok()) return; const t = now();
      noise(t, 0.11, 0.22, "bandpass", 700, 2600, 1.3);
      tone("sine", i ? 720 : 560, t, 0.07, 0.1, i ? 1150 : 920);
    },
    score() {
      if (!ok()) return; const t = now();
      tone("square", 988, t, 0.06, 0.09, null, sfx, { lp: 5000 });
      tone("square", 1319, t + 0.065, 0.2, 0.09, null, sfx, { lp: 5000 });
    },
    start() {
      if (!ok()) return; const t = now();
      [523, 659, 784, 1047].forEach((f, i) => tone("triangle", f, t + i * 0.06, 0.12, 0.16));
      noise(t, 0.25, 0.12, "highpass", 3000, 9000, 0.7);
    },
    hit() {
      if (!ok()) return; const t = now();
      tone("sine", 170, t, 0.28, 0.6, 38);
      noise(t, 0.2, 0.4, "lowpass", 3000, 250, 0.8);
      tone("square", 90, t, 0.12, 0.12, 50, sfx, { lp: 900 });
    },
    net() {
      if (!ok()) return; const t = now();
      noise(t + 0.05, 0.3, 0.2, "highpass", 1500, 6000, 0.8);
      tone("sawtooth", 300, t + 0.05, 0.25, 0.07, 1200, sfx, { lp: 3000 });
      [1568, 2093, 2637].forEach((f, i) => tone("sine", f, t + 0.25 + i * 0.05, 0.12, 0.05));
    },
    revive() {
      if (!ok()) return; const t = now();
      [523, 659, 784, 1047, 1319, 1568].forEach((f, i) => {
        tone("triangle", f, t + i * 0.055, 0.16, 0.13);
        tone("sine", f * 2, t + i * 0.055, 0.1, 0.04);
      });
      noise(t, 0.5, 0.08, "highpass", 4000, 10000, 0.5);
    },
    crash() {
      if (!ok()) return; const t = now();
      tone("sine", 200, t, 0.45, 0.7, 30);
      noise(t, 0.4, 0.5, "lowpass", 4000, 120, 0.7);
      tone("sawtooth", 140, t, 0.3, 0.12, 45, sfx, { lp: 700 });
    },
    gameOver(monster) {
      if (!ok()) return; const t = now() + 0.35;
      const notes = monster ? [57, 56, 55, 50] : [67, 66, 65, 64];
      notes.forEach((n, i) => tone("square", midi(n), t + i * 0.2, i === 3 ? 0.6 : 0.17, 0.08, i === 3 ? midi(n) * 0.94 : null, sfx, { lp: 2200, vib: i === 3 ? 6 : 0, vibDepth: 8 }));
      tone("triangle", midi(notes[3] - 24), t + 0.6, 0.7, 0.18);
    },
    boing() {
      if (!ok()) return; const t = now();
      tone("sine", 220, t, 0.18, 0.25, 660, sfx, { vib: 30, vibDepth: 40 });
    },
    blip(style) {
      if (!ok()) return; const t = now();
      if (style === "crash") {
        const f = 95 + Math.random() * 60;
        tone("sawtooth", f, t, 0.06, 0.12, f * 0.8, sfx, { bp: 700, q: 2 });
        noise(t, 0.05, 0.12, "bandpass", 900 + Math.random() * 600, null, 2);
      }
      else if (style === "ominous") tone("sawtooth", 150 + Math.random() * 25, t, 0.05, 0.07, null, sfx, { lp: 1200 });
      else if (style === "mp") tone("sine", 1250 + Math.random() * 120, t, 0.03, 0.06);
      else tone("square", 820 + Math.random() * 90, t, 0.025, 0.04, null, sfx, { lp: 3500 });
    },
    recordScratch() { // the moment you get caught smiling
      if (!ok()) return; const t = now();
      noise(t, 0.28, 0.35, "bandpass", 3500, 350, 2);
      tone("sawtooth", 500, t, 0.25, 0.1, 70, sfx, { lp: 2500 });
    },
    roar() { // the crash-out: a ragged scream that rises
      if (!ok()) return; const t = now();
      tone("sine", 55, t, 1.3, 0.5, 38);
      tone("sawtooth", 140, t, 1.5, 0.16, 330, sfx, { bp: 900, q: 1.5, vib: 17, vibDepth: 30, a: 0.04 });
      tone("sawtooth", 70, t, 1.5, 0.14, 160, sfx, { bp: 500, q: 1.5, vib: 23, vibDepth: 18, a: 0.04 });
      noise(t, 1.5, 0.22, "bandpass", 700, 2200, 1.2, sfx, 0.05, { rate: 19, depth: 400 });
    },
    love() {          // found a lover
      if (!ok()) return; const t = now();
      [523, 659, 784, 988, 1175].forEach((f, i) => {
        tone("sine", f, t + i * 0.07, 0.4, 0.1, null, sfx, { vib: 5, vibDepth: 6 });
        tone("triangle", f / 2, t + i * 0.07, 0.25, 0.05);
      });
    },
    bells() {         // wedding bells
      if (!ok()) return; const t = now();
      [[1047, 0], [1319, 0.28], [1568, 0.56], [2093, 0.84]].forEach(([f, o]) => {
        tone("sine", f, t + o, 1.1, 0.12);
        tone("sine", f * 2.76, t + o, 0.5, 0.04);
        tone("sine", f * 0.5, t + o, 0.8, 0.05);
      });
    },
    plop() {          // eggs arrive
      if (!ok()) return; const t = now();
      [0, 0.12, 0.24].forEach((o, i) => tone("sine", 420 - i * 40, t + o, 0.1, 0.18, 140));
    },
    hatch() {         // shells crack, chicks cheep
      if (!ok()) return; const t = now();
      [0, 0.09, 0.2].forEach(o => noise(t + o, 0.05, 0.25, "highpass", 2500, null, 1));
      for (let i = 0; i < 5; i++) tone("sine", 1900 + Math.random() * 700, t + 0.3 + i * 0.09, 0.06, 0.08, 2800);
    },
    cheeps() {
      if (!ok()) return; const t = now();
      for (let i = 0; i < 6; i++) tone("sine", 1800 + Math.random() * 900, t + i * 0.08, 0.06, 0.07, 2700);
    },
    riff() {          // midlife crisis power chords
      if (!ok()) return; const t = now();
      [[40, 0], [43, 0.32], [45, 0.56]].forEach(([n, o]) => {
        [n, n + 7, n + 12].forEach(m => {
          tone("sawtooth", midi(m), t + o, 0.28, 0.07, null, sfx, { lp: 1800, detune: 9 });
          tone("square", midi(m), t + o, 0.28, 0.04, null, sfx, { lp: 1500, detune: -9 });
        });
      });
    },
    creak() {         // old age
      if (!ok()) return; const t = now();
      tone("sawtooth", 140, t, 0.6, 0.08, 95, sfx, { bp: 700, q: 3, vib: 7, vibDepth: 10 });
      tone("sine", 330, t + 0.55, 0.35, 0.08, 262, sfx, { vib: 4, vibDepth: 4 });
    },
    sacrifice() {     // poof + sad wah, then a hopeful sparkle: you live!
      if (!ok()) return; const t = now();
      noise(t, 0.3, 0.35, "lowpass", 4000, 300, 0.7);
      [[392, 0], [370, 0.18], [349, 0.36]].forEach(([f, o]) =>
        tone("square", f, t + o, 0.16, 0.07, f * 0.96, sfx, { lp: 1600, vib: 6, vibDepth: 6 }));
      [784, 1047, 1319, 1568].forEach((f, i) => tone("triangle", f, t + 0.6 + i * 0.05, 0.14, 0.09));
    },
    flee() {          // a suitor arrives… then slide-whistles away from the monster
      if (!ok()) return; const t = now();
      [659, 784, 988].forEach((f, i) => tone("sine", f, t + i * 0.08, 0.2, 0.08));
      tone("sine", 1900, t + 0.9, 0.7, 0.12, 380, sfx, { vib: 9, vibDepth: 25 });
    },
    hardMode() {      // GO! into hard mode: riser + distorted stab + sub drop
      if (!ok()) return; const t = now();
      noise(t, 0.45, 0.2, "highpass", 600, 9000, 0.8);
      [220, 261.6, 329.6, 440].forEach(f => tone("sawtooth", f, t + 0.02, 0.5, 0.06, f * 0.98, sfx, { lp: 2200, detune: 10 }));
      tone("sine", 90, t, 0.7, 0.5, 35);
    },
    sprout(n = 1) {   // opening pipes popping up out of the ground
      if (!ok()) return; const t = now();
      for (let i = 0; i < n; i++) {
        tone("sine", 160, t + i * 0.09, 0.12, 0.22, 420);
        noise(t + i * 0.09, 0.06, 0.12, "bandpass", 900, 2400, 2);
      }
    },
    whoosh() {
      if (!ok()) return; const t = now();
      noise(t, 0.32, 0.22, "bandpass", 350, 2200, 1.5);
    },
    netTick(final) {  // last seconds before a netted teammate revives
      if (!ok()) return; const t = now();
      tone("square", final ? 1320 : 990, t, 0.05, 0.06, null, sfx, { lp: 4000 });
      tone("sine", final ? 660 : 495, t, 0.08, 0.06);
    },
    heartTick(p) {    // holding a heart gesture: rising blips
      if (!ok()) return; const t = now();
      tone("sine", 520 + p * 760, t, 0.06, 0.07);
      tone("triangle", (520 + p * 760) * 1.5, t, 0.05, 0.03);
    },
    uiClick() {
      if (!ok()) return; const t = now();
      tone("square", 1400, t, 0.02, 0.04, 900, sfx, { lp: 3000 });
    },
    soundOn() {       // the first moment sound is allowed: a friendly hello
      if (!ok()) return; const t = now();
      [784, 1047, 1319].forEach((f, i) => tone("triangle", f, t + i * 0.06, 0.18, 0.1));
    },
    dropIn() {        // P2 drops into a run already in progress
      if (!ok()) return; const t = now();
      noise(t, 0.3, 0.2, "bandpass", 2400, 500, 1.4);
      tone("sine", 880, t + 0.22, 0.08, 0.1, 1320);
    },
    slideAway() {     // someone leaves (the solo lover when a buddy joins)
      if (!ok()) return; const t = now();
      tone("sine", 1700, t, 0.65, 0.11, 380, sfx, { vib: 9, vibDepth: 25 });
    },
    chirpAmbient() {  // chicks chattering now and then
      if (!ok()) return; const t = now();
      const n = 1 + Math.floor(Math.random() * 3);
      for (let i = 0; i < n; i++) tone("sine", 2000 + Math.random() * 800, t + i * 0.09, 0.05, 0.035, 2700);
    },
    lastLife() {      // that was your final spare life
      if (!ok()) return; const t = now() + 0.7;
      [[440, 0], [349, 0.18]].forEach(([f, o]) => tone("square", f, t + o, 0.14, 0.07, null, sfx, { lp: 1800 }));
    },
    countBeep(go) {
      if (!ok()) return; const t = now();
      if (go) {
        [1047, 1319, 1568].forEach(f => tone("square", f, t, 0.28, 0.07, null, sfx, { lp: 4000 }));
        noise(t, 0.2, 0.1, "highpass", 4000, 9000, 0.7);
      } else {
        tone("square", 784, t, 0.09, 0.1, null, sfx, { lp: 3000 });
        tone("sine", 392, t, 0.12, 0.15);
      }
    },
    ominousHit() { // second, dark dialogue box appears
      if (!ok()) return; const t = now();
      tone("sine", 55, t, 1.6, 0.6, 41);
      tone("sawtooth", 110, t, 1.2, 0.08, 98, sfx, { lp: 500, detune: 12 });
      tone("sawtooth", 110, t, 1.2, 0.08, 98, sfx, { lp: 500, detune: -12 });
      noise(t, 1.0, 0.18, "lowpass", 600, 80, 0.7);
    },
    transform(durS, burstAtS) { // rumble + heartbeat + slithering tongue, timed to the cutscene
      if (!ok()) return; const t = now();
      tone("sawtooth", 38, t, durS, 0.22, 95, sfx, { lp: 320, a: 0.2 });
      noise(t, burstAtS, 0.3, "lowpass", 150, 900, 0.9, sfx, 0.3);
      [0, 0.38, 0.68, 0.92, 1.1, 1.24].forEach(o => tone("sine", 70, t + o, 0.14, 0.55, 34));
      noise(t + 0.42, burstAtS - 0.42, 0.14, "bandpass", 1800, null, 4, sfx, 0.08, { rate: 11, depth: 900 });
    },
    burst() { // skin rips open, monster revealed, evil laugh
      if (!ok()) return; const t = now();
      tone("sine", 110, t, 1.0, 0.9, 28);
      noise(t, 0.7, 0.6, "lowpass", 6000, 150, 0.6);
      noise(t, 0.25, 0.35, "highpass", 2500, 7000, 1.5);
      for (let i = 0; i < 6; i++) { // "HA HA HA" with two voices
        const st = t + 0.12 + i * 0.15, f = 210 - i * 11;
        tone("sawtooth", f, st, 0.1, 0.16, f * 0.85, sfx, { bp: 850, q: 4, a: 0.01 });
        tone("sawtooth", f / 2, st, 0.1, 0.12, f * 0.42, sfx, { bp: 500, q: 3, a: 0.01 });
      }
    },
    scream() {
      if (!ok()) return; const t = now();
      tone("sawtooth", 520, t, 0.55, 0.16, 980, sfx, { bp: 1200, q: 2, vib: 13, vibDepth: 45, a: 0.02 });
      tone("square", 780, t, 0.5, 0.05, 1400, sfx, { bp: 2400, q: 3, vib: 13, vibDepth: 60, a: 0.02 });
    },
    scold() {
      if (!ok()) return; const t = now();
      [0, 0.3, 0.55, 0.95].forEach((o, i) => tone("square", 760 - i * 30, t + o, 0.11, 0.08, 420, sfx, { bp: 1300, q: 2 }));
    },
    join() { // friendly chime when a second player appears
      if (!ok()) return; const t = now();
      [784, 988, 1175, 1568].forEach((f, i) => {
        tone("sine", f, t + i * 0.08, 0.35, 0.12);
        tone("triangle", f / 2, t + i * 0.08, 0.2, 0.06);
      });
    }
  };

  // --- music: two looping 4-bar themes, scheduled ahead on the audio clock ---
  const THEMES = {
    day: {
      bpm: 132,
      chords: [[60, 64, 67], [57, 60, 64], [53, 57, 60], [55, 59, 62]],   // C  Am  F  G
      roots: [36, 33, 29, 31],
      melody: [
        72,0,76,0, 79,0,76,0, 77,0,76,0, 72,0,0,0,
        69,0,72,0, 76,0,72,0, 74,0,72,0, 69,0,0,0,
        65,0,69,0, 72,0,77,0, 76,0,74,0, 72,0,0,0,
        71,0,74,0, 79,0,77,0, 76,0,74,0, 71,0,74,0
      ]
    },
    night: {
      bpm: 164,
      chords: [[57, 60, 64], [53, 57, 60], [50, 53, 57], [52, 56, 59]],   // Am  F  Dm  E
      roots: [33, 29, 26, 28],
      melody: [
        69,0,0,72, 0,0,71,0, 69,0,0,0, 64,0,0,0,
        65,0,0,69, 0,0,72,0, 71,0,69,0, 0,0,0,0,
        62,0,0,65, 0,0,69,0, 68,0,0,0, 65,0,0,0,
        64,0,68,0, 71,0,74,0, 76,0,0,0, 75,0,0,0
      ]
    }
  };
  THEMES.rock = { bpm: 144, chords: THEMES.day.chords, roots: THEMES.day.roots, melody: THEMES.day.melody };
  let musicOn = false, theme = "day", step = 0, nextT = 0;
  let rockBus = null;
  function getRockBus() {          // distortion pedal for the rock interlude
    if (rockBus) return rockBus;
    const shaper = ac.createWaveShaper(), curve = new Float32Array(1024);
    for (let i = 0; i < 1024; i++) { const x = i / 512 - 1; curve[i] = Math.tanh(x * 6) * 0.8; }
    shaper.curve = curve;
    const lp = ac.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.value = 3200;
    const g = ac.createGain(); g.gain.value = 0.55;
    shaper.connect(lp).connect(g).connect(musicBus);
    rockBus = shaper;
    return rockBus;
  }

  function playStep(i, t) {
    const th = THEMES[theme], bar = Math.floor(i / 16) % 4, s = i % 16, loop = Math.floor(i / 64);
    const stepDur = 60 / th.bpm / 4;
    const chord = th.chords[bar], root = th.roots[bar];
    const M = musicBus;
    if (theme === "rock") {
      const R = getRockBus();
      if (s === 0 || s === 6 || s === 8 || s === 11) tone("sine", 150, t, 0.14, 0.65, 42, M);           // kick
      if (s === 4 || s === 12) { noise(t, 0.18, 0.32, "bandpass", 1600, 700, 0.7, M); tone("triangle", 200, t, 0.07, 0.15, 130, M); }
      if (s % 2 === 0) noise(t, 0.04, 0.07, "highpass", 7000, null, 0.7, M);
      if (s === 0 && bar === 0) noise(t, 1.2, 0.12, "highpass", 5000, 9000, 0.5, M);                       // crash cymbal
      if (s % 2 === 0) {                                                                                       // chugging power chords
        const long = s % 8 === 0;
        [root + 12, root + 19, root + 24].forEach(n => tone("sawtooth", midi(n), t, stepDur * (long ? 1.8 : 0.8), 0.09, null, R));
      }
      const n = th.melody[i % 64];
      if (n) tone("sawtooth", midi(n + 12), t, stepDur * 1.8, 0.07, null, R, { vib: 6, vibDepth: 10 });   // screaming lead
      return;
    }
    if (theme === "day") {
      if (s === 0 || s === 8 || (s === 10 && bar === 3)) tone("sine", 150, t, 0.13, 0.55, 45, M);          // kick
      if (s === 4 || s === 12) { noise(t, 0.12, 0.22, "bandpass", 1800, 900, 0.8, M); tone("triangle", 190, t, 0.06, 0.12, 140, M); } // snare
      if (s % 2 === 0) noise(t, 0.03, s % 4 === 2 ? 0.1 : 0.05, "highpass", 7500, null, 0.7, M);            // hats
      if ([0, 3, 6, 8, 11, 14].includes(s)) {
        tone("triangle", midi(root), t, stepDur * 1.6, 0.3, null, M);                                       // bass
        tone("triangle", midi(root + 12), t, stepDur * 1.4, 0.12, null, M);                                 // octave up: audible on laptop speakers
      }
      if (s % 2 === 0) tone("square", midi(chord[(s / 2) % 3] + 12), t, stepDur * 0.8, 0.055, null, M, { lp: 2600 }); // arp
      const n = th.melody[i % 64];
      if (n) tone("square", midi(n), t, stepDur * 1.7, loop % 2 ? 0.1 : 0.08, null, M, { lp: 3200, vib: 5, vibDepth: 4 });
    } else {
      if (s % 4 === 0 || s === 14) tone("sine", 140, t, 0.16, 0.7, 38, M);                                   // heavy kick
      if (s === 4 || s === 12) { noise(t, 0.16, 0.3, "bandpass", 1400, 600, 0.7, M); tone("sawtooth", 160, t, 0.06, 0.08, 90, M, { lp: 900 }); }
      noise(t, s === 10 ? 0.14 : 0.025, s === 10 ? 0.08 : 0.04, "highpass", 8000, null, 0.7, M);          // hats + open hat
      if (s % 2 === 0) {                                                                                       // gritty saw bass
        const n = s % 4 === 0 ? root : root + 12;
        tone("sawtooth", midi(n), t, stepDur * 1.5, 0.16, null, M, { lp: 650, detune: 7 });
        tone("sawtooth", midi(n), t, stepDur * 1.5, 0.12, null, M, { lp: 650, detune: -7 });
      }
      const pat = [0, 1, 2, 1];
      tone("sawtooth", midi(chord[pat[s % 4]] + 12), t, stepDur * 0.7, 0.045, null, M, { lp: 1800 });    // eerie arp
      if (s === 0) tone("sine", midi(chord[2] + 24), t, 1.2, 0.05, null, M, { a: 0.01 });                     // bell
      const n = th.melody[i % 64];
      if (n) {
        tone("square", midi(n), t, stepDur * 2.2, 0.07, null, M, { lp: 2400, detune: 9, vib: 6, vibDepth: 6 });
        tone("sawtooth", midi(n), t, stepDur * 2.2, 0.05, null, M, { lp: 2000, detune: -9 });
      }
    }
  }

  function tick(level, wantTheme) {
    if (!live()) return;
    if (wantTheme !== theme) { theme = wantTheme; step = 0; nextT = ac.currentTime + 0.05; }
    musicBus.gain.setTargetAtTime(0.95 * level, ac.currentTime, 0.12);
    const shouldPlay = level > 0.001;
    if (shouldPlay && !musicOn) { musicOn = true; step = 0; nextT = ac.currentTime + 0.05; }
    if (!shouldPlay && musicOn && musicBus.gain.value < 0.005) musicOn = false;
    if (!musicOn) return;
    if (nextT < ac.currentTime) nextT = ac.currentTime + 0.02;  // tab was asleep: don't burst-schedule
    const stepDur = 60 / THEMES[theme].bpm / 4;
    while (nextT < ac.currentTime + 0.12) { playStep(step, nextT); nextT += stepDur; step++; }
  }

  function toggleMute() {
    muted = !muted;
    try { localStorage.setItem("blinkBirdMuted", muted ? "1" : "0"); } catch (e) {}
    ensure();
    if (master) master.gain.setTargetAtTime(muted ? 0 : 0.9, ac.currentTime, 0.05);
    if (!muted) fx.uiClick();
  }

  return { ensure, fx, tick, toggleMute, get muted() { return muted; }, get blocked() { return !ac || ac.state !== "running"; } };
}
