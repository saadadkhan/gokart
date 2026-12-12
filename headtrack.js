// Head tracking (experiment): webcam -> MediaPipe Face Landmarker -> head pose. Runs entirely in the browser
// (model + wasm in vendor/mediapipe, nothing uploaded). Pose is relative to where your head was at start / recentre:
// yaw > 0 = looking left, pitch > 0 = looking up (rad); x > 0 = moved left, y > 0 = up, z > 0 = leaned in (metres).
import { FaceLandmarker, FilesetResolver } from './vendor/mediapipe/vision_bundle.mjs';

export async function startHeadTracking() {
  const stream = await navigator.mediaDevices.getUserMedia({ video: { width: 320, height: 240, facingMode: 'user' }, audio: false });
  const video = Object.assign(document.createElement('video'), { playsInline: true, muted: true, srcObject: stream });
  await video.play();
  const files = await FilesetResolver.forVisionTasks('./vendor/mediapipe/wasm');
  const landmarker = await FaceLandmarker.createFromOptions(files, {
    baseOptions: { modelAssetPath: './vendor/mediapipe/face_landmarker.task', delegate: 'GPU' },
    runningMode: 'VIDEO', numFaces: 1, outputFacialTransformationMatrixes: true,
  });
  const raw = { yaw: 0, pitch: 0, roll: 0, x: 0, y: 0, z: 0 }, zero = { ...raw }, pose = { ...raw, found: false };
  let recentreNext = true, running = true, lastTime = -1;
  const tick = () => {
    if (!running) return;
    if (video.currentTime !== lastTime) {
      lastTime = video.currentTime;
      const d = landmarker.detectForVideo(video, performance.now()).facialTransformationMatrixes?.[0]?.data;
      pose.found = !!d;
      if (d) {   // column-major 4x4: rotation + translation (cm) of the face in camera space (camera looks down -z)
        Object.assign(raw, { yaw: Math.atan2(d[8], d[10]), pitch: -Math.asin(Math.max(-1, Math.min(1, -d[9]))), roll: Math.atan2(d[1], d[5]),
          x: d[12] / 100, y: d[13] / 100, z: d[14] / 100 });
        if (recentreNext) { Object.assign(zero, raw); recentreNext = false; }
        for (const k of Object.keys(zero)) pose[k] = raw[k] - zero[k];
      }
    }
    video.requestVideoFrameCallback ? video.requestVideoFrameCallback(tick) : requestAnimationFrame(tick);
  };
  tick();
  return {
    pose,
    recentre: () => { recentreNext = true; },
    stop: () => { running = false; stream.getTracks().forEach(t => t.stop()); landmarker.close(); },
  };
}
