// @owner Ariadna
// UIManager — inyecta y sincroniza el panel HUD en #hud-root (sin tocar index.html).
// Script clásico: expone `window.UIManager`.
//
// STUB FUNCIONAL v3.1: construye un panel lateral oscuro con:
//   - selector de bioma (dispara simEngine.reset)
//   - selector de las 2 especies del bioma
//   - 4 botones de pincel
//   - controles Play/Pause/Step/Reset
//   - toggle de Heatmap
//   - sliders de AppState (growthSpeed, tropismStrength, nutrientAvailability)
//   - contador en vivo FPS/plantas/segmentos
//   - sección Galería (visible si CONFIG.FEATURES.GALLERY_ENABLED)
//
// Construcción por DI: new UIManager({ appState, simEngine, apiClient }).

(function (global) {
  'use strict';

  class UIManager {
    constructor({ appState, simEngine, apiClient = null }) {
      this.appState = appState;
      this.simEngine = simEngine;
      this.apiClient = apiClient;
      this.root = document.getElementById('hud-root');
      this.refs = {}; // referencias a nodos que se sincronizan
      this._built = false;
    }

    /** Construye el DOM del HUD una sola vez. */
    build() {
      if (this._built || !this.root) return;
      this.root.innerHTML = '';

      this.root.appendChild(this._section('🌱 Terrario Vivo', [
        this._biomeSelector(),
        this._speciesSelector()
      ]));

      this.root.appendChild(this._section('🖌️ Pinceles', [this._toolButtons()]));

      this.root.appendChild(this._section('⏯️ Simulación', [
        this._simControls(),
        this._heatmapToggle()
      ]));

      this.root.appendChild(this._section('🎚️ Parámetros', [
        this._slider('growthSpeed', 'Velocidad', 0.25, 2.0, 0.05),
        this._slider('tropismStrength', 'Tropismo', 0.0, 1.0, 0.05),
        this._slider('nutrientAvailability', 'Nutrientes', 0.0, 1.0, 0.05)
      ]));

      this.root.appendChild(this._section('📊 Métricas', [this._metricsPanel()]));

      if (CONFIG.FEATURES.GALLERY_ENABLED) {
        this.root.appendChild(this._section('🖼️ Galería', [this._galleryPanel()]));
      }

      // Re-render de selectores reactivos cuando cambia el estado.
      this.appState.subscribe((_s, key) => {
        if (key === 'activeBiomeId') this._refreshSpeciesOptions();
        if (key === 'activeSpeciesId') this._syncSpeciesSelect();
        if (key === 'activeTool') this._syncToolButtons();
      });

      this._built = true;
      this._refreshSpeciesOptions();
      this._syncToolButtons();
    }

    // --- Builders ---
    _section(title, children) {
      const sec = document.createElement('section');
      sec.className = 'hud-section';
      const h = document.createElement('h3');
      h.textContent = title;
      sec.appendChild(h);
      children.forEach((c) => c && sec.appendChild(c));
      return sec;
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
      sel.addEventListener('change', () => {
        this.appState.activeBiomeId = sel.value;
        this.simEngine.reset(sel.value);
      });
      this.refs.biomeSelect = sel;
      wrap.append(label, sel);
      return wrap;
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
      const sel = this.refs.speciesSelect;
      if (!sel) return;
      sel.innerHTML = '';
      const list = global.Ecosystems?.getSpeciesByBiome?.(this.appState.activeBiomeId) || [];
      list.forEach((sp) => {
        const opt = document.createElement('option');
        opt.value = sp.id;
        opt.textContent = sp.label || sp.id;
        sel.appendChild(opt);
      });
      if (this.refs.biomeSelect) this.refs.biomeSelect.value = this.appState.activeBiomeId;
      this._syncSpeciesSelect();
    }

    _syncSpeciesSelect() {
      const sel = this.refs.speciesSelect;
      if (sel && this.appState.activeSpeciesId) sel.value = this.appState.activeSpeciesId;
    }

    _toolButtons() {
      const wrap = document.createElement('div');
      wrap.className = 'hud-tools';
      // [tool, label, variante neo-brutalista]
      const tools = [
        [CONFIG.TOOLS.SEED, '🌰 Semilla', 'positive'],
        [CONFIG.TOOLS.OBSTACLE, '🪨 Obstáculo', 'danger'],
        [CONFIG.TOOLS.FERTILIZER, '💧 Fertilizar', ''],
        [CONFIG.TOOLS.VECTOR, '🧭 Vector', '']
      ];
      this.refs.toolButtons = {};
      tools.forEach(([tool, label, variant]) => {
        const b = document.createElement('button');
        b.className = 'hud-btn tool-btn' + (variant ? ' ' + variant : '');
        b.textContent = label;
        b.dataset.tool = tool;
        b.addEventListener('click', () => { this.appState.activeTool = tool; });
        this.refs.toolButtons[tool] = b;
        wrap.appendChild(b);
      });
      return wrap;
    }

    _syncToolButtons() {
      const map = this.refs.toolButtons || {};
      Object.entries(map).forEach(([tool, btn]) => {
        btn.classList.toggle('active', tool === this.appState.activeTool);
      });
    }

    _simControls() {
      const wrap = document.createElement('div');
      wrap.className = 'hud-tools';

      const playBtn = document.createElement('button');
      playBtn.className = 'hud-btn positive';
      const syncPlay = () => {
        playBtn.textContent = this.appState.isPaused ? '▶️ Play' : '⏸️ Pause';
      };
      playBtn.addEventListener('click', () => {
        this.simEngine.setPaused(!this.appState.isPaused);
        syncPlay();
      });
      syncPlay();
      this.refs.playBtn = playBtn;

      const stepBtn = document.createElement('button');
      stepBtn.className = 'hud-btn';
      stepBtn.textContent = '⏭️ Step';
      stepBtn.addEventListener('click', () => this.simEngine.stepOnce());

      const resetBtn = document.createElement('button');
      resetBtn.className = 'hud-btn danger';
      resetBtn.textContent = '🔄 Reset';
      resetBtn.addEventListener('click', () => this.simEngine.reset(this.appState.activeBiomeId));

      wrap.append(playBtn, stepBtn, resetBtn);
      return wrap;
    }

    _heatmapToggle() {
      const wrap = document.createElement('label');
      wrap.className = 'hud-check';
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = this.appState.showHeatmap;
      cb.addEventListener('change', () => { this.appState.showHeatmap = cb.checked; });
      const span = document.createElement('span');
      span.textContent = 'Mostrar Heatmap';
      wrap.append(cb, span);
      return wrap;
    }

    _slider(prop, label, min, max, step) {
      const wrap = document.createElement('div');
      wrap.className = 'hud-field';
      const l = document.createElement('label');
      const val = document.createElement('span');
      val.className = 'slider-val';
      const input = document.createElement('input');
      input.type = 'range';
      input.min = String(min);
      input.max = String(max);
      input.step = String(step);
      input.value = String(this.appState[prop]);
      val.textContent = Number(this.appState[prop]).toFixed(2);
      input.addEventListener('input', () => {
        this.appState[prop] = parseFloat(input.value);
        val.textContent = Number(this.appState[prop]).toFixed(2);
      });
      l.append(document.createTextNode(label + ' '), val);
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
      status.className = 'hud-note';
      status.textContent = this.apiClient?.isAvailable
        ? 'Backend conectado.'
        : 'Backend no disponible (modo local). La simulación funciona igual.';
      this.refs.galleryStatus = status;

      const btn = document.createElement('button');
      btn.className = 'hud-btn';
      btn.textContent = '💾 Exportar escena (JSON)';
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

      wrap.append(status, btn);
      return wrap;
    }

    /** Sincroniza valores en vivo (se llama cada frame desde sketch). */
    sync() {
      if (!this._built) return;
      const m = this.simEngine.getMetrics();
      if (this.refs.metrics) {
        this.refs.metrics.innerHTML =
          `<div><span>FPS</span><b>${m.fps.toFixed(0)}</b></div>` +
          `<div><span>Plantas</span><b>${m.plantCount}</b></div>` +
          `<div><span>Creciendo</span><b>${m.growingCount ?? 0}</b></div>` +
          `<div><span>Ápices</span><b>${m.activeApexCount}</b></div>` +
          `<div><span>Segmentos</span><b>${m.totalSegments}</b></div>` +
          `<div><span>Ticks</span><b>${m.tickCount}</b></div>`;
      }
      if (this.refs.playBtn) {
        this.refs.playBtn.textContent = this.appState.isPaused ? '▶️ Play' : '⏸️ Pause';
      }
    }
  }

  global.UIManager = UIManager;
})(window);
