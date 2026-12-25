export class CameraController {
  private stream: MediaStream | undefined;

  constructor(private readonly video: HTMLVideoElement) {}

  async start(isCurrentSession: () => boolean): Promise<boolean> {
    if (!window.isSecureContext) {
      throw new Error("Camera werkt alleen via HTTPS of localhost.");
    }

    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error("Deze browser biedt geen toegang tot een camera. Probeer een recente versie van Chrome, Edge of Safari.");
    }

    const stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: {
        facingMode: "user",
        width: { ideal: 640 },
        height: { ideal: 480 },
        frameRate: { ideal: 30, max: 30 },
      },
    });

    if (!isCurrentSession()) {
      stream.getTracks().forEach((track) => track.stop());
      return false;
    }

    this.stream = stream;
    this.video.srcObject = stream;
    await this.video.play();

    if (!isCurrentSession()) {
      this.stop();
      return false;
    }
    return true;
  }

  stop(): void {
    this.stream?.getTracks().forEach((track) => track.stop());
    this.stream = undefined;
    this.video.srcObject = null;
  }
}

export function describeCameraError(error: unknown): string {
  if (error instanceof DOMException) {
    if (error.name === "NotAllowedError" || error.name === "PermissionDeniedError") {
      return "Geen cameratoegang. Geef toestemming in je browserinstellingen en probeer opnieuw.";
    }
    if (error.name === "NotFoundError" || error.name === "DevicesNotFoundError") {
      return "Er is geen camera gevonden op dit apparaat.";
    }
    if (error.name === "NotReadableError" || error.name === "TrackStartError") {
      return "De camera is al in gebruik door een andere app.";
    }
  }
  return error instanceof Error ? error.message : "De camera kon niet worden gestart.";
}
