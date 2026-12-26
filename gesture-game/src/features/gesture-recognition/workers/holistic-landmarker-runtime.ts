import { FilesetResolver, HolisticLandmarker } from "@mediapipe/tasks-vision";
import { createHolisticOptions, WASM_ROOT } from "../model/gesture-config";
import { toHolisticFrameResult } from "../model/gesture-results";
import type { ComputeMode, HolisticFrameResult } from "../model/gesture-types";

export interface HolisticRecognitionOutput {
  holistic: HolisticFrameResult;
  inferenceMs: number;
}

export class HolisticLandmarkerRuntime {
  private landmarker: HolisticLandmarker | undefined;

  async initialize(preferredMode: ComputeMode = "GPU"): Promise<ComputeMode> {
    const modes: ComputeMode[] = preferredMode === "GPU" ? ["GPU", "CPU"] : ["CPU"];
    let lastError: unknown;

    for (const mode of modes) {
      let landmarker: HolisticLandmarker | undefined;
      try {
        const vision = await FilesetResolver.forVisionTasks(WASM_ROOT, true);
        landmarker = await HolisticLandmarker.createFromOptions(
          vision,
          createHolisticOptions(mode),
        );
        this.landmarker = landmarker;
        return mode;
      } catch (error: unknown) {
        lastError = new Error(
          `${mode} Holistic Landmarker initialization failed: ${getErrorMessage(error)}`,
        );
        landmarker?.close();
      }
    }

    throw lastError instanceof Error
      ? lastError
      : new Error("The Holistic Landmarker could not be initialized.");
  }

  recognizeFrame(frame: ImageBitmap, timestamp: number): HolisticRecognitionOutput {
    if (!this.landmarker) {
      throw new Error("The Holistic Landmarker is not ready to process frames.");
    }

    const startedAt = performance.now();
    const result = this.landmarker.detectForVideo(frame, timestamp);
    return {
      holistic: toHolisticFrameResult(result),
      inferenceMs: performance.now() - startedAt,
    };
  }

  close(): void {
    this.landmarker?.close();
    this.landmarker = undefined;
  }
}

function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "Unknown initialization error.";
}
