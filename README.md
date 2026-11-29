<!-- @owner Ángel -->

# 🌱 Terrario Vivo

**Terrario Vivo** is an interactive 2D cross-section ecosystem simulator powered by **environment-sensitive parametric Open L-Systems**. Built with a zero-build static frontend (`p5.js` v1.11.3 + vanilla ES6+ JavaScript) and optional **Vercel Serverless Functions** backed by **Neon PostgreSQL** and LLM-powered species synthesis, the simulator models real-time botanical growth, light competition, underground root foraging, marine current adaptation, and ecological succession across three contrasting biomes.

- **Academic Context:** Visual Computing (*Computación Visual*) — Universidad Nacional de Colombia, 2026-2 (`Compu-Visual-UNAL20262/terrario-vivo`).
- **Visual Design Philosophy:** High-contrast **Neo-Brutalist / Pixel-Art light theme** (`#e6f4fc` sky backdrop, crisp `#ffffff` cards, `2px solid #1a1a1a` ink outlines, hard offset shadows `3px 3px 0px #1a1a1a`, and semantic accent pills `#facc15` / `#4ade80` / `#fb7185`), inspired by [`presentation-l-systems.vercel.app`](https://presentation-l-systems.vercel.app).
- **Offline-First Resilience:** The static frontend in [`public/`](./public) runs at **100% simulation capability** even when `/api` is unreachable (e.g., local static server or Live Server). Online Gallery and AI Species Lab controls degrade gracefully based on `/api/health`.

---

## 🎯 Project Objectives & Core Pillars

1. **Adaptive 2D Open L-Systems (`LSystemEngine`, `PlantInstance`):**
   - Dual-apex morphogenesis: every terrestrial plant simultaneously grows an aerial shoot (`A`, heading $-\pi/2$) and an underground root system (`R`, heading $+\pi/2$) connected by a **shared energy pool** (`plant.energy`).
   - Stack-based branching (`[` `]`) bounded by strict safety caps (`CONFIG`), deterministic per-plant PRNG, and **reversible dormancy**: shaded or nutrient-starved apices transition to `DORMANT` (rendered dynamically as amber buds on the main canvas) and re-awaken (`ACTIVE`) when sunlight or fertilizer returns.
2. **Ecological Succession & Resource Competition (`Ecosystems`):**
   - Three biomes (**Temperate Forest**, **Coral Reef**, **Arid Cave**), each featuring two ecologically contrasting native species (e.g., fast shallow pioneer fern vs. tall shade-casting canopy tree; perpendicular sea fan vs. oblique branching coral; deep-rooted columnar cactus vs. rock-hugging lichen), plus runtime registration of AI-synthesized `custom_*` species.
3. **Cross-Section 2D Grid Physics (`EnvironmentGrid`, `BrushTool`):**
   - `96 × 60` discrete environmental grid (`CELL_SIZE = 10px`, matching the `960 × 600` canvas) implementing double-buffered von Neumann nutrient diffusion, substrate-specific nutrient regeneration, directional solar ray-marching (`recomputeLight()`), dynamic diagonal shadows, interactive terrain brushes (`SEED`, `OBSTACLE`, `FERTILIZER`, `VECTOR`), an optional nutrient/shadow heatmap, and a real-time **Cell Probe** inspecting substrate, light, and nutrients beneath the pointer.
4. **Pedagogical Live Grammar Inspector & Curated Experiments (`UIManager`, `SimulationEngine`):**
   - Real-time sidebar inspector exposing the active species' axiom, production rules, branching angle $\theta$, shoot/root max depths, dominant tropism, and live per-tick event telemetry (`grown`, `branched`, `dormantShade`, `dormantNutrients`, `blocked`).
   - Three one-click prebuilt experiments (`canopy_competition`, `reef_current`, `arid_oasis`), JSON export, and serverless URL sharing via base64url `#scene=` hashes.
5. **Full-Stack Serverless Persistence & AI Species Lab (`api/`, `ApiClient`):**
   - **Community Gallery (Option A):** Neon PostgreSQL persistence (`GET/POST /api/terrariums`, `GET /api/terrariums/[id]`) with automatic cold-start DDL migration, Zod v1 contract validation, canvas thumbnail capture (`240 × 150` WebP/JPEG), per-IP rate limiting, and `?id=` direct links.
   - **AI Species Lab (Option B):** Natural-language species synthesis (`POST /api/generate-species`) using **Gemini 2.5 Flash** with automatic fallback to **OpenAI** (`gpt-4o-mini`), strict L-System alphabet filtering (`/^[FX+\-\[\]&]*$/`), and hard numeric clamping (`sanitizeSpeciesPreset` + `SpeciesPresetSchema`) to prevent exponential blowup.

---

## 🏗️ High-Level System Architecture

```mermaid
flowchart LR
    subgraph Browser["Browser Client (Zero-Build Static — public/)"]
        HTML["index.html<br/>13 deferred scripts"]
        SK["sketch.js<br/>Composition Root & p5 Loop"]
        SIM["SimulationEngine<br/>6-Step Tick Loop & Validation"]
        ENV["EnvironmentGrid & BrushTool<br/>96x60 Physics & Brushes"]
        LS["LSystemEngine & TurtleRenderer<br/>Open L-Systems & p5.Graphics"]
        UI["AppState, UIManager & ParticleSystem<br/>HUD, Grammar Inspector & Probe"]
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

    subgraph Vercel["Vercel Serverless Functions (api/ — Node.js 20 ESM)"]
        HEALTH["GET /api/health<br/>Feature Flags & Readiness"]
        TERR["GET & POST /api/terrariums<br/>GET /api/terrariums/[id]"]
        GEN["POST /api/generate-species<br/>Sanitizer & Zod Guard"]
        LIB["_lib/db.js · validators.js · rateLimit.js"]

        TERR --> LIB
        GEN --> LIB
    end

    subgraph External["External Cloud Services (Optional)"]
        NEON[("Neon PostgreSQL<br/>terrariums table + indexes")]
        GEMINI["Google Gemini 2.5 Flash<br/>(Primary LLM)"]
        OPENAI["OpenAI Chat Completions<br/>(Fallback LLM)"]
    end

    API_CL -- "GET /api/health" --> HEALTH
    API_CL -- "Gallery CRUD + Thumbnails" --> TERR
    API_CL -- "Species Prompt" --> GEN
    LIB -- "DATABASE_URL<br/>(@neondatabase/serverless)" --> NEON
    GEN -- "GEMINI_API_KEY<br/>(native fetch)" --> GEMINI
    GEN -- "OPENAI_API_KEY<br/>(fallback fetch)" --> OPENAI
```

> For detailed diagrams (13-script dependency graph, 6-step tick sequence diagram, tropism math, SQL DDL, and Zod bounds), see [`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md).

---

## 🚀 Quickstart & Deployment Guide

### Mode 1 — Zero-Dependency Static Frontend (Recommended for Simulation Dev)

Requires no database, no API keys, and no build step. `ApiClient` probes `/api/health`, detects local static mode, and gracefully disables online-only Gallery/AI buttons while keeping the entire simulation, prebuilt experiments, JSON export, and `#scene=` URL sharing 100% functional.

```bash
npm run dev
# Serves public/ at http://127.0.0.1:8000 (alias: npm run dev:static)
```

> **Note:** Always serve directly from the `public/` directory (e.g., via `npm run dev` or VS Code Live Server rooted at `public/`) so relative script paths (`./src/...`, `./lib/p5.min.js`) resolve cleanly across case-sensitive filesystems.

### Mode 2 — Full-Stack Local Development (Frontend + Serverless API)

Requires **Node.js >= 18** (Vercel production uses `nodejs20.x`) and the Vercel CLI (`npm install` includes `vercel` as a `devDependency`).

```bash
npm install
cp .env.example .env   # Fill DATABASE_URL and/or GEMINI_API_KEY
npm run dev:vercel     # Runs: vercel dev --listen 3000
```

- **Frontend:** `http://localhost:3000/`
- **Health check:** `http://localhost:3000/api/health`

> **Avoiding `vercel dev must not recursively invoke itself`:**
> This error occurs if Vercel's *Development Command* invokes `npm run dev` when `dev` itself calls `vercel dev`. To prevent recursion, `package.json` intentionally maps `dev` to the static Python HTTP server (`python3 -m http.server 8000 --directory public`) and exposes Vercel local development under a dedicated script (`npm run dev:vercel`). In Vercel **Project Settings → General → Development Command**, leave the field empty/default so Vercel serves `public/` (`outputDirectory: "public"` in [`vercel.json`](./vercel.json)) and `api/*` automatically.

### Mode 3 — Production Deployment on Vercel

1. Import `Compu-Visual-UNAL20262/terrario-vivo` into Vercel (framework preset: **Other**, build command: empty, output directory: `public` — configured in [`vercel.json`](./vercel.json)).
2. Attach a **Neon PostgreSQL** database via **Vercel Storage → Neon** (automatically injects `DATABASE_URL`). On the first gallery request, [`api/_lib/db.js`](./api/_lib/db.js) executes `ensureSchema()` idempotently to create the `terrariums` table and indexes—no manual SQL migration is required.
3. Add `GEMINI_API_KEY` (and optionally `OPENAI_API_KEY` as automatic fallback) under **Settings → Environment Variables**.
4. Deploy via Git push to `main` or manually with:

```bash
npm run deploy         # Runs: vercel --prod
```

### Available `npm` Scripts

| Script | Command | Purpose |
| :--- | :--- | :--- |
| `npm run dev` | `python3 -m http.server 8000 --directory public` | Serves static frontend at `http://127.0.0.1:8000` without backend. |
| `npm run dev:static` | `python3 -m http.server 8000 --directory public` | Explicit alias for static-only frontend mode. |
| `npm run dev:vercel` | `vercel dev --listen 3000` | Runs static frontend + `/api/*` Serverless Functions on port `3000`. |
| `npm run deploy` | `vercel --prod` | Deploys production build to Vercel. |

---

## 🔐 Environment Variables

Copy [`.env.example`](./.env.example) to `.env` for local full-stack runs. None of these variables are exposed to the browser; they are read exclusively by Node.js Serverless Functions inside `api/`.

| Variable | Required | Default | Description |
| :--- | :---: | :--- | :--- |
| `DATABASE_URL` | Optional | *(empty)* | Neon PostgreSQL SSL connection string (`postgres://USER:PASSWORD@HOST/DB?sslmode=require`). Enables Community Gallery persistence; if unset, gallery endpoints return controlled HTTP `503`. |
| `GEMINI_API_KEY` | Optional | *(empty)* | Google Gemini API key (priority LLM provider: `gemini-2.5-flash`). Enables `POST /api/generate-species`. |
| `OPENAI_API_KEY` | Optional | *(empty)* | OpenAI API key used when `GEMINI_API_KEY` is absent or as automatic fallback if Gemini fails. If both LLM keys are omitted, `/api/generate-species` returns controlled HTTP `503`. |
| `OPENAI_MODEL` | Optional | `gpt-4o-mini` | Custom OpenAI Chat Completions model identifier for species synthesis fallback. |
| `NODE_ENV` | Optional | `development` | Runtime environment (`development` \| `production`). |

---

## ✅ Automated Verification & Audit Commands

Run syntax validation across every JavaScript file and execute all four headless automated test suites (`646` total assertions) in a single command:

```bash
for f in $(find public/src public/sketch.js api test -name '*.js' -o -name '*.cjs'); do node --check "$f" || exit 1; done && node test/run.cjs && node test/run2.cjs && node test/run_api.cjs && node test/run_ai.cjs
```

| Test Suite | Command | Scope | Verified Checks |
| :--- | :--- | :--- | :---: |
| Core Simulation & Tropisms | `node test/run.cjs` | Dual shoot/root branching, shade dormancy & solar awakening, coral perpendicular alignment, cactus root chemotropism, metrics consistency. | `20 / 20 PASS` |
| UX, Experiments & Rendering | `node test/run2.cjs` | Prebuilt experiments (`canopy_competition`, `reef_current`, `arid_oasis`), `#scene=` base64url round-trip, Grammar Inspector telemetry, particle quota (`<= 300`), non-destructive dormancy overlay, deterministic `_cellHash`. | `535 / 535 PASS` |
| Gallery Serverless API | `node test/run_api.cjs` | `GET/POST /api/terrariums`, `GET /api/terrariums/[id]`, Zod validation, `503` without DB, `429` rate limit (`10/min`), `captureThumbnail`, `ApiClient` degradation, Gallery modal DOM. | `35 / 35 PASS` |
| AI Species Synthesis | `node test/run_ai.cjs` | `POST /api/generate-species`, adversarial clamping (`sanitizeSpeciesPreset`), `400`/`405`/`429` (`6/min`)/`503`, custom species simulation & scene serialization round-trip, AI modal & Cell Probe. | `56 / 56 PASS` |

---

## 👥 Team Ownership & Git Branching Strategy

Development is organized across four parallel owners. Every source file carries an explicit `@owner <Name>` header on line 1 (line 2 in `public/index.html`) to isolate module contracts and minimize merge conflicts.

| Owner | Assigned Branch | Owned Files & Responsibilities |
| :--- | :--- | :--- |
| **Ángel** | `feat/angel-core` | Infrastructure (`package.json`, `vercel.json`, `.env.example`, `.gitignore`, `README.md`), all `api/` Serverless Functions & `_lib/`, `public/index.html`, `public/sketch.js`, `public/lib/p5.min.js`, `public/src/config.js`, `public/src/core/ApiClient.js`, `public/src/core/SimulationEngine.js`. |
| **Deivid** | `feat/deivid-environment` | `public/src/environment/EnvironmentGrid.js`, `public/src/environment/BrushTool.js` (2D grid physics, diffusion, directional light sweep, terrain rendering, interactive brushes). |
| **Nicolas** | `feat/nicolas-lsystems` | `public/src/lsystem/Ecosystems.js`, `public/src/lsystem/LSystemEngine.js`, `public/src/lsystem/TurtleRenderer.js` (biome/species presets, dual Open L-System engine, tropisms, incremental `p5.Graphics` renderer). |
| **Ariadna** | `feat/ariadna-ui` | `public/src/ui/AppState.js`, `public/src/ui/UIManager.js`, `public/src/ui/ParticleSystem.js`, `public/style.css` (reactive state store, Neo-Brutalist HUD, Grammar Inspector, Cell Probe, modals, particles). |

```text
main (protected — PRs require passing all 4 test suites)
├── feat/angel-core
├── feat/deivid-environment
├── feat/nicolas-lsystems
└── feat/ariadna-ui
```

**Contract Rule:** Never modify files owned by another teammate without agreeing on contract changes first, and never alter the `<script defer>` load order in [`public/index.html`](./public/index.html).

---

## 📚 Technical Documentation Index

| Document | Contents |
| :--- | :--- |
| [`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md) | Annotated repository tree, 13-script load & DI graph, 6-step tick sequence diagram, Open L-System & tropism mathematics, 2D environmental physics, API endpoints, Neon SQL schema, and Zod clamping bounds. |
| [`docs/ECOSYSTEMS_AND_SPECIES.md`](./docs/ECOSYSTEMS_AND_SPECIES.md) | Full biological catalog for all 3 biomes and 6 native species, interactive brush mechanics (`SEED`, `OBSTACLE`, `FERTILIZER`, `VECTOR`), Cell Probe, curated experiments, v1 scene serialization, `#scene=` sharing, and AI Species Lab workflow. |
| [`docs/AUDIT_RUBRIC_AND_ROADMAP.md`](./docs/AUDIT_RUBRIC_AND_ROADMAP.md) | Requirement-to-code traceability matrix, multi-criteria evaluation & audit rubric with standalone verification commands, and per-branch future calibration roadmap & stretch goals. |
