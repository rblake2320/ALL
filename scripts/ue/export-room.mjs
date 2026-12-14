#!/usr/bin/env node
/**
 * Export a real game room for the Unreal Engine 5 look test (docs/UE5_LOOK_TEST.md).
 *
 *   npm run build && node scripts/ue/export-room.mjs [--out=dev/out/ue] [--quality=high] [--radius=18]
 *
 * Starts a new game on the BUILT game in a headless browser, pauses it, and writes:
 *   room.glb    every visible part of the home the renderer draws (lot, floors, walls, furniture, zombies), no UI,
 *               no sky, no overlays. Instanced meshes are written as plain meshes so any glTF importer reads them.
 *   view.json   the camera pose, field of view, the sun direction and the time of day of that frame
 *   browser.png the same frame as the browser draws it, for the side-by-side
 *
 * The exporter (three.js GLTFExporter, already in node_modules) is served into the page from node_modules: nothing
 * is added to the game's bundle. Exit 0 = all three files written.
 */
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync, writeFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startPreview } from '../../tests/e2e/lib/server.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const arg = (name, dflt) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? dflt;
const OUT = path.resolve(ROOT, arg('out', 'dev/out/ue'));
const QUALITY = arg('quality', 'high');
const log = (m) => console.log(`[export-room] ${m}`);
mkdirSync(OUT, { recursive: true });

const THREE_DIR = path.join(ROOT, 'node_modules', 'three');
const server = await startPreview({ root: ROOT, distDir: path.join(ROOT, 'dist'), log });
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
let failed = null;
try {
  const page = await (await browser.newContext({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1 })).newPage();
  page.on('pageerror', (e) => log(`page error: ${e}`));
  // serve three.js and its exporter from node_modules; the exporter's bare 'three' import points at the same file
  await page.route('**/__ue/three.module.js', (r) => r.fulfill({ contentType: 'text/javascript', body: readFileSync(path.join(THREE_DIR, 'build', 'three.module.js'), 'utf8') }));
  await page.route('**/__ue/three.core.js', (r) => r.fulfill({ contentType: 'text/javascript', body: readFileSync(path.join(THREE_DIR, 'build', 'three.core.js'), 'utf8') }));
  await page.route('**/__ue/GLTFExporter.js', (r) =>
    r.fulfill({
      contentType: 'text/javascript',
      body: readFileSync(path.join(THREE_DIR, 'examples', 'jsm', 'exporters', 'GLTFExporter.js'), 'utf8').replace(/from 'three'/g, "from '/__ue/three.module.js'"),
    }),
  );
  const until = (fn, t = 180_000) => page.waitForFunction(fn, undefined, { timeout: t, polling: 250 });
  await page.goto(server.url);
  await until(() => !!document.querySelector('.st-age-dialog .st-age__input'));
  await page.locator('.st-age-dialog .st-age__input').fill(String(new Date().getFullYear() - 30));
  await page.locator('[data-testid="age-continue"]').click();
  await page.evaluate((q) => window.__afterlife.game.updateSettings({ quality: q, tutorialEnabled: false }), QUALITY);
  await page.locator('.sh-menu__item', { hasText: 'New Game' }).click();
  await until(() => !!document.querySelector('.sh-lots [role="radio"][data-lot="starter"]'));
  await page.locator('.sh-lots [role="radio"][data-lot="starter"]').click();
  await page.getByRole('button', { name: 'Create your household' }).click();
  await until(() => !!window.__afterlife.game.caz && !!document.querySelector('.sh-caz__editor'));
  await page.locator('.sh-editor__start').click();
  await until(() => window.__afterlife.game.screen === 'game' && window.__afterlife.game.renderer.loadProgress() >= 1, 300_000);
  await page.evaluate(() => window.__afterlife.game.setSpeed?.(0));
  await page.addStyleTag({ content: '[class*="hud-"], .ui-toast { visibility: hidden !important; }' });
  await page.waitForTimeout(8000);
  await page.screenshot({ path: path.join(OUT, 'browser.png') });

  const result = await page.evaluate(async (RADIUS) => {
    const { GLTFExporter } = await import('/__ue/GLTFExporter.js');
    const THREE = await import('/__ue/three.module.js');
    const r = window.__afterlife.game.renderer;
    // the parts of the home a player sees; sky, overlays, effects, markers and the camera stay out
    const parts = [r.world?.group, r.dressing?.group, r.floors?.group, r.walls?.group, r.objects?.group, r.agents?.group, r.carpool?.group, r.pets?.group].filter(Boolean);
    const root = new THREE.Group();
    root.name = 'AfterlifeRoom';
    let instancesBaked = 0;
    let meshes = 0;
    let batchesUnfolded = 0;
    for (const p of parts) {
      p.updateMatrixWorld(true);
      const copy = p.clone(true);
      // Static batches (render/objects/staticBatch.ts) and lot chunks draw furniture with one shared material whose
      // roughness, metalness and glow come from custom vertex attributes read by a shader patch. glTF cannot carry
      // that, so a batch would arrive uniformly metallic with no glow. Export the hidden originals instead: drop
      // every merged mesh and show the source meshes again, with their own standard materials. clone(true) keeps
      // traversal order, so the original and the copy are walked side by side.
      const sources = new Set();
      p.traverse((o) => {
        const info = o.userData && o.userData.__staticBatch;
        if (info && Array.isArray(info.sources)) for (const m of info.sources) sources.add(m);
      });
      const orig = [];
      const dup = [];
      p.traverse((o) => orig.push(o));
      copy.traverse((o) => dup.push(o));
      if (orig.length !== dup.length) throw new Error(`clone of ${p.name || 'group'} has ${dup.length} nodes, original ${orig.length}`);
      const merged = [];
      for (let i = 0; i < orig.length; i++) {
        const u = orig[i].userData || {};
        if (u.staticBatch || u.staticBatchPart || u.staticChunk) merged.push(dup[i]);
        else if (sources.has(orig[i])) dup[i].visible = true;
      }
      for (const m of merged) {
        m.parent?.remove(m);
        batchesUnfolded++;
      }
      // bake instanced meshes into plain meshes (one per instance) so every importer reads them
      const inst = [];
      copy.traverse((o) => {
        if (o.isInstancedMesh) inst.push(o);
      });
      for (const im of inst) {
        const parent = im.parent;
        const m = im.matrix.clone();
        for (let i = 0; i < im.count; i++) {
          const mesh = new THREE.Mesh(im.geometry, im.material);
          const mi = m.clone();
          const t = m.clone();
          im.getMatrixAt(i, t);
          mi.multiply(t);
          mesh.matrixAutoUpdate = false;
          mesh.matrix.copy(mi);
          mesh.name = `${im.name || 'instance'}_${i}`;
          parent.add(mesh);
          instancesBaked++;
        }
        parent.remove(im);
      }
      root.add(copy);
    }
    // zombies: bake each skinned mesh in its current pose into a plain mesh (the look test needs the pose, not the rig;
    // the live link to Unreal will drive real skeletons later)
    const skinned = [];
    root.traverse((o) => {
      if (o.isSkinnedMesh) skinned.push(o);
    });
    let posed = 0;
    for (const sm of skinned) {
      sm.skeleton.update();
      const src = sm.geometry;
      const pos = src.attributes.position;
      const out = new Float32Array(pos.count * 3);
      const v = new THREE.Vector3();
      for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos, i);
        sm.applyBoneTransform(i, v);
        out[i * 3] = v.x;
        out[i * 3 + 1] = v.y;
        out[i * 3 + 2] = v.z;
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(out, 3));
      for (const name of ['uv', 'uv1', 'color']) if (src.attributes[name]) g.setAttribute(name, src.attributes[name]);
      if (src.index) g.setIndex(src.index);
      for (const grp of src.groups) g.addGroup(grp.start, grp.count, grp.materialIndex);
      g.computeVertexNormals();
      const m = new THREE.Mesh(g, sm.material);
      // hidden outfit, hair and accessory variants must stay hidden (onlyVisible below drops them)
      m.visible = sm.visible;
      m.name = sm.name || 'zombie';
      m.position.copy(sm.position);
      m.quaternion.copy(sm.quaternion);
      m.scale.copy(sm.scale);
      sm.parent.add(m);
      sm.parent.remove(sm);
      posed++;
    }
    // bones and other empty helpers are not needed once nothing is skinned
    const helpers = [];
    root.traverse((o) => {
      if (o.isBone) helpers.push(o);
    });
    // attach() (not add()) keeps each child's world transform, so props and hats parented to hand and head bones
    // stay in the zombie's hands and on its head instead of dropping to the rig's origin
    root.updateMatrixWorld(true);
    for (const b of helpers) {
      if (!b.parent) continue;
      while (b.children.length) b.parent.attach(b.children[0]);
      b.parent.remove(b);
    }

    // keep the home and its yard: drop anything whose centre is farther than RADIUS from the camera's focus
    root.updateMatrixWorld(true);
    const focus = r.cam.viewCentre(new THREE.Vector3());
    const box = new THREE.Box3();
    const c = new THREE.Vector3();
    const far = [];
    root.traverse((o) => {
      if (!o.isMesh) return;
      box.setFromObject(o);
      if (box.isEmpty()) return;
      box.getCenter(c);
      if (Math.hypot(c.x - focus.x, c.z - focus.z) > RADIUS) far.push(o);
    });
    for (const o of far) o.parent?.remove(o);
    // strip the game's per-object bookkeeping (it would land in glTF "extras"), and write plain float vertex data:
    // the game's models are quantized (KHR_mesh_quantization), which not every importer reads
    const done = new Map();
    root.traverse((o) => {
      o.userData = {};
      if (!o.isMesh || !o.geometry) return;
      let g = done.get(o.geometry);
      if (!g) {
        g = o.geometry.clone();
        for (const name of Object.keys(g.attributes)) {
          const at = g.attributes[name];
          if (at.isInterleavedBufferAttribute || !(at.array instanceof Float32Array) || at.normalized) {
            const f = new Float32Array(at.count * at.itemSize);
            for (let i = 0; i < at.count; i++) for (let k = 0; k < at.itemSize; k++) f[i * at.itemSize + k] = at.getComponent ? at.getComponent(i, k) : [at.getX, at.getY, at.getZ, at.getW][k].call(at, i);
            if (name === 'skinIndex') g.setAttribute(name, new THREE.Uint16BufferAttribute(Uint16Array.from(f), at.itemSize));
            else g.setAttribute(name, new THREE.BufferAttribute(f, at.itemSize));
          }
        }
        g.userData = {};
        done.set(o.geometry, g);
      }
      o.geometry = g;
    });
    root.traverse((o) => {
      if (o.isMesh) meshes++;
    });
    // the game's camera and sun go in the file too, so the importer places them with the same axis conversion
    const gameCam = r.cam.camera;
    const cam2 = new THREE.PerspectiveCamera(gameCam.fov, gameCam.aspect, Math.max(0.1, gameCam.near), Math.min(gameCam.far, 2000));
    cam2.name = 'GameCamera';
    cam2.position.copy(gameCam.position);
    cam2.quaternion.copy(gameCam.quaternion);
    root.add(cam2);
    const sunDir = r.lighting?.keyDirection;
    if (sunDir) {
      const sunLight = new THREE.DirectionalLight(0xfff1dc, 3);
      sunLight.name = 'GameSun';
      sunLight.position.copy(focus).addScaledVector(sunDir, 40);
      sunLight.target.position.copy(focus);
      root.add(sunLight, sunLight.target);
      sunLight.updateMatrixWorld(true);
      sunLight.lookAt(focus); // glTF lights shine down their local -Z
    }
    const glb = await new GLTFExporter().parseAsync(root, { binary: true, onlyVisible: true, maxTextureSize: 2048 });
    const cam = r.cam.camera;
    const sun = r.lighting?.keyDirection;
    const g = window.__afterlife.game;
    const view = {
      camera: { position: cam.position.toArray(), quaternion: cam.quaternion.toArray(), fovDeg: cam.fov, aspect: cam.aspect, near: cam.near, far: cam.far },
      sunDirection: sun ? sun.toArray() : null,
      clock: g.sim?.state?.time ?? null,
      quality: r.stats().quality,
      units: 'metres, Y up (glTF); Unreal imports to centimetres, Z up',
      focus: focus.toArray(),
      radiusMetres: RADIUS,
      meshes,
      instancesBaked,
      batchesUnfolded,
      zombiesPosed: posed,
    };
    // hand the bytes back as base64 (page → node)
    const bytes = new Uint8Array(glb);
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return { b64: btoa(bin), view };
  }, Number(arg('radius', '18')));
  writeFileSync(path.join(OUT, 'room.glb'), Buffer.from(result.b64, 'base64'));
  writeFileSync(path.join(OUT, 'view.json'), JSON.stringify(result.view, null, 2) + '\n');
  const size = statSync(path.join(OUT, 'room.glb')).size;
  log(`room.glb ${(size / 1e6).toFixed(1)} MB, ${result.view.meshes} meshes (${result.view.instancesBaked} from instances, ${result.view.batchesUnfolded} merged batches replaced by their source meshes); view.json; browser.png → ${OUT}`);
  if (size < 10_000 || result.view.meshes < 20) throw new Error('export looks empty');
} catch (e) {
  failed = e;
} finally {
  await browser.close().catch(() => {});
  await server.stop().catch(() => {});
}
if (failed) {
  console.error(failed);
  process.exit(1);
}
