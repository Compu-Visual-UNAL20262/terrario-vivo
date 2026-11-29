// @owner Ariadna
// ParticleSystem — efectos ambientales/feedback ligero. Expone `window.ParticleSystem`.
//
// STUB FUNCIONAL v3.1. Respeta CONFIG.MAX_PARTICLES (descarta las más viejas).
//
// Contrato: emitSeedPlant(x,y,color?)  emitAmbient(biomeId)
//           update(dt)  draw()  reset()

(function (global) {
  'use strict';

  class ParticleSystem {
    constructor() {
      /** @type {Array<object>} */
      this.particles = [];
      this.max = CONFIG.MAX_PARTICLES;
    }

    _push(p) {
      this.particles.push(p);
      if (this.particles.length > this.max) {
        this.particles.splice(0, this.particles.length - this.max);
      }
    }

    /** Estallido al plantar una semilla. */
    emitSeedPlant(x, y, col = [120, 220, 120]) {
      const n = 14;
      for (let i = 0; i < n; i++) {
        const ang = (Math.PI * 2 * i) / n + Math.random() * 0.5;
        const spd = 20 + Math.random() * 40;
        this._push({
          x, y,
          vx: Math.cos(ang) * spd,
          vy: Math.sin(ang) * spd - 20,
          life: 1.0,
          decay: 0.8 + Math.random() * 0.6,
          size: 2 + Math.random() * 3,
          col
        });
      }
    }

    /** Partículas ambientales lentas según el bioma (polen, burbujas, polvo). */
    emitAmbient(biomeId) {
      if (this.particles.length >= this.max) return;
      const B = CONFIG.BIOMES;
      let col = [200, 200, 160];
      let vy = -4;
      if (biomeId === B.CORAL_REEF) { col = [160, 210, 240]; vy = -18; }   // burbujas suben
      else if (biomeId === B.ARID_CAVE) { col = [150, 140, 110]; vy = 6; } // polvo cae
      this._push({
        x: Math.random() * CONFIG.CANVAS_WIDTH,
        y: biomeId === B.CORAL_REEF ? CONFIG.CANVAS_HEIGHT : Math.random() * CONFIG.CANVAS_HEIGHT,
        vx: (Math.random() - 0.5) * 6,
        vy,
        life: 1.0,
        decay: 0.15 + Math.random() * 0.2,
        size: 1.5 + Math.random() * 2,
        col
      });
    }

    update(dt) {
      const g = CONFIG.GRAVITY_Y * 40;
      for (const p of this.particles) {
        p.vy += g * dt * 0.2;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.life -= p.decay * dt;
      }
      this.particles = this.particles.filter((p) => p.life > 0);
    }

    draw() {
      noStroke();
      for (const p of this.particles) {
        const a = Math.max(0, Math.min(1, p.life)) * 255;
        fill(p.col[0], p.col[1], p.col[2], a);
        circle(p.x, p.y, p.size);
      }
    }

    reset() {
      this.particles.length = 0;
    }
  }

  global.ParticleSystem = ParticleSystem;
})(window);
