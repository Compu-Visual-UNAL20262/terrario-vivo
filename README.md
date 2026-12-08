<!-- @owner Ángel -->

# 🌱 Terrario Vivo

**Terrario Vivo** is an interactive 2D cross-section ecosystem simulator powered by **environment-sensitive parametric Open L-Systems**. Built with a zero-build static frontend (`p5.js` v1.11.3 + vanilla ES6+ JavaScript), an integrated zero-dependency **local Node.js full-stack dev server**, and **Vercel Serverless Functions** backed by **Neon PostgreSQL** and LLM-powered species synthesis, the simulator models real-time botanical growth, light competition, underground root nutrient pumping, marine current adaptation, and ecological succession across three contrasting biomes.

- **Live Demo:** [`terrario-vivo.vercel.app`](https://terrario-vivo.vercel.app)
- **Academic Context:** Visual Computing (*Computación Visual*) — Universidad Nacional de Colombia, 2026-2 (`Compu-Visual-UNAL20262/terrario-vivo`).
- **Visual Design Philosophy:** Official **Pixel-Art Game HUD** (`body.pixel-hud`, wood/paper 9-slice panels, custom pixel icons, **Silkscreen** + **Pixelify Sans** OFL typography) layered over the high-contrast **Neo-Brutalist light theme** (`#e6f4fc` sky backdrop, `#ffffff` cards, `2px solid #1a1a1a` ink outlines, hard offset shadows `3px 3px 0px #1a1a1a`, and semantic accent pills `#facc15` / `#4ade80` / `#fb7185`), inspired by [`presentation-l-systems.vercel.app`](https://presentation-l-systems.vercel.app).
- **Local Full-Stack AI & Offline Resilience:** Running `npm run dev` boots [`scripts/dev-server.mjs`](./scripts/dev-server.mjs) which serves [`public/`](./public) alongside all `/api/*` handlers using `.env.local` / `.env`—so the **AI Species Lab** (`GEMINI_API_KEY` / `OPENAI_API_KEY`), **Community Gallery**, and **Short Scene Links** (`DATABASE_URL`) work **locally without deploying or logging into Vercel**. Even when served statically without `/api`, the frontend runs at **100% simulation capability** with graceful degradation.

---

## 🎯 Project Objectives & Core Pillars

1. **Formal Symbol-Stream Open L-Systems (`LSystemEngine`, `PlantInstance`):**
   - Executes each species' authentic `axiom` and `rules` over `{F, X, +, -, [, ], &}` (internode elongation `F -> FF`, meristem expansion `X`, signed branch turns `+`/`-`, bracketed daughter apices `[ ... ]`, and gravitational weeping droop `&`).
   - Dual-apex morphogenesis with a **shared energy pool** (`plant.energy`), sustained by continuous subterranean pumping from consolidated `plant.rootNodes` plus mild photosynthetic recovery on sunlit aerial shoots, bounded by `CONFIG` safety limits (`MAX_PLANT_AGE = 180`, `MAX_MODULES_PER_PLANT = 1500`).
   - **Adaptive Plant Physiology:** Hormonal **auxin apical dominance** (`INHIBITED` lateral buds released on leader stall/prune), **Crown Shyness** (*Timidez del Dosel*) steering upper shoots away from crowded neighbor canopies, **cascade pruning & regrowth** (`pruneBranch` + `TurtleRenderer.rebuildAll`), and periodic **foliage senescence** recycling nutrients into the substrate (`advanceSenescence`).
   - **Differential tropisms** preserve wide crown spread (`160–278 px`) under overhead sun so tall canopies cast real shade onto understory neighbors, while steering sharply under angled sunlight (`VECTOR`) or lateral shadow edges. Shaded/starved apices transition reversibly (`DORMANT` ↔ `ACTIVE`).
2. **Trait-Aware Botanical Rendering & Deterministic Biomes (`TurtleRenderer`, `EnvironmentGrid`, `Ecosystems`):**
   - Three biomes (**Temperate Forest**, **Coral Reef**, **Arid Cave**) rendered with stepped pixel-art sky/water gradients, horizontally scaled decorative horizon/reef/cave silhouettes (`_decorScaleX()`), grass tufts, ambient shadow veils, and deterministic `_cellHash` substrate cues.
   - Six contrasting native species plus custom AI species (`custom_*`) rasterized incrementally onto a `1440 × 600` `p5.Graphics` layer with dynamic per-frame wind/current foliage sway (`_drawFoliageSway`) and autumn senescence tinting: woody bark trunks & 3-tone leaf clusters (`forest_canopy`), arched fronds with paired lateral pinnae (`forest_pioneer`), reticulated polyp fans (`coral_fan`), staghorn tips (`coral_branch`), ribbed saguaro cacti with spines & flowers (`arid_cactus`), rock-hugging lichens (`arid_lichen`), and thin semi-transparent roots.
3. **Cross-Section 2D Grid Physics & Pixel-Art Game HUD (`EnvironmentGrid`, `BrushTool`, `UIManager`, `sketch.js`):**
   - `144 × 60` grid (`CELL_SIZE = 10 px`, `8,640` cells) implementing double-buffered von Neumann nutrient diffusion, substrate regeneration, directional solar ray-marching (`recomputeLight()`), 5 interactive brushes (`SEED` with duplicate-click prevention on identical cell/species, `OBSTACLE` with Shift/right-click rock eraser, `FERTILIZER`, `VECTOR`, `PRUNE`), direct sun-angle API with an opt-in diurnal cycle, atmospheric wind and `O(1)` canopy-density snapshots, heatmap overlay, and real-time **Cell Probe**.
   - **Official Pixel-Art HUD & Environmental Laboratory:** Layered non-destructively over the 2-tab `#hud-root` (`🎛️ Control` / `🧬 Gramática & Info`) via `sketch.js` (`_setupPixelHud()`): top playback controls, bottom inventory hotbar (`1–5` / `P`), round Heatmap toggle, collapsible wood/paper side panel with hanging biome sign, species slots, **Environmental Lab** (Sun Compass Dial, diurnal toggle & speed, `0°–360°` wind/current control, climate presets), **Plant Biological Inspector** (`ACTIVE` / `DORMANT` / `INHIBITED` buds), **3 Guided Ecological Challenges**, `1440×600` PNG export, `[F]` fullscreen mode, 3-tier responsive scaling (`2.4:1` wide world) with touch pointer mapping (`_toLogicalCoords()`), mobile landscape-rotate prompt, shortcuts (`Space`, `1–5`/`P`, `H`, `R`, `F`, `Esc`), 3 curated experiments, and a living first-run welcome scene.
4. **Full-Stack Persistence, Hybrid Short Links & AI Species Lab (`api/`, `scripts/dev-server.mjs`, `ApiClient`):**
   - **Community Gallery (Option A):** Neon PostgreSQL persistence (`GET/POST /api/terrariums`, `GET /api/terrariums/[id]`) with automatic cold-start DDL migration, Zod v1 validation, canvas thumbnail capture (`240 × 150`), rate limiting, and `?id=` permalinks.
   - **Hybrid Short Scene Links & Faithful Replay:** `POST/GET /api/scenes` persists deduplicated (SHA-256) scene snapshots in `shared_scenes` for compact `?s=<nanoid(8)>` URLs (~41 chars), falling back offline to compact binary `b2.`/`z2.`/`z1.` `#scene=` hashes (with biome-baseline diffing and rectangular grid run compaction). `SimulationEngine` records `bornTick`, `tickCount`, `appParams`, and mid-run `events` alongside per-engine `_plantSeq` resets so shared links reproduce the original ecosystem deterministically.
   - **AI Species Lab (Option B):** Natural-language species synthesis (`POST /api/generate-species`) using **Gemini Flash** model-chain fallback (`X-goog-api-key` header) with **OpenAI** (`gpt-4o-mini`) fallback, strict alphabet filtering `/^[FX+\-\[\]&]*$/`, and hard bounds (`sanitizeSpeciesPreset`).

---

## 🏗️ High-Level System Architecture

```mermaid
flowchart LR
    subgraph Browser["Browser Client (Zero-Build Static — public/)"]
        HTML["index.html<br/>13 deferred scripts"]
        SK["sketch.js<br/>Composition Root, Pixel HUD & p5 Loop"]
        SIM["SimulationEngine<br/>6-Step Tick, Timeline & Replay"]
        ENV["EnvironmentGrid & BrushTool<br/>144x60 Physics & Brushes"]
        LS["LSystemEngine & TurtleRenderer<br/>Symbol-Stream L-Systems & p5.Graphics"]
        UI["AppState, UIManager & ParticleSystem<br/>HUD, b2./z1. Codec, Probe & Modals"]
        API_CL["ApiClient<br/>Health Probe & Graceful Degradation"]

        HTML --> SK
        SK --> SIM
        SK --> UI
        SK --> API_CL
        SIM --> ENV
        SIM --> LS
        UI --> SIM
        UI --> API_CL
    end

    subgraph Runtime["Backend API Runtime (scripts/dev-server.mjs locally OR Vercel Serverless api/)"]
        HEALTH["GET /api/health<br/>Feature Flags & Readiness"]
        TERR["GET & POST /api/terrariums<br/>GET /api/terrariums/[id]"]
        SCENES["GET & POST /api/scenes<br/>Short ?s= Links (SHA-256 Dedup)"]
        GEN["POST /api/generate-species<br/>Sanitizer & Zod Guard"]
        LIB["_lib/db.js · validators.js · rateLimit.js"]

        TERR --> LIB
        SCENES --> LIB
        GEN --> LIB
    end

    subgraph External["External Cloud Services (via .env.local / .env / Vercel Env)"]
        NEON[("Neon PostgreSQL<br/>terrariums + shared_scenes")]
        GEMINI["Google Gemini Flash Chain<br/>(Primary LLM — X-goog-api-key)"]
        OPENAI["OpenAI Chat Completions<br/>(Fallback LLM)"]
    end

    API_CL -- "GET /api/health" --> HEALTH
    API_CL -- "Gallery CRUD + Thumbnails" --> TERR
    API_CL -- "Short ?s= Snapshots" --> SCENES
    API_CL -- "Species Prompt" --> GEN
    LIB -- "DATABASE_URL" --> NEON
    GEN -- "GEMINI_API_KEY" --> GEMINI
    GEN -- "OPENAI_API_KEY" --> OPENAI
```

> For detailed diagrams, equations, SQL DDL, and Zod bounds, see [`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md).

---

## 🚀 Quickstart & Deployment Guide

### Mode 1 — Full-Stack Local Development with AI & DB (Recommended)

Requires **Node.js >= 18**. [`scripts/dev-server.mjs`](./scripts/dev-server.mjs) automatically loads `.env` and `.env.local` (preserving Vercel precedence: shell env > `.env.local` > `.env`), serves [`public/`](./public), and executes all [`api/`](./api) endpoints natively—enabling **AI Species Lab** and **Gallery** locally without needing `vercel login`.

```bash
npm install
cp .env.example .env.local   # Add GEMINI_API_KEY (and optional DATABASE_URL)
npm run dev                  # Serves frontend + /api/* at http://localhost:3000
```

- **Frontend:** `http://localhost:3000/`
- **Health check:** `http://localhost:3000/api/health` (`features.aiSpecies: true` when `GEMINI_API_KEY` or `OPENAI_API_KEY` is present)

### Mode 2 — Offline AI UI Sandbox (No API Keys / Offline Mode)

To test `#ai-species-modal` end-to-end without network access or API quota, enable the built-in deterministic mock synthesizer:

```bash
npm run dev:ai-mock          # Starts dev-server.mjs with LOCAL_AI_MOCK=1 when no keys exist
```

### Mode 3 — Zero-Node Static Frontend

Requires no Node.js runtime or keys. `ApiClient` probes `/api/health`, detects static mode, and gracefully disables online-only AI/Gallery buttons while keeping simulation, experiments, JSON export, and `#scene=` sharing 100% operational:

```bash
npm run dev:static           # Serves public/ at http://127.0.0.1:8000 via Python http.server
```

### Mode 4 — Vercel CLI Dev & Production Deploy

> **Avoiding `vercel dev must not recursively invoke itself`:** `npm run dev` intentionally runs Node's standalone [`scripts/dev-server.mjs`](./scripts/dev-server.mjs) rather than `vercel dev`. In Vercel **Project Settings → General → Development Command**, leave the field empty/default so [`vercel.json`](./vercel.json) (`outputDirectory: "public"`) and `api/*` deploy cleanly.

```bash
npm run dev:vercel           # Optional Vercel CLI local emulator (port 3000)
npm run deploy               # Deploy production build to Vercel
```

| Script | Command | Purpose |
| :--- | :--- | :--- |
| `npm run dev` | `node scripts/dev-server.mjs` | Local full-stack server (`public/` + `/api/*` + `.env.local` AI & DB) on port `3000`. |
| `npm run dev:ai-mock` | `LOCAL_AI_MOCK=1 node scripts/dev-server.mjs` | Local dev server with offline prompt-aware AI species mock (only if keys unset). |
| `npm run dev:static` | `python3 -m http.server 8000 --directory public` | Pure static-only frontend on port `8000` without backend. |
| `npm run dev:vercel` | `vercel dev --listen 3000` | Vercel CLI local runtime on port `3000`. |
| `npm test` | Runs all 8 test suites sequentially | Full headless verification suite (`851` assertions across simulation, API, short links, AI, redesign, local server, and Ángel's core contracts + CPU benchmark). |
| `npm run deploy` | `vercel --prod` | Deploys production build to Vercel. |

---

## 🔐 Environment Variables

Copy [`.env.example`](./.env.example) to `.env.local` (or `.env`) for local runs. Variables are read exclusively on the server (`scripts/dev-server.mjs` and `api/`), never exposed to browser JS.

| Variable | Required | Default | Description |
| :--- | :---: | :--- | :--- |
| `GEMINI_API_KEY` | Optional | *(empty)* | Google Gemini API key (tries `gemini-flash-latest` $\rightarrow$ `gemini-flash-lite-latest` $\rightarrow$ `gemini-2.0-flash` via `X-goog-api-key`). Enables `POST /api/generate-species`. |
| `OPENAI_API_KEY` | Optional | *(empty)* | OpenAI fallback key if `GEMINI_API_KEY` is omitted or returns an error. |
| `OPENAI_MODEL` | Optional | `gpt-4o-mini` | Custom OpenAI Chat Completions model for fallback species generation. |
| `DATABASE_URL` | Optional | *(empty)* | Neon PostgreSQL SSL connection string (`postgres://USER:PASSWORD@HOST/DB?sslmode=require`). Enables Community Gallery CRUD. |
| `PORT` / `HOST` | Optional | `3000` / auto | Port & bind host for [`scripts/dev-server.mjs`](./scripts/dev-server.mjs). |
| `LOCAL_AI_MOCK` | Optional | *(empty)* | Set to `1` in local dev only to enable offline mock AI generation when no LLM keys exist. |

---

## ✅ Automated Verification & Audit Commands

Run syntax validation across every JavaScript file and execute all eight headless automated test suites (**851 total assertions**, **0 failures**):

```bash
for f in $(find public/src public/sketch.js api scripts test -name '*.js' -o -name '*.mjs' -o -name '*.cjs'); do node --check "$f" || exit 1; done && npm test
```

| Test Suite | Command | Scope | Verified Checks |
| :--- | :--- | :--- | :---: |
| Core Simulation & Tropisms | `node test/run.cjs` | Dual shoot/root branching, shade dormancy & solar awakening, coral perpendicular alignment, cactus root chemotropism, metrics consistency. | `20 / 20 PASS` |
| UX, Experiments & Faithful Replay | `node test/run2.cjs` | Prebuilt experiments (`canopy_competition`, `reef_current`, `arid_oasis`), grid baseline-diff/rect compaction, `b2.`/`z2.`/`z1.`/legacy `#scene=` codecs, hybrid `?s=`/`#scene=` flow, `BrushTool` seed dedup, deterministic chronological replay, Grammar Inspector, particle cap (`<= 300`), non-destructive dormancy overlay, deterministic `_cellHash`. | `548 / 548 PASS` |
| Gallery & Short Link Serverless API | `node test/run_api.cjs` | `GET/POST /api/terrariums`, `GET /api/terrariums/[id]`, `GET/POST /api/scenes` (SHA-256 deduplication, `400`/`404`/`503`), Zod validation, `503` without DB, `429` rate limit, thumbnails, `ApiClient` degradation, Gallery modal. | `43 / 43 PASS` |
| AI Species Synthesis | `node test/run_ai.cjs` | `POST /api/generate-species`, adversarial clamping, `400`/`405`/`429`/`503`, custom species simulation & round-trip serialization, AI modal & Cell Probe. | `56 / 56 PASS` |
| Gemini Fallback & Rock Lichen | `node test/verify_fixes.cjs` | `X-goog-api-key` header, 3-model Gemini fallback chain, `arid_lichen` `ROCK` anchoring & shoot growth. | `7 / 7 PASS` |
| Botanical & UX Redesign Audit | `node test/verify_redesign.cjs` | Audit presence, formal grammar (`+`, `-`, `[`, `]`, `&`, `X`, `F`), root pumping & botanical scale (`Forest >= 180px`, `Cactus >= 100px`, corals `>= 130px`), deterministic terrain (`0` `Math.random`), 2-tab HUD + quick bar + shortcuts + `@owner`/`index.html` integrity. | `65 / 65 PASS` |
| Local Full-Stack Dev Server | `node test/run_local_dev.cjs` | `.env` / `.env.local` parsing & precedence, path traversal block, local `/api/health`, `/api/generate-species` (`503` & `200` mock), dynamic `/api/terrariums/:id`, local HTTP `POST/GET /api/scenes`. | `23 / 23 PASS` |
| Core Contracts & CPU Benchmark | `node --expose-gc test/benchmark_angel.cjs` | Sun angle API, quantized diurnal cycle (bit-identical when off), wind + `O(1)` canopy density snapshots, `pruneAt` waking shaded ferns, rock eraser, responsive pointer mapping (`1440×600`), `50`-plant / `6,555`-segment `runTick(0.25) < 4 ms`, heap stability, gallery `?offset=` paging. | `89 / 89 PASS` |

---

## 👥 Team Ownership & Milestone Status

Development across the adaptive L-System & responsive frontend milestone is partitioned cleanly across **4 active developers**. Existing `@owner` headers on files are preserved for CI contract compatibility (`verify_redesign.cjs` `[R6]`):

| Developer | Branch | Owned / Assigned Scope | Milestone Status / Focus |
| :--- | :--- | :--- | :--- |
| **Ángel** | `main` *(from `feat/angel-core`)* | Core (`config.js`, `SimulationEngine.js`, `ApiClient.js`, `sketch.js`), all `api/` functions, `scripts/dev-server.mjs`, & physics/brush contracts (`EnvironmentGrid.js`, `BrushTool.js` — preserving historical `@owner Deivid` headers) | ✅ **Delivered:** Direct solar azimuth/diurnal physics, wind/canopy-density snapshots, `PRUNE` & obstacle-eraser hooks, responsive pointer scaling, CPU benchmarks, hybrid short scene links (`api/scenes.js`, `b2.` codec), and deterministic chronological scene replay. |
| **Nicolas** | `feat/nicolas-lsystems` | `public/src/lsystem/Ecosystems.js`, `public/src/lsystem/LSystemEngine.js`, `public/src/lsystem/TurtleRenderer.js` | **Adaptive L-System Physiology:** Auxin apical dominance & axillary regrowth, crown shyness, pruned subtree rebuilds, dynamic wind-sway overlay, seasonal leaf senescence & seed dispersal. *(Per-engine `_plantSeq` reset integrated on `main`.)* |
| **Ariadna** | `feat/ariadna-ui` | `public/src/ui/AppState.js`, `public/src/ui/UIManager.js`, `public/src/ui/ParticleSystem.js` | **Direct Controls & Pedagogical Lab:** Interactive Sun Compass Dial, climate/wind controls, `PRUNE` brush UI & cut particles, clickable Plant Biological Inspector, guided ecological challenges, modal a11y & PNG capture. |
| **Farid** | `main` *(from `exp/farid-pixel-hud`)* | `public/style.css`, `public/assets/`, & coordinated responsive layout/Pixel-HUD hooks (`sketch.js`, `EnvironmentGrid.js`) | ✅ **Delivered on `main` (PR #1):** `1440×600` (`144×60`) wide world, 3-tier responsive layout, touch ergonomics, `[F]` fullscreen mode, mobile landscape prompt, and official Pixel-Art Game HUD (wood/paper panels, hotbar `1–4`, species slots, Silkscreen & Pixelify Sans OFL fonts). |

> See [`docs/TEAM_ACTION_PLANS.md`](./docs/TEAM_ACTION_PLANS.md) for detailed action items, shared cross-branch interface contracts, and creative freedom guidelines for each developer.

```text
main (protected — PRs require passing node --check & npm test; 851 checks)
├── feat/angel-core        (merged / core contracts & hybrid replay on main)
├── exp/farid-pixel-hud    (merged via PR #1 — 1440x600 & Pixel-Art HUD on main)
├── feat/nicolas-lsystems  (active)
└── feat/ariadna-ui        (active)
```

---

## 📚 Technical Documentation Index

| Document | Contents |
| :--- | :--- |
| [`docs/TEAM_ACTION_PLANS.md`](./docs/TEAM_ACTION_PLANS.md) | **4-developer sprint split** (Ángel, Nicolas, Ariadna, Farid), shared interface contracts, CI preservation guardrails, and creative freedom guidelines. |
| [`docs/UX_AND_LSYSTEM_AUDIT.md`](./docs/UX_AND_LSYSTEM_AUDIT.md) | 6-dimension technical, botanical, energy, tropism, performance, and UX audit with pre-redesign measurements and v3.2 resolution summary. |
| [`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md) | Annotated repository tree, 13-script load & DI graph, 6-step tick + root pumping pipeline, Open L-System & tropism equations, 2D environmental physics, local dev server & Vercel API contracts. |
| [`docs/ECOSYSTEMS_AND_SPECIES.md`](./docs/ECOSYSTEMS_AND_SPECIES.md) | Full v3.2 biological & morphological catalog for all 3 biomes and 6 native species, interactive brushes, shortcuts, quick bar, curated experiments, serialization, and local/cloud AI Species Lab workflow. |
| [`docs/AUDIT_RUBRIC_AND_ROADMAP.md`](./docs/AUDIT_RUBRIC_AND_ROADMAP.md) | Requirement-to-code traceability matrix, verification rubric across all 8 test suites (`851` checks), and milestone roadmap aligned with the 4-developer split. |
