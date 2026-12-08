# Codebase Audit Rubric & Future Roadmap — Terrario Vivo

This document provides the **evidence-based traceability matrix**, a **reproducible multi-criteria technical audit rubric**, and the **4-developer next-stage roadmap** for `Compu-Visual-UNAL20262/terrario-vivo`. Every claim maps directly to real source files, method signatures, and automated Node.js verification suites.

Related documentation: [`README.md`](../README.md) · [`docs/TEAM_ACTION_PLANS.md`](./TEAM_ACTION_PLANS.md) · [`docs/UX_AND_LSYSTEM_AUDIT.md`](./UX_AND_LSYSTEM_AUDIT.md) · [`docs/ARCHITECTURE.md`](./ARCHITECTURE.md) · [`docs/ECOSYSTEMS_AND_SPECIES.md`](./ECOSYSTEMS_AND_SPECIES.md)

---

## 1. Codebase Implementation Audit Matrix

**Automated Verification Summary (v3.2 Redesign + Pixel HUD + Hybrid Short Links & Faithful Replay):**
- [`test/run.cjs`](../test/run.cjs): **20 / 20 PASS** (dual branching, shade dormancy & awakening, coral & arid tropisms, metrics consistency)
- [`test/run2.cjs`](../test/run2.cjs): **548 / 548 PASS** (prebuilt experiments, baseline-diff & rectangle grid compaction, `b2.`/`z2.`/`z1.`/legacy `#scene=` codecs, hybrid `?s=`/`#scene=` flow, `BrushTool` seed dedup, deterministic chronological replay, Grammar Inspector, particle cap across 500 emissions, non-destructive dormancy render, deterministic `_cellHash`)
- [`test/run_api.cjs`](../test/run_api.cjs): **43 / 43 PASS** (Gallery CRUD, `/api/scenes` short-link creation/dedup/lookup, Zod validation, `503` without DB, `429` rate limit, `captureThumbnail`, `ApiClient` degradation, Gallery modal)
- [`test/run_ai.cjs`](../test/run_ai.cjs): **56 / 56 PASS** (AI sanitizer & adversarial clamping, `400`/`405`/`429`/`503`, custom species simulation & serialization round-trip, AI modal & Cell Probe)
- [`test/verify_fixes.cjs`](../test/verify_fixes.cjs): **7 / 7 PASS** (Gemini `X-goog-api-key` header + 3-model fallback chain, `arid_lichen` `ROCK` anchoring & shoot growth)
- [`test/verify_redesign.cjs`](../test/verify_redesign.cjs): **65 / 65 PASS** (audit report, genuine grammar symbols `+`/`-`/`[`/`]`/`&`/`X`/`F`, continuous root pumping & botanical scale, crown shade competition, deterministic terrain backdrops, 2-tab HUD + quick bar + shortcuts + tooltips + toasts, `@owner`/`index.html` integrity)
- [`test/run_local_dev.cjs`](../test/run_local_dev.cjs): **23 / 23 PASS** (`.env`/`.env.local` parsing & precedence, path traversal block, local HTTP `/api/health`, `/api/generate-species` `503` & `200` mock, `/api/terrariums/:id` dynamic query routing, `/api/scenes` `POST`/`GET`)
- [`test/benchmark_angel.cjs`](../test/benchmark_angel.cjs): **89 / 89 PASS** (sun angle API & VECTOR sync, quantized diurnal cycle bit-identical when disabled, wind + `O(1)` canopy density snapshots, `pruneAt` waking shaded ferns + `rebuildAll`/`pruneBranch` delegation, rock eraser + `hasObstacles()` raycast gate, responsive `1440×600` pointer mapping, `50`-plant / `6,555`-segment CPU benchmark, heap stability, gallery `?offset=` paging)
- **Grand Total:** **851 / 851 passing assertions**, **0 failures**.

| Req ID | Domain | Requirement Description | Source File(s) & Key Class / Method Signatures | Automated Test Coverage | Status |
| :--- | :--- | :--- | :--- | :--- | :---: |
| **A1** | Architecture | Zero-build static frontend with strict 13-script load order, immutable `CONFIG` (`MAX_PLANT_AGE=180`), and centralized DI root | [`public/index.html`](../public/index.html), [`public/src/config.js`](../public/src/config.js) (`deepFreeze`), [`public/sketch.js`](../public/sketch.js) (`setup`, `draw`) | [`test/harness.cjs`](../test/harness.cjs), `verify_redesign.cjs` `[R6]` | **VERIFIED** |
| **A2** | Architecture | Reactive single-source-of-truth state store with clamped sliders and biome→species synchronization | [`public/src/ui/AppState.js`](../public/src/ui/AppState.js) (`AppState`, `subscribe`, `_firstSpeciesOf`) | `run.cjs`, `run2.cjs`, `run_ai.cjs` | **VERIFIED** |
| **A3** | Simulation | 6-step tick pipeline (`0.25s`, max 2 catch-up ticks/frame) with continuous `_pumpRootNutrients`, crown foliage shading & read-only snapshots | [`public/src/core/SimulationEngine.js`](../public/src/core/SimulationEngine.js) (`update`, `stepOnce`, `runTick`, `_pumpRootNutrients`, `_validateSegment`) | `run.cjs`, `verify_redesign.cjs` `[R3]` | **VERIFIED** |
| **L1** | Open L-Systems | Formal symbol-stream interpreter executing `{F, X, +, -, [, ], &}` grammars, dual apices, photosynthetic trickle & sustainable root energy | [`public/src/lsystem/LSystemEngine.js`](../public/src/lsystem/LSystemEngine.js) (`tokenizeExpr`, `PlantInstance.step`, `commitProposals`, `addEnergy`) | `run.cjs`, `verify_redesign.cjs` `[R2]`–`[R3]` | **VERIFIED** |
| **L2** | Open L-Systems | Reversible dormancy (`DORMANT` ↔ `ACTIVE`) on shade (`light < minLight`) or starvation, with `_maybeReawaken` bud awakening | [`public/src/lsystem/LSystemEngine.js`](../public/src/lsystem/LSystemEngine.js) (`step`, `_maybeReawaken`), [`public/src/lsystem/TurtleRenderer.js`](../public/src/lsystem/TurtleRenderer.js) (`drawAll`) | `run.cjs`, `run2.cjs`, `verify_redesign.cjs` `[R3]` | **VERIFIED** |
| **L3** | Tropisms | Differential phototropism (wide crowns overhead, steep curvature under tilted `VECTOR`/shade edge), coral alignment & root chemotropism | [`public/src/lsystem/LSystemEngine.js`](../public/src/lsystem/LSystemEngine.js) (`_shootTropismSteering`, `_rootTropismHeading`) | `run.cjs`, `verify_redesign.cjs` `[R2]`–`[R3]` | **VERIFIED** |
| **L4** | Catalog | Pure-JSON catalog for 3 biomes × 2 trait-calibrated species + dynamic `customRegistry` | [`public/src/lsystem/Ecosystems.js`](../public/src/lsystem/Ecosystems.js) (`getBiome`, `getSpecies`, `registerCustomSpecies`) | `run.cjs`, `run2.cjs`, `run_ai.cjs`, `verify_fixes.cjs` | **VERIFIED** |
| **E1** | Grid Physics | `144×60` physics grid (`10px`), double-buffer von Neumann diffusion, substrate regeneration, directional light sweep, scaled backdrops (`_decorScaleX`) & baseline-diff rect compaction | [`public/src/environment/EnvironmentGrid.js`](../public/src/environment/EnvironmentGrid.js) (`update`, `recomputeLight`, `setLightDirection`, `_drawGradientBands`, `exportOverrides`, `createSnapshot`) | `run.cjs`, `run2.cjs`, `verify_redesign.cjs` `[R4]` | **VERIFIED** |
| **E2** | Interactivity | Interactive brushes (`SEED` auto-snap + click-dedup, `OBSTACLE`, smooth diagonal `VECTOR`, `PRUNE`) + substrate/light Cell Probe + shadow map | [`public/src/environment/BrushTool.js`](../public/src/environment/BrushTool.js), [`public/src/environment/EnvironmentGrid.js`](../public/src/environment/EnvironmentGrid.js), [`public/src/ui/UIManager.js`](../public/src/ui/UIManager.js) | `run.cjs`, `run2.cjs`, `run_ai.cjs` | **VERIFIED** |
| **V1** | Rendering | Trait-aware incremental `1440×600` `p5.Graphics` morphology, non-destructive dormancy overlay, deterministic `_cellHash`, bounded particles (`<= 300`) | [`public/src/lsystem/TurtleRenderer.js`](../public/src/lsystem/TurtleRenderer.js) (`buildGeometry`, `drawAll`), [`public/src/ui/ParticleSystem.js`](../public/src/ui/ParticleSystem.js) | `run2.cjs`, `verify_redesign.cjs` `[R4]` | **VERIFIED** |
| **P1** | Pedagogy & UX | Official Pixel-Art HUD (`body.pixel-hud`), 2-tab `#hud-root`, hotbar `1–4`, `[F]` fullscreen, 3-tier responsive layout, shortcuts (`Space`/`1-4`/`H`/`R`/`F`/`Esc`), tooltips, toasts, Grammar Inspector | [`public/src/ui/UIManager.js`](../public/src/ui/UIManager.js), [`public/style.css`](../public/style.css), [`public/sketch.js`](../public/sketch.js) | `run2.cjs`, `verify_redesign.cjs` `[R5]` | **VERIFIED** |
| **B1** | Serverless & Local Dev | Health probe, Community Gallery CRUD, hybrid short `?s=` links (`api/scenes.js`, `shared_scenes` + `b2.` fallback), zero-dependency local Node dev server (`scripts/dev-server.mjs`), `.env.local` AI parity | [`scripts/dev-server.mjs`](../scripts/dev-server.mjs), [`api/health.js`](../api/health.js), [`api/scenes.js`](../api/scenes.js), [`api/terrariums/index.js`](../api/terrariums/index.js), [`api/terrariums/[id].js`](../api/terrariums/%5Bid%5D.js) | `run_api.cjs`, `run_local_dev.cjs`, `run2.cjs` | **VERIFIED** |
| **E3** | Physics & Replay Contracts | Direct sun angle API, opt-in diurnal cycle (2° quantized light passes, night floor `0.35`), atmospheric wind, `O(1)` canopy density, `PRUNE` + rock eraser + `hasObstacles()`, chronological deterministic replay, responsive `1440×600` pointer mapping, `runTick(0.25) < 4 ms` at `50` plants | [`EnvironmentGrid.js`](../public/src/environment/EnvironmentGrid.js) (`setLightAngleDeg`, `setIncidentLight`, `setWindVector`, `createSnapshot().readCanopyDensity`, `paintObstacle(..., false)`), [`SimulationEngine.js`](../public/src/core/SimulationEngine.js) (`_advanceDiurnal`, `pruneAt`, `exportScene`, `importScene`), [`LSystemEngine.js`](../public/src/lsystem/LSystemEngine.js) (`resetSequence`), [`sketch.js`](../public/sketch.js) (`_toLogicalCoords`) | `benchmark_angel.cjs` `[A1]`–`[A7]`, `run2.cjs` | **VERIFIED** |
| **B2** | Security & AI | Per-IP rate limiting, Zod payload limits, Gemini `X-goog-api-key` model-chain fallback + OpenAI fallback, strict alphabet & numeric clamping | [`api/generate-species.js`](../api/generate-species.js), [`api/_lib/validators.js`](../api/_lib/validators.js), [`api/_lib/rateLimit.js`](../api/_lib/rateLimit.js) | `run_ai.cjs`, `verify_fixes.cjs`, `run_local_dev.cjs` | **VERIFIED** |

---

## 2. Technical Evaluation & Audit Rubric

An independent auditor can verify all eight verification suites and syntax checks cleanly with one command:

```bash
for f in $(find public/src public/sketch.js api scripts test -name '*.js' -o -name '*.mjs' -o -name '*.cjs'); do node --check "$f" || exit 1; done && npm test
```

| Criterion | Focus | Passing Standard | Standalone Command |
| :--- | :--- | :--- | :--- |
| **C1. Architecture & Script Contracts** | Ownership `@owner`, exact 13-script order, zero syntax issues | All `.js`/`.mjs`/`.cjs` pass `node --check`; `public/index.html` script order & `@owner` headers verified. | `node test/verify_redesign.cjs` |
| **C2. L-System Grammar & Energy** | Symbol stream `{F,X,+,-,[,],&}`, continuous root pumping, realistic canopy scale | Grammars diverge measurably; `forest_canopy >= 180px`; shaded ferns sleep & awaken when light shifts. | `node test/run.cjs && node test/verify_redesign.cjs` |
| **C3. Terrain, Tropisms & Performance** | Deterministic stepped gradients, zero-alloc draw loops, particle quota | Zero `Math.random()` inside `drawTerrain()`; `drawAll()` adds zero shapes to `plantLayer`; `ParticleSystem <= 300`. | `node test/run2.cjs && node test/verify_redesign.cjs` |
| **C4. UX, HUD Balance & Shortcuts** | Balanced `600px` layout, Quick Bar, 2 tabs, keyboard shortcuts, tooltips, toasts | Quick Bar & 2-tab switcher built cleanly; hotkeys (`1–4`, `Space`, `H`, `Esc`) honor form focus. | `node test/verify_redesign.cjs` |
| **C6. Core Physics Contracts & CPU Budget** | Sun angle, diurnal, wind/canopy snapshots, pruning, eraser, pointer mapping, tick cost | All `[A1]`–`[A8]` pass; diurnal off is bit-identical; `runTick(0.25)` average `< 4 ms` with `50` plants and `> 5,000` segments. | `node --expose-gc test/benchmark_angel.cjs` |
| **C5. Local Full-Stack & Cloud API Security** | Local `.env.local` AI dev server parity, Neon CRUD, Zod clamping, rate limits | `scripts/dev-server.mjs` blocks traversal, executes `/api/*` locally (`aiSpecies: true` when keyed or mock mode), adversarial AI preset clamped. | `node test/run_api.cjs && node test/run_ai.cjs && node test/verify_fixes.cjs && node test/run_local_dev.cjs` |

---

## 3. Completed Redesign vs. Next-Stage 4-Developer Roadmap

### Completed on `main` (v3.2 + Pixel HUD + Hybrid Short Links & Replay)
- ✅ Formal symbol-stream L-System execution (`{F, X, +, -, [, ], &}`) + trait-aware Neo-Brutalist botanical morphologies (`forest_canopy`, `forest_pioneer`, `coral_fan`, `coral_branch`, `arid_cactus`, `arid_lichen`, `custom_*`).
- ✅ Continuous root nutrient pumping (`_pumpRootNutrients`), photosynthetic energy trickle, differential phototropism, and broad foliage crown shade casting.
- ✅ Official **Pixel-Art Game HUD** (`body.pixel-hud`, wood/paper side panel, hotbar `1–4`, round shadow-map button, hanging biome sign, species slots, Silkscreen + Pixelify Sans fonts), `[F]` fullscreen mode, `1440×600` (`144×60`) wide world, 3-tier responsive layout, and mobile landscape prompt.
- ✅ Standalone zero-dependency local full-stack dev server ([`scripts/dev-server.mjs`](../scripts/dev-server.mjs)) enabling local Gemini/OpenAI AI Species Lab, Neon Gallery, and short `?s=` scene links via `npm run dev` (or offline `npm run dev:ai-mock`).
- ✅ Hybrid short scene links (`api/scenes.js` + `shared_scenes` + offline `b2.`/`z2.`/`z1.` `#scene=` fallback) and deterministic chronological replay (`LSystemEngine.resetSequence()`, `bornTick`, `tickCount`, `appParams`, `events`).

### Upcoming & Delivered 4-Developer Tracks

> Full task specifications, shared API contracts, CI preservation guardrails, and creative autonomy scopes live in [`docs/TEAM_ACTION_PLANS.md`](./TEAM_ACTION_PLANS.md).

| Developer & Branch | Scope Assignment | Status / Objectives |
| :--- | :--- | :--- |
| **Ángel** (`main` / `feat/angel-core`) | **Core, API & Physics/Replay Contracts** *(maintaining core + env/brush contracts alongside historical `@owner Deivid` headers)* | ✅ Direct `setLightAngleDeg()` solar angle API + Diurnal Solar Cycle progression.<br/>✅ Atmospheric `windX`/`windY` & $O(1)$ snapshot canopy neighborhood density.<br/>✅ `PRUNE` tool hook (`pruneAt()`) + `OBSTACLE` eraser support.<br/>✅ Display-to-logical canvas pointer coordinate scaling (`sketch.js`).<br/>✅ Automated CPU tick benchmark (`1440×600`, `6,555` segments), gallery `?offset=` paging, hybrid `?s=` short links (`api/scenes.js`, `b2.` codec), and deterministic chronological replay. |
| **Nicolas** (`feat/nicolas-lsystems`) | **Adaptive L-System Physiology & Botanical Craft** | • Hormonal auxin apical dominance & axillary sprouting upon pruning/shade.<br/>• Crown shyness (*Timidez del Dosel*) avoiding tangled adjacent canopies.<br/>• Pruned subtree detachment & discrete `TurtleRenderer.rebuildAll()` on prune events.<br/>• Dynamic wind/current foliage sway overlay + seasonal senescence nutrient recycling & seed dispersal. |
| **Ariadna** (`feat/ariadna-ui`) | **Direct Controls & Pedagogical Laboratory UX** | • Interactive Sun Compass & Azimuth Dial widget + Diurnal toggle.<br/>• Wind/current controls, 1-click climate presets, `PRUNE` brush UI (`[5]`/`[P]`) + leaf particles.<br/>• Clickable individual Plant Biological Inspector (root/shoot ratio, energy budget, rule trace).<br/>• Guided Ecological Challenges + `1440×600` PNG export + modal focus trapping / ARIA polish. |
| **Farid** (`main` / `exp/farid-pixel-hud`) | **Pixel-Art HUD, Wide World & Multi-Device Responsiveness** | ✅ `1440×600` (`144×60`) wide world + `_decorScaleX()` backdrop scaling.<br/>✅ Official Pixel-Art Game HUD (`body.pixel-hud`, wood/paper frames, hotbar `1–4`, species slots, Silkscreen & Pixelify Sans OFL fonts).<br/>✅ 3-tier responsive layout (desktop, tablet, phone), touch ergonomics (`touch-action: none`), `[F]` fullscreen mode, and portrait phone rotate-to-landscape prompt. |
