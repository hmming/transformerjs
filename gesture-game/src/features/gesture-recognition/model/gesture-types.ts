import type { NormalizedLandmark } from "@mediapipe/tasks-vision";

export type Handedness = "Left" | "Right";
export type ComputeMode = "GPU" | "CPU";

export interface HandResult {
  landmarks: NormalizedLandmark[];
  gesture: string;
  confidence: number;
  handedness: string;
}

export type GestureWorkerRequest =
  | { type: "init" }
  | { type: "frame"; frame: ImageBitmap; timestamp: number; session: number };

export type GestureWorkerResponse =
  | { type: "status"; value?: string }
  | { type: "ready"; mode: ComputeMode }
  | { type: "result"; hands: HandResult[]; session: number; inferenceMs: number }
  | { type: "error"; message: string; operation?: string; session?: number };

export interface GestureChangeDetail {
  hand: Handedness;
  gesture: GestureName | null;
  action: string | null;
  confidence?: number;
}

export type GestureName = "Open_Palm" | "Closed_Fist" | "Thumb_Up" | "Victory";

export type StatusState = "idle" | "loading" | "ready" | "error";
