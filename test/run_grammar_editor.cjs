// Phase B4 — live grammar editor: validation, clamping, simulation apply,
// preview determinism, and export. Runs headlessly via the test harness.
'use strict';

const fs = require('fs');
const path = require('path');
const { bootSimWorld, makeGraphics } = require('./harness.cjs');

let passed = 0;
let failed = 0;
function check(cond, msg) {
  if (cond) { passed++; return; }
  failed++;
  console.error('  ✗ ' + msg);
}

function makeUi(biomeId = 'FOREST') {
  const w = bootSimWorld();
  const appState = new w.AppState();
  const envGrid = new w.EnvironmentGrid();
  const lsystemEngine = new w.LSystemEngine();
  const turtleRenderer = new w.TurtleRenderer();
  turtleRenderer.plantLayer = makeGraphics(1440, 600);
  turtleRenderer._ready = true;
  const particleSystem = new w.ParticleSystem();
  const sim = new w.SimulationEngine({ envGrid, appState, lsystemEngine, turtleRenderer, particleSystem });
  appState.activeBiomeId = biomeId;
  sim.reset(biomeId);
  const api = new w.ApiClient();
  const ui = new w.UIManager({ appState, simEngine: sim, apiClient: api });
  ui.build();
  return { w, appState, sim, ui };
}

console.log('\n[GE1] GrammarValidator: validation rules');
{
  const { w } = makeUi();
  const V = w.GrammarValidator;
  check(Boolean(V), 'GrammarValidator is exposed on window');

  check(V.validateGrammar({ axiom: 'X', rules: { X: 'F[+X][-X]FX', F: 'FF' } }).ok,
    'a well-formed grammar validates');
  check(!V.validateGrammar({ axiom: '', rules: { F: 'FF' } }).ok, 'empty axiom is rejected');
  check(!V.validateGrammar({ axiom: 'X', rules: {} }).ok, 'no rules is rejected');
  check(!V.validateGrammar({ axiom: 'XZ9', rules: { X: 'F' } }).ok, 'axiom with foreign symbols is rejected');
  check(!V.validateGrammar({ axiom: 'X', rules: { X: 'F[+X' } }).ok, 'unbalanced brackets are rejected');
  check(!V.validateGrammar({ axiom: 'X', rules: { Q: 'FF' } }).ok, 'rule keys other than F/X are rejected');
  check(!V.validateGrammar({ axiom: 'X', rules: { X: 'F'.repeat(40) } }).ok,
    `a production over ${V.LIMITS.RULE_MAX} chars is rejected`);
  check(V.bracketsBalanced('F[+F[-F]]F') && !V.bracketsBalanced('F]['), 'bracketsBalanced detects mismatches');
}

console.log('\n[GE2] GrammarValidator: clamping / sanitize');
{
  const { w } = makeUi();
  const V = w.GrammarValidator;
  const dirty = {
    label: '  My Tree  ', axiom: 'X!!', rules: { X: 'F[+X]@#', F: 'FF', Q: 'bad' },
    angle: 999, segmentLength: -5, maxDepth: 42, rootDepth: 10, branchProb: 5,
    minLight: 2, growthIntervalTicks: 99, segmentOpacity: 9,
    terminal: 'bogus', colorStem: 'notacolor', colorLeaf: '#abc'
  };
  const s = V.sanitize(dirty, 'FOREST');
  check(s.axiom === 'X', 'axiom is stripped to valid symbols');
  check(s.rules.X === 'F[+X]' && s.rules.F === 'FF' && !('Q' in s.rules), 'rules cleaned; foreign keys dropped');
  check(s.angle <= 55 && s.segmentLength >= 5 && s.segmentLength <= 34 && s.maxDepth <= 8 && s.rootDepth <= 4,
    'numerics clamped to bounds');
  check(s.branchProb <= 0.85 && s.minLight <= 0.55 && s.growthIntervalTicks <= 3 && s.segmentOpacity <= 0.55,
    'probabilistic/aesthetic fields clamped');
  check(s.branchDepth === s.maxDepth, 'branchDepth synchronized with maxDepth');
  check(s.terminal === 'leaf', 'invalid terminal falls back to a biome default');
  check(/^#[0-9a-f]{6}$/.test(s.colorStem) && s.colorLeaf === '#aabbcc', 'colors normalized to #rrggbb');

  const reef = V.sanitize({ axiom: 'F', rules: { F: 'F[+F]' }, rootDepth: 3 }, 'CORAL_REEF');
  check(reef.rootDepth === 0, 'CORAL_REEF forces rootDepth 0');
}

console.log('\n[GE3] GrammarEditor: popup modal, live validation + inline SVG preview');
{
  const { ui } = makeUi();
  const ed = ui._grammarEditor;
  check(Boolean(ed), 'UIManager instantiates a GrammarEditor');
  ed.open();
  check(ed._modal && ed._modal.style.display === 'flex', 'open() displays the popup modal as flex');
  check(ed._modal.getAttribute('aria-modal') === 'true' && ed._modal.getAttribute('aria-hidden') === 'false',
    'open() sets aria-modal="true" and aria-hidden="false"');
  check(Boolean(ed.refs.previewStage && /<svg\b/.test(ed.refs.previewStage.innerHTML) && /<line\b/.test(ed.refs.previewStage.innerHTML)),
    'valid grammar renders inline SVG live preview');
  check(!ed.refs.previewBtn, 'redundant "Previsualizar en terrario" button removed in favor of live preview');
  check(ed._panel && ed._panel.children.includes(ed.refs.feedback),
    'validation feedback banner is pinned directly inside the panel outside scroll area');
  // Valid defaults -> apply enabled.
  let res = ed._revalidate();
  check(res.ok && ed.refs.applyBtn.disabled === false, 'valid defaults enable the action buttons');
  // Break the axiom -> disabled + error feedback.
  ed.refs.axiom.value = 'X[[[';
  res = ed._revalidate();
  check(!res.ok && ed.refs.applyBtn.disabled === true, 'invalid grammar disables actions');
  check(/\berror\b/.test(ed.refs.feedback.className), 'feedback shows an error marker');
  check(!/<svg\b/.test(ed.refs.previewStage.innerHTML), 'invalid grammar clears inline SVG preview');
  ed.refs.axiom.value = 'X';
  check(ed._revalidate().ok && /<svg\b/.test(ed.refs.previewStage.innerHTML), 'fixing the axiom re-validates and restores preview');
  ui.handleKeyDown({ key: 'Escape', code: 'Escape' });
  check(ed._modal.style.display === 'none' && ed._modal.getAttribute('aria-hidden') === 'true',
    'Escape closes the grammar editor modal');

  const css = fs.readFileSync(path.resolve(__dirname, '..', 'public', 'style.css'), 'utf8');
  check(/\.grammar-editor-modal\s*\{[^}]*position:\s*fixed;[^}]*z-index:\s*\d+/s.test(css),
    'style.css defines fixed overlay positioning and z-index for .grammar-editor-modal');
}

console.log('\n[GE4] apply as custom species + plant it');
{
  const { ui, sim, appState } = makeUi('FOREST');
  appState.activeTool = 'SEED';
  appState.inspectorEnabled = true;
  const ed = ui._grammarEditor;
  ed.open();
  ed.refs.label.value = 'Editor Fern';
  ed.refs.axiom.value = 'X';
  ed.refs.ruleX.value = 'F[+X][-X]FX';
  ed.refs.ruleF.value = 'FF';
  ed.refs.numbers.maxDepth.value = '5';
  ed._revalidate();
  const preset = ed.applyAsSpecies();
  check(Boolean(preset) && preset.id && preset.biomeId === 'FOREST', 'applyAsSpecies returns a registered preset');
  check(appState.activeSpeciesId === preset.id, 'the new species becomes the active selection');
  check(appState.inspectorEnabled === false && appState.activeTool === 'SEED',
    'applyAsSpecies disables Inspector even when SEED was already the active tool');
  check(Boolean(sim.lsystemEngine && ui.appState), 'sim wiring intact');
  // It is registered and plantable.
  const plant = sim.spawnPlant(480, 560, preset.id);
  check(Boolean(plant), 'the custom species can be planted');
  for (let i = 0; i < 25; i++) sim.stepOnce();
  check(sim.metrics.totalSegments > 10, `the edited grammar grows in simulation (${sim.metrics.totalSegments} segs)`);

  // Preserves flowAlignment & anchorSubstrates from base species (e.g. coral_branch oblique).
  const reef = makeUi('CORAL_REEF');
  reef.appState.activeSpeciesId = 'coral_branch';
  reef.ui._grammarEditor.open();
  const reefPreset = reef.ui._grammarEditor.buildPreset('custom_oblique_test');
  check(reefPreset.flowAlignment === 'oblique', `preserves coral_branch flowAlignment=oblique (got ${reefPreset.flowAlignment})`);
}

console.log('\n[GE5] preview is deterministic');
{
  const run = () => {
    const { ui, sim } = makeUi('FOREST');
    const ed = ui._grammarEditor;
    ed.open();
    ed.refs.axiom.value = 'X';
    ed.refs.ruleX.value = 'F[+X][-X]FX';
    ed.refs.ruleF.value = 'FF';
    ed._revalidate();
    const plant = ed.preview(30);
    return plant.segments.map((s) => `${s.x1},${s.y1},${s.x2},${s.y2}`).join('|');
  };
  check(run() === run(), 'two previews of the same grammar are geometry-identical');
}

console.log('\n[GE6] export edited grammar: species JSON + scene SVG');
{
  const { ui, sim } = makeUi('FOREST');
  const ed = ui._grammarEditor;
  ed.open();
  ed.refs.label.value = 'Export Me';
  ed.refs.axiom.value = 'X';
  ed.refs.ruleX.value = 'F[+X][-X]FX';
  ed.refs.ruleF.value = 'FF';
  ed._revalidate();
  const json = ed.exportSpeciesJson();
  check(json && json.axiom === 'X' && json.rules.X === 'F[+X][-X]FX' && json.branchDepth === json.maxDepth,
    'exportSpeciesJson returns a valid, bounded preset');

  // Direct SVG export from live preview (even on an empty terrarium).
  const directSvg = ed.exportPreviewSvg();
  check(typeof directSvg === 'string' && directSvg.startsWith('<?xml') && /<line/.test(directSvg),
    'exportPreviewSvg exports live preview SVG directly without planting in terrarium');

  // Plant + grow, then SVG export still serializes cleanly.
  ed.preview(30);
  const svg = ed.exportPreviewSvg();
  check(typeof svg === 'string' && svg.startsWith('<?xml') && /<line/.test(svg),
    'exportPreviewSvg serializes the edited plant to SVG');
}

console.log(`\n============================\nPASS checks: ${passed}  FAIL checks: ${failed}`);
if (failed > 0) process.exit(1);
