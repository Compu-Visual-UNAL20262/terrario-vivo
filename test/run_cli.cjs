// Phase B3 — CLI suite. Spawns the real CLI process and checks stdout/exit codes.
'use strict';

const { spawnSync } = require('node:child_process');
const { mkdtempSync, readFileSync, existsSync } = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');

const CLI = path.resolve(__dirname, '..', 'cli', 'terrario.mjs');
const tmp = mkdtempSync(path.join(tmpdir(), 'terrario-cli-'));

let passed = 0;
let failed = 0;
function check(cond, msg) {
  if (cond) { passed++; return; }
  failed++;
  console.error('  ✗ ' + msg);
}

function run(args) {
  const r = spawnSync('node', [CLI, ...args], { encoding: 'utf8' });
  return { code: r.status, out: r.stdout || '', err: r.stderr || '' };
}

console.log('\n[C1] version & help');
{
  const v = run(['version']);
  check(v.code === 0 && /^\d+\.\d+\.\d+/.test(v.out.trim()), `version prints semver (${v.out.trim()})`);
  const h = run([]);
  check(h.code === 0 && /Usage:/.test(h.out), 'no args prints usage');
}

console.log('\n[C2] species listing');
{
  const s = run(['species', '--biome', 'CORAL_REEF']);
  check(s.code === 0 && s.out.includes('coral_fan') && s.out.includes('coral_branch'),
    'species --biome CORAL_REEF lists both corals');
  const bad = run(['species', '--biome', 'NOPE']);
  check(bad.code === 1, 'unknown biome exits 1');
}

console.log('\n[C3] grow -> SVG + scene');
{
  const svg = path.join(tmp, 'tree.svg');
  const scene = path.join(tmp, 'tree.json');
  const g = run(['grow', '--species', 'forest_canopy', '--ticks', '60', '--svg', svg, '--out-scene', scene, '--bg', '#0b1d12']);
  check(g.code === 0 && /grown: 1 plant/.test(g.out), 'grow reports one plant grown');
  check(existsSync(svg) && readFileSync(svg, 'utf8').startsWith('<?xml'), 'SVG file written and starts with XML decl');
  const sceneObj = JSON.parse(readFileSync(scene, 'utf8'));
  check(sceneObj.version === 1 && sceneObj.seeds.length === 1 && sceneObj.tickCount === 60,
    'scene JSON is v1 with the seed and tickCount');
}

console.log('\n[C4] scene reload is byte-deterministic');
{
  const svg1 = path.join(tmp, 'a.svg');
  const scene = path.join(tmp, 'a.json');
  run(['grow', '--species', 'coral_fan', '--biome', 'CORAL_REEF', '--seed', '480,300', '--ticks', '40', '--svg', svg1, '--out-scene', scene, '--bg', '#001018']);
  const svg2 = path.join(tmp, 'b.svg');
  const r = run(['grow', '--scene', scene, '--svg', svg2, '--bg', '#001018']);
  check(r.code === 0, 'reloading the scene succeeds');
  check(readFileSync(svg1, 'utf8') === readFileSync(svg2, 'utf8'),
    'scene -> SVG reload is byte-identical to the original export');
}

console.log('\n[C5] error handling');
{
  check(run(['grow', '--species', 'does_not_exist']).code === 1, 'unknown species exits 1');
  check(run(['grow', '--scene', path.join(tmp, 'missing.json')]).code === 1, 'missing scene file exits 1');
  check(run(['bogus']).code === 1, 'unknown command exits 1');
  check(run(['grow', '--seed', 'abc']).code === 1, 'malformed --seed exits 1');
}

console.log('\n[C6] sheet -> frames + atlas');
{
  const dir = path.join(tmp, 'sheet');
  const s = run(['sheet', '--species', 'forest_canopy', '--frames', '1,3,8', '--out', dir, '--columns', '3']);
  check(s.code === 0 && /wrote 3 frame/.test(s.out), 'sheet writes 3 frames');
  check(existsSync(path.join(dir, 'frame_0001.svg')) && existsSync(path.join(dir, 'atlas.json')),
    'frame SVGs and atlas.json exist');
  const atlas = JSON.parse(readFileSync(path.join(dir, 'atlas.json'), 'utf8'));
  check(Object.keys(atlas.frames).length === 3 && atlas.meta.ticks.join(',') === '1,3,8',
    'atlas has 3 frame records with ordered ticks');
  check(run(['sheet']).code === 1, 'sheet without --frames exits 1');
}

console.log('\n[C7] sheet --png (raster output)');
{
  const rasterSheet = require('../core/export/RasterSheet.cjs');
  const dir = path.join(tmp, 'psheet');
  const png = path.join(dir, 'sheet.png');
  const r = run(['sheet', '--species', 'forest_canopy', '--frames', '1,8', '--out', dir, '--columns', '2', '--png', png]);
  if (rasterSheet.isAvailable()) {
    check(r.code === 0 && existsSync(png), 'sheet --png writes a PNG when the rasterizer is present');
    const buf = readFileSync(png);
    check(buf.slice(0, 8).toString('hex') === '89504e470d0a1a0a', 'the PNG has a valid signature');
    const atlas = JSON.parse(readFileSync(path.join(dir, 'atlas.json'), 'utf8'));
    check(buf.readUInt32BE(16) === atlas.meta.size.w && buf.readUInt32BE(20) === atlas.meta.size.h,
      'PNG dimensions match atlas.meta.size exactly');
    check(atlas.meta.image === 'sheet.png', 'atlas references the PNG image');
    // Scaled run keeps atlas and PNG in lockstep.
    const dir2 = path.join(tmp, 'psheet2');
    const png2 = path.join(dir2, 's.png');
    run(['sheet', '--species', 'forest_canopy', '--frames', '1,8', '--out', dir2, '--columns', '2', '--png', png2, '--scale', '2']);
    const b2 = readFileSync(png2);
    const a2 = JSON.parse(readFileSync(path.join(dir2, 'atlas.json'), 'utf8'));
    check(b2.readUInt32BE(16) === a2.meta.size.w && a2.meta.scale === '2',
      'scaled PNG dimensions match the scaled atlas');
  } else {
    check(r.code === 1 && /@resvg\/resvg-js/.test(r.err), 'sheet --png fails clearly when the rasterizer is absent');
    check(existsSync(path.join(dir, 'atlas.json')), 'SVG frames + atlas are still written without the rasterizer');
  }
}

console.log(`\n============================\nPASS checks: ${passed}  FAIL checks: ${failed}`);
if (failed > 0) process.exit(1);
