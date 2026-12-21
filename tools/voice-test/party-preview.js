// Renders a Party Mode preview with a stepped clock: every video frame is exactly 1/30 s of app time,
// however long the software renderer takes to draw it. Usage: node video.js <framesDir> <scenarioName> [variant]
const { session } = require('./party-shots.js');
const fs = require('fs'), path = require('path');
const out = process.argv[2], scen = process.argv[3], variant = process.argv[4] || 'new';
fs.rmSync(out, { recursive: true, force: true }); fs.mkdirSync(out, { recursive: true });
const VT = `(function(){var real=performance.now.bind(performance);var vt=window.__vt={now:real(),rafs:[],lastM:0};vt.t0=vt.now;
 performance.now=function(){return vt.now};window.requestAnimationFrame=function(f){vt.rafs.push(f);return vt.rafs.length};window.cancelAnimationFrame=function(){};
 vt.step=function(ms){vt.now+=ms;if(window.__vm){var t=(vt.now-vt.t0)/1000,b=bandsAt(t,__vm);if(Nexus._meter6)Nexus._meter6(b[0],b[1],b[2],b[3],b[4],b[5]);
   if(vt.now-vt.lastM>=80){vt.lastM=vt.now;var all=(b[0]+b[1]+b[2]+b[3]+b[4]+b[5])/6;Nexus._meter&&Nexus._meter(all,(b[0]+b[1])/2,(b[2]+b[3])/2,(b[4]+b[5])/2);}}
  var r=vt.rafs;vt.rafs=[];for(var i=0;i<r.length;i++)r[i](vt.now);};
 var s=document.createElement('style');s.textContent='.party-shell{opacity:0!important;pointer-events:none!important}#__lab{position:fixed;left:18px;bottom:14px;z-index:99999;font:600 15px/1 system-ui,Arial;letter-spacing:.16em;color:#eaf6ff;background:rgba(4,8,18,.55);padding:8px 12px;border-radius:8px;border:1px solid rgba(255,255,255,.14)}#__cur{position:fixed;z-index:99998;width:34px;height:34px;margin:-17px 0 0 -17px;border-radius:50%;border:2px solid rgba(255,255,255,.85);background:rgba(255,255,255,.18);display:none;pointer-events:none}';document.head.appendChild(s);
 var l=document.createElement('div');l.id='__lab';document.body.appendChild(l);var c=document.createElement('div');c.id='__cur';document.body.appendChild(c);
 window.__label=function(t){l.textContent=t;l.style.display=t?'block':'none'};
 window.__touch=function(type,x,y,id){var cv=document.getElementById('partyCanvas'),r=cv.getBoundingClientRect(),X=r.left+x*r.width,Y=r.top+y*r.height;
  c.style.left=X+'px';c.style.top=Y+'px';c.style.display=(type==='pointerup'||type==='pointercancel')?'none':'block';
  cv.dispatchEvent(new PointerEvent(type,{pointerId:id||1,pointerType:'touch',isPrimary:(id||1)===1,clientX:X,clientY:Y,bubbles:true,cancelable:true}));};
 window.__drag=null;
})()`;
const M = { full: '{bpm:126,kick:1,snare:.8,hat:.7,pad:.3}', soft: '{bpm:84,kick:.5,snare:.3,hat:.3,pad:.5}', hard: '{bpm:150,kick:1.2,snare:1,hat:.9,pad:.35}', quiet: '{bpm:0,pad:.25}' };
const click = sel => `document.querySelector('${sel}').click()`;
// drag: a list of [t0,t1,x0,y0,x1,y1] finger paths
function drag(t0, t1, x0, y0, x1, y1, id) { const ev = [[t0, `__touch('pointerdown',${x0},${y0},${id || 1})`]]; const n = Math.max(2, Math.round((t1 - t0) * 15)); for (let i = 1; i <= n; i++) { const k = i / n; ev.push([t0 + (t1 - t0) * k, `__touch('pointermove',${(x0 + (x1 - x0) * k).toFixed(4)},${(y0 + (y1 - y0) * k).toFixed(4)},${id || 1})`]); } ev.push([t1 + .05, `__touch('pointerup',${x1},${y1},${id || 1})`]); return ev; }
const tap = (t, x, y) => [[t, `__touch('pointerdown',${x},${y})`], [t + .1, `__touch('pointerup',${x},${y})`]];
const hold = (t0, t1, x, y) => [[t0, `__touch('pointerdown',${x},${y})`], [t1, `__touch('pointerup',${x},${y})`]];
const SC = {
  orb: { secs: 38, setup: [click('[data-experience=orb]')], tl: [
    [0, `window.__vm=${M.full}`], [0, click('[data-mode=pulse]')], ...tap(2.5, .32, .3), ...drag(4, 6.5, .62, .3, .58, .62), [7.5, click('[data-mode=wave]')], [10.5, click('[data-preset=voltage]')],
    [13.5, click('[data-mode=vortex]')], ...tap(15.5, .7, .6), [17, `document.getElementById('partyBass').click()`], [20, click('[data-mode=chaos]')], [20, `window.__vm=${M.hard}`], [22, click('[data-backdrop=smoke]')], ...drag(23, 24.5, .3, .7, .6, .35),
    [26.5, click('[data-mode=ripple]')], [26.5, `window.__vm=${M.full}`], [28, click('[data-preset=neon]')], ...tap(31, .45, .4), [33, click('[data-backdrop=deep]')], [35, `document.getElementById('partyBass').click()`]] },
  flow: { secs: 34, setup: [click('[data-experience=flow]')], tl: [
    [0, `window.__vm=${M.full}`], ...tap(3, .3, .4), ...drag(5, 7.5, .25, .6, .7, .35), [9, click('[data-preset=voltage]')], ...hold(11, 13.5, .6, .5), [15, `document.getElementById('partyBass').click()`],
    [17, `window.__vm=${M.soft}`], [18, click('[data-preset=aurora]')], ...drag(20, 22, .7, .7, .3, .3), [24, `window.__vm=${M.hard}`], [25, click('[data-preset=neon]')], ...tap(27, .5, .5), [29.5, `document.getElementById('partyBass').click()`], ...tap(31, .7, .35)] },
  ink: { secs: 34, setup: [click('[data-experience=ink]')], tl: [
    [0, `window.__vm=${M.full}`], ...tap(3, .35, .4), ...hold(5, 8, .6, .5), [9.5, click('[data-preset=voltage]')], ...drag(11, 13, .25, .65, .7, .3), [15, `document.getElementById('partyBass').click()`],
    [17, `window.__vm=${M.soft}`], [18.5, click('[data-preset=aurora]')], ...drag(20, 20.35, .3, .5, .75, .45), [23, `window.__vm=${M.hard}`], [24, click('[data-preset=neon]')], ...tap(26, .5, .55), ...hold(27.2, 29.5, .5, .55), [31, `document.getElementById('partyBass').click()`]] }
};
const sc = SC[scen];
session(async ({ ev, send, sleep }) => {
  await ev(click('[data-act=party]')); await sleep(1500);
  for (const s of sc.setup) await ev(s);
  await ev(`window.__variant=${JSON.stringify(variant)};(${process.env.PM_VARIANT_JS || 'function(v){}'})(window.__variant)`);
  await sleep(1200);
  await ev(VT); await ev(`__label(${JSON.stringify(process.env.PM_LABEL || '')})`);
  const tl = sc.tl.slice().sort((a, b) => a[0] - b[0]); let ti = 0;
  const frames = Math.round(sc.secs * 30), warm = 45, t00 = Date.now();
  for (let f = -warm; f < frames; f++) {
    const t = f / 30;
    while (f >= 0 && ti < tl.length && tl[ti][0] <= t) { await ev(tl[ti][1]); ti++; }
    await ev('__vt.step(33.3334)');
    if (f < 0) continue;
    const d = (await send('Page.captureScreenshot', { format: 'jpeg', quality: 88 })).result.data;
    fs.writeFileSync(path.join(out, 'f' + String(f).padStart(4, '0') + '.jpg'), Buffer.from(d, 'base64'));
  }
  const st = await ev('JSON.stringify({errors:__errors,look:NexusParty.state().orbLook,lumen:NexusParty.state().lumen,exp:NexusParty.state().experience})');
  console.log(scen, variant, frames, 'frames in', Math.round((Date.now() - t00) / 1000) + 's', st);
}).catch(e => { console.error(e); process.exit(1); });
