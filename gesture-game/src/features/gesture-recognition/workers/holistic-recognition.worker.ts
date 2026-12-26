import { HolisticLandmarkerRuntime } from "./holistic-landmarker-runtime";
import type {
  GestureWorkerRequest,
  HolisticWorkerResponse,
} from "../model/gesture-types";

const landmarker = new HolisticLandmarkerRuntime();

self.addEventListener("message", (event: MessageEvent<GestureWorkerRequest>) => {
  void handleRequest(event.data);
});

async function handleRequest(request: GestureWorkerRequest): Promise<void> {
  if (request.type === "dispose") {
    landmarker.close();
    self.close();
    return;
  }

  if (request.type === "init") {
    postResponse({ type: "status", value: "model" });
    try {
      const mode = await landmarker.initialize();
      postResponse({ type: "ready", mode });
    } catch (error: unknown) {
      postResponse({
        type: "error",
        message: error instanceof Error ? error.message : "Het Holistic-model kon niet worden geladen.",
      });
    }
    return;
  }

  try {
    const { holistic, inferenceMs } = landmarker.recognizeFrame(
      request.frame,
      request.timestamp,
    );
    postResponse({
      type: "result",
      holistic,
      session: request.session,
      inferenceMs,
    });
  } catch (error: unknown) {
    postResponse({
      type: "error",
      operation: "frame",
      session: request.session,
      message: error instanceof Error ? error.message : "Holistic-herkenning is mislukt.",
    });
  } finally {
    request.frame.close();
  }
}

function postResponse(response: HolisticWorkerResponse): void {
  self.postMessage(response);
}
