import { HAND_CONNECTIONS, MAX_CANVAS_PIXEL_RATIO } from "../model/gesture-config";
import type { HandResult, PoseLandmark } from "../model/gesture-types";

const ARM_CONNECTIONS = [[11, 13, 15], [12, 14, 16]] as const;
const MIN_POSE_VISIBILITY = 0.45;

export class LandmarkRenderer {
  private readonly context: CanvasRenderingContext2D;

  constructor(
    private readonly video: HTMLVideoElement,
    private readonly canvas: HTMLCanvasElement,
    private readonly stage: HTMLElement,
  ) {
    const context = canvas.getContext("2d");
    if (!context) {
      throw new Error("The browser could not create a 2D canvas context.");
    }
    this.context = context;
  }

  draw(hands: HandResult[], poseLandmarks: PoseLandmark[] = []): void {
    const rect = this.stage.getBoundingClientRect();
    const pixelRatio = Math.min(window.devicePixelRatio || 1, MAX_CANVAS_PIXEL_RATIO);
    const width = Math.round(rect.width * pixelRatio);
    const height = Math.round(rect.height * pixelRatio);

    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width;
      this.canvas.height = height;
    }

    this.context.clearRect(0, 0, width, height);
    if (!this.video.videoWidth || !this.video.videoHeight) return;

    const scale = Math.max(width / this.video.videoWidth, height / this.video.videoHeight);
    const offsetX = (width - this.video.videoWidth * scale) / 2;
    const offsetY = (height - this.video.videoHeight * scale) / 2;

    this.drawArms(poseLandmarks, scale, offsetX, offsetY, width, height);

    for (const hand of hands) {
      const points = hand.landmarks.map((point) => ({
        x: offsetX + point.x * this.video.videoWidth * scale,
        y: offsetY + point.y * this.video.videoHeight * scale,
      }));

      this.context.lineWidth = Math.max(2, pixelRatio * 2);
      this.context.strokeStyle = "rgba(151, 255, 195, .82)";
      this.context.fillStyle = "#b2ffd0";
      this.context.lineCap = "round";

      for (const [from, to] of HAND_CONNECTIONS) {
        const fromPoint = points[from];
        const toPoint = points[to];
        if (!fromPoint || !toPoint) continue;
        this.context.beginPath();
        this.context.moveTo(fromPoint.x, fromPoint.y);
        this.context.lineTo(toPoint.x, toPoint.y);
        this.context.stroke();
      }

      for (const point of points) {
        this.context.beginPath();
        this.context.arc(point.x, point.y, Math.max(2.2, pixelRatio * 2.2), 0, Math.PI * 2);
        this.context.fill();
      }
    }
  }

  clear(): void {
    this.context.clearRect(0, 0, this.canvas.width, this.canvas.height);
  }

  private drawArms(
    landmarks: PoseLandmark[],
    scale: number,
    offsetX: number,
    offsetY: number,
    width: number,
    height: number,
  ): void {
    const points = landmarks.map((point) => ({
      x: offsetX + point.x * this.video.videoWidth * scale,
      y: offsetY + point.y * this.video.videoHeight * scale,
      visibility: point.visibility ?? 1,
    }));

    this.context.lineWidth = Math.max(3, (window.devicePixelRatio || 1) * 3);
    this.context.strokeStyle = "rgba(255, 195, 106, .9)";
    this.context.fillStyle = "#ffd18b";
    this.context.lineCap = "round";
    this.context.lineJoin = "round";

    for (const [shoulderIndex, elbowIndex, wristIndex] of ARM_CONNECTIONS) {
      const shoulder = points[shoulderIndex];
      const elbow = points[elbowIndex];
      const wrist = points[wristIndex];
      if (
        !shoulder
        || !elbow
        || !wrist
        || shoulder.visibility < MIN_POSE_VISIBILITY
        || elbow.visibility < MIN_POSE_VISIBILITY
        || wrist.visibility < MIN_POSE_VISIBILITY
      ) {
        continue;
      }

      const inBounds = [shoulder, elbow, wrist].every(
        (point) => point.x >= 0 && point.x <= width && point.y >= 0 && point.y <= height,
      );
      if (!inBounds) continue;

      this.context.beginPath();
      this.context.moveTo(shoulder.x, shoulder.y);
      this.context.lineTo(elbow.x, elbow.y);
      this.context.lineTo(wrist.x, wrist.y);
      this.context.stroke();

      for (const point of [shoulder, elbow, wrist]) {
        this.context.beginPath();
        this.context.arc(point.x, point.y, Math.max(3, (window.devicePixelRatio || 1) * 3), 0, Math.PI * 2);
        this.context.fill();
      }
    }
  }
}
