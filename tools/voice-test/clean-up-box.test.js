// CLEAN UP BOX (Settings): sorts the apps on the box into keep / safe to remove / can be turned off / turned
// off, protects what Nexus opens and what the box needs, and only ever hands off to Android's own
// uninstall question or App info screen. Static checks, then the real app page with an Android bridge stub.
const fs = require('fs'), path = require('path'), assert = require('assert');
const H = require('./nxv-harness.js');
const read = f => fs.readFileSync(path.join(H.root, f), 'utf8');
const app = read('app/src/main/assets/app.js'), html = read('app/src/main/assets/index.html'), java = read('app/src/main/java/com/nexus/box/MainActivity.java'), man = read('app/src/main/AndroidManifest.xml');

assert(man.includes('android.permission.REQUEST_DELETE_PACKAGES'), 'Nexus may open Android\'s uninstall question');
const box = java.slice(java.indexOf('public String boxApps()'), java.indexOf('public String otherHomes()'));
assert(box.includes('if (ai.packageName.equals(getPackageName())) continue;') && box.includes('pkg.equals(getPackageName())) return false'), 'Nexus never lists or removes itself');
assert(box.includes('if (system && !icon && ai.enabled) continue;'), 'factory pieces with no icon (the parts Android needs) are never offered');
assert(box.includes('Intent.ACTION_DELETE') && box.includes('ACTION_APPLICATION_DETAILS_SETTINGS'), 'removing and turning off go through Android\'s own screens');
assert(!/pm (uninstall|disable)|setApplicationEnabledSetting|deletePackage|Runtime\.getRuntime/.test(box), 'nothing is removed or turned off silently');
assert(box.includes('WebView.getCurrentWebViewPackage()') && box.includes('DEFAULT_INPUT_METHOD'), 'the web engine Nexus runs on and the keyboard are marked as needed');

const apps = [
  { pkg: 'com.teamsmart.videomanager.tv', label: 'SmartTube', system: false, on: true, icon: true, home: false, core: false, mb: 22 },
  { pkg: 'com.spotify.music', label: 'Spotify', system: false, on: true, icon: true, home: false, core: false, mb: 90 },
  { pkg: 'com.stremio.one', label: 'Stremio', system: false, on: true, icon: true, home: false, core: false, mb: 60 },
  { pkg: 'com.netflix.mediaclient', label: 'Netflix', system: false, on: true, icon: true, home: false, core: false, mb: 120 },
  { pkg: 'com.some.game', label: 'Racing Game', system: false, on: true, icon: true, home: false, core: false, mb: 300 },
  { pkg: 'com.factory.video', label: 'Video Player', system: true, on: true, icon: true, home: false, core: false, mb: 8 },
  { pkg: 'com.factory.browser', label: 'Browser', system: true, on: true, icon: true, home: false, core: false, mb: 30 },
  { pkg: 'com.factory.radio', label: 'FM Radio', system: true, on: false, icon: false, home: false, core: false, mb: 4 },
  { pkg: 'com.zjinnova.zlink', label: 'ZLink5', system: true, on: true, icon: true, home: false, core: false, mb: 40 },
  { pkg: 'com.factory.home', label: 'Car Home', system: true, on: true, icon: true, home: true, core: false, mb: 12 },
  { pkg: 'com.android.settings', label: 'Settings', system: true, on: true, icon: true, home: false, core: false, mb: 20 },
  { pkg: 'com.android.vending', label: 'Google Play Store', system: true, on: true, icon: true, home: false, core: false, mb: 50 },
  { pkg: 'com.android.chrome', label: 'Chrome', system: true, on: true, icon: true, home: false, core: true, mb: 200 },
  { pkg: 'com.google.android.apps.maps', label: 'Maps', system: true, on: true, icon: true, home: false, core: false, mb: 150 }
];
const setup = `<script>localStorage.clear();localStorage.setItem('p_homeVer','10');window.__calls=[];window.__apps=${JSON.stringify(apps)};
Android.boxApps=()=>JSON.stringify(__apps);Android.getApps=()=>JSON.stringify(__apps.filter(a=>a.icon).map(a=>({pkg:a.pkg,label:a.label,cls:'x',icon:''})));
Android.resolveNamed=n=>{n=n.toLowerCase().split(',');for(const q of n){const a=__apps.find(a=>a.icon&&(a.label.toLowerCase().includes(q.trim())||a.pkg.includes(q.trim())));if(a)return a.pkg;}return '';};
Android.removeApp=p=>{__calls.push('remove '+p);return true;};Android.appInfo=p=>{__calls.push('info '+p);return true;};
Android.version=()=>'test';Android.getVoices=()=>'[]';Android.currentVoice=()=>'';Android.otherHomes=()=>'[]';Android.exitBubbleAllowed=()=>true;Android.thermalStatus=()=>0;Android.nowPlaying=()=>'{}';Android.isMusicActive=()=>false;</script>`;
const scenario = `
 const q=s=>document.querySelector(s), all=s=>Array.from(document.querySelectorAll(s));
 await wait(900); q('[data-act=settings]').click(); await wait(400);
 R.hasButton=!!q('#sCleanup'); q('#sCleanup').click(); await wait(500);
 R.title=q('#panelTitle').textContent;
 R.groups=all('#panelBody .field').map(f=>({t:f.querySelector('label').textContent,names:Array.from(f.querySelectorAll('.cu-nm b')).map(b=>b.textContent),btns:Array.from(f.querySelectorAll('[data-cu]')).map(b=>b.textContent)}));
 R.why=all('#panelBody .cu-row').map(r=>r.querySelector('b').textContent+': '+r.querySelector('i').textContent);
 all('[data-cu=remove]').find(b=>b.getAttribute('data-pkg')==='com.some.game').click();
 all('[data-cu=info]').find(b=>b.getAttribute('data-pkg')==='com.factory.browser').click();
 all('[data-cu=info]').find(b=>b.getAttribute('data-pkg')==='com.factory.radio').click();
 R.calls=__calls.slice();
 // the driver said OK on Android's screens: the game is gone and the browser is off; coming back shows it
 __apps=__apps.filter(a=>a.pkg!=='com.some.game'); __apps.find(a=>a.pkg==='com.factory.browser').on=false;
 Nexus.resumed(); await wait(800);
 R.after=all('#panelBody .field').map(f=>({t:f.querySelector('label').textContent,names:Array.from(f.querySelectorAll('.cu-nm b')).map(b=>b.textContent)}));`;
(async () => {
  const R = await H.runPage(html.replace('<body>', '<body>' + setup), scenario, { w: 1280, h: 720, limit: 120000 });
  assert.deepStrictEqual(R.errors, [], 'no script errors');
  assert(R.hasButton && R.title === 'CLEAN UP BOX', 'Settings has a Clean up box button that opens the screen');
  const G = Object.fromEntries(R.groups.map(g => [g.t.replace(/ \(\d+\)$/, ''), g]));
  assert.deepStrictEqual(G['SAFE TO REMOVE'].names, ['Racing Game', 'Netflix'], 'added apps Nexus does not open are safe to remove, biggest first');
  assert.deepStrictEqual(G['CAN BE TURNED OFF'].names, ['Browser', 'Video Player'], 'factory apps with an icon that Nexus does not use can be turned off');
  assert.deepStrictEqual(G['TURNED OFF'].names, ['FM Radio'], 'apps already off are listed so they can be turned back on');
  const keep = G['KEEP'].names;
  ['SmartTube', 'Spotify', 'Stremio', 'Maps', 'ZLink5', 'Car Home', 'Settings', 'Google Play Store', 'Chrome'].forEach(n => assert(keep.includes(n), n + ' is kept'));
  assert(G['KEEP'].btns.length === 0, 'kept apps have no button');
  assert(R.why.includes('SmartTube: Nexus opens this (SmartTube button)') && R.why.includes('Car Home: Backup home screen') && R.why.includes('Chrome: The box needs this'), 'each kept app says why: ' + R.why.filter(w => /Nexus|needs|Backup/.test(w)).join(' | '));
  assert.deepStrictEqual(R.calls, ['remove com.some.game', 'info com.factory.browser', 'info com.factory.radio'], 'REMOVE opens Android\'s uninstall question; TURN OFF and TURN ON open Android\'s App info screen');
  const A2 = Object.fromEntries(R.after.map(g => [g.t.replace(/ \(\d+\)$/, ''), g.names]));
  assert.deepStrictEqual(A2['SAFE TO REMOVE'], ['Netflix'], 'coming back from Android, the removed app is gone from the list');
  assert(A2['TURNED OFF'].includes('Browser') && !A2['CAN BE TURNED OFF'].includes('Browser'), 'and the app that was turned off has moved to Turned off');
  console.log('Clean up box: sorts apps (keep / remove / turn off / turned off), protects what Nexus opens and the box needs, hands off to Android\'s own screens, refreshes on return. Checks passed.');
})().catch(e => { console.error(e); process.exit(1); });
