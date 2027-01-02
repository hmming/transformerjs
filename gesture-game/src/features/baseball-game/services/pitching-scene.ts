import * as THREE from "three";
import type { NormalizedLandmark } from "@mediapipe/tasks-vision";

const CAMERA_Z = 5;
const HAND_DEPTH = 2;
const TARGET_POSITION = new THREE.Vector3(0, 0, -7);
const TARGET_SCALE = 1.4;
const TARGET_MARGIN = TARGET_SCALE * 0.6;
const AIM_AREA_DIAMETER = TARGET_SCALE * 3;
const AIM_AREA_RADIUS = AIM_AREA_DIAMETER / 2;
const MIN_INITIAL_AIM_OFFSET = TARGET_SCALE * 0.8;
const HAND_TO_TARGET_SCALE = (CAMERA_Z - TARGET_POSITION.z) / HAND_DEPTH;
const MIN_RESPAWN_DISTANCE = 1.7;
const RANDOM_POSITION_ATTEMPTS = 12;
const TRAJECTORY_CAPACITY = 37;

interface BruiseMark {
  x: number;
  y: number;
  rotation: number;
}

export class PitchingScene {
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(50, 1, 0.1, 60);
  private readonly renderer: THREE.WebGLRenderer;
  private readonly emojiCanvas = document.createElement("canvas");
  private readonly emojiTexture: THREE.CanvasTexture;
  private readonly target: THREE.Sprite;
  private readonly bruises: BruiseMark[] = [];
  private readonly aimArea = new THREE.Group();
  private readonly targetPosition = TARGET_POSITION.clone();
  private targetHitCount = 0;
  private readonly ball = new THREE.Mesh(
    new THREE.SphereGeometry(0.16, 24, 18),
    new THREE.MeshStandardMaterial({
      color: 0xc75a35,
      roughness: 0.58,
      metalness: 0.02,
    }),
  );
  private readonly trajectoryGeometry = new THREE.BufferGeometry();
  private readonly trajectory: THREE.Line;
  private readonly resizeObserver: ResizeObserver;

  constructor(
    canvas: HTMLCanvasElement,
    private readonly stage: HTMLElement,
  ) {
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      alpha: true,
      antialias: true,
    });
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.15;
    this.emojiCanvas.width = 256;
    this.emojiCanvas.height = 256;
    this.emojiTexture = new THREE.CanvasTexture(this.emojiCanvas);
    this.emojiTexture.colorSpace = THREE.SRGBColorSpace;
    this.target = new THREE.Sprite(new THREE.SpriteMaterial({
      map: this.emojiTexture,
      transparent: true,
      depthTest: true,
      depthWrite: false,
    }));
    this.target.renderOrder = 1;
    this.target.scale.set(TARGET_SCALE, TARGET_SCALE, 1);
    this.scene.add(this.target);
    this.addAimArea();
    this.aimArea.position.copy(this.targetPosition);
    this.scene.add(this.aimArea);
    this.redrawTarget();
    this.setTargetPosition(this.randomTargetPosition());

    this.trajectoryGeometry.setAttribute(
      "position",
      new THREE.BufferAttribute(new Float32Array(TRAJECTORY_CAPACITY * 3), 3),
    );
    this.trajectory = new THREE.Line(
      this.trajectoryGeometry,
      new THREE.LineDashedMaterial({
        color: 0xd8ff9a,
        transparent: true,
        opacity: 0.88,
        dashSize: 0.16,
        gapSize: 0.09,
      }),
    );
    this.trajectory.renderOrder = 0;
    this.trajectory.visible = false;
    this.scene.add(this.trajectory);

    this.camera.position.z = CAMERA_Z;
    this.scene.add(new THREE.HemisphereLight(0xcaf9da, 0x23362b, 2.1));

    const keyLight = new THREE.DirectionalLight(0xffffff, 2.4);
    keyLight.position.set(-2, 4, 5);
    this.scene.add(keyLight);

    this.addPitchingLane();
    this.scene.add(this.ball);
    this.ball.position.set(0, -0.65, CAMERA_Z - HAND_DEPTH);

    this.resizeObserver = new ResizeObserver(this.resize);
    this.resizeObserver.observe(stage);
    this.resize();
  }

  handPosition(
    hand: Pick<NormalizedLandmark, "x" | "y">,
    videoWidth: number,
    videoHeight: number,
  ): THREE.Vector3 {
    const stageRect = this.stage.getBoundingClientRect();
    if (!videoWidth || !videoHeight || !stageRect.width || !stageRect.height) {
      return new THREE.Vector3(0, 0, CAMERA_Z - HAND_DEPTH);
    }

    const scale = Math.max(stageRect.width / videoWidth, stageRect.height / videoHeight);
    const offsetX = (stageRect.width - videoWidth * scale) / 2;
    const offsetY = (stageRect.height - videoHeight * scale) / 2;
    const screenX = offsetX + hand.x * videoWidth * scale;
    const screenY = offsetY + hand.y * videoHeight * scale;
    const depth = HAND_DEPTH;
    const halfHeight = depth * Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2));

    return new THREE.Vector3(
      (screenX / stageRect.width - 0.5) * halfHeight * 2 * this.camera.aspect,
      (0.5 - screenY / stageRect.height) * halfHeight * 2,
      CAMERA_Z - depth,
    );
  }

  setBallPosition(position: THREE.Vector3): void {
    this.ball.position.copy(position);
  }

  aimFromHand(
    position: THREE.Vector3,
    handOrigin: THREE.Vector3,
    target: THREE.Vector3,
    initialAimPoint: THREE.Vector3,
  ): THREE.Vector3 {
    const offset = new THREE.Vector2(
      initialAimPoint.x + (position.x - handOrigin.x) * HAND_TO_TARGET_SCALE - target.x,
      initialAimPoint.y + (position.y - handOrigin.y) * HAND_TO_TARGET_SCALE - target.y,
    );
    if (offset.length() > AIM_AREA_RADIUS) offset.setLength(AIM_AREA_RADIUS);
    return new THREE.Vector3(target.x + offset.x, target.y + offset.y, TARGET_POSITION.z);
  }

  getTargetPosition(): THREE.Vector3 {
    return this.targetPosition.clone();
  }

  randomTargetPosition(previous?: THREE.Vector3): THREE.Vector3 {
    const bounds = this.targetBounds();
    let candidate = this.targetPosition.clone();
    let fallback = candidate;
    let farthestDistance = -1;
    for (let attempt = 0; attempt < RANDOM_POSITION_ATTEMPTS; attempt += 1) {
      candidate = new THREE.Vector3(
        THREE.MathUtils.lerp(-bounds.x, bounds.x, Math.random()),
        THREE.MathUtils.lerp(-bounds.y, bounds.y, Math.random()),
        TARGET_POSITION.z,
      );
      if (!previous) return candidate;
      const distance = candidate.distanceTo(previous);
      if (distance >= MIN_RESPAWN_DISTANCE) return candidate;
      if (distance > farthestDistance) {
        fallback = candidate;
        farthestDistance = distance;
      }
    }
    return fallback;
  }

  randomAimPointAroundTarget(target: THREE.Vector3): THREE.Vector3 {
    const radius = Math.sqrt(
      MIN_INITIAL_AIM_OFFSET ** 2
      + Math.random() * (AIM_AREA_RADIUS ** 2 - MIN_INITIAL_AIM_OFFSET ** 2),
    );
    const angle = Math.random() * Math.PI * 2;
    return new THREE.Vector3(
      target.x + Math.cos(angle) * radius,
      target.y + Math.sin(angle) * radius,
      TARGET_POSITION.z,
    );
  }

  setTargetPosition(position: THREE.Vector3): void {
    this.targetPosition.set(position.x, position.y, TARGET_POSITION.z);
    this.target.position.copy(this.targetPosition);
    this.aimArea.position.copy(this.targetPosition);
  }

  registerTargetHit(hitCount: number, impactPosition: THREE.Vector3): void {
    this.targetHitCount = THREE.MathUtils.clamp(Math.floor(hitCount), 0, 5);
    const impactX = impactPosition.x - this.targetPosition.x;
    const impactY = this.targetPosition.y - impactPosition.y;
    const impactAngle = Math.hypot(impactX, impactY) > 0.05
      ? Math.atan2(impactY, impactX)
      : 0;
    const angle = impactAngle + (this.targetHitCount - 1) * 0.78;
    const radius = this.targetHitCount % 2 === 0 ? 46 : 32;
    this.bruises.push({
      x: 128 + Math.cos(angle) * radius,
      y: 128 + Math.sin(angle) * radius * 0.72,
      rotation: angle * 0.3,
    });
    this.redrawTarget();
  }

  clearTargetDamage(): void {
    this.targetHitCount = 0;
    this.bruises.length = 0;
    this.redrawTarget();
  }

  private redrawTarget(): void {
    const context = this.emojiCanvas.getContext("2d");
    if (!context) throw new Error("The emoji target canvas is unavailable.");
    context.clearRect(0, 0, this.emojiCanvas.width, this.emojiCanvas.height);
    context.save();
    context.translate(this.emojiCanvas.width, 0);
    context.scale(-1, 1);
    context.font = '210px "Segoe UI Emoji", "Apple Color Emoji", "Noto Color Emoji", sans-serif';
    context.textAlign = "center";
    context.textBaseline = "middle";
    const faces = ["😀", "😟", "😣", "😖", "😵‍💫", "😵"];
    context.fillText(faces[this.targetHitCount] ?? "😀", 128, 128);
    context.restore();
    this.bruises.forEach((bruise) => this.drawBruise(context, bruise));
    this.emojiTexture.needsUpdate = true;
  }

  private drawBruise(context: CanvasRenderingContext2D, bruise: BruiseMark): void {
    context.save();
    context.translate(bruise.x, bruise.y);
    context.rotate(bruise.rotation);
    const gradient = context.createRadialGradient(0, 0, 2, 0, 0, 16);
    gradient.addColorStop(0, "rgba(46, 76, 180, 0.82)");
    gradient.addColorStop(0.62, "rgba(74, 91, 201, 0.66)");
    gradient.addColorStop(1, "rgba(91, 100, 190, 0)");
    context.fillStyle = gradient;
    context.beginPath();
    context.ellipse(0, 0, 16, 11, 0, 0, Math.PI * 2);
    context.fill();
    context.restore();
  }

  setAimPreview(points: THREE.Vector3[] | undefined): void {
    this.trajectory.visible = Boolean(points);
    if (!points) return;

    const positions = this.trajectoryGeometry.getAttribute("position");
    points.forEach((point, index) => positions.setXYZ(index, point.x, point.y, point.z));
    positions.needsUpdate = true;
    this.trajectoryGeometry.setDrawRange(0, points.length);
    this.trajectory.computeLineDistances();
  }

  clearAimPreview(): void {
    this.trajectory.visible = false;
  }

  render(): void {
    this.renderer.render(this.scene, this.camera);
  }

  dispose(): void {
    this.resizeObserver.disconnect();
    const geometries = new Set<THREE.BufferGeometry>();
    const materials = new Set<THREE.Material>();
    this.scene.traverse((object) => {
      if (object instanceof THREE.Mesh || object instanceof THREE.Line) {
        geometries.add(object.geometry);
        const objectMaterials = Array.isArray(object.material) ? object.material : [object.material];
        objectMaterials.forEach((material) => materials.add(material));
      } else if (object instanceof THREE.Sprite) {
        materials.add(object.material);
      }
    });
    geometries.forEach((geometry) => geometry.dispose());
    materials.forEach((material) => material.dispose());
    this.emojiTexture.dispose();
    this.renderer.dispose();
  }

  private readonly resize = (): void => {
    const { width, height } = this.stage.getBoundingClientRect();
    if (!width || !height) return;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    const bounds = this.targetBounds();
    this.targetPosition.x = THREE.MathUtils.clamp(this.targetPosition.x, -bounds.x, bounds.x);
    this.targetPosition.y = THREE.MathUtils.clamp(this.targetPosition.y, -bounds.y, bounds.y);
    this.target.position.copy(this.targetPosition);
    this.aimArea.position.copy(this.targetPosition);
  };

  private targetBounds(): { x: number; y: number } {
    const halfHeight =
      (CAMERA_Z - TARGET_POSITION.z) * Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2));
    const margin = TARGET_MARGIN + AIM_AREA_RADIUS;
    return {
      x: Math.max(0.2, halfHeight * this.camera.aspect - margin),
      y: Math.max(0.2, halfHeight - margin),
    };
  }

  private addAimArea(): void {
    const fill = new THREE.Mesh(
      new THREE.CircleGeometry(AIM_AREA_RADIUS, 64),
      new THREE.MeshBasicMaterial({
        color: 0x9af4b5,
        transparent: true,
        opacity: 0.045,
        depthWrite: false,
      }),
    );
    const border = new THREE.Mesh(
      new THREE.TorusGeometry(AIM_AREA_RADIUS, 0.018, 8, 96),
      new THREE.MeshBasicMaterial({
        color: 0x9af4b5,
        transparent: true,
        opacity: 0.34,
        depthWrite: false,
      }),
    );
    border.position.z = 0.01;
    this.aimArea.renderOrder = 0;
    this.aimArea.add(fill, border);
  }

  private addPitchingLane(): void {
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(7, 15),
      new THREE.MeshBasicMaterial({
        color: 0x77c990,
        transparent: true,
        opacity: 0.1,
        side: THREE.DoubleSide,
      }),
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.set(0, -2.1, -3.1);
    this.scene.add(floor);

    const laneMaterial = new THREE.LineBasicMaterial({
      color: 0x9af4b5,
      transparent: true,
      opacity: 0.34,
    });
    for (const x of [-1.4, 0, 1.4]) {
      const line = new THREE.Line(
        new THREE.BufferGeometry().setFromPoints([
          new THREE.Vector3(x, -2.08, 3),
          new THREE.Vector3(x, -2.08, -7.5),
        ]),
        laneMaterial,
      );
      this.scene.add(line);
    }
  }
}
