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
| **Ángel** | `feat/angel-core` | Core, API, Local Dev Server, Physics & Brush Contracts | **Mandatory P0 "Do-This-Now" Foundation:** Local AI runtime, direct solar-angle/diurnal physics, wind/current & canopy-density snapshots, pruning & obstacle-eraser hooks, responsive pointer scaling, perf benchmarks. |
| **Nicolas** | `feat/nicolas-lsystems` | `Ecosystems.js`, `LSystemEngine.js`, `TurtleRenderer.js` | **Adaptive Plant Physiology & Botanical Craft:** Hormonal auxin apical dominance, crown shyness, pruning subtree regrowth, seasonal senescence/recycling, dynamic wind-sway overlay, seed dispersal. |
| **Ariadna** | `feat/ariadna-ui` | `AppState.js`, `UIManager.js`, `ParticleSystem.js` | **Direct Controls & Pedagogical Laboratory:** Interactive Sun Compass Dial, diurnal & climate presets UI, Pruning Brush UI & particles, individual Plant Biological Inspector, Guided Challenges & a11y. |
| **Farid** | `feat/farid-frontend-ux` | `public/style.css` + responsive DOM/pointer coordination | **Frontend Redesign & Full Responsiveness:** Fluid `16:10` canvas scaling, Desktop/Tablet/Mobile responsive architecture, mobile Bottom-Sheet drawer, touch ergonomics & pinch-to-zoom, Neo-Brutalist 2.0 visual polish. |

---

## 2. Ángel (`feat/angel-core`) — Mandatory P0 Core & Environmental Contracts

Ángel owns **everything needed immediately** so UI/botanical/responsive work across the other three branches rests on stable interfaces without merge collisions.

### Completed in Baseline Handoff
- Created zero-dependency [`scripts/dev-server.mjs`](../scripts/dev-server.mjs) loading `.env` and `.env.local` (`process.env` > `.env.local` > `.env`), serving `public/`, routing `/api/*` directly to `api/*.js`, and supporting optional offline `LOCAL_AI_MOCK=1`.
- Wired `npm run dev`, `npm run dev:ai-mock`, and `npm test` in [`package.json`](../package.json), updated [`.env.example`](../.env.example), and added [`test/run_local_dev.cjs`](../test/run_local_dev.cjs) (`21 / 21 PASS`).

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
   - Implement `simEngine.pruneAt(px, py, radius)` returning `{ prunedCount, cutSegments, freedNutrients }` — severing targeted aerial segments from matching plants, subtracting pruned canopy opacity, immediately invoking `envGrid.recomputeLight()` to awaken shaded understory plants, and firing a `turtleRenderer.rebuildScene(this.plants)` or selective redraw callback implemented by Nicolas.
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
   - Add a `📸 Guardar PNG` button capturing the full `960×600` canvas cleanly for lab reports, plus full modal accessibility (`aria-modal`, `role="dialog"`, focus trapping, `aria-label` on icon buttons).

### Creative Freedom & Optional Exploration
- Prototype a **Live Genetic Grammar Sandbox** allowing users to tweak `angle`, `branchProb`, or `axiom`/`rules` directly in the Inspector card to spawn mutated variants without calling an LLM.
- Add interactive hover explanations connecting **Tropism -> L-System Symbol -> Visual Morphogenesis**.

---

## 5. Farid (`feat/farid-frontend-ux`) — Frontend Redesign & Full Multi-Device Responsiveness

Farid leads the visual uplift and end-to-end responsive experience so **Terrario Vivo** feels crisp, welcoming, and effortless across 4K monitors, laptops, tablets, and mobile phones.

### Critical Guardrails Before Editing CSS/DOM
- [`test/verify_redesign.cjs`](../test/verify_redesign.cjs) `[R5]` verifies that `#hud-root { ... height: 600px }` and `.quick-bar { ... grid-area: dock }` appear in [`public/style.css`](../public/style.css). **Keep those base desktop rules intact** at default desktop resolution, placing fluid tablet/mobile layout overrides cleanly inside `@media (max-width: ...)` breakpoints!
- Coordinate closely with **Ángel** on canvas bounding-rect coordinate scaling (`sketch.js`) and with **Ariadna** whenever refactoring HTML classes inside `#hud-root` or `.quick-bar` so every `ui.refs.*` DOM node stays mounted and tested cleanly.

### Concrete Action Plan
1. **Fluid `16:10` Responsive Canvas Scaling (`style.css` + `sketch.js` hook with Ángel):**
   - Ensure `#canvas-root` scales fluidly down to `100%` of viewport width with `aspect-ratio: 16 / 10`, `max-width: 960px`, and `#canvas-root canvas { width: 100% !important; height: auto !important; display: block; image-rendering: pixelated; }`.
   - Zero horizontal overflow (`overflow-x: hidden` never hides content—the grid itself reflows cleanly down to `320 px` screens!).
2. **Three-Tier Responsive Architecture (`style.css` + coordinated UI helpers):**
   - **Desktop (`>= 1280 px`):** Elevated **Neo-Brutalist Botanical 2.0** workspace—balanced top header/status pill, crisp `960×600` focal stage, streamlined under-canvas Quick Bar, and balanced `600 px`-tall sidebar with refined spacing and clean custom scrollbars.
   - **Tablet (`768 px – 1279 px`):** Centered fluid canvas (`16:10`), full-width Quick Bar with wrapping pill groups, and a 2-column responsive HUD card grid underneath so telemetry & sliders sit side-by-side without endless scrolling.
   - **Mobile (`< 768 px`):** True **"Touch-First" Terrarium Mode**:
     - Sticky/top responsive canvas occupying clean vertical viewport priority.
     - Horizontally scrollable / thumb-friendly Quick Bar (`min-height: 44px` hit targets, clear icons + short labels).
     - Collapsible **Bottom Sheet / Drawer** toggle for `#hud-root` (`🎛️ Controles` / `🧬 Gramática` / `📊 Métricas`) so mobile users can watch trees grow live while sliding parameters!
     - Full-screen / bottom-anchored responsive modals (`#ai-species-modal`, `#gallery-modal`) with comfortable virtual keyboard spacing.
3. **Touch Ergonomics & Gesture Protection (`style.css` + `sketch.js` coordination):**
   - Enforce `touch-action: none` on `#canvas-root canvas` so dragging with a finger plants, paints fertilizer, prunes, or rotates `VECTOR` sun rays without hijacking browser page scroll or pull-to-refresh.
   - Replace hover-only `title` tooltips with tap-friendly info popovers/micro-captions (`?` pills) on touch screens where hover doesn't exist.
4. **"Neo-Brutalismo Botánico 2.0" Visual Polish (`style.css`):**
   - Establish refined spacing tokens (`--space-1..4`), high-contrast readable typography, biome-reactive UI accent trims (`body[data-biome="FOREST" | "CORAL_REEF" | "ARID_CAVE"]` shifting subtle card/border tint accents), clearer visual separation between primary controls vs. advanced telemetry, and crisp focus-visible rings (`2px solid #1a1a1a` + offset glow) for keyboard navigation.

### Creative Freedom & Optional Exploration
- Design a **Zen / Theater Showcase Mode** (`[F]` button expanding the terrarium cleanly with a minimal translucent floating HUD pill for classroom presentations).
- Implement adaptive ambient UI tinting linked to Ariadna & Ángel's **Diurnal Cycle** (warm morning paper, crisp noon sky, soft twilight indigo trim).
- Add subtle two-finger pinch-to-zoom & pan lens CSS/transform support on mobile canvases for inspecting microscopic fern pinnae, cactus spines, and coral polyps.

---

## 6. Shared Cross-Branch Integration Contracts

Agreeing on exact symbols prevents merge conflicts across the 4 branches:

| Shared Interface | Producer | Consumers | Signature / Contract |
| :--- | :--- | :--- | :--- |
| Sun angle & diurnal state | **Ángel** | **Ariadna**, **Nicolas** | `envGrid.setLightAngleDeg(deg)`, `envGrid.getLightAngleDeg()`, `appState.diurnalEnabled` |
| Snapshot fields (`wind`, `canopy`) | **Ángel** | **Nicolas** | `snapshot.readAtPixel(x, y)` includes `{ windX, windY, lightAngleDeg }`, `snapshot.readCanopyDensity(x, y)` |
| Pruning pipeline | **Ángel** (`simEngine`) | **Nicolas** (`LSystem`/`Renderer`), **Ariadna** (`UIManager`) | `CONFIG.TOOLS.PRUNE`, `simEngine.pruneAt(px, py, r)` $\rightarrow$ calls `plant.pruneBranch(...)` & `turtleRenderer.rebuildAll(plants)` |
| Responsive canvas pointer scaling | **Ángel** (`sketch.js`) | **Farid** (`style.css`), **Ariadna** (`UIManager`) | `canvasEl.getBoundingClientRect()` linear scale from displayed CSS box to `960×600` logical pixels |
| Biome theme hook & mobile drawer state | **Ariadna** (`UIManager`) | **Farid** (`style.css`) | `document.body.dataset.biome = activeBiomeId`; `.hud-drawer-toggle` / `.hud-collapsed` classes |
