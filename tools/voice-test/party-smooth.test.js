// Party Mode's automatic resolution on a 2 GB box: slow frames must lower the scale (they were once hidden by
// the 48 ms cap on the animation's dt), steady frames must not, and the tuned scale is kept for the next opening.
const fs = require('fs'), path = require('path'), assert = require('assert');
const src = fs.readFileSync(path.resolve(__dirname, '../../app/src/main/assets/party.js'), 'utf8');
const css = fs.readFileSync(path.resolve(__dirname, '../../app/src/main/assets/style.css'), 'utf8');
const from = src.indexOf('  var realGap = 0;'), to = src.indexOf('  // What this box could hold');
assert(from > 0 && to > from, 'the governor is in party.js');
const added = [];
const make = new Function('frameInterval', 'document', src.slice(from, to) + '\nreturn { newGov: newGov, step: function (G, v, gap, floor, max) { realGap = gap; return govern(G, v, floor, max); } };');
const run = (frameInterval, gap, n, v) => { const g = make(frameInterval, { documentElement: { classList: { add: c => added.push(c) } } }), G = g.newGov(); for (let i = 0; i < n; i++) v = g.step(G, v, gap, .32, .5); return v; };
assert.strictEqual(run(32, 33.4, 400, .5), .5, 'steady 30 fps keeps full resolution');
assert.strictEqual(added.length, 0, 'and keeps the panels as they are');
assert(run(32, 50, 60, .5) < .5, '20 fps on a 2 GB box lowers the resolution');
assert(run(32, 66, 400, .5) === .32, 'a very slow box settles at the floor, not below');
assert(run(16, 33.4, 60, .5) < .5, '30 fps on a 60 fps box lowers the resolution');
assert(added.indexOf('nx-noblur') >= 0, 'slow frames also drop the live blur');
assert(run(32, 33.4, 400, .4) > .4, 'headroom raises it again');
assert.strictEqual(run(32, 900, 100, .5), .5, 'one-off hitches are ignored');
assert(/govern\(glGov, glScale/.test(src) && /govern\(lumGov, LUM\.scaleK/.test(src) && /realGap = lastFrame \? elapsed : 0/.test(src), 'both layers use real frame time');
assert(/html\.nx-noblur \* \{ backdrop-filter: none !important/.test(css), 'the no-blur rule is present');
console.log('Party Mode smoothness checks passed');
