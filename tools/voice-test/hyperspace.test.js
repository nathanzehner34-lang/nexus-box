// HYPERSPACE: the endless flight through wormholes and light tunnels. It runs on the Liquid Dreams X engine
// (liquidx.js) with its own worlds, settings and saved looks. Real shaders in headless Chrome's WebGL:
// every tunnel compiles, draws a real picture (not black, not washed out to white), keeps moving, answers
// the music, never shows the same stretch twice, and leaves Liquid Dreams X exactly as it was.
// Software GL: it proves pictures and behaviour, not speed.   Optional: node hyperspace.test.js <shots-dir>
const fs = require('fs'), path = require('path'), assert = require('assert');
const H = require('./ldx-harness.js');
const shotsDir = process.argv[2] ? path.resolve(process.argv[2]) : '';
const src = fs.readFileSync(path.join(H.root || path.resolve(__dirname, '../..'), 'app/src/main/assets/liquidx.js'), 'utf8');
const bridge = `{setPref:function(k,v){store['p_'+k]=v;},getPref:function(k){return store['p_'+k]||'';},meter:function(){},meterDetail:function(){},isMusicActive:function(){return true;},deviceMemoryGb:function(){return 2;},nowPlaying:function(){return '{}';},thermalStatus:function(){return 0;}}`;
function diff(a, b) { let s = 0; for (let i = 0; i < a.length; i += 4) s += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]); return s / (a.length / 4 * 3); }
const WANT = ['wormhole', 'lightspeed', 'gates', 'conduit', 'horizon'];

// the flight clock handed to a Hyperspace tunnel starts over with each tunnel, so its numbers stay small and exact
assert(src.includes("WORLDS[D.world].set === 'hyper' ? D.T - D.tBase + 20 + D.seed * 400 : D.T"), 'flight time is measured from the start of each tunnel, from a random point on the route');
assert((src.match(/set: 'hyper'/g) || []).length === WANT.length + 1, 'five Hyperspace worlds');

(async () => {
  const R = await H.run('hyper', H.page({ bridge, prefs: `store['p_ldx.settings']=JSON.stringify({world:'prism',speed:1.4});` }), `
    var out={};
    out.ldxIds=LDX.worlds.map(function(w){return w.id;});
    var ok=LDX.start({layer:document.getElementById('xp'),A:NX.A,pref:NX.pref,music:NXV,mode:'hyper'}); if(!ok) return {err:LDX.errors};
    var T=LDX._test; out.first=LDX.debug(); out.title=T.ui().querySelector('.ld-panel header b').textContent;
    out.listed=Array.prototype.map.call(T.ui().querySelectorAll('[data-env]'),function(e){return e.dataset.env;});
    if(!T.compileAll()) return {err:LDX.errors};
    LDX.setAuto(false); T.setLevel(2,'full'); SIM.play('edm','Test Song|Artist');
    out.ids=LDX.hyperWorlds.map(function(w){return w.id;}); out.worlds={};
    for(var i=0;i<out.ids.length;i++){
      var id=out.ids[i]; LDX.setWorld(id,true); await sleep(2600);
      var w={stats:stats(),a:thumb()}; ${shotsDir ? 'w.shot=shot(.92);' : ''}
      await sleep(1500); w.b=thumb();
      // a second visit to the same tunnel is a different stretch of the route
      LDX.setWorld(out.ids[(i+1)%out.ids.length],true); await sleep(200); LDX.setWorld(id,true); await sleep(2600); w.c=thumb();
      out.worlds[id]=w;
    }
    // silent, then loud, with the clock frozen: only the music changed
    SIM.stop(); await sleep(1900); T.pause(); out.react={};
    var now=performance.now();
    for(i=0;i<out.ids.length;i++){
      LDX.setWorld(out.ids[i],true); var mu=T.music(), keep={};
      ['bass','sub','kick','energy','mid','high','hat','snare'].forEach(function(k){keep[k]=mu[k];mu[k]=0;});
      T.step(now,0);T.step(now,0); var q=T.pixels(); var qa=Array.prototype.slice.call(q,0,q.length);
      ['bass','sub','kick','energy','mid','high','hat','snare'].forEach(function(k){mu[k]=.9;});
      T.step(now,0);T.step(now,0); var l=T.pixels(); var s=0; for(var j=0;j<l.length;j+=4)s+=Math.abs(l[j]-qa[j])+Math.abs(l[j+1]-qa[j+1])+Math.abs(l[j+2]-qa[j+2]);
      out.react[out.ids[i]]=s/(l.length/4*3);
      ['bass','sub','kick','energy','mid','high','hat','snare'].forEach(function(k){mu[k]=keep[k];});
    }
    // left alone it moves on to another tunnel by itself; its settings are its own
    LDX.setAuto(true); var D=T.director(); var before=LDX.debug().world; D.maxDwell=0; D.since=performance.now()-30000;
    for(i=0;i<40&&LDX.debug().world===before;i++){T.step(performance.now(),33);await sleep(30);} out.autoMoved=LDX.debug().world!==before; out.autoTo=LDX.debug().world;
    T.ui().querySelector('[data-setting="speed"]').value='0.6'; T.ui().querySelector('[data-setting="speed"]').dispatchEvent(new Event('change',{bubbles:true}));
    out.saved={hsx:store['p_hsx.settings']||'',ldx:store['p_ldx.settings']||''};
    LDX.stop();
    // Liquid Dreams X afterwards: its own worlds and its own saved settings, untouched
    LDX.start({layer:document.getElementById('xp'),A:NX.A,pref:NX.pref,music:NXV}); var d=LDX.debug();
    out.back={mode:d.mode,world:d.world,speed:d.settings.speed,listed:LDX._test.ui().querySelectorAll('[data-env]').length,title:LDX._test.ui().querySelector('.ld-panel header b').textContent};
    LDX.stop(); out.errs=window.__errs; return out;`, { size: '640,360', timeout: 400000 });
  assert(!R.err, 'shaders compile: ' + JSON.stringify(R.err || '').slice(0, 3000));
  assert.deepStrictEqual(R.errs, [], 'no script errors');
  assert.deepStrictEqual(R.ids, WANT, 'the five tunnels');
  assert.deepStrictEqual(R.listed, WANT, 'the controls list only the Hyperspace tunnels');
  assert(R.first.mode === 'hyper' && R.first.world === 'wormhole' && R.title === 'Hyperspace', 'it opens as Hyperspace, in the Wormhole');
  assert(R.ldxIds.length === 12 && !R.ldxIds.some(id => WANT.includes(id)), 'Liquid Dreams X keeps its own twelve worlds, with none of these in it');
  WANT.forEach(id => {
    const w = R.worlds[id], s = w.stats;
    assert(s.lum > 9 && s.lum < 150, id + ': a real picture, neither black nor blown out (brightness ' + s.lum.toFixed(1) + ')');
    assert(s.white < .02, id + ': almost no plain white (' + (s.white * 100).toFixed(2) + '%)');
    assert(s.dark < .93, id + ': not an empty screen (' + (s.dark * 100).toFixed(0) + '% dark)');
    assert(s.sat > .25, id + ': colourful, not grey (' + s.sat.toFixed(2) + ')');
    assert(diff(w.a, w.b) > 2, id + ': it keeps moving (' + diff(w.a, w.b).toFixed(1) + ')');
    assert(diff(w.a, w.c) > 2, id + ': a second visit shows a different stretch (' + diff(w.a, w.c).toFixed(1) + ')');
    assert(R.react[id] > 1, id + ': it answers the music (' + R.react[id].toFixed(2) + ')');
    if (shotsDir && w.shot) { fs.mkdirSync(shotsDir, { recursive: true }); H.saveDataUrl(w.shot, path.join(shotsDir, id + '.jpg')); }
  });
  assert(R.autoMoved && WANT.includes(R.autoTo), 'left alone it flies on into another tunnel: ' + R.autoTo);
  assert(JSON.parse(R.saved.hsx).speed === 0.6 && JSON.parse(R.saved.ldx).speed === 1.4, 'Hyperspace saves its own settings and leaves Liquid Dreams X\'s alone');
  assert(R.back.mode === 'ldx' && R.back.world === 'prism' && R.back.speed === 1.4 && R.back.listed === 12 && R.back.title === 'Liquid Dreams X', 'Liquid Dreams X opens afterwards exactly as it was: ' + JSON.stringify(R.back));
  console.log('Hyperspace: 5 tunnels compile, draw, move, react to music, never repeat a stretch, change by themselves, and keep their own settings. ' +
    WANT.map(id => id + ' ' + R.worlds[id].stats.lum.toFixed(0)).join(', '));
})().catch(e => { console.error(e); process.exit(1); });
