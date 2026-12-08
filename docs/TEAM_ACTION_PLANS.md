# Team Action Plans & Parallel Sprint Contracts — Terrario Vivo

This document defines the **4-developer work breakdown** for transforming **Terrario Vivo** from its v3.2 baseline into a responsive, deeply adaptive Open L-System laboratory.

Related docs: [`README.md`](../README.md) · [`docs/ARCHITECTURE.md`](./ARCHITECTURE.md) · [`docs/ECOSYSTEMS_AND_SPECIES.md`](./ECOSYSTEMS_AND_SPECIES.md) · [`docs/UX_AND_LSYSTEM_AUDIT.md`](./UX_AND_LSYSTEM_AUDIT.md) · [`docs/AUDIT_RUBRIC_AND_ROADMAP.md`](./AUDIT_RUBRIC_AND_ROADMAP.md)

---

## 0. Non-Negotiable Architecture & Ownership Rules

Before starting work on any branch, every team member must observe these workspace invariants:

1. **Zero-Build Static Frontend:** Vanilla ES6+ classic `<script defer>` files in [`public/`](../public/) with `p5.js` v1.11.3. Never introduce bundlers (`vite`, `webpack`) or new frontend npm dependencies.
2. **Preserve `public/index.html` Script Order:** Keep all 13 `<script defer>` tags in exact dependency order (verified by [`test/verify_redesign.cjs`](../test/verify_redesign.cjs) `[R6]`).
3. **Preserve `@owner` Headers & CI Parity:** Existing files carry historical `@owner` tags (`Ángel`, `Nicolas`, `Ariadna`, `Deivid`) checked by [`test/verify_redesign.cjs`](../test/verify_redesign.cjs) `[R6]`. **Do not remove or alter `@owner` headers** unless the team explicitly updates `[R6]` together upon branch hand-off.
   - *Active Sprint Transition Note:* **Ángel** maintains the shared physics/brush contracts in [`EnvironmentGrid.js`](../public/src/environment/EnvironmentGrid.js) and [`BrushTool.js`](../public/src/environment/BrushTool.js) (preserving historical `@owner Deivid` headers), while **Farid** leads the frontend/CSS redesign on [`public/style.css`](../public/style.css) and coordinates responsive hooks jointly with **Ariadna** and **Ángel**.
4. **Language Split:** End-user UI text, tooltips, modals, and toasts in **Spanish**; all code comments, JSDoc blocks, and `.md` docs **100% in English**.
5. **Local Full-Stack + AI Ready:** Use `npm run dev` (`scripts/dev-server.mjs`) so **AI Species Lab** (`POST /api/generate-species`) and **Gallery** (`/api/terrariums`) run locally using `.env.local` / `.env` (or `npm run dev:ai-mock` when working offline without API keys).
6. **Mandatory Pre-PR Verification:**
   ```bash
   for f in $(find public/src public/sketch.js api scripts test -name '*.js' -o -name '*.mjs' -o -name '*.cjs'); do node --check "$f" || exit 1; done && npm test
   ```

---

## 1. Developer Ownership Matrix (4-Developer Split)

| Developer | Branch | Primary Scope | Mission in This Iteration |
| :--- | :--- | :--- | :--- |
| **Ángel** | `main` (`feat/angel-core`) | Core, API, Local Dev Server, Physics & Brush Contracts | ✅ **Completed:** Local AI runtime, direct solar-angle/diurnal physics, wind/current & canopy-density snapshots, pruning & obstacle-eraser hooks, responsive pointer scaling, CPU benchmarks, hybrid short `?s=` scene links (`api/scenes.js`, `b2.` codec), and deterministic chronological replay. |
| **Nicolas** | `main` (`feat/nicolas-lsystems`) | `Ecosystems.js`, `LSystemEngine.js`, `TurtleRenderer.js` | ✅ **Integrated on `main`:** Hormonal auxin apical dominance (`INHIBITED` buds), crown shyness, `pruneBranch` + `TurtleRenderer.rebuildAll` regrowth, dynamic wind/current foliage sway, seasonal leaf senescence & nutrient recycling, and `[5]`/`[P]` scissors icon (`tool_scissors.png`). *(Remaining backlog: seed dispersal & AI trait craft polish; `feat/no-nutrientes` kept as independent variant).* |
| **Ariadna** | `main` (`feat/ariadna-ui`) | `AppState.js`, `UIManager.js`, `ParticleSystem.js` | ✅ **Integrated on `main`:** Interactive Sun Compass (`0°–180°`), diurnal & `0°–360°` wind/current controls, climate presets, Pruning Brush UI & particles (`emitPruneEffect`), clickable Plant Biological Inspector (`ACTIVE` / `DORMANT` / `INHIBITED`), 3 Guided Ecological Challenges (`emitConfetti`), `1440×600` PNG export, and modal ARIA/focus polish. |
| **Farid** | `main` (`exp/farid-pixel-hud`) | `public/style.css`, `public/assets/`, & responsive DOM/pointer coordination | ✅ **Delivered on `main` (PR #1):** `1440×600` (`144×60`) wide world (`_decorScaleX()`), fluid `2.4:1` canvas scaling, 3-tier responsive layout, `[F]` fullscreen mode, mobile landscape-rotate prompt, and official Pixel-Art Game HUD. |

---

## 2. Ángel (`feat/angel-core`) — Mandatory P0 Core & Environmental Contracts

Ángel owns **everything needed immediately** so UI/botanical/responsive work across the other three branches rests on stable interfaces without merge collisions.

### Completed in Baseline Handoff
- Created zero-dependency [`scripts/dev-server.mjs`](../scripts/dev-server.mjs) loading `.env` and `.env.local` (`process.env` > `.env.local` > `.env`), serving `public/`, routing `/api/*` directly to `api/*.js`, and supporting optional offline `LOCAL_AI_MOCK=1`.
- Wired `npm run dev`, `npm run dev:ai-mock`, and `npm test` in [`package.json`](../package.json), updated [`.env.example`](../.env.example), and added [`test/run_local_dev.cjs`](../test/run_local_dev.cjs) (`21 / 21 PASS` at baseline; expanded to `23 / 23 PASS` with `/api/scenes`).

### Completed in `feat/angel-core` & Hybrid Sharing Follow-Ups (On `main`)
All five P0 action items plus the hybrid short-link & deterministic replay architecture are implemented and verified (`test/benchmark_angel.cjs`: `89 / 89 PASS`; full suite `851 / 851 PASS`). With `diurnalEnabled = false` and no calls to the new APIs, an 80-tick `canopy_competition` run is bit-identical to the previous pipeline, and the pre-existing grid fingerprint matches `main`.

- ✅ **1. Sun angle & diurnal cycle:** `setLightAngleDeg` / `getLightAngleDeg`, `setIncidentLight`, `AppState.{diurnalEnabled, solarTime, diurnalSpeed}`, `SimulationEngine._advanceDiurnal` (recomputes light only on 2° steps, ≤ `181` passes per simulated day; night floor `0.35`).
- ✅ **2. Wind & canopy snapshot:** `setWindVector` / `getWindVector`, snapshot `{ windX, windY, lightAngleDeg }`, `readCanopyDensity(px, py)` over a fixed `5×5` window.
- ✅ **3. Pruning & rock eraser:** `CONFIG.TOOLS.PRUNE`, `simEngine.pruneAt()`, `BrushTool` PRUNE + scissor reticle, `paintObstacle(cx, cy, false)` restores the original substrate.
- ✅ **4. Responsive pointer mapping:** `_toLogicalCoords()` in `sketch.js` for press/drag/release, cursor and Cell Probe (scaled dynamically to `CONFIG.CANVAS_WIDTH × CONFIG.CANVAS_HEIGHT`).
- ✅ **5. Benchmark & API:** 50 `forest_canopy` trees (`6,555` segments on `1440×600`): `runTick(0.25)` averages `~2.4–3.9 ms` during the growth burst (tight near the `4 ms` cap due to `+50%` wider grid) and `~0.2–0.5 ms` at steady state. Gallery `GET /api/terrariums?offset=` + `nextOffset` + `Server-Timing` header, identical through `scripts/dev-server.mjs`.
- ✅ **6. Hybrid Short Scene Links (`?s=`) & Deterministic Chronological Replay:** `api/scenes.js` (`shared_scenes` table, SHA-256 deduplicated `?s=<nanoid(8)>`), `EnvironmentGrid.exportOverrides()` baseline-diffing + rectangle compaction, `UIManager` `b2.`/`z2.`/`z1.` binary/LZ77 codecs, `LSystemEngine.resetSequence()`, and `SimulationEngine` chronological `bornTick` / `tickCount` / `appParams` / `events` replay.

### Concrete Action Plan
1. **Direct Solar Azimuth/Angle & Diurnal Cycle Physics (`EnvironmentGrid.js`, `SimulationEngine.js`, `AppState.js`):**
   - Implement `envGrid.setLightAngleDeg(deg)` and `envGrid.getLightAngleDeg()` (`0°` East low morning $\rightarrow$ `90°` overhead zenith $\rightarrow$ `180°` West evening, keeping downward bias bounded safely for `recomputeLight()`).
   - Keep `BrushTool`'s `VECTOR` drag synchronized cleanly so dragging `VECTOR` updates angular telemetry read by Ariadna's Sun Compass.
   - Add diurnal state hooks in `AppState` (`diurnalEnabled`, `solarTime` `[0..1]`, optional `diurnalSpeed`) and step solar progression deterministically inside `SimulationEngine.runTick()` — recomputing `envGrid.recomputeLight()` **only** when quantized sun angle changes by `>= 2°` to protect FPS.
   - Ensure biological night attenuates incident `light` globally so diurnal respiration and dormant buds behave coherently without zeroing ambient terrain readability.
2. **Wind / Marine Flow Field & Canopy Neighbor Density Snapshot (`EnvironmentGrid.js`):**
   - Extend water flow vectors cleanly with atmospheric `windX` / `windY` (in `FOREST` / `ARID_CAVE`) and expose normalized `{ windX, windY, lightAngleDeg }` in `envGrid.createSnapshot()`.
   - Add an `O(1)` neighborhood canopy lookup on snapshots (`readCanopyDensity(px, py)` or neighbor `opacity` check) derived from accumulated `opacity` so Nicolas's Crown Shyness algorithm never loops linearly across all `this.plants`.
3. **Interactive Pruning & Obstacle Erasure Contracts (`config.js`, `SimulationEngine.js`, `BrushTool.js`):**
   - Add `PRUNE: 'PRUNE'` to `CONFIG.TOOLS` safely (verify zero breakage in existing enum checks).
   - Implement `simEngine.pruneAt(px, py, radius)` returning `{ prunedCount, cutSegments, freedNutrients }` — severing targeted aerial segments from matching plants, subtracting pruned canopy opacity, immediately invoking `envGrid.recomputeLight()` to awaken shaded understory plants, and firing `turtleRenderer.rebuildAll(this.plants)` implemented by Nicolas (engine falls back to `clearLayer()` + `buildGeometry()` replay until it exists).
   - Support erasing rocks cleanly in `BrushTool` / `EnvironmentGrid.paintObstacle(cx, cy, false)` (e.g., Shift+Click or right-click toggle on `OBSTACLE`, plus recomputing light).
4. **Responsive Pointer Coordinate Mapping (`sketch.js` joint contract with Farid):**
   - Replace raw `mouseX` / `mouseY` canvas checks in [`public/sketch.js`](../public/sketch.js) with a display-to-logical scaling mapper (`(clientX - rect.left) * (CONFIG.CANVAS_WIDTH / rect.width)`) using `canvasEl.getBoundingClientRect()`. This guarantees pixel-accurate `SEED`, `OBSTACLE`, `FERTILIZER`, `PRUNE`, `VECTOR`, and Cell Probe sampling when Farid scales `#canvas-root` CSS dimensions on laptops, tablets, and phones.
5. **Performance Stress Benchmark & Production Resilience (`test/` & `api/`):**
   - Add a headless CPU benchmark verifying `SimulationEngine.runTick(0.25) < 4 ms` under `50` simultaneous mature plants (`> 5,000` segments).
   - Audit `api/terrariums/index.js` for optional cursor pagination (`?cursor=`) and structured latency logging.

### Creative Freedom & Optional Exploration
- Prototype a **soil moisture / water-table field** alongside `nutrients` (especially illuminating in `ARID_CAVE` oasis simulations).
- Add one-click weather override hooks (`setWeatherProfile('rain' | 'drought' | 'gale' | 'normal')`) adjusting regeneration, ambient light, and wind intensity cleanly from the engine side.

---

## 3. Nicolas (`feat/nicolas-lsystems`) — Adaptive Open L-System Physiology & Botanical Immersion

Nicolas elevates the biological intelligence and living visual fidelity of [`Ecosystems.js`](../public/src/lsystem/Ecosystems.js), [`LSystemEngine.js`](../public/src/lsystem/LSystemEngine.js), and [`TurtleRenderer.js`](../public/src/lsystem/TurtleRenderer.js).

### Concrete Action Plan
1. **Hormonal Auxin & Apical Dominance (`LSystemEngine.js`):**
   - Model an internal `auxinSignal` (highest near active primary terminal shoots, decaying smoothly down branch orders).
   - Suppress excessive secondary lateral branching while dominant upper apices are actively growing; when an upper apex matures, stalls in shade, or gets cut by `pruneAt()`, release suppressed axillary buds into `ACTIVE` regrowth so the plant fills laterally (realistic bonsai / canopy-gap recovery).
2. **Crown Shyness (*Timidez del Dosel*) (`LSystemEngine.js`):**
   - Before proposing high-order crown segments (`depth >= 3` on canopy species), inspect Ángel's snapshot light & local canopy density (`left`/`right` probes). When adjacent tree foliage crowds the shoot's path, steer away toward brighter light channels or pause extension cleanly so neighboring crowns preserve natural gaps instead of muddling together.
3. **Pruned Subtree Cascade & Selective Canvas Sync (`LSystemEngine.js`, `TurtleRenderer.js`):**
   - Store parent/child linkage on committed segment nodes (`id` / `parentSegId`) so when `simEngine.pruneAt()` cuts a segment, the entire descendant branch subtree + associated terminal/child apices detach cleanly (with cut nutrients/energy rebalanced to remaining stems).
   - Expose `turtleRenderer.rebuildAll(plants)` used **exclusively** on discrete prune/reset events while keeping normal `drawAll()` strictly `O(1)` blitting `plantLayer` + dynamic overlays.
4. **Dynamic Wind Sway Overlay & Seasonal Leaf Senescence (`TurtleRenderer.js`, `LSystemEngine.js`):**
   - Without rebuilding `plantLayer`, overlay tiny swaying foliage tufts / polyp tips / fern fronds driven by `millis()` + snapshot `(windX, windY)` / `(flowX, flowY)` on live outer nodes (`depth >= maxDepth - 1`), giving the ecosystem unmistakable continuous motion at `>= 55–60 FPS`.
   - Model leaf age / prolonged stress senescence: aging clusters shift gradually toward autumn amber/ochre and detach onto soil (emitting humus nutrient pockets when coordinated with `SimulationEngine`).
5. **Multi-Generational Seed Dispersal & AI Trait Craft (`Ecosystems.js`, `TurtleRenderer.js`):**
   - Allow mature, energy-surplus plants (`!growing`, `energy > 0.9`) to occasionally shed a wind- or current-borne seed toward open unoccupied surface cells (strictly capped below `CONFIG.MAX_PLANTS`).
   - Polish `custom_*` AI species heuristics in `TurtleRenderer` so exotic AI prompts (vines, weeping willows, spiral cacti, candelabra corals) always render distinctly and accurately match the Grammar Inspector.

### Creative Freedom & Optional Exploration
- Experiment with **rock-climbing tendrils** (`arid_lichen` or custom vine rules detecting vertical `OBSTACLE` columns and scaling upward).
- Add **nocturnal bioluminescence** accents on `CORAL_REEF` polyps when Ángel's diurnal clock enters deep twilight/night.

---

## 4. Ariadna (`feat/ariadna-ui`) — Direct Environmental Controls & Pedagogical Laboratory UX

Ariadna transforms passive sliders into an intuitive scientific workbench across [`AppState.js`](../public/src/ui/AppState.js), [`UIManager.js`](../public/src/ui/UIManager.js), and [`ParticleSystem.js`](../public/src/ui/ParticleSystem.js).

### Concrete Action Plan
1. **Interactive Sun Compass & Azimuth Dial Widget (`UIManager.js`, `AppState.js`):**
   - Replace guesswork in `VECTOR` sun rotation with an interactive Neo-Brutalist **Sun Compass / Sky Arc Dial** inside the `Control` tab (and/or compact quick pill).
   - Supports pointer & touch dragging (`0°–180°` arc), displays live numeric readout (e.g. `42° Este`, `90° Cenit`, `138° Oeste`), and stays strictly synchronized two-way whenever the user drags `VECTOR` on canvas.
   - Add a crisp toggle (`☀️ Ciclo Diurno`) + speed selector wired to Ángel's diurnal simulation hook.
2. **Wind/Current Control, Climate Presets & Pruning Brush UI (`UIManager.js`, `ParticleSystem.js`):**
   - Add an intuitive **Viento / Corriente** slider or directional toggle alongside 1-click meteorological presets (*Lluvia Fértil*, *Sequía*, *Brisa Marina*).
   - Wire the `✂️ Podar` (`PRUNE`) brush button into both `#quick-bar` and the `Pinceles` card, bind shortcut `[5]` / `[P]`, show an interactive scissor reticle in coordination with `BrushTool`, and emit crisp falling-leaf/spark particles in `ParticleSystem.js` upon cuts.
3. **Clickable Plant Biological Inspector (`UIManager.js`, `AppState.js`):**
   - Clicking an existing plant while inspecting (e.g., Shift+Click or dedicated `🔍 Inspeccionar` mode, avoiding conflict with planting/painting) selects `selectedPlantId` and displays a live card: species badge, age in ticks, **Root-to-Shoot Ratio**, energy balance (**Root Pumping + Photosynthesis vs. Metabolism**), active vs. dormant/auxin-inhibited buds, and rule expansion trace.
4. **Guided Ecological Challenges & High-Res Export (`UIManager.js`):**
   - Add an optional *Retos* strip/drawer featuring 3 concrete interactive goals (*Helecho bajo Dosel*, *Oasis Subterráneo*, *Arrecife en Equilibrio*) that auto-evaluate simulation telemetry and trigger celebratory confetti particles + toast on completion.
   - Add a `📸 Guardar PNG` button capturing the full `1440×600` canvas cleanly for lab reports, plus full modal accessibility (`aria-modal`, `role="dialog"`, focus trapping, `aria-label` on icon buttons).

### Creative Freedom & Optional Exploration
- Prototype a **Live Genetic Grammar Sandbox** allowing users to tweak `angle`, `branchProb`, or `axiom`/`rules` directly in the Inspector card to spawn mutated variants without calling an LLM.
- Add interactive hover explanations connecting **Tropism -> L-System Symbol -> Visual Morphogenesis**.

---

## 5. Farid (`main` via PR #1 `exp/farid-pixel-hud`) — Pixel-Art HUD, Wide World & Multi-Device Responsiveness

Farid delivered the `1440×600` wide-world expansion, multi-device responsive layout, fullscreen mode, and official Pixel-Art Game HUD on `main` (PR #1), keeping all `UIManager.refs.*` hooks and `public/index.html` untouched.

### Delivered on `main`
- ✅ **Wide World (`1440×600` / `144×60` cells):** Updated [`public/src/config.js`](../public/src/config.js) (`2.4:1` aspect ratio), added `_decorScaleX()` in [`EnvironmentGrid.js`](../public/src/environment/EnvironmentGrid.js) so backdrop hills/reefs/dunes scale cleanly without altering physics, and updated [`test/benchmark_angel.cjs`](../test/benchmark_angel.cjs) to read `CONFIG` dynamically.
- ✅ **Fluid Responsive Layout & Touch Ergonomics:** `_syncCanvasCssVars()` + 3-tier breakpoints in [`public/style.css`](../public/style.css) (desktop, tablet, phone) with `touch-action: none` on canvas and `_setupRotatePrompt()` asking portrait mobile users to rotate to landscape.
- ✅ **Fullscreen Mode (`[F]`):** `_setupTheaterMode()` / `_toggleNativeFullscreen()` in [`public/sketch.js`](../public/sketch.js).
- ✅ **Official Pixel-Art Game HUD (`body.pixel-hud`):** Top simulation controls, bottom inventory hotbar `1–4`, round Heatmap button, collapsible wood/paper side panel with hanging biome sign and species slots (`public/assets/{fonts,icons,ui}` with Silkscreen & Pixelify Sans OFL licenses).

---

## 6. Shared Cross-Branch Integration Contracts

### 6.1 Final Signatures Delivered on `main` (`Ángel` & `Farid`)

**`EnvironmentGrid` (`envGrid`)**
- `setLightAngleDeg(deg) -> number` — clamps to `[0, 180]` (`0` East/sunrise, `90` zenith, `180` West/sunset), ignores non-finite input, recomputes light immediately, returns the applied angle. Ray vector: `dy = max(0.15, sin θ)`, `dx = -sign(cos θ)·sqrt(1 - dy²)`.
- `getLightAngleDeg() -> number` — the nominal angle; also refreshed by `setLightDirection()` (VECTOR drag, imports) as `atan2(dy, -dx)`.
- `static EnvironmentGrid.vectorToAngleDeg(dx, dy) -> number`.
- `setIncidentLight(v)` / `getIncidentLight()` — top-edge sun intensity `[0, 1]` (default `1`); does not recompute by itself.
- `setWindVector(wx, wy)` / `getWindVector() -> { windX, windY }` — clamped to `[-1, 1]`; felt only by `AIR` cells.
- `paintObstacle(cx, cy, value = true) -> boolean` — `false` erases a rock and restores the row's original substrate; returns whether the cell changed. Callers batch `recomputeLight()`.
- `clearCanopyOpacity()` — zeroes plant-cast opacity on non-rock cells (used by the engine's prune rebuild).
- `exportOverrides()` adds the optional `wind: [wx, wy]` only when non-calm; `importOverrides()` treats a missing `wind` as calm.

**Snapshot (`envGrid.createSnapshot()`, frozen)**
- Top-level: `cols, rows, cell, biomeId, lightAngleDeg, incidentLight, windX, windY`.
- `readCell(cx, cy)` / `readAtPixel(px, py)` -> legacy fields + `{ windX, windY, lightAngleDeg }` (wind is `0` on substrate, rock, and water cells).
- `readCanopyDensity(px, py) -> number [0, 1]` — mean `opacity` of non-rock cells in the `(2·CANOPY_RADIUS_CELLS + 1)²` = `5×5` window; `0` outside the grid. Never touches `plants`. For Crown Shyness, probe left/right of the apex: `snapshot.readCanopyDensity(apex.x ± d, apex.y)`.

**`SimulationEngine` (`simEngine`)**
- `pruneAt(px, py, radius = CONFIG.PRUNE_RADIUS_PX /* 18 */) -> { prunedCount, cutSegments, freedNutrients }`; the last result is mirrored in `simEngine.lastPrune`.
  - Hit test: aerial segments with point-segment distance `<= radius + width / 2`. The collar segment starting exactly at `(plant.x, plant.y)` is never cut.
  - **Nicolas hook:** if `plant.pruneBranch(hitIndices, { x, y, radius })` exists, it is called instead of the fallback and must **remove the segments from `plant.segments` itself** and return the removed segment objects (array) or their count (number). `hitIndices` are indices into `plant.segments`.
  - Fallback cascade: removes each hit plus every segment whose `(x1, y1)` equals a removed tip `(x2, y2)` (exact float equality), drops shoot apices on removed tips or inside the cut radius, and decrements `moduleCount`.
  - Then (once per call): `rebuildCanopyOpacity()`, `envGrid.recomputeLight()`, litter `min(0.6, Σ 0.004·max(1, width))` split across the first substrate cell of three columns below the cut (`freedNutrients` reports what was actually added after the `[0, 1]` clamp), and `turtleRenderer.rebuildAll(plants)` if defined, else `clearLayer()` + `buildGeometry(plant, plant.segments)` for each plant.
- `rebuildCanopyOpacity()` — rebuilds opacity from all living plants' segments (identical to the incremental field; max diff `< 1e-9`).
- `getSolarState() -> { enabled, solarTime, angleDeg, incidentLight, isNight }` (Sun Compass / ambient tint).
- `static sunAngleForPhase(phaseDeg)`, `static incidentLightForPhase(phaseDeg)`, `static solarTimeForAngle(deg)`.

**`AppState` (minimal additions, Ariadna-owned file)**
- `diurnalEnabled: boolean` (default `false`), `solarTime: number` wrapping into `[0, 1)` (default `0.25`; `0` sunrise, `0.25` noon, `0.5` sunset, `0.75` midnight), `diurnalSpeed: number` `[0.25, 4]` (default `1` = `CONFIG.DIURNAL.DAY_SECONDS` = `60 s` per day). Each notifies its own key via `subscribe`; `solarTime` notifies on every tick while the cycle runs.
- While running, the engine adopts external sun edits (`setLightAngleDeg`, VECTOR drag) into `solarTime`, so the Sun Compass can just call `envGrid.setLightAngleDeg(deg)`. Enabling the cycle applies the current `solarTime` (`0.25` = noon by default).

**`CONFIG`**: `TOOLS.PRUNE = 'PRUNE'`, `DIURNAL = { DAY_SECONDS: 60, ANGLE_QUANTUM_DEG: 2, NIGHT_LIGHT_FLOOR: 0.35 }`, `CANOPY_RADIUS_CELLS = 2`, `PRUNE_RADIUS_PX = 18`.

**`BrushTool` (`brushTool`)**
- `onPointerDown(x, y, opts)`, `onPointerMove(x, y, opts)`, `apply(x, y, opts)`, `drawCursor(x, y, opts)` with `opts = { erase?: boolean }`; `brushTool.eraseMode = true` is a persistent eraser toggle for the UI. Erase is latched for the whole drag.
- PRUNE: click cuts; drag re-cuts after moving `PRUNE_RADIUS_PX / 2`; result in `brushTool.lastPruneResult`; calls the optional **`particleSystem.emitPruneEffect(x, y, result)`** (Ariadna) when `cutSegments > 0`.

**`sketch.js` (Farid / Ariadna)**
- `_toLogicalCoords(event, fallbackX, fallbackY, el = canvasEl) -> { x, y }` — `(clientX - rect.left) · CONFIG.CANVAS_WIDTH / rect.width`, same for Y (`1440×600`); supports `TouchEvent.changedTouches[0]`; falls back to p5 `mouseX/mouseY` when there is no measurable box. The hover cursor and Cell Probe use the last window `pointermove` position through the same mapper, so any CSS size or `transform: scale()` on the canvas stays pixel-accurate.
- Shift+click or right click on `OBSTACLE` erases rocks; the canvas context menu is suppressed.

**`ApiClient` / API & Hybrid Scene Sharing**
- `apiClient.listTerrariums(biome = 'ALL', { limit, offset } = {}) -> { ok, items, nextOffset }` (the old one-argument call is unchanged).
- `GET /api/terrariums?biome=&limit=1..50&offset=0..10000` -> `{ items, nextOffset }` (`null` on the last page) + `Server-Timing: db;dur=<ms>`.
- `apiClient.createSharedScene(sceneData)` / `apiClient.getSharedScene(id)` -> `POST /api/scenes` (`201` `{ id }` or `200` `{ id, deduplicated: true }`) & `GET /api/scenes?id=<id>` for short `?s=<nanoid(8)>` URLs, falling back offline to `UIManager.encodeScene` (`b2.`/`z2.`/`z1.`/#scene=).

**Known follow-ups for consumers**
- *Nicolas:* at night (`incidentLight = 0.35`), the existing shade self-prune rule in `PlantInstance.step()` (`depth >= max(4, maxDepth - 2)` and `segments > 45`) removes more inner canopy twigs than by day. Gate it on `snapshot.incidentLight` if that is undesired. Matured plants (`growing = false`) do not regrow after a prune until the auxin/regrowth work lands.
- *Nicolas:* a prune on the 50-tree / `6,555`-segment benchmark takes `~70–125 ms` headless, mostly the full `buildGeometry` replay. An optimized `rebuildAll` would help smooth PRUNE drags.

### 6.2 Contract Matrix

Agreeing on exact symbols prevents merge conflicts across the 4 branches:

| Shared Interface | Producer | Consumers | Signature / Contract |
| :--- | :--- | :--- | :--- |
| Sun angle & diurnal state | **Ángel** ✅ | **Ariadna**, **Nicolas** | `envGrid.setLightAngleDeg(deg)`, `envGrid.getLightAngleDeg()`, `appState.diurnalEnabled` / `solarTime` / `diurnalSpeed`, `simEngine.getSolarState()` |
| Snapshot fields (`wind`, `canopy`) | **Ángel** ✅ | **Nicolas** | `snapshot.readAtPixel(x, y)` includes `{ windX, windY, lightAngleDeg }`, `snapshot.readCanopyDensity(x, y)` |
| Pruning pipeline | **Ángel** (`simEngine`) ✅ | **Nicolas** (`LSystem`/`Renderer`), **Ariadna** (`UIManager`) | `CONFIG.TOOLS.PRUNE`, `simEngine.pruneAt(px, py, r)` $\rightarrow$ calls `plant.pruneBranch(hitIndices, { x, y, radius })` & `turtleRenderer.rebuildAll(plants)`; particles via `particleSystem.emitPruneEffect(x, y, result)` |
| Responsive canvas pointer scaling | **Ángel** (`sketch.js`) ✅ | **Farid** (`style.css`), **Ariadna** (`UIManager`) | `canvasEl.getBoundingClientRect()` linear scale from displayed CSS box to `CONFIG.CANVAS_WIDTH × CONFIG.CANVAS_HEIGHT` (`1440×600`) logical pixels |
| Hybrid short links & faithful replay | **Ángel** (`api/scenes.js`, `SimulationEngine`, `UIManager`) ✅ | **Ariadna**, **Nicolas** | `POST/GET /api/scenes` (`?s=<id>`), `UIManager.encodeScene`/`decodeScene` (`b2.`/`z2.`/`z1.`/plain), `LSystemEngine.resetSequence()`, `bornTick` / `tickCount` / `appParams` / `events` |
| Biome theme hook & mobile drawer state | **Ariadna** (`UIManager`) | **Farid** (`style.css`) | `document.body.dataset.biome = activeBiomeId`; `.hud-drawer-toggle` / `.hud-collapsed` classes |
