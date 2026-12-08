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

### B4 — Live grammar editor
Depends on the A4 UIManager split (see `docs/PHASE_A_UIMANAGER_SPLIT.md`).
Reuses the existing Grammar Inspector + `api/_lib/validators.js` clamping.
