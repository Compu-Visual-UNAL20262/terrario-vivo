// @owner Nicolas
// TurtleRenderer — rasterizes plant geometry onto a cached offscreen buffer.
// Classic script: exposes `window.TurtleRenderer`.
//
// INCREMENTAL PIXEL-ART BOTANICAL RENDERER v4.0 (Retro 3px Virtual Grid):
//   - Maintains a 1440x600 `p5.Graphics` (`plantLayer`) snapped to a crisp
//     PX = 3 virtual pixel grid (480x200 virtual pixels, zero anti-aliasing).
//   - `buildGeometry(plant, newSegments)` draws ONLY newly accepted segments once
//     onto `plantLayer` using Bresenham pixel lines and 4-tone pixel-art stamps.
//   - Foliage clusters omit heavy internal black strokes and use scalloped shadow
//     rims + clumped sunlit leaf highlights for cohesive RPG-style canopies.
//   - `drawAll(plants, envGrid)` blits `plantLayer` with nearest-neighbor and
//     overlays pixel-snapped dynamic dormancy buds and leaf sway.

(function (global) {
  'use strict';

  const PX = 3; // Virtual pixel size in canvas pixels (retro 3px grid)
  const EDGE = '#1a1a1a';

  // ------------------------------------------------------------------
  // Hand-crafted pixel-art foliage cluster stamps
  // Legend:
  //   '.' = transparent
  //   'O' = deep shadow / outer bottom rim
  //   'D' = dark foliage shadow
  //   'M' = mid foliage tone
  //   'H' = sunlit highlight leaf cluster
  //   'S' = bright crown specular fleck
  // ------------------------------------------------------------------
  const FOLIAGE_STAMPS_LARGE = [
    [
      '....HM.MH....',
      '..DHSSHMSHD..',
      '.DMHSSHMMHMD.',
      'DMHHMMMMHHMMD',
      'OMMMMDDMMMMMO',
      'OMMDDMMMDMMMO',
      'ODMMDDDDMMMD.',
      '.ODDDDDDDDO..',
      '..OOOOOOOO...'
    ],
    [
      '...MM..HMH...',
      '.DHSHMMHHSMD.',
      'DMHSSHMMHHMMD',
      'DMMMHHMMMHHMD',
      'OMDMMMMDMMMMO',
      'ODDDMMDDDDMDO',
      '.ODDDDDDDDDO.',
      '..OODDDDOOO..',
      '....OOOO.....'
    ],
    [
      '....MH.MH....',
      '..DMHSSHSHD..',
      '.DMHHMMMHHMD.',
      'OMMMHHHMMMMMD',
      'OMDMMMMMMDMMO',
      'ODDDMMMDDDDMO',
      '.ODDDDDDDDDO.',
      '..OOOOOOOOO..',
      '.............'
    ],
    [
      '...HM..MH....',
      '.DMSSHMMHSHD.',
      'DMHHMMHHMMMDD',
      'DMMHMMMMDMMMD',
      'OMMMMMDDDDMMO',
      'ODDDDDMMMDDDO',
      '.OODDDDDDDOO.',
      '...OOOOOOO...',
      '.............'
    ]
  ];

  const FOLIAGE_STAMPS_SMALL = [
    [
      '..HM.MH..',
      '.DHSSMMD.',
      'DMHHMMHMD',
      'OMDMMMDDM',
      'ODDDDDDDO',
      '.OOOOOOO.'
    ],
    [
      '..MH.HM..',
      '.DMHHSMD.',
      'OMMMHHMMD',
      'OMDDMMMDO',
      '.ODDDDDO.',
      '..OOOOO..'
    ]
  ];

  // 5x5 pixel blossom stamp ('P' = petal, 'C' = center, 'O' = dark rim)
  const FLOWER_STAMP = [
    '.O.O.',
    'OPOPO',
    'OPCPC',
    'OPOPO',
    '.O.O.'
  ];

  class TurtleRenderer {
    constructor() {
      /** @type {any} p5.Graphics offscreen buffer */
      this.plantLayer = null;
      this._ready = false;
      this._colorCache = new Map();
      this._hexCache = new Map();
      this._lastFill = null;
    }

    /** Allocates the offscreen buffer. Must be called inside/after p5 setup(). */
    ensureLayer() {
      if (this._ready) return;
      this.plantLayer = createGraphics(CONFIG.CANVAS_WIDTH, CONFIG.CANVAS_HEIGHT);
      if (typeof this.plantLayer.noSmooth === 'function') this.plantLayer.noSmooth();
      if (this.plantLayer.drawingContext) {
        this.plantLayer.drawingContext.imageSmoothingEnabled = false;
      }
      this.plantLayer.clear();
      this._ready = true;
    }

    // ------------------------------------------------------------------
    // Low-level virtual pixel primitives (PX = 3)
    // ------------------------------------------------------------------
    _gx(x) { return Math.round(x / PX); }
    _gy(y) { return Math.round(y / PX); }

    _setFill(g, ctx, col) {
      if (ctx) {
        if (this._lastFill !== col) {
          ctx.fillStyle = col;
          this._lastFill = col;
        }
      } else {
        g.noStroke();
        g.fill(col);
      }
    }

    _plot(g, ctx, gx, gy, col) {
      this._setFill(g, ctx, col);
      if (ctx) ctx.fillRect(gx * PX, gy * PX, PX, PX);
      else g.rect(gx * PX, gy * PX, PX, PX);
    }

    _hSpan(g, ctx, gx0, gx1, gy, col) {
      const len = gx1 - gx0 + 1;
      if (len <= 0) return;
      this._setFill(g, ctx, col);
      if (ctx) ctx.fillRect(gx0 * PX, gy * PX, len * PX, PX);
      else g.rect(gx0 * PX, gy * PX, len * PX, PX);
    }

    _rectPx(g, ctx, gx, gy, gw, gh, col) {
      if (gw <= 0 || gh <= 0) return;
      this._setFill(g, ctx, col);
      if (ctx) ctx.fillRect(gx * PX, gy * PX, gw * PX, gh * PX);
      else g.rect(gx * PX, gy * PX, gw * PX, gh * PX);
    }

    /** Bresenham pixel line with optional integer virtual-pixel radius `r`. */
    _pixelLine(g, ctx, x1, y1, x2, y2, r, col) {
      let gx0 = this._gx(x1);
      let gy0 = this._gy(y1);
      const gx1 = this._gx(x2);
      const gy1 = this._gy(y2);

      const dx = Math.abs(gx1 - gx0);
      const dy = Math.abs(gy1 - gy0);
      const sx = gx0 < gx1 ? 1 : -1;
      const sy = gy0 < gy1 ? 1 : -1;
      let err = dx - dy;

      while (true) {
        if (r <= 0) {
          this._plot(g, ctx, gx0, gy0, col);
        } else {
          this._pixelDisc(g, ctx, gx0, gy0, r, col);
        }
        if (gx0 === gx1 && gy0 === gy1) break;
        const e2 = err * 2;
        if (e2 > -dy) { err -= dy; gx0 += sx; }
        if (e2 < dx) { err += dx; gy0 += sy; }
      }
    }

    _pixelDisc(g, ctx, cx, cy, r, col) {
      if (r <= 0) {
        this._plot(g, ctx, cx, cy, col);
        return;
      }
      if (r === 1) {
        this._hSpan(g, ctx, cx - 1, cx + 1, cy, col);
        this._plot(g, ctx, cx, cy - 1, col);
        this._plot(g, ctx, cx, cy + 1, col);
        return;
      }
      const r2 = r * r + 0.4;
      for (let oy = -r; oy <= r; oy++) {
        const span = Math.floor(Math.sqrt(Math.max(0, r2 - oy * oy)));
        this._hSpan(g, ctx, cx - span, cx + span, cy + oy, col);
      }
    }

    /** Deterministic integer hash for per-segment pixel texture variation. */
    _segHash(s) {
      const a = Math.round((s.x1 || 0) * 13 + (s.y1 || 0) * 31);
      const b = Math.round((s.x2 || 0) * 17 + (s.y2 || 0) * 43);
      return Math.abs((a ^ (b << 5)) + (s.depth || 0) * 7);
    }

    /** Stamps a character-grid pixel matrix centered at virtual `(cx, cy)`. */
    _stampMatrix(g, ctx, cx, cy, rows, palette, flipX = false) {
      const h = rows.length;
      const w = rows[0].length;
      const ox = cx - (w >> 1);
      const oy = cy - (h >> 1);

      for (let ry = 0; ry < h; ry++) {
        const row = rows[ry];
        let runStart = -1;
        let runCol = null;
        for (let rx = 0; rx < w; rx++) {
          const srcX = flipX ? (w - 1 - rx) : rx;
          const ch = row[srcX];
          const col = ch === '.' ? null : palette[ch];
          if (col !== runCol) {
            if (runCol !== null) {
              this._hSpan(g, ctx, ox + runStart, ox + rx - 1, oy + ry, runCol);
            }
            runCol = col;
            runStart = rx;
          }
        }
        if (runCol !== null) {
          this._hSpan(g, ctx, ox + runStart, ox + w - 1, oy + ry, runCol);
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
      const ctx = g.drawingContext || null;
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

      if (!ctx) g.push();
      for (const s of newSegments) {
        if (s.isRoot) {
          this._drawRoot(g, ctx, s, root);
          continue;
        }

        const senescence = Math.max(0, Math.min(1, (s.leafSenescenceStage || 0) / 3));
        const foliage = senescence > 0 ? this._lerpHex(leaf, '#b45309', senescence) : leaf;
        const terminalFoliage = senescence > 0 ? this._lerpHex(term, '#fbbf24', senescence) : term;

        if (isCactus) {
          this._drawCactusSegment(g, ctx, s, stem, leaf);
          if (s.isTerminal) this._drawFlower(g, ctx, s.x2, s.y2, term);
        } else if (isLichen) {
          this._drawLichenSegment(g, ctx, s, stem, leaf, term);
        } else if (isFern) {
          this._drawFernFrondSegment(g, ctx, s, stem, foliage, terminalFoliage, maxBranch, !s.leafDetached);
        } else if (terminalKind === 'polyp' && flowAlign === 'perpendicular') {
          this._drawCoralFanSegment(g, ctx, s, stem, leaf, term, maxBranch);
        } else if (terminalKind === 'polyp') {
          this._drawCoralBranchSegment(g, ctx, s, stem, leaf, term, maxBranch);
        } else {
          // Canopy tree or custom AI woody/floral/leafy species.
          this._drawWoodyBranch(g, ctx, s, stem, leaf, maxBranch);
          if (terminalKind === 'flower') {
            if (!s.leafDetached && s.depth >= Math.max(2, maxBranch - 2)) {
              this._drawFoliageCluster(g, ctx, s, foliage, terminalFoliage, 0.72);
            }
            if (s.isTerminal) this._drawFlower(g, ctx, s.x2, s.y2, term);
          } else {
            if (!s.leafDetached && (s.depth >= 3 || s.isTerminal)) {
              const scale = s.isTerminal ? 1.05 : (0.72 + 0.08 * Math.min(4, s.depth - 2));
              this._drawFoliageCluster(g, ctx, s, foliage, terminalFoliage, scale);
            }
          }
        }
      }
      if (!ctx) g.pop();
    }

    // ------------------------------------------------------------------
    // Roots: pixel-snapped warm earth filaments
    // ------------------------------------------------------------------
    _drawRoot(g, ctx, s, rootHex) {
      const col = this._rgba(rootHex, 0.78);
      this._pixelLine(g, ctx, s.x1, s.y1, s.x2, s.y2, 0, col);
      if ((s.width || 1.5) >= 1.4) {
        const mx = (s.x1 + s.x2) * 0.5;
        const my = (s.y1 + s.y2) * 0.5;
        this._plot(g, ctx, this._gx(mx), this._gy(my), 'rgba(253, 230, 138, 0.42)');
      }
    }

    // ------------------------------------------------------------------
    // Woody Canopy Tree & Custom Leafy Species (Stardew-inspired pixel bark)
    // ------------------------------------------------------------------
    _drawWoodyBranch(g, ctx, s, stemHex, leafHex, maxBranch) {
      const w = Math.max(1.5, s.width || 2);
      const deepOutline = this._shadeHex(stemHex, 0.36);
      const darkBark = this._shadeHex(stemHex, 0.64);
      const lightBark = this._shadeHex(stemHex, 1.28);

      // Trunk ground shadow + root flare at depth 0 base.
      if (s.depth === 0) {
        const bx = this._gx(s.x1);
        const by = this._gy(s.y1);
        // Dithered pixelated ground shadow
        this._hSpan(g, ctx, bx - 4, bx + 4, by, 'rgba(18, 32, 16, 0.30)');
        this._hSpan(g, ctx, bx - 2, bx + 2, by + 1, 'rgba(18, 32, 16, 0.22)');
        // Flared root collar
        this._hSpan(g, ctx, bx - 3, bx + 3, by, deepOutline);
        this._hSpan(g, ctx, bx - 2, bx + 2, by - 1, deepOutline);
        this._hSpan(g, ctx, bx - 2, bx + 1, by, stemHex);
        this._plot(g, ctx, bx - 1, by - 1, lightBark);
        this._plot(g, ctx, bx + 2, by, darkBark);
      }

      // Upper canopy twigs (depth >= 4): thinner, no harsh black border so they
      // tuck organically behind/inside the foliage canopy.
      if (s.depth >= 4) {
        const twigBlend = Math.min(0.65, (s.depth - 3) / Math.max(1, maxBranch - 3));
        const twigCol = this._lerpHex(darkBark, leafHex, twigBlend * 0.45);
        this._pixelLine(g, ctx, s.x1, s.y1, s.x2, s.y2, 0, twigCol);
        return;
      }

      const r = w >= 8 ? 2 : (w >= 4.2 ? 1 : 0);

      // Warm dark-brown silhouette outline for trunk & primary boughs
      if (w >= 3.0) {
        this._pixelLine(g, ctx, s.x1, s.y1, s.x2, s.y2, r + 1, deepOutline);
      }

      // Main bark fill
      this._pixelLine(g, ctx, s.x1, s.y1, s.x2, s.y2, r, stemHex);

      // Directional pixel bark highlight (left/top) & shadow ridge (right/bottom)
      if (r >= 1) {
        const ang = Math.atan2(s.y2 - s.y1, s.x2 - s.x1);
        const nx = -Math.sin(ang) * PX * (r * 0.65);
        const ny = Math.cos(ang) * PX * (r * 0.65);
        this._pixelLine(g, ctx, s.x1 - nx, s.y1 - ny, s.x2 - nx, s.y2 - ny, Math.max(0, r - 1), lightBark);
        this._pixelLine(g, ctx, s.x1 + nx, s.y1 + ny, s.x2 + nx, s.y2 + ny, Math.max(0, r - 1), darkBark);

        // Occasional bark knot / vertical grain pixel
        const h = this._segHash(s);
        if (h % 2 === 0) {
          const mx = this._gx((s.x1 + s.x2) * 0.5);
          const my = this._gy((s.y1 + s.y2) * 0.5);
          this._plot(g, ctx, mx, my, darkBark);
          this._plot(g, ctx, mx - 1, my - 1, lightBark);
        }
      }
    }

    /** Pixel-art foliage stamp cluster (deep rim + shadow + mid + leaf highlights). */
    _drawFoliageCluster(g, ctx, s, leafHex, termHex, scale = 1.0) {
      const h = this._segHash(s);
      const jx = ((h % 3) - 1);
      const jy = (((h >> 2) % 3) - 1);
      const cx = this._gx(s.x1 * 0.25 + s.x2 * 0.75) + jx;
      const cy = this._gy(s.y1 * 0.25 + s.y2 * 0.75) + jy;

      const palette = {
        O: this._shadeHex(leafHex, 0.36),
        D: this._shadeHex(leafHex, 0.62),
        M: leafHex,
        H: this._lerpHex(leafHex, termHex, 0.65),
        S: this._lerpHex(termHex, '#ffffff', 0.28)
      };

      const useSmall = scale < 0.85;
      const pool = useSmall ? FOLIAGE_STAMPS_SMALL : FOLIAGE_STAMPS_LARGE;
      const stamp = pool[h % pool.length];
      const flipX = ((h >> 3) & 1) === 1;

      this._stampMatrix(g, ctx, cx, cy, stamp, palette, flipX);
    }

    // ------------------------------------------------------------------
    // Pioneer Fern: pixelated rachis + paired serrated pixel pinnae
    // ------------------------------------------------------------------
    _drawFernFrondSegment(g, ctx, s, stemHex, leafHex, termHex, maxBranch, showFoliage = true) {
      const dx = s.x2 - s.x1;
      const dy = s.y2 - s.y1;
      const ang = Math.atan2(dy, dx);
      const tDepth = Math.min(1, s.depth / Math.max(1, maxBranch));

      const darkEdge = this._shadeHex(stemHex, 0.42);
      const rachisCol = this._lerpHex(stemHex, leafHex, tDepth * 0.45);
      const midPinna = this._lerpHex(leafHex, termHex, tDepth * 0.4);
      const tipPinna = termHex;

      // Pixel-snapped rachis stem (with dark shadow pixel underneath at base)
      if (s.depth <= 1) {
        this._pixelLine(g, ctx, s.x1, s.y1 + PX, s.x2, s.y2 + PX, 0, darkEdge);
      }
      this._pixelLine(g, ctx, s.x1, s.y1, s.x2, s.y2, 0, rachisCol);

      if (!showFoliage) return;

      // Paired pixel-art pinnae (leaflets) stepping out along the frond
      const pairs = 3;
      const perpX = -Math.sin(ang);
      const perpY = Math.cos(ang);
      const fwdX = Math.cos(ang);
      const fwdY = Math.sin(ang);

      for (let i = 1; i <= pairs; i++) {
        const u = i / (pairs + 0.4);
        const px = s.x1 + dx * u;
        const py = s.y1 + dy * u;
        const lenPx = Math.max(2, Math.round((3.2 - tDepth * 1.1) * (1.1 - u * 0.25)));

        for (const side of [-1, 1]) {
          // Angle leaflets slightly forward along the frond
          const lx = perpX * side * 0.85 + fwdX * 0.45;
          const ly = perpY * side * 0.85 + fwdY * 0.45;
          for (let step = 1; step <= lenPx; step++) {
            const gx = this._gx(px + lx * step * PX);
            const gy = this._gy(py + ly * step * PX);
            // Underside shadow pixel for volume on inner steps
            if (step === 1) this._plot(g, ctx, gx, gy + 1, darkEdge);
            const col = step === lenPx ? tipPinna : (step === 1 ? stemHex : midPinna);
            this._plot(g, ctx, gx, gy, col);
          }
        }
      }

      if (s.isTerminal) {
        const tx = this._gx(s.x2 + fwdX * PX);
        const ty = this._gy(s.y2 + fwdY * PX);
        this._plot(g, ctx, tx, ty, tipPinna);
        this._plot(g, ctx, this._gx(s.x2 + fwdX * PX * 2), this._gy(s.y2 + fwdY * PX * 2), tipPinna);
      }
    }

    // ------------------------------------------------------------------
    // Sea Fan Coral: pixelated lattice branches + crisp pixel polyps
    // ------------------------------------------------------------------
    _drawCoralFanSegment(g, ctx, s, stemHex, leafHex, termHex, maxBranch) {
      const t = Math.min(1, s.depth / Math.max(1, maxBranch - 1));
      const col = this._lerpHex(stemHex, leafHex, t);
      const darkRim = this._shadeHex(stemHex, 0.42);
      const w = Math.max(1.3, s.width || 2.2);
      const r = w >= 4.2 ? 1 : 0;

      if (w >= 2.2) {
        this._pixelLine(g, ctx, s.x1, s.y1 + PX * 0.6, s.x2, s.y2 + PX * 0.6, r, darkRim);
      }
      if (s.depth >= 2) {
        const mx = (s.x1 + s.x2) * 0.5;
        const my = (s.y1 + s.y2) * 0.5;
        const ang = Math.atan2(s.y2 - s.y1, s.x2 - s.x1);
        const span = 4.5;
        this._pixelLine(
          g, ctx,
          mx - Math.sin(ang) * span, my + Math.cos(ang) * span,
          mx + Math.sin(ang) * span, my - Math.cos(ang) * span,
          0, this._rgba(leafHex, 0.68)
        );
      }
      this._pixelLine(g, ctx, s.x1, s.y1, s.x2, s.y2, r, col);

      if (s.depth >= 3) {
        this._drawPolyp(g, ctx, (s.x1 + s.x2) * 0.5, (s.y1 + s.y2) * 0.5, termHex, darkRim, false);
      }
      if (s.isTerminal) {
        this._drawPolyp(g, ctx, s.x2, s.y2, termHex, darkRim, true);
      }
    }

    // ------------------------------------------------------------------
    // Staghorn Coral: pixelated amber branches + calcified tips
    // ------------------------------------------------------------------
    _drawCoralBranchSegment(g, ctx, s, stemHex, leafHex, termHex, maxBranch) {
      const t = Math.min(1, s.depth / Math.max(1, maxBranch - 1));
      const col = this._lerpHex(stemHex, leafHex, t);
      const darkRim = this._shadeHex(stemHex, 0.42);
      const hi = this._lerpHex(leafHex, '#ffffff', 0.45);
      const w = Math.max(2.2, s.width || 3.2);
      const r = w >= 5.0 ? 1 : 0;

      this._pixelLine(g, ctx, s.x1, s.y1, s.x2, s.y2, r + 1, darkRim);
      this._pixelLine(g, ctx, s.x1, s.y1, s.x2, s.y2, r, col);
      this._pixelLine(g, ctx, s.x1, s.y1 - PX * 0.7, s.x2, s.y2 - PX * 0.7, 0, hi);

      if (s.isTerminal) {
        this._drawPolyp(g, ctx, s.x2, s.y2, termHex, darkRim, true);
      }
    }

    // ------------------------------------------------------------------
    // Columnar Saguaro Cactus: pixel ribs, dark green rim & 1px spines
    // ------------------------------------------------------------------
    _drawCactusSegment(g, ctx, s, stemHex, leafHex) {
      const w = Math.max(9.5, s.width || 12);
      const r = Math.max(1, Math.min(3, Math.round((w / PX) * 0.45)));
      const dx = s.x2 - s.x1;
      const dy = s.y2 - s.y1;
      const ang = Math.atan2(dy, dx);
      const nx = -Math.sin(ang);
      const ny = Math.cos(ang);

      const darkRim = this._shadeHex(stemHex, 0.36);
      const shadowRib = this._shadeHex(stemHex, 0.70);

      // Minimal 1-virtual-pixel spines
      const mx = (s.x1 + s.x2) * 0.5;
      const my = (s.y1 + s.y2) * 0.5;
      const spineOut = (r + 1.4) * PX;
      this._plot(g, ctx, this._gx(mx - nx * spineOut), this._gy(my - ny * spineOut), '#451a03');
      this._plot(g, ctx, this._gx(mx + nx * spineOut), this._gy(my + ny * spineOut), '#451a03');

      this._pixelLine(g, ctx, s.x1, s.y1, s.x2, s.y2, r + 1, darkRim);
      this._pixelLine(g, ctx, s.x1, s.y1, s.x2, s.y2, r, stemHex);
      this._pixelLine(g, ctx, s.x1 - nx * PX, s.y1 - ny * PX, s.x2 - nx * PX, s.y2 - ny * PX, 0, leafHex);
      this._pixelLine(g, ctx, s.x1 + nx * PX, s.y1 + ny * PX, s.x2 + nx * PX, s.y2 + ny * PX, 0, shadowRib);
    }

    // ------------------------------------------------------------------
    // Crustose Rock Lichen: pixelated thallus lobes & nodules
    // ------------------------------------------------------------------
    _drawLichenSegment(g, ctx, s, stemHex, leafHex, termHex) {
      const darkRim = this._shadeHex(stemHex, 0.40);
      this._pixelLine(g, ctx, s.x1, s.y1, s.x2, s.y2, 1, darkRim);
      this._pixelLine(g, ctx, s.x1, s.y1, s.x2, s.y2, 0, stemHex);

      const mx = this._gx((s.x1 + s.x2) * 0.5);
      const my = this._gy((s.y1 + s.y2) * 0.5);
      this._hSpan(g, ctx, mx - 1, mx + 1, my, leafHex);
      if (s.isTerminal || s.depth >= 2) {
        const tx = this._gx(s.x2);
        const ty = this._gy(s.y2);
        this._plot(g, ctx, tx, ty, termHex);
      }
    }

    // ------------------------------------------------------------------
    // Shared pixel-art terminal ornaments (polyps & blossoms)
    // ------------------------------------------------------------------
    _drawPolyp(g, ctx, x, y, col, darkRim, large = false) {
      const gx = this._gx(x);
      const gy = this._gy(y);
      if (large) {
        this._pixelDisc(g, ctx, gx, gy, 1, darkRim);
        this._plot(g, ctx, gx, gy, col);
        this._plot(g, ctx, gx - 1, gy, col);
        this._plot(g, ctx, gx, gy - 1, '#ffffff');
      } else {
        this._plot(g, ctx, gx, gy, col);
        this._plot(g, ctx, gx, gy - 1, '#ffffff');
      }
    }

    _drawFlower(g, ctx, x, y, col) {
      const gx = this._gx(x);
      const gy = this._gy(y);
      const palette = {
        O: this._shadeHex(col, 0.42),
        P: col,
        C: '#facc15'
      };
      this._stampMatrix(g, ctx, gx, gy, FLOWER_STAMP, palette, false);
    }

    /** Clears the entire cached plant buffer (called on scene reset). */
    clearLayer() {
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
     * and overlays pixel-snapped dormancy buds and swaying leaf flecks.
     */
    drawAll(plants, envGrid) {
      if (!this._ready || !this.plantLayer) return;
      push();
      if (typeof noSmooth === 'function') noSmooth();
      if (typeof drawingContext !== 'undefined' && drawingContext) {
        drawingContext.imageSmoothingEnabled = false;
      }
      image(this.plantLayer, 0, 0);
      if (!plants || !plants.length) {
        pop();
        return;
      }

      // Dynamic apex dormancy/inhibition buds (crisp 2x2 virtual pixel squares)
      noStroke();
      for (const plant of plants) {
        if (!plant || !plant.alive || !plant.apices) continue;
        for (const apex of plant.apices) {
          if (apex.kind === 'root') continue;
          if (apex.state !== 'DORMANT' && apex.state !== 'INHIBITED') continue;
          const gx = this._gx(apex.x);
          const gy = this._gy(apex.y);
          fill(EDGE);
          rect((gx - 1) * PX, (gy - 1) * PX, PX * 3, PX * 3);
          fill(apex.state === 'INHIBITED' ? '#a78bfa' : '#facc15');
          rect(gx * PX, gy * PX, PX, PX);
        }
      }
      this._drawFoliageSway(plants, envGrid);
      pop();
    }

    _drawFoliageSway(plants, envGrid) {
      if (!envGrid) return;
      const now = typeof global.millis === 'function' ? global.millis() * 0.001 : 0;
      noStroke();
      for (const plant of plants) {
        if (!plant || !plant.alive || !Array.isArray(plant.segments)) continue;
        const preset = plant.preset || {};
        const coral = preset.terminal === 'polyp';
        if (!coral && preset.terminal !== 'leaf') continue;
        const maxDepth = plant.maxBranchDepth || preset.maxDepth || preset.branchDepth || 5;
        const firstSwayDepth = Math.max(2, maxDepth - 1);
        const SS = global.SegmentStyle;
        const kind = SS ? SS.classifyPlant(plant) : null;
        const isFern = kind
          ? kind === 'fern'
          : (plant.speciesId === 'forest_pioneer' || (maxDepth <= 5 && !preset.isCustom));
        const color = coral
          ? (preset.colorTerminal || '#86efac')
          : (preset.colorLeaf || '#22c55e');
        const termColor = preset.colorTerminal || color;

        for (const segment of plant.segments) {
          if (segment.isRoot || segment.leafDetached ||
              (segment.depth < firstSwayDepth && !segment.isTerminal)) continue;
          const cell = coral && envGrid.getCellAt(segment.x2, segment.y2);
          const vx = coral ? (cell?.flowX || 0) : (envGrid.windX || 0);
          const vy = coral ? (cell?.flowY || 0) : (envGrid.windY || 0);
          const magnitude = Math.hypot(vx, vy);
          if (magnitude < 0.01) continue;

          const phase = now * (2.1 + magnitude * 2.4) +
            segment.x2 * 0.031 + segment.y2 * 0.019 + segment.depth * 0.7;
          const sway = Math.sin(phase) * (1.2 + magnitude * 4.5);
          const baseX = (!coral && !isFern && segment.x1 !== undefined)
            ? (segment.x1 * 0.25 + segment.x2 * 0.75)
            : segment.x2;
          const baseY = (!coral && !isFern && segment.y1 !== undefined)
            ? (segment.y1 * 0.25 + segment.y2 * 0.75)
            : segment.y2;
          const gx = this._gx(baseX + (vx / magnitude) * sway);
          const gy = this._gy(baseY + (vy / magnitude) * sway);
          const segStage = !coral && segment.leafSenescenceStage > 0
            ? Math.max(0, Math.min(1, segment.leafSenescenceStage / 3))
            : 0;
          const baseTint = (!coral && !isFern) ? termColor : color;
          const targetSen = (!coral && !isFern) ? '#fbbf24' : '#b45309';
          const swayColor = segStage > 0 ? this._lerpHex(baseTint, targetSen, segStage) : baseTint;

          fill(swayColor);
          if (coral) {
            rect(gx * PX, gy * PX, PX, PX);
          } else if (isFern) {
            rect(gx * PX, gy * PX, PX * 2, PX);
          } else {
            rect(gx * PX, gy * PX, PX * 2, PX);
            rect(gx * PX, (gy - 1) * PX, PX, PX);
          }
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
      let h = String(hex || '#22c55e').replace('#', '');
      if (h.length === 3) h = h.split('').map((c) => c + c).join('');
      const n = parseInt(h, 16);
      const rgb = Number.isNaN(n) ? [34, 197, 94] : [(n >> 16) & 255, (n >> 8) & 255, n & 255];
      this._hexCache.set(hex, rgb);
      return rgb;
    }
  }

  global.TurtleRenderer = TurtleRenderer;
})(window);
