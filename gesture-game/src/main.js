import "./style.css";

const MODEL_URL =
  "https://storage.googleapis.com/mediapipe-models/gesture_recognizer/gesture_recognizer/float16/1/gesture_recognizer.task";
const WASM_ROOT = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.5.0/wasm";
const MIN_CONFIDENCE = 0.65;
const STABLE_FRAMES = 3;
const GESTURE_NAMES = {
  Open_Palm: "Open hand",
  Closed_Fist: "Vuist",
  Thumb_Up: "Duim omhoog",
  Victory: "Victory",
};
const GAME_ACTIONS = {
  Open_Palm: "pause",
  Closed_Fist: "grab",
  Thumb_Up: "confirm",
  Victory: "jump",
};
const HAND_CONNECTIONS = [
  [0, 1], [1, 2], [2, 3], [3, 4], [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12], [9, 13], [13, 14], [14, 15],
  [15, 16], [13, 17], [0, 17], [17, 18], [18, 19], [19, 20],
];

const video = document.querySelector("#camera");
const canvas = document.querySelector("#landmarks");
const context = canvas.getContext("2d");
const cameraStage = document.querySelector("#camera-stage");
const placeholder = document.querySelector("#camera-placeholder");
const cameraButton = document.querySelector("#camera-button");
const cameraButtonLabel = document.querySelector("#camera-button-label");
const statusPill = document.querySelector("#status-pill");
const statusText = document.querySelector("#status-text");
const errorMessage = document.querySelector("#error-message");
const activeGesture = document.querySelector("#active-gesture");
const gestureConfidence = document.querySelector("#gesture-confidence");
const gestureBadge = document.querySelector("#gesture-badge");
const gestureLabel = document.querySelector("#gesture-label");
const inferenceTime = document.querySelector("#inference-time");
const inferenceRate = document.querySelector("#inference-rate");
const computeMode = document.querySelector("#compute-mode");

let stream;
let worker;
let fallbackRecognizer;
let workerReadyPromise;
let animationFrame;
let isRunning = false;
let workerReady = false;
let inferenceInFlight = false;
let lastInferenceAt = 0;
let inferenceInterval = 1000 / 15;
let inferenceCount = 0;
let fpsWindowStarted = 0;
let cameraSession = 0;
let currentGesture = null;
let pendingGesture = null;
let pendingFrames = 0;
let lastGestureAt = 0;

cameraButton.addEventListener("click", () => {
  if (isRunning) {
    stopCamera();
  } else {
    startCamera();
  }
});

window.addEventListener("beforeunload", () => {
  stopCamera();
  worker?.terminate();
  fallbackRecognizer?.close();
});

async function startCamera() {
  clearError();
  cameraSession += 1;

  if (!window.isSecureContext) {
    showError("Camera werkt alleen via HTTPS of localhost.");
    setStatus("error", "Onveilige verbinding");
    return;
  }

  if (!navigator.mediaDevices?.getUserMedia) {
    showError("Deze browser biedt geen toegang tot een camera. Probeer een recente versie van Chrome, Edge of Safari.");
    setStatus("error", "Camera niet beschikbaar");
    return;
  }

  cameraButton.disabled = true;
  setStatus("loading", "Camera starten");

  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: {
        facingMode: "user",
        width: { ideal: 640 },
        height: { ideal: 480 },
        frameRate: { ideal: 30, max: 30 },
      },
    });
    video.srcObject = stream;
    await video.play();

    isRunning = true;
    placeholder.hidden = true;
    cameraStage.classList.add("is-live");
    cameraButtonLabel.textContent = "Stop camera";
    cameraButton.classList.add("is-active");
    resetTracking();

    setStatus("loading", "AI-model laden");
    await ensureRecognizer();
    if (!isRunning) return;

    setStatus("ready", "Herkenning actief");
    animationFrame = requestAnimationFrame(processFrames);
  } catch (error) {
    stopCamera();
    setStatus("error", "Kan niet starten");
    showError(describeCameraError(error));
  } finally {
    cameraButton.disabled = false;
  }
}

async function ensureRecognizer() {
  if (worker) {
    await waitForWorkerReady();
    return;
  }

  if (fallbackRecognizer) return;

  if (typeof Worker === "function" && typeof createImageBitmap === "function") {
    worker = new Worker(new URL("./gesture-worker.js", import.meta.url), { type: "module" });
    worker.addEventListener("message", handleWorkerMessage);
    worker.addEventListener("error", handleWorkerError);
    await waitForWorkerReady();
    return;
  }

  setStatus("loading", "AI-model laden (CPU)");
  const { FilesetResolver, GestureRecognizer } = await import("@mediapipe/tasks-vision");
  const vision = await FilesetResolver.forVisionTasks(WASM_ROOT, true);
  fallbackRecognizer = await GestureRecognizer.createFromOptions(vision, {
    baseOptions: { modelAssetPath: MODEL_URL, delegate: "CPU" },
    runningMode: "VIDEO",
    numHands: 2,
    minHandDetectionConfidence: 0.55,
    minHandPresenceConfidence: 0.5,
    minTrackingConfidence: 0.5,
    cannedGesturesClassifierOptions: { scoreThreshold: 0.55 },
  });
  computeMode.textContent = "CPU";
}

function waitForWorkerReady() {
  if (workerReady) return Promise.resolve();
  if (workerReadyPromise) return workerReadyPromise;

  workerReadyPromise = new Promise((resolve, reject) => {
    const cleanup = () => {
      worker.removeEventListener("message", onMessage);
      worker.removeEventListener("error", onWorkerError);
    };
    const onMessage = ({ data }) => {
      if (data.type === "status") {
        setStatus("loading", "AI-model laden");
      } else if (data.type === "ready") {
        workerReady = true;
        cleanup();
        computeMode.textContent = data.mode;
        resolve();
      } else if (data.type === "error") {
        cleanup();
        workerReadyPromise = null;
        reject(new Error(data.message));
      }
    };
    const onWorkerError = (event) => {
      cleanup();
      workerReadyPromise = null;
      reject(new Error(event.message || "De herkenningsworker kon niet starten."));
    };

    worker.addEventListener("message", onMessage);
    worker.addEventListener("error", onWorkerError, { once: true });
    worker.postMessage({ type: "init" });
  });
  return workerReadyPromise;
}

function processFrames(now) {
  if (!isRunning) return;

  if (now - lastInferenceAt >= inferenceInterval && !inferenceInFlight && video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
    lastInferenceAt = now;
    inferenceInFlight = true;

    if (worker) {
      const session = cameraSession;
      createImageBitmap(video)
        .then((frame) => {
          if (!isRunning || session !== cameraSession) {
            frame.close();
            inferenceInFlight = false;
            return;
          }
          worker.postMessage({ type: "frame", frame, timestamp: now, session }, [frame]);
        })
        .catch((error) => {
          if (session !== cameraSession) return;
          inferenceInFlight = false;
          stopCamera();
          setStatus("error", "Frame niet beschikbaar");
          showError(error instanceof Error ? error.message : "Er kon geen cameraframe worden gelezen.");
        });
    } else {
      recognizeOnMainThread(now);
    }
  }

  animationFrame = requestAnimationFrame(processFrames);
}

function recognizeOnMainThread(timestamp) {
  try {
    const startedAt = performance.now();
    const result = fallbackRecognizer.recognizeForVideo(video, timestamp);
    const hands = result.landmarks.map((landmarks, index) => ({
      landmarks,
      gesture: result.gestures[index]?.[0]?.categoryName ?? "None",
      confidence: result.gestures[index]?.[0]?.score ?? 0,
      handedness: result.handedness[index]?.[0]?.categoryName ?? "Unknown",
    }));
    handleResult(hands, performance.now() - startedAt);
  } catch (error) {
    stopCamera();
    setStatus("error", "Herkenning gestopt");
    showError(error instanceof Error ? error.message : "Er ging iets mis tijdens herkenning.");
  } finally {
    inferenceInFlight = false;
  }
}

function handleWorkerMessage({ data }) {
  if (data.type === "result" && data.session === cameraSession) {
    handleResult(data.hands, data.inferenceMs);
  } else if (data.type === "error") {
    if (data.session !== undefined && data.session !== cameraSession) return;
    inferenceInFlight = false;
    stopCamera();
    setStatus("error", "Herkenningsfout");
    showError(data.message);
  } else if (data.type === "status") {
    setStatus("loading", "AI-model laden");
  } else if (data.type === "ready") {
    computeMode.textContent = data.mode;
  }
}

function handleWorkerError(event) {
  inferenceInFlight = false;
  stopCamera();
  setStatus("error", "Worker niet beschikbaar");
  showError(event.message || "De herkenningsworker kon niet starten.");
}

function handleResult(hands, duration) {
  if (!isRunning) return;
  inferenceInFlight = false;
  inferenceTime.textContent = `${Math.round(duration)} ms`;
  inferenceCount += 1;
  const now = performance.now();

  if (!fpsWindowStarted) fpsWindowStarted = now;
  if (now - fpsWindowStarted >= 1000) {
    inferenceRate.textContent = `${Math.round(inferenceCount * 1000 / (now - fpsWindowStarted))} fps`;
    inferenceCount = 0;
    fpsWindowStarted = now;
  }

  inferenceInterval = Math.min(140, Math.max(1000 / 15, duration * 1.25));
  drawLandmarks(hands);
  updateGesture(hands[0], now);
}

function updateGesture(hand, now) {
  const valid = hand && GESTURE_NAMES[hand.gesture] && hand.confidence >= MIN_CONFIDENCE;

  if (!valid) {
    pendingGesture = null;
    pendingFrames = 0;
    if (currentGesture && now - lastGestureAt > 350) {
      setActiveGesture(null);
    }
    return;
  }

  lastGestureAt = now;
  if (pendingGesture === hand.gesture) {
    pendingFrames += 1;
  } else {
    pendingGesture = hand.gesture;
    pendingFrames = 1;
  }

  if (pendingFrames >= STABLE_FRAMES && currentGesture !== hand.gesture) {
    setActiveGesture(hand.gesture, hand.confidence);
  } else if (currentGesture === hand.gesture) {
    gestureConfidence.textContent = `${Math.round(hand.confidence * 100)}% zekerheid`;
  }
}

function setActiveGesture(gesture, confidence = 0) {
  const previousGesture = currentGesture;
  currentGesture = gesture;
  if (!gesture) {
    activeGesture.textContent = "—";
    gestureConfidence.textContent = "Maak een gebaar voor de camera";
    gestureBadge.hidden = true;
    if (previousGesture) {
      window.dispatchEvent(new CustomEvent("gesture:change", { detail: { gesture: null, action: null } }));
    }
    return;
  }

  const action = GAME_ACTIONS[gesture] ?? null;
  activeGesture.textContent = GESTURE_NAMES[gesture];
  gestureConfidence.textContent = `${Math.round(confidence * 100)}% zekerheid`;
  gestureLabel.textContent = GESTURE_NAMES[gesture];
  gestureBadge.hidden = false;
  window.dispatchEvent(
    new CustomEvent("gesture:change", {
      detail: { gesture, action, confidence },
    }),
  );
}

function drawLandmarks(hands) {
  const rect = cameraStage.getBoundingClientRect();
  const pixelRatio = window.devicePixelRatio || 1;
  const width = Math.round(rect.width * pixelRatio);
  const height = Math.round(rect.height * pixelRatio);

  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }

  context.clearRect(0, 0, width, height);
  if (!video.videoWidth || !video.videoHeight) return;

  const scale = Math.max(width / video.videoWidth, height / video.videoHeight);
  const offsetX = (width - video.videoWidth * scale) / 2;
  const offsetY = (height - video.videoHeight * scale) / 2;

  for (const hand of hands) {
    const points = hand.landmarks.map((point) => ({
      x: offsetX + point.x * video.videoWidth * scale,
      y: offsetY + point.y * video.videoHeight * scale,
    }));

    context.lineWidth = Math.max(2, pixelRatio * 2);
    context.strokeStyle = "rgba(151, 255, 195, .82)";
    context.fillStyle = "#b2ffd0";
    context.lineCap = "round";

    for (const [from, to] of HAND_CONNECTIONS) {
      context.beginPath();
      context.moveTo(points[from].x, points[from].y);
      context.lineTo(points[to].x, points[to].y);
      context.stroke();
    }

    for (const point of points) {
      context.beginPath();
      context.arc(point.x, point.y, Math.max(2.2, pixelRatio * 2.2), 0, Math.PI * 2);
      context.fill();
    }
  }
}

function stopCamera() {
  cameraSession += 1;
  isRunning = false;
  cancelAnimationFrame(animationFrame);
  stream?.getTracks().forEach((track) => track.stop());
  stream = undefined;
  video.srcObject = null;
  inferenceInFlight = false;
  cameraStage.classList.remove("is-live");
  placeholder.hidden = false;
  cameraButtonLabel.textContent = "Start camera";
  cameraButton.classList.remove("is-active");
  context.clearRect(0, 0, canvas.width, canvas.height);
  setActiveGesture(null);
  setStatus("idle", "Camera uit");
}

function resetTracking() {
  pendingGesture = null;
  pendingFrames = 0;
  currentGesture = null;
  lastGestureAt = 0;
  inferenceCount = 0;
  fpsWindowStarted = 0;
  inferenceTime.textContent = "— ms";
  inferenceRate.textContent = "— fps";
  computeMode.textContent = "—";
  gestureBadge.hidden = true;
}

function setStatus(state, message) {
  statusPill.dataset.state = state;
  statusText.textContent = message;
}

function showError(message) {
  errorMessage.textContent = message;
  errorMessage.hidden = false;
}

function clearError() {
  errorMessage.hidden = true;
  errorMessage.textContent = "";
}

function describeCameraError(error) {
  if (error instanceof DOMException) {
    if (error.name === "NotAllowedError" || error.name === "PermissionDeniedError") {
      return "Geen cameratoegang. Geef toestemming in je browserinstellingen en probeer opnieuw.";
    }
    if (error.name === "NotFoundError" || error.name === "DevicesNotFoundError") {
      return "Er is geen camera gevonden op dit apparaat.";
    }
    if (error.name === "NotReadableError" || error.name === "TrackStartError") {
      return "De camera is al in gebruik door een andere app.";
    }
  }
  return error instanceof Error ? error.message : "De camera kon niet worden gestart.";
}
