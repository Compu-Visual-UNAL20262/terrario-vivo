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

  // 5. brush cursor (only while mouse is inside the canvas)
  if (_mouseInsideCanvas()) {
    brushTool.drawCursor(mouseX, mouseY);
  }

  // 6. sync HUD metrics + environmental cell probe under cursor
  uiManager.sync();
  uiManager.updateProbe(mouseX, mouseY);
}

// --- Event filter: only delegate when pointer event targets the canvas ---
function _eventOnCanvas(event) {
  return Boolean(event) && event.target === canvasEl;
}

function _mouseInsideCanvas() {
  return (
    mouseX >= 0 &&
    mouseX < CONFIG.CANVAS_WIDTH &&
    mouseY >= 0 &&
    mouseY < CONFIG.CANVAS_HEIGHT
  );
}

function _shouldHandle(event) {
  return _eventOnCanvas(event) && _mouseInsideCanvas();
}

function mousePressed(event) {
  if (!_shouldHandle(event)) return;
  brushTool.onPointerDown(mouseX, mouseY);
}

function mouseDragged(event) {
  if (!_shouldHandle(event)) return;
  brushTool.onPointerMove(mouseX, mouseY);
}

function mouseReleased(event) {
  // On release, guard against dangling drags outside canvas boundaries.
  if (!_eventOnCanvas(event)) {
    // Clear any lingering drag state without applying out-of-bounds actions.
    brushTool.isDown = false;
    brushTool.dragStart = null;
    return;
  }
  brushTool.onPointerUp(mouseX, mouseY);
}
