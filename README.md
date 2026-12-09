<!-- @owner Ángel -->

# 🌱 Terrario Vivo

**Terrario Vivo** is an interactive 2D cross-section ecosystem simulator powered by **environment-sensitive parametric Open L-Systems**. It combines a zero-build browser frontend (`p5.js` v1.11.3 + vanilla ES6+ classic scripts), a headless **Node.js SDK & CLI** with layered SVG/sprite-sheet exporters, an integrated zero-dependency local full-stack dev server, and **Vercel Serverless Functions** backed by **Neon PostgreSQL** and LLM-based species synthesis.

- **Live Demo:** [`terrario-vivo.vercel.app`](https://terrario-vivo.vercel.app)
- **Visual Design Philosophy:** Official **Pixel-Art Game HUD** (`body.pixel-hud`, wood/paper 9-slice panels, carved-wood sections, 18 custom pixel icons, **Jersey 10**, **Jersey 15**, and **VT323** OFL fonts, paired with a `PX = 2` virtual-grid botanical renderer) over a crisp light Neo-Brutalist palette (`#e6f4fc` sky backdrop, `#ffffff` cards, `2px solid #1a1a1a` outlines, hard offset shadows, semantic accents `#facc15` / `#4ade80` / `#fb7185`).
- **Offline & Local Full-Stack Resilience:** `npm run dev` boots [`scripts/dev-server.mjs`](./scripts/dev-server.mjs) to serve [`public/`](./public) alongside all `/api/*` handlers using `.env.local` / `.env`—so the **AI Species Lab**, **Community Gallery**, and **Short Scene Links** (`?s=`) run locally without logging into Vercel. Even when served purely statically (`npm run dev:static`), the simulation, experiments, Ecological Scanner, Grammar Editor, and PNG/SVG/JSON/#scene= sharing work at 100% client capability.

---

## 🎯 Core Capabilities

1. **Formal Symbol-Stream Open L-Systems (`LSystemEngine`, `PlantInstance`):**
   - Executes each species' authentic `axiom` and `rules` over `{F, X, +, -, [, ], &}` with a deterministic per-plant PRNG seeded via resettable per-engine counters.
   - Models dual shoot/root morphogenesis fed by a shared energy reserve (`[0, 1.6]`), continuous pumping across consolidated `plant.rootNodes`, photosynthetic gain on sunlit shoots, **auxin apical dominance** (`INHIBITED` lateral buds released when leaders stall or are pruned), **Crown Shyness** away from neighboring crowns, **foliar senescence & decomposition** returning litter nutrients to substrate, and **cascade pruning / whole-plant uproot** (`pruneBranch`, `pruneAt`, `uprootPlant`).
   - Differential tropisms preserve wide natural crowns while steering smoothly under tilted sunlight (`VECTOR`) or lateral shadows; shaded apices transition reversibly between `DORMANT` and `ACTIVE`.
2. **`PX = 2` Virtual-Grid Botanical Rendering, Ambient Fauna & 3 Contrasting Biomes (`TurtleRenderer`, `EnvironmentGrid`, `FaunaSystem`, `Ecosystems`):**
   - **Temperate Forest (`FOREST`)**, **Coral Reef (`CORAL_REEF`)**, and **Arid Cave (`ARID_CAVE`)** render via stepped gradients, parallax far scenery silhouettes, deterministic `_cellHash` substrate details, animated living overlays (stalactite water drops, sand trickle, reef/forest ambient life), upward sky extension (`skyExtra`) on tall screens, and procedural weather overlays (`normal`, `rain`, `drought`, `marine`).
   - Renders 6 calibrated native species plus dynamic `custom_*` species onto a `1440×600` (`720×300` virtual pixel) `plantLayer` buffer with `12 px` horizontal pixel-band wind sway (`drawAll`), compiled leaf/flower/fruit stamps (`_spriteCache`), `4–5` pairs of fern pinnae, 3-ribbed spiny saguaros, reticulated coral fans, and translucent roots, complemented by decorative day/night pixel-art fauna (`FaunaSystem`).
3. **Cellular Environmental Physics, Brushes & Ecological Scanner (`EnvironmentGrid`, `BrushTool`, `UIManager`, `sketch.js`):**
   - `144 × 60` (`CELL_SIZE = 10 px`) double-buffered von Neumann diffusion grid supporting substrate regeneration, directional solar ray-marching + **understory diffuse skylight** (`CONFIG.UNDERSTORY_LIGHT`), optional `2°`-quantized diurnal cycling, wind/current flow fields, 5 brushes (`SEED`, `OBSTACLE` with Shift/right-click eraser & rock impact, `FERTILIZER`, `VECTOR`, `PRUNE`), and **Ecological Scanner `[H]`** (`Todo` / `Luz` / `Nutr.` filters, legend, floating cursor probe).
   - **Pixel-Art HUD (v2):** Hanging biome sign & rope-hung **3-tab panel** (`Ambiente`, `Observar`, `Jugar`), sliding **Seed Drawer** with custom AI trigger, **Plant Biological Inspector** + uproot action, **Climate Presets**, **Live Grammar Editor** (`GrammarEditor.js` + `GrammarValidator.js` with 40-tick inline SVG preview), **3 Guided Ecological Challenges**, **3 Curated Experiments**, PNG/SVG/JSON export, `[F]` fullscreen, and touch/mobile ergonomics.
4. **Headless SDK, Exporters & CLI (`core/index.mjs`, `core/export/*`, `cli/terrario.mjs`):**
   - Executes deterministic headless worlds in Node.js without `p5.js` or DOM (`createWorld`), generating layered structural SVGs (`roots | stems | foliage | terminals` via shared [`SegmentStyle.js`](./public/src/lsystem/SegmentStyle.js) & [`SvgExport.js`](./public/src/lsystem/SvgExport.js)), multi-tick vector sprite sheets with TexturePacker/Phaser `atlas.json`, and optional `@resvg/resvg-js` PNG sheets from the `terrario` CLI.
5. **Serverless Persistence, Short Links & AI Species Lab (`api/`, `scripts/dev-server.mjs`, `ApiClient`):**
   - **Neon PostgreSQL:** `GET/POST /api/terrariums`, `GET /api/terrariums/[id]`, and deduplicated (SHA-256) `GET/POST /api/scenes` (`?s=<id>`) with offline `b2.`/`z2.`/`z1.`/`#scene=` codecs and chronological replay.
   - **AI Species Lab:** Natural-language species synthesis (`POST /api/generate-species`) using the **Gemini Flash** model chain (`X-goog-api-key`) with **OpenAI** fallback (`gpt-4o-mini`), strict `{F, X, +, -, [, ], &}` filtering, and Zod bounds checking (`segmentLength: 5..20`).

---

## 🏗️ High-Level System Architecture

```mermaid
flowchart LR
    subgraph Browser["Browser Client (Zero-Build — public/)"]
        HTML["index.html<br/>18 deferred scripts"]
        SK["sketch.js<br/>Composition Root, Pixel HUD & p5 Loop"]
        SIM["SimulationEngine<br/>6-Step Tick, Senescence & Replay"]
        ENV["EnvironmentGrid & BrushTool<br/>144x60 Physics, Scanner & Brushes"]
        LS["LSystemEngine · SegmentStyle · SvgExport<br/>GrammarValidator · TurtleRenderer"]
        UI["AppState · UIManager · GrammarEditor · FaunaSystem<br/>3-Tab HUD, Probe, Fauna & Codecs"]
        API_CL["ApiClient<br/>Health Probe & Graceful Fallback"]

        HTML --> SK
        SK --> SIM & UI & API_CL
        SIM --> ENV & LS
        UI --> SIM & API_CL
    end

    subgraph Headless["Headless Node.js SDK, Exporters & CLI"]
        CORE["core/index.mjs<br/>createWorld() VM Sandbox"]
        EXP["core/export/<br/>SvgExporter · SpriteSheetExporter · RasterSheet"]
        CLI["cli/terrario.mjs<br/>terrario (species | grow | sheet)"]
        CLI --> CORE & EXP
        EXP -. "optional @resvg/resvg-js" .-> RESVG["PNG Sprite Sheet + atlas.json"]
    end

    subgraph Runtime["Backend API Runtime (scripts/dev-server.mjs locally OR Vercel api/)"]
        HEALTH["GET /api/health"]
        TERR["GET/POST /api/terrariums · GET /api/terrariums/[id]"]
        SCENES["GET/POST /api/scenes (?s=)"]
        GEN["POST /api/generate-species"]
        LIB["_lib/db.js · validators.js · rateLimit.js"]
        TERR & SCENES & GEN --> LIB
    end

    subgraph External["External Cloud Services (.env.local / Vercel Env)"]
        NEON[("Neon PostgreSQL")]
        GEMINI["Google Gemini Flash Chain"]
        OPENAI["OpenAI Chat Completions"]
    end

    API_CL --> HEALTH & TERR & SCENES & GEN
    LIB --> NEON
    GEN --> GEMINI & OPENAI
```

> For module contracts, mathematical formulas, SQL DDL, and Zod bounds, see [`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md).

---

## 🚀 Quickstart, CLI & Deployment

Requires **Node.js >= 18** (`npm install`).

### Mode 1 — Local Full-Stack Development (`public/` + `/api/*`)

```bash
npm install
cp .env.example .env.local   # Optional: GEMINI_API_KEY, OPENAI_API_KEY, DATABASE_URL
npm run dev                  # Serves http://localhost:3000 (frontend + local API)
```

### Mode 2 — Offline AI Sandbox & Pure Static Modes

```bash
npm run dev:ai-mock          # Enables built-in deterministic AI mock (LOCAL_AI_MOCK=1)
npm run dev:static           # Serves public/ at http://127.0.0.1:8000 via Python (no Node backend)
```

### Mode 3 — Headless CLI (`cli/terrario.mjs`) & Node SDK (`core/index.mjs`)

```bash
# List species in a biome
node cli/terrario.mjs species --biome CORAL_REEF

# Grow deterministically and export layered SVG + v1 JSON scene
node cli/terrario.mjs grow --biome FOREST --species forest_canopy --ticks 120 --svg tree.svg --out-scene tree.json

# Capture multi-tick sprite frames + TexturePacker/Phaser atlas.json (add --png sheet.png if @resvg/resvg-js is installed)
node cli/terrario.mjs sheet --species forest_canopy --frames 1,5,15,40,80 --out sheet_out --columns 3 --png sheet.png --scale 0.5
```

### Mode 4 — Vercel Development & Production Deploy

> `npm run dev` intentionally runs standalone [`scripts/dev-server.mjs`](./scripts/dev-server.mjs) rather than `vercel dev`. In Vercel **Project Settings -> General -> Development Command**, leave the default empty setting so [`vercel.json`](./vercel.json) (`outputDirectory: "public"`) and `api/*` deploy cleanly.

| Script | Command | Purpose |
| :--- | :--- | :--- |
| `npm run dev` | `node scripts/dev-server.mjs` | Local full-stack server (`public/` + `/api/*` + `.env.local` AI & DB) on port `3000`. |
| `npm run dev:ai-mock` | `LOCAL_AI_MOCK=1 node scripts/dev-server.mjs` | Local server with offline mock species synthesizer when API keys are unset. |
| `npm run dev:static` | `python3 -m http.server 8000 --directory public` | Pure static frontend on port `8000` without backend. |
| `npm run dev:vercel` | `vercel dev --listen 3000` | Optional Vercel CLI local runtime on port `3000`. |
| `npm test` | Sequentially executes all `20` test suites | Full headless suite across core simulation, API, AI, redesign, headless SDK/exports/CLI, renderer, fauna/sky/ground, and benchmarks. |
| `npm run deploy` | `vercel --prod` | Deploys production build to Vercel. |

---

## 🔐 Environment Variables

Copy [`.env.example`](./.env.example) to `.env.local` (or `.env`) for local execution. Variables are read server-side only (`scripts/dev-server.mjs` and `api/`).

| Variable | Required | Default | Description |
| :--- | :---: | :--- | :--- |
| `GEMINI_API_KEY` | Optional | *(empty)* | Google Gemini API key (`gemini-flash-latest` $\rightarrow$ `gemini-flash-lite-latest` $\rightarrow$ `gemini-2.0-flash` via `X-goog-api-key`). |
| `OPENAI_API_KEY` | Optional | *(empty)* | OpenAI fallback key if `GEMINI_API_KEY` is omitted or fails. |
| `OPENAI_MODEL` | Optional | `gpt-4o-mini` | Custom OpenAI model for fallback species generation. |
| `DATABASE_URL` | Optional | *(empty)* | Neon PostgreSQL SSL connection string (`postgres://USER:PASSWORD@HOST/DB?sslmode=require`) for Gallery & `?s=` links. |
| `PORT` / `HOST` | Optional | `3000` / auto | Port & bind host for [`scripts/dev-server.mjs`](./scripts/dev-server.mjs). |
| `LOCAL_AI_MOCK` | Optional | *(empty)* | Set to `1` locally to synthesize deterministic mock species without LLM keys. |
| `NODE_ENV` | Optional | `development` | Standard Node environment flag (`development` \| `production`). |

---

## ✅ Automated Verification Suite

Validate syntax across every JavaScript source file (browser, API, core SDK, CLI, server, and tests) and run the full **20-script** `npm test` suite:

```bash
for f in $(find public/src public/sketch.js api core cli scripts test -name '*.js' -o -name '*.mjs' -o -name '*.cjs'); do node --check "$f" || exit 1; done && npm test
```

> Note: [`deploy-vercel.yml`](./.github/workflows/deploy-vercel.yml) executes the initial 4 fast suites (`run.cjs`, `run2.cjs`, `run_api.cjs`, `run_ai.cjs`) on push to `main` prior to Vercel deployment; run `npm test` locally for complete coverage across all `20` scripts.

| Suite Script | Scope Verified |
| :--- | :--- |
| `node test/run.cjs` | Dual shoot/root branching, shade dormancy & awakening, coral current alignment, cactus root chemotropism, aggregate metrics. |
| `node test/run2.cjs` | Curated experiments, grid baseline-diff/rect compaction, `b2.`/`z2.`/`z1.`/plain codecs, `?s=`/`#scene=` sharing, challenges, Inspector, deterministic replay, particles, terrain hashing. |
| `node test/run_api.cjs` | `GET/POST /api/terrariums`, `GET /api/terrariums/[id]`, `GET/POST /api/scenes` (SHA-256 deduplication, error handling), Zod checks, rate limits, thumbnails, `ApiClient` fallback. |
| `node test/run_ai.cjs` | `POST /api/generate-species`, schema & sanitizer clamping, HTTP error paths, custom species lifecycle, serialization round-trip, probe & modal bindings. |
| `node test/verify_fixes.cjs` | `X-goog-api-key` dispatch, Gemini 3-model fallback chain, `arid_lichen` `ROCK` anchoring & shoot growth. |
| `node test/verify_redesign.cjs` | Architecture doc completeness + `Traceability Matrix`, L-System formal grammar, root pumping & scale, deterministic terrain, HUD tabs/quickbar/shortcuts, `public/` `@owner` & script order. |
| `node test/run_local_dev.cjs` | `.env`/`.env.local` precedence, path traversal block, local `/api/health`, `/api/generate-species` mock, dynamic `/api/terrariums/:id`, `/api/scenes`. |
| `node test/run_topology.cjs` | Persistent `segment.id`/`parentSegId` topology across `pruneBranch` + fallback link handling on serialized/synthetic scenes. |
| `node test/run_lifecycle.cjs` | Foliar senescence stages `0..3`, leaf drop & nutrient litter, cooldown regrowth, bare decomposition & biomass recycling, dense-scene rebuild throttling, `uprootPlant`. |
| `node test/run_core_headless.cjs` | Headless `core/index.mjs` world creation (`createWorld`) across all 3 biomes, deterministic multi-tick simulation without DOM/`p5.js`, custom species & scene round-trip. |
| `node test/run_export.cjs` | [`SegmentStyle.js`](./public/src/lsystem/SegmentStyle.js) & [`SvgExport.js`](./public/src/lsystem/SvgExport.js) / [`SvgExporter.cjs`](./core/export/SvgExporter.cjs) layered vector output (`roots`, `stems`, `foliage`, `terminals`), parity & escaping. |
| `node test/run_spritesheet.cjs` | [`SpriteSheetExporter.cjs`](./core/export/SpriteSheetExporter.cjs) incremental `captureFrames`, TexturePacker/Phaser `atlas.json`, nested sheet `<svg>` alignment. |
| `node test/run_raster.cjs` | [`RasterSheet.cjs`](./core/export/RasterSheet.cjs) optional `@resvg/resvg-js` PNG synthesis, scale multiplier consistency, missing-dependency error fallback. |
| `node test/run_grammar_editor.cjs` | [`GrammarValidator.js`](./public/src/lsystem/GrammarValidator.js) parity with backend Zod limits + [`GrammarEditor.js`](./public/src/ui/GrammarEditor.js) modal validation, 40-tick inline SVG preview, export actions. |
| `node test/run_cli.cjs` | [`cli/terrario.mjs`](./cli/terrario.mjs) end-to-end subcommands (`species`, `grow`, `sheet`, `version`), SVG/JSON/PNG artifact generation & error exit codes. |
| `node test/run_pixel_renderer.cjs` | [`TurtleRenderer.js`](./public/src/lsystem/TurtleRenderer.js) `PX = 2` virtual-grid fidelity, sprite cache reuse, band wind sway, bud markers, and rebuild timing gate (`[P4]`). |
| `node test/run_fauna.cjs` | [`FaunaSystem.js`](./public/src/ui/FaunaSystem.js) biome/schedule species selection, day/night transitions (bats, fireflies, moths, seahorses, jellyfish), and `PX = 2` rendering. |
| `node test/run_sky.cjs` | [`EnvironmentGrid.js`](./public/src/environment/EnvironmentGrid.js) day/twilight/night sky bands, nocturnal clouds, and `skyExtra` rendering. |
| `node test/run_ground.cjs` | [`EnvironmentGrid.js`](./public/src/environment/EnvironmentGrid.js) far scenery, terrain cache fallback/invalidation, cave stalactite drops/sand trickle, forest/reef animated overlays. |
| `node --expose-gc test/benchmark_angel.cjs` | Solar azimuth API, `2°`-quantized diurnal cycle, wind & `readCanopyDensity`, `pruneAt`, rock eraser, pointer mapping, `50`-plant tick performance gate (`[A7]`), heap delta, gallery paging. |

---

## 📚 Documentation Index

| Document | Contents |
| :--- | :--- |
| [`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md) | Repository layout, 17-script load order & DI wiring, 6-step tick + senescence pipeline, math/physics/botanical models, headless SDK/CLI/exporters, API contracts & DDL, and requirement traceability matrix. |
| [`docs/ECOSYSTEMS_AND_SPECIES.md`](./docs/ECOSYSTEMS_AND_SPECIES.md) | Complete biome & 6-species botanical catalog, `PX = 2` morphology, interactive brushes & shortcuts, Pixel-Art HUD v2, Ecological Scanner `[H]`, curated experiments & challenges, live Grammar Editor, and AI Species Lab. |
