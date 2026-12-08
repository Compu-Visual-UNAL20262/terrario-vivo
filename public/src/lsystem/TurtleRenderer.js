// @owner Nicolas
// TurtleRenderer — rasterizes plant geometry onto a cached offscreen buffer.
// Classic script: exposes `window.TurtleRenderer`.
//
// INCREMENTAL BOTANICAL RENDERER v3.2 (Neo-Brutalist / Pixel-Art aesthetic):
//   - Maintains a 960x600 `p5.Graphics` (`plantLayer`).
//   - `buildGeometry(plant, newSegments)` draws ONLY newly accepted segments once
//     onto `plantLayer` — zero full-plant rebuilds per frame.
//   - Species- and trait-aware botanical morphology (automatically inherited by
//     custom AI species via `terminal`, `flowAlignment`, `maxDepth`, and colors):
//       * Canopy trees: woody bark trunk with highlight/shadow + 3-tone foliage clusters.
//       * Ferns: arched rachis with paired lateral pinnae (leaflets) along every stem.
//       * Sea fans: reticulated coral branches + luminous lateral & terminal polyps.
//       * Staghorn corals: tapered amber branches + bright calcified growth tips.
//       * Columnar cacti: thick rounded stems, vertical ribs, tiny spines & crown blossoms.
//       * Crustose lichens: rock-hugging teal/lime thallus lobes & nodules.
//       * Roots: fine, semi-transparent warm earth filaments blended into the soil.
//   - `drawAll(plants)` blits `plantLayer` and overlays dynamic dormancy buds on the
//     main canvas without ever mutating `plantLayer`.

(function (global) {
  'use strict';

  const EDGE = '#1a1a1a'; // Neo-Brutalist outline ink

  class TurtleRenderer {
    constructor() {
      /** @type {any} p5.Graphics offscreen buffer */
      this.plantLayer = null;
      this._ready = false;
      // Memoized color strings keyed by (hex|op|arg). Species palettes are a tiny
      // bounded set, so the same ~5 base colors are otherwise re-parsed thousands
      // of times per tick inside buildGeometry. Cleared on clearLayer().
      this._colorCache = new Map();
      // Cached RGB triplets for raw hex strings (feeds the three color helpers).
      this._hexCache = new Map();
    }

    /** Allocates the offscreen buffer. Must be called inside/after p5 setup(). */
    ensureLayer() {
      if (this._ready) return;
      this.plantLayer = createGraphics(CONFIG.CANVAS_WIDTH, CONFIG.CANVAS_HEIGHT);
      this.plantLayer.clear();
      this._ready = true;
    }

    /**
     * Incrementally draws newly accepted segments for a plant onto `plantLayer`.
     * @param {object} plant        PlantInstance
     * @param {object[]} newSegments Accepted proposals
     */
    buildGeometry(plant, newSegments) {
      if (!this._ready) this.ensureLayer();
      if (!newSegments || !newSegments.length) return;

      const g = this.plantLayer;
      const preset = plant?.preset || {};
      const speciesId = plant?.speciesId || preset.id || '';
      const stem = preset.colorStem || '#6b4226';
      const leaf = preset.colorLeaf || '#22c55e';
      const root = preset.colorRoot || '#92400e';
      const term = preset.colorTerminal || '#86efac';
      const terminalKind = preset.terminal || 'leaf';
      const maxBranch = plant?.maxBranchDepth || preset.maxDepth || preset.branchDepth || 5;
      const flowAlign = preset.flowAlignment || 'none';
      // Shared morphology classification (same source of truth as the SVG /
      // sprite exporters, so canvas and exports never diverge).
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

      g.push();
      for (const s of newSegments) {
        if (s.isRoot) {
          this._drawRoot(g, s, root);
          continue;
        }

        const senescence = Math.max(0, Math.min(1, (s.leafSenescenceStage || 0) / 3));
        const foliage = senescence > 0 ? this._lerpHex(leaf, '#b45309', senescence) : leaf;
        const terminalFoliage = senescence > 0 ? this._lerpHex(term, '#92400e', senescence) : term;

        if (isCactus) {
          this._drawCactusSegment(g, s, stem, leaf);
          if (s.isTerminal) this._drawFlower(g, s.x2, s.y2, term);
        } else if (isLichen) {
          this._drawLichenSegment(g, s, stem, leaf, term);
        } else if (isFern) {
          this._drawFernFrondSegment(g, s, stem, foliage, terminalFoliage, maxBranch, !s.leafDetached);
        } else if (terminalKind === 'polyp' && flowAlign === 'perpendicular') {
          this._drawCoralFanSegment(g, s, stem, leaf, term, maxBranch);
        } else if (terminalKind === 'polyp') {
          this._drawCoralBranchSegment(g, s, stem, leaf, term, maxBranch);
        } else {
          // Canopy tree or custom AI woody/floral/leafy species.
          this._drawWoodyBranch(g, s, stem, leaf, maxBranch);
          if (terminalKind === 'flower') {
            if (!s.leafDetached && s.depth >= Math.max(2, maxBranch - 2)) {
              this._drawFoliageCluster(g, s, foliage, terminalFoliage, 0.7);
            }
            if (s.isTerminal) this._drawFlower(g, s.x2, s.y2, term);
          } else {
            // Lush 3-tone foliage clusters on upper canopy branches (`depth >= 3`) and tips.
            if (!s.leafDetached && (s.depth >= 3 || s.isTerminal)) {
              const scale = s.isTerminal ? 1.05 : (0.72 + 0.08 * Math.min(4, s.depth - 2));
              this._drawFoliageCluster(g, s, foliage, terminalFoliage, scale);
            }
          }
        }
      }
      g.pop();
    }

    // ------------------------------------------------------------------
    // Roots: subtle, fine, semi-transparent earth/amber filaments
    // ------------------------------------------------------------------
    _drawRoot(g, s, rootHex) {
      const w = Math.max(0.75, Math.min(2.0, (s.width || 1.5) * 0.85));
      g.stroke(this._rgba(rootHex, 0.72));
      g.strokeWeight(w);
      g.strokeCap(ROUND);
      g.line(s.x1, s.y1, s.x2, s.y2);

      // Subtle warm inner core so roots remain gently readable without glowing like neon.
      if (w >= 1.1) {
        g.stroke('rgba(253, 230, 138, 0.34)');
        g.strokeWeight(Math.max(0.5, w * 0.38));
        g.line(s.x1, s.y1, s.x2, s.y2);
      }
    }

    // ------------------------------------------------------------------
    // Woody Canopy Tree & Custom Leafy Species
    // ------------------------------------------------------------------
    _drawWoodyBranch(g, s, stemHex, leafHex, maxBranch) {
      const w = Math.max(1.4, s.width || 2);
      // Keep woody bark tones through lower/mid crown (`depth 0..4`), blending to twig green at tips.
      const twigBlend = s.depth <= 3 ? 0 : Math.min(0.65, (s.depth - 3) / Math.max(1, maxBranch - 3));
      const barkCol = this._lerpHex(stemHex, leafHex, twigBlend * 0.55);
      const darkBark = this._shadeHex(stemHex, 0.68);
      const lightBark = this._shadeHex(stemHex, 1.24);

      // Crisp Neo-Brutalist outer ink border on structural trunk/limbs.
      if (w >= 2.2) {
        g.stroke(EDGE);
        g.strokeWeight(w + 2.2);
        g.strokeCap(ROUND);
        g.line(s.x1, s.y1, s.x2, s.y2);
      }

      // Main bark fill.
      g.stroke(barkCol);
      g.strokeWeight(w);
      g.strokeCap(ROUND);
      g.line(s.x1, s.y1, s.x2, s.y2);

      // Bark texture highlight & shadow ridge on thick trunk/primary boughs.
      if (w >= 5.0) {
        const ang = Math.atan2(s.y2 - s.y1, s.x2 - s.x1);
        const nx = -Math.sin(ang) * (w * 0.22);
        const ny = Math.cos(ang) * (w * 0.22);
        g.stroke(lightBark);
        g.strokeWeight(Math.max(1.2, w * 0.22));
        g.line(s.x1 - nx, s.y1 - ny, s.x2 - nx, s.y2 - ny);

        g.stroke(darkBark);
        g.strokeWeight(Math.max(1.0, w * 0.18));
        g.line(s.x1 + nx, s.y1 + ny, s.x2 + nx, s.y2 + ny);
      }
    }

    /** Multi-tone Neo-Brutalist foliage cluster (shadow base + mid leaf + sunlit crown). */
    _drawFoliageCluster(g, s, leafHex, termHex, scale = 1.0) {
      const cx = (s.x1 * 0.25 + s.x2 * 0.75);
      const cy = (s.y1 * 0.25 + s.y2 * 0.75);
      const r = Math.max(6, 10.5 * scale);
      const darkLeaf = this._shadeHex(leafHex, 0.66);

      g.push();
      // Subtle dark contour around bottom/outer lobes.
      g.stroke(EDGE);
      g.strokeWeight(1.4);
      g.fill(darkLeaf);
      g.circle(cx - r * 0.48, cy + r * 0.18, r * 1.15);
      g.circle(cx + r * 0.48, cy + r * 0.20, r * 1.10);

      // Mid-tone central foliage puffs.
      g.fill(leafHex);
      g.circle(cx, cy - r * 0.12, r * 1.32);
      g.noStroke();
      g.circle(cx - r * 0.36, cy + r * 0.04, r * 1.02);
      g.circle(cx + r * 0.36, cy + r * 0.06, r * 0.98);

      // Sunlit upper-canopy highlight puffs.
      g.fill(termHex);
      g.circle(cx - r * 0.16, cy - r * 0.32, r * 0.76);
      g.circle(cx + r * 0.24, cy - r * 0.22, r * 0.58);
      g.pop();
    }

    // ------------------------------------------------------------------
    // Pioneer Fern: flexible rachis + paired lateral pinnae along entire stem
    // ------------------------------------------------------------------
    _drawFernFrondSegment(g, s, stemHex, leafHex, termHex, maxBranch, showFoliage = true) {
      const w = Math.max(1.2, (s.width || 2.2) * 0.82);
      const dx = s.x2 - s.x1;
      const dy = s.y2 - s.y1;
      const ang = Math.atan2(dy, dx);
      const tDepth = Math.min(1, s.depth / Math.max(1, maxBranch));

      // Outlined rachis stem.
      g.stroke(EDGE);
      g.strokeWeight(w + 1.4);
      g.strokeCap(ROUND);
      g.line(s.x1, s.y1, s.x2, s.y2);

      g.stroke(this._lerpHex(stemHex, leafHex, tDepth * 0.5));
      g.strokeWeight(w);
      g.line(s.x1, s.y1, s.x2, s.y2);

      if (!showFoliage) return;

      // Paired opposite pinnae (leaflets) along the entire segment length.
      const pairs = 3;
      const pinnaFill = this._lerpHex(leafHex, termHex, tDepth * 0.65);
      for (let i = 1; i <= pairs; i++) {
        const u = i / (pairs + 0.4);
        const px = s.x1 + dx * u;
        const py = s.y1 + dy * u;
        const pLen = Math.max(4.5, (8.8 - tDepth * 2.6) * (1.12 - u * 0.28));
        const pWid = Math.max(2.4, pLen * 0.44);

        for (const side of [-1, 1]) {
          g.push();
          g.translate(px, py);
          g.rotate(ang + side * 0.92);
          g.stroke(EDGE);
          g.strokeWeight(1.0);
          g.fill(pinnaFill);
          g.ellipse(pLen * 0.52, 0, pLen, pWid);
          g.pop();
        }
      }

      // Terminal apical leaflet at frond tip.
      if (s.isTerminal) {
        g.push();
        g.translate(s.x2, s.y2);
        g.rotate(ang);
        g.stroke(EDGE);
        g.strokeWeight(1.1);
        g.fill(termHex);
        g.ellipse(3.5, 0, 8, 3.8);
        g.pop();
      }
    }

    // ------------------------------------------------------------------
    // Sea Fan Coral: reticulated coral branches + luminous polyps
    // ------------------------------------------------------------------
    _drawCoralFanSegment(g, s, stemHex, leafHex, termHex, maxBranch) {
      const t = Math.min(1, s.depth / Math.max(1, maxBranch - 1));
      const col = this._lerpHex(stemHex, leafHex, t);
      const w = Math.max(1.3, s.width || 2.2);

      // Subtle dark outline on main fan ribs.
      if (w >= 2.0) {
        g.stroke(EDGE);
        g.strokeWeight(w + 1.8);
        g.strokeCap(ROUND);
        g.line(s.x1, s.y1, s.x2, s.y2);
      }

      // Delicate reticulated fan cross-fibrils at mid/outer depths.
      if (s.depth >= 2) {
        const mx = (s.x1 + s.x2) * 0.5;
        const my = (s.y1 + s.y2) * 0.5;
        const ang = Math.atan2(s.y2 - s.y1, s.x2 - s.x1);
        const span = 4.5;
        g.stroke(this._rgba(leafHex, 0.65));
        g.strokeWeight(1.0);
        g.line(
          mx - Math.sin(ang) * span,
          my + Math.cos(ang) * span,
          mx + Math.sin(ang) * span,
          my - Math.cos(ang) * span
        );
      }

      g.stroke(col);
      g.strokeWeight(w);
      g.strokeCap(ROUND);
      g.line(s.x1, s.y1, s.x2, s.y2);

      // Luminous polyp clusters along outer fan branches and tips.
      if (s.depth >= 3) {
        const mx = (s.x1 + s.x2) * 0.5;
        const my = (s.y1 + s.y2) * 0.5;
        this._drawPolyp(g, mx, my, termHex, 4.2);
      }
      if (s.isTerminal) {
        this._drawPolyp(g, s.x2, s.y2, termHex, 5.8);
      }
    }

    // ------------------------------------------------------------------
    // Staghorn / Branching Coral: thick amber base + glowing pale tips
    // ------------------------------------------------------------------
    _drawCoralBranchSegment(g, s, stemHex, leafHex, termHex, maxBranch) {
      const t = Math.min(1, s.depth / Math.max(1, maxBranch - 1));
      const col = this._lerpHex(stemHex, leafHex, t);
      const w = Math.max(2.2, s.width || 3.2);

      g.stroke(EDGE);
      g.strokeWeight(w + 2.0);
      g.strokeCap(ROUND);
      g.line(s.x1, s.y1, s.x2, s.y2);

      g.stroke(col);
      g.strokeWeight(w);
      g.line(s.x1, s.y1, s.x2, s.y2);

      // Calcified highlight ridge along upper side of staghorn branch.
      g.stroke(this._lerpHex(leafHex, '#ffffff', 0.45));
      g.strokeWeight(Math.max(1.0, w * 0.28));
      g.line(s.x1, s.y1 - 0.8, s.x2, s.y2 - 0.8);

      // Pale glowing axial corallite tip on terminal branches.
      if (s.isTerminal) {
        g.push();
        g.stroke(EDGE);
        g.strokeWeight(1.3);
        g.fill(termHex);
        g.circle(s.x2, s.y2, Math.max(5.5, w + 1.5));
        g.noStroke();
        g.fill('#ffffff');
        g.circle(s.x2 - 0.8, s.y2 - 0.8, 2.2);
        g.pop();
      }
    }

    // ------------------------------------------------------------------
    // Columnar Saguaro Cactus: plump ribbed stem, minimal spines & blossoms
    // ------------------------------------------------------------------
    _drawCactusSegment(g, s, stemHex, leafHex) {
      const w = Math.max(9.5, s.width || 12);
      const dx = s.x2 - s.x1;
      const dy = s.y2 - s.y1;
      const ang = Math.atan2(dy, dx);
      const nx = -Math.sin(ang);
      const ny = Math.cos(ang);

      // Minimal pixel-art spines protruding from ribs before body stroke.
      const mx = (s.x1 + s.x2) * 0.5;
      const my = (s.y1 + s.y2) * 0.5;
      const spineOut = w * 0.5 + 2.6;
      g.stroke('#451a03');
      g.strokeWeight(1.2);
      g.line(mx - nx * spineOut, my - ny * spineOut, mx + nx * spineOut, my + ny * spineOut);

      // Crisp rounded Neo-Brutalist cactus silhouette.
      g.stroke(EDGE);
      g.strokeWeight(w + 2.6);
      g.strokeCap(ROUND);
      g.line(s.x1, s.y1, s.x2, s.y2);

      // Deep succulent green body.
      g.stroke(stemHex);
      g.strokeWeight(w);
      g.strokeCap(ROUND);
      g.line(s.x1, s.y1, s.x2, s.y2);

      // Vertical saguaro rib highlight & recessed rib shadow.
      g.stroke(leafHex);
      g.strokeWeight(Math.max(1.6, w * 0.22));
      g.line(s.x1 - nx * (w * 0.16), s.y1 - ny * (w * 0.16), s.x2 - nx * (w * 0.16), s.y2 - ny * (w * 0.16));

      g.stroke(this._shadeHex(stemHex, 0.72));
      g.strokeWeight(Math.max(1.2, w * 0.16));
      g.line(s.x1 + nx * (w * 0.20), s.y1 + ny * (w * 0.20), s.x2 + nx * (w * 0.20), s.y2 + ny * (w * 0.20));
    }

    // ------------------------------------------------------------------
    // Crustose / Foliose Rock Lichen: spreading teal/lime thallus nodules
    // ------------------------------------------------------------------
    _drawLichenSegment(g, s, stemHex, leafHex, termHex) {
      const w = Math.max(2.2, s.width || 3.2);
      g.stroke(EDGE);
      g.strokeWeight(w + 1.6);
      g.strokeCap(ROUND);
      g.line(s.x1, s.y1, s.x2, s.y2);

      g.stroke(stemHex);
      g.strokeWeight(w);
      g.line(s.x1, s.y1, s.x2, s.y2);

      // Clustered crustose thallus lobes & lime apothecia nodules.
      const mx = (s.x1 + s.x2) * 0.5;
      const my = (s.y1 + s.y2) * 0.5;
      g.push();
      g.stroke(EDGE);
      g.strokeWeight(1.1);
      g.fill(leafHex);
      g.ellipse(mx, my, 6.5, 4.5);
      if (s.isTerminal || s.depth >= 2) {
        g.fill(termHex);
        g.circle(s.x2, s.y2, 5.2);
      }
      g.pop();
    }

    // ------------------------------------------------------------------
    // Shared terminal ornaments (polyps & blossoms)
    // ------------------------------------------------------------------
    _drawPolyp(g, x, y, col, diameter = 5.5) {
      g.push();
      g.stroke(EDGE);
      g.strokeWeight(1.2);
      g.fill(col);
      g.circle(x, y, diameter);
      g.noStroke();
      g.fill('#ffffff');
      g.circle(x - diameter * 0.16, y - diameter * 0.16, Math.max(1.6, diameter * 0.34));
      g.pop();
    }

    _drawFlower(g, x, y, col) {
      g.push();
      g.stroke(EDGE);
      g.strokeWeight(1.3);
      g.fill(col);
      const r = 4.6;
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        g.circle(x + Math.cos(a) * r, y + Math.sin(a) * r, 5.2);
      }
      g.fill('#facc15');
      g.stroke(EDGE);
      g.strokeWeight(1.0);
      g.circle(x, y, 4.8);
      g.pop();
    }

    /** Clears the entire cached plant buffer (called on scene reset). */
    clearLayer() {
      if (!this._ready) {
        this.ensureLayer();
        return;
      }
      this.plantLayer.clear();
    }

    /**
     * Redraws the complete plant topology once after a discrete edit (pruning,
     * reset, or scene import). Normal frames continue to use incremental draw.
     * @param {object[]} plants Plants whose committed segments should be replayed.
     */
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
     * Blits the cached plant buffer onto the main canvas and overlays DYNAMIC
     * indicators (never burned into `plantLayer`) for aerial/marine apices in
     * `DORMANT` or auxin-inhibited `INHIBITED` state.
     * @param {object[]} [plants] List of living PlantInstance objects.
     */
    drawAll(plants, envGrid) {
      if (!this._ready || !this.plantLayer) return;
      image(this.plantLayer, 0, 0);
      if (!plants || !plants.length) return;

      push();
      for (const plant of plants) {
        if (!plant || !plant.alive || !plant.apices) continue;
        for (const apex of plant.apices) {
          if (apex.kind === 'root') continue;
          if (apex.state !== 'DORMANT' && apex.state !== 'INHIBITED') continue;
          stroke(EDGE);
          strokeWeight(1.5);
          fill(apex.state === 'INHIBITED' ? '#a78bfa' : '#facc15');
          circle(apex.x, apex.y, apex.state === 'INHIBITED' ? 7.0 : 5.0);
        }
      }
      this._drawFoliageSway(plants, envGrid);
      pop();
    }

    _drawFoliageSway(plants, envGrid) {
      if (!envGrid) return;
      const now = typeof global.millis === 'function' ? global.millis() * 0.001 : 0;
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
        const strokeColor = coral ? (preset.colorStem || '#6b4226') : EDGE;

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
          const sway = Math.sin(phase) * (1.2 + magnitude * 5.2);
          const baseX = (!coral && !isFern && segment.x1 !== undefined)
            ? (segment.x1 * 0.25 + segment.x2 * 0.75)
            : segment.x2;
          const baseY = (!coral && !isFern && segment.y1 !== undefined)
            ? (segment.y1 * 0.25 + segment.y2 * 0.75)
            : segment.y2;
          const x = baseX + (vx / magnitude) * sway;
          const y = baseY + (vy / magnitude) * sway;
          const segStage = !coral && segment.leafSenescenceStage > 0
            ? Math.max(0, Math.min(1, segment.leafSenescenceStage / 3))
            : 0;
          const baseTint = (!coral && !isFern) ? termColor : color;
          const targetSen = (!coral && !isFern) ? '#92400e' : '#b45309';
          const swayColor = segStage > 0 ? this._lerpHex(baseTint, targetSen, segStage) : baseTint;
          push();
          translate(x, y);
          rotate(Math.sin(phase + 0.6) * (0.12 + magnitude * 0.28));
          if (coral) {
            stroke(strokeColor);
            strokeWeight(1);
            fill(swayColor);
            circle(0, 0, 4.5 + magnitude * 2);
          } else if (isFern) {
            stroke(strokeColor);
            strokeWeight(1);
            fill(swayColor);
            ellipse(0, 0, 7 + magnitude * 3, 3.8 + magnitude);
          } else {
            // Canopy trees use soft sunlit puffs aligned with _drawFoliageCluster().
            noStroke();
            fill(swayColor);
            ellipse(0, 0, 7.2 + magnitude * 2.2, 6.4 + magnitude * 1.8);
          }
          pop();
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
