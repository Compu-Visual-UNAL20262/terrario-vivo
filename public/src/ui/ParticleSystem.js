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
      this._lineBatchKeys = [];
      this._lineBatchMap = new Map();
    }

    _push(p) {
      // Strict quota: when full, evict the oldest particle in FIFO order.
      if (this.particles.length >= this.max) this.particles.shift();
      if (p.col && !p._rgb) {
        p._rgb = `rgb(${p.col[0] | 0},${p.col[1] | 0},${p.col[2] | 0})`;
      }
      if (p.edge && !p._edgeRgb) {
        p._edgeRgb = `rgb(${p.edge[0] | 0},${p.edge[1] | 0},${p.edge[2] | 0})`;
      }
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
     * @param {{ erase?: boolean }} [opts]
     */
    emitBrushEffect(x, y, tool, opts = null) {
      const Tl = T();
      const isRockErase = tool === Tl.OBSTACLE && Boolean(opts && opts.erase);
      const isFert = tool === Tl.FERTILIZER;
      if (!isFert && tool !== Tl.OBSTACLE) return; // SEED/VECTOR do not emit brush shards

      const shape = isFert ? 'pixel' : 'shard';
      const n = isRockErase ? 10 : 8;
      for (let i = 0; i < n; i++) {
        const ang = Math.random() * Math.PI * 2;
        const spd = (isRockErase ? 20 : 15) + Math.random() * 35;
        const col = isFert
          ? (Math.random() < 0.5 ? [74, 222, 128] : [250, 204, 21])
          : (isRockErase
            ? (Math.random() < 0.3 ? [225, 29, 72] : [214, 211, 209])
            : [120, 116, 110]);
        this._push({
          x: x + (Math.random() - 0.5) * 8,
          y: y + (Math.random() - 0.5) * 8,
          vx: Math.cos(ang) * spd,
          vy: Math.sin(ang) * spd - (isRockErase ? 18 : 10),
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

    /**
     * Emits immediate visual feedback when switching climate presets.
     * @param {string} particle Canonical climate particle kind (see Ecosystems
     *   CLIMATES_BY_BIOME.particle): rain|dust|leafgust|plankton|haze|
     *   skylight_rain|sand|gust|none.
     * @param {string} biomeId Active biome (guards which particles may appear).
     */
    emitClimateBurst(particle, biomeId, windX = 0, windY = 0) {
      if (!particle || particle === 'none') return;
      const count = particle === 'rain' || particle === 'skylight_rain' ? 24 : 18;
      for (let i = 0; i < count && this._budget() > 0; i++) {
        this._emitWeatherParticle(particle, biomeId, windX, windY, true);
      }
    }

    /**
     * Spawns a single climate particle whose geometry respects the biome so no
     * rain ever falls underwater and no marine gust blows inside a dry cave.
     * `shape` is the renderer primitive; `particle` is the ecological kind.
     */
    _emitWeatherParticle(particle, biomeId, windX = 0, windY = 0, spreadY = false) {
      if (this._budget() <= 0) return;
      const Bi = B();
      const W = CONFIG.CANVAS_WIDTH;
      const H = CONFIG.CANVAS_HEIGHT;
      const surfaceY = H - 120;

      // Reef is fully submerged: rain/skylight droplets are never emitted there.
      if ((particle === 'rain' || particle === 'skylight_rain') && biomeId === Bi.CORAL_REEF) return;

      if (particle === 'rain' || particle === 'skylight_rain') {
        // Rain falls from the sky. In the arid cave it may only enter through the
        // central skylight gap of _drawCaveVault() (x in [margin, W-margin]).
        const margin = (global.EnvironmentGrid && global.EnvironmentGrid.CAVE_SKYLIGHT_MARGIN) || 290;
        const skylight = particle === 'skylight_rain';
        const spanMin = skylight ? margin : -40;
        const spanMax = skylight ? W - margin : W + 40;
        const vx = windX * 48 + (Math.random() - 0.5) * 8;
        const vy = 155 + Math.random() * 55;
        this._push({
          x: spanMin + Math.random() * (spanMax - spanMin),
          y: spreadY ? Math.random() * surfaceY : -8 - Math.random() * 24,
          vx,
          vy,
          life: 1.0,
          decay: 0.34 + Math.random() * 0.14,
          size: 2,
          col: Math.random() < 0.5 ? [125, 211, 252] : [186, 230, 253],
          shape: 'rain'
        });
      } else if (particle === 'plankton') {
        // Nutrient plankton drifting UP through the water column (reef only).
        this._push({
          x: Math.random() * W,
          y: surfaceY + 40 + Math.random() * (H - surfaceY - 50),
          vx: windX * 30 + (Math.random() - 0.5) * 10,
          vy: -(10 + Math.random() * 14),
          life: 1.0,
          decay: 0.16 + Math.random() * 0.14,
          size: 2 + Math.random() * 2,
          col: Math.random() < 0.5 ? [163, 230, 53] : [132, 204, 22], // plankton greens
          shape: 'bubble',
          edge: [77, 124, 15],
          sway: Math.random() * Math.PI * 2,
          followFlow: true
        });
      } else if (particle === 'haze') {
        // Warm stagnant-water shimmer: slow drifting cyan motes (reef warmpool).
        this._push({
          x: Math.random() * W,
          y: 40 + Math.random() * (H - 80),
          vx: windX * 18 + (Math.random() - 0.5) * 6,
          vy: -1 + Math.random() * 2,
          life: 1.0,
          decay: 0.14 + Math.random() * 0.12,
          size: 2 + Math.random() * 2,
          col: Math.random() < 0.5 ? [186, 230, 253] : [103, 232, 249],
          shape: 'pixel',
          sway: Math.random() * Math.PI * 2,
          followFlow: true
        });
      } else if (particle === 'gust') {
        // Fast horizontal current/breeze streaks (reef surge, generic breeze).
        const wx = Math.abs(windX) > 0.05 ? windX : 0.75;
        this._push({
          x: wx >= 0 ? (spreadY ? Math.random() * W : -12) : (spreadY ? Math.random() * W : W + 12),
          y: 30 + Math.random() * (surfaceY - 50),
          vx: wx * 95 + (Math.random() - 0.5) * 18,
          vy: windY * 60 + (Math.random() - 0.5) * 10,
          life: 1.0,
          decay: 0.32 + Math.random() * 0.18,
          size: 2,
          col: Math.random() < 0.5 ? [224, 247, 255] : [103, 232, 249],
          shape: 'gust',
          sway: Math.random() * Math.PI * 2
        });
      } else if (particle === 'leafgust') {
        // Forest gale: leaves and pollen blown horizontally above the canopy.
        const wx = Math.abs(windX) > 0.05 ? windX : -0.8;
        this._push({
          x: wx >= 0 ? (spreadY ? Math.random() * W : -12) : (spreadY ? Math.random() * W : W + 12),
          y: 40 + Math.random() * (surfaceY - 60),
          vx: wx * 80 + (Math.random() - 0.5) * 20,
          vy: -4 + Math.random() * 10,
          life: 1.0,
          decay: 0.3 + Math.random() * 0.16,
          size: 2 + Math.random() * 2,
          col: Math.random() < 0.5 ? [132, 204, 22] : [202, 138, 4], // green & amber leaves
          shape: 'leaf',
          sway: Math.random() * Math.PI * 2
        });
      } else if (particle === 'sand') {
        // Sandstorm: warm sand grains streaming horizontally through the cave.
        const wx = Math.abs(windX) > 0.05 ? windX : 1.0;
        this._push({
          x: wx >= 0 ? (spreadY ? Math.random() * W : -12) : (spreadY ? Math.random() * W : W + 12),
          y: 40 + Math.random() * (H - 90),
          vx: wx * 90 + (Math.random() - 0.5) * 24,
          vy: windY * 30 + (Math.random() - 0.5) * 12,
          life: 1.0,
          decay: 0.3 + Math.random() * 0.16,
          size: 2,
          col: Math.random() < 0.55 ? [234, 179, 8] : [202, 138, 4],
          shape: 'gust',
          sway: Math.random() * Math.PI * 2
        });
      } else { // 'dust' — rising dry dust (forest drought, cave scorch).
        const wx = Math.abs(windX) > 0.05 ? windX : -0.5;
        this._push({
          x: Math.random() * W,
          y: surfaceY - 10 - Math.random() * (spreadY ? 260 : 180),
          vx: wx * 42 + (Math.random() - 0.5) * 14,
          vy: -4 + Math.random() * 8,
          life: 1.0,
          decay: 0.28 + Math.random() * 0.16,
          size: 2 + Math.random() * 2,
          col: Math.random() < 0.55 ? [245, 158, 11] : [253, 224, 71],
          shape: 'pixel',
          sway: Math.random() * Math.PI * 2
        });
      }
    }

    /**
     * Emits slow biome-specific ambient particles, or active-climate particles
     * when a non-normal climate is running.
     * @param {string} biomeId
     * @param {string} [particle] Climate particle kind ('none' when at rest).
     */
    emitAmbient(biomeId, particle = 'none', windX = 0, windY = 0) {
      if (this._budget() <= 0) return;
      const Bi = B();
      const W = CONFIG.CANVAS_WIDTH;
      const H = CONFIG.CANVAS_HEIGHT;

      if (particle && particle !== 'none') {
        const count = particle === 'rain' || particle === 'skylight_rain' ? 3 : 2;
        for (let i = 0; i < count && this._budget() > 0; i++) {
          this._emitWeatherParticle(particle, biomeId, windX, windY, false);
        }
        return;
      }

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
        else if (!p.followFlow && !p.sway && p.shape !== 'rain') p.vy += g * dt * 0.2; // gentle gravity
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.life -= p.decay * dt;
      }
      // In-place compaction to avoid allocating a new array every frame.
      let w = 0;
      const rainFloor = CONFIG.CANVAS_HEIGHT - 118;
      for (let r = 0; r < this.particles.length; r++) {
        const p = this.particles[r];
        if (p.shape === 'rain' && p.y >= rainFloor) continue;
        if (p.life > 0 && p.y > -30 && p.y < CONFIG.CANVAS_HEIGHT + 20) {
          this.particles[w++] = p;
        }
      }
      this.particles.length = w;
    }

    _rgbStr(p, isEdge = false) {
      if (isEdge) {
        if (!p._edgeRgb && p.edge) p._edgeRgb = `rgb(${p.edge[0] | 0},${p.edge[1] | 0},${p.edge[2] | 0})`;
        return p._edgeRgb || 'rgb(255,255,255)';
      }
      if (!p._rgb && p.col) p._rgb = `rgb(${p.col[0] | 0},${p.col[1] | 0},${p.col[2] | 0})`;
      return p._rgb || 'rgb(255,255,255)';
    }

    _drawCanvas2D(ctx) {
      const twoPi = Math.PI * 2;
      const lineKeys = this._lineBatchKeys;
      const lineMap = this._lineBatchMap;
      lineKeys.length = 0;

      ctx.save();
      let lastFill = '';
      let lastStroke = '';
      let lastAlpha = -1;
      let lastLineW = -1;

      for (let i = 0; i < this.particles.length; i++) {
        const p = this.particles[i];
        const life = p.life <= 0 ? 0 : (p.life >= 1 ? 1 : p.life);
        if (life <= 0.01) continue;

        if (p.shape === 'rain' || p.shape === 'gust') {
          const cap = p.shape === 'rain' ? (220 / 255) : (180 / 255);
          const a01 = Math.round(Math.min(cap, life) * 16) / 16;
          if (a01 <= 0) continue;
          const rgb = this._rgbStr(p, false);
          const key = rgb + '|' + a01;
          let bucket = lineMap.get(key);
          if (!bucket) {
            bucket = { rgb, alpha: a01, coords: [] };
            lineMap.set(key, bucket);
          }
          if (bucket.coords.length === 0) lineKeys.push(key);
          const x1 = Math.round(p.x);
          const y1 = Math.round(p.y);
          const scale = p.shape === 'rain' ? 0.045 : 0.14;
          bucket.coords.push(x1, y1, Math.round(x1 + p.vx * scale), Math.round(y1 + p.vy * scale));
        } else if (p.shape === 'bubble') {
          const fillAlpha = Math.round(life * 0.65 * 20) / 20;
          const rgb = this._rgbStr(p, false);
          ctx.beginPath();
          ctx.arc(p.x, p.y, Math.max(0.5, p.size * 0.5), 0, twoPi);
          if (rgb !== lastFill) {
            ctx.fillStyle = rgb;
            lastFill = rgb;
          }
          if (fillAlpha !== lastAlpha) {
            ctx.globalAlpha = fillAlpha;
            lastAlpha = fillAlpha;
          }
          ctx.fill();
          if (p.edge) {
            const edgeRgb = this._rgbStr(p, true);
            const edgeAlpha = Math.round(life * 20) / 20;
            if (edgeRgb !== lastStroke) {
              ctx.strokeStyle = edgeRgb;
              lastStroke = edgeRgb;
            }
            if (lastLineW !== 1) {
              ctx.lineWidth = 1;
              lastLineW = 1;
            }
            if (edgeAlpha !== lastAlpha) {
              ctx.globalAlpha = edgeAlpha;
              lastAlpha = edgeAlpha;
            }
            ctx.stroke();
          }
        } else {
          // Pixel-art: crisp little squares (pollen, dust, rock shards).
          const a01 = Math.round(life * 20) / 20;
          if (a01 <= 0) continue;
          const rgb = this._rgbStr(p, false);
          if (rgb !== lastFill) {
            ctx.fillStyle = rgb;
            lastFill = rgb;
          }
          if (a01 !== lastAlpha) {
            ctx.globalAlpha = a01;
            lastAlpha = a01;
          }
          const s = Math.max(2, Math.round(p.size));
          ctx.fillRect(Math.round(p.x), Math.round(p.y), s, s);
        }
      }

      if (lineKeys.length > 0) {
        if (lastLineW !== 1.5) ctx.lineWidth = 1.5;
        for (let k = 0; k < lineKeys.length; k++) {
          const bucket = lineMap.get(lineKeys[k]);
          const coords = bucket.coords;
          if (bucket.rgb !== lastStroke) {
            ctx.strokeStyle = bucket.rgb;
            lastStroke = bucket.rgb;
          }
          if (bucket.alpha !== lastAlpha) {
            ctx.globalAlpha = bucket.alpha;
            lastAlpha = bucket.alpha;
          }
          ctx.beginPath();
          for (let j = 0; j < coords.length; j += 4) {
            ctx.moveTo(coords[j], coords[j + 1]);
            ctx.lineTo(coords[j + 2], coords[j + 3]);
          }
          ctx.stroke();
          coords.length = 0;
        }
      }
      ctx.restore();
    }

    draw() {
      if (!this.particles.length) return;
      const ctx = (typeof drawingContext !== 'undefined' &&
        drawingContext &&
        typeof drawingContext.fillRect === 'function' &&
        typeof drawingContext.beginPath === 'function' &&
        typeof drawingContext.save === 'function' &&
        typeof drawingContext.restore === 'function')
        ? drawingContext
        : null;
      if (ctx) {
        this._drawCanvas2D(ctx);
        return;
      }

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
        } else if (p.shape === 'rain') {
          stroke(p.col[0], p.col[1], p.col[2], Math.min(220, a));
          strokeWeight(1.5);
          const x1 = Math.round(p.x);
          const y1 = Math.round(p.y);
          line(x1, y1, Math.round(x1 + p.vx * 0.045), Math.round(y1 + p.vy * 0.045));
          noStroke();
        } else if (p.shape === 'gust') {
          stroke(p.col[0], p.col[1], p.col[2], Math.min(180, a));
          strokeWeight(1.5);
          const x1 = Math.round(p.x);
          const y1 = Math.round(p.y);
          line(x1, y1, Math.round(x1 + p.vx * 0.14), Math.round(y1 + p.vy * 0.14));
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
