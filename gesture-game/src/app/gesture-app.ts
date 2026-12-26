import {
  CameraController,
  describeCameraError,
  GestureRecognitionClient,
  GestureTracker,
  GestureView,
  LandmarkRenderer,
  type GestureChangeDetail,
  type HandResult,
} from "../features/gesture-recognition";
import { BaseballGame } from "../features/baseball-game/baseball-game";

const INFERENCE_TARGET_RATE = 15;
const MAX_INFERENCE_INTERVAL = 140;

export class GestureApp {
  private readonly view = new GestureView();
  private readonly camera = new CameraController(this.view.video);
  private readonly renderer = new LandmarkRenderer(
    this.view.video,
    this.view.canvas,
    this.view.cameraStage,
  );
  private readonly game = new BaseballGame(
    this.view.video,
    this.view.gameCanvas,
    this.view.cameraStage,
    (message) => this.view.setGameMessage(message),
  );
  private readonly tracker = new GestureTracker(
    (handedness, gesture, confidence) => {
      this.view.setHandFeedback(handedness, gesture, confidence);
    },
    (detail) => {
      this.game.handleGestureChange(detail);
      window.dispatchEvent(new CustomEvent<GestureChangeDetail>("gesture:change", { detail }));
    },
  );
  private readonly recognition = new GestureRecognitionClient({
    onStatus: () => this.view.setStatus("loading", "AI-model laden"),
    onComputeMode: (mode) => this.view.setComputeMode(mode),
    onResult: (hands, duration, session) => this.handleResult(hands, duration, session),
    onError: (message) => this.handleRecognitionError(message),
  });
  private readonly listeners = new AbortController();
  private isRunning = false;
  private isStarting = false;
  private isDisposed = false;
  private animationFrame: number | undefined;
  private lastInferenceAt = 0;
  private inferenceInterval = 1000 / INFERENCE_TARGET_RATE;
  private inferenceCount = 0;
  private fpsWindowStarted = 0;
  private session = 0;

  start(): void {
    this.view.cameraButton.addEventListener("click", this.handleCameraButton, {
      signal: this.listeners.signal,
    });
    document.addEventListener("visibilitychange", this.handleVisibilityChange, {
      signal: this.listeners.signal,
    });
    window.addEventListener("beforeunload", this.dispose, {
      signal: this.listeners.signal,
    });
  }

  private readonly handleCameraButton = (): void => {
    if (this.isStarting || this.isDisposed) return;
    if (this.isRunning) {
      this.stopCamera();
    } else {
      void this.startCamera();
    }
  };

  private readonly handleVisibilityChange = (): void => {
    if (document.hidden) {
      if (this.animationFrame !== undefined) cancelAnimationFrame(this.animationFrame);
      this.animationFrame = undefined;
    } else if (this.isRunning && this.animationFrame === undefined) {
      this.lastInferenceAt = performance.now();
      this.animationFrame = requestAnimationFrame(this.processFrames);
    }
  };

  private readonly dispose = (): void => {
    this.isDisposed = true;
    this.listeners.abort();
    this.stopCamera();
    this.recognition.dispose();
    this.game.dispose();
  };

  private async startCamera(): Promise<void> {
    this.isStarting = true;
    this.view.clearError();
    this.view.setStarting(true);
    this.view.setStatus("loading", "Camera starten");
    const session = ++this.session;
    this.recognition.setSession(session);

    let started: boolean;
    try {
      started = await this.camera.start(() => (
        !this.isDisposed && session === this.session
      ));
    } catch (error: unknown) {
      if (session !== this.session) return;
      this.stopCamera();
      this.view.setStatus("error", "Kan niet starten");
      this.view.showError(describeCameraError(error));
      this.isStarting = false;
      this.view.setStarting(false);
      return;
    }

    if (!started) {
      this.isStarting = false;
      this.view.setStarting(false);
      return;
    }

    this.isRunning = true;
    this.view.setCameraActive(true);
    this.resetTrackingAndMetrics();
    this.view.setStatus("loading", "AI-model laden");

    try {
      await Promise.all([this.recognition.initialize(), this.game.initialize()]);
      if (!this.isRunning || session !== this.session) return;
      this.view.setStatus("ready", "Herkenning actief");
      this.animationFrame = requestAnimationFrame(this.processFrames);
    } catch (error: unknown) {
      if (session !== this.session) return;
      this.stopCamera();
      this.view.setStatus("error", "Kan niet starten");
      this.view.showError(
        error instanceof Error ? error.message : "De demo kon niet worden gestart.",
      );
    } finally {
      this.isStarting = false;
      this.view.setStarting(false);
    }
  }

  private stopCamera(): void {
    this.session += 1;
    this.recognition.setSession(this.session);
    this.isRunning = false;
    if (this.animationFrame !== undefined) cancelAnimationFrame(this.animationFrame);
    this.animationFrame = undefined;
    this.camera.stop();
    this.view.setCameraActive(false);
    this.renderer.clear();
    this.tracker.clear();
    this.game.reset();
    this.view.resetMetrics();
    this.view.setStatus("idle", "Camera uit");
  }

  private resetTrackingAndMetrics(): void {
    this.tracker.reset();
    this.inferenceCount = 0;
    this.fpsWindowStarted = 0;
    this.inferenceInterval = 1000 / INFERENCE_TARGET_RATE;
    this.view.resetMetrics();
    this.view.resetHandFeedback();
  }

  private readonly processFrames = (now: number): void => {
    if (!this.isRunning || document.hidden) {
      this.animationFrame = undefined;
      return;
    }

    this.game.frame(now);

    if (
      now - this.lastInferenceAt >= this.inferenceInterval
      && !this.recognition.isInferenceInFlight
      && this.view.video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA
    ) {
      this.lastInferenceAt = now;
      this.recognition.requestFrame(this.view.video, now, this.session);
    }

    this.animationFrame = requestAnimationFrame(this.processFrames);
  };

  private handleResult(hands: HandResult[], duration: number, session: number): void {
    if (!this.isRunning || session !== this.session) return;

    this.view.setInferenceTime(duration);
    this.inferenceCount += 1;
    const now = performance.now();
    if (!this.fpsWindowStarted) this.fpsWindowStarted = now;
    if (now - this.fpsWindowStarted >= 1000) {
      const rate = Math.round(this.inferenceCount * 1000 / (now - this.fpsWindowStarted));
      this.view.setInferenceRate(rate);
      this.inferenceCount = 0;
      this.fpsWindowStarted = now;
    }

    this.inferenceInterval = Math.min(
      MAX_INFERENCE_INTERVAL,
      Math.max(1000 / INFERENCE_TARGET_RATE, duration * 1.25),
    );
    this.renderer.draw(hands);
    this.tracker.update(hands, now);
    this.game.handleHands(hands, now);
  }

  private handleRecognitionError(message: string): void {
    this.stopCamera();
    this.view.setStatus("error", "Herkenningsfout");
    this.view.showError(message);
  }
}
