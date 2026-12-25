import type { GestureRecognizerResult } from "@mediapipe/tasks-vision";
import type { HandResult } from "./gesture-types";

export function toHandResults(result: GestureRecognizerResult): HandResult[] {
  return result.landmarks.map((landmarks, index) => ({
    landmarks,
    gesture: result.gestures[index]?.[0]?.categoryName ?? "None",
    confidence: result.gestures[index]?.[0]?.score ?? 0,
    handedness: result.handedness[index]?.[0]?.categoryName ?? "Unknown",
  }));
}
