// Trivia Night and the Clock are removed (and the original Liquid Dreams and Hologram stay removed), Spotify
// is left asleep until a play button is tapped, and the music bar fades in and out at the top of the home screen.
// Static checks on the sources, then the real app page in headless Chrome with an Android bridge stub.
const fs = require('fs'), path = require('path'), assert = require('assert');
const H = require('./nxv-harness.js');
const read = f => fs.readFileSync(path.join(H.root, f), 'utf8');
const xp = read('app/src/main/assets/experiences.js'), app = read('app/src/main/assets/app.js'), css = read('app/src/main/assets/style.css');
const html = read('app/src/main/assets/index.html'), java = read('app/src/main/java/com/nexus/box/MainActivity.java'), bar = read('app/src/main/assets/musicbar.js');

// ---------- removed: Trivia Night and the Clock (with its screensaver) ----------
assert(!html.includes('data-act="trivia"') && !html.includes('Trivia') && !html.includes('data-act="clock"'), 'their home tiles are gone');
assert(!/openTrivia|TRIVIA_BANK|case 'trivia'|case 'clock'|\btrivia\b\//.test(app), 'the Trivia Night code, voice command and route are gone');
assert(!xp.includes('clockface') && !app.includes('clockface') && !/saverOn|'saver'/.test(app), 'the clock, and the screensaver that opened it, are gone');
assert(!/\.nx-clock|\.nxc-|\.topt|\.tq\b/.test(css), 'their styles are gone');
assert(css.includes('.score {') && app.includes('function openStory()'), 'Story Mode (which shared the panel) still has its header style');
assert(html.includes('id="clock"') && app.includes('function tickClock()'), 'the small time in the corner of the home screen stays');
// ---------- still removed: the original Liquid Dreams and the Hologram ----------
assert(!html.includes('data-act="holo"') && !html.includes('data-act="liquiddreams"') && !html.includes('Hologram'), 'their home tiles are gone');
assert(!xp.includes('function holo()') && !xp.includes('function liquidDreams()'), 'their code is gone');

// ---------- Spotify is asleep until play is tapped ----------
assert(!/postDelayed\(this::warmSpotify/.test(java), 'Nexus no longer wakes Spotify at start-up or each time it comes back on screen');
assert(!java.includes('spotifyRewarm'), 'and no longer re-wakes it every few minutes in the background');
assert(!java.includes('public void musicOnStart()') && !app.includes('musicOnStart'), 'start-up music (and its Settings switch) is gone');
assert(/public void musicResume\(\) \{[^\n]*ui\.post\(\(\) -> \{ resumeMusic\(\); startBootMusic\(\); \}\); \}/.test(java), 'a play button presses play and keeps at it until Spotify has woken up');
const tick = java.slice(java.indexOf('private final Runnable bootMusicTick'), java.indexOf('private void startBootMusic()'));
assert(tick.includes('am.isMusicActive()') && tick.includes('bootMusicTries++ >= 30') && tick.includes('ui.postDelayed(this, 3000)'), 'it keeps trying for about a minute and a half and stops once sound is playing');
assert(tick.includes('KEYCODE_MEDIA_PLAY') && !tick.includes('KEYCODE_MEDIA_PLAY_PAUSE'), 'it only ever presses play, never play/pause (a repeat can not pause the music)');
assert((tick.match(/releaseSpotify\(\)/g) || []).length === 2 && java.includes('private void releaseSpotify()'), 'once music plays (or it gives up) the background connection to Spotify is let go');
assert(!tick.includes('getLaunchIntentForPackage') && !tick.includes('startActivity'), 'it never opens Spotify\'s screen');
assert(java.includes('cancelBootMusic();   // the driver is using the music controls') && java.includes('ui.post(MainActivity.this::cancelBootMusic);   // another app was opened'), 'touching the music controls or opening another app cancels it');
// ---------- nothing extra in the background ----------
assert(!/setInterval\(warmAI/.test(app) && app.includes('warmAI();   // open the line to Google while you\'re still talking'), 'the AI line is no longer re-warmed every few minutes; it opens when you start talking');
assert(bar.includes("if (onHome) { clearInterval(pollT); pollT = 0; }"), 'on the home screen the music bar stops asking what is playing once it has faded');

// ---------- the real page ----------
const setup = `<script>localStorage.clear();localStorage.setItem('p_homeVer','9');localStorage.setItem('p_homeTiles','youtube,music,party,liquidx,clock,trivia,night,settings');
location.hash='#boot';   // a cold start: the box opens the page this way, which plays the intro
window.__m=[];window.__np={playing:false};window.__active=false;window.__polls=0;
Android.musicOnStart=()=>__m.push('start');Android.musicResume=()=>__m.push('resume');Android.media=a=>__m.push(a);
Android.nowPlaying=()=>{__polls++;return JSON.stringify(__np);};Android.isMusicActive=()=>__active;Android.thermalStatus=()=>0;</script>`;
const scenario = `
 const until=async(f,ms)=>{const t=Date.now();while(!f()&&Date.now()-t<(ms||20000))await wait(80);return f();};
 const S=()=>NexusMusicBar.state(), q=s=>document.querySelector(s);
 await wait(1200); const intro=document.getElementById('intro')||document.querySelector('[id*=intro],[class*=intro]'); if(intro) intro.click(); document.body.click();
 // after the intro the bar shows once by itself on the home screen, then fades
 R.firstShow=await until(()=>S().shown&&S().home,30000); R.afterBoot=__m.slice();
 R.parent=q('#nxMusic')&&q('#nxMusic').parentNode.id; R.hint=q('#nxMusic .nxm-t span').textContent;
 const b=q('#nxMusic').getBoundingClientRect(); R.box=[b.left,b.top,b.right,b.bottom]; R.win=[innerWidth,innerHeight];
 const tb=q('#tiles').getBoundingClientRect(); R.clearOfTiles=b.bottom<tb.top;
 R.faded=await until(()=>!S().shown,8000); await wait(300); R.pollingAfterFade=S().polling;
 const p0=__polls; await wait(5600); R.pollsWhileHidden=__polls-p0;
 R.tiles=Array.from(document.querySelectorAll('#tiles .tile')).map(e=>e.getAttribute('data-act'));
 R.savedTiles=localStorage.getItem('p_homeTiles'); R.homeVer=localStorage.getItem('p_homeVer');
 // a touch anywhere on the home screen brings it back, and the touch still reaches the home screen
 let got=0; const h=()=>got++; q('#home').addEventListener('pointerdown',h);
 q('#topbar').dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,clientX:200,clientY:60})); q('#home').removeEventListener('pointerdown',h);
 R.homeGotTouch=got; R.backOnTouch=S().shown&&S().home;
 // play: Spotify is woken in the background
 q('#nxMusic [data-m=toggle]').click(); R.afterPlay=__m.slice(); __np={title:'Midnight Drive',artist:'Synthwave',playing:true}; __active=true;
 await wait(1200); R.title=q('#nxMusic .nxm-t b').textContent;
 q('#nxMusic [data-m=next]').click(); q('#nxMusic [data-m=toggle]').click(); R.afterMore=__m.slice();
 // opening a menu hides it; an experience takes the bar over and gives it back
 q('#topbar').dispatchEvent(new PointerEvent('pointerdown',{bubbles:true})); R.shownBeforePanel=S().shown;
 Android.version=Android.version||(()=>'test');Android.getVoices=Android.getVoices||(()=>'[]');Android.currentVoice=Android.currentVoice||(()=>'');Android.otherHomes=Android.otherHomes||(()=>'[]');Android.exitBubbleAllowed=Android.exitBubbleAllowed||(()=>true);
 q('[data-act=settings]').click(); await wait(500); R.hiddenUnderPanel=!S().shown&&!S().home;
 R.toggles=[...document.querySelectorAll('[data-toggle]')].map(e=>e.getAttribute('data-toggle'));
 q('#home').dispatchEvent(new PointerEvent('pointerdown',{bubbles:true})); R.noShowUnderPanel=!S().shown;
 Nexus.home(); await wait(400);
 Nexus.openExperience('nightdrive'); R.overXp=await until(()=>S().open&&S().shown,20000); R.xpParent=q('#nxMusic').parentNode.id;
 Nexus.home(); await wait(500); R.afterXp=S();
 q('#topbar').dispatchEvent(new PointerEvent('pointerdown',{bubbles:true})); R.homeAgain=S().shown&&S().home&&q('#nxMusic').parentNode.id==='home';
 // the removed things no longer open; the old Liquid Dreams name still opens Liquid Dreams X
 R.clock=XP.open('clockface'); R.holo=XP.open('holo');
 Nexus.openExperience('liquiddreams'); R.oldName=await until(()=>XP.active&&XP.current==='liquidx',20000); XP.close();`;
(async () => {
  const R = await H.runPage(html.replace('<body>', '<body>' + setup), scenario, { w: 1280, h: 720, limit: 200000 });
  assert.deepStrictEqual(R.errors, [], 'no script errors');
  assert(R.firstShow && R.parent === 'home', 'after the intro the music bar shows on the home screen');
  assert.deepStrictEqual(R.afterBoot, [], 'nothing is asked of Spotify at start-up: it stays asleep');
  assert.strictEqual(R.hint, 'Tap ▶ to carry on where you left off', 'it offers to carry on the music');
  assert(R.box[0] >= 0 && R.box[1] >= 0 && R.box[2] <= R.win[0] && R.clearOfTiles, 'it sits at the top of the screen, clear of the buttons: ' + JSON.stringify(R.box));
  // (the app's own 5-second song check for DJ intros and phone requests is separate and unchanged: at most 2 in this window)
  assert(R.faded && !R.pollingAfterFade && R.pollsWhileHidden <= 2, 'it fades away, and then the bar keeps nothing running (' + R.pollsWhileHidden + ' checks while hidden)');
  assert.deepStrictEqual(R.tiles, ['youtube', 'music', 'party', 'liquidx', 'hyperspace', 'night', 'settings'], 'a custom home layout loses Clock and Trivia Night, gains Hyperspace after Liquid Dreams X, and keeps its order');
  assert(R.homeVer === '10' && R.savedTiles === 'youtube,music,party,liquidx,hyperspace,night,settings', 'and that is saved: ' + R.savedTiles);
  assert(R.homeGotTouch === 1 && R.backOnTouch, 'touching the home screen brings the bar back without taking the touch');
  assert.deepStrictEqual(R.afterPlay, ['resume'], 'play wakes Spotify in the background');
  assert.strictEqual(R.title, 'Midnight Drive', 'it shows the song once Spotify is playing');
  assert.deepStrictEqual(R.afterMore, ['resume', 'next', 'pause'], 'next and pause reach the music');
  assert(R.shownBeforePanel && R.hiddenUnderPanel && R.noShowUnderPanel, 'it gets out of the way of Settings and the other menus');
  assert(R.toggles.includes('musicBar') && !R.toggles.includes('musicOnStart') && !R.toggles.includes('saver'), 'Settings keeps the music bar switch; the start-up music and screensaver switches are gone: ' + R.toggles);
  assert(R.overXp && R.xpParent === 'xp', 'over an experience the same bar is used');
  assert(!R.afterXp.open && !R.afterXp.shown && !R.afterXp.polling && R.homeAgain, 'and it returns to the home screen afterwards');
  assert(R.clock === false && R.holo === false && R.oldName === true, 'the Clock and Hologram no longer exist; the old Liquid Dreams name opens Liquid Dreams X');
  console.log('Trivia Night and Clock removed, Spotify asleep until play, home music bar (shows on touch, fades, stops polling) checks passed.');
})().catch(e => { console.error(e); process.exit(1); });
