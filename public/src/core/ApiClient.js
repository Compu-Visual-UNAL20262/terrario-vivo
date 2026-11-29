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
        return this.isAvailable ? r.data : null;
      } catch {
        this.isAvailable = false;
        return null;
      }
    }

    _unavailable(extra = {}) {
      return { ok: false, unavailable: true, ...extra };
    }

    /** Lista la galería (opcional por bioma). */
    async listTerrariums(biome) {
      if (!this.isAvailable) return this._unavailable({ items: [] });
      try {
        const q = biome ? `?biome=${encodeURIComponent(biome)}` : '';
        const r = await this._fetch(`/api/terrariums${q}`);
        return r.data ?? this._unavailable({ items: [] });
      } catch {
        return this._unavailable({ items: [] });
      }
    }

    /** Carga un terrario por ID. */
    async getTerrarium(id) {
      if (!this.isAvailable) return this._unavailable();
      try {
        const r = await this._fetch(`/api/terrariums/${encodeURIComponent(id)}`);
        return r.data ?? this._unavailable();
      } catch {
        return this._unavailable();
      }
    }

    /** Guarda un terrario. */
    async saveTerrarium({ title, author, biomeId, sceneData, thumbnail }) {
      if (!this.isAvailable) return this._unavailable();
      try {
        const r = await this._fetch('/api/terrariums', {
          method: 'POST',
          body: { title, author, biomeId, sceneData, thumbnail }
        });
        return r.data ?? this._unavailable();
      } catch {
        return this._unavailable();
      }
    }

    /** Genera una especie custom (Opción B). */
    async generateSpecies({ prompt, biomeId }) {
      if (!this.isAvailable) return this._unavailable();
      try {
        const r = await this._fetch('/api/generate-species', {
          method: 'POST',
          body: { prompt, biomeId }
        });
        return r.data ?? this._unavailable();
      } catch {
        return this._unavailable();
      }
    }
  }

  global.ApiClient = ApiClient;
})(window);
