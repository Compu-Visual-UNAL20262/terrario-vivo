# Technical, Botanical & UX Deep Audit — Terrario Vivo

**Document Status:** Phase 1 Mandatory Pre-Implementation Audit  
**Target Repository:** `Compu-Visual-UNAL20262/terrario-vivo`  
**Audited Modules:** `public/src/lsystem/*`, `public/src/environment/*`, `public/src/core/SimulationEngine.js`, `public/src/config.js`, `public/src/ui/*`, `public/sketch.js`, `public/style.css`

---

## Executive Summary

While the full-stack infrastructure of **Terrario Vivo** (Vercel Serverless API, Neon PostgreSQL Gallery, Gemini AI Species Lab, and 646+ baseline automated assertions) operates reliably, empirical simulation profiling and visual inspection exposed six structural bottlenecks that prevented the simulator from looking, behaving, and feeling like a living ecosystem:

1. **Dead L-System Grammar Metadata:** `LSystemEngine.js` never read `preset.axiom` or `preset.rules`; all species executed identical hardcoded binary splits controlled solely by `branchProb`.
2. **Root/Shoot Energy Deadlock:** Roots only absorbed nutrients at the instant a new root segment was created (`rootDepth <= 4`), starving canopy trees (`energy = 0`, 18/23 apices stuck in `dormantNutrients`) at `79 px` height before `MAX_PLANT_AGE = 60` terminated growth.
3. **Canopy-Collapsing Phototropism & Weak Shade Geometry:** Unconditional `0.85 * tropism` steering toward `-PI/2` every tick collapsed branches into narrow `50 px` vertical brooms incapable of shading neighboring ferns (`0` shaded apices in `canopy_competition`).
4. **Underscaled & Undifferentiated Botanical Rendering:** Plants occupied only `10%–19%` of the `480 px` sky height, rendered as uniform green strokes with tiny tip ellipses and overly bright, dense root "wigs".
5. **Unbalanced Layout & Blank First-Run UX:** An 8-card sidebar (`~1,180 px` tall) overflowed far below the `600 px` canvas, hiding playback/sliders behind scrollbars while first-time visitors landed on an empty lifeless canvas.
6. **Per-Scanline Draw Overhead:** `EnvironmentGrid._drawReef()` issued `480` individual `1 px` `rect()` calls every frame for the water backdrop.

---

## Baseline Empirical Measurements (Pre-Redesign)

Headless measurement across `120` simulation ticks on the `960×600` canvas (`480 px` sky / `120 px` substrate) prior to code changes:

| Context / Species | Shoot Height (`px`) | Crown Span (`px`) | Aerial Segs | Root Segs (`Depth px`) | Final Energy | Starved Apices (`Sin nutrientes`) | Max Depth Reached / Target |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `forest_canopy` (solo) | `79 px` | `50 px` | `26` | `11` (`64 px`) | `0.000` | `18 / 23` | `5 / 8` |
| `forest_pioneer` (solo) | `60 px` | `30 px` | `21` | `2` (`24 px`) | `0.193` | `0 / 10` | `5 / 5` |
| `coral_fan` (solo) | `90 px` | `50 px` | `73` | `0` (`0 px`) | `0.500` | `0 / 31` | `7 / 7` |
| `coral_branch` (solo) | `87 px` | `53 px` | `70` | `0` (`0 px`) | `0.500` | `0 / 29` | `7 / 7` |
| `arid_cactus` (solo) | `96 px` | `8 px` | `9` | `4` (`64 px`) | `0.326` | `0 / 3` | `6 / 6` |
| `arid_lichen` (`arid_oasis`) | `44 px` | `42 px` | `25` | `0` (`0 px`) | `0.250` | `0 / 12` | `5 / 5` |
| `canopy_competition` ferns | `60 px` | `30 px` | `21` | `2` (`24 px`) | `0.193` | `0` (`0` shaded!) | `5 / 5` |

---

## 1. L-System Engine Authenticity (`public/src/lsystem/LSystemEngine.js`)

### Findings
- **Ignored `axiom` and `rules` (`LSystemEngine.js:81-102, 180-262, 446-475`):** `Ecosystems.js` and the Gemini AI Species Lab (`api/generate-species.js` + `api/_lib/validators.js`) define rich L-System grammars over the alphabet `{F, X, +, -, [, ], &}` (e.g., `forest_pioneer`: `F -> FF+[+F-F-F]-[-F+F+F]`, `forest_canopy`: `X -> F[+X][-X]FX, F -> FF`, `coral_branch`: `X -> F[+X]F[-X]+X`, `arid_lichen`: `F -> F[+F][-F][&F]`). However, `LSystemEngine.js` never referenced `preset.axiom` or `preset.rules` anywhere in the file.
- **Uniform Stochastic Binary Split (`LSystemEngine.js:259, 458-471`):** Every apex simply proposed one forward segment per tick and flipped `this._rand() < branchProb` to spawn one child at `+theta` while deflecting the parent by `-0.5 * theta`. Consequently, symmetric vs. asymmetric rules, weeping `&` productions, and custom AI grammars all produced visually indistinguishable binary brooms, breaking pedagogical trust in the HUD Grammar Inspector (`UIManager._grammarInspector()`).

### Remediation Architecture
- Implement a genuine **symbol-stream Open L-System interpreter** inside `PlantInstance` (`LSystemEngine.js`):
  - Rewrite the species `axiom` through `preset.rules` into structured Turtle/L-System instruction programs per generation/depth, interpreting every symbol in `{F, X, +, -, [, ], &}`:
    - `F`: emit a forward growth segment along the current turtle heading (scaled by species internode taper), advancing apex position.
    - `X`: non-graphical meristematic symbol that expands via `rules.X` on subsequent derivation steps (or acts as a growth bud when terminal).
    - `+` / `-`: accumulate `±theta` yaw turns into the current turtle state.
    - `[` / `]`: push and pop turtle state `(heading, droop, depth)`, spawning real child apices at `[ ... ]` branches (modulated by `branchProb` for natural organic variance while preserving rule asymmetry/multiplicity).
    - `&`: apply downward/outward gravitational pitch/arch droop (steering the branch smoothly away from `-PI/2` toward horizontal/weeping trajectories, essential for weeping AI trees, arched fern fronds, and rock-hugging lichens).

---

## 2. Energy Economy & Root/Shoot Balance (`LSystemEngine.js`, `SimulationEngine.js`, `config.js`)

### Findings
- **One-Shot Root Uptake (`SimulationEngine.js:251-255`):** Roots only called `envGrid.consumeNutrients(cx, cy, want, biomeId)` at the exact tick a root segment was newly validated. Once root apices hit `maxRootDepth` (`4` ticks), root growth ceased and **existing roots stopped absorbing soil nutrients forever**.
- **Pre-Validation Starvation Deadlock (`LSystemEngine.js:208-219` vs. `SimulationEngine.js:301-311`):** `SimulationEngine._validateSegment` contained a basal fallback nutrient draw when `plant.energy < eCost`, *but* `PlantInstance.step()` already halted apices beforehand whenever `this.energy < energyCost * 0.5` (`dormantNutrients`). Once `energy` dipped below `0.015`, zero proposals were emitted, `_validateSegment` never ran, and the tree remained permanently starved even on `90%` nutrient-rich soil.
- **Missing Photosynthesis & Tight Age Cap (`config.js:39`):** Sunlit aerial apices (`light > 0.6`) contributed zero photosynthetic energy back to the plant, and `CONFIG.MAX_PLANT_AGE = 60` prematurely froze slow-growing or temporarily shaded plants before full crown development or post-shade recovery.
- **Disproportionate Root "Wigs" (`TurtleRenderer.js:89-99`, `LSystemEngine.js:239`):** Root segments branched heavily and rendered with bright `#f59e0b` + `#fef3c7` double strokes nearly as thick as aerial stems, visually overpowering small shoots.

### Remediation Architecture
- **Continuous Root Pumping (`plant.rootNodes` in `LSystemEngine.js` & `SimulationEngine.js`):** Track consolidated underground root nodes (`plant.rootNodes`) as root segments commit. Every tick in `SimulationEngine.runTick()` (for living plants with `energy < 1.35`), mature root networks continuously pump a sustainable fraction of nutrients from their surrounding `SOIL`/`SAND` cells into `plant.energy` (plus basal rhizoid absorption for rootless lithophytes like `arid_lichen`).
- **Photosynthetic Trickle (`LSystemEngine.js`):** Well-lit aerial shoots (`light > 0.6`) synthesize a modest energy trickle proportional to incident light, allowing healthy sunlit trees to complete `maxDepth` while ensuring depleted soil or heavy shade still triggers genuine `dormantNutrients` / `dormantShade`.
- **Extended Lifespan & Finer Root Architecture:** Increase `CONFIG.MAX_PLANT_AGE` (e.g., `160` ticks) so canopy trees and re-awakened understory ferns have ample ticks to mature, and constrain root branching probability and stroke thickness/alpha so roots look like delicate subterranean filaments rather than dense wigs.

---

## 3. Tropism Geometry & Canopy Shadowing (`LSystemEngine.js`, `EnvironmentGrid.js`, `SimulationEngine.js`)

### Findings
- **Vertical Broom Collapse (`LSystemEngine.js:227-232, 416-438`):** Every tick, `turn = Math.min(0.95, 0.85 * tropism)` (`0.425` at default `tropism = 0.5`) pulled every branch strongly back toward `toLightAng` (`-PI/2` when sun is overhead). Lateral branch angles (`±25°`) decayed exponentially toward `-90°` within 2–3 segments, compressing `forest_canopy` to a `50 px` wide column.
- **Ineffective Canopy Shade (`SimulationEngine.js:133-135, 505-520`):**
  1. Narrow `50 px` trees cast narrow `5`-cell shadow ribbons.
  2. `addOpacity` rasterized only the `1`-cell-wide woody segment line, ignoring foliage leaf clusters.
  3. In `canopy_competition`, trees at `x = 260, 700` and ferns at `x = 420, 540, 820` were spaced `140–160 px` apart—so no fern ever fell inside a tree's shadow cone (`dormantShade = 0`).

### Remediation Architecture
- **Differential Phototropism (`LSystemEngine.js`):**
  - When sunlight is nearly overhead (`|lightDirX| < 0.15`) and lateral light gradient is weak (`|L_R - L_L| <= 0.08`), apply **gentle apical phototropism** (`gain ~ 0.12–0.20 * tropism`) blended with the branch's intrinsic architectural angle so primary and secondary branches keep their `±angle` spread and build wide `160–240 px` crowns.
  - When sunlight is tilted (`|lightDirX| >= 0.15` via `VECTOR`) or a strong lateral shadow edge exists (`|L_R - L_L| > 0.08`), boost directional steering (`0.55–0.85 * tropism`) toward the brighter side / `-lightDir` so phototropic foraging around obstacles and shade is unmistakable.
  - Preserve crisp perpendicular alignment for `coral_fan`, oblique current lean for `coral_branch`, and strong lateral root chemotropism for `arid_cactus`.
- **Crown Foliage Occlusion & Calibrated `canopy_competition` (`SimulationEngine.js`):** High-order leafy shoots (`depth >= 3` on `terminal === 'leaf'` canopy species) deposit soft foliage opacity into adjacent crown cells, casting broad, realistic understory shade; position understory `forest_pioneer` seeds in `canopy_competition` within the shadow zone of `forest_canopy` so ferns visibly enter `DORMANT` under the closing canopy and awaken when the user rotates the sun with `VECTOR`.

---

## 4. Botanical Morphology & Scale in `960×600` (`Ecosystems.js`, `TurtleRenderer.js`)

### Findings
- All six native species rendered at `< 96 px` height (`< 20%` of the `480 px` sky) using generic green-to-light-green tapered lines (`max width 4.2 px`) and tiny `9×5 px` terminal ellipses.
- `forest_canopy` lacked woody brown bark and layered foliage clusters; `forest_pioneer` lacked paired pinnae along its rachis; `arid_cactus` had `8 px` total width with no saguaro arms, ribs, or spines; `arid_lichen` grew vertically instead of encrusting rock surfaces laterally.

### Remediation Architecture
- **Calibrated Species Presets (`Ecosystems.js`):** Tune `segmentLength`, `angle`, `maxDepth`, trunk colors (`#6b4226` bark for `forest_canopy`), and grammar rules (pure data) so each species hits authentic pixel proportions in `960×600`:
  - `forest_canopy`: ~`230–300 px` tall, `160–240 px` wide crown, woody trunk (`11–13 px` basal width tapering smoothly by depth), longer basal trunk internodes before primary crown forks (`28°–34°`).
  - `forest_pioneer`: ~`75–115 px` tall arched fronds (`&` droop) with paired lateral pinnae along every aerial segment.
  - `coral_fan`: ~`150–210 px` wide reticulated gorgonian fan (`#e11d48` / `#fb7185`) with luminous lateral & terminal polyps.
  - `coral_branch`: ~`150–215 px` tall staghorn coral (`#d97706` / `#fbbf24`) with thicker basal branches and pale `#fef08a` calcified growth tips.
  - `arid_cactus`: ~`130–190 px` tall saguaro-style columnar stems (`11–14 px` thick, rounded caps, subtle vertical rib lines, minimal pixel spines, lateral arms that elbow outward and curve skyward) crowned with pink/yellow blossoms.
  - `arid_lichen`: Low-profile crustose/foliose cushion (`25–65 px` high, wide lateral spread hugging `ROCK`) with turquoise-lime thallus lobes and spore nodules.
- **Rich Incremental `TurtleRenderer.js`:** Dispatch species/morphology-aware drawing inside `buildGeometry(plant, newSegments)` (preserving Neo-Brutalist `#1a1a1a` outlines and automatically enriching `custom_*` AI species via their `terminal`, `colorStem`/`colorLeaf`/`colorTerminal`, depth ratio, and droop) while rendering roots as thin (`0.8–1.8 px`), warm semi-transparent earth/amber filaments.

---

## 5. User Experience (UX) & Layout Ergonomics (`UIManager.js`, `style.css`, `sketch.js`)

### Findings
- **Vertical Sidebar Overflow (`style.css:35-72`, `UIManager.js:32-67`):** Stacking 8 full sections inside `#hud-root` caused the right column to exceed `1,150 px` height next to a fixed `600 px` canvas, leaving a huge empty area beneath the canvas on desktop monitors and pushing `Simulación` and `Parámetros` below the fold on laptops.
- **Cold Empty Start (`sketch.js:56-98`):** Visiting the root URL with neither `#scene=` nor `?id=` rendered a bare terrain rectangle with `0` plants—giving first-time evaluators no immediate visual payoff or hint of ecological interaction.
- **Interaction Friction:** Frequent actions (switching brushes, pausing/stepping, toggling Heatmap, loading the 3 experiments) required scrolling the sidebar; keyboard shortcuts, ecological parameter tooltips, and toast confirmations were absent.

### Remediation Architecture
- **Balanced `600 px` Split Layout + Under-Canvas Quick Dock (`UIManager.js`, `style.css`):**
  - Wrap `#canvas-root` visual column or attach a compact Neo-Brutalist **Quick Control Bar** directly underneath `#canvas-root` (`width: 960px`, zero edits to `public/index.html`) exposing `Play/Pause`, `Step`, `Reset`, the **4 Brushes** (`1–4`), `Heatmap` (`H`), and 1-click **3 Experiments**.
  - Align `#hud-root` height with the left stage (`height: 648px` matching canvas + quick bar on desktop, with clean internal scroll and compact **2-tab switcher**: `"🎛️ Control"` vs. `"🧬 Gramática & Galería"`), eliminating the giant vertical imbalance while keeping every `this.refs.*` node mounted in the DOM for test compatibility.
- **Living First-Run Experience (`sketch.js` + `UIManager.js`):** When opened in a browser without `#scene=` or `?id=`, automatically boot `canopy_competition` (with a dismissible floating welcome pill / toast guiding the user to click to plant or drag `Vector` to rotate the sun), while leaving `new SimulationEngine(...)` clean and empty for all headless Node tests.
- **Keyboard Shortcuts, Ecological Tooltips & Neo-Brutalist Toasts (`UIManager.js`):**
  - Global `keydown` listener (ignoring `<input>`, `<textarea>`, `<select>`): `Space` (Play/Pause), `1`/`2`/`3`/`4` (Brushes), `H` (Heatmap), `R` (Reset), `Escape` (close AI/Gallery modals).
  - Clear single-line Spanish `title` tooltips on sliders (`Velocidad`, `Tropismo`, `Nutrientes`) and telemetry badges (`Dormantes (sombra)`, `Sin nutrientes`, `Bloqueados`, `Crecidos`, `Bifurcados`).
  - Non-intrusive Neo-Brutalist toast notification in the bottom-right corner of the canvas stage for key events (experiment loaded with interactive tip, AI species ready to plant, scene link copied, reset).

---

## 6. Performance & Stability (`EnvironmentGrid.js`, `TurtleRenderer.js`)

### Findings
- `EnvironmentGrid._drawReef()` (`EnvironmentGrid.js:648-655`) executed `480` `rect(0, y, 960, 1)` calls per frame (`28,800` rect calls/sec at `60 FPS`).
- Adding richer terrain atmosphere (distant forest hills, grass tufts, reef silhouettes, cave ceiling stalactites, subtle ambient shadow veil) could degrade FPS or flicker if drawn per-pixel or with `Math.random()`.

### Remediation Architecture
- Replace per-pixel vertical loops with `20` stepped pixel-art gradient bands (`24 px` tall) in `FOREST`, `CORAL_REEF`, and `ARID_CAVE`.
- Render all new background depth layers (`_drawForestHorizon`, `_drawGrassTufts`, `_drawReefSilhouettes`, `_drawCaveVault`, `_drawAmbientShadows`) deterministically using integer coordinates and `_cellHash(cx, cy, salt)` (zero `Math.random()` per frame, zero allocations).
- Keep all consolidated plant geometry strictly inside `TurtleRenderer.buildGeometry()` on `plantLayer`, ensuring `drawAll()` performs a single `image(this.plantLayer, 0, 0)` blit plus `O(dormantApices)` bud circles (`>= 55–60 FPS` even with `30+` mature plants).

---

## Traceability Matrix (Audit Finding → Implementation Target → Verification)

| Audit Dimension | Primary Files Modified | Owner Preserved | Verification Criterion |
| :--- | :--- | :---: | :--- |
| **1. Open L-System Grammar Execution** | `public/src/lsystem/LSystemEngine.js` | `@owner Nicolas` | **R2**: Distinct `rules` (`+`, `-`, `[`, `]`, `&`) & `custom_*` produce measurably distinct geometries |
| **2. Continuous Root Pumping & Photosynthesis** | `public/src/lsystem/LSystemEngine.js`, `public/src/core/SimulationEngine.js`, `public/src/config.js` | `@owner Nicolas`, `@owner Ángel` | **R3**: `forest_canopy` reaches `>= 180 px` height & `>= 90 px` span without starving in healthy soil |
| **3. Differential Tropisms & Canopy Shade** | `public/src/lsystem/LSystemEngine.js`, `public/src/core/SimulationEngine.js` | `@owner Nicolas`, `@owner Ángel` | **R3**: Wide crowns shade understory ferns into `DORMANT`; rotating `lightDir` awakens them |
| **4. Botanical Scale & Rich Incremental Render** | `public/src/lsystem/Ecosystems.js`, `public/src/lsystem/TurtleRenderer.js` | `@owner Nicolas` | **R3, R4**: Bark/foliage clusters, fern pinnae, corals, saguaro cactus (`>= 100 px`), rock lichen, subtle roots; zero `plantLayer` mutation in `drawAll()` |
| **5. Biome Atmospheric Depth & Shadows** | `public/src/environment/EnvironmentGrid.js` | `@owner Deivid` | **R4**: Deterministic multi-layer backdrops, grass/stalactites/reef silhouettes, ambient shadows & fertilizer cues |
| **6. Balanced Layout, Dock, Shortcuts & First-Run** | `public/src/ui/UIManager.js`, `public/style.css`, `public/sketch.js` | `@owner Ariadna`, `@owner Ángel` | **R5, R6**: `600 px`-aligned layout + quick bar, first-run scene, `Space`/`1-4`/`H`/`R`/`Esc`, tooltips, toasts, 100% test pass |

---

## Resolution Status & Next-Stage Handoff

- **Phase 2 Implementation (Verified ✅):** All six audit remediations above are implemented and verified (`test/verify_redesign.cjs`: `65 / 65 PASS`; `forest_canopy` reaches `246 px` height / `278 px` span with `0` starved events, `arid_cactus` reaches `160 px`, corals `175–176 px`, and `canopy_competition` visibly shades understory ferns until light rotation awakens them).
- **Local Full-Stack AI Parity (Verified ✅):** [`scripts/dev-server.mjs`](../scripts/dev-server.mjs) (`npm run dev`, verified by [`test/run_local_dev.cjs`](../test/run_local_dev.cjs) `21 / 21 PASS`) brings **AI Species Lab** and Neon Gallery execution directly to local machines alongside Vercel production.
- **Next Milestone Action Plans:** Remaining frontend responsiveness gaps (fluid `16:10` scaling below `960 px`, mobile Bottom-Sheet drawer, direct interactive Sun Compass / Diurnal Cycle, auxin apical dominance, crown shyness, and pruning shears) are partitioned across the 4-developer sprint in [`docs/TEAM_ACTION_PLANS.md`](./TEAM_ACTION_PLANS.md).
