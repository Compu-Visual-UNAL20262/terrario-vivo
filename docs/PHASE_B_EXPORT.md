# Phase B — 2D production exports

Status of the market-facing 2D output pipeline. Everything here runs headlessly
on top of `core/index.mjs` (the Phase A3 SDK) and is covered by `npm test`.

## Shipped

### B1 — Layered SVG exporter
`core/export/SvgExporter.cjs`. One `<line>` per segment, grouped into semantic
`<g>` layers (`roots`, `stems`, `foliage`, `terminals`), styled via
`SegmentStyle` so the vector output matches the canvas structurally. Transparent
by default; optional background. Tests: `test/run_export.cjs`.

### B2a — Frame-sequence & atlas exporter (vector, no native deps)
`core/export/SpriteSheetExporter.cjs`. Grows a world through a sorted list of
ticks and emits one layered SVG per frame plus a TexturePacker/Phaser
"JSON (Hash)" `atlas.json` describing a virtual grid (cell size, regions,
ordered tick list, a `growth` frame tag). `composeSheetSvg()` merges the
per-frame SVGs into one full-sheet SVG at the exact atlas coordinates (each
frame nested + positioned), which is what B2b rasterizes. Deterministic.
Tests: `test/run_spritesheet.cjs`.

### B2b — PNG rasterization (optional native dependency)
`core/export/RasterSheet.cjs`. Rasterizes the composed full-sheet SVG from B2a
into a single PNG whose pixels line up 1:1 with `atlas.json`. Chosen rasterizer:
**`@resvg/resvg-js`** (prebuilt binaries, no system libs) — it renders the SAME
B1 SVG the atlas/frames/browser button use, so raster output never diverges from
the vector source of truth. Declared as an `optionalDependency`: if it is not
installed, every other feature and the whole core keep working, and the CLI
reports a clear install hint while still writing the SVG frames + atlas.

- `isAvailable()` → boolean; `rasterize(captured, { scale, background })` →
  `{ png: Buffer, width, height, scale }`. Missing dep throws a catchable error
  with `code === 'RASTERIZER_MISSING'`.
- Transparent RGBA by default; `--scale` multiplies both the PNG and the atlas
  regions in lockstep. Tests: `test/run_raster.cjs` (passes with or without the
  optional dep installed).

### B3 — Headless CLI
`cli/terrario.mjs` (bin: `terrario`). Commands: `species`, `grow`, `sheet`,
`version`. The `sheet` command gains `--png <file>` and `--scale <n>`. Core is
dependency-free; `--png` lazy-loads the optional rasterizer. Tests:
`test/run_cli.cjs`.

```bash
terrario species --biome CORAL_REEF
terrario grow --species forest_canopy --ticks 120 --svg tree.svg --bg '#0b1d12'
terrario sheet --species forest_canopy --frames 1,3,8,21 --out sheet/ --columns 4
terrario sheet --species forest_canopy --frames 1,8,21 --out sheet/ --png sheet.png --scale 2
```

## Deferred by decision

### B2b — PNG rasterization — SHIPPED (see above)
Implemented via `@resvg/resvg-js` as an optional dependency.

### B4 — Live grammar editor — SHIPPED
`public/src/ui/GrammarEditor.js` (a decoupled panel module per
`docs/PHASE_A_UIMANAGER_SPLIT.md`, instantiated by `UIManager`, not a full
split) plus `public/src/lsystem/GrammarValidator.js` (pure, browser+Node
validation/clamping mirroring `api/_lib/validators.js` without the zod dep).

Launched from the Grammar Inspector ("🧬 Editor de Gramática"). Edits axiom,
rules (`F`/`X`), angle, step length, max/root depth, growth cadence, min light,
shade opacity, terminal kind and the four palette colors. Live validation
(alphabet `F X + - [ ] &`, F/X keys only, ≤28 chars/production, balanced
brackets, numeric bounds) toggles the action buttons and shows inline errors
BEFORE anything runs. Actions:
- **Aplicar como especie** — sanitizes, registers a `custom_edit_*` species,
  selects it and arms the SEED tool.
- **Previsualizar en terrario** — registers + plants one specimen and grows it a
  fixed tick count (deterministic preview).
- **Exportar preview SVG** — reuses the B1 pipeline over the live scene.
- **Exportar especie (JSON)** — downloads the bounded preset.

Scripts are now 17 (index.html / core loader / harness / `[R6]`). Tests:
`test/run_grammar_editor.cjs` (30 checks: validation, clamping, simulation
apply, deterministic preview, JSON + SVG export) and `[R5]` launcher assertion.
