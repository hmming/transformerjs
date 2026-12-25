import { FilesetResolver, GestureRecognizer } from "@mediapipe/tasks-vision";
import { createRecognizerOptions, WASM_ROOT } from "../model/gesture-config";
import { toHandResults } from "../model/gesture-results";
import type {
  ComputeMode,
  GestureWorkerRequest,
  GestureWorkerResponse,
  HandResult,
} from "../model/gesture-types";

interface RecognitionCallbacks {
  onStatus(): void;
  onComputeMode(mode: ComputeMode): void;
  onResult(hands: HandResult[], duration: number, session: number): void;
  onError(message: string, session?: number): void;
}

export class GestureRecognitionClient {
  private worker: Worker | undefined;
  private fallbackRecognizer: GestureRecognizer | undefined;
  private initializationPromise: Promise<void> | undefined;
  private workerReady = false;
  private inferenceInFlight = false;
  private session = 0;
  private disposed = false;
  private resolveWorkerReady: (() => void) | undefined;
  private rejectWorkerReady: ((error: Error) => void) | undefined;

  constructor(private readonly callbacks: RecognitionCallbacks) {}

  get isInferenceInFlight(): boolean {
    return this.inferenceInFlight;
  }

  async initialize(): Promise<void> {
    if (this.initializationPromise) return this.initializationPromise;
    if (this.workerReady || this.fallbackRecognizer) return;

    this.initializationPromise = this.initializeBackend().catch((error: unknown) => {
      this.worker?.terminate();
      this.worker = undefined;
      this.workerReady = false;
      this.initializationPromise = undefined;
      throw error;
    });
    return this.initializationPromise;
  }

  setSession(session: number): void {
    this.session = session;
    this.inferenceInFlight = false;
  }

  requestFrame(video: HTMLVideoElement, timestamp: number, session: number): void {
    if (this.disposed || this.inferenceInFlight) return;
    this.inferenceInFlight = true;

    const activeWorker = this.worker;
    if (activeWorker) {
      void this.requestWorkerFrame(activeWorker, video, timestamp, session);
      return;
    }

    this.recognizeOnMainThread(video, timestamp, session);
  }

  dispose(): void {
    this.disposed = true;
    this.worker?.terminate();
    this.worker = undefined;
    this.fallbackRecognizer?.close();
    this.fallbackRecognizer = undefined;
    this.inferenceInFlight = false;
  }

  private async initializeBackend(): Promise<void> {
    if (typeof Worker === "function" && typeof createImageBitmap === "function") {
      await this.initializeWorker();
      return;
    }

    this.callbacks.onStatus();
    const vision = await FilesetResolver.forVisionTasks(WASM_ROOT, true);
    this.fallbackRecognizer = await GestureRecognizer.createFromOptions(
      vision,
      createRecognizerOptions("CPU"),
    );
    this.callbacks.onComputeMode("CPU");
  }

  private initializeWorker(): Promise<void> {
    const worker = new Worker(new URL("../workers/gesture-recognition.worker.ts", import.meta.url), {
      type: "module",
    });
    this.worker = worker;

    return new Promise<void>((resolve, reject) => {
      this.resolveWorkerReady = resolve;
      this.rejectWorkerReady = reject;
      worker.addEventListener("message", this.handleWorkerMessage);
      worker.addEventListener("error", this.handleWorkerError);
      worker.postMessage({ type: "init" } satisfies GestureWorkerRequest);
    });
  }

  private readonly handleWorkerMessage = (event: MessageEvent<GestureWorkerResponse>): void => {
    const { data } = event;
    if (data.type === "status") {
      this.callbacks.onStatus();
    } else if (data.type === "ready") {
      this.workerReady = true;
      this.callbacks.onComputeMode(data.mode);
      this.resolveWorkerReady?.();
      this.resolveWorkerReady = undefined;
      this.rejectWorkerReady = undefined;
    } else if (data.type === "result") {
      if (data.session !== this.session) return;
      this.inferenceInFlight = false;
      this.callbacks.onResult(data.hands, data.inferenceMs, data.session);
    } else if (data.type === "error") {
      if (data.session !== undefined && data.session !== this.session) return;
      if (this.rejectWorkerReady) {
        this.rejectWorkerReady(new Error(data.message));
        this.resolveWorkerReady = undefined;
        this.rejectWorkerReady = undefined;
        return;
      }
      this.inferenceInFlight = false;
      this.callbacks.onError(data.message, data.session);
    }
  };

  private readonly handleWorkerError = (event: ErrorEvent): void => {
    const message = event.message || "De herkenningsworker kon niet starten.";
    if (this.rejectWorkerReady) {
      this.rejectWorkerReady(new Error(message));
      this.resolveWorkerReady = undefined;
      this.rejectWorkerReady = undefined;
      return;
    }

    this.inferenceInFlight = false;
    this.worker?.terminate();
    this.worker = undefined;
    this.workerReady = false;
    this.initializationPromise = undefined;
    this.callbacks.onError(message);
  };

  private async requestWorkerFrame(
    worker: Worker,
    video: HTMLVideoElement,
    timestamp: number,
    session: number,
  ): Promise<void> {
    try {
      const frame = await createImageBitmap(video);
      if (this.disposed || session !== this.session || worker !== this.worker) {
        frame.close();
        return;
      }
      worker.postMessage(
        { type: "frame", frame, timestamp, session } satisfies GestureWorkerRequest,
        [frame],
      );
    } catch (error: unknown) {
      if (session !== this.session) return;
      this.inferenceInFlight = false;
      this.callbacks.onError(
        error instanceof Error ? error.message : "Er kon geen cameraframe worden gelezen.",
        session,
      );
    }
  }

  private recognizeOnMainThread(
    video: HTMLVideoElement,
    timestamp: number,
    session: number,
  ): void {
    const recognizer = this.fallbackRecognizer;
    if (!recognizer) {
      this.inferenceInFlight = false;
      this.callbacks.onError("The fallback gesture recognizer was not initialized.", session);
      return;
    }

    let hands: HandResult[];
    let duration: number;
    try {
      const startedAt = performance.now();
      const result = recognizer.recognizeForVideo(video, timestamp);
      hands = toHandResults(result);
      duration = performance.now() - startedAt;
    } catch (error: unknown) {
      this.callbacks.onError(
        error instanceof Error ? error.message : "Er ging iets mis tijdens herkenning.",
        session,
      );
      return;
    } finally {
      if (session === this.session) this.inferenceInFlight = false;
    }
    this.callbacks.onResult(hands, duration, session);
  }
}
