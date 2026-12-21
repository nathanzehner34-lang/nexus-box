// LIQUID DREAMS X (experimental): real shaders in a real (software) WebGL context.
// Checks the pictures, the music response, the director, the transitions, the quality governor and
// that the original Liquid Dreams still opens untouched. Software GL proves behaviour, never box speed.
// Set LDX_SHOTS=<folder> to keep screenshots of every world.
const fs = require('fs'), path = require('path'), assert = require('assert');
const H = require('./ldx-harness.js');
const shotsDir = process.env.LDX_SHOTS || '';
if (shotsDir) fs.mkdirSync(shotsDir, { recursive: true });
const read = f => fs.readFileSync(path.join(H.assets, f), 'utf8');

// ---- source wiring (no browser) ----
const xp = read('experiences.js'), app = read('app.js'), html = read('index.html'), ldx = read('liquidx.js');
assert(xp.includes('liquiddreams: liquidDreams') && xp.includes('liquidx: liquidX'), 'both Liquid Dreams and Liquid Dreams X are registered');
assert(/function liquidDreams\(\) \{/.test(xp) && xp.includes('var LIQUID_DREAMS_SHADER = `'), 'the original Liquid Dreams engine is still in place');
assert(html.includes('data-act="liquiddreams"') && html.includes('data-act="liquidx"'), 'both home tiles exist');
assert(app.includes("case 'liquidx': openExperience(name)") && app.includes("case 'holo': case 'liquiddreams': openExperience(name); break;"), 'the new tile opens it and the original route is unchanged');
assert(!/https?:\/\//.test(ldx.replace(/\/\/[^\n]*/g, '')) && !/fetch\(|XMLHttpRequest|<video|\.mp4|\.webm/.test(ldx), 'no network, no video: everything is generated locally');
assert(!/preserveDrawingBuffer: true/.test(ldx), 'no per-frame full-screen copy on tile-based GPUs');

const start = `var ok=LDX.start({layer:document.getElementById('xp'),A:NX.A,pref:NX.pref,music:NXV}); if(!ok) return {err:LDX.errors};`;
const bridge = `{setPref:function(k,v){store['p_'+k]=v;},getPref:function(k){return store['p_'+k]||'';},meter:function(on){window.__meter=(window.__meter||[]).concat(on);},meterDetail:function(){},isMusicActive:function(){return true;},deviceMemoryGb:function(){return 2;},nowPlaying:function(){return '{}';},thermalStatus:function(){return window.__heat||0;}}`;
function diff(a, b) { let s = 0; for (let i = 0; i < a.length; i += 4) s += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]); return s / (a.length / 4 * 3); }

(async () => {
  // ---- A. every world compiles, draws a real picture, and answers the music ----
  const A = await H.run('worlds', H.page({ bridge }), start + `
    LDX.setAuto(false); var T=LDX._test; if(!T.compileAll()) return {err:LDX.errors};
    T.setLevel(3,'full'); SIM.play('edm','Test Song|Artist');
    var out={worlds:{},ids:LDX.worlds.map(function(w){return w.id;})};
    for(var i=0;i<out.ids.length;i++){
      var id=out.ids[i]; LDX.setWorld(id,true); await sleep(3200);
      var w={stats:stats(),thumb:thumb()}; ${shotsDir ? 'w.shot=shot(.92);' : ''}
      out.worlds[id]=w;
    }
    out.music=LDX.debug().music;
    // the same world, silent then loud, with the clock frozen: only the music changed
    SIM.stop(); await sleep(1900); T.pause();
    out.react={};
    for(i=0;i<out.ids.length;i++){
      LDX.setWorld(out.ids[i],true); var m=T.music(), now=performance.now();
      for(var k=0;k<6;k++){ m.bass=m.sub=m.mid=m.high=m.kick=m.snare=m.hat=m.energy=m.vocal=0; T.step(now,0); }
      var quiet=thumb();
      for(k=0;k<6;k++){ m.bass=m.sub=.9;m.mid=.8;m.high=.8;m.kick=1;m.snare=.8;m.hat=.9;m.energy=.9;m.vocal=.7;m.kickAt=now-60;m.kickStr=1; T.director().bolts=[1,1,1,1]; T.step(now,0); }
      out.react[out.ids[i]]={quiet:quiet,loud:thumb()};
    }
    out.debug=LDX.debug(); out.errs=window.__errs;
    // closing releases everything and hands the music feed back
    var feedBefore=Nexus._meter6; LDX.stop();
    out.closed={running:LDX.running(),canvases:document.querySelectorAll('#xp canvas').length,ui:document.querySelectorAll('.ldx-ui').length,feedRestored:!Nexus._meter6._ldx,feedWasTapped:!!feedBefore._ldx};
    var again=LDX.start({layer:document.getElementById('xp'),A:NX.A,pref:NX.pref,music:NXV}); out.reopened=again&&LDX.running(); LDX.stop();
    return out;`, { size: '960,560', timeout: 300000 });
  assert(!A.err, 'shaders compile: ' + JSON.stringify(A.err));
  assert.deepStrictEqual(A.errs, [], 'no script errors');
  assert(A.ids.length >= 6, 'at least six worlds');
  assert(A.music.live && A.music.kicks > 10 && A.music.bpm > 110 && A.music.bpm < 145, 'the shared analysis hears the song: ' + JSON.stringify(A.music));
  A.ids.forEach(id => {
    const s = A.worlds[id].stats;
    assert(s.lum > 9 && s.lum < 170, id + ' is neither black nor blown out (brightness ' + s.lum.toFixed(1) + ')');
    assert(s.white < .05, id + ' is not washed out to white (' + (s.white * 100).toFixed(1) + '% white)');
    assert(s.sat > .3, id + ' keeps rich colour (saturation ' + s.sat.toFixed(2) + ')');
    const r = A.react[id], d = diff(r.quiet, r.loud);
    assert(d > 2.5, id + ' visibly answers the music (change ' + d.toFixed(1) + ')');
    if (shotsDir) H.saveDataUrl(A.worlds[id].shot, path.join(shotsDir, id + '.jpg'));
  });
  for (let i = 0; i < A.ids.length; i++) for (let j = i + 1; j < A.ids.length; j++) {
    const d = diff(A.worlds[A.ids[i]].thumb, A.worlds[A.ids[j]].thumb);
    assert(d > 9, A.ids[i] + ' and ' + A.ids[j] + ' are visibly different worlds (' + d.toFixed(1) + ')');
  }
  assert(A.closed.feedWasTapped && A.closed.feedRestored && !A.closed.running && A.closed.canvases === 1 && A.closed.ui === 0, 'closing removes the canvas and UI and restores the music feed: ' + JSON.stringify(A.closed));
  assert(A.reopened, 'it opens again after closing');
  console.log('worlds ok:', A.ids.map(id => id + ' lum ' + A.worlds[id].stats.lum.toFixed(0) + ' sat ' + A.worlds[id].stats.sat.toFixed(2)).join(' | '));

  // ---- B. the director: different music, different worlds; changes are seamless ----
  const B = await H.run('director', H.page({ bridge }), start + `
    var T=LDX._test; if(!T.compileAll()) return {err:LDX.errors};
    T.setLevel(1,'full'); LDX.setAuto(true);
    var out={seen:{},minLum:999,trans:[]};
    async function listen(song,ms){
      SIM.play(song,song+' song|x'); var t0=performance.now(),worlds={},midShot=null;
      while(performance.now()-t0<ms){ await sleep(350); var d=LDX.debug(); worlds[d.world]=1;
        if(d.xf>.25&&d.xf<.8){ var s=stats(); out.minLum=Math.min(out.minLum,s.lum); out.trans.push({xf:d.xf,lum:s.lum,to:d.world}); ${shotsDir ? "if(!out.transShot) out.transShot=shot(.92);" : ''} } }
      var d2=LDX.debug(); return {world:d2.world,feat:d2.music.feat,scores:d2.scores,worlds:Object.keys(worlds),bpm:d2.music.bpm};
    }
    out.ambient=await listen('ambient',17000);
    out.rock=await listen('rock',17000);
    out.hiphop=await listen('hiphop',15000);
    out.ids=LDX.worlds.map(function(w){return w.id;}); out.final=LDX.debug(); out.errs=window.__errs; LDX.stop(); return out;`, { size: '640,360', timeout: 300000 });
  assert(!B.err, 'shaders compile: ' + JSON.stringify(B.err));
  assert.deepStrictEqual(B.errs, [], 'no script errors');
  assert(B.rock.feat.drive > B.ambient.feat.drive + .25 && B.ambient.feat.calm > B.rock.feat.calm + .25, 'the song character separates calm from driving music: ' + JSON.stringify([B.ambient.feat, B.rock.feat]));
  assert(B.hiphop.feat.bass > B.rock.feat.bass, 'bass-heavy music reads as bass-heavy');
  const top = sc => sc.indexOf(Math.max(...sc));
  assert(B.trans.length > 0, 'a new song brings a change of world');
  assert(B.minLum > 4, 'no black frame during a transition (darkest ' + B.minLum.toFixed(1) + ')');
  const visited = new Set([...B.ambient.worlds, ...B.rock.worlds, ...B.hiphop.worlds]);
  assert(visited.size >= 3, 'different songs lead through different worlds: ' + [...visited].join(','));
  assert(B.ambient.world !== B.rock.world || B.rock.world !== B.hiphop.world, 'genres do not all end in the same world');
  assert(B.final.xf === 1 || B.final.xf > 0, 'transition state is sane');
  if (shotsDir && B.transShot) H.saveDataUrl(B.transShot, path.join(shotsDir, 'transition.jpg'));
  console.log('director ok: ambient ->', B.ambient.world, '| rock ->', B.rock.world, '| hiphop ->', B.hiphop.world, '| visited', [...visited].join(','), '| top scores', B.ids[top(B.ambient.scores)], B.ids[top(B.rock.scores)]);

  // ---- C. the governor: measured pacing moves quality and frame rate; heat eases the load ----
  const C = await H.run('governor', H.page({ bridge }), start + `
    var T=LDX._test; if(!T.compileAll()) return {err:LDX.errors};
    LDX.setAuto(false); T.pause(); await sleep(100);
    var G=T.gov(), out={log:[]}, now=1000;
    G.vs=16.67; G.vsN=999; G.mode='full'; G.level=6; T.unlock(); T.setLevel(6,'full'); T.unlock();
    function feed(n,dt,label){ for(var i=0;i<n;i++){ now+=dt; T.govFrame(now,dt); } var d=LDX.debug().perf; out.log.push({label:label,mode:d.mode,level:d.level,scene:d.scene}); return d; }
    T.step(performance.now(),16); out.sceneAt6=LDX.debug().perf.scene;
    out.slow=feed(900,40,'frames arriving at 40 ms');            // far too slow for 60
    T.step(performance.now(),33); out.afterResize=stats();          // the picture survives buffer changes
    out.half=feed(400,33.4,'steady at the half rate');
    out.climb=feed(2400,33.4,'still steady: quality climbs');
    out.probeFailed=LDX.debug().perf.mode;                          // it tried every refresh at 33 ms frames, and came back
    now+=700000; out.full=feed(600,16.7,'every refresh holds');    // later (after the retry wait) the full rate does hold
    window.__heat=3; now+=6000; out.hot=feed(200,16.7,'box reports severe heat');
    window.__heat=0;
    out.saved=store['p_ldx.perf']||''; out.errs=window.__errs; LDX.stop(); return out;`, { size: '640,360', timeout: 200000 });
  assert(!C.err, 'shaders compile');
  assert(C.slow.mode === 'half' && C.slow.level <= 4, 'too slow for every refresh: falls back to a locked half rate, then lowers quality: ' + JSON.stringify(C.log));
  assert(C.afterResize.lum > 4, 'the picture is carried across a resolution change');
  assert(C.climb.level > C.slow.level || C.climb.mode === 'full', 'with room to spare the quality climbs back');
  assert(C.probeFailed === 'half', 'a failed try at the full rate returns to the half rate');
  assert(C.full.mode === 'full', 'when every refresh holds it returns to the full rate: ' + JSON.stringify(C.log));
  assert(C.hot.mode === 'half' && C.hot.level <= 4, 'severe heat eases the load: ' + JSON.stringify(C.hot));
  assert(/"worlds"/.test(C.saved), 'what this GPU could hold is remembered per world');
  console.log('governor ok:', C.log.map(l => l.label + ' -> ' + l.mode + ' L' + l.level + ' ' + l.scene.join('x')).join(' | '));

  // ---- D. inside the real experience engine: X opens and closes, the original still opens ----
  const D = await H.run('shell', H.page({ bridge }).replace('<head>', '<head><base href="' + H.fileUrl(H.assets) + '/">').replace('<script src="' + H.fileUrl(path.join(H.assets, 'liquidx.js')) + '"></script>', '<script>window.NX.A=' + bridge + ';window.NX.stopTalking=function(){};window.NX.resumeAfterTalk=function(){};</script><script src="' + H.fileUrl(path.join(H.assets, 'experiences.js')) + '"></script>'), `
    var out={}; out.opened=XP.open('liquidx');
    for(var i=0;i<60&&!(window.LDX&&LDX.running());i++) await sleep(100);
    out.running=!!(window.LDX&&LDX.running()); await sleep(1200); out.frames=LDX.debug().frames; out.current=XP.current;
    XP.close(true); out.afterClose={running:LDX.running(),hidden:document.getElementById('xp').classList.contains('hidden')};
    try{ out.original=XP.open('liquiddreams'); await sleep(1500); out.originalDebug=XP.liquidDebug?XP.liquidDebug():null; XP.close(true);}catch(e){out.originalErr=String(e);}
    out.errs=window.__errs; return out;`, { size: '640,360', timeout: 120000 });
  assert(D.opened && D.running && D.frames > 0 && D.current === 'liquidx', 'Liquid Dreams X opens through the experience engine: ' + JSON.stringify(D));
  assert(!D.afterClose.running && D.afterClose.hidden, 'closing the experience stops it');
  assert(D.original === true && !D.originalErr, 'the original Liquid Dreams still opens: ' + JSON.stringify([D.originalErr, D.errs]));
  console.log('shell ok: X frames', D.frames, '| original frames', D.originalDebug && D.originalDebug.frames);
  // ---- E. the on-box speed test: every world at three quality levels, and the result becomes the starting point ----
  const E = await H.run('speedtest', H.page({ bridge }), start + `
    var out=await new Promise(function(res){ LDX.benchmark(function(r){res(r);}, .7); });
    await sleep(300); return {bench:out,saved:store['p_ldx.perf']||'',savedBench:!!store['p_ldx.bench'],debug:LDX.debug(),errs:window.__errs};`, { size: '480,300', timeout: 200000 });
  assert(!E.err && E.bench.results.length >= 6 && E.bench.results.every(r => r.levels && r.levels.length === 3 && r.levels.every(l => l.fps > 0)), 'the speed test measures every world at three levels: ' + JSON.stringify(E.bench.results).slice(0, 400));
  assert(E.bench.gpu.renderer && E.bench.canvas[0] > 0 && E.savedBench, 'it records the GPU and the screen');
  assert(Object.keys(JSON.parse(E.saved).worlds).length === E.bench.results.length && !E.debug.benchmark, 'each world then starts where it measured well');
  console.log('speed test ok (software GL, not the box):', E.bench.results.map(r => r.world + ' ' + r.levels.map(l => l.fps).join('/')).join(' | '));
  console.log('Liquid Dreams X checks passed');
})().catch(e => { console.error(e); process.exit(1); });
