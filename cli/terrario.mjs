#!/usr/bin/env node
// Phase B3 — Terrario Vivo headless CLI.
//
// Thin wrapper over the headless SDK (core/index.mjs). Zero new dependencies.
//
// Commands:
//   terrario species [--biome FOREST|CORAL_REEF|ARID_CAVE]
//       Lists available species ids (native + any registered custom).
//
//   terrario grow [options]
//       Grows a terrarium deterministically and writes output.
//       --biome <id>           Biome (default FOREST). Ignored if --scene is given.
//       --species <id>         Species to seed (default: first of the biome).
//       --seed <x,y>           Seed position in px (repeatable). Default: canvas center on the surface.
//       --scene <file.json>    Load a v1 scene instead of seeding manually.
//       --ticks <n>            Growth ticks (default 80).
//       --svg <file.svg>       Write a layered SVG.
//       --out-scene <file>     Write the resulting v1 scene JSON.
//       --bg <color>           SVG background (default: transparent).
//       --width <px> --height <px>  Override SVG canvas size.
//
//   terrario version
//
// Examples:
//   node cli/terrario.mjs species --biome CORAL_REEF
//   node cli/terrario.mjs grow --species forest_canopy --ticks 120 --svg tree.svg
//   node cli/terrario.mjs grow --scene scene.json --ticks 60 --svg out.svg

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { createWorld } from '../core/index.mjs';

const require = createRequire(import.meta.url);
const { captureFrames } = require('../core/export/SpriteSheetExporter.cjs');
const rasterSheet = require('../core/export/RasterSheet.cjs');

const __dirname = dirname(fileURLToPath(import.meta.url));

function readPkgVersion() {
  try {
    const pkg = JSON.parse(readFileSync(join(__dirname, '..', 'package.json'), 'utf8'));
    return pkg.version || '0.0.0';
  } catch {
    return '0.0.0';
  }
}

/** Minimal flag parser: --key value and repeatable --seed. Returns { _, flags, seeds }. */
function parseArgs(argv) {
  const flags = {};
  const seeds = [];
  const positional = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const key = a.slice(2);
      const val = (i + 1 < argv.length && !argv[i + 1].startsWith('--')) ? argv[++i] : 'true';
      if (key === 'seed') seeds.push(val);
      else flags[key] = val;
    } else {
      positional.push(a);
    }
  }
  return { positional, flags, seeds };
}

function fail(msg) {
  process.stderr.write(`error: ${msg}\n`);
  process.exit(1);
}

const BIOMES = ['FOREST', 'CORAL_REEF', 'ARID_CAVE'];

function cmdSpecies(flags) {
  const biome = flags.biome || 'FOREST';
  if (!BIOMES.includes(biome)) fail(`unknown biome "${biome}" (expected ${BIOMES.join(' | ')})`);
  const world = createWorld(biome);
  const ids = world.listSpecies(biome);
  process.stdout.write(`${biome}:\n`);
  for (const id of ids) process.stdout.write(`  ${id}\n`);
}

function cmdGrow(flags, seedArgs) {
  const ticks = flags.ticks !== undefined ? parseInt(flags.ticks, 10) : 80;
  if (!Number.isFinite(ticks) || ticks < 0) fail(`--ticks must be a non-negative integer`);

  let world;
  let seededCount = 0;

  if (flags.scene) {
    const scenePath = resolve(process.cwd(), flags.scene);
    let payload;
    try {
      payload = JSON.parse(readFileSync(scenePath, 'utf8'));
    } catch (e) {
      fail(`cannot read scene "${flags.scene}": ${e.message}`);
    }
    world = createWorld(payload.biomeId || 'FOREST');
    const ok = world.importScene(payload);
    if (!ok) fail(`invalid or unsupported scene version in "${flags.scene}"`);
    seededCount = world.sim.plants.length;
    // importScene already ran to its stored tickCount; grow extra ticks if asked.
    if (ticks > 0 && !payload.tickCount) world.grow(ticks);
  } else {
    const biome = flags.biome || 'FOREST';
    if (!BIOMES.includes(biome)) fail(`unknown biome "${biome}"`);
    world = createWorld(biome);
    const species = flags.species || world.listSpecies(biome)[0];
    if (!world.listSpecies(biome).includes(species)) {
      fail(`species "${species}" not found in ${biome} (have: ${world.listSpecies(biome).join(', ')})`);
    }

    const positions = seedArgs.length
      ? seedArgs.map((s) => {
          const [x, y] = s.split(',').map(Number);
          if (!Number.isFinite(x) || !Number.isFinite(y)) fail(`bad --seed "${s}" (expected x,y)`);
          return [x, y];
        })
      : [[Math.round(world.config.CANVAS_WIDTH / 2), world.config.CANVAS_HEIGHT - 40]];

    for (const [x, y] of positions) {
      const p = world.spawn(x, y, species);
      if (p) seededCount++;
      else process.stderr.write(`warning: seed at ${x},${y} found no plantable surface, skipped\n`);
    }
    if (seededCount === 0) fail('no seeds were planted (no plantable surface)');
    world.grow(ticks);
  }

  const segs = world.sim.metrics.totalSegments;
  process.stdout.write(`grown: ${seededCount} plant(s), ${ticks} ticks, ${segs} segments\n`);

  let wrote = false;
  if (flags.svg) {
    const opts = {};
    if (flags.bg) opts.background = flags.bg;
    if (flags.width) opts.width = parseInt(flags.width, 10);
    if (flags.height) opts.height = parseInt(flags.height, 10);
    const svg = world.exportSvg(opts);
    writeFileSync(resolve(process.cwd(), flags.svg), svg);
    process.stdout.write(`wrote SVG: ${flags.svg} (${svg.length} bytes)\n`);
    wrote = true;
  }
  if (flags['out-scene']) {
    const scene = world.exportScene();
    writeFileSync(resolve(process.cwd(), flags['out-scene']), JSON.stringify(scene));
    process.stdout.write(`wrote scene: ${flags['out-scene']}\n`);
    wrote = true;
  }
  if (!wrote) process.stdout.write('(no --svg or --out-scene given; nothing written)\n');
}

function cmdSheet(flags, seedArgs) {
  const framesArg = flags.frames;
  if (!framesArg || framesArg === 'true') fail('--frames is required (e.g. --frames 1,3,8,21)');
  const frames = framesArg.split(',').map((s) => parseInt(s.trim(), 10));
  if (frames.some((t) => !Number.isFinite(t))) fail(`bad --frames "${framesArg}" (expected comma-separated ticks)`);

  const outDir = flags.out || 'sheet';
  const dir = resolve(process.cwd(), outDir);
  mkdirSync(dir, { recursive: true });

  const columns = flags.columns ? parseInt(flags.columns, 10) : 0;
  const padding = flags.padding ? parseInt(flags.padding, 10) : 0;
  const background = flags.bg || null;

  // Build a world factory so captureFrames can grow it incrementally.
  const makeWorld = () => {
    if (flags.scene) {
      const payload = JSON.parse(readFileSync(resolve(process.cwd(), flags.scene), 'utf8'));
      const w = createWorld(payload.biomeId || 'FOREST');
      if (!w.importScene(payload)) fail(`invalid scene "${flags.scene}"`);
      return w;
    }
    const biome = flags.biome || 'FOREST';
    if (!BIOMES.includes(biome)) fail(`unknown biome "${biome}"`);
    const w = createWorld(biome);
    const species = flags.species || w.listSpecies(biome)[0];
    if (!w.listSpecies(biome).includes(species)) fail(`species "${species}" not found in ${biome}`);
    const positions = seedArgs.length
      ? seedArgs.map((s) => s.split(',').map(Number))
      : [[Math.round(w.config.CANVAS_WIDTH / 2), w.config.CANVAS_HEIGHT - 40]];
    for (const [x, y] of positions) w.spawn(x, y, species);
    return w;
  };

  const result = captureFrames({
    makeWorld, frames,
    columns: columns || undefined,
    padding, background,
    cellWidth: flags.width ? parseInt(flags.width, 10) : undefined,
    cellHeight: flags.height ? parseInt(flags.height, 10) : undefined
  });

  for (const f of result.frames) {
    writeFileSync(join(dir, `${f.name}.svg`), f.svg);
  }

  // Write the vector atlas first so SVG frames + atlas always land, even if an
  // optional PNG step later fails (missing rasterizer).
  let atlasToWrite = result.atlas;

  // Optional PNG rasterization (scales the atlas to match the raster output).
  if (flags.png) {
    const scale = flags.scale ? parseFloat(flags.scale) : 1;
    if (!Number.isFinite(scale) || scale <= 0) fail(`--scale must be a positive number`);
    if (!rasterSheet.isAvailable()) {
      // Still persist the vector atlas before failing, so nothing is lost.
      writeFileSync(join(dir, 'atlas.json'), JSON.stringify(atlasToWrite, null, 2));
      fail(
        'PNG output needs the optional dependency "@resvg/resvg-js".\n' +
        '       Install it with:  npm install @resvg/resvg-js\n' +
        '       (The SVG frames + atlas.json were still written.)'
      );
    }
    let raster;
    try {
      raster = rasterSheet.rasterize(result, { scale, background });
    } catch (e) {
      writeFileSync(join(dir, 'atlas.json'), JSON.stringify(atlasToWrite, null, 2));
      fail(`rasterization failed: ${e.message}`);
    }
    writeFileSync(resolve(process.cwd(), flags.png), raster.png);
    // Rewrite the atlas so its coordinates/size match the scaled PNG exactly.
    if (scale !== 1) {
      atlasToWrite = scaleAtlas(result.atlas, scale);
    }
    atlasToWrite = {
      ...atlasToWrite,
      meta: { ...atlasToWrite.meta, image: require('node:path').basename(flags.png) }
    };
    process.stdout.write(`wrote PNG: ${flags.png} (${raster.width}x${raster.height}, ${raster.png.length} bytes)\n`);
  }

  writeFileSync(join(dir, 'atlas.json'), JSON.stringify(atlasToWrite, null, 2));
  process.stdout.write(
    `wrote ${result.frames.length} frame(s) + atlas.json to ${outDir}/\n` +
    `  sheet: ${result.sheet.columns}x${result.sheet.rows} grid, ` +
    `${result.sheet.width}x${result.sheet.height}px, cell ${result.sheet.cellWidth}x${result.sheet.cellHeight}\n`
  );
}

/** Multiplies every atlas region + sheet size by `scale` (for scaled PNGs). */
function scaleAtlas(atlas, scale) {
  const frames = {};
  for (const [name, rec] of Object.entries(atlas.frames)) {
    const s = (o) => ({ x: o.x * scale, y: o.y * scale, w: o.w * scale, h: o.h * scale });
    frames[name] = {
      ...rec,
      frame: s(rec.frame),
      spriteSourceSize: s(rec.spriteSourceSize),
      sourceSize: { w: rec.sourceSize.w * scale, h: rec.sourceSize.h * scale }
    };
  }
  return {
    ...atlas,
    frames,
    meta: {
      ...atlas.meta,
      size: { w: atlas.meta.size.w * scale, h: atlas.meta.size.h * scale },
      scale: String(scale)
    }
  };
}

function usage() {
  process.stdout.write(
    `terrario ${readPkgVersion()} — headless L-System terrarium CLI\n\n` +
    `Usage:\n` +
    `  terrario species [--biome <id>]\n` +
    `  terrario grow [--biome <id>] [--species <id>] [--seed x,y]... [--scene f.json]\n` +
    `                [--ticks n] [--svg out.svg] [--out-scene out.json] [--bg color]\n` +
    `  terrario sheet --frames 1,3,8,21 [--species <id>|--scene f.json] [--out dir]\n` +
    `                 [--columns n] [--padding px] [--bg color] [--png sheet.png] [--scale n]\n` +
    `  terrario version\n`
  );
}

function main() {
  const argv = process.argv.slice(2);
  const { positional, flags, seeds } = parseArgs(argv);
  const cmd = positional[0];

  switch (cmd) {
    case 'species': return cmdSpecies(flags);
    case 'grow': return cmdGrow(flags, seeds);
    case 'sheet': return cmdSheet(flags, seeds);
    case 'version': return process.stdout.write(`${readPkgVersion()}\n`);
    case undefined:
    case 'help':
    case '--help':
      return usage();
    default:
      process.stderr.write(`unknown command "${cmd}"\n\n`);
      usage();
      process.exit(1);
  }
}

main();
