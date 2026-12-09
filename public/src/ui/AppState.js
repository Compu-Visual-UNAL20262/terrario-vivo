// @owner Ariadna
// AppState — single reactive source of truth for UI and simulation controls.
// Classic script: exposes `window.AppState`.
//
// CONTRACT v3.1
//   Reactive state properties (with validating, notifying setters):
//     activeBiomeId        string  (CONFIG.BIOMES)
//     activeSpeciesId      string  (species ID belonging to the active biome)
//     activeTool           string  (CONFIG.TOOLS)
//     isPaused             boolean
//     showHeatmap          boolean
//     heatmapLayer         string  ('all' | 'light' | 'nutrients')  default 'all'
//     growthSpeed          number  [0.25 .. 2.0]  default 1.0
//     tropismStrength      number  [0.0 .. 1.0]   default 0.5
//     nutrientAvailability number  [0.0 .. 1.0]   default 0.7
//     diurnalEnabled       boolean                default false (opt-in solar cycle)
//     solarTime            number  [0.0 .. 1.0)   default 0.25 (wraps; 0 sunrise,
//                                  0.25 noon, 0.5 sunset, 0.75 midnight)
//     diurnalSpeed         number  [0.25 .. 4.0]  default 1.0 (x CONFIG.DIURNAL.DAY_SECONDS)
//     nightMode            boolean                default false (visual-only night sky)
//     ambientFaunaEnabled  boolean                default true
//   Subscription:
//     subscribe(fn) -> unsubscribe()   fn(state, changedKey)
//   Changing activeBiomeId automatically resets activeSpeciesId to the biome's
//   first valid species.

(function (global) {
  'use strict';

  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, Number(v)));

  class AppState {
    constructor() {
      this._listeners = new Set();

      // Defaults (initial biome: FOREST)
      this._activeBiomeId = CONFIG.BIOMES.FOREST;
      this._activeSpeciesId = this._firstSpeciesOf(this._activeBiomeId);
      this._activeTool = CONFIG.TOOLS.SEED;
      this._isPaused = false;
      this._showHeatmap = false;
      this._heatmapLayer = 'all';
      this._growthSpeed = 1.0;
      this._tropismStrength = 0.5;
      this._nutrientAvailability = 0.7;
      // Diurnal solar cycle (stepped by SimulationEngine.runTick when enabled).
      this._diurnalEnabled = false;
      this._solarTime = 0.25;
      this._diurnalSpeed = 1.0;
      this._nightMode = false;
      this._ambientFaunaEnabled = true;
      // Ariadna: dedicated biological inspection and environmental lab state.
      this._selectedPlantId = null;
      this._inspectorEnabled = false;
      this._activeClimate = 'normal';
      this._rockMode = 'place';
      this._rockRadius = 2;
    }

    /** Returns the first valid species ID of a biome (via Ecosystems if loaded). */
    _firstSpeciesOf(biomeId) {
      try {
        const list = global.Ecosystems?.getSpeciesByBiome?.(biomeId) || [];
        return list.length ? list[0].id : null;
      } catch {
        return null;
      }
    }

    // --- Simple pub/sub ---
    /** @param {(state: AppState, changedKey: string) => void} fn */
    subscribe(fn) {
      if (typeof fn !== 'function') return () => {};
      this._listeners.add(fn);
      return () => this._listeners.delete(fn);
    }

    _notify(changedKey) {
      for (const fn of this._listeners) {
        try {
          fn(this, changedKey);
        } catch (err) {
          console.error('[AppState] listener error:', err);
        }
      }
    }

    // --- Getters / Setters ---
    get activeBiomeId() { return this._activeBiomeId; }
    set activeBiomeId(id) {
      if (!Object.values(CONFIG.BIOMES).includes(id) || id === this._activeBiomeId) return;
      this._activeBiomeId = id;
      // Reset active species to the first valid species in the new biome.
      this._activeSpeciesId = this._firstSpeciesOf(id);
      // Climate presets are biome-specific: a climate from the previous biome
      // (e.g. a reef current) must never leak into the new one.
      if (this._activeClimate !== 'normal') {
        this._activeClimate = 'normal';
        this._notify('activeClimate');
      }
      this._notify('activeBiomeId');
      this._notify('activeSpeciesId');
    }

    get activeSpeciesId() { return this._activeSpeciesId; }
    set activeSpeciesId(id) {
      if (id === this._activeSpeciesId) return;
      this._activeSpeciesId = id;
      this._notify('activeSpeciesId');
    }

    get activeTool() { return this._activeTool; }
    set activeTool(tool) {
      if (!Object.values(CONFIG.TOOLS).includes(tool) || tool === this._activeTool) return;
      this._activeTool = tool;
      this._notify('activeTool');
    }

    get isPaused() { return this._isPaused; }
    set isPaused(v) {
      const next = Boolean(v);
      if (next === this._isPaused) return;
      this._isPaused = next;
      this._notify('isPaused');
    }

    get showHeatmap() { return this._showHeatmap; }
    set showHeatmap(v) {
      const next = Boolean(v);
      if (next === this._showHeatmap) return;
      this._showHeatmap = next;
      this._notify('showHeatmap');
    }

    get heatmapLayer() { return this._heatmapLayer; }
    set heatmapLayer(mode) {
      const next = mode === 'light' || mode === 'nutrients' ? mode : 'all';
      if (next === this._heatmapLayer) return;
      this._heatmapLayer = next;
      this._notify('heatmapLayer');
    }

    get growthSpeed() { return this._growthSpeed; }
    set growthSpeed(v) {
      const next = clamp(v, 0.25, 2.0);
      if (next === this._growthSpeed) return;
      this._growthSpeed = next;
      this._notify('growthSpeed');
    }

    get tropismStrength() { return this._tropismStrength; }
    set tropismStrength(v) {
      const next = clamp(v, 0.0, 1.0);
      if (next === this._tropismStrength) return;
      this._tropismStrength = next;
      this._notify('tropismStrength');
    }

    get nutrientAvailability() { return this._nutrientAvailability; }
    set nutrientAvailability(v) {
      const next = clamp(v, 0.0, 1.0);
      if (next === this._nutrientAvailability) return;
      this._nutrientAvailability = next;
      this._notify('nutrientAvailability');
    }

    get diurnalEnabled() { return this._diurnalEnabled; }
    set diurnalEnabled(v) {
      const next = Boolean(v);
      if (next === this._diurnalEnabled) return;
      this._diurnalEnabled = next;
      this._notify('diurnalEnabled');
    }

    get solarTime() { return this._solarTime; }
    /** Wraps any finite value into [0, 1); non-finite values are ignored. */
    set solarTime(v) {
      const n = Number(v);
      if (!Number.isFinite(n)) return;
      const next = ((n % 1) + 1) % 1;
      if (next === this._solarTime) return;
      this._solarTime = next;
      this._notify('solarTime');
    }

    get diurnalSpeed() { return this._diurnalSpeed; }
    set diurnalSpeed(v) {
      if (!Number.isFinite(Number(v))) return;
      const next = clamp(v, 0.25, 4.0);
      if (next === this._diurnalSpeed) return;
      this._diurnalSpeed = next;
      this._notify('diurnalSpeed');
    }

    get nightMode() { return this._nightMode; }
    set nightMode(v) {
      const next = Boolean(v);
      if (next === this._nightMode) return;
      this._nightMode = next;
      this._notify('nightMode');
    }

    get ambientFaunaEnabled() { return this._ambientFaunaEnabled; }
    set ambientFaunaEnabled(v) {
      const next = Boolean(v);
      if (next === this._ambientFaunaEnabled) return;
      this._ambientFaunaEnabled = next;
      this._notify('ambientFaunaEnabled');
    }

    get selectedPlantId() { return this._selectedPlantId; }
    set selectedPlantId(id) {
      const next = id == null ? null : String(id);
      if (next === this._selectedPlantId) return;
      this._selectedPlantId = next;
      this._notify('selectedPlantId');
    }

    get inspectorEnabled() { return this._inspectorEnabled; }
    set inspectorEnabled(v) {
      const next = Boolean(v);
      if (next === this._inspectorEnabled) return;
      this._inspectorEnabled = next;
      this._notify('inspectorEnabled');
    }

    get activeClimate() { return this._activeClimate; }
    set activeClimate(mode) {
      // Valid climates are biome-specific (Ecosystems.CLIMATES_BY_BIOME);
      // 'normal' is always valid. Anything else falls back to 'normal'.
      let valid = 'normal';
      if (mode && mode !== 'normal') {
        const ok = global.Ecosystems?.getClimate?.(this._activeBiomeId, mode);
        if (ok) valid = mode;
      }
      if (valid === this._activeClimate) return;
      this._activeClimate = valid;
      this._notify('activeClimate');
    }

    get rockMode() { return this._rockMode; }
    set rockMode(mode) {
      const next = mode === 'erase' ? 'erase' : 'place';
      if (next === this._rockMode) return;
      this._rockMode = next;
      this._notify('rockMode');
    }

    get rockRadius() { return this._rockRadius; }
    set rockRadius(radius) {
      const n = Math.round(Number(radius));
      if (!Number.isFinite(n)) return;
      const next = clamp(n, 1, 3);
      if (next === this._rockRadius) return;
      this._rockRadius = next;
      this._notify('rockRadius');
    }
  }

  global.AppState = AppState;
})(window);
