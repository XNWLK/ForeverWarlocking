// Checks the real-time casting rules (js/combat.js) against the fight engine of the vendored sim.
//
// For every ready build and every race the engine plays fights by its priority list. The casts it made are then
// replayed as button presses through js/combat.js with the same random seed. Both must deal the same damage, spell by
// spell and target by target, the pet's attacks included. The pet attacks from the first moment, as in the engine.
//
// Fights checked: one target (three seeds), two and three targets with DoTs kept on all of them (Bane of Havoc
// included where the build has it), Rain of Fire and Hellfire as the filler on several targets, taking a hit every
// two seconds (pushback), movement phases, and a boss with resistances fought with Spell Penetration and Spell
// Pierce, Rain of Fire on a fire-resistant boss (its ticks at a tenth of the share, sim v207), and a boss whose
// resistances reach the 75% partial-resist cap (sim v207). The Shaman totems' scenes went with the patch of 2026-10-16 (Windfury and Flametongue Totem only affect
// players since, Tranquil Air Totem is gone), the Salvation scene with the patch of 2026-11-03 (Salvation is gone).
//
// Precast scenes: the engine starts the fight with a spell that completes at 0 s (fight.precast). Here the same
// spell is started before the fight as a player would, in a timed fight of the game itself (not the check's own
// clock): the fight begins when it lands, so everything is that cast time later than in the engine's log.
//
// Sim v248 (every talent simulated): the Imp's Fire Shield on the tank, your demon taking damage (Soul Link's share, Demonic
// Energies' heals, Health Funnel, its death and the summon after it, Fel Domination), Soul Harvesting adds and Curse of
// Exhaustion have scenes of their own; the builds get the talents and priority lines they need (scene.talents / scene.add).
//
// Run: node tools/check-combat.mjs [plain | page | max | p1]   (a base name: only that starting point, so the four can run
// at the same time; without one all four, one after the other)
import { createRequire } from 'node:module';
import { createCombat } from '../js/combat.js';

const require = createRequire(import.meta.url);
const WL = require('./load-sim.js').load();

const DURATION = 120;
function bookGear(cfg) { cfg.gearMode = null; cfg.gearBuilder = { on: true, slots: { mainHand: { id: 22383 }, offHand: { id: 13353 } }, enchants: {}, manual: {} }; }
// Own gear, not a list: Blackthorne Boots (+6% crit below 25% health, sim v283) with Soulrip Staff and Prism of Duality, whose
// hits take that crit too.
function bootsGear(cfg) { cfg.gearMode = null; cfg.gearBuilder = { on: true, slots: { feet: { id: 278501 }, mainHand: { id: 278229 }, trinket1: { id: 278304 } }, enchants: {}, manual: {} }; }
// Own gear, not a list: three pieces of an epic PvP set (Warlord's Threads: Immolate casts 0.2 s faster, sim v285).
function ownGear(ids, fight) { return cfg => { Object.assign(cfg.fight, fight); cfg.gearMode = null; cfg.gearBuilder = { on: true, slots: Object.fromEntries(Object.keys(ids).map(s => [s, { id: ids[s] }])), enchants: {}, manual: {} }; }; }
function smallPool(cfg) { ['imp', 'succubus'].forEach(k => { cfg.pets[k].mana = 250; cfg.pets[k].mp5PerOwnerInt = 0.02; }); }
// 3% haste on top of the gear and the Major Spellstone's 2% spell haste, for every build.
function hasted(cfg) { cfg.extra = Object.assign({}, cfg.extra, { hastePct: 3 }); const c = cfg.consumables; c.buildOil = Object.assign({}, c.buildOil || WL.CONSUMABLES.buildOil, { on: false }); c.majorSpellstone = Object.assign({}, c.majorSpellstone || WL.CONSUMABLES.majorSpellstone, { on: true }); }
function pvpGear(cfg) { cfg.gearMode = null; cfg.gearBuilder = { on: true, slots: { chest: { id: 272560 }, hands: { id: 272556 }, legs: { id: 272561 } }, enchants: {}, manual: {} }; }
const SCENES = [
  { name: '1 target', targets: 1, seeds: [1, 2, 3] },
  { name: '2 targets', targets: 2, seeds: [4] },
  { name: '3 targets', targets: 3, seeds: [5] },
  { name: '3 targets, Rain of Fire', targets: 3, seeds: [6], filler: 'rainOfFire' },
  { name: '2 targets, Hellfire', targets: 2, seeds: [7], filler: 'hellfire' },
  { name: 'hit every 2 s (pushback)', targets: 1, seeds: [8], fight: { hitEvery: 2 } },
  { name: 'moving 4 s every 20 s', targets: 1, seeds: [9], fight: { moveEvery: 20, moveDuration: 4 } },
  { name: 'resistances, Spell Penetration and Pierce', targets: 2, seeds: [17], gear: { spellPen: 30, pierce: 10 }, combat: { targetResist: { shadow: 75, fire: 40 } } },
  { name: '3 targets, Rain of Fire, fire resistance', targets: 3, seeds: [18], filler: 'rainOfFire', combat: { targetResist: { fire: 150 } } },
  { name: 'very high resistances (75% partial cap)', targets: 1, seeds: [19], combat: { targetResist: { shadow: 900, fire: 5000 } } },
  { name: 'precast Shadow Bolt', targets: 1, seeds: [12], precast: 'shadowBolt' },
  { name: 'precast Immolate', targets: 1, seeds: [13], precast: 'immolate' },
  { name: 'precast Soul Fire', targets: 1, seeds: [14], precast: 'soulFire' },
  { name: 'precast Corruption', targets: 1, seeds: [15], precast: 'corruption' },
  { name: 'precast Searing Pain, hit every 2 s', targets: 1, seeds: [16], precast: 'searingPain', fight: { hitEvery: 2 } },
  // Sim v209: the Voidwalker's melee is halved (dmgPct) and it regenerates from your Intellect; builds with a demon only.
  { name: 'Voidwalker', targets: 1, seeds: [20], pet: 'voidwalker' },
  // Sim v215: no gear list wears Revelation any more (staffs with +65 Spell Power), but an imported settings code can. These
  // two scenes put it on the weapon (own gear, not a list) so its rules stay checked: direct hits and channel ticks, and
  // Hellfire's area ticks (one roll per tick, sim v214). Plain and page bases only (the max base would be the same).
  { name: 'Revelation', targets: 1, seeds: [21], revelation: true, bases: ['plain', 'page'] },
  { name: 'Revelation, 2 targets, Hellfire', targets: 2, seeds: [22], filler: 'hellfire', revelation: true, bases: ['plain', 'page'] },
  // Sim v292: the chance follows the spell's level (ranks of level 28 to 48 roll at a share of it), and item hits roll it too
  // (rollsRev: Prism of Duality with Soulrip Staff, then with Blade of Eternal Darkness on several targets).
  { name: 'Revelation, lower ranks', targets: 1, seeds: [48], revelation: true, bases: ['plain', 'page'],
    ranks: { shadowBolt: 7, immolate: 5, searingPain: 4, incinerate: 1, conflagrate: 3, soulFire: 1 } },
  { name: 'Revelation from item hits', targets: 1, seeds: [49, 50], revelation: { mainHand: { id: 278229 }, trinket1: { id: 278304 } }, bases: ['plain', 'page'] },
  { name: 'Revelation from item hits, 3 targets', targets: 3, seeds: [51], revelation: { mainHand: { id: 17780 }, trinket1: { id: 278304 } }, bases: ['plain', 'page'] },
  // Sim v238: spell ranks per build (build.ranks; the ready builds use "Highest", an imported build code can pick others),
  // with a Nightfall rank of Shadow Bolt below its filler rank (table.shadowBolt.nf: the bolt cast under Shadow Trance).
  { name: 'lower spell ranks, Nightfall rank 5', targets: 1, seeds: [23], bases: ['plain', 'page'],
    ranks: { shadowBolt: 7, nightfall: 5, corruption: 5, immolate: 6, searingPain: 5, baneOfAgony: 5, siphonLife: 3, incinerate: 2, conflagrate: 5, soulFire: 1 } },
  // Sim v248. scene.talents: ranks added to every build; scene.add: priority lines put in front of the filler (or at the front
  // with scene.addFront); scene.params: build.params. Builds without a demon skip the demon scenes (scene.needPet).
  // Fire Shield: only builds whose own demon is the Imp. An Imp forced onto another build runs out of mana, and while it waits
  // for mana the engine's log (which tops up the demon's mana for its graph) moves its next Firebolt by a hair - a difference
  // of the log, not of the rules (it was there before v248 too). The second scene cuts the shield to 25 s so the Imp casts it
  // again in the fight (its mana, its global cooldown).
  { name: 'Fire Shield on the tank', targets: 1, seeds: [24], onlyPet: 'imp', fight: { fireShield: true, tankHitEvery: 3 } },
  { name: 'Fire Shield on the tank, recast every 25 s, 2 targets', targets: 2, seeds: [33], onlyPet: 'imp', fight: { fireShield: true, tankHitEvery: 2 },
    setup: cfg => { cfg.pets.imp.fireShield.duration = 25; } },
  { name: 'demon takes damage, Health Funnel', targets: 1, seeds: [25], needPet: true, fight: { petDmgTaken: 60 },
    talents: { improvedHealthFunnel: 2 }, add: ['healthFunnel'], params: { healthFunnel: { pct: 60 } } },
  { name: 'demon takes damage, Health Funnel, no talent, Hellfire', targets: 2, seeds: [26], needPet: true, filler: 'hellfire',
    fight: { petDmgTaken: 45 }, talents: { improvedHealthFunnel: 0, soulLink: 1 }, add: ['healthFunnel'] },
  { name: 'demon dies, summoned again (Fel Domination)', targets: 1, seeds: [27], needPet: true, fight: { petDmgTaken: 120 },
    talents: { masterSummoner: 2, felDomination: 1 } },
  { name: 'demon dies, summoned again, moving', targets: 2, seeds: [28], needPet: true, fight: { petDmgTaken: 150, moveEvery: 20, moveDuration: 4 },
    talents: { masterSummoner: 0, felDomination: 0 } },
  { name: 'Soul Harvesting adds every 15 s', targets: 1, seeds: [29], fight: { soulHarvestEvery: 15 }, talents: { soulHarvesting: 2 } },
  { name: 'Soul Harvesting rank 1, adds every 7 s, moving', targets: 1, seeds: [30], fight: { soulHarvestEvery: 7, moveEvery: 25, moveDuration: 3 },
    talents: { soulHarvesting: 1 } },
  { name: 'Curse of Exhaustion instead of the Elements', targets: 2, seeds: [31], talents: { amplifyCurse: 1, curseOfExhaustion: 1 },
    add: ['curseOfExhaustion'], drop: ['curseOfElements'] },
  { name: 'Curse of Exhaustion, then the Elements over it', targets: 1, seeds: [32], talents: { amplifyCurse: 1, curseOfExhaustion: 1 },
    add: ['curseOfExhaustion'], addFront: true },
  // Sim v257: a use that summons a creature (Book of the Dead's skeleton, Zarla's whelp) only counts with cfg.itemSummons on
  // (off by default). No ready list wears one any more, so these two scenes put Book of the Dead behind a one-hand sword
  // (own gear, not a list): with item pets on it swings, with them off it must not.
  { name: 'Book of the Dead, item pets on', targets: 1, seeds: [34], bases: ['plain'], setup: cfg => { bookGear(cfg); cfg.itemSummons = true; } },
  { name: 'Book of the Dead, item pets off', targets: 1, seeds: [35], bases: ['plain'], setup: cfg => { bookGear(cfg); cfg.itemSummons = false; } },
  // Sim v283: crit below a share of the target's health (Blackthorne Boots); no list wears them, an imported code can.
  { name: 'Blackthorne Boots', targets: 1, seeds: [37], bases: ['plain'], setup: bootsGear },
  { name: 'Blackthorne Boots, 2 targets, Hellfire', targets: 2, seeds: [38], filler: 'hellfire', bases: ['plain'], setup: bootsGear },
  // Sim v285: a PvP set's faster Immolate, also without Bane, where the cast is longer than the global cooldown.
  // Sim v294: gear with effects of its own that no list wears - two leeches, a proc on every landed spell, and an area effect that hits
  // every enemy (Cloak of Fire). A hit trinket and a crit trinket reach the demon and the items' hits.
  { name: 'Spire of Hakkar, Cloak of Fire, Eye of the Beast, 2 targets', targets: 2, seeds: [52, 53], bases: ['plain', 'page'], setup: ownGear({ mainHand: 10844, back: 14134, trinket1: 13968 }) },
  { name: 'Farraki Kris, Cloak of Fire, Weakness Analyzer', targets: 1, seeds: [54], bases: ['plain', 'page'], setup: ownGear({ mainHand: 274647, back: 14134, trinket1: 272438 }) },
  // Several boss types and areas at once (sim v296): each item's own condition holds, or does not.
  // Only items that are played here: the page switches the others off (leaveOutEffects in js/main.js).
  { name: 'Cannonball Runner, Prism of Duality, undead + elf', targets: 1, seeds: [57, 58], bases: ['plain', 'page'], setup: cfg => { cfg.itemSummons = true; ownGear({ trinket1: 13382, trinket2: 278304 }, { bossType: 'undead,elf' })(cfg); } },
  { name: 'Briarwood Reed, Jewel of the Guard Captain, forest + marsh', targets: 1, seeds: [59], bases: ['plain', 'page'], setup: ownGear({ trinket1: 12930, trinket2: 270225 }, { zone: 'forest,marsh' }) },
  { name: 'Scented Runewood Brooch, Blackhand\'s Breadth, furbolg + orc', targets: 1, seeds: [61, 62], bases: ['plain', 'page'], setup: ownGear({ trinket1: 269741, trinket2: 13965 }, { bossType: 'furbolg,orc' }) },
  { name: 'Scented Runewood Brooch, Mark of the Champion, demon', targets: 1, seeds: [63], bases: ['plain', 'page'], setup: ownGear({ trinket1: 269741, trinket2: 23207 }, { bossType: 'demon', zone: 'desert,city' }) },
  // Sim v303: Left Tusk of Umbrinoth (Demons only) - Shadow and Fire at once, with Demonic Sacrifice's 15%; curses roll it, once per enemy.
  { name: 'Left Tusk of Umbrinoth, Prism of Duality, demon', targets: 1, seeds: [66, 67], bases: ['plain', 'page'], setup: ownGear({ trinket1: 278990, trinket2: 278304 }, { bossType: 'demon' }) },
  { name: 'Left Tusk of Umbrinoth, demon, 2 targets', targets: 2, seeds: [68], bases: ['plain', 'page'], setup: ownGear({ trinket1: 278990 }, { bossType: 'demon' }) },
  { name: 'Searing Dagger, Prism of Duality, Rain of Fire on 3', targets: 3, seeds: [55], filler: 'rainOfFire', bases: ['plain', 'page'], setup: ownGear({ mainHand: 273003, back: 14134, trinket1: 278304, trinket2: 272438 }) },
  // Sim v294: a demon out of mana acts as soon as Life Tap (Demonic Energies) or Judgement of Wisdom gives it enough. A small mana
  // pool, so that it runs dry early; once without Judgement of Wisdom, so that Life Tap alone wakes it.
  { name: 'demon out of mana', targets: 1, seeds: [56], needPet: true, setup: smallPool },
  { name: 'demon out of mana, no Judgement of Wisdom', targets: 1, seeds: [57], needPet: true, setup: cfg => { smallPool(cfg); cfg.debuffs.judgementOfWisdom.on = false; } },
  // Sim v307: Demonheart Raiment (5) times Improved Life Tap (1.44), for every build, demons with Demonic Energies included.
  { name: 'Demonheart Raiment (5), Improved Life Tap', targets: 1, seeds: [69], bases: ['plain'], talents: { improvedLifeTap: 2 },
    setup: ownGear({ head: 280887, shoulder: 280882, chest: 280883, legs: 280886, feet: 280889 }) },
  { name: 'PvP set', targets: 1, seeds: [39], bases: ['plain'], setup: pvpGear },
  { name: 'PvP set, no Bane talent', targets: 1, seeds: [40], bases: ['plain'], setup: pvpGear, talents: { bane: 0 } },
  // Sim v268: the world buff (off by default) - 15% cast speed as a factor of its own, also your demon's casts and swings
  // (with a Troll's Berserking on top), +300 health, 10 MP5.
  { name: 'world buff (15% speed)', targets: 1, seeds: [36], bases: ['plain', 'p1'],
    setup: cfg => { const c = cfg.consumables || (cfg.consumables = {}); c.worldBuff = Object.assign({}, c.worldBuff || WL.CONSUMABLES.worldBuff, { on: true }); } },
  // Sim v302: your haste speeds up your demon - the Imp's cast by all of it, a swing not by the Spellstone's 2%. The one build with
  // an Imp has no haste of its own, so without these scenes no fight has a Firebolt with haste.
  { name: 'haste and Major Spellstone, your demon', targets: 1, seeds: [64], needPet: true, bases: ['plain', 'p1'], setup: hasted },
  { name: 'haste and Major Spellstone, an Imp', targets: 1, seeds: [65], onlyPet: 'imp', setup: hasted },
];
const ctx = { moving: false, petDistance: 0 };
let fights = 0, failures = 0;
// The hint (combat.simWould) against the engine: before each cast of the fights on one target it is asked what it would do. They
// may differ now and then; more than one in 2,000 casts means a rule of the list, or of what a DoT is still worth near the end, was
// not carried over (sim v295: Bane of Agony's ramp; nothing else here sees that). Not counted: a DoT with exactly 1.5 s left, the
// edge of "cast it again now", where the last digit of the clock decides (ties, listed on their own).
const HINT_MAX = 1 / 2000, hint = { casts: 0, off: {}, offs: 0, ties: 0 };
function onEdge(combat) { const dots = combat.state.targets[1].dots; return Object.keys(dots).some(k => Math.abs(dots[k].expires - combat.state.t - 1.5) < 1e-6); }

function withFiller(build, filler) {
  if (!filler) return build;
  const copy = JSON.parse(JSON.stringify(build));
  copy.rotation[copy.rotation.length - 1] = filler;       // the last action of every ready build is its filler
  return copy;
}

function withRanks(build, ranks) {
  if (!ranks) return build;
  const copy = JSON.parse(JSON.stringify(build));
  copy.ranks = ranks;
  return copy;
}

// Sim v248: talents, priority lines and params a scene adds.
function withTalents(build, scene) {
  if (!scene.talents && !scene.add && !scene.params && !scene.drop) return build;
  const copy = JSON.parse(JSON.stringify(build));
  Object.assign(copy.talents, scene.talents || {});
  if (scene.drop) copy.rotation = copy.rotation.filter(a => scene.drop.indexOf(a) < 0);
  if (scene.add) {
    if (scene.addFront) copy.rotation = scene.add.concat(copy.rotation);
    else copy.rotation.splice(copy.rotation.length - 1, 0, ...scene.add);
  }
  if (scene.params) copy.params = Object.assign({}, copy.params || {}, scene.params);
  return copy;
}

function withPet(build, pet) {
  if (!pet) return build;
  const copy = JSON.parse(JSON.stringify(build));
  copy.pet = pet;
  return copy;
}

// Three starting points: the engine's plain defaults, and the sim page's defaults (Pre-BiS gear per build, ideal Phase 1
// buffs and consumables: the potion, the rune, the Weakness Analyzer and Revelation, which the game uses by itself).
// A third: the sim's Max Pre-BiS gear (gearMode 'maxBis', sim 2026-11-24), with Zarla's Snack Pouch (a summoned whelp's
// five hits) on every build and Eye of the Beast (+ spell hit while up) on Incinerate Pandemic.
// A fourth (sim v252): Phase 1 BiS (gearMode 'p1Bis', the sim page's and the game's default since then): Prism of Duality's
// proc on four builds, Demonheart Raiment, Revelation and Book of the Dead on Shadow Demo. 'page' stays Realistic Pre-BiS.
const BASES = [{ name: 'plain', make: () => JSON.parse(JSON.stringify(WL.DEFAULT_CONFIG)) },
               { name: 'page', make: () => { const c = WL.pageDefaultConfig(); c.gearMode = 'preBis'; return c; } },
               { name: 'max', make: () => { const c = WL.pageDefaultConfig(); c.gearMode = 'maxBis'; return c; } },
               { name: 'p1', make: () => { const c = WL.pageDefaultConfig(); c.gearMode = 'p1Bis'; return c; } }];
const only = process.argv[2];
if (only && !BASES.some(b => b.name === only)) { console.log('FAIL: no base called ' + only); process.exit(1); }
for (const base of BASES) {
  if (only && base.name !== only) continue;
for (const scene of SCENES) {
  if (scene.bases && scene.bases.indexOf(base.name) < 0) continue;
  for (const ready of WL.BUILDS) {
    if ((scene.pet || scene.needPet) && !ready.pet) continue;   // a demon swap: only builds that keep a demon
    if (scene.onlyPet && ready.pet !== scene.onlyPet) continue;
    const build = withTalents(withRanks(withPet(withFiller(ready, scene.filler), scene.pet), scene.ranks), scene);
    for (const raceKey of WL.RACE_KEYS) {
      for (const seed of scene.seeds) {
        const cfg = base.make();
        cfg.fight.targets = scene.targets;
        cfg.fight.multiDot = scene.targets > 1;
        Object.assign(cfg.fight, scene.fight || {});
        (scene.buffs || []).forEach(k => { cfg.buffs[k].on = true; });
        Object.assign(cfg.gear, scene.gear || {});
        Object.assign(cfg.combat, scene.combat || {});
        if (scene.setup) scene.setup(cfg);
        if (scene.revelation) {                            // own gear: a staff with Revelation (8217), no Pre-BiS list
          cfg.gearMode = null;
          cfg.gearBuilder = { on: true, slots: scene.revelation === true ? { mainHand: { id: 13937 } } : JSON.parse(JSON.stringify(scene.revelation)), enchants: { mainHand: { id: 8217 } }, manual: {} };
        }
        // The game's timed fight (precast scenes) expects its own end; the check's clock reads fight.duration (180 s), as the
        // engine does (sim v234: a cooldown that would lose by waiting for Doom).
        if (scene.precast) { cfg.fight.precast = scene.precast; cfg.fight.duration = DURATION; }
        const sim = WL.simulateOnce(build, raceKey, cfg, { seed: seed, duration: DURATION, log: true });
        // The spell this build really precasts (null: it cannot, and the engine starts as usual).
        const pre = scene.precast ? WL.precastOf(build, cfg, WL.buildSpellTable(build, WL.computeStats(build, raceKey, cfg), cfg)) : null;

        // Sim v248: the curses on target 1 as they are put on and taken off (for their uptime; the game keeps no record in a check).
        const curses = [];
        const onEvent = e => { if ((e.type === 'apply' || e.type === 'remove') && e.target === 1 && (e.key === 'curseOfExhaustion' || e.key === 'curseOfElements')) curses.push({ t: combat.state.t, type: e.type, key: e.key }); };
        const combat = createCombat(Object.assign({ WL: WL, build: build, raceKey: raceKey, config: cfg, seed: seed, targets: scene.targets, onEvent: onEvent },
                                                  pre ? { timedDuration: DURATION, engineEnd: true } : { linearDuration: DURATION }));
        const problems = [];
        let manaOff = 0;
        let shift = 0;                     // a precast: the fight begins when it lands, that much after the clock here started
        if (pre) {
          combat.update(0, ctx);
          const started = combat.press(pre, ctx);
          if (!started.ok || !combat.state.cast) problems.push('precast ' + pre + ' refused (' + started.reason + ')');
          else shift = combat.state.cast.end;
        } else {
          combat.petCommand('attack', 1);
          combat.update(0, ctx);
        }
        // Moments the engine cut a channel at its tick for the next cast (it decides inside the tick; see heldX in combat.js).
        const cuts = new Set(sim.log.filter(l => l.type === 'clip' || l.type === 'recast').map(l => l.t));
        // Sim v248: Fel Domination goes with the summon here (no press of its own); 'summon:imp' etc. is the Summon key.
        const presses = sim.log.filter(l => (l.type === 'cast' || l.type === 'racial') && l.precast == null && l.spell !== 'felDomination');
        // Sim v289: the engine can stop a channel and then cast nothing for a while (Hellfire, and no health for the Life Tap it
        // needs next). No press comes at that moment, so the channel is stopped here as you would, with Escape.
        const stops = sim.log.filter(l => l.type === 'clip' && l.for !== 'health' && !presses.some(p => Math.abs(p.t - l.t) < 0.0015));
        let racialOff = 0, itemsT = null, itemsNow = 0, stoppedAt = -Infinity;
        for (let n = 0; n < presses.length; n++) {
          const entry = presses[n];
          // The engine's log rounds times to a millisecond. The exact moment is when the caster became free, or (when
          // a channel was cut short for this cast) the channel tick it was cut at, or the end of a movement phase, or
          // a tenth of a second later each time the engine found nothing to cast - whichever lies at the logged time.
          const logged = entry.t + shift;
          while (stops.length && stops[0].t < entry.t) {
            const when = stops.shift().t + shift;
            combat.update(when - 0.001, ctx);
            const running = combat.state.channel, exact = running && running.tickAt != null ? running.tickAt + combat.channelEndDelay : when;
            if (!running) continue;
            stoppedAt = Math.abs(exact - when) < 0.00051 ? exact : when;
            combat.update(stoppedAt, ctx);
            combat.cancel();
          }
          combat.update(logged - 0.001, ctx);
          let at = logged, off = 0.00051;
          // Firm moments first: when you became free, a queued event, the edges of a movement phase. The 0.1 s idle steps
          // only when none of those fits (an idle step can lie a hair closer to the rounded time than the real moment).
          const firm = [combat.readyAt(), combat.freeAt()].concat(combat.eventTimes());
          // Sim v233: a channel cut for a higher spell is cut the reaction time after the tick that found it.
          const ch = combat.state.channel;
          if (ch && ch.tickAt != null) firm.push(ch.tickAt + combat.channelEndDelay);
          const freeSince = Math.max(combat.freeAt(), stoppedAt);   // when the caster became free (the engine waits from there; after a channel's own end its reaction time later)
          if (cfg.fight.moveEvery) {
            const k = Math.floor(entry.t / cfg.fight.moveEvery);
            firm.push(shift + k * cfg.fight.moveEvery, shift + k * cfg.fight.moveEvery + cfg.fight.moveDuration);
          }
          const idle = [];
          for (let j = 0; j <= 400; j++) idle.push(freeSince + j * 0.1);
          // Never a moment before you are free: a heal landing at exactly 80 s must not beat a cast bar that ends at
          // 80.0002 s (both log as 80; sim v208, Shadow Demo, 2 targets Hellfire, troll).
          const free = combat.readyAt() - 1e-9;
          for (const list of [firm, idle]) {
            for (const candidate of list) {
              if (candidate < free) continue;
              if (Math.abs(candidate - logged) < off) { at = candidate; off = Math.abs(candidate - logged); }
            }
            if (at !== logged) break;
          }
          // No candidate fitted and the logged time lies just before you are free (the replay drifted a fraction of a
          // millisecond, sim v213, Shadow Demo, 2 targets Hellfire, gnome): the press is at the moment you are free.
          if (at < combat.readyAt() && combat.readyAt() - at < 0.002) at = combat.readyAt();
          // A mana item the game took at the engine's decide at this very moment (an idle step right when you became free,
          // maybe while moving the clock for a race cooldown logged at the same time) is already in its mana; the engine
          // logs it at the cast's time (see below).
          const itemsBefore = combat.result.track.consumableMana || 0;
          combat.update(at, ctx);
          if (entry.t !== itemsT) { itemsT = entry.t; itemsNow = 0; }
          itemsNow += (combat.result.track.consumableMana || 0) - itemsBefore;
          // "x2:corruption" = Corruption on the second target; Bane of Havoc always goes on the second target.
          const extra = /^x(\d):(.+)$/.exec(entry.spell || '');
          const key = entry.type === 'racial' ? 'racial' : /^summon:/.test(entry.spell || '') ? 'summon' : extra ? extra[2] : entry.spell;
          combat.setTarget(key === 'baneOfHavoc' ? 2 : extra ? Number(extra[1]) : 1);
          // Mana at the moment of this cast. The engine logs it (in whole numbers) right after taking the spell's price
          // and before the spell lands, so what it had before is that plus the price. This is what proves that mana
          // regeneration (MP5 and the 5-second rule) is the same here. Life Tap and the race's cooldown are left out
          // (they are logged after what they give).
          if (entry.type === 'cast' && key !== 'lifeTap' && combat.table[key] && entry.mana != null && manaOff < 3) {
            // A mana potion or rune the engine took in the same decision is in its logged mana; here the press takes it.
            const items = sim.log.filter(l => l.type === 'consumable' && l.gain && Math.abs(l.t - entry.t) < 1e-9).reduce((n, l) => n + l.gain, 0);
            const before = combat.state.mana + items - itemsNow, engine = entry.mana + combat.cost(key);
            if (Math.abs(before - engine) > 1) { manaOff++; problems.push('mana before ' + entry.spell + ' at ' + entry.t + ' s: engine ' + engine.toFixed(1) + ', here ' + before.toFixed(1)); }
          }
          // The race's cooldown: the engine uses it right before a damaging cast by its rule (activesPolicy; sim v212: after
          // the opener without Bane of Doom, Blood Fury after an Amplify Curse Bane's strongest ticks begin). Here it is a
          // button the check presses where the engine did, so combat.racialDue (the hint's rule) must say the same.
          const prev = presses[n - 1], after = presses[n + 1];
          if (entry.type === 'racial' ? after && after.type === 'cast' && after.t === entry.t : !(prev && prev.type === 'racial' && prev.t === entry.t)) {
            const castKey = entry.type === 'racial' ? (/^x\d:(.+)$/.exec(after.spell) || [0, after.spell])[1] : key;
            if (combat.racialDue(castKey) !== (entry.type === 'racial') && racialOff < 3) { racialOff++; problems.push('race cooldown before ' + castKey + ' at ' + entry.t + ' s: engine ' + (entry.type === 'racial' ? 'used' : 'did not use') + ' it, here ' + (entry.type === 'racial' ? 'not' : 'used')); }
          }
          if (entry.type === 'cast' && scene.targets === 1 && !pre) {
            const w = combat.simWould(DURATION - combat.state.t);
            hint.casts++;
            if ((!w || w.key !== key) && onEdge(combat)) hint.ties++;
            else if (!w || w.key !== key) { const what = (w ? w.key : 'nothing') + ', engine ' + key + (DURATION - combat.state.t < 30 ? ' (last 30 s)' : ''); hint.offs++; hint.off[what] = (hint.off[what] || 0) + 1; }
          }
          const result = combat.press(key, cuts.has(entry.t) ? Object.assign({}, ctx, { cutAtTick: true }) : ctx);
          if (!result.ok) problems.push('refused ' + entry.spell + ' at ' + entry.t + ' s (' + result.reason + ')');
        }
        combat.update(DURATION + shift, ctx);
        if (pre && Math.abs((combat.state.fightStart === null ? -1 : combat.state.fightStart) - shift) > 1e-9) problems.push('the fight did not begin when the precast landed');

        const mine = combat.result;
        const keys = new Set(Object.keys(sim.bySpell).concat(Object.keys(mine.bySpell)));
        for (const key of keys) {
          const a = sim.bySpell[key] ? sim.bySpell[key].dmg : 0, b = mine.bySpell[key] ? mine.bySpell[key].dmg : 0;
          if (!(Math.abs(a - b) <= 1e-6 * Math.max(1, a))) problems.push(key + ': engine ' + a.toFixed(1) + ', here ' + b.toFixed(1));
        }
        if (sim.threat != null && !(Math.abs(sim.threat - mine.threat) <= 1e-6 * Math.max(1, sim.threat))) problems.push('threat: engine ' + sim.threat.toFixed(1) + ', here ' + mine.threat.toFixed(1));
        // Your health: where it ended and how low it went (Life Tap, Hellfire, heals, leech).
        if (sim.health) {
          const S = combat.state;
          if (Math.abs(S.health - sim.health.end) > 1e-6 * Math.max(1, sim.health.end)) problems.push('health at the end: engine ' + sim.health.end.toFixed(1) + ', here ' + S.health.toFixed(1));
          if (Math.abs(S.minHealth - sim.health.min) > 1e-6 * Math.max(1, Math.abs(sim.health.min))) problems.push('lowest health: engine ' + sim.health.min.toFixed(1) + ', here ' + S.minHealth.toFixed(1));
        }
        if (!(Math.abs(sim.total - mine.total) <= 1e-6 * Math.max(1, sim.total))) problems.push('total: engine ' + sim.total.toFixed(1) + ', here ' + mine.total.toFixed(1));
        // Sim v248: your demon's health - deaths, summons, and its health at the end.
        const ph = sim.petHealth;
        if (ph && ph.max > 0) {
          const S = combat.state, hp = combat.petHealth();
          if (ph.deaths !== S.petDeaths) problems.push('demon deaths: engine ' + ph.deaths + ', here ' + S.petDeaths);
          if ((ph.resummons || 0) !== S.summons) problems.push('summons: engine ' + (ph.resummons || 0) + ', here ' + S.summons);
          const end = hp ? hp.hp : 0;
          if (Math.abs(end - ph.end) > 1e-6 * Math.max(1, ph.end)) problems.push('demon health at the end: engine ' + ph.end.toFixed(1) + ', here ' + end.toFixed(1));
        }
        // Sim v248: Curse of Exhaustion and Curse of the Elements take each other's place (no damage of its own: their uptime shows it).
        function uptimeOf(key) {
          const lasts = WL.SPELLS[key].duration, from = shift, to = shift + DURATION;
          let sum = 0, start = null, end = null;
          const close = () => { if (start !== null) sum += Math.max(0, Math.min(end, to) - Math.max(start, from)); start = null; };
          curses.filter(x => x.key === key).forEach(x => {
            if (x.type === 'remove') { if (start !== null && end > x.t) end = x.t; return; }
            if (start !== null && end > x.t) end = x.t + lasts; else { close(); start = x.t; end = x.t + lasts; }
          });
          close();
          return sum;
        }
        if ((sim.uptime && sim.uptime.coex) || curses.some(x => x.key === 'curseOfExhaustion')) {
          [['coex', 'curseOfExhaustion'], ['coe', 'curseOfElements']].forEach(([a, b]) => {
            const x = (sim.uptime && sim.uptime[a]) || 0, y = uptimeOf(b);
            if (Math.abs(x - y) > 0.01) problems.push(a + ' uptime: engine ' + x.toFixed(2) + ' s, here ' + y.toFixed(2) + ' s');
          });
        }
        if (sim.harvestCasts != null && sim.harvestCasts !== (mine.bySpell.drainSoul ? mine.bySpell.drainSoul.casts : 0)) problems.push('Soul Harvesting adds: engine ' + sim.harvestCasts + ', here ' + (mine.bySpell.drainSoul ? mine.bySpell.drainSoul.casts : 0));

        fights++;
        if (problems.length) {
          failures++;
          console.log('FAIL ' + base.name + ' / ' + scene.name + ' / ' + build.key + ' / ' + raceKey + ' / seed ' + seed);
          problems.slice(0, 6).forEach(p => console.log('   ' + p));
        }
      }
    }
  }
}
}

const hintBad = hint.offs > hint.casts * HINT_MAX;
console.log((hintBad ? 'FAIL ' : '') + 'the hint and the engine: ' + hint.offs + ' of ' + hint.casts + ' casts differ (and ' + hint.ties + ' ties)' + (hintBad ? ' (more than ' + Math.floor(hint.casts * HINT_MAX) + ')' : ''));
if (hintBad) Object.keys(hint.off).sort((a, b) => hint.off[b] - hint.off[a]).slice(0, 6).forEach(k => console.log('   ' + hint.off[k] + ' x hint ' + k));
console.log(hintBad && !failures ? 'FAIL: the hint differs from the engine too often (' + fights + ' fights, their numbers are the same)' : failures ? 'FAIL: ' + failures + ' of ' + fights + ' fights differ' : 'OK: ' + fights + ' fights, same damage, mana, health and threat as the engine in every one');
process.exit(failures || hintBad ? 1 : 0);
