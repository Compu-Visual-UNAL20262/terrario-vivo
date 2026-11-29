// @owner Ángel
// sketch.js — composición centralizada (DI) y bucle p5.js (modo global).
//
// Este archivo es el ÚNICO punto donde se instancian y cablean las dependencias.
// Se carga el último (ver index.html) y usa las funciones globales de p5:
// setup(), draw(), mousePressed(), mouseDragged(), mouseReleased().

'use strict';

// Referencias a nivel de módulo (globales del script clásico).
let appState;
let apiClient;
let envGrid;
let lsystemEngine;
let turtleRenderer;
let particleSystem;
let simEngine;
let brushTool;
let uiManager;

let canvasEl = null; // nodo <canvas> real, para filtrar eventos
let lastMs = 0;

function setup() {
  // --- Inyección de dependencias (orden de construcción explícito) ---
  appState = new AppState();
  apiClient = new ApiClient(); // mismo origen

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

  brushTool = new BrushTool({ envGrid, appState, simEngine });
  uiManager = new UIManager({ appState, simEngine, apiClient });

  // --- Canvas 960x600 dentro de #canvas-root ---
  const cnv = createCanvas(CONFIG.CANVAS_WIDTH, CONFIG.CANVAS_HEIGHT);
  cnv.parent('canvas-root');
  canvasEl = cnv.elt;

  pixelDensity(1);
  turtleRenderer.ensureLayer();

  // --- HUD ---
  uiManager.build();

  // --- Sondeo de backend (no bloquea; degrada con elegancia) ---
  apiClient.checkHealth().then(() => {
    if (uiManager.refs.galleryStatus) {
      uiManager.refs.galleryStatus.textContent = apiClient.isAvailable
        ? 'Backend conectado.'
        : 'Backend no disponible (modo local). La simulación funciona igual.';
    }
  });

  lastMs = millis();
}

function draw() {
  // dt en segundos, limitado a 0.1 para evitar saltos al cambiar de pestaña.
  const now = millis();
  let dt = (now - lastMs) / 1000;
  lastMs = now;
  if (dt > 0.1) dt = 0.1;

  // Lógica
  simEngine.update(dt);
  particleSystem.update(dt);

  // Render en orden estricto
  background(230, 244, 252); // claro, coherente con el tema (#e6f4fc aprox.)
  envGrid.drawTerrain();                       // 1. terreno
  if (appState.showHeatmap) envGrid.drawHeatmap(); // 2. heatmap opcional
  simEngine.draw();                            // 3. plantas (buffer cacheado)
  particleSystem.draw();                       // 4. partículas

  // 5. cursor del pincel (solo si el ratón está sobre el canvas)
  if (_mouseInsideCanvas()) {
    brushTool.drawCursor(mouseX, mouseY);
  }

  // 6. sincronizar HUD
  uiManager.sync();
}

// --- Filtro de eventos: solo delega cuando el evento es sobre el canvas ---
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
  // En release aceptamos aunque el ratón salga del canvas si hubo un down previo,
  // pero por seguridad solo delegamos si el evento nació en el canvas.
  if (!_eventOnCanvas(event)) {
    // Cierra cualquier arrastre colgante sin aplicar fuera de límites.
    brushTool.isDown = false;
    brushTool.dragStart = null;
    return;
  }
  brushTool.onPointerUp(mouseX, mouseY);
}
