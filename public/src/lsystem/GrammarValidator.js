// @owner Nicolas
// GrammarValidator — pure, browser+Node validation and clamping of L-System
// species presets, mirroring the hard limits of api/_lib/validators.js
// (SpeciesPresetSchema + sanitizeSpeciesPreset) WITHOUT the zod dependency so
// it runs in the classic-script browser and in the headless core/tests.
//
// Single source of client-side safety for the live Grammar Editor (Phase B4).
// Classic script: exposes `window.GrammarValidator` (+ module.exports dual).
//
// Alphabet: F (draw) · X (meristem) · +/- (turn) · [ ] (branch) · & (droop).

(function (global) {
  'use strict';

  // Must match api/_lib/validators.js.
  const RULE_ALPHABET = /^[FX+\-\[\]&]*$/;
  const RULE_MAX = 28;       // chars per production
  const AXIOM_MAX = 16;
  const RULE_KEYS = ['F', 'X'];
  const TERMINALS = ['leaf', 'polyp', 'flower'];
  const FLOWS = ['none', 'perpendicular', 'oblique'];
  const HEX6 = /^#[0-9a-fA-F]{6}$/;
  const HEX3 = /^#[0-9a-fA-F]{3}$/;

  // [key, min, max, isInt, default]
  const NUM_FIELDS = [
    ['maxDepth', 2, 8, true, 5],
    ['rootDepth', 0, 4, true, 2],
    ['angle', 8, 55, false, 22],
    ['segmentLength', 5, 34, false, 14],
    ['branchProb', 0.15, 0.85, false, 0.55],
    ['minLight', 0.05, 0.55, false, 0.2],
    ['energyCost', 0.01, 0.05, false, 0.02],
    ['rootCost', 0.0, 0.04, false, 0.02],
    ['growthIntervalTicks', 1, 3, true, 1],
    ['segmentOpacity', 0.08, 0.55, false, 0.2]
  ];

  function clampNum(v, lo, hi, def) {
    const n = Number(v);
    if (!Number.isFinite(n)) return def;
    return Math.min(hi, Math.max(lo, n));
  }
  function clampHex(v, def) {
    if (typeof v !== 'string') return def;
    const s = v.trim();
    if (HEX6.test(s)) return s.toLowerCase();
    if (HEX3.test(s)) {
      const h = s.slice(1);
      return ('#' + h.split('').map((c) => c + c).join('')).toLowerCase();
    }
    return def;
  }
  function oneOf(v, allowed, def) { return allowed.indexOf(v) !== -1 ? v : def; }

  /** Strips invalid symbols and truncates a production/axiom to `max` chars. */
  function cleanProduction(v, max) {
    if (typeof v !== 'string') return '';
    return v.replace(/[^FX+\-\[\]&]/g, '').slice(0, max);
  }

  /**
   * Validates raw editor input WITHOUT mutating it. Returns a list of
   * human-readable errors (Spanish) and whether brackets balance.
   * @param {object} input Partial species fields from the editor.
   * @returns {{ ok: boolean, errors: string[] }}
   */
  function validateGrammar(input) {
    const errors = [];
    const src = input && typeof input === 'object' ? input : {};

    // Axiom.
    const axiom = typeof src.axiom === 'string' ? src.axiom.trim() : '';
    if (!axiom.length) errors.push('El axioma no puede estar vacío.');
    else {
      if (axiom.length > AXIOM_MAX) errors.push(`El axioma supera ${AXIOM_MAX} caracteres.`);
      if (!RULE_ALPHABET.test(axiom)) errors.push('El axioma tiene símbolos fuera de F X + - [ ] &.');
      if (!bracketsBalanced(axiom)) errors.push('Los corchetes [ ] del axioma no están balanceados.');
    }

    // Rules.
    const rules = src.rules && typeof src.rules === 'object' ? src.rules : {};
    const keys = Object.keys(rules).filter((k) => rules[k] != null && rules[k] !== '');
    if (keys.length < 1) errors.push('Define al menos una regla (F o X).');
    if (keys.length > 2) errors.push('Solo se permiten las reglas F y X.');
    for (const k of keys) {
      if (RULE_KEYS.indexOf(k) === -1) { errors.push(`Clave de regla inválida: "${k}" (solo F, X).`); continue; }
      const body = rules[k];
      if (typeof body !== 'string') { errors.push(`La regla ${k} debe ser texto.`); continue; }
      if (body.length > RULE_MAX) errors.push(`La regla ${k} supera ${RULE_MAX} caracteres.`);
      if (!RULE_ALPHABET.test(body)) errors.push(`La regla ${k} tiene símbolos fuera de F X + - [ ] &.`);
      if (!bracketsBalanced(body)) errors.push(`Los corchetes [ ] de la regla ${k} no están balanceados.`);
    }
    // An axiom of X needs an X rule or it never expands; warn softly via error.
    if (axiom.indexOf('X') !== -1 && !keys.includes('X') && !keys.includes('F')) {
      errors.push('El axioma usa X pero no hay regla de producción.');
    }

    return { ok: errors.length === 0, errors };
  }

  /** True when every '[' has a matching ']'. */
  function bracketsBalanced(s) {
    let depth = 0;
    for (const ch of String(s)) {
      if (ch === '[') depth++;
      else if (ch === ']') { depth--; if (depth < 0) return false; }
    }
    return depth === 0;
  }

  /**
   * Clamps raw editor input into a bounded, engine-safe species preset.
   * Mirrors api/_lib/validators.js sanitizeSpeciesPreset (hard safety net).
   * @param {object} input
   * @param {'FOREST'|'CORAL_REEF'|'ARID_CAVE'} biomeId
   * @returns {object} A preset ready for Ecosystems.registerCustomSpecies.
   */
  function sanitize(input, biomeId) {
    const src = input && typeof input === 'object' ? input : {};

    const maxDepth = Math.round(clampNum(src.maxDepth, 2, 8, 5));
    let rootDepth = Math.round(clampNum(src.rootDepth, 0, 4, 2));
    if (biomeId === 'CORAL_REEF') rootDepth = 0;

    // Rules: keep only F/X with cleaned productions.
    const rulesIn = src.rules && typeof src.rules === 'object' ? src.rules : {};
    const rules = {};
    for (const key of RULE_KEYS) {
      if (typeof rulesIn[key] === 'string') {
        const body = cleanProduction(rulesIn[key], RULE_MAX);
        if (body.length) rules[key] = body;
      }
    }
    if (Object.keys(rules).length === 0) rules.F = 'FF+[+F-F]-[-F+F]';

    let axiom = cleanProduction(src.axiom, AXIOM_MAX);
    if (!axiom.length) axiom = rules.X ? 'X' : 'F';

    const out = {
      label: typeof src.label === 'string' && src.label.trim().length
        ? src.label.trim().slice(0, 60) : 'Especie personalizada',
      axiom,
      rules,
      flowAlignment: oneOf(src.flowAlignment, FLOWS, biomeId === 'CORAL_REEF' ? 'perpendicular' : 'none'),
      terminal: oneOf(src.terminal, TERMINALS,
        biomeId === 'CORAL_REEF' ? 'polyp' : (biomeId === 'ARID_CAVE' ? 'flower' : 'leaf')),
      colorStem: clampHex(src.colorStem, '#6b4226'),
      colorLeaf: clampHex(src.colorLeaf, '#22c55e'),
      colorRoot: clampHex(src.colorRoot, '#92400e'),
      colorTerminal: clampHex(src.colorTerminal, '#86efac'),
      maxDepth,
      branchDepth: maxDepth,
      rootDepth
    };
    for (const [key, lo, hi, isInt, def] of NUM_FIELDS) {
      if (key === 'maxDepth' || key === 'rootDepth') continue; // already set above
      const v = clampNum(src[key], lo, hi, def);
      out[key] = isInt ? Math.round(v) : v;
    }
    return out;
  }

  const GrammarValidator = {
    validateGrammar,
    sanitize,
    bracketsBalanced,
    LIMITS: { RULE_MAX, AXIOM_MAX, RULE_KEYS, TERMINALS, FLOWS, NUM_FIELDS }
  };

  global.GrammarValidator = GrammarValidator;
  if (typeof module !== 'undefined' && module.exports) module.exports = GrammarValidator;
})(typeof window !== 'undefined' ? window : globalThis);
