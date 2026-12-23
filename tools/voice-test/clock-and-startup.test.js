// The clock's four faces, the removed tiles (original Liquid Dreams, Hologram) and start-up music.
// Static checks on the sources, then the real app page in headless Chrome with an Android bridge stub.
const fs = require('fs'), path = require('path'), assert = require('assert');
const H = require('./nxv-harness.js');
const read = f => fs.readFileSync(path.join(H.root, f), 'utf8');
const xp = read('app/src/main/assets/experiences.js'), app = read('app/src/main/assets/app.js'), css = read('app/src/main/assets/style.css');
const html = read('app/src/main/assets/index.html'), java = read('app/src/main/java/com/nexus/box/MainActivity.java');

// ---------- the clock ----------
const clock = xp.slice(xp.indexOf('  function clockface() {'), xp.indexOf('  // ---------------- LIVE LYRICS'));
assert(clock.length > 2000, 'the clock is in experiences.js');
assert(!/cx\.fillText|cx\.font/.test(clock), 'the clock is no longer painted on the low-resolution canvas');
assert(clock.includes("N.pref('utcoff')"), 'it shows the corrected local time, not the box\'s own clock');
for (const c of ['.nx-clock', '.nxc-horizon', '.nxc-chrono', '.nxc-orbit', '.nxc-editorial', '.nxc-dial', '--nxc-h']) assert(css.includes(c), c + ' is styled');
assert(!/filter:/.test(css.slice(css.indexOf('CLOCK — four faces'))), 'no filters anywhere in the clock: nothing has to be re-blurred while it runs (2 GB boxes)');
assert(clock.includes("n.style.transform = 'rotate('") && !/el\.(sh|mh|hh)\.setAttribute/.test(clock), 'the hands are turned as layers, so the dial is painted once');
assert(xp.includes("name === 'nightdrive' || name === 'liquidx' || name === 'clockface'"), 'no particle overlay is drawn over the clock');

// ---------- removed: the original Liquid Dreams and the Hologram ----------
assert(!html.includes('data-act="holo"') && !html.includes('data-act="liquiddreams"') && !html.includes('Hologram'), 'their home tiles are gone');
assert(!xp.includes('function holo()') && !xp.includes('function liquidDreams()') && !xp.includes('HOLOGRAPHIC INTERFACE'), 'their code is gone');
assert(!app.includes("holo:") && !/case 'holo'/.test(app), 'the Hologram voice line and route are gone');

// ---------- start-up music ----------
assert(java.includes('private void startBootMusic()') && java.includes('public void musicOnStart()') && java.includes('private final Runnable bootMusicTick'), 'the box has a start-up music routine');
const boot = java.slice(java.indexOf('private final Runnable bootMusicTick'), java.indexOf('private void cancelBootMusic()'));
assert(boot.includes('am.isMusicActive()') && boot.includes('bootMusicTries++ >= 30') && boot.includes('ui.postDelayed(this, 3000)'), 'it keeps trying for about a minute and a half and stops once sound is playing');
assert(boot.includes('KEYCODE_MEDIA_PLAY') && !boot.includes('KEYCODE_MEDIA_PLAY_PAUSE'), 'it only ever presses play, never play/pause (a repeat can not pause the music)');
assert(boot.includes('if (hasFocus)'), 'it waits while Nexus is speaking');
assert(!boot.includes('getLaunchIntentForPackage') && !boot.includes('startActivity'), 'it never opens Spotify\'s screen');
assert(java.includes('cancelBootMusic();   // the driver is using the music controls') && java.includes('ui.post(MainActivity.this::cancelBootMusic);   // another app was opened'), 'touching the music controls or opening another app cancels it');
assert(java.includes('@Override public void onConnected() { if (bootMusicOn)'), 'it plays the moment Spotify\'s background service answers');
assert(app.includes("pref('musicOnStart') !== '0' && A && (A.musicOnStart || A.musicResume)") && app.includes("data-toggle=\"musicOnStart\""), 'the app asks for it after the intro, and Settings can turn it off');

// ---------- the real page ----------
const setup = on => `<script>localStorage.clear();localStorage.setItem('p_homeVer','8');localStorage.setItem('p_homeTiles','youtube,music,party,liquiddreams,liquidx,holo,clock,night,settings');
${on ? '' : "localStorage.setItem('p_musicOnStart','0');"}
location.hash='#boot';   // a cold start: the box opens the page this way, which plays the intro
window.__boot=[];Android.musicOnStart=()=>__boot.push('start');Android.musicResume=()=>__boot.push('resume');Android.thermalStatus=()=>0;</script>`;
const scenario = `
 const until=async(f,ms)=>{const t=Date.now();while(!f()&&Date.now()-t<(ms||20000))await wait(80);return f();};
 await wait(1200); const intro=document.getElementById('intro')||document.querySelector('[id*=intro],[class*=intro]'); if(intro) intro.click(); document.body.click();
 R.bootCalled=await until(()=>__boot.length>0,25000); await wait(900); R.boot=__boot.slice();
 R.tiles=Array.from(document.querySelectorAll('#tiles .tile')).map(e=>e.getAttribute('data-act'));
 R.savedTiles=localStorage.getItem('p_homeTiles'); R.homeVer=localStorage.getItem('p_homeVer');
 document.querySelector('[data-act=clock]').click();
 R.opened=await until(()=>window.XP&&XP.active&&XP.current==='clockface'&&document.querySelector('.nx-clock'),25000);
 await wait(1400);
 const root=document.querySelector('.nx-clock'), q=s=>root.querySelector(s), vis=s=>getComputedStyle(q(s)).visibility==='visible'&&+getComputedStyle(q(s)).opacity>.9;
 R.faces=[];
 for(let i=0;i<5;i++){
  const f=root.getAttribute('data-face');
  R.faces.push({face:f,horizon:vis('.nxc-horizon'),chrono:vis('.nxc-chrono'),orbit:vis('.nxc-orbit'),editorial:vis('.nxc-editorial'),hm:q('[data-c=hm]').textContent,ap:q('[data-c=ap]').textContent,date:q('[data-c=date]').textContent,
   hour:q('[data-c=hour]').textContent,hands:[q('[data-c=hh]').style.transform,q('[data-c=mh]').style.transform,q('[data-c=sh]').style.transform],dialMarkup:q('.nxc-dial').innerHTML.length,arc:q('[data-c=arc0]').getAttribute('stroke-dashoffset'),fill:q('[data-c=fill]').style.transform,
   box:(()=>{const b=q('.nxc-'+(f==='chronograph'?'dialbox':f==='orbit'?'ringbox':f==='horizon'?'horizon .nxc-time':'hour')).getBoundingClientRect();return [Math.round(b.left),Math.round(b.top),Math.round(b.right),Math.round(b.bottom)];})(),pref:localStorage.getItem('p_clockStyle')});
  document.getElementById('xp').click(); await wait(1700);
 }
 const s1=q('[data-c=sh]').style.transform; await wait(1300); R.sweeps=[s1,q('[data-c=sh]').style.transform];
 R.win=[innerWidth,innerHeight];
 document.getElementById('xpClose').click(); await wait(300);
 R.closed={active:XP.active,left:document.querySelectorAll('.nx-clock').length};
 // the old Liquid Dreams name still opens something: Liquid Dreams X
 Nexus.openExperience('liquiddreams'); R.oldName=await until(()=>XP.active&&XP.current==='liquidx',20000); XP.close();
 R.holo=XP.open('holo');`;
(async () => {
  const page = html.replace('<body>', '<body>' + setup(true));
  const R = await H.runPage(page, scenario, { w: 1280, h: 720, limit: 150000 });
  assert.deepStrictEqual(R.errors, [], 'no script errors');
  assert(R.bootCalled && R.boot.length === 1 && R.boot[0] === 'start', 'start-up music is asked for once, after the intro: ' + JSON.stringify(R.boot));
  assert.deepStrictEqual(R.tiles, ['youtube', 'music', 'party', 'liquidx', 'clock', 'night', 'settings'], 'a custom home layout loses the two removed tiles and keeps everything else in order');
  assert(R.homeVer === '9' && R.savedTiles === 'youtube,music,party,liquidx,clock,night,settings', 'and that is saved: ' + R.savedTiles);
  assert(R.opened, 'the clock opens from its tile');
  const order = R.faces.map(f => f.face);
  assert.deepStrictEqual(order, ['horizon', 'chronograph', 'orbit', 'editorial', 'horizon'], 'a tap steps through the four faces and round again');
  R.faces.forEach(f => {
    const on = ['horizon', 'chrono', 'orbit', 'editorial'].filter(k => f[k]);
    assert.deepStrictEqual(on, [f.face === 'chronograph' ? 'chrono' : f.face], f.face + ': exactly one face is showing (' + on + ')');
    assert(/^\d{1,2}:\d\d$/.test(f.hm) && /^(AM|PM)$/.test(f.ap) && /day, \w+ \d+/.test(f.date) && /^[a-z]+$/.test(f.hour), f.face + ': time and date are written: ' + JSON.stringify([f.hm, f.ap, f.date, f.hour]));
    assert(f.box[0] >= 0 && f.box[1] >= 0 && f.box[2] <= R.win[0] && f.box[3] <= R.win[1] && f.box[2] - f.box[0] > 200, f.face + ': its main element fits on the screen: ' + JSON.stringify(f.box));
  });
  assert(R.faces[1].hands.every(t => /^rotate\(/.test(t || '')) && R.sweeps[0] !== R.sweeps[1], 'the watch hands are set and the seconds hand sweeps');
  assert(R.faces[1].dialMarkup === R.faces[3].dialMarkup, 'the dial itself is never touched while the hands move');
  assert(+R.faces[2].arc > 0 && /scaleX/.test(R.faces[0].fill), 'the rings and the minute line are driven');
  assert(R.faces[1].pref === 'CHRONOGRAPH' && R.faces[3].pref === 'EDITORIAL', 'the chosen face is remembered');
  assert(R.closed.active === false && R.closed.left === 0, 'closing removes the clock');
  assert(R.oldName === true && R.holo === false, 'the old Liquid Dreams name opens Liquid Dreams X; the Hologram no longer exists');

  const off = await H.runPage(html.replace('<body>', '<body>' + setup(false)), `await wait(1200); const intro=document.getElementById('intro')||document.querySelector('[id*=intro],[class*=intro]'); if(intro) intro.click(); document.body.click(); await wait(14000); R.boot=__boot.slice();`, { w: 1280, h: 720, limit: 60000 });
  assert.deepStrictEqual(off.boot, [], 'with the Settings switch off, nothing starts by itself');
  console.log('Clock (four faces, sharp, corrected time), removed tiles, and start-up music checks passed.');
})().catch(e => { console.error(e); process.exit(1); });
