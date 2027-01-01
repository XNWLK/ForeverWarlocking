// Plays the game without a page: what check-combat.mjs does not cover, because there every press comes from the engine's log.
//
//   node tools/check-play.mjs            this project
//   node tools/check-play.mjs <folder>   another copy of it (an older version, say)
//
// 1. The same fight twice on one combat object, with reset(seed) in between (as the Reset button does): every cast, hit and
//    proc has to be the same. Something reset() forgets (a proc's cooldown, a buff) shows here.
// 2. A bot that follows the hint (combat.simWould) plays every build in every kind of fight: timed, on health, endless, in
//    execute range, moving, hit, a demon that dies, Fire Shield, Soul Harvesting, the scripted encounters with adds, and
//    the boss fights with their own scripts. Nothing may throw or become NaN, the damage rows add up to the total, and the
//    fight ends when it should.
// 3. Rules a player runs into: moving, the queue window, the race's cooldown, no mana, out of range, the Summon key.
// 4. Settings codes, build codes and share links come back as they went in; every build has its lessons.
//
// 5. The sim average (js/sim-worker.js): steady when a dummy has a little more health, its lines end where they should.
//
// The 3D library is replaced by a stand-in that accepts everything and draws nothing, so what a fight looks like, the page
// around it (js/main.js, js/hud.js, js/panels.js) and the controls are not checked here.
// It runs at the lowest priority, so it can run next to a game. Exit code 1 on a problem.
import { createRequire, registerHooks } from 'node:module';
import { pathToFileURL } from 'node:url';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';

try { os.setPriority(os.constants.priority.PRIORITY_LOW); } catch (e) { /* then at the usual one */ }
const root = process.argv[2] ? path.resolve(process.argv[2]) : path.join(import.meta.dirname, '..');
const js = name => import(pathToFileURL(path.join(root, 'js', name)).href);
const WL = createRequire(import.meta.url)(path.join(root, 'tools', 'load-sim.js')).load();
const began = Date.now();

// ---------- a stand-in for three.js and the page ----------
// Anything you ask of it is another stand-in, as a number it is 0, and what you set stays set.
function anything(own) {
  const has = Object.assign(Object.create(null), own);
  return new Proxy(function () {}, {
    get: (t, k) => k === Symbol.toPrimitive ? () => 0 : typeof k === 'symbol' ? undefined : k in has ? has[k] : k === 'length' ? 0 : (has[k] = anything()),
    set: (t, k, v) => { has[k] = v; return true; },
    apply: () => anything(), construct: () => anything()
  });
}
globalThis.document = anything();
globalThis.THREE_STAND_IN = anything();
const names = new Set();
fs.readdirSync(path.join(root, 'js')).forEach(f => { for (const m of fs.readFileSync(path.join(root, 'js', f), 'utf8').matchAll(/\bTHREE\.(\w+)/g)) names.add(m[1]); });
registerHooks({
  resolve: (what, context, next) => what === 'three' ? { url: 'stand-in:three', format: 'module', shortCircuit: true } : next(what, context),
  load: (url, context, next) => url === 'stand-in:three'
    ? { format: 'module', shortCircuit: true, source: [...names].map(n => 'export const ' + n + ' = globalThis.THREE_STAND_IN.' + n + ';').join('\n') } : next(url, context)
});

const { createCombat, QUEUE_WINDOW, actionBarFor, bookSpells, rankText } = await js('combat.js');
const { ENCOUNTERS, createEncounter } = await js('encounter.js');
const { whyOld, oldText } = await js('bests.js');
const { bossChallenge, makeBossFight } = await js('bosses.js');
const { lessonsFor, judgeLesson } = await js('lessons.js');
const { makeLink, readLink } = await js('share.js');
const { walkBonus } = await js('controls.js');

// ---------- keeping score ----------
const problems = [];
let checks = 0, section = '', sectionAt = Date.now(), sectionChecks = 0;
function check(ok, what) { checks++; if (!ok) problems.push(section + ': ' + what); return !!ok; }
function part(name) {
  if (section) console.log(section.padEnd(34) + String(checks - sectionChecks).padStart(5) + ' checks  ' + ((Date.now() - sectionAt) / 1000).toFixed(1) + ' s');
  section = name; sectionAt = Date.now(); sectionChecks = checks;
}
// Runs one test; an exception is a problem of that test, not the end of the script.
function attempt(name, fn) {
  try { return fn(); } catch (e) { check(false, name + ': ' + String(e.stack).split('\n').slice(0, 3).join(' | ')); return null; }
}
function nanIn(o, where) {                                 // the first NaN anywhere in a plain object, as its path
  if (typeof o === 'number') return Number.isNaN(o) ? where : null;
  if (!o || typeof o !== 'object') return null;
  for (const k of Object.keys(o)) { const bad = nanIn(o[k], where + '.' + k); if (bad) return bad; }
  return null;
}

// ---------- a fight as the page sets it up ----------
const copy = o => JSON.parse(JSON.stringify(o));
const DUMMIES = [[0, 0, 0, 0], [0, 0, 6, 6], [0, 6, 0, 12], [0, 6, 12, 0]];
function settings(fight, gear) {
  const cfg = WL.pageDefaultConfig();                      // the page's defaults: Phase 1 BiS, raid buffs, consumables
  if (gear) cfg.gearMode = gear;
  Object.keys(cfg.consumables).forEach(k => { const c = cfg.consumables[k]; if (c.explosive || c.guardian) c.on = false; });   // not played here (main.js)
  Object.assign(cfg.fight, fight);
  return cfg;
}
function plain(fight) { const cfg = copy(WL.DEFAULT_CONFIG); Object.assign(cfg.fight, fight); return cfg; }   // no consumables: nothing gives mana by itself
function setUp(build, race, cfg, opts) {
  const o = Object.assign({ WL, build, raceKey: race, config: cfg, seed: 7, targets: 1, dummyHealth: 60000 }, opts);
  const c = createCombat(Object.assign(o, { onEvent: e => { if (o.log) o.log.push(Object.assign({ at: c ? c.state.t : 0 }, e)); } }));
  c.setRemaining(() => remaining(c));
  return c;
}
function remaining(c) {                                    // the page's guess in a fight on health (it uses the sim's DPS)
  if (c.timed) return c.timeLeft();
  if (c.endless) return Infinity;
  let left = 0;
  for (let i = 1; i <= c.targetCount; i++) if (c.alive(i)) left += c.state.targets[i].health;
  return left / 1000;
}

// The bot: whenever you are free it presses what the hint says; at a channel's tick it cuts the channel when the hint says so.
// o: from (the clock it starts at), until (stop looking then), frame(dt, now) (the world around the fight; sets o.ctx)
function play(c, o) {
  const S = () => c.state, ctx = o.ctx || { moving: false, petDistance: 0, gaps: DUMMIES };
  let now = o.from || 0, refused = null, bad = null, idle = 0;
  c.update(now, ctx);
  while (!S().over && now < o.until) {
    for (let k = 0; k < 4 && !S().over && !S().cast && c.readyAt() <= now + 1e-9 && !(o.blocked && o.blocked()); k++) {
      const ch = S().channel;
      if (ch && !(ch.tickAt != null && Math.abs(ch.tickAt - now) < 1e-9)) break;
      const w = c.simWould(remaining(c));
      if (!w || (ch && w.key === ch.key)) break;
      if (c.alive(w.target)) c.setTarget(w.target);
      const why = c.blocked(w.key, ctx);
      if (why) { if (why !== 'moving' && !refused) refused = w.key + ' (' + why + ') at ' + now.toFixed(2) + ' s'; break; }
      if (w.racial) c.press('racial', ctx);
      const said = c.press(w.key, Object.assign({ cutAtTick: !!ch }, ctx));
      if (!said.ok && !refused) refused = w.key + ' (' + said.reason + ') at ' + now.toFixed(2) + ' s';
    }
    // On to the next moment something can happen, a tenth of a second at most (a third while a bar runs and nothing else moves).
    let next = now + (o.frame ? 0.05 : S().cast ? 0.33 : 0.1);
    if (!o.frame) c.eventTimes().concat([c.readyAt()]).forEach(t => { if (t > now + 1e-9 && t < next) next = t; });
    if (o.frame) o.frame(next - now, next);
    if (S().over) break;
    now = next;
    c.update(now, ctx);
    const s = S();
    if (!bad && !(s.mana >= -1e-6 && s.health > -1e-6 || s.over)) bad = 'mana ' + s.mana + ', health ' + s.health + ' at ' + now.toFixed(2) + ' s';
    if (!bad && !(Math.abs(s.t - now) < 1e-6 || s.over)) bad = 'the clock is at ' + s.t + ' instead of ' + now;
  }
  return { now, refused, bad };
}
// What has to hold after any fight.
function sound(c, name, out, log) {
  const r = c.result, rows = Object.values(r.bySpell), sum = f => rows.reduce((n, x) => n + f(x), 0), close = (a, b) => Math.abs(a - b) <= 1e-6 * Math.max(1, Math.abs(b));
  check(r.total > 0, name + ': no damage at all');
  check(close(sum(x => x.dmg), r.total), name + ': the rows add up to ' + sum(x => x.dmg) + ', the total is ' + r.total);
  check(close(r.byTarget.reduce((a, b) => a + b, 0), r.total), name + ': the targets add up to ' + r.byTarget.reduce((a, b) => a + b, 0) + ', the total is ' + r.total);
  check(close(sum(x => x.threat), r.threat), name + ': the rows\' threat is ' + sum(x => x.threat) + ', the total is ' + r.threat);
  const nan = nanIn(r, 'result') || nanIn({ mana: c.state.mana, health: c.state.health, cds: c.state.cds, buffs: c.state.buffs, targets: c.state.targets }, 'state') || nanIn(log || [], 'event');
  check(!nan, name + ': NaN in ' + nan);
  check(!out.bad, name + ': ' + out.bad);
  check(!out.refused, name + ': the hint named a spell that is refused: ' + out.refused);
  if (log && c.state.over) check(log.filter(e => e.type === 'death' && e.last).length === 1, name + ': the end of the fight was told ' + log.filter(e => e.type === 'death' && e.last).length + ' times');
}
// Once it is over nothing counts any more.
function finished(c, name, now) {
  const total = c.result.total;
  check(!c.press('lifeTap', {}).ok, name + ': a press counts after the end');
  c.update(now + 30, {});
  check(c.result.total === total, name + ': damage after the end');
}

// ---------- 1. the same fight twice ----------
part('the same fight after a reset');
const RACES = WL.RACE_KEYS;
const AGAIN = [
  { name: 'timed', fight: {}, opts: { timedDuration: 90 } },
  { name: 'Max Pre-BiS, on health', gear: 'maxBis', fight: { hitEvery: 3 }, opts: { targets: 2, dummyHealth: 45000 } },
  { name: 'the demon dies', fight: { petDmgTaken: 300, soulHarvestEvery: 20 }, opts: { timedDuration: 60 } }
];
const procs = new Set();
WL.BUILDS.forEach(build => RACES.forEach(race => AGAIN.forEach(kind => {
  const name = build.short + ', ' + race + ', ' + kind.name;
  attempt(name, () => {
    const log = [], c = setUp(build, race, settings(kind.fight, kind.gear), Object.assign({ log }, kind.opts));
    const fight = () => { log.length = 0; const out = play(c, { until: 400 }); return { out, events: JSON.stringify(log), result: JSON.stringify(c.result), log: log.slice() }; };
    const first = fight();
    sound(c, name, first.out, first.log);
    Object.keys(c.result.bySpell).forEach(k => { if (/^trinket:/.test(k)) procs.add(k); });
    // A fight with other dice, left in the middle of something, must leave nothing behind either.
    c.reset(99); play(c, { until: 31.7 });
    c.reset(7);
    const second = fight();
    let where = '';
    if (first.events !== second.events) {
      const n = first.log.findIndex((e, i) => JSON.stringify(e) !== JSON.stringify(second.log[i])), show = e => e ? e.at.toFixed(2) + ' s ' + e.type + ' ' + (e.name || e.key || '') : 'nothing';
      where = ' (first difference: ' + show(first.log[n]) + ', the second time ' + show(second.log[n]) + ')';
    }
    check(first.events === second.events && first.result === second.result, name + ': not the same the second time' + where);
  });
})));
check(procs.size >= 2, 'only ' + procs.size + ' items did damage of their own: the test says little about their cooldowns');

// ---------- 2. the hint bot ----------
part('the hint bot, every kind of fight');
const seen = {};                                           // what happened at least once in all the fights, by event type or row
const KINDS = [
  { name: 'timed, 3 dummies', opts: { timedDuration: 75, targets: 3 }, ends: 'time' },
  { name: 'timed, moving and hit', fight: { moveEvery: 20, moveDuration: 4, hitEvery: 2 }, opts: { timedDuration: 75 }, ends: 'time' },
  { name: 'on health, 2 dummies', opts: { targets: 2, dummyHealth: 30000 }, ends: 'dead' },
  { name: 'endless', opts: { endless: true, endlessPct: 100 }, ends: 'never' },
  { name: 'endless, execute range', opts: { endless: true, endlessPct: 20 }, ends: 'never' },
  { name: 'demon hurt, Fire Shield, adds to harvest', fight: { petDmgTaken: 250, fireShield: true, tankHitEvery: 2, soulHarvestEvery: 12 }, talents: { soulHarvesting: 2 }, opts: { timedDuration: 75 }, ends: 'time' }
];
WL.BUILDS.forEach((ready, b) => RACES.forEach((race, n) => KINDS.forEach((kind, k) => {
  const name = ready.short + ', ' + race + ', ' + kind.name;
  attempt(name, () => {
    const build = kind.talents ? copy(ready) : ready, log = [];
    Object.assign(build.talents, kind.talents || {});
    const c = setUp(build, race, settings(kind.fight || {}, ['p1Bis', 'preBis', 'maxBis'][(b + n + k) % 3]), Object.assign({ log, seed: 100 + 25 * b + 5 * n + k }, kind.opts));
    const out = play(c, { until: kind.ends === 'never' ? 45 : 300 }), S = c.state;
    if (kind.ends === 'never') {
      check(!S.over, name + ': an endless fight ended by itself');
      check(S.targets.slice(1).every(t => t.hpPct === kind.opts.endlessPct), name + ': the dummy lost health');
      check(c.executePhase(1) === (kind.opts.endlessPct < 35), name + ': execute range is ' + c.executePhase(1));
      check(c.stop() === true && c.state.over && c.stop() === false, name + ': stop() did not end it once');
    } else check(S.over, name + ': still going after 300 s');
    if (kind.ends === 'time') check(Math.abs(c.fightSeconds() - kind.opts.timedDuration) < 1e-6, name + ': lasted ' + c.fightSeconds() + ' s');
    if (kind.ends === 'dead') check(S.targets.slice(1).every((t, i) => t.dead && c.result.byTarget[i + 1] >= t.maxHealth - 1e-6), name + ': over with a dummy standing or its health not dealt');
    sound(c, name, out, log);
    finished(c, name, out.now);
    log.forEach(e => { seen[e.type] = true; });
    Object.keys(c.result.bySpell).forEach(r => { seen[r] = true; });
  });
})));
['petDeath', 'pushback', 'interrupt', 'havoc', 'harvest', 'apply', 'mana', 'pet:fireShield'].forEach(k => check(seen[k], 'no fight had "' + k + '": the test does not cover it any more'));

// ---------- 2b. scripted encounters and bosses ----------
const scene = anything(), quiet = { burn() {} };
// Math.random with a seed: the scripts roll their own dice.
function dice(seed) { let a = seed >>> 0; Math.random = () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
part('scripted encounters');
// A script with adds is played by every build, six times each: a lucky fight must not be over before the last add joins. And once
// each against half the health: somebody twice as strong.
ENCOUNTERS.forEach((e, i) => (e.script.some(x => x.add) ? WL.BUILDS.flatMap((b, k) => [0, 1, 2, 3, 4, 5, 6].map(n => [b, RACES[(k + n) % 5], 7 + n, n === 6 ? 0.5 : 1])) : [[WL.BUILDS[i % 5], RACES[(i + 1) % 5], 7, 1]]).forEach(([build, race, seed, share]) => {
  const name = e.name + ', ' + build.short + ', ' + race + (seed === 7 ? '' : ', seed ' + seed) + (share < 1 ? ', half the health' : '');
  attempt(name, () => {
    dice(20 + i);
    const log = [], player = { x: 0, z: 9 }, ctx = { moving: false, petDistance: 0, gaps: DUMMIES };
    const c = setUp(build, race, settings(e.simFight || {}), { log, seed, targets: e.targets, timedDuration: e.fight.timed ? e.fight.seconds : 0, healths: e.healths && e.healths.map(h => h * share), absent: e.absent });
    const enc = createEncounter(scene, quiet);
    enc.start(e);
    const out = play(c, { until: 500, ctx, frame: (dt, now) => { ctx.moving = enc.update(dt, now, player, c).forced; } });
    check(c.state.over, name + ': still going after 500 s');
    if (e.fight.timed) check(Math.abs(c.fightSeconds() - e.fight.seconds) < 1e-6, name + ': lasted ' + c.fightSeconds() + ' s');
    else check(c.state.targets.slice(1).every(t => t.dead), name + ': over with something standing');
    const came = log.filter(x => x.type === 'spawn').length, due = e.script.filter(x => x.add).length;
    check(came === due, name + ': ' + came + ' of ' + due + ' adds joined, over after ' + c.fightSeconds().toFixed(1) + ' s');
    if (e.script.some(x => x.call)) check(/^Target calls: \d+/.test(enc.notes() || ''), name + ': no line about the calls');
    sound(c, name, out, log);
  });
}));

// The boss script runs as main.js runs it: the boss first, then the casting rules, 20 pictures a second. You stand where the
// fight puts you (fear and knockbacks move you); once so that you cannot die, so every phase comes, once as you are.
part('boss fights');
function bossFight(id, build, race, seed, immortal) {
  dice(seed);
  const b = bossChallenge(id), name = b.name + ', ' + build.short + ', ' + race + (immortal ? ', cannot die' : '');
  return attempt(name, () => {
    const log = [], phases = [];
    let steer = null, push = null;
    const controls = { steer: (x, z) => { steer = x == null ? null : { x, z }; }, shove: (x, z, hop, fade) => { push = { x, z, fade: fade || 5 }; } };
    const fight = makeBossFight(id, scene, { effects: anything(), controls, sound: { play() {} }, log() {}, record() {} });
    fight.reset();
    const c = setUp(build, race, settings({}), { log, boss: true, targets: b.targets, timedDuration: b.fight.seconds, healthCurve: b.curve, immune: b.immune, healths: b.healths, absent: b.absent });
    const start = fight.room.start || { x: 0, z: 12, yaw: 0 }, player = { x: start.x, z: start.z, yaw: start.yaw || 0, height: 0, moving: false };
    const ctx = { moving: false, petDistance: 0, distances: new Array(41).fill(0), gaps: [] };
    const places = () => {
      for (let i = 1; i <= fight.count; i++) {
        ctx.distances[i] = Math.max(0, Math.hypot(player.x - fight.spots[i].x, player.z - fight.spots[i].z) - fight.bodies[i].radius);
        ctx.gaps[i] = fight.spots.map(s => s ? Math.hypot(s.x - fight.spots[i].x, s.z - fight.spots[i].z) : 0);
      }
    };
    places();
    const near = () => { ctx.distances[1] = Math.min(ctx.distances[1], 20); };   // the bot does not walk after the boss
    near();
    const frame = (dt, now) => {
      if (immortal && c.state.fightStart !== null) c.state.health = 1e7;
      fight.update(dt, now, player, c);
      const p = fight.phaseName();
      if (phases[phases.length - 1] !== p) phases.push(p);
      player.moving = !!steer || !!push;
      if (steer) { player.x += steer.x * dt; player.z += steer.z * dt; }
      if (push) { player.x += push.x * dt; player.z += push.z * dt; const f = Math.exp(-push.fade * dt); push.x *= f; push.z *= f; if (Math.hypot(push.x, push.z) < 0.5) push = null; }
      if (fight.room.keepInside) fight.room.keepInside(player);
      ctx.moving = player.moving;
      places(); near();
      fight.snapshot(); fight.zones(player); fight.doing(); fight.auras();
    };
    const out = play(c, { until: b.fight.seconds + 60, ctx, frame, blocked: () => fight.feared() });
    for (let i = 0; i < 40; i++) fight.update(0.05, out.now + i * 0.05, player, c);   // the page goes on after the end
    const died = log.some(e => e.type === 'death' && e.died);
    check(c.state.over, name + ': still going a minute after its end');
    if (!died) {
      check(Math.abs(c.fightSeconds() - b.fight.seconds) < 1e-6, name + ': lasted ' + c.fightSeconds() + ' s');
      check(fight.bodies[1].dead, name + ': time is up and the boss stands');
    } else check(!immortal && c.state.health === 0, name + ': you died with ' + c.state.health + ' health');
    check(!nanIn(fight.snapshot(), 'snapshot'), name + ': NaN in ' + nanIn(fight.snapshot(), 'snapshot'));
    check(!nanIn(player, 'player'), name + ': NaN in ' + nanIn(player, 'player'));
    if (immortal) c.state.minHealth = 0;
    sound(c, name, out, log);
    const stats = copy(fight.stats());
    // A new fight after it starts from the beginning.
    fight.reset(); c.reset(5);
    check(fight.phase() === 'asleep' && c.fightSeconds() === 0, name + ': not back at the start after a reset');
    return { phases, stats, adds: log.filter(e => e.type === 'spawn').length };
  });
}
const ony = bossFight('onyxia', WL.BUILDS[0], 'orc', 3, true);
if (ony) {
  check(ony.phases.join(', ') === 'phase 1, phase 2, landing, phase 3', 'Onyxia: her phases were ' + ony.phases.join(', '));
  check(ony.adds >= 21, 'Onyxia: only ' + ony.adds + ' adds came (20 whelps and the Warder at least)');
  check((ony.stats.counts['deep breath'] || 0) >= 2, 'Onyxia: ' + (ony.stats.counts['deep breath'] || 0) + ' Deep Breaths (at least two)');
  check((ony.stats.counts['bellowing roar'] || 0) >= 1, 'Onyxia: no Bellowing Roar');
}
bossFight('onyxia', WL.BUILDS[4], 'undead', 4, false);
bossFight('onyxia', WL.BUILDS[1], 'gnome', 6, true);
bossFight('testbed', WL.BUILDS[2], 'troll', 5, true);

// ---------- 3. rules a player runs into ----------
part('rules');
const STILL = { moving: false }, RUN = { moving: true };
const by = key => WL.BUILDS.filter(b => b.key === key)[0] || WL.BUILDS[0];
const demo = WL.BUILDS.filter(b => b.pet && WL.expandGroups(b).indexOf('shadowBolt') >= 0)[0], petless = WL.BUILDS.filter(b => !b.pet)[0], drain = WL.BUILDS.filter(b => b.rotation.indexOf('wrack') >= 0)[0];
function fresh(build, race, fight, opts) { const c = setUp(build, race, plain(fight), Object.assign({ endless: true }, opts)); c.update(0, STILL); return c; }
attempt('cast bar', () => {
  const c = fresh(demo, 'orc'), cost = c.cost('shadowBolt');
  check(c.press('shadowBolt', STILL).ok && c.state.cast, 'Shadow Bolt does not start');
  check(c.state.fightStart === null, 'a cast bar before the fight began it at once (it is a precast)');
  const end = c.state.cast.end;
  c.update(end - 1, STILL);
  check(c.press('racial', STILL).reason === 'casting', 'the race\'s cooldown went off during a cast bar');
  check(c.press('corruption', STILL).reason === 'busy', 'a press 1 s before you are free was taken');
  c.update(end - QUEUE_WINDOW - 0.01, STILL);
  check(c.press('corruption', STILL).reason === 'busy', 'a press just outside the queue window was taken');
  c.update(end - QUEUE_WINDOW + 0.01, STILL);
  check(c.press('corruption', STILL).queued && c.queuedKey === 'corruption', 'a press inside the queue window was not remembered');
  c.press('curseOfElements', STILL);
  check(c.queuedKey === 'curseOfElements', 'a later press does not take the place of the remembered one');
  c.update(end + 0.3, STILL);
  const casts = c.state.presses.map(p => p.k + ' ' + (p.t - end).toFixed(6)).slice(1).join(', ');
  check(casts === 'curseOfElements 0.000000', 'the remembered press should go off the moment you are free; it was: ' + casts);
  check(c.state.fightStart === end, 'the fight did not begin when the precast landed');
  check(Math.abs(c.result.track.spent - cost - c.cost('curseOfElements')) < 1e-6, 'the two casts cost ' + c.result.track.spent + ' mana');
  check(c.press('racial', STILL).ok && c.buff('bloodFury'), 'Blood Fury was refused with no cast bar (it is off the global cooldown)');
  check(c.press('racial', STILL).reason === 'cooldown', 'Blood Fury twice');
});
attempt('moving', () => {
  const c = fresh(demo, 'human'), mana = c.state.mana;
  check(c.press('shadowBolt', RUN).reason === 'moving', 'a cast bar started while moving');
  check(c.press('curseOfElements', RUN).ok, 'an instant was refused while moving');
  const d = fresh(demo, 'human');
  d.press('shadowBolt', STILL);
  d.update(1, RUN);
  check(!d.state.cast && d.state.mana === mana, 'moving did not stop the cast, or it cost mana');
  d.update(10, STILL);
  check(d.result.total === 0, 'a stopped cast did damage');
  const w = fresh(drain, 'orc');
  w.press('wrack', STILL);
  check(w.state.channel, 'Wrack does not start');
  w.update(w.readyAt() + 0.2, STILL);
  check(w.press('racial', STILL).ok && !w.state.channel, 'the race\'s cooldown must cut a channel and go off');
  check(w.press('wrack', RUN).reason === 'moving', 'a channel started while moving');
  w.press('wrack', STILL); w.update(w.state.t + 0.5, RUN);
  check(!w.state.channel, 'moving did not stop a channel');
});
attempt('refusals', () => {
  const c = fresh(demo, 'undead');
  check(c.press('racial', STILL).reason === 'noRacial', 'the Undead have no cooldown to press');
  check(c.press('noSuchSpell', STILL).reason === 'unknown', 'an unknown spell');
  check(c.press('shadowBolt', { moving: false, distances: [0, 99] }).reason === 'range', 'Shadow Bolt from 99 yards');
  c.state.mana = 10;
  check(c.press('shadowBolt', STILL).reason === 'mana' && !c.state.cast, 'Shadow Bolt with 10 mana');
  c.state.health = 100;
  check(c.press('lifeTap', STILL).reason === 'health', 'Life Tap with 100 health');
  check(c.press('summon', STILL).reason === 'petAlive', 'Summon with the demon out');
  check(fresh(petless, 'human').press('summon', STILL).reason === 'noPet', 'Summon in a build without a demon');
  const two = fresh(demo, 'human', {}, { endless: false, targets: 2, dummyHealth: 100, healths: [100, 1e6] });
  two.press('lifeTap', STILL); two.update(two.readyAt(), STILL);
  two.setTarget(1); two.press('shadowBolt', STILL); two.update(20, STILL);
  for (let i = 0; i < 5 && two.alive(1); i++) { two.press('shadowBolt', STILL); two.update(two.state.t + 5, STILL); }
  check(!two.alive(1) && two.state.target === 2 && !two.state.over, 'the next dummy is not your target after the first one died');
  two.setTarget(1);
  check(two.press('corruption', STILL).reason === 'dead', 'a spell at a dead dummy');
});
// Sim v307: the demon gets its share of the whole tap, also of what your full bar wastes (the sim never taps that early, so no fight of
// check-combat sees it), and picks its next spell on steps of 0.81 s from the pull, also when you send it in again later.
attempt('demon, a tap into a full bar', () => {
  const c = fresh(demo, 'human'), share = WL.talentValue(demo, 'demonicEnergies', 'tapPct');
  c.press('curseOfElements', STILL); c.update(c.readyAt(), STILL);
  c.state.mana = c.stats.maxMana; c.pet.mana = 0; c.pet.lastRegen = c.state.t;
  check(share > 0 && c.press('lifeTap', STILL).ok, 'no Life Tap with a full bar');
  check(Math.abs(c.pet.mana - c.tapGain() * share / 100) < 1e-6, 'the demon got ' + c.pet.mana + ' mana from a wasted tap of ' + c.tapGain());
});
attempt('demon, its steps', () => {
  const log = [], c = fresh(by('demo_pact_fire'), 'human', {}, { log });
  c.press('shadowBolt', STILL);                                        // a precast: the pull is at an odd moment
  c.update(c.state.cast.end, STILL); const pull = c.state.fightStart;
  c.update(pull + 20, STILL); c.petCommand('follow'); c.update(pull + 21.1, STILL); c.petCommand('attack', 1); c.update(pull + 40, STILL);
  const at = log.filter(e => e.type === 'petCast' && e.key === 'pet:firebolt').map(e => (e.at - pull) / WL.PET_STEP_S);
  check(at.length > 12, 'only ' + at.length + ' Firebolts in 40 s');
  check(at.every(x => Math.abs(x - Math.round(x)) < 1e-4), 'a Firebolt between two steps: ' + at.map(x => x.toFixed(3)).join(' '));
  check(at.slice(1, 7).every((x, i) => Math.round(x - at[i]) === 3), 'Firebolts not every three steps: ' + at.slice(0, 7).map(x => x.toFixed(2)).join(' '));
});
attempt('demon', () => {
  const log = [], c = fresh(demo, 'human', { petDmgTaken: 2000 }, { log }), before = c.stats.sp + '/' + c.table.shadowBolt.directDmg;
  c.press('corruption', STILL);
  c.update(20, STILL);
  check(!c.pet && c.petDown === demo.pet && log.filter(e => e.type === 'petDeath').length === 1, 'the demon should be dead by now');
  const hits = log.filter(e => /^pet:/.test(e.key || '')).length;
  c.update(25, STILL);
  check(log.filter(e => /^pet:/.test(e.key || '')).length === hits, 'a dead demon goes on hitting');
  const mana = c.state.mana, want = c.summonInfo();
  check(c.press('summon', RUN).reason === 'moving', 'a summon started while moving');
  check(c.press('summon', STILL).ok && c.state.cast.key === 'summon' && Math.abs(c.state.cast.full - want.castTime) < 1e-9, 'Summon does not start');
  c.update(25 + want.castTime / 2, RUN);
  check(!c.state.cast && c.petDown === demo.pet && c.state.mana >= mana - 1e-6, 'a stopped summon must give its mana back and leave the demon to summon');
  c.update(30, STILL);
  c.press('summon', STILL); const end = c.state.cast.end;
  c.update(end + 0.01, STILL);
  check(c.pet && c.pet.key === demo.pet && !c.petDown && c.petHealth().hp === c.petHealth().max, 'the demon is not back at full health');
  check(c.stats.sp + '/' + c.table.shadowBolt.directDmg === before, 'your numbers with the demon back are not what they were');
  c.update(end + 15, STILL); c.reset(7);
  check(c.pet && !c.petDown && c.stats.sp + '/' + c.table.shadowBolt.directDmg === before, 'a reset does not bring the demon back');
});
attempt('stopped cast', () => {
  const c = fresh(demo, 'human');
  c.press('shadowBolt', STILL);
  c.update(0.2, RUN);
  check(c.readyAt() <= 0.2 + 1e-9 && c.press('curseOfElements', RUN).ok, 'a stopped cast bar must take its global cooldown with it');
  c.update(0.4, STILL);
  check(c.press('corruption', STILL).reason === 'busy', 'an instant has no global cooldown');
});
attempt('the target of a press', () => {
  const log = [], c = fresh(demo, 'human', {}, { targets: 2, log });
  const last = () => log.filter(e => e.type === 'cast').pop();
  c.setTarget(1); c.press('curseOfElements', STILL);
  c.update(c.readyAt() - 0.2, STILL);
  c.press('corruption', STILL); c.setTarget(2);
  c.update(c.readyAt() + 0.5, STILL);
  check(last().key === 'corruption' && last().target === 1 && c.state.target === 2, 'a remembered press must go to the target it was pressed at, and yours stay the new one');
  c.update(c.readyAt() + 1, STILL);
  c.press('curseOfElements', STILL, 1);
  check(last().key === 'curseOfElements' && last().target === 1 && c.state.target === 2, 'a press meant for another target (Latency) went elsewhere');
});
attempt('a boss hits you', () => {
  const c = fresh(demo, 'human', {}, { endless: false, boss: true, timedDuration: 180 }), link = WL.talentValue(demo, 'soulLink', 'toPetPct') / 100, skin = 1 - WL.talentValue(demo, 'moltenSkin', 'dmgTakenPct') / 100;
  c.press('curseOfElements', STILL); c.update(0.1, STILL);
  const you = c.state.health, pet = c.petHealth().hp, lost = c.injure(1000, 'a test');
  check(Math.abs(lost - 1000 * skin * (1 - link)) <= 0.5 && Math.abs(you - c.state.health - lost) < 1e-6, '1000 damage took ' + lost + ' from you');
  check(Math.abs(pet - c.petHealth().hp - 1000 * link) <= 1, 'Soul Link gave the demon ' + (pet - c.petHealth().hp) + ' of 1000');
  c.heal(lost, 'a test');
  check(Math.abs(c.petHealth().hp - pet) <= 1, 'the healers did not heal the demon\'s share');
});

// An imported build may have a condition that asks for the cast time of a spell the build does not have (sim v288).
attempt('a condition on a spell the build lacks', () => {
  const b = copy(demo), c0 = setUp(demo, 'orc', settings({}), { targets: 1 }), lacks = ['incinerate', 'soulFire', 'conflagrate', 'wrack'].filter(k => WL.SPELLS[k] && !c0.table[k])[0];
  check(!!lacks, 'the test needs a spell this build does not have');
  b.actWhen = {};
  b.rotation.forEach(k => { if (WL.ACTIONS[k] && !WL.ACTIONS[k].filler) b.actWhen[k] = { t: 'fight', op: '>', v: { cast: lacks } }; });
  const c = setUp(b, 'orc', settings({}), { targets: 1, timedDuration: 30 }), out = play(c, { until: 40 });
  check(c.state.over && c.result.total > 0 && !out.bad, 'a fight with a condition on ' + lacks + ' does not run to its end');
});
// Two Shadow Bolts (sim v289): each a button of its own, only in a build that casts both.
attempt('two Shadow Bolts', () => {
  WL.BUILDS.forEach(b => {
    const c = fresh(b, 'orc'), cfg = settings({}), race = WL.RACES.orc, two = WL.expandGroups(b).indexOf('shadowBoltMax') >= 0;
    const bar = actionBarFor(b, c.table, race, 15, {}, cfg), book = bookSpells(b, c.table, race, k => (c.spells[k] ? c.spells[k].name : k), cfg);
    check((bar.indexOf('shadowBoltMax') >= 0) === two && (book.indexOf('shadowBoltMax') >= 0) === two, b.short + ': the highest rank on the bar ' + bar.indexOf('shadowBoltMax') + ', in the book ' + book.indexOf('shadowBoltMax'));
    if (two) check(bar.indexOf('shadowBolt') === 2 && bar.indexOf('shadowBoltMax') === 3 && c.spells.shadowBolt.name === 'Shadow Bolt (Rank ' + b.ranks.shadowBolt + ')' && c.spells.shadowBolt.name !== c.spells.shadowBoltMax.name, b.short + ': the two bolts are ' + bar.join(' '));
    else check(c.spells.shadowBolt.name === 'Shadow Bolt', b.short + ': its Shadow Bolt is called ' + c.spells.shadowBolt.name);
  });
  const max = WL.BUILDS.filter(b => WL.expandGroups(b).indexOf('shadowBoltMax') >= 0)[0];
  check(!!max, 'no build with two Shadow Bolts: this test has nothing to look at');
  if (!max) return;
  const c = fresh(max, 'orc'), full = c.state.mana, big = c.cost('shadowBoltMax'), small = c.cost('shadowBolt');
  check(small < big / 5 && c.table.shadowBolt.cast < c.table.shadowBoltMax.cast, 'the low rank costs ' + small + ' of ' + big);
  check(c.press('shadowBoltMax', STILL).ok, 'the highest rank does not start'); c.update(5, STILL);
  check(Math.abs(c.result.bySpell.shadowBoltMax.casts - 1) < 1e-9 && c.state.mana < full, 'the highest rank did not land');
  // Everything else is up: with mana the big bolt, without it the small one, and the big one again as the fight ends.
  ['curseOfElements', 'baneOfDoom', 'corruption', 'searingPain'].forEach(k => { c.press(k, STILL); c.update(c.state.t + 3, STILL); });
  const next = (mana, left) => { c.state.mana = c.stats.maxMana * mana; const w = c.simWould(left); return w && w.key; };
  const seen = [next(0.9, 100), next(0.3, 100), next(0.3, 10)];
  check(seen.join() === 'shadowBoltMax,shadowBolt,shadowBoltMax', 'the sim\'s next cast: ' + seen.join());
});
// The game data has no text for most lower ranks: the tooltip makes one from the numbers.
attempt('texts of lower ranks', () => {
  Object.keys(WL.SPELL_RANKS).forEach(k => WL.SPELL_RANKS[k].forEach(r => {
    if (WL.SPELL_TEXT[r.id]) return;
    const b = Object.assign(copy(demo), { ranks: { [k]: r.rank } }), s = WL.spellsFor(settings({}), b)[k], text = rankText(s);
    check(text.length > 20 && /\d/.test(text) && !/undefined|NaN|null/.test(text), k + ' Rank ' + r.rank + ': "' + text + '"');
  }));
});
// Bane of Havoc without the mana for it: a Life Tap first (sim v289).
attempt('area effects of items', () => {                          // sim v294: every enemy that is near enough and still stands
  const cfg = settings({}); cfg.gearMode = null;
  cfg.gearBuilder = { on: true, slots: { back: { id: 14134 }, mainHand: { id: 10844 } }, enchants: {}, manual: {} };
  const hits = (distances, dead) => {
    const log = [], ctx = { moving: false, distances: distances }, c = setUp(demo, 'orc', cfg, { targets: 3, endless: true, log: log });
    c.update(0, ctx); c.press('corruption', ctx);
    if (dead) c.state.targets[dead].dead = true;
    for (let t = 0.5; t < 40; t += 0.5) { const w = c.simWould(Infinity); if (w && w.key) c.press(w.key, ctx); c.update(t, ctx); }   // by the list: it uses the item
    const shots = log.filter(e => e.name === 'Cloak of Fire' && (e.type === 'hit' || e.type === 'miss'));
    return [1, 2, 3].map(i => shots.filter(e => e.target === i).length).join();
  };
  check(hits([0, 5, 5, 5]) === '3,3,3', 'Cloak of Fire on three near dummies: ' + hits([0, 5, 5, 5]));
  check(hits([0, 5, 25, 9]) === '3,0,3', 'Cloak of Fire with one dummy 25 yards away: ' + hits([0, 5, 25, 9]));
  check(hits([0, 5, 5, 5], 2) === '3,0,3', 'Cloak of Fire with a dead dummy: ' + hits([0, 5, 5, 5], 2));
});
attempt('Bane of Havoc needs its mana', () => {
  const b = WL.BUILDS.filter(x => x.talents.baneOfHavoc)[0];
  check(!!b, 'no build with Bane of Havoc');
  if (!b) return;
  const c = fresh(b, 'orc', {}, { targets: 2 });
  check(c.simWould(100).key === 'baneOfHavoc', 'with full mana it is ' + c.simWould(100).key);
  c.state.mana = c.cost('baneOfHavoc') - 5;
  const w = c.simWould(100);
  check(w && w.key === 'lifeTap' && w.need === 'baneOfHavoc', 'short of mana it is ' + (w && w.key));
  c.state.health = 1;
  const none = c.simWould(100);
  check(!none || (none.key !== 'baneOfHavoc' && none.key !== 'lifeTap'), 'without mana or health it is ' + (none && none.key));
});
// Your bests: when one no longer compares with a new fight (js/bests.js).
attempt('old bests', () => {
  const late = Date.now() + 1e9, old = (best, now) => whyOld(Object.assign({ dps: 1100, pct: 96, at: late }, best), now);
  check(old({}, { sim: 1149, procs: true }) === '' && old({ sim: 1149 }, { sim: 1150 }) === '', 'a best from the same numbers counts as old');
  check(old({}, { sim: 1200 }) === 'sim' && old({ sim: 1149 }, { sim: 1160 }) === 'sim', 'a best against another sim average does not count as old');
  check(old({ at: 0 }, { sim: 1149, procs: true }) === 'items' && old({ at: 0 }, { sim: 1149 }) === '', 'a best from before the item effects were put right');
  check(old({ at: 0 }, { sim: 0, id: 'adds' }) === 'adds' && old({ pct: 0 }, { sim: 1149 }) === '' && whyOld(null, {}) === '', 'a best of Reinforcements, without a share, or none at all');
  ['sim', 'items', 'adds'].forEach(k => check(oldText(k).length > 20, 'no reason to read for ' + k));
});

// ---------- 4. codes, links, lessons ----------
part('codes, links, lessons');
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const CONFIGS = {
  'the page\'s defaults': WL.pageDefaultConfig(), 'the engine\'s defaults': copy(WL.DEFAULT_CONFIG),
  'Realistic Pre-BiS': settings({}, 'preBis'), 'Max Pre-BiS': settings({ duration: 97, moveEvery: 20, moveDuration: 3 }, 'maxBis'),
  'gear of its own': Object.assign(settings({ petDmgTaken: 50, bossType: 'demon,undead', zone: 'forest,snowy' }), { gearMode: null, itemSummons: true, gearBuilder: { on: true, slots: { feet: { id: 278501 }, trinket1: { id: 278304 } }, enchants: { mainHand: { id: 8217 } }, manual: {} } })
};
Object.keys(CONFIGS).forEach(k => attempt(k, () => {
  const code = WL.encodeSettings(CONFIGS[k]), back = WL.pageDefaultConfig(), unknown = WL.applySettings(back, WL.decodeSettings(code));
  check(!unknown.length, 'settings code, ' + k + ': unknown settings ' + unknown.join(', '));
  check(same(WL.settingsSnapshot(back), WL.settingsSnapshot(CONFIGS[k])), 'settings code, ' + k + ': not the same after decoding');
  check(WL.encodeSettings(back) === code, 'settings code, ' + k + ': another code the second time');
}));
// "Speed" on the boots: 8% faster in Phase 1 BiS and Realistic Pre-BiS, not in Max Pre-BiS; in gear of your own when the code has it.
WL.BUILDS.concat([Object.assign(copy(WL.BUILDS[0]), { key: 'custom' })]).forEach(b => attempt('walking, ' + b.key, () => {
  [['p1Bis', 8], ['preBis', 8], ['maxBis', 0]].forEach(([mode, pct]) => check(walkBonus(WL, b, settings({}, mode)) === pct, 'walking, ' + b.key + ', ' + mode + ': ' + walkBonus(WL, b, settings({}, mode)) + '%'));
}));
attempt('walking, gear of its own', () => {
  const own = copy(CONFIGS['gear of its own']);
  check(walkBonus(WL, demo, own) === 0, 'walking, gear of its own without Speed: ' + walkBonus(WL, demo, own) + '%');
  own.gearBuilder.enchants.feet = { custom: { name: 'Speed', stats: {}, text: 'Movement speed +8%' } };
  const back = WL.pageDefaultConfig(); WL.applySettings(back, WL.decodeSettings(WL.encodeSettings(own)));
  check(walkBonus(WL, demo, back) === 8, 'walking, a code with Speed: ' + walkBonus(WL, demo, back) + '%');
  back.gearBuilder.on = false;
  check(walkBonus(WL, demo, back) === 0, 'walking, gear builder off: ' + walkBonus(WL, demo, back) + '%');
});
let throwsAt = 0;
try { WL.decodeSettings('WFS1:not a code'); } catch (e) { throwsAt++; }
try { WL.decodeBuild('WFB1:not a code'); } catch (e) { throwsAt++; }
check(throwsAt === 2, 'a damaged code is taken without a word');
WL.BUILDS.forEach(b => attempt(b.short, () => {
  const code = WL.encodeBuild(b), back = WL.decodeBuild(code);
  check(!WL.validateBuild(b).length && !WL.validateBuild(back).length, 'build code, ' + b.short + ': ' + WL.validateBuild(back).join(' '));
  ['talents', 'pet', 'sacrifice', 'oil', 'rotation', 'rules', 'groups', 'vars', 'actWhen', 'ranks'].forEach(k => check(same(back[k] || null, b[k] || null), 'build code, ' + b.short + ': ' + k + ' changed'));
  check(same(WL.cleanParams(back.params, back.rotation) || null, WL.cleanParams(b.params, b.rotation) || null), 'build code, ' + b.short + ': params changed');
  check(WL.encodeBuild(back) === code, 'build code, ' + b.short + ': another code the second time');
}));

globalThis.window = { location: { origin: 'https://example.org', pathname: '/game/', search: '', hash: '' }, history: { replaceState(a, b, url) { this.left = url; window.location.hash = ''; } } };
const FIGHT = { timed: false, seconds: 180, endless: '', moveEvery: 0, moveDuration: 0, hitEvery: 0 }, base = { build: 'wrack_ds', race: 'orc', dummies: 1, gear: 'p1Bis', latency: 0, buildCode: '', settingsCode: '', challenge: '' };
const LINKS = WL.BUILDS.map((b, i) => Object.assign({}, base, { build: b.key, race: RACES[i], dummies: i % 3 + 1, health: 50000 + i, gear: ['p1Bis', 'preBis', 'maxBis'][i % 3], fight: FIGHT })).concat([
  Object.assign({}, base, { latency: 80, challenge: 'drill:opener', fight: Object.assign({}, FIGHT, { timed: true, seconds: 240, moveEvery: 20, moveDuration: 4.5, hitEvery: 1.5 }) }),
  Object.assign({}, base, { challenge: 'seed:two words & more', fight: Object.assign({}, FIGHT, { endless: 'full' }) }),
  Object.assign({}, base, { fight: Object.assign({}, FIGHT, { endless: 'execute', petDmgTaken: 60, fireShield: true, tankHitEvery: 2.5, soulHarvestEvery: 15 }) }),
  Object.assign({}, base, { buildCode: WL.encodeBuild(WL.BUILDS[4]), settingsCode: WL.encodeSettings(CONFIGS['gear of its own']), health: 1000000, fight: FIGHT })
]);
LINKS.forEach((l, i) => attempt('link ' + (i + 1), () => {
  const link = makeLink(l);
  window.location.hash = link.slice(link.indexOf('#'));
  const back = readLink();
  Object.keys(l).forEach(k => {
    if (k === 'fight') Object.keys(l.fight).forEach(f => check(same(back.fight[f], l.fight[f]), 'share link ' + (i + 1) + ': fight.' + f + ' is ' + back.fight[f] + ', was ' + l.fight[f]));
    else if (k === 'latency' && !l[k]) check(!back[k], 'share link ' + (i + 1) + ': latency ' + back[k]);
    else check(back[k] === l[k], 'share link ' + (i + 1) + ': ' + k + ' is ' + back[k] + ', was ' + l[k]);
  });
  check(makeLink(Object.assign({}, back, { health: back.health || l.health })) === link, 'share link ' + (i + 1) + ': another link the second time');
  check(readLink() === null, 'share link ' + (i + 1) + ': still in the address after reading');
}));

WL.BUILDS.concat(WL.BUILDS.map(b => Object.assign(WL.decodeBuild(WL.encodeBuild(b)), { key: 'custom', custom: true }))).forEach(b => attempt('lessons, ' + b.short, () => {
  const lessons = lessonsFor(WL, b), text = JSON.stringify(lessons.map(l => [l.title, l.text, l.test.text, l.test.checks.map(c => c.label)]));
  check(lessons.length >= 5 && lessons.every((l, i) => l.number === i + 1 && l.id && l.title && l.text.length && l.test.checks.length), 'lessons, ' + b.short + ': one is incomplete');
  check(new Set(lessons.map(l => l.id)).size === lessons.length, 'lessons, ' + b.short + ': two with the same id');
  check(!/undefined|NaN|\[object|null/.test(text), 'lessons, ' + b.short + ': ' + (/.{0,40}(undefined|NaN|\[object|null).{0,20}/.exec(text) || [''])[0]);
  // The bot plays each lesson's test, and the checks read the result (without the sim's numbers some can only wait).
  lessons.slice(0, b.custom ? 1 : lessons.length).forEach(l => {
    const cfg = settings({}), seconds = Math.min(l.test.fight.seconds, 45);
    if (l.test.executePct) cfg.fight.executePct = l.test.executePct;
    const c = setUp(b, 'human', cfg, { targets: l.test.targets, timedDuration: seconds });
    play(c, { until: 100 });
    const said = judgeLesson(l, { res: c.result, seconds, sim: null, procs: { all: 3, used: 3, mean: 1, lost: 0 }, targets: l.test.targets });
    check(said.rows.length === l.test.checks.length && !/undefined|NaN/.test(JSON.stringify(said.rows)), 'lessons, ' + b.short + ', ' + l.title + ': ' + JSON.stringify(said.rows));
  });
}));

// ---------- 5. the sim average ----------
// The page's worker (js/sim-worker.js) as it is, with stand-ins for what a browser gives it. In a fight on health the average must
// not jump when the dummy has a little more health: until 2026-12-23 it moved by up to 34 DPS, by what the last second cut off.
part('the sim average');
function worker() {
  const ctx = { console, Math, JSON, Date, performance, location: { search: '' }, answers: [] };
  ctx.self = ctx; ctx.window = ctx;
  ctx.postMessage = m => ctx.answers.push(m);
  ctx.MessageChannel = function () { const one = {}; this.port1 = one; this.port2 = { postMessage: () => { ctx.next = () => one.onmessage(); } }; };
  ctx.XMLHttpRequest = function () { this.open = (m, url) => { this.url = url; }; this.send = () => { this.responseText = fs.readFileSync(path.join(root, 'js', this.url), 'utf8'); }; };
  vm.createContext(ctx);
  ctx.importScripts = (...files) => files.forEach(f => vm.runInContext(fs.readFileSync(path.join(root, 'js', f), 'utf8'), ctx, { filename: f }));
  vm.runInContext(fs.readFileSync(path.join(root, 'js', 'sim-worker.js'), 'utf8'), ctx, { filename: 'sim-worker.js' });
  return job => {
    ctx.answers.length = 0;
    ctx.onmessage({ data: job });
    while (ctx.next) { const go = ctx.next; ctx.next = null; go(); }
    return ctx.answers[0];
  };
}
attempt('the sim average', () => {
  const ask = worker(); let id = 0;
  const job = more => Object.assign({ id: ++id, build: copy(demo), race: 'human', config: settings({}), targets: 1, health: 50000, timed: false, seconds: 0, cut: 0, seed: null, precast: '' }, more);
  const all = [49000, 49500, 50000, 50500].map(h => ({ h, r: ask(job({ health: h })) }));
  all.forEach(({ h, r }, i) => {
    check(r && r.dps > 0 && !nanIn(r, 'answer'), 'health ' + h + ': ' + (r ? nanIn(r, 'answer') : 'no answer'));
    check(Math.abs(r.dps * r.seconds / h - 1) < 0.015, 'health ' + h + ': ' + r.dps.toFixed(1) + ' DPS for ' + r.seconds.toFixed(2) + ' s');
    if (i) check(Math.abs(r.dps / all[i - 1].r.dps - 1) < 0.008, 'from ' + all[i - 1].h + ' to ' + h + ' health the average goes from ' + all[i - 1].r.dps.toFixed(1) + ' to ' + r.dps.toFixed(1));
    [['curve', r.dps], ['top', r.max]].forEach(([k, dps]) => {
      const line = r[k], last = line[line.length - 1], before = line[line.length - 2];
      check(line.every((v, n) => !n || v >= line[n - 1] - 1e-6) && Math.abs(last / (dps * r.seconds) - 1) < 1e-6, 'health ' + h + ': the line ' + k + ' ends at ' + last);
      check(last - before < last * 0.12, 'health ' + h + ': the line ' + k + ' jumps by ' + (last - before).toFixed(0) + ' in its last second');
    });
  });
  const timed = ask(job({ timed: true, seconds: 40 }));
  check(timed.seconds === 40 && timed.curve.length === 41, 'a timed fight of 40 s: ' + timed.seconds + ' s');
});
part('');

console.log(checks + ' checks in ' + ((Date.now() - began) / 1000).toFixed(1) + ' s');
if (problems.length) { console.log('FAIL (' + problems.length + ')\n - ' + problems.slice(0, 15).join('\n - ') + (problems.length > 15 ? '\n   ... and ' + (problems.length - 15) + ' more' : '')); process.exit(1); }
console.log('OK');
process.exit(0);
