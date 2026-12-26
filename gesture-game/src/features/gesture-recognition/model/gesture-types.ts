import type { NormalizedLandmark } from "@mediapipe/tasks-vision";

export type Handedness = "Left" | "Right";
export type ComputeMode = "GPU" | "CPU";
export type VisionTaskKind = "hand" | "holistic";

export interface HandResult {
  landmarks: NormalizedLandmark[];
  gesture: string;
  confidence: number;
  handedness: string;
}

export interface PoseLandmark {
  x: number;
  y: number;
  z: number;
  visibility?: number;
}

export interface FaceBlendshape {
  categoryName: string;
  score: number;
}

export interface HolisticFrameResult {
  poseLandmarks: PoseLandmark[];
  poseWorldLandmarks: PoseLandmark[];
  faceBlendshapes: FaceBlendshape[];
}

export type GestureWorkerRequest =
  | { type: "init" }
  | { type: "dispose" }
  | { type: "frame"; frame: ImageBitmap; timestamp: number; session: number };

export type GestureWorkerResponse =
  | { type: "status"; value?: string }
  | { type: "ready"; mode: ComputeMode }
  | { type: "result"; hands: HandResult[]; session: number; inferenceMs: number }
  | { type: "error"; message: string; operation?: string; session?: number };

export type HolisticWorkerResponse =
  | { type: "status"; value?: string }
  | { type: "ready"; mode: ComputeMode }
  | {
      type: "result";
      holistic: HolisticFrameResult;
      session: number;
      inferenceMs: number;
    }
  | { type: "error"; message: string; operation?: string; session?: number };

export interface GestureChangeDetail {
  hand: Handedness;
  gesture: GestureName | null;
  action: string | null;
  confidence?: number;
}

export type GestureName = "Open_Palm" | "Closed_Fist" | "Thumb_Up" | "Victory";

export type StatusState = "idle" | "loading" | "ready" | "error";
