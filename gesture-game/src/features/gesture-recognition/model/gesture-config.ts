import {
  type GestureRecognizerOptions,
  type HolisticLandmarkerOptions,
} from "@mediapipe/tasks-vision";
import type { ComputeMode, GestureName } from "./gesture-types";

export const MODEL_URL =
  "https://storage.googleapis.com/mediapipe-models/gesture_recognizer/gesture_recognizer/float16/1/gesture_recognizer.task";
export const HOLISTIC_MODEL_URL =
  "https://storage.googleapis.com/mediapipe-models/holistic_landmarker/holistic_landmarker/float16/1/holistic_landmarker.task";
export const WASM_ROOT = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.5.0/wasm";

export const MIN_CONFIDENCE = 0.65;
export const STABLE_FRAMES = 3;
export const FIST_MIN_CONFIDENCE = 0.55;
export const FIST_STABLE_FRAMES = 2;
export const OPEN_PALM_MIN_CONFIDENCE = 0.55;
export const OPEN_PALM_STABLE_FRAMES = 2;
export const GESTURE_LOSS_GRACE_MS = 450;
export const MAX_CANVAS_PIXEL_RATIO = 2;

export const GESTURE_NAMES = {
  Open_Palm: "Open hand",
  Closed_Fist: "Vuist",
  Thumb_Up: "Duim omhoog",
  Victory: "Victory",
} satisfies Record<GestureName, string>;

export const GAME_ACTIONS = {
  Open_Palm: "throw",
  Closed_Fist: "grab",
  Thumb_Up: "confirm",
  Victory: "jump",
} satisfies Record<GestureName, string>;

export const HANDEDNESSES = ["Left", "Right"] as const;

export const HAND_CONNECTIONS = [
  [0, 1], [1, 2], [2, 3], [3, 4], [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12], [9, 13], [13, 14], [14, 15],
  [15, 16], [13, 17], [0, 17], [17, 18], [18, 19], [19, 20],
] as const satisfies readonly (readonly [number, number])[];

export function createRecognizerOptions(delegate: ComputeMode): GestureRecognizerOptions {
  return {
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
  };
}

export function createHolisticOptions(delegate: ComputeMode): HolisticLandmarkerOptions {
  return {
    baseOptions: {
      modelAssetPath: HOLISTIC_MODEL_URL,
      delegate,
    },
    runningMode: "VIDEO",
    minFaceDetectionConfidence: 0.55,
    minFacePresenceConfidence: 0.5,
    minPoseDetectionConfidence: 0.55,
    minPosePresenceConfidence: 0.5,
    outputFaceBlendshapes: true,
    outputPoseSegmentationMasks: false,
  };
}
