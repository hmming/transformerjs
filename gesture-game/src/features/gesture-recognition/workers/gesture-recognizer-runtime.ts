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

  async initialize(preferredMode: ComputeMode = "GPU"): Promise<ComputeMode> {
    const modes: ComputeMode[] = preferredMode === "GPU" ? ["GPU", "CPU"] : ["CPU"];
    let lastError: unknown;

    for (const mode of modes) {
      let recognizer: GestureRecognizer | undefined;
      try {
        const vision = await FilesetResolver.forVisionTasks(WASM_ROOT, true);
        recognizer = await GestureRecognizer.createFromOptions(
          vision,
          createRecognizerOptions(mode),
        );
        this.recognizer = recognizer;
        return mode;
      } catch (error: unknown) {
        lastError = new Error(
          `${mode} Gesture Recognizer initialization failed: ${getErrorMessage(error)}`,
        );
        recognizer?.close();
      }
    }

    throw lastError instanceof Error
      ? lastError
      : new Error("The Gesture Recognizer could not be initialized.");
  }

  recognizeFrame(frame: ImageBitmap, timestamp: number): RecognitionOutput {
    if (!this.recognizer) {
      throw new Error("The Gesture Recognizer is not ready to process frames.");
    }

    const startedAt = performance.now();
    return {
      hands: toHandResults(this.recognizer.recognizeForVideo(frame, timestamp)),
      inferenceMs: performance.now() - startedAt,
    };
  }

  close(): void {
    this.recognizer?.close();
    this.recognizer = undefined;
  }
}

function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "Unknown initialization error.";
}
