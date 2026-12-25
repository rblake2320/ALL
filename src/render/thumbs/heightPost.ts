/**
 * The measuring post beside the turntable (W-191): a wooden scale in feet and centimetres with a headpiece that slides down
 * onto the zombie's head. It comes in when the player moves the height slider and goes again a while after.
 */
import * as THREE from 'three';
import { INCH, STATURE_MAX } from '../../shared/stature';
import { ctx2d, makeCanvas } from '../world/canvasUtil';

/** The post stands here, seen from the front (m), and waits this far off to the side. */
const [AT, AWAY] = [-0.66, -1.9];
const [WIDE, THICK] = [0.13, 0.035];
/** The scale goes a little beyond the tallest zombie. */
const TOP = STATURE_MAX + 0.1;
/** Shown for this long after the last change (s). */
const STAYS = 7;
const PX = 512;

function scaleTexture(): THREE.CanvasTexture {
  const h = Math.round((PX * TOP) / 1.1);
  const c = makeCanvas(Math.round((PX * WIDE) / 1.1), h);
  const g = ctx2d(c);
  g.fillStyle = '#e9d9b6';
  g.fillRect(0, 0, c.width, h);
  g.fillStyle = 'rgba(120,84,48,0.10)';
  for (let x = 2; x < c.width; x += 5) g.fillRect(x, 0, 1 + (x % 3), h);
  const y = (m: number): number => h - (m / TOP) * h;
  g.fillStyle = '#2b2017';
  g.textBaseline = 'middle';
  // feet and inches from the left, centimetres from the right
  for (let i = 1; i * INCH <= TOP; i++) {
    const long = i % 12 === 0 ? 0.42 : i % 6 === 0 ? 0.26 : 0.14;
    g.fillRect(0, y(i * INCH) - (i % 12 === 0 ? 1.5 : 0.5), c.width * long, i % 12 === 0 ? 3 : 1);
    if (i % 12) continue;
    g.font = '700 40px Georgia, serif';
    g.textAlign = 'left';
    g.fillText(`${i / 12}'`, 4, y(i * INCH) - 24);
  }
  g.fillStyle = '#8a4b2a';
  for (let cm = 10; cm / 100 <= TOP; cm += 10) {
    g.fillRect(c.width * (cm % 50 === 0 ? 0.7 : 0.84), y(cm / 100) - 0.5, c.width, 1.5);
    if (cm % 50) continue;
    g.font = '600 13px Georgia, serif';
    g.textAlign = 'right';
    g.fillText(`${cm}`, c.width - 3, y(cm / 100) - 9);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

export class HeightPost {
  readonly object = new THREE.Group();
  private readonly head = new THREE.Group();
  private readonly owned: { dispose(): void }[] = [];
  private want = 0;
  private tall = STATURE_MAX;
  private left = 0;

  /** `floor`: how high the feet of the measured are. */
  constructor(private readonly floor: number) {
    const own = <T extends { dispose(): void }>(o: T): T => {
      this.owned.push(o);
      return o;
    };
    let map: THREE.Texture | null = null;
    try {
      map = own(scaleTexture());
    } catch {
      map = null; // no 2D canvas (headless hosts): a plain post
    }
    const wood = own(new THREE.MeshStandardMaterial({ color: '#7a5638', roughness: 0.8 }));
    const face = own(new THREE.MeshStandardMaterial({ map, color: map ? '#ffffff' : '#e9d9b6', roughness: 0.85 }));
    const brass = own(new THREE.MeshStandardMaterial({ color: '#c79a3f', roughness: 0.35, metalness: 0.75 }));
    const post = new THREE.Mesh(own(new THREE.BoxGeometry(WIDE, TOP, THICK).translate(0, TOP / 2, 0)), [wood, wood, wood, wood, face, wood]);
    const foot = new THREE.Mesh(own(new THREE.BoxGeometry(WIDE * 2.1, floor, 0.24).translate(0, -floor / 2, 0)), wood);
    // the headpiece: a sleeve on the post and a flat arm that comes down on the head
    const sleeve = new THREE.Mesh(own(new THREE.BoxGeometry(WIDE + 0.03, 0.07, THICK + 0.03).translate(0, 0.035, 0)), brass);
    const reach = -AT + 0.09;
    const arm = new THREE.Mesh(own(new THREE.BoxGeometry(reach, 0.018, 0.1).translate(reach / 2, 0.009, 0)), brass);
    this.head.add(sleeve, arm);
    this.object.add(post, foot, this.head);
    this.object.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) o.castShadow = o.receiveShadow = true;
    });
    this.object.position.set(AWAY, floor, -0.06);
    this.object.visible = false;
    this.head.position.y = this.tall;
  }

  /** Measure somebody this tall (m). */
  show(tall: number): void {
    this.want = 1;
    this.tall = tall;
    this.left = STAYS;
  }

  /** Everything where it is going to be. */
  settle(): void {
    this.move(10);
  }

  update(dt: number): void {
    if (this.left > 0 && (this.left -= dt) <= 0) this.want = 0;
    this.move(dt);
  }

  private move(dt: number): void {
    const k = 1 - Math.exp(-dt * 7);
    const x = this.object.position.x;
    const to = this.want ? AT : AWAY;
    this.object.position.x = x + (to - x) * k;
    this.object.visible = this.want > 0 || Math.abs(this.object.position.x - AWAY) > 0.02;
    this.head.position.y += (this.tall - this.head.position.y) * (1 - Math.exp(-dt * 12));
  }

  dispose(): void {
    for (const o of this.owned) o.dispose();
    this.owned.length = 0;
  }
}
