import { GestureRecognizerRuntime } from "./gesture-recognizer-runtime";
import type {
  GestureWorkerRequest,
  GestureWorkerResponse,
} from "../model/gesture-types";

const recognizer = new GestureRecognizerRuntime();

self.addEventListener("message", (event: MessageEvent<GestureWorkerRequest>) => {
  void handleRequest(event.data);
});

async function handleRequest(request: GestureWorkerRequest): Promise<void> {
  if (request.type === "dispose") {
    recognizer.close();
    self.close();
    return;
  }

  if (request.type === "init") {
    postResponse({ type: "status", value: "model" });
    try {
      const mode = await recognizer.initialize();
      postResponse({ type: "ready", mode });
    } catch (error: unknown) {
      postResponse({
        type: "error",
        message: error instanceof Error ? error.message : "Het AI-model kon niet worden geladen.",
      });
    }
    return;
  }

  try {
    const { hands, inferenceMs } = recognizer.recognizeFrame(
      request.frame,
      request.timestamp,
    );
    postResponse({ type: "result", hands, session: request.session, inferenceMs });
  } catch (error: unknown) {
    postResponse({
      type: "error",
      operation: "frame",
      session: request.session,
      message: error instanceof Error ? error.message : "Er ging iets mis tijdens herkenning.",
    });
  } finally {
    request.frame.close();
  }
}

function postResponse(response: GestureWorkerResponse): void {
  self.postMessage(response);
}
