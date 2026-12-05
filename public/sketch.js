// @owner Ángel
// sketch.js — centralized composition root (DI) and p5.js loop (global mode).
//
// This file is the ONLY place where dependencies are instantiated and wired.
// It is loaded last (see index.html) and uses p5 global lifecycle callbacks:
// setup(), draw(), mousePressed(), mouseDragged(), mouseReleased().

'use strict';

// Module-level references (classic script globals).
let appState;
let apiClient;
let envGrid;
let lsystemEngine;
let turtleRenderer;
let particleSystem;
let simEngine;
let brushTool;
let uiManager;

let canvasEl = null; // actual <canvas> node used to filter pointer events
let lastMs = 0;
// Last pointer client position (window-level), used to map the hover cursor and
// Cell Probe when the canvas is displayed at a CSS size other than 960x600.
let lastPointer = null;

function setup() {
  // --- Dependency injection (explicit construction order) ---
  appState = new AppState();
  apiClient = new ApiClient(); // same-origin API client

  envGrid = new EnvironmentGrid();
  lsystemEngine = new LSystemEngine();
  turtleRenderer = new TurtleRenderer();
  particleSystem = new ParticleSystem();

  simEngine = new SimulationEngine({
    envGrid,
    appState,
    lsystemEngine,
    turtleRenderer,
    particleSystem
  });

  brushTool = new BrushTool({ envGrid, appState, simEngine, particleSystem });
  uiManager = new UIManager({ appState, simEngine, apiClient });

  // --- 960x600 canvas mounted inside #canvas-root ---
  const cnv = createCanvas(CONFIG.CANVAS_WIDTH, CONFIG.CANVAS_HEIGHT);
  cnv.parent('canvas-root');
  canvasEl = cnv.elt;
  _bindPointerTracking(canvasEl);
  _syncCanvasCssVars();

  pixelDensity(1);
  turtleRenderer.ensureLayer();

  // --- HUD ---
  uiManager.build();

  // --- Automatic scene load from URL hash (#scene=...) ---
  let loadedFromHash = false;
  let hasGalleryId = false;
  try {
    const hash = window.location && window.location.hash ? window.location.hash : '';
    const m = hash.match(/#scene=([^&]+)/);
    if (m && m[1]) {
      const scene = UIManager.decodeScene(m[1]);
      if (scene) {
        simEngine.importScene(scene);
        uiManager._refreshSpeciesOptions && uiManager._refreshSpeciesOptions();
        uiManager._refreshGrammar && uiManager._refreshGrammar();
        loadedFromHash = true;
      }
    }
    const search = window.location && window.location.search ? window.location.search : '';
    hasGalleryId = Boolean(new URLSearchParams(search).get('id'));
  } catch (e) {
    console.warn('[sketch] no se pudo cargar la escena del hash:', e);
  }

  // --- First-run living welcome scene (when opened without #scene= or ?id=) ---
  if (!loadedFromHash && !hasGalleryId) {
    simEngine.loadExperiment('canopy_competition');
    // Pre-step a few initial ticks so saplings & ferns are visibly sprouting on frame 1.
    for (let i = 0; i < 4; i++) simEngine.stepOnce();
    uiManager._refreshSpeciesOptions && uiManager._refreshSpeciesOptions();
    uiManager._refreshGrammar && uiManager._refreshGrammar();
    uiManager.showToast && uiManager.showToast(
      '🌿 Terrario en vivo: haz clic para plantar o usa Vector [4] para girar el sol',
      'positive'
    );
  }

  // --- Backend health probe (non-blocking; graceful degradation) ---
  apiClient.checkHealth().then(() => {
    // Refresh visual availability state of Gallery and AI buttons.
    uiManager.refreshGalleryAvailability && uiManager.refreshGalleryAvailability();
    uiManager.refreshAiAvailability && uiManager.refreshAiAvailability();

    // Automatic load via ?id= (gallery): only if backend is available and no
    // scene was already loaded from the URL hash.
    try {
      const idParam = new URLSearchParams(window.location.search).get('id');
      if (idParam && !loadedFromHash && apiClient.isAvailable) {
        apiClient.getTerrarium(idParam).then((data) => {
          if (data && data.ok && data.sceneData) {
            simEngine.importScene(data.sceneData);
            uiManager._refreshSpeciesOptions && uiManager._refreshSpeciesOptions();
          } else if (data && data.error) {
            console.warn('[sketch] no se pudo cargar el terrario:', data.error);
          }
        });
      }
    } catch (e) {
      console.warn('[sketch] ?id= inválido:', e);
    }
  });

  lastMs = millis();
}

function draw() {
  // dt in seconds, clamped to 0.1 to avoid simulation jumps after tab switches.
  const now = millis();
  let dt = (now - lastMs) / 1000;
  lastMs = now;
  if (dt > 0.1) dt = 0.1;

  // Simulation logic
  simEngine.update(dt);
  particleSystem.update(dt);

  // Strict render order
  background(230, 244, 252); // light sky backdrop matching theme (~#e6f4fc)
  envGrid.drawTerrain();                       // 1. terrain
  if (appState.showHeatmap) envGrid.drawHeatmap(); // 2. optional heatmap
  simEngine.draw();                            // 3. plants (cached buffer)
  particleSystem.draw();                       // 4. particles

  // 5. brush cursor (only while the pointer is inside the canvas)
  const pt = _toLogicalCoords(lastPointer, mouseX, mouseY);
  if (_insideCanvas(pt)) {
    brushTool.drawCursor(pt.x, pt.y, { erase: _shiftHeld() });
  }

  // 6. sync HUD metrics + environmental cell probe under cursor
  uiManager.sync();
  uiManager.updateProbe(pt.x, pt.y);
}

// --- Responsive layout hook (Farid): keep style.css in sync with CONFIG ---
/** Publishes the logical canvas size to CSS (`--canvas-max-w`, `--canvas-aspect`). */
function _syncCanvasCssVars() {
  const root = typeof document !== 'undefined' && document.documentElement;
  if (!root || !root.style || typeof root.style.setProperty !== 'function') return;
  root.style.setProperty('--canvas-max-w', CONFIG.CANVAS_WIDTH + 'px');
  root.style.setProperty('--canvas-aspect', String(CONFIG.CANVAS_WIDTH / CONFIG.CANVAS_HEIGHT));
}

// --- Responsive pointer mapping (display CSS box -> logical canvas pixels) ---

/**
 * Maps a pointer/mouse/touch event to logical canvas coordinates using the
 * canvas' on-screen box, so brushes and the Cell Probe stay pixel-accurate when
 * CSS scales or transforms the canvas (responsive layouts, pinch zoom).
 * Falls back to (fallbackX, fallbackY) — normally p5's mouseX/mouseY — when no
 * client coordinates or no measurable box exist (headless tests, 0x0 layout).
 * @param {{clientX?: number, clientY?: number, touches?: any, changedTouches?: any}|null} event
 * @param {number} fallbackX @param {number} fallbackY
 * @param {Element} [el=canvasEl] Canvas element to measure.
 * @returns {{x: number, y: number}}
 */
function _toLogicalCoords(event, fallbackX, fallbackY, el = canvasEl) {
  const fallback = { x: fallbackX, y: fallbackY };
  if (!el || typeof el.getBoundingClientRect !== 'function') return fallback;
  const src = _pointerSource(event);
  if (!src) return fallback;
  const rect = el.getBoundingClientRect();
  if (!rect || !(rect.width > 0) || !(rect.height > 0)) return fallback;
  return {
    x: (src.clientX - rect.left) * (CONFIG.CANVAS_WIDTH / rect.width),
    y: (src.clientY - rect.top) * (CONFIG.CANVAS_HEIGHT / rect.height)
  };
}

/** Returns the object carrying finite clientX/clientY (first touch for TouchEvents) or null. */
function _pointerSource(event) {
  if (!event) return null;
  const touch =
    (event.changedTouches && event.changedTouches[0]) ||
    (event.touches && event.touches[0]) ||
    null;
  const src = Number.isFinite(event.clientX) ? event : touch;
  if (!src || !Number.isFinite(src.clientX) || !Number.isFinite(src.clientY)) return null;
  return src;
}

/** Tracks the last pointer position window-wide and disables the canvas context menu (right click erases rocks). */
function _bindPointerTracking(el) {
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    const track = (e) => { lastPointer = { clientX: e.clientX, clientY: e.clientY }; };
    window.addEventListener('pointermove', track, { passive: true });
    window.addEventListener('pointerdown', track, { passive: true });
  }
  if (el && typeof el.addEventListener === 'function') {
    el.addEventListener('contextmenu', (e) => e.preventDefault());
  }
}

/** True when Shift is held (p5 keyIsDown; false when unavailable). */
function _shiftHeld() {
  return typeof keyIsDown === 'function' && typeof SHIFT !== 'undefined' && keyIsDown(SHIFT);
}

/** Pointer options forwarded to BrushTool: Shift or right button erase rocks. */
function _pointerOpts(event) {
  return { erase: Boolean(event && (event.shiftKey || event.button === 2)) };
}

// --- Event filter: only delegate when pointer event targets the canvas ---
function _eventOnCanvas(event) {
  return Boolean(event) && event.target === canvasEl;
}

function _insideCanvas(pt) {
  return (
    Boolean(pt) &&
    pt.x >= 0 &&
    pt.x < CONFIG.CANVAS_WIDTH &&
    pt.y >= 0 &&
    pt.y < CONFIG.CANVAS_HEIGHT
  );
}

function mousePressed(event) {
  if (!_eventOnCanvas(event)) return;
  const pt = _toLogicalCoords(event, mouseX, mouseY);
  if (!_insideCanvas(pt)) return;
  brushTool.onPointerDown(pt.x, pt.y, _pointerOpts(event));
}

function mouseDragged(event) {
  if (!_eventOnCanvas(event)) return;
  const pt = _toLogicalCoords(event, mouseX, mouseY);
  if (!_insideCanvas(pt)) return;
  brushTool.onPointerMove(pt.x, pt.y, _pointerOpts(event));
}

function mouseReleased(event) {
  // On release, guard against dangling drags outside canvas boundaries.
  if (!_eventOnCanvas(event)) {
    // Clear any lingering drag state without applying out-of-bounds actions.
    brushTool.isDown = false;
    brushTool.dragStart = null;
    return;
  }
  const pt = _toLogicalCoords(event, mouseX, mouseY);
  brushTool.onPointerUp(pt.x, pt.y);
}
