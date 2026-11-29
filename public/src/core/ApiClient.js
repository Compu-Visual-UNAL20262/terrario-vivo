// @owner Ángel
// ApiClient — cliente fetch con degradación elegante. Expone `window.ApiClient`.
//
// El frontend DEBE funcionar al 100% sin backend (Live Server). Por eso, al
// construirse comprueba /api/health con timeout corto; si falla, marca
// `this.isAvailable = false` y los métodos devuelven resultados "no disponibles"
// en lugar de lanzar errores no capturados.

(function (global) {
  'use strict';

  class ApiClient {
    /** @param {string} [baseUrl] por defecto, mismo origen. */
    constructor(baseUrl = '') {
      this.baseUrl = baseUrl.replace(/\/$/, '');
      this.isAvailable = false;
      this.dbConfigured = false;
      this.aiEnabled = false;
      this._checked = false;
    }

    /** fetch con timeout vía AbortController. */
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

    /** Verifica disponibilidad del backend. No lanza. */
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

    /** Traduce un status HTTP de error en un mensaje legible en español. */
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

    /** Lista la galería (opcional por bioma). Nunca lanza. */
    async listTerrariums(biome = 'ALL') {
      if (!this.isAvailable) return this._unavailable({ items: [] });
      try {
        const q = biome && biome !== 'ALL' ? `?biome=${encodeURIComponent(biome)}` : '';
        const r = await this._fetch(`/api/terrariums${q}`);
        if (!r.ok) return { ok: false, items: [], error: this._messageForStatus(r.status, r.data) };
        return { ok: true, items: (r.data && r.data.items) || [] };
      } catch {
        return this._unavailable({ items: [] });
      }
    }

    /** Carga un terrario por ID. Nunca lanza. */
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

    /** Guarda un terrario. Nunca lanza. */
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
     * Genera una especie custom (Opción B). Nunca lanza.
     * Maneja 400 / 429 / 503 con mensajes legibles en español.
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

    /** Traduce un status del endpoint de IA a un mensaje legible en español. */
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
