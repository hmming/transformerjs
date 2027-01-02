import * as THREE from "three";
import type { Collider, EventQueue, RigidBody, World } from "@dimforge/rapier3d-compat";

const STEP_SECONDS = 1 / 60;
const MAX_FRAME_SECONDS = 0.08;
const BALL_RADIUS = 0.16;
const GRAB_RADIUS = 0.8;
const TARGET_RADIUS = 0.52;
const BOUNCE_DISTANCE = 0.6;
const BOUNCE_TIMEOUT_SECONDS = 1.2;
const TARGET_POSITION = new THREE.Vector3(0, 0, -7);
const START_POSITION = new THREE.Vector3(0, -0.65, 3);
const GRAVITY = 9.81;
const MIN_FORWARD_SPEED = 7;
const MAX_FORWARD_SPEED = 14;
const RESULT_SECONDS = 1.25;
const RETURN_RESULT_SECONDS = 0.4;
const TRAJECTORY_SEGMENTS = 36;

type BallState = "ready" | "held" | "flying" | "result";
export type PitchOutcome = "hit" | "miss" | "return" | "reset";

export interface PitchAim {
  landingPoint: THREE.Vector3;
  power: number;
}

export class PitchingPhysics {
  private rapier: typeof import("@dimforge/rapier3d-compat") | undefined;
  private world: World | undefined;
  private eventQueue: EventQueue | undefined;
  private ballBody: RigidBody | undefined;
  private targetBody: RigidBody | undefined;
  private ballCollider: Collider | undefined;
  private targetCollider: Collider | undefined;
  private targetPosition = TARGET_POSITION.clone();
  private aim: PitchAim = { landingPoint: TARGET_POSITION.clone(), power: 0.5 };
  private state: BallState = "ready";
  private accumulator = 0;
  private resultElapsed = 0;
  private resultDuration = RESULT_SECONDS;
  private pendingOutcome: PitchOutcome | undefined;
  private hitThisPitch = false;
  private hitElapsed = 0;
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
          .setRestitution(0.82),
        this.ballBody,
      );

      const targetBody = world.createRigidBody(
        rapier.RigidBodyDesc.fixed().setTranslation(
          this.targetPosition.x,
          this.targetPosition.y,
          this.targetPosition.z,
        ),
      );
      this.targetBody = targetBody;
      this.targetCollider = world.createCollider(
        rapier.ColliderDesc.ball(TARGET_RADIUS)
          .setActiveEvents(rapier.ActiveEvents.COLLISION_EVENTS)
          .setRestitution(0.92)
          .setFriction(0.12),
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

  setAim(target: THREE.Vector3, power: number): void {
    this.aim = {
      landingPoint: new THREE.Vector3(target.x, target.y, TARGET_POSITION.z),
      power: THREE.MathUtils.clamp(power, 0, 1),
    };
  }

  setTargetPosition(position: THREE.Vector3): void {
    this.targetPosition.set(position.x, position.y, TARGET_POSITION.z);
    this.targetBody?.setTranslation(this.targetPosition, true);
  }

  resetAim(): void {
    this.setAim(TARGET_POSITION, 0.5);
  }

  getTrajectory(start: THREE.Vector3): THREE.Vector3[] {
    const velocity = this.getLaunchVelocity(start);
    const flightSeconds = (start.z - this.aim.landingPoint.z) / -velocity.z;
    return Array.from({ length: TRAJECTORY_SEGMENTS + 1 }, (_, index) => {
      const time = flightSeconds * index / TRAJECTORY_SEGMENTS;
      return new THREE.Vector3(
        start.x + velocity.x * time,
        start.y + velocity.y * time - 0.5 * GRAVITY * time ** 2,
        start.z + velocity.z * time,
      );
    });
  }

  tryGrab(position: THREE.Vector3): boolean {
    const body = this.requireBallBody();
    if (this.state !== "ready" || this.position.distanceTo(position) > GRAB_RADIUS) return false;

    this.state = "held";
    body.setNextKinematicTranslation(position);
    return true;
  }

  release(position: THREE.Vector3): void {
    if (this.state !== "held") return;
    const body = this.requireBallBody();
    const rapier = this.requireRapier();

    body.setBodyType(rapier.RigidBodyType.Dynamic, true);
    body.setGravityScale(1, true);
    body.setTranslation(position, true);
    body.setLinvel(this.getLaunchVelocity(position), true);
    body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    this.hitThisPitch = false;
    this.hitElapsed = 0;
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
        if (hit && this.state === "flying" && !this.hitThisPitch) {
          this.hitThisPitch = true;
          this.pendingOutcome = "hit";
        }
      });
      this.accumulator -= STEP_SECONDS;

      if (this.state === "flying") {
        const position = this.position;
        if (this.hitThisPitch) {
          this.hitElapsed += STEP_SECONDS;
          const separation = position.clone().sub(this.targetPosition);
          const velocity = this.ballBody?.linvel();
          const isMovingAway = velocity
            ? separation.x * velocity.x + separation.y * velocity.y + separation.z * velocity.z > 0
            : false;
          if (
            (separation.length() > TARGET_RADIUS + BALL_RADIUS + BOUNCE_DISTANCE && isMovingAway)
            || this.hitElapsed >= BOUNCE_TIMEOUT_SECONDS
          ) {
            this.finish("return");
          }
        } else if (position.z < this.targetPosition.z - TARGET_RADIUS - BALL_RADIUS) {
          this.finish("miss");
        }
      }
    }

    if (this.state === "result") {
      this.resultElapsed += Math.min(Math.max(deltaSeconds, 0), MAX_FRAME_SECONDS);
      if (this.resultElapsed >= this.resultDuration) {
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
    this.resultDuration = RESULT_SECONDS;
    this.pendingOutcome = undefined;
    this.hitThisPitch = false;
    this.hitElapsed = 0;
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
    this.targetBody = undefined;
    this.ballCollider = undefined;
    this.targetCollider = undefined;
    this.state = "ready";
    this.rapier = undefined;
  }

  private finish(outcome: "miss" | "return"): void {
    const body = this.requireBallBody();
    body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    body.setGravityScale(0, true);
    this.state = "result";
    this.resultElapsed = 0;
    this.resultDuration = outcome === "return" ? RETURN_RESULT_SECONDS : RESULT_SECONDS;
    if (!this.pendingOutcome) this.pendingOutcome = outcome;
  }

  private getLaunchVelocity(position: THREE.Vector3): THREE.Vector3 {
    const forwardSpeed = THREE.MathUtils.lerp(
      MIN_FORWARD_SPEED,
      MAX_FORWARD_SPEED,
      this.aim.power,
    );
    const flightSeconds = Math.max(0.2, (position.z - this.aim.landingPoint.z) / forwardSpeed);
    return new THREE.Vector3(
      (this.aim.landingPoint.x - position.x) / flightSeconds,
      (this.aim.landingPoint.y - position.y + 0.5 * GRAVITY * flightSeconds ** 2) / flightSeconds,
      -forwardSpeed,
    );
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
