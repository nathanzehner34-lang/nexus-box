// Measured cost of each look in this sandbox's software renderer: CPU seconds used by the whole browser
// (script + rasterising + software GL) over a fixed stretch of real time, frames drawn, and JS heap growth.
const { session } = require('./party-shots.js');
const fs = require('fs');
function cpuTicks() { let sum = 0; for (const pid of fs.readdirSync('/proc')) { if (!/^\d+$/.test(pid)) continue; try { const cmd = fs.readFileSync('/proc/' + pid + '/cmdline', 'utf8'); if (cmd.indexOf('party-') < 0 || cmd.indexOf('chrome') < 0) continue; const st = fs.readFileSync('/proc/' + pid + '/stat', 'utf8'); const f = st.slice(st.lastIndexOf(')') + 2).split(' '); sum += (+f[11]) + (+f[12]); } catch (e) {} } return sum; }
const SECS = +(process.argv[2] || 20);
session(async ({ ev, sleep }) => {
  await ev(`document.querySelector('[data-act=party]').click()`); await sleep(1500);
  await ev(`__music.on=true;__music.o={bpm:126,kick:1,snare:.8,hat:.7,pad:.3}`);
  const out = [];
  for (const [exp, look] of [['orb', 'classic'], ['orb', 'x'], ['ink', 'classic'], ['ink', 'x'], ['flow', 'classic'], ['flow', 'x']]) {
    await ev(`NexusParty.setLook('${exp}','${look}');document.querySelector('[data-experience=${exp}]').click();${exp === 'orb' ? "document.querySelector('[data-mode=vortex]').click();" : ''}`);
    await sleep(4000);
    await ev('window.gc&&gc()');
    const a = JSON.parse(await ev(`JSON.stringify({f:NexusParty.state().glFrames,heap:performance.memory.usedJSHeapSize,t:performance.now()})`)), c0 = cpuTicks();
    await sleep(SECS * 1000);
    const c1 = cpuTicks(); await ev('window.gc&&gc()');
    const b = JSON.parse(await ev(`JSON.stringify({f:NexusParty.state().glFrames,heap:performance.memory.usedJSHeapSize,t:performance.now(),errors:__errors,scale:NexusParty.state().glScale,lum:NexusParty.state().lumen.scaleK})`));
    const secs = (b.t - a.t) / 1000;
    out.push({ exp, look, fps: +((b.f - a.f) / secs).toFixed(1), cpuPerSec: +((c1 - c0) / 100 / secs).toFixed(2), heapKB: Math.round((b.heap - a.heap) / 1024), glScale: b.scale, lumScale: b.lum, errors: b.errors.length });
    console.log(JSON.stringify(out[out.length - 1]));
  }
}).catch(e => { console.error(e); process.exit(1); });
