// Hand tracking for co-op "lover mode": recognises three heart gestures.
// Loaded lazily (an extra ~8 MB model), only once a co-op game starts.
import { HandLandmarker } from "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14";
import { visionFiles } from "./face.js";
import { video } from "../platform/canvas.js";

export async function createHandTracker() {
  if (!visionFiles) return null;
  const make = delegate => HandLandmarker.createFromOptions(visionFiles, {
    baseOptions: {
      modelAssetPath: "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task",
      delegate
    },
    runningMode: "VIDEO",
    numHands: 4
  });
  try { return await make("GPU"); }
  catch (e) { try { return await make("CPU"); } catch (e2) { console.warn("Hand tracking unavailable:", e2); return null; } }
}

// Recognises the three heart gestures from hand landmarks
// (0 wrist, 2 thumb base, 4 thumb tip, 5/9/13/17 knuckles, 6/7/8 index joints, 12/16/20 fingertips)
export function heartGesture(list) {
  const AR = (video.videoWidth && video.videoHeight) ? video.videoWidth / video.videoHeight : 4 / 3;
  const d = (a, b) => Math.hypot((a.x - b.x) * AR, a.y - b.y);
  const size = h => d(h[0], h[9]);
  // 🫰 Finger heart: one hand, thumb crossed over the index, other fingers curled
  for (const h of list) {
    const s = size(h);
    const curled = [[12, 9], [16, 13], [20, 17]].every(([tip, knuckle]) => d(h[tip], h[0]) < d(h[knuckle], h[0]) * 1.25);
    const crossed = Math.min(d(h[4], h[7]), d(h[4], h[6]), d(h[4], h[8])) < 0.32 * s;
    const indexOut = d(h[8], h[0]) > d(h[5], h[0]) * 1.05;   // not a fist
    const thumbOut = d(h[4], h[0]) > d(h[2], h[0]) * 1.2;
    if (curled && crossed && indexOut && thumbOut) return "finger";
  }
  // Two-hand hearts (any two hands, so two players can make one together)
  for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
    const A = list[i], B = list[j], s = (size(A) + size(B)) / 2;
    // Hand heart: index/middle tips meet on top, thumbs meet at the bottom point
    const topMeet = Math.min(d(A[8], B[8]), d(A[12], B[12])) < 0.7 * s;
    const thumbsMeet = d(A[4], B[4]) < 0.7 * s;
    const wristsApart = d(A[0], B[0]) > 0.9 * s;
    const pointDown = (A[8].y + B[8].y) / 2 < (A[4].y + B[4].y) / 2 - 0.5 * s;
    if (topMeet && thumbsMeet && wristsApart && pointDown) return "hand";
    // Palm heart: bases of the palms touch, fingers curve in to meet above, hollow middle
    const wristsTouch = d(A[0], B[0]) < 0.75 * s;
    const tipsMeet = d(A[12], B[12]) < 0.9 * s;
    const hollow = d(A[9], B[9]) > 0.8 * s;
    const tipsAbove = (A[12].y + B[12].y) / 2 < (A[0].y + B[0].y) / 2 - 1.0 * s;
    if (wristsTouch && tipsMeet && hollow && tipsAbove) return "palm";
  }
  return "";
}

// Control gestures (any mode): 👍 thumbs up = restart / resume, ✋ open palm = pause.
// Landmarks: 0 wrist, 2/3/4 thumb, 5/9/13/17 knuckles, 6/10/14/18 middle joints, 8/12/16/20 fingertips.
// Tuned loosely: real hands are relaxed (soft thumb, half-bent fingers), and the camera is low-res.
export function controlGesture(list) {
  const AR = (video.videoWidth && video.videoHeight) ? video.videoWidth / video.videoHeight : 4 / 3;
  const d = (a, b) => Math.hypot((a.x - b.x) * AR, a.y - b.y);
  const fingers = [[8, 6, 5], [12, 10, 9], [16, 14, 13], [20, 18, 17]];   // [tip, middle joint, knuckle]
  for (const h of list) {
    const s = d(h[0], h[9]);                                   // hand size
    if (s < 0.02) continue;
    const straight = fingers.filter(([t, p]) => d(h[t], h[0]) > d(h[p], h[0]) * 1.05).length;
    const folded = fingers.filter(([t, , k]) => d(h[t], h[0]) < d(h[k], h[0]) * 1.25).length;
    // open palm, deliberately strict so a hand gripping a bag strap or resting on the
    // desk doesn't pause the game: all four fingers fully extended (long, not just
    // "straighter than the joint"), all pointing up, the hand opened wide across the
    // knuckles (a side-on or gripping hand is narrow), and the thumb held away
    const long = fingers.filter(([t, p], i) => d(h[t], h[0]) > s * (i === 3 ? 1.25 : 1.45) &&
                                               d(h[t], h[0]) > d(h[p], h[0]) * 1.15).length;
    const up = fingers.filter(([t, , k]) => h[t].y < h[0].y - 1.0 * s && h[t].y < h[k].y - 0.35 * s).length;
    const wide = d(h[5], h[17]) > 0.55 * s;
    const thumbAway = d(h[4], h[5]) > 0.45 * s;
    const spread = d(h[8], h[20]) > d(h[5], h[17]) * 1.15;      // fingertips fanned out wider than the knuckles
    if (straight >= 4 && long >= 4 && up >= 4 && wide && thumbAway && spread) return "palm";
    // 👍 thumbs up: at least 3 fingers folded, thumb sticking out and higher than every finger
    const thumbOut = d(h[4], h[0]) > d(h[2], h[0]) * 1.25;
    const fingerTop = Math.min(...[5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20].map(i => h[i].y));
    if (folded >= 3 && thumbOut && h[4].y < fingerTop - 0.05 * s) return "thumbsUp";
  }
  return "";
}
