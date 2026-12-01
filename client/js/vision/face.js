// Webcam + MediaPipe FaceLandmarker setup, and the Eye Aspect Ratio (EAR) maths.
import { FaceLandmarker, FilesetResolver } from "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14";
import { video } from "../platform/canvas.js";

// Eye Aspect Ratio (EAR) calculation using MediaPipe Face Mesh indices
export const LEFT_EYE = [362, 385, 387, 263, 373, 380];
export const RIGHT_EYE = [33, 160, 158, 133, 153, 144];

export function dist(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

export function getEAR(landmarks, idx) {
  const p1 = landmarks[idx[0]], p2 = landmarks[idx[1]], p3 = landmarks[idx[2]];
  const p4 = landmarks[idx[3]], p5 = landmarks[idx[4]], p6 = landmarks[idx[5]];
  return (dist(p2, p6) + dist(p3, p5)) / (2.0 * dist(p1, p4));
}

export let cameraProblem = "";
export let visionFiles = null;            // shared by the face model and the (co-op only) hand model
export async function setupVision() {
  // Safari (and every browser) only exposes the camera on https:// or localhost
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    cameraProblem = window.isSecureContext ? "This browser can't access the camera"
                                           : "Camera needs https:// or localhost (not file://)";
    throw new Error(cameraProblem);
  }
  const vision = await FilesetResolver.forVisionTasks("https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm");
  visionFiles = vision;
  const make = delegate => FaceLandmarker.createFromOptions(vision, {
    baseOptions: {
      modelAssetPath: "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task",
      delegate
    },
    outputFaceBlendshapes: true,
    runningMode: "VIDEO",
    numFaces: 2
  });
  // GPU is fastest, but some Safari versions fail to start it: fall back to CPU
  let landmarker;
  try { landmarker = await make("GPU"); } catch (e) { landmarker = await make("CPU"); }
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { width: 320, height: 240, facingMode: "user" }, audio: false });
  } catch (e) {
    cameraProblem = "Camera permission was denied";
    throw e;
  }
  video.muted = true;
  video.setAttribute("playsinline", "");
  video.srcObject = stream;
  await new Promise(r => {
    if (video.readyState >= 2) return r();
    video.addEventListener("loadeddata", r, { once: true });
  });
  try { await video.play(); } catch (e) {}   // Safari sometimes needs an explicit play()
  return landmarker;
}
