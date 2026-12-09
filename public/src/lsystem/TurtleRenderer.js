// @owner Nicolas
// TurtleRenderer — rasterizes plant geometry onto a cached offscreen buffer.
// Classic script: exposes `window.TurtleRenderer`.
//
// INCREMENTAL PIXEL-ART BOTANICAL RENDERER v4.1 (PX = 2 Virtual Grid):
//   - Maintains a 1440x600 `p5.Graphics` (`plantLayer`) snapped to a crisp
//     PX = 2 virtual pixel grid (720x300 virtual pixels, zero anti-aliasing).
//   - `buildGeometry(plant, newSegments)` draws ONLY newly accepted segments once
//     onto `plantLayer` using span-merged pixel lines, zero-overdraw capsules,
//     and precompiled pixel stamps (cached to sprite canvases in browser).
//   - Headless-safe via `_ctxOf(g)` (handles Proxy graphics in core/index.mjs).
//   - `drawAll(plants, envGrid)` blits `plantLayer` with nearest-neighbor inside
//     save()/restore() and overlays pixel-snapped dormancy buds and leaf sway.

(function (global) {
  'use strict';

  const PX = 2; // Virtual pixel size in canvas pixels (720x300 virtual grid)
  const EDGE = '#1a1a1a';

  /**
   * Precompiles a character-grid stamp into color-grouped horizontal spans
   * relative to the stamp center for normal and horizontally flipped renders.
   * Grouping by color key minimizes fill-state changes in both canvas & mock paths.
   */
  function compileStamp(rows) {
    const h = rows.length;
    const w = rows[0].length;
    const ox = -(w >> 1);
    const oy = -(h >> 1);
    // Paint base 'M' first (-1), then accents sorted by key so fill() only switches once per shade.
    const ORDER = { M: 0, O: 1, D: 2, H: 3, S: 4, P: 5, C: 6 };

    const buildSpans = (flipX) => {
      const spans = [];
      for (let ry = 0; ry < h; ry++) {
        const row = rows[ry];
        // Walk contiguous non-transparent runs on this row.
        let rx = 0;
        while (rx < w) {
          const ch0 = row[flipX ? (w - 1 - rx) : rx];
          if (ch0 === '.') { rx++; continue; }
          const segStart = rx;
          let mRuns = 0;
          let inM = false;
          while (rx < w && row[flipX ? (w - 1 - rx) : rx] !== '.') {
            const c = row[flipX ? (w - 1 - rx) : rx];
            if (c === 'M') {
              if (!inM) { mRuns++; inM = true; }
            } else {
              inM = false;
            }
            rx++;
          }
          const segEnd = rx;
          const useBaseM = mRuns >= 2;
          if (useBaseM) {
            spans.push([ox + segStart, oy + ry, segEnd - segStart, 'M']);
          }
          let runStart = -1;
          let runCh = null;
          for (let i = segStart; i < segEnd; i++) {
            const c = row[flipX ? (w - 1 - i) : i];
            const key = (useBaseM && c === 'M') ? null : c;
            if (key !== runCh) {
              if (runCh !== null) spans.push([ox + runStart, oy + ry, i - runStart, runCh]);
              runCh = key;
              runStart = i;
            }
          }
          if (runCh !== null) spans.push([ox + runStart, oy + ry, segEnd - runStart, runCh]);
        }
      }
      spans.sort((a, b) => (ORDER[a[3]] ?? 9) - (ORDER[b[3]] ?? 9));
      return spans;
    };

    return { w, h, ox, oy, normal: buildSpans(false), flipped: buildSpans(true) };
  }

  // Unified pixel-art leaf-clump stamps (NO dark 'O' polka-dots, NO symmetric
  // two-eye highlights; asymmetric upper-left sunlight + lower-right leaf shadow
  // so overlapping clusters merge into one organic canopy).
  const FOLIAGE_STAMPS_LARGE = [
    compileStamp([
      '....HHH..M....',
      '..HHSSHHMMM...',
      '.HHSSMMMMMDD..',
      'HHMMMMMMDDMDD.',
      'MMMMMMDDDDMMM.',
      'DMMMMDDMMMMDD.',
      '.DDDDMMMMDDD..',
      '..DDDDDDDDD...'
    ]),
    compileStamp([
      '...MM..HHH....',
      '..MMHHHSSHH...',
      '.MMHHSSMMMMD..',
      'MMMMMMMMDDDDD.',
      'DMMMMDDDDMMMD.',
      '.DDDDMMMMDDD..',
      '..DDDDDDDDD...'
    ]),
    compileStamp([
      '....HH.HH.....',
      '..HHSSHHMMM...',
      '.HHSSMMMMMMD..',
      'HMMMMDDDDMMMD.',
      'MMMMDDMMMMDDD.',
      '.DDDDMMMMDDD..',
      '..DDDDDDDD....'
    ]),
    compileStamp([
      '...HH..MM.....',
      '.HHSSHHMMMD...',
      'HHSSMMMMMMDD..',
      'MMMMMMDDDDMMD.',
      'DMMMMDDMMMMDD.',
      '.DDDDMMMMDDD..',
      '..DDDDDDDD....'
    ]),
    compileStamp([
      '....HHH..MM...',
      '..HHSSHHMMMM..',
      '.HHSSMMMMMMDD.',
      'HHMMMMDDDDMMD.',
      'MMMMDDDMMMMDD.',
      '.DDDDMMMMDDD..',
      '..DDDDDDDDD...'
    ]),
    compileStamp([
      '...HHH..HH....',
      '.HHSSHHHMMMD..',
      'HHSSMMMMMDDD..',
      'MMMMDDDDMMMMD.',
      '.DDDDMMMMDDD..',
      '..DDDDDDDDD...'
    ])
  ];

  // Transition / underside canopy clusters for depth 4..5 (mid + shadow greens,
  // bridging brown branches into the sunlit upper crown smoothly).
  const FOLIAGE_STAMPS_SMALL = [
    compileStamp([
      '...MM..MM...',
      '..MMMMMMMD..',
      '.MMDDDDMMMD.',
      'MMDDMMMMDDD.',
      '.DDDDDDDDD..',
      '..DDDDDDD...'
    ]),
    compileStamp([
      '..MM..MM....',
      '.MMMMMMMD...',
      'MMDDDDMMMD..',
      '.DDDMMMMDDD.',
      '.DDDDDDDDD..',
      '..DDDDDDD...'
    ]),
    compileStamp([
      '...MM.MM....',
      '.MMMMMMMDD..',
      'MMMDDDDMMDD.',
      '.DDDDDDDDD..',
      '..DDDDDDD...'
    ])
  ];

  const FLOWER_STAMP = compileStamp([
    '..O.O..',
    '.OPOPO.',
    'OPCCPO.',
    'OPCCPO.',
    '.OPOPO.',
    '..O.O..'
  ]);

  const FLOWER_STAMP_7 = compileStamp([
    '..O.O..',
    '.OPPPO.',
    'OPPCPPO',
    'OPCCCPO',
    'OPPCPPO',
    '.OPPPO.',
    '..O.O..'
  ]);

  // 3x3 pixel fruit (apple/berry) nestled in mature canopy clusters
  const FRUIT_STAMP = compileStamp([
    '.P.',
    'PCP',
    '.O.'
  ]);

  /**
   * Zero-allocation horizontal span [out[0], out[1]] on virtual row `y`
   * for a capsule of radius `R` with precomputed body quad vertices.
   */
  function capsuleSpanAtRow(ax, ay, bx, by, R, y, p0x, p0y, p1x, p1y, p2x, p2y, p3x, p3y, hasQuad, out) {
    let minX = 1e9;
    let maxX = -1e9;

    const dyA = y - ay;
    if (dyA >= -R && dyA <= R) {
      const h = Math.sqrt(Math.max(0, R * R - dyA * dyA));
      if (ax - h < minX) minX = ax - h;
      if (ax + h > maxX) maxX = ax + h;
    }
    const dyB = y - by;
    if (dyB >= -R && dyB <= R) {
      const h = Math.sqrt(Math.max(0, R * R - dyB * dyB));
      if (bx - h < minX) minX = bx - h;
      if (bx + h > maxX) maxX = bx + h;
    }

    if (hasQuad) {
      if ((p0y <= y && p1y >= y) || (p1y <= y && p0y >= y)) {
        const d = p1y - p0y;
        if (d > 1e-6 || d < -1e-6) {
          const x = p0x + ((y - p0y) * (p1x - p0x)) / d;
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
        }
      }
      if ((p1y <= y && p2y >= y) || (p2y <= y && p1y >= y)) {
        const d = p2y - p1y;
        if (d > 1e-6 || d < -1e-6) {
          const x = p1x + ((y - p1y) * (p2x - p1x)) / d;
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
        }
      }
      if ((p2y <= y && p3y >= y) || (p3y <= y && p2y >= y)) {
        const d = p3y - p2y;
        if (d > 1e-6 || d < -1e-6) {
          const x = p2x + ((y - p2y) * (p3x - p2x)) / d;
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
        }
      }
      if ((p3y <= y && p0y >= y) || (p0y <= y && p3y >= y)) {
        const d = p0y - p3y;
        if (d > 1e-6 || d < -1e-6) {
          const x = p3x + ((y - p3y) * (p0x - p3x)) / d;
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
        }
      }
    }

    if (minX > maxX) return false;
    const x0 = Math.ceil(minX - 0.15);
    const x1 = Math.floor(maxX + 0.15);
    if (x0 > x1) return false;
    out[0] = x0;
    out[1] = x1;
    return true;
  }

  class TurtleRenderer {
    constructor() {
      /** @type {any} p5.Graphics offscreen buffer */
      this.plantLayer = null;
      this._ready = false;
      this._colorCache = new Map();
      this._hexCache = new Map();
      this._paletteCache = new Map();
      this._spriteCache = new Map();
      this._stampIdMap = new WeakMap();
      this._nextStampId = 1;
      this._lastFill = null;
      this._inSpan = [0, 0];
      this._outSpan = [0, 0];
      this._plantMinY = CONFIG.CANVAS_HEIGHT;
    }

    /**
     * Safely resolves a real 2D CanvasRenderingContext2D if available.
     * Returns null for headless mock layers and core `makeNullGraphics` Proxies.
     */
    _ctxOf(g) {
      const c = g && g.drawingContext;
      return (c && typeof c.fillRect === 'function') ? c : null;
    }

    /** Allocates the offscreen buffer. Must be called inside/after p5 setup(). */
    ensureLayer() {
      if (this._ready) return;
      this.plantLayer = createGraphics(CONFIG.CANVAS_WIDTH, CONFIG.CANVAS_HEIGHT);
      if (typeof this.plantLayer.noSmooth === 'function') this.plantLayer.noSmooth();
      const ctx = this._ctxOf(this.plantLayer);
      if (ctx) ctx.imageSmoothingEnabled = false;
      this.plantLayer.clear();
      this._ready = true;
    }

    // ------------------------------------------------------------------
    // Low-level virtual pixel primitives (PX = 2)
    // ------------------------------------------------------------------
    _gx(x) { return Math.round(x / PX); }
    _gy(y) { return Math.round(y / PX); }

    _setFill(g, ctx, col) {
      if (this._lastFill === col) return;
      this._lastFill = col;
      if (ctx) ctx.fillStyle = col;
      else g.fill(col);
    }

    _plot(g, ctx, gx, gy, col) {
      this._setFill(g, ctx, col);
      if (ctx) ctx.fillRect(gx * PX, gy * PX, PX, PX);
      else g.rect(gx * PX, gy * PX, PX, PX);
    }

    _span(g, ctx, gx, gy, len, col) {
      if (len <= 0) return;
      this._setFill(g, ctx, col);
      if (ctx) ctx.fillRect(gx * PX, gy * PX, len * PX, PX);
      else g.rect(gx * PX, gy * PX, len * PX, PX);
    }

    /**
     * Span-merged 1px Bresenham line: merges consecutive horizontal pixels
     * on the same virtual row into a single `_span` call.
     */
    _pixelLine1(g, ctx, x1, y1, x2, y2, col) {
      let gx0 = this._gx(x1);
      let gy0 = this._gy(y1);
      const gx1 = this._gx(x2);
      const gy1 = this._gy(y2);

      const dx = Math.abs(gx1 - gx0);
      const dy = Math.abs(gy1 - gy0);
      const sx = gx0 < gx1 ? 1 : -1;
      const sy = gy0 < gy1 ? 1 : -1;
      let err = dx - dy;

      let runY = gy0;
      let runMinX = gx0;
      let runMaxX = gx0;

      while (true) {
        if (gy0 === runY) {
          if (gx0 < runMinX) runMinX = gx0;
          if (gx0 > runMaxX) runMaxX = gx0;
        } else {
          this._span(g, ctx, runMinX, runY, runMaxX - runMinX + 1, col);
          runY = gy0;
          runMinX = gx0;
          runMaxX = gx0;
        }
        if (gx0 === gx1 && gy0 === gy1) break;
        const e2 = err * 2;
        if (e2 > -dy) { err -= dy; gx0 += sx; }
        if (e2 < dx) { err += dx; gy0 += sy; }
      }
      this._span(g, ctx, runMinX, runY, runMaxX - runMinX + 1, col);
    }

    /**
     * Zero-overdraw scanline capsule renderer: draws outline rim + shaded interior
     * in a single pass per virtual row.
     */
    _drawCapsule(g, ctx, x1, y1, x2, y2, r, fillCol, outlineCol = null, lightCol = null, darkCol = null) {
      if (r <= 0 && !outlineCol) {
        this._pixelLine1(g, ctx, x1, y1, x2, y2, fillCol);
        return;
      }
      const ax = this._gx(x1);
      const ay = this._gy(y1);
      const bx = this._gx(x2);
      const by = this._gy(y2);
      const rIn = r + 0.2;
      const rOut = outlineCol ? (r + 1.1) : rIn;
      const minY = Math.min(ay, by) - Math.ceil(rOut);
      const maxY = Math.max(ay, by) + Math.ceil(rOut);

      const dx = bx - ax;
      const dy = by - ay;
      const len = Math.hypot(dx, dy);
      const hasQuad = len > 1e-4;
      const ux = hasQuad ? (-dy / len) : 0;
      const uy = hasQuad ? (dx / len) : 0;

      const ip0x = ax + ux * rIn, ip0y = ay + uy * rIn;
      const ip1x = bx + ux * rIn, ip1y = by + uy * rIn;
      const ip2x = bx - ux * rIn, ip2y = by - uy * rIn;
      const ip3x = ax - ux * rIn, ip3y = ay - uy * rIn;

      const op0x = ax + ux * rOut, op0y = ay + uy * rOut;
      const op1x = bx + ux * rOut, op1y = by + uy * rOut;
      const op2x = bx - ux * rOut, op2y = by - uy * rOut;
      const op3x = ax - ux * rOut, op3y = ay - uy * rOut;

      const inSpan = this._inSpan;
      const outSpan = this._outSpan;

      for (let y = minY; y <= maxY; y++) {
        const hasIn = capsuleSpanAtRow(ax, ay, bx, by, rIn, y, ip0x, ip0y, ip1x, ip1y, ip2x, ip2y, ip3x, ip3y, hasQuad, inSpan);
        const hasOut = outlineCol
          ? capsuleSpanAtRow(ax, ay, bx, by, rOut, y, op0x, op0y, op1x, op1y, op2x, op2y, op3x, op3y, hasQuad, outSpan)
          : false;

        if (hasOut) {
          if (!hasIn) {
            this._span(g, ctx, outSpan[0], y, outSpan[1] - outSpan[0] + 1, outlineCol);
            continue;
          }
          if (outSpan[0] < inSpan[0] && outSpan[1] > inSpan[1] && !(lightCol && darkCol)) {
            this._span(g, ctx, outSpan[0], y, outSpan[1] - outSpan[0] + 1, outlineCol);
            this._span(g, ctx, inSpan[0], y, inSpan[1] - inSpan[0] + 1, fillCol);
            continue;
          }
          if (outSpan[0] < inSpan[0]) {
            this._span(g, ctx, outSpan[0], y, inSpan[0] - outSpan[0], outlineCol);
          }
          if (outSpan[1] > inSpan[1]) {
            this._span(g, ctx, inSpan[1] + 1, y, outSpan[1] - inSpan[1], outlineCol);
          }
        }

        if (!hasIn) continue;
        const ix0 = inSpan[0];
        const ix1 = inSpan[1];
        const width = ix1 - ix0 + 1;
        if (lightCol && darkCol && width >= 3) {
          this._plot(g, ctx, ix0, y, lightCol);
          if (width > 2) this._span(g, ctx, ix0 + 1, y, width - 2, fillCol);
          this._plot(g, ctx, ix1, y, darkCol);
        } else {
          this._span(g, ctx, ix0, y, width, fillCol);
        }
      }
    }

    _pixelDisc(g, ctx, cx, cy, r, col) {
      if (r <= 0) {
        this._plot(g, ctx, cx, cy, col);
        return;
      }
      if (r === 1) {
        this._span(g, ctx, cx - 1, cy, 3, col);
        this._plot(g, ctx, cx, cy - 1, col);
        this._plot(g, ctx, cx, cy + 1, col);
        return;
      }
      const r2 = r * r + 0.4;
      for (let oy = -r; oy <= r; oy++) {
        const half = Math.floor(Math.sqrt(Math.max(0, r2 - oy * oy)));
        this._span(g, ctx, cx - half, cy + oy, half * 2 + 1, col);
      }
    }

    /** Deterministic integer hash for per-segment pixel texture variation. */
    _segHash(s) {
      const a = Math.round((s.x1 || 0) * 13 + (s.y1 || 0) * 31);
      const b = Math.round((s.x2 || 0) * 17 + (s.y2 || 0) * 43);
      return Math.abs((a ^ (b << 5)) + (s.depth || 0) * 7);
    }

    _getFoliagePalette(leafHex, termHex) {
      const key = leafHex + '|' + termHex;
      let pal = this._paletteCache.get(key);
      if (pal) return pal;

      const [lr, lg, lb] = this._parseHex(leafHex);
      const [tr, tg, tb] = this._parseHex(termHex);
      const lSum = lr + lg + lb;
      const tSum = tr + tg + tb;
      const isNaturalGreen = lg > lr + 12 && lg > lb + 12 && lSum >= 36 && lSum <= 700;
      const isAutumnWarm = !isNaturalGreen && lr > lb * 2 + 30 && lr >= 140 && lg >= 50 && lg <= 190;

      const mid = lSum < 36
        ? this._lerpHex(leafHex, '#334155', 0.22)
        : (isNaturalGreen ? this._lerpHex(leafHex, '#4d7c0f', 0.16) : leafHex);
      const dark = lSum < 36
        ? this._lerpHex(leafHex, '#1e293b', 0.35)
        : (lSum > 700
          ? this._lerpHex(leafHex, '#64748b', 0.42)
          : (isAutumnWarm ? this._lerpHex(mid, '#7c2d12', 0.52) : this._shadeHex(mid, 0.60)));
      const rim = lSum < 36
        ? '#0f172a'
        : (lSum > 700
          ? this._lerpHex(leafHex, '#334155', 0.68)
          : (isAutumnWarm ? this._lerpHex(mid, '#431407', 0.70) : this._shadeHex(mid, 0.35)));
      const hiTarget = tSum < 36
        ? '#94a3b8'
        : (isNaturalGreen ? this._lerpHex('#a3e635', termHex, 0.35) : termHex);
      const hi = this._lerpHex(mid, hiTarget, isAutumnWarm ? 0.45 : 0.62);
      const spec = tSum > 720
        ? '#ffffff'
        : (isNaturalGreen
          ? this._lerpHex(termHex, '#fde047', 0.30)
          : (isAutumnWarm ? this._lerpHex(hiTarget, '#fde68a', 0.14) : this._lerpHex(hiTarget, '#ffffff', 0.22)));

      pal = { O: rim, D: dark, M: mid, H: hi, S: spec };
      this._paletteCache.set(key, pal);
      return pal;
    }

    _getStampId(compiled) {
      let id = this._stampIdMap.get(compiled);
      if (!id) {
        id = this._nextStampId++;
        this._stampIdMap.set(compiled, id);
      }
      return id;
    }

    /**
     * Draws a precompiled stamp centered at virtual `(cx, cy)`.
     * In a real browser DOM canvas (`ctx !== null`), caches each (stamp, flip, palette)
     * as an offscreen sprite canvas and blits in 1 `drawImage` call.
     */
    _stampCompiled(g, ctx, cx, cy, compiled, palette, paletteKey, flipX = false) {
      if (ctx && typeof document !== 'undefined' && typeof document.createElement === 'function') {
        const sid = this._getStampId(compiled);
        const cacheKey = sid + '|' + (flipX ? '1' : '0') + '|' + paletteKey;
        let sprite = this._spriteCache.get(cacheKey);
        if (!sprite) {
          sprite = document.createElement('canvas');
          sprite.width = compiled.w * PX;
          sprite.height = compiled.h * PX;
          const sctx = sprite.getContext('2d');
          sctx.imageSmoothingEnabled = false;
          const spans = flipX ? compiled.flipped : compiled.normal;
          let sLast = null;
          for (let i = 0; i < spans.length; i++) {
            const sp = spans[i];
            const col = palette[sp[3]];
            if (!col) continue;
            if (sLast !== col) { sctx.fillStyle = col; sLast = col; }
            sctx.fillRect((sp[0] - compiled.ox) * PX, (sp[1] - compiled.oy) * PX, sp[2] * PX, PX);
          }
          this._spriteCache.set(cacheKey, sprite);
        }
        ctx.drawImage(sprite, (cx + compiled.ox) * PX, (cy + compiled.oy) * PX);
        return;
      }

      const spans = flipX ? compiled.flipped : compiled.normal;
      let prevKey = '';
      if (ctx) {
        for (let i = 0; i < spans.length; i++) {
          const sp = spans[i];
          const key = sp[3];
          if (key !== prevKey) {
            prevKey = key;
            const col = palette[key];
            if (col && this._lastFill !== col) {
              this._lastFill = col;
              ctx.fillStyle = col;
            }
          }
          ctx.fillRect((cx + sp[0]) * PX, (cy + sp[1]) * PX, sp[2] * PX, PX);
        }
      } else {
        for (let i = 0; i < spans.length; i++) {
          const sp = spans[i];
          const key = sp[3];
          if (key !== prevKey) {
            prevKey = key;
            const col = palette[key];
            if (col && this._lastFill !== col) {
              this._lastFill = col;
              g.fill(col);
            }
          }
          g.rect((cx + sp[0]) * PX, (cy + sp[1]) * PX, sp[2] * PX, PX);
        }
      }
    }

    // ------------------------------------------------------------------
    // Main incremental build entry point
    // ------------------------------------------------------------------
    buildGeometry(plant, newSegments) {
      if (!this._ready) this.ensureLayer();
      if (!newSegments || !newSegments.length) return;

      const g = this.plantLayer;
      const ctx = this._ctxOf(g);
      this._lastFill = null;

      const preset = plant?.preset || {};
      const speciesId = plant?.speciesId || preset.id || '';
      const stem = preset.colorStem || '#6b4226';
      const leaf = preset.colorLeaf || '#22c55e';
      const root = preset.colorRoot || '#92400e';
      const term = preset.colorTerminal || '#86efac';
      const terminalKind = preset.terminal || 'leaf';
      const maxBranch = plant?.maxBranchDepth || preset.maxDepth || preset.branchDepth || 5;
      const flowAlign = preset.flowAlignment || 'none';

      const SS = global.SegmentStyle;
      const kind = SS ? SS.classifyPlant(plant) : null;
      const isLichen = kind
        ? kind === 'lichen'
        : (speciesId === 'arid_lichen' ||
           Boolean(preset.isAnchorable && (plant?.maxRootDepth ?? preset.rootDepth ?? 0) === 0 && preset.biomeId === 'ARID_CAVE'));
      const isCactus = kind
        ? kind === 'cactus'
        : (speciesId === 'arid_cactus' ||
           (terminalKind === 'flower' && maxBranch >= 6 && preset.biomeId === 'ARID_CAVE'));
      const isFern = kind
        ? kind === 'fern'
        : (speciesId === 'forest_pioneer' ||
           (terminalKind === 'leaf' && maxBranch <= 5 && !preset.isCustom));

      if (!ctx) {
        g.push();
        g.noStroke();
      }
      for (const s of newSegments) {
        const minSegY = Math.min(s.y1 ?? CONFIG.CANVAS_HEIGHT, s.y2 ?? CONFIG.CANVAS_HEIGHT) - 24;
        if (minSegY < this._plantMinY) this._plantMinY = Math.max(0, Math.floor(minSegY));
        if (s.isRoot) {
          this._drawRoot(g, ctx, s, root);
          continue;
        }

        const senStage = s.leafSenescenceStage || 0;
        const foliage = senStage === 0
          ? leaf
          : (senStage === 1
            ? this._lerpHex(leaf, '#ca8a04', 0.50)
            : (senStage === 2
              ? '#d97706'
              : '#c2410c'));
        const terminalFoliage = senStage === 0
          ? term
          : (senStage === 1
            ? this._lerpHex(term, '#facc15', 0.45)
            : (senStage === 2
              ? '#f59e0b'
              : '#ea580c'));

        if (isCactus) {
          this._drawCactusSegment(g, ctx, s, stem, leaf);
          if (s.isTerminal) this._drawFlower(g, ctx, s.x2, s.y2, term, true);
        } else if (isLichen) {
          this._drawLichenSegment(g, ctx, s, stem, leaf, term);
        } else if (isFern) {
          this._drawFernFrondSegment(g, ctx, s, stem, foliage, terminalFoliage, maxBranch, !s.leafDetached);
        } else if (terminalKind === 'polyp' && flowAlign === 'perpendicular') {
          this._drawCoralFanSegment(g, ctx, s, stem, leaf, term, maxBranch);
        } else if (terminalKind === 'polyp') {
          this._drawCoralBranchSegment(g, ctx, s, stem, leaf, term, maxBranch);
        } else {
          this._drawWoodyBranch(g, ctx, s, stem, leaf, maxBranch);
          if (terminalKind === 'flower') {
            if (!s.leafDetached && s.depth >= Math.max(2, maxBranch - 2)) {
              this._drawFoliageCluster(g, ctx, s, foliage, terminalFoliage, 0.72);
            }
            if (s.isTerminal) {
              const bigFlower = (s.width || 2) >= 2.8 || (this._segHash(s) & 1) === 0;
              this._drawFlower(g, ctx, s.x2, s.y2, term, bigFlower);
            }
          } else {
            const minFoliageDepth = Math.min(4, Math.max(2, maxBranch - 2));
            if (!s.leafDetached && (s.depth >= minFoliageDepth || s.isTerminal)) {
              const scale = s.isTerminal ? 1.05 : (0.72 + 0.08 * Math.min(4, s.depth - 2));
              this._drawFoliageCluster(g, ctx, s, foliage, terminalFoliage, scale);
              // Occasional pixel fruit on mature outer canopy clusters before deep senescence
              if (maxBranch >= 7 && (s.leafSenescenceStage || 0) < 2 &&
                  (s.isTerminal || s.depth >= maxBranch - 1) &&
                  (this._segHash(s) % 6) === 0) {
                this._drawCanopyFruit(g, ctx, s);
              }
            }
          }
        }
      }
      if (!ctx) g.pop();
      this._lastFill = null;
    }

    // ------------------------------------------------------------------
    // Roots: pixel-snapped warm earth filaments
    // ------------------------------------------------------------------
    _drawRoot(g, ctx, s, rootHex) {
      const col = this._rgba(rootHex, 0.78);
      this._pixelLine1(g, ctx, s.x1, s.y1, s.x2, s.y2, col);
      const w = s.width || 1.5;
      if (w >= 1.4) {
        const mx = (s.x1 + s.x2) * 0.5;
        const my = (s.y1 + s.y2) * 0.5;
        this._plot(g, ctx, this._gx(mx), this._gy(my), 'rgba(253, 230, 138, 0.42)');
        if (w >= 2.8) {
          this._plot(g, ctx, this._gx(s.x1 * 0.7 + s.x2 * 0.3), this._gy(s.y1 * 0.7 + s.y2 * 0.3), 'rgba(253, 230, 138, 0.36)');
        }
      }
    }

    // ------------------------------------------------------------------
    // Woody Canopy Tree & Custom Leafy Species (PX = 2 pixel bark)
    // ------------------------------------------------------------------
    _drawWoodyBranch(g, ctx, s, stemHex, leafHex, maxBranch) {
      const w = Math.max(1.5, s.width || 2);
      const [sr, sg, sb] = this._parseHex(stemHex);
      const sSum = sr + sg + sb;
      const deepOutline = sSum > 700 ? '#475569' : (sSum < 36 ? '#0f172a' : this._shadeHex(stemHex, 0.36));
      const darkBark = sSum > 700 ? '#94a3b8' : (sSum < 36 ? '#1e293b' : this._shadeHex(stemHex, 0.64));
      const lightBark = sSum < 36 ? '#64748b' : (sSum > 700 ? '#ffffff' : this._shadeHex(stemHex, 1.28));

      if (s.depth === 0) {
        const bx = this._gx(s.x1);
        const by = this._gy(s.y1);
        // Dithered pixel ground shadow in plantLayer
        this._span(g, ctx, bx - 7, by, 15, 'rgba(18, 32, 16, 0.26)');
        this._span(g, ctx, bx - 5, by + 1, 11, 'rgba(18, 32, 16, 0.18)');
        this._plot(g, ctx, bx - 8, by, 'rgba(18, 32, 16, 0.14)');
        this._plot(g, ctx, bx + 8, by, 'rgba(18, 32, 16, 0.14)');
        // Gradual flared root buttress collar (smoothly joins depth-0 14px trunk)
        this._span(g, ctx, bx - 4, by, 9, deepOutline);
        this._span(g, ctx, bx - 4, by - 1, 9, deepOutline);
        this._span(g, ctx, bx - 3, by, 6, stemHex);
        this._span(g, ctx, bx - 3, by - 1, 6, stemHex);
        this._plot(g, ctx, bx - 3, by, lightBark);
        this._plot(g, ctx, bx - 2, by - 1, lightBark);
        this._plot(g, ctx, bx + 2, by, darkBark);
        this._plot(g, ctx, bx + 2, by - 1, darkBark);
      }

      // Outer twigs (depth >= 5) are always drawn as a 1-px line, even under
      // foliage: the leaf tufts do not cover the whole segment, and skipping
      // the wood left the top of the crown as floating tufts with no branches.
      if (s.depth >= 5) {
        const twigCol = this._lerpHex(stemHex, darkBark, 0.45);
        this._pixelLine1(g, ctx, s.x1, s.y1, s.x2, s.y2, twigCol);
        return;
      }

      // Slimmer 2-px-step taper, outline included: 12 -> 10 -> 8 -> 6 -> 4 -> 2 px.
      const r = w >= 11 ? 2.0 : (w >= 8.5 ? 1.5 : (w >= 6.2 ? 1.0 : (w >= 4.6 ? 0.5 : 0)));
      if (r === 0) {
        if (w >= 3.4) {
          // 2-virtual-pixel bough: bark line plus a shaded line beside it
          // (offset across the segment so near-horizontal boughs keep 2 px).
          const steep = Math.abs(s.y2 - s.y1) >= Math.abs(s.x2 - s.x1);
          const ox = steep ? PX : 0;
          const oy = steep ? 0 : PX;
          this._pixelLine1(g, ctx, s.x1, s.y1, s.x2, s.y2, stemHex);
          this._pixelLine1(g, ctx, s.x1 + ox, s.y1 + oy, s.x2 + ox, s.y2 + oy, darkBark);
        } else {
          this._pixelLine1(g, ctx, s.x1, s.y1, s.x2, s.y2, w >= 3.0 ? darkBark : stemHex);
        }
        return;
      }
      const hi = r >= 1.0 ? lightBark : null;
      const sh = r >= 1.0 ? darkBark : null;
      this._drawCapsule(g, ctx, s.x1, s.y1, s.x2, s.y2, r, stemHex, deepOutline, hi, sh);

      if (r >= 1.5 && (this._segHash(s) & 1) === 0) {
        const mx = this._gx((s.x1 + s.x2) * 0.5);
        const my = this._gy((s.y1 + s.y2) * 0.5);
        this._plot(g, ctx, mx, my, darkBark);
        this._plot(g, ctx, mx - 1, my - 1, lightBark);
      }
    }

    /** Precompiled pixel-art foliage leaf-tuft cluster with organic scatter. */
    _drawFoliageCluster(g, ctx, s, leafHex, termHex, scale = 1.0) {
      const h = this._segHash(s);
      const jx = ((h % 3) - 1);
      const jy = (((h >> 3) % 3) - 1);
      // Anchor depth 4..5 closer to branch start/mid so canopy connects tightly to woody boughs
      const u = (!s.isTerminal && s.depth <= 5) ? 0.52 : 0.72;
      const cx = this._gx(s.x1 * (1 - u) + s.x2 * u) + jx;
      const cy = this._gy(s.y1 * (1 - u) + s.y2 * u) + jy;

      const palette = this._getFoliagePalette(leafHex, termHex);
      const isInnerCore = scale < 0.85 || (!s.isTerminal && s.depth <= 5);
      const pool = isInnerCore ? FOLIAGE_STAMPS_SMALL : FOLIAGE_STAMPS_LARGE;
      const compiled = pool[h % pool.length];
      const flipX = ((h >> 4) & 1) === 1;

      this._stampCompiled(g, ctx, cx, cy, compiled, palette, leafHex + '|' + termHex, flipX);

      // Bridge lower-to-outer segments on depth 6..8 so no air gap appears above depth 5 boughs
      if (!isInnerCore && (s.isTerminal || (s.depth === 6 && (h & 1) === 0))) {
        const mx = this._gx(s.x1 * 0.72 + s.x2 * 0.28) - jx;
        const my = this._gy(s.y1 * 0.72 + s.y2 * 0.28) + (((h >> 5) % 3) - 1);
        const compiled2 = FOLIAGE_STAMPS_SMALL[(h + 1) % FOLIAGE_STAMPS_SMALL.length];
        this._stampCompiled(g, ctx, mx, my, compiled2, palette, leafHex + '|' + termHex, !flipX);
      }
    }

    /** Draws an occasional 3x3 pixel fruit nestled in mature canopy foliage. */
    _drawCanopyFruit(g, ctx, s) {
      const h = this._segHash(s);
      const fx = this._gx(s.x1 * 0.25 + s.x2 * 0.75) + ((h % 5) - 2);
      const fy = this._gy(s.y1 * 0.25 + s.y2 * 0.75) + (((h >> 2) % 3));
      const palette = {
        P: '#ef4444',
        C: '#fca5a5',
        O: '#7f1d1d'
      };
      this._stampCompiled(g, ctx, fx, fy, FRUIT_STAMP, palette, 'fruit', false);
    }

    // ------------------------------------------------------------------
    // Pioneer Fern: pixelated rachis + 4-5 paired asymmetric pinnae (PX = 2)
    // ------------------------------------------------------------------
    _drawFernFrondSegment(g, ctx, s, stemHex, leafHex, termHex, maxBranch, showFoliage = true) {
      const dx = s.x2 - s.x1;
      const dy = s.y2 - s.y1;
      const segLen = Math.hypot(dx, dy);
      const ang = Math.atan2(dy, dx);
      const tDepth = Math.min(1, s.depth / Math.max(1, maxBranch));

      const darkEdge = this._shadeHex(stemHex, 0.42);
      const rachisCol = this._lerpHex(stemHex, leafHex, tDepth * 0.45);
      const midPinna = this._lerpHex(leafHex, termHex, tDepth * 0.4);
      const tipPinna = termHex;

      // Subtle base collar & ground shadow on depth 0
      if (s.depth === 0) {
        const bx = this._gx(s.x1);
        const by = this._gy(s.y1);
        this._span(g, ctx, bx - 2, by, 5, 'rgba(18, 32, 16, 0.24)');
        this._plot(g, ctx, bx, by, '#78350f');
      }

      if (s.depth <= 2) {
        this._pixelLine1(g, ctx, s.x1, s.y1 + PX, s.x2, s.y2 + PX, darkEdge);
      }
      this._pixelLine1(g, ctx, s.x1, s.y1, s.x2, s.y2, rachisCol);

      if (!showFoliage) return;

      const h = this._segHash(s);
      const pairs = segLen >= 14 ? 5 : 4;
      const perpX = -Math.sin(ang);
      const perpY = Math.cos(ang);
      const fwdX = Math.cos(ang);
      const fwdY = Math.sin(ang);

      for (let i = 1; i <= pairs; i++) {
        const uBase = i / (pairs + 0.6);
        const taper = 1.12 - uBase * 0.34;
        const baseLen = (4.8 - tDepth * 1.6) * taper;

        for (const side of [-1, 1]) {
          // Slight natural stagger & alternation between left and right pinnae
          const u = Math.max(0.08, Math.min(0.96, uBase + (side > 0 ? 0.045 : -0.035)));
          const px = s.x1 + dx * u;
          const py = s.y1 + dy * u;
          const asym = ((h + i + (side > 0 ? 1 : 0)) & 1) === 0 ? 1 : 0;
          const lenPx = Math.max(2, Math.round(baseLen) + (tDepth < 0.65 ? asym : 0));

          const lx = perpX * side * 0.86 + fwdX * 0.44;
          const ly = perpY * side * 0.86 + fwdY * 0.44;
          for (let step = 1; step <= lenPx; step++) {
            const gx = this._gx(px + lx * step * PX);
            const gy = this._gy(py + ly * step * PX);
            if (step === 1 || (step === 2 && lenPx >= 4)) {
              this._plot(g, ctx, gx, gy + 1, darkEdge);
            }
            const col = step === lenPx ? tipPinna : (step === 1 ? stemHex : midPinna);
            this._plot(g, ctx, gx, gy, col);
          }
        }
      }

      if (s.isTerminal) {
        const tx1 = this._gx(s.x2 + fwdX * PX);
        const ty1 = this._gy(s.y2 + fwdY * PX);
        const tx2 = this._gx(s.x2 + fwdX * PX * 2);
        const ty2 = this._gy(s.y2 + fwdY * PX * 2);
        const tx3 = this._gx(s.x2 + fwdX * PX * 3);
        const ty3 = this._gy(s.y2 + fwdY * PX * 3);
        this._plot(g, ctx, this._gx(s.x2 + perpX * PX), this._gy(s.y2 + perpY * PX), midPinna);
        this._plot(g, ctx, this._gx(s.x2 - perpX * PX), this._gy(s.y2 - perpY * PX), midPinna);
        this._plot(g, ctx, tx1, ty1, midPinna);
        this._plot(g, ctx, tx2, ty2, tipPinna);
        this._plot(g, ctx, tx3, ty3, tipPinna);
      }
    }

    // ------------------------------------------------------------------
    // Sea Fan Coral: organic reticulated lattice + soft magenta shade + 2x2/3x3 polyps
    // ------------------------------------------------------------------
    _drawCoralFanSegment(g, ctx, s, stemHex, leafHex, termHex, maxBranch) {
      const t = Math.min(1, s.depth / Math.max(1, maxBranch - 1));
      const col = this._lerpHex(stemHex, leafHex, t);
      const softRim = this._shadeHex(stemHex, 0.54);
      const w = Math.max(1.3, s.width || 2.2);
      const r = w >= 4.2 ? 1 : 0;

      if (s.depth === 0) {
        const bx = this._gx(s.x1);
        const by = this._gy(s.y1);
        this._span(g, ctx, bx - 3, by, 7, 'rgba(18, 28, 38, 0.25)');
        this._span(g, ctx, bx - 2, by, 5, softRim);
        this._span(g, ctx, bx - 1, by - 1, 3, stemHex);
      }

      if (s.depth >= 2) {
        const dx = s.x2 - s.x1;
        const dy = s.y2 - s.y1;
        const ang = Math.atan2(dy, dx);
        const px = -Math.sin(ang);
        const py = Math.cos(ang);
        const bridgeCol = this._rgba(leafHex, 0.55);
        const h = this._segHash(s);
        const span = 4.0 + (h % 3);
        // Two staggered organic micro-bridges across fan ribs
        const u1 = 0.35;
        const u2 = 0.72;
        this._pixelLine1(
          g, ctx,
          s.x1 + dx * u1 - px * span, s.y1 + dy * u1 - py * span,
          s.x1 + dx * u1 + px * span, s.y1 + dy * u1 + py * span,
          bridgeCol
        );
        if (s.depth >= 3) {
          this._pixelLine1(
            g, ctx,
            s.x1 + dx * u2 - px * (span * 0.75), s.y1 + dy * u2 - py * (span * 0.75),
            s.x1 + dx * u2 + px * (span * 0.75), s.y1 + dy * u2 + py * (span * 0.75),
            bridgeCol
          );
        }
      }

      if (r === 0) {
        if (w >= 2.0) this._pixelLine1(g, ctx, s.x1, s.y1 + PX, s.x2, s.y2 + PX, softRim);
        this._pixelLine1(g, ctx, s.x1, s.y1, s.x2, s.y2, col);
      } else {
        this._drawCapsule(g, ctx, s.x1, s.y1, s.x2, s.y2, r, col, softRim);
      }

      if (s.depth >= 3 && (this._segHash(s) & 1) === 0) {
        this._drawPolyp(g, ctx, (s.x1 + s.x2) * 0.5, (s.y1 + s.y2) * 0.5, termHex, softRim, false);
      }
      if (s.isTerminal) {
        this._drawPolyp(g, ctx, s.x2, s.y2, termHex, softRim, true);
      }
    }

    // ------------------------------------------------------------------
    // Staghorn Coral: amber -> golden branches, 1px top highlight & 3x3 tips
    // ------------------------------------------------------------------
    _drawCoralBranchSegment(g, ctx, s, stemHex, leafHex, termHex, maxBranch) {
      const t = Math.min(1, s.depth / Math.max(1, maxBranch - 1));
      const col = this._lerpHex(stemHex, leafHex, t);
      const darkRim = this._shadeHex(stemHex, 0.45);
      const hi = this._lerpHex(leafHex, '#fef08a', 0.55);
      const w = Math.max(2.2, s.width || 3.2);
      const r = w >= 4.0 ? 1 : 0;

      if (s.depth === 0) {
        const bx = this._gx(s.x1);
        const by = this._gy(s.y1);
        this._span(g, ctx, bx - 3, by, 7, 'rgba(18, 28, 38, 0.25)');
        this._span(g, ctx, bx - 2, by, 5, darkRim);
        this._span(g, ctx, bx - 1, by - 1, 3, stemHex);
      }

      if (r === 0) {
        this._pixelLine1(g, ctx, s.x1, s.y1 + PX, s.x2, s.y2 + PX, darkRim);
        this._pixelLine1(g, ctx, s.x1, s.y1, s.x2, s.y2, col);
      } else {
        this._drawCapsule(g, ctx, s.x1, s.y1, s.x2, s.y2, r, col, darkRim);
      }
      // Crisp 1px virtual highlight along upper edge
      this._pixelLine1(g, ctx, s.x1, s.y1 - PX, s.x2, s.y2 - PX, hi);

      if (s.isTerminal) {
        this._drawPolyp(g, ctx, s.x2, s.y2, termHex, darkRim, true);
      }
    }

    // ------------------------------------------------------------------
    // Columnar Saguaro Cactus: 3 vertical ribs, cream/brown spines & 7x7 crown blossom
    // ------------------------------------------------------------------
    _drawCactusSegment(g, ctx, s, stemHex, leafHex) {
      const w = Math.max(9.5, s.width || 12);
      const r = Math.max(2, Math.min(4, Math.round((w / PX) * 0.45)));
      const dx = s.x2 - s.x1;
      const dy = s.y2 - s.y1;
      const ang = Math.atan2(dy, dx);
      const nx = -Math.sin(ang);
      const ny = Math.cos(ang);

      const darkRim = this._shadeHex(stemHex, 0.34);
      const shadowRib = this._shadeHex(stemHex, 0.72);

      if (s.depth === 0) {
        const bx = this._gx(s.x1);
        const by = this._gy(s.y1);
        this._span(g, ctx, bx - 5, by, 11, 'rgba(38, 24, 8, 0.25)');
        this._span(g, ctx, bx - 4, by + 1, 9, 'rgba(38, 24, 8, 0.16)');
      }

      // 1-2px cream & warm brown spines protruding along ribs
      for (const u of [0.32, 0.68]) {
        const sx = s.x1 + dx * u;
        const sy = s.y1 + dy * u;
        const out1 = (r + 1.3) * PX;
        const out2 = (r + 2.1) * PX;
        this._plot(g, ctx, this._gx(sx - nx * out1), this._gy(sy - ny * out1), '#451a03');
        this._plot(g, ctx, this._gx(sx - nx * out2), this._gy(sy - ny * out2), '#fef3c7');
        this._plot(g, ctx, this._gx(sx + nx * out1), this._gy(sy + ny * out1), '#451a03');
        this._plot(g, ctx, this._gx(sx + nx * out2), this._gy(sy + ny * out2), '#fef3c7');
      }

      // 3-rib pixel scanline capsule (mid left, bright center rib, shadow right)
      const ax = this._gx(s.x1);
      const ay = this._gy(s.y1);
      const bx = this._gx(s.x2);
      const by = this._gy(s.y2);
      const rIn = r + 0.2;
      const rOut = r + 1.1;
      const minY = Math.min(ay, by) - Math.ceil(rOut);
      const maxY = Math.max(ay, by) + Math.ceil(rOut);
      const cdx = bx - ax;
      const cdy = by - ay;
      const clen = Math.hypot(cdx, cdy);
      const hasQuad = clen > 1e-4;
      const ux = hasQuad ? (-cdy / clen) : 0;
      const uy = hasQuad ? (cdx / clen) : 0;

      const ip0x = ax + ux * rIn, ip0y = ay + uy * rIn;
      const ip1x = bx + ux * rIn, ip1y = by + uy * rIn;
      const ip2x = bx - ux * rIn, ip2y = by - uy * rIn;
      const ip3x = ax - ux * rIn, ip3y = ay - uy * rIn;

      const op0x = ax + ux * rOut, op0y = ay + uy * rOut;
      const op1x = bx + ux * rOut, op1y = by + uy * rOut;
      const op2x = bx - ux * rOut, op2y = by - uy * rOut;
      const op3x = ax - ux * rOut, op3y = ay - uy * rOut;

      const inSpan = this._inSpan;
      const outSpan = this._outSpan;

      for (let y = minY; y <= maxY; y++) {
        const hasIn = capsuleSpanAtRow(ax, ay, bx, by, rIn, y, ip0x, ip0y, ip1x, ip1y, ip2x, ip2y, ip3x, ip3y, hasQuad, inSpan);
        const hasOut = capsuleSpanAtRow(ax, ay, bx, by, rOut, y, op0x, op0y, op1x, op1y, op2x, op2y, op3x, op3y, hasQuad, outSpan);
        if (hasOut) {
          if (!hasIn) {
            this._span(g, ctx, outSpan[0], y, outSpan[1] - outSpan[0] + 1, darkRim);
            continue;
          }
          if (outSpan[0] < inSpan[0]) this._span(g, ctx, outSpan[0], y, inSpan[0] - outSpan[0], darkRim);
          if (outSpan[1] > inSpan[1]) this._span(g, ctx, inSpan[1] + 1, y, outSpan[1] - inSpan[1], darkRim);
        }
        if (!hasIn) continue;
        const ix0 = inSpan[0];
        const ix1 = inSpan[1];
        const width = ix1 - ix0 + 1;
        if (width >= 5) {
          const mid = ix0 + (width >> 1);
          this._span(g, ctx, ix0, y, mid - ix0, stemHex);
          this._plot(g, ctx, mid, y, leafHex);
          this._span(g, ctx, mid + 1, y, ix1 - mid, shadowRib);
        } else if (width >= 3) {
          this._plot(g, ctx, ix0, y, stemHex);
          this._span(g, ctx, ix0 + 1, y, width - 2, leafHex);
          this._plot(g, ctx, ix1, y, shadowRib);
        } else {
          this._span(g, ctx, ix0, y, width, stemHex);
        }
      }
    }

    // ------------------------------------------------------------------
    // Crustose Rock Lichen: rock-hugging dithered thallus & apothecia
    // ------------------------------------------------------------------
    _drawLichenSegment(g, ctx, s, stemHex, leafHex, termHex) {
      const darkRim = this._shadeHex(stemHex, 0.44);
      this._pixelLine1(g, ctx, s.x1, s.y1 + PX, s.x2, s.y2 + PX, darkRim);
      this._pixelLine1(g, ctx, s.x1, s.y1, s.x2, s.y2, stemHex);

      // Dithered crustose thallus lobes hugging the rock surface
      const h = this._segHash(s);
      const mx = this._gx((s.x1 + s.x2) * 0.5);
      const my = this._gy((s.y1 + s.y2) * 0.5);
      const lobeCol = (h & 1) === 0 ? leafHex : stemHex;
      const altCol = (h & 1) === 0 ? stemHex : leafHex;
      this._plot(g, ctx, mx - 1, my, lobeCol);
      this._plot(g, ctx, mx, my, altCol);
      this._plot(g, ctx, mx + 1, my, lobeCol);
      this._plot(g, ctx, mx, my - 1, leafHex);
      if ((h & 2) === 0) {
        this._plot(g, ctx, mx - 1, my - 1, termHex);
      }

      // Cup-like lime apothecia nodules on outer lobes/terminals
      if (s.isTerminal || s.depth >= 2) {
        const tx = this._gx(s.x2);
        const ty = this._gy(s.y2);
        this._span(g, ctx, tx - 1, ty + 1, 3, darkRim);
        this._span(g, ctx, tx - 1, ty, 3, leafHex);
        this._plot(g, ctx, tx, ty - 1, termHex);
        this._plot(g, ctx, tx, ty, termHex);
      }
    }

    // ------------------------------------------------------------------
    // Shared pixel-art terminal ornaments (2x2 & 3x3 polyps, blossoms)
    // ------------------------------------------------------------------
    _drawPolyp(g, ctx, x, y, col, darkRim, large = false) {
      const gx = this._gx(x);
      const gy = this._gy(y);
      if (large) {
        // 3x3 virtual pixel calcified tip / polyp with dark bottom/side edge & bright core
        this._span(g, ctx, gx - 1, gy + 1, 3, darkRim);
        this._span(g, ctx, gx - 1, gy, 3, col);
        this._span(g, ctx, gx - 1, gy - 1, 3, col);
        this._plot(g, ctx, gx, gy, '#ffffff');
      } else {
        // 2x2 virtual pixel mid-branch polyp cluster
        this._span(g, ctx, gx, gy, 2, col);
        this._plot(g, ctx, gx, gy - 1, col);
        this._plot(g, ctx, gx + 1, gy - 1, '#ffffff');
      }
    }

    _drawFlower(g, ctx, x, y, col, large = false) {
      const gx = this._gx(x);
      const gy = this._gy(y);
      const [r, gr, b] = this._parseHex(col);
      const sum = r + gr + b;
      const outline = sum > 700 ? '#475569' : (sum < 36 ? '#0f172a' : this._shadeHex(col, 0.42));
      const petal = sum < 36 ? '#1e293b' : col;
      const palette = {
        O: outline,
        P: petal,
        C: '#facc15'
      };
      const stamp = large ? FLOWER_STAMP_7 : FLOWER_STAMP;
      const prefix = large ? 'fl7|' : 'fl|';
      this._stampCompiled(g, ctx, gx, gy, stamp, palette, prefix + col, false);
    }

    /** Clears the entire cached plant buffer (called on scene reset). */
    clearLayer() {
      this._plantMinY = CONFIG.CANVAS_HEIGHT;
      if (!this._ready) {
        this.ensureLayer();
        return;
      }
      this.plantLayer.clear();
    }

    /** Redraws the complete plant topology once after a discrete edit. */
    rebuildAll(plants) {
      this.clearLayer();
      if (!Array.isArray(plants)) return;
      for (const plant of plants) {
        if (plant.alive && Array.isArray(plant.segments) && plant.segments.length) {
          this.buildGeometry(plant, plant.segments);
        }
      }
    }

    /**
     * Blits the cached pixel-art buffer onto the main canvas with nearest-neighbor
     * inside save()/restore(), applying subtle horizontal pixel-band wind sway
     * above ground when wind is active, and overlays pixel-snapped buds/shimmer.
     */
    drawAll(plants, envGrid) {
      if (!this._ready || !this.plantLayer) return;
      const mainCtx = (typeof drawingContext !== 'undefined' &&
        drawingContext &&
        typeof drawingContext.save === 'function' &&
        typeof drawingContext.restore === 'function')
        ? drawingContext
        : null;

      const windX = envGrid ? (envGrid.windX || 0) : 0;
      const windY = envGrid ? (envGrid.windY || 0) : 0;
      const windMag = Math.hypot(windX, windY);
      const now = typeof global.millis === 'function' ? global.millis() * 0.001 : 0;
      const srcCanvas = this._ctxOf(this.plantLayer)?.canvas || this.plantLayer.elt || null;
      const canBandSway = Boolean(
        mainCtx &&
        typeof mainCtx.drawImage === 'function' &&
        srcCanvas &&
        windMag >= 0.01 &&
        Math.abs(windX) >= 0.01
      );
      const surfaceY = (envGrid && typeof envGrid._surfaceRow === 'function')
        ? envGrid._surfaceRow() * envGrid.cell
        : 480;
      const windUx = windMag >= 0.01 ? (windX / windMag) : 0;
      const swayAmp = Math.min(4.0, windMag * 3.8);
      const swaySpeed = 1.8 + windMag * 1.4;

      if (mainCtx) {
        mainCtx.save();
        mainCtx.imageSmoothingEnabled = false;
      }

      if (canBandSway) {
        const W = this.plantLayer.width || CONFIG.CANVAS_WIDTH;
        const H = this.plantLayer.height || CONFIG.CANVAS_HEIGHT;
        const bandH = 24;
        const bandStartY = Math.max(0, Math.min(surfaceY, Math.floor(this._plantMinY / bandH) * bandH));
        for (let y = bandStartY; y < surfaceY; y += bandH) {
          const bh = Math.min(bandH, surfaceY - y);
          const hf = (surfaceY - (y + bh * 0.5)) / Math.max(1, surfaceY);
          const wave = (0.35 + 0.65 * Math.sin(now * swaySpeed + y * 0.022)) * windUx * swayAmp * (hf * hf);
          const dx = Math.round(wave / PX) * PX;
          mainCtx.drawImage(srcCanvas, 0, y, W, bh, dx, y, W, bh);
        }
        if (surfaceY < H) {
          mainCtx.drawImage(srcCanvas, 0, surfaceY, W, H - surfaceY, 0, surfaceY, W, H - surfaceY);
        }
      } else {
        image(this.plantLayer, 0, 0);
      }

      if (mainCtx) mainCtx.restore();

      if (!plants || !plants.length) return;

      const dCtx = (mainCtx && typeof mainCtx.fillRect === 'function') ? mainCtx : null;

      if (!dCtx) {
        push();
        noStroke();
      }
      let lastCol = null;
      for (let pi = 0; pi < plants.length; pi++) {
        const plant = plants[pi];
        if (!plant || !plant.alive || !plant.apices) continue;
        const apices = plant.apices;
        for (let ai = 0; ai < apices.length; ai++) {
          const apex = apices[ai];
          if (apex.kind === 'root') continue;
          if (apex.state !== 'DORMANT' && apex.state !== 'INHIBITED') continue;
          let shiftX = 0;
          if (canBandSway && apex.y < surfaceY) {
            const hf = (surfaceY - apex.y) / Math.max(1, surfaceY);
            const wave = (0.35 + 0.65 * Math.sin(now * swaySpeed + apex.y * 0.022)) * windUx * swayAmp * (hf * hf);
            shiftX = Math.round(wave / PX) * PX;
          }
          const gx = Math.round((apex.x + shiftX) / PX);
          const gy = Math.round(apex.y / PX);
          if (lastCol !== EDGE) {
            lastCol = EDGE;
            if (dCtx) dCtx.fillStyle = EDGE; else fill(EDGE);
          }
          if (dCtx) dCtx.fillRect((gx - 1) * PX, (gy - 1) * PX, PX * 3, PX * 3);
          else rect((gx - 1) * PX, (gy - 1) * PX, PX * 3, PX * 3);
          const budCol = apex.state === 'INHIBITED' ? '#a78bfa' : '#facc15';
          if (lastCol !== budCol) {
            lastCol = budCol;
            if (dCtx) dCtx.fillStyle = budCol; else fill(budCol);
          }
          if (dCtx) dCtx.fillRect(gx * PX, gy * PX, PX, PX);
          else rect(gx * PX, gy * PX, PX, PX);
        }
      }
      this._drawFoliageSway(plants, envGrid, lastCol, dCtx, canBandSway, surfaceY, swaySpeed, swayAmp, windUx);
      if (!dCtx) pop();
    }

    _drawFoliageSway(plants, envGrid, initialCol = null, dCtx = null, canBandSway = false, surfaceY = 480, swaySpeed = 2.0, swayAmp = 0, windUx = 0) {
      if (!envGrid) return;
      const now = typeof global.millis === 'function' ? global.millis() * 0.001 : 0;
      const windX = envGrid.windX || 0;
      const windY = envGrid.windY || 0;
      const windMag = Math.hypot(windX, windY);
      const uWindX = windMag >= 0.01 ? (windX / windMag) : 0;
      const uWindY = windMag >= 0.01 ? (windY / windMag) : 0;
      const windTime = now * (2.0 + windMag * 2.0);
      const SS = global.SegmentStyle;
      const cells = envGrid.cells || null;
      const gCols = envGrid.cols || 0;
      const gRows = envGrid.rows || 0;
      const invCell = envGrid.cell ? (1 / envGrid.cell) : 0.1;
      let lastFlowX = NaN;
      let lastFlowY = NaN;
      let lastUx = 0;
      let lastUy = 0;
      let lastTime = 0;
      let lastAmp = 0;
      let lastMagOk = false;

      let lastCol = initialCol;
      for (let pi = 0; pi < plants.length; pi++) {
        const plant = plants[pi];
        if (!plant || !plant.alive || !plant.segments) continue;
        const preset = plant.preset || {};
        const coral = preset.terminal === 'polyp';
        if (!coral && preset.terminal !== 'leaf') continue;
        if (!coral && windMag < 0.01) continue;

        const maxDepth = plant.maxBranchDepth || preset.maxDepth || preset.branchDepth || 5;
        const firstSwayDepth = Math.max(2, maxDepth - 1);
        const kind = SS ? SS.classifyPlant(plant) : null;
        const isFern = kind
          ? kind === 'fern'
          : (plant.speciesId === 'forest_pioneer' || (maxDepth <= 5 && !preset.isCustom));
        const color = coral
          ? (preset.colorTerminal || '#86efac')
          : (preset.colorLeaf || '#22c55e');
        const termColor = preset.colorTerminal || color;
        const warmHi = (!coral && !isFern) ? this._getFoliagePalette(color, termColor).H : color;

        const segs = plant.segments;
        const lastSeg = segs.length ? segs[segs.length - 1] : null;
        let swaySegs = plant._swaySegs;
        if (!swaySegs || plant._swaySegCount !== segs.length || plant._swaySegLast !== lastSeg || plant._swayDepth !== firstSwayDepth) {
          swaySegs = [];
          for (let i = 0; i < segs.length; i++) {
            const s = segs[i];
            if (!s.isRoot && (s.isTerminal || (coral && s.depth >= firstSwayDepth))) swaySegs.push(s);
          }
          plant._swaySegs = swaySegs;
          plant._swaySegCount = segs.length;
          plant._swaySegLast = lastSeg;
          plant._swayDepth = firstSwayDepth;
        }

        for (let si = 0; si < swaySegs.length; si++) {
          const segment = swaySegs[si];
          if (segment.leafDetached) continue;

          let ux = uWindX, uy = uWindY, time = windTime, amp = 1.4;
          if (coral) {
            let vx = 0, vy = 0;
            if (cells) {
              const cx = Math.floor(segment.x2 * invCell);
              const cy = Math.floor(segment.y2 * invCell);
              if (cx >= 0 && cx < gCols && cy >= 0 && cy < gRows) {
                const cell = cells[cy * gCols + cx];
                vx = cell.flowX || 0;
                vy = cell.flowY || 0;
              }
            } else {
              const cell = envGrid.getCellAt(segment.x2, segment.y2);
              vx = cell?.flowX || 0;
              vy = cell?.flowY || 0;
            }
            if (vx !== lastFlowX || vy !== lastFlowY) {
              lastFlowX = vx;
              lastFlowY = vy;
              const mag = Math.hypot(vx, vy);
              lastMagOk = mag >= 0.01;
              if (lastMagOk) {
                lastUx = vx / mag;
                lastUy = vy / mag;
                lastTime = now * (2.1 + mag * 2.4);
                lastAmp = 1.0 + mag * 2.0;
              }
            }
            if (!lastMagOk) continue;
            ux = lastUx;
            uy = lastUy;
            time = lastTime;
            amp = lastAmp;
          }

          const phase = time + segment.x2 * 0.031 + segment.y2 * 0.019 + segment.depth * 0.7;
          const rustle = Math.sin(phase) * amp;
          const baseX = (!coral && !isFern && segment.x1 !== undefined)
            ? (segment.x1 * 0.35 + segment.x2 * 0.65)
            : segment.x2;
          const baseY = (!coral && !isFern && segment.y1 !== undefined)
            ? (segment.y1 * 0.35 + segment.y2 * 0.65)
            : segment.y2;

          let bandShift = 0;
          if (!coral && canBandSway && baseY < surfaceY) {
            const hf = (surfaceY - baseY) / Math.max(1, surfaceY);
            bandShift = (0.35 + 0.65 * Math.sin(now * swaySpeed + baseY * 0.022)) * windUx * swayAmp * (hf * hf);
          }

          const gx = Math.round((baseX + bandShift + ux * rustle) / PX);
          const gy = Math.round((baseY + uy * rustle) / PX);
          const segStage = !coral && segment.leafSenescenceStage > 0
            ? Math.max(0, Math.min(1, segment.leafSenescenceStage / 3))
            : 0;
          const targetSen = (!coral && !isFern) ? '#fbbf24' : '#b45309';
          const swayColor = segStage > 0 ? this._lerpHex(warmHi, targetSen, segStage) : warmHi;

          if (lastCol !== swayColor) {
            lastCol = swayColor;
            if (dCtx) dCtx.fillStyle = swayColor; else fill(swayColor);
          }
          const rw = coral ? PX * 2 : (isFern ? ((((si + segment.depth) & 1) === 0) ? PX * 3 : PX * 2) : PX * 2);
          const rh = coral ? PX * 2 : PX;
          if (dCtx) dCtx.fillRect(gx * PX, gy * PX, rw, rh);
          else rect(gx * PX, gy * PX, rw, rh);
        }
      }
    }

    // --- Color utilities (memoized: identical args reuse the same string) ---
    _lerpHex(a, b, t) {
      const key = 'l|' + a + '|' + b + '|' + t;
      let out = this._colorCache.get(key);
      if (out !== undefined) return out;
      const ca = this._parseHex(a);
      const cb = this._parseHex(b);
      const r = Math.round(ca[0] + (cb[0] - ca[0]) * t);
      const g = Math.round(ca[1] + (cb[1] - ca[1]) * t);
      const bl = Math.round(ca[2] + (cb[2] - ca[2]) * t);
      out = `rgb(${r},${g},${bl})`;
      this._colorCache.set(key, out);
      return out;
    }

    _shadeHex(hex, factor) {
      const key = 's|' + hex + '|' + factor;
      let out = this._colorCache.get(key);
      if (out !== undefined) return out;
      const [r, g, b] = this._parseHex(hex);
      const clamp = (v) => Math.max(0, Math.min(255, Math.round(v)));
      out = `rgb(${clamp(r * factor)},${clamp(g * factor)},${clamp(b * factor)})`;
      this._colorCache.set(key, out);
      return out;
    }

    _rgba(hex, alpha) {
      const key = 'a|' + hex + '|' + alpha;
      let out = this._colorCache.get(key);
      if (out !== undefined) return out;
      const [r, g, b] = this._parseHex(hex);
      out = `rgba(${r},${g},${b},${alpha})`;
      this._colorCache.set(key, out);
      return out;
    }

    _parseHex(hex) {
      const cached = this._hexCache.get(hex);
      if (cached !== undefined) return cached;
      const raw = String(hex || '#22c55e').trim();
      let rgb = null;
      if (raw.startsWith('rgb')) {
        const m = raw.match(/(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/);
        if (m) rgb = [Number(m[1]), Number(m[2]), Number(m[3])];
      }
      if (!rgb) {
        let h = raw.replace('#', '');
        if (h.length === 3) h = h.split('').map((c) => c + c).join('');
        const n = parseInt(h, 16);
        rgb = Number.isNaN(n) ? [34, 197, 94] : [(n >> 16) & 255, (n >> 8) & 255, n & 255];
      }
      this._hexCache.set(hex, rgb);
      return rgb;
    }
  }

  global.TurtleRenderer = TurtleRenderer;
})(window);
