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
assert(app.includes("pref('homeVer') === '7'") && app.includes("t8.indexOf('liquidx') < 0"), 'a customised home screen gains the Liquid Dreams X tile once, and it can be moved or hidden like any other');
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
  // ---- E. developer diagnostic (no button, never needed in normal use): every world at three fixed levels ----
  const E = await H.run('speedtest', H.page({ bridge }), start + `
    var out=await new Promise(function(res){ LDX.benchmark(function(r){res(r);}, .7); });
    await sleep(300); return {bench:out,saved:store['p_ldx.perf']||'',savedBench:!!store['p_ldx.bench'],debug:LDX.debug(),errs:window.__errs};`, { size: '480,300', timeout: 200000 });
  assert(!E.err && E.bench.results.length >= 6 && E.bench.results.every(r => r.levels && r.levels.length === 3 && r.levels.every(l => l.fps > 0)), 'the speed test measures every world at three levels: ' + JSON.stringify(E.bench.results).slice(0, 400));
  assert(E.bench.gpu.renderer && E.bench.canvas[0] > 0 && E.savedBench, 'it records the GPU and the screen');
  assert(Object.keys(JSON.parse(E.saved).worlds).length === E.bench.results.length && !E.debug.benchmark, 'each world then starts where it measured well');
  console.log('speed test ok (software GL, not the box):', E.bench.results.map(r => r.world + ' ' + r.levels.map(l => l.fps).join('/')).join(' | '));
  // ---- F. plug and play: no button to press, the start point is automatic and it tunes itself while playing ----
  assert(!/data-a="bench"/.test(ldx), 'there is no speed-test button: nothing for the user to run');
  const F = await H.run('auto', H.page({ bridge }), start + `
    var out={first:LDX.debug().perf}; var T=LDX._test, G=T.gov(); LDX.setAuto(false);
    T.pause(); await sleep(50); G.vs=16.67; G.vsN=999;
    var now=5000; function feed(n,dt){ for(var i=0;i<n;i++){ now+=dt; T.govFrame(now,dt); } return LDX.debug().perf; }
    out.mercurySettled=feed(1500,33.4);                       // this box can only hold the half rate in Mercury
    LDX.setWorld('fractal',true); out.fractalStart=LDX.debug().perf;   // a heavier world it has never run
    LDX.setWorld('prism',true); out.prismStart=LDX.debug().perf;       // a lighter one
    LDX.setWorld('mercury',true); out.mercuryAgain=LDX.debug().perf;
    out.saved=JSON.parse(store['p_ldx.perf']||'{}'); LDX.stop();
    // next launch, same chip: it starts where it settled, with no warm-up search
    LDX.start({layer:document.getElementById('xp'),A:NX.A,pref:NX.pref,music:NXV}); out.relaunch=LDX.debug().perf; LDX.stop();
    // a different chip: old results are ignored and it starts from a fresh guess
    var p=JSON.parse(store['p_ldx.perf']); p.gpu='Some Other GPU'; store['p_ldx.perf']=JSON.stringify(p);
    LDX.start({layer:document.getElementById('xp'),A:NX.A,pref:NX.pref,music:NXV}); out.otherChip=LDX.debug().perf; LDX.stop();
    out.errs=window.__errs; return out;`, { size: '640,360', timeout: 120000 });
  assert(!F.err && F.first.source === 'first guess from the chip', 'first launch starts from an automatic guess: ' + JSON.stringify(F.first));
  assert(F.mercurySettled.mode === 'half' && F.mercurySettled.source === 'measured', 'it measures while playing and settles by itself: ' + JSON.stringify(F.mercurySettled));
  assert(F.fractalStart.source === 'learned from other worlds' && F.prismStart.source === 'learned from other worlds', 'worlds it has not run yet start from what the others learned');
  const rank = p => (p.mode === 'full' ? 3 : 0) + p.level;
  assert(rank(F.fractalStart) < rank(F.prismStart), 'a heavier world starts lower than a lighter one: ' + JSON.stringify([F.fractalStart, F.prismStart]));
  assert(F.mercuryAgain.source === 'remembered' && F.mercuryAgain.level === F.mercurySettled.level && F.mercuryAgain.mode === 'half', 'coming back to a world resumes where it settled');
  assert(F.relaunch.source === 'remembered' && F.relaunch.mode === 'half', 'the next launch starts already tuned: ' + JSON.stringify(F.relaunch));
  assert(F.otherChip.source === 'first guess from the chip', 'a different graphics chip starts over automatically');
  console.log('plug and play ok: first', F.first.mode, 'L' + F.first.level, '| settled', F.mercurySettled.mode, 'L' + F.mercurySettled.level, '| fractal starts', F.fractalStart.mode, 'L' + F.fractalStart.level, '| prism starts', F.prismStart.mode, 'L' + F.prismStart.level);
  // ---- G. everything the original Liquid Dreams lets you do, in X: dock, panel, sliders, looks, Play All, touch ----
  const origBefore = JSON.stringify({ v: 3, env: 'chrome', color: 'violet', speed: 1.4, movement: .7, audio: 1.2, bass: 1.5, colorSpeed: 1, brightness: .9, detail: 1, complexity: 1, lowMotion: false, touch: true });
  const Gt = await H.run('features', H.page({ bridge, prefs: `store['p_liquidDreams.settings']=${JSON.stringify(origBefore)};store['p_liquidDreams.presets']='[{"name":"Mine","settings":{"v":3,"env":"ether"}}]';` }), start + `
    var T=LDX._test, ui=T.ui(), xp=document.getElementById('xp'), out={}, r=xp.getBoundingClientRect();
    function q(s){return ui.querySelector(s);} function click(s){var el=typeof s==='string'?q(s):s; el.click();}
    function ptr(type,id,fx,fy){ var e=new PointerEvent(type,{pointerId:id,clientX:r.left+r.width*fx,clientY:r.top+r.height*fy,bubbles:true,cancelable:true}); T.canvas().dispatchEvent(e); }
    function setSlider(key,val){ var el=q('[data-setting="'+key+'"]'); el.value=val; el.dispatchEvent(new Event('input',{bubbles:true})); el.dispatchEvent(new Event('change',{bubbles:true})); }
    LDX.setAuto(false); if(!T.compileAll()) return {err:LDX.errors}; T.setLevel(2,'full');
    out.imported=LDX.debug().settings;                                  // sliders tuned in the original come across
    out.dock=['exit','next','shift','controls'].map(function(a){return !!q('.ld-dock [data-action="'+a+'"]');});
    out.panelParts={worlds:ui.querySelectorAll('[data-env]').length,colours:ui.querySelectorAll('[data-color]').length,sliders:ui.querySelectorAll('[data-setting]').length,play:ui.querySelectorAll('[data-play]').length,quick:['auto','lowmotion','shuffle','clean','stats','reset','touch','save'].map(function(a){return !!q('[data-action="'+a+'"]');})};
    click('[data-action="controls"]'); out.panelOpen=LDX.debug().panelOpen; click('[data-action="close"]'); out.panelClosed=!LDX.debug().panelOpen;
    // dock: next world, Color Shift
    var w0=LDX.debug().world; click('[data-action="next"]'); await sleep(300); out.next=[w0,LDX.debug().world];
    var p0=LDX.debug().palette; click('[data-action="shift"]'); out.shift=[p0,LDX.debug().palette,LDX.debug().settings.color];
    click('[data-env="hypnos"]'); await sleep(200); out.pickWorld=LDX.debug().world;
    click('[data-color="magma"]'); out.pickColour=LDX.debug().palette;
    // tap: a colour wave from the finger
    await sleep(2600); ptr('pointerdown',1,.3,.4); ptr('pointerup',1,.3,.4); await sleep(150);
    out.tap={wave:!!LDX.debug().touch.wave,palette:LDX.debug().palette,setting:LDX.debug().settings.color};
    await sleep(2500); out.waveDone=!LDX.debug().touch.wave;
    // press and hold: Gravity Point pulls the picture, drag moves it, release springs back
    T.pause(); var before=thumb(); T.director().grav.held=false;
    ptr('pointerdown',2,.5,.5); await sleep(260); ptr('pointermove',2,.6,.45); out.held=LDX.debug().touch.held;
    for(var i=0;i<25;i++) T.step(performance.now(),33); out.gravity=LDX.debug().touch.gravity; var pulled=thumb();
    out.gravityDiff=0; for(i=0;i<before.length;i++) out.gravityDiff+=Math.abs(before[i]-pulled[i]); out.gravityDiff/=before.length;
    ptr('pointerup',2,.6,.45); for(i=0;i<90;i++) T.step(performance.now(),33); out.released=[LDX.debug().touch.held,Math.abs(LDX.debug().touch.gravity)<.05];
    out.paletteAfterHold=LDX.debug().palette;                           // a hold is not a tap: colours stay
    // two fingers: hue shift
    ptr('pointerdown',3,.3,.5); ptr('pointerdown',4,.7,.5); for(i=0;i<40;i++) T.step(performance.now(),33); out.hue=LDX.debug().touch.hue;
    ptr('pointerup',3,.3,.5); ptr('pointerup',4,.7,.5); for(i=0;i<80;i++) T.step(performance.now(),33); out.hueBack=LDX.debug().touch.hue;
    // touch effects off: taps do nothing
    click('[data-action="touch"]'); var pOff=LDX.debug().palette; ptr('pointerdown',5,.5,.5); ptr('pointerup',5,.5,.5); out.touchOff=[LDX.debug().settings.touch,LDX.debug().palette===pOff]; click('[data-action="touch"]');
    // sliders change the picture
    setSlider('brightness',1.5); var hi=stats().lum; setSlider('brightness',.6); var lo=stats().lum; out.brightness=[lo,hi]; setSlider('brightness',1);
    setSlider('speed',2); out.speed=LDX.debug().settings.speed; setSlider('audio',.3); out.audio=LDX.debug().settings.audio;
    click('[data-action="lowmotion"]'); out.lowMotion=LDX.debug().settings.lowMotion;
    // saved looks
    q('[data-name]').value='Night run'; click('[data-action="save"]'); out.saved=LDX.debug().presets;
    click('[data-action="reset"]'); out.afterReset=LDX.debug().settings;
    click('[data-load="0"]'); await sleep(100); out.afterLoad=LDX.debug().settings;
    click('[data-delete="0"]'); out.afterDelete=LDX.debug().presets;
    q('[data-name]').value='Keeper'; click('[data-action="save"]');
    // Play All
    click('[data-play-secs="visual:10"]'); click('[data-play="visual"]'); out.playOn=LDX.debug().play.visual;
    var D=T.director(), wPlay=LDX.debug().world; for(i=0;i<3;i++) T.step(performance.now(),33); T.step(performance.now()+11000,33); T.step(performance.now()+11050,33); out.playAdvanced=LDX.debug().world!==wPlay; click('[data-play="visual"]');
    click('[data-play="color"]'); var pc=LDX.debug().palette; for(i=0;i<2;i++) T.step(performance.now(),33); T.step(performance.now()+21000,33); out.colourPlay=LDX.debug().palette!==pc; click('[data-play="color"]');
    click('[data-action="shuffle"]'); out.shuffled=LDX.debug().world;
    click('[data-action="clean"]'); out.clean=LDX.debug().clean; ptr('pointerdown',6,.5,.5); ptr('pointerup',6,.5,.5); out.cleanWoke=!LDX.debug().clean;
    click('[data-action="stats"]'); T.step(performance.now(),33); await sleep(50); T.step(performance.now()+600,33); out.statsText=q('.ldx-stats').textContent;
    // Drive calm: moving -> soft and touch paused; stopped -> back by itself
    click('[data-action="lowmotion"]'); if(LDX.debug().settings.lowMotion) click('[data-action="lowmotion"]');
    T.director().wave=null; var normal=stats().lum; T.pause(); LDX._speed=45; T.step(performance.now()+40000,33); out.calmOn=LDX.debug().drive;
    var calmLum=stats().lum, pCalm=LDX.debug().palette; ptr('pointerdown',7,.4,.4); ptr('pointerup',7,.4,.4); out.calm={dimmer:calmLum<normal*.95,touchPaused:LDX.debug().palette===pCalm&&!LDX.debug().touch.wave,lum:[normal,calmLum]};
    LDX._speed=0; var t=performance.now()+45000; T.step(t,33); T.step(t+9500,33); T.step(t+11000,33); out.calmOff=LDX.debug().drive; LDX._speed=undefined;
    out.final=LDX.debug().settings; out.finalPlay=LDX.debug().play; LDX.stop();
    out.origUntouched=[store['p_liquidDreams.settings'],store['p_liquidDreams.presets']];
    out.xpClass=xp.classList.contains('liquid-dreams');
    LDX.start({layer:xp,A:NX.A,pref:NX.pref,music:NXV}); out.restored=LDX.debug().settings; out.restoredLooks=LDX.debug().presets; LDX.stop();
    out.errs=window.__errs; return out;`, { size: '960,640', timeout: 240000 });
  assert(!Gt.err, 'shaders compile with the touch effects: ' + JSON.stringify(Gt.err));
  assert.deepStrictEqual(Gt.errs, [], 'no script errors');
  assert(Gt.imported.speed === 1.4 && Gt.imported.bass === 1.5 && Gt.imported.brightness === .9 && Gt.imported.movement === .7, 'slider settings tuned in the original carry into X: ' + JSON.stringify(Gt.imported));
  assert(Gt.dock.every(Boolean), 'dock: Exit, World, Color Shift, Controls');
  assert(Gt.panelParts.worlds === 7 && Gt.panelParts.colours === 11 && Gt.panelParts.sliders === 8 && Gt.panelParts.play === 2 && Gt.panelParts.quick.every(Boolean), 'panel: worlds, colours, eight sliders, Play All, quick actions, touch switch, saved looks: ' + JSON.stringify(Gt.panelParts));
  assert(Gt.panelOpen && Gt.panelClosed, 'the controls panel opens and closes');
  assert(Gt.next[0] !== Gt.next[1] && Gt.shift[0] !== Gt.shift[1] && Gt.shift[2] === Gt.shift[1], 'Next world and Color Shift work');
  assert(Gt.pickWorld === 'hypnos' && Gt.pickColour === 'magma', 'worlds and colours can be chosen directly');
  assert(Gt.tap.wave && Gt.tap.palette !== 'magma' && Gt.tap.setting === Gt.tap.palette && Gt.waveDone, 'a tap spreads a new colour from the finger: ' + JSON.stringify(Gt.tap));
  assert(Gt.held && Gt.gravity > .6 && Gt.gravityDiff > 1.5 && !Gt.released[0] && Gt.released[1] && Gt.paletteAfterHold === Gt.tap.palette, 'press and hold is Gravity Point, and it springs back: ' + JSON.stringify([Gt.held, Gt.gravity, Gt.gravityDiff, Gt.released]));
  assert(Gt.hue > .6 && Gt.hueBack < .2, 'two fingers shift the hue, and it returns');
  assert(Gt.touchOff[0] === false && Gt.touchOff[1], 'touch effects can be switched off');
  assert(Gt.brightness[1] > Gt.brightness[0] * 1.2 && Gt.speed === 2 && Gt.audio === .3 && Gt.lowMotion === true, 'sliders and Low motion take effect: ' + JSON.stringify(Gt.brightness));
  assert(Gt.saved === 1 && Gt.afterReset.speed === 1 && Gt.afterLoad.speed === 2 && Gt.afterLoad.lowMotion === true && Gt.afterDelete === 0, 'looks can be saved, loaded and deleted; Defaults restores');
  assert(Gt.playOn.on && Gt.playOn.secs === 10 && Gt.playAdvanced && Gt.colourPlay, 'Visual Play All and Colour Play All advance on their own clocks');
  assert(Gt.clean && Gt.cleanWoke && /fps/.test(Gt.statsText) && /vehicle/.test(Gt.statsText), 'Clean screen and Stats work');
  assert(Gt.calmOn.calm && Gt.calm.dimmer && Gt.calm.touchPaused && !Gt.calmOff.calm, 'Drive calm switches on while moving and off after stopping: ' + JSON.stringify([Gt.calmOn, Gt.calm, Gt.calmOff]));
  assert(Gt.origUntouched[0] === origBefore && /Mine/.test(Gt.origUntouched[1]), 'the original Liquid Dreams settings and saved looks are untouched');
  assert(!Gt.xpClass && Gt.restored.world === Gt.final.world && Gt.restored.speed === Gt.final.speed && Gt.restoredLooks === 1, 'X remembers its own settings and looks between visits');
  console.log('features ok: dock, panel, 8 sliders, tap wave, Gravity Point, hue shift, saved looks, Play All, Low motion, Drive calm, settings kept');
  console.log('Liquid Dreams X checks passed');
})().catch(e => { console.error(e); process.exit(1); });
