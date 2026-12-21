// Shared harness for the Liquid Dreams X checks: opens the real liquidx.js (with the real music analysis
// from visuals.js) in headless Chrome's WebGL, plays synthetic songs into the six-band feed on the wall
// clock, and lets a test run code in the page. Software GL: it proves pictures and behaviour, not speed.
const fs = require('fs'), os = require('os'), path = require('path'), cp = require('child_process'), assert = require('assert');
const root = path.resolve(__dirname, '../..'), assets = path.join(root, 'app/src/main/assets');
const browser = process.env.LIQUID_DREAMS_BROWSER || ['C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(f => fs.existsSync(f));
const fileUrl = f => 'file:///' + f.replace(/\\/g, '/').replace(/^\//, '');

// Synthetic songs: raw six-band levels (sub, bass, low-mid, mid, high, air) roughly as the box's
// Visualizer reports them. Each genre has its own tempo, drum pattern, spectrum balance and structure.
const SIM = `
window.SIM=(function(){
 var P={
  edm:{bpm:128,kick:[1,0,0,0,1,0,0,0,1,0,0,0,1,0,0,0],snare:[0,0,0,0,1,0,0,0,0,0,0,0,1,0,0,0],hat:[0,0,1,0,0,0,1,0,0,0,1,0,0,0,1,0],sub:.5,bass:.45,pad:.12,lead:.16,air:.1,voc:0},
  hiphop:{bpm:86,kick:[1,0,0,0,0,0,0,1,0,0,1,0,0,0,0,0],snare:[0,0,0,0,1,0,0,0,0,0,0,0,1,0,0,0],hat:[1,0,1,0,1,0,1,1,1,0,1,0,1,0,1,0],sub:.85,bass:.6,pad:.06,lead:.05,air:.03,voc:.3},
  rock:{bpm:152,kick:[1,0,0,1,0,0,1,0,1,0,0,1,0,0,1,0],snare:[0,0,0,0,1,0,0,0,0,0,0,0,1,0,0,1],hat:[1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1],sub:.2,bass:.35,pad:.3,lead:.4,air:.3,voc:.25},
  ambient:{bpm:70,kick:[],snare:[],hat:[],sub:.1,bass:.12,pad:.3,lead:.1,air:.12,voc:.0},
  pop:{bpm:112,kick:[1,0,0,0,0,0,1,0,1,0,0,0,0,0,0,0],snare:[0,0,0,0,1,0,0,0,0,0,0,0,1,0,0,0],hat:[1,0,1,0,1,0,1,0,1,0,1,0,1,0,1,0],sub:.3,bass:.3,pad:.2,lead:.2,air:.2,voc:.55}
 };
 var cur=null,t0=0,timer=0,last=-1,env={k:0,s:0,h:0},gain=1;
 function tick(){
  if(!cur)return;var p=P[cur],t=(performance.now()-t0)/1000,st=60/p.bpm/4,i=Math.floor(t/st);
  if(i!==last){last=i;var j=i%16;if(p.kick[j])env.k=1;if(p.snare[j])env.s=1;if(p.hat[j])env.h=1;}
  env.k*=.62;env.s*=.6;env.h*=.45;
  var bar=Math.floor(i/16),sec=bar%8,quiet=sec===6?.35:1,lift=sec===7?1.15:1;
  var sw=.5+.5*Math.sin(t*.7),wob=.85+.15*Math.sin(t*2.3);
  var g=gain*quiet*lift*.1;
  var v=[(p.sub*wob+env.k*1.1*(p.kick.length?1:0))*g,(p.bass*wob+env.k*.8)*g,(p.pad*(.7+.3*sw)+p.voc*.4*(.6+.4*Math.sin(t*1.3))+env.s*.5)*g,(p.lead*(.6+.4*Math.sin(t*.9+1.))+p.voc*(.55+.45*Math.sin(t*1.7))+env.s*.9)*g,(p.air*.8+env.h*.7+env.s*.4)*g,(p.air+env.h*.9)*g];
  if(window.Nexus&&Nexus._meter6)Nexus._meter6(v[0],v[1],v[2],v[3],v[4],v[5]);
 }
 return {play:function(name,title){cur=name;t0=performance.now();last=-1;if(window.LDX)LDX._song=title||name;clearInterval(timer);timer=setInterval(tick,30);},
  stop:function(){cur=null;clearInterval(timer);if(window.LDX)LDX._song='';},gain:function(g){gain=g;},names:Object.keys(P)};
})();`;

function page(opts) {
  opts = opts || {};
  return `<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="${fileUrl(path.join(assets, 'style.css'))}"><style>html,body{margin:0;height:100%;background:#000;overflow:hidden}#xp{position:absolute;inset:0;background:#000;overflow:hidden}#xpc{position:absolute;inset:0;width:100%;height:100%}#xpClose{position:absolute;right:2vw;top:2vh;z-index:5}.hidden{display:none}</style></head><body>
<div id="xp"><canvas id="xpc"></canvas><div id="xpTop"></div><div id="xpMid"></div><div id="xpBottom"></div><button id="xpClose">x</button></div><pre id="__out" style="display:none">WAITING</pre>
<script>window.__errs=[];window.onerror=function(m,s,l){window.__errs.push(m+' @'+l);};
var store={};${opts.prefs || ''}
window.NX={A:${opts.bridge || 'null'},$:function(i){return document.getElementById(i);},pref:function(k){return store['p_'+k]||'';}};
window.Nexus={};</script>
<script src="${fileUrl(path.join(assets, 'visuals.js'))}"></script>
<script src="${fileUrl(path.join(assets, 'liquidx.js'))}"></script>
<script>${SIM}
window.sleep=function(ms){return new Promise(function(r){setTimeout(r,ms);});};
window.shot=function(q){var T=LDX._test;T.step(performance.now(),33);return T.canvas().toDataURL('image/jpeg',q||.9);};
// picture statistics from the real framebuffer
window.stats=function(){var T=LDX._test;T.step(performance.now(),33);var px=T.pixels(),n=px.length/4,sum=[0,0,0],white=0,dark=0,satSum=0,lum=0;
 for(var i=0;i<px.length;i+=4){var r=px[i],g=px[i+1],b=px[i+2];sum[0]+=r;sum[1]+=g;sum[2]+=b;var mx=Math.max(r,g,b),mn=Math.min(r,g,b);lum+=.299*r+.587*g+.114*b;if(mn>225)white++;if(mx<10)dark++;satSum+=mx?(mx-mn)/mx:0;}
 return {mean:[sum[0]/n,sum[1]/n,sum[2]/n],lum:lum/n,white:white/n,dark:dark/n,sat:satSum/n};};
window.thumb=function(){var T=LDX._test;T.step(performance.now(),33);var c=document.createElement('canvas');c.width=32;c.height=18;var x=c.getContext('2d');x.drawImage(T.canvas(),0,0,32,18);return Array.prototype.slice.call(x.getImageData(0,0,32,18).data);};
</script></body></html>`;
}

// Runs async `script` (the body of an async function) in the page and returns its value.
async function run(name, html, script, opts) {
  opts = opts || {};
  assert(browser && fs.existsSync(browser), 'Edge or Chrome is required for the WebGL checks');
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'ldx-'));
  const htmlPath = path.join(temp, name + '.html'); fs.writeFileSync(htmlPath, html);
  const profile = path.join(temp, 'profile');
  const proc = cp.spawn(browser, ['--headless=new', '--no-sandbox', '--disable-gpu-sandbox', '--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader', '--allow-file-access-from-files', '--disable-extensions', '--hide-scrollbars', '--autoplay-policy=no-user-gesture-required', '--window-size=' + (opts.size || '640,360'), '--remote-debugging-port=0', '--user-data-dir=' + profile, 'about:blank'], { stdio: 'ignore' });
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  try {
    let port = 0;
    for (let i = 0; i < 200 && !port; i++) { await sleep(100); try { port = +fs.readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0]; } catch (e) {} }
    assert(port, 'browser debugging port');
    const targets = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
    const ws = new WebSocket(targets.find(t => t.type === 'page').webSocketDebuggerUrl);
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
    let id = 0; const pending = {}; let loaded;
    const onLoad = new Promise(r => { loaded = r; });
    ws.onmessage = ev => { const m = JSON.parse(ev.data); if (m.id && pending[m.id]) { pending[m.id](m); delete pending[m.id]; } else if (m.method === 'Page.loadEventFired') loaded(); };
    const send = (method, params) => new Promise(res => { const n = ++id; pending[n] = res; ws.send(JSON.stringify({ id: n, method, params: params || {} })); });
    await send('Page.enable'); await send('Page.navigate', { url: fileUrl(htmlPath) }); await onLoad;
    const r = await send('Runtime.evaluate', { expression: '(async function(){' + script + '})()', awaitPromise: true, returnByValue: true, timeout: opts.timeout || 240000 });
    let shotData = null;
    if (opts.screenshot) { const s = await send('Page.captureScreenshot', { format: 'png' }); shotData = s.result && s.result.data; }
    ws.close();
    if (!r.result || r.result.exceptionDetails) throw new Error(name + ': ' + JSON.stringify((r.result && r.result.exceptionDetails && (r.result.exceptionDetails.exception || r.result.exceptionDetails)) || r.error || r).slice(0, 1500));
    const value = r.result.result.value;
    return opts.screenshot ? { value, screenshot: shotData } : value;
  } finally { proc.kill('SIGKILL'); try { fs.rmSync(temp, { recursive: true, force: true }); } catch (e) {} }
}
function saveDataUrl(dataUrl, file) { fs.writeFileSync(file, Buffer.from(String(dataUrl).split(',')[1], 'base64')); }
module.exports = { run, page, saveDataUrl, root, assets, fileUrl };
