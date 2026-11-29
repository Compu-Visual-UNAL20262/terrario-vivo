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

      this.root.appendChild(this._section('🧬 Gramática L-System Activa', [
        this._grammarInspector()
      ]));

      this.root.appendChild(this._section('🧪 Experimentos', [this._experimentButtons()]));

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
        if (key === 'activeBiomeId') { this._refreshSpeciesOptions(); this._refreshGrammar(); }
        if (key === 'activeSpeciesId') { this._syncSpeciesSelect(); this._refreshGrammar(); }
        if (key === 'activeTool') this._syncToolButtons();
      });

      this._built = true;
      this._refreshSpeciesOptions();
      this._syncToolButtons();
      this._refreshGrammar();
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

    // --- Inspector de Gramática L-System en vivo (Actividad 1) ---
    _grammarInspector() {
      const wrap = document.createElement('div');
      wrap.className = 'hud-grammar';

      const specs = document.createElement('div');
      specs.className = 'grammar-specs';
      this.refs.grammarSpecs = specs;

      const rulesTitle = document.createElement('div');
      rulesTitle.className = 'grammar-subtitle';
      rulesTitle.textContent = 'Reglas de producción';

      const rules = document.createElement('pre');
      rules.className = 'grammar-rules';
      this.refs.grammarRules = rules;

      const teleTitle = document.createElement('div');
      teleTitle.className = 'grammar-subtitle';
      teleTitle.textContent = 'Telemetría del último tick';

      const badges = document.createElement('div');
      badges.className = 'grammar-badges';
      this.refs.grammarBadges = badges;

      wrap.append(specs, rulesTitle, rules, teleTitle, badges);
      return wrap;
    }

    /** Mapea el preset a una descripción legible del tropismo dominante. */
    _dominantTropism(sp) {
      if (!sp) return '—';
      if (sp.flowAlignment === 'perpendicular') return 'Corriente perpendicular';
      if (sp.flowAlignment === 'oblique') return 'Corriente oblicua';
      if ((sp.rootDepth || 0) >= 3) return 'Quimiotropismo (raíz)';
      return 'Fototropismo';
    }

    /** Redibuja el bloque de gramática al cambiar de especie. */
    _refreshGrammar() {
      const sp = global.Ecosystems?.getSpecies?.(this.appState.activeSpeciesId);
      const specs = this.refs.grammarSpecs;
      const rules = this.refs.grammarRules;
      if (!specs || !rules) return;

      if (!sp) {
        specs.innerHTML = '';
        rules.textContent = '—';
        return;
      }
      const row = (k, v) =>
        `<div class="g-row"><span>${k}</span><b>${v}</b></div>`;
      const maxDepth = sp.maxDepth ?? sp.branchDepth ?? '—';
      specs.innerHTML =
        row('Especie', sp.label || sp.id) +
        row('Axioma', `<code>${sp.axiom}</code>`) +
        row('Ángulo θ', `${sp.angle}°`) +
        row('Prof. máx. (Tallo / Raíz)', `${maxDepth} / ${sp.rootDepth ?? 0}`) +
        row('Tropismo dominante', this._dominantTropism(sp));

      // Reglas formateadas tipo código: X → F[+X][-X]FX
      const lines = Object.entries(sp.rules || {}).map(([k, v]) => `${k} → ${v}`);
      rules.textContent = lines.length ? lines.join('\n') : '(sin reglas)';
      // Refresca badges aunque no haya ticks nuevos todavía.
      this._refreshTelemetry();
    }

    /** Actualiza los badges de telemetría desde lastTickStats. */
    _refreshTelemetry() {
      const host = this.refs.grammarBadges;
      if (!host) return;
      const stats = (this.simEngine.getMetrics().lastTickStats) || {};
      const badge = (cls, label, val) =>
        `<span class="g-badge ${cls}">${label}: <b>${val || 0}</b></span>`;
      host.innerHTML =
        badge('g-grow', 'Crecidos', stats.grown) +
        badge('g-grow', 'Bifurcados', stats.branched) +
        badge('g-shade', 'Dormantes (sombra)', stats.dormantShade) +
        badge('g-coral', 'Sin nutrientes', stats.dormantNutrients) +
        badge('g-coral', 'Bloqueados', stats.blocked);
    }

    // --- Experimentos prearmados (Actividad 2) ---
    _experimentButtons() {
      const wrap = document.createElement('div');
      wrap.className = 'hud-tools hud-experiments';
      const list = (global.SimulationEngine && global.SimulationEngine.EXPERIMENTS) || [];
      list.forEach((exp) => {
        const b = document.createElement('button');
        b.className = 'hud-btn';
        b.textContent = exp.label;
        b.addEventListener('click', () => {
          this.simEngine.loadExperiment(exp.id);
          // El bioma del experimento se refleja en los selectores.
          this.appState.activeBiomeId = exp.biomeId;
          this._refreshSpeciesOptions();
          this._refreshGrammar();
        });
        wrap.appendChild(b);
      });
      return wrap;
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

      // Compartir por URL: copia la escena actual al portapapeles en #scene=...
      const shareBtn = document.createElement('button');
      shareBtn.className = 'hud-btn positive';
      shareBtn.textContent = '🔗 Copiar enlace de escena';
      shareBtn.addEventListener('click', () => {
        const scene = this.simEngine.exportScene();
        const encoded = UIManager.encodeScene(scene);
        const base = (window.location.origin || '') + (window.location.pathname || '');
        const url = `${base}#scene=${encoded}`;
        this._copyToClipboard(url, shareBtn);
      });

      // --- Galería Comunitaria (Opción A) ---
      const exploreBtn = document.createElement('button');
      exploreBtn.className = 'hud-btn';
      exploreBtn.textContent = '🌍 Explorar Galería';
      exploreBtn.addEventListener('click', () => this._openGalleryModal('explore'));
      this.refs.exploreBtn = exploreBtn;

      const publishBtn = document.createElement('button');
      publishBtn.className = 'hud-btn';
      publishBtn.textContent = '☁️ Publicar en Galería';
      publishBtn.addEventListener('click', () => this._openGalleryModal('publish'));
      this.refs.publishBtn = publishBtn;

      const onlineNote = document.createElement('p');
      onlineNote.className = 'hud-note gallery-online-note';
      onlineNote.textContent = 'Conecta Vercel + Neon para publicar en línea.';
      this.refs.galleryOnlineNote = onlineNote;

      wrap.append(status, btn, shareBtn, exploreBtn, publishBtn, onlineNote);
      // Estado inicial (se re-evalúa tras checkHealth()).
      this.refreshGalleryAvailability();
      return wrap;
    }

    /** Habilita/inhabilita los botones de galería según backend + DB. */
    refreshGalleryAvailability() {
      const online = Boolean(this.apiClient && this.apiClient.isAvailable && this.apiClient.dbConfigured);
      const { exploreBtn, publishBtn, galleryOnlineNote, galleryStatus } = this.refs;
      if (exploreBtn) {
        exploreBtn.disabled = !online;
        exploreBtn.classList.toggle('active', online);
        exploreBtn.title = online ? '' : 'Requiere backend + base de datos';
      }
      if (publishBtn) {
        publishBtn.disabled = !online;
        publishBtn.classList.toggle('positive', online);
        publishBtn.title = online ? '' : 'Requiere backend + base de datos';
      }
      if (galleryOnlineNote) {
        galleryOnlineNote.style.display = online ? 'none' : '';
      }
      if (galleryStatus) {
        galleryStatus.textContent = online
          ? 'Galería en línea conectada.'
          : (this.apiClient && this.apiClient.isAvailable
            ? 'Backend activo, base de datos no configurada.'
            : 'Backend no disponible (modo local). La simulación funciona igual.');
      }
    }

    /** Copia texto al portapapeles con confirmación visual "¡Copiado!". */
    _copyToClipboard(text, btn) {
      const original = btn.textContent;
      const done = () => {
        btn.textContent = '✅ ¡Copiado!';
        btn.classList.add('active');
        setTimeout(() => { btn.textContent = original; btn.classList.remove('active'); }, 1400);
      };
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(text).then(done).catch(() => this._fallbackCopy(text, done));
        } else {
          this._fallbackCopy(text, done);
        }
      } catch {
        this._fallbackCopy(text, done);
      }
    }

    _fallbackCopy(text, done) {
      try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
        done();
      } catch (e) {
        console.warn('No se pudo copiar el enlace:', e, text);
      }
    }

    // ================================================================
    // Modal de Galería Comunitaria (Explorar / Publicar)
    // ================================================================
    _biomeLabel(biomeId) {
      return { FOREST: 'Bosque', CORAL_REEF: 'Arrecife', ARID_CAVE: 'Árido' }[biomeId] || biomeId;
    }

    _biomePlaceholderColor(biomeId) {
      return { FOREST: '#dcfce7', CORAL_REEF: '#e0f2fe', ARID_CAVE: '#fef9c3' }[biomeId] || '#f1f5f9';
    }

    /** Construye el DOM del modal una sola vez (oculto por defecto). */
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

      const header = document.createElement('div');
      header.className = 'gallery-header';
      const title = document.createElement('h2');
      title.className = 'gallery-title';
      title.textContent = '🌍 Galería Comunitaria';
      const closeBtn = document.createElement('button');
      closeBtn.className = 'gallery-close';
      closeBtn.textContent = '✕';
      closeBtn.setAttribute('aria-label', 'Cerrar');
      closeBtn.addEventListener('click', () => this._closeGalleryModal());
      header.append(title, closeBtn);

      // Pestañas Explorar / Publicar.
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
        // Degradación: no abrir si no hay backend/DB.
        return;
      }
      this._ensureGalleryModal().style.display = 'flex';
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

    // --- Vista Explorar ---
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
        if (data && data.ok && data.sceneData) {
          this.simEngine.importScene(data.sceneData);
          this._refreshSpeciesOptions();
          this._refreshGrammar();
          // Actualiza la URL con ?id=<id> sin recargar la página.
          try {
            const url = new URL(window.location.href);
            url.searchParams.set('id', id);
            url.hash = '';
            window.history.replaceState(null, '', url.toString());
          } catch { /* entorno sin history: ignorar */ }
          this._closeGalleryModal();
        } else if (btn) {
          btn.textContent = (data && data.error) || 'Error';
          setTimeout(() => { btn.textContent = original; btn.disabled = false; }, 1600);
        }
      });
    }

    // --- Vista Publicar ---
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
      label.textContent = '✅ ¡Publicado! Enlace directo:';
      const base = (window.location.origin || '') + (window.location.pathname || '');
      const link = `${base}?id=${id}`;
      const copyBtn = document.createElement('button');
      copyBtn.className = 'hud-btn';
      copyBtn.textContent = `🔗 ${link}`;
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
      // Telemetría del inspector de gramática (badges del último tick).
      this._refreshTelemetry();
    }

    // --- Códec de escena para compartir por hash URL (#scene=...) ---
    /** Serializa una escena a base64 url-safe. */
    static encodeScene(scene) {
      const json = JSON.stringify(scene);
      let b64;
      if (typeof btoa === 'function') {
        // Codifica UTF-8 de forma segura antes de btoa.
        b64 = btoa(unescape(encodeURIComponent(json)));
      } else if (typeof Buffer !== 'undefined') {
        b64 = Buffer.from(json, 'utf8').toString('base64');
      } else {
        return '';
      }
      return b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    }

    /** Decodifica una escena desde base64 url-safe (o null si es inválida). */
    static decodeScene(encoded) {
      try {
        let b64 = String(encoded).replace(/-/g, '+').replace(/_/g, '/');
        while (b64.length % 4) b64 += '=';
        let json;
        if (typeof atob === 'function') {
          json = decodeURIComponent(escape(atob(b64)));
        } else if (typeof Buffer !== 'undefined') {
          json = Buffer.from(b64, 'base64').toString('utf8');
        } else {
          return null;
        }
        const scene = JSON.parse(json);
        return (scene && scene.version === 1) ? scene : null;
      } catch (e) {
        console.warn('[UIManager] hash de escena inválido:', e);
        return null;
      }
    }
  }

  global.UIManager = UIManager;
})(window);
