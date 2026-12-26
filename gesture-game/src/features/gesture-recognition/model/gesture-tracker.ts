import {
  FIST_MIN_CONFIDENCE,
  FIST_STABLE_FRAMES,
  GAME_ACTIONS,
  GESTURE_LOSS_GRACE_MS,
  HANDEDNESSES,
  MIN_CONFIDENCE,
  OPEN_PALM_MIN_CONFIDENCE,
  OPEN_PALM_STABLE_FRAMES,
  STABLE_FRAMES,
} from "./gesture-config";
import type {
  GestureChangeDetail,
  GestureName,
  Handedness,
  HandResult,
} from "./gesture-types";

interface TrackingState {
  currentGesture: GestureName | null;
  pendingGesture: GestureName | null;
  pendingFrames: number;
  lastGestureAt: number;
  lastSeenAt: number;
}

type FeedbackHandler = (
  handedness: Handedness,
  gesture: GestureName | null,
  confidence: number,
) => void;
type GestureChangeHandler = (detail: GestureChangeDetail) => void;

function createTrackingState(): TrackingState {
  return {
    currentGesture: null,
    pendingGesture: null,
    pendingFrames: 0,
    lastGestureAt: 0,
    lastSeenAt: 0,
  };
}

function isGestureName(value: string): value is GestureName {
  return Object.hasOwn(GAME_ACTIONS, value);
}

function toHandedness(value: string): Handedness | null {
  return value === "Left" || value === "Right" ? value : null;
}

export class GestureTracker {
  private readonly tracking: Record<Handedness, TrackingState> = {
    Left: createTrackingState(),
    Right: createTrackingState(),
  };

  constructor(
    private readonly onFeedback: FeedbackHandler,
    private readonly onGestureChange: GestureChangeHandler,
  ) {}

  update(hands: HandResult[], now: number): void {
    const detected = new Set<Handedness>();

    for (const hand of hands) {
      const handedness = toHandedness(hand.handedness);
      if (!handedness) continue;
      detected.add(handedness);
      this.updateHand(hand, handedness, now);
    }

    for (const handedness of HANDEDNESSES) {
      if (detected.has(handedness)) continue;
      const tracking = this.tracking[handedness];
      tracking.pendingGesture = null;
      tracking.pendingFrames = 0;
      if (
        tracking.currentGesture
        && now - tracking.lastSeenAt > GESTURE_LOSS_GRACE_MS
      ) {
        this.clearHand(handedness);
      }
    }
  }

  reset(): void {
    for (const handedness of HANDEDNESSES) {
      this.tracking[handedness] = createTrackingState();
    }
  }

  clear(): void {
    for (const handedness of HANDEDNESSES) {
      this.clearHand(handedness);
    }
  }

  private updateHand(hand: HandResult, handedness: Handedness, now: number): void {
    const tracking = this.tracking[handedness];
    tracking.lastSeenAt = now;
    const minConfidence = hand.gesture === "Closed_Fist"
      ? FIST_MIN_CONFIDENCE
      : hand.gesture === "Open_Palm"
        ? OPEN_PALM_MIN_CONFIDENCE
        : MIN_CONFIDENCE;
    if (!isGestureName(hand.gesture) || hand.confidence < minConfidence) {
      tracking.pendingGesture = null;
      tracking.pendingFrames = 0;
      if (tracking.currentGesture && now - tracking.lastGestureAt > GESTURE_LOSS_GRACE_MS) {
        this.setActiveGesture(handedness, null);
      }
      return;
    }

    tracking.lastGestureAt = now;
    if (tracking.pendingGesture === hand.gesture) {
      tracking.pendingFrames += 1;
    } else {
      tracking.pendingGesture = hand.gesture;
      tracking.pendingFrames = 1;
    }

    const stableFrames = hand.gesture === "Closed_Fist"
      ? FIST_STABLE_FRAMES
      : hand.gesture === "Open_Palm"
        ? OPEN_PALM_STABLE_FRAMES
        : STABLE_FRAMES;
    if (tracking.pendingFrames >= stableFrames && tracking.currentGesture !== hand.gesture) {
      this.setActiveGesture(handedness, hand.gesture, hand.confidence);
    } else if (tracking.currentGesture === hand.gesture) {
      this.onFeedback(handedness, hand.gesture, hand.confidence);
    }
  }

  private clearHand(handedness: Handedness): void {
    const tracking = this.tracking[handedness];
    tracking.pendingGesture = null;
    tracking.pendingFrames = 0;
    if (tracking.currentGesture) this.setActiveGesture(handedness, null);
  }

  private setActiveGesture(
    handedness: Handedness,
    gesture: GestureName | null,
    confidence = 0,
  ): void {
    const tracking = this.tracking[handedness];
    const previousGesture = tracking.currentGesture;
    tracking.currentGesture = gesture;
    this.onFeedback(handedness, gesture, confidence);

    if (gesture) {
      this.onGestureChange({
        hand: handedness,
        gesture,
        action: GAME_ACTIONS[gesture],
        confidence,
      });
    } else if (previousGesture) {
      this.onGestureChange({
        hand: handedness,
        gesture: null,
        action: null,
      });
    }
  }
}
