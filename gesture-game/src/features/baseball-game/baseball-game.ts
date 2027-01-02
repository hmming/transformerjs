import * as THREE from "three";
import type {
  GestureChangeDetail,
  GestureName,
  HandResult,
  Handedness,
} from "../gesture-recognition";
import { PitchingPhysics, type PitchOutcome } from "./services/pitching-physics";
import { PitchingScene } from "./services/pitching-scene";

const PALM_LANDMARKS = [0, 5, 9, 13, 17] as const;
const POWER_LANDMARKS = [5, 17] as const;
const POSITION_SMOOTHING = 0.55;
const POWER_RESPONSE_SECONDS = 0.12;
const MIN_PALM_WIDTH = 0.08;
const MAX_PALM_WIDTH = 0.2;
const HITS_TO_KNOCKOUT = 5;
const READY_MESSAGE = "Pak de bal met een vuist. Beweeg je hand in X/Y om te mikken; verder van de camera = meer kracht. Open om te gooien.";
const AIM_MESSAGE = "De bal blijft op zijn plek. Mik met kleine X/Y-bewegingen; verder van de camera = meer kracht.";

type GameMessageHandler = (message: string) => void;
type GamePowerHandler = (power: number) => void;
type GameOverHandler = (gameOver: boolean) => void;

export class BaseballGame {
  private readonly physics = new PitchingPhysics();
  private scene: PitchingScene | undefined;
  private initializationPromise: Promise<void> | undefined;
  private isDisposed = false;
  private activeHand: Handedness | undefined;
  private activeGesture: GestureName | null = null;
  private readonly latestPositions = new Map<Handedness, THREE.Vector3>();
  private smoothedPosition: THREE.Vector3 | undefined;
  private aimHandOrigin: THREE.Vector3 | undefined;
  private initialAimPoint: THREE.Vector3 | undefined;
  private smoothedAimPoint: THREE.Vector3 | undefined;
  private smoothedPower = 0.5;
  private lastPowerSampleAt = 0;
  private lastFrameAt = 0;
  private hitCount = 0;
  private targetNeedsRespawn = false;
  private gameOver = false;
  private message = "";

  constructor(
    private readonly video: HTMLVideoElement,
    private readonly canvas: HTMLCanvasElement,
    private readonly stage: HTMLElement,
    private readonly onMessage: GameMessageHandler,
    private readonly onPowerChange: GamePowerHandler,
    private readonly onGameOver: GameOverHandler,
  ) {}

  async initialize(): Promise<void> {
    if (this.isDisposed) throw new Error("The baseball game has been disposed.");
    if (this.scene) return;
    if (this.initializationPromise) return this.initializationPromise;

    const scene = new PitchingScene(this.canvas, this.stage);
    this.initializationPromise = this.initializeScene(scene);
    try {
      await this.initializationPromise;
    } finally {
      this.initializationPromise = undefined;
    }
  }

  handleHands(hands: HandResult[], now: number): void {
    const stage = this.scene;
    if (this.gameOver || !stage || !this.video.videoWidth || !this.video.videoHeight) return;

    for (const hand of hands) {
      const handedness = this.toHandedness(hand.handedness);
      const palm = this.getPalm(hand);
      if (handedness && palm) {
        this.latestPositions.set(
          handedness,
          stage.handPosition(palm, this.video.videoWidth, this.video.videoHeight),
        );
      }
    }

    if (!this.activeHand) return;
    const hand = hands.find((result) => result.handedness === this.activeHand);
    const position = hand ? this.latestPositions.get(this.activeHand) : undefined;
    if (!hand || !position) return;

    if (this.physics.isHeld) {
      this.updatePower(hand, now);
      const heldPosition = this.smoothedPosition ?? position;
      const emojiPosition = stage.getTargetPosition();
      const aimPoint = stage.aimFromHand(
        position,
        this.aimHandOrigin ?? heldPosition,
        emojiPosition,
        this.initialAimPoint ?? emojiPosition,
      );
      this.smoothedAimPoint ??= aimPoint.clone();
      this.smoothedAimPoint.lerp(aimPoint, POSITION_SMOOTHING);
      this.physics.setAim(this.smoothedAimPoint, this.smoothedPower);
      stage.setAimPreview(this.physics.getTrajectory(heldPosition));
      this.setMessage(AIM_MESSAGE);
    } else if (this.activeGesture === "Closed_Fist" && this.physics.isReady) {
      if (this.physics.tryGrab(position)) {
        this.startHolding(position, stage);
        this.updatePower(hand, now, true);
        this.physics.setAim(this.smoothedAimPoint ?? stage.getTargetPosition(), this.smoothedPower);
        this.setMessage(AIM_MESSAGE);
      } else {
        this.setMessage("Beweeg je vuist naar de bal om hem op te pakken.");
      }
    }
  }

  handleGestureChange(detail: GestureChangeDetail): void {
    if (this.gameOver) return;

    if (detail.gesture === "Closed_Fist") {
      if (this.activeHand && this.activeHand !== detail.hand) return;
      this.activeHand = detail.hand;
      this.activeGesture = detail.gesture;
      const position = this.latestPositions.get(detail.hand);
      if (position && this.physics.isReady && this.physics.tryGrab(position)) {
        const scene = this.scene;
        if (scene) this.startHolding(position, scene);
        this.setMessage(AIM_MESSAGE);
      } else if (this.physics.isReady) {
        this.setMessage("Beweeg je vuist naar de bal om hem op te pakken.");
      }
      return;
    }

    if (detail.hand !== this.activeHand) return;
    if (detail.gesture === "Open_Palm" && this.physics.isHeld) {
      const position = this.smoothedPosition ?? this.latestPositions.get(detail.hand);
      if (position) {
        this.physics.release(position);
      }
      this.scene?.clearAimPreview();
      this.activeHand = undefined;
      this.activeGesture = null;
      this.clearHandMotion();
      this.setMessage("Worp onderweg…");
      return;
    }

    if (this.physics.isHeld) {
      this.activeGesture = detail.gesture;
      this.setMessage(
        detail.gesture === null
          ? "Hand even niet herkend; de bal blijft vast. Open je hand om te gooien."
          : "De bal blijft vast. Open je hand om te gooien.",
      );
      return;
    }

    if (detail.gesture === null || detail.gesture !== "Open_Palm") {
      this.cancelHeldBall();
      this.activeHand = undefined;
      this.activeGesture = null;
      this.clearHandMotion();
      this.setMessage(READY_MESSAGE);
      return;
    }

    this.activeGesture = detail.gesture;
  }

  frame(now: number): void {
    const scene = this.scene;
    if (!scene) return;
    const deltaSeconds = this.lastFrameAt ? (now - this.lastFrameAt) / 1000 : 0;
    this.lastFrameAt = now;
    const outcome = this.physics.update(deltaSeconds);
    if (outcome) this.handleOutcome(outcome);
    scene.setBallPosition(this.physics.position);
    scene.render();
  }

  reset(): void {
    this.physics.reset();
    this.physics.resetAim();
    this.hitCount = 0;
    this.targetNeedsRespawn = false;
    this.gameOver = false;
    this.onGameOver(false);
    this.activeHand = undefined;
    this.activeGesture = null;
    this.latestPositions.clear();
    this.clearHandMotion();
    this.lastFrameAt = 0;
    const scene = this.scene;
    if (scene) {
      const target = scene.randomTargetPosition(scene.getTargetPosition());
      scene.clearTargetDamage();
      scene.setTargetPosition(target);
      this.physics.setTargetPosition(target);
      this.initialAimPoint = undefined;
      scene.clearAimPreview();
    }
    this.setMessage(READY_MESSAGE);
  }

  dispose(): void {
    this.isDisposed = true;
    this.scene?.dispose();
    this.scene = undefined;
    this.physics.dispose();
    this.latestPositions.clear();
    this.clearHandMotion();
  }

  private async initializeScene(scene: PitchingScene): Promise<void> {
    try {
      await this.physics.initialize();
      if (this.isDisposed) {
        scene.dispose();
        this.physics.dispose();
        return;
      }
      this.scene = scene;
      scene.setBallPosition(this.physics.position);
      this.physics.setTargetPosition(scene.getTargetPosition());
      this.setMessage(READY_MESSAGE);
    } catch (error: unknown) {
      scene.dispose();
      throw error;
    }
  }

  private handleOutcome(outcome: PitchOutcome): void {
    if (outcome === "hit") {
      this.hitCount = Math.min(this.hitCount + 1, HITS_TO_KNOCKOUT);
      this.targetNeedsRespawn = true;
      this.scene?.registerTargetHit(this.hitCount, this.physics.position);
      if (this.hitCount === HITS_TO_KNOCKOUT) {
        this.gameOver = true;
        this.onGameOver(true);
        this.setMessage("De emoji is bewusteloos! Druk op Reset game om opnieuw te spelen.");
      } else {
        this.setMessage(`Raak! ${this.hitCount}/${HITS_TO_KNOCKOUT}. De bal stuitert terug.`);
      }
    } else if (outcome === "miss") {
      this.setMessage("Mis! Pak de bal opnieuw.");
    } else if (outcome === "return") {
      this.setMessage("De bal stuitert terug. Pak hem opnieuw.");
    } else {
      if (this.targetNeedsRespawn) this.respawnTarget();
      if (!this.gameOver) {
        this.setMessage(
          this.hitCount
            ? `Pak de bal opnieuw met een vuist. ${this.hitCount}/${HITS_TO_KNOCKOUT} treffers.`
            : READY_MESSAGE,
        );
      }
    }
  }

  private respawnTarget(): void {
    const scene = this.scene;
    if (!scene) return;
    const target = scene.randomTargetPosition(scene.getTargetPosition());
    scene.setTargetPosition(target);
    this.physics.setTargetPosition(target);
    this.initialAimPoint = undefined;
    this.targetNeedsRespawn = false;
  }

  private startHolding(position: THREE.Vector3, scene: PitchingScene): void {
    const emojiPosition = scene.getTargetPosition();
    this.smoothedPosition = position.clone();
    this.aimHandOrigin = position.clone();
    this.initialAimPoint = scene.randomAimPointAroundTarget(emojiPosition);
    this.smoothedAimPoint = this.initialAimPoint.clone();
    this.physics.setAim(this.smoothedAimPoint, this.smoothedPower);
    scene.setAimPreview(this.physics.getTrajectory(this.smoothedPosition));
  }

  private cancelHeldBall(): void {
    if (this.physics.isHeld) this.physics.reset();
    this.scene?.clearAimPreview();
    this.smoothedPosition = undefined;
  }

  private clearHandMotion(): void {
    this.smoothedPosition = undefined;
    this.aimHandOrigin = undefined;
    this.smoothedAimPoint = undefined;
    this.smoothedPower = 0.5;
    this.lastPowerSampleAt = 0;
    this.onPowerChange(this.smoothedPower);
  }

  private getPalm(hand: HandResult): { x: number; y: number } | undefined {
    let x = 0;
    let y = 0;
    let count = 0;
    for (const index of PALM_LANDMARKS) {
      const landmark = hand.landmarks[index];
      if (!landmark) continue;
      x += landmark.x;
      y += landmark.y;
      count += 1;
    }
    return count ? { x: x / count, y: y / count } : undefined;
  }

  private getPalmWidth(hand: HandResult, videoWidth: number, videoHeight: number): number | undefined {
    const first = hand.landmarks[POWER_LANDMARKS[0]];
    const second = hand.landmarks[POWER_LANDMARKS[1]];
    if (!first || !second || !videoWidth || !videoHeight) return undefined;
    const dx = (first.x - second.x) * videoWidth;
    const dy = (first.y - second.y) * videoHeight;
    return Math.hypot(dx, dy) / videoWidth;
  }

  private updatePower(hand: HandResult, now: number, immediate = false): void {
    const palmWidth = this.getPalmWidth(hand, this.video.videoWidth, this.video.videoHeight);
    if (palmWidth === undefined) return;

    const normalizedDistance = THREE.MathUtils.clamp(
      (MAX_PALM_WIDTH - palmWidth) / (MAX_PALM_WIDTH - MIN_PALM_WIDTH),
      0,
      1,
    );
    const targetPower = THREE.MathUtils.smoothstep(normalizedDistance, 0, 1);
    const elapsedSeconds = this.lastPowerSampleAt
      ? Math.max(0, (now - this.lastPowerSampleAt) / 1000)
      : 0;
    const smoothing = immediate || !this.lastPowerSampleAt
      ? 1
      : 1 - Math.exp(-elapsedSeconds / POWER_RESPONSE_SECONDS);
    this.smoothedPower += (targetPower - this.smoothedPower) * smoothing;
    this.lastPowerSampleAt = now;
    this.onPowerChange(this.smoothedPower);
  }

  private toHandedness(value: string): Handedness | undefined {
    return value === "Left" || value === "Right" ? value : undefined;
  }

  private setMessage(message: string): void {
    if (this.message === message) return;
    this.message = message;
    this.onMessage(message);
  }
}
