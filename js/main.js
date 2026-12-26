// Forever Warlocking - start-up and the frame loop.
import * as THREE from 'three';
import { buildChamber, makeRangeRings, dropRangeRings, HALF } from './chamber.js';
import { makeDummy, makeBeam } from './models.js';
import { makeWarlock } from './warlock.js';
import { createControls, walkBonus } from './controls.js';
import { createHud, ACTION_CODES, RACIAL_ICON } from './hud.js';
import { createCombat, actionBarFor, bookSpells } from './combat.js';
import { createSpellbook } from './spellbook.js';
import { getSetting, setSetting, getStore, saveStore, newPlayer } from './settings.js';
import { saveFight, listFights, deleteFight, clearFights, KEEP as FIGHTS_KEPT } from './fights.js';
import { createPet } from './pets.js';
import { createEffects, SPELL_FX } from './effects.js';
import { createPanels } from './panels.js';
import { createSound } from './sound.js';
import { createExtras, gradeFor, sayOn } from './extras.js';
import { keyCombo, mouseCombo, wheelCombo, hasModifier, isWheel, plainKey } from './keys.js';
import { createRecorder } from './record.js';
import { createEncounter } from './encounter.js';
import { createAids } from './aids.js';
import { makeLink, readLink } from './share.js';
import { createTouch, isTouch } from './touch.js';
import { createGamepad, PAD_LABELS } from './gamepad.js';
import { makeCard, copyCard, saveCard } from './card.js';
import { getName } from './names.js';
import { createGhost } from './ghost.js';
import { createReplay } from './replay.js';
import { judgeLesson } from './lessons.js';
import { noteProgress } from './progress.js';
import { costs } from './cost.js';
import { whyOld, oldText, sameSetup } from './bests.js';
import { BOSSES, bossChallenge, makeBossFight } from './bosses.js';

const WL = window.WL;
// A demon's melee reach in yards, from the Warlock data (the Succubus: 5). The data names none for the Felhunter and
// the Voidwalker, which an imported build may bring: they get the same 5.
function petMeleeRange(cfg, key) {
  const pc = cfg && cfg.pets && cfg.pets[key];
  return (pc && pc.melee && pc.melee.range) || 5;
}

// Where the dummies stand (yards; the first one in the middle of the summoning circle). Six yards apart: Rain of Fire
// on the middle one reaches all three, and Hellfire reaches all three when you stand between them.
const SPOTS = [null, { x: 0, z: 0 }, { x: -6, z: 0 }, { x: 6, z: 0 }];
const GAPS = SPOTS.map(function (a) { return SPOTS.map(function (b) { return a && b ? Math.hypot(a.x - b.x, a.z - b.z) : 0; }); });

// ---------- the scene ----------
const canvas = document.getElementById('scene');
// 'high-performance' asks a laptop with two graphics chips for the strong one.
let renderer;
try {
  renderer = new THREE.WebGLRenderer({ canvas: canvas, antialias: true, powerPreference: 'high-performance' });
} catch (e) {                                              // no 3D graphics in this browser: say so, then stop here
  if (window.cannotStart) window.cannotStart('Forever Warlocking is drawn in 3D, and this browser has 3D graphics (WebGL) switched off or cannot use them. What to try: ' +
    'turn on hardware acceleration (graphics acceleration) in the browser\'s settings and start the browser again; update the browser and the graphics driver; or open this page in another browser.');
  throw e;
}
const FULL_DETAIL = Math.min(window.devicePixelRatio || 1, isTouch ? 1.5 : 2);   // phones have very dense screens and small graphics chips
renderer.setPixelRatio(FULL_DETAIL);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.NeutralToneMapping;     // keeps purple purple (the filmic one turned it blue)
renderer.toneMappingExposure = 1.1;
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(55, 1, 0.1, 400);

// The fel chamber is the room of every fight but a boss fight; its parts are hidden while a boss's room is shown.
const chamberFrom = scene.children.length;
const chamber = buildChamber(scene);
const chamberParts = scene.children.slice(chamberFrom), chamberLook = { background: scene.background, fog: scene.fog };
const dummies = [null];
for (let i = 1; i <= 3; i++) {
  const d = makeDummy();
  d.root.position.set(SPOTS[i].x, 0, SPOTS[i].z);
  d.chestAt = new THREE.Vector3(SPOTS[i].x, d.chest.y, SPOTS[i].z);
  d.headAt = new THREE.Vector3(SPOTS[i].x, d.head.y, SPOTS[i].z);
  d.root.visible = false;
  scene.add(d.root);
  dummies.push(d);
}
// In a boss fight `dummies` and SPOTS hold the boss and its adds instead (setRoom); these are the dummies to go back to.
const dummySet = dummies.slice(), dummySpots = SPOTS.slice();
const warlock = makeWarlock();
scene.add(warlock.root);
// Feared in a boss fight: a skull in a purple ring above your head (Xn).
const fearMark = (function () {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  g.shadowColor = '#b36cff'; g.shadowBlur = 14;
  g.strokeStyle = '#b36cff'; g.lineWidth = 9;
  g.beginPath(); g.arc(64, 64, 52, 0, Math.PI * 2); g.stroke();
  g.shadowBlur = 6; g.shadowColor = '#000';
  g.fillStyle = '#efe6d6';
  g.beginPath(); g.arc(64, 56, 27, 0, Math.PI * 2); g.fill();          // the skull
  g.fillRect(49, 66, 30, 22);                                           // the jaw
  g.shadowBlur = 0;
  g.fillStyle = '#1a0f22';
  g.beginPath(); g.arc(53, 56, 8, 0, Math.PI * 2); g.arc(75, 56, 8, 0, Math.PI * 2); g.fill();   // eyes
  g.beginPath(); g.moveTo(64, 63); g.lineTo(59, 72); g.lineTo(69, 72); g.closePath(); g.fill();  // nose
  g.fillRect(55, 79, 2.5, 9); g.fillRect(61, 79, 2.5, 9); g.fillRect(67, 79, 2.5, 9); g.fillRect(73, 79, 2.5, 9);   // teeth
  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: map, transparent: true, depthWrite: false }));
  sprite.scale.set(1.3, 1.3, 1);
  sprite.visible = false;
  return sprite;
})();
scene.add(fearMark);
function showFear(on, x, z, height, time) {
  fearMark.visible = on;
  if (on) fearMark.position.set(x, 1.7 * warlock.size + 1.3 + height + Math.sin(time * 4) * 0.08, z);
}
const beam = makeBeam();
scene.add(beam.mesh);
const pet = createPet(scene);
const effects = createEffects(scene);
// The sim as a ghost beside you (a switch in the bar on the right): looks only.
const ghost = createGhost(scene, makeWarlock, effects, window.WL, function (key) { return iconFor(key); });

// Every key that is not a slot on the action bar. Yours are kept in the browser; '' = no key.
const DEFAULT_BINDS = { forward: 'KeyW', back: 'KeyS', turnLeft: 'KeyA', turnRight: 'KeyD', strafeLeft: 'KeyQ', strafeRight: 'KeyE',
                        jump: 'Space', nextTarget: 'Tab', prevTarget: '', target1: '', target2: '', target3: '', cancel: 'Escape',
                        petAttack: '', petFollow: '', reset: '', pull: '', review: '', zoomIn: '', zoomOut: '' };
const binds = Object.assign({}, DEFAULT_BINDS, getSetting('binds') || {});
// Walking and jumping are held: they take a plain key or a mouse button (middle, thumb). Everything else also takes a
// key with Shift, Ctrl or Alt held, a mouse button with or without them, and the wheel: up, down, tilted left or right,
// plain or with a modifier (js/keys.js). The plain wheel zooms while it is not bound.
const MOVE_BINDS = ['forward', 'back', 'turnLeft', 'turnRight', 'strafeLeft', 'strafeRight', 'jump'];
const ACTION_BINDS = ['nextTarget', 'prevTarget', 'target1', 'target2', 'target3', 'cancel', 'petAttack', 'petFollow', 'reset', 'pull', 'review', 'zoomIn', 'zoomOut'];
// One turn of a trackpad sends many wheel events: an action bound to the wheel (other than zooming) fires at most this often.
const WHEEL_GAP = 0.15;
let wheelAt = { combo: '', t: 0 };
function wheelAct(e) {
  const combo = wheelCombo(e);
  if (!combo || !bound(combo)) return false;
  const now = performance.now() / 1000;
  if (combo !== binds.zoomIn && combo !== binds.zoomOut && combo === wheelAt.combo && now - wheelAt.t < WHEEL_GAP) return true;
  wheelAt = { combo: combo, t: now };
  return act(combo);
}

const colliders = chamber.colliders.slice();
let fixedColliders = colliders.length;
const world = {
  half: HALF, wallHeight: 20, colliders: colliders, onClick: clickScene, binds: binds,
  claimed: function (e) { const combo = keyCombo(e); return combo !== e.code && bound(combo); },   // Shift+W is a spell's key: do not walk
  onWheel: wheelAct
};
const controls = createControls(canvas, camera, world);
// A boss fight (the Bosses button): its creatures, its script, its room (js/bosses.js, js/raid.js). Each boss's fight is
// made the first time it is entered and kept; bossFight is the one shown now (null in the fel chamber).
const bossHelp = {
  effects: effects, controls: controls,
  sound: { play: function (name) { sound.play(name); } },
  log: function (text, kind) { hud.log(text, kind); },
  // A breath, a fireball, the lava ...: kept for "Watch it again" at the second of the fight it happened.
  record: function (fx) { if (combat && combat.state.fightStart !== null && !replay.state.active) replay.event(combat.fightSeconds(), { type: 'bossfx', fx: fx }); }
};
const bossFights = {};
function fightFor(id) { return bossFights[id] || (bossFights[id] = makeBossFight(id, scene, bossHelp)); }
let bossOn = false, bossFight = null;
let fastMode = false;                                      // FW.fast: frames are worked out but not drawn, nothing is kept (the boss test bot)
// How many targets there can be: three dummies, or the boss and all its adds.
function targetSlots() { return bossOn ? bossFight.count : 3; }
// Into a boss's room (its id) or back to the fel chamber (null).
function setRoom(id) {
  const next = id ? fightFor(id) : null;
  if (next === bossFight) return;
  if (bossFight) bossFight.show(false);
  bossFight = next;
  const boss = !!next, room = boss ? next.room : null;
  bossOn = boss;
  chamberParts.forEach(function (o) { o.visible = !boss; });
  if (boss) bossFight.show(true);
  scene.background = boss ? room.look.background : chamberLook.background;
  scene.fog = boss ? room.look.fog : chamberLook.fog;
  dummies.length = 1; SPOTS.length = 1;
  (boss ? bossFight.bodies : dummySet).slice(1).forEach(function (d) { dummies.push(d); });
  (boss ? bossFight.spots : dummySpots).slice(1).forEach(function (p) { SPOTS.push(p); });
  dummySet.slice(1).forEach(function (d) { d.root.visible = false; });
  world.bound = boss ? room.keepInside : null;
  world.inside = boss ? room.walkable : null;
  world.wallHeight = boss ? room.wallHeight : 20;
  world.minPitch = boss ? room.minPitch : null;      // look up at a boss that flies
  colliders.length = 0;
  (boss ? room.colliders : chamber.colliders).forEach(function (c) { colliders.push(c); });
  fixedColliders = colliders.length;
  if (boss) controls.setStart(room.start.x, room.start.z, room.start.yaw); else controls.setStart(0, 24, 0);
  fearMark.visible = false;
  controls.reset();
  while (anchors.length <= targetSlots()) anchors.push({ x: 0, y: 0, visible: false });
  pet.sendHome();
}
// Touch screens: the stick, the round buttons and the menu (nothing happens here on a desktop).
const touch = createTouch({
  stick: function (x, y) { controls.setStick(x, y); },
  jump: function () { controls.jump(); },
  cancel: function () { combat.cancel(); },
  nextTarget: function () { nextTarget(); },
  review: function () { reviewOrEnd(); },
  helpSeen: function () { return getSetting('touchHelp') === true; },
  helpDone: function () { setSetting('touchHelp', true); }
});

// ---------- the character and the fight ----------
let ringList = [], ringEdge = 0;                          // the range rings' yards, and how far out they start (a boss's edge)
let config = null, combat = null, character = null, rings = null, targets = 1, simResult = null;
// The sim's numbers for this fight: without a precast ('') and with each spell you could precast. simResult is the
// one that fits what you did; until a precast's own numbers are in, the plain ones stay on screen.
let simResults = {};
let customBuild = null, leftOut = [];                     // an imported build; what an imported settings code has that is not playable here
let codePrecast = '';                                      // the precast an imported settings code names (not taken over)
let gearCustom = false;                                    // an imported settings code brings gear of its own: the gear choice is not in use
// The pull timer: pull = the countdown that is running ({ at: the fight clock at zero, seconds, beep }); pullInfo =
// how the last countdown ended, for the review; pullNote = what the banner says for a moment afterwards.
let pull = null, pullInfo = null, pullNote = null;
const sound = createSound(getSetting('sound') === true, getSetting('volume'));   // off until you switch it on (Xn)
const recorder = createRecorder();                          // what happened when, for the review's timeline
// Where everyone was and what happened, for watching the fight again afterwards (the review's "Watch it again").
const replay = createReplay({ onClose: function () { endReplay(); }, onSeek: function () { seekReplay(); },
                              mix: function (a, b, f) { return bossFight.mixSnap(a, b, f); } });   // a boss fight's creatures between two samples
// A drill or a seeded fight that is running: it sets the fight for as long as it lasts and leaves your saved fight
// settings alone. null = your own settings.
let challenge = null;
let myCurve = [0];                                         // your damage by the end of each second of this fight (for the review's graph)
let manaCurve = [], manaEnd = null;                        // your mana at the start of each second, and what was left when the fight ended
let fightBest = null, challengeOut = null;                 // what this fight came to, worked out once when it is over
let fightLogged = false;                                   // this fight is on the list of your results (once it has ended)
let progressDue = false;                                   // this fight goes on the Progress page once the sim's number is in
let historyDue = false;                                    // this fight goes into the fight history (js/fights.js) once the sim's number is in
let ended = null;                                          // what the fight was when it ended ({ title, challenge }): a challenge or a setting you pick next is not its name
let fightNumber = 0;                                       // goes up with every new fight: a key press on its way (the Latency setting) is not for the next one
let reviewDue = null;                                      // the fight whose review opens by itself as soon as the window you are reading is closed
let diedOf = null;                                         // a boss fight that killed you: { at (seconds), what }
let raceBest = null;                                       // your best in this fight, for the race in the meter: its damage curve, or just its pace
// Procs you got and what became of them (the "Proc watch" drill): open = the one that is up, list = the ones before.
let procLog = { open: null, list: [] };
let prevCast = null, castStopped = false, humming = false, bannerKind = '';
let keyCodes = ACTION_CODES.slice();

function clone(o) { return JSON.parse(JSON.stringify(o)); }
// The consumables Max Pre-BiS adds to the page's defaults (buildConfig): +15 Stamina and +25 Intellect, on top of everything.
const MAX_EXTRA = ['rumseyRumBlackLabel', 'cerebralCortex'];

// The settings of the fight: the DPS sim page's defaults (since its v252: each build in its own Phase 1 BiS gear - here
// Phase 1 BiS, Realistic or Max Pre-BiS, as chosen in the bar on the right -, ideal
// Phase 1 raid buffs and consumables), then an imported settings code, then the fight options. The Spellblasting potion,
// mana potions and runes are used by themselves at the sim's moments (js/combat.js). Explosives, Power Infusion, Mana
// Tide and Innervate are not playable here, so they are switched off - for you and for the sim average.
function buildConfig() {
  const cfg = WL.pageDefaultConfig(), base = clone(cfg.fight), usual = clone(cfg.options);
  leftOut = []; codePrecast = '';
  const code = getSetting('settingsCode');
  if (code) {
    try {
      WL.applySettings(cfg, WL.decodeSettings(code));
      // A precast set in the sim's settings is not taken over: here you precast by starting the cast yourself before
      // the fight, and the sim average then gets the same precast (askSimAverage).
      codePrecast = cfg.fight.precast ? (WL.SPELLS[cfg.fight.precast] || {}).name || cfg.fight.precast : '';
      cfg.fight.precast = base.precast || '';
      ['duration', 'durationVarPct', 'durationVarMode', 'durationVarSec', 'iterations', 'weightIterations', 'seed', 'targets', 'multiDot', 'moveEvery', 'moveDuration',
       'hitEvery', 'latencyMs', 'travelMs', 'lifeTapWhileMoving'].forEach(function (k) { cfg.fight[k] = base[k]; });
    } catch (e) { /* a code that no longer decodes is ignored */ }
  }
  // The gear choice (bar on the right): every build in its own Phase 1 BiS, Realistic or Max Pre-BiS list (the vendored
  // WL.cfgFor applies it, here and in the sim-average worker, which gets a copy of this config). A code with gear of its own
  // (gearMode null after WL.applySettings: the sim's Custom gear) keeps it, and the choice is not in use.
  // Sim v252: its page default is 'p1Bis' (Phase 1 BiS) - a list mode too, not Custom gear; here it gives way to the choice.
  gearCustom = !(cfg.gearMode === 'preBis' || cfg.gearMode === 'maxBis' || cfg.gearMode === 'p1Bis');
  if (!gearCustom) cfg.gearMode = gearPreset(); else leaveOutEffects(cfg);
  // The sim's own cooldown timeline (a list of seconds at which the sim uses each cooldown) and its cheat mode (spells that
  // always hit or crit) are not played here: the potion and the trinkets go by the usual rule, the dice are the usual dice.
  if (cfg.options.activesPolicy === 'custom') {
    cfg.options.activesPolicy = usual.activesPolicy; cfg.options.activesTimeline = usual.activesTimeline;
    leftOut.push('Custom cooldown timeline (cooldowns follow the usual rule)');
  }
  const cheat = cfg.options.cheat || {};
  if ([cheat.hit, cheat.crit].some(function (on) { return Object.keys(on || {}).some(function (k) { return on[k]; }); })) {
    cfg.options.cheat = usual.cheat;
    leftOut.push('Cheat mode (spells that always hit or crit)');
  }
  // Max Pre-BiS also brings the best Rumsey Rum and Cerebral Cortex Compound (Xn, 2026-12-03: "yes" to having the sim's
  // Max preset rum and Cortex on the game's Max button too; the sim's v238 added them to its Max buffs). Only without a
  // settings code: a code's own consumables are kept as they are. The sim average gets the same (a copy of this config).
  if (!code && cfg.gearMode === 'maxBis') MAX_EXTRA.forEach(function (k) { if (cfg.consumables[k]) cfg.consumables[k].on = true; });
  Object.keys(cfg.consumables).forEach(function (k) {
    const c = cfg.consumables[k];
    // Sim v250: the Arcanite Dragonling (a guardian at the pull) is not played here either.
    if (c.on && (c.explosive || c.guardian)) { c.on = false; leftOut.push(c.name); }
  });
  // Sim v248: your demon's utility spells are not played here, so they are switched off - for you and for the sim average.
  // Demon Armor is played; Fire Shield on the tank, Soul Harvesting adds and damage to your demon come from the Fight panel
  // (fightOptions, below), which wins over an imported code.
  [['petTaunt', 'Torment and Suffering'], ['petSacrificeBelow', 'Voidwalker Sacrifice'], ['petTaintedBlood', 'Tainted Blood'],
   ['petSpellLock', 'Spell Lock'], ['petDevourPerMin', 'Devour Magic'], ['petSoothingKiss', 'Soothing Kiss']].forEach(function (x) {
    if (cfg.fight[x[0]]) { cfg.fight[x[0]] = typeof cfg.fight[x[0]] === 'number' ? 0 : false; leftOut.push(x[1]); }
  });
  // Sim v249: "Your distance to the boss" (fight.distance) - here you stand where you walk, and every spell's range (with Grim
  // Reach / Destructive Reach) is checked against where you really are. A code's distance is switched off (0: the sim
  // average fights right at the boss) and listed.
  if (cfg.fight.distance > 0) { leftOut.push('Your distance to the boss (' + cfg.fight.distance + ' yd; here you stand where you walk)'); cfg.fight.distance = 0; }
  const exclusive = {};
  Object.keys(cfg.buffs).forEach(function (k) {
    const b = cfg.buffs[k];
    if (b.on && (b.tide || b.innervate || b.spellDmgPct)) { b.on = false; leftOut.push(b.name); }
    // Buffs that cannot be up together share a tag (none do since the patch of 2026-10-16; the Shaman totems did): the
    // first listed one counts, as in the sim. One switched off here blocks nothing.
    if (b.on) {
      const tags = WL.buffExcl(b);
      if (tags.some(function (t) { return exclusive[t]; })) b.on = false; else tags.forEach(function (t) { exclusive[t] = true; });
    }
  });
  const fight = fightOptions();
  cfg.fight.latencyMs = Math.max(0, Number(getSetting('latency')) || 0);      // the sim average waits this long after each cast
  if (challenge && challenge.executePct) cfg.fight.executePct = challenge.executePct;
  cfg.fight.moveEvery = fight.moveEvery > 0 && fight.moveDuration > 0 ? fight.moveEvery : 0;
  cfg.fight.moveDuration = cfg.fight.moveEvery ? fight.moveDuration : 0;
  cfg.fight.hitEvery = fight.hitEvery;
  // The Fight panel's talent options (sim v248): damage to your demon, the Imp's Fire Shield on the tank, Soul Harvesting adds.
  cfg.fight.petDmgTaken = fight.petDmgTaken > 0 ? fight.petDmgTaken : 0;
  cfg.fight.petResummon = true;                                    // here you press Summon yourself; the sim summons again too
  cfg.fight.fireShield = !!fight.fireShield;
  cfg.fight.tankHitEvery = fight.tankHitEvery > 0 ? fight.tankHitEvery : 3;
  cfg.fight.soulHarvestEvery = fight.soulHarvestEvery > 0 ? fight.soulHarvestEvery : 0;
  return cfg;
}
// An imported code can wear items whose effect only the sim's engine knows (js/combat.js plays what the three gear lists
// hold, and a few more). Such an effect is switched off, for you and for the sim average, and listed; the item's plain
// stats are part of the character's numbers (cfg.gear) and stay. The engine finds effects by what is worn
// (cfg.gearBuilder), so:
// - a use: that slot's "use this trinket" setting is 'never';
// - a proc or a set bonus: the item loses its number (`worn` keeps it for the gear list on the character sheet);
// - a weapon enchant's proc: the enchant is taken off.
// Effects that do nothing in this fight anyway (against another kind of enemy, a summon that is off) are not named.
// Keep in step with js/combat.js: TRK (the kinds of use), PRC (trinket procs), REV (enchants), and no set procs at all.
const PLAYED_USES = { crit: 1, hit: 1, dmgOver: 1, melee: 1 };
function leaveOutEffects(cfg) {
  const gb = cfg.gearBuilder;
  if (!gb || !gb.on || !gb.slots) return;
  const use = cfg.options.trinketUse || (cfg.options.trinketUse = {});
  const wornIn = function (slot) { const e = gb.slots[slot], id = e && (e.id != null ? e.id : e.custom && e.custom.id); return id == null ? null : +id; };
  const plain = function (slot, name) {
    const own = gb.slots[slot].custom;
    gb.slots[slot] = { worn: wornIn(slot), custom: own || name ? { name: (own && own.name) || name, stats: (own && own.stats) || {}, quality: own && own.quality } : null };
  };
  WL.equippedTrinkets(cfg).forEach(function (x) {
    const u = x.fx.use, p = x.fx.proc;
    if (u && !PLAYED_USES[u.kind] && use[x.slot] !== 'never' && WL.fxOn(cfg, u) && !WL.itemSummonOff(cfg, u)) {
      use[x.slot] = 'never';
      leftOut.push(x.fx.name + ' (its use)');
    }
    if (p && WL.TRINKET_FX[x.id] && !(p.kind === 'dmg' && !p.onDamage && !p.onManaCast) && WL.fxOn(cfg, p)) {
      plain(x.slot, x.fx.name);
      leftOut.push(x.fx.name + ' (its proc)');
    }
  });
  WL.equippedSetFx(cfg).forEach(function (x) {
    const m = /^set(\d+)_(\d+)$/.exec(x.slot), pieces = WL.SET_FX[m[1]].pieces;
    const on = function () { return WL.equippedSetFx(cfg).some(function (y) { return y.slot === x.slot; }); };
    // As many pieces as it takes; no set of the sim has such a bonus next to one that is played.
    Object.keys(gb.slots).forEach(function (slot) { if (pieces.indexOf(wornIn(slot)) >= 0 && on()) plain(slot, ''); });
    leftOut.push(x.fx.name + ' (the bonus for ' + m[2] + ' pieces)');
  });
  WL.equippedEnchantFx(cfg).forEach(function (x) {
    if (x.fx.proc.kind === 'crit' || !WL.fxOn(cfg, x.fx.proc)) return;
    delete gb.enchants[x.slot];
    leftOut.push(x.fx.name + ' (weapon enchant)');
  });
}
// The gear choice as it is kept ('preBis' and 'maxBis' as stored; anything else, as before any choice was made, is
// Phase 1 BiS, the default since the sim's v252), and its name.
function gearPreset() { const g = getSetting('gearPreset'); return g === 'maxBis' || g === 'preBis' ? g : 'p1Bis'; }
function gearName(mode) { return mode === 'maxBis' ? 'Max Pre-BiS' : mode === 'p1Bis' ? 'Phase 1 BiS' : 'Realistic Pre-BiS'; }
// The gear the fight that is set up wears, as a short tag for the names of bests, curves and history: 'max' (Max Pre-BiS),
// 'p1' (Phase 1 BiS), '' (Realistic Pre-BiS or an imported code's own gear: the names they always had).
function gearTag() { const m = config && config.gearMode; return m === 'maxBis' ? 'max' : m === 'p1Bis' ? 'p1' : ''; }
function fightOptions() {
  const none = { timed: false, seconds: 180, endless: '', moveEvery: 0, moveDuration: 0, hitEvery: 0, petDmgTaken: 0, fireShield: false, tankHitEvery: 3, soulHarvestEvery: 0 };
  const f = challenge ? Object.assign(none, challenge.fight) : Object.assign(none, getSetting('fight') || {});
  if (f.endless) { f.endless = f.endless === 'execute' ? 'execute' : 'full'; f.timed = false; }   // infinite health: '' | 'full' | 'execute'
  return f;
}
// Changing the fight by hand ends a drill or seeded fight.
function leaveChallenge() { if (challenge) { challenge = null; hud.log('Challenge ended.'); } }

// An imported build code becomes one more build in the list. Returns the reasons when it cannot be played.
function readCustomBuild() {
  customBuild = null;
  const code = getSetting('buildCode');
  if (!code) return [];
  try {
    const b = WL.decodeBuild(code), problems = WL.validateBuild(b);
    if (problems.length) return (b.migrated || []).concat(problems);   // a removed talent's points left unspent can break the tree
    b.key = 'custom'; b.custom = true; b.name = b.short;
    // No pet swap here (Health Funnel and Curse of Exhaustion are played since the talents round of 2026-12-09).
    const NO_PLAY = { swapToImp: 1, swapToSuccubus: 1 };
    const noSwap = function (a) { const r = /^rule:(\d+)$/.exec(a), x = r && b.rules && b.rules[+r[1]]; return !NO_PLAY[a] && !(x && NO_PLAY[x.spell]); };
    b.rotation = b.rotation.filter(noSwap);
    Object.keys(b.groups || {}).forEach(function (g) { b.groups[g] = b.groups[g].filter(noSwap); });   // nor inside a group
    delete b.timeline;
    customBuild = b;
    return [];
  } catch (e) { return [e.message]; }
}
function allBuilds() { return (customBuild ? [customBuild] : []).concat(WL.BUILDS); }

// What the casting rules need to know about where everyone stands.
const ctx = { moving: false, distances: new Array(41).fill(0), gaps: GAPS, petDistance: 0 };
const anchors = [null, { x: 0, y: 0, visible: false }, { x: 0, y: 0, visible: false }, { x: 0, y: 0, visible: false }];   // the dummies' heads on screen
const bossGaps = [];                                      // target to target in a boss fight (they move)
let fightClock = 0;                                       // seconds since the last reset

const hud = createHud(WL, {
  onPress: function (key) { press(key); },
  onBuild: function (key) { touch.closeMenu(); setSetting('build', key); newCharacter(); hud.log('Build: ' + character.build.short + '.', 'proc'); },
  onRace: function (key) { touch.closeMenu(); setSetting('race', key); newCharacter(); hud.log('Race: ' + WL.RACES[key].name + '.', 'proc'); },
  onDummyHealth: function (health) { leaveChallenge(); setSetting('dummyHealth', health); newCharacter(); hud.log((targets > 1 ? 'Each dummy' : 'The dummy') + ' now has ' + health.toLocaleString('en-US') + ' health.'); },
  onDummies: function (count) { leaveChallenge(); setSetting('dummies', count); newCharacter(); hud.log(count === 1 ? 'One dummy.' : count + ' dummies. Tab or a click changes your target.', 'proc'); },
  onTarget: function (ti) { setTarget(ti); },
  onRings: function (on) { setSetting('rings', on); rings.visible = on; },
  onReset: function () { resetFight(); hud.log('Fight reset.'); },
  onPull: function () { togglePull(); },
  onPet: function (mode) { petOrder(mode); },
  onSound: function (on) { setSetting('sound', on); sound.setOn(on); },
  // Edit bar: swap what is in two slots, give a slot another key, or go back to the default.
  onSwap: function (a, b) { swapSlots(a, b); },
  // The Spellbook button / Done / Escape: the bar's edit mode and the spellbook open and close together.
  onEditing: function (on) { if (on) { touch.closeMenu(); spellbook.open(); } else spellbook.close(); },
  // A new key for a slot (id = its number) or for another action (id = its name). A key that is in use trades places.
  onRebind: function (id, code) {
    if (MOVE_BINDS.indexOf(id) >= 0) {
      if (isWheel(code)) { hud.showError('Walking and jumping take a key or a mouse button, not the wheel'); hud.setBinds(binds); return; }
      if (hasModifier(code)) code = plainKey(code);
    }
    if (/^Arrow/.test(code)) { hud.showError('The arrow keys always move you'); hud.setBinds(binds); return; }
    const old = typeof id === 'number' ? keyCodes[id] : binds[id];
    keyCodes.forEach(function (c, i) { if (c === code && i !== id) keyCodes[i] = old; });
    Object.keys(binds).forEach(function (k) { if (binds[k] === code && k !== id) binds[k] = old; });
    if (typeof id === 'number') keyCodes[id] = code; else binds[id] = code;
    setSetting('keys', keyCodes.slice());
    setSetting('binds', Object.assign({}, binds));
    hud.setKeys(keyCodes);
    hud.setBinds(binds);
  },
  onKeysReset: function () {
    setSetting('keys', null); setSetting('binds', null);
    keyCodes = ACTION_CODES.slice();
    Object.keys(DEFAULT_BINDS).forEach(function (k) { binds[k] = DEFAULT_BINDS[k]; });
    hud.setKeys(keyCodes);
    hud.setBinds(binds);
    hud.log('All keys are back to their defaults.');
  },
  onBarReset: function () {
    setSetting('homes', {}); setSetting('keys', null);
    const bars = Object.assign({}, getSetting('bars')); delete bars[barKey(character.build)]; setSetting('bars', bars);
    keyCodes = ACTION_CODES.slice();
    hud.setKeys(keyCodes);
    newCharacter();
    hud.log('The action bar is back to its default.');
  }
});

const extras = createExtras(WL, {
  fights: { list: listFights, remove: deleteFight, clear: clearFights, kept: FIGHTS_KEPT, open: function (f) { openStoredFight(f); } },
  // A drill, a seeded fight, or null to go back to your own fight settings.
  onChallenge: function (next) { startChallenge(next); },
  onPreset: function (p) {
    touch.closeMenu();
    challenge = null;
    setSetting('dummies', p.dummies);
    if (p.health) setSetting('dummyHealth', p.health);
    setSetting('fight', Object.assign({}, p.fight));
    newCharacter();
    hud.log('Fight: ' + p.name + '.', 'proc');
  },
  onGear: function (mode) {
    setSetting('gearPreset', mode === 'maxBis' || mode === 'preBis' ? mode : 'p1Bis');
    newCharacter();
    hud.log('Gear: ' + gearName(gearPreset()) + '.' + (gearCustom ? ' Not in use while your imported settings code brings its own gear (Import, Remove both, to go back).' : ''), 'proc');
  },
  onLatency: function (ms) {
    setSetting('latency', ms);
    newCharacter();
    hud.log(ms ? 'Latency: ' + ms + ' ms. Every key press arrives that much later; the sim average waits as long after each cast.' : 'No latency.');
  },
  onVolume: function (value) { setSetting('volume', value); sound.setVolume(value); },
  onRobe: function (key) { warlock.setRobe(key); hud.log('You put on another robe.', 'proc'); },
  onUiScale: function (value) { hud.setScale(value); },
  shareLink: shareLink,
  keyName: function (id) { return hud.labelFor(binds[id]); },   // your key for an action, as printed on your keyboard ('' = none)
  fullLog: function () { return hud.fullLog(); },
  log: function (text, kind) { hud.log(text, kind); }
});

// Spells with no icon of their own in the sim's sheet use their talent's (the sim's page does the same since sim v248);
// the sim's log names a summon 'summon:<demon>' (its demon's picture). 'summon' (your own) is set in newCharacter.
[['shadowBoltMax', 'shadowBolt'], ['healthFunnel', 'talent_improvedHealthFunnel'], ['curseOfExhaustion', 'talent_curseOfExhaustion'], ['felDomination', 'talent_felDomination'], ['soulHarvest', 'talent_soulHarvesting'],
 ['summon:imp', 'pet_imp'], ['summon:succubus', 'pet_succubus'], ['summon:felhunter', 'pet_felhunter'], ['summon:voidwalker', 'pet_voidwalker'], ['pet:fireShield', 'pet_imp']].forEach(function (p) {
  if (!WL.ICONS[p[0]] && WL.ICONS[p[1]]) WL.ICONS[p[0]] = WL.ICONS[p[1]];
});
// What a spell's picture is (the race's cooldown and Amplify Curse have their own).
function iconFor(key) {
  if (key === 'racial') return character && character.racial ? WL.ICONS[RACIAL_ICON[character.racial.name]] || '' : '';
  if (key === 'amplifyCurse') return WL.ICONS.talent_amplifyCurse || '';
  return WL.ICONS[key] || '';
}
const aids = createAids(WL, { icon: iconFor, hint: function (key, racial, amplify) { hud.setHint(key, racial, amplify); } });

// ---------- your own action bar (the spellbook and Edit bar) ----------
// Each build keeps its own bar once you change it (setting 'bars': { build: { slots: [a key or null per slot], off:
// [keys you took off] } }). A spell the build gains later that is in neither list (the race's cooldown after a race
// change, a new spell after a sync) goes to its usual slot when that is free, else to the first free one.
function barKey(build) { return build.custom ? 'c' + hash(getSetting('buildCode')) : build.key; }
function layoutBar(build, table, race) {
  const auto = actionBarFor(build, table, race, ACTION_CODES.length, getSetting('homes'), config);
  const saved = (getSetting('bars') || {})[barKey(build)];
  if (!saved || !Array.isArray(saved.slots)) return auto;
  const off = saved.off || [];
  function usable(k) {
    if (k === 'racial') return race.racials.some(function (r) { return r.effect === 'cooldown'; });
    if (k === 'amplifyCurse') return !!(build.talents && build.talents.amplifyCurse);
    if (k === 'summon') return !!build.pet;                // getting your demon back (it can die when it takes damage)
    if (k === 'drainSoul') return !!table[k] && harvestOn(build);   // only to finish a dying add (Soul Harvesting)
    return !!table[k];
  }
  const bar = auto.map(function (x, i) { const k = saved.slots[i]; return k && usable(k) ? k : null; });
  auto.forEach(function (k, i) {
    if (!k || bar.indexOf(k) >= 0 || off.indexOf(k) >= 0 || saved.slots.indexOf(k) >= 0) return;
    const at = bar[i] === null ? i : bar.indexOf(null);
    if (at >= 0) bar[at] = k;
  });
  return bar;
}
// Soul Harvesting adds die under your Drain Soul in this fight (the Fight panel; the build needs the talent).
function harvestOn(build) { return !!(config && config.fight.soulHarvestEvery > 0 && build.talents && build.talents.soulHarvesting); }
function barOff() { const s = (getSetting('bars') || {})[barKey(character.build)]; return s && s.off ? s.off.slice() : []; }
function saveBar(bar, off) {
  const bars = Object.assign({}, getSetting('bars'));
  bars[barKey(character.build)] = { slots: bar.slice(), off: off.filter(function (k, i) { return off.indexOf(k) === i && bar.indexOf(k) < 0; }) };
  setSetting('bars', bars);
  newCharacter();
}
function swapSlots(a, b) {
  const bar = character.bar.slice();
  if (a === b || (!bar[a] && !bar[b])) return;
  const A = bar[a]; bar[a] = bar[b]; bar[b] = A;
  saveBar(bar, barOff());
}
function bookName(key) {
  if (key === 'racial') return combat.racial() ? combat.racial().name : 'Racial';
  if (key === 'amplifyCurse') return 'Amplify Curse';
  return combat.spells[key] ? combat.spells[key].name : key;
}
const spellbook = createSpellbook(WL, {
  icon: iconFor, name: bookName, tip: function (key) { return hud.tipFor(key); }, bar: function () { return character.bar; },
  // A spell from the book onto a slot: what was there leaves the bar; one already on the bar trades places.
  onPlace: function (key, slot) {
    const bar = character.bar.slice(), from = bar.indexOf(key), before = bar[slot];
    if (from === slot) return;
    const off = barOff().filter(function (k) { return k !== key; });
    bar[slot] = key;
    if (from >= 0) bar[from] = before; else if (before) off.push(before);
    saveBar(bar, off);
    hud.log(bookName(key) + ' is now on ' + hud.labelFor(keyCodes[slot]) + '.', 'proc');
  },
  onMove: function (a, b) { swapSlots(a, b); },
  onRemove: function (slot) {
    const bar = character.bar.slice(), key = bar[slot];
    if (!key) return;
    bar[slot] = null;
    saveBar(bar, barOff().concat([key]));
    hud.log(bookName(key) + ' is off the bar (it is still in the spellbook).');
  },
  onClose: function () { hud.setEditing(false); }
});
const burnAt = new THREE.Vector3();
const encounter = createEncounter(scene, { burn: function (x, z) { effects.play('burn', { at: burnAt.set(x, 0.9, z) }); } });

// A link that opens this page with the fight you have set up (and the challenge you are in).
function shareLink() {
  const custom = !!character.build.custom;
  return makeLink({ build: custom ? 'custom' : character.build.key, race: character.raceKey, dummies: getSetting('dummies'), health: getSetting('dummyHealth'),
                    fight: getSetting('fight'), latency: getSetting('latency'), buildCode: custom ? getSetting('buildCode') : '',
                    settingsCode: getSetting('settingsCode'), challenge: challenge ? challenge.share : '', gear: gearPreset() });
}

// ---------- your best per fight ----------
// A fight you set up yourself is told apart by everything that changes its numbers: build, race, dummies, how it
// ends, movement and hits, imported gear and buffs, latency. Challenges keep their own bests (per drill).
function hash(text) { let h = 2166136261; for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; } return h.toString(36); }
function fightKey() {
  const f = fightOptions(), b = character.build, code = getSetting('settingsCode'), late = Number(getSetting('latency')) || 0;
  return [b.custom ? 'c' + hash(getSetting('buildCode')) : b.key, character.raceKey, targets, f.endless ? 'e' + f.endless : f.timed ? 't' + f.seconds : 'h' + character.dummyHealth,
          f.moveEvery > 0 && f.moveDuration > 0 ? 'm' + f.moveEvery + '-' + f.moveDuration : '', f.hitEvery > 0 ? 'x' + f.hitEvery : '',
          code ? 's' + hash(code) : '', late ? 'l' + late : '',
          combat.state.precastKey ? 'p' + combat.state.precastKey : ''].concat(talentParts(f)).concat(gearTag() ? ['g' + gearTag()] : []).join('|');
}
// The Fight panel's talent options (sim v248) that are on: a part each in the names of bests (none when all are off, so
// older bests keep their names).
function talentParts(f) {
  const p = [];
  if (f.petDmgTaken > 0) p.push('pd' + f.petDmgTaken);
  if (f.fireShield) p.push('fs' + (f.tankHitEvery || 3));
  if (f.soulHarvestEvery > 0) p.push('sh' + f.soulHarvestEvery);
  return p;   // a fight opened with a precast has its own best
}
// Max Pre-BiS and Phase 1 BiS gear add a part to the names of bests, curves and history ('gmax', 'gp1'), so fights in
// one gear are never compared with ones in another; Realistic (and an imported code's own gear) keeps the names it always had.
function gearPart() { return gearTag() ? '|g' + gearTag() : ''; }
// The name your results in this fight are kept under (the progress chart in the review, the curve of your best):
// a fight you set up yourself by everything that changes its numbers, a challenge by itself, the build and the race.
function resultKey() {
  const b = character.build;
  return challenge ? 'ch:' + challenge.share + '|' + (b.custom ? 'c' + hash(getSetting('buildCode')) : b.key) + '|' + character.raceKey + gearPart() : fightKey();
}
// A fight that ran to its end goes on the list of your results in this fight: [when, DPS], the last 30 of them.
function noteResult() {
  if (fastMode) return;                                   // the test bot keeps nothing
  if (fightLogged || !combat.state.over || combat.endless) return;   // infinite health: you choose how long it lasts, so two of them do not compare
  const seconds = combat.fightSeconds(), dps = seconds > 0 ? combat.result.total / seconds : 0;
  if (!(dps > 0)) return;
  fightLogged = true;
  const all = getStore('history'), key = resultKey(), list = all[key] || (all[key] = []);
  list.push([Date.now(), Math.round(dps)]);
  if (list.length > 30) list.splice(0, list.length - 30);
  const keys = Object.keys(all), newest = function (k) { return all[k][all[k].length - 1][0]; };
  if (keys.length > 200) keys.sort(function (a, b) { return newest(a) - newest(b); }).slice(0, keys.length - 200).forEach(function (k) { delete all[k]; });
  saveStore('history');
}
// A fight that ran to its end goes on the Progress page: your share of the sim and what "What it cost you" lists,
// each kind of mistake as a share of your DPS. Waits for the sim's number (progressDue).
function noteProgressNow() {
  if (fastMode) { progressDue = false; return; }
  if (!progressDue || !combat.state.over || !simResult) return;
  progressDue = false;
  const d = reviewData(), dps = d.seconds > 0 ? combat.result.total / d.seconds : 0;
  if (!(dps > 0)) return;
  const c = costs(d), m = {};
  if (c) c.rows.forEach(function (r) { m[r.kind] = (m[r.kind] || 0) + 100 * r.dps / dps; });
  Object.keys(m).forEach(function (k) { m[k] = Math.round(m[k] * 10) / 10; });
  noteProgress({ b: character.lessonKey, n: character.build.short, r: character.raceKey, s: Math.round(d.seconds * 10) / 10, dps: Math.round(dps),
                 f: challenge ? (challenge.lesson ? 'lesson' : challenge.daily ? 'daily' : challenge.seeded ? 'seed' : 'challenge') : 'own',
                 pct: Math.round(100 * dps / simResult.dps), m: m });
}
// The name the curve of your best is kept under: the fight you set up, or the drill (whatever build you played it with,
// like the drill's best itself). A seeded fight keeps no best.
function bestKey() { return challenge ? (challenge.drill ? 'ch:' + challenge.share + gearPart() : null) : combat.endless ? null : fightKey(); }
// Keeps the damage curve of a new best (at most 150 points, 80 fights), so that later runs can race it.
function saveBestCurve() {
  const key = bestKey(), seconds = combat.fightSeconds();
  if (!key || !(seconds > 0)) return;
  const all = getStore('curves'), step = Math.max(1, Math.ceil((myCurve.length - 1) / 150)), points = [];
  for (let i = 0; i < myCurve.length; i += step) points.push(Math.round(myCurve[i]));
  all[key] = { s: Math.round(seconds * 100) / 100, d: Math.round(combat.result.total), n: step, c: points, at: Date.now() };
  const keys = Object.keys(all);
  if (keys.length > 80) keys.sort(function (a, b) { return all[a].at - all[b].at; }).slice(0, keys.length - 80).forEach(function (k) { delete all[k]; });
  saveStore('curves');
}
// What a best is kept with, so that a later version of the numbers can be told from this one: when, the sim's average for
// this very fight, and which fight that was. The sim's average only once it fits the way you opened (the precast).
function simNow() { const r = simResults[combat.state.precastKey || '']; return r && !combat.endless ? Math.round(r.dps * 10) / 10 : 0; }
function stampBest(best) { return Object.assign(best, { at: Date.now() }, simNow() ? { sim: simNow(), k: hash(resultKey() + '|' + (combat.state.precastKey || '')) } : {}); }
// Why a best no longer compares, as a key ('' when it does). own: a fight you set up yourself (its name says everything that
// changes its numbers); a challenge's best may be from another build, and then only its date says something.
function ageOf(best, own) {
  if (!best) return '';
  const same = own || (best.k && best.k === hash(resultKey() + '|' + (combat.state.precastKey || '')));
  return whyOld(best, { sim: same ? simNow() : 0, procs: own ? combat.hasItemProcs : best.g === 'p1', id: own ? '' : challenge.id });
}
// The best of the challenge that is running turned out to be old: kept with it, so its card can say so too.
function noteOldBest() {
  if (!challenge || fastMode) return;
  const name = challenge.boss ? 'bosses' : challenge.drill ? 'drills' : '', all = name ? getSetting(name) || {} : {}, mine = all[challenge.id], best = challenge.boss ? mine && mine.best : mine;
  const why = best && !best.old ? ageOf(best, false) : '';
  if (why !== 'sim') return;
  const marked = Object.assign({}, best, { old: why });
  setSetting(name, Object.assign({}, all, { [challenge.id]: challenge.boss ? Object.assign({}, mine, { best: marked }) : marked }));
  extras.refreshDrills();
}
function showBest() {
  const curveKey = bestKey(), curve = curveKey ? getStore('curves')[curveKey] || null : null;
  if (challenge) {
    const d = challenge.drill ? (getSetting('drills') || {})[challenge.id] : null;
    raceBest = d ? curve || ((d.g || '') === gearTag() ? { pace: d.dps } : null) : null;   // a best's average pace only in the same gear (d.g: 'max' / 'p1', none in Realistic Pre-BiS)
  } else {
    const mine = (getSetting('bests') || {})[fightKey()];
    raceBest = mine ? curve || { pace: mine.dps } : null;   // a best from before curves were kept: its average pace
  }
  if (challenge) {
    const b = challenge.drill ? (getSetting('drills') || {})[challenge.id] : null;
    hud.setBest(b ? b.grade + ' \u00b7 ' + b.pct + '%' : '', b ? 'Your best in this challenge: ' + b.dps.toLocaleString('en-US') + ' DPS, ' + b.pct + '% of the sim' : 'No result yet in this challenge', oldText(ageOf(b, false)));
    return;
  }
  if (combat.endless) { raceBest = null; hud.setBest('', 'A fight with infinite health keeps no best: you decide how long it lasts'); return; }
  const b = (getSetting('bests') || {})[fightKey()];
  hud.setBest(b ? b.dps.toLocaleString('en-US') + ' DPS' : '', b ? 'Your best in the fight that is set up now' + (b.pct ? ': ' + b.pct + '% of the sim' : '') : 'No result yet for the fight that is set up now', oldText(ageOf(b, true)));
}
// Once the fight is over: is this your best? Returns { record, best, previous } (null in a challenge or an empty fight).
function settleBest() {
  if (fastMode) return null;
  if (challenge || !combat.state.over || combat.endless) return null;
  const seconds = combat.fightSeconds(), dps = seconds > 0 ? combat.result.total / seconds : 0;
  if (!(dps > 0)) return null;
  const pct = simResult ? Math.round(100 * dps / simResult.dps) : 0;
  if (fightBest) {
    if (fightBest.record && !fightBest.best.pct && pct) {  // the sim's number came in after the fight ended
      fightBest.best.pct = pct;
      stampBest(fightBest.best);
      const all = Object.assign({}, getSetting('bests'));
      all[fightKey()] = fightBest.best;
      setSetting('bests', all);
      showBest();
    }
    fightBest.old = oldText(ageOf(fightBest.record ? fightBest.previous : fightBest.best, true));   // the sim's number may have come in since
    return fightBest;
  }
  const all = Object.assign({}, getSetting('bests')), key = fightKey(), old = all[key] || null, mine = stampBest({ dps: Math.round(dps), pct: pct });
  if (!old || mine.dps > old.dps) {
    all[key] = mine;
    const keys = Object.keys(all);
    if (keys.length > 300) keys.sort(function (a, b) { return all[a].at - all[b].at; }).slice(0, keys.length - 300).forEach(function (k) { delete all[k]; });
    setSetting('bests', all);
    saveBestCurve();
    fightBest = { record: true, best: mine, previous: old, old: oldText(ageOf(old, true)) };
  } else fightBest = { record: false, best: old, previous: null, old: oldText(ageOf(old, true)) };
  showBest();
  return fightBest;
}

const panels = createPanels({
  onFight: function (options) {
    touch.closeMenu();
    leaveChallenge();
    setSetting('fight', options);
    hud.closePanels();
    newCharacter();
    hud.log(options.endless ? 'The dummies have infinite health' + (options.endless === 'execute' ? ' and stand in execute range all the time' : '') + '. You end the fight yourself: "Review the fight" reads "End the fight and review" while it runs.'
      : options.timed ? 'Timed fight: ' + options.seconds + ' s.' : 'The fight ends when the dummies are dead.', 'proc');
    if (config.fight.moveEvery) hud.log('You have to move every ' + config.fight.moveEvery + ' s for ' + config.fight.moveDuration + ' s.');
    if (config.fight.hitEvery) hud.log('You take a hit every ' + config.fight.hitEvery + ' s.');
    if (config.fight.petDmgTaken) hud.log('Your demon takes ' + config.fight.petDmgTaken + ' damage a second.');
    if (config.fight.fireShield) hud.log('Your Imp\'s Fire Shield is on the tank, hit every ' + config.fight.tankHitEvery + ' s' + (character.build.pet === 'imp' ? '.' : ' (this build has no Imp out).'));
    if (config.fight.soulHarvestEvery) hud.log('An add dies under your Drain Soul every ' + config.fight.soulHarvestEvery + ' s' + (character.build.talents && character.build.talents.soulHarvesting ? '.' : ' (this build has no Soul Harvesting).'));
  },
  // Codes from the DPS sim: a build (WFB1:...) and / or settings (WFS1:...). Empty = remove.
  // link: a share link of the DPS sim instead (...#share=code) - it carries settings and maybe a build and a race.
  // It is turned into the two codes (and the race is set), then everything goes on as if they had been pasted.
  onImport: function (buildCode, settingsCode, link, first) {
    if (link) {
      const typed = { build: buildCode, settings: settingsCode }, self = this;
      const fail = function (text) { panels.setImport(typed.build, typed.settings, ['Share link: ' + text], true, link); };
      if (!WL.decodeShare) { fail('this copy of the sim cannot read share links.'); return; }
      WL.decodeShare(WL.shareFromHash(link) || link).then(function (p) {
        const cfg = WL.pageDefaultConfig(), unknown = WL.applySettings(cfg, p.s || WL.settingsMerge(p.d)), said = ['its settings'];
        let build = typed.build;
        if (typeof p.b === 'string') {
          if (WL.BUILDS.some(function (b) { return b.key === p.b; })) { setSetting('build', p.b); build = ''; said.push('the build ' + WL.BUILDS.filter(function (b) { return b.key === p.b; })[0].short); }
          else said.push('a build that is not among the ready builds here (left out)');
        } else if (p.b && typeof p.b === 'object') { build = WL.BUILD_CODE_PREFIX + btoa(unescape(encodeURIComponent(JSON.stringify(p.b)))); said.push('a build of its own'); }
        if (p.r && WL.RACES[p.r] && WL.RACE_KEYS.indexOf(p.r) >= 0) { setSetting('race', p.r); said.push('the race ' + WL.RACES[p.r].name); }
        const lines = ['Share link read: ' + said.join(', ') + '.'];
        if (unknown.length) lines.push('Ignored (not in this copy of the sim): ' + unknown.join(', ') + '.');
        if (p.d && p.f !== WL.defaultsMark()) lines.push('The link was made with another version of the sim: settings that were at their default then are at the defaults of this copy.');
        self.onImport(build, WL.encodeSettings(cfg), '', lines);
      }, function (e) { fail(e.message); });
      return;
    }
    const lines = first || [];
    let bad = false, settingsInfo = null, codeGear = null;
    if (settingsCode) {
      try {
        const decoded = WL.decodeSettings(settingsCode);
        settingsInfo = WL.describeSettings(decoded);
        codeGear = decoded.gm === 'p1Bis' || decoded.gm === 'preBis' || decoded.gm === 'maxBis' ? decoded.gm : null;   // a code made with one of the sim's three gear presets sets the gear choice
      }
      catch (e) { lines.push('Settings: ' + e.message + '.'); bad = true; settingsCode = getSetting('settingsCode'); }
    }
    const before = getSetting('buildCode');
    setSetting('buildCode', buildCode);
    const problems = readCustomBuild();
    if (problems.length) {
      lines.push('Build not imported: ' + problems.slice(0, 3).join('; ') + '.');
      bad = true;
      setSetting('buildCode', before);
      readCustomBuild();
    } else if (buildCode) {
      lines.push('Build imported: ' + customBuild.short + '.');
      if (customBuild.migrated) lines.push(customBuild.migrated.join('; ') + '.');   // a talent a Forever patch removed (Malediction)
      setSetting('build', 'custom');
    }
    else if (getSetting('build') === 'custom') setSetting('build', null);
    setSetting('settingsCode', settingsCode);
    if (codeGear) setSetting('gearPreset', codeGear);
    newCharacter();
    if (settingsInfo) lines.push('Settings imported: ' + settingsInfo.replace(/ · \d+ s · \d+ fights$/, '') + '.');
    if (settingsCode && codeGear) lines.push('Gear: ' + gearName(codeGear) + ', as in the code (the gear choice under Your character in the bar on the right changes it).');
    else if (settingsCode && gearCustom) lines.push('Gear: the items of the code itself. The gear choice under Your character is not in use while this code is imported.');
    if (codePrecast) lines.push('The precast in the code (' + codePrecast + ') is not taken over: here you precast by starting the cast yourself before the fight, and the sim average then does the same.');
    if (leftOut.length) lines.push('Not playable here yet, so switched off (also for the sim average): ' + leftOut.join(', ') + '.');
    if (!buildCode && !settingsCode) lines.push('Nothing imported: the ready builds with the default gear and buffs.');
    panels.setImport(getSetting('buildCode'), getSetting('settingsCode'), lines, bad);
  },
  onReview: function () { reviewOrEnd(); }
});

// What a finished drill or seeded fight comes to: its grade against the sim, and a line to pass on.
function challengeResult() {
  if (!challenge || !combat.state.over || !simResult) return challenge ? { name: challenge.name, waiting: true, lesson: !!challenge.lesson } : null;
  if (challengeOut) return challengeOut;
  const seconds = combat.fightSeconds(), dps = seconds > 0 ? combat.result.total / seconds : 0, pct = Math.round(100 * dps / simResult.dps);
  const out = { name: challenge.name, grade: diedOf ? 'D' : gradeFor(pct), pct: pct, dps: dps };   // dying in a boss fight is never better than a D
  out.line = 'Forever Warlocking · ' + challenge.name + ' · ' + character.build.short + ' · ' + WL.RACES[character.raceKey].name + ' · ' +
    Math.round(dps).toLocaleString('en-US') + ' DPS · ' + pct + '% of the sim (' + out.grade + ')' + (gearTag() ? ' · ' + gearName(config.gearMode) : '');
  if (challenge.drill) {
    const all = Object.assign({}, getSetting('drills')), old = all[challenge.id];
    if (!old || pct > old.pct) { all[challenge.id] = stampBest(Object.assign({ grade: out.grade, pct: pct, dps: Math.round(dps) }, gearTag() ? { g: gearTag() } : {})); setSetting('drills', all); out.record = true; extras.refreshDrills(); saveBestCurve(); }
    out.best = all[challenge.id];
    out.old = out.record ? '' : oldText(ageOf(out.best, false));
    showBest();
  }
  // A lesson: its checks decide whether it is passed (and the next one opens).
  if (challenge.lesson) {
    const verdict = judgeLesson(challenge.lesson, { res: combat.result, seconds: seconds, sim: simResult, procs: procSummary(), targets: targets });
    if (verdict.waiting) return { name: challenge.name, waiting: true, lesson: true };
    const lesson = challenge, next = verdict.passed ? extras.nextLesson(lesson) : null;
    if (verdict.passed) extras.lessonPassed(lesson);
    out.lesson = { passed: verdict.passed, rows: verdict.rows,
                   again: function () { extras.startLesson(lesson); }, next: next ? function () { extras.startLesson(next); } : null, list: function () { extras.openLessons(); } };
  }
  const daily = challenge.daily ? extras.recordDaily(challenge, out) : null;   // today's fight: your result of the day and your streak
  // A boss fight you did not survive: when and of what (the DPS is over the time you lived).
  const died = diedOf ? 'You died after ' + Math.floor(diedOf.at / 60) + ':' + String(Math.floor(diedOf.at % 60)).padStart(2, '0') + (diedOf.what ? ' (' + diedOf.what + ')' : '') + '. Your DPS is over the time you were alive.' : null;
  out.notes = [died, encounter.notes(), challenge.procs ? procNotes() : null, daily].filter(Boolean);
  if (challenge.boss) {                                    // a boss fight: your best, and maybe a reward
    noteBossResult(pct, dps, out.grade).forEach(function (name) {
      out.notes.push('A reward is yours: ' + name + '. Choose it under Rewards in the Bosses window.');
      hud.log('Reward earned: ' + name + '!', 'crit');
    });
  }
  const robes = challenge.drill ? extras.newRobes() : [];   // a grade may have earned you a robe
  if (robes.length) {
    out.notes.push((robes.length === 1 ? 'A new robe is yours: ' : 'New robes are yours: ') + robes.join(', ') + '. Put it on in the Challenges window.');
    hud.log((robes.length === 1 ? 'New robe earned: ' : 'New robes earned: ') + robes.join(', ') + '.', 'crit');
  }
  out.link = shareLink();
  challengeOut = out;
  return out;
}
// Your procs in numbers (for the lessons): how many came, how many you used, how fast on average, how many were wasted.
function procSummary() {
  const used = procLog.list.filter(function (p) { return p.after != null; }), open = procLog.open;
  const late = open && combat.state.t - open.at > 10 ? 1 : 0;
  return { all: procLog.list.length + (open ? 1 : 0), used: used.length, lost: procLog.list.length - used.length + late,
           mean: used.length ? used.reduce(function (sum, p) { return sum + p.after; }, 0) / used.length : 0 };
}
// What became of your procs, for the review of the "Proc watch" drill.
function procNotes() {
  const used = procLog.list.filter(function (p) { return p.after != null; }), open = procLog.open;
  const late = open && combat.state.t - open.at > 10 ? 1 : 0, lost = procLog.list.length - used.length + late, all = procLog.list.length + (open ? 1 : 0);
  if (!all) return 'Procs: none came in this fight (Shadow Trance and Decimation; not every build has one).';
  const mean = used.reduce(function (sum, p) { return sum + p.after; }, 0) / Math.max(1, used.length), slow = used.reduce(function (m, p) { return Math.max(m, p.after); }, 0);
  return 'Procs: ' + all + '. ' + (used.length ? 'You used ' + used.length + ', after ' + mean.toFixed(1) + ' s on average (slowest ' + slow.toFixed(1) + ' s)' : 'You used none') +
    (lost ? '; ' + lost + ' ran out or ' + (lost === 1 ? 'was' : 'were') + ' overwritten unused' : '') + (open && !late ? '; one was still up at the end' : '') + '.';
}
// The fight that is set up, in a few words (for the result picture).
function fightWords() {
  if (challenge) return (challenge.boss ? 'Boss: ' : challenge.encounter ? 'Encounter: ' : challenge.drill ? 'Drill: ' : '') + challenge.name;
  const f = fightOptions();
  return (targets === 1 ? '1 dummy' : targets + ' dummies') + '  \u00b7  ' + (f.endless ? 'infinite health' + (f.endless === 'execute' ? ', execute range' : '') : f.timed ? f.seconds + ' s' : character.dummyHealth.toLocaleString('en-US') + ' health' + (targets > 1 ? ' each' : '')) +
    (f.moveEvery > 0 && f.moveDuration > 0 ? '  \u00b7  moving ' + f.moveDuration + ' s every ' + f.moveEvery + ' s' : '') + (f.hitEvery > 0 ? '  \u00b7  a hit every ' + f.hitEvery + ' s' : '');
}
const CARD_NAMES = { 'pet:firebolt': 'Firebolt', 'pet:lashOfPain': 'Lash of Pain', 'pet:melee': 'Pet melee',
                     'pet:brand': 'Demonic Brand', touchOfTheGrave: 'Touch of the Grave' };
const CARD_ICONS = { 'pet:firebolt': 'firebolt', 'pet:lashOfPain': 'lashOfPain', 'pet:brand': 'searingPain' };
// The result of the fight as a picture: how = 'copy' (onto the clipboard) or 'save' (as a file). The button says how it went.
function resultPicture(how, button) {
  const seconds = combat.fightSeconds(), res = combat.result, sums = {}, drill = challengeOut;
  Object.keys(res.bySpell).forEach(function (k) { const base = k.replace(/^x\d+:/, ''); if (res.bySpell[k].dmg > 0) sums[base] = (sums[base] || 0) + res.bySpell[k].dmg; });
  const spells = Object.keys(sums).sort(function (a, b) { return sums[b] - sums[a]; }).slice(0, 3).map(function (k) {
    const pet = k.indexOf('pet:') === 0;
    const tr = /^trinket:(\d+)$/.exec(k), trFx = tr && ((WL.TRINKET_FX && WL.TRINKET_FX[tr[1]]) || (WL.ITEM_FX && WL.ITEM_FX[tr[1]])), trName = trFx ? trFx.name : null;   // a trinket's own hits
    return { name: combat.spells[k] ? combat.spells[k].name : CARD_NAMES[k] || trName || k, pct: 100 * sums[k] / res.total,
             icon: WL.ICONS[CARD_ICONS[k]] || (pet ? WL.ICONS['pet_' + character.build.pet] : iconFor(k)) || '' };
  });
  const say = function (text) { sayOn(button, text); };
  makeCard({ name: getName('warlock'), build: character.build.short, race: WL.RACES[character.raceKey].name, raceIcon: WL.ICONS['race_' + character.raceKey] || '',
             fight: fightWords(), dps: seconds > 0 ? res.total / seconds : 0, seconds: seconds, simDps: simResult ? simResult.dps : 0,
             grade: drill && drill.grade ? drill.grade : '', curve: myCurve.slice(), simCurve: simResult && simResult.curve ? simResult.curve : null, spells: spells,
             site: window.location.host + window.location.pathname.replace(/\/$/, '') }).then(function (canvas) {
    const file = 'forever-warlocking-' + Math.round(seconds > 0 ? res.total / seconds : 0) + '-dps.png';
    if (how === 'save') { saveCard(canvas, file); say('Saved'); return; }
    copyCard(canvas).then(function (ok) { if (ok) say('Copied'); else { saveCard(canvas, file); say('Saved as a file instead'); } });
  });
}
// "Review the fight": a running fight with infinite health is ended by it. The sim is then asked what it had done by
// that second, so that the review compares like with like (its numbers come in a moment later).
function reviewOrEnd() {
  if (!combat.endless || combat.state.over) { showReview(); return; }
  combat.update(fightClock, ctx);
  const seconds = combat.fightSeconds();
  if (!(seconds > 0)) { hud.showError('Nothing to review yet: fight first'); return; }
  askSimAverage(seconds);
  combat.stop();
  showReview();
}
// What the review shows (and what "What it cost you" is worked out from).
function reviewData() {
  return {
    record: recorder.data(), icon: iconFor, racialName: character.racial ? character.racial.name : '', sameDice: !!(challenge && challenge.seeded),
    health: { min: combat.state.minHealth, max: character.stats.maxHealth },
    seconds: combat.fightSeconds(), result: combat.result, sim: simResult, spells: combat.spells, targets: targets,
    table: combat.table, gcd: combat.gcd(), pull: pullInfo, precast: combat.state.precastKey, over: combat.state.over,
    mana: { curve: manaCurve, max: character.stats.maxMana, end: manaEnd != null ? manaEnd : combat.state.mana, gain: combat.tapGain(),
            tapHealth: combat.tapHp(),
            rule: WL.expandGroups(character.build).indexOf('lifeTapNeed') >= 0 && WL.actionLabel ? WL.actionLabel(character.build, 'lifeTapNeed') : '' },
    timed: combat.timed || combat.endless, endless: character.endless, hasPet: !!combat.pet, petName: hud.petName(), dummyName: hud.dummyName
  };
}
function showReview() {
  if (!combat || combat.fightSeconds() <= 0) { hud.showError('Nothing to review yet: fight first'); return; }
  const d = reviewData();
  reviewDue = null;
  panels.showReview(Object.assign(d, {
    picture: resultPicture, replay: combat.state.over && replay.has() ? startReplay : null,
    curve: myCurve, challenge: challengeResult(), copy: extras.copy, best: settleBest(),
    history: { list: (getStore('history')[resultKey()] || []).slice(), counted: fightLogged },
    opener: aids.openerResult(simResult, d.record), log: hud.fightLog()
  }));
}

// ---------- the fight history: your last fights, to open again later (js/fights.js) ----------
// What the fight was, in a few words: a challenge by its name, your own fight by its dummies, length or health and options.
function fightTitle() {
  if (challenge) return challenge.name + (gearTag() ? ', ' + gearName(config.gearMode) : '');
  const f = fightOptions(), parts = [targets + (targets === 1 ? ' dummy' : ' dummies')];
  parts.push(f.endless ? (f.endless === 'execute' ? 'infinite health in execute range' : 'infinite health')
    : f.timed ? Math.round(f.seconds) + ' s' : Number(getSetting('dummyHealth') || 0).toLocaleString('en-US') + ' health');
  if (f.moveEvery > 0) parts.push('moving ' + f.moveDuration + ' s every ' + f.moveEvery + ' s');
  if (f.hitEvery > 0) parts.push('a hit every ' + f.hitEvery + ' s');
  if (f.petDmgTaken > 0) parts.push('demon takes ' + f.petDmgTaken + ' a second');
  if (f.fireShield) parts.push('Fire Shield on the tank');
  if (f.soulHarvestEvery > 0) parts.push('an add every ' + f.soulHarvestEvery + ' s');
  if (gearTag()) parts.push(gearName(config.gearMode));
  return parts.join(', ');
}
// Keeps the fight that just ended: once the sim's number is in, or without it when the fight is left before (force).
function saveHistory(force) {
  if (fastMode) { historyDue = false; return; }           // the test bot's fights are not kept
  if (!historyDue || !combat || !combat.state.over || !(combat.fightSeconds() > 0)) return;
  if (!simResult && !force) return;
  historyDue = false;
  const d = reviewData(), seconds = d.seconds, dps = combat.result.total / seconds, names = [1, 2, 3].map(function (i) { return hud.dummyName(i); });
  // Left for another challenge (or a preset, another dummy health ...), those are set already: the fight keeps its own
  // name, and its own challenge without a grade (the sim's number never came).
  const was = ended || { title: fightTitle(), challenge: challenge }, own = was.challenge;
  const c = own === challenge ? challengeResult() : own ? { name: own.name, waiting: true, lesson: !!own.lesson } : null;
  d.sameDice = !!(own && own.seeded);
  const review = Object.assign({}, d, { curve: myCurve.slice(), opener: aids.openerResult(simResult, d.record), challenge: c ? Object.assign({}, c, { link: null, lesson: c.lesson ? { passed: c.lesson.passed, rows: c.lesson.rows } : null }) : null });
  delete review.icon; delete review.dummyName;
  let plain = null;
  try { plain = JSON.parse(JSON.stringify(review)); } catch (e) { return; }   // functions and the like fall away
  saveFight({ at: Date.now(), title: was.title, build: character.build.short, race: WL.RACES[character.raceKey].name, racial: d.racialName,
              dps: Math.round(dps), simDps: simResult ? Math.round(simResult.dps) : 0, seconds: Math.round(seconds * 10) / 10,
              names: names, review: plain, log: hud.fightLog() }).catch(function () { /* this browser keeps nothing: the History window says so */ });
}
// Opens a kept fight in the review window, as it was (without the parts that only make sense right after it).
function openStoredFight(f) {
  const r = f.review;
  reviewDue = null;
  panels.showReview(Object.assign({}, r, {
    icon: function (key) { return key === 'racial' ? WL.ICONS[RACIAL_ICON[f.racial]] || '' : key === 'amplifyCurse' ? WL.ICONS.talent_amplifyCurse || '' : WL.ICONS[key] || ''; },
    dummyName: function (i) { return f.names[i - 1] || 'Dummy ' + i; }, copy: extras.copy, picture: null, replay: null, best: null, history: null,
    log: f.log, stored: { at: f.at, title: f.title, build: f.build, race: f.race }
  }));
}

// The DPS sim's average for this character on these dummies, worked out on another processor core.
let simWorker = null, simBroken = false, simJob = 0, reviewEnds = false;
// The spells of this character that can be cast before the fight so that they land as it begins.
function precastChoices() {
  return (WL.PRECAST_SPELLS || []).concat('shadowBoltMax').filter(function (k) { return character.bar.indexOf(k) >= 0 && combat.table[k] && combat.table[k].cast > 0; });
}
// Shows the sim's numbers that fit the fight: with the precast you opened with, or without one.
function useSimResult() {
  const next = simResults[(combat && combat.state.precastKey) || ''] || simResults[''] || null;
  if (next === simResult) return;
  simResult = next;
  hud.setSimAverage(next);
  noteOldBest();
  showBest();                                              // the sim's number tells whether your best is from other numbers
  noteProgressNow();                                       // a fight that ended before the sim's number was in
  saveHistory(false);
  if (panels.reviewOpen() && !panels.reviewStored() && combat.fightSeconds() > 0) showReview();   // the review was waiting for these numbers
}
// A fight with infinite health: while it runs, the sim's ten-minute fight on such dummies is what you are measured
// against; ended (seconds = how long yours lasted), what the sim had done by that second of such a long fight (the
// worker cuts it there: neither of you knew when the fight would end). The sim's health falls with time, so "never
// in execute range" is an execute threshold of 0 for it, and "always" one above 100.
const ENDLESS_SIM = 600;
let simEnded = false;                                      // the sim's numbers are for a fight you ended, not for the next one
function askSimAverage(seconds) {
  simResult = null; simResults = {};
  simEnded = seconds > 0;
  hud.setSimAverage(null);
  try {
    // A worker that failed at something still finishes what else it was asked, but the next question gets a new one.
    if (simBroken && simWorker) { simWorker.terminate(); simWorker = null; }
    if (!simWorker) {
      simBroken = false;
      simWorker = new Worker('js/sim-worker.js' + new URL(import.meta.url).search);   // the same version as this file
      simWorker.onmessage = function (e) {
        if (e.data.id !== simJob) return;
        simResults[e.data.precast || ''] = e.data;
        useSimResult();
      };
      simWorker.onerror = function () { simBroken = true; };
    }
    const fight = fightOptions(), simConfig = clone(config);
    if (challenge && challenge.sim) Object.assign(simConfig.fight, challenge.sim);   // an encounter: the even fight the sim plays instead
    if (fight.endless) simConfig.fight.executePct = fight.endless === 'execute' ? 101 : 0;
    // The worker drops every job with an older id than the newest one it hears of, also one it is in the middle of.
    const job = { id: ++simJob, build: clone(character.build), race: character.raceKey, config: simConfig, targets: (challenge && challenge.simTargets) || targets,
                  health: (challenge && challenge.simHealth) || character.dummyHealth * targets, timed: fight.timed || !!fight.endless,
                  seconds: fight.endless ? (simEnded ? Math.max(ENDLESS_SIM, Math.ceil(seconds) + 120) : ENDLESS_SIM) : fight.seconds, cut: simEnded ? seconds : 0,
                  seed: challenge && challenge.seeded ? challenge.seed : null, precast: '' };
    if (simEnded) { simWorker.postMessage(Object.assign(job, { precast: combat.state.precastKey || '' })); return; }   // the fight is over: only the way you opened it
    simWorker.postMessage(job);
    // Then the same fight opened with each spell you could precast, so the right numbers are ready when you do.
    precastChoices().forEach(function (k) { simWorker.postMessage(Object.assign({}, job, { precast: k })); });
  } catch (e) {
    simWorker = null;                                     // no workers here: the meter just keeps showing a dash
  }
}

// What you see when something happens. A spell that flies is drawn as a bolt: its number and the dummy's flinch
// wait until the bolt arrives (the damage itself is already counted, exactly as the rules say).
const boltsAt = new Array(41).fill(0), deathWaiting = new Array(41).fill(false);
const spot = new THREE.Vector3(), staffAt = new THREE.Vector3();
// Which sound a spell makes when it takes hold of the target (a DoT, a curse). Damage over time itself is silent.
const APPLY_SOUND = { corruption: 'rot', siphonLife: 'rot', curseOfElements: 'curse', curseOfExhaustion: 'curse', baneOfAgony: 'curse', baneOfDoom: 'curse', baneOfHavoc: 'curse' };
function hitSound(e) {
  if (e.pet) { sound.play('petHit'); return; }
  sound.play(e.key === 'immolate' ? 'ignite' : e.school === 'fire' ? 'hitFire' : 'hitShadow');
  if (e.crit) sound.play('big');
}
// What a cast or channel sounds like while it lasts.
function castSound(key) {
  const spell = combat.spells[key];
  return !spell ? 'shadow' : spell.school === 'fire' ? 'fire' : spell.leech || key === 'healthFunnel' ? 'drain' : 'shadow';
}
function onCombatEvent(e) {
  if (e.type === 'precast') {                              // you opened with a precast (key), or it was stopped after the pull (null)
    useSimResult();
    showBest();
    if (e.key) hud.log('Precast: ' + combat.spells[e.key].name + '. The sim is measured with ' + (e.key === 'shadowBolt' && WL.expandGroups(character.build).indexOf('shadowBoltMax') >= 0 ? 'a precast of the highest rank.' : 'the same precast.'), 'proc');   // sim v289 (WL.precastOf)
    return;
  }
  if (e.type === 'injured' || e.type === 'healed') { recorder.event(e, combat); return; }   // a boss fight hurts you; its healers heal you (js/boss.js logs it)
  if (e.type === 'spawn' && bossOn) { boltsAt[e.target] = 0; deathWaiting[e.target] = false; return; }   // the boss's adds come in by themselves
  if (e.type === 'death' && e.died) { diedOf = { at: combat.fightSeconds(), what: e.what || '' }; sound.play('fizzle'); }
  if (e.type === 'spawn') {                                // an add joins the fight (a scripted fight)
    dummies[e.target].setDead(false);
    boltsAt[e.target] = 0; deathWaiting[e.target] = false;
    setColliders();
    effects.ring(spot.set(SPOTS[e.target].x, 0.1, SPOTS[e.target].z), 0xb98aff, 0.4, 3.2, 0.7, false);
    sound.play('warn');
    hud.log(hud.dummyName(e.target) + ' joins the fight.', 'proc');
    return;
  }
  if (e.type === 'proc' && (e.name === 'shadowTrance' || e.name === 'decimation')) {
    if (procLog.open) procLog.list.push({ name: procLog.open.name });      // the one before was never used
    procLog.open = { name: e.name, at: combat.state.t };
  } else if (e.type === 'cast' && procLog.open) {
    const o = procLog.open, fits = o.name === 'shadowTrance' ? WL.isShadowBolt(e.key) && !(e.castTime > 0) : e.key === 'soulFire';
    if (fits) {
      const after = combat.state.t - o.at;
      procLog.list.push(after <= 10.05 ? { name: o.name, after: after } : { name: o.name });
      procLog.open = null;
    }
  }
  if (e.amount > 0 && (e.type === 'hit' || e.type === 'tick' || e.type === 'havoc')) {
    let second = Math.floor(combat.fightSeconds()) + 1;
    if (combat.timed) second = Math.min(second, Math.max(1, Math.ceil(combat.duration)));   // what lands as the time runs out belongs to the last second (as the sim's curve has it)
    while (myCurve.length <= second) myCurve.push(myCurve[myCurve.length - 1]);
    myCurve[second] += e.amount;
  }
  extras.event(e, combat);
  recorder.event(e, combat);
  if (combat.state.fightStart !== null) replay.event(combat.fightSeconds(), e);
  showLooks(e, false);
  if (e.type === 'death' && e.last) {
    manaEnd = combat.state.mana;                           // what you had left: it keeps regenerating after the fight
    ended = { title: fightTitle(), challenge: challenge };
    sampleReplay(true);
    noteResult();
    progressDue = !combat.endless;
    noteProgressNow();
    historyDue = true;
    saveHistory(false);
    const fight = combat, mine = settleBest(), drill = challengeResult();
    const better = (mine && mine.record && mine.previous) || (drill && drill.record);
    window.setTimeout(function () { if (combat === fight && combat.state.over) sound.play(better ? 'best' : 'fightEnd'); }, 500);
    if (!e.stopped) window.setTimeout(function () { reviewByItself(fight); }, 1200);   // ended by you: it is open already
  }
}
// The review opens by itself after a fight - but it does not push away a window you have opened since: it waits until
// that one is closed.
function reviewByItself(fight) {
  reviewDue = null;
  if (combat !== fight || !combat.state.over || replay.state.active) return;
  if (openWindow() && (!panels.reviewOpen() || panels.reviewStored())) { reviewDue = fight; return; }
  showReview();
}

// Shadow Trance and Decimation, made hard to miss (a switch): a word at the top, a chime, a strong glow on the button.
const ALERTS = { shadowTrance: 'Shadow Trance: Shadow Bolt is instant', decimation: 'Decimation: Soul Fire is fast and free' };
let alertTimer = 0;
function procAlert(name) {
  if (!ALERTS[name] || !extras.show().alerts) return false;
  const box = document.getElementById('procAlert');
  box.textContent = ALERTS[name];
  box.classList.remove('show'); void box.offsetWidth; box.classList.add('show');
  window.clearTimeout(alertTimer);
  alertTimer = window.setTimeout(function () { box.classList.remove('show'); }, 1800);
  return true;
}

// What you see and hear when something happens. again: the replay plays it once more (no log lines, no casting
// hum; the dummies fall as its record says).
function showLooks(e, again) {
  if (e.type === 'bossfx') { if (again) bossFight.playFx(e.fx); return; }   // a boss fight's looks, watched again
  const ti = e.target || (again ? 1 : combat.state.target), dummy = dummies[ti], anchor = PET_EVENTS[e.type] ? petAnchor : anchors[ti];
  const fx = SPELL_FX[e.key], lands = e.type === 'hit' || e.type === 'miss';
  // Extra damage that comes with the pet's own hit (Brand), or from the tank's Fire Shield: no strike, no second sound.
  const rides = e.key === 'pet:brand' || e.key === 'pet:fireShield';
  if (PET_EVENTS[e.type]) { petLooks(e, again); return; }
  if (e.type === 'harvest' && !again) { effects.ring(spot.set(controls.player.x, 0.1, controls.player.z), 0x8dff9a, 0.3, 1.8, 0.5, false); sound.play('proc'); }
  if (e.pet && lands && !rides) pet.strike();

  // Sounds.
  if (e.type === 'cast') {
    if (e.key === 'lifeTap') sound.play('lifeTap');
    else if ((e.castTime > 0 || e.channel) && !again) {    // it sounds for as long as it lasts
      sound.casting(castSound(e.key), e.channel || e.castTime);
      humming = true;
    }
  } else if (e.type === 'fail') sound.play('error');
  else if (e.type === 'interrupt') { castStopped = true; if (e.reason === 'moving' || e.reason === 'cancelled' || e.reason === 'health') sound.play('fizzle'); }
  else if (e.type === 'apply') sound.play(APPLY_SOUND[e.key]);
  else if (e.type === 'proc') sound.play(!again && procAlert(e.name) ? 'alert' : 'proc');
  else if (e.type === 'pushback') sound.play('pushback');
  else if (e.type === 'death') sound.play('death');
  else if (e.type === 'miss' && !e.pet) sound.play('miss');
  else if (e.type === 'hit' && e.pet && !(fx && fx.bolt)) { if (!rides) sound.play('pet'); }
  else if (e.type === 'hit' && !e.pet && !(fx && fx.bolt)) hitSound(e);
  if (lands && fx && fx.bolt && !e.pet) sound.play(fx.bolt.style === 'fire' ? 'boltFire' : 'boltShadow');

  // Where your staff's crystal is right now (life drawn from the target flows back to it).
  warlock.orbPosition(staffAt);
  const where = { at: dummy.chestAt, caster: staffAt, color: fx && fx.color, crit: !!e.crit && e.type === 'hit' };
  // An instant spell: the staff arm is thrust forward, and a line of light runs to the target (unless it flies as a bolt).
  const instant = (e.type === 'cast' && !(e.castTime > 0) && !e.channel && e.key !== 'lifeTap') || (e.type === 'apply' && e.key === 'baneOfHavoc');
  if (instant) {
    warlock.release();
    // Drain Soul on a dying add (Soul Harvesting) and a summon have no dummy to reach for.
    if (!(fx && fx.bolt) && !e.harvest && e.key !== 'summon' && combat.spells[e.key] && !combat.spells[e.key].aoe) effects.streak(staffAt, dummy.chestAt, fx ? fx.cast : 0xffffff);
  }

  if (lands && fx && fx.bolt) {
    if (!again) hud.event(e, anchor, true);
    if (e.pet) spot.set(pet.state.x, 0.65, pet.state.z); else spot.copy(staffAt);
    boltsAt[ti]++;
    effects.bolt(spot, dummy.chestAt, fx.bolt, function () {
      boltsAt[ti]--;
      if (e.type === 'hit') { warlock.orbPosition(staffAt); effects.play(fx.land, where); effects.play('straw', { at: dummy.chestAt, many: !!e.crit }); dummy.hit(e.pet ? 0.5 : e.crit ? 1.6 : 1); hitSound(e); }
      hud.floatFor(e, anchor);
      if (deathWaiting[ti] && boltsAt[ti] === 0) { deathWaiting[ti] = false; dummy.setDead(true); effects.play('death', where); }
    });
    return;
  }

  if (!again) hud.event(e, anchor);
  else if (e.type === 'hit' || e.type === 'tick' || e.type === 'miss') hud.floatFor(e, anchor);
  if (e.type === 'hit') {
    dummy.hit(e.pet ? 0.5 : e.crit ? 1.6 : 1);
    if (fx && fx.land) effects.play(fx.land, where);
    effects.play('straw', { at: dummy.chestAt, many: !!e.crit });
  } else if (e.type === 'tick') {
    dummy.hit(0.25);
    if (fx && fx.tick) effects.play(fx.tick, where);
  } else if (e.type === 'havoc') {
    dummy.hit(0.2);
    effects.play('brand', where);
  } else if (e.type === 'apply') {
    if (fx && fx.apply) effects.play(fx.apply, where);
  } else if (e.type === 'mana' && e.source === 'Life Tap') {
    effects.play('lifeTap', { caster: spot.set(controls.player.x, 1.2 * warlock.size, controls.player.z) });
  } else if (e.type === 'death') {
    if (again) { if (!e.timed) { if (bossOn && ti > 1) effects.ring(spot.set(dummy.chestAt.x, 0.1, dummy.chestAt.z), 0xff8a5a, 0.3, 2.2, 0.5, false); else effects.play('death', where); } }
    else if (!e.timed && bossOn && ti > 1) { dummy.setDead(true); effects.ring(spot.set(dummy.chestAt.x, 0.1, dummy.chestAt.z), 0xff8a5a, 0.3, 2.2, 0.5, false); }   // a whelp or the Warder falls
    else if (!e.timed) { if (boltsAt[ti] > 0) deathWaiting[ti] = true; else { dummy.setDead(true); effects.play('death', where); } }
  }
}

// Your demon's own events (sim v248: it takes damage, dies, is healed and summoned): shown on the demon, not a dummy.
const PET_EVENTS = { petHurt: 1, petHeal: 1, petDeath: 1, summon: 1 };
const petAnchor = { x: 0, y: 0, visible: false };          // your demon's head on screen (its heals float there)
const petChest = new THREE.Vector3();
function petModelKind(key) { return key === 'imp' ? 'imp' : key ? 'succubus' : null; }   // other demons borrow the Succubus's shape
function petLooks(e, again) {
  petChest.set(pet.state.x, 0.9, pet.state.z);
  if (!again) hud.event(e, petAnchor);
  else if (e.type === 'petHeal' && e.src === 'funnel') hud.floatFor({ type: 'heal', amount: e.amount }, petAnchor);
  if (e.type === 'petHeal' && e.src === 'funnel') { warlock.orbPosition(staffAt); effects.play('leech', { at: staffAt, caster: petChest }); }
  else if (e.type === 'petDeath') { effects.ring(spot.set(pet.state.x, 0.1, pet.state.z), 0xb98aff, 0.3, 2.2, 0.5, false); sound.play('fizzle'); }
  else if (e.type === 'summon') {                         // it comes back at your side
    const p = controls.player;
    effects.ring(spot.set(p.x, 0.1, p.z), 0xb98aff, 0.4, 3.0, 0.7, false);
    sound.play('proc');
  }
}

function buildByKey(key) { return allBuilds().filter(function (b) { return b.key === key; })[0] || null; }

// The build you start with before you have picked one: the highest in the sim's DPS ranking.
function startingBuild() {
  const ranking = (window.FW_BUILD_ORDER && window.FW_BUILD_ORDER.order) || [];
  for (let i = 0; i < ranking.length; i++) {
    const build = buildByKey(ranking[i].key);
    if (build) return build;
  }
  return WL.BUILDS[0];
}

// What you are buffed with before the fight starts, as the DPS sim's settings have it: Demonic Sacrifice, the raid
// buffs that are switched on, and the consumables that last the whole fight (your Spellstone or Firestone, elixirs; not
// the potion and the rune, which are used during the fight).
function standingBuffs(build, stats) {
  const list = [];
  if (stats.sacrificeActive && build.sacrifice) {
    const what = build.sacrifice.charAt(0).toUpperCase() + build.sacrifice.slice(1);      // Imp, Succubus, Voidwalker, Felhunter
    list.push({ key: 'sacrifice', icon: 'demonicSacrifice', name: 'Demonic Sacrifice (' + what + ')', desc: 'You sacrificed your ' + what + ' before the fight; its gift lasts the whole fight.', from: 'your talents' });
  }
  // Your Demon Armor (sim v248; on unless an imported settings code switched it off): only its health regeneration counts.
  const armor = WL.demonArmorOf ? WL.demonArmorOf(config, build) : null;
  if (armor && WL.DEMON_ARMOR) {
    list.push({ key: 'demonArmor', icon: 'talent_demonicAegis', name: WL.DEMON_ARMOR.name, id: WL.DEMON_ARMOR.id, text: WL.DEMON_ARMOR.text, from: 'you',
                desc: 'Here: ' + (Math.round(armor.hp5 * 100) / 100) + ' health every 5 s' + (armor.aegis ? ' (with Demonic Aegis)' : '') + '. Its armor and Shadow resistance do nothing: the dummy does not hit you.' });
  }
  Object.keys(config.buffs).forEach(function (k) {
    const b = config.buffs[k];
    if (b.on) list.push({ key: 'buff_' + k, icon: 'buff_' + k, name: b.name, desc: b.desc || '', id: b.id, from: b.cls });
  });
  Object.keys(config.consumables).forEach(function (k) {
    const c = config.consumables[k];
    if (c.on && !c.spPotion && !c.manaRestore && WL.consumableHolds(config, c)) list.push({ key: 'con_' + k, icon: 'consumable_' + k, name: k === 'buildOil' && stats.oilName ? stats.oilName : c.name, desc: c.desc || '', from: c.cat });
  });
  return list;
}

// Builds the character from the chosen build and race, sets up the dummies and starts a fresh fight.
function newCharacter() {
  if (combat) saveHistory(true);                           // before this fight's numbers are replaced
  endReplay(true);
  simEnded = false;                                        // the sim is asked afresh at the end of this function
  const build = buildByKey(getSetting('build')) || startingBuild();
  const raceKey = WL.RACES[getSetting('race')] && WL.RACE_KEYS.indexOf(getSetting('race')) >= 0 ? getSetting('race') : 'human';
  warlock.setRace(raceKey);                                // the model takes the race's shape; the camera looks at its head
  controls.setEyeHeight(1.7 * warlock.size);
  const dummyHealth = getSetting('dummyHealth');
  const bossId = challenge && challenge.boss ? challenge.boss : null;
  setRoom(bossId);
  document.getElementById('btnBosses').classList.toggle('on', !!bossId);
  targets = bossId ? challenge.targets : Math.max(1, Math.min(3, Number(challenge ? challenge.targets : getSetting('dummies')) || 1));
  config = buildConfig();
  const walkPct = walkBonus(WL, build, config);            // "Speed" on your boots
  controls.setPace(walkPct);
  const fight = fightOptions();
  combat = createCombat({ WL: WL, build: build, raceKey: raceKey, config: config, dummyHealth: dummyHealth, targets: targets,
                          timedDuration: fight.timed ? fight.seconds : 0, onEvent: onCombatEvent, petMeleeRange: petMeleeRange(config, build.pet),
                          endless: !!fight.endless, endlessSeconds: ENDLESS_SIM, endlessPct: fight.endless === 'execute' ? (config.fight.executePct > 20 ? 20 : config.fight.executePct / 2) : 100,   // infinite health; "in execute range" = standing at 20%
                          healths: challenge && challenge.healths, absent: challenge && challenge.absent,   // a scripted fight with adds
                          seed: challenge && challenge.seeded ? challenge.seed : undefined,   // a seeded fight rolls the same dice every time
                          boss: !!bossId, healthCurve: bossId ? challenge.curve : null, immune: bossId ? challenge.immune : null });
  // A fight on health: about how long the dummies still last at the sim's pace (the hint's guess too). The engine's walk
  // down the priority list reads it ("Activate trinket", the end-of-fight DoT check).
  const made = combat;
  combat.setRemaining(function () {
    if (made.endless || !simResult || !(simResult.dps > 0)) return Infinity;
    let health = 0;
    for (let i = 1; i <= made.targetCount; i++) if (made.alive(i)) health += made.state.targets[i].health;
    return health / simResult.dps;
  });
  pet.setKind(build.pet === 'imp' ? 'imp' : build.pet ? 'succubus' : null);   // other demons borrow the Succubus's shape
  const bar = layoutBar(build, combat.table, WL.RACES[raceKey]);
  combat.setAmplifyButton(bar.indexOf('amplifyCurse') >= 0);   // on the bar: you press it; off: it goes by itself
  panels.setFight(fight);
  panels.hideReview();
  const ranges = bar.filter(function (k) { return combat.table[k]; }).map(function (k) { return combat.table[k].range; });
  WL.ICONS.summon = build.pet ? WL.ICONS['pet_' + build.pet] || '' : '';   // Summon <your demon>: its picture
  character = {
    build: build, raceKey: raceKey, bar: bar,
    racial: combat.racial(), dummyHealth: dummyHealth, executePct: config.fight.executePct, targets: targets,
    builds: allBuilds(), timed: fight.timed, endless: fight.endless,
    petHurts: config.fight.petDmgTaken > 0,                 // your demon takes damage in this fight (its health bar shows numbers)
    gearMode: config.gearMode, gearChoice: gearPreset(), gearCustom: gearCustom,   // the gear worn ('p1Bis' | 'preBis' | 'maxBis' | an imported code's own), the choice kept, whether that choice is in use
    walkPct: walkPct,
    maxRange: Math.max.apply(null, ranges.concat([0])),
    lessonKey: build.custom ? 'c' + hash(getSetting('buildCode')) : build.key,  // lessons and progress are kept per build
    // A boss fight names its targets and sums the adds in the meter.
    boss: !!bossId, targetName: bossId ? bossFight.targetName : null, targetSub: bossId ? bossFight.targetSub : null,
    smallPlate: bossId ? bossFight.smallPlate : null, targetGroups: bossId ? bossFight.groups : null,
    bossAuras: bossId ? bossFight.auras : null           // what the boss put on you (a curse), for the buff row
  };
  // Read from the fight each time: they change when your demon dies and when it is summoned again (Soul Link, Demonic
  // Knowledge and the like count only while it is out).
  Object.defineProperties(character, {
    stats: { enumerable: true, get: function () { return made.stats; } },
    table: { enumerable: true, get: function () { return made.table; } },
    spells: { enumerable: true, get: function () { return made.spells; } }
  });
  character.standing = standingBuffs(build, combat.stats);
  extras.setCharacter(character, config, leftOut, challenge);
  hud.setCharacter(character);
  spellbook.setSpells(bookSpells(build, combat.table, WL.RACES[raceKey], bookName, config));
  aids.setCharacter(character);
  touch.setTargets(Math.min(3, targets));
  encounter.start(challenge && challenge.encounter ? challenge : null);
  showBest();

  // The dummies in the room (what you cannot walk through is set with every new fight: setColliders).
  if (!bossOn) for (let i = 1; i <= 3; i++) dummies[i].root.visible = i <= targets;   // a boss fight shows its own creatures

  // Range rings around your target: your spell range, Drain Life, the Succubus. Destructive Reach lengthens only
  // Destruction spells and Grim Reach only Affliction spells (Xn, 2026-10-16), so when the two trees reach different
  // distances each gets its own ring (Xn: "add a second ring"): Affliction violet, Destruction pink.
  dropRangeRings(rings);
  const list = [], reach = {};
  bar.forEach(function (k) {
    const e = combat.table[k], tree = WL.SPELLS[k] && WL.SPELLS[k].tree;
    if (!e || !(e.range > 0) || k === 'drainLife' || (tree !== 'affliction' && tree !== 'destruction')) return;
    reach[tree] = Math.max(reach[tree] || 0, e.range);
  });
  if (reach.affliction && reach.destruction && reach.affliction !== reach.destruction) {
    list.push({ yards: reach.affliction, color: 0xb9a8ff }, { yards: reach.destruction, color: 0xff8fc8 });
  } else list.push({ yards: character.maxRange, color: 0xb9a8ff });
  if (combat.table.drainLife && list.every(function (r) { return r.yards !== combat.table.drainLife.range; })) list.push({ yards: combat.table.drainLife.range, color: 0x58e0a8 });
  if (build.pet === 'succubus') list.push({ yards: petMeleeRange(config, build.pet), color: 0xff9d7a });
  ringList = list; ringEdge = 0;
  rings = makeRangeRings(list);
  rings.visible = getSetting('rings');
  scene.add(rings);
  resetFight();
  askSimAverage();
}

// What you cannot walk through: the room's own things and every dummy that is there right now.
function setColliders() {
  colliders.length = fixedColliders;
  if (bossOn) return;                                      // Onyxia stands in the way while she is on the ground: set every frame
  for (let i = 1; i <= targets; i++) if (!combat.state.targets[i].absent) colliders.push({ x: SPOTS[i].x, z: SPOTS[i].z, r: dummies[i].radius });
}

function resetFight() {
  saveHistory(true);                                       // a finished fight whose sim number never came: kept without it
  hud.newFightLog();
  endReplay(true);
  combat.reset();
  replay.reset();
  ghost.place();
  setColliders();
  procLog = { open: null, list: [] };
  recorder.reset();
  encounter.reset();
  sound.stopCasting();
  diedOf = null; ended = null; reviewDue = null; fightNumber++;
  fightBest = null; challengeOut = null; fightLogged = false; progressDue = false; prevCast = null; castStopped = false; humming = false; bannerKind = '';
  myCurve = [0]; manaCurve = []; manaEnd = null;
  fightClock = 0;
  pull = null; pullInfo = null; pullNote = null;
  hud.setPull(false);
  if (simEnded) askSimAverage(); else useSimResult();      // back to the numbers without a precast (after a fight you ended: the sim's long fight again)
  if (character) showBest();
  for (let i = 1; i <= targetSlots(); i++) { if (!bossOn) dummies[i].setDead(false); boltsAt[i] = 0; deathWaiting[i] = false; }
  if (bossOn) bossFight.reset();
  pet.sendHome();
  effects.clear();
}

// The pull timer: a countdown to the pull, so a precast can be timed. The fight begins when it reaches zero - or
// sooner, when your spell lands (or your pet attacks) before that. Asking again stops it.
function pullSeconds() { return Math.max(1, Math.min(30, Math.round(Number(getSetting('pullSeconds')) || 5))); }
function togglePull() {
  touch.closeMenu();
  hud.closePanels();
  if (pull) { pull = null; hud.setPull(false); hud.log('Pull timer stopped.'); return; }
  resetFight();
  pull = { at: fightClock + pullSeconds(), seconds: pullSeconds(), beep: 3 };
  hud.setPull(true);
  hud.log('Pull in ' + pull.seconds + ' s. The fight begins at zero, or sooner if your spell lands first.', 'proc');
  sound.play('warn');
}

// Attack, Follow (nothing while your demon is dead) or Summon (the pet frame's button while it is dead: a press like a slot's).
function petOrder(mode) {
  if (mode === 'summon') { press('summon'); return; }
  if (!combat.pet) return;
  combat.update(fightClock, ctx);
  combat.petCommand(mode);
}

function press(key) {
  if (!key || replay.state.active) return;
  if (bossOn && bossFight.feared()) { hud.showError('You are feared'); return; }
  const late = Math.max(0, Number(getSetting('latency')) || 0);
  if (late > 0) {                                          // it arrives later, for the target you had when you pressed it - and never in the next fight
    const fight = fightNumber, ti = combat.state.target;
    window.setTimeout(function () { if (fightNumber === fight) { combat.update(fightClock, ctx); combat.press(key, ctx, ti); } }, late);
    return;
  }
  combat.update(fightClock, ctx);
  combat.press(key, ctx);
}

function setTarget(ti) {
  if (ti < 1 || ti > targets) return;
  if (!combat.alive(ti) && !combat.state.over) { hud.showError(bossOn ? 'That target is dead' : 'That dummy is down'); return; }
  combat.setTarget(ti);
}

// Tab: the next dummy that is still standing (direction -1: the one before).
function nextTarget(direction) {
  const dir = direction < 0 ? -1 : 1;
  for (let step = 1; step <= targets; step++) {
    const ti = ((combat.state.target - 1 + dir * step) % targets + targets) % targets + 1;
    if (combat.alive(ti)) { combat.setTarget(ti); return; }
  }
}

// A click on a dummy targets it.
const raycaster = new THREE.Raycaster(), pointer = new THREE.Vector2();
function clickScene(x, y) {
  pointer.set(x / window.innerWidth * 2 - 1, -(y / window.innerHeight) * 2 + 1);
  raycaster.setFromCamera(pointer, camera);
  let best = 0, bestDistance = Infinity;
  for (let i = 1; i <= targets; i++) {
    if (combat.state.targets[i].absent || (bossOn && !combat.alive(i))) continue;   // not there (yet), or a fallen whelp
    const hit = raycaster.intersectObject(dummies[i].root, true)[0];
    if (hit && hit.distance < bestDistance) { best = i; bestDistance = hit.distance; }
  }
  if (best) setTarget(best);
}

// A drill, a seeded fight, a boss, or null to go back to your own fight settings.
function startChallenge(next) {
  touch.closeMenu();
  challenge = next;
  hud.closePanels();
  newCharacter();
  if (next) {
    hud.log((next.boss ? 'Boss: ' : next.encounter ? 'Encounter: ' : next.drill ? 'Drill: ' : '') + next.name + '. ' + (next.long || next.text), 'proc');
    hud.log(next.boss ? 'It starts when your first spell lands or the pull timer runs out. "End" at the top leaves the lair.' : 'It starts when your first spell takes effect. "End" at the top goes back to your own fight.');
  } else hud.log('Back to your own fight settings.');
}

// ---------- boss rewards ----------
// What a boss fight can earn (Xn, 2026-10-29: "create a succubus reward for beating the sim on onyxia. maybe make her gold").
const BOSS_REWARDS = [
  { key: 'goldSuccubus', name: 'Golden Succubus', look: 'gold', boss: 'boss:onyxia',
    how: 'Beat the sim on Onyxia: finish the fight alive with 100% of the sim\'s DPS or more. Your Succubus turns gold.' }
];
function rewardEarned(r) { const b = (getSetting('bosses') || {})[r.boss]; return !!(b && b.beat); }
// The Succubus's look you chose, if it is still yours.
function demonLook() {
  const key = getSetting('demonLook');
  return BOSS_REWARDS.some(function (r) { return r.look === key && rewardEarned(r); }) ? key : 'usual';
}
// A boss fight is over: keep your best run (one you lived through) and whether you beat the sim. Returns the names of
// rewards earned just now.
function noteBossResult(pct, dps, grade) {
  if (fastMode) return [];
  const all = Object.assign({}, getSetting('bosses')), mine = Object.assign({}, all[challenge.id]);
  if (diedOf) return [];
  if (!mine.best || pct > mine.best.pct) mine.best = stampBest(Object.assign({ pct: pct, dps: Math.round(dps), grade: grade }, gearTag() ? { g: gearTag() } : {}));
  if (pct >= 100) mine.beat = true;
  all[challenge.id] = mine;
  setSetting('bosses', all);
  const seen = (getSetting('rewardsSeen') || []).slice(), fresh = BOSS_REWARDS.filter(function (r) { return rewardEarned(r) && seen.indexOf(r.key) < 0; });
  if (fresh.length) setSetting('rewardsSeen', seen.concat(fresh.map(function (r) { return r.key; })));
  return fresh.map(function (r) { return r.name; });
}
function fillRewards() {
  const box = document.getElementById('bossRewards'), worn = demonLook();
  box.textContent = '';
  BOSS_REWARDS.forEach(function (r) {
    const earned = rewardEarned(r), wearing = earned && worn === r.look;
    const card = document.createElement('div'), title = document.createElement('h4'), swatch = document.createElement('i'), text = document.createElement('p'), button = document.createElement('button');
    card.className = 'card reward' + (wearing ? ' on' : '') + (earned ? '' : ' locked');
    swatch.className = 'swatch';
    title.append(r.name, swatch);
    text.textContent = r.how;
    button.type = 'button';
    button.textContent = !earned ? 'Not earned yet' : wearing ? 'Back to her usual look' : 'Summon her';
    button.disabled = !earned;
    button.addEventListener('click', function () {
      button.blur();
      setSetting('demonLook', wearing ? 'usual' : r.look);
      pet.setLook(demonLook());
      hud.log(wearing ? 'Your Succubus is back to her usual look.' : 'Your Succubus answers in gold.', 'proc');
      fillRewards();
    });
    card.append(title, text, button);
    box.appendChild(card);
  });
}

// ---------- the boss list (the Bosses button) ----------
const bossWindow = document.getElementById('bossWin');
function fillBosses() {
  const list = document.getElementById('bossList');
  list.textContent = '';
  BOSSES.forEach(function (b) {
    const running = !!(challenge && challenge.boss === b.id);
    const card = document.createElement('div'), title = document.createElement('h4'), where = document.createElement('span'), text = document.createElement('p'), button = document.createElement('button');
    card.className = 'card' + (running ? ' on' : '');
    where.className = 'where';
    where.textContent = b.where + ' · ' + Math.round(b.seconds / 60) + ' minutes';
    title.append(b.name, where);
    text.textContent = b.text;
    const mine = (getSetting('bosses') || {})['boss:' + b.id], best = document.createElement('p');
    best.className = 'best';
    best.textContent = mine && mine.best ? 'Your best: ' + mine.best.pct + '% of the sim, ' + mine.best.dps.toLocaleString('en-US') + ' DPS' + (mine.beat ? ' · beaten' : '') : 'Not beaten yet';
    const age = mine && mine.best ? whyOld(mine.best, { sim: 0, procs: mine.best.g === 'p1' || !mine.best.at }) : '';
    if (age) { const tag = document.createElement('em'); tag.className = 'old'; tag.textContent = 'old'; best.title = oldText(age); best.append(' ', tag); }
    button.type = 'button';
    button.textContent = running ? 'Leave the lair' : 'Fight ' + b.name;
    button.addEventListener('click', function () { bossWindow.hidden = true; startChallenge(running ? null : bossChallenge(b.id)); });
    card.append(title, text, best, button);
    list.appendChild(card);
  });
  fillRewards();
  // The next raids (Xn, 2026-10-29): only named for now, nothing to start.
  ['Hyjal bosses coming soon', 'Barrow Deeps bosses coming soon'].forEach(function (name) {
    const card = document.createElement('div'), title = document.createElement('h4');
    card.className = 'card locked';
    title.textContent = name;
    card.appendChild(title);
    list.appendChild(card);
  });
}
document.getElementById('btnBosses').addEventListener('click', function (e) {
  e.currentTarget.blur();
  touch.closeMenu();
  if (bossWindow.hidden) fillBosses();
  bossWindow.hidden = !bossWindow.hidden;
});
document.getElementById('bossClose').addEventListener('click', function () { bossWindow.hidden = true; });
// The boss's frame (top centre in a boss fight): a click targets her, wherever she is.
const bossFrame = { box: document.getElementById('bossFrame'), name: document.getElementById('bossFrameName'), phase: document.getElementById('bossFramePhase'),
                    fill: document.getElementById('bossFrameFill'), health: document.getElementById('bossFrameHealth'), cast: document.getElementById('bossFrameCast'), shown: {} };
bossFrame.box.addEventListener('click', function () { bossFrame.box.blur(); setTarget(1); });
function showBossFrame() {
  const on = bossOn && !!combat;
  if (bossFrame.box.hidden !== !on) bossFrame.box.hidden = !on;
  if (!on) return;
  const t = combat.state.targets[1], pct = Math.max(0, t.hpPct), was = bossFrame.shown;
  const name = bossFight.targetName(1), phase = bossFight.phaseName(), doing = t.dead || pct <= 0 ? 'Dead' : bossFight.doing();
  const health = Math.ceil(pct) + '%  ·  ' + Math.round(t.health).toLocaleString('en-US');
  if (was.name !== name) bossFrame.name.textContent = was.name = name;
  if (was.phase !== phase) bossFrame.phase.textContent = was.phase = phase;
  if (was.health !== health) bossFrame.health.textContent = was.health = health;
  if (was.doing !== doing) bossFrame.cast.textContent = was.doing = doing;
  const width = pct.toFixed(1) + '%';
  if (was.width !== width) bossFrame.fill.style.width = was.width = width;
  bossFrame.box.classList.toggle('current', combat.state.target === 1);
  bossFrame.box.classList.toggle('dead', pct <= 0);
}

// ---------- the windows in the middle and the panels under the top bar ----------
// Only one window at a time: opening one closes the one that was open (they used to lie behind each other). Whoever opens
// or closes one only sets its `hidden`; this watches for it.
const WINDOWS = ['review', 'challenges', 'sheet', 'lessons', 'bossWin', 'historyWin', 'progressWin'].map(function (id) { return document.getElementById(id); });
const PANELS = ['buildPanel', 'racePanel', 'importPanel', 'fightPanel', 'keysPanel'].map(function (id) { return document.getElementById(id); });
function openWindow() { return WINDOWS.filter(function (w) { return !w.hidden; })[0] || null; }
// The window or panel an element is in, or null.
function boxOf(node) { return WINDOWS.concat(PANELS).filter(function (w) { return w.contains(node); })[0] || null; }
function isField(node) { return node instanceof HTMLInputElement || node instanceof HTMLTextAreaElement; }
const watcher = new MutationObserver(function (changes) {
  const opened = changes.filter(function (c) { return c.oldValue !== null && !c.target.hidden; }).map(function (c) { return c.target; });
  const win = opened.filter(function (o) { return WINDOWS.indexOf(o) >= 0; }).pop();
  if (win) { WINDOWS.forEach(function (w) { if (w !== win) w.hidden = true; }); hud.stopCapture(); }
  // The keyboard goes into what was opened, so that Tab goes through it - unless you are typing somewhere.
  const to = win || opened.pop(), at = document.activeElement;
  if (to && !to.contains(at) && !(isField(at) && !at.closest('[hidden]'))) to.focus({ preventScroll: true });
  if (reviewDue && !openWindow()) reviewByItself(reviewDue);
});
WINDOWS.concat(PANELS).forEach(function (w) { watcher.observe(w, { attributes: true, attributeFilter: ['hidden'], attributeOldValue: true }); });

// ---------- keys and mouse buttons ----------
// Is this key, button or wheel turn (with its modifiers) bound to an action?
function bound(combo) { return !!combo && (keyCodes.indexOf(combo) >= 0 || ACTION_BINDS.some(function (k) { return binds[k] === combo; })); }
// Does what it is bound to. True when it was bound to something.
function act(combo) {
  if (!combo) return false;
  if (replay.state.active) {                               // watching a fight again: Escape stops it, other keys do nothing
    if (combo === binds.cancel) { endReplay(); return true; }
    return bound(combo);
  }
  if (combo === binds.cancel) { combat.cancel(); return true; }
  if (combo === binds.nextTarget) { nextTarget(); return true; }
  if (combo === binds.prevTarget) { nextTarget(-1); return true; }
  if (combo === binds.target1 || combo === binds.target2 || combo === binds.target3) {
    const n = combo === binds.target1 ? 1 : combo === binds.target2 ? 2 : 3;
    if (n > targets) hud.showError('There ' + (targets === 1 ? 'is one dummy' : 'are ' + targets + ' dummies')); else setTarget(n);
    return true;
  }
  if (combo === binds.review) { reviewOrEnd(); return true; }
  if (combo === binds.petAttack) { petOrder('attack'); return true; }
  if (combo === binds.petFollow) { petOrder('follow'); return true; }
  if (combo === binds.reset) { resetFight(); hud.log('Fight reset.'); return true; }
  if (combo === binds.pull) { togglePull(); return true; }
  if (combo === binds.zoomIn) { controls.zoom(-1); return true; }
  if (combo === binds.zoomOut) { controls.zoom(1); return true; }
  const slot = keyCodes.indexOf(combo);
  if (slot < 0) return false;
  press(character.bar[slot]);
  return true;
}
function typing(e) { return isField(e.target); }
function usesAlt() { return keyCodes.concat(ACTION_BINDS.map(function (k) { return binds[k]; })).some(function (c) { return /(^|\+)Alt\+/.test(c || ''); }); }
// Escape closes what is open; the rest is whatever the Keybinds panel says.
window.addEventListener('keydown', function (e) {
  if (e.metaKey) return;
  if (typing(e)) {                                         // nothing you type is a key of the game; Escape closes the window or panel you type in
    const box = e.code === 'Escape' && !e.isComposing ? boxOf(e.target) : null;
    if (box) { e.target.blur(); if (WINDOWS.indexOf(box) >= 0) box.hidden = true; else hud.closePanels(); }
    return;
  }
  // With a window or panel open, Tab (and Shift+Tab) goes from button to button as in any page, not to the next target;
  // Enter then presses the button it is on.
  if (e.code === 'Tab' && !e.ctrlKey && !e.altKey && (openWindow() || hud.anyPanelOpen())) return;
  if (e.key === 'Enter' && e.target instanceof HTMLButtonElement && boxOf(e.target)) return;
  const combo = keyCombo(e);
  if (e.repeat) {                                          // a held key does nothing again - except zooming
    if (combo && (combo === binds.zoomIn || combo === binds.zoomOut)) act(combo);
    if (bound(combo)) e.preventDefault();
    return;
  }
  if (e.code === 'Escape' && openWindow()) { openWindow().hidden = true; return; }
  if (e.code === 'Escape' && hud.anyPanelOpen()) { hud.closePanels(); return; }
  if (act(combo)) e.preventDefault();                      // also keeps the browser from acting on Ctrl+S, Alt+D and the like
  else if (/^Alt/.test(e.code) && usesAlt()) e.preventDefault();   // Alt by itself would open the browser's menu
});
window.addEventListener('keyup', function (e) { if (/^Alt/.test(e.code) && usesAlt()) e.preventDefault(); });
// The middle button and the thumb buttons. The thumb buttons never take you a page back or forward here.
window.addEventListener('mousedown', function (e) {
  if (e.button === 3 || e.button === 4) e.preventDefault();
  const combo = mouseCombo(e);
  if (combo && !typing(e) && act(combo)) e.preventDefault();
});
['mouseup', 'auxclick'].forEach(function (type) {
  window.addEventListener(type, function (e) { if (e.button === 3 || e.button === 4 || (e.button === 1 && (bound(mouseCombo(e)) || MOVE_BINDS.some(function (k) { return binds[k] === 'Mouse3'; })))) e.preventDefault(); });
});

function resize() {
  renderer.setSize(window.innerWidth, window.innerHeight, false);
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.fov = camera.aspect < 1 ? 74 : 55;                // a phone held upright: a wider look, or the dummies fall off the sides
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize);
resize();

// Results from before a fight could be opened with a precast do not compare with new ones: they start over (Xn).
if (getSetting('resultsVersion') !== 2) { setSetting('bests', {}); setSetting('drills', {}); setSetting('resultsVersion', 2); }
// Boss fights had no name of their own in the list of your results at first ("undefined"); the only boss then was Onyxia.
(function () {
  const all = getStore('history'), old = Object.keys(all).filter(function (k) { return k.indexOf('ch:undefined|') === 0; });
  if (!old.length) return;
  old.forEach(function (k) {
    const to = 'ch:boss:onyxia' + k.slice('ch:undefined'.length);
    all[to] = (all[to] || []).concat(all[k]).sort(function (a, b) { return a[0] - b[0]; }).slice(-30);
    delete all[k];
  });
  saveStore('history');
})();
const savedKeys = getSetting('keys');
if (Array.isArray(savedKeys) && savedKeys.length === ACTION_CODES.length) keyCodes = savedKeys.slice();
// Opened from a share link: its setup replaces the one saved in this browser (keys, names and switches stay yours).
const SETUP = ['build', 'race', 'dummies', 'dummyHealth', 'fight', 'latency', 'buildCode', 'settingsCode', 'gearPreset'];
function setupNow() { const s = {}; SETUP.forEach(function (k) { s[k] = clone(getSetting(k)); }); return s; }
// With the build's own name where none was ever picked.
function named(s) { return s.build === 'custom' ? s : Object.assign({}, s, { build: (buildByKey(s.build) || startingBuild()).key }); }
const shared = readLink(), hadSetup = setupNow();
if (shared) {
  if (shared.buildCode) { setSetting('buildCode', shared.buildCode); setSetting('build', 'custom'); }
  else if (shared.build && shared.build !== 'custom') setSetting('build', shared.build);
  if (shared.race) setSetting('race', shared.race);
  if (shared.dummies) setSetting('dummies', shared.dummies);
  if (shared.health) setSetting('dummyHealth', shared.health);
  if (shared.fight) setSetting('fight', shared.fight);
  if (shared.latency != null || shared.fight) setSetting('latency', shared.latency || 0);
  if (shared.fight) setSetting('settingsCode', shared.settingsCode || '');
  setSetting('gearPreset', shared.gear);                  // gear=p1 Phase 1 BiS, gear=max Max Pre-BiS; a link without gear= is Realistic Pre-BiS (made before Phase 1 BiS)
}
// Your own setup waits until you want it back (or say you do not). A second link opened in the meantime does not replace it.
if (shared && !newPlayer && !getSetting('mySetup') && !sameSetup(named(hadSetup), named(setupNow()))) setSetting('mySetup', hadSetup);
const linkTag = document.getElementById('linkTag');
linkTag.hidden = !getSetting('mySetup');
document.getElementById('linkBack').addEventListener('click', function () {
  const mine = getSetting('mySetup') || {};
  SETUP.forEach(function (k) { if (k in mine) setSetting(k, mine[k]); });
  setSetting('mySetup', null);
  window.location.reload();                                // everything is set up from what is kept, as on every visit
});
document.getElementById('linkKeep').addEventListener('click', function () { setSetting('mySetup', null); linkTag.hidden = true; });
// A share link pasted into the address bar while the page is open only changes the part after the #: load it properly.
window.addEventListener('hashchange', function () { if (/(^#|&)v=1(&|$)/.test(window.location.hash)) window.location.reload(); });
if (readCustomBuild().length && getSetting('build') === 'custom') setSetting('build', null);   // a code that cannot be played here
hud.setScale(getSetting('uiScale'));
warlock.setRobe(extras.wornRobe());
if (demonLook() !== 'usual') pet.setLook(demonLook());   // a boss reward: the Golden Succubus
newCharacter();
hud.setKeys(keyCodes);
hud.setBinds(binds);
hud.setSound(sound.isOn());
panels.setImport(getSetting('buildCode'), getSetting('settingsCode'), [], false);
hud.setRings(getSetting('rings'));
hud.log('You enter the fel chamber.', 'proc');
hud.log('Build: ' + character.build.short + '.');
hud.log(isTouch ? 'Tap a spell to cast it. Hold a finger on a spell or a buff to read it.' : 'Cast with the keys on the action bar. Hover a spell or a buff to read it.', 'help');
if (shared) {
  hud.log('Opened from a link: ' + character.build.short + ', ' + WL.RACES[character.raceKey].name + ', ' + targets + (targets > 1 ? ' dummies.' : ' dummy.'), 'proc');
  if (shared.challenge) {
    let known = false;
    try { known = extras.play(shared.challenge); }
    catch (e) { console.error(e); challenge = null; newCharacter(); }   // whatever a link says, the page starts: with your own fight
    if (!known) hud.log('The challenge in the link is not known here.');
  }
}

// ---------- a safeguard for weak graphics chips ----------
// When the picture stays under about 45 a second, draw it with less detail (fewer pixels, stretched to the window).
// If that does not make it faster, detail was not the problem: put it back and stop trying. Fast machines never
// notice any of this.
const speed = { detail: FULL_DETAIL, seconds: 0, frames: 0, slowRounds: 0, before: 0, previous: FULL_DETAIL, off: false };
function setDetail(detail) {
  speed.detail = detail;
  renderer.setPixelRatio(detail);
  resize();
}
function watchSpeed(seconds, time) {
  if (speed.off || time < 3) return;                       // the first seconds include start-up work
  if (seconds > 0.25) { speed.seconds = 0; speed.frames = 0; return; }   // the tab was hidden or the page stalled
  speed.seconds += seconds;
  speed.frames++;
  if (speed.seconds < 2) return;
  const perSecond = speed.frames / speed.seconds;
  speed.seconds = 0;
  speed.frames = 0;
  if (speed.before) {                                      // first round after lowering the detail: did it help?
    if (perSecond < speed.before * 1.1) { setDetail(speed.previous); speed.off = true; }
    else hud.log('Picture detail lowered to keep it smooth.');
    speed.before = 0;
    return;
  }
  speed.slowRounds = perSecond < 45 ? speed.slowRounds + 1 : 0;
  if (speed.slowRounds >= 2 && speed.detail > 0.6) {
    speed.slowRounds = 0;
    speed.before = perSecond;
    speed.previous = speed.detail;
    setDetail(Math.max(0.6, speed.detail * 0.75));
  }
}

// ---------- every picture ----------
const clock = new THREE.Clock();
const from = new THREE.Vector3(), head = new THREE.Vector3(), rain = new THREE.Vector3();
let areaPulse = 0, wasMoving = false;
function frame() {
  const elapsed = clock.getDelta(), dt = Math.min(0.05, elapsed), time = clock.elapsedTime;
  watchSpeed(elapsed, time);
  if (replay.state.active) { replayFrame(dt, time); return; }

  gamepad.poll(dt);
  controls.update(dt);
  const player = controls.player;
  // A scripted fight says when you are made to move, lands its fire and its hits, and says what to show.
  const script = encounter.update(dt, time, player, combat);
  ctx.forced = script.forced; ctx.banner = script.banner; ctx.called = script.called;
  if (script.forced && !combat.state.over) combat.result.track.moved += Math.min(0.25, elapsed);
  const kind = script.banner ? script.banner.text.replace(/[\d.\s]+/g, '') : '';
  if (kind !== bannerKind) { bannerKind = kind; if (script.banner) sound.play(script.banner.soon ? 'warn' : 'move'); }
  // Soul Harvesting: an add is dying and waits for your Drain Soul (quiet: no sound of its own).
  if (!ctx.banner && combat.harvestDue && combat.harvestDue() && !combat.state.over) ctx.banner = { text: 'An add is dying: Drain Soul it', soon: false };
  // A boss fight: the boss acts, the adds move, you may be feared or knocked away (before the distances are taken).
  const bossOut = bossOn ? bossFight.update(dt, time, player, combat) : null;
  if (bossOn) { colliders.length = fixedColliders; const c = bossFight.collider(); if (c) colliders.push(c); }
  ctx.moving = player.moving || player.height > 0 || script.forced;   // a jump counts as moving: it stops the spell you are casting
  // Distances: from you to each target; a boss and its adds are measured to their edge (a dragon is big).
  for (let i = 1; i <= targetSlots(); i++) {
    const d = Math.hypot(player.x - SPOTS[i].x, player.z - SPOTS[i].z);
    ctx.distances[i] = bossOn ? Math.max(0, d - dummies[i].radius) : d;
  }
  if (bossOn) {
    for (let a = 1; a <= targetSlots(); a++) { bossGaps[a] = bossGaps[a] || []; for (let b = 1; b <= targetSlots(); b++) bossGaps[a][b] = Math.hypot(SPOTS[a].x - SPOTS[b].x, SPOTS[a].z - SPOTS[b].z); }
    ctx.gaps = bossGaps;
  } else ctx.gaps = GAPS;

  // The pet walks first, so the casting rules know whether it is in range of its dummy. Dead (sim v248: it can take
  // damage), its model is gone; summoned again, it appears at your side (setKind puts it at home).
  const P = combat.pet, petWant = P ? petModelKind(P.key || character.build.pet) : null;
  if (pet.state.kind !== petWant) pet.setKind(petWant);
  if (P) {
    const petCast = P.casting ? Math.min(1, (combat.state.t - P.casting.start) / (P.casting.end - P.casting.start)) : 0;
    // A boss is big: the pet stops when its reach meets the edge, not the middle (or it would keep running on the spot).
    const petEdge = bossOn ? Math.max(0, dummies[P.target].radius - 0.5) : 0;
    pet.update(dt, time, player, P.mode, P.range + petEdge, petCast, combat.state.over || !combat.alive(P.target), SPOTS[P.target], colliders, petEdge);
    // In a boss fight the pet too is measured to the edge, and a demon that fights in melee cannot reach her in the air.
    ctx.petDistance = !bossOn ? pet.state.distance : bossFight.flying(P.target) && P.range < 10 ? 99 : Math.max(0, pet.state.distance - dummies[P.target].radius);
  }

  // The fight's own clock stands still while the page is hidden (a long gap counts as a quarter second at most).
  fightClock += Math.min(0.25, elapsed);
  if (pull && fightClock >= pull.at) {                     // the countdown ran out: the fight begins at that very moment
    combat.update(pull.at, ctx);
    if (combat.state.fightStart === null) {
      combat.pull();
      pullInfo = { seconds: pull.seconds, early: 0 };
      pullNote = { text: 'Pull!', until: pull.at + 1.2 };
      hud.log('Pull! The fight has begun.', 'proc');
      sound.play('move');
      pull = null; hud.setPull(false);
    }
  }
  combat.update(fightClock, ctx);
  if (pull && combat.state.fightStart !== null) {          // your spell or your pet got there before the timer
    const early = Math.max(0, pull.at - combat.state.fightStart);
    pullInfo = { seconds: pull.seconds, early: early };
    pullNote = { text: 'Pulled ' + early.toFixed(1) + ' s early', until: fightClock + 1.8 };
    hud.log('You pulled ' + early.toFixed(1) + ' s before the timer ran out.', 'miss');
    pull = null; hud.setPull(false);
  }
  if (pull) {
    const left = Math.max(0, pull.at - fightClock);
    ctx.banner = { text: 'Pull in ' + left.toFixed(1), soon: left > 3 };
    if (left <= pull.beep) { pull.beep = Math.ceil(left) - 1; sound.play('warn'); }   // a tick for each of the last three seconds
  } else if (pullNote) {
    if (fightClock < pullNote.until) ctx.banner = ctx.banner || { text: pullNote.text, soon: false };
    else pullNote = null;
  }
  if (bossOut && bossOut.banner && !pull) ctx.banner = bossOut.banner;   // her yells and emotes

  if (combat.state.fightStart !== null && !combat.state.over) {
    const second = Math.floor(combat.fightSeconds());
    while (manaCurve.length <= second) manaCurve.push(combat.state.mana);
  }
  const phase = combat.movePhase(), mustMove = !!(phase && phase.moving);
  if (mustMove && !wasMoving) sound.play('move');
  wasMoving = mustMove;

  const S = combat.state, casting = S.cast || S.channel;
  const school = casting ? combat.spells[casting.key].school : null;
  recorder.sample(combat, targets, mustMove || script.forced);
  sampleReplay(false);
  // A cast that ended by itself (not stopped) goes off: the staff arm is thrust forward. The casting hum ends with it.
  if (prevCast && S.cast !== prevCast && !castStopped) warlock.release();
  prevCast = S.cast; castStopped = false;
  if (humming && !casting) { humming = false; sound.stopCasting(); }
  warlock.root.position.set(player.x, 0, player.z);
  warlock.root.rotation.y = player.yaw;
  warlock.update(dt, time, player.moving, player.height, school);
  showFear(bossOn && bossFight.feared(), player.x, player.z, player.height, time);
  ghost.update(dt, time, ghostView(player, S.fightStart !== null ? combat.fightSeconds() : null));
  for (let i = 1; i <= targets; i++) {
    if (bossOn) { dummies[i].setSelected(i === S.target); continue; }   // the boss fight moves and shows its creatures itself
    dummies[i].root.visible = !S.targets[i].absent;        // an add that has not joined yet
    dummies[i].update(dt, time);
    dummies[i].setSelected(i === S.target);
  }
  const edge = bossOn ? dummies[S.target].radius : 0;
  if (edge !== ringEdge) { dropRangeRings(rings); ringEdge = edge; rings = makeRangeRings(ringList, edge); scene.add(rings); }
  rings.position.set(SPOTS[S.target].x, 0, SPOTS[S.target].z);
  rings.visible = getSetting('rings');
  if (bossOn) bossFight.room.update(time); else chamber.update(time);

  // Spell looks: motes at the staff while casting, marks on the dummies for what is on them, bolts and bursts.
  warlock.root.updateMatrixWorld();
  if (casting) {
    const fx = SPELL_FX[casting.key];
    effects.casting(warlock.orbPosition(from), fx ? fx.cast : 0xffffff, S.cast ? (S.t - S.cast.start) / (S.cast.end - S.cast.start) : 0.6, time, player, dt);
  } else effects.casting(null, 0, 0, time, player, dt);
  for (let i = 1; i <= targetSlots(); i++) {               // all of them, so a dummy that is no longer there loses its marks
    const at = bossOn ? { x: SPOTS[i].x, z: SPOTS[i].z, y: bossFight.lift(i) } : SPOTS[i];
    effects.setMarks(i, at, i <= targets && combat.alive(i) ? {
      immolate: combat.dotLeft('immolate', i) > 0, corruption: combat.dotLeft('corruption', i) > 0, siphonLife: combat.dotLeft('siphonLife', i) > 0,
      baneOfAgony: combat.dotLeft('baneOfAgony', i) > 0, baneOfDoom: combat.dotLeft('baneOfDoom', i) > 0,
      coe: combat.debuff(i, 'coe'), havoc: combat.havocOn() === i
    } : {}, time, bossOn ? bossFight.markScale(i) : 1);
  }
  effects.update(dt, camera.position);

  // A channel on one dummy draws a beam to it; an area channel rains fire around its dummy, or burns around you.
  const area = S.channel && combat.spells[S.channel.key].aoe ? combat.table[S.channel.key] : null;
  if (S.channel && !area && S.channel.key === 'healthFunnel') {   // Health Funnel: the beam goes to your demon
    beam.material.color.set(0x8dff9a);
    beam.set(warlock.orbPosition(from), petChest.set(pet.state.x, 0.9, pet.state.z), time);
  } else if (S.channel && !area && dummies[S.channel.target]) {
    beam.material.color.set(S.channel.key === 'wrack' ? 0xb07cff : 0x8dff9a);
    beam.set(warlock.orbPosition(from), dummies[S.channel.target].chestAt, time);
  } else beam.hide();
  if (area) {
    areaPulse -= dt;
    if (areaPulse <= 0) {
      if (area.range) {                                    // Rain of Fire
        areaPulse = 0.11;
        const a = Math.random() * Math.PI * 2, r = Math.sqrt(Math.random()) * area.radius, at = SPOTS[S.channel.target];
        effects.meteor(rain.set(at.x + Math.cos(a) * r, 0.15, at.z + Math.sin(a) * r));
      } else {                                             // Hellfire
        areaPulse = 0.45;
        rain.set(player.x, 0.1, player.z);
        effects.ring(rain, 0xff5a1a, 1, area.radius, 0.55, false);
        effects.ring(rain, 0xffc23d, 0.6, area.radius * 0.7, 0.45, true);
        for (let k = 0; k < 5; k++) { const a = Math.random() * Math.PI * 2, r = 2 + Math.random() * (area.radius - 2); effects.play('burn', { at: head.set(player.x + Math.cos(a) * r, 1.0, player.z + Math.sin(a) * r) }); }
      }
    }
  } else areaPulse = 0;

  if (bossOut && bossOut.shake) camera.position.add(spot.set((Math.random() - 0.5) * 0.4, (Math.random() - 0.5) * 0.3, (Math.random() - 0.5) * 0.4).multiplyScalar(bossOut.shake));   // Bellowing Roar shakes the cave
  if (!fastMode) renderer.render(scene, camera);          // the test bot runs without drawing

  for (let i = 1; i <= targetSlots(); i++) {
    const anchor = anchors[i];
    if (i > targets || S.targets[i].absent) { anchor.visible = false; continue; }  // a dummy that is gone (or not there yet) takes its damage numbers with it
    head.copy(dummies[i].headAt).project(camera);
    anchor.visible = head.z < 1 && Math.abs(head.x) < 1.1 && Math.abs(head.y) < 1.1;
    anchor.x = (head.x * 0.5 + 0.5) * window.innerWidth;
    anchor.y = (-head.y * 0.5 + 0.5) * window.innerHeight;
  }
  if (pet.state.kind) {                                    // your demon's head on screen (Health Funnel's heals float there)
    head.set(pet.state.x, pet.state.kind === 'imp' ? 1.2 : 2.0, pet.state.z).project(camera);
    petAnchor.visible = head.z < 1 && Math.abs(head.x) < 1.1 && Math.abs(head.y) < 1.1;
    petAnchor.x = (head.x * 0.5 + 0.5) * window.innerWidth;
    petAnchor.y = (-head.y * 0.5 + 0.5) * window.innerHeight;
  } else petAnchor.visible = false;
  const ends = combat.endless && !combat.state.over && combat.state.fightStart !== null;   // "Review the fight" is what ends a fight with infinite health
  if (ends !== reviewEnds) { reviewEnds = ends; panels.setReviewButton(ends); }
  hud.render(combat, ctx, time, anchors);
  showBossFrame();
  extras.render(combat, time, simResult, raceBest);
  aids.render(combat, time, extras.show(), simResult, recorder);
}
renderer.setAnimationLoop(frame);

// What the ghost needs to know: where you stand, the second of the fight (null before it begins), the sim's casts.
let ghostPetRange = 0;                                     // your demon's reach, kept for the ghost's while yours is dead
function ghostView(player, t) {
  const P = combat.pet;
  if (P) ghostPetRange = P.range;
  const pc = config.pets[character.build.pet], swing = pc && pc.melee ? pc.melee.swing : 2;
  return { show: extras.show().ghost && !bossOn, race: character.raceKey, player: player, t: t, casts: simResult && simResult.casts, targets: targets, camera: camera,
           petKind: petModelKind(character.build.pet), petHits: simResult && simResult.petHits, petRange: P ? P.range : ghostPetRange, swing: swing,
           over: replay.state.active ? false : combat.state.over,
           spot: function (i) { return SPOTS[i]; }, chest: function (i) { return dummies[i].chestAt; } };
}

// ---------- watching the fight again ----------
// While the fight runs: where everyone is, ten times a second (and once more as it ends).
function sampleReplay(last) {
  const S = combat.state;
  if (S.fightStart === null || (S.over && !last)) return;
  const player = controls.player, P = combat.pet, c = S.cast || S.channel, hp = [0], dead = [false], gone = [false];
  for (let i = 1; i <= targets; i++) {
    hp.push(S.targets[i].hpPct / 100);
    dead.push(!!S.targets[i].dead && !combat.timed && !combat.endless);   // a timed fight ends on the clock: nobody falls
    gone.push(!!S.targets[i].absent);
  }
  replay.sample(combat.fightSeconds(), last, {
    x: player.x, z: player.z, yaw: player.yaw, h: player.height, mv: player.moving,
    pet: P ? { x: pet.state.x, z: pet.state.z, yaw: pet.state.yaw, mv: pet.state.moving } : null,
    hp: hp, dead: dead, gone: gone, mana: S.mana / character.stats.maxMana, dmg: combat.result.total,
    cast: c ? { key: c.key, target: c.target, ch: S.channel ? 1 : 0, p: S.cast ? Math.min(1, (S.t - S.cast.start) / (S.cast.end - S.cast.start)) : 0.6 } : null,
    boss: bossOn ? bossFight.snapshot() : null,                // where the boss and every add were
    life: S.health / character.stats.maxHealth
  });
}
let replayDead = [false, false, false, false], replayAuras = {}, replaySaved = null;
function startReplay() {
  if (!replay.has() || !combat.state.over) { hud.showError('Nothing to watch yet: finish a fight first'); return; }
  panels.hideReview(); touch.closeMenu(); hud.closePanels();
  const p = controls.player;
  replaySaved = { x: p.x, z: p.z, yaw: p.yaw, height: p.height };
  replayAuras = recorder.data().auras;
  replayDead = [false, false, false, false];
  if (!bossOn) for (let i = 1; i <= 3; i++) dummies[i].setDead(false);   // a boss fight's creatures follow the record (applySnap)
  seekReplay();
  sound.stopCasting();
  replay.open(combat.fightSeconds());
  ghost.place();
}
function seekReplay() {
  effects.clear(); beam.hide();
  for (let i = 1; i <= 3; i++) { boltsAt[i] = 0; deathWaiting[i] = false; }
}
// quiet: a new fight or character is on its way, so the review is not opened again.
function endReplay(quiet) {
  if (!replay.state.active) return;
  replay.close();
  const p = controls.player;
  p.x = replaySaved.x; p.z = replaySaved.z; p.yaw = replaySaved.yaw; p.height = replaySaved.height;
  seekReplay();
  if (bossOn) bossFight.restore();                         // everything back where the fight left it
  else for (let i = 1; i <= targets; i++) dummies[i].setDead(!combat.timed && !combat.endless && combat.state.targets[i].dead);   // as the fight ended
  ghost.place();
  if (!quiet) showReview();
}
// The marks on dummy i (DoTs, curse, Havoc) at second t of the fight, from the review's record.
function marksAt(i, t) {
  const on = function (k) { return (replayAuras[i + ':' + k] || []).some(function (span) { return span[0] <= t && t < span[1]; }); };
  return { immolate: on('immolate'), corruption: on('corruption'), siphonLife: on('siphonLife'), baneOfAgony: on('baneOfAgony'), baneOfDoom: on('baneOfDoom'), coe: on('coe'), havoc: on('baneOfHavoc') };
}
function replayFrame(dt, time) {
  const R = replay.state;
  replay.advance(dt).forEach(function (e) { showLooks(e, true); });
  const s = replay.at(R.t), player = controls.player, cast = s.cast;
  player.x = s.x; player.z = s.z; player.yaw = s.yaw; player.height = s.h;
  controls.aim();                                          // the camera follows; the left mouse button still looks around
  const spell = cast ? combat.spells[cast.key] : null;
  warlock.root.position.set(s.x, 0, s.z);
  warlock.root.rotation.y = s.yaw;
  warlock.update(dt, time, s.mv, s.h, spell ? spell.school : null);
  showFear(bossOn && !!(s.boss && s.boss.fr), s.x, s.z, s.h, time);
  const petSeen = s.pet ? petModelKind(character.build.pet) : null;   // dead at that moment: not there
  if (pet.state.kind !== petSeen) pet.setKind(petSeen);
  if (s.pet) pet.place(s.pet.x, s.pet.z, s.pet.yaw, s.pet.mv, dt, time);
  if (bossOn) {                                            // the boss and its adds where the record says
    bossFight.applySnap(s.boss, dt, time);
    for (let i = 1; i <= targets; i++) dummies[i].setSelected(false);
  } else for (let i = 1; i <= targets; i++) {
    dummies[i].root.visible = !s.gone[i];
    if (!!s.dead[i] !== replayDead[i]) { replayDead[i] = !!s.dead[i]; dummies[i].setDead(replayDead[i]); }
    dummies[i].update(dt, time);
    dummies[i].setSelected(false);
  }
  rings.visible = false;
  if (bossOn) bossFight.room.update(time); else chamber.update(time);
  warlock.root.updateMatrixWorld();
  if (cast) { const fx = SPELL_FX[cast.key]; effects.casting(warlock.orbPosition(from), fx ? fx.cast : 0xffffff, cast.p, time, player, dt); }
  else effects.casting(null, 0, 0, time, player, dt);
  for (let i = 1; i <= targetSlots(); i++) {
    const at = bossOn ? { x: dummies[i].x, z: dummies[i].z, y: bossFight.lift(i) } : SPOTS[i];
    effects.setMarks(i, at, i <= targets && !s.dead[i] && !s.gone[i] ? marksAt(i, R.t) : {}, time, bossOn ? bossFight.markScale(i) : 1);
  }
  if (cast && cast.ch && spell && !spell.aoe) {
    beam.material.color.set(cast.key === 'wrack' ? 0xb07cff : 0x8dff9a);
    beam.set(warlock.orbPosition(from), dummies[cast.target || 1].chestAt, time);
  } else beam.hide();
  effects.update(dt, camera.position);
  ghost.update(dt, time, ghostView({ x: s.x, z: s.z, yaw: s.yaw, moving: s.mv }, R.t >= 0 ? R.t : null));
  if (!fastMode) renderer.render(scene, camera);          // the test bot runs without drawing
  for (let i = 1; i <= targetSlots(); i++) {
    const anchor = anchors[i];
    if (i > targets || s.gone[i]) { anchor.visible = false; continue; }
    head.copy(dummies[i].headAt).project(camera);
    anchor.visible = head.z < 1 && Math.abs(head.x) < 1.1 && Math.abs(head.y) < 1.1;
    anchor.x = (head.x * 0.5 + 0.5) * window.innerWidth;
    anchor.y = (-head.y * 0.5 + 0.5) * window.innerHeight;
  }
  hud.floats(time);
  const seconds = Math.max(0, R.t);
  replay.say((spell ? (cast.ch ? 'Channelling ' : 'Casting ') + spell.name : 'Not casting') + '  ·  ' +
             Math.round(seconds > 0.5 ? s.dmg / seconds : 0).toLocaleString('en-US') + ' DPS so far  ·  mana ' + Math.round(100 * s.mana) + '%' +
             (s.life != null && bossOn ? '  ·  health ' + Math.round(100 * s.life) + '%' : '') + (s.boss && s.boss.bn ? '  ·  ' + s.boss.bn : ''));
}

// ---------- a controller ----------
const gamepad = createGamepad({
  walk: function (x, y) { controls.setPad(x, y); },
  turn: function (yaw, pitch) { controls.turn(yaw, pitch); },
  slot: function (i) { press(character.bar[i]); },
  jump: function () { controls.jump(); },
  nextTarget: function () { nextTarget(); },
  pull: function () { togglePull(); },
  cancel: function () { combat.cancel(); },
  pet: function (mode) { petOrder(mode); },
  reset: function () { resetFight(); hud.log('Fight reset.'); },
  review: function () { if (panels.reviewOpen()) panels.hideReview(); else reviewOrEnd(); },
  inUse: function () { hud.setPadLabels(PAD_LABELS); }       // the slots show what to press on the controller
});
// A key or a mouse button: the slots show the keys again.
['keydown', 'mousedown'].forEach(function (type) { window.addEventListener(type, function () { hud.setPadLabels(null); }, true); });

// For checks from the browser console.
window.FW = {
  extras: extras, get challenge() { return challenge; }, get myCurve() { return myCurve; },
  touch: touch, controls: controls, recorder: recorder, encounter: encounter, aids: aids, act: act, bound: bound, shareLink: shareLink, warlock: warlock,
  get keyCodes() { return keyCodes; }, binds: binds, togglePull: togglePull, get pull() { return pull; }, get pullInfo() { return pullInfo; },
  gamepad: gamepad, resultPicture: resultPicture, makeCard: makeCard, get simResults() { return simResults; }, get raceBest() { return raceBest; }, get procLog() { return procLog; },
  player: controls.player, view: controls.view, scene: scene, camera: camera, renderer: renderer, frame: frame,
  speed: speed, watchSpeed: watchSpeed, press: press, setTarget: setTarget, nextTarget: nextTarget, clickScene: clickScene,
  pet: pet, ctx: ctx, effects: effects, dummies: dummies, panels: panels, sound: sound,
  get config() { return config; }, get simResult() { return simResult; },
  ghost: ghost, replay: replay, startReplay: startReplay, endReplay: endReplay, reviewData: reviewData, procSummary: procSummary,
  get combat() { return combat; }, get character() { return character; }, get rings() { return rings; },
  get bossFight() { return bossFight; }, get lair() { return bossFight && bossFight.room; },
  get fast() { return fastMode; }, set fast(v) { fastMode = !!v; },
  resyncClock: function () { clock.getDelta(); },          // after the clock was moved by hand (the test bot)
  fightLog: function () { return hud.fightLog(); },
  startBoss: function (id) { startChallenge(bossChallenge(id)); },
  leaveBoss: function () { if (challenge) startChallenge(null); },
  // Many runs added up (averages, lowest, highest): FW.bossTests('onyxia', { immortal: true }, 20).
  bossTests: function (id, opts, n) { return import('./bossbot.js').then(function (m) { return m.runMany(window.FW, id, opts, n || 10); }); },
  // The boss test bot: FW.bossTest('onyxia', { mode: 'dodge', seed: 1 }).then(r => ...) (js/bossbot.js).
  bossTest: function (id, opts) {
    return import('./bossbot.js').then(function (m) { return m.runBossBot(window.FW, id, opts).then(function (r) { console.log(m.summary(r)); return r; }); });
  }
};
document.getElementById('fatal').hidden = true;            // it runs: whatever was wrong on the way did not matter
