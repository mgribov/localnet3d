/** All tunnels are one mesh and one shader: a tube that each copy bends into its own arc, with pulses in the direction of the traffic. */
import { Constants } from "@babylonjs/core/Engines/constants.js";
import { ShaderMaterial } from "@babylonjs/core/Materials/shaderMaterial.js";
import { Mesh } from "@babylonjs/core/Meshes/mesh.js";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData.js";
import type { Place } from "../../../engine/src/layout.ts";
import { RISE, radiusOf } from "../arc.ts";
import type { Rgb } from "../colors.ts";
import { SPACE } from "./stage.ts";
import type { Stage } from "./stage.ts";

/** More than this get no pulses. */
export const LIVELY = 300;
const MOST = 1200, ALONG = 28, AROUND = 6;

// Each copy has 16 numbers, where Babylon would keep its matrix: from and half the width, to and brightness, color and spare, pulses each way.
const VERTEX = `precision highp float;
attribute vec3 position;
attribute vec4 world0; attribute vec4 world1; attribute vec4 world2; attribute vec4 world3;
uniform mat4 viewProjection; uniform vec3 eye; uniform float pixel;
varying float vAlong; varying vec3 vTint; varying vec4 vLook; varying float vFar;
vec3 curve(float t) { vec3 d = world1.xyz - world0.xyz; return world0.xyz + d * t + vec3(0., 4. * t * (1. - t) * ${RISE.toFixed(3)} * length(d), 0.); }
void main() {
  float t = position.y; vec3 at = curve(t), ahead = normalize(curve(t + .01) - curve(t - .01));
  vec3 side = cross(ahead, abs(ahead.y) > .95 ? vec3(1., 0., 0.) : vec3(0., 1., 0.)); side = normalize(side); vec3 up = cross(side, ahead);
  float far = distance(at, eye), least = pixel * far * .75, r = max(world0.w, least);
  vAlong = t * length(world1.xyz - world0.xyz); vTint = world2.rgb; vFar = far;
  vLook = vec4(world3.xy, world1.w * clamp(world0.w / least, .45, 1.), abs(position.x));
  gl_Position = viewProjection * vec4(at + (side * position.x + up * position.z) * r, 1.);
}`;
const FRAGMENT = `precision highp float;
uniform float time; uniform float fog;
varying float vAlong; varying vec3 vTint; varying vec4 vLook; varying float vFar;
float pulse(float x) { float f = fract(x); return smoothstep(.0, .25, f) * (1. - smoothstep(.25, .32, f)); }
void main() {
  float p = pulse((vAlong - time * 9.) / 7.) * vLook.x + pulse((-vAlong - time * 9.) / 7. + .5) * vLook.y;
  float clear = exp(-pow(vFar * fog, 2.));
  gl_FragColor = vec4((vTint * (.26 + p * .8) + vec3(p * .12)) * vLook.z * clear * smoothstep(1., 14., vFar), 1.);
}`;

export interface Drawn { id: string; from: Place; to: Place; radius: number; color: Rgb; /** 1 is normal, more for what is pointed at, less for what steps back */ light: number; /** bits per second, for the pulses */ ab: number; ba: number; still?: boolean }
interface Shown extends Drawn { now: { radius: number; light: number; ab: number; ba: number }; leaving: boolean }

const strength = (rate: number) => (rate <= 0 ? 0 : 0.25 + 0.75 * Math.min(1, Math.log10(Math.max(1, rate / 100)) / 6));

export class Tunnels {
  private mesh: Mesh;
  private material: ShaderMaterial;
  private data = new Float32Array(MOST * 16);
  private list = new Map<string, Shown>();
  private stage: Stage;

  constructor(stage: Stage) {
    this.stage = stage;
    const positions: number[] = [], indices: number[] = [], v = new VertexData();
    for (let i = 0; i <= ALONG; i++) for (let k = 0; k < AROUND; k++) { const a = (k / AROUND) * 2 * Math.PI; positions.push(Math.cos(a), i / ALONG, Math.sin(a)); }
    for (let i = 0; i < ALONG; i++) for (let k = 0; k < AROUND; k++) { const a = i * AROUND + k, b = i * AROUND + ((k + 1) % AROUND); indices.push(a, b, b + AROUND, a, b + AROUND, a + AROUND); }
    v.positions = positions; v.indices = indices;
    this.mesh = new Mesh("tunnels", stage.scene);
    v.applyToMesh(this.mesh);
    this.material = new ShaderMaterial("tunnels", stage.scene, { vertexSource: VERTEX, fragmentSource: FRAGMENT }, { attributes: ["position"], uniforms: ["viewProjection", "eye", "pixel", "time", "fog"], needAlphaBlending: true });
    this.material.alphaMode = Constants.ALPHA_ADD; // light on light needs no order
    this.material.disableDepthWrite = true;
    this.material.backFaceCulling = true;
    this.mesh.material = this.material;
    this.mesh.isPickable = false;
    this.mesh.alwaysSelectAsActiveMesh = true;
    this.mesh.layerMask = SPACE;
    this.mesh.thinInstanceSetBuffer("matrix", this.data, 16, false);
    this.mesh.setEnabled(false);
  }

  get count(): number { return [...this.list.values()].filter((l) => !l.leaving).length; }

  update(lines: Drawn[]): void {
    const here = new Set<string>();
    for (const l of lines.slice(0, MOST)) {
      here.add(l.id);
      const old = this.list.get(l.id);
      this.list.set(l.id, { ...l, leaving: false, now: old?.now ?? { radius: l.radius, light: 0, ab: 0, ba: 0 } });
    }
    for (const [id, l] of this.list) if (!here.has(id)) l.leaving = true;
  }

  frame(seconds: number, time: number, /** a paused moment is shown as it was, without easing into it */ exact = false): void {
    // Speeds come every few seconds. In between, everything moves softly to its new size.
    const ease = exact ? 1 : 1 - Math.exp(-seconds * 3.5), { camera } = this.stage;
    let n = 0;
    for (const [id, l] of this.list) {
      const to = l.leaving ? 0 : l.light;
      l.now.radius += (l.radius - l.now.radius) * ease;
      l.now.light += (to - l.now.light) * Math.min(1, ease * 1.6);
      l.now.ab += ((l.still ? 0 : strength(l.ab)) - l.now.ab) * ease;
      l.now.ba += ((l.still ? 0 : strength(l.ba)) - l.now.ba) * ease;
      if (l.leaving && l.now.light < 0.01) { this.list.delete(id); continue; }
      if (n < MOST) this.data.set([...l.from, l.now.radius, ...l.to, l.now.light, ...l.color, 1, l.now.ab, l.now.ba, 0, 1], n++ * 16);
    }
    this.mesh.setEnabled(n > 0);
    if (!n) return;
    this.mesh.thinInstanceCount = n;
    this.mesh.thinInstanceBufferUpdated("matrix");
    this.material.setVector3("eye", camera.position);
    this.material.setFloat("pixel", (2 * Math.tan(camera.fov / 2)) / this.stage.height());
    this.material.setFloat("time", time % 7000);
    this.material.setFloat("fog", this.stage.scene.fogDensity * 0.8);
  }
}
export { radiusOf };
