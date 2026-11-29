# Ecosystems, Species Catalog & Interactive Sandbox Guide

This guide documents the biological presets in [`public/src/lsystem/Ecosystems.js`](../public/src/lsystem/Ecosystems.js), the interactive world-editing brushes in [`public/src/environment/BrushTool.js`](../public/src/environment/BrushTool.js), the real-time Cell Probe and Heatmap overlays, the three curated ecological experiments, scene serialization (`v1`), and the AI Species Synthesis workflow.

Related documentation: [`README.md`](../README.md) · [`docs/ARCHITECTURE.md`](./ARCHITECTURE.md) · [`docs/AUDIT_RUBRIC_AND_ROADMAP.md`](./AUDIT_RUBRIC_AND_ROADMAP.md)

---

## 1. Biome & Species Reference Catalog

All presets follow the **Golden Rule**: they are **pure JSON data** with zero embedded functions. Behavioral execution (growth, branching, tropisms, dormancy) lives exclusively in [`LSystemEngine.js`](../public/src/lsystem/LSystemEngine.js), and visual rendering lives exclusively in [`TurtleRenderer.js`](../public/src/lsystem/TurtleRenderer.js).

### 1.1 Biome Overview

| Biome ID | UI Label (Spanish) | Upper Medium (`substrateTop`) | Lower Substrate (`substrateBottom`) | Plantable Substrates | Nutrient Regeneration Rate | Ambient & Visual Identity |
| :--- | :--- | :---: | :---: | :--- | :--- | :--- |
| `FOREST` | *Bosque Templado* | `AIR` | `SOIL` | `SOIL` | Moderate (`0.03 * dt * target`) | Light sky `#bfe8ff`, drifting pixel clouds, `#38c172` grass strip, `#8d491c` soil with deterministic pebbles; drifting pollen motes. |
| `CORAL_REEF` | *Arrecife de Coral* | `WATER` (base `flowX = 0.4`, `nutrients = 0.2`) | `REEF` | `REEF`, `ROCK` | Flow-driven (`0.05 * dt * target * (0.3 + 0.7 * flowMag)`) | Turquoise water gradient (`#bae6fd → #7dd3fc`), surface caustic rays, `#fde68a` golden sand & reef rocks; rising outlined bubbles. |
| `ARID_CAVE` | *Cueva Árida* | `AIR` | `SAND` | `SAND`, `ROCK` | Very slow (`0.006 * dt * target`) | Warm cream sky `#fef9c3`, soft desert sun, `#eab308`/`#ca8a04` layered sandstone strata & limestone outcrops; suspended golden dust. |

### 1.2 Native Species Grammar & Ecological Parameters

| Parameter | `forest_pioneer` | `forest_canopy` | `coral_fan` | `coral_branch` | `arid_cactus` | `arid_lichen` |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **UI Label** | *Helecho Pionero* | *Árbol de Dosel* | *Coral Abanico* | *Coral Ramificado* | *Cactus Columnar* | *Liquen Rastrero* |
| **Biome** | `FOREST` | `FOREST` | `CORAL_REEF` | `CORAL_REEF` | `ARID_CAVE` | `ARID_CAVE` |
| **Axiom** | `F` | `X` | `F` | `X` | `F` | `F` |
| **Production Rules** | `F → FF+[+F-F-F]-[-F+F+F]` | `X → F[+X][-X]FX`<br/>`F → FF` | `F → F[+F][-F]` | `X → F[+X]F[-X]+X`<br/>`F → FF` | `F → FF[+F][-F]` | `F → F[+F][-F][&F]` |
| **Branch Angle ($\theta$)** | `22°` | `25°` | `32°` | `22°` | `12°` | `42°` |
| **Segment Length** | `8 px` | `10 px` | `8 px` | `8 px` | `10 px` | `5 px` |
| **Max Depth (Shoot / Root)** | `4` / `2` | `7` / `4` | `6` / `0` | `6` / `0` | `5` / `4` | `4` / `0` |
| **Branch Prob (`branchProb`)** | `0.55` | `0.70` | `0.75` | `0.60` | `0.22` | `0.80` |
| **Min Light (`minLight`)** | `0.22` | `0.18` | `0.12` | `0.10` | `0.16` | `0.08` |
| **Energy / Root Cost** | `0.015` / `0.020` | `0.030` / `0.025` | `0.018` / `0.000` | `0.020` / `0.000` | `0.022` / `0.030` | `0.010` / `0.000` |
| **Growth Cadence (ticks)** | `1` | `1` | `1` | `1` | `2` | `1` |
| **Shadow Opacity (`segmentOpacity`)** | `0.18` | `0.42` | `0.14` | `0.20` | `0.30` | `0.10` |
| **Flow Alignment** | `none` | `none` | `perpendicular` | `oblique` | `none` | `none` |
| **Anchor Substrates** | `['SOIL']` | `['SOIL']` | `['REEF', 'ROCK']` | `['REEF', 'ROCK']` | `['SAND']` | `['ROCK']` (`isAnchorable: true`) |
| **Terminal Shape** | `leaf` | `leaf` | `polyp` | `polyp` | `flower` | `polyp` |
| **Dominant Tropism** | Phototropism | Phototropism + Root Chemotropism | Perpendicular Current | Oblique Current | Root Chemotropism | Phototropism |

### 1.3 Species Color Palettes & Terminal Ornaments

| Species ID | Stem (`colorStem`) | Leaf / Upper (`colorLeaf`) | Root (`colorRoot`) | Terminal (`colorTerminal`) | Terminal Geometry (`TurtleRenderer._drawTerminal`) |
| :--- | :---: | :---: | :---: | :---: | :--- |
| `forest_pioneer` | `#22c55e` | `#4ade80` | `#f59e0b` | `#86efac` | `leaf` — `9 × 5 px` rotated ellipse aligned with segment heading. |
| `forest_canopy` | `#166534` | `#22c55e` | `#f59e0b` | `#4ade80` | `leaf` — `9 × 5 px` rotated ellipse; dark trunk blends toward bright foliage by depth. |
| `coral_fan` | `#f43f5e` | `#fb7185` | `#be185d` | `#fda4af` | `polyp` — `6 px` outlined coral polyp with `2 px` white specular dot. |
| `coral_branch` | `#f59e0b` | `#fbbf24` | `#b45309` | `#fcd34d` | `polyp` — `6 px` outlined amber polyp with `2 px` white specular dot. |
| `arid_cactus` | `#15803d` | `#22c55e` | `#f59e0b` | `#fda4af` | `flower` — 5 radial petals (`r = 4 px`) surrounding a `#facc15` yellow center. |
| `arid_lichen` | `#14b8a6` | `#a3e635` | `#0f766e` | `#bef264` | `polyp` — compact teal-to-lime spore nodes clinging to rocky outcrops. |

### 1.4 Ecological Contrasts Inside Each Biome

- **Temperate Forest (`FOREST`):** `forest_pioneer` requires less energy (`0.015`), stays compact (`maxDepth: 4`), and needs brighter sunlight (`minLight: 0.22`). `forest_canopy` invests heavily in deep roots (`rootDepth: 4`) and dense shading (`segmentOpacity: 0.42`), eventually shading neighboring pioneer ferns into reversible `DORMANT` state unless the sun angle shifts.
- **Coral Reef (`CORAL_REEF`):** Both corals have `rootDepth: 0` and absorb dissolved nutrients directly from `WATER` cells at their growing tips. Under horizontal flow, `coral_fan` aligns **perpendicular** to the current to maximize filter-feeding cross-section, while `coral_branch` grows **obliquely** (60% upward, 40% downstream).
- **Arid Cave (`ARID_CAVE`):** `arid_cactus` grows slowly (`growthIntervalTicks: 2`), branches rarely (`branchProb: 0.22`), and extends deep chemotropic roots (`rootDepth: 4`) toward underground fertilizer pockets in nutrient-poor sand. `arid_lichen` requires almost no light (`minLight: 0.08`) or energy (`0.01`), omits roots, and colonizes rock outcrops (`ROCK`).

---

## 2. Interactive Brushes, Heatmap & Cell Probe

Pointer input is strictly filtered by [`public/sketch.js`](../public/sketch.js) (`_eventOnCanvas(event) && _mouseInsideCanvas()`) and delegated to [`BrushTool`](../public/src/environment/BrushTool.js).

### 2.1 Brush Tools (`CONFIG.TOOLS`)

| Tool ID | HUD Button | Interaction Mode | Grid & Simulation Effect | Visual Cursor & Feedback |
| :--- | :--- | :--- | :--- | :--- |
| `SEED` | `🌰 Semilla` | Single click (`onPointerDown`) | Calls `simEngine.spawnPlant(x, y, appState.activeSpeciesId)` using **vertical substrate auto-snap** (`EnvironmentGrid.findPlantableSurface`): clicking in `AIR`/`WATER` drops vertically to the first unobstructed plantable substrate cell; clicking inside substrate snaps to that column's top surface. Returns `null` if no valid substrate exists or `MAX_PLANTS (50)` is reached. | Pointer reticle + dashed vertical drop guide + green `#4ade80` surface landing marker (or red `X` if column is unplantable). Emits biome-specific burst particles (`emitSeedPlant`). |
| `OBSTACLE` | `🪨 Obstáculo` | Click + continuous drag (`radius = 2` cells) | Marks circular neighborhood (`dx² + dy² <= 5`) via `envGrid.paintObstacle(ix, iy, true)`: sets `isObstacle = true`, `opacity = 1.0`, `substrateType = 'ROCK'`, and `isAnchorable = true` in `CORAL_REEF` / `ARID_CAVE`. Immediately calls `envGrid.recomputeLight()` to cast shadows. | Translucent gray circular preview (`50 px` diameter) + rock shard particles (`emitBrushEffect`). |
| `FERTILIZER` | `💧 Fertilizar` | Click + continuous drag (`radius = 2` cells) | Applies soft radial nutrient falloff (`0.3 * max(0, 1 - d / 3)`) via `envGrid.addNutrients()` on non-obstacle `SOIL`, `SAND`, or `WATER` cells. | Translucent green circular preview + green/yellow sparkle particles (`emitBrushEffect`). |
| `VECTOR` | `🧭 Vector` | Click-drag-release (`onPointerUp`) | Computes normalized drag delta `vx = clamp((x2 - x1)/100, -1, 1)`, `vy = clamp((y2 - y1)/100, -1, 1)` (ignored if `< 0.01`). In `CORAL_REEF`, writes `(vx, vy)` to every `WATER` cell (`setFlowVector`). In `FOREST` / `ARID_CAVE`, rotates the global sun direction (`setLightDirection(vx, vy \|\| 1)`), immediately recomputing diagonal shadows and awakening shaded apices. | Outlined `#facc15` drag arrow + persistent top-right corner badge displaying the active *Sol* or *Corriente* vector. |

### 2.2 Heatmap Overlay & Real-Time Cell Probe

- **Heatmap Toggle (`appState.showHeatmap`):** Drawn between terrain and plants (`EnvironmentGrid.drawHeatmap()`). Overlays magenta tiles (`rgb(190, 24, 93)`) proportional to `cell.nutrients` (`> 0.02`) and translucent slate shadow veils (`rgb(30, 41, 59)`) where `cell.light < 0.85`, accompanied by an in-canvas legend (*Nutrientes* / *Sombra (menos luz)*).
- **Real-Time Cell Probe (`UIManager.updateProbe(mouseX, mouseY)`):** Updated every frame from `sketch.js`. Displays the live values of the `10 × 10 px` cell directly beneath the cursor inside the Metrics card:
  - **`Sustrato`**: Effective substrate enum (`AIR`, `WATER`, `SOIL`, `SAND`, `REEF`, or `ROCK` when `cell.isObstacle` is true).
  - **`Luz`**: Transmitted light intensity formatted as an integer percentage (`0%–100%`).
  - **`Nutrientes`**: Available nutrient concentration formatted as an integer percentage (`0%–100%`).

---

## 3. Prebuilt Experiments, Scene Serialization (`v1`) & AI Species Lab

### 3.1 Curated Ecological Experiments (`SimulationEngine.EXPERIMENTS`)

One-click scenarios defined in `SimulationEngine._buildExperiment(id)` showcase core ecological behaviors immediately via `loadExperiment(id) -> importScene(payload)`:

| Experiment ID | HUD Label | Biome | Environmental Setup | Seeded Species | Ecological Phenomenon Demonstrated |
| :--- | :--- | :---: | :--- | :--- | :--- |
| `canopy_competition` | `1. Competencia de Dosel` | `FOREST` | Angled sunlight `lightDir = [0.25, 0.96]`, unobstructed soil. | 2× `forest_canopy` (`x = 260, 700`) + 3× `forest_pioneer` (`x = 420, 540, 820`). | Tall canopy trees accumulate shadow opacity (`0.42`), forcing understory pioneer ferns into reversible shade dormancy (`DORMANT`). Rotating the sun with `VECTOR` re-awakens them. |
| `reef_current` | `2. Corriente Marina` | `CORAL_REEF` | 2 seabed rock outcrops (`r = 3` at cols `22` & `74`) + uniform marine current `flow = [0.85, -0.05]` across all `WATER` cells. | 2× `coral_fan` (cols `30, 42`) + 2× `coral_branch` (cols `58, 68`). | Contrasting flow-response morphologies: perpendicular sea fans vs. oblique branching corals absorbing dissolved nutrients from moving water. |
| `arid_oasis` | `3. Oasis Subterráneo` | `ARID_CAVE` | 2 surface rock outcrops (`r = 2` at cols `20` & `76`) + saturated underground nutrient pockets (`nutrients = 1.0`, rows `50..59`, `dx = +3..+6` cells right of each cactus). | 2× `arid_lichen` (cols `20, 76`) + 2× `arid_cactus` (cols `42, 60`). | Asymmetric root chemotropism (cactus roots curving rightward toward buried fertilizer pockets) alongside rock-dwelling low-light lichens. |

### 3.2 Scene Serialization (`v1`) & URL Sharing

`SimulationEngine.exportScene()` produces a compact, deterministic **`v1` JSON payload** storing only seed coordinates, environmental overrides, and any custom AI species definitions referenced by active plants (growth regenerates procedurally upon import to keep payload size well under the `35 KB` API limit):

```json
{
  "version": 1,
  "biomeId": "FOREST",
  "environment": {
    "biomeId": "FOREST",
    "obstacles": [[22, 49]],
    "nutrients": [[45, 52, 1]],
    "flows": [],
    "lightDir": [0.25, 0.96]
  },
  "seeds": [
    { "x": 260, "y": 480, "speciesId": "forest_canopy" },
    { "x": 420, "y": 480, "speciesId": "custom_a1b2c3" }
  ],
  "customSpecies": [
    { "id": "custom_a1b2c3", "biomeId": "FOREST", "label": "Sauce IA", "...": "..." }
  ]
}
```

- **Serverless `#scene=` URL Codec (`UIManager.encodeScene` / `UIManager.decodeScene`):** Encodes the `v1` JSON string into UTF-8 safe **base64url** (replacing `+` with `-`, `/` with `_`, stripping trailing `=`). On startup, `sketch.js` inspects `window.location.hash` for `#scene=<encoded>` and automatically imports the scene without requiring any backend.
- **Database `?id=` Permalinks:** When the Community Gallery backend is connected, loading or publishing a terrarium updates/generates `?id=<nanoid>` links. On startup (if no `#scene=` hash took precedence), `sketch.js` fetches `GET /api/terrariums/:id` via `ApiClient.getTerrarium(id)` and calls `simEngine.importScene(data.sceneData)`.

### 3.3 AI Species Lab Pipeline (`custom_*`)

When `GET /api/health` reports `features.aiSpecies: true`, the **✨ Crear especie con IA** modal unlocks in the HUD:

1. **Prompt & Inspiration Chips:** Users describe a custom organism (`3..240` characters) for the currently active biome or pick one of three biome-tailored inspiration chips.
2. **Serverless Synthesis (`POST /api/generate-species`):** Rate-limited to `6 req / 60s` per IP. Calls **Gemini 2.5 Flash** (JSON mode, 15s timeout) with automatic fallback to **OpenAI** (`gpt-4o-mini`), then passes raw JSON through `sanitizeSpeciesPreset(raw, biomeId)` and `SpeciesPresetSchema`.
3. **Registration & Runtime Integration:** The backend returns `{ species }` with `id: "custom_" + nanoid(6)`. `UIManager` invokes `Ecosystems.registerCustomSpecies(biomeId, species)`—which enforces `branchDepth === maxDepth`, forces `rootDepth = 0` in `CORAL_REEF`, populates `anchorSubstrates`, marks `isCustom: true`, and freezes the preset—then selects the new species, updates the Live Grammar Inspector, and arms the `SEED` brush.
4. **Full Round-Trip Persistence:** Custom species used in a terrarium are embedded inside `exportScene().customSpecies` and re-registered automatically by `importScene(payload)` before re-seeding, ensuring custom AI species survive JSON exports, `#scene=` links, and Neon PostgreSQL gallery saves.
