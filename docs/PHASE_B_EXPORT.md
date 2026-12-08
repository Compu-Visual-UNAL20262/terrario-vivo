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
ordered tick list, a `growth` frame tag). Deterministic. Tests:
`test/run_spritesheet.cjs`.

### B3 — Headless CLI
`cli/terrario.mjs` (bin: `terrario`). Commands: `species`, `grow`, `sheet`,
`version`. Zero new dependencies. Tests: `test/run_cli.cjs`.

```bash
terrario species --biome CORAL_REEF
terrario grow --species forest_canopy --ticks 120 --svg tree.svg --bg '#0b1d12'
terrario sheet --species forest_canopy --frames 1,3,8,21 --out sheet/ --columns 4
```

## Deferred by decision

### B2b — PNG rasterization of frames (optional native dependency)
B2a produces vector frames + layout. Turning them into a raster PNG sprite sheet
needs a Node canvas/SVG rasterizer. This is isolated behind one adapter so the
core and CI stay dependency-free until the team opts in.

Evaluated options:

| Option | Verdict |
| :-- | :-- |
| `@napi-rs/canvas` | **Recommended.** Canvas2D API, prebuilt binaries for linux/mac/win, no system libs. Draw the same `SegmentStyle` strokes to a canvas and `toBuffer('image/png')`. |
| `resvg-js` | **Good alternative.** Rasterizes the B1 SVG directly (single source of truth), prebuilt binaries. Composite frames with it, or pair with `sharp`. |
| `canvas` (node-canvas) | Rejected: needs system Cairo/Pango, fragile in CI. |
| `skia-canvas` | Heavier binary; keep as fallback. |

Proposed adapter contract (`core/export/RasterSheet.<impl>.cjs`):
```
rasterize(sheet, frames, { scale }) -> { png: Buffer }
```
It consumes the B2a `sheet` layout + per-frame SVG/geometry and returns a PNG
buffer; the CLI `sheet` command gains `--png out.png` that lazy-requires it and
prints a clear message if the optional dependency is absent.

### B4 — Live grammar editor
Depends on the A4 UIManager split (see `docs/PHASE_A_UIMANAGER_SPLIT.md`).
Reuses the existing Grammar Inspector + `api/_lib/validators.js` clamping.
