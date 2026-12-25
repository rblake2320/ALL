/**
 * Seven feet do not fit under a door (W-191): a zombie taller than the room above it bends its back and its neck until it
 * does, and stands up again behind the door. Laid over whatever clip plays; undone before the next one is read, like the
 * other layers (posture.ts).
 */
import * as THREE from 'three';

/** How fast a back bends and straightens (1/s). */
const EASE = 7;
/** Room left between the head and the lintel (m). */
const CLEAR = 0.04;
/** A back bends this far at most (rad); the head looks ahead again by this part of it. */
const [MOST, LOOKS] = [0.75, 0.45];

export class DuckLayer {
  private readonly spine: THREE.Object3D | null;
  private readonly head: THREE.Object3D | null;
  private readonly saved = [new THREE.Quaternion(), new THREE.Quaternion()];
  private applied = false;
  private room: number | null = null;
  private bend = 0;
  private readonly at = new THREE.Vector3();
  private readonly q = new THREE.Quaternion();
  private readonly axis = new THREE.Vector3();

  constructor(find: (name: string) => THREE.Object3D | null) {
    this.spine = find('spine') ?? find('chest');
    this.head = find('head');
  }

  /** Height above the feet that is free here (m); null: the sky, or a ceiling out of reach. */
  setRoom(room: number | null): void {
    this.room = room !== null && Number.isFinite(room) && room > 0.5 ? room : null;
  }

  restore(): void {
    if (!this.applied) return;
    this.spine!.quaternion.copy(this.saved[0]);
    this.head!.quaternion.copy(this.saved[1]);
    this.applied = false;
  }

  /** `top`: the highest place of the body as the clip has it, `root`: the rig's root. */
  apply(dt: number, top: THREE.Vector3, root: THREE.Object3D): void {
    if (!this.spine || !this.head || (this.room === null && this.bend < 1e-3)) return;
    let want = 0;
    if (this.room !== null) {
      const floor = root.getWorldPosition(this.at).y;
      const joint = this.spine.getWorldPosition(this.at).y - floor;
      const long = top.y - floor - joint;
      const free = this.room - CLEAR - joint;
      if (long > free && free > 0) want = Math.min(MOST, Math.acos(free / long));
    }
    this.bend += (want - this.bend) * (1 - Math.exp(-Math.max(0, dt) * EASE));
    if (this.bend < 1e-3) return;
    this.saved[0].copy(this.spine.quaternion);
    this.saved[1].copy(this.head.quaternion);
    this.applied = true;
    this.lean(this.spine, this.bend, root);
    this.lean(this.head, -LOOKS * this.bend, root);
  }

  /** Turn a bone forward about the body's own left-right axis. */
  private lean(bone: THREE.Object3D, by: number, root: THREE.Object3D): void {
    if (!bone.parent) return;
    bone.parent.updateWorldMatrix(true, false);
    this.axis.set(1, 0, 0).applyQuaternion(root.getWorldQuaternion(this.q)).applyQuaternion(bone.parent.getWorldQuaternion(this.q).invert());
    bone.quaternion.premultiply(this.q.setFromAxisAngle(this.axis.normalize(), by));
  }
}
