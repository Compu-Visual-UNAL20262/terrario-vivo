# Codebase Audit Rubric & Future Roadmap — Terrario Vivo

This document provides an **evidence-based traceability matrix**, a **reproducible multi-criteria technical audit rubric**, and the **per-branch calibration roadmap** for `Compu-Visual-UNAL20262/terrario-vivo`. Every status claim maps directly to real source files, method signatures, and automated Node.js verification suites.

Related documentation: [`README.md`](../README.md) · [`docs/ARCHITECTURE.md`](./ARCHITECTURE.md) · [`docs/ECOSYSTEMS_AND_SPECIES.md`](./ECOSYSTEMS_AND_SPECIES.md)

---

## 1. Codebase Implementation Audit Matrix

**Automated Verification Summary (Baseline Verified):**
- [`test/run.cjs`](../test/run.cjs): **20 / 20 PASS** (dual branching, shade dormancy & awakening, coral & arid tropisms, metrics consistency)
- [`test/run2.cjs`](../test/run2.cjs): **535 / 535 PASS** (prebuilt experiments, `#scene=` URL codec, Grammar Inspector, particle cap across 500 emissions, non-destructive dormancy render, deterministic `_cellHash`)
- [`test/run_api.cjs`](../test/run_api.cjs): **35 / 35 PASS** (Gallery CRUD, Zod validation, `503` without DB, `429` rate limit, `captureThumbnail`, `ApiClient` degradation, Gallery modal)
- [`test/run_ai.cjs`](../test/run_ai.cjs): **56 / 56 PASS** (AI sanitizer & adversarial clamping, `400`/`405`/`429`/`503`, custom species simulation & serialization round-trip, AI modal & Cell Probe)
- **Grand Total:** **646 / 646 passing assertions**, **0 failures**.

| Req ID | Domain | Requirement Description | Source File(s) & Key Class / Method Signatures | Automated Test Coverage | Status |
| :--- | :--- | :--- | :--- | :--- | :---: |
| **A1** | Architecture | Zero-build static frontend with strict 13-script load order, immutable `CONFIG`, and centralized DI root | [`public/index.html`](../public/index.html), [`public/src/config.js`](../public/src/config.js) (`deepFreeze`), [`public/sketch.js`](../public/sketch.js) (`setup`, `draw`) | [`test/harness.cjs`](../test/harness.cjs) (`bootSimWorld`) exercised across all 4 suites | **VERIFIED** |
| **A2** | Architecture | Reactive single-source-of-truth state store with clamped sliders and biome→species synchronization | [`public/src/ui/AppState.js`](../public/src/ui/AppState.js) (`AppState`, `subscribe`, `_firstSpeciesOf`) | `test/run.cjs`, `test/run2.cjs` (R3), `test/run_ai.cjs` (R4–R5) | **VERIFIED** |
| **A3** | Simulation | 6-step fixed-interval tick pipeline (`0.25s`, max 2 catch-up ticks/frame) with read-only grid snapshots | [`public/src/core/SimulationEngine.js`](../public/src/core/SimulationEngine.js) (`update`, `stepOnce`, `runTick`, `_validateSegment`, `segmentHitsObstacle`) | `test/run.cjs` (R2–R5: 20 checks) | **VERIFIED** |
| **L1** | Open L-Systems | Dual shoot (`A`) + root (`R`) parametric growth, stack branching `[` `]`, shared energy pool, and physical substrate isolation | [`public/src/lsystem/LSystemEngine.js`](../public/src/lsystem/LSystemEngine.js) (`PlantInstance.step`, `commitProposals`, `addEnergy`) | `test/run.cjs` (R2: 5 checks — `>15` shoots, `>=3` roots, `0` buried branches, `0` surfaced roots) | **VERIFIED** |
| **L2** | Open L-Systems | Reversible dormancy (`DORMANT` ↔ `ACTIVE`) on shade (`light < minLight`) or starvation (`energy < 0.5 * cost`) | [`public/src/lsystem/LSystemEngine.js`](../public/src/lsystem/LSystemEngine.js) (`step`), [`public/src/lsystem/TurtleRenderer.js`](../public/src/lsystem/TurtleRenderer.js) (`drawAll`) | `test/run.cjs` (R3: 4 checks), `test/run2.cjs` (R5: 4 checks) | **VERIFIED** |
| **L3** | Tropisms | Terrestrial phototropism (`-lightDir` + lateral light probe), coral perpendicular/oblique flow alignment, root chemotropism + gravitropism | [`public/src/lsystem/LSystemEngine.js`](../public/src/lsystem/LSystemEngine.js) (`_tropismHeading`, `steer`, `normAngle`) | `test/run.cjs` (R4: 6 checks — coral perpendicularity `>= 60%`, rightward cactus root shift) | **VERIFIED** |
| **L4** | Catalog | Declarative pure-JSON catalog for 3 biomes × 2 contrasting native species + dynamic `customRegistry` | [`public/src/lsystem/Ecosystems.js`](../public/src/lsystem/Ecosystems.js) (`getBiome`, `getSpecies`, `getSpeciesByBiome`, `registerCustomSpecies`, `clearCustomSpecies`) | `test/run.cjs`, `test/run2.cjs`, `test/run_ai.cjs` (R4: 13 checks) | **VERIFIED** |
| **E1** | Grid Physics | `96×60` cell grid (`10px`), double-buffer von Neumann nutrient diffusion, substrate regeneration, directional light sweep | [`public/src/environment/EnvironmentGrid.js`](../public/src/environment/EnvironmentGrid.js) (`update`, `recomputeLight`, `setLightDirection`, `addOpacity`, `consumeNutrients`, `createSnapshot`) | `test/run.cjs` (R2–R4), `test/run2.cjs` (R2, R5) | **VERIFIED** |
| **E2** | Interactivity | 4 interactive brushes (`SEED` with vertical auto-snap, `OBSTACLE`, `FERTILIZER`, `VECTOR`) + Cell Probe + Heatmap | [`public/src/environment/BrushTool.js`](../public/src/environment/BrushTool.js), [`public/src/environment/EnvironmentGrid.js`](../public/src/environment/EnvironmentGrid.js) (`findPlantableSurface`, `drawHeatmap`), [`public/src/ui/UIManager.js`](../public/src/ui/UIManager.js) (`updateProbe`) | `test/run.cjs` (auto-snap in R2–R5), `test/run_ai.cjs` (R5 Cell Probe checks) | **VERIFIED** |
| **V1** | Rendering | Incremental cached `960×600` `p5.Graphics` plant buffer, non-destructive dormancy overlay, deterministic `_cellHash` textures, bounded particle pool (`<= 300`) | [`public/src/lsystem/TurtleRenderer.js`](../public/src/lsystem/TurtleRenderer.js) (`buildGeometry`, `drawAll`), [`public/src/environment/EnvironmentGrid.js`](../public/src/environment/EnvironmentGrid.js) (`_cellHash`), [`public/src/ui/ParticleSystem.js`](../public/src/ui/ParticleSystem.js) (`_push`, `update`, `emitAmbient`) | `test/run2.cjs` (R4: 504 particle cap/lifecycle checks; R5: 5 buffer isolation & `_cellHash` checks) | **VERIFIED** |
| **P1** | Pedagogy & UX | Live L-System Grammar Inspector, per-tick event telemetry badges, 3 prebuilt experiments, `v1` JSON export & `#scene=` base64url sharing | [`public/src/ui/UIManager.js`](../public/src/ui/UIManager.js) (`_refreshGrammar`, `_refreshTelemetry`, `encodeScene`, `decodeScene`), [`public/src/core/SimulationEngine.js`](../public/src/core/SimulationEngine.js) (`EXPERIMENTS`, `loadExperiment`, `exportScene`, `importScene`) | `test/run2.cjs` (R2: 19 experiment & URL round-trip checks; R3: 7 inspector/telemetry checks) | **VERIFIED** |
| **B1** | Serverless DB | Health probe, Community Gallery CRUD (`GET/POST /api/terrariums`, `GET /api/terrariums/[id]`), Neon cold-start DDL, thumbnail capture & offline graceful degradation | [`api/health.js`](../api/health.js), [`api/terrariums/index.js`](../api/terrariums/index.js), [`api/terrariums/[id].js`](../api/terrariums/%5Bid%5D.js), [`api/_lib/db.js`](../api/_lib/db.js), [`public/src/core/ApiClient.js`](../public/src/core/ApiClient.js) | `test/run_api.cjs` (R2–R5: 35 checks) | **VERIFIED** |
| **B2** | Security & AI | Per-IP rate limiting (`10/min` gallery, `6/min` AI), Zod payload limits (`35 KB` scene, `60 KB` thumb), Gemini/OpenAI synthesis with strict alphabet filtering & hard numeric clamping | [`api/generate-species.js`](../api/generate-species.js), [`api/_lib/validators.js`](../api/_lib/validators.js) (`CreateTerrariumSchema`, `SpeciesPresetSchema`, `sanitizeSpeciesPreset`), [`api/_lib/rateLimit.js`](../api/_lib/rateLimit.js) (`checkRateLimit`) | `test/run_api.cjs` (R2–R3), `test/run_ai.cjs` (R2–R5: 56 checks including adversarial `evilRaw()` clamping) | **VERIFIED** |

---

## 2. Technical Evaluation & Audit Rubric

An independent auditor can verify each evaluation dimension directly from the repository root using the commands below.

| Criterion | Weight / Focus | Passing Standard | Standalone Verification Command |
| :--- | :--- | :--- | :--- |
| **C1. Architecture, Ownership & Script Contracts** | Module isolation, `@owner` preservation, strict `index.html` script order, zero syntax defects | Every `.js`/`.cjs` file passes `node --check`; all 13 scripts in `public/index.html` load in exact dependency order; every owned file declares `@owner` on lines 1–2. | `for f in $(find public/src public/sketch.js api test -name '*.js' -o -name '*.cjs'); do node --check "$f" || exit 1; done && grep -n '<script defer' public/index.html` |
| **C2. L-System Algorithmic Authenticity** | Dual shoot/root apices, stack branching, reversible dormancy, shared energy reserve | `forest_canopy` produces both aerial shoots (`> 15`) and underground roots (`>= 3`) without crossing the surface; shaded pioneer apices enter `DORMANT` and awaken to `ACTIVE` upon sun rotation. | `node test/run.cjs` |
| **C3. Environmental Physics & Tropisms** | Double-buffered diffusion, directional light sweep, coral flow alignment, root chemotropism | `coral_fan` grows `>= 60%` perpendicular to horizontal flow; `arid_cactus` roots bend toward laterally offset underground fertilizer; `canopy_competition`, `reef_current`, and `arid_oasis` initialize expected overrides. | `node test/run.cjs && node test/run2.cjs` |
| **C4. Rendering Performance & Visual Polish** | Incremental `p5.Graphics` caching, non-destructive dormancy overlay, deterministic textures, bounded particles | `TurtleRenderer.drawAll()` adds `0` lines/circles to `plantLayer`; `_cellHash` is deterministic; `ParticleSystem` never exceeds `CONFIG.MAX_PARTICLES` (`300`) across `500` stress emissions. | `node test/run2.cjs` |
| **C5. Serverless Resilience & Security** | Offline graceful degradation, `503` without secrets, `429` rate limits, Zod schema & LLM clamping | Gallery returns `201`/`200`/`400`/`404`/`429`/`503` accurately; AI endpoint clamps adversarial payloads (`maxDepth <= 7`, alphabet `/^[FX+\-\[\]&]*$/`, `<= 28` chars/rule, `CORAL_REEF` `rootDepth = 0`) and preserves custom species across `exportScene`/`importScene`. | `node test/run_api.cjs && node test/run_ai.cjs` |
| **C6. Automated Test Suite Completeness** | Full regression sweep across simulation, UX, DB API, and AI Lab | All 4 suites exit with code `0` and `FAIL checks: 0` (`646` total passing checks). | `node test/run.cjs && node test/run2.cjs && node test/run_api.cjs && node test/run_ai.cjs` |

---

## 3. Future Roadmap & Per-Branch Calibration Plan

### Already Implemented vs. Next-Stage Focus

The core full-stack architecture, dual Open L-System engine, 2D physics grid, Neo-Brutalist HUD, Grammar Inspector, Cell Probe, curated experiments, Neon PostgreSQL Community Gallery, and Gemini/OpenAI AI Species Lab are **fully implemented and verified (`646 / 646` automated checks passing)**.

The next iteration focuses on **ecological calibration, visual polish, performance stress benchmarking, and optional stretch features**, partitioned strictly by owner branch:

| Branch & Owner | Status of Baseline | Next-Stage Calibration & Planned Enhancements |
| :--- | :--- | :--- |
| **`feat/angel-core`** *(Ángel)* | Core loop, validation, serialization, Neon DB & AI endpoints **IMPLEMENTED** | • Add headless performance benchmark script targeting `>= 50–60 FPS` sustained with `> 5,000` active segments (`MAX_PLANTS = 50`).<br/>• Verify cold-start latency and Neon connection pooling under concurrent production gallery writes.<br/>• Add optional `DELETE` moderation token or pagination (`?cursor=`) for large galleries.<br/>• Stretch: Optional Upstash/Vercel KV distributed rate limiter if public traffic grows beyond single-instance memory buckets. |
| **`feat/deivid-environment`** *(Deivid)* | `96×60` physics grid, diffusion, directional light sweep & 4 brushes **IMPLEMENTED** | • Calibrate diffusion vs. regeneration rates (`regenSoil`, `regenSand`, `regenWater`) so multi-plant nutrient depletion creates sharper root competition zones.<br/>• Add an optional **Obstacle Eraser** (right-click or toggle on `OBSTACLE`) to carve caves or clear rocks without resetting the scene.<br/>• Stretch: Introduce a **Pruning Brush** (`PRUNE`) that removes aerial branches, reduces local canopy opacity, and triggers immediate `recomputeLight()` awakening for shaded understory plants. |
| **`feat/nicolas-lsystems`** *(Nicolas)* | 6 native species, dual apices, dormancy, tropisms & incremental `p5.Graphics` **IMPLEMENTED** | • Fine-tune `branchProb`, `segmentOpacity`, and `angle` across all 6 native species so long-running `canopy_competition` and `reef_current` runs achieve balanced visual density without early starvation.<br/>• Enhance `TurtleRenderer` visual craft (subtle bark/foliage shading variations, richer coral polyp clusters, cactus rib accents) while preserving incremental draw speed.<br/>• Stretch: **Multi-generational seed dispersal** — mature plants (`plant.growing === false`) periodically release wind- or current-borne seeds that auto-snap onto unoccupied substrate within `CONFIG.MAX_PLANTS`. |
| **`feat/ariadna-ui`** *(Ariadna)* | Reactive `AppState`, Neo-Brutalist HUD, Grammar Inspector, Cell Probe, Particles & Modals **IMPLEMENTED** | • Conduct responsive & accessibility audit (keyboard shortcuts for Play/Pause/Step/Tools, `Escape` key to close Gallery/AI modals, focus trapping, narrow-viewport layout polish).<br/>• Add interactive tooltips explaining each ecological slider (`Velocidad`, `Tropismo`, `Nutrientes`) and Grammar Inspector telemetry badge.<br/>• Stretch: Visual **before/after timeline** or time-lapse snapshot export (PNG download of full `960×600` canvas) for academic presentations. |

### Performance & Stress Benchmarking Targets (Next Milestone)

| Metric | Target | Measurement Plan |
| :--- | :--- | :--- |
| Frame rate under dense canopy | `>= 50–60 FPS` with `> 5,000` rendered segments | Stress-test `50` simultaneous `forest_canopy` / `coral_fan` plants on `960×600` canvas; confirm `TurtleRenderer.drawAll()` remains `O(1)` buffer blit + `O(dormant_apices)`. |
| Single-tick CPU budget | `< 4 ms` per `runTick(0.25)` | Profile `EnvironmentGrid.update()`, `recomputeLight()`, and `SimulationEngine.runTick()` in Node.js and Chrome DevTools. |
| Particle memory stability | `<= 300` live objects, zero per-frame array allocations | Already enforced via FIFO eviction + in-place compaction (`test/run2.cjs` R4); verify zero GC spikes during 10-minute soak runs. |
| Scene payload size | `< 35 KB` UTF-8 JSON (`#scene=` & `POST /api/terrariums`) | Already enforced by `CreateTerrariumSchema` and `EnvironmentGrid.exportOverrides()` rounding. |
