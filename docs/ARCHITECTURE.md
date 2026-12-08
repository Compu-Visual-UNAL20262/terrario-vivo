# Architecture & Technical Blueprint — Terrario Vivo

This document defines the ground-truth system architecture, module ownership boundaries, dependency injection wiring, 6-step simulation pipeline, mathematical tropism and physics equations, and Vercel Serverless / Neon PostgreSQL backend contracts for **`terrario-vivo`**.

Related documentation: [`README.md`](../README.md) · [`docs/TEAM_ACTION_PLANS.md`](./TEAM_ACTION_PLANS.md) · [`docs/UX_AND_LSYSTEM_AUDIT.md`](./UX_AND_LSYSTEM_AUDIT.md) · [`docs/ECOSYSTEMS_AND_SPECIES.md`](./ECOSYSTEMS_AND_SPECIES.md) · [`docs/AUDIT_RUBRIC_AND_ROADMAP.md`](./AUDIT_RUBRIC_AND_ROADMAP.md)

---

## 1. Annotated Repository Structure

Every source file declares a `@owner <Name>` header on line 1 (line 2 in `public/index.html`) to maintain clear module boundaries. During the current 4-developer sprint (**Ángel**, **Nicolas**, **Ariadna**, **Farid**), historical `@owner Deivid` headers in `EnvironmentGrid.js` and `BrushTool.js` are preserved for automated CI integrity (`test/verify_redesign.cjs` `[R6]`), while Ángel coordinates physics/brush contracts and Farid leads responsive frontend redesign.

```text
terrario-vivo/
├── .env.example                          # @owner Ángel   | IMPLEMENTED            | Environment variable template (Neon, Gemini, OpenAI, Local Dev)
├── .gitignore                            # @owner Ángel   | IMPLEMENTED            | Git ignore rules (node_modules, .env*, .vercel, logs)
├── package.json                          # @owner Ángel   | IMPLEMENTED            | Node >=18 ESM manifest (dev -> dev-server.mjs, dev:ai-mock, test, deploy)
├── vercel.json                           # @owner Ángel   | IMPLEMENTED            | outputDirectory: "public", nodejs20.x /api/* maxDuration: 15
├── README.md                             # @owner Ángel   | IMPLEMENTED            | Executive & developer onboarding entrypoint
├── scripts/
│   └── dev-server.mjs                    # @owner Ángel   | IMPLEMENTED            | Zero-dependency Node full-stack server (public/ + /api/* + .env.local AI)
├── docs/
│   ├── TEAM_ACTION_PLANS.md              # @owner Ángel   | IMPLEMENTED            | 4-developer sprint split, shared interfaces & autonomy guides
│   ├── UX_AND_LSYSTEM_AUDIT.md           # @owner Ángel   | IMPLEMENTED            | Pre-redesign baseline measurements & 6-dimension remediation audit
│   ├── ARCHITECTURE.md                   # @owner Ángel   | IMPLEMENTED            | System blueprints, tick pipeline, math, local dev & API contracts
│   ├── ECOSYSTEMS_AND_SPECIES.md         # @owner Nicolas | IMPLEMENTED            | Biological & morphological catalog, brushes, experiments & AI lab
│   └── AUDIT_RUBRIC_AND_ROADMAP.md       # @owner Ángel   | IMPLEMENTED            | Traceability matrix, 8-suite verification rubric & milestone roadmap
├── api/                                  # @owner Ángel   | IMPLEMENTED            | Vercel Serverless Functions (Node.js 20 ESM; also run via dev-server.mjs)
│   ├── health.js                         # @owner Ángel   | IMPLEMENTED            | GET /api/health — zero-DB health & feature capability probe
│   ├── generate-species.js               # @owner Ángel   | IMPLEMENTED            | POST /api/generate-species — Gemini model chain / OpenAI + Zod guard
│   ├── scenes.js                         # @owner Ángel   | IMPLEMENTED            | GET/POST /api/scenes — unlisted short ?s= links (SHA-256 deduplicated)
│   ├── terrariums/
│   │   ├── index.js                      # @owner Ángel   | IMPLEMENTED            | GET list (biome/limit/offset) & POST create (rate-limited + Zod)
│   │   └── [id].js                       # @owner Ángel   | IMPLEMENTED            | GET /api/terrariums/:id — full scene payload fetch
│   └── _lib/
│       ├── db.js                         # @owner Ángel   | IMPLEMENTED            | Neon SQL client, ensureSchema() & ensureScenesSchema() DDL + test mock
│       ├── rateLimit.js                  # @owner Ángel   | IMPLEMENTED            | Fixed-window in-memory per-IP rate limiter (createRateLimiter/checkRateLimit)
│       └── validators.js                 # @owner Ángel   | IMPLEMENTED            | Zod v1 contract schemas, LIMITS, CreateSharedSceneSchema, sanitizeSpeciesPreset()
├── public/                               # Zero-build static frontend (served via scripts/dev-server.mjs & Vercel)
│   ├── index.html                        # @owner Ángel   | IMPLEMENTED            | #canvas-root + #hud-root + strict 13-script <script defer> order
│   ├── style.css                         # @owner Ariadna | PIXEL HUD + RESPONSIVE | Neo-Brutalist core + official Pixel-Art Game HUD & 3-tier responsive layout (Farid)
│   ├── sketch.js                         # @owner Ángel   | IMPLEMENTED            | DI composition root, Pixel HUD overlay, [F] fullscreen, ?s=/#scene= load & p5 loop
│   ├── assets/                           # Pixel-Art HUD assets (Farid)
│   │   ├── fonts/                        # Silkscreen-Regular.ttf, pixelify-sans-latin-*.woff2 + OFL licenses
│   │   ├── icons/                        # 16 pixel icons (ctl_*, sp_*, tool_* incl. tool_scissors.png)
│   │   └── ui/                           # 13 9-slice wood/paper/slot/button textures + LICENSE.txt
│   ├── lib/
│   │   └── p5.min.js                     # @owner Ángel   | IMPLEMENTED            | Vendored p5.js v1.11.3 (offline-safe)
│   └── src/
│       ├── config.js                     # @owner Ángel   | IMPLEMENTED            | Recursively deep-frozen window.CONFIG (1440x600 / 144x60, MAX_PLANT_AGE=180)
│       ├── core/
│       │   ├── ApiClient.js              # @owner Ángel   | IMPLEMENTED            | AbortController fetch client (health, gallery, shared ?s= scenes, AI)
│       │   └── SimulationEngine.js       # @owner Ángel   | v3.2+REPLAY            | 6-step tick loop + _pumpRootNutrients + senescence + chronological replay
│       ├── environment/
│       │   ├── EnvironmentGrid.js        # @owner Deivid  | v3.2+COMPACT           | 144x60 diffusion, ray-marching light, _decorScaleX(), baseline-diff rect export
│       │   └── BrushTool.js              # @owner Deivid  | v3.2 IMPLEMENTED       | SEED (click-deduped), OBSTACLE (+ eraser), FERTILIZER, VECTOR, PRUNE & cursors
│       ├── lsystem/
│       │   ├── Ecosystems.js             # @owner Nicolas | v3.2 IMPLEMENTED       | Pure-JSON catalog (3 biomes x 2 species) + customRegistry
│       │   ├── LSystemEngine.js          # @owner Nicolas | v3.2+PHYSIOLOGY        | Symbol-stream Open L-System, auxin dominance, crown shyness, pruneBranch & senescence
│       │   └── TurtleRenderer.js         # @owner Nicolas | v3.2+SWAY              | Trait-aware incremental 1440x600 p5.Graphics + rebuildAll + wind sway & senescence
│       └── ui/
│           ├── AppState.js               # @owner Ariadna | IMPLEMENTED            | Reactive pub/sub state store with clamped setters + inspector selection state
│           ├── UIManager.js              # @owner Ariadna | v3.2+LAB               | 2-tab HUD, Env Lab, Plant Inspector, Challenges, PNG export, ?s=/#scene= & modals
│           └── ParticleSystem.js         # @owner Ariadna | IMPLEMENTED            | Strictly capped (300) FIFO particles + emitPruneEffect, emitSenescentLeaf & emitConfetti
└── test/                                 # Headless Node.js verification suites (896 total checks)
    ├── harness.cjs                       # @owner Ángel   | IMPLEMENTED            | VM sandbox loader + mock p5.Graphics & minimal DOM
    ├── run.cjs                           # @owner Ángel   | IMPLEMENTED            | 20 checks: dual branching, shade awakening, tropisms, metrics
    ├── run2.cjs                          # @owner Ángel   | IMPLEMENTED            | 576 checks: experiments, b2./z1. codecs, lab/inspector/challenges, replay, particles, dormancy
    ├── run_api.cjs                       # @owner Ángel   | IMPLEMENTED            | 43 checks: gallery CRUD, /api/scenes dedup, Zod, 503/429, thumbnails, ApiClient, modal
    ├── run_ai.cjs                        # @owner Ángel   | IMPLEMENTED            | 56 checks: AI sanitizer, 400/405/429/503, custom round-trip, Cell Probe
    ├── verify_fixes.cjs                  # @owner Ángel   | IMPLEMENTED            | 7 checks: Gemini X-goog-api-key + fallback chain, ROCK-anchored lichen
    ├── verify_redesign.cjs               # @owner Ángel   | IMPLEMENTED            | 82 checks: v3.2 audit, auxin, crown shyness, sway, senescence, PRUNE [5]/[P] & R6 integrity
    ├── run_local_dev.cjs                 # @owner Ángel   | IMPLEMENTED            | 23 checks: .env.local precedence, traversal guard, local HTTP AI, gallery & /api/scenes routing
    └── benchmark_angel.cjs               # @owner Ángel   | IMPLEMENTED            | 89 checks: sun angle, diurnal, wind/canopy, pruning, eraser + obstacle counter, pointer mapping (1440x600), CPU bench, paging
```

---

## 2. Frontend Script Load Order & Dependency Injection Graph

The frontend is **100% zero-build**: no bundler, no transpiler, and no `<script type="module">` in the browser. Each file inside `public/src/` is an IIFE exposing its class or frozen singleton onto `window`.

### Strict 13-Script `<script defer>` Sequence (`public/index.html`)

| Order | Script Path | Global Exposed | Owner | Why This Position Is Mandatory |
| :---: | :--- | :--- | :--- | :--- |
| 1 | `./lib/p5.min.js` | p5 globals (`setup`, `draw`, `createGraphics`, etc.) | Ángel | Base rendering & event runtime. |
| 2 | `./src/config.js` | `window.CONFIG` | Ángel | Immutable constants read by all downstream modules. |
| 3 | `./src/ui/AppState.js` | `window.AppState` | Ariadna | Reads `CONFIG.BIOMES` / `CONFIG.TOOLS`. |
| 4 | `./src/lsystem/Ecosystems.js` | `window.Ecosystems` | Nicolas | Pure-data biome/species catalog queried by `AppState`, `EnvironmentGrid`, `SimulationEngine`, `UIManager`. |
| 5 | `./src/environment/EnvironmentGrid.js` | `window.EnvironmentGrid` | Deivid | Reads `CONFIG` and `Ecosystems.getBiome()`. |
| 6 | `./src/lsystem/LSystemEngine.js` | `window.LSystemEngine`, `window.PlantInstance` | Nicolas | Reads `CONFIG` safety limits. |
| 7 | `./src/lsystem/TurtleRenderer.js` | `window.TurtleRenderer` | Nicolas | Uses `CONFIG` canvas dimensions and p5 `createGraphics()`. |
| 8 | `./src/ui/ParticleSystem.js` | `window.ParticleSystem` | Ariadna | Reads `CONFIG.MAX_PARTICLES`, `CONFIG.BIOMES`, `CONFIG.TOOLS`. |
| 9 | `./src/core/ApiClient.js` | `window.ApiClient` | Ángel | Standalone HTTP/health probe client. |
| 10 | `./src/core/SimulationEngine.js` | `window.SimulationEngine` | Ángel | Orchestrates grid, L-system, renderer, particles, and `Ecosystems`. |
| 11 | `./src/environment/BrushTool.js` | `window.BrushTool` | Deivid | Translates pointer actions onto `EnvironmentGrid`, `SimulationEngine`, and `ParticleSystem`. |
| 12 | `./src/ui/UIManager.js` | `window.UIManager` | Ariadna | Binds HUD controls to `AppState`, `SimulationEngine`, `ApiClient`, and `Ecosystems`. |
| 13 | `./sketch.js` | p5 global hooks (`setup`, `draw`, `mouse*`) | Ángel | Centralized composition root; instantiates and wires all classes. |

### Dependency Injection & Composition Root (`public/sketch.js`)

```mermaid
flowchart TD
    CFG["1. p5.min.js → 2. CONFIG (deepFreeze)"]
    ECO["4. Ecosystems (Pure Data + customRegistry)"]

    subgraph Root["13. sketch.js — setup() Composition Root"]
        AS["3. AppState"]
        AC["9. ApiClient"]
        EG["5. EnvironmentGrid"]
        LS["6. LSystemEngine"]
        TR["7. TurtleRenderer"]
        PS["8. ParticleSystem"]
        SE["10. SimulationEngine"]
        BT["11. BrushTool"]
        UI["12. UIManager"]
    end

    CFG -. "globals" .-> AS & EG & LS & TR & PS & SE & BT & UI
    ECO -. "getBiome / getSpecies" .-> AS & EG & SE & UI

    EG & AS & LS & TR & PS --> SE
    EG & AS & SE & PS --> BT
    AS & SE & AC --> UI

    subgraph FrameLoop["draw() Strict Render Order"]
        F1["1. simEngine.update(dt) & particleSystem.update(dt)"]
        F2["2. envGrid.drawTerrain()"]
        F3["3. envGrid.drawHeatmap() (if showHeatmap)"]
        F4["4. simEngine.draw() → turtleRenderer.drawAll(plants)"]
        F5["5. particleSystem.draw()"]
        F6["6. brushTool.drawCursor(mouseX, mouseY)"]
        F7["7. uiManager.sync() & uiManager.updateProbe(mouseX, mouseY)"]
        F1 --> F2 --> F3 --> F4 --> F5 --> F6 --> F7
    end
```

### Global Safety Caps (`CONFIG`) & Reactive State (`AppState`)

- **Deep-Frozen `CONFIG` (`public/src/config.js`):**
  - Canvas & Grid: `CANVAS_WIDTH = 1440`, `CANVAS_HEIGHT = 600`, `CELL_SIZE = 10`, `GRID_COLS = 144`, `GRID_ROWS = 60` (`8,640` cells).
  - Fixed-step timing: `TICK_INTERVAL_SECONDS = 0.25`, `MAX_CATCH_UP_TICKS_PER_FRAME = 2`, `GRAVITY_X = 0.0`, `GRAVITY_Y = 1.0`.
  - Diurnal & interaction tuning: `DIURNAL = { DAY_SECONDS: 60, ANGLE_QUANTUM_DEG: 2, NIGHT_LIGHT_FLOOR: 0.35 }`, `CANOPY_RADIUS_CELLS = 2`, `PRUNE_RADIUS_PX = 18`.
  - Hard safety limits: `MAX_PLANTS = 50`, `MAX_MODULES_PER_PLANT = 1500`, `MAX_BRANCH_DEPTH = 8`, `MAX_ROOT_DEPTH = 4`, `MAX_SEGMENTS_PER_TICK = 100`, `MAX_PLANT_AGE = 180`, `MAX_PARTICLES = 300`.
  - Enums: `BIOMES` (`FOREST`, `CORAL_REEF`, `ARID_CAVE`), `TOOLS` (`SEED`, `OBSTACLE`, `FERTILIZER`, `VECTOR`, `PRUNE`), `SUBSTRATES` (`AIR`, `WATER`, `SOIL`, `SAND`, `ROCK`, `REEF`).
- **Reactive `AppState` (`public/src/ui/AppState.js`):**
  - Validated properties: `activeBiomeId` (default `'FOREST'`, resets `activeSpeciesId` to biome's first species), `activeSpeciesId` (default `'forest_pioneer'`), `activeTool` (default `'SEED'`), `isPaused` (`false`), `showHeatmap` (`false`), `growthSpeed` (`[0.25, 2.0]`, default `1.0`), `tropismStrength` (`[0.0, 1.0]`, default `0.5`), `nutrientAvailability` (`[0.0, 1.0]`, default `0.7`), `diurnalEnabled` (default `false`), `solarTime` (wraps into `[0, 1)`, default `0.25`; `0` sunrise, `0.25` noon, `0.5` sunset, `0.75` midnight), `diurnalSpeed` (`[0.25, 4.0]`, default `1.0`).
  - Pub/sub: `subscribe(fn)` registers `(state, changedKey) => void` and returns an unsubscribe function.

---

## 3. 6-Step Simulation Tick Pipeline

`SimulationEngine.update(dt)` clamps frame `dt <= 0.1s` (in `sketch.js`), accumulates `dt * appState.growthSpeed`, and fires up to `CONFIG.MAX_CATCH_UP_TICKS_PER_FRAME` (`2`) fixed ticks of `tickDt = 0.25s`. Manual single-stepping calls `stepOnce() -> runTick(0.25)`.

```mermaid
sequenceDiagram
    autonumber
    participant SE as SimulationEngine
    participant EG as EnvironmentGrid
    participant PL as PlantInstance (each growing)
    participant TR as TurtleRenderer (p5.Graphics)
    participant PS as ParticleSystem

    Note over SE: Step 0 — Optional Diurnal Sun Step (no-op unless appState.diurnalEnabled)
    SE->>EG: setIncidentLight(I) + setLightAngleDeg(θ) only when phase crosses a new 2° step

    Note over SE: Step 1 — Advance Environmental Physics
    SE->>EG: update(tickDt, appState)
    Note right of EG: Double-buffer von Neumann diffusion<br/>+ substrate nutrient regeneration

    Note over SE: Step 2 — Capture Read-Only Snapshot
    SE->>EG: createSnapshot()
    EG-->>SE: frozen facade { cols, rows, cell, biomeId, lightAngleDeg, incidentLight, windX, windY, readCell, readAtPixel, readCanopyDensity }

    loop For each plant where plant.alive && plant.growing
        Note over SE,PL: Step 2b & 3 — Root Pumping + Propose Segments (Snapshot Only)
        SE->>SE: _pumpRootNutrients(plant) [reads consolidated rootNodes / collar]
        SE->>PL: step(snapshot, { tropismStrength, nutrientAvailability })
        PL-->>SE: proposals[] (capped at MAX_SEGMENTS_PER_TICK = 100)

        Note over SE,EG: Step 4 — Physical Boundary Validation & Atomic Consumption
        loop For each proposal p in proposals
            SE->>SE: _validateSegment(plant, p)
            alt Root segment (p.isRoot)
                SE->>EG: getCellAt(p.x2, p.y2) [reject oob / rock / AIR / WATER]
                SE->>EG: consumeNutrients(cx, cy, p.nutrientCost, plant.biomeId)
                EG-->>SE: taken
                SE->>PL: addEnergy(taken * 1.2)
            else Shoot segment (!p.isRoot)
                SE->>SE: segmentHitsObstacle(x1, y1, x2, y2) [Bresenham raycast]
                SE->>EG: getCellAt(p.x2, p.y2) [reject oob / SOIL / SAND]
                alt Rock-anchored base segment (depth === 0 on ROCK anchor)
                    Note right of SE: Permitted to escape anchor rock into AIR/WATER
                else CORAL_REEF in WATER
                    SE->>EG: consumeNutrients(cx, cy, eCost, biomeId)
                    SE->>PL: addEnergy(taken)
                else Terrestrial Shoot
                    opt plant.energy < eCost
                        SE->>EG: basal root fallback consumeNutrients(baseCx, baseCy + 0..3)
                        SE->>PL: addEnergy(taken)
                    end
                end
            end
        end

        Note over SE,TR: Step 5 — Commit State, Incremental Geometry & Crown Opacity
        SE->>PL: commitProposals({ accepted, rejected })
        opt accepted.length > 0
            SE->>TR: buildGeometry(plant, accepted)
            Note right of TR: Incrementally draws trait-calibrated shapes<br/>onto cached 1440x600 plantLayer
            loop For each non-root accepted segment
                SE->>EG: addOpacity(x1, y1, x2, y2, min(1, segmentOpacity + width * 0.02))
                opt castsFoliageCrown && p.depth >= 3
                    SE->>EG: addOpacity(x2 - cell, y2, x2 + cell, y2, leafOp)
                end
            end
        end
    end

    Note over SE,EG: Step 5b — Single End-of-Tick Directional Light Sweep
    opt opacityChanged === true
        SE->>EG: recomputeLight()
    end

    opt tickCount % 4 === 0
        SE->>PS: emitAmbient(appState.activeBiomeId)
    end

    Note over SE: Step 6 — Aggregate Metrics & Telemetry
    SE->>SE: tickCount++, _recomputeAggregateMetrics(), update lastTickStats
```

### Architectural Invariants Enforced by the 6-Step Contract

- **Snapshot Isolation:** `PlantInstance.step()` never receives a reference to the mutable `EnvironmentGrid` instance—only the frozen snapshot returned by `createSnapshot()`. All mutations (`consumeNutrients`, `addOpacity`, `recomputeLight`) are centralized in `SimulationEngine`.
- **Single Light Pass per Tick:** Even if 50 plants accept 100 segments in one tick, `envGrid.recomputeLight()` executes **at most once** per tick (Step 5b).
- **Zero-Redraw Plant Layer:** `TurtleRenderer.buildGeometry()` rasterizes only the delta `accepted[]` segments onto `this.plantLayer` (`p5.Graphics`). Every frame, `TurtleRenderer.drawAll(plants)` performs a single `image(this.plantLayer, 0, 0)` blit and draws dynamic `DORMANT` amber circles directly onto the main canvas so awakening an apex clears its marker immediately without rebuilding the buffer.

---

## 4. Mathematical & Algorithmic Models

### 4.1 Symbol-Stream Open L-System Rewriting & Dual Apex Lifecycle

Each `PlantInstance` (`public/src/lsystem/LSystemEngine.js`) executes a formal tokenized Open L-System interpreter (`tokenizeExpr`, `_compileInitialTape`, `_planNextGrammarStep`) over each species' actual `axiom` and `rules` (`{F, X, +, -, [, ], &}`):

- **Instruction Semantics:**
  - `F`: advances along the current turtle heading by species- and depth-calibrated internode length (`_segmentLengthFor`), accounting for trunk elongation when `F -> FF` coexists with `X` (`elongatesInternodes`).
  - `X`: meristematic symbol lazily expanded via `rules.X` (`_compileXExpansion`) up to `maxBranchDepth`.
  - `+` / `-`: applies signed yaw turn `±angle * PI / 180` directly from the grammar tape.
  - `[` `]`: parses balanced bracket subtrees into `BRANCH` ops that spawn genuine child apices (`_planNextGrammarStep`), preserving structural asymmetry (`F[+F]+F` vs `F[-F]-F`) modulated by `branchProb` after basal structural forks.
  - `&`: increments `apex.droop`, steering weeping branches (`custom_weeping`) and arched fern fronds smoothly downward/outward relative to `[-PI/2]`.
- **Dual Initial Apices & Sustainable Energy Pool:**
  - Shoot apex `'A'` spawns at `(x, y)` facing $-\frac{\pi}{2}$; root apex `'R'` spawns when `maxRootDepth > 0` facing $+\frac{\pi}{2}$.
  - Energy starts at $E_0 = 0.65$ (`addEnergy` clamps $E \in [0, 1.5]$). Beyond initial root tip uptake (`+1.2 × taken`), consolidated underground nodes tracked in `plant.rootNodes` (cap `28`) perform **continuous nutrient pumping** (`SimulationEngine._pumpRootNutrients`, up to `0.14` uptake $\times 1.45$ per tick), supplemented by **photosynthetic recovery** (`+0.008 · (light - 0.5)` per sunlit aerial apex with `light > 0.6`).
- **Trait-Calibrated Segment Widths (`_segmentWidthFor`):**
  - Roots remain delicate filaments (`0.8–1.85 px`); saguaro cacti span `9.5–13.8 px`; canopy trees taper from `12.2 px` woody trunks (`12.2 · 0.76^depth`) to `1.7 px` twigs; staghorn corals taper `9.4 -> 2.2 px`; sea fans taper `6.2 -> 1.4 px`; rock lichens span `4.4 -> 2.0 px`.
- **Deterministic PRNG & Lifecycle States:**
  - Per-plant LCG $s_{n+1} = (1664525 \cdot s_n + 1013904223) \bmod 2^{32}$.
  - `DORMANT` (**Reversible**): Triggered when `!isRoot && light < minLight` (or `energy < energyCost * 0.5`). High-order self-shaded inner twigs on large mature canopies (`depth >= max(4, maxDepth - 2)` and `segments > 45`) cleanly self-prune instead of cluttering established crowns, while understory plants (`segments <= 45`) remain reversibly `DORMANT` until light or nutrients recover (with `_maybeReawaken` waking bud dormancy on sun rotation or fertilizer pulses).
  - `BLOCKED`: Any proposal rejected by `_validateSegment()` sets `apex.depth = Infinity` and emits `blocked`.
  - `MATURED`: Triggered at `age > CONFIG.MAX_PLANT_AGE` (`180`), `moduleCount >= CONFIG.MAX_MODULES_PER_PLANT` (`1500`), or `this.apices.length === 0`, setting `plant.growing = false` while keeping rendered geometry in the scene.

### 4.2 Differential Tropism Steering Equations

All angular updates use shortest-arc interpolation:
$$\text{steer}(\alpha_{\text{from}}, \alpha_{\text{to}}, t) = \alpha_{\text{from}} + \operatorname{normAngle}(\alpha_{\text{to}} - \alpha_{\text{from}}) \cdot t$$
where $\operatorname{normAngle}(\phi) \in (-\pi, \pi]$.

1. **Differential Terrestrial Phototropism (`_shootTropismSteering`, `flowAlignment === 'none'`):**
   - Evaluates sun bearing $\alpha_{\text{sun}} = \operatorname{atan2}(-d_y, -d_x)$ and two lateral brightness probes at $d = \max(14, 1.6 \cdot \text{segLen})$ along $\alpha \pm 0.65\text{ rad}$ yielding intensities $L_L$ and $L_R$.
   - **Overhead uniform light** (`|d_x| < 0.15` and `|L_R - L_L| <= 0.08`): applies **gentle phototropism** (`gain = (0.12 + 0.10 · tropism) · (depth === 0 ? 1.2 : 0.75)`—and even lighter `0.04–0.06 · tropism` for encrusting lichens and `&` drooping branches), preserving wide natural `±angle` crowns instead of collapsing trees into narrow vertical brooms.
   - **Tilted sun (`VECTOR`) or strong lateral shadow edge (`|L_R - L_L| > 0.08`):** shifts steering toward the brighter escape angle / sun vector with boosted gain `min(0.78, (0.26 + 0.48 · tropism) · droopScale)`.

2. **Marine Current Alignment (`CORAL_REEF`):**
   Let $\mathbf{f} = (f_x, f_y)$ be the water cell flow vector. If $\|\mathbf{f}\| \le 0.01$, gently steers toward $-\frac{\pi}{2}$. Otherwise:
   - **Perpendicular (`coral_fan`):** Selects the upward-facing orthogonal normal $\mathbf{n}_{\text{up}} \in \{(-f_y, f_x), (f_y, -f_x)\}$ (`trunk gain = min(0.9, 0.75 · tropism)`, outer branches `min(0.52, 0.18 + 0.34 · tropism)`), yielding `>= 60%–84%` perpendicular alignment while spanning `150–214 px` wide fans.
   - **Oblique (`coral_branch`):** Blends upward with current flow $\alpha_{\text{desired}} = \text{steer}(-\frac{\pi}{2}, \alpha_{\text{flow}}, 0.48)$.

3. **Root Chemotropism + Gravitropism (`_rootTropismHeading`, `isRoot === true`):**
   - Evaluates 3 forward probes at $d_{\text{ahead}} = \max(2.2 \cdot \text{segLen},\; 2.5 \cdot \text{CELL\_SIZE})$ across $\left\{\frac{\pi}{2} - 0.85,\; \frac{\pi}{2},\; \frac{\pi}{2} + 0.85\right\}$ reading nutrients $N(\theta_k)$ (+`0.02` downward tie-breaker). Root branching is throttled (`min(0.38, branchProb · 0.52)`) so underground filaments stay subtle.

### 4.3 2D Environmental Grid Physics (`EnvironmentGrid`)

- **Grid Geometry:** `144 × 60 = 8,640` cells (`CELL_SIZE = 10px`), stored row-major at `index = cy * 144 + cx`. The substrate horizon begins at `soilStartRow = rows - 12 = 48` ($y = 480\text{px}$).
- **Initial State (`reset(biomeId)`):**
  - Substrate rows ($y \ge 48$): `isAnchorable = true`, initial light $0.1$, depth-graded nutrients $N_0(y) = 0.3 + 0.6 \cdot \frac{y - 48}{12}$.
  - `WATER` cells (`CORAL_REEF`, $y < 48$): initial horizontal current $(f_x, f_y) = (0.4, 0.0)$ and dissolved nutrients $N_0 = 0.2$.
- **Double-Buffered von Neumann Diffusion (`update(dt, appState)`):**
  - Reads current concentrations from `this.cells`, averages all in-bounds non-obstacle 4-neighbors sharing the same diffusive medium (`_sameMedium`: `WATER ↔ WATER`, or anchorable substrate `↔` anchorable substrate), and writes into `Float32Array _nutrientBuffer`:
    $$N'_{i} = N_i + \left(\bar{N}_{\mathcal{N}_4(i)} - N_i\right) \cdot \min(0.5,\; 0.25 \cdot dt \cdot 4)$$
  - Using a separate write buffer eliminates top-left scanline bias.
- **Substrate Regeneration:** After swapping the buffer, non-obstacle cells regenerate toward `target = appState.nutrientAvailability` and clamp to $[0, 1]$:
  - `SOIL`: $+\,0.03 \cdot dt \cdot \text{target}$
  - `SAND`: $+\,0.006 \cdot dt \cdot \text{target}$
  - `WATER`: $+\,0.05 \cdot dt \cdot \text{target} \cdot \big(0.3 + 0.7 \cdot \min(1, \|\mathbf{f}\|)\big)$
- **Directional Light Ray-Marching (`recomputeLight()`):**
  - `setLightDirection(dx, dy)` clamps $d_y \ge 0.15$ and normalizes $(d_x, d_y)$ so sunlight always propagates downward.
  - Let horizontal ray slope be $m = d_x / d_y$. Row $y = 0$ receives $L(x, 0) = I \cdot \mathbb{1}[\neg\text{obstacle}]$ (incident light $I = 1$ unless the diurnal cycle dims it, see 4.4). For each row $y = 1 \dots 59$, the upstream ray intersection at row $y - 1$ is $x_{\text{src}} = x - m$, with integer base $x_0 = \lfloor x_{\text{src}} \rfloor$ and fractional weight $f = x_{\text{src}} - x_0$:
    $$L_{\text{in}} = (1 - f)\,L(x_0, y-1) + f\,L(x_0 + 1, y-1)$$
    $$O_{\text{up}} = (1 - f)\,O(x_0, y-1) + f\,O(x_0 + 1, y-1)$$
    $$L(x, y) = \begin{cases} 0 & \text{if obstacle} \\ 0.6 \cdot L_{\text{in}} \cdot (1 - \min(1, O_{\text{up}})) & \text{if anchorable substrate} \\ L_{\text{in}} \cdot (1 - \min(1, O_{\text{up}})) & \text{otherwise} \end{cases}$$
- **Deterministic Pixel-Art Terrain & Stepped Gradient Backdrops (`_cellHash`, `_drawGradientBands`):**
  - `EnvironmentGrid._cellHash(cx, cy, salt)` computes a pure 32-bit integer avalanche hash returning $[0, 1)$ without ever calling `Math.random()`. All 3 biomes render via `20`-step gradient bands (`_drawGradientBands`), parallax horizon/canyon silhouettes, grass tufts, drifting clouds / marine current streaks, cave stalactites, subtle ambient shadow veils (`_drawAmbientShadows`), and high-contrast fertilizer cues (`_drawFertilizerPockets`).

### 4.4 Solar Angle, Diurnal Cycle, Wind, Canopy Density & Pruning (Ángel P0 Contracts)

- **Nominal sun angle (`setLightAngleDeg(θ)` / `getLightAngleDeg()`):** $\theta \in [0^\circ, 180^\circ]$ (`0°` East / sunrise, sun on the right edge; `90°` zenith; `180°` West / sunset). The ray direction is the unit vector
  $$d_y = \max(0.15,\ \sin\theta), \qquad d_x = -\operatorname{sign}(\cos\theta)\sqrt{1 - d_y^2},$$
  so the normalized downward component never drops below `0.15` (≈ `8.6°` above either horizon) and `recomputeLight()` stays a valid top-down sweep. `getLightAngleDeg()` returns the requested $\theta$ exactly; `setLightDirection(dx, dy)` (VECTOR brush, scene import) derives it as $\theta = \operatorname{atan2}(d_y, -d_x)$.
- **Incident light:** `setIncidentLight(I)` replaces the constant `1.0` entering row `0` of the sweep: $L(x, 0) = I \cdot \mathbb{1}[\neg\text{obstacle}]$. Default $I = 1$ keeps every existing result bit-identical.
- **Diurnal cycle (`SimulationEngine._advanceDiurnal`, Step 0 of `runTick`):** with phase $\varphi = 360^\circ \cdot \text{solarTime}$ advanced by $\Delta\text{solarTime} = dt \cdot \text{diurnalSpeed} / 60$ per tick and quantized to $\varphi_q = 2^\circ \lfloor \varphi / 2^\circ \rfloor$:
  $$\theta = \begin{cases} \varphi_q & \varphi_q \le 180^\circ \\ 360^\circ - \varphi_q & \text{(night return sweep)} \end{cases} \qquad I = \begin{cases} 0.35 + 0.65\sqrt{\sin\varphi_q} & \sin\varphi_q > 0 \\ 0.35 & \text{night} \end{cases}$$
  The light map is recomputed only when $\varphi_q$ changes (at most `181` passes per simulated day). External sun edits (VECTOR drag, Sun Compass, scene import) are adopted into `solarTime = θ / 360`. Switching the cycle off restores $I = 1$ once. A `_drawNightVeil()` tint (alpha $\le 72$) keeps terrain readable at night.
- **Wind (`setWindVector(wx, wy)` / `getWindVector()`):** uniform, clamped to $[-1, 1]^2$, exposed only on `AIR` cells (`CORAL_REEF` water keeps per-cell `flowX`/`flowY`). Exported as the optional `environment.wind` field only when non-calm.
- **Snapshot additions:** `snapshot.{lightAngleDeg, incidentLight, windX, windY}`; `readCell`/`readAtPixel` add `{ windX, windY, lightAngleDeg }`; `readCanopyDensity(px, py)` returns the mean `opacity` of the non-rock cells in the fixed $5 \times 5$ window (`CANOPY_RADIUS_CELLS = 2`), i.e. at most `25` cell reads and never a loop over plants.
- **Pruning (`simEngine.pruneAt(px, py, r = 18)`):** hits every aerial segment whose distance to $(p_x, p_y)$ is $\le r + w/2$ (the seed collar segment is protected), then removes the descendant subtree by exact tip→origin connectivity (or delegates to `plant.pruneBranch(hits, { x, y, radius })`). Afterwards it rebuilds the opacity field from the remaining segments (`rebuildCanopyOpacity()`), runs one `recomputeLight()`, returns litter $\min(0.6, \sum 0.004 \max(1, w))$ split over the first substrate cell of 3 columns, and redraws once via `turtleRenderer.rebuildAll(plants)` (fallback: `clearLayer()` + `buildGeometry(plant, plant.segments)`).
- **Rock eraser:** `paintObstacle(cx, cy, false)` restores the biome's original substrate for that row (AIR/WATER above row `48`, SOIL/SAND/REEF below, with `isAnchorable` and the neighboring water current); erasing a non-rock cell is a no-op.
- **Hot-loop rewrite (bit-identical):** `update()` precomputes per-cell medium codes and drops per-cell array allocations; `recomputeLight()` precomputes the upstream columns once per sweep; `addOpacity()` walks Bresenham cells without allocating. `EnvironmentGrid` tracks a live `_obstacleCount` (`hasObstacles()`) so `_validateSegment` skips the per-segment obstacle raycast on rock-free scenes (identical verdict). On the `50`-tree benchmark at `1440×600` (`6,555` segments) the growth-phase average averages `~2.4–3.9 ms` (`< 4 ms` cap is tight under CPU load due to `+50%` wider grid) and the steady-state average is `~0.2–0.5 ms`.
- **Hybrid Short Links & Chronological Replay (`SimulationEngine`, `LSystemEngine`, `UIManager`, `EnvironmentGrid`):**
  - `EnvironmentGrid.exportOverrides()` diffs `flows` against the biome baseline (`0.4, 0.0` on `WATER`), tracks manual fertilization (`_fertilized`) so natural soil regeneration does not bloat payloads, and merges contiguous cells into horizontal runs `[x0, y, ..., x1]` and rectangles `[x0, y0, ..., x1, y1]`.
  - `UIManager.encodeScene()` selects the shortest URL-safe codec among `b2.` (binary v2), `z2.` (LZ77-compressed binary v2), `z1.` (LZ77-compressed JSON), and legacy plain Base64URL (`eyJ...`); `decodeScene()` decodes all four.
  - `LSystemEngine` owns a per-engine `_plantSeq` (`resetSequence()` invoked by `SimulationEngine.reset()`), while `SimulationEngine` exports `bornTick`, `tickCount`, `appParams`, and mid-run `events` (prunes, brush strokes, vector/slider changes) so `importScene()` fast-forwards deterministically (up to `2,400` ticks) and calls `_rebuildPlantLayer()` once at the end.

---

## 5. Backend API, Local Dev Server & Data Persistence Specification

### 5.1 Request Flow, Local Node Runtime & Graceful Degradation

Both local development (`scripts/dev-server.mjs` via `npm run dev`) and cloud production (Vercel Serverless Functions in `api/`) execute the **exact same ESM handlers**. Locally, `loadEnvFiles()` reads `.env` and `.env.local` (`process.env` > `.env.local` > `.env`), attaches `req.query` (`id` for `/api/terrariums/:id` and `/api/scenes?id=...`), applies localhost CORS for `/api/*`, blocks static path traversal outside `public/`, and optionally supports `LOCAL_AI_MOCK=1` (`npm run dev:ai-mock`) for offline modal testing when API keys are omitted.

```mermaid
flowchart TD
    UI["Frontend Startup (sketch.js)"] --> PROBE["ApiClient.checkHealth()<br/>GET /api/health (2.5s timeout)"]

    PROBE -- "Network Error / 404<br/>(Static Server Only)" --> OFFLINE["Offline Mode<br/>isAvailable = false<br/>Gallery & AI buttons disabled<br/>100% Simulation + JSON + #scene=b2. Active"]

    PROBE -- "200 OK<br/>(scripts/dev-server.mjs OR Vercel api/)" --> CHECK{"Inspect Flags"}
    CHECK -- "dbConfigured: false" --> NODB["Gallery Buttons Disabled · Share Falls Back to #scene=b2.<br/>(DB endpoints return HTTP 503)"]
    CHECK -- "dbConfigured: true" --> DBOK["Gallery & Short Links Enabled<br/>GET/POST /api/terrariums · GET /api/terrariums/[id]<br/>GET/POST /api/scenes (?s=)"]

    CHECK -- "features.aiSpecies: false" --> NOAI["AI Species Button Disabled<br/>(Endpoint returns HTTP 503)"]
    CHECK -- "features.aiSpecies: true" --> AIOK["AI Species Lab Enabled<br/>POST /api/generate-species"]

    AIOK --> RL["Rate Limit (6/60s)"] --> ZOD1["GenerateSpeciesSchema"]
    ZOD1 --> LLM{"GEMINI_API_KEY?"}
    LLM -- "Yes" --> GEM["Gemini Chain via X-goog-api-key<br/>(gemini-flash-latest -> lite -> 2.0-flash)"]
    GEM -- "All Fail + OPENAI_API_KEY" --> OAI["OpenAI Fallback (gpt-4o-mini)"]
    LLM -- "No (OPENAI_API_KEY)" --> OAI
    GEM & OAI --> SAN["sanitizeSpeciesPreset() + SpeciesPresetSchema"]
    SAN --> RESP["200 OK { species: { id: 'custom_*', ... } }"]
```

### 5.2 Endpoint Reference

| Method & Route | File | Rate Limit | Request / Query | Success Response | Error Codes |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `GET /api/health` | [`api/health.js`](../api/health.js) | None | — | `200` (`Cache-Control: no-store`): `{ ok, service, dbConfigured, features: { gallery, aiSpecies }, time }` | `405` (non-GET) |
| `GET /api/terrariums` | [`api/terrariums/index.js`](../api/terrariums/index.js) | None | `?biome=ALL\|FOREST\|CORAL_REEF\|ARID_CAVE` (default `ALL`), `?limit=1..50` (default `24`), optional `?offset=0..10000` (default `0`) | `200`: `{ items: [{ id, title, author, biomeId, thumbnail, createdAt }], nextOffset }` *(omits `scene_data`; `nextOffset` is `null` on the last page; `Server-Timing: db;dur=<ms>` header)* | `405`, `500`, `503` (no `DATABASE_URL`) |
| `POST /api/terrariums` | [`api/terrariums/index.js`](../api/terrariums/index.js) | `10 req / 60s` per IP | JSON body: `{ title, author?, biomeId, sceneData, thumbnail? }` validated by `CreateTerrariumSchema` | `201`: `{ id, title, author, biomeId, createdAt }` (`id = nanoid(10)`) | `400` (Zod details), `405`, `429` (`Retry-After`), `500`, `503` |
| `GET /api/terrariums/[id]` | [`api/terrariums/[id].js`](../api/terrariums/%5Bid%5D.js) | None | Path param `id` matching `/^[A-Za-z0-9_-]{6,16}$/` | `200`: `{ id, title, author, biomeId, sceneData, thumbnail, createdAt }` | `400` (invalid ID), `404` (not found), `405`, `500`, `503` |
| `POST /api/scenes` | [`api/scenes.js`](../api/scenes.js) | `20 req / 60s` per IP | JSON body: `{ sceneData }` validated by `CreateSharedSceneSchema` | `201`: `{ id, createdAt }` (`id = nanoid(8)`), or `200`: `{ id, createdAt, deduplicated: true }` on matching SHA-256 `scene_hash` | `400` (Zod details), `405`, `429` (`Retry-After`), `500`, `503` |
| `GET /api/scenes` | [`api/scenes.js`](../api/scenes.js) | None | Query `?id=<id>` matching `/^[A-Za-z0-9_-]{6,16}$/` | `200` (`Cache-Control: public, max-age=3600`): `{ id, sceneData, createdAt }` | `400` (invalid ID), `404` (not found), `405`, `500`, `503` |
| `POST /api/generate-species` | [`api/generate-species.js`](../api/generate-species.js) | `6 req / 60s` per IP | JSON body: `{ prompt, biomeId }` validated by `GenerateSpeciesSchema` | `200`: `{ species: { id: "custom_<6>", biomeId, ...SpeciesPreset } }` | `400`, `405`, `429` (`Retry-After`), `502` (LLM failure), `503` (no API keys) |

> **Per-IP Rate Limiting (`api/_lib/rateLimit.js`):** Extracts client IP from `x-forwarded-for` (first hop), `x-real-ip`, or `req.socket.remoteAddress`, stores fixed-window counters in a module-scoped `Map` (`checkRateLimit` uses `rl:<ip>`, `createRateLimiter` creates isolated buckets) with opportunistic eviction above `5,000` entries, and exposes `resetRateLimitForTest()` for deterministic testing.

### 5.3 Neon PostgreSQL Schema (`api/_lib/db.js`)

`ensureSchema()` and `ensureScenesSchema()` cache their DDL promises per serverless cold start (clearing on failure to allow retries) and execute idempotently:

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

### 5.4 Zod v1 Contract Limits & AI Clamping Bounds (`api/_lib/validators.js`)

**Terrarium & Shared Scene Payload Limits (`LIMITS`, `CreateTerrariumSchema`, `CreateSharedSceneSchema`):**
- `title`: trimmed string, `1..60` chars.
- `author`: optional trimmed string, max `40` chars, defaults to `'Anónimo'`.
- `biomeId`: `'FOREST' | 'CORAL_REEF' | 'ARID_CAVE'`.
- `sceneData`: `version: 1`, `seeds` array max `50`, `customSpecies` optional array max `16`, `.passthrough()` allowing optional chronological replay fields (`tickCount`, `appParams`, `events`, `seeds[].bornTick`), total UTF-8 JSON size `<= 35,840` bytes (`35 KB`). `CreateSharedSceneSchema` validates `{ sceneData }` strictly.
- `thumbnail`: optional `data:image/(webp|jpeg|png);base64,...`, UTF-8 byte length `<= 61,440` bytes (`60 KB`).
- `prompt` (`GenerateSpeciesSchema`): trimmed string, `3..240` chars.

**AI Species Sanitizer (`sanitizeSpeciesPreset`) & Strict Guard (`SpeciesPresetSchema`):**

Raw LLM outputs are first clamped/normalized by `sanitizeSpeciesPreset(raw, biomeId)` and then strictly verified by `SpeciesPresetSchema.strict()`:

| Field | Clamped Range / Allowed Values | Fallback Default | Notes |
| :--- | :--- | :--- | :--- |
| `label` | String, `1..60` chars | `'Especie IA'` | Trimmed and sliced to 60 chars. |
| `axiom` | `1..16` chars, `/^[FX+\-\[\]&]*$/` | `'X'` if `rules.X`, else `'F'` | Invalid symbols stripped prior to validation. |
| `rules` | `1..2` keys in `{ F, X }`; values `<= 28` chars in `/^[FX+\-\[\]&]*$/` | `{ F: 'FF+[+F-F]-[-F+F]' }` | Prevents unrecognized symbols and exponential string blowup. |
| `maxDepth` / `branchDepth` | Integer `2..7` | `4` | Strictly synchronized (`branchDepth === maxDepth`). |
| `rootDepth` | Integer `0..4` | `2` (`0` in `CORAL_REEF`) | Forced to `0` for `CORAL_REEF` (corals lack roots). |
| `angle` | Number `8..55` degrees | `22` | Prevents degenerate linear or folding loops. |
| `segmentLength` | Number `5..14` px | `8` | Keeps visual scale coherent with `10px` grid cells. |
| `branchProb` | Number `0.15..0.65` | `0.5` | Caps branching explosion in dense scenes. |
| `minLight` | Number `0.05..0.55` | `0.2` | Shade dormancy threshold. |
| `energyCost` | Number `0.01..0.05` | `0.02` | Per-shoot segment energy consumption. |
| `rootCost` | Number `0.0..0.04` | `0.02` | Per-root segment nutrient uptake request. |
| `growthIntervalTicks` | Integer `1..3` | `1` | Growth cadence in ticks. |
| `segmentOpacity` | Number `0.08..0.55` | `0.2` | Base shadow opacity added per accepted shoot segment. |
| `flowAlignment` | `'none' \| 'perpendicular' \| 'oblique'` | `'perpendicular'` (`CORAL_REEF`), else `'none'` | Controls coral current tropism. |
| `terminal` | `'leaf' \| 'polyp' \| 'flower'` | `'polyp'` (`CORAL_REEF`), `'flower'` (`ARID_CAVE`), `'leaf'` (`FOREST`) | Terminal ornament drawn by `TurtleRenderer`. |
| `colorStem`, `colorLeaf`, `colorRoot`, `colorTerminal` | Lowercase `#rrggbb` | `#22c55e`, `#4ade80`, `#f59e0b`, `#86efac` | 3-digit `#rgb` auto-expanded to `#rrggbb`. |
