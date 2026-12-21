import { FilesetResolver, GestureRecognizer } from "@mediapipe/tasks-vision";

const WASM_ROOT = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.5.0/wasm";
const MODEL_URL =
  "https://storage.googleapis.com/mediapipe-models/gesture_recognizer/gesture_recognizer/float16/1/gesture_recognizer.task";

let recognizer;

self.addEventListener("message", async ({ data }) => {
  if (data.type === "init") {
    await initializeRecognizer();
    return;
  }

  if (data.type === "frame" && recognizer) {
    recognizeFrame(data.frame, data.timestamp, data.session);
  } else if (data.type === "frame") {
    data.frame.close();
  }
});

async function initializeRecognizer() {
  try {
    self.postMessage({ type: "status", value: "model" });
    const vision = await FilesetResolver.forVisionTasks(WASM_ROOT, true);

    try {
      recognizer = await createRecognizer(vision, "GPU");
      self.postMessage({ type: "ready", mode: "GPU" });
    } catch {
      recognizer = await createRecognizer(vision, "CPU");
      self.postMessage({ type: "ready", mode: "CPU" });
    }
  } catch (error) {
    self.postMessage({
      type: "error",
      message: error instanceof Error ? error.message : "Het AI-model kon niet worden geladen.",
    });
  }
}

function createRecognizer(vision, delegate) {
  return GestureRecognizer.createFromOptions(vision, {
    baseOptions: {
      modelAssetPath: MODEL_URL,
      delegate,
    },
    runningMode: "VIDEO",
    numHands: 2,
    minHandDetectionConfidence: 0.55,
    minHandPresenceConfidence: 0.5,
    minTrackingConfidence: 0.5,
    cannedGesturesClassifierOptions: {
      scoreThreshold: 0.55,
    },
  });
}

function recognizeFrame(frame, timestamp, session) {
  const startedAt = performance.now();

  try {
    const result = recognizer.recognizeForVideo(frame, timestamp);
    const hands = result.landmarks.map((landmarks, index) => ({
      landmarks,
      gesture: result.gestures[index]?.[0]?.categoryName ?? "None",
      confidence: result.gestures[index]?.[0]?.score ?? 0,
      handedness: result.handedness[index]?.[0]?.categoryName ?? "Unknown",
    }));

    self.postMessage({
      type: "result",
      hands,
      session,
      inferenceMs: performance.now() - startedAt,
    });
  } catch (error) {
    self.postMessage({
      type: "error",
      operation: "frame",
      session,
      message: error instanceof Error ? error.message : "Er ging iets mis tijdens herkenning.",
    });
  } finally {
    frame.close();
  }
}
