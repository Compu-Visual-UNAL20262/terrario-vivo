// @owner Ángel
// ApiClient — fetch client with graceful degradation. Exposes `window.ApiClient`.
//
// The frontend MUST work 100% without a backend (static Live Server). Therefore,
// it probes /api/health with a short timeout; on failure it sets
// `this.isAvailable = false` and methods return structured unavailable payloads
// instead of throwing unhandled exceptions.

(function (global) {
  'use strict';

  class ApiClient {
    /** @param {string} [baseUrl] Defaults to same-origin. */
    constructor(baseUrl = '') {
      this.baseUrl = baseUrl.replace(/\/$/, '');
      this.isAvailable = false;
      this.dbConfigured = false;
      this.aiEnabled = false;
      this._checked = false;
    }

    /** Fetch wrapper with timeout via AbortController. */
    async _fetch(path, { method = 'GET', body, timeout = 6000 } = {}) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeout);
      try {
        const res = await fetch(`${this.baseUrl}${path}`, {
          method,
          headers: body ? { 'Content-Type': 'application/json' } : undefined,
          body: body ? JSON.stringify(body) : undefined,
          signal: controller.signal
        });
        const text = await res.text();
        let data = null;
        try { data = text ? JSON.parse(text) : null; } catch { data = { raw: text }; }
        return { ok: res.ok, status: res.status, data };
      } finally {
        clearTimeout(timer);
      }
    }

    /** Checks backend availability. Never throws. */
    async checkHealth() {
      this._checked = true;
      try {
        const r = await this._fetch('/api/health', { timeout: 2500 });
        this.isAvailable = Boolean(r.ok && r.data && r.data.ok);
        this.dbConfigured = Boolean(this.isAvailable && r.data.dbConfigured);
        this.aiEnabled = Boolean(this.isAvailable && r.data.features && r.data.features.aiSpecies);
        return this.isAvailable ? r.data : null;
      } catch {
        this.isAvailable = false;
        this.dbConfigured = false;
        this.aiEnabled = false;
        return null;
      }
    }

    _unavailable(extra = {}) {
      return { ok: false, unavailable: true, error: 'Backend no disponible (modo local).', ...extra };
    }

    /** Maps an HTTP error status to a user-facing Spanish message. */
    _messageForStatus(status, data) {
      if (data && typeof data.error === 'string') return data.error;
      switch (status) {
        case 400: return 'Datos inválidos.';
        case 404: return 'Terrario no encontrado.';
        case 429: return 'Demasiadas solicitudes. Espera un momento.';
        case 503: return 'Base de datos no configurada.';
        default: return `Error del servidor (${status}).`;
      }
    }

    /**
     * Lists gallery terrariums (optionally filtered by biome). Never throws.
     * Optional paging: `{ limit, offset }`; the result carries `nextOffset` (number or null).
     */
    async listTerrariums(biome = 'ALL', { limit, offset } = {}) {
      if (!this.isAvailable) return this._unavailable({ items: [] });
      try {
        const params = new URLSearchParams();
        if (biome && biome !== 'ALL') params.set('biome', biome);
        if (Number.isFinite(limit)) params.set('limit', String(Math.trunc(limit)));
        if (Number.isFinite(offset) && offset > 0) params.set('offset', String(Math.trunc(offset)));
        const qs = params.toString();
        const r = await this._fetch(`/api/terrariums${qs ? `?${qs}` : ''}`);
        if (!r.ok) return { ok: false, items: [], error: this._messageForStatus(r.status, r.data) };
        const nextOffset = Number.isFinite(r.data && r.data.nextOffset) ? r.data.nextOffset : null;
        return { ok: true, items: (r.data && r.data.items) || [], nextOffset };
      } catch {
        return this._unavailable({ items: [] });
      }
    }

    /** Loads a single terrarium by ID. Never throws. */
    async getTerrarium(id) {
      if (!this.isAvailable) return this._unavailable();
      try {
        const r = await this._fetch(`/api/terrariums/${encodeURIComponent(id)}`);
        if (!r.ok) return { ok: false, error: this._messageForStatus(r.status, r.data), status: r.status };
        return { ok: true, ...r.data };
      } catch {
        return this._unavailable();
      }
    }

    /** Stores an unlisted scene snapshot and returns a short ID (?s=<id>). Never throws. */
    async createSharedScene(sceneData) {
      if (!this.isAvailable || !this.dbConfigured) return this._unavailable();
      try {
        const r = await this._fetch('/api/scenes', {
          method: 'POST',
          body: { sceneData },
          timeout: 4000
        });
        if (!r.ok) {
          return {
            ok: false,
            status: r.status,
            error: this._messageForStatus(r.status, r.data)
          };
        }
        return { ok: true, ...r.data };
      } catch {
        return this._unavailable();
      }
    }

    /** Fetches an unlisted shared scene snapshot by short ID (?s=<id>). Never throws. */
    async getSharedScene(id) {
      try {
        const r = await this._fetch(`/api/scenes?id=${encodeURIComponent(id)}`, { timeout: 4000 });
        if (!r.ok) return { ok: false, error: this._messageForStatus(r.status, r.data), status: r.status };
        return { ok: true, ...r.data };
      } catch {
        return this._unavailable();
      }
    }

    /** Publishes a terrarium to the gallery. Never throws. */
    async saveTerrarium({ title, author, biomeId, sceneData, thumbnail }) {
      if (!this.isAvailable) return this._unavailable();
      try {
        const r = await this._fetch('/api/terrariums', {
          method: 'POST',
          body: { title, author, biomeId, sceneData, thumbnail }
        });
        if (!r.ok) {
          return {
            ok: false,
            status: r.status,
            error: this._messageForStatus(r.status, r.data),
            details: r.data && r.data.details
          };
        }
        return { ok: true, ...r.data };
      } catch {
        return this._unavailable();
      }
    }

    /**
     * Synthesizes a custom AI species (Option B). Never throws.
     * Maps HTTP 400 / 429 / 503 / 502 to user-facing Spanish messages.
     * @returns {Promise<{ok:boolean, species?:object, error?:string, status?:number}>}
     */
    async generateSpecies({ prompt, biomeId }) {
      if (!this.isAvailable) {
        return { ok: false, error: 'Backend no disponible (modo local).' };
      }
      if (!this.aiEnabled) {
        return { ok: false, error: 'Generador IA no configurado en el servidor.' };
      }
      try {
        const r = await this._fetch('/api/generate-species', {
          method: 'POST',
          body: { prompt, biomeId },
          timeout: 30_000
        });
        if (!r.ok) {
          return {
            ok: false,
            status: r.status,
            error: this._messageForAiStatus(r.status, r.data),
            details: r.data && r.data.details
          };
        }
        if (r.data && r.data.species) return { ok: true, species: r.data.species };
        return { ok: false, error: 'Respuesta inesperada del generador IA.' };
      } catch {
        return { ok: false, error: 'No se pudo contactar al generador IA.' };
      }
    }

    /** Maps an AI endpoint HTTP status to a user-facing Spanish message. */
    _messageForAiStatus(status, data) {
      switch (status) {
        case 400: return 'La descripción no es válida (3 a 240 caracteres).';
        case 429: return 'Demasiadas generaciones. Espera un momento.';
        case 503: return 'Generador IA no configurado en el servidor.';
        case 502: return 'El generador IA no respondió. Intenta de nuevo.';
        default:
          if (data && typeof data.error === 'string') return data.error;
          return `Error del generador IA (${status}).`;
      }
    }
  }

  global.ApiClient = ApiClient;
})(window);
