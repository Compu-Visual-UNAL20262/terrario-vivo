# Phase A4 — UIManager split proposal (not yet executed)

`public/src/ui/UIManager.js` is 2,443 lines with ~88 shared `this.*` fields and
100+ methods. Splitting it reduces the largest maintenance risk in the codebase,
but it is **blocked on two team decisions**, so it is documented here rather than
executed unilaterally.

## Why it was not executed in this pass

1. **The 13-script contract is frozen by a test.** `test/verify_redesign.cjs [R6]`
   asserts `public/index.html` has **exactly 13** `<script defer>` tags in a fixed
   order. Adding UI sub-module scripts changes the count and order, so `[R6]`'s
   `expectedOrder` array and the `scripts.length === 13` check must be updated in
   the same change. That is a deliberate architecture-contract change the team
   should sign off on.
2. **Ownership.** `UIManager.js` carries `@owner Ariadna` and `[R6]` verifies it.
   Carving it into new files is a boundary change for that owner, not a silent
   refactor.

Phases A1–A3 (performance, topology, headless core) are complete and unblock
Phase B without this split. A4 is explicitly non-blocking for Phase B.

## Proposed module boundaries

All new files stay classic IIFE scripts exposing `window.*`, loaded **before**
`UIManager.js`. `UIManager` becomes a thin orchestrator that instantiates them
and keeps its public surface intact.

| New file (`public/src/ui/`) | Methods to move |
| :-- | :-- |
| `HudLayout.js` | `_buildHudTabs`, `_buildQuickBar`, `_section`, `switchHudTab`, `_ensureToastHost`, `showToast` |
| `EnvironmentControls.js` | `_sunCompass`, `_diurnalControls`, `_windControls`, `_climatePresets`, `_applyClimatePreset`, `_flowAngle*`, `_applyFlowDirection`, `_syncEnvironmentalControls` |
| `InspectorPanels.js` | `_plantInspector`, `_selectPlantAt`, `_refreshPlantInspector`, `_grammarInspector`, `_refreshGrammar`, `_refreshTelemetry`, `_cellProbe`, `updateProbe` |
| `GalleryPanel.js` | `_galleryPanel`, `_ensureGalleryModal`, `_openGalleryModal`, `_renderExploreView`, `_galleryCard`, `_loadFromGallery`, `_renderPublishView`, `refreshGalleryAvailability`, link/clipboard helpers |
| `AiSpeciesPanel.js` | `_ensureAiModal`, `_openAiModal`, `_submitAiGenerate`, `_aiInspirationChips`, `refreshAiAvailability` |
| `UIManager.js` (kept) | constructor, `build`, `sync`, `_bindShortcuts`, `handleKeyDown`, biome/species selectors, sim controls, PNG/JSON export, `static encodeScene`/`decodeScene` |

## Public surface that must NOT change

Consumed by `sketch.js` and the suites; these signatures are the contract:

```
UIManager.encodeScene / UIManager.decodeScene   (static)
uiManager.build / sync / showToast / updateProbe / refs
uiManager.refreshAiAvailability / refreshGalleryAvailability
uiManager._refreshSpeciesOptions / _refreshGrammar / _refreshTelemetry / _selectPlantAt
```

## Shared-state strategy

The 88 `this.*` fields are the coupling. Options, least to most invasive:
1. **Mixin assignment** (lowest risk): sub-modules are objects of methods
   `Object.assign(UIManager.prototype, HudLayout)` so `this` still owns all
   state. Zero changes to method bodies; only physical relocation. The 13-script
   contract still changes, but nothing else does.
2. Composition (sub-controllers hold a `ui` back-reference) — cleaner but touches
   every `this._field` access; higher risk.

Recommendation: option 1 (prototype mixins). It is a pure code move with no
behavioral delta, so the only test to update is `[R6]`'s script list.

## Verification checklist for when A4 runs

- `node --check` on every new file.
- Update `[R6]` `expectedOrder` + `scripts.length` and keep `@owner Ariadna` on
  each new UI file (or reassign deliberately with the owner).
- `run2.cjs`, `run_api.cjs`, `run_ai.cjs`, `verify_redesign.cjs` all pass.
- Harness DOM stub (`test/harness.cjs` `makeNode`) covers any new DOM API used.
- Manual smoke via `npm run dev`: tabs, quick bar, gallery, AI modal, plant
  inspector, shortcuts all functional.
