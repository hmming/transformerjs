import { FilesetResolver, GestureRecognizer } from "@mediapipe/tasks-vision";
import { createRecognizerOptions, WASM_ROOT } from "../model/gesture-config";
import { toHandResults } from "../model/gesture-results";
import type { ComputeMode, HandResult } from "../model/gesture-types";

export interface RecognitionOutput {
  hands: HandResult[];
  inferenceMs: number;
}

export class GestureRecognizerRuntime {
  private recognizer: GestureRecognizer | undefined;

  async initialize(): Promise<ComputeMode> {
    const vision = await FilesetResolver.forVisionTasks(WASM_ROOT, true);

    try {
      this.recognizer = await GestureRecognizer.createFromOptions(
        vision,
        createRecognizerOptions("GPU"),
      );
      return "GPU";
    } catch {
      this.recognizer = await GestureRecognizer.createFromOptions(
        vision,
        createRecognizerOptions("CPU"),
      );
      return "CPU";
    }
  }

  recognizeFrame(frame: ImageBitmap, timestamp: number): RecognitionOutput {
    if (!this.recognizer) {
      throw new Error("The gesture recognizer is not ready to process frames.");
    }
    const startedAt = performance.now();
    const result = this.recognizer.recognizeForVideo(frame, timestamp);
    return {
      hands: toHandResults(result),
      inferenceMs: performance.now() - startedAt,
    };
  }
}
