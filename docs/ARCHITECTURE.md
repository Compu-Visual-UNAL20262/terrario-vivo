# Architecture & Technical Blueprint — Terrario Vivo

This document defines the ground-truth system architecture, module ownership boundaries, dependency injection wiring, 6-step simulation pipeline, mathematical tropism and physics equations, and Vercel Serverless / Neon PostgreSQL backend contracts for **`terrario-vivo`**.

Related documentation: [`README.md`](../README.md) · [`docs/ECOSYSTEMS_AND_SPECIES.md`](./ECOSYSTEMS_AND_SPECIES.md) · [`docs/AUDIT_RUBRIC_AND_ROADMAP.md`](./AUDIT_RUBRIC_AND_ROADMAP.md)

---

## 1. Annotated Repository Structure

Every source file declares a `@owner <Name>` header on line 1 (line 2 in `public/index.html`) to maintain clear ownership across the four team branches.

```text
terrario-vivo/
├── .env.example                          # @owner Ángel   | IMPLEMENTED            | Environment variable template (Neon, Gemini, OpenAI)
├── .gitignore                            # @owner Ángel   | IMPLEMENTED            | Git ignore rules (node_modules, .env, .vercel, logs)
├── package.json                          # @owner Ángel   | IMPLEMENTED            | Node >=18 ESM manifest (@neondatabase/serverless, nanoid, zod)
├── vercel.json                           # @owner Ángel   | IMPLEMENTED            | outputDirectory: "public", nodejs20.x /api/* rewrites
├── README.md                             # @owner Ángel   | IMPLEMENTED            | Executive & developer onboarding entrypoint
├── docs/
│   ├── ARCHITECTURE.md                   # @owner Ángel   | IMPLEMENTED            | System blueprints, tick pipeline, math & API contracts
│   ├── ECOSYSTEMS_AND_SPECIES.md         # @owner Nicolas | IMPLEMENTED            | Biological catalog, brushes, experiments & AI species lab
│   └── AUDIT_RUBRIC_AND_ROADMAP.md       # @owner Ángel   | IMPLEMENTED            | Audit matrix, verification rubric & branch roadmap
├── api/                                  # @owner Ángel   | IMPLEMENTED            | Vercel Serverless Functions (Node.js 20 ESM)
│   ├── health.js                         # @owner Ángel   | IMPLEMENTED            | GET /api/health — zero-DB health & feature capability probe
│   ├── generate-species.js               # @owner Ángel   | IMPLEMENTED            | POST /api/generate-species — Gemini/OpenAI synthesis + clamping
│   ├── terrariums/
│   │   ├── index.js                      # @owner Ángel   | IMPLEMENTED            | GET list (biome/limit) & POST create (rate-limited + Zod)
│   │   └── [id].js                       # @owner Ángel   | IMPLEMENTED            | GET /api/terrariums/:id — full scene payload fetch
│   └── _lib/
│       ├── db.js                         # @owner Ángel   | IMPLEMENTED            | Neon SQL client, cold-start ensureSchema() DDL & test mock hook
│       ├── rateLimit.js                  # @owner Ángel   | IMPLEMENTED            | Fixed-window in-memory per-IP rate limiter (createRateLimiter/checkRateLimit)
│       └── validators.js                 # @owner Ángel   | IMPLEMENTED            | Zod v1 contract schemas, LIMITS, sanitizeSpeciesPreset()
├── public/                               # Zero-build static frontend (served directly on Vercel & localhost)
│   ├── index.html                        # @owner Ángel   | IMPLEMENTED            | #canvas-root + #hud-root + strict 13-script <script defer> order
│   ├── style.css                         # @owner Ariadna | NEXT-STAGE CALIBRATION | Neo-Brutalist light theme, modals & responsive layout (polish ongoing)
│   ├── sketch.js                         # @owner Ángel   | IMPLEMENTED            | Centralized DI composition root, p5 setup/draw & pointer filters
│   ├── lib/
│   │   └── p5.min.js                     # @owner Ángel   | IMPLEMENTED            | Vendored p5.js v1.11.3 (offline-safe)
│   └── src/
│       ├── config.js                     # @owner Ángel   | IMPLEMENTED            | Recursively deep-frozen window.CONFIG safety limits & enums
│       ├── core/
│       │   ├── ApiClient.js              # @owner Ángel   | IMPLEMENTED            | AbortController fetch client with offline graceful degradation
│       │   └── SimulationEngine.js       # @owner Ángel   | NEXT-STAGE CALIBRATION | 6-step tick loop, _validateSegment, experiments, v1 export/import (perf bench)
│       ├── environment/
│       │   ├── EnvironmentGrid.js        # @owner Deivid  | NEXT-STAGE CALIBRATION | 96x60 physics grid, diffusion, light sweep, cross-section terrain (tuning)
│       │   └── BrushTool.js              # @owner Deivid  | NEXT-STAGE CALIBRATION | SEED, OBSTACLE, FERTILIZER, VECTOR brushes & overlays (future prune tool)
│       ├── lsystem/
│       │   ├── Ecosystems.js             # @owner Nicolas | NEXT-STAGE CALIBRATION | Pure-JSON catalog (3 biomes x 2 species) + customRegistry (calibration)
│       │   ├── LSystemEngine.js          # @owner Nicolas | NEXT-STAGE CALIBRATION | Dual PlantInstance, stack branching, dormancy & tropisms (ecological tuning)
│       │   └── TurtleRenderer.js         # @owner Nicolas | NEXT-STAGE CALIBRATION | Incremental 960x600 p5.Graphics layer + dynamic dormancy overlay (visual polish)
│       └── ui/
│           ├── AppState.js               # @owner Ariadna | IMPLEMENTED            | Reactive pub/sub state store with clamped setters
│           ├── UIManager.js              # @owner Ariadna | NEXT-STAGE CALIBRATION | Sidebar HUD, Grammar Inspector, Cell Probe, Gallery & AI modals (a11y/UX)
│           └── ParticleSystem.js         # @owner Ariadna | IMPLEMENTED            | Strictly capped (300) FIFO pixel/bubble particle pool
└── test/                                 # Headless Node.js verification suites (646 total checks)
    ├── harness.cjs                       # @owner Ángel   | IMPLEMENTED            | VM sandbox loader + mock p5.Graphics & minimal DOM
    ├── run.cjs                           # @owner Ángel   | IMPLEMENTED            | 20 checks: dual branching, shade awakening, tropisms, metrics
    ├── run2.cjs                          # @owner Ángel   | IMPLEMENTED            | 535 checks: experiments, #scene= codec, inspector, particles, dormancy
    ├── run_api.cjs                       # @owner Ángel   | IMPLEMENTED            | 35 checks: gallery CRUD, Zod, 503/429, thumbnails, ApiClient, modal
    └── run_ai.cjs                        # @owner Ángel   | IMPLEMENTED            | 56 checks: AI sanitizer, 400/405/429/503, custom round-trip, Cell Probe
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
  - Canvas & Grid: `CANVAS_WIDTH = 960`, `CANVAS_HEIGHT = 600`, `CELL_SIZE = 10`, `GRID_COLS = 96`, `GRID_ROWS = 60`.
  - Fixed-step timing: `TICK_INTERVAL_SECONDS = 0.25`, `MAX_CATCH_UP_TICKS_PER_FRAME = 2`, `GRAVITY_X = 0.0`, `GRAVITY_Y = 1.0`.
  - Hard safety limits: `MAX_PLANTS = 50`, `MAX_MODULES_PER_PLANT = 1500`, `MAX_BRANCH_DEPTH = 8`, `MAX_ROOT_DEPTH = 4`, `MAX_SEGMENTS_PER_TICK = 100`, `MAX_PLANT_AGE = 60`, `MAX_PARTICLES = 300`.
  - Enums: `BIOMES` (`FOREST`, `CORAL_REEF`, `ARID_CAVE`), `TOOLS` (`SEED`, `OBSTACLE`, `FERTILIZER`, `VECTOR`), `SUBSTRATES` (`AIR`, `WATER`, `SOIL`, `SAND`, `ROCK`, `REEF`).
- **Reactive `AppState` (`public/src/ui/AppState.js`):**
  - Validated properties: `activeBiomeId` (default `'FOREST'`, resets `activeSpeciesId` to biome's first species), `activeSpeciesId` (default `'forest_pioneer'`), `activeTool` (default `'SEED'`), `isPaused` (`false`), `showHeatmap` (`false`), `growthSpeed` (`[0.25, 2.0]`, default `1.0`), `tropismStrength` (`[0.0, 1.0]`, default `0.5`), `nutrientAvailability` (`[0.0, 1.0]`, default `0.7`).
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

    Note over SE: Step 1 — Advance Environmental Physics
    SE->>EG: update(tickDt, appState)
    Note right of EG: Double-buffer von Neumann diffusion<br/>+ substrate nutrient regeneration

    Note over SE: Step 2 — Capture Read-Only Snapshot
    SE->>EG: createSnapshot()
    EG-->>SE: frozen facade { cols, rows, cell, biomeId, readCell, readAtPixel }

    loop For each plant where plant.alive && plant.growing
        Note over SE,PL: Step 3 — Propose Growth Segments (No Live Grid Access)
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
                alt CORAL_REEF in WATER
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

        Note over SE,TR: Step 5 — Commit State, Incremental Geometry & Opacity
        SE->>PL: commitProposals({ accepted, rejected })
        opt accepted.length > 0
            SE->>TR: buildGeometry(plant, accepted)
            Note right of TR: Incrementally draws only new segments<br/>onto cached 960x600 plantLayer
            loop For each non-root accepted segment
                SE->>EG: addOpacity(x1, y1, x2, y2, min(1, segmentOpacity + width * 0.02))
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

### 4.1 Open L-System Parametric Rewriting & Dual Apex Lifecycle

Each `PlantInstance` (`public/src/lsystem/LSystemEngine.js`) models an environment-sensitive parametric Open L-System using an explicit list of growing apices rather than full string re-interpretation from scratch every frame:

- **Dual Initial Apices:**
  - Aerial/marine shoot apex `'A'`: spawned at `(x, y)`, initial heading $\alpha_0 = -\frac{\pi}{2}$ (upward in canvas coordinates where $+y$ points down), `depth = 0`, `kind = 'shoot'`, `state = 'ACTIVE'`.
  - Root apex `'R'`: spawned when `maxRootDepth > 0`, initial heading $\alpha_0 = +\frac{\pi}{2}$ (downward), `depth = 0`, `kind = 'root'`, `state = 'ACTIVE'`.
- **Shared Energy Pool:** Starts at $E_0 = 0.5$ and is clamped to $E \in [0, 1.5]$ (`addEnergy`). Root segments recharge the reserve by $+1.2 \times \text{taken}$; accepted segments deduct `energyCost`.
- **Deterministic Branching & Stack Semantics (`[` `]`):**
  - Each plant initializes a Linear Congruential Generator (LCG): $s_{n+1} = (1664525 \cdot s_n + 1013904223) \bmod 2^{32}$.
  - When a non-terminal segment is accepted and $\text{rand}() < \text{branchProb}$ (with `moduleCount < MAX_MODULES_PER_PLANT`), a pushed child apex `id + '['` is spawned at $(x_2, y_2)$ with heading $\alpha + \theta$, while the parent apex continues at heading $\alpha - 0.5\theta$ (where $\theta = \text{angle} \cdot \frac{\pi}{180}$).
- **Segment Tapering:**
  $$w = \max\!\left(1,\; w_{\text{base}} - 0.45 \cdot \text{depth}\right), \quad w_{\text{base}} = \begin{cases} 2.2 & \text{if root} \\ 4.2 & \text{if shoot with } \text{maxDepth} \\ 3.5 & \text{otherwise} \end{cases}$$
- **Apex & Plant Lifecycle States:**
  1. `ACTIVE`: `depth < maxDepth`, `cooldown === 0`, sufficient light ($L \ge L_{\min}$ for shoots), and sufficient energy ($E \ge 0.5 \cdot c_{\text{energy}}$). Proposes a segment of length `segmentLength`.
  2. `DORMANT` (**Reversible**): Triggered when `!isRoot && light < minLight` (emits `dormantShade`) or `energy < energyCost * 0.5` (emits `dormantNutrients`). Remains in `this.apices` and re-evaluates every tick; as soon as light returns (e.g., rotating the sun via `VECTOR`) or energy rises (e.g., fertilizing soil), the apex transitions back to `ACTIVE` and emits `awake`.
  3. `BLOCKED`: Any proposal rejected by `_validateSegment()` (`oob`, `rock`, `surfaced`, `obstacle`, `buried`, `starved`) sets `apex.depth = Infinity`, removing the apex from `this.apices` and emitting `blocked`.
  4. `MATURED`: Triggered when `age > CONFIG.MAX_PLANT_AGE` (`60`), `moduleCount >= CONFIG.MAX_MODULES_PER_PLANT` (`1500`), or `this.apices.length === 0`. Sets `plant.growing = false` (while `plant.alive` stays `true` so geometry remains in the scene) and emits `matured`.

### 4.2 Tropism Steering Equations

All angular updates use shortest-arc interpolation:
$$\text{steer}(\alpha_{\text{from}}, \alpha_{\text{to}}, t) = \alpha_{\text{from}} + \operatorname{normAngle}(\alpha_{\text{to}} - \alpha_{\text{from}}) \cdot t$$
where $\operatorname{normAngle}(\phi) \in (-\pi, \pi]$. Before proposing a segment, each active apex steers toward its biome-appropriate desired angle $\alpha_{\text{desired}}$ with effective turning gain $t_{\text{turn}} = 0.5 \cdot \text{tropismStrength}$:
$$\alpha_{\text{next}} = \operatorname{normAngle}\!\big(\text{steer}(\alpha, \alpha_{\text{desired}}, 0.5 \cdot \text{tropismStrength})\big)$$

1. **Terrestrial Shoot Phototropism (`flowAlignment === 'none'`):**
   - Source bearing opposite to incident sun vector:
     $$\alpha_{\text{sun}} = \operatorname{atan2}(-d_y, -d_x)$$
   - Lateral brightness sampling at distance $r_p = 1.5 \cdot \text{segLen}$ along left ($\alpha - 0.6\text{ rad}$) and right ($\alpha + 0.6\text{ rad}$) probes yields intensities $L_L$ and $L_R$:
     $$\delta_{\text{lat}} = \begin{cases} +0.4 & \text{if } L_R - L_L > 0.02 \\ -0.4 & \text{if } L_L - L_R > 0.02 \\ 0 & \text{otherwise} \end{cases}$$
   - Combined phototropic target:
     $$\alpha_{\text{desired}} = \operatorname{normAngle}\!\big(\text{steer}(\alpha_{\text{sun}}, \alpha + \delta_{\text{lat}}, 0.35)\big)$$

2. **Marine Current Alignment (`CORAL_REEF`):**
   Let $\mathbf{f} = (f_x, f_y)$ be the water cell flow vector at the apex. If $\|\mathbf{f}\| \le 0.01$, $\alpha_{\text{desired}} = -\frac{\pi}{2}$. Otherwise:
   - **Perpendicular (`coral_fan`):** Computes the two orthogonal normals $\mathbf{n}_1 = (-f_y, f_x)$ and $\mathbf{n}_2 = (f_y, -f_x)$, selects the upward-facing normal $\mathbf{n}_{\text{up}} = \arg\min_{\mathbf{n} \in \{\mathbf{n}_1, \mathbf{n}_2\}} n_y$, and returns $\alpha_{\text{desired}} = \operatorname{atan2}(n_{\text{up},y}, n_{\text{up},x})$.
   - **Oblique (`coral_branch`):** Blends $60\%$ upward ($-\frac{\pi}{2}$) and $40\%$ downstream current ($\alpha_{\text{flow}} = \operatorname{atan2}(f_y, f_x)$):
     $$\alpha_{\text{desired}} = \text{steer}\!\left(-\frac{\pi}{2},\; \alpha_{\text{flow}},\; 0.4\right)$$

3. **Root Chemotropism + Gravitropism (`isRoot === true`):**
   - Evaluates 3 forward probe rays at distance $d_{\text{ahead}} = \max(2.2 \cdot \text{segLen},\; 2.5 \cdot \text{CELL\_SIZE})$ around straight downward ($\frac{\pi}{2}$) with lateral spread $s = 0.85\text{ rad}$:
     $$\theta_k \in \left\{\frac{\pi}{2} - 0.85,\; \frac{\pi}{2},\; \frac{\pi}{2} + 0.85\right\}$$
   - Each sample reads cell nutrient concentration $N(\theta_k)$, with a gravitropic tie-breaker $+0.02$ added to the center ray ($\theta = \frac{\pi}{2}$).
   - If the maximum weighted score $\le 0.021$, falls back to pure gravitropism ($\alpha_{\text{desired}} = \frac{\pi}{2}$); otherwise steers toward $\arg\max_{\theta_k} w(\theta_k)$.

### 4.3 2D Environmental Grid Physics (`EnvironmentGrid`)

- **Grid Geometry:** `96 × 60 = 5,760` cells (`CELL_SIZE = 10px`), stored row-major at `index = cy * 96 + cx`. The substrate horizon begins at `soilStartRow = rows - 12 = 48` ($y = 480\text{px}$).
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
  - Let horizontal ray slope be $m = d_x / d_y$. Row $y = 0$ receives $L(x, 0) = \mathbb{1}[\neg\text{obstacle}]$. For each row $y = 1 \dots 59$, the upstream ray intersection at row $y - 1$ is $x_{\text{src}} = x - m$, with integer base $x_0 = \lfloor x_{\text{src}} \rfloor$ and fractional weight $f = x_{\text{src}} - x_0$:
    $$L_{\text{in}} = (1 - f)\,L(x_0, y-1) + f\,L(x_0 + 1, y-1)$$
    $$O_{\text{up}} = (1 - f)\,O(x_0, y-1) + f\,O(x_0 + 1, y-1)$$
    $$L(x, y) = \begin{cases} 0 & \text{if obstacle} \\ 0.6 \cdot L_{\text{in}} \cdot (1 - \min(1, O_{\text{up}})) & \text{if anchorable substrate} \\ L_{\text{in}} \cdot (1 - \min(1, O_{\text{up}})) & \text{otherwise} \end{cases}$$
- **Deterministic Pixel-Art Substrate Textures (`_cellHash`):**
  - `EnvironmentGrid._cellHash(cx, cy, salt)` computes a pure 32-bit integer avalanche hash returning $[0, 1)$ without calling `Math.random()`. This guarantees flicker-free soil pebbles (`salt = 11`), reef shells/speckles (`salt = 23`), and sandstone strata/gravel (`salt = 47`) across frames.

---

## 5. Backend API & Data Persistence Specification

### 5.1 Request Flow & Graceful Degradation

```mermaid
flowchart TD
    UI["Frontend Startup (sketch.js)"] --> PROBE["ApiClient.checkHealth()<br/>GET /api/health (2.5s timeout)"]

    PROBE -- "Network Error / 404<br/>(Static Server)" --> OFFLINE["Offline Mode<br/>isAvailable = false<br/>Gallery & AI buttons disabled<br/>100% Simulation + JSON + #scene= Active"]

    PROBE -- "200 OK" --> CHECK{"Inspect Flags"}
    CHECK -- "dbConfigured: false" --> NODB["Gallery Buttons Disabled<br/>(Endpoints return HTTP 503)"]
    CHECK -- "dbConfigured: true" --> DBOK["Community Gallery Enabled<br/>GET/POST /api/terrariums<br/>GET /api/terrariums/[id]"]

    CHECK -- "features.aiSpecies: false" --> NOAI["AI Species Button Disabled<br/>(Endpoint returns HTTP 503)"]
    CHECK -- "features.aiSpecies: true" --> AIOK["AI Species Lab Enabled<br/>POST /api/generate-species"]

    AIOK --> RL["Rate Limit (6/60s)"] --> ZOD1["GenerateSpeciesSchema"]
    ZOD1 --> LLM{"GEMINI_API_KEY?"}
    LLM -- "Yes" --> GEM["Gemini 2.5 Flash (15s timeout)"]
    GEM -- "Error + OPENAI_API_KEY" --> OAI["OpenAI Fallback (gpt-4o-mini)"]
    LLM -- "No (OPENAI_API_KEY)" --> OAI
    GEM & OAI --> SAN["sanitizeSpeciesPreset() + SpeciesPresetSchema"]
    SAN --> RESP["200 OK { species: { id: 'custom_*', ... } }"]
```

### 5.2 Endpoint Reference

| Method & Route | File | Rate Limit | Request / Query | Success Response | Error Codes |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `GET /api/health` | [`api/health.js`](../api/health.js) | None | — | `200` (`Cache-Control: no-store`): `{ ok, service, dbConfigured, features: { gallery, aiSpecies }, time }` | `405` (non-GET) |
| `GET /api/terrariums` | [`api/terrariums/index.js`](../api/terrariums/index.js) | None | `?biome=ALL\|FOREST\|CORAL_REEF\|ARID_CAVE` (default `ALL`), `?limit=1..50` (default `24`) | `200`: `{ items: [{ id, title, author, biomeId, thumbnail, createdAt }] }` *(omits `scene_data`)* | `405`, `500`, `503` (no `DATABASE_URL`) |
| `POST /api/terrariums` | [`api/terrariums/index.js`](../api/terrariums/index.js) | `10 req / 60s` per IP | JSON body: `{ title, author?, biomeId, sceneData, thumbnail? }` validated by `CreateTerrariumSchema` | `201`: `{ id, title, author, biomeId, createdAt }` (`id = nanoid(10)`) | `400` (Zod details), `405`, `429` (`Retry-After`), `500`, `503` |
| `GET /api/terrariums/[id]` | [`api/terrariums/[id].js`](../api/terrariums/%5Bid%5D.js) | None | Path param `id` matching `/^[A-Za-z0-9_-]{6,16}$/` | `200`: `{ id, title, author, biomeId, sceneData, thumbnail, createdAt }` | `400` (invalid ID), `404` (not found), `405`, `500`, `503` |
| `POST /api/generate-species` | [`api/generate-species.js`](../api/generate-species.js) | `6 req / 60s` per IP | JSON body: `{ prompt, biomeId }` validated by `GenerateSpeciesSchema` | `200`: `{ species: { id: "custom_<6>", biomeId, ...SpeciesPreset } }` | `400`, `405`, `429` (`Retry-After`), `502` (LLM failure), `503` (no API keys) |

> **Per-IP Rate Limiting (`api/_lib/rateLimit.js`):** Extracts client IP from `x-forwarded-for` (first hop), `x-real-ip`, or `req.socket.remoteAddress`, stores fixed-window counters in a module-scoped `Map` with opportunistic eviction above `5,000` entries, and exposes `resetRateLimitForTest()` for deterministic testing.

### 5.3 Neon PostgreSQL Schema (`api/_lib/db.js`)

`ensureSchema()` caches its DDL promise per serverless cold start (clearing the cache on failure to allow retries) and executes idempotently:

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
```

### 5.4 Zod v1 Contract Limits & AI Clamping Bounds (`api/_lib/validators.js`)

**Terrarium Payload Limits (`LIMITS` & `CreateTerrariumSchema`):**
- `title`: trimmed string, `1..60` chars.
- `author`: optional trimmed string, max `40` chars, defaults to `'Anónimo'`.
- `biomeId`: `'FOREST' | 'CORAL_REEF' | 'ARID_CAVE'`.
- `sceneData`: `version: 1`, `seeds` array max `50`, `customSpecies` optional array max `16`, total UTF-8 JSON size `<= 35,840` bytes (`35 KB`).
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
