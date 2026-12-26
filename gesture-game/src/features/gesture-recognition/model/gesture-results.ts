import type { GestureRecognizerResult, HolisticLandmarkerResult } from "@mediapipe/tasks-vision";
import type { HandResult, HolisticFrameResult, PoseLandmark } from "./gesture-types";

export function toHandResults(result: GestureRecognizerResult): HandResult[] {
  return result.landmarks.map((landmarks, index) => ({
    landmarks,
    gesture: result.gestures[index]?.[0]?.categoryName ?? "None",
    confidence: result.gestures[index]?.[0]?.score ?? 0,
    handedness: result.handedness[index]?.[0]?.categoryName ?? "Unknown",
  }));
}

export function toHolisticFrameResult(result: HolisticLandmarkerResult): HolisticFrameResult {
  return {
    poseLandmarks: toPoseLandmarks(result.poseLandmarks[0]),
    poseWorldLandmarks: toPoseLandmarks(result.poseWorldLandmarks[0]),
    faceBlendshapes: result.faceBlendshapes[0]?.categories.map(
      ({ categoryName, score }) => ({ categoryName, score }),
    ) ?? [],
  };
}

function toPoseLandmarks(landmarks: PoseLandmark[] | undefined): PoseLandmark[] {
  return landmarks?.map(({ x, y, z, visibility }) => (
    visibility === undefined ? { x, y, z } : { x, y, z, visibility }
  )) ?? [];
}
