# Ecosystems, Species Catalog & Interactive Sandbox Guide

This guide documents the v3.2 biological presets in [`public/src/lsystem/Ecosystems.js`](../public/src/lsystem/Ecosystems.js), trait-calibrated botanical morphology in [`public/src/lsystem/TurtleRenderer.js`](../public/src/lsystem/TurtleRenderer.js), interactive brushes in [`public/src/environment/BrushTool.js`](../public/src/environment/BrushTool.js), HUD ergonomics (`UIManager.js`), curated ecological experiments, scene serialization (`v1`), and the local/cloud AI Species Synthesis workflow.

Related documentation: [`README.md`](../README.md) · [`docs/TEAM_ACTION_PLANS.md`](./TEAM_ACTION_PLANS.md) · [`docs/ARCHITECTURE.md`](./ARCHITECTURE.md) · [`docs/UX_AND_LSYSTEM_AUDIT.md`](./UX_AND_LSYSTEM_AUDIT.md) · [`docs/AUDIT_RUBRIC_AND_ROADMAP.md`](./AUDIT_RUBRIC_AND_ROADMAP.md)

---

## 1. Biome & Species Reference Catalog

All presets follow the **Golden Rule**: they are **pure JSON data** with zero embedded functions. Formal symbol-stream grammar execution (`{F, X, +, -, [, ], &}`), differential tropisms, photosynthetic trickle, and reversible dormancy live exclusively in [`LSystemEngine.js`](../public/src/lsystem/LSystemEngine.js), while trait-aware rendering lives exclusively in [`TurtleRenderer.js`](../public/src/lsystem/TurtleRenderer.js).

### 1.1 Biome Overview

| Biome ID | UI Label (Spanish) | Upper Medium (`substrateTop`) | Lower Substrate (`substrateBottom`) | Plantable Substrates | Nutrient Regeneration Rate | Ambient & Visual Identity |
| :--- | :--- | :---: | :---: | :--- | :--- | :--- |
| `FOREST` | *Bosque Templado* | `AIR` | `SOIL` | `SOIL` | Moderate (`0.03 * dt * target`) | 20-band sky gradient, sunlit beams tracking `lightDir`, soft pixel clouds, parallax hills & spruce horizon silhouette, `#22a65c` grass strip with tufts, layered soil with deterministic pebbles; drifting pollen motes. |
| `CORAL_REEF` | *Arrecife de Coral* | `WATER` (base `flowX = 0.4`, `nutrients = 0.2`) | `REEF` | `REEF`, `ROCK` | Flow-driven (`0.05 * dt * target * (0.3 + 0.7 * flowMag)`) | 20-band turquoise water gradient (`_drawReef`), distant reef ridge silhouettes, solar caustics, current streaks visualizing `(flowX, flowY)`, golden seabed & calcified rocks; rising outlined bubbles. |
| `ARID_CAVE` | *Cueva Árida* | `AIR` | `SAND` | `SAND`, `ROCK` | Very slow (`0.006 * dt * target`) | 20-band ochre twilight sky, sandstone canyon walls & distant dunes, dark cave ceiling vault with stalactites, stratified sand layers; suspended desert dust + glowing subterranean fertilizer cues. |

### 1.2 Native Species Grammar & Ecological Parameters (v3.2 Calibrated)

| Parameter | `forest_pioneer` | `forest_canopy` | `coral_fan` | `coral_branch` | `arid_cactus` | `arid_lichen` |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **UI Label** | *Helecho Pionero* | *Árbol de Dosel* | *Coral Abanico* | *Coral Ramificado* | *Cactus Columnar* | *Liquen Rastrero* |
| **Biome** | `FOREST` | `FOREST` | `CORAL_REEF` | `CORAL_REEF` | `ARID_CAVE` | `ARID_CAVE` |
| **Axiom** | `[+F][-F]F` | `X` | `F` | `X` | `X` | `F` |
| **Production Rules** | `F → F[+&F][-&F]F` | `X → F[+X][-X]FX`<br/>`F → FF` | `F → F[+F][-F]` | `X → F[+X]F[-X]+X`<br/>`F → FF` | `X → FF[+++F--F-F][---F++F+F]FX`<br/>`F → FF` | `F → F[+F][-F][+&F]` |
| **Branch Angle ($\theta$)** | `30°` | `33°` | `29°` | `26°` | `22°` | `48°` |
| **Base Segment Length** | `17 px` | `27 px` | `26 px` | `23 px` | `20 px` | `13 px` |
| **Max Depth (Shoot / Root)** | `5` / `2` | `8` / `4` | `7` / `0` | `7` / `0` | `7` / `4` | `4` / `0` |
| **Branch Prob (`branchProb`)** | `0.70` | `0.72` | `0.84` | `0.78` | `0.65` | `0.85` |
| **Min Light (`minLight`)** | `0.28` | `0.16` | `0.10` | `0.10` | `0.14` | `0.06` |
| **Energy / Root Cost** | `0.014` / `0.015` | `0.022` / `0.018` | `0.014` / `0.000` | `0.016` / `0.000` | `0.018` / `0.020` | `0.008` / `0.000` |
| **Growth Cadence (ticks)** | `2` | `1` | `2` | `2` | `2` | `2` |
| **Shadow Opacity (`segmentOpacity`)** | `0.16` | `0.46` | `0.14` | `0.18` | `0.32` | `0.10` |
| **Flow Alignment** | `none` | `none` | `perpendicular` | `oblique` | `none` | `none` |
| **Anchor Substrates** | `['SOIL']` | `['SOIL']` | `['REEF', 'ROCK']` | `['REEF', 'ROCK']` | `['SAND']` | `['ROCK']` (`isAnchorable: true`) |
| **Terminal Shape** | `leaf` | `leaf` | `polyp` | `polyp` | `flower` | `polyp` |
| **Typical Measured Scale** | `~75–115 px` arched | `~246 px` tall / `~278 px` span | `~175 px` tall / `~214 px` span | `~176 px` tall | `~160 px` tall | `~34+ px` rock spread |

### 1.3 Species Color Palettes & Trait-Aware Botanical Rendering (`TurtleRenderer.js`)

| Species ID | Stem (`colorStem`) | Leaf / Upper (`colorLeaf`) | Root (`colorRoot`) | Terminal (`colorTerminal`) | Trait-Aware Botanical Rendering (`TurtleRenderer.buildGeometry`) |
| :--- | :---: | :---: | :---: | :---: | :--- |
| `forest_pioneer` | `#15803d` | `#22c55e` | `#b45309` | `#86efac` | Outlined rachis stem with **3 pairs of lateral pinnae leaflets** (`_drawFernFrondSegment`) along every aerial segment plus terminal apical frond leaflet. |
| `forest_canopy` | `#6b4226` | `#22c55e` | `#92400e` | `#86efac` | Tapering `#6b4226` woody bark trunk (`12.2 px` base) with light/shadow ridges (`_drawWoodyBranch`) and 3-tone leafy clusters (`_drawFoliageCluster`) on upper boughs (`depth >= 3`) & tips. |
| `coral_fan` | `#e11d48` | `#fb7185` | `#be185d` | `#ffe4e6` | Reticulated rose-crimson gorgonian mesh (`_drawCoralFanSegment`) with cross-fibrils and specular white-dotted polyps along mid/outer ribs. |
| `coral_branch` | `#d97706` | `#fbbf24` | `#b45309` | `#fef08a` | Thick amber staghorn limbs (`9.4 px` base) with calcified upper ridge highlight and glowing pale `#fef08a` axial corallite growth tips. |
| `arid_cactus` | `#15803d` | `#22c55e` | `#b45309` | `#fb7185` | Plump columnar green saguaro stems (`9.5–13.8 px` wide) with vertical rib highlights/shadows, pixel spines (`#451a03`), upward-elbowing lateral arms, and 5-petal rose blossoms (`#facc15` center). |
| `arid_lichen` | `#0d9488` | `#84cc16` | `#0f766e` | `#d9f99d` | Low crustose/foliose teal stems studded with `#84cc16` thallus lobes and `#d9f99d` lime apothecia nodules hugging `ROCK` outcrops. |

> **Roots & Custom AI Species:** Roots render as subtle, semi-transparent `0.8–2.0 px` warm earth filaments (`rgba(rootHex, 0.72)`) rather than bright neon blocks. Any AI-generated `custom_*` species automatically inherits woody bark, 3-tone leaf clusters, polyp fans, or succulent flowers based on its `terminal`, `flowAlignment`, and `maxDepth` traits.

### 1.4 Ecological Contrasts Inside Each Biome

- **Temperate Forest (`FOREST`):** `forest_canopy` builds wide woody crowns (`~246–278 px`) whose upper foliage (`depth >= 3`, `segmentOpacity: 0.46`) casts real shadow cones onto `SOIL` below, placing understory `forest_pioneer` ferns into reversible `DORMANT` state until angled sunlight (`VECTOR`) reaches them. Continuous pumping via `plant.rootNodes` sustains large canopy crowns in fertile soil.
- **Coral Reef (`CORAL_REEF`):** Both corals omit roots (`rootDepth = 0`) and extract dissolved nutrients directly from flowing `WATER` cells. `coral_fan` aligns cleanly perpendicular (`84%` measured vertical-normal alignment) to cross-feed, while `coral_branch` grows obliquely downstream.
- **Arid Cave (`ARID_CAVE`):** `arid_cactus` extends chemotropic roots (`rootDepth = 4`) bending visibly toward buried fertilizer pockets while tall ribbed stems hold reserves in slow-regenerating sand; `arid_lichen` colonizes high-edge `ROCK` outcrops under extreme shade (`minLight: 0.06`).

---

## 2. Interactive Brushes, HUD Layout, Shortcuts & Cell Probe

Pointer input is strictly filtered by [`public/sketch.js`](../public/sketch.js) (`_eventOnCanvas(event) && _mouseInsideCanvas()`) and delegated to [`BrushTool`](../public/src/environment/BrushTool.js).

### 2.1 Brush Tools (`CONFIG.TOOLS`) & Keyboard Shortcuts

| Tool ID | Quick Bar / HUD Button | Key | Interaction Mode | Grid & Simulation Effect | Visual Cursor & Feedback |
| :--- | :--- | :---: | :--- | :--- | :--- |
| `SEED` | `🌰 Semilla` | `1` | Single click (`onPointerDown`) | Calls `simEngine.spawnPlant(x, y, appState.activeSpeciesId)` using **vertical substrate auto-snap** (`findPlantableSurface`), skipping duplicate clicks on the same landed cell and species. Caps at `MAX_PLANTS (50)`. | Reticle + dashed drop line + green `#4ade80` landing dot (or red `X` on unplantable columns); biome burst particles. |
| `OBSTACLE` | `🪨 Obstáculo` | `2` | Click + drag (`radius = 2`); `Shift` / right-click erases | Marks circular neighborhood via `paintObstacle(ix, iy, true)` (`isObstacle = true`, `opacity = 1.0`, `substrateType = 'ROCK'`, anchorable in reef/cave); erase mode restores the row's original substrate (`AIR`/`WATER`/`SOIL`/`SAND`/`REEF`). Recomputes light immediately. | Gray `50 px` circular preview (or red slash when erasing) + rock shard particles. |
| `FERTILIZER` | `💧 Fertilizar` | `3` | Click + drag (`radius = 2`) | Applies soft radial nutrient falloff (`0.3 * max(0, 1 - d / 3)`) on `SOIL`, `SAND`, or `WATER` cells; triggers subtle cyan/emerald substrate glow. | Green `50 px` preview + green/yellow sparkle particles. |
| `VECTOR` | `🧭 Vector` | `4` | Click-drag-release | Sets marine flow `(vx, vy)` across all `WATER` cells in `CORAL_REEF`, or rotates global sunlight `(vx, max(0.38, vy))` in terrestrial biomes, immediately updating diagonal ray-marching shadows and waking shaded apices. | Outlined `#facc15` drag arrow + corner vector readout (`Sol` / `Corriente`). |
| `PRUNE` | `✂️ Podar` | `5` / `P` | Click + drag (`radius = 18 px`) | Calls `simEngine.pruneAt(x, y)` severing targeted aerial segments + descendant subtrees via `pruneBranch()` (protecting seed collar), spawning regrowth buds, releasing auxin-inhibited buds, rebuilding canopy opacity/light, returning litter nutrients, and triggering `turtleRenderer.rebuildAll`. | Scissor reticle + falling-leaf/spark particles (`emitPruneEffect`). |
| — | `▶️/⏸️` · `Heatmap` · `Reiniciar` · `Fullscreen` · `Esc` | `Space` / `H` / `R` / `F` / `Esc` | Global hotkeys (ignored inside `<input>` / `<textarea>` / `<select>`) | `Space` toggles Play/Pause, `H` toggles Nutrient/Shadow Heatmap overlay, `R` resets active biome, `F` toggles fullscreen mode, `Esc` closes open modals. | Synchronized Pixel-HUD controls (`body.pixel-hud`) + non-intrusive Neo-Brutalist toast notifications. |

### 2.2 Official Pixel-Art HUD, Environmental Lab, Heatmap & Cell Probe

- **Official Pixel-Art Game HUD (`body.pixel-hud`, `sketch.js` + `style.css`):** Layered non-destructively over `UIManager`'s 2-tab `#hud-root` (`🎛️ Control` vs. `🧬 Gramática & Info`), displaying playback buttons at top, tool hotbar `1–5` at bottom (with `tool_scissors.png` on slot 5), a round **Heatmap** button, and a collapsible wood-and-paper side panel with a hanging biome sign, species inventory slots (auto-populated from `<select>`, including `custom_*` AI species), sliders (`Velocidad`, `Tropismo`, `Nutrientes`), **Environmental Lab** (Sun Compass `0°–180°`, diurnal toggle & speed, `0°–360°` wind/current control, climate presets), **Plant Biological Inspector** (`ACTIVE` / `DORMANT` / `INHIBITED` buds, root/shoot ratio, energy, trace), **3 Guided Ecological Challenges**, `1440×600` PNG export, Metrics + Cell Probe, Grammar Inspector, Experiments, and Gallery.
- **Responsive `1440 × 600` (`2.4:1`) Stage & Mobile Ergonomics:** Fluid canvas scaling across desktop, tablet, and phone viewports with `touch-action: none`, mapped pointer coordinates (`_toLogicalCoords`), and an automatic rotate-to-landscape prompt (`_setupRotatePrompt`) on portrait phones.
- **First-Run Living Welcome Scene (`sketch.js`):** Opening the root URL without `#scene=`, `?s=`, or `?id=` automatically boots `canopy_competition`, pre-steps `4` initial ticks so saplings and ferns visibly sprout on frame 1, and displays a welcome toast.
- **Heatmap & Cell Probe (`updateProbe`):** `drawHeatmap()` renders magenta nutrient saturation + slate shadow veils; `updateProbe(mouseX, mouseY)` updates live `Sustrato`, `Luz` (`0%–100%`), and `Nutrientes` (`0%–100%`) beneath the pointer.

---

## 3. Prebuilt Experiments, Scene Serialization (`v1`) & AI Species Lab

### 3.1 Curated Ecological Experiments (`SimulationEngine.EXPERIMENTS`)

| Experiment ID | HUD Label | Biome | Environmental Setup | Seeded Species | Ecological Phenomenon Demonstrated |
| :--- | :--- | :---: | :--- | :--- | :--- |
| `canopy_competition` | `1. Competencia de Dosel` | `FOREST` | Angled sunlight `lightDir = [0.28, 0.96]`, healthy open soil. | 2× `forest_canopy` (`x = 250, 640`) + 3× `forest_pioneer` (`x = 320, 475, 710`: two positioned in down-sun understory shade, one in sunlit central clearing). | Wide woody crowns accumulate foliage shade (`segmentOpacity = 0.46` + crown clusters), forcing understory ferns into reversible `DORMANT` state until `VECTOR` rotates the sun. |
| `reef_current` | `2. Corriente Marina` | `CORAL_REEF` | 2 seabed rock outcrops (`r = 3` at cols `22` & `74`) + uniform current `flow = [0.85, -0.05]`. | 2× `coral_fan` (`cols 30, 42`) + 2× `coral_branch` (`cols 58, 68`). | Perpendicular gorgonian sea fans (`>= 80%` normal alignment) contrasting with obliquely leaning staghorn corals in nutrient-carrying flow. |
| `arid_oasis` | `3. Oasis Subterráneo` | `ARID_CAVE` | 2 emerged `ROCK` outcrops (`r = 2` at cols `20` & `76`) + underground nutrient pockets (`nutrients = 1.0`, rows `50..59`, `dx = +3..+6` right of cacti). | 2× `arid_lichen` (anchored on rock at cols `20, 76`) + 2× `arid_cactus` (`cols 42, 60`). | Asymmetric root chemotropism (ribbed saguaro roots bending rightward toward buried fertilizer) paired with rock-encrusting crustose lichens. |

### 3.2 Hybrid Scene Serialization (`v1`), Short Links & Chronological Replay

- **Hybrid Sharing (`UIManager._handleShareScene` & `ApiClient`):**
  - **Online + DB (`?s=<nanoid(8)>`):** When PostgreSQL is configured, `POST /api/scenes` stores `sceneData` in `shared_scenes` (deduplicated by canonical SHA-256 `scene_hash`) and returns a fixed-length ~41-character URL (`?s=<id>`), loaded via `GET /api/scenes?id=<id>` in parallel with `/api/health`.
  - **Offline / Local Fallback (`#scene=...`):** When offline or on `503` / network failure, `UIManager.encodeScene()` automatically picks the shortest URL-safe format among `b2.` (compact binary v2), `z2.` (LZ77-compressed binary v2), `z1.` (LZ77-compressed JSON), and legacy plain Base64URL (`eyJ...`). `EnvironmentGrid.exportOverrides()` diffs flows against biome baselines, exports only explicitly fertilized nutrient cells (`_fertilized`), and compacts contiguous grid runs/rectangles. `UIManager.decodeScene()` decodes all four formats transparently.
- **Gallery Permalinks (`?id=<nanoid(10)>`):** Published terrariums in the Community Gallery (`terrariums` table) continue loading via `?id=<id>`.
- **Deterministic Chronological Replay (`SimulationEngine` + `LSystemEngine`):** `exportScene()` preserves per-seed `bornTick`, total `tickCount`, `appParams` (`tropismStrength`, `nutrientAvailability`, `growthSpeed`, `diurnalEnabled`, `solarTime`, `diurnalSpeed`, `isPaused`), and mid-run `events` (prunes, vectors, brush strokes, slider edits), while `LSystemEngine.resetSequence()` resets `_plantSeq` per engine instance on `reset()`. When `tickCount > 0`, `importScene()` fast-forwards deterministically (suppressing intermediate geometry/particle draws and calling `_rebuildPlantLayer()` once at the end), keeping shaded late-planted seeds faithfully dormant.

### 3.3 AI Species Lab Pipeline (`custom_*` — Local & Production)

When `GET /api/health` reports `features.aiSpecies: true`—either locally via [`scripts/dev-server.mjs`](../scripts/dev-server.mjs) (`npm run dev` with `.env.local`/`.env`, or offline via `npm run dev:ai-mock`) or in production on Vercel—**✨ Crear especie con IA** unlocks:

1. **Prompt & Inspiration Chips:** Users describe an organism (`3..240` characters) or select biome-tailored inspiration chips inside `#ai-species-modal`.
2. **LLM Synthesis (`POST /api/generate-species`):** Rate-limited (`6 req / 60s`), validated (`GenerateSpeciesSchema`), dispatched across the ordered Gemini model chain (`gemini-flash-latest` $\rightarrow$ `gemini-flash-lite-latest` $\rightarrow$ `gemini-2.0-flash` via `X-goog-api-key`) with automatic OpenAI (`gpt-4o-mini`) fallback, and bounded by `sanitizeSpeciesPreset()` + `SpeciesPresetSchema.strict()`.
3. **Runtime Execution & Round-Trip:** Registered via `Ecosystems.registerCustomSpecies(biomeId, species)`, immediately executed faithfully by `LSystemEngine`'s formal `{F,X,+,-,[,],&}` interpreter and rendered via trait-calibrated geometry in `TurtleRenderer`, surviving full `exportScene()` / `importScene()` round-trips.
