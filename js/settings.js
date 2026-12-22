// The choices that are kept in this browser between visits: build, race, gear, the dummies' health and number, range rings.

const STORE_KEY = 'forever-warlocking.settings';
const DEFAULTS = {
  build: null, race: 'human', dummyHealth: 50000, rings: true, dummies: 1, sound: false,
  fight: { timed: false, seconds: 180, endless: '', moveEvery: 0, moveDuration: 0, hitEvery: 0 },   // how the fight ends (endless: '' | 'full' | 'execute' = infinite health), movement, hits taken
  buildCode: '', settingsCode: '',     // imported from the DPS sim
  homes: {}, keys: null,               // your own places for spells on the bar, and your own keys for the slots
  binds: null,                         // your own keys for walking, jumping, targeting, the pet, stopping a cast
  show: null,                          // the switches in the bar on the right: { rotation, race, callouts }
  latency: 0,                          // milliseconds every key press takes to arrive
  drills: {},                          // your best result per drill or encounter: { id: { grade, pct, dps } }
  bests: {},                           // your best result per fight you set up yourself: { fight: { dps, pct, at } }
  volume: 0.6,                         // how loud the sounds are, 0 to 1
  touchHelp: false,                    // the note about touch controls was shown (touch screens only)
  firstHelp: '',                       // the first steps (not on touch screens): 'open' = shown and not closed yet, 'seen' = closed
  pullSeconds: 5,                      // how long the pull timer counts down
  resultsVersion: 0,                   // bests and drill grades start over when the way they are measured changes
  robe: 'violet', robesSeen: null,     // the robe you wear, and the robes you were already told you earned
  bosses: {},                          // per boss fight: { best: { pct, dps, grade } (a run you lived through), beat: true once you had 100% of the sim }
  demonLook: 'usual', rewardsSeen: [], // the Succubus's look (a boss reward), and the rewards you were already told about
  uiScale: 1, colorBlind: false,       // the interface's size (0.8 to 1.4), and colours that do not lean on red against green
  mySetup: null,                       // your own setup while one from a share link is in use: { build, race, dummies, dummyHealth, fight, latency, buildCode, settingsCode, gearPreset }
  gearPreset: 'p1Bis'                  // the gear every build wears: 'p1Bis' (Phase 1 BiS, the default) | 'preBis' (Realistic Pre-BiS) | 'maxBis' (Max Pre-BiS); an imported code with gear of its own wins
};

// The page may be open in two tabs at once, and both keep their things in the same place. So a tab never writes
// everything it remembers over what the other one kept: it reads what is there now and puts in only what it changed.
// - What you collected or set up piece by piece (KEPT: bests, grades, lessons, bars ...) is put together entry by entry,
//   and a tab hears of the other one's as soon as they are kept. The number: how many levels of names it has
//   ({ days: { day: ... } } is 2), 0 = one value, taken as it is.
// - Choices (build, race, the fight, codes, latency ...) stay each tab's own until it is loaded again: the fight that is
//   running is named after them. In the browser the last one chosen counts.
const KEPT = { bests: 1, drills: 1, bosses: 1, daily: 2, lessons: 2, bars: 1, homes: 1, robesSeen: 0, rewardsSeen: 0 };
const has = function (map, key) { return Object.prototype.hasOwnProperty.call(map, key); };
function isMap(v) { return !!v && typeof v === 'object' && !Array.isArray(v); }
function parse(text) { try { const v = JSON.parse(text); return isMap(v) ? v : {}; } catch (e) { return {}; } }
// What is kept under a name right now (null: nothing). Undefined when this browser does not let the page look.
function onDisk(name) { try { return window.localStorage.getItem(name); } catch (e) { return undefined; } }

const first = onDisk(STORE_KEY);
let saved = parse(first);
let base = parse(first);                                   // what was there when this tab last looked: tells its own changes from the other tab's
const unwritten = {};                                      // changed here, but the browser refused to keep it (yet)

// Somebody new here: nothing of theirs was kept when the page opened (no choice, no best, no lesson, no name, no fight).
// Looked at once, before this visit keeps anything (a share link's setup, say). What the page writes by itself on every
// first visit (resultsVersion, empty lists) does not count.
export const newPlayer = (function () {
  function filled(v) { return v !== null && v !== '' && !(typeof v === 'object' && !Object.keys(v).length); }
  return !Object.keys(saved).some(function (k) { return k !== 'resultsVersion' && k !== 'firstHelp' && filled(saved[k]); }) &&
    !['names', 'history', 'progress'].some(function (name) { return filled(parse(onDisk(STORE_KEY.replace('settings', name)))); });
})();

// Mine and theirs, both grown out of `was`: an entry I did not touch is theirs, one I changed (or took out) is mine.
function merge(was, mine, theirs, levels) {
  if (!levels || !isMap(mine) || !isMap(theirs)) return mine;
  const old = isMap(was) ? was : {}, out = Object.assign({}, theirs);
  Object.keys(Object.assign({}, old, mine)).forEach(function (k) {
    if (JSON.stringify(mine[k]) === JSON.stringify(old[k])) return;
    if (has(mine, k)) out[k] = merge(old[k], mine[k], theirs[k], levels - 1); else delete out[k];
  });
  return out;
}
// Takes over what another tab kept (not what this one changed and could not write).
function takeOver(all) {
  Object.keys(KEPT).forEach(function (k) {
    if (unwritten[k]) return;
    if (has(all, k)) saved[k] = all[k]; else delete saved[k];
  });
}

export function getSetting(key) {
  return saved[key] !== undefined && saved[key] !== null ? saved[key] : DEFAULTS[key];
}

export function setSetting(key, value) {
  saved[key] = value;
  unwritten[key] = true;
  const text = onDisk(STORE_KEY);
  if (text === undefined) return;                          // no storage here: the choice lasts until the page is closed
  const all = parse(text);
  Object.keys(unwritten).forEach(function (k) { all[k] = saved[k] = merge(base[k], saved[k], all[k], KEPT[k]); });
  takeOver(all);
  const now = JSON.stringify(all);
  try {
    window.localStorage.setItem(STORE_KEY, now);
  } catch (e) {
    return;                                                // private windows may refuse, or it is full: tried again with the next change
  }
  base = parse(now);
  Object.keys(unwritten).forEach(function (k) { delete unwritten[k]; });
}

// The other tab kept something (the browser tells every tab but the one that wrote; key null = all was cleared).
if (typeof window !== 'undefined' && window.addEventListener) window.addEventListener('storage', function (e) {
  if (e.key !== null && e.key !== STORE_KEY) return;
  const text = onDisk(STORE_KEY);
  if (text === undefined) return;
  takeOver(parse(text));
  // Only for these: the base of something still unwritten here stays what it was.
  const all = parse(text);
  Object.keys(KEPT).forEach(function (k) { if (!unwritten[k]) base[k] = all[k]; });
});

// Things that grow get a store of their own, so the settings stay small: 'history' (your last results per fight) and
// 'curves' (the damage curve of your best per fight). Each is one object kept under its own name.
// It is read again whenever another tab has written it since. So: get it, change it and save it in one go, and do not
// hold on to the object for later.
const stores = {}, storeTexts = {};
export function getStore(name) {
  const text = onDisk(STORE_KEY.replace('settings', name));
  if (!stores[name] || (text !== undefined && text !== storeTexts[name])) { stores[name] = parse(text); storeTexts[name] = text; }
  return stores[name];
}
export function saveStore(name) {
  const text = JSON.stringify(stores[name] || {});
  try { window.localStorage.setItem(STORE_KEY.replace('settings', name), text); storeTexts[name] = text; } catch (e) { /* as above: this tab goes on with its own */ }
}

export const DUMMY_HEALTH_MIN = 100;
export const DUMMY_HEALTH_MAX = 100000000;

// Turns what was typed into a health pool, or null when it is not a usable number ("25k" and "1.5m" are understood).
export function parseHealth(text) {
  const match = String(text).replace(/[\s,_']/g, '').toLowerCase().match(/^(\d+(?:\.\d+)?)([km]?)$/);
  if (!match) return null;
  const value = Math.round(parseFloat(match[1]) * (match[2] === 'k' ? 1000 : match[2] === 'm' ? 1000000 : 1));
  return value >= DUMMY_HEALTH_MIN && value <= DUMMY_HEALTH_MAX ? value : null;
}
