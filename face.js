// Webcam face direction with MediaPipe Face Landmarker (a neural network). Frames are read on
// this device and dropped. Nothing is recorded or uploaded.
const LIB = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.4.0';
const EVERY = 50;                         // ms between looks, to leave time for the lights and game

// The model's 4x4 matrix turns a front-facing head into the one in the picture (x right, y up,
// z toward the camera). Its third column is where the nose points. The picture is not mirrored,
// so the picture's left is the person's right. The last column is where the head is, in cm.
export function faceLook(m) {
  return { right: Math.atan2(-m[8], m[10]), up: Math.asin(Math.max(-1, Math.min(1, m[9]))), x: -m[12], toward: m[14] };
}

// Head width in cm. The colored part of the eye is about 1.17 cm wide in nearly everyone, so it works
// as a ruler. The sides of the head are about 6 cm farther from the camera than the eyes, so they look smaller.
export function headWidth(points, width, height, distance) {
  const apart = (a, b) => Math.hypot((points[a].x - points[b].x) * width, (points[a].y - points[b].y) * height);
  const iris = (apart(469, 471) + apart(474, 476)) / 2;
  return apart(234, 454) / iris * 1.17 * (distance + 6.2) / distance;
}

// Calls onLook({right, up, x, toward, head}) in radians and cm, or onLook(null) when no face is in view. Returns a stop function.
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
        const { facialTransformationMatrixes: [found], faceLandmarks: [points] } = model.detectForVideo(video, performance.now());
        const look = found && faceLook(found.data);
        onLook(look ? { ...look, head: headWidth(points, video.videoWidth, video.videoHeight, -look.toward) } : null);
      }
      timer = setTimeout(look, EVERY);
    })();
  } catch (err) {
    stop();
    throw err;
  }
}
