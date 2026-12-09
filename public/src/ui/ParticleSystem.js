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
  const PX = 2;

  const BUTTERFLY_PALETTES = [
    { O: '#1c1917', W: '#fb923c', S: '#fef08a', B: '#451a03' }, // monarch amber
    { O: '#1e1b4b', W: '#38bdf8', S: '#f0f9ff', B: '#0f172a' }, // morpho blue
    { O: '#422006', W: '#facc15', S: '#fef9c3', B: '#713f12' }, // meadow sulphur
    { O: '#3b0764', W: '#f472b6', S: '#fdf2f8', B: '#500724' }  // blossom pink
  ];

  // 2-frame PX=2 pixel butterfly sprites with dark outline (open 7x5, upstroke 5x5)
  const BUTTERFLY_FRAMES = [
    [
      '.OO.OO.',
      'OWW.WWO',
      'OWSBSWO',
      '.OWBWO.',
      '..O.O..'
    ],
    [
      '..O..',
      '.OWO.',
      '.WSO.',
      '.OBO.',
      '..O..'
    ]
  ];

  class ParticleSystem {
    constructor() {
      /** @type {Array<object>} */
      this.particles = [];
      /** @type {Array<object>} Ambient pixel-art butterflies (outside MAX_PARTICLES) */
      this.butterflies = [];
      this._lastBiome = null;
      this._plantTargets = [];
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
      for (const b of this.butterflies) {
        if (Math.hypot(b.x - x, b.y - y) < 95) {
          b.perchTimer = 0;
          b.vy = -38;
          b.vx = (b.x >= x ? 1 : -1) * 45;
          b.tx = Math.max(60, Math.min(CONFIG.CANVAS_WIDTH - 60, b.x + (b.x >= x ? 120 : -120)));
          b.ty = Math.max(80, b.y - 70);
          b.hasPerch = false;
        }
      }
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

    /** Emits immediate visual feedback when switching climate presets. */
    emitClimateBurst(climate, windX = 0, windY = 0) {
      if (climate === 'normal') return;
      const count = climate === 'rain' ? 24 : 18;
      for (let i = 0; i < count && this._budget() > 0; i++) {
        this._emitWeatherParticle(climate, windX, windY, true);
      }
    }

    _emitWeatherParticle(climate, windX = 0, windY = 0, spreadY = false) {
      if (this._budget() <= 0) return;
      const W = CONFIG.CANVAS_WIDTH;
      const H = CONFIG.CANVAS_HEIGHT;
      const surfaceY = H - 120;
      if (climate === 'rain') {
        const vx = windX * 48 + (Math.random() - 0.5) * 8;
        const vy = 155 + Math.random() * 55;
        this._push({
          x: Math.random() * (W + 80) - 40,
          y: spreadY ? Math.random() * surfaceY : -8 - Math.random() * 24,
          vx,
          vy,
          life: 1.0,
          decay: 0.34 + Math.random() * 0.14,
          size: 2,
          col: Math.random() < 0.5 ? [125, 211, 252] : [186, 230, 253],
          shape: 'rain'
        });
      } else if (climate === 'drought') {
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
      } else if (climate === 'marine') {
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
      }
    }

    /** Emits slow biome-specific ambient particles (and climate particles when active). */
    emitAmbient(biomeId, climate = 'normal', windX = 0, windY = 0, plants = null) {
      this._updateButterfliesPool(biomeId, climate, windX, windY, plants);
      if (this._budget() <= 0) return;
      const Bi = B();
      const W = CONFIG.CANVAS_WIDTH;
      const H = CONFIG.CANVAS_HEIGHT;

      if (climate && climate !== 'normal') {
        const count = climate === 'rain' ? 3 : 2;
        for (let i = 0; i < count && this._budget() > 0; i++) {
          this._emitWeatherParticle(climate, windX, windY, false);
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

    _updateButterfliesPool(biomeId, climate, windX, windY, plants) {
      const Bi = B();
      this._lastBiome = biomeId;
      if (biomeId !== Bi.FOREST) {
        this.butterflies.length = 0;
        this._plantTargets.length = 0;
        return;
      }

      // Collect fresh leaf/flower tips for butterflies to visit and perch on
      if (Array.isArray(plants)) {
        const targets = [];
        for (const p of plants) {
          if (!p || !p.alive || !Array.isArray(p.segments)) continue;
          for (const s of p.segments) {
            if (!s.isRoot && !s.leafDetached && s.isTerminal && s.y2 < CONFIG.CANVAS_HEIGHT - 135) {
              targets.push({ x: s.x2, y: s.y2 });
            }
          }
        }
        this._plantTargets = targets;
      }

      const windMag = Math.hypot(windX || 0, windY || 0);
      const calm = climate !== 'rain' && windMag < 0.55;
      if (!calm) {
        for (const b of this.butterflies) {
          b.flee = true;
          b.perchTimer = 0;
        }
        return;
      }

      const maxButterflies = this._plantTargets.length > 0 ? 6 : 2;
      const needed = this.butterflies.length < 3 ? Math.min(3, maxButterflies) - this.butterflies.length : 0;
      const spawnCount = needed > 0 ? needed : (this.butterflies.length < maxButterflies && Math.random() < 0.55 ? 1 : 0);
      for (let s = 0; s < spawnCount; s++) {
        const W = CONFIG.CANVAS_WIDTH;
        const fromLeft = Math.random() < 0.5;
        const target = this._pickButterflyTarget();
        const inside = this.butterflies.length < 3;
        const startX = inside
          ? (140 + Math.random() * (W - 280))
          : (fromLeft ? -10 : W + 10);
        const startY = inside
          ? (220 + Math.random() * 170)
          : (180 + Math.random() * 220);
        this.butterflies.push({
          x: startX,
          y: startY,
          vx: 0,
          vy: 0,
          tx: target.x,
          ty: target.y,
          hasPerch: target.perch,
          perchTimer: 0,
          phase: Math.random() * Math.PI * 2,
          flapTimer: Math.random() * 0.12,
          frame: 0,
          pal: BUTTERFLY_PALETTES[Math.floor(Math.random() * BUTTERFLY_PALETTES.length)],
          flee: false
        });
      }
    }

    _pickButterflyTarget() {
      const W = CONFIG.CANVAS_WIDTH;
      const H = CONFIG.CANVAS_HEIGHT;
      if (this._plantTargets.length > 0 && Math.random() < 0.72) {
        const pt = this._plantTargets[Math.floor(Math.random() * this._plantTargets.length)];
        return { x: pt.x + (Math.random() - 0.5) * 6, y: pt.y - 4, perch: true };
      }
      return {
        x: 90 + Math.random() * (W - 180),
        y: 150 + Math.random() * (H - 310),
        perch: false
      };
    }

    update(dt) {
      this._updateButterflies(dt);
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

    _updateButterflies(dt) {
      if (!this.butterflies.length) return;
      const W = CONFIG.CANVAS_WIDTH;
      let keep = 0;
      for (let i = 0; i < this.butterflies.length; i++) {
        const b = this.butterflies[i];
        b.phase += dt * 4.2;

        if (b.flee) {
          b.x += (b.x < W * 0.5 ? -85 : 85) * dt;
          b.y -= 28 * dt;
          b.flapTimer += dt;
          if (b.flapTimer >= 0.09) { b.flapTimer = 0; b.frame ^= 1; }
          if (b.x > -30 && b.x < W + 30 && b.y > -30) this.butterflies[keep++] = b;
          continue;
        }

        if (b.perchTimer > 0) {
          b.perchTimer -= dt;
          b.flapTimer += dt;
          if (b.flapTimer >= 0.55) { b.flapTimer = 0; b.frame ^= 1; }
          if (b.perchTimer <= 0) {
            const next = this._pickButterflyTarget();
            b.tx = next.x;
            b.ty = next.y;
            b.hasPerch = next.perch;
          }
          this.butterflies[keep++] = b;
          continue;
        }

        const dx = b.tx - b.x;
        const dy = b.ty - b.y;
        const dist = Math.hypot(dx, dy);
        if (dist < 8) {
          if (b.hasPerch) {
            b.perchTimer = 1.6 + Math.random() * 2.6;
            b.frame = 0;
            b.flapTimer = 0;
          } else {
            const next = this._pickButterflyTarget();
            b.tx = next.x;
            b.ty = next.y;
            b.hasPerch = next.perch;
          }
        } else {
          const speed = 34;
          const nx = dx / dist;
          const ny = dy / dist;
          const bob = Math.sin(b.phase * 1.4) * 14;
          b.x += (nx * speed + Math.cos(b.phase * 0.7) * 6) * dt;
          b.y += (ny * speed + bob) * dt;
        }

        b.flapTimer += dt;
        if (b.flapTimer >= 0.11) {
          b.flapTimer = 0;
          b.frame ^= 1;
        }
        this.butterflies[keep++] = b;
      }
      this.butterflies.length = keep;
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
      this._drawButterflies();
    }

    _drawButterflies() {
      if (!this.butterflies.length) return;
      const dCtx = (typeof drawingContext !== 'undefined' &&
        drawingContext &&
        typeof drawingContext.fillRect === 'function')
        ? drawingContext
        : null;
      if (!dCtx) noStroke();
      let lastCol = null;

      for (let i = 0; i < this.butterflies.length; i++) {
        const b = this.butterflies[i];
        const rows = BUTTERFLY_FRAMES[b.frame];
        const w = rows[0].length;
        const h = rows.length;
        const ox = Math.round(b.x / PX) - (w >> 1);
        const oy = Math.round(b.y / PX) - (h >> 1);
        const pal = b.pal;

        for (let ry = 0; ry < h; ry++) {
          const row = rows[ry];
          for (let rx = 0; rx < w; rx++) {
            const ch = row[rx];
            if (ch === '.') continue;
            const col = pal[ch];
            if (lastCol !== col) {
              lastCol = col;
              if (dCtx) dCtx.fillStyle = col; else fill(col);
            }
            if (dCtx) dCtx.fillRect((ox + rx) * PX, (oy + ry) * PX, PX, PX);
            else rect((ox + rx) * PX, (oy + ry) * PX, PX, PX);
          }
        }
      }
    }

    reset() {
      this.particles.length = 0;
      this.butterflies.length = 0;
      this._plantTargets.length = 0;
    }
  }

  global.ParticleSystem = ParticleSystem;
})(window);
