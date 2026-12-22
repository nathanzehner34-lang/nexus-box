// PARTY MODE experimental looks: Orbs "Lumen", Ink Machine "X", Energy Flow "X".
// Lumen and Ink X are the defaults; Energy Flow keeps its original. The originals must stay intact and
// selectable; the new looks must start, draw, keep
// every touch and music response of their experience, hand the screen back cleanly, and not leak.
// Real app page in headless Chrome (software WebGL): proves behaviour, not the box's speed.
const fs = require('fs'), path = require('path'), assert = require('assert');
const { session } = require('./party-shots.js');
const src = fs.readFileSync(path.resolve(__dirname, '../../app/src/main/assets/party.js'), 'utf8');
assert(src.includes("localStorage.getItem('nexus.party.orbLook') || 'lumen'") && src.includes("=== 'classic' ? 'classic' : 'x'"), 'Lumen and Ink X are the defaults, and a saved classic brings an original back');
assert(src.includes('var ORB_FS = [') && src.includes('var INK_SHADER = `') && src.includes('function drawOrbsGL(now)') && src.includes('function drawAtmosphere(now)'), 'the original renderers are still in place');
assert(!/https?:\/\//.test(src.replace(/\/\/[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, '')), 'nothing is fetched from the network');
// a small copy of a canvas, taken inside animation frames right after the app has drawn (a WebGL canvas
// is empty once its frame has been shown; the app draws every other refresh, so the best of four is kept).
// Layers are laid over black (or over each other, 'a+b') the way the page shows them.
const px = `(function(id){return new Promise(function(res){var best={lit:0,mean:0,white:0},n=0;function grab(){var x=document.createElement('canvas');x.width=96;x.height=56;var g=x.getContext('2d');if(id!=='partyCanvas'){g.fillStyle='#000';g.fillRect(0,0,96,56);}id.split('+').forEach(function(k){g.drawImage(document.getElementById(k),0,0,96,56);});var d=g.getImageData(0,0,96,56).data,lit=0,sum=0,white=0;for(var i=0;i<d.length;i+=4){var m=Math.max(d[i],d[i+1],d[i+2]);if(d[i+3]>8&&m>10)lit++;sum+=m;if(Math.min(d[i],d[i+1],d[i+2])>235)white++;}var r={lit:lit/(d.length/4),mean:sum/(d.length/4),white:white/(d.length/4)};if(r.mean>=best.mean)best=r;if(++n<4)requestAnimationFrame(grab);else res(best);}requestAnimationFrame(grab);});})`;
session(async ({ ev, sleep, shot }) => {
  const st = async () => JSON.parse(await ev('JSON.stringify(NexusParty.state())'));
  const tch = `function T(type,x,y,id){var cv=document.getElementById('partyCanvas'),r=cv.getBoundingClientRect();cv.dispatchEvent(new PointerEvent(type,{pointerId:id||1,pointerType:'touch',isPrimary:true,clientX:r.left+x*r.width,clientY:r.top+y*r.height,bubbles:true,cancelable:true}));}`;
  await ev(`document.querySelector('[data-act=party]').click()`); await sleep(1800);
  await ev(`__music.on=true;__music.o={bpm:126,kick:1,snare:.8,hat:.7,pad:.3}`); await sleep(1500);
  let s = await st();
  assert(s.looks.orb === 'lumen' && s.looks.ink === 'x' && s.looks.flow === 'classic' && s.lumen.ok, 'a normal start uses Lumen for Orbs, X for Ink Machine and the original Energy Flow: ' + JSON.stringify(s.looks));
  await ev(`NexusParty.setLook('orb','classic');NexusParty.setLook('ink','classic')`); await sleep(1500);
  s = await st(); assert(s.looks.orb === 'classic' && !s.lumen.ok && !s.memory.on, 'the original looks can still be selected');
  const classic2d = await ev(px + `('partyCanvas')`);
  assert(classic2d.lit > .02, 'the original Orbs draws on its 2D canvas as before');

  // ---- Orbs: Lumen ----
  await ev(`NexusParty.setLook('orb','lumen')`); await sleep(2500);
  s = await st();
  assert(s.orbLook === 'lumen' && s.lumen.ok && s.lumen.frames > 20 && !s.lumen.failed, 'Lumen starts and draws: ' + JSON.stringify(s.lumen));
  const empty2d = await ev(px + `('partyCanvas')`), layer = await ev(px + `('partyGL+partyOrbs')`), alone = await ev(px + `('partyOrbs')`);
  assert(empty2d.lit === 0, 'in Lumen the 2D canvas is left empty (it only receives touches)');
  assert(alone.lit > .03 && layer.white < .01, 'the orb layer carries the picture, and the scene is not washed out: ' + JSON.stringify([alone, layer]));
  for (const m of ['pulse', 'wave', 'vortex', 'chaos', 'ripple']) {
    await ev(`document.querySelector('[data-mode=${m}]').click()`); await sleep(1700);
    const p = await ev(px + `('partyGL+partyOrbs')`), q = await st();
    assert(p.lit > .1 && p.white < .012, 'Lumen draws ' + m + ': ' + JSON.stringify(p));
    assert(q.lumen.verts >= 0 && q.lumen.lost === 0, m + ' keeps its GL context');
  }
  // music still drives it: kicks arrive, shock rings leave the globe
  await ev(`document.querySelector('[data-mode=pulse]').click()`); let shocks = 0;
  for (let i = 0; i < 14; i++) { await sleep(150); shocks = Math.max(shocks, (await st()).lumen.shocks); }
  s = await st();
  assert(shocks > 0 && s.music.snareHits > 2 && s.music.hatHits > 2 && s.music.bass > 0, 'kicks, snares and hats still reach the Orbs: ' + JSON.stringify([shocks, s.music.snareHits, s.music.hatHits]));
  // touch still works: a tap on the field, a drag, the Bass Cannon and the colour presets
  await ev(tch + `T('pointerdown',.3,.35);T('pointerup',.3,.35);`); await sleep(300);
  await ev(tch + `T('pointerdown',.6,.4);for(var i=1;i<=8;i++)T('pointermove',.6+i*.02,.4+i*.01);`); await sleep(300);
  const during = await st(); await ev(tch + `T('pointerup',.76,.48);`);
  await ev(`document.getElementById('partyBass').click();document.querySelector('[data-preset=neon]').click();document.querySelector('[data-backdrop=smoke]').click()`); await sleep(1500);
  s = await st();
  assert(s.backdrop === 'smoke' && s.lumen.frames > during.lumen.frames && !(await ev('__errors.length')), 'taps, drags, Bass Cannon, colour presets and backgrounds all still work in Lumen');
  await ev(`document.querySelector('[data-backdrop=classic]').click();document.querySelector('[data-preset=orb]').click()`);
  // back to the original look: the 2D canvas draws again, the layer is handed back
  await ev(`NexusParty.setLook('orb','classic')`); await sleep(1500);
  s = await st(); const back2d = await ev(px + `('partyCanvas')`);
  assert(s.orbLook === 'classic' && !s.lumen.ok && back2d.lit > .02, 'switching back restores the original Orbs');

  // ---- Ink Machine: X ----
  await ev(`document.querySelector('[data-experience=ink]').click()`); await sleep(3000);
  s = await st(); assert(s.variant === 'ink' && !s.memory.on, 'Ink Machine opens in its original look');
  const inkClassic = await ev(px + `('partyGL')`);
  await ev(`NexusParty.setLook('ink','x')`); await sleep(2500);
  s = await st(); const inkX = await ev(px + `('partyGL')`);
  assert(s.variant === 'inkx' && s.memory.on && s.memory.frames > 20 && !s.memory.failed, 'Ink X runs with its liquid memory: ' + JSON.stringify([s.variant, s.memory]));
  assert(inkX.lit > .2 && inkX.white < .03 && inkX.mean < inkClassic.mean * 2.2 + 30, 'Ink X draws and is not blown out: ' + JSON.stringify([inkClassic, inkX]));
  const g0 = s.ink.gestures;
  await ev(tch + `T('pointerdown',.4,.4);T('pointerup',.4,.4);`); await sleep(500);
  await ev(tch + `T('pointerdown',.3,.6);for(var i=1;i<=10;i++)T('pointermove',.3+i*.04,.6-i*.02);`); await sleep(200); await ev(tch + `T('pointerup',.7,.4);`);
  await ev(`document.getElementById('partyBass').click()`); await sleep(900);
  s = await st();
  assert(s.ink.gestures.burst > g0.burst && s.ink.gestures.drag + s.ink.gestures.splash > g0.drag + g0.splash && s.ink.blastCount > 0, 'Ink X keeps its tap, drag / flick and Bass Cannon: ' + JSON.stringify(s.ink.gestures));
  await ev(`NexusParty.setLook('ink','classic')`); await sleep(800);
  assert((await st()).variant === 'ink', 'Ink Machine goes back to the original shader');

  // ---- Energy Flow: X ----
  await ev(`document.querySelector('[data-experience=flow]').click()`); await sleep(3200);
  s = await st(); assert(s.variant === 'flow', 'Energy Flow opens in its original look');
  await ev(`NexusParty.setLook('flow','x')`); await sleep(2200);
  s = await st(); const flowX = await ev(px + `('partyGL')`);
  assert(s.variant === 'flowx' && s.memory.on && flowX.lit > .3 && flowX.white < .05, 'Energy Flow X runs with its liquid memory: ' + JSON.stringify([s.variant, flowX]));
  const t0 = s.touch.gestures;
  await ev(tch + `T('pointerdown',.5,.5);T('pointerup',.5,.5);`); await sleep(300);
  await ev(tch + `T('pointerdown',.3,.5);for(var i=1;i<=10;i++)T('pointermove',.3+i*.03,.5);`); await sleep(300); await ev(tch + `T('pointerup',.6,.5);`);
  await ev(`document.getElementById('partyBass').click()`); await sleep(700);
  s = await st();
  assert(s.touch.gestures.tap > t0.tap && s.touch.gestures.drag > t0.drag && s.burstCount > 0, 'Energy Flow X keeps its taps, drags and Supernova: ' + JSON.stringify(s.touch.gestures));
  await ev(`NexusParty.setLook('flow','classic')`); await sleep(600);
  assert((await st()).variant === 'flow', 'Energy Flow goes back to the original shader');

  // ---- no leaks: many switches, then leaving Party Mode releases everything ----
  await ev('window.gc&&gc()'); const heap0 = await ev('performance.memory.usedJSHeapSize');
  for (let i = 0; i < 12; i++) {
    await ev(`NexusParty.setLook('orb','${i % 2 ? 'classic' : 'lumen'}');NexusParty.setLook('ink','${i % 2 ? 'classic' : 'x'}');NexusParty.setLook('flow','${i % 2 ? 'classic' : 'x'}');document.querySelector('[data-experience=${['orb', 'ink', 'flow'][i % 3]}]').click()`);
    await sleep(700);
  }
  await ev(`NexusParty.setLook('orb','lumen');NexusParty.setLook('ink','x');document.querySelector('[data-experience=orb]').click()`); await sleep(2500);
  await ev('window.gc&&gc()'); const heap1 = await ev('performance.memory.usedJSHeapSize');
  s = await st();
  assert(s.lumen.ok && s.lumen.lost === 0 && !(await ev('__errors.length')), 'twelve switches of look and experience later everything still draws: ' + JSON.stringify(await ev('__errors')));
  assert(heap1 - heap0 < 3e6, 'switching looks does not grow the JS heap (grew ' + Math.round((heap1 - heap0) / 1024) + ' KB)');
  await ev(`document.querySelector('.party-exit').click()`); await sleep(700);
  s = await st();
  assert(!s.active && !s.lumen.ok && !s.memory.on && !s.gl, 'leaving Party Mode releases the experimental renderers too: ' + JSON.stringify([s.active, s.lumen.ok, s.memory.on, s.gl]));
  await ev(`localStorage.clear();NexusParty.setLook('orb','classic');NexusParty.setLook('ink','classic');NexusParty.setLook('flow','classic')`);
  console.log('party looks ok: Lumen, Ink X and Energy Flow X start, draw, keep touch and music, switch back and release');
}).catch(e => { console.error(e); process.exit(1); });
