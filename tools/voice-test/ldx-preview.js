// Stills of Liquid Dreams X worlds for review: node tools/voice-test/ldx-preview.js <out-dir> [world,world...] [song] [level] [frames] [mode]
// mode: ldx (default) or hyper (the Hyperspace worlds)
// Each world plays a synthetic song for a few seconds, then frames are saved as JPEGs. Software GL: pictures, not speed.
const fs = require('fs'), path = require('path');
const H = require('./ldx-harness.js');
const out = path.resolve(process.argv[2] || 'ldx-preview'), want = (process.argv[3] || '').split(',').filter(Boolean);
const song = process.argv[4] || 'edm', level = +(process.argv[5] || 9), nshots = +(process.argv[6] || 2), mode = process.argv[7] === 'hyper' ? 'hyper' : 'ldx';
const bridge = `{setPref:function(k,v){store['p_'+k]=v;},getPref:function(k){return store['p_'+k]||'';},meter:function(){},meterDetail:function(){},isMusicActive:function(){return true;},deviceMemoryGb:function(){return 8;},nowPlaying:function(){return '{}';},thermalStatus:function(){return 0;}}`;
(async () => {
  fs.mkdirSync(out, { recursive: true });
  const r = await H.run('preview', H.page({ bridge }), `
    var ok=LDX.start({layer:document.getElementById('xp'),A:NX.A,pref:NX.pref,music:NXV,mode:${JSON.stringify(mode)}}); if(!ok) return {err:LDX.errors};
    LDX.setAuto(false); var T=LDX._test; if(!T.compileAll()) return {err:LDX.errors};
    T.setLevel(${level},'full'); SIM.play(${JSON.stringify(song)},'Preview|Song');
    var ids=${JSON.stringify(want)}; if(!ids.length) ids=(LDX.mode==='hyper'?LDX.hyperWorlds:LDX.worlds).map(function(w){return w.id;});
    var res={shots:{},pal:{}};
    for(var i=0;i<ids.length;i++){
      LDX.setWorld(ids[i],true); res.shots[ids[i]]=[];
      for(var k=0;k<${nshots};k++){ await sleep(k?2600:3400); res.shots[ids[i]].push(shot(.93)); if(k===0) res.pal[ids[i]]=LDX.debug().palette; }
    }
    res.errs=window.__errs; return res;`, { size: '1280,720', timeout: 600000 });
  if (r.err) { console.error('SHADER ERROR', JSON.stringify(r.err).slice(0, 4000)); process.exit(1); }
  Object.keys(r.shots).forEach(id => r.shots[id].forEach((d, k) => H.saveDataUrl(d, path.join(out, id + '-' + (k + 1) + '.jpg'))));
  console.log('saved', Object.keys(r.shots).join(', '), '| palettes', JSON.stringify(r.pal), '| errors', JSON.stringify(r.errs));
})().catch(e => { console.error(e); process.exit(1); });
