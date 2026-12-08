// Headless core entry point (Phase A3).
//
// Loads the pure simulation core (config, Ecosystems, EnvironmentGrid,
// LSystemEngine, SimulationEngine) into an isolated sandbox with a minimal
// shim, WITHOUT p5.js or a browser DOM, and returns a factory for building
// simulation worlds in Node. This is the foundation the SDK/CLI (Phase B)
// builds on.
//
// The browser frontend keeps loading the SAME source files as classic
// <script> tags (index.html); nothing here changes that path. The core files
// expose `window.X`; in this sandbox `window === globalThis`, so those globals
// resolve to the loaded classes.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';
import vm from 'node:vm';

const require = createRequire(import.meta.url);
const { exportSvg } = require('./export/SvgExporter.cjs');

const __dirname = dirname(fileURLToPath(import.meta.url));
const PUB = join(__dirname, '..', 'public');

// Core load order (subset of index.html, simulation only — no UI, no p5 render).
const CORE_FILES = [
  'src/config.js',
  'src/ui/AppState.js',
  'src/lsystem/Ecosystems.js',
  'src/environment/EnvironmentGrid.js',
  'src/lsystem/LSystemEngine.js',
  'src/lsystem/SegmentStyle.js',
  'src/lsystem/SvgExport.js',
  'src/lsystem/TurtleRenderer.js',
  'src/ui/ParticleSystem.js',
  'src/core/SimulationEngine.js'
];

/** No-op p5.Graphics stand-in: the core only calls drawing primitives on it. */
function makeNullGraphics(w, h) {
  const noop = () => {};
  const g = new Proxy(
    { width: w, height: h, _calls: 0 },
    {
      get(target, prop) {
        if (prop in target) return target[prop];
        return noop;
      }
    }
  );
  return g;
}

/** Builds an isolated sandbox with the minimal globals the core touches. */
function createCoreSandbox() {
  const sandbox = {
    console, Math, Date, JSON,
    Object, Array, Number, String, Boolean,
    Float32Array, Float64Array, Int8Array, Set, Map,
    parseInt, parseFloat, isNaN, isFinite,
    Buffer, URL, URLSearchParams,
    setTimeout, clearTimeout,
    // p5 constants referenced by TurtleRenderer (render is unused headlessly).
    ROUND: 'round', PROJECT: 'project', SQUARE: 'square',
    CENTER: 'center', LEFT: 'left', TOP: 'top',
    frameCount: 0,
    // p5 global drawing stubs (no-op; no canvas in headless mode).
    push: () => {}, pop: () => {}, translate: () => {}, rotate: () => {},
    stroke: () => {}, strokeWeight: () => {}, strokeCap: () => {},
    fill: () => {}, noStroke: () => {}, noFill: () => {},
    line: () => {}, rect: () => {}, rectMode: () => {}, circle: () => {},
    ellipse: () => {}, triangle: () => {}, quad: () => {}, text: () => {},
    textSize: () => {}, textAlign: () => {}, image: () => {}, background: () => {},
    createGraphics: (w, h) => makeNullGraphics(w, h),
    millis: () => 0
    // Deliberately NO `document`: the core guards every DOM access with
    // `typeof document === 'function'/'undefined'`, so leaving it undefined
    // keeps the headless path honest (terrain/thumbnail caches stay off).
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  for (const rel of CORE_FILES) {
    const code = readFileSync(join(PUB, rel), 'utf8');
    vm.runInContext(code, sandbox, { filename: rel });
  }
  return sandbox;
}

/**
 * Creates a headless simulation world.
 * @param {string} [biomeId='FOREST'] One of FOREST | CORAL_REEF | ARID_CAVE.
 * @returns {{
 *   sim: object, envGrid: object, appState: object,
 *   lsystemEngine: object, ecosystems: object, config: object,
 *   spawn: (x:number,y:number,speciesId:string)=>object,
 *   grow: (ticks:number)=>void,
 *   exportScene: ()=>object, importScene: (payload:object)=>boolean,
 *   registerCustomSpecies: (biomeId:string, preset:object)=>boolean
 * }}
 */
export function createWorld(biomeId = 'FOREST') {
  const w = createCoreSandbox();
  const appState = new w.AppState();
  const envGrid = new w.EnvironmentGrid();
  const lsystemEngine = new w.LSystemEngine();
  const turtleRenderer = new w.TurtleRenderer();
  turtleRenderer.plantLayer = makeNullGraphics(w.CONFIG.CANVAS_WIDTH, w.CONFIG.CANVAS_HEIGHT);
  turtleRenderer._ready = true;
  const particleSystem = new w.ParticleSystem();
  const sim = new w.SimulationEngine({ envGrid, appState, lsystemEngine, turtleRenderer, particleSystem });
  appState.activeBiomeId = biomeId;
  sim.reset(biomeId);

  return {
    sim, envGrid, appState, lsystemEngine,
    ecosystems: w.Ecosystems,
    config: w.CONFIG,
    segmentStyle: w.SegmentStyle,
    spawn: (x, y, speciesId) => sim.spawnPlant(x, y, speciesId),
    grow: (ticks) => { for (let i = 0; i < ticks; i++) sim.stepOnce(); },
    exportScene: () => sim.exportScene(),
    importScene: (payload) => sim.importScene(payload),
    registerCustomSpecies: (bId, preset) => w.Ecosystems.registerCustomSpecies(bId, preset),
    /** Lists species ids for a biome (native + custom). */
    listSpecies: (bId = biomeId) => w.Ecosystems.getSpeciesByBiome(bId).map((s) => s.id),
    /** Layered SVG of the current plants. opts override width/height/background. */
    exportSvg: (opts = {}) => exportSvg(sim.plants, {
      width: w.CONFIG.CANVAS_WIDTH,
      height: w.CONFIG.CANVAS_HEIGHT,
      segmentStyle: w.SegmentStyle,
      ...opts
    })
  };
}

export default { createWorld };
