import { HAND_CONNECTIONS, MAX_CANVAS_PIXEL_RATIO } from "../model/gesture-config";
import type { HandResult } from "../model/gesture-types";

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

  draw(hands: HandResult[]): void {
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
}
