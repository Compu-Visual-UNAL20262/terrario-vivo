# Architecture & Technical Reference — Terrario Vivo

This document defines the system architecture, runtime module boundaries, 6-step simulation pipeline, biological and environmental physics models, pixel-art rendering & SVG/sprite-sheet export pipelines, headless SDK/CLI, and Vercel Serverless / Neon PostgreSQL backend contracts for **`terrario-vivo`**.

Related documentation: [`README.md`](../README.md) · [`docs/ECOSYSTEMS_AND_SPECIES.md`](./ECOSYSTEMS_AND_SPECIES.md)

---

## 1. Repository Structure

All browser source modules live under [`public/`](../public) as zero-build ES6+ classic scripts (IIFEs exposing globals on `window`), while [`core/`](../core), [`cli/`](../cli), [`api/`](../api), and [`scripts/`](../scripts) run as Node.js (`>= 18`) ESM/CJS tooling and serverless handlers. Source files under `public/` retain static `@owner` header comments checked by [`test/verify_redesign.cjs`](../test/verify_redesign.cjs).

```text
terrario-vivo/
├── .env.example                          # Environment variable template (Neon, Gemini, OpenAI, Local Dev)
├── .gitignore                            # Ignore rules (node_modules, .env*, .vercel, logs)
├── .github/workflows/deploy-vercel.yml   # GitHub Actions CI (4 core suites) + Vercel production deploy
├── package.json                          # Node >=18 ESM manifest, bin.terrario CLI, dev/test/deploy scripts
├── vercel.json                           # Static outputDirectory: "public", api/**/*.js maxDuration: 15
├── README.md                             # Project overview, quickstart, CLI usage, and verification summary
├── docs/
│   ├── ARCHITECTURE.md                   # System architecture, math/physics models, SDK/CLI, API & traceability
│   └── ECOSYSTEMS_AND_SPECIES.md         # Biomes, L-System species catalog, Pixel HUD, experiments & AI lab
├── core/                                 # Headless simulation SDK & deterministic 2D exporters (no DOM/p5)
│   ├── index.mjs                         # createWorld(biomeId) isolated Node VM sandbox over core scripts
│   └── export/
│       ├── SvgExporter.cjs               # CommonJS wrapper over public/src/lsystem/SvgExport.js
│       ├── SpriteSheetExporter.cjs       # Multi-tick captureFrames() + TexturePacker/Phaser JSON (Hash) atlas
│       └── RasterSheet.cjs               # Optional @resvg/resvg-js SVG-to-PNG rasterizer adapter
├── cli/
│   └── terrario.mjs                      # `terrario` CLI (species, grow, sheet, version)
├── scripts/
│   └── dev-server.mjs                    # Zero-dependency local HTTP server (public/ + /api/* + .env.local)
├── api/                                  # Vercel Serverless Functions (also executed locally by dev-server.mjs)
│   ├── health.js                         # GET /api/health — readiness & feature flags (gallery, aiSpecies)
│   ├── generate-species.js               # POST /api/generate-species — Gemini chain / OpenAI + Zod sanitizer
│   ├── scenes.js                         # GET/POST /api/scenes — short ?s= scene links (SHA-256 deduplicated)
│   ├── terrariums/
│   │   ├── index.js                      # GET paginated list (biome/limit/offset) & POST publish
│   │   └── [id].js                       # GET /api/terrariums/:id — full scene snapshot payload
│   └── _lib/
│       ├── db.js                         # Neon SQL client, idempotent DDL migrations & test mock hooks
│       ├── rateLimit.js                  # Fixed-window in-memory per-IP rate limiter
│       └── validators.js                 # Zod schemas, LIMITS, sanitizeSpeciesPreset(), safeValidate()
├── public/                               # Zero-build browser client
│   ├── index.html                        # #canvas-root, #hud-root, strict 18-script <script defer> sequence
│   ├── style.css                         # Neo-Brutalist theme + Pixel-Art Game HUD (Jersey 10/15, VT323)
│   ├── sketch.js                         # Composition root, p5 loop, skyExtra framing, Pixel HUD overlays
│   ├── assets/
│   │   ├── fonts/                        # Jersey 10, Jersey 15, VT323 (+ legacy Silkscreen/Pixelify) & OFLs
│   │   ├── icons/                        # 18 pixel-art PNG icons (ctl_*, sp_*, tool_*)
│   │   └── ui/                           # 13 9-slice wood/paper/slot/button textures + LICENSE.txt
│   ├── lib/
│   │   └── p5.min.js                     # Vendored p5.js v1.11.3
│   └── src/
│       ├── config.js                     # Deeply frozen CONFIG (1440x600 / 144x60 grid, physics & caps)
│       ├── core/
│       │   ├── ApiClient.js              # AbortController HTTP client with graceful static degradation
│       │   └── SimulationEngine.js       # 6-step tick loop, senescence, pruning/uproot, replay & experiments
│       ├── environment/
│       │   ├── EnvironmentGrid.js        # 144x60 grid, diffusion, ray-march + understory light, scanner
│       │   └── BrushTool.js              # SEED, OBSTACLE (+ rock eraser), FERTILIZER, VECTOR, PRUNE
│       ├── lsystem/
│       │   ├── Ecosystems.js             # Pure JSON biome & native species catalog + customRegistry
│       │   ├── LSystemEngine.js          # Open L-System tape interpreter, auxins, crown shyness, senescence
│       │   ├── SegmentStyle.js           # Pure botanical bucket classifier & structural stroke styler
│       │   ├── SvgExport.js              # Dual browser/Node layered SVG serializer (roots/stems/foliage/terminals)
│       │   ├── GrammarValidator.js       # Client/Node validator & clamping mirroring api/_lib/validators.js
│       │   └── TurtleRenderer.js         # PX = 2 virtual-grid pixel-art renderer (p5.Graphics + band sway)
│       └── ui/
│           ├── AppState.js               # Pub/sub store with clamped setters, climate & scanner state
│           ├── FaunaSystem.js            # Decorative PX = 2 day/night ambient fauna (outside MAX_PARTICLES)
│           ├── GrammarEditor.js          # Live interactive L-System modal with inline 40-tick SVG preview
│           ├── UIManager.js              # 3-tab HUD, Env Lab, Scanner legend/probe, Inspector, Challenges, codecs
│           └── ParticleSystem.js         # FIFO capped particle engine (pollen, bubbles, rain, leaves, confetti)
└── test/                                 # Headless Node verification suites & performance profiler
    ├── harness.cjs                       # Isolated VM sandbox + offscreen graphics/DOM stubs
    ├── profile.cjs                       # Un-asserted per-phase CPU profiler for the 50-tree benchmark
    └── run*.cjs / verify_*.cjs / benchmark_angel.cjs   # 20 automated test & benchmark scripts
```

---

## 2. Frontend Script Load Order & Dependency Injection

The browser application requires no bundler or `<script type="module">`. Every module in `public/src/` registers an immutable contract or class on `window`, and [`public/sketch.js`](../public/sketch.js) wires them together inside `setup()`.

### Strict 18-Script `<script defer>` Sequence (`public/index.html`)

| Order | Script Path | Exposed Global | Architectural Role |
| :---: | :--- | :--- | :--- |
| 1 | `./lib/p5.min.js` | p5 globals (`setup`, `draw`, `createGraphics`) | Canvas rendering and input lifecycle. |
| 2 | `./src/config.js` | `window.CONFIG` | Deep-frozen simulation dimensions, physics constants, enums, and caps. |
| 3 | `./src/ui/AppState.js` | `window.AppState` | Reactive pub/sub state store initialized from `CONFIG.BIOMES` and `CONFIG.TOOLS`. |
| 4 | `./src/lsystem/Ecosystems.js` | `window.Ecosystems` | Declarative biome/species JSON catalog + `customRegistry` for custom/AI species. |
| 5 | `./src/environment/EnvironmentGrid.js` | `window.EnvironmentGrid` | `144×60` cellular substrate, nutrient diffusion, light ray-marching, terrain & scanner. |
| 6 | `./src/lsystem/LSystemEngine.js` | `window.LSystemEngine`, `window.PlantInstance` | Tokenized Open L-System engine, tropisms, auxin dominance, senescence, `pruneBranch`. |
| 7 | `./src/lsystem/SegmentStyle.js` | `window.SegmentStyle` | Pure botanical classifier (`classifyPlant`) & stroke stiler (`resolveSegmentStyle`). |
| 8 | `./src/lsystem/SvgExport.js` | `window.SvgExport` | Dual browser/Node layered SVG document serializer. |
| 9 | `./src/lsystem/GrammarValidator.js` | `window.GrammarValidator` | Alphabet/bracket syntax checker & numeric clamping matching backend Zod bounds. |
| 10 | `./src/lsystem/TurtleRenderer.js` | `window.TurtleRenderer` | `PX = 2` virtual-grid botanical rasterizer with sprite cache and wind-band sway. |
| 11 | `./src/ui/ParticleSystem.js` | `window.ParticleSystem` | Strictly bounded (`<= 300`) biome, climate, prune, leaf-fall, and confetti particles. |
| 12 | `./src/ui/FaunaSystem.js` | `window.FaunaSystem` | Decorative `PX = 2` day/night biome fauna (`flutter`, `glow`, `crawl`, `swim`, `bat`). |
| 13 | `./src/core/ApiClient.js` | `window.ApiClient` | HTTP client with `/api/health` probe and static offline fallback. |
| 14 | `./src/core/SimulationEngine.js` | `window.SimulationEngine` | Fixed-step tick coordinator, validator, senescence lifecycle, replay, and experiments. |
| 15 | `./src/environment/BrushTool.js` | `window.BrushTool` | Pointer interpreter for `SEED`, `OBSTACLE` (+ rock erase), `FERTILIZER`, `VECTOR`, `PRUNE`. |
| 16 | `./src/ui/GrammarEditor.js` | `window.GrammarEditor` | Modal editor with live 40-tick inline SVG preview and JSON/SVG export actions. |
| 17 | `./src/ui/UIManager.js` | `window.UIManager` | 3-tab HUD builder, Ecological Scanner legend/probe, Inspector, Challenges, codecs. |
| 18 | `./sketch.js` | p5 lifecycle hooks | Composition root instantiating the graph and driving the responsive loop. |

### Composition & Frame Render Graph

```mermaid
flowchart TD
    CFG["CONFIG (deepFreeze)"] --> AS["AppState"] & EG["EnvironmentGrid"] & LS["LSystemEngine"] & TR["TurtleRenderer"] & PS["ParticleSystem"] & SE["SimulationEngine"] & BT["BrushTool"] & UI["UIManager"]
    ECO["Ecosystems + Custom Registry"] --> AS & EG & SE & UI & GE["GrammarEditor"]
    SS["SegmentStyle + SvgExport"] --> TR & UI & GE
    GV["GrammarValidator"] --> GE

    EG & AS & LS & TR & PS --> SE
    EG & AS & SE & PS --> BT
    AS & SE & AC["ApiClient"] & GE --> UI

    subgraph FrameLoop["sketch.js draw() — Vertical Offset translate(0, skyExtra)"]
        F1["1. simEngine.update(dt) & particleSystem.update(dt)"]
        F2["2. envGrid.drawTerrain() (+ night veil & weather overlay)"]
        F3["3. envGrid.drawHeatmap({ mode, minLight }) (if showHeatmap)"]
        F4["4. simEngine.draw() → turtleRenderer.drawAll(plants, envGrid)"]
        F5["5. particleSystem.draw()"]
        F6["6. brushTool.drawCursor() / scanner reticle"]
        F7["7. uiManager.sync() & updateProbe() / updateScannerProbe()"]
        F1 --> F2 --> F3 --> F4 --> F5 --> F6 --> F7
    end
```

### Global Safety Caps (`CONFIG`) & State (`AppState`)

- **World & Grid (`public/src/config.js`):** Logical world `CANVAS_WIDTH = 1440`, `CANVAS_HEIGHT = 600`, `CELL_SIZE = 10`, giving `GRID_COLS = 144`, `GRID_ROWS = 60` (`8,640` cells). On tall viewports, `sketch.js` appends an upward visual sky extension (`skyExtra`, up to `600 px`) and translates world space by `(0, skyExtra)`.
- **Timing & Safety Bounds:** `TICK_INTERVAL_SECONDS = 0.25`, `MAX_CATCH_UP_TICKS_PER_FRAME = 2`, `GRAVITY_X = 0`, `GRAVITY_Y = 1`, `MAX_PLANTS = 50`, `MAX_MODULES_PER_PLANT = 1500`, `MAX_BRANCH_DEPTH = 8`, `MAX_ROOT_DEPTH = 4`, `MAX_SEGMENTS_PER_TICK = 100`, `MAX_PLANT_AGE = 180`, `MAX_PARTICLES = 300`, `CANOPY_RADIUS_CELLS = 2`, `PRUNE_RADIUS_PX = 18`.
- **Lighting Sub-configs:** `DIURNAL = { DAY_SECONDS: 60, ANGLE_QUANTUM_DEG: 2, NIGHT_LIGHT_FLOOR: 0.35 }`; `UNDERSTORY_LIGHT = { DIFFUSE: 0.30, EXTINCTION: 0.12, BAND_CELLS: 14, ROCK_COVER: 10 }`.
- **Reactive Store (`AppState`):** Manages `activeBiomeId` (`'FOREST'`), `activeSpeciesId` (`'forest_pioneer'`), `activeTool` (`'SEED'`), `isPaused` (`false`), `showHeatmap` (`false`), `heatmapLayer` (`'all' | 'light' | 'nutrients'`), `selectedPlantId` (`null`), `inspectorEnabled` (`false`), `activeClimate` (`'normal' | 'rain' | 'drought' | 'marine'`), `growthSpeed` (`[0.25, 2.0]`, default `1.0`), `tropismStrength` (`[0.0, 1.0]`, default `0.5`), `nutrientAvailability` (`[0.0, 1.0]`, default `0.7`), `diurnalEnabled` (`false`), `solarTime` (`[0, 1)`, default `0.25`), and `diurnalSpeed` (`[0.25, 4.0]`, default `1.0`).

---

## 3. Simulation Tick & Lifecycle Pipeline (`SimulationEngine.js`)

`SimulationEngine.update(dt)` clamps frame `dt <= 0.1 s` in `sketch.js`, accumulates `dt * appState.growthSpeed`, and runs up to `CONFIG.MAX_CATCH_UP_TICKS_PER_FRAME` (`2`) fixed ticks of `0.25 s`. Single-stepping triggers `stepOnce() -> runTick(0.25)`.

```mermaid
sequenceDiagram
    autonumber
    participant SE as SimulationEngine
    participant EG as EnvironmentGrid
    participant PL as PlantInstance (alive)
    participant TR as TurtleRenderer (p5.Graphics)
    participant PS as ParticleSystem

    Note over SE: Step 0 — Diurnal Sun & Weather Profile Sync
    SE->>EG: _advanceDiurnal(tickDt) + setWeatherProfile(activeClimate)

    Note over SE: Step 1 — Cellular Physics & Nutrient Diffusion
    SE->>EG: update(tickDt, appState)

    Note over SE: Step 2 — Frozen Read-Only Snapshot
    SE->>EG: createSnapshot()
    EG-->>SE: { cols, rows, cell, lightAngleDeg, incidentLight, windX, windY, readCell, readAtPixel, readLightAtPixel, readCanopyDensity }

    loop For each living plant
        Note over SE,PL: Root Pumping (growing plants or every 8th tick when energy < 0.95) & Senescence
        SE->>SE: _pumpRootNutrients(plant)
        SE->>PL: advanceSenescence(snapshot)
        opt fallen leaves / biomass decomposition
            SE->>EG: _returnLitterNutrients() / _recyclePlantBiomass()
        end

        opt plant.growing
            Note over SE,PL: Step 3 — Proposal Generation (Snapshot Only)
            SE->>PL: step(snapshot, { tropismStrength, nutrientAvailability })
            PL-->>SE: proposals[] (<= MAX_SEGMENTS_PER_TICK)

            Note over SE,EG: Step 4 — Physical Boundary Validation & Uptake
            loop For each proposal p
                SE->>SE: _validateSegment(plant, p)
                alt p.isRoot
                    SE->>EG: consumeNutrients(cx, cy, rootCost, biomeId) -> plant.addEnergy(taken * 1.2)
                else !p.isRoot
                    SE->>SE: Bresenham segmentHitsObstacle (skipped when !_obstacleCount)
                    SE->>EG: consumeNutrients for coral shoots or basal root fallback if low energy
                end
            end

            Note over SE,TR: Step 5 — Commit, Incremental Geometry & Canopy Opacity
            SE->>PL: commitProposals({ accepted, rejected })
            SE->>TR: buildGeometry(plant, accepted)
            SE->>EG: addOpacity() for shoot segments (+ depth >= 3 crown width)
        end
    end

    Note over SE: Dense-scene (>1500 segs) throttles senescence opacity/layer rebuilds to 64-tick cadence
    SE->>EG: recomputeLight() once if opacityChanged
    SE->>PS: emitSenescentLeaf() & emitAmbient()
    SE->>SE: Step 6 — tickCount++, _recomputeAggregateMetrics(), lastTickStats
```

### Key Architectural Invariants

1. **Snapshot Isolation:** `PlantInstance.step()` only ever sees the read-only `snapshot` facade from `EnvironmentGrid.createSnapshot()`. All grid mutations (`consumeNutrients`, `addOpacity`, `recomputeLight`) reside exclusively in `SimulationEngine`.
2. **At Most One Light Sweep per Tick:** Canopy light propagation runs once at Step 5b regardless of how many segments or plants grew in Steps 3–5.
3. **Incremental Buffer & Selective Rebuilds:** Normal growth appends only delta strokes to `TurtleRenderer.plantLayer`; full layer rebuilds (`turtleRenderer.rebuildAll(plants)`) happen on destructive cuts (`pruneAt`), whole-plant removal (`uprootPlant`), buried-root prunes, scene replay completion, or throttled foliar senescence changes.

---

## 4. Mathematical, Physiological & Physical Models

### 4.1 Open L-System Token Interpreter & Plant Physiology (`LSystemEngine.js`)

Each `PlantInstance` compiles a formal symbol tape over `{F, X, +, -, [, ], &}` driven by a deterministic per-plant 32-bit LCG PRNG ($s_{n+1} = (1664525 \cdot s_n + 1013904223) \bmod 2^{32}$) seeded monotonically from `LSystemEngine._plantSeq` (reset per engine via `resetSequence()`):

- **Instruction Semantics:** `F` advances by species/depth internode length (`_segmentLengthFor`); `X` expands lazily using `rules.X` up to `maxBranchDepth`; `+` / `-` rotate by $\pm \theta \cdot \pi / 180$; `[` `]` fork authentic bracketed daughter apices; `&` increments downward droop for weeping/arched habits (`forest_pioneer`).
- **Dual Energy Reserve:** Initial energy $E_0 = 0.65$, clamped cleanly to $E \in [0, 1.6]$ via `addEnergy(amount)`. Uptake combines active root tip absorption ($1.2\times$), consolidated root-network pumping (`plant.rootNodes`, cap `28`, up to $0.14 \times 1.45$ per tick), and aerial photosynthetic gain ($+0.008 \cdot (\text{light} - 0.5)$ when sunlit `light > 0.6`).
- **Auxin Apical Dominance & Crown Shyness:** Dominant leader shoots suppress nearby sibling laterals into `INHIBITED` state (`#a78bfa` pixel indicator); pruning or stalling leaders releases inhibited buds into active shoots. Upper aerial shoots query `snapshot.readCanopyDensity(px, py)` ($5 \times 5$ neighborhood) to bias outward steering away from crowded neighbor crowns (*Crown Shyness*).
- **Reversible Shade Dormancy (`DORMANT`):** Shaded shoots (`light < minLight`, rendered with `#facc15` pixel buds) pause growth reversibly without dying until angled sunlight (`VECTOR`), pruning of overhead trees, or fertilization restores growth (`_maybeReawaken`).
- **Foliar Senescence & Natural Decomposition (`advanceSenescence`):** For `terminal === 'leaf'` species, senescence runs every `SENESCENCE_INTERVAL = 8` ticks. Leaves progress across 4 visual stages (`0..3`) based on age (`64..200` ticks) and shade/energy stress, eventually detaching (`leafDetached = true`) and returning `0.008 * max(1, width)` nutrient litter to the substrate below. Leaves regrow after `REGROW_COOLDOWN_TICKS = 64` ticks (`32` ticks when `energy >= 0.9`) once light meets `minLight * 1.15` (or via sunlit-crown diffuse allowance at `depth >= 5`). Chronically bare, non-growing plants decompose completely (`_bareTicks >= 160` if `energy <= 0.12`, or `_bareTicks >= 800`), recycling remaining biomass back to the substrate.
- **Structural Pruning (`pruneBranch` & `SimulationEngine.pruneAt`):** Matches cut segments within `CONFIG.PRUNE_RADIUS_PX` (`18 px`, protecting the root-collar anchor), removes descendant subtrees using persistent segment IDs (`parentSegId`, with coordinate-link fallback for legacy/synthetic scenes), spawns delayed lateral regrowth buds (`depth` capped at `4x` past `MAX_PLANT_AGE`), clears dead tips, and allows explicit whole-plant uprooting via `uprootPlant` (or `pruneAt` on bare/leafless stumps).

### 4.2 Tropisms & Cellular Grid Physics (`EnvironmentGrid.js`)

- **Phototropism & Marine Current Alignment:** Terrestrial shoots blend their tape heading toward sun bearing $\alpha_{\text{sun}}$ and brighter lateral light probes (`±0.65 rad`), using light gain overhead (`0.12 + 0.10·tropism`) to preserve natural wide crowns while bending strongly under angled light or shadow edges. `coral_fan` aligns perpendicular (`±90°`) to marine flow $\mathbf{f} = (f_x, f_y)$ while `coral_branch` grows obliquely downstream. Roots steer toward buried nutrient pockets across three forward probes (`{π/2 - 0.85, π/2, π/2 + 0.85}`).
- **Double-Buffered Nutrient Diffusion & Weather Profiles:** The `144×60` grid (`surfRow = 48`) diffuses nutrients across same-medium 4-neighbors into a scratch `Float32Array` buffer, then regenerates non-obstacle cells toward `target = appState.nutrientAvailability` scaled by `weatherProfile` (`normal`, `rain`, `drought`, `marine`):
  - `SOIL`: $0.03 \cdot dt \cdot \text{target} \cdot f_{\text{soil}}$ ($f_{\text{soil}} \in \{1.0, 1.6\text{ (rain)}, 0.45\text{ (drought)}, 1.1\text{ (marine)}\}$)
  - `SAND`: $0.006 \cdot dt \cdot \text{target} \cdot f_{\text{sand}}$ ($f_{\text{sand}} \in \{1.0, 1.5\text{ (rain)}, 0.35\text{ (drought)}\}$)
  - `WATER`: $0.05 \cdot dt \cdot \text{target} \cdot (0.3 + 0.7 \min(1, \|\mathbf{f}\|)) \cdot f_{\text{water}}$ ($f_{\text{water}} \in \{1.0, 1.35\text{ (marine)}, 1.1\text{ (rain)}\}$)
- **Directional Ray-Marching + Understory Diffuse Skylight (`recomputeLight`):**
  1. Direct solar ray sweep propagates downward from row `0` (`incident` dimmed dynamically during the `2°`-quantized diurnal cycle with night floor `0.35`), attenuated by bilinear upstream obstacle/canopy opacity and $0.6\times$ substrate attenuation.
  2. In the understory band `[surfRow - BAND_CELLS, surfRow]` (`BAND_CELLS = 14`), exposed air/water cells and the top substrate row receive diffuse skylight:
     $$L(x, y) = \operatorname{clamp}_{[0, 1]}\!\Big(d(x, y) + (\text{DIFFUSE} \cdot \text{incident}) \cdot \exp(-\text{EXTINCTION} \cdot \text{cover}_x)\Big)$$
     with `DIFFUSE = 0.30`, `EXTINCTION = 0.12`, and `ROCK_COVER = 10` (allowing shade-tolerant understory ferns with `minLight = 0.10` to coexist under broken tree canopies in a two-story forest).
- **Deterministic Terrain & Offscreen Cache:** Zero `Math.random()` calls—visual surface strata, pebbles, grass tufts, silhouettes, and weather clouds/rain/heat shimmer derive from a deterministic 32-bit hash (`_cellHash`) and cache onto an offscreen canvas (`_terrainCache`, dirtied every 8 ticks or on light/obstacle/weather changes).
- **Ecological Scanner (`drawHeatmap`):** Supports three isolated layers (`all`, `light`, `nutrients`), grid overlay, indigo/blue critical/partial light alerts against the active species' `minLight`, 3-band nutrient heat colors (`#ef4444 < 28%`, `#f59e0b 28–64%`, `#10b981 >= 65%`), and directional solar/wind/current vectors.

### 4.3 Pixel-Art Renderer (`TurtleRenderer.js`), Styles (`SegmentStyle.js`) & Codecs

- **Virtual Pixel Grid (`PX = 2`):** Quantizes `1440×600` coordinates to an unblurred `720×300` virtual canvas (`imageSmoothingEnabled = false`) using span-merged Bresenham primitives (`_pixelLine1`), capsule segments, pre-compiled foliage/flower/fruit stamps (`_spriteCache`), `4–5` pairs of asymmetric pinnae on ferns (`_drawFernFrondSegment`), 3-ribbed spiny saguaro stems, reticulated gorgonian coral fans, staghorn limbs, and translucent roots (`0.78` canvas alpha).
- **Wind Sway & Bud Indicators:** On `drawAll`, above-ground plant pixels (`y < surfaceY`) sway across horizontal `12 px` strips scaled quadratically by height (`hf * hf`) and quantized to `PX` steps, while `DORMANT` (`#facc15`) and `INHIBITED` (`#a78bfa`) buds render as pixel-snapped `3×3` framed blocks without modifying the cached offscreen layer.
- **Shared Structural Styling (`SegmentStyle.js`):** Pure bucket classifier (`lichen | cactus | fern | coral_fan | coral_branch | woody`) returning `{ color, width, opacity, layer, kind }` across `'roots' | 'stems' | 'foliage' | 'terminals'` (roots `opacity: 0.72` in vector exports) so SVG and sprite-sheet exports share one structural source of truth with the runtime renderer.
- **Compact URL Codecs (`UIManager.js`):** When encoding offline `#scene=` URLs, `encodeScene()` picks the shortest URL-safe format among binary v2 (`b2.`), LZ77-compressed binary v2 (`z2.`), LZ77-compressed JSON (`z1.`), and raw Base64URL (`eyJ...`), storing baseline-diffed flows, manually fertilized cells, rectangular grid runs, active climate preset bits, and chronological `events` for deterministic replay (`decodeScene()` decodes all formats).

---

## 5. Headless SDK, 2D Vector/Sprite Exporters & CLI

Terrario Vivo separates simulation and geometry export from the browser UI so external scripts, game asset pipelines, and CI harnesses can execute deterministic runs natively in Node.js (`>= 18`).

### 5.1 Headless Core SDK (`core/index.mjs`)

`createWorld(biomeId = 'FOREST')` boots an isolated `node:vm` context loading the 10 pure simulation scripts (`config.js`, `AppState.js`, `Ecosystems.js`, `EnvironmentGrid.js`, `LSystemEngine.js`, `SegmentStyle.js`, `SvgExport.js`, `TurtleRenderer.js`, `ParticleSystem.js`, `SimulationEngine.js`) with null graphics stubs and no `document` or `p5.js` dependency:

- **Returned World Facade:** `{ sim, envGrid, appState, lsystemEngine, ecosystems, config, segmentStyle, spawn(x, y, speciesId), grow(ticks), exportScene(), importScene(payload), registerCustomSpecies(biomeId, preset), listSpecies(biomeId), exportSvg(opts) }`.

### 5.2 Export Pipelines (`core/export/*` & `public/src/lsystem/SvgExport.js`)

| Module | Exports | Purpose & Guarantees |
| :--- | :--- | :--- |
| [`SvgExporter.cjs`](../core/export/SvgExporter.cjs) | `exportSvg`, `countStrokes`, `LAYER_ORDER` | Adapts [`SvgExport.js`](../public/src/lsystem/SvgExport.js) for Node via `vm` using `SegmentStyle`; emits `<g id="roots\|stems\|foliage\|terminals">` vector layers identical to browser SVG export. |
| [`SpriteSheetExporter.cjs`](../core/export/SpriteSheetExporter.cjs) | `captureFrames`, `composeSheetSvg` | Grows a single `makeWorld()` incrementally across sorted tick milestones (`--frames`), lays frames on a packed grid, emits TexturePacker/Phaser `"JSON (Hash)"` `atlas` metadata, and nests positioned `<svg>` cells into one sheet SVG. |
| [`RasterSheet.cjs`](../core/export/RasterSheet.cjs) | `isAvailable`, `rasterize` | Optional adapter lazy-loading `@resvg/resvg-js` to rasterize `composeSheetSvg()` at arbitrary scale (`--scale`) aligned 1:1 with scaled `atlas.json` boxes (throws `RASTERIZER_MISSING` if uninstalled). |

### 5.3 Live Grammar Editor & Validator (`GrammarValidator.js`, `GrammarEditor.js`)

- [`GrammarValidator.js`](../public/src/lsystem/GrammarValidator.js) mirrors [`api/_lib/validators.js`](../api/_lib/validators.js) in pure zero-dependency JS (`validateGrammar`, `sanitize`, `bracketsBalanced`, `LIMITS`) for instant browser/Node checking of alphabet `{F, X, +, -, [, ], &}`, balanced brackets, rule caps (`AXIOM_MAX = 16`, `RULE_MAX = 28`), and numeric bounds (`segmentLength: 5..34`, `maxDepth: 2..8`, `branchProb: 0.15..0.85`).
- [`GrammarEditor.js`](../public/src/ui/GrammarEditor.js) renders the modal editor cleanly decoupled from `UIManager.js`, running a scratch `40`-tick `EnvironmentGrid + LSystemEngine + SvgExport` inline vector preview and exporting tightly cropped SVG or species JSON directly.

### 5.4 CLI (`cli/terrario.mjs`)

Registered as `"bin": { "terrario": "cli/terrario.mjs" }`:

```bash
node cli/terrario.mjs species --biome CORAL_REEF
node cli/terrario.mjs grow --biome FOREST --species forest_canopy --ticks 120 --svg tree.svg --out-scene tree.json
node cli/terrario.mjs sheet --species forest_canopy --frames 1,5,15,40,80 --out sheet_out --columns 3 --padding 8 --png sheet.png --scale 0.5
node cli/terrario.mjs version
```

---

## 6. Backend API, Local Dev Runtime & Persistence

Both local runs (`scripts/dev-server.mjs`) and Vercel production (`api/`) execute the exact same ESM serverless handlers. Locally, `loadEnvFiles()` merges `.env` and `.env.local` (`process.env > .env.local > .env`), blocks path traversal outside `public/`, applies localhost CORS on `/api/*`, and supports deterministic offline AI synthesis when `LOCAL_AI_MOCK=1`.

```mermaid
flowchart TD
    UI["Browser Startup (sketch.js)"] --> PROBE["ApiClient.checkHealth()<br/>GET /api/health (2.5s timeout)"]
    PROBE -- "Error / 404 (Static Mode)" --> OFFLINE["Offline Simulation + #scene= & JSON/PNG/SVG Export"]
    PROBE -- "200 OK" --> FLAGS{"Inspect Feature Flags"}
    FLAGS -- "dbConfigured: true" --> DBOK["Gallery & Short ?s= Links Active (Neon PostgreSQL)"]
    FLAGS -- "dbConfigured: false" --> NODB["Gallery Disabled · Share Falls Back to #scene= Codec"]
    FLAGS -- "features.aiSpecies: true" --> AIOK["POST /api/generate-species (Rate Limit 6/60s -> Gemini Chain / OpenAI -> Zod Sanitizer)"]
```

### 6.1 Endpoint Reference

| Method & Route | Handler | Rate Limit | Request / Query | Success Response | Error Codes |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `GET /api/health` | [`api/health.js`](../api/health.js) | None | — | `200`: `{ ok, service, dbConfigured, features: { gallery, aiSpecies }, time }` | `405` |
| `GET /api/terrariums` | [`api/terrariums/index.js`](../api/terrariums/index.js) | None | `?biome=ALL\|FOREST\|CORAL_REEF\|ARID_CAVE`, `?limit=1..50`, `?offset=0..10000` | `200`: `{ items: [{ id, title, author, biomeId, thumbnail, createdAt }], nextOffset }` (`Server-Timing` header) | `405`, `500`, `503` |
| `POST /api/terrariums` | [`api/terrariums/index.js`](../api/terrariums/index.js) | `10 req / 60s` / IP | `{ title, author?, biomeId, sceneData, thumbnail? }` | `201`: `{ id, title, author, biomeId, createdAt }` | `400`, `405`, `429`, `500`, `503` |
| `GET /api/terrariums/[id]` | [`api/terrariums/[id].js`](../api/terrariums/%5Bid%5D.js) | None | Path `id` matching `/^[A-Za-z0-9_-]{6,16}$/` | `200`: `{ id, title, author, biomeId, sceneData, thumbnail, createdAt }` | `400`, `404`, `405`, `500`, `503` |
| `POST /api/scenes` | [`api/scenes.js`](../api/scenes.js) | `20 req / 60s` / IP | `{ sceneData }` (`CreateSharedSceneSchema`) | `201`: `{ id, createdAt }` or `200`: `{ id, createdAt, deduplicated: true }` | `400`, `405`, `429`, `500`, `503` |
| `GET /api/scenes` | [`api/scenes.js`](../api/scenes.js) | None | Query `?id=<id>` matching `/^[A-Za-z0-9_-]{6,16}$/` | `200` (`max-age=3600`): `{ id, sceneData, createdAt }` | `400`, `404`, `405`, `500`, `503` |
| `POST /api/generate-species` | [`api/generate-species.js`](../api/generate-species.js) | `6 req / 60s` / IP | `{ prompt, biomeId }` (`GenerateSpeciesSchema`) | `200`: `{ species: { id: "custom_*", biomeId, ...SpeciesPreset } }` | `400`, `405`, `429`, `502`, `503` |

### 6.2 Neon PostgreSQL Schema (`api/_lib/db.js`)

`ensureSchema()` and `ensureScenesSchema()` run idempotently once per serverless instance:

```sql
CREATE TABLE IF NOT EXISTS terrariums (
  id         VARCHAR(16)  PRIMARY KEY,
  title      VARCHAR(60)  NOT NULL,
  author     VARCHAR(40)  NOT NULL DEFAULT 'Anónimo',
  biome_id   VARCHAR(20)  NOT NULL,
  scene_data JSONB        NOT NULL,
  thumbnail  TEXT,
  created_at TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_terrariums_created_at ON terrariums (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_terrariums_biome_id   ON terrariums (biome_id);

CREATE TABLE IF NOT EXISTS shared_scenes (
  id         VARCHAR(16)  PRIMARY KEY,
  scene_hash VARCHAR(64)  NOT NULL,
  scene_data JSONB        NOT NULL,
  created_at TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_shared_scenes_hash ON shared_scenes (scene_hash);
```

### 6.3 Zod Validation & Species Clamping (`api/_lib/validators.js`)

- **Payload Limits (`LIMITS`):** `TITLE_MAX = 60`, `AUTHOR_MAX = 40`, `SCENE_BYTES_MAX = 35 * 1024`, `THUMBNAIL_BYTES_MAX = 60 * 1024` (`data:image/(webp|jpeg|png);base64,...`), `PROMPT_MIN = 3`, `PROMPT_MAX = 240`, `seeds <= 50`, `customSpecies <= 16`.
- **AI Species Preset Bounds (`SpeciesPresetSchema.strict()` & `sanitizeSpeciesPreset()`):**

| Field | Allowed Range / Enum | Default Fallback | Notes |
| :--- | :--- | :--- | :--- |
| `label` | Trimmed string `1..60` chars | `'Especie IA'` | Sliced cleanly to 60 chars. |
| `axiom` | `1..16` chars in `/^[FX+\-\[\]&]*$/` | `'X'` or `'F'` | Invalid symbols stripped pre-validation. |
| `rules` | `1..2` keys in `{ F, X }`; body `<= 28` chars in `/^[FX+\-\[\]&]*$/` | `{ F: 'FF+[+F-F]-[-F+F]' }` | Prevents unrecognized tokens or runaway expansion. |
| `maxDepth` / `branchDepth` | Integer `2..8` | `5` | Synchronized (`branchDepth === maxDepth`). |
| `rootDepth` | Integer `0..4` | `2` (`0` in `CORAL_REEF`) | Corals force `rootDepth = 0`. |
| `angle` | Number `8..55` degrees | `22` | Degrees per `+`/`-` turn. |
| `segmentLength` | Number `5..34` px | `14` | Synchronized with [`GrammarValidator.js`](../public/src/lsystem/GrammarValidator.js). |
| `branchProb` | Number `0.15..0.85` | `0.55` | Probability of lateral `[ ... ]` spawn past basal fork. |
| `minLight` | Number `0.05..0.55` | `0.2` | Light dormancy threshold. |
| `energyCost` / `rootCost` | `0.01..0.05` / `0.0..0.04` | `0.02` / `0.02` | Segment growth and uptake costs. |
| `growthIntervalTicks` | Integer `1..3` | `1` | Growth tick stride. |
| `segmentOpacity` | Number `0.08..0.55` | `0.2` | Shadow cast opacity per shoot segment. |
| `flowAlignment` | `'none' \| 'perpendicular' \| 'oblique'` | `'perpendicular'` (reef) / `'none'` | Coral current orientation rule. |
| `terminal` | `'leaf' \| 'polyp' \| 'flower'` | Biome-matched default | Terminal structure geometry. |
| `color*` (`Stem`/`Leaf`/`Root`/`Terminal`) | Lowercase `#rrggbb` | `#22c55e`, `#4ade80`, `#f59e0b`, `#86efac` | Auto-expands 3-digit `#rgb` hex colors. |

---

## 7. Traceability Matrix & Automated Verification

`npm test` executes **20** standalone headless Node verification scripts in sequence (while `.github/workflows/deploy-vercel.yml` runs the initial 4 fast suites `run.cjs`, `run2.cjs`, `run_api.cjs`, and `run_ai.cjs` before Vercel deployment).

| Subsystem | Source Module(s) | Key Verification Suite(s) |
| :--- | :--- | :--- |
| L-System Grammar, Auxins, Crown Shyness, Tropisms & Senescence | [`LSystemEngine.js`](../public/src/lsystem/LSystemEngine.js), [`Ecosystems.js`](../public/src/lsystem/Ecosystems.js) | [`run.cjs`](../test/run.cjs), [`verify_redesign.cjs`](../test/verify_redesign.cjs), [`run_topology.cjs`](../test/run_topology.cjs), [`run_lifecycle.cjs`](../test/run_lifecycle.cjs) |
| Simulation Loop, Pruning, Uproot, Experiments & Replay | [`SimulationEngine.js`](../public/src/core/SimulationEngine.js), [`config.js`](../public/src/config.js) | [`run2.cjs`](../test/run2.cjs), [`run_lifecycle.cjs`](../test/run_lifecycle.cjs), [`benchmark_angel.cjs`](../test/benchmark_angel.cjs) |
| Environmental Grid Physics, Understory Light, Scenery & Brushes | [`EnvironmentGrid.js`](../public/src/environment/EnvironmentGrid.js), [`BrushTool.js`](../public/src/environment/BrushTool.js) | [`run.cjs`](../test/run.cjs), [`run2.cjs`](../test/run2.cjs), [`verify_fixes.cjs`](../test/verify_fixes.cjs), [`run_sky.cjs`](../test/run_sky.cjs), [`run_ground.cjs`](../test/run_ground.cjs), [`benchmark_angel.cjs`](../test/benchmark_angel.cjs) |
| Pixel-Art Virtual-Grid Renderer, Ambient Fauna & Sway Overlay | [`TurtleRenderer.js`](../public/src/lsystem/TurtleRenderer.js), [`SegmentStyle.js`](../public/src/lsystem/SegmentStyle.js), [`FaunaSystem.js`](../public/src/ui/FaunaSystem.js) | [`run_pixel_renderer.cjs`](../test/run_pixel_renderer.cjs), [`run_fauna.cjs`](../test/run_fauna.cjs), [`verify_redesign.cjs`](../test/verify_redesign.cjs) |
| Pixel HUD, Scanner, Challenges, Grammar Editor & Codecs | [`UIManager.js`](../public/src/ui/UIManager.js), [`GrammarEditor.js`](../public/src/ui/GrammarEditor.js), [`GrammarValidator.js`](../public/src/lsystem/GrammarValidator.js), [`sketch.js`](../public/sketch.js) | [`run2.cjs`](../test/run2.cjs), [`run_grammar_editor.cjs`](../test/run_grammar_editor.cjs), [`verify_redesign.cjs`](../test/verify_redesign.cjs) |
| Headless SDK, Vector/Sprite/PNG Exporters & CLI | [`core/index.mjs`](../core/index.mjs), [`core/export/`](../core/export), [`cli/terrario.mjs`](../cli/terrario.mjs), [`SvgExport.js`](../public/src/lsystem/SvgExport.js) | [`run_core_headless.cjs`](../test/run_core_headless.cjs), [`run_export.cjs`](../test/run_export.cjs), [`run_spritesheet.cjs`](../test/run_spritesheet.cjs), [`run_raster.cjs`](../test/run_raster.cjs), [`run_cli.cjs`](../test/run_cli.cjs) |
| Dev Server, Neon Persistence, Short Links & AI Species API | [`scripts/dev-server.mjs`](../scripts/dev-server.mjs), [`api/`](../api), [`ApiClient.js`](../public/src/core/ApiClient.js) | [`run_api.cjs`](../test/run_api.cjs), [`run_ai.cjs`](../test/run_ai.cjs), [`verify_fixes.cjs`](../test/verify_fixes.cjs), [`run_local_dev.cjs`](../test/run_local_dev.cjs) |
