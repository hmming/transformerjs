import { FilesetResolver, GestureRecognizer } from "@mediapipe/tasks-vision";
import { createRecognizerOptions, WASM_ROOT } from "../model/gesture-config";
import { toHandResults } from "../model/gesture-results";
import type {
  ComputeMode,
  GestureWorkerRequest,
  GestureWorkerResponse,
  HandResult,
  HolisticFrameResult,
  HolisticWorkerResponse,
  VisionTaskKind,
} from "../model/gesture-types";

interface RecognitionCallbacks {
  onStatus(): void;
  onComputeMode(mode: ComputeMode, task: VisionTaskKind): void;
  onResult(
    hands: HandResult[] | undefined,
    holistic: HolisticFrameResult | undefined,
    duration: number,
    session: number,
  ): void;
  onError(message: string, session?: number): void;
}

export class GestureRecognitionClient {
  private handWorker: Worker | undefined;
  private holisticWorker: Worker | undefined;
  private fallbackRecognizer: GestureRecognizer | undefined;
  private initializationPromise: Promise<void> | undefined;
  private handWorkerReady = false;
  private holisticWorkerReady = false;
  private handInferenceInFlight = false;
  private holisticInferenceInFlight = false;
  private session = 0;
  private disposed = false;
  private resolveHandReady: (() => void) | undefined;
  private rejectHandReady: ((error: Error) => void) | undefined;
  private resolveHolisticReady: (() => void) | undefined;
  private rejectHolisticReady: ((error: Error) => void) | undefined;

  constructor(private readonly callbacks: RecognitionCallbacks) {}

  get isInferenceInFlight(): boolean {
    return this.handInferenceInFlight;
  }

  async initialize(): Promise<void> {
    if (this.initializationPromise) return this.initializationPromise;
    if ((this.handWorkerReady && this.holisticWorkerReady) || this.fallbackRecognizer) return;

    this.initializationPromise = this.initializeBackend().catch((error: unknown) => {
      this.handWorker?.terminate();
      this.handWorker = undefined;
      this.holisticWorker?.terminate();
      this.holisticWorker = undefined;
      this.handWorkerReady = false;
      this.holisticWorkerReady = false;
      this.initializationPromise = undefined;
      throw error;
    });
    return this.initializationPromise;
  }

  setSession(session: number): void {
    this.session = session;
    this.handInferenceInFlight = false;
    this.holisticInferenceInFlight = false;
  }

  requestFrame(video: HTMLVideoElement, timestamp: number, session: number): void {
    if (this.disposed) return;

    if (this.handWorkerReady && this.handWorker && !this.handInferenceInFlight) {
      this.handInferenceInFlight = true;
      void this.requestWorkerFrame(this.handWorker, "hand", video, timestamp, session);
    } else if (this.fallbackRecognizer && !this.handInferenceInFlight) {
      this.handInferenceInFlight = true;
      this.recognizeOnMainThread(video, timestamp, session);
    }

    if (this.holisticWorkerReady && this.holisticWorker && !this.holisticInferenceInFlight) {
      this.holisticInferenceInFlight = true;
      void this.requestWorkerFrame(this.holisticWorker, "holistic", video, timestamp, session);
    }
  }

  dispose(): void {
    this.disposed = true;
    this.handWorker?.postMessage({ type: "dispose" } satisfies GestureWorkerRequest);
    this.holisticWorker?.postMessage({ type: "dispose" } satisfies GestureWorkerRequest);
    this.handWorker = undefined;
    this.holisticWorker = undefined;
    this.fallbackRecognizer?.close();
    this.fallbackRecognizer = undefined;
    this.handInferenceInFlight = false;
    this.holisticInferenceInFlight = false;
  }

  private async initializeBackend(): Promise<void> {
    if (typeof Worker === "function" && typeof createImageBitmap === "function") {
      this.handWorker?.terminate();
      this.holisticWorker?.terminate();
      this.handWorkerReady = false;
      this.holisticWorkerReady = false;
      // Tasks Vision consumes one WASM module factory per worker context.
      await Promise.all([this.initializeHandWorker(), this.initializeHolisticWorker()]);
      return;
    }

    this.callbacks.onStatus();
    const vision = await FilesetResolver.forVisionTasks(WASM_ROOT, true);
    this.fallbackRecognizer = await GestureRecognizer.createFromOptions(
      vision,
      createRecognizerOptions("CPU"),
    );
    this.callbacks.onComputeMode("CPU", "hand");
  }

  private initializeHandWorker(): Promise<void> {
    const worker = new Worker(new URL("../workers/gesture-recognition.worker.ts", import.meta.url), {
      type: "module",
    });
    this.handWorker = worker;

    return new Promise<void>((resolve, reject) => {
      this.resolveHandReady = resolve;
      this.rejectHandReady = reject;
      worker.addEventListener("message", this.handleHandWorkerMessage);
      worker.addEventListener("error", this.handleHandWorkerError);
      worker.postMessage({ type: "init" } satisfies GestureWorkerRequest);
    });
  }

  private initializeHolisticWorker(): Promise<void> {
    const worker = new Worker(new URL("../workers/holistic-recognition.worker.ts", import.meta.url), {
      type: "module",
    });
    this.holisticWorker = worker;

    return new Promise<void>((resolve, reject) => {
      this.resolveHolisticReady = resolve;
      this.rejectHolisticReady = reject;
      worker.addEventListener("message", this.handleHolisticWorkerMessage);
      worker.addEventListener("error", this.handleHolisticWorkerError);
      worker.postMessage({ type: "init" } satisfies GestureWorkerRequest);
    });
  }

  private readonly handleHandWorkerMessage = (event: MessageEvent<GestureWorkerResponse>): void => {
    const { data } = event;
    if (data.type === "status") {
      this.callbacks.onStatus();
    } else if (data.type === "ready") {
      this.handWorkerReady = true;
      this.callbacks.onComputeMode(data.mode, "hand");
      this.resolveHandReady?.();
      this.resolveHandReady = undefined;
      this.rejectHandReady = undefined;
    } else if (data.type === "result") {
      if (data.session !== this.session) return;
      this.handInferenceInFlight = false;
      this.callbacks.onResult(data.hands, undefined, data.inferenceMs, data.session);
    } else if (data.type === "error") {
      this.handleWorkerResponseError(data.message, data.session, "hand");
    }
  };

  private readonly handleHolisticWorkerMessage = (
    event: MessageEvent<HolisticWorkerResponse>,
  ): void => {
    const { data } = event;
    if (data.type === "status") {
      this.callbacks.onStatus();
    } else if (data.type === "ready") {
      this.holisticWorkerReady = true;
      this.callbacks.onComputeMode(data.mode, "holistic");
      this.resolveHolisticReady?.();
      this.resolveHolisticReady = undefined;
      this.rejectHolisticReady = undefined;
    } else if (data.type === "result") {
      if (data.session !== this.session) return;
      this.holisticInferenceInFlight = false;
      this.callbacks.onResult(undefined, data.holistic, data.inferenceMs, data.session);
    } else if (data.type === "error") {
      this.handleWorkerResponseError(data.message, data.session, "holistic");
    }
  };

  private readonly handleHandWorkerError = (event: ErrorEvent): void => {
    this.handleWorkerError(event, "hand");
  };

  private readonly handleHolisticWorkerError = (event: ErrorEvent): void => {
    this.handleWorkerError(event, "holistic");
  };

  private handleWorkerError(event: ErrorEvent, task: VisionTaskKind): void {
    const message = event.message || `De ${task}-worker kon niet starten.`;
    const rejectReady = task === "hand" ? this.rejectHandReady : this.rejectHolisticReady;
    if (rejectReady) {
      rejectReady(new Error(message));
      if (task === "hand") {
        this.resolveHandReady = undefined;
        this.rejectHandReady = undefined;
      } else {
        this.resolveHolisticReady = undefined;
        this.rejectHolisticReady = undefined;
      }
      return;
    }

    this.setInferenceInFlight(task, false);
    this.clearWorker(task);
    this.callbacks.onError(message);
  }

  private handleWorkerResponseError(
    message: string,
    session: number | undefined,
    task: VisionTaskKind,
  ): void {
    if (session !== undefined && session !== this.session) return;

    const rejectReady = task === "hand" ? this.rejectHandReady : this.rejectHolisticReady;
    if (rejectReady) {
      rejectReady(new Error(message));
      if (task === "hand") {
        this.resolveHandReady = undefined;
        this.rejectHandReady = undefined;
      } else {
        this.resolveHolisticReady = undefined;
        this.rejectHolisticReady = undefined;
      }
      return;
    }

    this.setInferenceInFlight(task, false);
    this.clearWorker(task);
    this.callbacks.onError(message, session);
  }

  private clearWorker(task: VisionTaskKind): void {
    if (task === "hand") {
      this.handWorker?.terminate();
      this.handWorker = undefined;
      this.handWorkerReady = false;
    } else {
      this.holisticWorker?.terminate();
      this.holisticWorker = undefined;
      this.holisticWorkerReady = false;
    }
    this.initializationPromise = undefined;
  }

  private async requestWorkerFrame(
    worker: Worker,
    task: VisionTaskKind,
    video: HTMLVideoElement,
    timestamp: number,
    session: number,
  ): Promise<void> {
    try {
      const frame = await createImageBitmap(video);
      const activeWorker = task === "hand" ? this.handWorker : this.holisticWorker;
      if (this.disposed || session !== this.session || worker !== activeWorker) {
        frame.close();
        return;
      }
      worker.postMessage(
        { type: "frame", frame, timestamp, session } satisfies GestureWorkerRequest,
        [frame],
      );
    } catch (error: unknown) {
      if (session !== this.session) return;
      this.setInferenceInFlight(task, false);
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
      this.handInferenceInFlight = false;
      this.callbacks.onError("The fallback gesture recognizer was not initialized.", session);
      return;
    }

    let hands: HandResult[];
    let duration: number;
    try {
      const startedAt = performance.now();
      hands = toHandResults(recognizer.recognizeForVideo(video, timestamp));
      duration = performance.now() - startedAt;
    } catch (error: unknown) {
      this.callbacks.onError(
        error instanceof Error ? error.message : "Er ging iets mis tijdens herkenning.",
        session,
      );
      return;
    } finally {
      if (session === this.session) this.handInferenceInFlight = false;
    }
    this.callbacks.onResult(hands, undefined, duration, session);
  }

  private setInferenceInFlight(task: VisionTaskKind, value: boolean): void {
    if (task === "hand") this.handInferenceInFlight = value;
    else this.holisticInferenceInFlight = value;
  }
}
