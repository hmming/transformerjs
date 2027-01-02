import { GESTURE_NAMES, HANDEDNESSES } from "../model/gesture-config";
import type { FacialExpressionCue } from "../model/facial-expression";
import type { GestureName, Handedness, StatusState } from "../model/gesture-types";

function requireElement<T extends Element>(selector: string): T {
  const element = document.querySelector<T>(selector);
  if (!element) {
    throw new Error(`Required page element was not found: ${selector}`);
  }
  return element;
}

export class GestureView {
  readonly video = requireElement<HTMLVideoElement>("#camera");
  readonly canvas = requireElement<HTMLCanvasElement>("#landmarks");
  readonly gameCanvas = requireElement<HTMLCanvasElement>("#game-scene");
  readonly cameraStage = requireElement<HTMLElement>("#camera-stage");
  readonly cameraButton = requireElement<HTMLButtonElement>("#camera-button");
  readonly gameResetButton = requireElement<HTMLButtonElement>("#game-reset-button");

  private readonly placeholder = requireElement<HTMLElement>("#camera-placeholder");
  private readonly cameraButtonLabel = requireElement<HTMLElement>("#camera-button-label");
  private readonly statusPill = requireElement<HTMLElement>("#status-pill");
  private readonly statusText = requireElement<HTMLElement>("#status-text");
  private readonly errorMessage = requireElement<HTMLElement>("#error-message");
  private readonly handElements: Record<Handedness, {
    gesture: HTMLElement;
    confidence: HTMLElement;
  }> = {
    Left: {
      gesture: requireElement<HTMLElement>("#left-active-gesture"),
      confidence: requireElement<HTMLElement>("#left-gesture-confidence"),
    },
    Right: {
      gesture: requireElement<HTMLElement>("#right-active-gesture"),
      confidence: requireElement<HTMLElement>("#right-gesture-confidence"),
    },
  };
  private readonly inferenceTime = requireElement<HTMLElement>("#inference-time");
  private readonly holisticInferenceTime = requireElement<HTMLElement>("#holistic-inference-time");
  private readonly inferenceRate = requireElement<HTMLElement>("#inference-rate");
  private readonly computeMode = requireElement<HTMLElement>("#compute-mode");
  private readonly gameMessage = requireElement<HTMLElement>("#game-message");
  private readonly gamePowerMeter = requireElement<HTMLMeterElement>("#game-power-meter");
  private readonly gamePowerValue = requireElement<HTMLOutputElement>("#game-power-value");
  private readonly facialExpression = requireElement<HTMLElement>("#facial-expression");

  setGameMessage(message: string): void {
    this.gameMessage.textContent = message;
  }

  setGamePower(power: number): void {
    const percentage = Math.round(power * 100);
    if (this.gamePowerMeter.value === percentage) return;
    this.gamePowerMeter.value = percentage;
    this.gamePowerMeter.textContent = `${percentage}%`;
    this.gamePowerValue.value = `${percentage}%`;
  }

  setGameOver(gameOver: boolean): void {
    this.gameResetButton.hidden = !gameOver;
  }

  setFacialExpression(cue: FacialExpressionCue): void {
    this.facialExpression.textContent = {
      "not-detected": "Gezicht niet gevonden",
      unclear: "Uitdrukking onduidelijk",
      neutral: "Geen duidelijke expressie",
      smiling: "Glimlach",
      surprised: "Verraste uitdrukking",
    }[cue];
    this.facialExpression.dataset.expression = cue;
  }

  setStarting(starting: boolean): void {
    this.cameraButton.disabled = starting;
  }

  setCameraActive(active: boolean): void {
    this.placeholder.hidden = active;
    this.cameraStage.classList.toggle("is-live", active);
    this.cameraButtonLabel.textContent = active ? "Stop camera" : "Start camera";
    this.cameraButton.classList.toggle("is-active", active);
  }

  setStatus(state: StatusState, message: string): void {
    this.statusPill.dataset.state = state;
    this.statusText.textContent = message;
  }

  showError(message: string): void {
    this.errorMessage.textContent = message;
    this.errorMessage.hidden = false;
  }

  clearError(): void {
    this.errorMessage.hidden = true;
    this.errorMessage.textContent = "";
  }

  setHandFeedback(handedness: Handedness, gesture: GestureName | null, confidence: number): void {
    const elements = this.handElements[handedness];
    elements.gesture.textContent = gesture ? GESTURE_NAMES[gesture] : "—";
    elements.confidence.textContent = gesture
      ? `${Math.round(confidence * 100)}% zekerheid`
      : "Maak een gebaar voor de camera";
  }

  resetHandFeedback(): void {
    for (const handedness of HANDEDNESSES) {
      this.setHandFeedback(handedness, null, 0);
    }
  }

  setInferenceTime(duration: number): void {
    this.inferenceTime.textContent = `${Math.round(duration)} ms`;
  }

  setHolisticInferenceTime(duration: number): void {
    this.holisticInferenceTime.textContent = `${Math.round(duration)} ms`;
  }

  setInferenceRate(rate: number): void {
    this.inferenceRate.textContent = `${rate} fps`;
  }

  resetMetrics(): void {
    this.inferenceTime.textContent = "— ms";
    this.holisticInferenceTime.textContent = "— ms";
    this.inferenceRate.textContent = "— fps";
    this.computeMode.textContent = "—";
  }

  resetFacialExpression(): void {
    this.setFacialExpression("not-detected");
  }

  setComputeMode(mode: string): void {
    this.computeMode.textContent = mode;
  }
}
