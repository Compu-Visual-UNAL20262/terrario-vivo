// @owner Ariadna
// GrammarEditor — live L-System grammar editor panel (Phase B4).
// Classic script: exposes `window.GrammarEditor`. Decoupled from UIManager
// (instantiated by it) per docs/PHASE_A_UIMANAGER_SPLIT.md "extract a panel".
//
// Lets the user edit axiom, rules (F/X), angle, step length, max depth, root
// depth, growth cadence and botanical/aesthetic params, with live validation
// (reusing GrammarValidator — the same limits as api/_lib/validators.js). It
// can register the result as a custom species, run a deterministic preview in
// the live terrarium, and export the preview to SVG via the existing pipeline.

(function (global) {
  'use strict';

  const NUM_CONTROLS = [
    ['angle', 'Ángulo θ (°)', 8, 55, 1],
    ['segmentLength', 'Longitud de paso', 5, 20, 0.5],
    ['maxDepth', 'Profundidad máx.', 2, 7, 1],
    ['rootDepth', 'Profundidad de raíz', 0, 4, 1],
    ['branchProb', 'Prob. de rama', 0.15, 0.65, 0.01],
    ['growthIntervalTicks', 'Cadencia (ticks)', 1, 3, 1],
    ['minLight', 'Luz mínima', 0.05, 0.55, 0.01],
    ['segmentOpacity', 'Opacidad (sombra)', 0.08, 0.55, 0.01]
  ];

  class GrammarEditor {
    /** @param {object} ui The host UIManager (for toasts, refresh, sim access). */
    constructor(ui) {
      this.ui = ui;
      this.appState = ui.appState;
      this.simEngine = ui.simEngine;
      this.refs = {};
      this._modal = null;
      this._previewCount = 0;
    }

    /** Default editable grammar seeded from the active species (or a safe base). */
    _defaults() {
      const V = global.GrammarValidator;
      const biomeId = this.appState.activeBiomeId;
      const active = global.Ecosystems && global.Ecosystems.getSpecies
        ? global.Ecosystems.getSpecies(this.appState.activeSpeciesId)
        : null;
      const base = active || {
        label: 'Mi especie', axiom: 'X', rules: { X: 'F[+X][-X]FX', F: 'FF' },
        angle: 28, segmentLength: 14, maxDepth: 5, rootDepth: 2, branchProb: 0.5,
        growthIntervalTicks: 1, minLight: 0.2, segmentOpacity: 0.3,
        energyCost: 0.02, rootCost: 0.02, terminal: 'leaf',
        colorStem: '#6b4226', colorLeaf: '#22c55e', colorRoot: '#92400e', colorTerminal: '#86efac'
      };
      // Clone through sanitize so the starting point is always valid/bounded.
      return V ? V.sanitize(base, biomeId) : base;
    }

    /** The button that opens the editor (placed by UIManager). */
    buildButton() {
      const btn = document.createElement('button');
      btn.className = 'hud-btn grammar-editor-btn';
      btn.type = 'button';
      btn.textContent = '🧬 Editor de Gramática';
      btn.setAttribute('aria-label', 'Abrir el editor de gramática L-System en vivo');
      btn.addEventListener('click', () => this.open());
      this.refs.openBtn = btn;
      return btn;
    }

    _field(labelText, el) {
      const wrap = document.createElement('div');
      wrap.className = 'hud-field grammar-edit-field';
      const label = document.createElement('label');
      label.textContent = labelText;
      wrap.append(label, el);
      return wrap;
    }

    _text(value, placeholder) {
      const i = document.createElement('input');
      i.type = 'text';
      i.value = value || '';
      if (placeholder) i.placeholder = placeholder;
      i.addEventListener('input', () => this._revalidate());
      return i;
    }

    _number(key, min, max, step, value) {
      const i = document.createElement('input');
      i.type = 'number';
      i.min = String(min); i.max = String(max); i.step = String(step);
      i.value = String(value);
      i.dataset.key = key;
      i.addEventListener('input', () => this._revalidate());
      return i;
    }

    /** Builds (once) and shows the editor modal. */
    open() {
      if (!this._modal) this._build();
      this._loadInto(this._defaults());
      this._revalidate();
      this._modal.style.display = '';
      this._modal.setAttribute('aria-hidden', 'false');
    }

    close() {
      if (this._modal) {
        this._modal.style.display = 'none';
        this._modal.setAttribute('aria-hidden', 'true');
      }
    }

    _build() {
      const modal = document.createElement('div');
      modal.className = 'hud-modal grammar-editor-modal';
      modal.setAttribute('role', 'dialog');
      modal.setAttribute('aria-label', 'Editor de gramática L-System');
      modal.style.display = 'none';

      const panel = document.createElement('div');
      panel.className = 'hud-modal-panel';

      const title = document.createElement('h2');
      title.textContent = '🧬 Editor de Gramática L-System';

      this.refs.label = this._text('', 'Nombre de la especie');
      this.refs.axiom = this._text('', 'Axioma (p. ej. X)');
      this.refs.ruleX = this._text('', 'Regla X (p. ej. F[+X][-X]FX)');
      this.refs.ruleF = this._text('', 'Regla F (p. ej. FF)');

      const terminal = document.createElement('select');
      for (const t of ['leaf', 'polyp', 'flower']) {
        const o = document.createElement('option'); o.value = t; o.textContent = t; terminal.append(o);
      }
      terminal.addEventListener('change', () => this._revalidate());
      this.refs.terminal = terminal;

      const numbersWrap = document.createElement('div');
      numbersWrap.className = 'grammar-edit-numbers';
      this.refs.numbers = {};
      for (const [key, lbl, min, max, step] of NUM_CONTROLS) {
        const input = this._number(key, min, max, step, min);
        this.refs.numbers[key] = input;
        numbersWrap.append(this._field(lbl, input));
      }

      const colorsWrap = document.createElement('div');
      colorsWrap.className = 'grammar-edit-colors';
      this.refs.colors = {};
      for (const [key, lbl] of [
        ['colorStem', 'Tallo'], ['colorLeaf', 'Hoja'],
        ['colorRoot', 'Raíz'], ['colorTerminal', 'Terminal']
      ]) {
        const c = document.createElement('input');
        c.type = 'color';
        c.dataset.key = key;
        c.addEventListener('input', () => this._revalidate());
        this.refs.colors[key] = c;
        colorsWrap.append(this._field(lbl, c));
      }

      const feedback = document.createElement('div');
      feedback.className = 'grammar-edit-feedback';
      this.refs.feedback = feedback;

      // Actions.
      const actions = document.createElement('div');
      actions.className = 'grammar-edit-actions';

      const applyBtn = document.createElement('button');
      applyBtn.className = 'hud-btn positive';
      applyBtn.textContent = '🌱 Aplicar como especie';
      applyBtn.addEventListener('click', () => this.applyAsSpecies());
      this.refs.applyBtn = applyBtn;

      const previewBtn = document.createElement('button');
      previewBtn.className = 'hud-btn';
      previewBtn.textContent = '👁️ Previsualizar en terrario';
      previewBtn.addEventListener('click', () => this.preview());
      this.refs.previewBtn = previewBtn;

      const svgBtn = document.createElement('button');
      svgBtn.className = 'hud-btn';
      svgBtn.textContent = '🎨 Exportar preview SVG';
      svgBtn.addEventListener('click', () => this.exportPreviewSvg());
      this.refs.svgBtn = svgBtn;

      const jsonBtn = document.createElement('button');
      jsonBtn.className = 'hud-btn';
      jsonBtn.textContent = '💾 Exportar especie (JSON)';
      jsonBtn.addEventListener('click', () => this.exportSpeciesJson());
      this.refs.jsonBtn = jsonBtn;

      const closeBtn = document.createElement('button');
      closeBtn.className = 'hud-btn';
      closeBtn.textContent = 'Cerrar';
      closeBtn.addEventListener('click', () => this.close());

      actions.append(applyBtn, previewBtn, svgBtn, jsonBtn, closeBtn);

      const legend = document.createElement('p');
      legend.className = 'hud-note';
      legend.textContent = 'Alfabeto: F trazo · X brote · +/- giro θ · [ ] rama · & caída';

      panel.append(
        title,
        this._field('Nombre', this.refs.label),
        this._field('Axioma', this.refs.axiom),
        this._field('Regla X', this.refs.ruleX),
        this._field('Regla F', this.refs.ruleF),
        this._field('Terminal', terminal),
        numbersWrap, colorsWrap, legend, feedback, actions
      );
      modal.append(panel);
      modal.addEventListener('click', (e) => { if (e.target === modal) this.close(); });

      const host = (typeof document !== 'undefined' && document.body) || this.ui.root;
      if (host && host.appendChild) host.appendChild(modal);
      this._modal = modal;
    }

    /** Populates the form fields from a (sanitized) preset. */
    _loadInto(preset) {
      this.refs.label.value = preset.label || '';
      this.refs.axiom.value = preset.axiom || '';
      this.refs.ruleX.value = (preset.rules && preset.rules.X) || '';
      this.refs.ruleF.value = (preset.rules && preset.rules.F) || '';
      this.refs.terminal.value = preset.terminal || 'leaf';
      for (const [key] of NUM_CONTROLS) {
        if (this.refs.numbers[key] && preset[key] != null) this.refs.numbers[key].value = String(preset[key]);
      }
      for (const key of ['colorStem', 'colorLeaf', 'colorRoot', 'colorTerminal']) {
        if (this.refs.colors[key] && preset[key]) this.refs.colors[key].value = preset[key];
      }
    }

    /** Reads the raw (unsanitized) input currently in the form. */
    readInput() {
      const rules = {};
      const x = (this.refs.ruleX.value || '').trim();
      const f = (this.refs.ruleF.value || '').trim();
      if (x) rules.X = x;
      if (f) rules.F = f;
      const input = {
        label: this.refs.label.value,
        axiom: (this.refs.axiom.value || '').trim(),
        rules,
        terminal: this.refs.terminal.value
      };
      for (const [key] of NUM_CONTROLS) {
        if (this.refs.numbers[key]) input[key] = Number(this.refs.numbers[key].value);
      }
      for (const key of ['colorStem', 'colorLeaf', 'colorRoot', 'colorTerminal']) {
        if (this.refs.colors[key]) input[key] = this.refs.colors[key].value;
      }
      return input;
    }

    /** Validates current input, updates feedback, and toggles action buttons. */
    _revalidate() {
      const V = global.GrammarValidator;
      if (!V) return { ok: false, errors: ['Validador no disponible'] };
      const input = this.readInput();
      const result = V.validateGrammar(input);
      const fb = this.refs.feedback;
      if (fb) {
        if (result.ok) {
          fb.className = 'grammar-edit-feedback ok';
          fb.textContent = '✓ Gramática válida.';
        } else {
          fb.className = 'grammar-edit-feedback error';
          fb.textContent = '✗ ' + result.errors.join(' ');
        }
      }
      const disabled = !result.ok;
      for (const k of ['applyBtn', 'previewBtn', 'svgBtn', 'jsonBtn']) {
        if (this.refs[k]) this.refs[k].disabled = disabled;
      }
      return result;
    }

    /** Builds a sanitized, uniquely-id'd custom preset from the current form. */
    buildPreset(idHint) {
      const V = global.GrammarValidator;
      const biomeId = this.appState.activeBiomeId;
      const preset = V.sanitize(this.readInput(), biomeId);
      preset.id = idHint || ('custom_edit_' + Date.now().toString(36));
      preset.biomeId = biomeId;
      return preset;
    }

    /** Registers the current grammar as a custom species and selects it. */
    applyAsSpecies() {
      const result = this._revalidate();
      if (!result.ok) { this.ui.showToast('Corrige los errores de gramática', 'error'); return null; }
      const biomeId = this.appState.activeBiomeId;
      const preset = this.buildPreset();
      const ok = global.Ecosystems && global.Ecosystems.registerCustomSpecies &&
        global.Ecosystems.registerCustomSpecies(biomeId, preset);
      if (!ok) { this.ui.showToast('No se pudo registrar la especie', 'error'); return null; }
      if (this.ui._refreshSpeciesOptions) this.ui._refreshSpeciesOptions();
      this.appState.activeSpeciesId = preset.id;
      if (this.ui._syncSpeciesSelect) this.ui._syncSpeciesSelect();
      if (global.CONFIG && global.CONFIG.TOOLS) this.appState.activeTool = global.CONFIG.TOOLS.SEED;
      if (this.ui._refreshGrammar) this.ui._refreshGrammar();
      this.ui.showToast('🌱 Especie lista: haz clic en el terrario para plantarla', 'positive');
      this.close();
      return preset;
    }

    /**
     * Deterministic preview: registers the grammar, plants ONE specimen at a
     * default surface spot in the live terrarium and grows it a fixed number of
     * ticks so the result is reproducible. Returns the plant or null.
     */
    preview(ticks = 40) {
      const result = this._revalidate();
      if (!result.ok) { this.ui.showToast('Corrige los errores de gramática', 'error'); return null; }
      const biomeId = this.appState.activeBiomeId;
      const preset = this.buildPreset('custom_preview_' + (++this._previewCount));
      if (!(global.Ecosystems && global.Ecosystems.registerCustomSpecies(biomeId, preset))) {
        this.ui.showToast('No se pudo registrar la gramática', 'error');
        return null;
      }
      const sim = this.simEngine;
      const cx = Math.round((global.CONFIG ? global.CONFIG.CANVAS_WIDTH : 1440) / 2);
      const cy = (global.CONFIG ? global.CONFIG.CANVAS_HEIGHT : 600) - 40;
      const plant = sim.spawnPlant(cx, cy, preset.id);
      if (!plant) { this.ui.showToast('No hay superficie plantable para la preview', 'error'); return null; }
      for (let i = 0; i < ticks; i++) sim.stepOnce();
      if (this.ui._refreshSpeciesOptions) this.ui._refreshSpeciesOptions();
      if (this.ui._refreshGrammar) this.ui._refreshGrammar();
      this.ui.showToast(`👁️ Preview: ${plant.segments.length} segmentos`, 'positive');
      return plant;
    }

    /** Exports the current live scene (incl. the preview) as layered SVG. */
    exportPreviewSvg() {
      if (this.ui._exportSvg) return this.ui._exportSvg();
      this.ui.showToast('Exportación SVG no disponible', 'error');
      return null;
    }

    /** Downloads the current grammar as a species JSON preset. */
    exportSpeciesJson() {
      const result = this._revalidate();
      if (!result.ok) { this.ui.showToast('Corrige los errores de gramática', 'error'); return null; }
      const preset = this.buildPreset();
      try {
        if (typeof document !== 'undefined' && document.createElement) {
          const blob = new Blob([JSON.stringify(preset, null, 2)], { type: 'application/json' });
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = `especie_${preset.id}.json`;
          if (typeof a.click === 'function') a.click();
          URL.revokeObjectURL(url);
        }
        this.ui.showToast('💾 Especie exportada (JSON)', 'positive');
      } catch (e) {
        this.ui.showToast('Error al exportar especie', 'error');
      }
      return preset;
    }
  }

  global.GrammarEditor = GrammarEditor;
  if (typeof module !== 'undefined' && module.exports) module.exports = GrammarEditor;
})(typeof window !== 'undefined' ? window : globalThis);
