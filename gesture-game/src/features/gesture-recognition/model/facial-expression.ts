import type { FaceBlendshape } from "./gesture-types";

const EXPRESSION_STABLE_FRAMES = 2;
const SMILE_THRESHOLD = 0.45;
const NEUTRAL_THRESHOLD = 0.26;

export type FacialExpressionCue =
  | "not-detected"
  | "unclear"
  | "neutral"
  | "smiling"
  | "surprised";

export class FacialExpressionTracker {
  private current: FacialExpressionCue = "not-detected";
  private candidate: FacialExpressionCue = "not-detected";
  private candidateFrames = 0;

  update(blendshapes: FaceBlendshape[]): FacialExpressionCue {
    const next = classifyFacialExpression(blendshapes);
    if (next === this.current) {
      this.candidate = next;
      this.candidateFrames = 0;
      return this.current;
    }

    if (next === this.candidate) {
      this.candidateFrames += 1;
    } else {
      this.candidate = next;
      this.candidateFrames = 1;
    }

    if (this.candidateFrames >= EXPRESSION_STABLE_FRAMES) {
      this.current = next;
      this.candidateFrames = 0;
    }
    return this.current;
  }

  reset(): void {
    this.current = "not-detected";
    this.candidate = "not-detected";
    this.candidateFrames = 0;
  }
}

export function classifyFacialExpression(blendshapes: FaceBlendshape[]): FacialExpressionCue {
  if (blendshapes.length === 0) return "not-detected";

  const scores = new Map(blendshapes.map(({ categoryName, score }) => [categoryName, score]));
  const smile = average(scores, ["mouthSmileLeft", "mouthSmileRight"]);
  const eyeWide = average(scores, ["eyeWideLeft", "eyeWideRight"]);
  const browRaised = score(scores, "browInnerUp");
  const jawOpen = score(scores, "jawOpen");
  const surprise = eyeWide * 0.45 + browRaised * 0.3 + jawOpen * 0.25;

  if (smile >= SMILE_THRESHOLD && smile >= surprise + 0.08) return "smiling";
  if (
    eyeWide >= 0.35
    && (browRaised >= 0.25 || jawOpen >= 0.3)
    && surprise >= 0.4
    && surprise > smile
  ) {
    return "surprised";
  }
  if (smile < NEUTRAL_THRESHOLD && surprise < NEUTRAL_THRESHOLD) return "neutral";
  return "unclear";
}

function average(scores: Map<string, number>, names: string[]): number {
  const values = names
    .map((name) => scores.get(name))
    .filter((value): value is number => value !== undefined);
  return values.length ? values.reduce((total, value) => total + value, 0) / values.length : 0;
}

function score(scores: Map<string, number>, name: string): number {
  return scores.get(name) ?? 0;
}
