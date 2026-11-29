// Harness de pruebas en Node para los scripts clásicos del frontend (public/src).
// Carga los IIFE sobre un `window` simulado y mockea las funciones globales de
// p5.js y un p5.Graphics ligero, para poder ejercitar la simulación headless.
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const PUB = path.resolve(__dirname, '..', 'public');

/** p5.Graphics mínimo: registra llamadas pero no dibuja nada real. */
function makeGraphics(w, h) {
  const calls = { line: 0, ellipse: 0, circle: 0, triangle: 0 };
  const noop = () => {};
  return {
    width: w, height: h,
    push: noop, pop: noop, translate: noop, rotate: noop,
    stroke: noop, strokeWeight: noop, strokeCap: noop, fill: noop, noStroke: noop, noFill: noop,
    clear: noop, background: noop, rect: noop, rectMode: noop, image: noop, text: noop,
    textSize: noop, textAlign: noop, quad: noop,
    line: () => { calls.line++; },
    ellipse: () => { calls.ellipse++; },
    circle: () => { calls.circle++; },
    triangle: () => { calls.triangle++; },
    _calls: calls
  };
}

/** Crea un contexto con `window`, globals de p5 y carga los scripts indicados. */
function createWorld(files) {
  const sandbox = {
    console,
    Math,
    Date,
    Object, Array, Number, String, Boolean, JSON, Float32Array, Set, Map,
    parseInt, parseFloat, isNaN, isFinite,
    // Constantes de p5
    ROUND: 'round', PROJECT: 'project', SQUARE: 'square',
    CENTER: 'center', LEFT: 'left', TOP: 'top',
    frameCount: 0,
    // Funciones de dibujo globales de p5 (no-op en headless)
    push: () => {}, pop: () => {}, stroke: () => {}, strokeWeight: () => {},
    strokeCap: () => {}, fill: () => {}, noStroke: () => {}, noFill: () => {},
    line: () => {}, rect: () => {}, rectMode: () => {}, circle: () => {},
    ellipse: () => {}, triangle: () => {}, quad: () => {}, text: () => {},
    textSize: () => {}, textAlign: () => {}, translate: () => {}, rotate: () => {},
    image: () => {}, background: () => {},
    createGraphics: (w, h) => makeGraphics(w, h),
    millis: () => Date.now(),
    // DOM mínimo para UIManager (no renderiza, solo permite construir nodos).
    navigator: {},
    btoa: (s) => Buffer.from(s, 'binary').toString('base64'),
    atob: (s) => Buffer.from(s, 'base64').toString('binary'),
    unescape, escape,
    encodeURIComponent, decodeURIComponent,
    URL, URLSearchParams,
    AbortController: typeof AbortController !== 'undefined' ? AbortController : undefined,
    Buffer,
    setTimeout, clearTimeout
  };
  // document mínimo: nodos con los métodos que UIManager usa.
  const makeNode = () => {
    const node = {
      children: [], className: '', textContent: '', innerHTML: '', value: '',
      dataset: {}, style: {}, classList: { add() {}, remove() {}, toggle() {} },
      appendChild(c) { this.children.push(c); return c; },
      append(...cs) { cs.forEach((c) => c && this.children.push(c)); },
      removeChild(c) { const i = this.children.indexOf(c); if (i >= 0) this.children.splice(i, 1); return c; },
      setAttribute(k, v) { this[k] = v; },
      getAttribute(k) { return this[k]; },
      addEventListener() {}, removeEventListener() {},
      select() {}, focus() {},
      querySelector() { return null; },
      getContext() { return null; }
    };
    return node;
  };
  sandbox.document = {
    getElementById: () => makeNode(),
    createElement: () => makeNode(),
    createTextNode: (t) => ({ textContent: t }),
    body: makeNode()
  };
  sandbox.window = sandbox;
  sandbox.window.location = { origin: 'http://localhost:8000', pathname: '/', hash: '' };
  // El sandbox ES el objeto global: `window` apunta a él, así `global.CONFIG = x`
  // (donde global===window===sandbox) queda disponible como identificador `CONFIG`.
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);

  for (const rel of files) {
    const code = fs.readFileSync(path.join(PUB, rel), 'utf8');
    vm.runInContext(code, sandbox, { filename: rel });
  }
  return sandbox;
}

/** Mundo estándar con todos los módulos de simulación cargados. */
function bootSimWorld() {
  const w = createWorld([
    'src/config.js',
    'src/ui/AppState.js',
    'src/lsystem/Ecosystems.js',
    'src/environment/EnvironmentGrid.js',
    'src/lsystem/LSystemEngine.js',
    'src/lsystem/TurtleRenderer.js',
    'src/ui/ParticleSystem.js',
    'src/core/ApiClient.js',
    'src/core/SimulationEngine.js',
    'src/environment/BrushTool.js',
    'src/ui/UIManager.js'
  ]);
  return w;
}

module.exports = { createWorld, bootSimWorld, makeGraphics };
