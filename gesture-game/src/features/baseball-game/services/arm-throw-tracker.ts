import * as THREE from "three";

const MAX_SAMPLE_GAP_SECONDS = 0.25;
const MAX_ARM_SPEED = 8;

export interface ArmPoseSample {
  shoulder: THREE.Vector3;
  elbow: THREE.Vector3;
  wrist: THREE.Vector3;
}

interface TimedArmPose {
  upperArm: THREE.Vector3;
  forearm: THREE.Vector3;
  timestamp: number;
}

export class ArmThrowTracker {
  private previousPose: TimedArmPose | undefined;
  private readonly smoothedVelocity = new THREE.Vector3();

  get velocity(): THREE.Vector3 {
    return this.smoothedVelocity.clone();
  }

  update(sample: ArmPoseSample, timestamp: number): THREE.Vector3 {
    const currentPose = {
      upperArm: sample.wrist.clone().sub(sample.shoulder),
      forearm: sample.wrist.clone().sub(sample.elbow),
      timestamp,
    };
    const previousPose = this.previousPose;

    if (!previousPose) {
      this.previousPose = currentPose;
      this.smoothedVelocity.set(0, 0, 0);
      return this.velocity;
    }

    const elapsedSeconds = (timestamp - previousPose.timestamp) / 1000;
    if (elapsedSeconds <= 0 || elapsedSeconds > MAX_SAMPLE_GAP_SECONDS) {
      this.previousPose = currentPose;
      this.smoothedVelocity.set(0, 0, 0);
      return this.velocity;
    }

    const upperArmVelocity = currentPose.upperArm
      .clone()
      .sub(previousPose.upperArm)
      .multiplyScalar(0.7 / elapsedSeconds);
    const forearmVelocity = currentPose.forearm
      .clone()
      .sub(previousPose.forearm)
      .multiplyScalar(0.3 / elapsedSeconds);
    upperArmVelocity.add(forearmVelocity);
    upperArmVelocity.x = THREE.MathUtils.clamp(upperArmVelocity.x, -MAX_ARM_SPEED, MAX_ARM_SPEED);
    upperArmVelocity.y = THREE.MathUtils.clamp(upperArmVelocity.y, -MAX_ARM_SPEED, MAX_ARM_SPEED);
    upperArmVelocity.z = THREE.MathUtils.clamp(upperArmVelocity.z, -MAX_ARM_SPEED, MAX_ARM_SPEED);

    this.smoothedVelocity.lerp(upperArmVelocity, 0.4);
    this.previousPose = currentPose;
    return this.velocity;
  }

  reset(): void {
    this.previousPose = undefined;
    this.smoothedVelocity.set(0, 0, 0);
  }
}
