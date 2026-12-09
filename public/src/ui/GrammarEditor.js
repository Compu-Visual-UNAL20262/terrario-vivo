// @owner Ariadna
// GrammarEditor — live L-System grammar editor modal form (Phase B4).
// Classic script: exposes `window.GrammarEditor`. Decoupled from UIManager
// (instantiated by it) per docs/PHASE_A_UIMANAGER_SPLIT.md "extract a panel".
//
// Lets the user edit axiom, rules (F/X), angle, step length, max depth, root
// depth, growth cadence and botanical/aesthetic params inside a centered popup
// form with live validation (reusing GrammarValidator — the same limits as
// api/_lib/validators.js) and a live inline SVG preview. It can register the
// result as a custom species, run a deterministic preview in the live
// terrarium, and export the preview to SVG or JSON via the existing pipeline.

(function (global) {
  'use strict';

  const NUM_CONTROLS = [
    ['angle', 'Ángulo θ (°)', 8, 55, 1],
    ['segmentLength', 'Longitud de paso', 5, 34, 0.5],
    ['maxDepth', 'Profundidad máx.', 2, 8, 1],
    ['rootDepth', 'Profundidad de raíz', 0, 4, 1],
    ['branchProb', 'Prob. de rama', 0.15, 0.85, 0.01],
    ['growthIntervalTicks', 'Cadencia (ticks)', 1, 3, 1],
    ['minLight', 'Luz mínima', 0.05, 0.55, 0.01],
    ['segmentOpacity', 'Opacidad (sombra)', 0.08, 0.55, 0.01]
  ];

  const ALPHABET_BTNS = [
    ['F', 'F · trazo'],
    ['X', 'X · brote'],
    ['+', '+ · giro'],
    ['-', '- · giro'],
    ['[', '[ · abrir rama'],
    [']', '] · cerrar rama'],
    ['&', '& · caída']
  ];

  const BIOME_LABELS = {
    FOREST: 'Bosque Templado',
    CORAL_REEF: 'Arrecife de Coral',
    ARID_CAVE: 'Cueva Árida'
  };

  const PREVIEW_BG = {
    FOREST: { sky: '#dff2ff', ground: '#5c3318' },
    CORAL_REEF: { sky: '#c6eef7', ground: '#3f586b' },
    ARID_CAVE: { sky: '#f4e4cc', ground: '#94683b' }
  };

  let _fieldSeq = 0;

  class GrammarEditor {
    /** @param {object} ui The host UIManager (for toasts, refresh, sim access). */
    constructor(ui) {
      this.ui = ui;
      this.appState = ui.appState;
      this.simEngine = ui.simEngine;
      this.refs = {};
      this._modal = null;
      this._panel = null;
      this._previewCount = 0;
      this._previewEnv = null;
      this._previewLs = null;
      this._previewKey = '';
      this._previewPlant = null;
      this._previewBox = null;
      this._lastGrammarInput = null;
      this._baseExtras = null;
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
      // Clone through sanitize so the starting point is always valid/bounded,
      // preserving non-form ecological traits (flowAlignment, costs, anchors).
      const clean = V ? V.sanitize(base, biomeId) : { ...base };
      if (Array.isArray(base.anchorSubstrates) && base.anchorSubstrates.length) {
        clean.anchorSubstrates = base.anchorSubstrates.slice();
      }
      if (base.isAnchorable) clean.isAnchorable = true;
      clean._sourceBiomeId = base.biomeId || biomeId;
      return clean;
    }

    /** The button that opens the editor (placed by UIManager). */
    buildButton() {
      const btn = document.createElement('button');
      btn.className = 'hud-btn grammar-editor-btn';
      btn.type = 'button';
      btn.textContent = 'Editor de Gramática';
      btn.setAttribute('aria-label', 'Abrir el editor de gramática L-System en vivo');
      btn.addEventListener('click', () => this.open());
      this.refs.openBtn = btn;
      return btn;
    }

    _field(labelText, el, hintText) {
      const wrap = document.createElement('div');
      wrap.className = 'hud-field grammar-edit-field';
      const id = el.id || ('ge-field-' + (++_fieldSeq));
      el.id = id;
      const label = document.createElement('label');
      label.setAttribute('for', id);
      label.textContent = labelText;
      if (hintText) {
        const hint = document.createElement('span');
        hint.className = 'grammar-field-hint';
        hint.textContent = hintText;
        label.append(' ', hint);
      }
      wrap.append(label, el);
      return wrap;
    }

    _text(value, placeholder, opts = {}) {
      const i = document.createElement('input');
      i.type = 'text';
      i.value = value || '';
      if (placeholder) i.placeholder = placeholder;
      if (opts.maxLength) i.maxLength = opts.maxLength;
      if (opts.code) {
        i.className = 'grammar-code-input';
        i.autocomplete = 'off';
        i.spellcheck = false;
        i.addEventListener('focus', () => { this._lastGrammarInput = i; });
      }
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

    /** Builds (once) and shows the editor popup form. */
    open() {
      if (!this._modal) this._build();
      this._previewKey = '';
      this._loadInto(this._defaults());
      this._syncBiomeContext();
      this._revalidate();
      this._modal.style.display = 'flex';
      this._modal.setAttribute('aria-hidden', 'false');
      if (this.refs.label && typeof this.refs.label.focus === 'function') {
        this.refs.label.focus();
      } else if (this._panel && typeof this._panel.focus === 'function') {
        this._panel.focus();
      }
    }

    close() {
      if (this._modal) {
        this._modal.style.display = 'none';
        this._modal.setAttribute('aria-hidden', 'true');
      }
    }

    isOpen() {
      return Boolean(this._modal && this._modal.style && this._modal.style.display !== 'none');
    }

    _syncBiomeContext() {
      const biomeId = this.appState.activeBiomeId || 'FOREST';
      if (this.refs.biomeTag) {
        this.refs.biomeTag.textContent = BIOME_LABELS[biomeId] || biomeId;
      }
      if (this.refs.reefNote) {
        this.refs.reefNote.style.display = biomeId === 'CORAL_REEF' ? '' : 'none';
      }
    }

    _insertSymbol(sym) {
      const target = this._lastGrammarInput || this.refs.ruleX;
      if (!target) return;
      const val = target.value || '';
      const start = typeof target.selectionStart === 'number' ? target.selectionStart : val.length;
      const end = typeof target.selectionEnd === 'number' ? target.selectionEnd : val.length;
      target.value = val.slice(0, start) + sym + val.slice(end);
      if (typeof target.focus === 'function') target.focus();
      if (typeof target.setSelectionRange === 'function') {
        const pos = start + sym.length;
        target.setSelectionRange(pos, pos);
      }
      this._revalidate();
    }

    _buildHeader() {
      const header = document.createElement('div');
      header.className = 'grammar-edit-header';

      const titleWrap = document.createElement('div');
      titleWrap.className = 'grammar-edit-title-wrap';
      const title = document.createElement('h2');
      title.className = 'grammar-edit-title';
      title.textContent = 'Editor de Gramática L-System';
      const biomeTag = document.createElement('span');
      biomeTag.className = 'grammar-edit-biome';
      this.refs.biomeTag = biomeTag;
      titleWrap.append(title, biomeTag);

      const closeIconBtn = document.createElement('button');
      closeIconBtn.className = 'grammar-edit-close modal-close-x';
      closeIconBtn.type = 'button';
      closeIconBtn.textContent = '';
      closeIconBtn.setAttribute('aria-label', 'Cerrar');
      closeIconBtn.addEventListener('click', () => this.close());
      this.refs.closeIconBtn = closeIconBtn;

      header.append(titleWrap, closeIconBtn);
      return header;
    }

    _buildPreviewBox() {
      const card = document.createElement('div');
      card.className = 'grammar-edit-preview-card';

      const head = document.createElement('div');
      head.className = 'grammar-edit-preview-head';
      const lbl = document.createElement('span');
      lbl.textContent = 'Vista previa en vivo';
      const meta = document.createElement('span');
      meta.className = 'grammar-edit-preview-meta';
      this.refs.previewMeta = meta;
      head.append(lbl, meta);

      const stage = document.createElement('div');
      stage.className = 'grammar-edit-preview-stage';
      this.refs.previewStage = stage;

      card.append(head, stage);
      return card;
    }

    _build() {
      const limits = (global.GrammarValidator && global.GrammarValidator.LIMITS) || { AXIOM_MAX: 16, RULE_MAX: 28 };
      const modal = document.createElement('div');
      modal.className = 'hud-modal grammar-editor-modal';
      modal.setAttribute('role', 'dialog');
      modal.setAttribute('aria-modal', 'true');
      modal.setAttribute('aria-hidden', 'true');
      modal.setAttribute('aria-label', 'Editor de gramática L-System');
      modal.style.display = 'none';

      const panel = document.createElement('div');
      panel.className = 'hud-modal-panel';
      panel.tabIndex = -1;
      this._panel = panel;

      const form = document.createElement('form');
      form.className = 'grammar-edit-body';
      form.addEventListener('submit', (e) => e.preventDefault());

      // --- Top area: Identity & rules + Live SVG preview ---
      this.refs.label = this._text('', 'Nombre de la especie', { maxLength: 60 });
      this.refs.axiom = this._text('', 'Axioma (p. ej. X)', { maxLength: limits.AXIOM_MAX, code: true });
      this.refs.ruleX = this._text('', 'Regla X (p. ej. F[+X][-X]FX)', { maxLength: limits.RULE_MAX, code: true });
      this.refs.ruleF = this._text('', 'Regla F (p. ej. FF)', { maxLength: limits.RULE_MAX, code: true });
      this._lastGrammarInput = this.refs.ruleX;

      const terminal = document.createElement('select');
      for (const [val, text] of [['leaf', 'Hoja (leaf)'], ['polyp', 'Pólipo (polyp)'], ['flower', 'Flor (flower)']]) {
        const o = document.createElement('option');
        o.value = val;
        o.textContent = text;
        terminal.append(o);
      }
      terminal.addEventListener('change', () => this._revalidate());
      this.refs.terminal = terminal;

      const identityRow = document.createElement('div');
      identityRow.className = 'grammar-edit-row-2';
      identityRow.append(
        this._field('Nombre', this.refs.label),
        this._field('Terminal', terminal)
      );

      const symbolBar = document.createElement('div');
      symbolBar.className = 'grammar-symbol-bar';
      symbolBar.setAttribute('aria-label', 'Insertar símbolo L-System');
      for (const [sym, titleText] of ALPHABET_BTNS) {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'grammar-symbol-chip';
        chip.textContent = sym;
        chip.title = titleText;
        chip.addEventListener('click', () => this._insertSymbol(sym));
        symbolBar.append(chip);
      }

      const legend = document.createElement('p');
      legend.className = 'hud-note grammar-edit-legend';
      legend.textContent = 'Alfabeto: F trazo · X brote · +/- giro θ · [ ] rama · & caída';

      const rulesCol = document.createElement('div');
      rulesCol.className = 'grammar-edit-section grammar-edit-rules-col';
      const rulesHeading = document.createElement('h3');
      rulesHeading.className = 'grammar-edit-section-title';
      rulesHeading.textContent = 'Identidad y reglas L-System';
      rulesCol.append(
        rulesHeading,
        identityRow,
        this._field('Axioma', this.refs.axiom, `(máx. ${limits.AXIOM_MAX})`),
        this._field('Regla X (brote)', this.refs.ruleX, `(máx. ${limits.RULE_MAX})`),
        this._field('Regla F (trazo)', this.refs.ruleF, `(máx. ${limits.RULE_MAX})`),
        symbolBar,
        legend
      );

      const topGrid = document.createElement('div');
      topGrid.className = 'grammar-edit-top';
      topGrid.append(rulesCol, this._buildPreviewBox());

      // --- Live validation feedback ---
      const feedback = document.createElement('div');
      feedback.className = 'grammar-edit-feedback';
      feedback.setAttribute('role', 'status');
      feedback.setAttribute('aria-live', 'polite');
      this.refs.feedback = feedback;

      // --- Parameters section (2-column grid) ---
      const numSection = document.createElement('div');
      numSection.className = 'grammar-edit-section';
      const numTitle = document.createElement('h3');
      numTitle.className = 'grammar-edit-section-title';
      numTitle.textContent = 'Parámetros geométricos y ecológicos';

      const numbersWrap = document.createElement('div');
      numbersWrap.className = 'grammar-edit-numbers';
      this.refs.numbers = {};
      for (const [key, lbl, min, max, step] of NUM_CONTROLS) {
        const input = this._number(key, min, max, step, min);
        this.refs.numbers[key] = input;
        numbersWrap.append(this._field(lbl, input, `(${min}–${max})`));
      }

      const reefNote = document.createElement('p');
      reefNote.className = 'hud-note grammar-edit-reef-note';
      reefNote.textContent = 'En Arrecife de Coral los corales no generan raíces (se ajusta a 0).';
      reefNote.style.display = 'none';
      this.refs.reefNote = reefNote;
      numSection.append(numTitle, numbersWrap, reefNote);

      // --- Colors section (4-column grid) ---
      const colorSection = document.createElement('div');
      colorSection.className = 'grammar-edit-section';
      const colorTitle = document.createElement('h3');
      colorTitle.className = 'grammar-edit-section-title';
      colorTitle.textContent = 'Paleta de colores';

      const colorsWrap = document.createElement('div');
      colorsWrap.className = 'grammar-edit-colors';
      this.refs.colors = {};
      this.refs.colorHex = {};
      for (const [key, lbl] of [
        ['colorStem', 'Tallo'], ['colorLeaf', 'Hoja'],
        ['colorRoot', 'Raíz'], ['colorTerminal', 'Terminal']
      ]) {
        const pickerRow = document.createElement('div');
        pickerRow.className = 'grammar-color-picker';
        const c = document.createElement('input');
        c.type = 'color';
        c.dataset.key = key;
        const hex = document.createElement('span');
        hex.className = 'grammar-color-hex';
        c.addEventListener('input', () => {
          hex.textContent = c.value;
          this._revalidate();
        });
        this.refs.colors[key] = c;
        this.refs.colorHex[key] = hex;
        pickerRow.append(c, hex);
        colorsWrap.append(this._field(lbl, pickerRow));
      }
      colorSection.append(colorTitle, colorsWrap);

      form.append(topGrid, numSection, colorSection);

      // --- Footer actions ---
      const actions = document.createElement('div');
      actions.className = 'grammar-edit-actions';

      const applyBtn = document.createElement('button');
      applyBtn.className = 'hud-btn positive';
      applyBtn.type = 'button';
      applyBtn.textContent = 'Crear especie';
      applyBtn.title = 'Guarda esta gramática como nueva especie y equipa la herramienta Semilla';
      applyBtn.addEventListener('click', () => this.applyAsSpecies());
      this.refs.applyBtn = applyBtn;

      const svgBtn = document.createElement('button');
      svgBtn.className = 'hud-btn';
      svgBtn.type = 'button';
      svgBtn.textContent = 'Exportar SVG';
      svgBtn.addEventListener('click', () => this.exportPreviewSvg());
      this.refs.svgBtn = svgBtn;

      const jsonBtn = document.createElement('button');
      jsonBtn.className = 'hud-btn';
      jsonBtn.type = 'button';
      jsonBtn.textContent = 'Exportar JSON';
      jsonBtn.addEventListener('click', () => this.exportSpeciesJson());
      this.refs.jsonBtn = jsonBtn;

      const closeBtn = document.createElement('button');
      closeBtn.className = 'hud-btn';
      closeBtn.type = 'button';
      closeBtn.textContent = 'Cerrar';
      closeBtn.addEventListener('click', () => this.close());

      actions.append(applyBtn, svgBtn, jsonBtn, closeBtn);

      panel.append(this._buildHeader(), form, feedback, actions);
      modal.append(panel);
      modal.addEventListener('click', (e) => { if (e.target === modal) this.close(); });

      const host = (typeof document !== 'undefined' && document.body) || this.ui.root;
      if (host && host.appendChild) host.appendChild(modal);
      this._modal = modal;
    }

    /** Populates the form fields from a (sanitized) preset. */
    _loadInto(preset) {
      this._baseExtras = {
        biomeId: preset._sourceBiomeId || preset.biomeId || this.appState.activeBiomeId,
        flowAlignment: preset.flowAlignment,
        energyCost: preset.energyCost,
        rootCost: preset.rootCost,
        anchorSubstrates: Array.isArray(preset.anchorSubstrates) ? preset.anchorSubstrates.slice() : null,
        isAnchorable: Boolean(preset.isAnchorable)
      };
      this.refs.label.value = preset.label || '';
      this.refs.axiom.value = preset.axiom || '';
      this.refs.ruleX.value = (preset.rules && preset.rules.X) || '';
      this.refs.ruleF.value = (preset.rules && preset.rules.F) || '';
      this.refs.terminal.value = preset.terminal || 'leaf';
      for (const [key] of NUM_CONTROLS) {
        if (this.refs.numbers[key] && preset[key] != null) this.refs.numbers[key].value = String(preset[key]);
      }
      for (const key of ['colorStem', 'colorLeaf', 'colorRoot', 'colorTerminal']) {
        if (this.refs.colors[key] && preset[key]) {
          this.refs.colors[key].value = preset[key];
          if (this.refs.colorHex && this.refs.colorHex[key]) {
            this.refs.colorHex[key].textContent = preset[key];
          }
        }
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
      if (this._baseExtras && this._baseExtras.biomeId === this.appState.activeBiomeId) {
        if (this._baseExtras.flowAlignment) input.flowAlignment = this._baseExtras.flowAlignment;
        if (Number.isFinite(this._baseExtras.energyCost)) input.energyCost = this._baseExtras.energyCost;
        if (Number.isFinite(this._baseExtras.rootCost)) input.rootCost = this._baseExtras.rootCost;
        if (Array.isArray(this._baseExtras.anchorSubstrates)) {
          input.anchorSubstrates = this._baseExtras.anchorSubstrates.slice();
        }
        if (this._baseExtras.isAnchorable) input.isAnchorable = true;
      }
      return input;
    }

    /** Validates current input, updates feedback + mini preview, and toggles action buttons. */
    _revalidate() {
      const V = global.GrammarValidator;
      if (!V) return { ok: false, errors: ['Validador no disponible'] };
      const input = this.readInput();
      const result = V.validateGrammar(input);
      const fb = this.refs.feedback;
      if (fb) {
        if (result.ok) {
          fb.className = 'grammar-edit-feedback ok';
          fb.textContent = 'Gramática válida.';
        } else {
          fb.className = 'grammar-edit-feedback error';
          fb.textContent = result.errors.join(' ');
        }
      }
      const disabled = !result.ok;
      for (const k of ['applyBtn', 'svgBtn', 'jsonBtn']) {
        if (this.refs[k]) this.refs[k].disabled = disabled;
      }
      this._renderMiniPreview(result, input);
      return result;
    }

    /**
     * Renders an isolated deterministic live SVG preview inside the popup form
     * using EnvironmentGrid + LSystemEngine + SvgExport without mutating the
     * live terrarium or Ecosystems custom registry.
     */
    _renderMiniPreview(validation, input) {
      const stage = this.refs.previewStage;
      const meta = this.refs.previewMeta;
      if (!stage) return;

      if (!validation || !validation.ok) {
        this._previewKey = '';
        this._previewPlant = null;
        this._previewBox = null;
        if (meta) meta.textContent = 'Inválida';
        stage.innerHTML = '<div class="grammar-preview-empty">Corrige los errores para previsualizar</div>';
        return;
      }

      const biomeId = this.appState.activeBiomeId || 'FOREST';
      const cacheKey = biomeId + '|' + JSON.stringify(input);
      if (cacheKey === this._previewKey) return;
      this._previewKey = cacheKey;

      if (!global.EnvironmentGrid || !global.LSystemEngine || !global.SvgExport || !global.SegmentStyle || !global.CONFIG) {
        this._previewPlant = null;
        this._previewBox = null;
        if (meta) meta.textContent = '';
        stage.innerHTML = '';
        return;
      }

      try {
        const cfg = global.CONFIG;
        const S = cfg.SUBSTRATES;
        const W = cfg.CANVAS_WIDTH || 1440;
        const H = cfg.CANVAS_HEIGHT || 600;
        const env = this._previewEnv || (this._previewEnv = new global.EnvironmentGrid());
        env.reset(biomeId);
        const ls = this._previewLs || (this._previewLs = new global.LSystemEngine());
        ls.resetSequence();

        const cx = Math.round(W / 2);
        const surface = env.findPlantableSurface(cx, 0);
        const spawnX = surface ? surface.x : cx;
        const spawnY = surface ? surface.y : H - 12 * (cfg.CELL_SIZE || 16);

        const preset = this.buildPreset('inline_preview');
        const plant = ls.createPlant(spawnX, spawnY, preset);
        const snapshot = env.createSnapshot();
        const appParams = {
          tropismStrength: this.appState.tropismStrength ?? 0.35,
          nutrientAvailability: this.appState.nutrientAvailability ?? 1.0
        };

        for (let t = 0; t < 40 && plant.growing; t++) {
          const proposals = plant.step(snapshot, appParams) || [];
          const accepted = [];
          const rejected = [];
          for (const p of proposals) {
            const dest = env.getCellAt(p.x2, p.y2);
            if (!dest) { rejected.push(p); continue; }
            if (p.isRoot && (dest.substrateType === S.AIR || dest.substrateType === S.WATER)) {
              rejected.push(p); continue;
            }
            if (!p.isRoot && (dest.substrateType === S.SOIL || dest.substrateType === S.SAND)) {
              rejected.push(p); continue;
            }
            if (p.isRoot) {
              const taken = env.consumeNutrients(Math.floor(p.x2 / env.cell), Math.floor(p.y2 / env.cell), p.nutrientCost || 0.02, biomeId);
              plant.addEnergy(taken * 1.2);
            }
            accepted.push(p);
          }
          plant.commitProposals({ accepted, rejected });
          // Keep light preview growing smoothly even without root pumping on rootless tests.
          if (plant.energy < 0.25) plant.energy = 0.25;
        }

        const segs = plant.segments || [];
        if (meta) meta.textContent = `${segs.length} segs`;

        if (!segs.length) {
          this._previewPlant = null;
          this._previewBox = null;
          stage.innerHTML = '<div class="grammar-preview-empty">Sin segmentos aún (añade F o regla X)</div>';
          return;
        }

        let minX = spawnX, maxX = spawnX, minY = spawnY, maxY = spawnY;
        for (const s of segs) {
          if (s.x1 < minX) minX = s.x1;
          if (s.x2 < minX) minX = s.x2;
          if (s.x1 > maxX) maxX = s.x1;
          if (s.x2 > maxX) maxX = s.x2;
          if (s.y1 < minY) minY = s.y1;
          if (s.y2 < minY) minY = s.y2;
          if (s.y1 > maxY) maxY = s.y1;
          if (s.y2 > maxY) maxY = s.y2;
        }
        const pad = 26;
        const rawW = Math.max(120, Math.round((maxX - minX) + pad * 2));
        const rawH = Math.max(120, Math.round((maxY - minY) + pad * 2));
        const midX = (minX + maxX) / 2;
        const midY = (minY + maxY) / 2;
        const vx = Math.round(midX - rawW / 2);
        const vy = Math.round(midY - rawH / 2);

        this._previewPlant = plant;
        this._previewBox = { x: vx, y: vy, w: rawW, h: rawH };

        const palette = PREVIEW_BG[biomeId] || PREVIEW_BG.FOREST;
        let svg = global.SvgExport.buildSvg([plant], {
          width: W,
          height: H,
          segmentStyle: global.SegmentStyle
        });
        const gx = vx - 1000;
        const gw = rawW + 2000;
        const gh = Math.max(40, vy + rawH + 1000 - spawnY);
        const groundRect = `<rect x="${gx}" y="${Math.round(spawnY)}" width="${gw}" height="${gh}" fill="${palette.ground}" opacity="0.28" />` +
          `<line x1="${gx}" y1="${Math.round(spawnY)}" x2="${gx + gw}" y2="${Math.round(spawnY)}" stroke="${palette.ground}" stroke-width="2" stroke-opacity="0.55" />`;

        svg = svg
          .replace(/^<\?xml[^>]*>\s*/, '')
          .replace(
            /<svg\b[^>]*>/,
            `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vx} ${vy} ${rawW} ${rawH}" preserveAspectRatio="xMidYMid meet" style="background:${palette.sky}">${groundRect}`
          );
        stage.innerHTML = svg;
      } catch (_e) {
        this._previewPlant = null;
        this._previewBox = null;
        if (meta) meta.textContent = '';
      }
    }

    /** Builds a sanitized, uniquely-id'd custom preset from the current form. */
    buildPreset(idHint) {
      const V = global.GrammarValidator;
      const biomeId = this.appState.activeBiomeId;
      const raw = this.readInput();
      const preset = V.sanitize(raw, biomeId);
      if (Array.isArray(raw.anchorSubstrates) && raw.anchorSubstrates.length) {
        preset.anchorSubstrates = raw.anchorSubstrates.slice();
      }
      if (raw.isAnchorable) preset.isAnchorable = true;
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
      if ('inspectorEnabled' in this.appState) this.appState.inspectorEnabled = false;
      if (global.CONFIG && global.CONFIG.TOOLS) this.appState.activeTool = global.CONFIG.TOOLS.SEED;
      if (this.ui._refreshGrammar) this.ui._refreshGrammar();
      this.ui.showToast('Especie lista: haz clic en el terrario para plantarla', 'positive');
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
      this.ui.showToast(`Preview en terrario: ${plant.segments.length} segmentos`, 'positive');
      return plant;
    }

    /** Exports the live preview specimen as a tightly framed layered SVG (falls back to scene export). */
    exportPreviewSvg() {
      const result = this._revalidate();
      if (!result.ok) { this.ui.showToast('Corrige los errores de gramática', 'error'); return null; }
      if (this._previewPlant && this._previewBox && global.SvgExport && global.SegmentStyle) {
        try {
          const cfg = global.CONFIG || {};
          const box = this._previewBox;
          let svg = global.SvgExport.buildSvg([this._previewPlant], {
            width: cfg.CANVAS_WIDTH || 1440,
            height: cfg.CANVAS_HEIGHT || 600,
            segmentStyle: global.SegmentStyle,
            background: null
          });
          svg = svg.replace(
            /<svg\b[^>]*>/,
            `<svg xmlns="http://www.w3.org/2000/svg" width="${box.w}" height="${box.h}" viewBox="${box.x} ${box.y} ${box.w} ${box.h}">`
          );
          if (typeof document !== 'undefined' && typeof document.createElement === 'function') {
            const rawName = (this.refs.label && this.refs.label.value) || 'especie';
            const slug = rawName.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'especie';
            const blob = new Blob([svg], { type: 'image/svg+xml' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `${slug}_${Date.now()}.svg`;
            if (typeof a.click === 'function') a.click();
            URL.revokeObjectURL(url);
          }
          this.ui.showToast('SVG de la especie exportado', 'positive');
          return svg;
        } catch (_e) {
          this.ui.showToast('Error al exportar SVG', 'error');
          return null;
        }
      }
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
        this.ui.showToast('Especie exportada (JSON)', 'positive');
      } catch (e) {
        this.ui.showToast('Error al exportar especie', 'error');
      }
      return preset;
    }
  }

  global.GrammarEditor = GrammarEditor;
  if (typeof module !== 'undefined' && module.exports) module.exports = GrammarEditor;
})(typeof window !== 'undefined' ? window : globalThis);
