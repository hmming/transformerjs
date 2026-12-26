import * as THREE from "three";
import type { Collider, EventQueue, RigidBody, World } from "@dimforge/rapier3d-compat";

const STEP_SECONDS = 1 / 60;
const MAX_FRAME_SECONDS = 0.08;
const BALL_RADIUS = 0.16;
const TARGET_RADIUS = 0.72;
const TARGET_POSITION = new THREE.Vector3(0, 0, -7);
const START_POSITION = new THREE.Vector3(0, -0.65, 3);
const GRAVITY = 9.81;
const FORWARD_SPEED = 9.5;
const RESULT_SECONDS = 1.25;

type BallState = "ready" | "held" | "flying" | "result";
export type PitchOutcome = "hit" | "miss" | "reset";

export class PitchingPhysics {
  private rapier: typeof import("@dimforge/rapier3d-compat") | undefined;
  private world: World | undefined;
  private eventQueue: EventQueue | undefined;
  private ballBody: RigidBody | undefined;
  private ballCollider: Collider | undefined;
  private targetCollider: Collider | undefined;
  private state: BallState = "ready";
  private accumulator = 0;
  private resultElapsed = 0;
  private pendingOutcome: PitchOutcome | undefined;
  private isDisposed = false;

  async initialize(): Promise<void> {
    if (this.isDisposed) throw new Error("The Rapier pitching world has been disposed.");
    const rapier = await import("@dimforge/rapier3d-compat");
    await rapier.init();
    if (this.isDisposed) return;
    try {
      this.rapier = rapier;
      const world = new rapier.World({ x: 0, y: -GRAVITY, z: 0 });
      world.timestep = STEP_SECONDS;
      this.world = world;
      this.eventQueue = new rapier.EventQueue(true);

      this.ballBody = world.createRigidBody(
        rapier.RigidBodyDesc.kinematicPositionBased()
          .setTranslation(START_POSITION.x, START_POSITION.y, START_POSITION.z)
          .setCanSleep(false),
      );
      this.ballCollider = world.createCollider(
        rapier.ColliderDesc.ball(BALL_RADIUS)
          .setActiveEvents(rapier.ActiveEvents.COLLISION_EVENTS)
          .setRestitution(0.42),
        this.ballBody,
      );

      const targetBody = world.createRigidBody(
        rapier.RigidBodyDesc.fixed().setTranslation(
          TARGET_POSITION.x,
          TARGET_POSITION.y,
          TARGET_POSITION.z,
        ),
      );
      this.targetCollider = world.createCollider(
        rapier.ColliderDesc.ball(TARGET_RADIUS)
          .setSensor(true)
          .setActiveEvents(rapier.ActiveEvents.COLLISION_EVENTS),
        targetBody,
      );
    } catch (error: unknown) {
      this.clearResources();
      throw error;
    }
  }

  get position(): THREE.Vector3 {
    const translation = this.ballBody?.translation();
    return translation
      ? new THREE.Vector3(translation.x, translation.y, translation.z)
      : START_POSITION.clone();
  }

  get isReady(): boolean {
    return this.state === "ready";
  }

  get isHeld(): boolean {
    return this.state === "held";
  }

  get isFlying(): boolean {
    return this.state === "flying";
  }

  tryGrab(position: THREE.Vector3): boolean {
    const body = this.requireBallBody();
    if (this.state !== "ready" || this.position.distanceTo(position) > 0.38) return false;

    this.state = "held";
    body.setNextKinematicTranslation(position);
    return true;
  }

  moveHeld(position: THREE.Vector3): void {
    if (this.state !== "held") return;
    this.requireBallBody().setNextKinematicTranslation(position);
  }

  release(position: THREE.Vector3, throwVelocity: THREE.Vector3): void {
    if (this.state !== "held") return;
    const body = this.requireBallBody();
    const rapier = this.requireRapier();
    const flightSeconds = Math.max(0.2, (position.z - TARGET_POSITION.z) / FORWARD_SPEED);
    const targetVelocity = new THREE.Vector3(
      (TARGET_POSITION.x - position.x) / flightSeconds,
      (TARGET_POSITION.y - position.y + 0.5 * GRAVITY * flightSeconds ** 2) / flightSeconds,
      -FORWARD_SPEED,
    );
    targetVelocity.x += throwVelocity.x * 0.4;
    targetVelocity.y += throwVelocity.y * 0.4;
    targetVelocity.x = THREE.MathUtils.clamp(targetVelocity.x, -8, 8);
    targetVelocity.y = THREE.MathUtils.clamp(targetVelocity.y, -8, 8);

    body.setBodyType(rapier.RigidBodyType.Dynamic, true);
    body.setGravityScale(1, true);
    body.setTranslation(position, true);
    body.setLinvel(targetVelocity, true);
    body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    this.state = "flying";
  }

  update(deltaSeconds: number): PitchOutcome | null {
    const world = this.world;
    const eventQueue = this.eventQueue;
    if (!world || !eventQueue) return null;

    this.accumulator += Math.min(Math.max(deltaSeconds, 0), MAX_FRAME_SECONDS);
    while (this.accumulator >= STEP_SECONDS) {
      world.step(eventQueue);
      eventQueue.drainCollisionEvents((handle1, handle2, started) => {
        if (!started || !this.ballCollider || !this.targetCollider) return;
        const hit =
          (handle1 === this.ballCollider.handle && handle2 === this.targetCollider.handle)
          || (handle2 === this.ballCollider.handle && handle1 === this.targetCollider.handle);
        if (hit && this.state === "flying") this.finish("hit");
      });
      this.accumulator -= STEP_SECONDS;

      if (this.state === "flying" && this.position.z < TARGET_POSITION.z - TARGET_RADIUS) {
        this.finish("miss");
      }
    }

    if (this.state === "result") {
      this.resultElapsed += Math.min(Math.max(deltaSeconds, 0), MAX_FRAME_SECONDS);
      if (this.resultElapsed >= RESULT_SECONDS) {
        this.reset();
        return "reset";
      }
    }

    const outcome = this.pendingOutcome;
    this.pendingOutcome = undefined;
    return outcome ?? null;
  }

  reset(): void {
    const body = this.ballBody;
    if (!body) return;
    body.setBodyType(this.requireRapier().RigidBodyType.KinematicPositionBased, true);
    body.setGravityScale(1, true);
    body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    body.setTranslation(START_POSITION, true);
    this.state = "ready";
    this.accumulator = 0;
    this.resultElapsed = 0;
    this.pendingOutcome = undefined;
  }

  dispose(): void {
    this.isDisposed = true;
    this.clearResources();
  }

  private clearResources(): void {
    this.eventQueue?.free();
    this.eventQueue = undefined;
    this.world?.free();
    this.world = undefined;
    this.ballBody = undefined;
    this.ballCollider = undefined;
    this.targetCollider = undefined;
    this.state = "ready";
    this.rapier = undefined;
  }

  private finish(outcome: "hit" | "miss"): void {
    const body = this.requireBallBody();
    body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    body.setGravityScale(0, true);
    this.state = "result";
    this.resultElapsed = 0;
    this.pendingOutcome = outcome;
  }

  private requireBallBody(): RigidBody {
    if (!this.ballBody) throw new Error("The Rapier pitching world has not been initialized.");
    return this.ballBody;
  }

  private requireRapier(): typeof import("@dimforge/rapier3d-compat") {
    if (!this.rapier) throw new Error("The Rapier pitching world has not been initialized.");
    return this.rapier;
  }
}
