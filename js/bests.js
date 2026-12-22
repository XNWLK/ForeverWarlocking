// Your bests, and when one no longer compares with a new fight because the numbers have changed since.
// A best stays what it is: it only gets a mark, and the reason to read. Two ways to tell:
// - the sim's average for the very same fight is another one today than when the best was made (a new version of the sim);
// - this game's own rules were put right since (CHANGES below; add a line there when a fix moves the player's numbers).

// at: when it went live; procs: only fights in gear with item effects of its own are touched; id: only this challenge.
const CHANGES = [
  { at: Date.UTC(2026, 11, 21, 23, 50), key: 'adds', id: 'adds' },
  { at: Date.UTC(2026, 11, 21, 23, 50), key: 'items', procs: true }
];
const WHY = {
  sim: 'It is from an older version of the numbers: the sim reaches another average in this fight today.',
  adds: 'It is from before 22 December 2026, when the adds in this fight came later.',
  items: 'It is from before 22 December 2026: until then, item effects went off too rarely in every fight after a Reset.'
};

// best: { dps, pct, at, sim (the sim's average then), old (found out earlier) }
// now: { sim: the sim's average for the same fight today (0: not known), procs: does its gear have item effects, id: the challenge's }
// Returns the key of the reason, or ''.
export function whyOld(best, now) {
  if (!best) return '';
  if (best.old) return best.old;
  if (now.sim > 0) {
    // A best from before the sim's average was kept with it: worked out from its share, which was rounded to a whole percent.
    const low = best.sim ? best.sim : best.pct ? 100 * best.dps / (best.pct + 0.5) : 0, high = best.sim ? best.sim : best.pct ? 100 * best.dps / (best.pct - 0.5) : 0;
    if (low > 0 && (now.sim < low * 0.995 || now.sim > high * 1.005)) return 'sim';
  }
  const change = CHANGES.filter(function (c) { return (best.at || 0) < c.at && (now.procs || !c.procs) && (!c.id || c.id === now.id); })[0];
  return change ? change.key : '';
}
export function oldText(key) { return WHY[key] || ''; }

// Two setups (as `mySetup` in js/settings.js keeps them) that give the same fight?
export function sameSetup(a, b) {
  function text(s) {
    const f = s.fight || {}, out = [s.build === 'custom' ? s.buildCode : s.build || '', s.race, s.dummies, f.endless || (f.timed ? 't' + f.seconds : s.dummyHealth),
      f.moveEvery > 0 && f.moveDuration > 0 ? f.moveEvery + '-' + f.moveDuration : '', f.hitEvery || 0, f.petDmgTaken || 0, f.fireShield ? f.tankHitEvery || 3 : 0,
      f.soulHarvestEvery || 0, Number(s.latency) || 0, s.settingsCode || '', s.gearPreset];
    return JSON.stringify(out);
  }
  return text(a) === text(b);
}
