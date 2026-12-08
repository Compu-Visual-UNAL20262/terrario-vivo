// Node.js headless test harness for classic frontend scripts (public/src).
// Loads IIFE modules into a simulated `window` sandbox and mocks p5.js globals
// plus a lightweight p5.Graphics layer to run headless simulation tests.
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const PUB = path.resolve(__dirname, '..', 'public');

/** Minimal p5.Graphics mock: tracks draw call counts without rendering pixels. */
function makeGraphics(w, h) {
  const calls = { line: 0, ellipse: 0, circle: 0, triangle: 0, rect: 0 };
  const noop = () => {};
  return {
    width: w, height: h,
    push: noop, pop: noop, translate: noop, rotate: noop, noSmooth: noop,
    stroke: noop, strokeWeight: noop, strokeCap: noop, fill: noop, noStroke: noop, noFill: noop,
    clear: noop, background: noop, rectMode: noop, image: noop, text: noop,
    textSize: noop, textAlign: noop, quad: noop,
    rect: () => { calls.rect++; },
    line: () => { calls.line++; },
    ellipse: () => { calls.ellipse++; },
    circle: () => { calls.circle++; },
    triangle: () => { calls.triangle++; },
    _calls: calls
  };
}

/** Creates a VM context with `window`, p5 globals, and loads the specified scripts. */
function createWorld(files) {
  const sandbox = {
    console,
    Math,
    Date,
    Object, Array, Number, String, Boolean, JSON, Float32Array, Set, Map,
    parseInt, parseFloat, isNaN, isFinite,
    // p5 constants
    ROUND: 'round', PROJECT: 'project', SQUARE: 'square',
    CENTER: 'center', LEFT: 'left', TOP: 'top',
    frameCount: 0,
    // p5 global drawing functions (no-op in headless mode)
    push: () => {}, pop: () => {}, stroke: () => {}, strokeWeight: () => {},
    strokeCap: () => {}, fill: () => {}, noStroke: () => {}, noFill: () => {},
    line: () => {}, rect: () => {}, rectMode: () => {}, circle: () => {},
    ellipse: () => {}, triangle: () => {}, quad: () => {}, text: () => {},
    textSize: () => {}, textAlign: () => {}, translate: () => {}, rotate: () => {},
    image: () => {}, background: () => {},
    createGraphics: (w, h) => makeGraphics(w, h),
    millis: () => Date.now(),
    // Minimal browser/DOM stubs for UIManager (builds DOM trees headlessly).
    navigator: {},
    btoa: (s) => Buffer.from(s, 'binary').toString('base64'),
    atob: (s) => Buffer.from(s, 'base64').toString('binary'),
    unescape, escape,
    encodeURIComponent, decodeURIComponent,
    URL, URLSearchParams,
    Blob: typeof Blob !== 'undefined' ? Blob : class { constructor(parts) { this._parts = parts; } },
    AbortController: typeof AbortController !== 'undefined' ? AbortController : undefined,
    Buffer,
    setTimeout, clearTimeout
  };
  // Minimal document stub supporting the DOM APIs used by UIManager.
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
  // Sandbox IS the global object (`window === sandbox`), so `global.CONFIG = x`
  // becomes directly accessible as the global identifier `CONFIG`.
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);

  for (const rel of files) {
    const code = fs.readFileSync(path.join(PUB, rel), 'utf8');
    vm.runInContext(code, sandbox, { filename: rel });
  }
  return sandbox;
}

/** Boots a standard world with all simulation modules loaded in index.html order. */
function bootSimWorld() {
  const w = createWorld([
    'src/config.js',
    'src/ui/AppState.js',
    'src/lsystem/Ecosystems.js',
    'src/environment/EnvironmentGrid.js',
    'src/lsystem/LSystemEngine.js',
    'src/lsystem/SegmentStyle.js',
    'src/lsystem/SvgExport.js',
    'src/lsystem/GrammarValidator.js',
    'src/lsystem/TurtleRenderer.js',
    'src/ui/ParticleSystem.js',
    'src/core/ApiClient.js',
    'src/core/SimulationEngine.js',
    'src/environment/BrushTool.js',
    'src/ui/GrammarEditor.js',
    'src/ui/UIManager.js'
  ]);
  return w;
}

module.exports = { createWorld, bootSimWorld, makeGraphics };
