// @owner Farid
// FaunaSystem — ambient pixel-art fauna (butterflies, fireflies, bumblebees,
// crabs, beetles...).
// Classic script: exposes `window.FaunaSystem`.
//
// Purely decorative: it reads the simulation (biome, plants, wind, climate,
// day/night) but never writes to it, and lives outside CONFIG.MAX_PARTICLES.
// Each species is data — char-map frames (1 char = 1 virtual pixel), palettes,
// biome, schedule — plus one reusable behaviour:
//   'flutter'  flies between targets (plant tips) and perches on them;
//   'glow'     wanders slowly near the ground with a pulsing light;
//   'crawl'    walks along the ground and over rocks, pauses, shelters by rocks;
//   'swim'     schools: a leader roams the water (often around coral tips),
//              followers keep formation, the marine current carries them.
//   'bat'      night flyers: drop in one by one through the skylight at dusk,
//              zigzag under the ceiling and fly back out at dawn.
// Sprites are drawn on the same PX = 2 virtual grid as the plants.
//
// Contract (called from sketch.js):
//   update(dt, world)  world = { biomeId, plants, climate, windX, windY, isNight,
//                               surfaceY, groundAt(x) -> y of the walkable top (rocks included),
//                               flowX, flowY (average marine current) }
//   draw()             inside the world transform, after the particles
//   scareAt(x, y)      creatures near a planting / pruning click fly off
//   reset()

(function (global) {
  'use strict';

  const PX = 2;
  const ROUGH_WEATHER = new Set(['rain', 'gale', 'skylight_shower', 'sandstorm']);
  const POPULATION_CHECK_S = 0.6;
  const TARGET_REFRESH_S = 0.5;

  const rand = (a, b) => a + Math.random() * (b - a);
  const pick = (list) => list[Math.floor(Math.random() * list.length)];

  // ---------------------------------------------------------------------------
  // Species catalogue
  // ---------------------------------------------------------------------------
  const SPECIES = {
    butterfly: {
      biome: 'FOREST',
      schedule: 'day',
      behaviour: 'flutter',
      palettes: [
        { O: '#1c1917', W: '#fb923c', S: '#fef08a', B: '#451a03' }, // monarch amber
        { O: '#1e1b4b', W: '#38bdf8', S: '#f0f9ff', B: '#0f172a' }, // morpho blue
        { O: '#422006', W: '#facc15', S: '#fef9c3', B: '#713f12' }, // meadow sulphur
        { O: '#3b0764', W: '#f472b6', S: '#fdf2f8', B: '#500724' }  // blossom pink
      ],
      // open wings 7x5, upstroke 5x5
      frames: [
        ['.OO.OO.', 'OWW.WWO', 'OWSBSWO', '.OWBWO.', '..O.O..'],
        ['..O..', '.OWO.', '.WSO.', '.OBO.', '..O..']
      ],
      faceVelocity: false,
      speed: 34, wobble: 6, bob: 14,
      flapS: 0.11, perchFlapS: 0.55, perchS: [1.6, 4.2],
      perchChance: 0.72,
      maxWithTargets: 6, maxWithout: 2, minPresent: 3,
      // any leafy or flowering tip above the understory
      isTarget: (plant, s) => s.isTerminal && !s.leafDetached,
      maxTargetY: (H) => H - 135
    },

    ladybug: {
      biome: 'FOREST',
      schedule: 'day',
      behaviour: 'crawl',
      palettes: [
        { O: '#1c1917', R: '#ef4444', K: '#1c1917', E: '#fef08a', L: '#1c1917' }, // seven-spot red
        { O: '#1c1917', R: '#f59e0b', K: '#292524', E: '#fef9c3', L: '#1c1917' }  // amber ladybug
      ],
      // facing right, legs alternate (7x5)
      frames: [
        ['..OOO..', '.ORKRO.', 'ORRKKEO', '.OOOOO.', '..L.L..'],
        ['..OOO..', '.ORKRO.', 'ORRKKEO', '.OOOOO.', '.L...L.']
      ],
      faceVelocity: true,
      count: 3,
      speed: 18, stepS: 0.13,
      roam: 220,
      pauseS: [0.8, 2.2],
      shelterS: [2.0, 4.2],
      shelterChance: 0.35
    },

    moth: {
      biome: 'FOREST',
      schedule: 'night',
      behaviour: 'flutter',
      palettes: [
        { O: '#064e3b', M: '#6ee7b7', S: '#fef9c3', B: '#047857' }, // luna mint moth
        { O: '#3f2e18', M: '#fde68a', S: '#fffbeb', B: '#92400e' }  // cream silk moth
      ],
      // open wings 7x5, upstroke 5x5
      frames: [
        ['.OO.OO.', 'OMM.MMO', 'OMSBSMO', '.OMBMO.', '..O.O..'],
        ['..O..', '.OMO.', '.MSO.', '.OBO.', '..O..']
      ],
      faceVelocity: false,
      speed: 28, wobble: 8, bob: 10,
      flapS: 0.10, perchFlapS: 0.45, perchS: [1.5, 3.8],
      perchChance: 0.70,
      maxWithTargets: 3, maxWithout: 1, minPresent: 2,
      isTarget: (plant, s) => s.isTerminal && !s.leafDetached,
      maxTargetY: (H) => H - 140
    },

    bumblebee: {
      biome: 'ARID_CAVE',
      schedule: 'day',
      behaviour: 'flutter',
      palettes: [
        { O: '#1c1917', Y: '#facc15', K: '#1c1917', W: '#e0f2fe', L: '#1c1917' }, // bumblebee
        { O: '#0f0a1e', Y: '#fbbf24', K: '#292524', W: '#c7d2fe', L: '#0f0a1e' }  // amber bumblebee
      ],
      // facing right; wings up / wings down (10x7)
      frames: [
        ['...WW.....', '..WWWW....', '..OOOOOO..', '.OYKYKYOO.', '.OYKYKYYOO', '..OOOOOO..', '...L..L...'],
        ['..........', '...WWW....', '..OWWWOO..', '.OYKYKYOO.', '.OYKYKYYOO', '..OOOOOO..', '..L..L....']
      ],
      faceVelocity: true,
      speed: 52, wobble: 10, bob: 6,
      flapS: 0.05, perchFlapS: 0.07, perchS: [1.2, 3.0],
      perchChance: 0.85,
      maxWithTargets: 4, maxWithout: 1, minPresent: 2,
      // cactus flowers (and any flowering custom species)
      isTarget: (plant, s) => plant.preset?.terminal === 'flower' && s.isTerminal,
      maxTargetY: (H) => H
    },

    firefly: {
      biome: 'FOREST',
      schedule: 'night',
      behaviour: 'glow',
      palettes: [
        { O: '#1f2937', H: '#7c2d12', L: '#fef08a', w: '#94a3b8' }
      ],
      frames: [
        ['w.w..', 'OHHO.', '.OLLO', '..LL.'],
        ['.w...', 'OHHO.', '.OLLO', '..LL.']
      ],
      glow: [253, 224, 71], // #fde047
      count: 10,
      speed: 14,
      bandAboveGround: [12, 210], // px above the surface where they drift
      pulseS: [2.2, 3.6]
    },

    crab: {
      biome: 'CORAL_REEF',
      schedule: 'any',
      behaviour: 'crawl',
      palettes: [
        { O: '#450a0a', C: '#ef4444', H: '#fca5a5', E: '#0b0b0b' }, // red reef crab
        { O: '#431407', C: '#f97316', H: '#fed7aa', E: '#0b0b0b' }  // orange sand crab
      ],
      // claws up, legs alternate (11x6); crabs walk sideways, no turning
      frames: [
        ['OO.......OO', 'OCO.E.E.OCO', '.OCOOOOOCO.', '..OCHCCCO..', '.O.OOOOO.O.', 'O..O...O..O'],
        ['OO.......OO', 'OCO.E.E.OCO', '.OCOOOOOCO.', '..OCHCCCO..', 'O..OOOOO..O', '.O.O...O.O.']
      ],
      faceVelocity: false,
      count: 3,
      speed: 26, stepS: 0.12,
      roam: 320,                 // max px per walk
      pauseS: [0.8, 2.6],
      shelterS: [3.0, 6.0],      // longer rest next to a rock
      shelterChance: 0.35
    },

    clownfish: {
      biome: 'CORAL_REEF',
      schedule: 'any',
      behaviour: 'swim',
      palettes: [
        { O: '#7c2d12', B: '#f97316', S: '#ffffff', E: '#0b0b0b', T: '#ea580c' }
      ],
      // facing right, tail beats (10x5)
      frames: [
        ['....OOOO..', 'O..OBSBBOO', 'OTOBSBBSEO', 'O..OBSBBOO', '....OOOO..'],
        ['....OOOO..', '.O.OBSBBOO', '.TOBSBBSEO', '.O.OBSBBOO', '....OOOO..']
      ],
      faceVelocity: true,
      schools: 2, school: [3, 4],
      speed: 30, tailS: 0.16,
      coralChance: 0.6             // how often the leader heads for a coral tip
    },

    bluetang: {
      biome: 'CORAL_REEF',
      schedule: 'any',
      behaviour: 'swim',
      palettes: [
        { O: '#1e3a8a', B: '#2563eb', S: '#facc15', E: '#0b0b0b', T: '#facc15' }
      ],
      frames: [
        ['....OOOO..', 'O..OBBBBOO', 'OTOBBBBBEO', 'O..OSSSSOO', '....OOOO..'],
        ['....OOOO..', '.O.OBBBBOO', '.TOBBBBBEO', '.O.OSSSSOO', '....OOOO..']
      ],
      faceVelocity: true,
      schools: 1, school: [2, 3],
      speed: 42, tailS: 0.13,
      coralChance: 0.3
    },

    angelfish: {
      biome: 'CORAL_REEF',
      schedule: 'any',
      behaviour: 'swim',
      palettes: [
        { O: '#0c1a4a', B: '#1d4ed8', S: '#fde047', Y: '#facc15', F: '#fbbf24', E: '#0b0b0b' }, // emperor
        { O: '#0c4a6e', B: '#0ea5e9', S: '#fef08a', Y: '#f59e0b', F: '#fbbf24', E: '#0b0b0b' }  // queen
      ],
      // big, tall-bodied, fins swept back, fan tail (16x13); facing right
      frames: [
        ['......OO........', '.....OYYO.......', '....OYYYYO......', 'O...OBBSBBBOO...',
          'FO.OBSBSBSBBBO..', 'FFOBSBSBSBSBBBO.', 'FFOBSBSBSBSBEBBO', 'FFOBSBSBSBSBBBO.',
          'FO.OBSBSBSBBBO..', 'O...OBBSBBBOO...', '....OYYYYO......', '.....OYYO.......', '......OO........'],
        ['......OO........', '.....OYYO.......', '....OYYYYO......', '....OBBSBBBOO...',
          'O..OBSBSBSBBBO..', 'FO.BSBSBSBSBBBO.', 'FFOBSBSBSBSBEBBO', 'FO.BSBSBSBSBBBO.',
          'O..OBSBSBSBBBO..', '....OBBSBBBOO...', '....OYYYYO......', '.....OYYO.......', '......OO........']
      ],
      faceVelocity: true,
      schools: 1, school: [1, 2],   // alone or a pair
      gap: [34, 44], spread: 22,    // wider spacing for the big bodies
      speed: 22, tailS: 0.24,       // slow and stately
      coralChance: 0.75             // lingers around the corals
    },

    beetle: {
      biome: 'ARID_CAVE',
      schedule: 'any',
      behaviour: 'crawl',
      palettes: [
        { O: '#0f172a', S: '#0e7490', H: '#67e8f9', A: '#0f172a', L: '#0f172a' }, // jewel beetle
        { O: '#1c0f0a', S: '#9a3412', H: '#fdba74', A: '#1c0f0a', L: '#1c0f0a' }  // copper beetle
      ],
      // facing right, legs alternate (11x6)
      frames: [
        ['....OOOO..A', '..OOSHSSOA.', '.OSSSHSSOOO', '.OSSSSSSOOO', '..OOOOOOO..', '..L.L.L....'],
        ['....OOOO.A.', '..OOSHSSOA.', '.OSSSHSSOOO', '.OSSSSSSOOO', '..OOOOOOO..', '...L.L.L...']
      ],
      faceVelocity: true,
      count: 3,
      speed: 16, stepS: 0.14,
      roam: 220,
      pauseS: [0.6, 2.0],
      shelterS: [2.0, 4.5],      // basking on top of a rock
      shelterChance: 0.4
    }
  };

  SPECIES.bat = {
    biome: 'ARID_CAVE',
    schedule: 'night',
    behaviour: 'bat',
    palettes: [
      { W: '#4a3346', B: '#2b1d29', E: '#2b1d29', R: '#fda4af' },
      { W: '#3d3140', B: '#211a24', E: '#211a24', R: '#fda4af' }
    ],
    // wings up / wings down (11x5), symmetric so no flip is needed
    frames: [
      ['W.........W', 'WW..E.E..WW', '.WWWRBRWWW.', '..WWBBBWW..', '.....B.....'],
      ['...........', '....E.E....', '..WWRBRWW..', '.WWWBBBWWW.', 'WW.W.B.W.WW']
    ],
    faceVelocity: false,
    count: 5,
    speed: 74,
    flapS: 0.075,
    jitterS: [0.15, 0.4],      // how often the flight path jinks
    band: [36, 150],           // flight band: from y = band[0] down to surfaceY - band[1]
    entryY: -40                // the skylight opening, above the world top
  };

  SPECIES.jellyfish = {
    biome: 'CORAL_REEF',
    schedule: 'night',
    behaviour: 'pulse',
    palettes: [
      { O: '#0891b2', B: '#22d3ee', H: '#cffafe', T: '#67e8f9' }, // bioluminescent cyan
      { O: '#7e22ce', B: '#c084fc', H: '#f5d0fe', T: '#e879f9' }  // bioluminescent violet
    ],
    // bell relaxed / bell contracted (7x8)
    frames: [
      ['..OOO..', '.OHBBO.', 'OHBBBBO', 'OBBBBBO', '.OOOOO.', '.T.T.T.', 'T..T..T', '.T...T.'],
      ['...O...', '..OHBO.', '.OHBBBO', '.OBBBBO', '..OOOO.', '..T.T..', '..T.T..', '.T...T.']
    ],
    glow: [103, 232, 249],
    faceVelocity: false,
    count: 4,
    speed: 22,
    pulseS: [2.2, 3.2],
    band: [75, 42]             // water band: from y = band[0] down to surfaceY - band[1]
  };

  SPECIES.seahorse = {
    biome: 'CORAL_REEF',
    schedule: 'day',
    behaviour: 'hover',
    palettes: [
      { O: '#78350f', B: '#f59e0b', H: '#fde68a', E: '#0b0b0b', F: '#fb923c' }, // golden seahorse
      { O: '#881337', B: '#fb7185', H: '#fecdd3', E: '#0b0b0b', F: '#fda4af' }  // coral-pink seahorse
    ],
    // facing right, dorsal fin flutters (6x9)
    frames: [
      ['..OO..', '.OHBO.', 'OOEBBF', '.OOBOF', '..OBO.', '..OBO.', '..OOB.', '...OO.', '..OO..'],
      ['..OO..', '.OHBO.', 'OOEBB.', '.OOBOF', '..OBOF', '..OBO.', '..OOB.', '...OO.', '..OO..']
    ],
    faceVelocity: true,
    count: 3,
    speed: 14,
    flapS: 0.14,
    hoverS: [2.0, 4.4],
    coralChance: 0.65,
    bandAboveGround: [22, 145]
  };

  // Pixel offsets of the glow halo rings (in virtual pixels), computed once.
  function discOffsets(r) {
    const out = [];
    for (let y = -r; y <= r; y++) {
      for (let x = -r; x <= r; x++) {
        if (x * x + y * y <= r * r + 0.5) out.push([x, y]);
      }
    }
    return out;
  }
  const HALO_RADIUS = 5;
  const HALO_OUTER = discOffsets(HALO_RADIUS);
  const HALO_INNER = discOffsets(3);

  class FaunaSystem {
    constructor() {
      /** @type {Array<object>} */
      this.creatures = [];
      this._biome = null;
      this._targets = {};        // speciesId -> [{x, y}]
      this._targetClock = 0;
      this._popClock = 0;
      this._world = null;
      this.enabled = true;
      this._spriteCache = new Map();
      this._haloCache = new Map();
      this._palIds = new WeakMap();
      this._nextPalId = 1;
      this._offscreenCapable = null;
    }

    reset() {
      this.creatures.length = 0;
      this._targets = {};
      this._biome = null;
    }

    setEnabled(enabled) {
      const next = Boolean(enabled);
      if (next === this.enabled) return;
      this.enabled = next;
      if (!next) this.reset();
    }

    // -------------------------------------------------------------------------
    // Update
    // -------------------------------------------------------------------------
    update(dt, world) {
      if (!this.enabled || !world) return;
      this._world = world;
      if (world.biomeId !== this._biome) {
        this.reset();
        this._biome = world.biomeId;
        this._fresh = true;
        this._targetClock = TARGET_REFRESH_S; // refresh now
        this._popClock = POPULATION_CHECK_S;
      }

      this._targetClock += dt;
      if (this._targetClock >= TARGET_REFRESH_S) {
        this._targetClock = 0;
        this._refreshTargets(world);
      }

      this._popClock += dt;
      if (this._popClock >= POPULATION_CHECK_S) {
        this._popClock = 0;
        this._managePopulation(world);
        this._fresh = false;
      }

      let keep = 0;
      for (let i = 0; i < this.creatures.length; i++) {
        const c = this.creatures[i];
        const b = c.sp.behaviour;
        const alive = b === 'glow' ? this._updateGlow(c, dt, world)
          : b === 'crawl' ? this._updateCrawl(c, dt, world)
            : b === 'swim' ? this._updateSwim(c, dt, world)
              : b === 'bat' ? this._updateBat(c, dt, world)
                : b === 'pulse' ? this._updatePulse(c, dt, world)
                  : b === 'hover' ? this._updateHover(c, dt, world)
                    : this._updateFlutter(c, dt);
        if (alive) this.creatures[keep++] = c;
        else c.gone = true;
      }
      this.creatures.length = keep;
    }

    /** Species active right now in this biome, schedule and weather. */
    _wanted(id, world) {
      const sp = SPECIES[id];
      if (CONFIG.BIOMES[sp.biome] !== world.biomeId) return false;
      if (sp.schedule === 'night' && !world.isNight) return false;
      if (sp.schedule === 'day' && world.isNight) return false;
      if (sp.behaviour === 'flutter') {
        const windy = Math.hypot(world.windX || 0, world.windY || 0) >= 0.55;
        if (ROUGH_WEATHER.has(world.climate) || windy) return false;
      }
      return true;
    }

    _count(id) {
      let n = 0;
      for (const c of this.creatures) if (c.id === id && !c.leaving) n++;
      return n;
    }

    _managePopulation(world) {
      for (const id of Object.keys(SPECIES)) {
        const sp = SPECIES[id];
        if (!this._wanted(id, world)) {
          // Out of season / bad weather: everyone of this species leaves.
          for (const c of this.creatures) if (c.id === id) c.leaving = true;
          continue;
        }
        if (sp.behaviour === 'glow') {
          const missing = sp.count - this._count(id);
          for (let k = 0; k < Math.min(2, missing); k++) this._spawnGlow(id, world);
          continue;
        }
        if (sp.behaviour === 'swim') {
          const leaders = this.creatures.filter((c) => c.id === id && !c.leader && !c.leaving).length;
          if (this._count(id) === 0) {
            // Entering the reef: every school is already there.
            for (let k = 0; k < sp.schools; k++) this._spawnSchool(id, world, true);
          } else if (leaders < sp.schools && Math.random() < 0.25) {
            this._spawnSchool(id, world, false);   // a lost school swims back in
          }
          continue;
        }
        if (sp.behaviour === 'bat') {
          // Entering a cave at night: the colony is already out. At dusk they
          // drop in one at a time through the skylight.
          const have = this._count(id);
          if (have === 0 && this._fresh) {
            for (let k = 0; k < sp.count; k++) this._spawnBat(id, world, true);
          } else if (have < sp.count && Math.random() < 0.45) {
            this._spawnBat(id, world, false);
          }
          continue;
        }
        if (sp.behaviour === 'crawl') {
          const have = this._count(id);
          if (have === 0) {
            for (let k = 0; k < sp.count; k++) this._spawnCrawl(id, world, true);
          } else if (have < sp.count && Math.random() < 0.3) {
            this._spawnCrawl(id, world, false);
          }
          continue;
        }
        if (sp.behaviour === 'pulse') {
          const have = this._count(id);
          if (have === 0 && this._fresh) {
            for (let k = 0; k < sp.count; k++) this._spawnPulse(id, world, true);
          } else if (have < sp.count && Math.random() < 0.4) {
            this._spawnPulse(id, world, false);
          }
          continue;
        }
        if (sp.behaviour === 'hover') {
          const have = this._count(id);
          if (have === 0) {
            for (let k = 0; k < sp.count; k++) this._spawnHover(id, world, true);
          } else if (have < sp.count && Math.random() < 0.35) {
            this._spawnHover(id, world, false);
          }
          continue;
        }
        const targets = this._targets[id] || [];
        const max = targets.length > 0 ? sp.maxWithTargets : sp.maxWithout;
        const have = this._count(id);
        const firstWave = have < Math.min(sp.minPresent, max);
        const need = firstWave
          ? Math.min(sp.minPresent, max) - have
          : (have < max && Math.random() < 0.55 ? 1 : 0);
        for (let k = 0; k < need; k++) this._spawnFlutter(id, firstWave);
      }
    }

    _refreshTargets(world) {
      const H = CONFIG.CANVAS_HEIGHT;
      for (const id of Object.keys(SPECIES)) {
        const sp = SPECIES[id];
        if (CONFIG.BIOMES[sp.biome] !== world.biomeId) continue;
        if (sp.behaviour === 'crawl') {
          this._targets[id] = this._findShelters(world);
          continue;
        }
        if (sp.behaviour === 'swim' || sp.behaviour === 'hover') {
          const tips = [];
          for (const p of world.plants || []) {
            if (!p || !p.alive || !Array.isArray(p.segments)) continue;
            for (const seg of p.segments) if (!seg.isRoot && seg.isTerminal) tips.push({ x: seg.x2, y: seg.y2 });
          }
          this._targets[id] = tips;
          continue;
        }
        if (sp.behaviour !== 'flutter') continue;
        const maxY = sp.maxTargetY(H);
        const list = [];
        for (const p of world.plants || []) {
          if (!p || !p.alive || !Array.isArray(p.segments)) continue;
          for (const s of p.segments) {
            if (!s.isRoot && s.y2 < maxY && sp.isTarget(p, s)) list.push({ x: s.x2, y: s.y2 });
          }
        }
        this._targets[id] = list;
      }
    }

    // -------------------------------------------------------------------------
    // 'flutter' behaviour (butterflies, bumblebees)
    // -------------------------------------------------------------------------
    _pickTarget(c) {
      const W = CONFIG.CANVAS_WIDTH;
      const H = CONFIG.CANVAS_HEIGHT;
      const targets = this._targets[c.id] || [];
      if (targets.length > 0 && Math.random() < c.sp.perchChance) {
        const t = pick(targets);
        return { x: t.x + rand(-3, 3), y: t.y - 4, perch: true };
      }
      return { x: rand(90, W - 90), y: rand(150, H - 160), perch: false };
    }

    _spawnFlutter(id, inside) {
      const sp = SPECIES[id];
      const W = CONFIG.CANVAS_WIDTH;
      const fromLeft = Math.random() < 0.5;
      const c = {
        id, sp,
        x: inside ? rand(140, W - 140) : (fromLeft ? -10 : W + 10),
        y: inside ? rand(220, 390) : rand(180, 400),
        vx: 0,
        phase: rand(0, Math.PI * 2),
        flap: rand(0, sp.flapS),
        frame: 0,
        perch: 0,
        dart: 0,
        pal: pick(sp.palettes),
        leaving: false
      };
      this._retarget(c);
      this.creatures.push(c);
    }

    _retarget(c) {
      const t = this._pickTarget(c);
      c.tx = t.x;
      c.ty = t.y;
      c.hasPerch = t.perch;
    }

    /** @returns {boolean} false when the creature has left the screen. */
    _updateFlutter(c, dt) {
      const sp = c.sp;
      const W = CONFIG.CANVAS_WIDTH;
      c.phase += dt * 4.2;

      if (c.leaving) {
        c.vx = c.x < W * 0.5 ? -85 : 85;
        c.x += c.vx * dt;
        c.y -= 28 * dt;
        this._flapStep(c, dt, sp.flapS * 0.8);
        return c.x > -30 && c.x < W + 30 && c.y > -30;
      }

      if (c.perch > 0) {
        c.perch -= dt;
        this._flapStep(c, dt, sp.perchFlapS);
        if (c.perch <= 0) this._retarget(c);
        return true;
      }

      const dx = c.tx - c.x;
      const dy = c.ty - c.y;
      const dist = Math.hypot(dx, dy);
      if (dist < 8) {
        if (c.hasPerch) {
          c.perch = rand(sp.perchS[0], sp.perchS[1]);
          c.frame = 0;
          c.flap = 0;
        } else {
          this._retarget(c);
        }
      } else {
        if (c.dart > 0) c.dart -= dt;
        const speed = sp.speed * (c.dart > 0 ? 2.2 : 1);
        const nx = dx / dist;
        const ny = dy / dist;
        c.vx = nx * speed + Math.cos(c.phase * 0.7) * sp.wobble;
        c.x += c.vx * dt;
        c.y += (ny * speed + Math.sin(c.phase * 1.4) * sp.bob) * dt;
      }
      this._flapStep(c, dt, sp.flapS);
      return true;
    }

    _flapStep(c, dt, period) {
      c.flap += dt;
      if (c.flap >= period) {
        c.flap = 0;
        c.frame ^= 1;
      }
    }

    // -------------------------------------------------------------------------
    // 'glow' behaviour (fireflies)
    // -------------------------------------------------------------------------
    _spawnGlow(id, world) {
      const sp = SPECIES[id];
      const c = {
        id, sp,
        x: rand(40, CONFIG.CANVAS_WIDTH - 40),
        y: world.surfaceY - rand(sp.bandAboveGround[0], sp.bandAboveGround[1]),
        vx: 0,
        frame: 0,
        flap: rand(0, 0.2),
        pulse: rand(0, 1),
        pulseS: rand(sp.pulseS[0], sp.pulseS[1]),
        fade: 0,          // 0 -> 1 on arrival, back to 0 when leaving
        pal: sp.palettes[0],
        leaving: false
      };
      this._glowRetarget(c, world);
      this.creatures.push(c);
    }

    _glowRetarget(c, world) {
      const band = c.sp.bandAboveGround;
      c.tx = Math.max(30, Math.min(CONFIG.CANVAS_WIDTH - 30, c.x + rand(-140, 140)));
      c.ty = world.surfaceY - rand(band[0], band[1]);
    }

    _updateGlow(c, dt, world) {
      c.fade = Math.max(0, Math.min(1, c.fade + (c.leaving ? -dt / 1.5 : dt / 1.5)));
      if (c.leaving && c.fade <= 0) return false;

      c.pulse = (c.pulse + dt / c.pulseS) % 1;
      const dx = c.tx - c.x;
      const dy = c.ty - c.y;
      const dist = Math.hypot(dx, dy);
      if (dist < 6) {
        this._glowRetarget(c, world);
      } else {
        c.vx = (dx / dist) * c.sp.speed;
        c.x += c.vx * dt;
        c.y += (dy / dist) * c.sp.speed * dt;
      }
      this._flapStep(c, dt, 0.16);
      return true;
    }

    /** 0..1 brightness: short bright flash (fireflies) or smooth pulse (jellyfish). */
    _brightness(c) {
      const p = c.pulse;
      if (c.sp.behaviour === 'pulse') {
        const wave = Math.sin(p * Math.PI);
        return c.fade * (0.28 + 0.62 * wave * wave);
      }
      const flash = p < 0.35 ? Math.sin((p / 0.35) * Math.PI) : 0;
      return c.fade * (0.12 + 0.88 * flash * flash);
    }

    // -------------------------------------------------------------------------
    // 'crawl' behaviour (crabs, beetles)
    // -------------------------------------------------------------------------
    _groundAt(world, x) {
      return typeof world.groundAt === 'function' ? world.groundAt(x) : world.surfaceY;
    }

    /** x positions (every 20 px) where a rock stands above the ground. */
    _findShelters(world) {
      const out = [];
      for (let x = 20; x < CONFIG.CANVAS_WIDTH - 20; x += 20) {
        if (this._groundAt(world, x) < world.surfaceY - 4) out.push(x);
      }
      return out;
    }

    _spawnCrawl(id, world, inside) {
      const sp = SPECIES[id];
      const W = CONFIG.CANVAS_WIDTH;
      const fromLeft = Math.random() < 0.5;
      const c = {
        id, sp,
        x: inside ? rand(60, W - 60) : (fromLeft ? -12 : W + 12),
        y: 0,
        vx: 0,
        frame: 0,
        flap: 0,
        pause: inside ? rand(0, 1.5) : 0,
        dart: 0,
        atShelter: false,
        pal: pick(sp.palettes),
        leaving: false
      };
      c.y = this._restY(c, world);
      this._crawlRetarget(c, world);
      this.creatures.push(c);
    }

    _restY(c, world) {
      const h = c.sp.frames[0].length;
      return this._groundAt(world, c.x) - (h * PX) / 2;
    }

    _crawlRetarget(c, world) {
      const W = CONFIG.CANVAS_WIDTH;
      const shelters = this._targets[c.id] || [];
      if (shelters.length > 0 && Math.random() < c.sp.shelterChance) {
        c.tx = pick(shelters) + rand(-8, 8);
        c.atShelter = true;
      } else {
        c.tx = c.x + rand(-c.sp.roam, c.sp.roam);
        c.atShelter = false;
      }
      c.tx = Math.max(30, Math.min(W - 30, c.tx));
    }

    /** Follow the ground (and rock tops) smoothly so climbing is visible. */
    _settle(c, dt, world) {
      const goal = this._restY(c, world);
      c.y += (goal - c.y) * Math.min(1, dt * 10);
    }

    _updateCrawl(c, dt, world) {
      const W = CONFIG.CANVAS_WIDTH;
      const sp = c.sp;
      if (c.leaving) {
        c.vx = (c.x < W * 0.5 ? -1 : 1) * sp.speed * 2;
        c.x += c.vx * dt;
        this._settle(c, dt, world);
        this._flapStep(c, dt, sp.stepS * 0.6);
        return c.x > -30 && c.x < W + 30;
      }
      if (c.pause > 0) {
        c.pause -= dt;
        c.frame = 0;
        c.flap = 0;
        this._settle(c, dt, world);
        if (c.pause <= 0) this._crawlRetarget(c, world);
        return true;
      }
      const dx = c.tx - c.x;
      if (Math.abs(dx) < 3) {
        c.pause = c.atShelter ? rand(sp.shelterS[0], sp.shelterS[1]) : rand(sp.pauseS[0], sp.pauseS[1]);
        return true;
      }
      if (c.dart > 0) c.dart -= dt;
      const speed = sp.speed * (c.dart > 0 ? 2.6 : 1);
      c.vx = Math.sign(dx) * speed;
      const step = c.vx * dt;
      c.x += Math.abs(step) > Math.abs(dx) ? dx : step;
      this._settle(c, dt, world);
      this._flapStep(c, dt, c.dart > 0 ? sp.stepS * 0.5 : sp.stepS);
      return true;
    }

    // -------------------------------------------------------------------------
    // 'bat' behaviour (cave bats, night only)
    // -------------------------------------------------------------------------
    _batBand(world) {
      const band = SPECIES.bat.band;
      return [band[0], Math.max(band[0] + 40, world.surfaceY - band[1])];
    }

    _spawnBat(id, world, inside) {
      const sp = SPECIES[id];
      const W = CONFIG.CANVAS_WIDTH;
      const [top, bottom] = this._batBand(world);
      const c = {
        id, sp,
        x: inside ? rand(120, W - 120) : rand(W * 0.38, W * 0.62),
        y: inside ? rand(top, bottom) : sp.entryY,
        vx: 0, vy: inside ? 0 : 40,
        frame: 0,
        flap: rand(0, sp.flapS),
        jink: 0, jx: 0, jy: 0,
        dart: 0,
        pal: pick(sp.palettes),
        leaving: false
      };
      this._batRetarget(c, world);
      this.creatures.push(c);
    }

    _batRetarget(c, world) {
      const W = CONFIG.CANVAS_WIDTH;
      const [top, bottom] = this._batBand(world);
      c.tx = rand(60, W - 60);
      c.ty = rand(top, bottom);
    }

    /** Erratic flight: steer to a target, with short random jinks layered on top. */
    _updateBat(c, dt, world) {
      const sp = c.sp;
      const W = CONFIG.CANVAS_WIDTH;
      if (c.leaving) {
        // Back out through the skylight.
        c.tx = W * 0.5 + (c.x < W * 0.5 ? -60 : 60);
        c.ty = sp.entryY - 120;
      }
      c.jink -= dt;
      if (c.jink <= 0) {
        c.jink = rand(sp.jitterS[0], sp.jitterS[1]);
        const a = rand(0, Math.PI * 2);
        c.jx = Math.cos(a) * sp.speed * 1.3;
        c.jy = Math.sin(a) * sp.speed * 0.8;
      }
      const dx = c.tx - c.x;
      const dy = c.ty - c.y;
      const dist = Math.hypot(dx, dy) || 1;
      if (!c.leaving && dist < 14) this._batRetarget(c, world);
      if (c.dart > 0) c.dart -= dt;
      const speed = sp.speed * (c.dart > 0 ? 2 : 1) * (c.leaving ? 1.3 : 1);
      const wantX = (dx / dist) * speed + c.jx;
      const wantY = (dy / dist) * speed + c.jy;
      const k = Math.min(1, dt * 8);
      c.vx += (wantX - c.vx) * k;
      c.vy += (wantY - c.vy) * k;
      c.x += c.vx * dt;
      c.y += c.vy * dt;
      this._flapStep(c, dt, sp.flapS);
      if (c.leaving) return c.y > sp.entryY - 100;
      const [top, bottom] = this._batBand(world);
      if (c.y > bottom + 20) c.vy = -Math.abs(c.vy);
      else if (c.y < top - 16) c.vy = Math.abs(c.vy);
      c.x = Math.max(10, Math.min(W - 10, c.x));
      return true;
    }

    // -------------------------------------------------------------------------
    // 'swim' behaviour (reef fish schools)
    // -------------------------------------------------------------------------
    /** Water band where fish swim: below the top of the world, above the seabed. */
    _waterBand(world) {
      return [70, world.surfaceY - 28];
    }

    _spawnSchool(id, world, inside) {
      const sp = SPECIES[id];
      const W = CONFIG.CANVAS_WIDTH;
      const [top, bottom] = this._waterBand(world);
      const fromLeft = Math.random() < 0.5;
      const x0 = inside ? rand(160, W - 160) : (fromLeft ? -20 : W + 20);
      const y0 = rand(top + 20, bottom - 20);
      const size = sp.school[0] + Math.floor(Math.random() * (sp.school[1] - sp.school[0] + 1));
      const pal = pick(sp.palettes);
      const make = (extra) => Object.assign({
        id, sp, x: x0, y: y0, vx: fromLeft || inside ? sp.speed * 0.5 : -sp.speed * 0.5, vy: 0,
        frame: 0, flap: rand(0, sp.tailS), phase: rand(0, 6.283), dart: 0, pal, leaving: false
      }, extra);
      const leader = make({ leader: null });
      this._swimRetarget(leader, world);
      this.creatures.push(leader);
      for (let i = 1; i < size; i++) {
        this.creatures.push(make({
          leader,
          offX: 14 + i * rand(...(sp.gap || [10, 16])),
          offY: rand(-(sp.spread || 16), sp.spread || 16),
          x: x0 - (fromLeft || inside ? 1 : -1) * i * 16,
          y: y0 + rand(-10, 10)
        }));
      }
    }

    _swimRetarget(c, world) {
      const W = CONFIG.CANVAS_WIDTH;
      const [top, bottom] = this._waterBand(world);
      const tips = this._targets[c.id] || [];
      let tx;
      let ty;
      if (tips.length > 0 && Math.random() < c.sp.coralChance) {
        const t = pick(tips);
        tx = t.x + rand(-30, 30);
        ty = t.y + rand(-20, 10);
      } else {
        tx = c.x + rand(-420, 420);
        ty = rand(top, bottom);
      }
      c.tx = Math.max(30, Math.min(W - 30, tx));
      c.ty = Math.max(top, Math.min(bottom, ty));
    }

    _updateSwim(c, dt, world) {
      const sp = c.sp;
      const W = CONFIG.CANVAS_WIDTH;
      const [top, bottom] = this._waterBand(world);
      const flowX = (world.flowX || 0) * 40;
      const flowY = (world.flowY || 0) * 20;
      c.phase += dt;
      if (c.leader && (c.leader.gone || c.leader.leaving)) {
        // The leader left: this fish takes over the school.
        c.leader = null;
        this._swimRetarget(c, world);
      }

      let wantVx;
      let wantVy;
      if (c.leaving) {
        wantVx = (c.x < W * 0.5 ? -1 : 1) * sp.speed * 2;
        wantVy = 0;
      } else if (!c.leader) {
        if (c.dart > 0) c.dart -= dt;
        const dx = c.tx - c.x;
        const dy = c.ty - c.y;
        const dist = Math.hypot(dx, dy);
        if (dist < 12) this._swimRetarget(c, world);
        const speed = sp.speed * (c.dart > 0 ? 2.4 : 1);
        wantVx = dist > 0 ? (dx / dist) * speed : 0;
        wantVy = dist > 0 ? (dy / dist) * speed * 0.6 : 0;
      } else {
        // Keep formation behind the leader, on the side it is swimming from.
        const L = c.leader;
        const dir = L.vx < 0 ? -1 : 1;
        const gx = L.x - dir * c.offX;
        const gy = L.y + c.offY + Math.sin(c.phase * 1.7) * 4;
        wantVx = (gx - c.x) * 1.6;
        wantVy = (gy - c.y) * 1.6;
        const cap = sp.speed * 2.6;
        const m = Math.hypot(wantVx, wantVy);
        if (m > cap) { wantVx *= cap / m; wantVy *= cap / m; }
      }
      // Smooth turning, then swim + current + a gentle bob.
      const k = Math.min(1, dt * (c.leader ? 3 : 2));
      c.vx += (wantVx - c.vx) * k;
      c.vy += (wantVy - c.vy) * k;
      c.x += (c.vx + flowX) * dt;
      c.y += (c.vy + flowY + Math.sin(c.phase * 2.1) * 5) * dt;
      if (c.leaving) return c.x > -40 && c.x < W + 40;
      c.y = Math.max(top, Math.min(bottom, c.y));
      if (c.x < -30 || c.x > W + 30) {
        // Swept off-screen by the current: swim back in.
        c.x = Math.max(-30, Math.min(W + 30, c.x));
        if (!c.leader) this._swimRetarget(c, world);
      }
      this._flapStep(c, dt, sp.tailS / (1 + Math.abs(c.vx) / 60));
      return true;
    }

    // -------------------------------------------------------------------------
    // 'pulse' behaviour (nocturnal bioluminescent jellyfish)
    // -------------------------------------------------------------------------
    _pulseBand(world) {
      const band = SPECIES.jellyfish.band;
      return [band[0], Math.max(band[0] + 40, world.surfaceY - band[1])];
    }

    _spawnPulse(id, world, inside) {
      const sp = SPECIES[id];
      const W = CONFIG.CANVAS_WIDTH;
      const [top, bottom] = this._pulseBand(world);
      const fromLeft = Math.random() < 0.5;
      const c = {
        id, sp,
        x: inside ? rand(100, W - 100) : (fromLeft ? -16 : W + 16),
        y: inside ? rand(top + 10, bottom - 10) : rand(top + 20, bottom - 20),
        vx: 0, vy: 0,
        frame: 0,
        pulse: rand(0, 1),
        pulseS: rand(sp.pulseS[0], sp.pulseS[1]),
        phase: rand(0, Math.PI * 2),
        fade: inside ? 1 : 0,
        dart: 0,
        pal: pick(sp.palettes),
        leaving: false
      };
      this.creatures.push(c);
    }

    _updatePulse(c, dt, world) {
      const sp = c.sp;
      const W = CONFIG.CANVAS_WIDTH;
      const [top, bottom] = this._pulseBand(world);
      c.fade = Math.max(0, Math.min(1, c.fade + (c.leaving ? -dt / 1.4 : dt / 1.2)));
      if (c.leaving && c.fade <= 0) return false;

      c.pulse = (c.pulse + dt / c.pulseS) % 1;
      c.phase += dt;
      // Bell contracts during the first ~35% of the cycle to thrust upward.
      const contracting = c.pulse < 0.35;
      c.frame = contracting ? 1 : 0;
      if (c.dart > 0) c.dart -= dt;
      const flowX = (world.flowX || 0) * 26;
      const flowY = (world.flowY || 0) * 14;
      const thrust = c.leaving ? -sp.speed * 1.4 : (contracting ? -sp.speed * (c.dart > 0 ? 1.8 : 1) : 7);
      const swayX = Math.sin(c.phase * 0.9) * 8 + (c.dart > 0 ? c.vx * 0.4 : 0);
      c.vx += (swayX - c.vx) * Math.min(1, dt * 2.5);
      c.vy += (thrust - c.vy) * Math.min(1, dt * 3.5);
      c.x += (c.vx + flowX) * dt;
      c.y += (c.vy + flowY) * dt;
      if (!c.leaving) {
        if (c.y < top) { c.y = top; c.vy = Math.max(0, c.vy); }
        else if (c.y > bottom) { c.y = bottom; c.vy = -sp.speed * 0.8; c.pulse = 0.05; }
        if (c.x < 16) c.x = W - 16;
        else if (c.x > W - 16) c.x = 16;
      }
      return true;
    }

    // -------------------------------------------------------------------------
    // 'hover' behaviour (daytime reef seahorses)
    // -------------------------------------------------------------------------
    _hoverBand(world) {
      const b = SPECIES.seahorse.bandAboveGround;
      return [Math.max(70, world.surfaceY - b[1]), world.surfaceY - b[0]];
    }

    _spawnHover(id, world, inside) {
      const sp = SPECIES[id];
      const W = CONFIG.CANVAS_WIDTH;
      const [top, bottom] = this._hoverBand(world);
      const fromLeft = Math.random() < 0.5;
      const c = {
        id, sp,
        x: inside ? rand(120, W - 120) : (fromLeft ? -14 : W + 14),
        y: rand(top, bottom),
        vx: fromLeft || inside ? 4 : -4,
        frame: 0,
        flap: rand(0, sp.flapS),
        phase: rand(0, Math.PI * 2),
        hover: inside ? rand(0, 1.5) : 0,
        dart: 0,
        pal: pick(sp.palettes),
        leaving: false
      };
      this._hoverRetarget(c, world);
      this.creatures.push(c);
    }

    _hoverRetarget(c, world) {
      const W = CONFIG.CANVAS_WIDTH;
      const [top, bottom] = this._hoverBand(world);
      const tips = this._targets[c.id] || [];
      if (tips.length > 0 && Math.random() < c.sp.coralChance) {
        const t = pick(tips);
        c.tx = Math.max(40, Math.min(W - 40, t.x + rand(-24, 24)));
        c.ty = Math.max(top, Math.min(bottom, t.y + rand(4, 28)));
      } else {
        c.tx = Math.max(40, Math.min(W - 40, c.x + rand(-200, 200)));
        c.ty = rand(top, bottom);
      }
    }

    _updateHover(c, dt, world) {
      const sp = c.sp;
      const W = CONFIG.CANVAS_WIDTH;
      const [top, bottom] = this._hoverBand(world);
      const flowX = (world.flowX || 0) * 14;
      c.phase += dt;
      if (c.leaving) {
        c.vx = (c.x < W * 0.5 ? -1 : 1) * 85;
        c.x += c.vx * dt;
        this._flapStep(c, dt, sp.flapS);
        return c.x > -30 && c.x < W + 30;
      }
      if (c.hover > 0) {
        c.hover -= dt;
        c.x += flowX * 0.35 * dt;
        c.y = Math.max(top, Math.min(bottom, c.y + Math.sin(c.phase * 2.2) * 3 * dt));
        this._flapStep(c, dt, sp.flapS);
        if (c.hover <= 0) this._hoverRetarget(c, world);
        return true;
      }
      if (c.dart > 0) c.dart -= dt;
      const dx = c.tx - c.x;
      const dy = c.ty - c.y;
      const dist = Math.hypot(dx, dy);
      if (dist < 8) {
        c.hover = rand(sp.hoverS[0], sp.hoverS[1]);
      } else {
        const speed = sp.speed * (c.dart > 0 ? 2.2 : 1);
        c.vx = (dx / dist) * speed;
        c.x += (c.vx + flowX) * dt;
        c.y += ((dy / dist) * speed + Math.sin(c.phase * 2.0) * 3) * dt;
      }
      c.y = Math.max(top, Math.min(bottom, c.y));
      c.x = Math.max(20, Math.min(W - 20, c.x));
      this._flapStep(c, dt, sp.flapS);
      return true;
    }

    // -------------------------------------------------------------------------
    // Interaction
    // -------------------------------------------------------------------------
    scareAt(x, y) {
      const W = CONFIG.CANVAS_WIDTH;
      for (const c of this.creatures) {
        if (c.leaving) continue;
        if (c.sp.behaviour === 'swim') {
          if (Math.hypot(c.x - x, c.y - y) >= 100) continue;
          const lead = c.leader || c;
          lead.dart = 0.8;
          lead.tx = Math.max(30, Math.min(W - 30, lead.x + (lead.x >= x ? 1 : -1) * 220));
          continue;
        }
        if (c.sp.behaviour === 'bat') {
          if (Math.hypot(c.x - x, c.y - y) >= 110) continue;
          c.dart = 0.7;
          c.tx = Math.max(60, Math.min(W - 60, c.x + (c.x >= x ? 1 : -1) * 260));
          c.ty = Math.max(SPECIES.bat.band[0], c.y - 60);
          continue;
        }
        if (c.sp.behaviour === 'crawl') {
          if (Math.hypot(c.x - x, c.y - y) >= 80) continue;
          c.pause = 0;
          c.dart = 1.0;
          c.atShelter = false;
          c.tx = Math.max(30, Math.min(W - 30, c.x + (c.x >= x ? 1 : -1) * 160));
          continue;
        }
        if (c.sp.behaviour === 'pulse') {
          if (Math.hypot(c.x - x, c.y - y) >= 95) continue;
          c.dart = 0.8;
          c.pulse = 0.05;
          c.vx = (c.x >= x ? 1 : -1) * 36;
          continue;
        }
        if (c.sp.behaviour === 'hover') {
          if (Math.hypot(c.x - x, c.y - y) >= 85) continue;
          c.hover = 0;
          c.dart = 0.9;
          c.tx = Math.max(40, Math.min(W - 40, c.x + (c.x >= x ? 1 : -1) * 140));
          c.ty = Math.min(this._hoverBand(this._world || { surfaceY: CONFIG.CANVAS_HEIGHT - 120 })[1], c.y + 30);
          continue;
        }
        if (c.sp.behaviour !== 'flutter') continue;
        if (Math.hypot(c.x - x, c.y - y) >= 95) continue;
        c.perch = 0;
        c.dart = 0.6;
        const away = c.x >= x ? 1 : -1;
        c.tx = Math.max(60, Math.min(W - 60, c.x + away * 120));
        c.ty = Math.max(80, c.y - 70);
        c.hasPerch = false;
      }
    }

    // -------------------------------------------------------------------------
    // Draw
    // -------------------------------------------------------------------------
    _canOffscreen() {
      if (this._offscreenCapable !== null) return this._offscreenCapable;
      try {
        if (typeof document === 'undefined' || typeof document.createElement !== 'function') {
          this._offscreenCapable = false;
          return false;
        }
        const c = document.createElement('canvas');
        const g = c && typeof c.getContext === 'function' ? c.getContext('2d') : null;
        this._offscreenCapable = Boolean(g && typeof g.fillRect === 'function' && typeof g.clearRect === 'function');
      } catch (_) {
        this._offscreenCapable = false;
      }
      return this._offscreenCapable;
    }

    _getHaloCanvas(glowRgb) {
      const key = glowRgb.join(',');
      let canvas = this._haloCache.get(key);
      if (canvas) return canvas;
      const side = (HALO_RADIUS * 2 + 1) * PX;
      canvas = document.createElement('canvas');
      canvas.width = side;
      canvas.height = side;
      const g = canvas.getContext('2d');
      const [r, gr, bl] = glowRgb;
      g.fillStyle = `rgba(${r}, ${gr}, ${bl}, 0.10)`;
      for (const [ox, oy] of HALO_OUTER) {
        g.fillRect((ox + HALO_RADIUS) * PX, (oy + HALO_RADIUS) * PX, PX, PX);
      }
      g.fillStyle = `rgba(${r}, ${gr}, ${bl}, 0.32)`;
      for (const [ox, oy] of HALO_INNER) {
        const px = (ox + HALO_RADIUS) * PX;
        const py = (oy + HALO_RADIUS) * PX;
        g.clearRect(px, py, PX, PX);
        g.fillRect(px, py, PX, PX);
      }
      this._haloCache.set(key, canvas);
      return canvas;
    }

    _getSpriteCanvas(c, rows, flip) {
      let palId = this._palIds.get(c.pal);
      if (!palId) {
        palId = this._nextPalId++;
        this._palIds.set(c.pal, palId);
      }
      const frame = c.frame || 0;
      const key = `${c.id}|${frame}|${palId}|${flip ? 1 : 0}`;
      let canvas = this._spriteCache.get(key);
      if (canvas) return canvas;

      const w = rows[0].length;
      const h = rows.length;
      canvas = document.createElement('canvas');
      canvas.width = w * PX;
      canvas.height = h * PX;
      const g = canvas.getContext('2d');
      let lastCol = null;
      for (let ry = 0; ry < h; ry++) {
        const row = rows[ry];
        for (let rx = 0; rx < w; rx++) {
          const ch = row[flip ? w - 1 - rx : rx];
          if (ch === '.') continue;
          const col = c.pal[ch];
          if (!col) continue;
          if (lastCol !== col) {
            lastCol = col;
            g.fillStyle = col;
          }
          g.fillRect(rx * PX, ry * PX, PX, PX);
        }
      }
      this._spriteCache.set(key, canvas);
      return canvas;
    }

    draw() {
      if (!this.enabled || !this.creatures.length) return;
      const ctx = (typeof drawingContext !== 'undefined' && drawingContext &&
        typeof drawingContext.fillRect === 'function') ? drawingContext : null;
      const canBlit = Boolean(ctx && typeof ctx.drawImage === 'function' && this._canOffscreen());

      // Glow halos first, additive, so the sprites stay crisp on top.
      if (ctx) {
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        if (canBlit) ctx.imageSmoothingEnabled = false;
        for (const c of this.creatures) {
          if (c.sp.glow) this._drawHalo(ctx, c, canBlit);
        }
        ctx.restore();
      }

      if (!ctx) noStroke();
      if (canBlit) {
        ctx.save();
        ctx.imageSmoothingEnabled = false;
      }
      this._lastCol = null;
      for (const c of this.creatures) {
        if (c.sp.behaviour === 'glow') {
          const b = this._brightness(c);
          if (b <= 0.02) continue;
          this._drawSprite(ctx, c, b, canBlit);
        } else if (c.sp.behaviour === 'pulse') {
          const a = Math.max(0, Math.min(1, c.fade * 0.92));
          if (a <= 0.02) continue;
          this._drawSprite(ctx, c, a, canBlit);
        } else {
          this._drawSprite(ctx, c, 1, canBlit);
        }
      }
      if (canBlit) ctx.restore();
      else if (ctx) ctx.globalAlpha = 1;
    }

    _drawHalo(ctx, c, canBlit = false) {
      const b = this._brightness(c);
      if (b <= 0.05) return;
      const cx = Math.round(c.x / PX);
      const cy = Math.round(c.y / PX) + (c.sp.behaviour === 'pulse' ? -1 : 1);
      if (canBlit) {
        const haloCanvas = this._getHaloCanvas(c.sp.glow);
        ctx.globalAlpha = b;
        ctx.drawImage(haloCanvas, (cx - HALO_RADIUS) * PX, (cy - HALO_RADIUS) * PX);
        return;
      }
      const [r, g, bl] = c.sp.glow;
      ctx.fillStyle = `rgba(${r}, ${g}, ${bl}, ${(0.10 * b).toFixed(3)})`;
      for (const [ox, oy] of HALO_OUTER) ctx.fillRect((cx + ox) * PX, (cy + oy) * PX, PX, PX);
      ctx.fillStyle = `rgba(${r}, ${g}, ${bl}, ${(0.22 * b).toFixed(3)})`;
      for (const [ox, oy] of HALO_INNER) ctx.fillRect((cx + ox) * PX, (cy + oy) * PX, PX, PX);
    }

    _drawSprite(ctx, c, alpha, canBlit = false) {
      const rows = c.sp.frames[c.frame] || c.sp.frames[0];
      const w = rows[0].length;
      const h = rows.length;
      const flip = Boolean(c.sp.faceVelocity && c.vx < 0);
      const ox = Math.round(c.x / PX) - (w >> 1);
      const oy = Math.round(c.y / PX) - (h >> 1);
      if (canBlit) {
        const sprite = this._getSpriteCanvas(c, rows, flip);
        ctx.globalAlpha = alpha;
        ctx.drawImage(sprite, ox * PX, oy * PX);
        return;
      }
      if (ctx) ctx.globalAlpha = alpha;
      for (let ry = 0; ry < h; ry++) {
        const row = rows[ry];
        for (let rx = 0; rx < w; rx++) {
          const ch = row[flip ? w - 1 - rx : rx];
          if (ch === '.') continue;
          const col = c.pal[ch];
          if (!col) continue;
          if (this._lastCol !== col) {
            this._lastCol = col;
            if (ctx) ctx.fillStyle = col; else fill(col);
          }
          if (ctx) ctx.fillRect((ox + rx) * PX, (oy + ry) * PX, PX, PX);
          else rect((ox + rx) * PX, (oy + ry) * PX, PX, PX);
        }
      }
    }
  }

  FaunaSystem.SPECIES = SPECIES;
  global.FaunaSystem = FaunaSystem;
})(window);
