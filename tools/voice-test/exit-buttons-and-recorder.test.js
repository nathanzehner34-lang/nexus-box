// One exit button everywhere, Party Mode without its banner (the shared music bar instead), and the recorder.
//  - every screen closes with the same round X: same size, same look, top right
//  - Party Mode has no banner; the music bar from the home screen floats over it and works the music
//  - the music listener never opens the microphone and is not reopened on every change of screen
//  - "what is playing" is answered from a copy kept off the screen's thread
//  - a frozen screen restarts itself, and Settings > WHAT HAPPENED lists what the box saw
const path = require('path'), fs = require('fs'), assert = require('assert');
const H = require('./nxv-harness');
const A = H.assets, read = f => fs.readFileSync(path.join(H.root, f), 'utf8');
const html = read('app/src/main/assets/index.html'), css = read('app/src/main/assets/style.css'), java = read('app/src/main/java/com/nexus/box/MainActivity.java');
const party = read('app/src/main/assets/party.js'), ldx = read('app/src/main/assets/liquidx.js'), vis = read('app/src/main/assets/visuals.js'), cin = read('app/src/main/assets/cinema.js');

// ---------- the old exits and the Party banner are gone ----------
assert(!/party-header|party-player|partyMediaStatus|id="pSong"|id="partyAccess"|party-brand/.test(html), 'the Party Mode banner is removed from the page');
assert(!/partyMediaInfo|getElementById\('pSong'\)|partyToggle/.test(party), 'the Party renderer no longer fills a banner or asks the box what is playing');
assert(!/class="ld-exit"/.test(ldx) && !/xpClose'\); if \(xb0\) xb0\.style\.display = 'none'/.test(ldx), 'Liquid Dreams X and Hyperspace use the shared exit button, not their own');
assert(!/vx-exit/.test(vis) && !/cn-nav cn-exit/.test(cin), 'Visuals and Cinema use the shared exit button, not their own');
assert((html.match(/class="[^"]*\bnx-exit\b/g) || []).length === 3 && /id="cnExit"/.test(cin) && /class="nx-exit" id="cnExit"/.test(cin), 'panel, Party Mode, experiences and Cinema all carry the shared button');
assert(!/\.nx-exit \{[^}]*backdrop-filter/.test(css), 'the exit button has no live blur (it sits over moving pictures)');

// ---------- Android side ----------
assert(!/new AudioRecord\(/.test(java) && !/MediaRecorder\.AudioSource\.MIC/.test(java), 'the music listener never opens the microphone');
assert(/private void wantMeter\(boolean on\)/.test(java) && /ui\.postDelayed\(meterRelease, 20000\)/.test(java), 'the Visualizer is kept between screens and let go later, not reopened on every change of screen');
assert(/\}, Visualizer\.getMaxCaptureRate\(\), false, true\);/.test(java) && /private void setMeterDetail\(boolean on\) \{ meterDetail = on; \}/.test(java), 'asking for the finer music feed never reopens the Visualizer');
assert(/releaseVisualizer\(\);\s*dropListenFocus\(\);/.test(java), 'it is let go at once when Nexus leaves the screen');
const np = java.slice(java.indexOf('public String nowPlaying() {'), java.indexOf('private String nowPlayingFresh()'));
assert(np && !/getActiveSessions|activeController\(\)|hasMediaAccess\(\)/.test(np.replace(/if \(cached == null\)[^\n]*\n/, '')) && /refreshNowPlaying\(\)/.test(np), 'what is playing is answered from the kept copy; the asking happens on another thread');
assert(/setWebViewRenderProcessClient/.test(java) && /unresponsiveCount >= 3 && renderer != null &&/.test(java) && /renderer\.terminate\(\)/.test(java), 'a screen frozen for about fifteen seconds is restarted');
assert(/public void logEvent\(String kind, String text\)/.test(java) && /public String eventLog\(\)/.test(java) && fs.existsSync(path.join(H.root, 'app/src/main/java/com/nexus/box/BlackBox.java')), 'the recorder is there');
assert(/TRIM_MEMORY_RUNNING_CRITICAL/.test(java) && /Nexus\._memory && Nexus\._memory\(/.test(java), 'low-memory warnings are recorded and passed to the screen');

(async () => {
  const page = html.replace(/(src|href)="(?!https?:)([^"]+\.(js|css))"/g, (m, a, f) => a + '="' + 'file:///' + path.join(A, f).replace(/\\/g, '/').replace(/^\//, '') + '"');
  const R = await H.runPage(page, `
    window.__media=[]; window.__log=[];
    Object.assign(Android,{media:a=>__media.push(a),musicResume:()=>__media.push('resume'),isMusicActive:()=>true,
      nowPlaying:()=>JSON.stringify({access:true,playing:true,title:'Signal Bloom',artist:'Violet Arc',app:'com.spotify.music'}),
      getApps:()=>'[]',version:()=>'1.0.test',isOnline:()=>false,getVoices:()=>'[]',currentVoice:()=>'',otherHomes:()=>'[]',
      cinemaDrives:()=>'[]',cinemaLibrary:()=>'[]',cinemaProgress:()=>'{}',cinemaMeta:()=>'{}',cinemaMetaStatus:()=>'{}',
      logEvent:(k,t)=>__log.push([k,t]),clearEventLog:()=>{window.__cleared=true;},
      eventLog:()=>JSON.stringify({now:Date.now(),free:412,total:1900,low:false,hot:1,android:'10',model:'FXER X3',build:'1.0.test',events:window.__cleared?[]:[
        {t:Date.now()-60000,kind:'memory-critical',text:'The box is almost out of memory',free:96,hot:0},
        {t:Date.now()-30000,kind:'music',text:'The music stopped and no Nexus button was pressed',free:88,hot:2}]})});
    const q=s=>document.querySelector(s), vis=e=>{if(!e)return false;const c=getComputedStyle(e),r=e.getBoundingClientRect();return c.display!=='none'&&c.visibility!=='hidden'&&+c.opacity>.5&&r.width>0;};
    const box=id=>{const e=document.getElementById(id);if(!vis(e))return null;const r=e.getBoundingClientRect(),c=getComputedStyle(e);
      return {w:Math.round(r.width),h:Math.round(r.height),top:Math.round(r.top),right:Math.round(innerWidth-r.right),radius:c.borderTopLeftRadius,bg:c.backgroundColor,border:c.borderTopColor,svg:!!e.querySelector('svg'),text:e.textContent.trim()};};
    const touch=sel=>{const e=q(sel);e.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,clientX:400,clientY:300,pointerId:1,isPrimary:true}));e.dispatchEvent(new PointerEvent('pointerup',{bubbles:true,clientX:400,clientY:300,pointerId:1,isPrimary:true}));};
    await wait(12000);   // the start-up film
    R.x={};
    // menus
    q('[data-act=settings]').click(); await wait(500); R.x.settings=box('panelClose'); R.hasLogButton=!!q('#sLog');
    q('#sLog').click(); await wait(300);
    R.log={title:q('#panelTitle').textContent,rows:document.querySelectorAll('.wh-row').length,first:q('.wh-row b')&&q('.wh-row b').textContent,now:q('.wh-now')&&q('.wh-now').textContent};
    q('#whClear').click(); await wait(200); R.log.cleared=document.querySelectorAll('.wh-row').length===0&&!!window.__cleared;
    q('#panelClose').click(); await wait(300); R.panelClosed=q('#panel').classList.contains('hidden');
    // Party Mode
    q('[data-act=party]').click(); await wait(1500); touch('#party'); await wait(600);
    R.x.party=box('partyExit');
    R.party={banner:!!q('.party-header,.party-player,#pSong'),barIn:q('#nxMusic')&&q('#nxMusic').parentNode.id,barShown:NexusMusicBar.state().shown,song:q('#nxMusic .nxm-t b').textContent,artist:q('#nxMusic .nxm-t span').textContent};
    q('#nxMusic [data-m=next]').click(); q('#nxMusic [data-m=toggle]').click(); R.party.media=__media.slice();
    await wait(4600); R.party.barFades=!NexusMusicBar.state().shown;
    await wait(2200); R.party.exitFades=q('#party').classList.contains('party-idle')&&!vis(q('#partyExit'));
    touch('#party'); await wait(700); R.party.exitBack=vis(q('#partyExit'))&&NexusMusicBar.state().shown;
    // straight from Party Mode into an experience: the bar moves with it
    Nexus.openExperience('liquidx'); await wait(2500); touch('#xp'); await wait(600);
    R.party.closedByOpening=q('#party').classList.contains('hidden'); R.barMoved=q('#nxMusic').parentNode.id;
    R.x.liquidx=box('xpClose'); R.ldOwnExit=!!q('.ld-exit');
    await wait(5600); R.xpExitFades=q('#xp').classList.contains('xp-idle')&&!vis(q('#xpClose'));
    touch('#xp'); await wait(700); R.xpExitBack=vis(q('#xpClose'));
    q('#xpClose').click(); await wait(500); R.xpClosed=q('#xp').classList.contains('hidden');
    for (const k of ['hyperspace','nightdrive','clip_mix','lyrics']) { Nexus.openExperience(k); await wait(2200); touch('#xp'); await wait(600); R.x[k]=box('xpClose'); R['other_'+k]=!!q('.vx-exit,.ld-exit'); XP.close(); await wait(400); }
    // Cinema
    q('[data-act=cinema]').click(); await wait(800); R.x.cinema=box('cnExit'); q('#cnExit').click(); await wait(300); R.cinemaClosed=!NexusCinema.isOpen();
    // Party again, and out through the button
    q('[data-act=party]').click(); await wait(900); touch('#party'); await wait(400); q('#partyExit').click(); await wait(400);
    R.partyExit={hidden:q('#party').classList.contains('hidden'),barGone:!NexusMusicBar.state().open};
    R.memory={before:document.documentElement.classList.contains('nx-noblur')}; Nexus._memory(2); R.memory.after=document.documentElement.classList.contains('nx-noblur');
  `, { limit: 240000, w: 1280, h: 640 });
  assert.deepStrictEqual(R.errors, [], 'no page errors: ' + R.errors.join('; '));
  const names = ['settings', 'party', 'liquidx', 'hyperspace', 'nightdrive', 'clip_mix', 'lyrics', 'cinema'];
  names.forEach(n => assert(R.x[n], n + ': the exit button is on screen'));
  const ref = R.x.party;
  names.forEach(n => {
    const b = R.x[n];
    assert(b.w === 56 && b.h === 56, n + ': 56 by 56 (' + b.w + 'x' + b.h + ')');
    assert(b.radius === ref.radius && b.bg === ref.bg && b.border === ref.border && b.svg && b.text === '', n + ': the same look as every other exit button ' + JSON.stringify(b));
  });
  names.filter(n => n !== 'settings').forEach(n => assert(R.x[n].top === ref.top && R.x[n].right === ref.right, n + ': in the same place, top right (' + R.x[n].top + ',' + R.x[n].right + ' vs ' + ref.top + ',' + ref.right + ')'));
  assert(R.x.settings.top < 80 && R.x.settings.right < 400, 'the menu button sits in the top right corner of the menu');
  assert(R.panelClosed && R.xpClosed && R.cinemaClosed && R.partyExit.hidden && R.partyExit.barGone, 'each button closes its screen: ' + JSON.stringify([R.panelClosed, R.xpClosed, R.cinemaClosed, R.partyExit]));
  assert(!R.ldOwnExit && names.slice(3, 7).every(n => !R['other_' + n]), 'no second exit button on any experience');
  // Party Mode
  assert(!R.party.banner, 'Party Mode has no banner');
  assert(R.party.barIn === 'party' && R.party.barShown && R.party.song === 'Signal Bloom' && R.party.artist === 'Violet Arc', 'the music bar floats over Party Mode with the song: ' + JSON.stringify(R.party));
  assert.deepStrictEqual(R.party.media, ['next', 'pause'], 'its buttons work the music');
  assert(R.party.barFades && R.party.exitFades && R.party.exitBack, 'bar and exit button fade away and come back on a touch: ' + JSON.stringify(R.party));
  assert(R.party.closedByOpening && R.barMoved === 'xp', 'going from Party Mode into an experience moves the bar with it');
  assert(R.xpExitFades && R.xpExitBack, 'over an experience the exit button fades after a few seconds and returns on a touch');
  // the recorder
  assert(R.hasLogButton && R.log.title === 'WHAT HAPPENED' && R.log.rows === 2 && /music stopped/.test(R.log.first) && /412 MB/.test(R.log.now) && /FXER X3/.test(R.log.now), 'WHAT HAPPENED lists the entries, newest first, with the box as it is now: ' + JSON.stringify(R.log));
  assert(R.log.cleared, 'the list can be cleared');
  assert(R.memory.after, 'a low-memory warning drops the live blur');
  console.log('One exit button everywhere, Party Mode with the shared music bar, and the recorder: checks passed.');
})().catch(e => { console.error(e); process.exit(1); });
