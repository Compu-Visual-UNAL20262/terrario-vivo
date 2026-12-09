# Ecosystems, Species Catalog & Interactive Sandbox Guide

This guide documents the declarative biome and species catalog in [`public/src/lsystem/Ecosystems.js`](../public/src/lsystem/Ecosystems.js), `PX = 2` virtual-grid botanical rendering in [`public/src/lsystem/TurtleRenderer.js`](../public/src/lsystem/TurtleRenderer.js), interactive brushes in [`public/src/environment/BrushTool.js`](../public/src/environment/BrushTool.js), the Pixel-Art HUD and Ecological Scanner (`UIManager.js` + `sketch.js`), curated experiments & challenges, live L-System grammar editing, hybrid scene serialization, and the AI Species Lab workflow.

Related documentation: [`README.md`](../README.md) · [`docs/ARCHITECTURE.md`](./ARCHITECTURE.md)

---

## 1. Biome & Species Reference Catalog

All biome and species presets follow the **Golden Rule**: they are **pure JSON data** with zero embedded functions. Formal symbol-stream execution (`{F, X, +, -, [, ], &}`), differential tropisms, hormonal auxins, crown shyness, foliar senescence, and reversible dormancy live in [`LSystemEngine.js`](../public/src/lsystem/LSystemEngine.js), structural stroke classification lives in [`SegmentStyle.js`](../public/src/lsystem/SegmentStyle.js), and pixel-art ornamentation lives in [`TurtleRenderer.js`](../public/src/lsystem/TurtleRenderer.js).

### 1.1 Biome Overview (`Ecosystems.js` & `EnvironmentGrid.js`)

| Biome ID | UI Label (Spanish) | Upper Medium (`substrateTop`) | Lower Substrate (`substrateBottom`) | Plantable Substrates | Baseline Nutrient Regen (`EnvironmentGrid.update`) | Environmental & Visual Identity |
| :--- | :--- | :---: | :---: | :--- | :--- | :--- |
| `FOREST` | *Bosque Templado* | `AIR` | `SOIL` | `SOIL` | Moderate (`0.03 * dt * target`) | Stepped gradient sky + upward `skyExtra` extension on tall viewports, sunlit beams tracking `lightDir`, parallax spruce horizon silhouette, grass strip with tufts, layered soil with deterministic `_cellHash` pebbles, and pollen motes. |
| `CORAL_REEF` | *Arrecife de Coral* | `WATER` (base `flowX = 0.4`, `nutrients = 0.2`) | `REEF` | `REEF`, `ROCK` | Flow-driven (`0.05 * dt * target * (0.3 + 0.7 * flowMag)`) | Stepped turquoise water gradient, distant reef silhouettes, solar caustics, current streaks visualizing `(flowX, flowY)`, golden seabed & calcified outcrops, and rising outlined bubbles. |
| `ARID_CAVE` | *Cueva Árida* | `AIR` | `SAND` | `SAND`, `ROCK` | Slow (`0.006 * dt * target`) | Stepped twilight sky gradient, sandstone canyon walls & distant dunes, dark cave vault with stalactites, stratified sand layers, suspended desert dust, and subterranean nutrient pocket cues. |

Active **climate profiles** (`normal`, `rain`, `drought`, `marine`) modulate substrate replenishment rates (`rain`: soil `1.6x`, sand `1.5x`, water `1.1x`; `drought`: soil `0.45x`, sand `0.35x`; `marine`: water `1.35x`, soil `1.1x`), wind vectors, and procedural sky/rain/heat-shimmer overlays.

> **Living Scenery & Ambient Fauna (`EnvironmentGrid.js` + `FaunaSystem.js`):** Each biome renders animated `PX = 2` environmental overlays (stalactite water drops, sand trickle, and swaying roots in `ARID_CAVE`; far scenery and animated life in `FOREST` and `CORAL_REEF`) alongside purely decorative day/night pixel-art fauna (butterflies, fireflies, ladybugs, night moths, seahorses, bioluminescent jellyfish, crabs, and cave bats) that react to planting/pruning clicks without mutating simulation state.

### 1.2 Native Species Parameters (`public/src/lsystem/Ecosystems.js`)

| Parameter | `forest_pioneer` | `forest_canopy` | `coral_fan` | `coral_branch` | `arid_cactus` | `arid_lichen` |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **UI Label** | *Helecho Pionero* | *Árbol de Dosel* | *Coral Abanico* | *Coral Ramificado* | *Cactus Columnar* | *Liquen Rastrero* |
| **Biome** | `FOREST` | `FOREST` | `CORAL_REEF` | `CORAL_REEF` | `ARID_CAVE` | `ARID_CAVE` |
| **Axiom** | `[+F][-F]F` | `X` | `F` | `X` | `X` | `F` |
| **Production Rules** | `F → F[+&F][-&F]F` | `X → F[+X][-X]FX`<br/>`F → FF` | `F → F[+F][-F]` | `X → F[+X]F[-X]+X`<br/>`F → FF` | `X → FF[+++F--F-F][---F++F+F]FX`<br/>`F → FF` | `F → F[+F][-F][+&F]` |
| **Branch Angle ($\theta$)** | `30°` | `33°` | `29°` | `26°` | `22°` | `48°` |
| **Segment Length** | `17 px` | `27 px` | `26 px` | `23 px` | `20 px` | `13 px` |
| **Max Depth (Shoot / Root)** | `5` / `2` | `8` / `4` | `7` / `0` | `7` / `0` | `7` / `4` | `4` / `0` |
| **Branch Prob (`branchProb`)** | `0.70` | `0.72` | `0.84` | `0.78` | `0.65` | `0.85` |
| **Min Light (`minLight`)** | `0.10` | `0.16` | `0.10` | `0.10` | `0.14` | `0.06` |
| **Energy / Root Cost** | `0.014` / `0.015` | `0.022` / `0.018` | `0.014` / `0.000` | `0.016` / `0.000` | `0.018` / `0.020` | `0.008` / `0.000` |
| **Growth Cadence (ticks)** | `2` | `1` | `2` | `2` | `2` | `2` |
| **Shadow Opacity (`segmentOpacity`)** | `0.16` | `0.46` | `0.14` | `0.18` | `0.32` | `0.10` |
| **Flow Alignment** | `none` | `none` | `perpendicular` | `oblique` | `none` | `none` |
| **Anchor Substrates** | `['SOIL']` | `['SOIL']` | `['REEF', 'ROCK']` | `['REEF', 'ROCK']` | `['SAND']` | `['ROCK']` (`isAnchorable: true`) |
| **Terminal Shape** | `leaf` | `leaf` | `polyp` | `polyp` | `flower` | `polyp` |

### 1.3 Virtual-Grid (`PX = 2`) Botanical Morphology (`TurtleRenderer.js`)

`TurtleRenderer` quantizes logical `1440×600` coordinates to an unblurred `720×300` virtual pixel grid (`PX = 2`, `imageSmoothingEnabled = false`), compiling reusable sprites (`_spriteCache`) onto the offscreen `plantLayer` buffer:

| Species ID | Stem (`colorStem`) | Leaf / Upper (`colorLeaf`) | Root (`colorRoot`) | Terminal (`colorTerminal`) | Pixel-Art Botanical Traits (`TurtleRenderer.buildGeometry`) |
| :--- | :---: | :---: | :---: | :---: | :--- |
| `forest_pioneer` | `#15803d` | `#22c55e` | `#b45309` | `#86efac` | Basal collar shadow + outlined rachis stem studded with **4–5 pairs of asymmetric lateral pinnae** (`_drawFernFrondSegment`: `pairs = segLen >= 14 ? 5 : 4`) and an apical terminal frond. |
| `forest_canopy` | `#6b4226` | `#22c55e` | `#92400e` | `#86efac` | Tapered woody bark trunk with highlight/shadow ridges (`_drawWoodyBranch`), compiled multi-tone foliage puff clusters (`FOLIAGE_STAMPS_LARGE`/`SMALL`), seasonal aging across 4 leaf stages (`0..3`), and occasional `3×3` red fruit clusters (`FRUIT_STAMP`). |
| `coral_fan` | `#e11d48` | `#fb7185` | `#be185d` | `#ffe4e6` | Reticulated rose-crimson gorgonian mesh (`_drawCoralFanSegment`) with cross-fibrils and specular polyp dots. |
| `coral_branch` | `#d97706` | `#fbbf24` | `#b45309` | `#fef08a` | Heavy amber staghorn limbs with calcified upper ridges and bright pale-yellow axial growth tips. |
| `arid_cactus` | `#15803d` | `#22c55e` | `#b45309` | `#fb7185` | 3-ribbed columnar green saguaro stems (`_drawCactusSegment`) with cream/brown spines and `5×5` / `7×7` rose desert blossoms (`FLOWER_STAMP`, `FLOWER_STAMP_7`). |
| `arid_lichen` | `#0d9488` | `#84cc16` | `#0f766e` | `#d9f99d` | Low crustose/foliose teal stems hugging `ROCK` outcrops with lime thallus lobes and apothecia nodules. |

> **Roots, Sway & Apical Buds:** Underground roots draw as translucent earth filaments (`rgba(rootHex, 0.78)` on canvas; `opacity: 0.72` in [`SegmentStyle.js`](../public/src/lsystem/SegmentStyle.js) vector exports). During active wind, `drawAll` applies quadratically height-scaled, `PX`-quantized sway across horizontal `12 px` strips (`y < surfaceY`) and overlays pixel-snapped `3×3` apical markers (`#facc15` for `DORMANT`, `#a78bfa` for `INHIBITED`). Custom/AI species inherit woody foliage, polyp fans, or succulent flowers based on `terminal`, `flowAlignment`, and `maxDepth`.

### 1.4 Ecological Contrasts Inside Each Biome

- **Two-Story Temperate Forest (`FOREST`):** Tall `forest_canopy` crowns (`segmentOpacity: 0.46`, `maxDepth: 8`) shade `SOIL` below while `CONFIG.UNDERSTORY_LIGHT` (`DIFFUSE: 0.30`, `EXTINCTION: 0.12`, `BAND_CELLS: 14`) lets diffuse skylight filter through open canopy gaps. Shade-tolerant `forest_pioneer` ferns (`minLight: 0.10`) thrive along broken light corridors while heavily occluded shoots pause reversibly (`DORMANT`) until sunlight (`VECTOR`) or pruning restores light.
- **Marine Reef (`CORAL_REEF`):** Both corals omit roots (`rootDepth = 0`) and uptake dissolved nutrients from `WATER` cells. `coral_fan` orients perpendicular (`±90°`) to local flow vectors to maximize cross-feed capture, while `coral_branch` grows obliquely downstream.
- **Arid Cave (`ARID_CAVE`):** `arid_cactus` extends deep chemotropic roots (`rootDepth = 4`) bending laterally toward subterranean fertilizer pockets (`SAND` regen `0.006`), while `arid_lichen` colonizes dark rock outcrops under minimal light (`minLight: 0.06`).

---

## 2. Interactive Brushes, Pixel HUD & Ecological Scanner

Pointer coordinates are filtered by [`public/sketch.js`](../public/sketch.js) (`_toLogicalCoords()` accounting for `skyExtra` and responsive viewport scaling) and handled by [`BrushTool.js`](../public/src/environment/BrushTool.js).

### 2.1 Brush Tools (`CONFIG.TOOLS`) & Keyboard Shortcuts

| Tool / Control | Hotbar / Control | Key | Interaction Mode | Simulation Effect | Visual Feedback |
| :--- | :--- | :---: | :--- | :--- | :--- |
| `SEED` | Hotbar slot `1` + Species Drawer (`+` AI trigger) | `1` | Single click | Calls `simEngine.spawnPlant(x, y, activeSpeciesId)` using vertical substrate snap, deduplicating clicks on identical landed cell/species; caps at `MAX_PLANTS (50)`. | Reticle, dashed drop line, green `#4ade80` / red `X` landing cue, and seed particles. |
| `OBSTACLE` | Hotbar slot `2` + Rock Drawer (mode + size) | `2` | Click + drag (`radius = 1..3`, default `2`); drawer toggles `place` / `erase` & size `S/M/L`; pressing `[2]` again, `Shift`, or right-click erases | Paints `ROCK` cells (`paintObstacle(ix, iy, true)` + `applyRockImpact`) and updates shadows immediately; erase mode restores biome substrate (`AIR`/`WATER`/`SOIL`/`SAND`/`REEF`) and recycles unsupported rock-anchored plants (`applyRockEraseImpact`). | `30 / 50 / 70 px` circular preview (gray rock or crimson erase reticle) + corner mode badge + rock shard particles. |
| `FERTILIZER` | Hotbar slot `3` | `3` | Click + drag (`radius = 2`) | Adds nutrients radially (`0.3 * max(0, 1 - d / 3)`) onto `SOIL`, `SAND`, or `WATER` cells (`_fertilized` tracking). | Green `50 px` circular preview + fertilizer glow/sparkles. |
| `VECTOR` | Hotbar slot `4` | `4` | Click-drag-release | Sets current `(vx, vy)` across reef `WATER`, or tilts global sunlight `(vx, max(0.38, vy))` terrestrially, updating diagonal shadows and waking shaded shoots. | Outlined `#facc15` vector arrow + directional readout. |
| `PRUNE` | Hotbar slot `5` | `5` / `P` | Click + drag (`radius = 18 px`) | Calls `simEngine.pruneAt(x, y)` removing aerial subtrees via ID-first `pruneBranch()`, spawning lateral regrowth buds, releasing auxin-inhibited buds, returning nutrient litter, rebuilding `plantLayer`, or uprooting leafless bare stumps. | Scissor reticle + cut-leaf bursts (`emitPruneEffect`). |
| Playback & Views | Top-right controls & square Scanner button | `Space` / `H` / `R` / `F` / `Esc` | Global shortcuts (muted in form fields) | `Space` Play/Pause, `H` toggles the Ecological Scanner (`showHeatmap`), `R` resets active biome, `F` toggles fullscreen, `Esc` closes open drawers/modals. | Synchronized HUD buttons + Neo-Brutalist toast banners. |

### 2.2 Pixel-Art Game HUD (v2) Layout & Typography

- **Typography & Frame Craft (`public/style.css` & `public/assets/`):** Uses bundled open-source bitmap/pixel fonts **Jersey 10** (`--pixel-font`), **Jersey 15** (`--pixel-sign-font`), and **VT323** (`--pixel-body`), framing controls in 9-slice wood/paper textures (`wood_panel.png`, `paper_panel.png`, `button_wide_*.png`, `button_square_*.png`, `slot_*.png`) with `18` custom pixel icons (`ctl_*`, `sp_*`, `tool_*`).
- **Hanging Biome Sign & 3-Tab Side Panel (`sketch.js` + `UIManager.js`):** A top-right hanging biome sign and rope-suspended tab strip (`.pxl-hang`, `.pxl-hang-ropes`) switch between **3 collapsible carved-wood tabs**:
  1. **`Ambiente` (`control`):** Sun azimuth dial (`0°–180°`), diurnal cycle toggle & speed (`0.25x–4x`), `0°–360°` wind/current vector pad, **4 climate presets** (*Normal*, *Lluvia fértil*, *Sequía*, *Brisa marina*), and growth/tropism/nutrient sliders.
  2. **`Observar` (`grammar`):** Live world metrics (`Tick`, active plants, total segments, dormant count, average nutrients), cursor **Cell Probe** (`Sustrato`, `Luz %`, `Nutrientes %`), clickable **Plant Biological Inspector** (species health, energy `/ 1.60`, `ACTIVE`/`DORMANT`/`INHIBITED` buds, foliage cycle counter, and `Arrancar planta y raíces` button), plus **Grammar Inspector** & per-tick telemetry + **Live Grammar Editor** launcher.
  3. **`Jugar` (`play`):** **3 Guided Ecological Challenges**, **3 Curated Experiments**, and scene sharing/persistence/export (**Community Gallery**, short links `?s=`, `#scene=` fallback, PNG screenshot, layered SVG export, JSON scene download).
- **Hotbar, Tool Drawers & Responsive Stage:** Top-left playback strip, centered hotbar (`1–5` + Gallery `[G/6]`), sliding **Seed Drawer** (`.pxl-seed-drawer`) with a `+` shortcut to `#ai-species-modal`, sliding **Rock Drawer** (`.pxl-rock-drawer`) for `place`/`erase` mode and `S/M/L` brush sizes, upward `skyExtra` sky extension on tall screens, touch pointer normalization, and mobile landscape rotation prompt.

### 2.3 Ecological Scanner `[H]` & Floating Probe

Pressing `H` or clicking the square scanner toggle (`.qb-heatmap`) overlays `EnvironmentGrid.drawHeatmap({ mode, minLight })` on the canvas alongside two compact overlays:

- **Layer Switcher & Legend (`.pxl-scanner-legend`):** Isolates `Todo` (`all`), `Luz` (`light`), or `Nutr.` (`nutrients`). Light view marks critically shaded cells (`light < activeSpecies.minLight`) in indigo (`#4338ca`) and partial penumbra (`< 80%`) in blue (`#3b82f6`). Nutrient view shades low (`#ef4444 < 28%`), medium (`#f59e0b 28–64%`), and fertile (`#10b981 >= 65%`) pockets, accompanied by yellow sun arrows, pale-blue marine flow arrows, or wind vectors.
- **Floating Cursor Probe (`.pxl-scanner-probe`):** Tracks pointer hover over the canvas with live numeric readout (`Sustrato`, `Luz %`, `Nutrientes %`).

### 2.4 Guided Ecological Challenges (`UIManager.js`)

| Challenge ID | Tab Label | Setup | Completion Condition |
| :--- | :--- | :--- | :--- |
| `fern` | *Helecho bajo dosel* | Loads `canopy_competition` (`FOREST`). | Player sows a new `forest_pioneer` under an established `forest_canopy` crown (`\|dx\| <= 40 px`, `dy >= 120 px` below foliage) and grows `>= 20` shoot segments in a two-story forest. |
| `oasis` | *Oasis subterráneo* | Clears seeds over `arid_oasis` rocks + fertilizer pockets (`ARID_CAVE`). | Player sows a new `arid_cactus` that develops `>= 3` root nodes and reaches `energy >= 0.8`. |
| `reef` | *Arrecife en equilibrio* | Clears seeds over `reef_current` rocks + current (`CORAL_REEF`). | Player shifts water flow magnitude by `>= 0.2` via `VECTOR [4]` and grows both `coral_fan` and `coral_branch` to `>= 6` segments each. |

---

## 3. Curated Experiments, Scene Codecs, Grammar Editor & AI Lab

### 3.1 Curated Ecological Experiments (`SimulationEngine.EXPERIMENTS`)

Opening the app without `?s=`, `?id=`, or `#scene=` boots `canopy_competition` pre-stepped `4` ticks so seedlings sprout on frame 1.

| Experiment ID | HUD Label | Biome | Initial Setup | Botanical & Physical Phenomenon |
| :--- | :--- | :---: | :--- | :--- |
| `canopy_competition` | `1. Competencia de Dosel` | `FOREST` | `lightDir = [0.28, 0.96]`, `2× forest_canopy` (`x = 250, 640`), `3× forest_pioneer` (`x = 320, 475, 710`). | Tall canopy trees shade understory ferns while open clearing/diffuse understory light keeps well-lit fronds thriving. |
| `reef_current` | `2. Corriente Marina` | `CORAL_REEF` | 2 seabed rock outcrops (`cols 22, 74`), uniform flow `[0.85, -0.05]`, `2× coral_fan` + `2× coral_branch`. | Contrasts perpendicular gorgonian sea fans against downstream-leaning staghorn corals in nutrient flow. |
| `arid_oasis` | `3. Oasis Subterráneo` | `ARID_CAVE` | 2 rock outcrops (`cols 20, 76`) with `arid_lichen`, plus `arid_cactus` (`cols 42, 60`) paired with rightward fertilizer pockets (`+3..+6` cols). | Highlights lateral root chemotropism bending cactus roots toward moisture alongside shade-tolerant rock lichens. |

### 3.2 Hybrid Sharing, Codecs & Export Formats

- **Online Short Links (`?s=<nanoid(8)>`):** When Neon PostgreSQL is configured, `POST /api/scenes` stores deduplicated `version: 1` scenes in `shared_scenes` (`SHA-256` hash) for compact shared links, while `?id=<nanoid(10)>` loads published Community Gallery terrariums.
- **Offline URL Hash (`#scene=...`):** `UIManager.encodeScene()` selects the shortest codec among binary v2 (`b2.`), LZ77-compressed binary v2 (`z2.`), LZ77-compressed JSON (`z1.`), and plain Base64URL (`eyJ...`), storing baseline-diffed flows, manually fertilized patches, rectangular grid runs, `activeClimate` flags, `bornTick`, `tickCount`, `appParams`, and chronological `events` so `importScene()` replays the scene deterministically.
- **Exports:** Users can download a `1440×600` PNG snapshot (`savePngBtn` / `savePngQuickBtn`), a layered structural vector SVG (`saveSvgBtn` using [`SvgExport.js`](../public/src/lsystem/SvgExport.js) + [`SegmentStyle.js`](../public/src/lsystem/SegmentStyle.js) with groups `roots`, `stems`, `foliage`, `terminals`), or a raw `v1` JSON scene payload.

### 3.3 Live Grammar Editor (`GrammarEditor.js`) & AI Species Lab

- **Live Grammar Editor:** Opens `.hud-modal.grammar-editor-modal` from the **Observar** tab, offering editable `axiom` / `F` / `X` productions, clickable L-System token chips (`F`, `X`, `+`, `-`, `[`, `]`, `&`), biome-safe parameter controls (`angle`, `segmentLength 5..34`, `maxDepth 2..8`, `rootDepth 0..4`, `branchProb 0.15..0.85`, `minLight`, `energyCost`, `rootCost`, `growthIntervalTicks`, `segmentOpacity`, `flowAlignment`, `terminal`, 4 hex color pickers), instant bracket/alphabet validation via [`GrammarValidator.js`](../public/src/lsystem/GrammarValidator.js), and a **live 40-tick inline SVG preview**. Footer actions register the organism directly into the active biome (**Aplicar como especie**), export a tightly framed layered vector (**Exportar SVG**), export species JSON (**Exportar JSON**), or close (**Cerrar**).
- **AI Species Lab (`#ai-species-modal`):** Available whenever `/api/health` reports `features.aiSpecies: true` (via Gemini Flash / OpenAI keys or local `npm run dev:ai-mock`), synthesizing bounded `custom_*` L-System species from natural-language prompts (`3..240` chars) validated against the `{F, X, +, -, [, ], &}` alphabet and persisted in `customSpecies` across scene exports/replays.
