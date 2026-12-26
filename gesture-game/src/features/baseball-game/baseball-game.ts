import * as THREE from "three";
import type {
  GestureChangeDetail,
  GestureName,
  HandResult,
  Handedness,
  HolisticFrameResult,
  PoseLandmark,
} from "../gesture-recognition";
import { PitchingPhysics, type PitchOutcome } from "./services/pitching-physics";
import { ArmThrowTracker } from "./services/arm-throw-tracker";
import { PitchingScene } from "./services/pitching-scene";

const PALM_LANDMARKS = [0, 5, 9, 13, 17] as const;
const POSITION_SMOOTHING = 0.55;
const VELOCITY_SMOOTHING = 0.35;
const MAX_HAND_SPEED = 8;
const MIN_POSE_VISIBILITY = 0.45;
const ARM_TRACKING_GRACE_MS = 350;

const ARM_LANDMARKS = {
  Left: { shoulder: 11, elbow: 13, wrist: 15 },
  Right: { shoulder: 12, elbow: 14, wrist: 16 },
} as const;

type GameMessageHandler = (message: string) => void;

export class BaseballGame {
  private readonly physics = new PitchingPhysics();
  private scene: PitchingScene | undefined;
  private initializationPromise: Promise<void> | undefined;
  private isDisposed = false;
  private activeHand: Handedness | undefined;
  private activeGesture: GestureName | null = null;
  private readonly latestPositions = new Map<Handedness, THREE.Vector3>();
  private readonly armTracker = new ArmThrowTracker();
  private smoothedPosition: THREE.Vector3 | undefined;
  private previousPosition: THREE.Vector3 | undefined;
  private previousSampleAt = 0;
  private readonly handVelocity = new THREE.Vector3();
  private lastFrameAt = 0;
  private lastArmSampleAt = 0;
  private message = "";

  constructor(
    private readonly video: HTMLVideoElement,
    private readonly canvas: HTMLCanvasElement,
    private readonly stage: HTMLElement,
    private readonly onMessage: GameMessageHandler,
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
    if (!stage || !this.video.videoWidth || !this.video.videoHeight) return;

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

    if (this.previousPosition && this.previousSampleAt) {
      const elapsed = THREE.MathUtils.clamp((now - this.previousSampleAt) / 1000, 0.03, 0.25);
      const measuredVelocity = position.clone().sub(this.previousPosition).multiplyScalar(1 / elapsed);
      measuredVelocity.x = THREE.MathUtils.clamp(measuredVelocity.x, -MAX_HAND_SPEED, MAX_HAND_SPEED);
      measuredVelocity.y = THREE.MathUtils.clamp(measuredVelocity.y, -MAX_HAND_SPEED, MAX_HAND_SPEED);
      this.handVelocity.lerp(measuredVelocity, VELOCITY_SMOOTHING);
    } else {
      this.handVelocity.set(0, 0, 0);
    }

    this.previousPosition = position.clone();
    this.previousSampleAt = now;

    if (this.physics.isHeld) {
      this.smoothedPosition ??= position.clone();
      this.smoothedPosition.lerp(position, POSITION_SMOOTHING);
      this.physics.moveHeld(this.smoothedPosition);
      this.setMessage("Bal vast — open je hand om te gooien.");
    } else if (this.activeGesture === "Closed_Fist" && this.physics.isReady) {
      if (this.physics.tryGrab(position)) {
        this.smoothedPosition = position.clone();
        this.setMessage("Bal vast — open je hand om te gooien.");
      } else {
        this.setMessage("Beweeg je vuist naar de bal om hem op te pakken.");
      }
    }
  }

  handleHolistic(result: HolisticFrameResult, now: number): void {
    const scene = this.scene;
    const activeHand = this.activeHand;
    if (!scene || !activeHand || !this.video.videoWidth || !this.video.videoHeight) return;

    const indices = ARM_LANDMARKS[activeHand];
    const shoulder = result.poseLandmarks[indices.shoulder];
    const elbow = result.poseLandmarks[indices.elbow];
    const wrist = result.poseLandmarks[indices.wrist];
    if (
      !shoulder
      || !elbow
      || !wrist
      || !this.hasPoseVisibility(shoulder)
      || !this.hasPoseVisibility(elbow)
      || !this.hasPoseVisibility(wrist)
    ) {
      if (this.lastArmSampleAt && now - this.lastArmSampleAt > ARM_TRACKING_GRACE_MS) {
        this.armTracker.reset();
        this.lastArmSampleAt = 0;
      }
      return;
    }

    this.armTracker.update({
      shoulder: scene.handPosition(shoulder, this.video.videoWidth, this.video.videoHeight),
      elbow: scene.handPosition(elbow, this.video.videoWidth, this.video.videoHeight),
      wrist: scene.handPosition(wrist, this.video.videoWidth, this.video.videoHeight),
    }, now);
    this.lastArmSampleAt = now;
  }

  handleGestureChange(detail: GestureChangeDetail): void {
    if (detail.gesture === "Closed_Fist") {
      if (this.activeHand && this.activeHand !== detail.hand) return;
      this.activeHand = detail.hand;
      this.activeGesture = detail.gesture;
      const position = this.latestPositions.get(detail.hand);
      if (position && this.physics.isReady && this.physics.tryGrab(position)) {
        this.smoothedPosition = position.clone();
        this.setMessage("Bal vast — open je hand om te gooien.");
      } else if (this.physics.isReady) {
        this.setMessage("Beweeg je vuist naar de bal om hem op te pakken.");
      }
      return;
    }

    if (detail.hand !== this.activeHand) return;
    if (detail.gesture === "Open_Palm" && this.physics.isHeld) {
      const position = this.smoothedPosition ?? this.latestPositions.get(detail.hand);
      if (position) {
        const poseVelocity = this.armTracker.velocity;
        if (!this.lastArmSampleAt || performance.now() - this.lastArmSampleAt > ARM_TRACKING_GRACE_MS) {
          poseVelocity.set(0, 0, 0);
        }
        const throwVelocity = this.handVelocity.clone().multiplyScalar(0.55)
          .addScaledVector(poseVelocity, 0.45);
        this.physics.release(position, throwVelocity);
      }
      this.activeHand = undefined;
      this.activeGesture = null;
      this.clearHandMotion();
      this.setMessage("Worp onderweg…");
      return;
    }

    if (detail.gesture === null || detail.gesture !== "Open_Palm") {
      this.cancelHeldBall();
      this.activeHand = undefined;
      this.activeGesture = null;
      this.clearHandMotion();
      this.setMessage("Maak een vuist bij de bal om hem te pakken. Open je hand om te gooien.");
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
    this.activeHand = undefined;
    this.activeGesture = null;
    this.latestPositions.clear();
    this.clearHandMotion();
    this.lastFrameAt = 0;
    this.scene?.setTargetFeedback("idle");
    this.setMessage("Maak een vuist bij de bal om hem te pakken. Open je hand om te gooien.");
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
      this.setMessage("Maak een vuist bij de bal om hem te pakken. Open je hand om te gooien.");
    } catch (error: unknown) {
      scene.dispose();
      throw error;
    }
  }

  private handleOutcome(outcome: PitchOutcome): void {
    if (outcome === "hit") {
      this.scene?.setTargetFeedback("hit");
      this.setMessage("Raak! De bal komt zo terug.");
    } else if (outcome === "miss") {
      this.scene?.setTargetFeedback("miss");
      this.setMessage("Mis! Pak de bal opnieuw.");
    } else {
      this.scene?.setTargetFeedback("idle");
      this.setMessage("Maak een vuist bij de bal om hem te pakken. Open je hand om te gooien.");
    }
  }

  private cancelHeldBall(): void {
    if (this.physics.isHeld) this.physics.reset();
    this.smoothedPosition = undefined;
  }

  private clearHandMotion(): void {
    this.smoothedPosition = undefined;
    this.previousPosition = undefined;
    this.previousSampleAt = 0;
    this.handVelocity.set(0, 0, 0);
    this.armTracker.reset();
    this.lastArmSampleAt = 0;
  }

  private hasPoseVisibility(landmark: PoseLandmark): boolean {
    return (landmark.visibility ?? 1) >= MIN_POSE_VISIBILITY;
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

  private toHandedness(value: string): Handedness | undefined {
    return value === "Left" || value === "Right" ? value : undefined;
  }

  private setMessage(message: string): void {
    if (this.message === message) return;
    this.message = message;
    this.onMessage(message);
  }
}
