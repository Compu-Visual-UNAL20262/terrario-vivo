// @owner Ariadna
// ParticleSystem — lightweight ambient and interaction feedback particles.
// Classic script: exposes `window.ParticleSystem`.
//
// Neo-Brutalist / Pixel-Art particles. Strictly respects CONFIG.MAX_PARTICLES (300):
// never exceeds the cap (evicts oldest entries) and compacts in-place without leaks.
//
// Contract:
//   emitSeedPlant(x, y, biomeOrColor?)   emitAmbient(biomeId)
//   emitBrushEffect(x, y, tool)          update(dt)  draw()  reset()

(function (global) {
  'use strict';

  const B = () => CONFIG.BIOMES;
  const T = () => CONFIG.TOOLS;

  class ParticleSystem {
    constructor() {
      /** @type {Array<object>} */
      this.particles = [];
      this.max = CONFIG.MAX_PARTICLES; // 300
    }

    _push(p) {
      // Strict quota: when full, evict the oldest particle in FIFO order.
      if (this.particles.length >= this.max) this.particles.shift();
      this.particles.push(p);
    }

    /** Returns remaining particle slots available under the cap. */
    _budget() {
      return Math.max(0, this.max - this.particles.length);
    }

    /**
     * Emits a burst when planting a seed. The 3rd argument accepts:
     *   - a biome ID string (CONFIG.BIOMES.*) => biome-styled particles
     *   - an RGB array [r, g, b]              => explicit color (v3.1 compat)
     */
    emitSeedPlant(x, y, biomeOrColor) {
      const Bi = B();
      let col;
      let bubbly = false;
      if (Array.isArray(biomeOrColor)) {
        col = biomeOrColor; // compatibility: explicit leaf RGB array
      } else if (biomeOrColor === Bi.CORAL_REEF) {
        col = [255, 255, 255]; bubbly = true;      // marine bubbles
      } else if (biomeOrColor === Bi.ARID_CAVE) {
        col = [234, 179, 8];                        // golden sand dust
      } else {
        col = [120, 220, 120];                      // soil / green sprout flecks
      }
      const n = 14;
      for (let i = 0; i < n; i++) {
        const ang = (Math.PI * 2 * i) / n + Math.random() * 0.5;
        const spd = 20 + Math.random() * 40;
        this._push({
          x, y,
          vx: Math.cos(ang) * spd,
          vy: Math.sin(ang) * spd - (bubbly ? 30 : 20),
          life: 1.0,
          decay: 0.8 + Math.random() * 0.6,
          size: 2 + Math.random() * 3,
          col,
          shape: bubbly ? 'bubble' : 'pixel',
          buoyant: bubbly
        });
      }
    }

    /**
     * Emits brush feedback particles for FERTILIZER and OBSTACLE tools.
     * @param {number} x @param {number} y @param {string} tool CONFIG.TOOLS.*
     */
    emitBrushEffect(x, y, tool) {
      const Tl = T();
      let col = [250, 204, 21];
      let shape = 'pixel';
      if (tool === Tl.FERTILIZER) col = Math.random() < 0.5 ? [74, 222, 128] : [250, 204, 21];
      else if (tool === Tl.OBSTACLE) { col = [120, 116, 110]; shape = 'shard'; }
      else return; // SEED/VECTOR do not emit brush shards

      const n = 8;
      for (let i = 0; i < n; i++) {
        const ang = Math.random() * Math.PI * 2;
        const spd = 15 + Math.random() * 35;
        this._push({
          x: x + (Math.random() - 0.5) * 6,
          y: y + (Math.random() - 0.5) * 6,
          vx: Math.cos(ang) * spd,
          vy: Math.sin(ang) * spd - 10,
          life: 1.0,
          decay: 1.0 + Math.random() * 0.8,
          size: shape === 'shard' ? 2 + Math.random() * 2 : 2 + Math.random() * 2.5,
          col,
          shape
        });
      }
    }

    /** Emits one small leaf particle when senescent foliage detaches. */
    emitSenescentLeaf(x, y, windX = 0) {
      this._push({
        x,
        y,
        vx: windX * 12 + (Math.random() - 0.5) * 8,
        vy: 4 + Math.random() * 5,
        life: 1.0,
        decay: 0.28 + Math.random() * 0.12,
        size: 3 + Math.random() * 2,
        col: [190, 112, 32],
        shape: 'pixel'
      });
    }

    /** Emits Ariadna's pruning feedback: short falling leaves or sparks. */
    emitPruneEffect(x, y, result) {
      const cutSegments = Math.max(1, Number(result?.cutSegments || 1));
      const n = Math.min(18, 5 + cutSegments * 2);
      for (let i = 0; i < n; i++) {
        const ang = Math.PI * (0.15 + Math.random() * 0.7);
        const spd = 12 + Math.random() * 28;
        this._push({
          x: x + (Math.random() - 0.5) * 14,
          y: y + (Math.random() - 0.5) * 8,
          vx: Math.cos(ang) * spd,
          vy: Math.max(8, Math.sin(ang) * spd),
          life: 1.0,
          decay: 0.7 + Math.random() * 0.7,
          size: 2 + Math.random() * 3,
          col: Math.random() < 0.55 ? [74, 222, 128] : [250, 204, 21],
          shape: 'leaf',
          sway: Math.random() * Math.PI * 2
        });
      }
    }

    /** Emits celebratory confetti for completed ecological challenges. */
    emitConfetti(x = CONFIG.CANVAS_WIDTH / 2, y = CONFIG.CANVAS_HEIGHT * 0.25) {
      const colors = [
        [250, 204, 21], [74, 222, 128], [56, 189, 248],
        [244, 114, 182], [248, 113, 113]
      ];
      for (let i = 0; i < 36; i++) {
        this._push({
          x: x + (Math.random() - 0.5) * 80,
          y: y + (Math.random() - 0.5) * 30,
          vx: (Math.random() - 0.5) * 120,
          vy: -40 - Math.random() * 90,
          life: 1.0,
          decay: 0.35 + Math.random() * 0.35,
          size: 3 + Math.random() * 3,
          col: colors[i % colors.length],
          shape: 'pixel',
          sway: Math.random() * Math.PI * 2
        });
      }
    }

    /** Emits slow biome-specific ambient particles (pollen, bubbles, dust). */
    emitAmbient(biomeId) {
      if (this._budget() <= 0) return;
      const Bi = B();
      const W = CONFIG.CANVAS_WIDTH;
      const H = CONFIG.CANVAS_HEIGHT;

      if (biomeId === Bi.CORAL_REEF) {
        // Rising white pixel bubbles with blue outline.
        this._push({
          x: Math.random() * W,
          y: H - Math.random() * 40,
          vx: (Math.random() - 0.5) * 6,
          vy: -(14 + Math.random() * 16),
          life: 1.0,
          decay: 0.18 + Math.random() * 0.18,
          size: 2 + Math.random() * 3,
          col: [255, 255, 255],
          edge: [2, 132, 199],   // #0284c7
          shape: 'bubble',
          sway: Math.random() * Math.PI * 2,
          followFlow: true
        });
      } else if (biomeId === Bi.ARID_CAVE) {
        // Golden dust motes suspended in warm light.
        this._push({
          x: Math.random() * W,
          y: Math.random() * (H * 0.7),
          vx: (Math.random() - 0.5) * 4,
          vy: 3 + Math.random() * 4,
          life: 1.0,
          decay: 0.12 + Math.random() * 0.16,
          size: 1.5 + Math.random() * 2,
          col: Math.random() < 0.5 ? [234, 179, 8] : [254, 240, 138], // #eab308 / #fef08a
          shape: 'pixel'
        });
      } else {
        // FOREST: drifting pollen/leaf motes with sinusoidal sway.
        this._push({
          x: Math.random() * W,
          y: Math.random() * (H * 0.65),
          vx: (Math.random() - 0.5) * 8,
          vy: -3 + Math.random() * 6,
          life: 1.0,
          decay: 0.14 + Math.random() * 0.16,
          size: 3, // 3x3 px pixel-art mote
          col: Math.random() < 0.5 ? [250, 204, 21] : [74, 222, 128], // #facc15 / #4ade80
          shape: 'pixel',
          sway: Math.random() * Math.PI * 2
        });
      }
    }

    update(dt) {
      const g = CONFIG.GRAVITY_Y * 40;
      for (const p of this.particles) {
        // Lateral sinusoidal drift for pollen motes and rising bubbles.
        if (p.sway !== undefined) {
          p.sway += dt * 2.2;
          p.x += Math.sin(p.sway) * 10 * dt;
        }
        if (p.buoyant) p.vy += 8 * dt;          // seed bubbles decelerate gently
        else if (!p.followFlow && !p.sway) p.vy += g * dt * 0.2; // gentle gravity
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.life -= p.decay * dt;
      }
      // In-place compaction to avoid allocating a new array every frame.
      let w = 0;
      for (let r = 0; r < this.particles.length; r++) {
        const p = this.particles[r];
        if (p.life > 0 && p.y > -20 && p.y < CONFIG.CANVAS_HEIGHT + 20) {
          this.particles[w++] = p;
        }
      }
      this.particles.length = w;
    }

    draw() {
      for (const p of this.particles) {
        const a = Math.max(0, Math.min(1, p.life)) * 255;
        if (p.shape === 'bubble') {
          if (p.edge) {
            stroke(p.edge[0], p.edge[1], p.edge[2], a);
            strokeWeight(1);
          } else {
            noStroke();
          }
          fill(p.col[0], p.col[1], p.col[2], a * 0.65);
          circle(p.x, p.y, p.size);
          noStroke();
        } else {
          // Pixel-art: crisp little squares (pollen, dust, rock shards).
          noStroke();
          fill(p.col[0], p.col[1], p.col[2], a);
          const s = Math.max(2, Math.round(p.size));
          rect(Math.round(p.x), Math.round(p.y), s, s);
        }
      }
    }

    reset() {
      this.particles.length = 0;
    }
  }

  global.ParticleSystem = ParticleSystem;
})(window);
