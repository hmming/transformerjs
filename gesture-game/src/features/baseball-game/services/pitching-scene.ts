import * as THREE from "three";
import type { NormalizedLandmark } from "@mediapipe/tasks-vision";

const CAMERA_Z = 5;
const HAND_DEPTH = 2;
const TARGET_POSITION = new THREE.Vector3(0, 0, -7);

export class PitchingScene {
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(50, 1, 0.1, 60);
  private readonly renderer: THREE.WebGLRenderer;
  private readonly ball = new THREE.Mesh(
    new THREE.SphereGeometry(0.16, 24, 18),
    new THREE.MeshStandardMaterial({
      color: 0xc75a35,
      roughness: 0.58,
      metalness: 0.02,
    }),
  );
  private readonly targetMaterial = new THREE.MeshStandardMaterial({
    color: 0xf3d68a,
    emissive: 0x321a08,
    roughness: 0.38,
    metalness: 0.12,
  });
  private readonly target = new THREE.Group();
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

    this.camera.position.z = CAMERA_Z;
    this.scene.add(new THREE.HemisphereLight(0xcaf9da, 0x23362b, 2.1));

    const keyLight = new THREE.DirectionalLight(0xffffff, 2.4);
    keyLight.position.set(-2, 4, 5);
    this.scene.add(keyLight);

    this.addPitchingLane();
    this.addTarget();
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

  setTargetFeedback(result: "idle" | "hit" | "miss"): void {
    this.targetMaterial.color.setHex(result === "hit" ? 0x8dffb4 : 0xf3d68a);
    this.targetMaterial.emissive.setHex(result === "hit" ? 0x174d2a : result === "miss" ? 0x40150f : 0x321a08);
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
      }
    });
    geometries.forEach((geometry) => geometry.dispose());
    materials.forEach((material) => material.dispose());
    this.renderer.dispose();
  }

  private readonly resize = (): void => {
    const { width, height } = this.stage.getBoundingClientRect();
    if (!width || !height) return;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
  };

  private addTarget(): void {
    const backboard = new THREE.Mesh(
      new THREE.CircleGeometry(0.76, 48),
      new THREE.MeshBasicMaterial({
        color: 0x172b21,
        transparent: true,
        opacity: 0.68,
      }),
    );
    const outerRing = new THREE.Mesh(new THREE.TorusGeometry(0.68, 0.055, 10, 56), this.targetMaterial);
    const innerRing = new THREE.Mesh(
      new THREE.TorusGeometry(0.43, 0.025, 8, 48),
      new THREE.MeshBasicMaterial({ color: 0xe8f7b2 }),
    );
    const center = new THREE.Mesh(
      new THREE.CircleGeometry(0.075, 24),
      new THREE.MeshBasicMaterial({ color: 0xffe7a0 }),
    );

    for (const mesh of [backboard, outerRing, innerRing, center]) {
      mesh.position.z = TARGET_POSITION.z;
      this.target.add(mesh);
    }
    this.target.position.y = TARGET_POSITION.y;
    this.scene.add(this.target);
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
