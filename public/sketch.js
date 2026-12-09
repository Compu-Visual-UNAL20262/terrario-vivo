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
let faunaSystem = null; // ambient pixel-art fauna (FaunaSystem.js), decorative only
let simEngine;
let brushTool;
let uiManager;

let canvasEl = null; // actual <canvas> node used to filter pointer events
let _realCanvasEl = null; // real canvas created in setup() so VM test mocks still call getBoundingClientRect
let _cachedCanvasRect = null;
let _canvasResizeObserver = null;
// Visual sky band (logical px) drawn ABOVE the 1440x600 world so the stage
// fills the screen proportion. The world is drawn with translate(0, skyExtra);
// physics, scenes and pointer coordinates stay in world space.
let skyExtra = 0;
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
  if (typeof FaunaSystem === 'function') faunaSystem = new FaunaSystem();
  if (faunaSystem) faunaSystem.setEnabled(appState.ambientFaunaEnabled);

  simEngine = new SimulationEngine({
    envGrid,
    appState,
    lsystemEngine,
    turtleRenderer,
    particleSystem
  });

  brushTool = new BrushTool({ envGrid, appState, simEngine, particleSystem });
  uiManager = new UIManager({ appState, simEngine, apiClient });
  appState.subscribe((_state, key) => {
    if (key === 'ambientFaunaEnabled' && faunaSystem) {
      faunaSystem.setEnabled(appState.ambientFaunaEnabled);
    }
  });

  // --- 960x600 canvas mounted inside #canvas-root ---
  const cnv = createCanvas(CONFIG.CANVAS_WIDTH, CONFIG.CANVAS_HEIGHT);
  cnv.parent('canvas-root');
  canvasEl = cnv.elt;
  _realCanvasEl = canvasEl;
  _cachedCanvasRect = null;
  _bindPointerTracking(canvasEl);
  _syncCanvasCssVars();

  pixelDensity(1);
  turtleRenderer.ensureLayer();

  // --- HUD ---
  uiManager.build();
  _setupTheaterMode();
  _setupPixelHud();
  _setupCustomSelects();

  // --- Automatic scene load from URL hash (#scene=...) or query (?s= / ?id=) ---
  let loadedFromHash = false;
  let sharedId = null;
  let galleryId = null;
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
    const params = new URLSearchParams(search);
    sharedId = params.get('s');
    galleryId = params.get('id');
  } catch (e) {
    console.warn('[sketch] no se pudo cargar la escena del hash:', e);
  }

  const loadWelcomeScene = (toastMsg = 'Terrario en vivo: haz clic para plantar o usa Vector [4] para girar el sol', toastKind = 'positive') => {
    simEngine.loadExperiment('canopy_competition');
    // Pre-step a few initial ticks so saplings & ferns are visibly sprouting on frame 1.
    for (let i = 0; i < 4; i++) simEngine.stepOnce();
    uiManager._refreshSpeciesOptions && uiManager._refreshSpeciesOptions();
    uiManager._refreshGrammar && uiManager._refreshGrammar();
    uiManager.showToast && uiManager.showToast(toastMsg, toastKind);
  };

  const applyRemoteScene = (data, label) => {
    if (data && data.ok && data.sceneData && simEngine.importScene(data.sceneData)) {
      uiManager._refreshSpeciesOptions && uiManager._refreshSpeciesOptions();
      uiManager._refreshGrammar && uiManager._refreshGrammar();
      uiManager.showToast && uiManager.showToast(`${label} cargada`, 'positive');
      return true;
    }
    if (data && data.error) console.warn('[sketch] no se pudo cargar la escena:', data.error);
    return false;
  };

  // --- First-run living welcome scene (when opened without #scene=, ?s=, or ?id=) ---
  if (!loadedFromHash && !sharedId && !galleryId) {
    loadWelcomeScene();
  }

  // Fetch ?s=<id> immediately in parallel with health check to avoid sequential round-trips.
  if (!loadedFromHash && sharedId && typeof apiClient.getSharedScene === 'function') {
    apiClient.getSharedScene(sharedId).then((data) => {
      if (!applyRemoteScene(data, 'Escena compartida')) {
        loadWelcomeScene('No se encontró la escena compartida — mostrando terrario inicial', 'warning');
      }
    });
  }

  // --- Backend health probe (non-blocking; graceful degradation) ---
  apiClient.checkHealth().then(() => {
    // Refresh visual availability state of Gallery and AI buttons.
    uiManager.refreshGalleryAvailability && uiManager.refreshGalleryAvailability();
    uiManager.refreshAiAvailability && uiManager.refreshAiAvailability();

    // Automatic load via ?id= (gallery): only if backend is available and no
    // scene was already loaded from #scene= or ?s=.
    if (!loadedFromHash && !sharedId && galleryId) {
      if (!apiClient.isAvailable) {
        loadWelcomeScene('Backend no disponible — mostrando terrario inicial', 'warning');
        return;
      }
      apiClient.getTerrarium(galleryId).then((data) => {
        if (!applyRemoteScene(data, 'Escena de galería')) {
          loadWelcomeScene('No se pudo cargar el terrario — mostrando terrario inicial', 'warning');
        }
      });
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
  if (faunaSystem) faunaSystem.update(dt, _faunaWorld());

  // Strict render order
  if (!envGrid || typeof envGrid.isTerrainCached !== 'function' || !envGrid.isTerrainCached()) {
    background(230, 244, 252); // light sky backdrop matching theme (~#e6f4fc)
  }
  push();
  translate(0, skyExtra); // world space starts below the visual sky band
  envGrid.drawTerrain();                       // 1. terrain (+ sky band at y < 0)
  if (appState.showHeatmap) {                  // 2. optional ecological scanner
    const activeSp = window.Ecosystems?.getSpecies?.(appState.activeSpeciesId);
    envGrid.drawHeatmap({
      mode: appState.heatmapLayer,
      minLight: activeSp?.minLight ?? 0.15,
      showCanvasLegend: !pixelHud.enabled
    });
  }
  simEngine.draw();                            // 3. plants (cached buffer)
  particleSystem.draw();                       // 4. particles
  if (faunaSystem) faunaSystem.draw();         // 4b. ambient fauna

  // 5. brush cursor or inspection reticle (only while the pointer is inside the canvas)
  const pt = _toLogicalCoords(lastPointer, mouseX, mouseY);
  const scannerOnCanvas = Boolean(lastPointer && lastPointer.onCanvas && _insideCanvas(pt));
  if (appState.showHeatmap && scannerOnCanvas) {
    _drawScannerCellReticle(pt.x, pt.y, envGrid.cell);
  }
  if (_insideCanvas(pt)) {
    if (appState && appState.inspectorEnabled) {
      push();
      noFill();
      stroke(26, 26, 26);
      strokeWeight(2);
      circle(pt.x, pt.y, 22);
      stroke(37, 99, 235);
      strokeWeight(1.5);
      line(pt.x - 14, pt.y, pt.x - 7, pt.y);
      line(pt.x + 7, pt.y, pt.x + 14, pt.y);
      line(pt.x, pt.y - 14, pt.x, pt.y - 7);
      line(pt.x, pt.y + 7, pt.x, pt.y + 14);
      pop();
    } else {
      brushTool.drawCursor(pt.x, pt.y, { erase: _shiftHeld() });
    }
  }
  pop();

  // 6. sync HUD metrics + environmental cell probe under cursor
  uiManager.sync();
  uiManager.updateProbe(pt.x, pt.y, scannerOnCanvas);
  if (uiManager.updateScannerProbe) {
    uiManager.updateScannerProbe(pt.x, pt.y, lastPointer, scannerOnCanvas);
  }
}

function _drawScannerCellReticle(px, py, cellSize) {
  const cx = Math.floor(px / cellSize) * cellSize;
  const cy = Math.floor(py / cellSize) * cellSize;
  push();
  noFill();
  stroke(26, 26, 26, 220);
  strokeWeight(2);
  rect(cx, cy, cellSize, cellSize);
  stroke(255, 243, 214, 240);
  strokeWeight(1);
  rect(cx + 0.5, cy + 0.5, cellSize - 1, cellSize - 1);
  pop();
}

// --- Responsive layout hook (Farid): keep style.css in sync with CONFIG ---
function _invalidateCanvasRect() {
  _cachedCanvasRect = null;
}

/** Publishes the logical canvas size to CSS (`--canvas-max-w`, `--canvas-aspect`). */
function _syncCanvasCssVars() {
  _invalidateCanvasRect();
  const root = typeof document !== 'undefined' && document.documentElement;
  if (!root || !root.style || typeof root.style.setProperty !== 'function') return;
  root.style.setProperty('--canvas-max-w', CONFIG.CANVAS_WIDTH + 'px');
  root.style.setProperty('--canvas-aspect', String(CONFIG.CANVAS_WIDTH / (CONFIG.CANVAS_HEIGHT + skyExtra)));
}

// --- Theater / fullscreen mode (Farid) ---------------------------------------
// The terrarium fills the screen; the quick bar floats at the bottom and the HUD
// becomes a hideable floating panel. Pure DOM + CSS classes on <body>:
//   body.is-theater            theater layout active
//   body.theater-hud-open      floating HUD panel visible
//   body.theater-bar-hidden    floating quick bar hidden
// The Fullscreen API is used when available (best effort); browsers without it
// (e.g. iPhone Safari) still get the CSS-only theater layout.
const theater = { active: false, hudOpen: false, barHidden: false, usedFullscreen: false, els: null };

/** Builds the quick-bar toggle, the floating theater dock and the [F] shortcut. */
function _setupTheaterMode() {
  try {
    if (typeof document === 'undefined' || !document.body || typeof document.createElement !== 'function') return;
    const mkBtn = (label, title, onClick) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'hud-btn qb-btn';
      b.innerHTML = label;
      b.title = title;
      b.addEventListener && b.addEventListener('click', onClick);
      return b;
    };

    // Quick-bar entry point.
    const enterBtn = mkBtn('Pantalla completa <kbd>F</kbd>', 'Ver el terrario en pantalla completa [F]', () => toggleTheater());
    enterBtn.classList && enterBtn.classList.add('theater-toggle');
    const bar = document.querySelector ? document.querySelector('.quick-bar') : null;
    if (bar && bar.appendChild) {
      const grp = document.createElement('div');
      grp.className = 'qb-group qb-view';
      grp.appendChild(enterBtn);
      bar.appendChild(grp);
    }

    // Floating dock shown only in theater mode.
    const dock = document.createElement('div');
    dock.className = 'theater-dock';
    dock.setAttribute && dock.setAttribute('role', 'toolbar');
    dock.setAttribute && dock.setAttribute('aria-label', 'Controles de pantalla completa');
    const hudBtn = mkBtn('Panel', 'Mostrar u ocultar el panel de controles', () => _setTheaterHud(!theater.hudOpen));
    const barBtn = mkBtn('Barra', 'Mostrar u ocultar la barra de herramientas', () => _setTheaterBar(!theater.barHidden));
    const exitBtn = mkBtn('Salir <kbd>F</kbd>', 'Salir de pantalla completa [F]', () => toggleTheater(false));
    exitBtn.classList && exitBtn.classList.add('danger');
    [hudBtn, barBtn, exitBtn].forEach((b) => dock.appendChild(b));
    document.body.appendChild(dock);
    theater.els = { enterBtn, hudBtn, barBtn, exitBtn };

    if (typeof window !== 'undefined' && window.addEventListener) {
      window.addEventListener('keydown', _onTheaterKey);
    }
    if (document.addEventListener) {
      document.addEventListener('fullscreenchange', () => {
        if (document.fullscreenElement) {
          theater.usedFullscreen = true;
        } else if (theater.active && theater.usedFullscreen) {
          toggleTheater(false); // user left native fullscreen (Esc / system gesture)
        }
      });
    }
    _syncTheaterUi();
  } catch (e) {
    console.warn('[sketch] modo pantalla completa no disponible:', e);
  }
}

/** Enters/leaves theater mode. @param {boolean} [force] */
function toggleTheater(force) {
  if (pixelHud.enabled) return _toggleNativeFullscreen(); // pixel HUD: [F] = native fullscreen only
  const on = typeof force === 'boolean' ? force : !theater.active;
  if (on === theater.active) return theater.active;
  theater.active = on;
  theater.hudOpen = false;
  theater.barHidden = false;
  if (!on) theater.usedFullscreen = false;
  const de = document.documentElement;
  try {
    if (on && de && de.requestFullscreen && !document.fullscreenElement) {
      const p = de.requestFullscreen({ navigationUI: 'hide' });
      if (p && p.catch) p.catch(() => {}); // denied / unsupported -> CSS-only theater
    } else if (!on && document.fullscreenElement && document.exitFullscreen) {
      const p = document.exitFullscreen();
      if (p && p.catch) p.catch(() => {});
    }
  } catch (_) { /* CSS-only fallback */ }
  _invalidateCanvasRect();
  _syncTheaterUi();
  return theater.active;
}

function _setTheaterHud(open) {
  theater.hudOpen = Boolean(open) && theater.active;
  _syncTheaterUi();
}

function _setTheaterBar(hidden) {
  theater.barHidden = Boolean(hidden) && theater.active;
  _syncTheaterUi();
}

function _syncTheaterUi() {
  const body = document.body;
  if (!body || !body.classList) return;
  body.classList.toggle('is-theater', theater.active);
  body.classList.toggle('theater-hud-open', theater.active && theater.hudOpen);
  body.classList.toggle('theater-bar-hidden', theater.active && theater.barHidden);
  const els = theater.els;
  if (!els) return;
  const press = (b, v) => {
    if (!b) return;
    b.classList && b.classList.toggle('active', v);
    b.setAttribute && b.setAttribute('aria-pressed', String(v));
  };
  press(els.enterBtn, theater.active);
  els.enterBtn.innerHTML = theater.active ? 'Salir <kbd>F</kbd>' : 'Pantalla completa <kbd>F</kbd>';
  press(els.hudBtn, theater.hudOpen);
  press(els.barBtn, !theater.barHidden);
}

/** [F] toggles theater mode; [Esc] leaves it (unless a modal is open). */
function _onTheaterKey(e) {
  if (!e || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
  const t = e.target || {};
  const tag = String(t.tagName || '').toUpperCase();
  const role = typeof t.getAttribute === 'function' ? t.getAttribute('role') : '';
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || t.isContentEditable ||
      role === 'combobox' || role === 'listbox' || role === 'option') return;
  const key = e.key || '';
  if (key === 'f' || key === 'F') {
    if (e.preventDefault) e.preventDefault();
    toggleTheater();
  } else if (key === 'Escape' && theater.active && !theater.usedFullscreen && !_modalOpen()) {
    toggleTheater(false);
  }
}

function _modalOpen() {
  if (!document.querySelectorAll) return false;
  return [...document.querySelectorAll('.ai-overlay, .gallery-overlay, .grammar-editor-modal')].some(
    (el) => el.style && el.style.display !== 'none'
  );
}

// --- Pixel HUD (Farid) -------------------------------------------------------
// Official game-style interface, layered on top of the DOM that UIManager
// already builds. Nothing is rebuilt or removed: existing nodes only get extra
// classes, so every `uiManager.refs.*` reference keeps working. All styling
// hangs off `body.pixel-hud`; if this setup ever fails, the page keeps the
// base responsive layout and the theater mode as a fallback.
const pixelHud = { enabled: false, panelOpen: false, tab: null, skyTimer: null, skyInterval: null, signText: null, speciesWrap: null };
const PIXEL_PANEL_OPEN_MIN_WIDTH = 1200; // panel starts open on wide desktop screens >= 1200 px

function _setupPixelHud() {
  try {
    if (typeof document === 'undefined' || !document.body || typeof document.querySelector !== 'function') return;
    pixelHud.enabled = true;
    document.body.classList.add('pixel-hud');

    // 1. Tag the quick-bar groups so CSS can place them (top / hotbar / corner).
    const refs = (uiManager && uiManager.refs) || {};
    const play = refs.quickPlayBtn;
    const playGrp = play && play.parentNode;
    if (playGrp && playGrp.classList) {
      playGrp.classList.add('qb-playback');
      const [p, s, r] = playGrp.children;
      if (p) p.classList.add('pxl-play');
      if (s) s.classList.add('pxl-step');
      if (r) r.classList.add('pxl-reset');
    }
    const firstTool = Object.values(refs.quickToolButtons || {})[0];
    if (firstTool && firstTool.parentNode && firstTool.parentNode.classList) {
      firstTool.parentNode.classList.add('qb-hotbar');
    }
    // Scanner [H]: a captioned slot under the Gallery in the left column
    // (same look as the Gallery); the floating corner button is the fallback.
    const scan = refs.quickHeatmapBtn;
    const hotbar = firstTool && firstTool.parentNode;
    if (scan && hotbar && typeof hotbar.appendChild === 'function') {
      scan.classList.add('qb-scanner-slot');
      scan.dataset.label = 'Escáner';
      hotbar.appendChild(scan);
    } else if (scan) {
      scan.classList.add('qb-heatmap');
    }

    // 2. Fullscreen joins Pausar / Paso / Resetear at the top. The quick-bar
    //    experiments and PNG groups stay hidden in pixel mode (CSS): experiments
    //    live in the "Jugar" tab while Gallery / Export live in Option 6 [G].
    const fsBtn = theater.els && theater.els.enterBtn;
    if (playGrp && fsBtn) {
      fsBtn.classList.add('pxl-fullscreen');
      playGrp.appendChild(fsBtn);
    }

    // 3. Vertical side tab that opens/closes the panel (overlays the terrarium).
    const tab = document.createElement('button');
    tab.type = 'button';
    tab.className = 'pxl-panel-tab';
    tab.innerHTML = '<span>Panel</span>';
    tab.title = 'Mostrar u ocultar el panel (Ambiente, Observar, Jugar)';
    tab.setAttribute('aria-controls', 'hud-root');
    tab.addEventListener('click', () => _setPixelPanel(!pixelHud.panelOpen));
    document.body.appendChild(tab);
    pixelHud.tab = tab;
    _setPixelPanel(window.innerWidth >= PIXEL_PANEL_OPEN_MIN_WIDTH);

    // 4. Keep the play/pause icon and the page "sky" in sync with the state.
    appState.subscribe((_s, key) => {
      if (key === 'isPaused') _syncPixelPlay();
      if (key === 'activeBiomeId' || key === 'nightMode') _schedulePixelSky();
    });
    if (document.addEventListener) document.addEventListener('fullscreenchange', _syncPixelFullscreenBtn);
    _syncPixelPlay();
    _syncPixelFullscreenBtn();
    _schedulePixelSky();
    // 5. Side panel skin: hanging biome sign, species slots, duplicates hidden.
    _setupPixelPanel();

    // 6. Portrait phones: ask to rotate to landscape.
    _setupRotatePrompt();

    // 7. Grow the canvas with a visual sky band so it fills the screen.
    _applySkyExtension();

    // 8. Tool drawers that slide out of slot 1 (Semilla) and slot 2 (Roca).
    _setupSeedDrawer();
    _setupRockDrawer();

    // 9. Plant inspection and hotbar tools exclude each other.
    _setupInspectorHotbar();
  } catch (e) {
    console.warn('[sketch] HUD pixel no disponible:', e);
  }
}

function _setPixelPanel(open) {
  pixelHud.panelOpen = Boolean(open);
  document.body.classList.toggle('pixel-panel-open', pixelHud.panelOpen);
  if (pixelHud.tab) pixelHud.tab.setAttribute('aria-expanded', String(pixelHud.panelOpen));
  _invalidateCanvasRect();
}

function _syncPixelPlay() {
  const btn = uiManager && uiManager.refs && uiManager.refs.quickPlayBtn;
  if (btn && btn.dataset) btn.dataset.state = appState.isPaused ? 'paused' : 'playing';
}

/** In pixel mode [F] and the panel button only toggle native fullscreen. */
function _toggleNativeFullscreen() {
  const de = document.documentElement;
  try {
    if (!document.fullscreenElement && de && de.requestFullscreen) {
      const p = de.requestFullscreen({ navigationUI: 'hide' });
      if (p && p.catch) p.catch(() => {});
    } else if (document.fullscreenElement && document.exitFullscreen) {
      const p = document.exitFullscreen();
      if (p && p.catch) p.catch(() => {});
    }
  } catch (_) { /* unsupported (e.g. iPhone Safari) */ }
  return Boolean(document.fullscreenElement);
}

function _syncPixelFullscreenBtn() {
  const btn = theater.els && theater.els.enterBtn;
  if (!pixelHud.enabled || !btn) return;
  const on = Boolean(document.fullscreenElement);
  btn.innerHTML = on ? 'Salir de pantalla completa <kbd>F</kbd>' : 'Pantalla completa <kbd>F</kbd>';
  btn.title = on ? 'Salir de pantalla completa [F]' : 'Pantalla completa [F]';
  btn.dataset.state = on ? 'on' : 'off';
  btn.classList.toggle('active', on);
}

/**
 * Paints the page background (the band above/below the 2.4:1 terrarium) with
 * the terrarium's own top-edge sky and bottom-edge ground colors.
 * Sampled on biome change and then once per second, so it follows the
 * day/night cycle and climate presets. Transparent pixels (canvas not drawn
 * yet) are ignored, so the band never turns black.
 */
const PIXEL_SKY_REFRESH_MS = 1000;

function _schedulePixelSky() {
  if (pixelHud.skyTimer) clearTimeout(pixelHud.skyTimer);
  // Sample asynchronously right after the current microtask/frame, without getImageData readbacks.
  pixelHud.skyTimer = setTimeout(_samplePixelSky, 16);
  if (!pixelHud.skyInterval && typeof setInterval === 'function') {
    pixelHud.skyInterval = setInterval(_samplePixelSky, PIXEL_SKY_REFRESH_MS);
  }
}

function _samplePixelSky() {
  try {
    if (typeof document !== 'undefined' && document.hidden) return; // background tab
    if (!envGrid || typeof envGrid.getSkyAndGroundColors !== 'function') return;
    const { sky, ground } = envGrid.getSkyAndGroundColors();
    const style = document.body && document.body.style;
    if (!style || typeof style.setProperty !== 'function') return;
    if (sky && style.getPropertyValue('--pixel-sky') !== sky) style.setProperty('--pixel-sky', sky);
    if (ground && style.getPropertyValue('--pixel-ground') !== ground) style.setProperty('--pixel-ground', ground);
  } catch (_) { /* keep existing sky/ground CSS variables */ }
}

// --- Pixel HUD side panel (Farid) ---------------------------------------------
// Extra nodes only (UIManager's own nodes are never removed): a hanging wooden
// sign with the biome name, an inventory row to pick the species (mirrors the
// species <select>, so AI-generated species appear automatically), `pxl-dup`
// marks on sections already covered by the floating controls, and a CSS
// variable that paints the filled part of every slider.
const PIXEL_SPECIES_ICONS = ['forest_canopy', 'forest_pioneer', 'coral_fan', 'coral_branch', 'arid_cactus', 'arid_lichen'];

function _setupPixelPanel() {
  const hud = document.getElementById('hud-root');
  const refs = (uiManager && uiManager.refs) || {};
  if (!hud) return;

  // Hanging sign above the tabs, doubling as the biome selector (◀ name ▶).
  const sign = document.createElement('div');
  sign.className = 'pxl-sign';
  const mkArrow = (dir, label) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'pxl-sign-arrow';
    b.textContent = dir < 0 ? '◀' : '▶';
    b.title = label;
    b.setAttribute('aria-label', label);
    b.addEventListener('click', () => _cycleBiome(dir));
    return b;
  };
  const signBody = document.createElement('div');
  signBody.className = 'pxl-sign-body';
  const signText = document.createElement('span');
  signText.className = 'pxl-sign-name';
  signText.setAttribute('aria-live', 'polite');
  const signSub = document.createElement('small');
  signSub.className = 'pxl-sign-sub';
  signBody.append(signText, signSub);
  sign.append(mkArrow(-1, 'Bioma anterior'), signBody, mkArrow(1, 'Bioma siguiente'));
  // Sign + tab bar hang together outside the panel (fixed, top-right), tied
  // with short ropes; the panel starts below them (--pxl-hang-bottom).
  const hang = document.createElement('div');
  hang.className = 'pxl-hang';
  const tabsBar = hud.querySelector('.hud-tabs');
  const ropes = document.createElement('div');
  ropes.className = 'pxl-hang-ropes';
  ropes.setAttribute('aria-hidden', 'true');
  const ropeCount = tabsBar ? tabsBar.children.length : 0;
  for (let i = 0; i < ropeCount; i++) ropes.appendChild(document.createElement('span'));
  hang.append(sign);
  if (tabsBar) hang.append(ropes, tabsBar);
  hud.parentNode.insertBefore(hang, hud);
  pixelHud.hang = hang;
  const syncHang = () => {
    const r = hang.getBoundingClientRect();
    document.body.style.setProperty('--pxl-hang-bottom', `${Math.round(r.bottom)}px`);
  };
  if (typeof ResizeObserver === 'function') new ResizeObserver(syncHang).observe(hang);
  window.addEventListener('resize', syncHang);
  syncHang();
  pixelHud.signText = signText;
  pixelHud.signSub = signSub;
  _syncPixelSign();

  // Sections duplicated by the top controls / hotbar (only present if an older
  // UIManager still renders the brush / playback cards).
  const dupAnchors = [
    refs.playBtn,
    Object.values(refs.toolButtons || {})[0]
  ];
  dupAnchors.forEach((el) => {
    const sec = el && el.closest ? el.closest('.hud-section') : null;
    if (sec && !sec.classList.contains('pxl-extras')) sec.classList.add('pxl-dup');
  });

  // Species inventory row right after the species <select> when mounted in DOM.
  const sel = refs.speciesSelect;
  if (sel && sel.parentNode && sel.isConnected) {
    const wrap = document.createElement('div');
    wrap.className = 'pxl-species';
    wrap.setAttribute('role', 'radiogroup');
    wrap.setAttribute('aria-label', 'Especie');
    sel.parentNode.insertBefore(wrap, sel.nextSibling);
    pixelHud.speciesWrap = wrap;
    if (typeof MutationObserver === 'function') {
      new MutationObserver(_buildSpeciesSlots).observe(sel, { childList: true });
    }
    _buildSpeciesSlots();
  }

  // Slider fill (--fill) for the custom wooden range inputs.
  hud.addEventListener('input', (e) => {
    if (e.target && e.target.type === 'range') _syncRangeFill(e.target);
  });
  _syncRangeFills();

  appState.subscribe((_s, key) => {
    if (key === 'activeBiomeId') _syncPixelSign();
    if (key === 'activeSpeciesId') _syncSpeciesSlots();
    _syncRangeFills();
  });
}

function _syncPixelSign() {
  const sel = uiManager && uiManager.refs && uiManager.refs.biomeSelect;
  if (sel && appState.activeBiomeId) sel.value = appState.activeBiomeId; // select may be off-DOM
  const opt = sel && sel.options ? sel.options[sel.selectedIndex] : null;
  if (pixelHud.signText) pixelHud.signText.textContent = opt ? opt.textContent : 'Terrario Vivo';
  if (pixelHud.signSub && sel && sel.options) {
    pixelHud.signSub.textContent = `Bioma ${sel.selectedIndex + 1} de ${sel.options.length}`;
  }
}

/** Switches to the previous (-1) or next (+1) biome from the sign arrows. */
function _cycleBiome(dir) {
  const sel = uiManager && uiManager.refs && uiManager.refs.biomeSelect;
  if (!sel || !sel.options || !sel.options.length) return;
  const n = sel.options.length;
  const cur = Math.max(0, [...sel.options].findIndex((o) => o.value === appState.activeBiomeId));
  const next = sel.options[(cur + dir + n) % n].value;
  if (typeof uiManager.selectBiome === 'function') uiManager.selectBiome(next);
  else { sel.value = next; sel.dispatchEvent(new Event('change')); }
  _syncPixelSign();
}

function _buildSpeciesSlots() {
  const sel = uiManager && uiManager.refs && uiManager.refs.speciesSelect;
  const wrap = pixelHud.speciesWrap;
  if (!sel || !wrap) return;
  wrap.innerHTML = '';
  [...sel.options].forEach((opt) => {
    const id = opt.value;
    const file = PIXEL_SPECIES_ICONS.includes(id) ? `sp_${id}.png` : 'sp_custom.png';
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'pxl-species-slot';
    b.dataset.species = id;
    b.title = opt.textContent;
    b.setAttribute('role', 'radio');
    const icon = document.createElement('span');
    icon.className = 'pxl-species-icon';
    icon.style.setProperty('--icon', `url("./assets/icons/${file}")`);
    const name = document.createElement('span');
    name.className = 'pxl-species-name';
    name.textContent = opt.textContent;
    b.append(icon, name);
    b.addEventListener('click', () => { appState.activeSpeciesId = id; });
    wrap.appendChild(b);
  });
  _syncSpeciesSlots();
}

function _syncSpeciesSlots() {
  const wrap = pixelHud.speciesWrap;
  if (!wrap) return;
  [...wrap.children].forEach((b) => {
    const on = b.dataset.species === appState.activeSpeciesId;
    b.classList.toggle('active', on);
    b.setAttribute('aria-checked', String(on));
  });
}

function _syncRangeFill(input) {
  const min = Number(input.min) || 0;
  const max = Number(input.max) || 1;
  const pct = max > min ? ((Number(input.value) - min) / (max - min)) * 100 : 0;
  input.style.setProperty('--fill', `${Math.max(0, Math.min(100, pct))}%`);
}

function _syncRangeFills() {
  const hud = document.getElementById('hud-root');
  if (hud && hud.querySelectorAll) hud.querySelectorAll('input[type="range"]').forEach(_syncRangeFill);
}

// --- Rotate-to-landscape prompt (Farid) ----------------------------------------
// The 2.4:1 world is tiny on a portrait phone. Pages cannot rotate the screen,
// so: (1) a full-screen prompt asks the user to turn the phone (CSS shows it only
// in portrait on small screens, so it disappears by itself after rotating);
// (2) where the browser allows it (Android Chrome), a button enters fullscreen
// and locks the orientation to landscape; (3) "Seguir en vertical" dismisses it
// for the rest of the session.
const PIXEL_ROTATE_DISMISS_KEY = 'terrario.rotatePromptDismissed';

function _setupRotatePrompt() {
  let dismissed = false;
  try { dismissed = sessionStorage.getItem(PIXEL_ROTATE_DISMISS_KEY) === '1'; } catch (_) { /* storage blocked */ }
  if (dismissed) document.body.classList.add('pxl-rotate-dismissed');

  const box = document.createElement('div');
  box.className = 'pxl-rotate';
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-modal', 'true');
  box.setAttribute('aria-labelledby', 'pxl-rotate-title');

  const phone = document.createElement('div');
  phone.className = 'pxl-rotate-phone';
  phone.setAttribute('aria-hidden', 'true');

  const title = document.createElement('h2');
  title.id = 'pxl-rotate-title';
  title.textContent = 'Gira tu celular';

  const text = document.createElement('p');
  text.textContent = 'El terrario se ve y se juega mejor en horizontal.';

  const actions = document.createElement('div');
  actions.className = 'pxl-rotate-actions';

  const canLock = Boolean(
    typeof screen !== 'undefined' && screen.orientation && typeof screen.orientation.lock === 'function' &&
    document.documentElement && typeof document.documentElement.requestFullscreen === 'function'
  );
  if (canLock) {
    const lockBtn = document.createElement('button');
    lockBtn.type = 'button';
    lockBtn.className = 'pxl-rotate-btn primary';
    lockBtn.textContent = 'Girar a pantalla completa';
    lockBtn.addEventListener('click', _rotateToLandscape);
    actions.appendChild(lockBtn);
  }

  const stayBtn = document.createElement('button');
  stayBtn.type = 'button';
  stayBtn.className = 'pxl-rotate-btn';
  stayBtn.textContent = 'Seguir en vertical';
  stayBtn.addEventListener('click', () => {
    document.body.classList.add('pxl-rotate-dismissed');
    try { sessionStorage.setItem(PIXEL_ROTATE_DISMISS_KEY, '1'); } catch (_) { /* storage blocked */ }
  });
  actions.appendChild(stayBtn);

  box.append(phone, title, text, actions);
  document.body.appendChild(box);
}

/** Fullscreen first (required by browsers), then lock to landscape. */
async function _rotateToLandscape() {
  try {
    if (!document.fullscreenElement) await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
    await screen.orientation.lock('landscape');
  } catch (_) {
    /* unsupported or denied (e.g. iPhone Safari): the prompt stays until the user rotates */
  }
}

// --- Visual sky band (Farid) -------------------------------------------------
// The world is 1440x600 (2.4:1) but screens are rarely that wide. Instead of
// leaving an empty band, the canvas grows upward by `skyExtra` logical px so
// its proportion matches the viewport; EnvironmentGrid paints that band as
// real sky (gradient, sun, clouds, beams, night, weather). Recomputed on
// resize / fullscreen. Capped so portrait screens do not explode the canvas.
const SKY_EXTRA_MAX = 600;

function _computeSkyExtra() {
  if (!pixelHud.enabled || typeof window === 'undefined') return 0;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  if (!(vw > 0 && vh > 0)) return 0;
  const neededH = CONFIG.CANVAS_WIDTH * (vh / vw); // logical height at full width
  return Math.max(0, Math.min(SKY_EXTRA_MAX, Math.round(neededH - CONFIG.CANVAS_HEIGHT)));
}

function _applySkyExtension() {
  const next = _computeSkyExtra();
  if (next === skyExtra && canvasEl && canvasEl.height === CONFIG.CANVAS_HEIGHT + next) return;
  skyExtra = next;
  if (typeof resizeCanvas === 'function') resizeCanvas(CONFIG.CANVAS_WIDTH, CONFIG.CANVAS_HEIGHT + skyExtra);
  if (envGrid && typeof envGrid.setSkyExtension === 'function') envGrid.setSkyExtension(skyExtra);
  _syncCanvasCssVars();
  if (pixelHud.enabled) _schedulePixelSky();
}

let _skyResizeTimer = null;
/** p5 hook: window resized (also fired by entering/leaving fullscreen). */
function windowResized() {
  if (_skyResizeTimer) clearTimeout(_skyResizeTimer);
  _skyResizeTimer = setTimeout(_applySkyExtension, 120);
}

// --- Tool drawers (Semilla [1] & Roca [2]) --------------------------------------
// Selecting slot 1 (Semilla) or slot 2 (Roca) slides a wooden drawer out to the
// right of the slot. Both drawers share the same interaction contract:
//   - opens when its tool becomes active, or toggles when its slot is re-clicked;
//   - picking an option keeps it open so you can inspect/adjust before acting;
//   - closes when clicking anywhere outside (including directly on the canvas,
//     which applies the brush on that same click), switching tool, opening
//     Gallery [G/6], enabling the Inspector, or pressing Esc.
// Both slots also show a corner badge reflecting the active species or rock mode.
const seedDrawer = { el: null, row: null, open: false, justOpened: false };
const rockDrawer = { el: null, row: null, open: false, justOpened: false };

function _speciesIconUrl(id) {
  const file = PIXEL_SPECIES_ICONS.includes(id) ? `sp_${id}.png` : 'sp_custom.png';
  return `url("./assets/icons/${file}")`;
}

function _toolSlot(tool) {
  const refs = (uiManager && uiManager.refs) || {};
  return (refs.quickToolButtons || {})[tool] || null;
}

function _seedSlot() {
  return _toolSlot(CONFIG.TOOLS.SEED);
}

function _rockSlot() {
  return _toolSlot(CONFIG.TOOLS.OBSTACLE);
}

/** Shared positioning, open/close latch, outside-click, resize and keyboard lifecycle for hotbar drawers. */
function _bindToolDrawer(drawer, { tool, slot, bodyClass, onSync }) {
  const place = () => {
    if (!slot || !drawer.el) return;
    const r = slot.getBoundingClientRect();
    drawer.el.style.left = `${Math.round(r.right + 6)}px`;
    drawer.el.style.top = `${Math.round(r.top + r.height / 2)}px`;
  };

  const setOpen = (open) => {
    const want = Boolean(open) && appState.activeTool === tool && !appState.inspectorEnabled;
    if (!drawer.el) return;
    if (want && !drawer.open) {
      drawer.justOpened = true;
      setTimeout(() => { drawer.justOpened = false; }, 0);
    }
    drawer.open = want;
    drawer.el.hidden = !want;
    document.body.classList.toggle(bodyClass, want);
    if (slot) slot.setAttribute('aria-expanded', String(want));
    if (want) place();
  };

  drawer.place = place;
  drawer.setOpen = setOpen;

  // Re-click on the active slot toggles the drawer.
  slot.addEventListener('click', () => {
    if (drawer.justOpened) return; // this same click just activated the tool
    setOpen(!drawer.open);
  });

  // Click outside (including applying on the canvas) closes it.
  document.addEventListener('pointerdown', (e) => {
    if (!drawer.open) return;
    const t = e.target;
    if (drawer.el.contains(t) || slot.contains(t)) return;
    setOpen(false);
  }, true);

  window.addEventListener('keydown', (e) => {
    if (!drawer.open) return;
    if (e.key === 'Escape' || e.code === 'Escape') { setOpen(false); return; }
    const t = e.target;
    const tag = t && t.tagName ? String(t.tagName).toUpperCase() : '';
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (t && t.isContentEditable)) return;
    if (!e.ctrlKey && !e.metaKey && !e.altKey && (e.key === 'g' || e.key === 'G' || e.key === '6')) {
      setOpen(false);
    }
  });
  window.addEventListener('resize', () => { if (drawer.open) place(); });

  appState.subscribe((_s, key) => {
    if (key === 'activeTool') setOpen(appState.activeTool === tool);
    if (key === 'inspectorEnabled' && appState.inspectorEnabled) setOpen(false);
    if (typeof onSync === 'function') onSync(key);
  });

  return { place, setOpen };
}

/**
 * Plant inspection and the hotbar tools are mutually exclusive. While the
 * inspector is on, no hotbar slot looks selected (body.pixel-inspecting) and
 * open tool drawers close; picking any slot (click, Enter, or keys 1-5 / P)
 * turns the inspector off so that tool works right away, even when it is the
 * tool that was already active (that case fires no activeTool change).
 */
function _setupInspectorHotbar() {
  const exitInspector = () => {
    if (appState.inspectorEnabled) appState.inspectorEnabled = false;
  };
  const syncInspecting = () => {
    const on = Boolean(appState.inspectorEnabled);
    document.body.classList.toggle('pixel-inspecting', on);
    if (on) {
      if (seedDrawer.open) _setSeedDrawer(false);
      if (rockDrawer.open) _setRockDrawer(false);
    }
  };

  // Capture phase: runs before the slot's own click handler sets the tool.
  const hotbar = document.querySelector('.qb-hotbar');
  if (hotbar) {
    hotbar.addEventListener('click', (e) => {
      if (e.target && e.target.closest && e.target.closest('.tool-btn')) exitInspector();
    }, true);
  }

  window.addEventListener('keydown', (e) => {
    const t = e.target;
    const tag = t && t.tagName ? String(t.tagName).toUpperCase() : '';
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (t && t.isContentEditable)) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (/^[1-5]$/.test(e.key) || e.key === 'p' || e.key === 'P') exitInspector();
  });

  appState.subscribe((_s, key) => {
    if (key === 'inspectorEnabled') syncInspecting();
    if (key === 'activeTool') exitInspector();
  });
  syncInspecting();
}

function _setupSeedDrawer() {
  const sel = uiManager && uiManager.refs && uiManager.refs.speciesSelect;
  const slot = _seedSlot();
  if (!sel || !slot) return;

  const el = document.createElement('div');
  el.className = 'pxl-tool-drawer pxl-seed-drawer';
  el.setAttribute('role', 'listbox');
  el.setAttribute('aria-label', 'Especies del bioma');
  el.hidden = true;
  const row = document.createElement('div');
  row.className = 'pxl-tool-drawer-row pxl-seed-drawer-row';
  el.appendChild(row);
  document.body.appendChild(el);
  seedDrawer.el = el;
  seedDrawer.row = row;

  if (typeof MutationObserver === 'function') {
    new MutationObserver(_buildSeedDrawer).observe(sel, { childList: true });
    const aiBtn = uiManager.refs.aiSpeciesBtn;
    if (aiBtn) new MutationObserver(_syncSeedDrawerAi).observe(aiBtn, { attributes: true, attributeFilter: ['disabled'] });
  }
  _buildSeedDrawer();

  _bindToolDrawer(seedDrawer, {
    tool: CONFIG.TOOLS.SEED,
    slot,
    bodyClass: 'seed-drawer-open',
    onSync: (key) => { if (key === 'activeSpeciesId') _syncSeedDrawer(); }
  });
  _syncSeedDrawer();
}

function _buildSeedDrawer() {
  const sel = uiManager && uiManager.refs && uiManager.refs.speciesSelect;
  const row = seedDrawer.row;
  if (!sel || !row) return;
  row.innerHTML = '';
  [...sel.options].forEach((opt, i) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'pxl-drawer-slot';
    b.dataset.species = opt.value;
    b.dataset.name = opt.textContent;
    b.title = opt.textContent;
    b.setAttribute('role', 'option');
    b.style.setProperty('--icon', _speciesIconUrl(opt.value));
    b.style.setProperty('--i', String(i)); // staggered slide-in
    b.addEventListener('click', () => { appState.activeSpeciesId = opt.value; });
    row.appendChild(b);
  });
  const add = document.createElement('button');
  add.type = 'button';
  add.className = 'pxl-drawer-slot pxl-drawer-add';
  add.dataset.name = 'Crear especie con IA';
  add.style.setProperty('--icon', 'url("./assets/icons/sp_add.png")');
  add.style.setProperty('--i', String(sel.options.length));
  add.addEventListener('click', () => {
    const aiBtn = uiManager.refs.aiSpeciesBtn;
    if (aiBtn && !aiBtn.disabled) {
      _setSeedDrawer(false);
      aiBtn.click();
    } else if (uiManager.showToast) {
      uiManager.showToast('La IA no está disponible: configura GEMINI_API_KEY u OPENAI_API_KEY', 'info');
    }
  });
  row.appendChild(add);
  _syncSeedDrawerAi();
  _syncSeedDrawer();
  if (seedDrawer.open) _placeSeedDrawer();
}

function _syncSeedDrawerAi() {
  const add = seedDrawer.row && seedDrawer.row.querySelector('.pxl-drawer-add');
  const aiBtn = uiManager && uiManager.refs && uiManager.refs.aiSpeciesBtn;
  if (!add) return;
  const off = !aiBtn || aiBtn.disabled;
  add.classList.toggle('is-disabled', off);
  add.title = off ? 'Crear especie con IA (requiere configurar la IA)' : 'Crear especie con IA';
}

function _syncSeedDrawer() {
  const id = appState.activeSpeciesId;
  if (seedDrawer.row) {
    [...seedDrawer.row.querySelectorAll('[data-species]')].forEach((b) => {
      const on = b.dataset.species === id;
      b.classList.toggle('active', on);
      b.setAttribute('aria-selected', String(on));
    });
  }
  const slot = _seedSlot();
  if (slot && id) slot.style.setProperty('--species-icon', _speciesIconUrl(id));
}

function _setSeedDrawer(open) {
  if (typeof seedDrawer.setOpen === 'function') seedDrawer.setOpen(open);
}

/** Anchors the drawer to the right edge of slot 1, vertically centred on it. */
function _placeSeedDrawer() {
  if (typeof seedDrawer.place === 'function') seedDrawer.place();
}

function _setupRockDrawer() {
  const slot = _rockSlot();
  if (!slot) return;

  const el = document.createElement('div');
  el.className = 'pxl-tool-drawer pxl-rock-drawer';
  el.setAttribute('role', 'toolbar');
  el.setAttribute('aria-label', 'Opciones de roca');
  el.hidden = true;
  const row = document.createElement('div');
  row.className = 'pxl-tool-drawer-row pxl-rock-drawer-row';
  el.appendChild(row);
  document.body.appendChild(el);
  rockDrawer.el = el;
  rockDrawer.row = row;

  const modes = [
    ['place', 'Colocar roca', './assets/icons/tool_rock.png', ''],
    ['erase', 'Eliminar roca', './assets/icons/tool_rock_erase.png', 'pxl-drawer-erase']
  ];
  modes.forEach(([mode, label, icon, extraCls], i) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'pxl-drawer-slot' + (extraCls ? ' ' + extraCls : '');
    b.dataset.rockMode = mode;
    b.dataset.name = label;
    b.title = label;
    b.setAttribute('aria-label', label);
    b.style.setProperty('--icon', `url("${icon}")`);
    b.style.setProperty('--i', String(i));
    b.addEventListener('click', () => { appState.rockMode = mode; });
    row.appendChild(b);
  });

  const sep = document.createElement('span');
  sep.className = 'pxl-drawer-sep';
  sep.setAttribute('aria-hidden', 'true');
  row.appendChild(sep);

  const sizes = [
    [1, 'Brocha chica (30 px)', './assets/icons/rock_size_s.png'],
    [2, 'Brocha media (50 px)', './assets/icons/rock_size_m.png'],
    [3, 'Brocha grande (70 px)', './assets/icons/rock_size_l.png']
  ];
  sizes.forEach(([radius, label, icon], idx) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'pxl-drawer-slot pxl-drawer-size';
    b.dataset.rockRadius = String(radius);
    b.dataset.name = label;
    b.title = label;
    b.setAttribute('aria-label', label);
    b.style.setProperty('--icon', `url("${icon}")`);
    b.style.setProperty('--i', String(modes.length + idx));
    b.addEventListener('click', () => { appState.rockRadius = radius; });
    row.appendChild(b);
  });

  _bindToolDrawer(rockDrawer, {
    tool: CONFIG.TOOLS.OBSTACLE,
    slot,
    bodyClass: 'rock-drawer-open',
    onSync: (key) => {
      if (key === 'rockMode' || key === 'rockRadius') _syncRockDrawer();
    }
  });
  _syncRockDrawer();
}

function _syncRockDrawer() {
  const mode = appState.rockMode === 'erase' ? 'erase' : 'place';
  const radius = Number(appState.rockRadius) || 2;
  if (rockDrawer.row) {
    [...rockDrawer.row.querySelectorAll('[data-rock-mode]')].forEach((b) => {
      const on = b.dataset.rockMode === mode;
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', String(on));
    });
    [...rockDrawer.row.querySelectorAll('[data-rock-radius]')].forEach((b) => {
      const on = Number(b.dataset.rockRadius) === radius;
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', String(on));
    });
  }
  const slot = _rockSlot();
  if (slot) {
    const icon = mode === 'erase'
      ? 'url("./assets/icons/tool_rock_erase.png")'
      : 'url("./assets/icons/tool_rock.png")';
    slot.style.setProperty('--rock-mode-icon', icon);
    slot.dataset.rockMode = mode;
    slot.dataset.rockRadius = String(radius);
  }
}

function _setRockDrawer(open) {
  if (typeof rockDrawer.setOpen === 'function') rockDrawer.setOpen(open);
}

// --- Custom styled dropdowns (.pxl-select) ------------------------------------
// Replaces browser-native <select> popups (OS white/blue menus) with themed
// listbox popovers matching each surface (wood/parchment Pixel HUD, gallery,
// grammar editor, and Neo-Brutalist fallback) while keeping the underlying
// <select> synchronized in the DOM for state, labels, and tests.
const customSelectState = {
  initialized: false,
  seq: 0,
  active: null,
  observer: null,
  typeBuf: '',
  typeTimer: null
};

function _selectContext(sel) {
  if (!sel || typeof sel.closest !== 'function') return 'default';
  if (sel.closest('.gallery-modal')) return 'gallery';
  if (sel.closest('.grammar-editor-modal')) return 'editor';
  if (sel.closest('#hud-root')) return 'hud';
  return 'default';
}

function _closeCustomSelect(restoreFocus) {
  const act = customSelectState.active;
  if (!act) return;
  customSelectState.active = null;
  if (act.menu && act.menu.parentNode) act.menu.parentNode.removeChild(act.menu);
  if (act.ctrl && act.ctrl.trigger) {
    act.ctrl.trigger.setAttribute('aria-expanded', 'false');
    act.ctrl.trigger.removeAttribute('aria-controls');
    act.ctrl.trigger.removeAttribute('aria-activedescendant');
    if (restoreFocus && act.ctrl.trigger.isConnected) act.ctrl.trigger.focus();
  }
}

function _placeCustomSelectMenu(trigger, menu) {
  const r = trigger.getBoundingClientRect();
  const margin = 8;
  const maxW = Math.max(140, Math.min(340, window.innerWidth - margin * 2));
  menu.style.minWidth = `${Math.round(r.width)}px`;
  menu.style.maxWidth = `${Math.round(maxW)}px`;

  const spaceBelow = Math.max(0, window.innerHeight - r.bottom - margin);
  const spaceAbove = Math.max(0, r.top - margin);
  const desiredH = menu.scrollHeight + 4;
  const openUp = spaceBelow < Math.min(desiredH, 180) && spaceAbove > spaceBelow;
  const availH = Math.max(88, Math.min(260, openUp ? spaceAbove : spaceBelow));
  menu.style.maxHeight = `${Math.floor(availH)}px`;

  const mh = menu.offsetHeight;
  const mw = menu.offsetWidth;
  const top = openUp
    ? Math.max(margin, r.top - mh - 4)
    : Math.min(window.innerHeight - mh - margin, r.bottom + 4);
  const left = Math.max(margin, Math.min(r.left, window.innerWidth - mw - margin));
  menu.style.left = `${Math.round(left)}px`;
  menu.style.top = `${Math.round(top)}px`;
  menu.dataset.side = openUp ? 'top' : 'bottom';
}

function _setCustomSelectHighlight(idx) {
  const act = customSelectState.active;
  if (!act || !act.optionEls.length) return;
  const clamped = Math.max(0, Math.min(act.optionEls.length - 1, idx));
  act.optionEls.forEach((el, i) => el.classList.toggle('is-highlighted', i === clamped));
  act.highlightIdx = clamped;
  const target = act.optionEls[clamped];
  if (target) {
    if (act.ctrl && act.ctrl.trigger) act.ctrl.trigger.setAttribute('aria-activedescendant', target.id);
    if (typeof target.scrollIntoView === 'function') target.scrollIntoView({ block: 'nearest' });
  }
}

function _findEnabledOptionIndex(sel, startIdx, step) {
  const opts = sel.options;
  const len = opts ? opts.length : 0;
  if (!len) return -1;
  let i = startIdx;
  while (i >= 0 && i < len) {
    if (!opts[i].disabled) return i;
    i += step;
  }
  return -1;
}

function _commitCustomSelectIndex(ctrl, idx) {
  const opts = ctrl.sel.options;
  if (!opts || idx < 0 || idx >= opts.length || opts[idx].disabled) return;
  const changed = ctrl.sel.selectedIndex !== idx;
  ctrl.sel.selectedIndex = idx;
  ctrl.sync();
  if (changed) ctrl.sel.dispatchEvent(new Event('change', { bubbles: true }));
}

function _populateCustomSelectMenu(act) {
  const { ctrl, menu, menuId } = act;
  const opts = [...(ctrl.sel.options || [])];
  const selectedIdx = ctrl.sel.selectedIndex;
  menu.innerHTML = '';
  act.optionEls = [];

  opts.forEach((opt, i) => {
    const item = document.createElement('div');
    item.id = `${menuId}-opt-${i}`;
    item.className = 'pxl-select-option' + (opt.disabled ? ' is-disabled' : '');
    item.setAttribute('role', 'option');
    item.setAttribute('aria-selected', String(i === selectedIdx));
    if (opt.disabled) item.setAttribute('aria-disabled', 'true');
    item.dataset.value = opt.value;

    const label = document.createElement('span');
    label.className = 'pxl-select-option-label';
    label.textContent = opt.textContent || '';

    const check = document.createElement('span');
    check.className = 'pxl-select-option-check';
    check.setAttribute('aria-hidden', 'true');

    item.append(label, check);
    item.addEventListener('pointerenter', () => {
      if (!opt.disabled) _setCustomSelectHighlight(i);
    });
    item.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (opt.disabled) return;
      _commitCustomSelectIndex(ctrl, i);
      _closeCustomSelect(true);
    });
    menu.appendChild(item);
    act.optionEls.push(item);
  });

  const startIdx = selectedIdx >= 0 && opts[selectedIdx] && !opts[selectedIdx].disabled
    ? selectedIdx
    : _findEnabledOptionIndex(ctrl.sel, 0, 1);
  if (startIdx >= 0) _setCustomSelectHighlight(startIdx);
}

function _openCustomSelect(ctrl) {
  if (!ctrl || !ctrl.sel || !ctrl.sel.isConnected || ctrl.sel.disabled) return;
  if (customSelectState.active && customSelectState.active.ctrl === ctrl) {
    _closeCustomSelect(true);
    return;
  }
  _closeCustomSelect(false);

  const menuId = `pxl-select-menu-${++customSelectState.seq}`;
  const menu = document.createElement('div');
  menu.id = menuId;
  menu.className = 'pxl-select-menu';
  menu.setAttribute('role', 'listbox');
  menu.tabIndex = -1;
  menu.dataset.context = _selectContext(ctrl.sel);

  const ariaLabel = ctrl.trigger.getAttribute('aria-label');
  const ariaLabelledBy = ctrl.trigger.getAttribute('aria-labelledby');
  if (ariaLabel) menu.setAttribute('aria-label', ariaLabel);
  else if (ariaLabelledBy) menu.setAttribute('aria-labelledby', ariaLabelledBy);

  const act = { ctrl, menu, menuId, optionEls: [], highlightIdx: -1 };
  customSelectState.active = act;
  _populateCustomSelectMenu(act);
  document.body.appendChild(menu);

  ctrl.trigger.setAttribute('aria-expanded', 'true');
  ctrl.trigger.setAttribute('aria-controls', menuId);
  _placeCustomSelectMenu(ctrl.trigger, menu);
  if (act.highlightIdx >= 0 && act.optionEls[act.highlightIdx]) {
    act.optionEls[act.highlightIdx].scrollIntoView({ block: 'nearest' });
  }
}

function _wireSelectAccessors(sel, sync) {
  if (typeof HTMLSelectElement === 'undefined') return;
  for (const prop of ['value', 'selectedIndex']) {
    const desc = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, prop);
    if (!desc || !desc.get || !desc.set) continue;
    try {
      Object.defineProperty(sel, prop, {
        configurable: true,
        get() { return desc.get.call(this); },
        set(v) {
          desc.set.call(this, v);
          sync();
        }
      });
    } catch (_) { /* ignore non-configurable environments */ }
  }
}

function _copySelectAccessibleName(sel, trigger) {
  let lbl = null;
  if (sel.id) {
    const safeId = (typeof CSS !== 'undefined' && typeof CSS.escape === 'function')
      ? CSS.escape(sel.id)
      : sel.id.replace(/["\\]/g, '\\$&');
    lbl = document.querySelector(`label[for="${safeId}"]`);
  }
  if (!lbl && typeof sel.closest === 'function') {
    const field = sel.closest('.hud-field');
    if (field) lbl = field.querySelector('label');
  }
  if (lbl) {
    if (!lbl.id) lbl.id = `pxl-select-lbl-${++customSelectState.seq}`;
    trigger.setAttribute('aria-labelledby', lbl.id);
    return;
  }
  const aria = sel.getAttribute('aria-label');
  if (aria) trigger.setAttribute('aria-label', aria);
}

function _matchTypeAheadOption(sel, char, startIdx) {
  if (!char || char.length !== 1) return -1;
  clearTimeout(customSelectState.typeTimer);
  customSelectState.typeBuf += char.toLowerCase();
  customSelectState.typeTimer = setTimeout(() => { customSelectState.typeBuf = ''; }, 600);
  const query = customSelectState.typeBuf;
  const opts = [...(sel.options || [])];
  for (let offset = 0; offset < opts.length; offset++) {
    const i = (startIdx + offset) % opts.length;
    if (opts[i].disabled) continue;
    if ((opts[i].textContent || '').trim().toLowerCase().startsWith(query)) return i;
  }
  return -1;
}

function _enhanceSelect(sel) {
  if (!sel || sel.tagName !== 'SELECT' || !sel.isConnected || !sel.parentNode) return;
  if (sel.dataset && sel.dataset.pxlSelectEnhanced === '1') return;
  if (sel.classList.contains('pxl-select-native')) return;

  sel.dataset.pxlSelectEnhanced = '1';
  const context = _selectContext(sel);
  const wrap = document.createElement('div');
  wrap.className = 'pxl-select' + (sel.classList.contains('gallery-sort') ? ' pxl-select--compact' : '');
  wrap.dataset.context = context;

  const trigger = document.createElement('button');
  trigger.type = 'button';
  trigger.className = 'pxl-select-trigger';
  trigger.setAttribute('role', 'combobox');
  trigger.setAttribute('aria-haspopup', 'listbox');
  trigger.setAttribute('aria-expanded', 'false');

  const valSpan = document.createElement('span');
  valSpan.className = 'pxl-select-value';

  const arrowSpan = document.createElement('span');
  arrowSpan.className = 'pxl-select-arrow';
  arrowSpan.setAttribute('aria-hidden', 'true');

  trigger.append(valSpan, arrowSpan);
  wrap.appendChild(trigger);

  _copySelectAccessibleName(sel, trigger);
  sel.parentNode.insertBefore(wrap, sel.nextSibling);
  sel.classList.add('pxl-select-native');
  sel.tabIndex = -1;
  sel.setAttribute('aria-hidden', 'true');

  const ctrl = { sel, wrap, trigger, valSpan, context, sync: null };
  const sync = () => {
    if (!sel.isConnected) {
      if (customSelectState.active && customSelectState.active.ctrl === ctrl) _closeCustomSelect(false);
      return;
    }
    const nextCtx = _selectContext(sel);
    if (nextCtx !== ctrl.context) {
      ctrl.context = nextCtx;
      wrap.dataset.context = nextCtx;
    }
    const idx = sel.selectedIndex;
    const opt = sel.options && idx >= 0 ? sel.options[idx] : sel.options && sel.options[0];
    valSpan.textContent = opt ? opt.textContent : '';
    trigger.disabled = Boolean(sel.disabled);
    if (customSelectState.active && customSelectState.active.ctrl === ctrl) {
      _populateCustomSelectMenu(customSelectState.active);
      _placeCustomSelectMenu(trigger, customSelectState.active.menu);
    }
  };
  ctrl.sync = sync;

  _wireSelectAccessors(sel, sync);
  if (typeof MutationObserver === 'function') {
    new MutationObserver(sync).observe(sel, { childList: true, subtree: true, attributes: true, characterData: true });
  }
  sel.addEventListener('change', sync);
  sel.addEventListener('focus', () => { if (trigger.isConnected) trigger.focus(); });

  trigger.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    _openCustomSelect(ctrl);
  });

  trigger.addEventListener('keydown', (e) => {
    const isOpen = Boolean(customSelectState.active && customSelectState.active.ctrl === ctrl);
    if (isOpen) return; // handled by capture keydown while menu is open
    const k = e.key || '';
    if (k === 'ArrowDown' || k === 'ArrowUp' || k === 'Enter' || k === ' ') {
      e.preventDefault();
      e.stopPropagation();
      _openCustomSelect(ctrl);
    } else if (!e.ctrlKey && !e.metaKey && !e.altKey && k.length === 1) {
      const start = Math.max(0, sel.selectedIndex + 1);
      const hit = _matchTypeAheadOption(sel, k, start);
      if (hit >= 0) {
        e.preventDefault();
        e.stopPropagation();
        _commitCustomSelectIndex(ctrl, hit);
      }
    }
  });

  sync();
}

function _handleOpenSelectKeyDown(e) {
  const act = customSelectState.active;
  if (!act) return;
  const k = e.key || '';
  const sel = act.ctrl.sel;
  if (!sel || !sel.isConnected) {
    _closeCustomSelect(false);
    return;
  }
  if (k === 'Escape' || e.code === 'Escape') {
    e.preventDefault();
    e.stopPropagation();
    _closeCustomSelect(true);
    return;
  }
  if (k === 'Tab') {
    _closeCustomSelect(false);
    return;
  }
  if (k === 'ArrowDown') {
    e.preventDefault();
    e.stopPropagation();
    const next = _findEnabledOptionIndex(sel, act.highlightIdx + 1, 1);
    if (next >= 0) _setCustomSelectHighlight(next);
    return;
  }
  if (k === 'ArrowUp') {
    e.preventDefault();
    e.stopPropagation();
    const prev = _findEnabledOptionIndex(sel, act.highlightIdx - 1, -1);
    if (prev >= 0) _setCustomSelectHighlight(prev);
    return;
  }
  if (k === 'Home') {
    e.preventDefault();
    e.stopPropagation();
    const first = _findEnabledOptionIndex(sel, 0, 1);
    if (first >= 0) _setCustomSelectHighlight(first);
    return;
  }
  if (k === 'End') {
    e.preventDefault();
    e.stopPropagation();
    const last = _findEnabledOptionIndex(sel, (sel.options ? sel.options.length : 1) - 1, -1);
    if (last >= 0) _setCustomSelectHighlight(last);
    return;
  }
  if (k === 'Enter' || k === ' ') {
    e.preventDefault();
    e.stopPropagation();
    if (act.highlightIdx >= 0) _commitCustomSelectIndex(act.ctrl, act.highlightIdx);
    _closeCustomSelect(true);
    return;
  }
  if (!e.ctrlKey && !e.metaKey && !e.altKey && k.length === 1) {
    const hit = _matchTypeAheadOption(sel, k, Math.max(0, act.highlightIdx + 1));
    if (hit >= 0) {
      e.preventDefault();
      e.stopPropagation();
      _setCustomSelectHighlight(hit);
    }
  }
}

function _setupCustomSelects() {
  if (customSelectState.initialized) return;
  if (typeof document === 'undefined' || !document.body || typeof document.querySelectorAll !== 'function') return;
  customSelectState.initialized = true;

  document.querySelectorAll('select').forEach(_enhanceSelect);

  if (typeof MutationObserver === 'function') {
    customSelectState.observer = new MutationObserver((mutations) => {
      if (customSelectState.active && !customSelectState.active.ctrl.sel.isConnected) {
        _closeCustomSelect(false);
      }
      for (const m of mutations) {
        for (const node of m.addedNodes || []) {
          if (!node || node.nodeType !== 1) continue;
          if (node.tagName === 'SELECT') _enhanceSelect(node);
          else if (typeof node.querySelectorAll === 'function') {
            node.querySelectorAll('select').forEach(_enhanceSelect);
          }
        }
      }
    });
    customSelectState.observer.observe(document.body, { childList: true, subtree: true });
  }

  document.addEventListener('pointerdown', (e) => {
    const act = customSelectState.active;
    if (!act) return;
    const t = e.target;
    if (act.menu.contains(t) || act.ctrl.trigger.contains(t)) return;
    _closeCustomSelect(false);
  }, true);

  window.addEventListener('keydown', _handleOpenSelectKeyDown, true);
  window.addEventListener('resize', () => _closeCustomSelect(false));
  window.addEventListener('scroll', (e) => {
    const act = customSelectState.active;
    if (!act) return;
    if (e.target === act.menu || (e.target && act.menu.contains(e.target))) return;
    if (!act.ctrl.trigger.isConnected) {
      _closeCustomSelect(false);
      return;
    }
    const r = act.ctrl.trigger.getBoundingClientRect();
    if (r.width === 0 || r.height === 0 || r.bottom < 0 || r.top > window.innerHeight) {
      _closeCustomSelect(false);
      return;
    }
    _placeCustomSelectMenu(act.ctrl.trigger, act.menu);
  }, true);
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
  const fallback = { x: fallbackX, y: fallbackY - skyExtra }; // p5 mouse is in canvas pixels
  if (!el || typeof el.getBoundingClientRect !== 'function') return fallback;
  const src = _pointerSource(event);
  if (!src) return fallback;
  let rect;
  if (_realCanvasEl && el === _realCanvasEl) {
    rect = _cachedCanvasRect;
    if (!rect) {
      rect = el.getBoundingClientRect();
      if (rect && rect.width > 0 && rect.height > 0) _cachedCanvasRect = rect;
    }
  } else {
    rect = el.getBoundingClientRect();
  }
  if (!rect || !(rect.width > 0) || !(rect.height > 0)) return fallback;
  return {
    x: (src.clientX - rect.left) * (CONFIG.CANVAS_WIDTH / rect.width),
    y: (src.clientY - rect.top) * ((CONFIG.CANVAS_HEIGHT + skyExtra) / rect.height) - skyExtra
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
    const track = (e) => {
      lastPointer = { clientX: e.clientX, clientY: e.clientY, onCanvas: e.target === canvasEl };
    };
    window.addEventListener('pointermove', track, { passive: true });
    window.addEventListener('pointerdown', track, { passive: true });
    window.addEventListener('resize', _invalidateCanvasRect, { passive: true });
    window.addEventListener('scroll', _invalidateCanvasRect, { passive: true, capture: true });
  }
  if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
    document.addEventListener('fullscreenchange', _invalidateCanvasRect);
  }
  if (typeof ResizeObserver === 'function' && el && typeof el.nodeType === 'number') {
    if (_canvasResizeObserver) _canvasResizeObserver.disconnect();
    _canvasResizeObserver = new ResizeObserver(_invalidateCanvasRect);
    _canvasResizeObserver.observe(el);
  }
  if (el && typeof el.addEventListener === 'function') {
    el.addEventListener('pointerleave', () => {
      if (lastPointer) lastPointer.onCanvas = false;
    });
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

/** Read-only snapshot of the simulation for the ambient fauna. */
function _faunaWorld() {
  const solar = typeof simEngine.getSolarState === 'function' ? simEngine.getSolarState() : null;
  const wind = typeof envGrid.getWindVector === 'function' ? envGrid.getWindVector() : null;
  const flow = typeof envGrid.getAverageWaterFlow === 'function' ? envGrid.getAverageWaterFlow() : null;
  return {
    biomeId: appState.activeBiomeId,
    plants: simEngine.plants,
    climate: appState.activeClimate || 'normal',
    windX: wind ? wind.windX || 0 : 0,
    windY: wind ? wind.windY || 0 : 0,
    isNight: Boolean(appState.diurnalEnabled
      ? solar && solar.isNight
      : appState.nightMode),
    surfaceY: envGrid._surfaceRow() * CONFIG.CELL_SIZE,
    groundAt: _faunaGroundAt,
    flowX: flow ? flow.flowX || 0 : 0,
    flowY: flow ? flow.flowY || 0 : 0
  };
}

/** Walkable top at x: the ground surface, or the top of a rock standing on it. */
function _faunaGroundAt(x) {
  const cols = envGrid.cols;
  const cell = envGrid.cell;
  const cx = Math.max(0, Math.min(cols - 1, Math.floor(x / cell)));
  let row = envGrid._surfaceRow();
  while (row > 0 && envGrid.cells[(row - 1) * cols + cx].isObstacle) row--;
  return row * cell;
}

function mousePressed(event) {
  if (!_eventOnCanvas(event)) return;
  const pt = _toLogicalCoords(event, mouseX, mouseY);
  if (!_insideCanvas(pt)) return;
  if (faunaSystem) faunaSystem.scareAt(pt.x, pt.y); // planting/pruning startles nearby fauna
  if (appState && appState.inspectorEnabled && uiManager) {
    uiManager._selectPlantAt(pt.x, pt.y);
    return;
  }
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
