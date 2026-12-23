// Night Drive's automatic picture quality (ndGovernor in experiences.js), run on simulated frame timings.
// It is the real code, lifted out of the file and given a fake clock, a fake graphics chip and fake storage:
// what is proved is the decisions it makes (never the speed of any real box).
const fs = require('fs'), path = require('path'), assert = require('assert');
const root = path.resolve(__dirname, '../..');
const xp = fs.readFileSync(path.join(root, 'app/src/main/assets/experiences.js'), 'utf8');
const a = xp.indexOf('  var ND_LEVELS = ['), b = xp.indexOf("  var MET_A = ['mA0'");
assert(a > 0 && b > a, 'the governor is in experiences.js');
function make(opts) {
  opts = opts || {};
  const store = opts.store || {};
  const glStub = { RENDERER: 1, getExtension: () => ({ UNMASKED_RENDERER_WEBGL: 2 }), getParameter: () => opts.gpu || 'Mali-G52' };
  const env = { N: { pref: k => store[k] || '' }, A: { thermalStatus: () => env.heat }, gl: glStub, reportedMemoryGb: opts.mem || 2, ndSave: (k, v) => { store[k] = String(v); }, document: { hidden: false }, heat: 0 };
  const f = new Function('N', 'A', 'gl', 'reportedMemoryGb', 'ndSave', 'document', xp.slice(a, b) + '\nreturn { ndGovernor: ndGovernor, ND_LEVELS: ND_LEVELS, ndGpuPower: ndGpuPower };');
  const M = f(env.N, env.A, env.gl, env.reportedMemoryGb, env.ndSave, env.document);
  let changes = 0; const G = M.ndGovernor(() => { changes++; });
  return { G, M, store, env, changes: () => changes };
}
// Simulates a box: a frame at full size costs `cost` ms; the cost falls with the pixels drawn. Returns the state after `secs`.
function drive(S, cost, secs, hz) {
  const G = S.G, vs = 1000 / (hz || 60); let now = S.now || 1000, due = now, t0 = now;
  while (now - t0 < secs * 1000) {
    now += vs;
    if (now + 1e-6 < due) continue;                 // the previous frame is still being drawn: this refresh is missed
    const before = G.div + ':' + G.level;
    if (G.tick(now)) { const sc = S.M.ND_LEVELS[G.level]; due = now + cost * sc * sc; }
    void before;
  }
  S.now = now; return { div: G.div, level: G.level, scale: S.M.ND_LEVELS[G.level] };
}
// ---- the ladder and the first guess ----
{
  const S = make();
  assert.strictEqual(S.M.ND_LEVELS.length, 10); assert.strictEqual(S.M.ND_LEVELS[9], 1);
  for (let i = 1; i < 10; i++) assert(S.M.ND_LEVELS[i] > S.M.ND_LEVELS[i - 1], 'levels rise');
  assert(S.M.ndGpuPower('Adreno (TM) 610') > S.M.ndGpuPower('Mali-T720') && S.M.ndGpuPower('Mali-G52') >= 3, 'stronger chips start higher');
  S.G.load('rings', 0);
  assert(S.G.div >= 1 && S.G.div <= 3 && S.M.ND_LEVELS[S.G.level], 'a first guess is always a valid setting: ' + S.G.div + '/' + S.G.level);
  const weak = make({ gpu: 'Mali-T720' }); weak.G.load('forest', 2);
  const strong = make({ gpu: 'Adreno (TM) 730', mem: 8 }); strong.G.load('rings', 0);
  const old = [.39, .36, .34];   // what the three worlds were drawn at on a 2 GB box before the governor
  ['rings', 'cosmic', 'forest'].forEach((w, i) => { const b = make({ gpu: 'Mali-G52', mem: 2 }); b.G.load(w, i); assert(b.G.div === 3 && b.M.ND_LEVELS[b.G.level] <= old[i] + .035, 'a 2 GB box starts ' + w + ' no heavier than it used to run: ' + JSON.stringify([b.G.div, b.M.ND_LEVELS[b.G.level]])); });
  assert(weak.G.div >= 2 && strong.G.div === 1 && strong.G.level >= 6, 'a weak chip starts at a slower rate, a strong one at every refresh and sharp: ' + JSON.stringify([weak.G.div, weak.G.level, strong.G.div, strong.G.level]));
}
// ---- a strong box climbs to the full screen at every refresh ----
{
  const S = make({ gpu: 'unknown-gpu', mem: 2 }); S.G.load('rings', 0);
  const start = { div: S.G.div, level: S.G.level };
  const r = drive(S, 6, 240);
  assert(r.div === 1 && r.level === 9, 'a box with power to spare reaches full resolution at 60: ' + JSON.stringify([start, r]));
}
// ---- a weak box settles on a steady slower rate instead of stuttering, and never thrashes ----
{
  const S = make({ gpu: 'unknown-gpu', mem: 2 }); S.G.load('rings', 0);
  const r = drive(S, 150, 300);          // full size would take 150 ms a frame
  const fit = 150 * r.scale * r.scale, budget = 16.67 * r.div;
  assert(fit < budget * 1.15, 'it settles where frames fit their time slot: ' + JSON.stringify(r) + ' needs ' + fit.toFixed(1) + ' ms of ' + budget.toFixed(1));
  assert(r.div >= 2, 'a slow box runs at a steady half or third rate: ' + JSON.stringify(r));
  const c0 = S.changes(); const r2 = drive(S, 150, 300);
  assert(S.changes() - c0 <= 14, 'once settled it rarely changes size (' + (S.changes() - c0) + ' changes in five minutes)');
  assert(Math.abs(r2.level - r.level) <= 2, 'and stays near the same picture: ' + JSON.stringify([r, r2]));
}
// ---- a middling box prefers a smooth rate to a few more pixels ----
{
  const S = make({ gpu: 'unknown-gpu', mem: 2 }); S.G.load('rings', 0);
  const r = drive(S, 40, 400);           // full size at 60 is out of reach; about 60% of the screen at 60 fits
  assert(r.div === 1 && r.scale >= .5 && r.scale <= .7, 'it holds every refresh at the sharpness that fits: ' + JSON.stringify(r));
}
// ---- what it learned is remembered, per world and per chip ----
{
  const S = make({ gpu: 'unknown-gpu', mem: 2 }); S.G.load('rings', 0); const r = drive(S, 40, 400); S.G.save();
  const saved = JSON.parse(S.store['nd.perf']);
  assert(saved.gpu === 'unknown-gpu' && saved.worlds.rings.level === r.level && saved.worlds.rings.div === r.div, 'the setting is saved: ' + S.store['nd.perf']);
  const again = make({ gpu: 'unknown-gpu', mem: 2, store: S.store }); again.G.load('rings', 0);
  assert(again.G.level === r.level && again.G.div === r.div && again.G.source === 'remembered', 'the next drive starts already tuned');
  again.G.load('forest', 2);
  assert(again.G.source === 'learned from other worlds' && (again.G.div > r.div || again.G.level < r.level), 'a heavier world not driven yet starts lower: ' + JSON.stringify([again.G.div, again.G.level]));
  const other = make({ gpu: 'Mali-G52', mem: 2, store: S.store }); other.G.load('rings', 0);
  assert(other.G.source === 'first guess from the chip', 'a different graphics chip starts over');
}
// ---- heat: the box reports it and the picture eases off ----
{
  const S = make({ gpu: 'unknown-gpu', mem: 8 }); S.G.load('rings', 0); drive(S, 6, 200);
  assert(S.G.div === 1 && S.G.level === 9);
  S.env.A.thermalStatus = () => 3; const r = drive(S, 6, 30);
  assert(r.div >= 2 && r.level <= 4, 'severe heat drops to a lighter picture: ' + JSON.stringify(r));
}
// ---- a pause (app in the background) is not mistaken for slow frames ----
{
  const S = make({ gpu: 'unknown-gpu', mem: 8 }); S.G.load('rings', 0); drive(S, 6, 200);
  const lvl = S.G.level, c0 = S.changes(); S.now += 60000; S.G.tick(S.now); drive(S, 6, 20);
  assert(S.G.level === lvl && S.changes() === c0, 'coming back from a pause changes nothing');
}
assert(xp.includes('}, 60, 20, gov);') && xp.includes("if (pace) { if (!pace.tick(now)) return; last = now; draw(now); return; }"), 'Night Drive is drawn on the governor\'s schedule');
console.log('Night Drive governor: valid first guess, climbs when it can, settles steadily when it cannot, prefers smoothness, remembers per world and chip, eases off in heat, ignores pauses.');
