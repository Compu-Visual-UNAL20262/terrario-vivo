// @owner Ariadna
// UIManager — builds and synchronizes the HUD sidebar inside #hud-root (without touching index.html).
// Classic script: exposes `window.UIManager`.
//
// Builds the sidebar HUD in three intent-based tabs:
//   - Ambiente  (tab id 'control'): Sol, Clima, Viento / corriente, Crecimiento
//   - Observar  (tab id 'grammar'): Métricas, Inspector (+ cell probe), Gramática
//   - Jugar     (tab id 'play')   : Retos, Escenas de ejemplo, Guardar y compartir
// Tab ids 'control' / 'grammar' are kept for API/test compatibility.
// Biome / species / AI controls are still built (refs) but not rendered as a
// card: the Pixel HUD exposes them as the biome sign arrows, the seed drawer
// and its "+" slot (sketch.js). Brush and playback cards likewise only keep
// their refs (the quick bar is the visible control).
// Components:
//   - Biome selector (triggers simEngine.reset)
//   - Species selector (2 native species per biome + custom AI species)
//   - AI Species Lab button and modal (Option B)
//   - Live L-System Grammar Inspector + per-tick telemetry badges
//   - Prebuilt ecological experiments
//   - 5 brush tool buttons (SEED, OBSTACLE, FERTILIZER, VECTOR, PRUNE)
//   - Simulation playback controls (Play/Pause, Step, Reset) + Heatmap toggle
//   - AppState parameter sliders (growthSpeed, tropismStrength, nutrientAvailability)
//   - Live metrics panel + real-time Cell Probe
//   - Community Gallery & Scene Export/Share controls (when GALLERY_ENABLED)
//
// DI constructor: new UIManager({ appState, simEngine, apiClient }).

(function (global) {
  'use strict';

  class UIManager {
    constructor({ appState, simEngine, apiClient = null }) {
      this.appState = appState;
      this.simEngine = simEngine;
      this.apiClient = apiClient;
      this.root = document.getElementById('hud-root');
      this.refs = {}; // DOM references updated during live sync
      this._built = false;
      this._activeHudTab = 'control';
      this._tabSections = { control: [], grammar: [], play: [] };
      this._toastTimer = null;
      this._shareCache = { sig: null, url: null };
      this._lastMetricsKey = '';
      this._lastTelemetryKey = '';
      this._lastInspectorKey = '';
      this._lastProbeKey = '';
      this._lastGrammarKey = '';
      this._lastPlayKey = null;
      this._lastEnvSyncKey = '';
      this._lastSpeciesSig = '';
      this._probeSize = null;
      this._onKeyDown = (e) => this.handleKeyDown(e);
      // Live L-System grammar editor panel (Phase B4), decoupled module.
      this._grammarEditor = (typeof window !== 'undefined' && window.GrammarEditor)
        ? new window.GrammarEditor(this)
        : null;
    }

    /** Builds the HUD DOM tree, under-canvas quick dock, and keyboard shortcuts once. */
    build() {
      if (this._built || !this.root) return;
      this.root.innerHTML = '';

      // Sticky 2-tab switcher inside #hud-root so sidebar matches 600px canvas height cleanly.
      this.root.appendChild(this._buildHudTabs());
      this.root.appendChild(this._buildChallengeObjective());

      const SLIDER_TOOLTIPS = {
        growthSpeed: 'Ajusta el ritmo biológico de ticks por segundo sin alterar las reglas ecológicas.',
        tropismStrength: 'Controla cuánto curvan tallos, corales y raíces hacia la luz, corriente o abono.',
        nutrientAvailability: 'Define la regeneración natural de nutrientes en suelo, arena y agua marina.'
      };

      // Built for their refs only (no card): biome sign arrows, seed drawer and its
      // "+" slot mirror these controls in the Pixel HUD (sketch.js).
      this._biomeSelector();
      this._speciesSelector();
      this._aiSpeciesButton();
      this._toolButtons();
      this._simControls();

      // Ambiente — what you change in the world.
      const secSun = this._section('Sol', [
        this._sunCompass(),
        this._diurnalControls()
      ], 'control');
      const secClimate = this._section('Clima', [this._climatePresets()], 'control');
      const secWind = this._section('Viento / corriente', [this._windControls()], 'control');
      const secParams = this._section('Crecimiento', [
        this._slider('growthSpeed', 'Velocidad', 0.25, 2.0, 0.05, SLIDER_TOOLTIPS.growthSpeed),
        this._slider('tropismStrength', 'Tropismo', 0.0, 1.0, 0.05, SLIDER_TOOLTIPS.tropismStrength),
        this._slider('nutrientAvailability', 'Nutrientes', 0.0, 1.0, 0.05, SLIDER_TOOLTIPS.nutrientAvailability)
      ], 'control');

      // Observar — understand what is happening.
      const secMetrics = this._section('Métricas', [this._metricsPanel()], 'grammar');
      const secInspector = this._section('Inspector', [
        this._plantInspector(),
        this._cellProbe()
      ], 'grammar');
      const secGrammar = this._section('Gramática', [this._grammarInspector()], 'grammar');

      // Jugar — challenges, example scenes and sharing.
      const secChallenges = this._section('Retos ecológicos', [this._challengeStrip()], 'play');
      const secExperiments = this._section('Escenas de ejemplo', [this._experimentButtons()], 'play');

      [secSun, secClimate, secWind, secParams, secMetrics, secInspector, secGrammar, secChallenges, secExperiments]
        .forEach((sec) => this.root.appendChild(sec));

      if (CONFIG.FEATURES.GALLERY_ENABLED) {
        const secGallery = this._section('Guardar y compartir', [this._galleryPanel()], 'play');
        this.root.appendChild(secGallery);
      }

      // Build horizontal quick-control bar directly beneath #canvas-root.
      this._buildQuickBar();
      this._ensureToastHost();
      this._ensureScannerLegend();
      this._bindShortcuts();

      // Sync reactive UI controls whenever AppState changes.
      this.appState.subscribe((_s, key) => {
        if (key === 'activeBiomeId') {
          this._clearChallengeObjective();
          this._lastGrammarKey = '';
          this._lastTelemetryKey = '';
          this._lastInspectorKey = '';
          this._refreshSpeciesOptions();
          this._refreshGrammar();
          this._refreshAiModalBiome();
          this._rebuildClimatePresets();
          this._syncScannerLegend();
        }
        if (key === 'activeSpeciesId') {
          this._lastGrammarKey = '';
          this._lastTelemetryKey = '';
          this._syncSpeciesSelect();
          this._refreshGrammar();
          this._syncScannerLegend();
        }
        if (key === 'activeTool') this._syncToolButtons();
        if (key === 'selectedPlantId' || key === 'inspectorEnabled') {
          this._lastInspectorKey = '';
          this._lastTelemetryKey = '';
          this._refreshPlantInspector();
          if (key === 'selectedPlantId') this._refreshGrammar();
        }
        if (key === 'diurnalEnabled' || key === 'solarTime' || key === 'diurnalSpeed' || key === 'activeClimate') {
          this._syncEnvironmentalControls();
          this._syncScannerLegend();
        }
        if (key === 'showHeatmap' || key === 'heatmapLayer') this._syncHeatmapControls();
        if (key === 'isPaused') this._syncPlayButtons();
        if (this.refs.sliders && this.refs.sliders[key] && typeof this.refs.sliders[key]._syncVal === 'function') {
          this.refs.sliders[key]._syncVal();
        }
      });

      this._built = true;
      this.switchHudTab('control');
      this._refreshSpeciesOptions();
      this._syncToolButtons();
      this._syncHeatmapControls();
      this._syncPlayButtons();
      this._refreshGrammar();
      this._syncEnvironmentalControls();
      this._refreshPlantInspector();
      this._refreshChallenges();
      this.refreshAiAvailability();
    }

    // --- DOM Builders ---
    _section(title, children, tabGroup = 'control') {
      const sec = document.createElement('section');
      sec.className = 'hud-section';
      sec.dataset.tabGroup = tabGroup;
      const h = document.createElement('h3');
      h.textContent = title;
      sec.appendChild(h);
      children.forEach((c) => c && sec.appendChild(c));
      if (this._tabSections[tabGroup]) this._tabSections[tabGroup].push(sec);
      return sec;
    }

    /** Builds the 3-tab switcher (Ambiente / Observar / Jugar) at top of #hud-root. */
    _buildHudTabs() {
      const bar = document.createElement('div');
      bar.className = 'hud-tabs';
      const tabs = [
        ['control', 'Ambiente'],
        ['grammar', 'Observar'],
        ['play', 'Jugar']
      ];
      this.refs.hudTabs = {};
      tabs.forEach(([id, label]) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'hud-tab-btn' + (id === this._activeHudTab ? ' active' : '');
        btn.dataset.tab = id;
        btn.textContent = label;
        btn.addEventListener('click', () => this.switchHudTab(id));
        this.refs.hudTabs[id] = btn;
        bar.appendChild(btn);
      });
      return bar;
    }

    _buildChallengeObjective() {
      const objective = document.createElement('div');
      objective.className = 'challenge-objective';
      objective.setAttribute('role', 'status');
      objective.setAttribute('aria-live', 'polite');
      objective.style.display = 'none';
      this.refs.challengeObjective = objective;
      return objective;
    }

    _clearChallengeObjective() {
      this._activeChallenge = null;
      if (this.refs.challengeObjective) {
        this.refs.challengeObjective.textContent = '';
        this.refs.challengeObjective.style.display = 'none';
      }
      const items = this.refs.challengeStrip?.querySelectorAll?.('.challenge-item') || [];
      Array.from(items).forEach((item) => item.classList.remove('active'));
    }

    /** Switches visible sidebar tab while keeping all DOM nodes mounted for live sync. */
    switchHudTab(tabId) {
      if (!this._tabSections[tabId]) return;
      this._activeHudTab = tabId;
      Object.entries(this.refs.hudTabs || {}).forEach(([k, btn]) => {
        btn.classList.toggle('active', k === tabId);
      });
      Object.entries(this._tabSections).forEach(([group, list]) => {
        const hide = group !== tabId;
        list.forEach((sec) => {
          sec.classList.toggle('hud-tab-hidden', hide);
          sec.style.display = hide ? 'none' : '';
        });
      });
      if (tabId === 'grammar' && this._built) {
        this._refreshGrammar();
        this._refreshPlantInspector();
        this.sync();
      }
    }

    /** Builds the horizontal quick-action toolbar mounted right below #canvas-root. */
    _buildQuickBar() {
      const bar = document.createElement('nav');
      bar.id = 'quick-bar';
      bar.className = 'quick-bar';
      bar.setAttribute('aria-label', 'Barra de control rápido');

      // 1. Playback group (Play/Pause, Step, Reset)
      const simGrp = document.createElement('div');
      simGrp.className = 'qb-group';

      const qPlay = document.createElement('button');
      qPlay.type = 'button';
      qPlay.className = 'hud-btn qb-btn positive';
      qPlay.title = 'Pausar o reanudar la simulación [Espacio]';
      qPlay.addEventListener('click', () => {
        this.simEngine.setPaused(!this.appState.isPaused);
        this._syncPlayButtons();
      });
      this.refs.quickPlayBtn = qPlay;

      const qStep = document.createElement('button');
      qStep.type = 'button';
      qStep.className = 'hud-btn qb-btn';
      qStep.textContent = 'Step';
      qStep.title = 'Avanzar exactamente 1 tick biológico';
      qStep.addEventListener('click', () => this.simEngine.stepOnce());

      const qReset = document.createElement('button');
      qReset.type = 'button';
      qReset.className = 'hud-btn qb-btn danger';
      qReset.textContent = 'Reset';
      qReset.title = 'Reiniciar el bioma actual [R]';
      qReset.addEventListener('click', () => this.resetBiome());
      simGrp.append(qPlay, qStep, qReset);

      // 2. Brush selector group (keys 1-5)
      const toolGrp = document.createElement('div');
      toolGrp.className = 'qb-group';
      const quickTools = [
        [CONFIG.TOOLS.SEED, 'Semilla', '1', 'Plantar semilla de la especie activa [1]', 'positive'],
        [CONFIG.TOOLS.OBSTACLE, 'Roca', '2', 'Pintar rocas que bloquean luz y anclan líquenes/corales [2]', 'danger'],
        [CONFIG.TOOLS.FERTILIZER, 'Abono', '3', 'Enriquecer nutrientes del suelo, arena o agua [3]', ''],
        [CONFIG.TOOLS.VECTOR, 'Vector', '4', 'Arrastrar en el canvas para girar el sol o la corriente marina [4]', ''],
        [CONFIG.TOOLS.PRUNE, 'Podar', '5', 'Cortar ramas [5/P] · Shift, clic derecho o segundo corte en tocón para arrancar raíz', 'danger']
      ];
      this.refs.quickToolButtons = {};
      quickTools.forEach(([tool, label, keyHint, tip, variant]) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'hud-btn qb-btn tool-btn' + (variant ? ' ' + variant : '');
        b.innerHTML = `${label} <kbd>${keyHint}</kbd>`;
        b.dataset.tool = tool;
        b.title = tip;
        b.addEventListener('click', () => { this.appState.activeTool = tool; });
        this.refs.quickToolButtons[tool] = b;
        toolGrp.appendChild(b);
      });

      // 3. Ecological Scanner toggle [H]
      const hmBtn = document.createElement('button');
      hmBtn.type = 'button';
      hmBtn.className = 'hud-btn qb-btn';
      hmBtn.innerHTML = 'Escáner <kbd>H</kbd>';
      hmBtn.title = 'Activar o desactivar Escáner Ecológico (luz, nutrientes, flujo y sonda) [H]';
      hmBtn.setAttribute('aria-pressed', String(Boolean(this.appState.showHeatmap)));
      hmBtn.addEventListener('click', () => {
        this.appState.showHeatmap = !this.appState.showHeatmap;
      });
      this.refs.quickHeatmapBtn = hmBtn;

      // 4. Lab capture (grouped so Pixel HUD places it cleanly inside the extras card)
      const capGrp = document.createElement('div');
      capGrp.className = 'qb-group qb-capture';
      const pngBtn = document.createElement('button');
      pngBtn.type = 'button';
      pngBtn.className = 'hud-btn qb-btn';
      pngBtn.textContent = 'PNG';
      pngBtn.title = 'Guardar captura limpia de 1440×600';
      pngBtn.setAttribute('aria-label', 'Guardar captura PNG a 1440 por 600');
      pngBtn.addEventListener('click', () => this._exportPng());
      this.refs.savePngQuickBtn = pngBtn;
      capGrp.appendChild(pngBtn);

      // 5. 1-click Ecological Experiments
      const expGrp = document.createElement('div');
      expGrp.className = 'qb-group qb-experiments';
      const shortLabels = {
        canopy_competition: 'Dosel',
        reef_current: 'Corriente',
        arid_oasis: 'Oasis'
      };
      const list = (global.SimulationEngine && global.SimulationEngine.EXPERIMENTS) || [];
      list.forEach((exp) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'hud-btn qb-btn qb-exp-btn';
        b.dataset.exp = exp.id;
        b.textContent = shortLabels[exp.id] || exp.label;
        b.title = `Cargar experimento: ${exp.label}`;
        b.addEventListener('click', () => this._activateExperiment(exp));
        expGrp.appendChild(b);
      });

      bar.append(simGrp, toolGrp, hmBtn, capGrp, expGrp);

      // Mount directly inside #app-layout (grid-area: dock) when available.
      const layout = document.getElementById('app-layout');
      if (layout && layout.appendChild) {
        layout.appendChild(bar);
      } else if (document.body && document.body.appendChild) {
        document.body.appendChild(bar);
      }
      this.refs.quickBar = bar;
      return bar;
    }

    /** Creates the non-intrusive Neo-Brutalist toast overlay inside #canvas-root. */
    _ensureToastHost() {
      if (this.refs.toastEl) return this.refs.toastEl;
      const toast = document.createElement('div');
      toast.className = 'terrario-toast';
      toast.setAttribute('role', 'status');
      toast.setAttribute('aria-live', 'polite');
      toast.style.display = 'none';
      const canvasRoot = document.getElementById('canvas-root');
      if (canvasRoot && canvasRoot.appendChild) {
        canvasRoot.appendChild(toast);
      } else if (document.body && document.body.appendChild) {
        document.body.appendChild(toast);
      }
      this.refs.toastEl = toast;
      return toast;
    }

    /** Displays a non-intrusive Neo-Brutalist toast notification at bottom of canvas. */
    showToast(message, variant = 'info') {
      const el = this._ensureToastHost();
      if (!el) return;
      const inspectorMessage = 'Modo inspección: haz clic en una planta';
      const inspectorActive = Boolean(this.appState.inspectorEnabled);
      el.textContent = inspectorActive && !String(message).startsWith('Modo inspección')
        ? `${inspectorMessage} · ${message}`
        : message;
      el.className = 'terrario-toast visible ' + variant;
      el.style.display = 'block';
      if (this._toastTimer) clearTimeout(this._toastTimer);
      this._toastTimer = setTimeout(() => {
        this._toastTimer = null;
        if (this.appState.inspectorEnabled) {
          el.textContent = inspectorMessage;
          el.className = 'terrario-toast visible info';
          el.style.display = 'block';
          return;
        }
        el.classList.remove('visible');
        el.style.display = 'none';
      }, 3600);
      if (this._toastTimer && typeof this._toastTimer.unref === 'function') {
        this._toastTimer.unref();
      }
    }

    /** Binds global keyboard shortcuts safely (no-op in headless VMs without window events). */
    _bindShortcuts() {
      if (typeof global.addEventListener === 'function') {
        global.addEventListener('keydown', this._onKeyDown);
      }
    }

    /**
     * Global keyboard shortcut handler (ignored while typing inside form controls):
     *   Space -> Play/Pause | 1-5 / P -> Brushes | H -> Heatmap | R -> Reset | Esc -> Close modals.
     */
    handleKeyDown(e) {
      if (!e) return;
      const key = e.key || '';
      const code = e.code || '';

      if (key === 'Escape' || code === 'Escape') {
        this._closeAiModal();
        this._closeGalleryModal();
        if (this._grammarEditor && typeof this._grammarEditor.close === 'function') {
          this._grammarEditor.close();
        }
        return;
      }

      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const t = e.target;
      if (t) {
        const tag = String(t.tagName || '').toUpperCase();
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || t.isContentEditable) {
          return;
        }
      }

      if (code === 'Space' || key === ' ') {
        if (typeof e.preventDefault === 'function') e.preventDefault();
        this.simEngine.setPaused(!this.appState.isPaused);
        this._syncPlayButtons();
        this.showToast(this.appState.isPaused ? 'Simulación en pausa' : 'Simulación en marcha', 'info');
      } else if (key === '1') {
        this.appState.activeTool = CONFIG.TOOLS.SEED;
      } else if (key === '2') {
        this.appState.activeTool = CONFIG.TOOLS.OBSTACLE;
      } else if (key === '3') {
        this.appState.activeTool = CONFIG.TOOLS.FERTILIZER;
      } else if (key === '4') {
        this.appState.activeTool = CONFIG.TOOLS.VECTOR;
      } else if (key === '5' || key.toLowerCase() === 'p') {
        this.appState.activeTool = CONFIG.TOOLS.PRUNE;
      } else if (key === 'h' || key === 'H') {
        this.appState.showHeatmap = !this.appState.showHeatmap;
        this.showToast(
          this.appState.showHeatmap
            ? 'Escáner ecológico activado — pasa el cursor para medir'
            : 'Escáner ecológico oculto',
          'info'
        );
      } else if (key === 'r' || key === 'R') {
        this.resetBiome();
      }
    }

    /** Escapes untrusted text before inserting into HTML fragments. */
    _escapeHtml(str) {
      return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
    }

    /** Synchronizes species, inspector, and grammar panels after a reset/load. */
    _syncAfterBiomeReset() {
      const list = global.Ecosystems?.getSpeciesByBiome?.(this.appState.activeBiomeId) || [];
      if (list.length && !list.some((sp) => sp.id === this.appState.activeSpeciesId)) {
        this.appState.activeSpeciesId = list[0].id;
      }
      this._lastGrammarKey = '';
      this._lastTelemetryKey = '';
      this._lastInspectorKey = '';
      this._lastMetricsKey = '';
      this._refreshSpeciesOptions();
      this._refreshGrammar();
      this._refreshPlantInspector();
      this._syncScannerLegend();
      this._syncEnvironmentalControls();
    }

    /** Resets the active biome cleanly and clears stale inspector/species state. */
    resetBiome() {
      this._clearChallengeObjective();
      this.simEngine.reset(this.appState.activeBiomeId);
      this._syncAfterBiomeReset();
      this.showToast('Bioma reiniciado', 'info');
    }

    _biomeSelector() {
      const wrap = document.createElement('div');
      wrap.className = 'hud-field';
      const label = document.createElement('label');
      label.textContent = 'Bioma';
      const sel = document.createElement('select');
      (global.Ecosystems?.listBiomes?.() || []).forEach((bid) => {
        const biome = global.Ecosystems.getBiome(bid);
        const opt = document.createElement('option');
        opt.value = bid;
        opt.textContent = biome?.label || bid;
        sel.appendChild(opt);
      });
      sel.value = this.appState.activeBiomeId;
      sel.addEventListener('change', () => this.selectBiome(sel.value));
      this.refs.biomeSelect = sel;
      wrap.append(label, sel);
      return wrap;
    }

    /**
     * Switches to another biome (resets the terrarium). Used by the biome
     * <select> and by the Pixel HUD sign arrows.
     * @param {string} biomeId
     */
    selectBiome(biomeId) {
      if (!biomeId) return;
      this._clearChallengeObjective();
      this.appState.activeBiomeId = biomeId;
      this.simEngine.reset(biomeId);
      if (this.refs.biomeSelect) this.refs.biomeSelect.value = biomeId;
      this._syncAfterBiomeReset();
    }

    _speciesSelector() {
      const wrap = document.createElement('div');
      wrap.className = 'hud-field';
      const label = document.createElement('label');
      label.textContent = 'Especie';
      const sel = document.createElement('select');
      sel.addEventListener('change', () => {
        this.appState.activeSpeciesId = sel.value;
      });
      this.refs.speciesSelect = sel;
      wrap.append(label, sel);
      return wrap;
    }

    _refreshSpeciesOptions() {
      const list = global.Ecosystems?.getSpeciesByBiome?.(this.appState.activeBiomeId) || [];
      if (list.length && !list.some((sp) => sp.id === this.appState.activeSpeciesId)) {
        this.appState.activeSpeciesId = list[0].id;
      }
      const sig = `${this.appState.activeBiomeId}|${Boolean(this.refs.speciesSelect)}|${Boolean(this.refs.grammarSpeciesSelect)}|` +
        list.map((sp) => `${sp.id}:${sp.label || sp.id}`).join('|');
      if (sig !== this._lastSpeciesSig) {
        this._lastSpeciesSig = sig;
        const fillSelect = (sel) => {
          if (!sel) return;
          sel.innerHTML = '';
          list.forEach((sp) => {
            const opt = document.createElement('option');
            opt.value = sp.id;
            opt.textContent = sp.label || sp.id;
            sel.appendChild(opt);
          });
        };
        fillSelect(this.refs.speciesSelect);
        fillSelect(this.refs.grammarSpeciesSelect);
      }
      if (this.refs.biomeSelect && this.refs.biomeSelect.value !== this.appState.activeBiomeId) {
        this.refs.biomeSelect.value = this.appState.activeBiomeId;
      }
      this._syncSpeciesSelect();
    }

    _syncSpeciesSelect() {
      const id = this.appState.activeSpeciesId;
      if (this.refs.speciesSelect && id && this.refs.speciesSelect.value !== id) {
        this.refs.speciesSelect.value = id;
      }
      if (this.refs.grammarSpeciesSelect && id && this.refs.grammarSpeciesSelect.value !== id) {
        this.refs.grammarSpeciesSelect.value = id;
      }
    }

    // ================================================================
    // AI Species Generator (Option B)
    // ================================================================
    _biomeLongLabel(biomeId) {
      return {
        FOREST: 'Bosque Templado',
        CORAL_REEF: 'Arrecife de Coral',
        ARID_CAVE: 'Cueva Árida'
      }[biomeId] || biomeId;
    }

    /** Per-biome inspiration chips (populate the prompt textarea on click). */
    _aiInspirationChips(biomeId) {
      const chips = {
        FOREST: [
          'Árbol llorón de ramas largas que caen suavemente y hojas doradas',
          'Helecho denso y bajo que se abre en abanico hacia la luz',
          'Arbusto espinoso compacto con raíces profundas'
        ],
        CORAL_REEF: [
          'Coral abanico fino que se despliega contra la corriente',
          'Coral ramificado grueso con pólipos brillantes',
          'Coral látigo alto y delgado que ondea con el agua'
        ],
        ARID_CAVE: [
          'Cactus columnar alto con pocas ramas y flor en la punta',
          'Suculenta rastrera que se aferra a la roca',
          'Arbusto del desierto con raíces muy profundas en busca de agua'
        ]
      };
      return chips[biomeId] || chips.FOREST;
    }

    /** Trigger button for the AI Species Lab inside the main card. */
    _aiSpeciesButton() {
      const wrap = document.createElement('div');
      wrap.className = 'hud-field ai-species-field';

      const btn = document.createElement('button');
      btn.className = 'hud-btn ai-species-btn';
      btn.textContent = 'Crear especie con IA';
      btn.addEventListener('click', () => this._openAiModal());
      this.refs.aiSpeciesBtn = btn;

      const note = document.createElement('p');
      note.className = 'hud-note ai-species-note';
      note.textContent = 'Ejecuta "npm run dev" con GEMINI_API_KEY (.env.local / Vercel)';
      this.refs.aiSpeciesNote = note;

      wrap.append(btn, note);
      return wrap;
    }

    /** Enables or disables the AI button based on backend health and aiEnabled flag. */
    refreshAiAvailability() {
      const api = this.apiClient;
      const enabled = Boolean(api && api.isAvailable && api.aiEnabled);
      const { aiSpeciesBtn, aiSpeciesNote } = this.refs;
      if (aiSpeciesBtn) {
        aiSpeciesBtn.disabled = !enabled;
        aiSpeciesBtn.classList.toggle('accent', enabled);
      }
      if (aiSpeciesNote) {
        aiSpeciesNote.style.display = enabled ? 'none' : '';
        if (!enabled) {
          aiSpeciesNote.textContent = api && api.isAvailable
            ? 'Configura GEMINI_API_KEY o OPENAI_API_KEY (.env.local / Vercel)'
            : 'Ejecuta "npm run dev" con GEMINI_API_KEY (.env.local) para usar IA';
        }
      }
    }

    /** Builds the AI Species Lab modal once (hidden by default). */
    _ensureAiModal() {
      if (this.refs.aiModal) return this.refs.aiModal;

      const overlay = document.createElement('div');
      overlay.id = 'ai-species-modal';
      overlay.className = 'ai-overlay';
      overlay.style.display = 'none';
      overlay.addEventListener('click', (e) => {
        if (e.target === overlay) this._closeAiModal();
      });

      const modal = document.createElement('div');
      modal.className = 'ai-modal';
      modal.setAttribute('role', 'dialog');
      modal.setAttribute('aria-modal', 'true');
      modal.setAttribute('aria-label', 'Laboratorio de especies con IA');
      modal.tabIndex = -1;

      const header = document.createElement('div');
      header.className = 'ai-header';
      const title = document.createElement('h2');
      title.className = 'ai-title';
      title.textContent = 'Crear especie con IA';
      const closeBtn = document.createElement('button');
      closeBtn.className = 'ai-close modal-close-x';
      closeBtn.textContent = '';
      closeBtn.setAttribute('aria-label', 'Cerrar');
      closeBtn.addEventListener('click', () => this._closeAiModal());
      header.append(title, closeBtn);

      const body = document.createElement('div');
      body.className = 'ai-body';

      // Target biome badge.
      const biomeTag = document.createElement('div');
      biomeTag.className = 'ai-biome-tag';
      this.refs.aiBiomeTag = biomeTag;

      // Species prompt textarea.
      const taLabel = document.createElement('label');
      taLabel.className = 'ai-label';
      taLabel.textContent = 'Describe la especie que imaginas';
      const textarea = document.createElement('textarea');
      textarea.className = 'ai-textarea';
      textarea.rows = 3;
      textarea.maxLength = 240;
      textarea.placeholder = 'Ej: Árbol llorón de ramas largas que caen suavemente y hojas doradas';
      this.refs.aiTextarea = textarea;

      // Quick inspiration prompt chips.
      const chipsTitle = document.createElement('div');
      chipsTitle.className = 'ai-subtitle';
      chipsTitle.textContent = 'Inspiración rápida';
      const chipsWrap = document.createElement('div');
      chipsWrap.className = 'ai-chips';
      this.refs.aiChips = chipsWrap;

      // Generate action button + status message.
      const genBtn = document.createElement('button');
      genBtn.className = 'hud-btn accent ai-generate';
      genBtn.textContent = 'Generar especie';
      genBtn.addEventListener('click', () => this._submitAiGenerate());
      this.refs.aiGenerateBtn = genBtn;

      const msg = document.createElement('p');
      msg.className = 'ai-state';
      this.refs.aiMsg = msg;

      body.append(biomeTag, taLabel, textarea, chipsTitle, chipsWrap, genBtn, msg);
      modal.append(header, body);
      overlay.appendChild(modal);
      document.body.appendChild(overlay);
      this.refs.aiModal = overlay;
      return overlay;
    }

    _refreshAiModalBiome() {
      const biomeId = this.appState.activeBiomeId;
      if (this.refs.aiBiomeTag) {
        this.refs.aiBiomeTag.textContent = 'Bioma destino: ' + this._biomeLongLabel(biomeId);
      }
      const chipsWrap = this.refs.aiChips;
      if (chipsWrap) {
        chipsWrap.innerHTML = '';
        this._aiInspirationChips(biomeId).forEach((txt) => {
          const chip = document.createElement('button');
          chip.className = 'ai-chip';
          chip.type = 'button';
          chip.textContent = txt;
          chip.addEventListener('click', () => {
            if (this.refs.aiTextarea) this.refs.aiTextarea.value = txt;
          });
          chipsWrap.appendChild(chip);
        });
      }
    }

    _openAiModal() {
      const api = this.apiClient;
      if (!api || !api.isAvailable || !api.aiEnabled) return; // graceful degradation
      this._ensureAiModal().style.display = 'flex';
      const aiModal = this.refs.aiModal?.querySelector?.('.ai-modal');
      if (aiModal?.focus) aiModal.focus();
      if (this.refs.aiMsg) this.refs.aiMsg.textContent = '';
      if (this.refs.aiGenerateBtn) {
        this.refs.aiGenerateBtn.disabled = false;
        this.refs.aiGenerateBtn.textContent = 'Generar especie';
      }
      this._refreshAiModalBiome();
      if (this.refs.aiTextarea && this.refs.aiTextarea.focus) this.refs.aiTextarea.focus();
    }

    _closeAiModal() {
      if (this.refs.aiModal) this.refs.aiModal.style.display = 'none';
    }

    /** Submits the species prompt to the backend, registers the preset, and activates SEED. */
    _submitAiGenerate() {
      const api = this.apiClient;
      const textarea = this.refs.aiTextarea;
      const btn = this.refs.aiGenerateBtn;
      const msg = this.refs.aiMsg;
      if (!api || !textarea) return;

      const prompt = (textarea.value || '').trim();
      if (prompt.length < 3) {
        if (msg) msg.textContent = 'Describe la especie con al menos 3 caracteres.';
        return;
      }
      const biomeId = this.appState.activeBiomeId;

      if (btn) { btn.disabled = true; btn.textContent = 'Sintetizando gramática…'; }
      if (msg) { msg.textContent = ''; msg.classList.remove('error'); }

      api.generateSpecies({ prompt, biomeId }).then((res) => {
        if (btn) { btn.disabled = false; btn.textContent = 'Generar especie'; }
        if (!res || res.ok === false || !res.species) {
          if (msg) {
            msg.classList.add('error');
            msg.textContent = (res && res.error) || 'No se pudo generar la especie.';
          }
          return;
        }
        const species = res.species;
        const ok = global.Ecosystems?.registerCustomSpecies?.(biomeId, species);
        if (!ok) {
          if (msg) { msg.classList.add('error'); msg.textContent = 'La especie no pudo registrarse.'; }
          return;
        }
        // Refresh species dropdown, select the newly created species, and arm SEED tool.
        this._refreshSpeciesOptions();
        this.appState.activeSpeciesId = species.id;
        this._syncSpeciesSelect();
        if ('inspectorEnabled' in this.appState) this.appState.inspectorEnabled = false;
        this.appState.activeTool = CONFIG.TOOLS.SEED;
        this._refreshGrammar();
        this._closeAiModal();
        this.showToast('Especie IA lista: haz clic para plantarla', 'positive');
      });
    }

    // --- Environmental Cell Probe under cursor ---
    _cellProbe() {
      const wrap = document.createElement('div');
      wrap.className = 'hud-probe';
      const title = document.createElement('div');
      title.className = 'probe-title';
      title.textContent = 'Celda bajo el cursor';
      const body = document.createElement('div');
      body.className = 'probe-body';
      body.textContent = 'Mueve el cursor sobre el canvas';
      this.refs.probeBody = body;
      wrap.append(title, body);
      return wrap;
    }

    _readCellSummary(mx, my) {
      const inside = mx >= 0 && mx < CONFIG.CANVAS_WIDTH && my >= 0 && my < CONFIG.CANVAS_HEIGHT;
      if (!inside) return null;
      const env = this.simEngine.envGrid;
      const cell = env.getCellAt(mx, my);
      if (!cell) return null;
      const sp = global.Ecosystems?.getSpecies?.(this.appState.activeSpeciesId);
      const minLight = sp?.minLight ?? 0.15;
      const light = Math.round(Math.max(0, Math.min(1, cell.light)) * 100);
      const nutrients = Math.round(Math.max(0, Math.min(1, cell.nutrients)) * 100);
      const rawSub = cell.isObstacle ? 'ROCK' : cell.substrateType;
      const names = { AIR: 'Aire', SOIL: 'Suelo', SAND: 'Arena', WATER: 'Agua', ROCK: 'Roca', REEF: 'Arrecife' };
      const cx = Math.floor(mx / env.cell);
      const cy = Math.floor(my / env.cell);
      const isWater = cell.substrateType === CONFIG.SUBSTRATES.WATER && !cell.isObstacle;
      const isAir = cell.substrateType === CONFIG.SUBSTRATES.AIR && !cell.isObstacle;
      const flowMag = isWater
        ? Math.hypot(cell.flowX || 0, cell.flowY || 0)
        : (isAir ? Math.hypot(env.windX || 0, env.windY || 0) : 0);
      return {
        cx,
        cy,
        cell,
        rawSub,
        substrateLabel: names[rawSub] || rawSub,
        light,
        nutrients,
        minLightPct: Math.round(minLight * 100),
        shaded: !cell.isAnchorable && !cell.isObstacle && cell.light < minLight,
        isAir,
        isWater,
        flowMag
      };
    }

    /**
     * Updates the Cell Probe readout for the grid cell beneath the pointer.
     * Called every frame from sketch.js with logical coordinates.
     * @param {number} mx @param {number} my @param {boolean} [isOnCanvas=true]
     */
    updateProbe(mx, my, isOnCanvas = true) {
      const host = this.refs.probeBody;
      if (!host) return;
      const inside = Boolean(isOnCanvas) &&
        mx >= 0 && mx < CONFIG.CANVAS_WIDTH && my >= 0 && my < CONFIG.CANVAS_HEIGHT;
      if (!inside) {
        if (this._lastProbeKey === '__outside__') return;
        this._lastProbeKey = '__outside__';
        host.innerHTML = '<span class="probe-empty">Mueve el cursor sobre el canvas</span>';
        return;
      }
      const info = this._readCellSummary(mx, my);
      if (!info) {
        if (this._lastProbeKey === '__empty__') return;
        this._lastProbeKey = '__empty__';
        host.innerHTML = '<span class="probe-empty">—</span>';
        return;
      }
      const key = `${info.cx},${info.cy},${info.rawSub},${info.light},${info.nutrients},${info.shaded},${info.minLightPct}`;
      if (key === this._lastProbeKey) return;
      this._lastProbeKey = key;
      const lightVal = info.shaded ? `${info.light}% (sombra &lt; ${info.minLightPct}%)` : `${info.light}%`;
      host.innerHTML =
        `<div class="probe-row"><span>Sustrato</span><b>${this._escapeHtml(info.substrateLabel)}</b></div>` +
        `<div class="probe-row${info.shaded ? ' is-warn' : ''}"><span>Luz</span><b>${lightVal}</b></div>` +
        `<div class="probe-row"><span>Nutrientes</span><b>${info.nutrients}%</b></div>`;
    }

    _ensureScannerLegend() {
      if (this.refs.scannerLegend) return this.refs.scannerLegend;
      const el = document.createElement('aside');
      el.className = 'pxl-scanner-legend';
      el.setAttribute('role', 'region');
      el.setAttribute('aria-label', 'Leyenda del escáner ecológico');
      el.style.display = 'none';

      const head = document.createElement('div');
      head.className = 'pxl-scanner-head';
      const title = document.createElement('span');
      title.className = 'pxl-scanner-title';
      title.textContent = 'Escáner [H]';

      const tabs = document.createElement('div');
      tabs.className = 'pxl-scanner-layers';
      tabs.setAttribute('role', 'radiogroup');
      tabs.setAttribute('aria-label', 'Capa del escáner');
      this.refs.scannerLayerButtons = {};
      [
        ['all', 'Todo', 'Ver luz arriba y nutrientes abajo'],
        ['light', 'Luz', 'Aislar mapa de luz y sombra'],
        ['nutrients', 'Nutr.', 'Aislar mapa de nutrientes']
      ].forEach(([layer, label, tip]) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'pxl-scanner-layer';
        b.textContent = label;
        b.title = tip;
        b.setAttribute('role', 'radio');
        b.addEventListener('click', () => { this.appState.heatmapLayer = layer; });
        this.refs.scannerLayerButtons[layer] = b;
        tabs.appendChild(b);
      });
      head.append(title, tabs);

      const swatches = document.createElement('div');
      swatches.className = 'pxl-scanner-swatches';
      this.refs.scannerSwatches = swatches;

      const hint = document.createElement('div');
      hint.className = 'pxl-scanner-hint';
      hint.textContent = 'Pasa el cursor para medir · [H] cerrar';

      el.append(head, swatches, hint);
      if (document.body && document.body.appendChild) {
        document.body.appendChild(el);
      }
      this.refs.scannerLegend = el;
      return el;
    }

    _syncScannerLegend() {
      const el = this.refs.scannerLegend;
      if (!el) return;
      const on = Boolean(this.appState.showHeatmap);
      el.style.display = on ? '' : 'none';
      const layer = this.appState.heatmapLayer || 'all';
      Object.entries(this.refs.scannerLayerButtons || {}).forEach(([id, btn]) => {
        const active = id === layer;
        btn.classList?.toggle?.('active', active);
        btn.setAttribute?.('aria-checked', String(active));
      });
      if (!on || !this.refs.scannerSwatches) return;

      const sp = global.Ecosystems?.getSpecies?.(this.appState.activeSpeciesId);
      const minPct = Math.round((sp?.minLight ?? 0.15) * 100);
      const env = this.simEngine.envGrid;
      const isReef = this.appState.activeBiomeId === CONFIG.BIOMES.CORAL_REEF;
      const hasWind = !isReef && Math.hypot(env?.windX || 0, env?.windY || 0) >= 0.05;
      const item = (color, label) =>
        `<div class="pxl-swatch-row"><i style="background:${color}"></i><span>${label}</span></div>`;

      let html = '';
      if (layer !== 'nutrients') {
        html += item('#4338ca', `Sombra crítica (&lt; ${minPct}% luz)`);
        html += item('#3b82f6', 'Penumbra / sombra parcial');
      }
      if (layer !== 'light') {
        html += item('#ef4444', 'Nutrientes bajos (&lt; 28%)');
        html += item('#f59e0b', 'Nutrientes medios (28–64%)');
        html += item('#10b981', 'Zona fértil / abono (&ge; 65%)');
      }
      if (isReef) {
        html += item('#bae6fd', 'Flechas: dirección de corriente');
      } else if (layer !== 'nutrients') {
        html += item('#facc15', hasWind ? 'Flechas: luz solar y viento' : 'Flechas: rayos de luz solar');
      }
      this.refs.scannerSwatches.innerHTML = html;
    }

    _ensureScannerProbe() {
      if (this.refs.scannerProbe) return this.refs.scannerProbe;
      const el = document.createElement('div');
      el.className = 'pxl-scanner-probe';
      el.setAttribute('aria-hidden', 'true');
      el.style.display = 'none';
      if (document.body && document.body.appendChild) {
        document.body.appendChild(el);
      }
      this.refs.scannerProbe = el;
      return el;
    }

    /**
     * Updates the floating cursor probe while the Ecological Scanner (`[H]`) is active.
     * @param {number} mx Logical canvas X
     * @param {number} my Logical canvas Y
     * @param {{ clientX?: number, clientY?: number }|null} [screenPos]
     * @param {boolean} [isOnCanvas=true]
     */
    updateScannerProbe(mx, my, screenPos = null, isOnCanvas = true) {
      const el = this._ensureScannerProbe();
      if (!el) return;
      if (!this.appState.showHeatmap || !isOnCanvas) {
        if (el.style.display !== 'none') el.style.display = 'none';
        this._lastScannerProbeKey = '';
        return;
      }
      const info = this._readCellSummary(mx, my);
      if (!info) {
        if (el.style.display !== 'none') el.style.display = 'none';
        this._lastScannerProbeKey = '';
        return;
      }

      const nutTag = info.nutrients < 28 ? 'bajo' : (info.nutrients < 65 ? 'medio' : 'fértil');
      const flowPct = info.flowMag >= 0.05 ? Math.round(info.flowMag * 100) : 0;
      const key = `${info.cx},${info.cy},${info.rawSub},${info.light},${info.nutrients},${flowPct},${info.shaded}`;
      const contentChanged = key !== this._lastScannerProbeKey;
      if (contentChanged) {
        this._lastScannerProbeKey = key;
        const lightLine = info.shaded
          ? `<div class="pxl-probe-row is-warn"><span>Luz</span><b>${info.light}% · sombra</b></div>`
          : `<div class="pxl-probe-row"><span>Luz</span><b>${info.light}%</b></div>`;
        const nutLine = info.isAir && info.nutrients === 0
          ? ''
          : `<div class="pxl-probe-row"><span>Nutrientes</span><b>${info.nutrients}% · ${nutTag}</b></div>`;
        const flowLine = flowPct > 0
          ? `<div class="pxl-probe-row"><span>${info.isWater ? 'Corriente' : 'Viento'}</span><b>${flowPct}%</b></div>`
          : '';
        el.innerHTML =
          `<div class="pxl-probe-head"><b>${info.substrateLabel}</b><span>(${info.cx}, ${info.cy})</span></div>` +
          lightLine + nutLine + flowLine;
      }

      if (el.style.display !== 'block') el.style.display = 'block';
      if (screenPos && Number.isFinite(screenPos.clientX) && Number.isFinite(screenPos.clientY)) {
        const vw = typeof window !== 'undefined' && window.innerWidth ? window.innerWidth : 1440;
        const vh = typeof window !== 'undefined' && window.innerHeight ? window.innerHeight : 900;
        if (contentChanged || !this._probeSize) {
          this._probeSize = { w: el.offsetWidth || 184, h: el.offsetHeight || 76 };
        }
        const { w, h } = this._probeSize;
        let left = screenPos.clientX + 18;
        let top = screenPos.clientY - h - 10;
        if (left + w + 8 > vw) left = screenPos.clientX - w - 16;
        if (top < 8) top = screenPos.clientY + 18;
        left = Math.max(8, Math.min(vw - w - 8, left));
        top = Math.max(8, Math.min(vh - h - 8, top));
        const leftStr = `${Math.round(left)}px`;
        const topStr = `${Math.round(top)}px`;
        if (el.style.left !== leftStr) el.style.left = leftStr;
        if (el.style.top !== topStr) el.style.top = topStr;
      }
    }

    // --- Live L-System Grammar Inspector ---
    _angleLabel(deg) {
      const d = Math.round(deg);
      if (d < 30) return `${d}° Este`;
      if (d > 150) return `${d}° Oeste`;
      if (d >= 75 && d <= 105) return `${d}° Cenit`;
      return d < 90 ? `${d}° Este` : `${d}° Oeste`;
    }

    _sunCompass() {
      const wrap = document.createElement('div');
      wrap.className = 'hud-field sun-compass';
      const label = document.createElement('label');
      label.textContent = 'Brújula solar';
      const readout = document.createElement('span');
      readout.className = 'slider-val';
      const range = document.createElement('input');
      range.type = 'range';
      range.min = '0';
      range.max = '180';
      range.step = String(CONFIG.DIURNAL?.ANGLE_QUANTUM_DEG || 2);
      const getAngle = () => this.simEngine.envGrid?.getLightAngleDeg?.() ??
        (this.appState.solarTime * 360);
      const angle = getAngle();
      range.value = String(Math.round(angle));
      readout.textContent = this._angleLabel(angle);
      range.addEventListener('input', () => {
        const deg = parseFloat(range.value);
        const env = this.simEngine.envGrid;
        if (env?.setLightAngleDeg) {
          this.simEngine.prepareEnvAction?.();
          env.setLightAngleDeg(deg);
          this.simEngine.recordEnvAction?.(
            'l',
            Math.round(env.lightDirX * 1000) / 1000,
            Math.round(env.lightDirY * 1000) / 1000
          );
        }
        readout.textContent = this._angleLabel(deg);
      });
      this.refs.sunRange = range;
      this.refs.sunReadout = readout;
      label.append(document.createTextNode(' '), readout);
      wrap.append(label, range);
      return wrap;
    }

    _diurnalControls() {
      const wrap = document.createElement('div');
      wrap.className = 'hud-field diurnal-controls';

      // Day/night cycle toggle (checkbox styled as a switch).
      const toggle = document.createElement('label');
      toggle.className = 'hud-check hud-switch';
      toggle.title = 'Activa el ciclo solar completo';
      const text = document.createElement('span');
      text.textContent = 'Ciclo día / noche';
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = this.appState.diurnalEnabled;
      cb.addEventListener('change', () => { this.appState.diurnalEnabled = cb.checked; });
      toggle.append(text, cb);

      // Cycle speed as segmented chips.
      const speedRow = document.createElement('div');
      speedRow.className = 'hud-row';
      const speedLabel = document.createElement('span');
      speedLabel.className = 'hud-row-label';
      speedLabel.textContent = 'Velocidad del día';
      const chips = document.createElement('div');
      chips.className = 'hud-chips';
      chips.setAttribute('role', 'radiogroup');
      chips.setAttribute('aria-label', 'Velocidad del ciclo diurno');
      this.refs.diurnalSpeedButtons = {};
      [['0.25', '¼'], ['0.5', '½'], ['1', '1×'], ['2', '2×'], ['4', '4×']].forEach(([value, label]) => {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'hud-chip';
        chip.textContent = label;
        chip.title = `Ciclo a ${label}`;
        chip.setAttribute('role', 'radio');
        chip.addEventListener('click', () => { this.appState.diurnalSpeed = parseFloat(value); });
        this.refs.diurnalSpeedButtons[value] = chip;
        chips.appendChild(chip);
      });
      speedRow.append(speedLabel, chips);

      this.refs.diurnalCheckbox = cb;
      wrap.append(toggle, speedRow);
      return wrap;
    }

    _windControls() {
      const wrap = document.createElement('div');
      wrap.className = 'hud-field';
      const label = document.createElement('label');
      label.textContent = 'Dirección';
      const readout = document.createElement('span');
      readout.className = 'slider-val';
      const range = document.createElement('input');
      range.type = 'range';
      range.min = '0';
      range.max = '360';
      range.step = '1';
      range.title = 'Dirección de 0° a 360°; conserva la intensidad (o aplica una moderada si está en calma).';
      const vector = this._getEnvironmentalFlowVector();
      range.value = String(this._flowAngle(vector));
      readout.textContent = this._flowAngleLabel(range.value);
      range.addEventListener('input', () => {
        this._applyFlowDirection(parseFloat(range.value));
        this._syncEnvironmentalControls();
      });
      this.refs.windRange = range;
      this.refs.windReadout = readout;
      label.append(document.createTextNode(' '), readout);
      wrap.append(label, range);
      return wrap;
    }

    _getEnvironmentalFlowVector() {
      const env = this.simEngine.envGrid;
      if (env?.biomeId === CONFIG.BIOMES.CORAL_REEF) {
        if (typeof env.getAverageWaterFlow === 'function') {
          const avg = env.getAverageWaterFlow();
          return { x: avg.flowX, y: avg.flowY };
        }
        const waterCell = env.cells?.find((cell) =>
          cell.substrateType === CONFIG.SUBSTRATES.WATER && !cell.isObstacle);
        return { x: waterCell?.flowX || 0, y: waterCell?.flowY || 0 };
      }
      const wind = env?.getWindVector?.() || { windX: 0, windY: 0 };
      return { x: wind.windX, y: wind.windY };
    }

    _flowAngle(vector) {
      const deg = Math.atan2(vector.y, vector.x) * 180 / Math.PI;
      return Math.round((deg + 360) % 360) % 360;
    }

    _flowAngleLabel(degrees) {
      const deg = ((Math.round(Number(degrees)) % 360) + 360) % 360;
      return `${deg}°`;
    }

    _applyFlowDirection(degrees) {
      if (!Number.isFinite(degrees)) return;
      const env = this.simEngine.envGrid;
      if (!env) return;
      const current = this._getEnvironmentalFlowVector();
      const magnitude = Math.hypot(current.x, current.y) || 0.65;
      const radians = degrees * Math.PI / 180;
      const vx = Math.cos(radians) * magnitude;
      const vy = Math.sin(radians) * magnitude;
      this._setEnvironmentalFlowVector(vx, vy);
    }

    _setEnvironmentalFlowVector(x, y) {
      const env = this.simEngine.envGrid;
      if (!env) return;
      this.simEngine.prepareEnvAction?.();
      if (env.biomeId === CONFIG.BIOMES.CORAL_REEF) {
        env.setAllWaterFlow?.(x, y);
        this.simEngine.recordEnvAction?.('c', Math.round(x * 1000) / 1000, Math.round(y * 1000) / 1000);
      } else {
        env.setWindVector?.(x, y);
        const w = env.getWindVector?.() || { windX: x, windY: y };
        this.simEngine.recordEnvAction?.('w', Math.round(w.windX * 1000) / 1000, Math.round(w.windY * 1000) / 1000);
      }
      this._syncScannerLegend();
    }

    _climatePresets() {
      const wrap = document.createElement('div');
      wrap.className = 'hud-tools climate-presets';
      this.refs.climatePresetWrap = wrap;
      this.refs.climateButtons = {};
      this._buildClimateButtons(wrap);
      return wrap;
    }

    /** (Re)populates climate buttons from the active biome's catalog. */
    _buildClimateButtons(wrap) {
      wrap.innerHTML = '';
      this.refs.climateButtons = {};
      const biomeId = this.appState.activeBiomeId;
      const presets = global.Ecosystems?.getClimatesByBiome?.(biomeId) || [];
      presets.forEach((preset) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'hud-btn hud-tile';
        btn.textContent = preset.label;
        btn.title = preset.tip || preset.label;
        btn.dataset.climate = preset.id;
        btn.addEventListener('click', () => this._applyClimatePreset(preset.id));
        this.refs.climateButtons[preset.id] = btn;
        wrap.appendChild(btn);
      });
    }

    /** Refreshes climate buttons after a biome switch (IDs differ per biome). */
    _rebuildClimatePresets() {
      if (this.refs.climatePresetWrap) {
        this._lastEnvSyncKey = '';
        this._buildClimateButtons(this.refs.climatePresetWrap);
        this._syncEnvironmentalControls();
      }
    }

    _applyClimatePreset(id) {
      const biomeId = this.appState.activeBiomeId;
      const env = this.simEngine.envGrid;
      const particles = this.simEngine.particleSystem;

      if (id === 'normal') {
        // Re-applying the active preset toggles it back to normal.
        const active = this.appState.activeClimate;
        if (active && active !== 'normal') this._applyClimatePreset(active);
        return;
      }

      const preset = global.Ecosystems?.getClimate?.(biomeId, id);
      if (!preset) return;

      // Toggle off: clicking the active climate restores the biome's normal state.
      if (this.appState.activeClimate === id) {
        this.appState.activeClimate = 'normal';
        this.appState.nutrientAvailability = 0.7;
        this._setEnvironmentalFlowVector(0, 0);
        env?.setWeatherProfile?.('normal');
        env?.setClimateLightMod?.(1);
        this.showToast('Clima normal restablecido', 'info');
        this._syncEnvironmentalControls();
        return;
      }

      // Apply the preset declaratively (single data-driven path for all biomes).
      this.appState.activeClimate = id;
      this.appState.nutrientAvailability = preset.nutrient;
      const [fx, fy] = preset.flow;
      this._setEnvironmentalFlowVector(fx, fy);
      env?.setWeatherProfile?.(preset.weatherProfile);
      env?.setClimateLightMod?.(preset.lightMod);

      // Optional enrichment zone (ecologically coherent per biome).
      if (preset.fertilize && env) {
        this.simEngine.prepareEnvAction?.();
        if (preset.fertilize === 'center' && env.applyFertilizerCircle) {
          env.applyFertilizerCircle(72, 52, 18);
          this.simEngine.recordEnvAction?.('f', 72, 52, 18);
        } else if (preset.fertilize === 'water-column' && env.applyFertilizerColumn) {
          env.applyFertilizerColumn();
        } else if (preset.fertilize === 'skylight' && env.applyFertilizerSkylight) {
          env.applyFertilizerSkylight();
        }
      }

      particles?.emitClimateBurst?.(preset.particle, biomeId, fx, fy);

      const toastVariant = preset.nutrient >= 0.85 ? 'positive'
        : (preset.nutrient <= 0.3 ? 'warning' : 'info');
      this.showToast(`${preset.label} activado`, toastVariant);
      this._syncEnvironmentalControls();
    }

    _plantInspector() {
      const wrap = document.createElement('div');
      wrap.className = 'plant-inspector';
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'hud-btn';
      btn.textContent = 'Inspeccionar planta';
      btn.title = 'Haz clic en una planta del canvas para seleccionar su biología';
      btn.addEventListener('click', () => {
        this.appState.inspectorEnabled = !this.appState.inspectorEnabled;
        this.showToast(
          this.appState.inspectorEnabled
            ? 'Modo inspección: haz clic en una planta'
            : 'Inspección cerrada',
          'info'
        );
      });
      this.refs.inspectorToggle = btn;
      const card = document.createElement('div');
      card.className = 'plant-inspector-card';
      this.refs.plantInspector = card;
      const uprootBtn = document.createElement('button');
      uprootBtn.type = 'button';
      uprootBtn.className = 'hud-btn danger';
      uprootBtn.textContent = 'Arrancar planta y raíces';
      uprootBtn.title = 'Elimina esta planta por completo (incluyendo tocón y raíces) y devuelve nutrientes al suelo';
      uprootBtn.style.marginTop = '6px';
      uprootBtn.style.width = '100%';
      uprootBtn.style.display = 'none';
      uprootBtn.addEventListener('click', () => {
        const selectedId = this.appState.selectedPlantId;
        const target = (this.simEngine.plants || []).find((p) =>
          p.alive && p.id != null && String(p.id) === String(selectedId));
        if (!target || typeof this.simEngine.uprootPlant !== 'function') return;
        const res = this.simEngine.uprootPlant(target);
        if (res && res.uprooted) {
          this.appState.selectedPlantId = null;
          this._refreshPlantInspector();
          this.showToast(`Planta arrancada (+${res.freedNutrients.toFixed(2)} nutrientes al suelo)`, 'positive');
        }
      });
      this.refs.inspectorUprootBtn = uprootBtn;
      wrap.append(btn, card, uprootBtn);
      return wrap;
    }

    _selectPlantAt(x, y) {
      const plants = this.simEngine.plants || [];
      const distSq = global.SimulationEngine?._pointSegmentDistSq || ((px, py, x1, y1, x2, y2) => {
        const dx = x2 - x1;
        const dy = y2 - y1;
        const len2 = dx * dx + dy * dy;
        let t = len2 > 0 ? ((px - x1) * dx + (py - y1) * dy) / len2 : 0;
        t = Math.max(0, Math.min(1, t));
        const ex = x1 + t * dx - px;
        const ey = y1 + t * dy - py;
        return ex * ex + ey * ey;
      });
      const maxHitDistSq = 64 * 64;
      let nearest = null;
      let nearestDistSq = Infinity;
      plants.forEach((plant) => {
        if (!plant || !plant.alive) return;
        const bx = (plant.x || 0) - x;
        const by = (plant.y || 0) - y;
        let d2 = bx * bx + by * by;
        const segs = Array.isArray(plant.segments) ? plant.segments : [];
        for (let i = 0; i < segs.length; i++) {
          const s = segs[i];
          const sd2 = distSq(x, y, s.x1, s.y1, s.x2, s.y2);
          if (sd2 < d2) d2 = sd2;
        }
        if (d2 < nearestDistSq) { nearest = plant; nearestDistSq = d2; }
      });
      if (!nearest || nearestDistSq > maxHitDistSq) {
        this.appState.selectedPlantId = null;
        this._refreshPlantInspector();
        this._refreshTelemetry();
        this.showToast('No se encontró una planta cerca', 'warning');
        return null;
      }
      this.appState.selectedPlantId = nearest.id != null ? String(nearest.id) : null;
      const sp = nearest.speciesId ? global.Ecosystems?.getSpecies?.(nearest.speciesId) : null;
      if (sp && (!sp.biomeId || sp.biomeId === this.appState.activeBiomeId)) {
        this.appState.activeSpeciesId = sp.id;
      }
      this._refreshPlantInspector();
      this._refreshGrammar();
      return nearest;
    }

    _refreshPlantInspector() {
      const card = this.refs.plantInspector;
      if (!card) return;
      if (this.refs.inspectorToggle) {
        this.refs.inspectorToggle.classList.toggle('active', this.appState.inspectorEnabled);
      }
      const selectedId = this.appState.selectedPlantId;
      const plant = (this.simEngine.plants || []).find((p) =>
        p.alive && p.id != null && String(p.id) === String(selectedId));
      if (this.refs.inspectorUprootBtn) {
        this.refs.inspectorUprootBtn.style.display = plant ? '' : 'none';
      }
      if (!plant) {
        if (this._lastInspectorKey === '__empty__') return;
        this._lastInspectorKey = '__empty__';
        card.textContent = 'Selecciona una planta con el modo de inspección.';
        return;
      }
      const segs = plant.segments || [];
      const shootSegments = segs.filter((s) => !s.isRoot).length;
      const rootSegments = segs.filter((s) => s.isRoot).length;
      const ratio = shootSegments
        ? (plant.maxRootDepth > 0 ? (rootSegments / shootSegments).toFixed(2) : '0.00 (sin raíz)')
        : '—';
      const apices = plant.apices || [];
      const active = apices.filter((a) => a.state === 'ACTIVE').length;
      const dormant = apices.filter((a) => a.state === 'DORMANT').length;
      const inhibited = apices.filter((a) => a.state === 'INHIBITED' || a.auxinSuppressed).length;
      let leafTotal = 0;
      let leafAttached = 0;
      if (plant.preset?.terminal === 'leaf') {
        for (const s of segs) {
          if (s.isRoot) continue;
          const lb = s.leafBearing ?? (plant.speciesId === 'forest_pioneer' || s.depth >= 3 || s.isTerminal);
          if (lb) {
            leafTotal += 1;
            if (!s.leafDetached) leafAttached += 1;
          }
        }
      }
      const phase = plant.growing
        ? (active > 0 ? 'Creciendo' : 'Latente')
        : (leafTotal > 0 && leafAttached === 0 ? 'Sin hojas (reposo / riesgo)' : 'Madura');
      const age = Math.max(0, this.simEngine.metrics.tickCount - (plant.bornTick || 0));
      const energy = (plant.energy || 0).toFixed(2);
      const trace = segs.slice(-6).map((s) =>
        s.isRoot ? 'R' : 'F').join(' ');
      const label = plant.preset?.label || plant.speciesId || 'Planta';
      const key = `${plant.id}|${label}|${phase}|${age}|${ratio}|${energy}|${leafAttached}/${leafTotal}/${plant._totalLeafCycles || 0}|${active}/${dormant}/${inhibited}|${trace}`;
      if (key === this._lastInspectorKey) return;
      this._lastInspectorKey = key;
      const foliageLine = leafTotal > 0
        ? `<div>Follaje: ${leafAttached} / ${leafTotal} hojas (ciclos: ${plant._totalLeafCycles || 0})</div>`
        : '';
      card.innerHTML =
        `<b>${this._escapeHtml(label)}</b>` +
        `<div>Estado: ${phase}</div>` +
        `<div>Edad: ${age} ticks</div>` +
        `<div>Raíz / tallo: ${ratio}</div>` +
        `<div>Energía: ${energy} / 1.60</div>` +
        foliageLine +
        `<div>Brotes (activos / dormantes / auxina): ${active} / ${dormant} / ${inhibited}</div>` +
        `<div>Traza: ${trace || '—'}</div>`;
    }

    _challengeStrip() {
      const wrap = document.createElement('div');
      wrap.className = 'challenge-strip';
      this.refs.challengeStrip = wrap;
      wrap.innerHTML =
        '<button type="button" class="challenge-item" data-challenge="fern">Helecho bajo dosel</button>' +
        '<button type="button" class="challenge-item" data-challenge="oasis">Oasis subterráneo</button>' +
        '<button type="button" class="challenge-item" data-challenge="reef">Arrecife en equilibrio</button>';
      this._challengeCompleted = {};
      this._activeChallenge = null;
      Array.from(wrap.children).forEach((btn) => {
        btn.addEventListener('click', () => this._loadChallenge(btn.dataset.challenge));
      });
      return wrap;
    }

    _loadChallenge(id) {
      const map = {
        fern: 'canopy_competition',
        oasis: 'arid_oasis',
        reef: 'reef_current'
      };
      const exp = map[id];
      if (exp) {
        let loaded = this.simEngine.loadExperiment(exp);
        if (!loaded) return false;
        if (id === 'oasis' || id === 'reef') {
          const scene = this.simEngine.exportScene();
          scene.seeds = [];
          loaded = this.simEngine.importScene(scene);
          if (!loaded) return false;
        }
        this._activeChallenge = id;
        this._challengeCompleted[id] = false;
        const waterCell = this.simEngine.envGrid?.cells?.find((cell) =>
          cell.substrateType === CONFIG.SUBSTRATES.WATER && !cell.isObstacle);
        this._challengeBaseline = {
          sunAngleDeg: this.simEngine.envGrid?.getLightAngleDeg?.() ?? 90,
          tickCount: this.simEngine.getMetrics().tickCount,
          plantIds: new Set((this.simEngine.plants || []).map((plant) => plant.id)),
          flowX: waterCell?.flowX || 0,
          flowY: waterCell?.flowY || 0
        };
        this._syncAfterBiomeReset();
        const items = this.refs.challengeStrip?.querySelectorAll?.('.challenge-item') || [];
        Array.from(items).forEach((item) => {
          item.classList.toggle('active', item.dataset.challenge === id);
          if (item.dataset.challenge === id) item.classList.remove('completed');
        });
        const prompts = {
          fern: 'Objetivo: siembra un helecho bajo la copa de un árbol y haz que crezca a su sombra (bosque de dos pisos).',
          oasis: 'Objetivo: siembra un cactus cerca de una bolsa fértil y ayúdalo a desarrollar raíces.',
          reef: 'Objetivo: siembra ambos tipos de coral, cambia la corriente con Vector [4] y hazlos crecer.'
        };
        if (this.refs.challengeObjective) {
          this.refs.challengeObjective.textContent = prompts[id];
          this.refs.challengeObjective.style.display = 'block';
        }
        this.showToast(prompts[id], 'info');
        this._refreshChallenges();
        return true;
      }
      return false;
    }

    _refreshChallenges() {
      const active = this._activeChallenge;
      if (!active || this._challengeCompleted[active]) return;
      const plants = this.simEngine.plants || [];
      const metrics = this.simEngine.getMetrics();
      let complete = false;
      if (active === 'fern') {
        // Two-story forest: a fern the player sowed grows (>= 20 shoots) with a
        // leafy canopy crown overhead (within 40 px sideways, >= 120 px above).
        const shoots = (p) => (p.segments || []).filter((s) => !s.isRoot).length;
        const underCrown = (f) => plants.some((t) =>
          t.speciesId === 'forest_canopy' && t.alive !== false &&
          (t.segments || []).some((s) =>
            !s.isRoot && !s.leafDetached && Math.abs(s.x2 - f.x) <= 40 && s.y2 < f.y - 120));
        complete = metrics.tickCount > this._challengeBaseline.tickCount && plants.some((p) =>
          p.speciesId === 'forest_pioneer' && p.alive !== false &&
          !this._challengeBaseline.plantIds.has(p.id) &&
          shoots(p) >= 20 && underCrown(p));
      } else if (active === 'oasis') {
        complete = plants.some((p) =>
          p.speciesId === 'arid_cactus' &&
          !this._challengeBaseline.plantIds.has(p.id) &&
          (p.rootNodes?.length || 0) >= 3 &&
          p.energy >= 0.8
        );
      } else if (active === 'reef') {
        const waterCell = this.simEngine.envGrid?.cells?.find((cell) =>
          cell.substrateType === CONFIG.SUBSTRATES.WATER && !cell.isObstacle);
        const flowChanged = waterCell && Math.hypot(
          waterCell.flowX - this._challengeBaseline.flowX,
          waterCell.flowY - this._challengeBaseline.flowY
        ) >= 0.2;
        const fan = plants.some((p) =>
          p.speciesId === 'coral_fan' && (p.segments?.length || 0) >= 6
        );
        const branch = plants.some((p) =>
          p.speciesId === 'coral_branch' && (p.segments?.length || 0) >= 6
        );
        complete = Boolean(flowChanged && fan && branch);
      }
      if (!complete) return;

      this._challengeCompleted[active] = true;
      if (this.refs.challengeObjective) {
        this.refs.challengeObjective.textContent = '';
        this.refs.challengeObjective.style.display = 'none';
      }
      const item = this.refs.challengeStrip?.querySelector?.(`[data-challenge="${active}"]`);
      if (item) {
        item.classList.add('completed');
        item.classList.remove('active');
      }
      this.simEngine.particleSystem?.emitConfetti?.();
      this.showToast('¡Reto ecológico completado!', 'positive');
    }

    _syncEnvironmentalControls() {
      const enabled = Boolean(this.appState.diurnalEnabled);
      const speed = Number(this.appState.diurnalSpeed);
      const hasSun = Boolean(this.refs.sunRange && this.simEngine.envGrid?.getLightAngleDeg);
      const deg = hasSun ? this.simEngine.envGrid.getLightAngleDeg() : 0;
      const degRounded = Math.round(deg);
      const hasWind = Boolean(this.refs.windRange);
      const windAngle = hasWind ? this._flowAngle(this._getEnvironmentalFlowVector()) : 0;
      const activeClimate = this.appState.activeClimate || 'normal';
      const hasClim = Boolean(this.refs.climateButtons);
      const hasDiurnal = Boolean(this.refs.diurnalCheckbox);
      const envKey = `${enabled ? 1 : 0}|${speed}|${hasSun ? degRounded : 'x'}|${hasWind ? windAngle : 'x'}|${activeClimate}|${hasClim ? 1 : 0}|${hasDiurnal ? 1 : 0}`;
      if (envKey === this._lastEnvSyncKey) return;
      this._lastEnvSyncKey = envKey;

      if (this.refs.diurnalCheckbox) this.refs.diurnalCheckbox.checked = this.appState.diurnalEnabled;
      if (this.refs.diurnalSpeedButtons) {
        Object.entries(this.refs.diurnalSpeedButtons).forEach(([value, chip]) => {
          const on = Number(value) === speed;
          chip.classList?.toggle?.('active', on);
          chip.setAttribute?.('aria-checked', String(on));
        });
      }
      if (hasSun) {
        const range = this.refs.sunRange;
        range.value = String(degRounded);
        const min = Number(range.min);
        const max = Number(range.max);
        const value = Number(range.value);
        const fill = max > min ? ((value - min) / (max - min)) * 100 : 0;
        if (range.style && typeof range.style.setProperty === 'function') {
          range.style.setProperty('--fill', `${Math.max(0, Math.min(100, fill))}%`);
        }
        if (this.refs.sunReadout) this.refs.sunReadout.textContent = this._angleLabel(deg);
      }
      if (hasWind) {
        const range = this.refs.windRange;
        range.value = String(windAngle);
        const min = Number(range.min);
        const max = Number(range.max);
        const value = Number(range.value);
        const fill = max > min ? ((value - min) / (max - min)) * 100 : 0;
        if (range.style && typeof range.style.setProperty === 'function') {
          range.style.setProperty('--fill', `${Math.max(0, Math.min(100, fill))}%`);
        }
        if (this.refs.windReadout) {
          this.refs.windReadout.textContent = this._flowAngleLabel(windAngle);
        }
      }
      if (this.refs.climateButtons) {
        Object.entries(this.refs.climateButtons).forEach(([id, btn]) => {
          const on = id === activeClimate;
          btn.classList?.toggle?.('active', on);
          btn.setAttribute?.('aria-pressed', String(on));
        });
      }
    }

    /** Captures the full logical canvas at 1440×600 for lab reports. */
    _exportPng() {
      let src = null;
      if (typeof document !== 'undefined' && document.querySelector) {
        src = document.querySelector('#canvas-root canvas');
      }
      if (!src || typeof document.createElement !== 'function') return null;
      try {
        const out = document.createElement('canvas');
        out.width = CONFIG.CANVAS_WIDTH;
        out.height = CONFIG.CANVAS_HEIGHT;
        const ctx = out.getContext && out.getContext('2d');
        // Crop the world (bottom CANVAS_HEIGHT rows): skip the visual sky band.
        const sy = Math.max(0, (src.height || 0) - CONFIG.CANVAS_HEIGHT);
        if (ctx && ctx.drawImage) {
          if (sy > 0) ctx.drawImage(src, 0, sy, src.width, src.height - sy, 0, 0, out.width, out.height);
          else ctx.drawImage(src, 0, 0, out.width, out.height);
        }
        const url = typeof out.toDataURL === 'function'
          ? out.toDataURL('image/png')
          : null;
        if (url && typeof document.createElement === 'function') {
          const link = document.createElement('a');
          link.href = url;
          link.download = `terrario_${this.appState.activeBiomeId}_${Date.now()}.png`;
          if (typeof link.click === 'function') link.click();
        }
        return url;
      } catch (e) {
        console.warn('[UIManager] no se pudo guardar PNG:', e);
        return null;
      }
    }

    _savePng() { return this._exportPng(); }
    _handleSavePng() { return this._exportPng(); }

    /**
     * Exports the current scene as a layered vector SVG (roots / stems /
     * foliage / terminals), styled identically to the canvas via SegmentStyle.
     * Falls back gracefully if the export module is unavailable.
     * @returns {string|null} The SVG string, or null on failure.
     */
    _exportSvg() {
      const SvgExport = (typeof window !== 'undefined' && window.SvgExport) || null;
      const SegmentStyle = (typeof window !== 'undefined' && window.SegmentStyle) || null;
      if (!SvgExport || !SegmentStyle) {
        this.showToast('Exportación SVG no disponible', 'error');
        return null;
      }
      try {
        const plants = (this.simEngine && this.simEngine.plants) || [];
        const svg = SvgExport.buildSvg(plants, {
          width: CONFIG.CANVAS_WIDTH,
          height: CONFIG.CANVAS_HEIGHT,
          segmentStyle: SegmentStyle,
          background: null // transparent, ready to composite into a game/scene
        });
        if (typeof document !== 'undefined' && typeof document.createElement === 'function') {
          const blob = new Blob([svg], { type: 'image/svg+xml' });
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = `terrario_${this.appState.activeBiomeId}_${Date.now()}.svg`;
          if (typeof a.click === 'function') a.click();
          URL.revokeObjectURL(url);
        }
        this.showToast('SVG vectorial exportado', 'success');
        return svg;
      } catch (e) {
        console.warn('[UIManager] no se pudo exportar SVG:', e);
        this.showToast('Error al exportar SVG', 'error');
        return null;
      }
    }

    _grammarInspector() {
      const wrap = document.createElement('div');
      wrap.className = 'hud-grammar';

      const speciesField = document.createElement('div');
      speciesField.className = 'hud-field grammar-species-field';
      const speciesLabel = document.createElement('label');
      speciesLabel.textContent = 'Especie inspeccionada';
      speciesLabel.setAttribute('for', 'hud-grammar-species');
      const speciesSelect = document.createElement('select');
      speciesSelect.id = 'hud-grammar-species';
      speciesSelect.setAttribute('aria-label', 'Especie inspeccionada');
      speciesSelect.addEventListener('change', () => {
        this.appState.activeSpeciesId = speciesSelect.value;
      });
      this.refs.grammarSpeciesSelect = speciesSelect;
      speciesField.append(speciesLabel, speciesSelect);

      const specs = document.createElement('div');
      specs.className = 'grammar-specs';
      this.refs.grammarSpecs = specs;

      const rulesTitle = document.createElement('div');
      rulesTitle.className = 'grammar-subtitle';
      rulesTitle.textContent = 'Reglas de producción';

      const rules = document.createElement('pre');
      rules.className = 'grammar-rules';
      this.refs.grammarRules = rules;

      const legend = document.createElement('div');
      legend.className = 'grammar-legend';
      legend.textContent = 'F trazo · X brote · +/- giro θ · [ ] rama · & caída';

      const teleTitle = document.createElement('div');
      teleTitle.className = 'grammar-subtitle';
      teleTitle.textContent = 'Telemetría del último tick';

      const teleScope = document.createElement('div');
      teleScope.className = 'grammar-tele-scope';
      this.refs.grammarTeleScope = teleScope;

      const badges = document.createElement('div');
      badges.className = 'grammar-badges';
      this.refs.grammarBadges = badges;

      wrap.append(speciesField, specs, rulesTitle, rules, legend, teleTitle, teleScope, badges);
      // Live grammar editor launcher (decoupled GrammarEditor module).
      if (this._grammarEditor) {
        wrap.append(this._grammarEditor.buildButton());
      }
      return wrap;
    }

    /** Maps a species preset to a human-readable Spanish label for its dominant tropism. */
    _dominantTropism(sp) {
      if (!sp) return '—';
      if (sp.flowAlignment === 'perpendicular') return 'Corriente perpendicular';
      if (sp.flowAlignment === 'oblique') return 'Corriente oblicua';
      if ((sp.rootDepth || 0) >= 3) return 'Fototropismo + quimiotropismo (raíz)';
      return 'Fototropismo';
    }

    /** Re-renders the Grammar Inspector panel when the active species or selected plant changes. */
    _refreshGrammar() {
      const sp = global.Ecosystems?.getSpecies?.(this.appState.activeSpeciesId);
      const specs = this.refs.grammarSpecs;
      const rules = this.refs.grammarRules;
      this._syncSpeciesSelect();
      if (!specs || !rules) return;

      if (!sp) {
        this._lastGrammarKey = '';
        specs.innerHTML = '';
        rules.textContent = '—';
        this._refreshTelemetry();
        return;
      }
      const row = (k, v) =>
        `<div class="g-row"><span>${k}</span><b>${v}</b></div>`;
      const maxDepth = sp.maxDepth ?? sp.branchDepth ?? '—';
      const label = sp.label || sp.id;
      const rulesLines = Object.entries(sp.rules || {}).map(([k, v]) => `${k} → ${v}`);
      const rulesText = rulesLines.length ? rulesLines.join('\n') : '(sin reglas)';
      const key = `${sp.id}|${label}|${sp.axiom}|${sp.angle}|${maxDepth}|${sp.rootDepth ?? 0}|${this._dominantTropism(sp)}|${rulesText}`;
      if (key !== this._lastGrammarKey) {
        this._lastGrammarKey = key;
        specs.innerHTML =
          row('Especie', this._escapeHtml(label)) +
          row('Axioma', `<code>${this._escapeHtml(sp.axiom)}</code>`) +
          row('Ángulo θ', `${sp.angle}°`) +
          row('Prof. máx. (Tallo / Raíz)', `${maxDepth} / ${sp.rootDepth ?? 0}`) +
          row('Tropismo dominante', this._dominantTropism(sp));
        rules.textContent = rulesText;
      }
      // Refresh telemetry badges scoped to this species / selected plant.
      this._refreshTelemetry();
    }

    /** Updates per-tick event telemetry badges scoped to the inspected species or selected plant. */
    _refreshTelemetry() {
      const host = this.refs.grammarBadges;
      if (!host) return;
      const speciesId = this.appState.activeSpeciesId;
      const selectedId = this.appState.selectedPlantId;
      const tele = typeof this.simEngine.getTelemetryFor === 'function'
        ? this.simEngine.getTelemetryFor({ speciesId, plantId: selectedId })
        : {
          scope: 'species',
          speciesId,
          plantCount: 0,
          growingCount: 0,
          activeApices: 0,
          dormantApices: 0,
          inhibitedApices: 0,
          stats: (this.simEngine.getMetrics().lastTickStats) || {}
        };
      const stats = tele.stats || {};

      let scopeText = '';
      if (tele.scope === 'plant') {
        scopeText = `Planta inspeccionada (${tele.growing ? 'creciendo' : 'madura'}) · brotes ${tele.activeApices} act / ${tele.dormantApices} dorm / ${tele.inhibitedApices} aux`;
      } else if (tele.plantCount === 0) {
        scopeText = 'Sin ejemplares de esta especie en el terrario';
      } else if (tele.growingCount === 0) {
        scopeText = `${tele.plantCount} ${tele.plantCount === 1 ? 'ejemplar maduro' : 'ejemplares maduros'} (sin crecimiento activo)`;
      } else {
        scopeText = `${tele.growingCount}/${tele.plantCount} creciendo · brotes ${tele.activeApices} act / ${tele.dormantApices} dorm / ${tele.inhibitedApices} aux`;
      }

      const key = `${tele.scope}|${tele.speciesId || ''}|${tele.plantId || ''}|${scopeText}|` +
        `${stats.grown || 0},${stats.branched || 0},${stats.dormantShade || 0},${stats.dormantNutrients || 0},${stats.blocked || 0}`;
      if (key === this._lastTelemetryKey) return;
      this._lastTelemetryKey = key;

      if (this.refs.grammarTeleScope) {
        this.refs.grammarTeleScope.textContent = scopeText;
      }
      const badge = (cls, label, val, tip) =>
        `<span class="g-badge ${cls}" title="${tip}">${label}: <b>${val || 0}</b></span>`;
      host.innerHTML =
        badge('g-grow', 'Crecidos', stats.grown,
          'Segmentos nuevos consolidados al avanzar símbolos F en este tick.') +
        badge('g-grow', 'Bifurcados', stats.branched,
          'Ramas hijas creadas al ejecutar bloques [ ] de la gramática.') +
        badge('g-shade', 'Dormantes (sombra)', stats.dormantShade,
          'Ápices en pausa reversible por poca luz (< minLight); gira el sol con Vector [4] para despertarlos.') +
        badge('g-coral', 'Sin nutrientes', stats.dormantNutrients,
          'Ápices en pausa por falta de energía; aplica Abono [3] sobre el sustrato para reactivarlos.') +
        badge('g-coral', 'Bloqueados', stats.blocked,
          'Brotes detenidos al chocar contra una roca, borde del canvas o sustrato incompatible.');
    }

    /** Loads a curated experiment, syncs UI state, and shows an actionable ecological toast. */
    _activateExperiment(exp) {
      if (!exp) return;
      this._clearChallengeObjective();
      this.simEngine.loadExperiment(exp.id);
      this.appState.activeBiomeId = exp.biomeId;
      this._syncAfterBiomeReset();
      const hints = {
        canopy_competition: 'Experimento cargado: gira el sol con Vector [4] para despertar los helechos',
        reef_current: 'Experimento cargado: arrastra Vector [4] en el agua para orientar los corales',
        arid_oasis: 'Experimento cargado: pulsa [H] Escáner para ver el mapa de nutrientes y las raíces'
      };
      this.showToast(hints[exp.id] || exp.label, 'positive');
    }

    // --- Prebuilt ecological experiments ---
    _experimentButtons() {
      const wrap = document.createElement('div');
      wrap.className = 'hud-tools hud-experiments';
      const list = (global.SimulationEngine && global.SimulationEngine.EXPERIMENTS) || [];
      const shortLabels = {
        canopy_competition: 'Dosel',
        reef_current: 'Corriente',
        arid_oasis: 'Oasis'
      };
      list.forEach((exp) => {
        const b = document.createElement('button');
        b.className = 'hud-btn hud-tile';
        b.dataset.exp = exp.id;
        b.textContent = shortLabels[exp.id] || exp.label;
        b.title = `Cargar escena: ${exp.label}`;
        b.addEventListener('click', () => this._activateExperiment(exp));
        wrap.appendChild(b);
      });
      return wrap;
    }

    _toolButtons() {
      const wrap = document.createElement('div');
      wrap.className = 'hud-tools';
      const tools = [
        [CONFIG.TOOLS.SEED, 'Semilla', 'positive', 'Plantar semilla de la especie activa [1]'],
        [CONFIG.TOOLS.OBSTACLE, 'Obstáculo', 'danger', 'Pintar rocas que proyectan sombra [2]'],
        [CONFIG.TOOLS.FERTILIZER, 'Fertilizar', '', 'Añadir nutrientes al sustrato o agua [3]'],
        [CONFIG.TOOLS.VECTOR, 'Vector', '', 'Arrastrar para orientar el sol o la corriente [4]'],
        [CONFIG.TOOLS.PRUNE, 'Podar', 'danger', 'Cortar ramas del dosel [5/P] · Shift, clic derecho o segundo corte en tocón para arrancar raíz']
      ];
      this.refs.toolButtons = {};
      tools.forEach(([tool, label, variant, tip]) => {
        const b = document.createElement('button');
        b.className = 'hud-btn tool-btn' + (variant ? ' ' + variant : '');
        b.textContent = label;
        b.dataset.tool = tool;
        b.title = tip;
        b.addEventListener('click', () => { this.appState.activeTool = tool; });
        this.refs.toolButtons[tool] = b;
        wrap.appendChild(b);
      });
      return wrap;
    }

    _syncToolButtons() {
      const active = this.appState.activeTool;
      Object.entries(this.refs.toolButtons || {}).forEach(([tool, btn]) => {
        btn.classList.toggle('active', tool === active);
      });
      Object.entries(this.refs.quickToolButtons || {}).forEach(([tool, btn]) => {
        btn.classList.toggle('active', tool === active);
      });
    }

    _syncPlayButtons() {
      const paused = Boolean(this.appState.isPaused);
      const playKey = `${paused ? 1 : 0}|${Boolean(this.refs.playBtn)}|${Boolean(this.refs.quickPlayBtn)}`;
      if (playKey === this._lastPlayKey) return;
      this._lastPlayKey = playKey;
      const txt = paused ? 'Play' : 'Pause';
      if (this.refs.playBtn) this.refs.playBtn.textContent = txt;
      if (this.refs.quickPlayBtn) this.refs.quickPlayBtn.textContent = txt;
    }

    _syncHeatmapControls() {
      const on = Boolean(this.appState.showHeatmap);
      if (this.refs.quickHeatmapBtn) {
        this.refs.quickHeatmapBtn.classList.toggle('active', on);
        this.refs.quickHeatmapBtn.setAttribute?.('aria-pressed', String(on));
      }
      this._syncScannerLegend();
      if (!on && this.refs.scannerProbe) {
        if (this.refs.scannerProbe.style.display !== 'none') {
          this.refs.scannerProbe.style.display = 'none';
        }
        this._lastScannerProbeKey = '';
      }
    }

    _simControls() {
      const wrap = document.createElement('div');
      wrap.className = 'hud-tools';

      const playBtn = document.createElement('button');
      playBtn.className = 'hud-btn positive';
      playBtn.title = 'Pausar o reanudar la simulación [Espacio]';
      playBtn.addEventListener('click', () => {
        this.simEngine.setPaused(!this.appState.isPaused);
        this._syncPlayButtons();
      });
      this.refs.playBtn = playBtn;
      this._syncPlayButtons();

      const stepBtn = document.createElement('button');
      stepBtn.className = 'hud-btn';
      stepBtn.textContent = 'Step';
      stepBtn.title = 'Avanzar exactamente un tick';
      stepBtn.addEventListener('click', () => this.simEngine.stepOnce());

      const resetBtn = document.createElement('button');
      resetBtn.className = 'hud-btn danger';
      resetBtn.textContent = 'Reset';
      resetBtn.title = 'Reiniciar el bioma actual [R]';
      resetBtn.addEventListener('click', () => this.resetBiome());

      wrap.append(playBtn, stepBtn, resetBtn);
      return wrap;
    }

    _slider(prop, label, min, max, step, tooltip = '') {
      const wrap = document.createElement('div');
      wrap.className = 'hud-field';
      if (tooltip) wrap.title = tooltip;
      const l = document.createElement('label');
      if (tooltip) l.title = tooltip;
      const val = document.createElement('span');
      val.className = 'slider-val';
      const input = document.createElement('input');
      input.type = 'range';
      input.min = String(min);
      input.max = String(max);
      input.step = String(step);
      input.value = String(this.appState[prop]);
      if (tooltip) input.title = tooltip;
      val.textContent = Number(this.appState[prop]).toFixed(2);
      input.addEventListener('input', () => {
        this.appState[prop] = parseFloat(input.value);
        val.textContent = Number(this.appState[prop]).toFixed(2);
      });
      input._syncVal = () => {
        input.value = String(this.appState[prop]);
        val.textContent = Number(this.appState[prop]).toFixed(2);
      };
      if (!this.refs.sliders) this.refs.sliders = {};
      this.refs.sliders[prop] = input;
      const hint = document.createElement('span');
      hint.className = 'hud-tip-icon';
      hint.textContent = '';
      if (tooltip) hint.title = tooltip;
      l.append(document.createTextNode(label + ' '), hint, document.createTextNode(' '), val);
      wrap.append(l, input);
      return wrap;
    }

    _metricsPanel() {
      const pre = document.createElement('div');
      pre.className = 'hud-metrics';
      this.refs.metrics = pre;
      return pre;
    }

    _galleryPanel() {
      const wrap = document.createElement('div');
      wrap.className = 'hud-gallery';
      const status = document.createElement('p');
      status.className = 'hud-note gallery-status';
      status.textContent = 'Galería sin conexión: guarda en tu equipo o comparte el enlace.';
      this.refs.galleryStatus = status;

      const pngBtn = document.createElement('button');
      pngBtn.className = 'hud-btn hud-tile';
      pngBtn.type = 'button';
      pngBtn.dataset.share = 'png';
      pngBtn.textContent = 'PNG';
      pngBtn.title = 'Guardar una captura PNG de 1440×600';
      pngBtn.setAttribute('aria-label', 'Guardar captura PNG a 1440 por 600');
      pngBtn.addEventListener('click', () => this._exportPng());

      const btn = document.createElement('button');
      btn.className = 'hud-btn hud-tile';
      btn.type = 'button';
      btn.dataset.share = 'scene';
      btn.textContent = 'Escena';
      btn.title = 'Descargar la escena (JSON) para abrirla después';
      btn.addEventListener('click', () => {
        const scene = this.simEngine.exportScene();
        console.log('[Escena v1]', scene);
        try {
          const blob = new Blob([JSON.stringify(scene, null, 2)], { type: 'application/json' });
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = `terrario_${scene.biomeId}_${Date.now()}.json`;
          a.click();
          URL.revokeObjectURL(url);
        } catch (e) {
          console.warn('Exportación no disponible:', e);
        }
      });
      this.refs.exportSceneBtn = btn;

      // URL sharing: prefers short backend link (?s=<id>) with offline binary fallback (#scene=...).
      const shareBtn = document.createElement('button');
      shareBtn.className = 'hud-btn hud-tile';
      shareBtn.type = 'button';
      shareBtn.dataset.share = 'link';
      shareBtn.textContent = 'Enlace';
      shareBtn.title = 'Copiar un enlace para compartir esta escena';
      shareBtn.addEventListener('click', () => this._handleShareScene(shareBtn));
      this.refs.shareBtn = shareBtn;

      // --- Community Gallery (Option A) ---
      const exploreBtn = document.createElement('button');
      exploreBtn.className = 'hud-btn hud-tile';
      exploreBtn.type = 'button';
      exploreBtn.dataset.share = 'explore';
      exploreBtn.textContent = 'Explorar';
      exploreBtn.addEventListener('click', () => this._openGalleryModal('explore'));
      this.refs.exploreBtn = exploreBtn;

      const publishBtn = document.createElement('button');
      publishBtn.className = 'hud-btn hud-tile';
      publishBtn.type = 'button';
      publishBtn.dataset.share = 'publish';
      publishBtn.textContent = 'Publicar';
      publishBtn.addEventListener('click', () => this._openGalleryModal('publish'));
      this.refs.publishBtn = publishBtn;

      // Developer detail lives in the buttons' tooltips; kept for compatibility, hidden.
      const onlineNote = document.createElement('p');
      onlineNote.className = 'hud-note gallery-online-note';
      onlineNote.textContent = 'Conecta Neon PostgreSQL (.env.local o Vercel) para publicar en línea.';
      onlineNote.style.display = 'none';
      this.refs.galleryOnlineNote = onlineNote;

      this.refs.savePngBtn = pngBtn;

      const svgBtn = document.createElement('button');
      svgBtn.className = 'hud-btn hud-tile';
      svgBtn.type = 'button';
      svgBtn.dataset.share = 'svg';
      svgBtn.textContent = 'SVG';
      svgBtn.title = 'Exportar la escena como SVG vectorial por capas';
      svgBtn.setAttribute('aria-label', 'Exportar la escena como SVG vectorial por capas');
      svgBtn.addEventListener('click', () => this._exportSvg());
      this.refs.saveSvgBtn = svgBtn;

      const fileInput = document.createElement('input');
      fileInput.type = 'file';
      fileInput.accept = '.json,application/json';
      fileInput.style.display = 'none';
      fileInput.tabIndex = -1;
      fileInput.setAttribute('aria-hidden', 'true');
      fileInput.addEventListener('change', () => {
        const file = fileInput.files && fileInput.files[0];
        fileInput.value = '';
        if (file) this._importSceneFile(file);
      });
      this.refs.importSceneInput = fileInput;

      const importBtn = document.createElement('button');
      importBtn.className = 'hud-btn gallery-import-btn';
      importBtn.type = 'button';
      importBtn.textContent = 'Importar escena (.json)';
      importBtn.title = 'Abrir una escena guardada (.json) desde tu equipo';
      importBtn.setAttribute('aria-label', 'Importar escena desde un archivo JSON');
      importBtn.addEventListener('click', () => {
        fileInput.value = '';
        if (typeof fileInput.click === 'function') fileInput.click();
      });
      this.refs.importSceneBtn = importBtn;

      const grid = document.createElement('div');
      grid.className = 'hud-tiles';
      grid.append(pngBtn, svgBtn, btn, shareBtn, exploreBtn, publishBtn);
      wrap.append(grid, importBtn, fileInput, status, onlineNote);
      // Initial button state (re-evaluated after apiClient.checkHealth()).
      this.refreshGalleryAvailability();
      return wrap;
    }

    /** Synchronizes all HUD controls, selectors, and telemetry after scene import. */
    _syncAfterSceneImport() {
      this._clearChallengeObjective();
      if (this.appState.selectedPlantId != null) this.appState.selectedPlantId = null;
      const list = global.Ecosystems?.getSpeciesByBiome?.(this.appState.activeBiomeId) || [];
      if (list.length && !list.some((sp) => sp.id === this.appState.activeSpeciesId)) {
        this.appState.activeSpeciesId = list[0].id;
      }
      this._lastGrammarKey = '';
      this._lastTelemetryKey = '';
      this._lastInspectorKey = '';
      this._lastMetricsKey = '';
      this._refreshSpeciesOptions();
      this._refreshGrammar();
      this._refreshAiModalBiome();
      this._rebuildClimatePresets();
      this._syncEnvironmentalControls();
      this._syncScannerLegend();
      this._refreshPlantInspector();
      this._refreshTelemetry();
      this._syncPlayButtons();
      this._syncHeatmapControls();
      Object.values(this.refs.sliders || {}).forEach((sl) => {
        if (sl && typeof sl._syncVal === 'function') sl._syncVal();
      });
      if (this._built) this.sync();
      this._shareCache = null;
    }

    /** Validates a parsed v1 scene JSON object before mutating the active terrarium. */
    _validateScenePayload(payload) {
      if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
        return { ok: false, error: 'El JSON no representa una escena válida' };
      }
      if (!('version' in payload) && payload.axiom && payload.rules) {
        return { ok: false, error: 'Este JSON es una especie individual, no una escena completa' };
      }
      if (payload.version !== 1) {
        return { ok: false, error: 'Versión de escena no soportada' };
      }
      const validBiomes = Object.values(CONFIG.BIOMES || {});
      if (payload.biomeId !== undefined && !validBiomes.includes(payload.biomeId)) {
        return { ok: false, error: 'Bioma de escena no reconocido' };
      }
      if (!('seeds' in payload) && !('environment' in payload)) {
        return { ok: false, error: 'El JSON no contiene datos de escena' };
      }
      if (payload.environment !== undefined &&
          (!payload.environment || typeof payload.environment !== 'object' || Array.isArray(payload.environment))) {
        return { ok: false, error: 'Entorno de escena inválido' };
      }
      if (payload.seeds !== undefined) {
        if (!Array.isArray(payload.seeds) ||
            payload.seeds.some((s) => !s || typeof s !== 'object' || !Number.isFinite(s.x) || !Number.isFinite(s.y) || typeof s.speciesId !== 'string' || !s.speciesId)) {
          return { ok: false, error: 'Lista de semillas inválida en la escena' };
        }
      }
      if (payload.customSpecies !== undefined && !Array.isArray(payload.customSpecies)) {
        return { ok: false, error: 'Lista de especies personalizadas inválida' };
      }
      if (payload.events !== undefined && !Array.isArray(payload.events)) {
        return { ok: false, error: 'Línea temporal inválida en la escena' };
      }
      return { ok: true };
    }

    /** Parses, validates, and imports a v1 scene JSON string into the live simulation. */
    importSceneJson(rawText) {
      if (typeof rawText !== 'string' || !rawText.trim()) {
        this.showToast('El archivo JSON está vacío', 'error');
        return false;
      }
      let payload;
      try {
        payload = JSON.parse(rawText);
      } catch {
        this.showToast('El archivo no contiene un JSON válido', 'error');
        return false;
      }
      const check = this._validateScenePayload(payload);
      if (!check.ok) {
        this.showToast(check.error, 'error');
        return false;
      }
      let ok = false;
      try {
        ok = Boolean(this.simEngine.importScene(payload));
      } catch (e) {
        console.warn('[UIManager] error al importar escena:', e);
        ok = false;
      }
      if (!ok) {
        this.showToast('No se pudo cargar la escena JSON', 'error');
        return false;
      }
      this._syncAfterSceneImport();
      const biomeLabel = this._biomeLongLabel(this.appState.activeBiomeId);
      this.showToast(`Escena importada (${biomeLabel})`, 'positive');
      return true;
    }

    async _importSceneFile(file) {
      if (!file) return false;
      const MAX_SCENE_FILE_BYTES = 2 * 1024 * 1024;
      if (typeof file.size === 'number' && file.size > MAX_SCENE_FILE_BYTES) {
        this.showToast('El archivo JSON supera el límite de 2 MB', 'error');
        return false;
      }
      try {
        let text = '';
        if (typeof file.text === 'function') {
          text = await file.text();
        } else if (typeof FileReader !== 'undefined') {
          text = await new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result || ''));
            reader.onerror = () => reject(reader.error || new Error('Error de lectura'));
            reader.readAsText(file);
          });
        } else {
          this.showToast('Lectura de archivos no disponible en este navegador', 'error');
          return false;
        }
        return this.importSceneJson(text);
      } catch (e) {
        console.warn('[UIManager] no se pudo leer el archivo JSON:', e);
        this.showToast('No se pudo leer el archivo seleccionado', 'error');
        return false;
      }
    }

    /** Enables or disables online Gallery buttons based on backend + DB status. */
    refreshGalleryAvailability() {
      const online = Boolean(this.apiClient && this.apiClient.isAvailable && this.apiClient.dbConfigured);
      const { exploreBtn, publishBtn, galleryOnlineNote, galleryStatus } = this.refs;
      if (exploreBtn) {
        exploreBtn.disabled = !online;
        exploreBtn.classList.toggle('active', online);
        exploreBtn.title = online
          ? 'Explorar terrarios publicados por la comunidad'
          : 'Galería no disponible: requiere backend + base de datos (Neon PostgreSQL en .env.local o Vercel)';
      }
      if (publishBtn) {
        publishBtn.disabled = !online;
        publishBtn.classList.toggle('positive', online);
        publishBtn.title = online
          ? 'Publicar esta escena en la galería'
          : 'Galería no disponible: requiere backend + base de datos (Neon PostgreSQL en .env.local o Vercel)';
      }
      if (galleryOnlineNote) {
        galleryOnlineNote.style.display = 'none';
      }
      if (galleryStatus) {
        galleryStatus.textContent = online
          ? 'Galería en línea conectada.'
          : 'Galería sin conexión: guarda en tu equipo o comparte el enlace.';
      }
    }

    /** Copies text to clipboard and flashes brief button + toast feedback. */
    _copyToClipboard(text, btn, originalText = null, onFail = null) {
      const original = originalText || btn.textContent;
      const done = () => {
        btn.textContent = '¡Copiado!';
        btn.classList.add('active');
        this.showToast('¡Enlace copiado!', 'positive');
        setTimeout(() => { btn.textContent = original; btn.classList.remove('active'); }, 1400);
      };
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(text).then(done).catch(() => this._fallbackCopy(text, done, onFail));
        } else {
          this._fallbackCopy(text, done, onFail);
        }
      } catch {
        this._fallbackCopy(text, done, onFail);
      }
    }

    _fallbackCopy(text, done, onFail = null) {
      try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        const ok = document.execCommand('copy');
        document.body.removeChild(ta);
        if (ok === false) throw new Error('execCommand copy returned false');
        done();
      } catch (e) {
        console.warn('No se pudo copiar el enlace:', e, text);
        if (typeof onFail === 'function') onFail();
      }
    }

    /**
     * Hybrid scene sharing:
     *   1) Online + DB configured -> POST /api/scenes -> short `?s=<id>` (~41 chars).
     *   2) Offline / 503 / network error -> compact `#scene=b2.<...>` fallback.
     * Caches the last resolved URL by scene signature so repeated clicks stay instant.
     */
    async _handleShareScene(btn) {
      const defaultLabel = 'Copiar enlace de escena';
      const scene = this.simEngine.exportScene();
      const sig = UIManager.encodeScene(scene);
      const base = (window.location.origin || '') + (window.location.pathname || '');
      const fallbackUrl = `${base}#scene=${sig}`;

      // Fast synchronous hit if the scene has not changed since the last share.
      if (this._shareCache && this._shareCache.sig === sig && this._shareCache.url) {
        this._copyToClipboard(this._shareCache.url, btn, defaultLabel);
        return this._shareCache.url;
      }

      const canShorten = Boolean(
        this.apiClient &&
        this.apiClient.isAvailable &&
        this.apiClient.dbConfigured &&
        typeof this.apiClient.createSharedScene === 'function'
      );

      if (!canShorten) {
        this._shareCache = { sig, url: fallbackUrl };
        this._copyToClipboard(fallbackUrl, btn, defaultLabel);
        return fallbackUrl;
      }

      btn.disabled = true;
      btn.textContent = 'Generando…';

      const resolveUrl = async () => {
        const res = await this.apiClient.createSharedScene(scene);
        const finalUrl = (res && res.ok && res.id) ? `${base}?s=${res.id}` : fallbackUrl;
        this._shareCache = { sig, url: finalUrl };
        if (res && res.ok && res.id) {
          try {
            window.history.replaceState(null, '', `${window.location.pathname || '/'}?s=${res.id}`);
          } catch { /* ignore in headless environments */ }
        }
        return finalUrl;
      };

      const urlPromise = resolveUrl();

      // Try Safari-compatible deferred ClipboardItem first while still in click gesture.
      let copiedViaItem = false;
      if (typeof ClipboardItem !== 'undefined' && navigator.clipboard && navigator.clipboard.write) {
        try {
          const item = new ClipboardItem({
            'text/plain': urlPromise.then((u) => new Blob([u], { type: 'text/plain' }))
          });
          await navigator.clipboard.write([item]);
          copiedViaItem = true;
        } catch {
          copiedViaItem = false;
        }
      }

      const finalUrl = await urlPromise;
      btn.disabled = false;

      if (copiedViaItem) {
        btn.textContent = '¡Copiado!';
        btn.classList.add('active');
        this.showToast('¡Enlace corto copiado!', 'positive');
        setTimeout(() => { btn.textContent = defaultLabel; btn.classList.remove('active'); }, 1400);
        return finalUrl;
      }

      this._copyToClipboard(finalUrl, btn, defaultLabel, () => {
        // Browser blocked async clipboard write: keep cached URL armed for a direct click.
        btn.textContent = 'Pulsa para copiar';
        this.showToast('Enlace listo — pulsa de nuevo para copiar', 'neutral');
      });
      return finalUrl;
    }

    // ================================================================
    // Community Gallery Modal (Explore / Publish)
    // ================================================================
    _biomeLabel(biomeId) {
      return { FOREST: 'Bosque', CORAL_REEF: 'Arrecife', ARID_CAVE: 'Árido' }[biomeId] || biomeId;
    }

    _biomePlaceholderColor(biomeId) {
      return { FOREST: '#dcfce7', CORAL_REEF: '#e0f2fe', ARID_CAVE: '#fef9c3' }[biomeId] || '#f1f5f9';
    }

    /** Builds the gallery modal DOM once (hidden by default). */
    _ensureGalleryModal() {
      if (this.refs.galleryModal) return this.refs.galleryModal;

      const overlay = document.createElement('div');
      overlay.id = 'gallery-modal';
      overlay.className = 'gallery-overlay';
      overlay.style.display = 'none';
      overlay.addEventListener('click', (e) => {
        if (e.target === overlay) this._closeGalleryModal();
      });

      const modal = document.createElement('div');
      modal.className = 'gallery-modal';
      modal.setAttribute('role', 'dialog');
      modal.setAttribute('aria-modal', 'true');
      modal.setAttribute('aria-label', 'Galería comunitaria');
      modal.tabIndex = -1;

      const header = document.createElement('div');
      header.className = 'gallery-header';
      const title = document.createElement('h2');
      title.className = 'gallery-title';
      title.textContent = 'Galería Comunitaria';
      const closeBtn = document.createElement('button');
      closeBtn.className = 'gallery-close modal-close-x';
      closeBtn.textContent = '';
      closeBtn.setAttribute('aria-label', 'Cerrar');
      closeBtn.addEventListener('click', () => this._closeGalleryModal());
      header.append(title, closeBtn);

      // Explore / Publish tabs.
      const tabs = document.createElement('div');
      tabs.className = 'gallery-tabs';
      const exploreTab = document.createElement('button');
      exploreTab.className = 'gallery-tab';
      exploreTab.textContent = 'Explorar';
      exploreTab.addEventListener('click', () => this._switchGalleryView('explore'));
      const publishTab = document.createElement('button');
      publishTab.className = 'gallery-tab';
      publishTab.textContent = 'Publicar';
      publishTab.addEventListener('click', () => this._switchGalleryView('publish'));
      tabs.append(exploreTab, publishTab);
      this.refs.galleryTabs = { explore: exploreTab, publish: publishTab };

      const bodyEl = document.createElement('div');
      bodyEl.className = 'gallery-body';
      this.refs.galleryBody = bodyEl;

      modal.append(header, tabs, bodyEl);
      overlay.appendChild(modal);
      document.body.appendChild(overlay);
      this.refs.galleryModal = overlay;
      return overlay;
    }

    _openGalleryModal(view = 'explore') {
      if (!this.apiClient || !this.apiClient.isAvailable || !this.apiClient.dbConfigured) {
        // Graceful degradation: do not open without backend + database.
        return;
      }
      this._ensureGalleryModal().style.display = 'flex';
      const galleryModal = this.refs.galleryModal?.querySelector?.('.gallery-modal');
      if (galleryModal?.focus) galleryModal.focus();
      this._switchGalleryView(view);
    }

    _closeGalleryModal() {
      if (this.refs.galleryModal) this.refs.galleryModal.style.display = 'none';
    }

    _switchGalleryView(view) {
      const tabs = this.refs.galleryTabs || {};
      Object.entries(tabs).forEach(([k, el]) => el.classList.toggle('active', k === view));
      if (view === 'publish') this._renderPublishView();
      else this._renderExploreView();
    }

    // --- Explore View ---
    _renderExploreView() {
      const host = this.refs.galleryBody;
      if (!host) return;
      host.innerHTML = '';

      const filters = document.createElement('div');
      filters.className = 'gallery-filters';
      const biomes = [['ALL', 'Todos'], ['FOREST', 'Bosque'], ['CORAL_REEF', 'Arrecife'], ['ARID_CAVE', 'Árido']];
      this._exploreBiome = this._exploreBiome || 'ALL';
      biomes.forEach(([id, label]) => {
        const f = document.createElement('button');
        f.className = 'gallery-filter' + (id === this._exploreBiome ? ' active' : '');
        f.textContent = label;
        f.addEventListener('click', () => { this._exploreBiome = id; this._renderExploreView(); });
        filters.appendChild(f);
      });

      const grid = document.createElement('div');
      grid.className = 'gallery-grid';
      const statusEl = document.createElement('p');
      statusEl.className = 'gallery-state';
      statusEl.textContent = 'Cargando…';

      host.append(filters, statusEl, grid);

      this.apiClient.listTerrariums(this._exploreBiome).then((res) => {
        if (!res || res.ok === false) {
          statusEl.textContent = (res && res.error) || 'No se pudo cargar la galería.';
          return;
        }
        const items = res.items || [];
        if (!items.length) {
          statusEl.textContent = 'Aún no hay terrarios publicados en este bioma.';
          return;
        }
        statusEl.style.display = 'none';
        items.forEach((it) => grid.appendChild(this._galleryCard(it)));
      });
    }

    _galleryCard(item) {
      const card = document.createElement('div');
      card.className = 'gallery-card';

      const thumb = document.createElement('div');
      thumb.className = 'gallery-thumb';
      if (item.thumbnail) {
        const img = document.createElement('img');
        img.src = item.thumbnail;
        img.alt = item.title;
        thumb.appendChild(img);
      } else {
        thumb.style.background = this._biomePlaceholderColor(item.biomeId);
        thumb.textContent = this._biomeLabel(item.biomeId);
        thumb.classList.add('placeholder');
      }

      const meta = document.createElement('div');
      meta.className = 'gallery-meta';
      const h = document.createElement('div');
      h.className = 'gallery-card-title';
      h.textContent = item.title;
      const author = document.createElement('div');
      author.className = 'gallery-card-author';
      author.textContent = `por ${item.author || 'Anónimo'}`;
      const tag = document.createElement('span');
      tag.className = 'gallery-card-biome';
      tag.textContent = this._biomeLabel(item.biomeId);
      meta.append(h, author, tag);

      const loadBtn = document.createElement('button');
      loadBtn.className = 'hud-btn positive gallery-load';
      loadBtn.textContent = '▶ Cargar';
      loadBtn.addEventListener('click', () => this._loadFromGallery(item.id, loadBtn));

      card.append(thumb, meta, loadBtn);
      return card;
    }

    _loadFromGallery(id, btn) {
      const original = btn ? btn.textContent : '';
      if (btn) { btn.textContent = 'Cargando…'; btn.disabled = true; }
      this.apiClient.getTerrarium(id).then((data) => {
        if (data && data.ok && data.sceneData && this.simEngine.importScene(data.sceneData)) {
          this._syncAfterSceneImport();
          // Update browser URL with ?id=<id> without reloading the page.
          try {
            const url = new URL(window.location.href);
            url.searchParams.set('id', id);
            url.hash = '';
            window.history.replaceState(null, '', url.toString());
          } catch { /* ignore in headless environments without History API */ }
          this._closeGalleryModal();
        } else if (btn) {
          btn.textContent = (data && data.error) || 'Error';
          setTimeout(() => { btn.textContent = original; btn.disabled = false; }, 1600);
        }
      });
    }

    // --- Publish View ---
    _renderPublishView() {
      const host = this.refs.galleryBody;
      if (!host) return;
      host.innerHTML = '';

      const form = document.createElement('div');
      form.className = 'gallery-publish';

      const preview = document.createElement('div');
      preview.className = 'gallery-preview';
      const thumbData = this.simEngine.captureThumbnail ? this.simEngine.captureThumbnail() : null;
      if (thumbData) {
        const img = document.createElement('img');
        img.src = thumbData;
        img.alt = 'Miniatura capturada';
        preview.appendChild(img);
      } else {
        preview.classList.add('placeholder');
        preview.textContent = 'Sin vista previa disponible';
      }

      const titleField = this._textField('Título (obligatorio)', 60, 'Ej: Bosque de la mañana');
      const authorField = this._textField('Autor (opcional)', 40, 'Anónimo');

      const publishBtn = document.createElement('button');
      publishBtn.className = 'hud-btn positive';
      publishBtn.textContent = 'Publicar ahora';

      const msg = document.createElement('p');
      msg.className = 'gallery-state';

      publishBtn.addEventListener('click', () => {
        const title = titleField.input.value.trim();
        if (!title) { msg.textContent = 'El título es obligatorio.'; return; }
        const author = authorField.input.value.trim();
        publishBtn.disabled = true;
        publishBtn.textContent = 'Publicando…';
        msg.textContent = '';
        const scene = this.simEngine.exportScene();
        this.apiClient.saveTerrarium({
          title,
          author: author || 'Anónimo',
          biomeId: scene.biomeId,
          sceneData: scene,
          thumbnail: thumbData || undefined
        }).then((res) => {
          publishBtn.disabled = false;
          publishBtn.textContent = 'Publicar ahora';
          if (res && res.ok && res.id) {
            msg.innerHTML = '';
            msg.appendChild(this._publishedLink(res.id));
          } else {
            const detail = res && res.details ? ` (${[].concat(res.details).join('; ')})` : '';
            msg.textContent = ((res && res.error) || 'No se pudo publicar.') + detail;
          }
        });
      });

      form.append(preview, titleField.wrap, authorField.wrap, publishBtn, msg);
      host.appendChild(form);
    }

    _publishedLink(id) {
      const box = document.createElement('div');
      box.className = 'gallery-published';
      const label = document.createElement('div');
      label.className = 'gallery-card-author';
      label.textContent = '¡Publicado! Enlace directo:';
      const base = (window.location.origin || '') + (window.location.pathname || '');
      const link = `${base}?id=${id}`;
      const copyBtn = document.createElement('button');
      copyBtn.className = 'hud-btn';
      copyBtn.textContent = `${link}`;
      copyBtn.addEventListener('click', () => this._copyToClipboard(link, copyBtn));
      box.append(label, copyBtn);
      return box;
    }

    _textField(labelText, maxLen, placeholder) {
      const wrap = document.createElement('div');
      wrap.className = 'hud-field';
      const label = document.createElement('label');
      label.textContent = labelText;
      const input = document.createElement('input');
      input.type = 'text';
      input.maxLength = maxLen;
      input.placeholder = placeholder || '';
      input.className = 'gallery-input';
      wrap.append(label, input);
      return { wrap, input };
    }

    /** Synchronizes live HUD metrics and telemetry badges (called each frame from sketch.js). */
    sync() {
      if (!this._built) return;
      const m = this.simEngine.getMetrics();
      if (this.refs.metrics) {
        const fpsStr = m.fps.toFixed(0);
        const key = `${m.plantCount},${m.growingCount ?? 0},${m.activeApexCount},${m.totalSegments},${m.tickCount},${fpsStr}`;
        if (key !== this._lastMetricsKey) {
          this._lastMetricsKey = key;
          this.refs.metrics.innerHTML =
            `<div><span>Plantas</span><b>${m.plantCount}</b></div>` +
            `<div><span>Creciendo</span><b>${m.growingCount ?? 0}</b></div>` +
            `<div><span>Ápices</span><b>${m.activeApexCount}</b></div>` +
            `<div><span>Segmentos</span><b>${m.totalSegments}</b></div>` +
            `<div><span>Ticks</span><b>${m.tickCount}</b></div>` +
            `<div><span>FPS</span><b>${fpsStr}</b></div>`;
        }
      }
      this._syncPlayButtons();
      this._syncEnvironmentalControls();
      // Update Grammar Inspector telemetry badges and Plant Inspector (memoized by key).
      this._refreshTelemetry();
      this._refreshPlantInspector();
      this._refreshChallenges();
    }

    // --- URL hash scene codec (#scene=...) ---
    static _toBase64Url(bytes) {
      let b64;
      if (typeof btoa === 'function') {
        let bin = '';
        for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
        b64 = btoa(bin);
      } else if (typeof Buffer !== 'undefined') {
        b64 = Buffer.from(bytes).toString('base64');
      } else {
        return '';
      }
      return b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    }

    static _fromBase64Url(str) {
      let b64 = String(str).replace(/-/g, '+').replace(/_/g, '/');
      while (b64.length % 4) b64 += '=';
      if (typeof atob === 'function') {
        const bin = atob(b64);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        return bytes;
      }
      if (typeof Buffer !== 'undefined') {
        return new Uint8Array(Buffer.from(b64, 'base64'));
      }
      return null;
    }

    static _utf8Encode(str) {
      if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(str);
      const bin = unescape(encodeURIComponent(str));
      const out = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
      return out;
    }

    static _utf8Decode(bytes) {
      if (typeof TextDecoder !== 'undefined') return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      let bin = '';
      for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
      return decodeURIComponent(escape(bin));
    }

    /** Fast O(n) byte-level LZ77 compressor: literals (0x00..0x7f), matches (0x80..0xff + u16 dist). */
    static _lzCompress(src) {
      const n = src.length;
      const out = [];
      const head = new Map();
      let litStart = 0;
      const flushLit = (end) => {
        let p = litStart;
        while (p < end) {
          const chunk = Math.min(128, end - p);
          out.push(chunk - 1);
          for (let k = 0; k < chunk; k++) out.push(src[p + k]);
          p += chunk;
        }
      };
      let i = 0;
      while (i < n) {
        let bestLen = 0;
        let bestDist = 0;
        if (i + 4 <= n) {
          const key = (src[i] << 24) | (src[i + 1] << 16) | (src[i + 2] << 8) | src[i + 3];
          const prev = head.get(key);
          head.set(key, i);
          if (prev !== undefined && i - prev <= 65535) {
            const dist = i - prev;
            const maxLen = Math.min(131, n - i);
            let len = 4;
            while (len < maxLen && src[prev + len] === src[i + len]) len++;
            bestLen = len;
            bestDist = dist;
          }
        }
        if (bestLen >= 4) {
          flushLit(i);
          out.push(0x80 | (bestLen - 4));
          out.push((bestDist >> 8) & 0xff, bestDist & 0xff);
          for (let k = 1; k < bestLen && i + k + 4 <= n; k++) {
            const j = i + k;
            const key = (src[j] << 24) | (src[j + 1] << 16) | (src[j + 2] << 8) | src[j + 3];
            head.set(key, j);
          }
          i += bestLen;
          litStart = i;
        } else {
          i++;
        }
      }
      flushLit(n);
      return new Uint8Array(out);
    }

    static _lzDecompress(src) {
      const out = [];
      let i = 0;
      while (i < src.length) {
        const ctrl = src[i++];
        if (ctrl < 0x80) {
          const len = ctrl + 1;
          if (i + len > src.length) throw new Error('truncated literal');
          for (let k = 0; k < len; k++) out.push(src[i++]);
        } else {
          if (i + 2 > src.length) throw new Error('truncated match');
          const len = (ctrl & 0x7f) + 4;
          const dist = (src[i] << 8) | src[i + 1];
          i += 2;
          if (dist <= 0 || dist > out.length) throw new Error('invalid distance');
          for (let k = 0; k < len; k++) out.push(out[out.length - dist]);
        }
      }
      return new Uint8Array(out);
    }

    /** Packs a v1 scene into compact binary bytes (returns null if outside schema). */
    static _encodeBinaryV2(scene) {
      if (!scene || scene.version !== 1) return null;
      const BIOMES = ['FOREST', 'CORAL_REEF', 'ARID_CAVE'];
      const SPECIES = [
        'forest_pioneer', 'forest_canopy',
        'coral_fan', 'coral_branch',
        'arid_cactus', 'arid_lichen'
      ];
      const biomeIdx = BIOMES.indexOf(scene.biomeId);
      if (biomeIdx < 0) return null;

      const env = scene.environment || {};
      if (env.biomeId && env.biomeId !== scene.biomeId) return null;

      const obstacles = Array.isArray(env.obstacles) ? env.obstacles : [];
      const nutrients = Array.isArray(env.nutrients) ? env.nutrients : [];
      const flows = Array.isArray(env.flows) ? env.flows : [];
      const ld = Array.isArray(env.lightDir) && env.lightDir.length === 2 ? env.lightDir : [0, 1];
      const hasLight = Math.abs(ld[0]) > 1e-4 || Math.abs(ld[1] - 1) > 1e-4;
      const wd = Array.isArray(env.wind) && env.wind.length === 2 ? env.wind : [0, 0];
      const hasWind = Math.abs(wd[0]) > 1e-4 || Math.abs(wd[1]) > 1e-4;
      const custom = Array.isArray(scene.customSpecies) ? scene.customSpecies : [];
      const seeds = Array.isArray(scene.seeds) ? scene.seeds : [];
      const tickCount = scene.tickCount > 0 ? Math.trunc(scene.tickCount) : 0;
      const appParams = scene.appParams && typeof scene.appParams === 'object' ? scene.appParams : null;
      const events = Array.isArray(scene.events) && scene.events.length ? scene.events : null;
      const hasBornTicks = seeds.some((s) => s && s.bornTick > 0);

      const out = [];
      const writeVarUint = (v) => {
        let n = v >>> 0;
        while (n >= 0x80) { out.push((n & 0x7f) | 0x80); n >>>= 7; }
        out.push(n);
      };
      const writeInt16 = (v) => {
        const s = Math.max(-32768, Math.min(32767, Math.round(v)));
        out.push((s >> 8) & 0xff, s & 0xff);
      };
      const isNonNegInt = (v) => Number.isInteger(v) && v >= 0;

      const flags =
        biomeIdx |
        (hasLight ? 4 : 0) |
        (hasWind ? 8 : 0) |
        (obstacles.length ? 16 : 0) |
        (nutrients.length ? 32 : 0) |
        (flows.length ? 64 : 0) |
        (custom.length ? 128 : 0);
      const metaFlags =
        (tickCount > 0 ? 1 : 0) |
        (appParams ? 2 : 0) |
        (hasBornTicks ? 4 : 0) |
        (events ? 8 : 0);
      out.push(flags, metaFlags);

      if (tickCount > 0) writeVarUint(tickCount);
      if (appParams) {
        // Climate packs into 2 bits as the biome-specific slot (0..3).
        const cIdx = global.Ecosystems?.getClimateSlot?.(scene.biomeId, appParams.activeClimate || 'normal') || 0;
        out.push((appParams.diurnalEnabled ? 1 : 0) | (appParams.isPaused ? 2 : 0) | ((cIdx & 3) << 2));
        writeVarUint(Math.max(0, Math.round((appParams.tropismStrength ?? 0.5) * 1000)));
        writeVarUint(Math.max(0, Math.round((appParams.nutrientAvailability ?? 0.7) * 1000)));
        writeVarUint(Math.max(0, Math.round((appParams.growthSpeed ?? 1.0) * 1000)));
        writeVarUint(Math.max(0, Math.round((appParams.diurnalSpeed ?? 1.0) * 1000)));
        writeVarUint(Math.max(0, Math.round((appParams.solarTime ?? 0.25) * 10000)));
      }

      if (hasLight) { writeInt16(ld[0] * 1000); writeInt16(ld[1] * 1000); }
      if (hasWind) { writeInt16(wd[0] * 1000); writeInt16(wd[1] * 1000); }

      if (custom.length) {
        const cBytes = UIManager._utf8Encode(JSON.stringify(custom));
        writeVarUint(cBytes.length);
        for (let i = 0; i < cBytes.length; i++) out.push(cBytes[i]);
      }

      const writeGridList = (list, baseLen, writePayload) => {
        writeVarUint(list.length);
        for (const e of list) {
          if (!Array.isArray(e) || e.length < baseLen || e.length > baseLen + 2) return false;
          const kind = e.length - baseLen;
          if (!isNonNegInt(e[0]) || !isNonNegInt(e[1])) return false;
          if (kind >= 1 && !isNonNegInt(e[baseLen])) return false;
          if (kind >= 2 && !isNonNegInt(e[baseLen + 1])) return false;
          out.push(kind);
          writeVarUint(e[0]);
          writeVarUint(e[1]);
          writePayload(e);
          if (kind >= 1) writeVarUint(e[baseLen]);
          if (kind >= 2) writeVarUint(e[baseLen + 1]);
        }
        return true;
      };

      if (obstacles.length && !writeGridList(obstacles, 2, () => {})) return null;
      if (nutrients.length && !writeGridList(nutrients, 3, (e) => {
        out.push(Math.max(0, Math.min(100, Math.round(e[2] * 100))));
      })) return null;
      if (flows.length && !writeGridList(flows, 4, (e) => {
        writeInt16(e[2] * 1000);
        writeInt16(e[3] * 1000);
      })) return null;

      const customIdx = new Map();
      custom.forEach((sp, idx) => { if (sp && sp.id) customIdx.set(sp.id, idx); });

      writeVarUint(seeds.length);
      for (const s of seeds) {
        if (!s || typeof s !== 'object') return null;
        const sx = Math.round(s.x);
        const sy = Math.round(s.y);
        if (!isNonNegInt(sx) || !isNonNegInt(sy)) return null;
        const nativeIdx = SPECIES.indexOf(s.speciesId);
        if (nativeIdx >= 0) {
          out.push(nativeIdx);
        } else if (customIdx.has(s.speciesId) && customIdx.get(s.speciesId) <= 248) {
          out.push(6 + customIdx.get(s.speciesId));
        } else {
          out.push(255);
          const idBytes = UIManager._utf8Encode(String(s.speciesId || ''));
          writeVarUint(idBytes.length);
          for (let i = 0; i < idBytes.length; i++) out.push(idBytes[i]);
        }
        writeVarUint(sx);
        writeVarUint(sy);
        if (hasBornTicks) writeVarUint(s.bornTick > 0 ? Math.trunc(s.bornTick) : 0);
      }
      if (events) {
        const eBytes = UIManager._utf8Encode(JSON.stringify(events));
        writeVarUint(eBytes.length);
        for (let i = 0; i < eBytes.length; i++) out.push(eBytes[i]);
      }
      return new Uint8Array(out);
    }

    /** Unpacks compact binary bytes into a v1 scene object. */
    static _decodeBinaryV2(src) {
      const BIOMES = ['FOREST', 'CORAL_REEF', 'ARID_CAVE'];
      const SPECIES = [
        'forest_pioneer', 'forest_canopy',
        'coral_fan', 'coral_branch',
        'arid_cactus', 'arid_lichen'
      ];
      let p = 0;
      const need = (k) => { if (p + k > src.length) throw new Error('truncated binary scene'); };
      const readByte = () => { need(1); return src[p++]; };
      const readVarUint = () => {
        let val = 0, shift = 0;
        while (true) {
          const b = readByte();
          val |= (b & 0x7f) << shift;
          if ((b & 0x80) === 0) return val >>> 0;
          shift += 7;
          if (shift > 28) throw new Error('varuint overflow');
        }
      };
      const readInt16 = () => {
        need(2);
        const u = (src[p++] << 8) | src[p++];
        return (u << 16) >> 16;
      };

      const flags = readByte();
      const metaFlags = readByte();
      const biomeId = BIOMES[flags & 3];
      if (!biomeId) throw new Error('invalid biome');
      const hasLight = Boolean(flags & 4);
      const hasWind = Boolean(flags & 8);
      const hasObs = Boolean(flags & 16);
      const hasNutr = Boolean(flags & 32);
      const hasFlows = Boolean(flags & 64);
      const hasCustom = Boolean(flags & 128);

      const hasTickCount = Boolean(metaFlags & 1);
      const hasAppParams = Boolean(metaFlags & 2);
      const hasBornTicks = Boolean(metaFlags & 4);
      const hasEvents = Boolean(metaFlags & 8);

      const tickCount = hasTickCount ? readVarUint() : 0;
      let appParams = null;
      if (hasAppParams) {
        const pFlags = readByte();
        appParams = {
          diurnalEnabled: Boolean(pFlags & 1),
          isPaused: Boolean(pFlags & 2),
          tropismStrength: readVarUint() / 1000,
          nutrientAvailability: readVarUint() / 1000,
          growthSpeed: readVarUint() / 1000,
          diurnalSpeed: readVarUint() / 1000,
          solarTime: readVarUint() / 10000
        };
        // Climate decodes by biome-specific slot (0..3). v1 scenes used the same
        // slots for FOREST (0 normal, 1 rain, 2 drought); legacy slot 3 'marine'
        // now maps to the FOREST slot-3 climate ('gale').
        const climateDef = global.Ecosystems?.getClimateBySlot?.(biomeId, (pFlags >> 2) & 3);
        const climate = climateDef ? climateDef.id : 'normal';
        if (climate !== 'normal') appParams.activeClimate = climate;
      }

      const lightDir = hasLight ? [readInt16() / 1000, readInt16() / 1000] : [0, 1];
      const wind = hasWind ? [readInt16() / 1000, readInt16() / 1000] : null;

      let customSpecies = [];
      if (hasCustom) {
        const len = readVarUint();
        need(len);
        customSpecies = JSON.parse(UIManager._utf8Decode(src.subarray(p, p + len)));
        p += len;
      }

      const readGridList = (readPayload) => {
        const count = readVarUint();
        const list = [];
        for (let i = 0; i < count; i++) {
          const kind = readByte();
          const x0 = readVarUint();
          const y0 = readVarUint();
          const payload = readPayload();
          const entry = [x0, y0, ...payload];
          if (kind >= 1) entry.push(readVarUint());
          if (kind >= 2) entry.push(readVarUint());
          list.push(entry);
        }
        return list;
      };

      const obstacles = hasObs ? readGridList(() => []) : [];
      const nutrients = hasNutr ? readGridList(() => [readByte() / 100]) : [];
      const flows = hasFlows ? readGridList(() => [readInt16() / 1000, readInt16() / 1000]) : [];

      const seedCount = readVarUint();
      const seeds = [];
      for (let i = 0; i < seedCount; i++) {
        const code = readByte();
        let speciesId;
        if (code < SPECIES.length) {
          speciesId = SPECIES[code];
        } else if (code !== 255) {
          const sp = customSpecies[code - 6];
          speciesId = sp ? sp.id : '';
        } else {
          const len = readVarUint();
          need(len);
          speciesId = UIManager._utf8Decode(src.subarray(p, p + len));
          p += len;
        }
        const x = readVarUint();
        const y = readVarUint();
        const seed = { x, y, speciesId };
        if (hasBornTicks) {
          const bt = readVarUint();
          if (bt > 0) seed.bornTick = bt;
        }
        seeds.push(seed);
      }

      let events = null;
      if (hasEvents) {
        const len = readVarUint();
        need(len);
        events = JSON.parse(UIManager._utf8Decode(src.subarray(p, p + len)));
        p += len;
      }

      const environment = { biomeId, obstacles, nutrients, flows, lightDir };
      if (wind) environment.wind = wind;
      const out = { version: 1, biomeId, environment, seeds, customSpecies };
      if (tickCount > 0) out.tickCount = tickCount;
      if (appParams) out.appParams = appParams;
      if (events) out.events = events;
      return out;
    }

    /** Serializes a v1 scene object using the shortest URL-safe format (`b2.`, `z2.`, `z1.`, or plain). */
    static encodeScene(scene) {
      const raw = UIManager._utf8Encode(JSON.stringify(scene));
      const plain = UIManager._toBase64Url(raw);
      if (!plain) return '';
      const candidates = [plain, 'z1.' + UIManager._toBase64Url(UIManager._lzCompress(raw))];
      const bin = UIManager._encodeBinaryV2(scene);
      if (bin) {
        candidates.push('b2.' + UIManager._toBase64Url(bin));
        candidates.push('z2.' + UIManager._toBase64Url(UIManager._lzCompress(bin)));
      }
      let best = candidates[0];
      for (let i = 1; i < candidates.length; i++) {
        if (candidates[i].length < best.length) best = candidates[i];
      }
      return best;
    }

    /** Decodes a v1 scene from URL-safe base64 (`b2.`, `z2.`, `z1.`, or legacy plain). */
    static decodeScene(encoded) {
      try {
        const s = String(encoded);
        if (s.startsWith('b2.') || s.startsWith('z2.')) {
          const raw = UIManager._fromBase64Url(s.slice(3));
          if (!raw) return null;
          const bin = s.startsWith('z2.') ? UIManager._lzDecompress(raw) : raw;
          const scene = UIManager._decodeBinaryV2(bin);
          return (scene && scene.version === 1) ? scene : null;
        }
        const isCompressed = s.startsWith('z1.');
        const bytes = UIManager._fromBase64Url(isCompressed ? s.slice(3) : s);
        if (!bytes) return null;
        const jsonBytes = isCompressed ? UIManager._lzDecompress(bytes) : bytes;
        const scene = JSON.parse(UIManager._utf8Decode(jsonBytes));
        return (scene && scene.version === 1) ? scene : null;
      } catch (e) {
        console.warn('[UIManager] hash de escena inválido:', e);
        return null;
      }
    }
  }

  global.UIManager = UIManager;
})(window);
