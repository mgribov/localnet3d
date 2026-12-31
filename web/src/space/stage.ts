/** The empty space: black, with a faint grid, light fog and a moderate glow. */
import "@babylonjs/core/Engines/Extensions/engine.multiRender.js";
import "@babylonjs/core/Materials/standardMaterial.js";
import "@babylonjs/core/Meshes/thinInstanceMesh.js";
import "@babylonjs/core/PostProcesses/RenderPipeline/postProcessRenderPipelineManagerSceneComponent.js";
import "@babylonjs/core/Sprites/spriteSceneComponent.js";
import { Camera } from "@babylonjs/core/Cameras/camera.js";
import { TargetCamera } from "@babylonjs/core/Cameras/targetCamera.js";
import { Engine } from "@babylonjs/core/Engines/engine.js";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial.js";
import { Color3, Color4 } from "@babylonjs/core/Maths/math.color.js";
import { Vector3 } from "@babylonjs/core/Maths/math.vector.js";
import { CreateLineSystem } from "@babylonjs/core/Meshes/Builders/linesBuilder.js";
import { DefaultRenderingPipeline } from "@babylonjs/core/PostProcesses/RenderPipeline/Pipelines/defaultRenderingPipeline.js";
import { Scene } from "@babylonjs/core/scene.js";

export const BOARDS = 0x10000000, SPACE = 0x0fffffff;

export interface Stage { engine: Engine; scene: Scene; camera: TargetCamera; boards: TargetCamera; width(): number; height(): number; /** makes the floor amber, so that a recording can't be taken for live */ recorded(on: boolean): void }

export function createStage(canvas: HTMLCanvasElement, glow = true): Stage {
  const engine = new Engine(canvas, true, { stencil: false, powerPreference: "high-performance", audioEngine: false }, false);
  engine.setHardwareScalingLevel(1 / Math.min(window.devicePixelRatio || 1, 2));
  const scene = new Scene(engine);
  scene.clearColor = new Color4(0.008, 0.02, 0.034, 1);
  scene.fogMode = Scene.FOGMODE_EXP2;
  scene.fogColor = new Color3(0.008, 0.02, 0.034);
  scene.fogDensity = 0.0042;
  scene.skipPointerMovePicking = true;
  scene.autoClearDepthAndStencil = true;

  const camera = new TargetCamera("eye", new Vector3(0, 40, -80), scene);
  camera.fov = 0.9;
  camera.minZ = 0.2;
  camera.maxZ = 1500;
  camera.layerMask = SPACE;

  // Boards are drawn afterwards, in pixels, by a camera of their own. That keeps text sharp and out of the glow.
  const boards = new TargetCamera("boards", new Vector3(0, 0, -10), scene);
  boards.mode = Camera.ORTHOGRAPHIC_CAMERA;
  boards.layerMask = BOARDS;
  scene.activeCameras = [camera, boards];
  const width = () => canvas.clientWidth, height = () => canvas.clientHeight;
  const fit = () => { boards.orthoLeft = 0; boards.orthoRight = width(); boards.orthoTop = height(); boards.orthoBottom = 0; };
  fit();
  window.addEventListener("resize", () => { engine.resize(); fit(); });

  /** The floor: blue-green when live, amber in playback. */
  const floor = (name: string, red: number, green: number, blue: number, /** behind the gate */ far: boolean) => {
    const lines: Vector3[][] = [], colors: Color4[][] = [], reach = far ? 300 : 240, step = 12, y = -9, middle = far ? 210 : 0, edge = 54;
    const shade = (x: number, z: number) => new Color4(red, green, blue, Math.max(0, 0.5 * (1 - Math.hypot(x, z - middle) / reach)));
    const wide = Math.ceil((reach + middle) / 24) * 24;
    for (let a = -wide; a <= wide; a += step) for (let b = -wide; b < wide; b += step) for (const flip of [false, true]) {
      const ends = [[a, b], [a, b + step]].map(([p, q]) => (flip ? [q!, p! + 6] : [p!, q! + 6]) as [number, number]);
      if (ends.every(([x, z]) => Math.hypot(x, z - middle) > reach) || ends.some(([, z]) => (far ? z < edge : z > edge))) continue;
      lines.push(ends.map(([x, z]) => new Vector3(x, y, z)));
      colors.push(ends.map(([x, z]) => shade(x, z)));
    }
    const grid = CreateLineSystem(name, { lines, colors, useVertexAlpha: true }, scene);
    grid.isPickable = false;
    grid.freezeWorldMatrix();
    grid.layerMask = SPACE;
    return grid;
  };
  const grids = [[floor("floor", 0.07, 0.32, 0.4, false), floor("floor behind the gate", 0.16, 0.2, 0.5, true)], [floor("floor of a recording", 0.6, 0.36, 0.05, false), floor("floor behind the gate of a recording", 0.6, 0.28, 0.08, true)]];
  const recorded = (on: boolean) => grids.forEach((g, i) => g.forEach((x) => x.setEnabled((i === 1) === on)));
  recorded(false);

  if (glow) {
    const pipeline = new DefaultRenderingPipeline("glow", false, scene, [camera]);
    pipeline.samples = 4;
    pipeline.bloomEnabled = true;
    pipeline.bloomThreshold = 0.35;
    pipeline.bloomWeight = 0.55;
    pipeline.bloomKernel = 48;
    pipeline.bloomScale = 0.5;
    pipeline.imageProcessingEnabled = false;
  }
  return { engine, scene, camera, boards, width, height, recorded };
}

/** Shines in its own color, whatever the light. Colors come from each instance. */
export function glowing(name: string, scene: Scene, alpha = 1): StandardMaterial {
  const m = new StandardMaterial(name, scene);
  m.disableLighting = true;
  m.emissiveColor = Color3.White();
  m.specularColor = Color3.Black();
  m.backFaceCulling = false;
  m.alpha = alpha;
  if (alpha < 1) m.disableDepthWrite = true;
  return m;
}
