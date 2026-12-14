// Webcam face direction with MediaPipe Face Landmarker (a neural network). Frames are read on
// this device and dropped. Nothing is recorded or uploaded.
const LIB = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.4.0';
const EVERY = 50;                         // ms between looks, to leave time for the lights and game

// The model's 4x4 matrix turns a front-facing head into the one in the picture (x right, y up,
// z toward the camera). Its third column is where the nose points. The picture is not mirrored,
// so the picture's left is the person's right.
export function faceLook(m) {
  return { right: Math.atan2(-m[8], m[10]), up: Math.asin(Math.max(-1, Math.min(1, m[9]))) };
}

// Calls onLook({right, up}) in radians, or onLook(null) when no face is in view. Returns a stop function.
export async function watchFace(onLook, signal) {
  const stream = await navigator.mediaDevices.getUserMedia({ video: { width: 640, height: 480, facingMode: 'user' } });
  let model, timer;
  const stop = () => {
    clearTimeout(timer);
    stream.getTracks().forEach(t => t.stop());
    model?.close();
    model = null;
  };
  signal.addEventListener('abort', stop);
  try {
    signal.throwIfAborted();
    const { FaceLandmarker, FilesetResolver } = await import(LIB + '/vision_bundle.mjs');
    const files = await FilesetResolver.forVisionTasks(LIB + '/wasm');
    const options = delegate => ({
      baseOptions: { modelAssetPath: 'models/face_landmarker/face_landmarker.task', delegate },
      runningMode: 'VIDEO', numFaces: 1, outputFacialTransformationMatrixes: true,
    });
    const made = await FaceLandmarker.createFromOptions(files, options('GPU'))
      .catch(() => FaceLandmarker.createFromOptions(files, options('CPU')));
    if (signal.aborted) made.close();
    signal.throwIfAborted();
    model = made;
    const video = document.createElement('video');
    video.muted = video.playsInline = true;
    video.srcObject = stream;
    await video.play();
    let last = -1;
    (function look() {
      if (!model) return;
      if (video.currentTime !== last) {
        last = video.currentTime;
        const found = model.detectForVideo(video, performance.now()).facialTransformationMatrixes[0];
        onLook(found ? faceLook(found.data) : null);
      }
      timer = setTimeout(look, EVERY);
    })();
  } catch (err) {
    stop();
    throw err;
  }
}
