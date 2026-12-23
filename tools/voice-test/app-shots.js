// Screenshots of the real app page (index.html with an Android bridge stub) in headless Chrome, for review.
// Usage: node tools/voice-test/app-shots.js <out-dir> [width] [height] [what,what...]
//   what: home, clock, night        (default: all)
// Software GL: it shows the pictures the code draws, not the speed of the box.
const fs = require('fs'), os = require('os'), path = require('path'), cp = require('child_process');
const root = path.resolve(__dirname, '../..'), assets = path.join(root, 'app/src/main/assets');
const fileUrl = f => 'file:///' + f.replace(/\\/g, '/').replace(/^\//, '');
const browser = ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(f => fs.existsSync(f));
const out = path.resolve(process.argv[2] || 'app-shots'), W = +process.argv[3] || 1280, H = +process.argv[4] || 720;
const want = (process.argv[5] || 'home,clock,night').split(',');
const html = fs.readFileSync(path.join(assets, 'index.html'), 'utf8');
const bridge = `window.__prefs=${process.env.SHOT_PREFS || '{}'};window.Android={getPref:k=>window.__prefs[k]||"",setPref:(k,v)=>{window.__prefs[k]=String(v);},
  partyMeter:()=>{},meter:()=>{},meterDetail:()=>{},isMusicActive:()=>false,nowPlaying:()=>"",partyMediaInfo:()=>"{}",mediaPlayPause:()=>{},media:()=>{},
  deviceMemoryGb:()=>${+process.env.SHOT_MEM || 8},thermalStatus:()=>0};`;
let page = html.replace(/(src|href)="(?!https?:)([^"]+\.(js|css))"/g, (m, a, f) => a + '="' + fileUrl(path.join(assets, f)) + '"');
page = page.replace('<head>', '<head><base href="' + fileUrl(assets) + '/"><script>window.__errors=[];addEventListener("error",e=>__errors.push(String(e.message)));' + bridge + '</script>');

(async () => {
  fs.mkdirSync(out, { recursive: true });
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'shots-')), htmlPath = path.join(temp, 'p.html'), profile = path.join(temp, 'prof');
  fs.writeFileSync(htmlPath, page);
  const proc = cp.spawn(browser, ['--headless=new', '--no-sandbox', '--disable-gpu-sandbox', '--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader', '--allow-file-access-from-files',
    '--disable-extensions', '--hide-scrollbars', '--autoplay-policy=no-user-gesture-required', '--window-size=' + W + ',' + H, '--remote-debugging-port=0', '--user-data-dir=' + profile, 'about:blank'], { stdio: 'ignore' });
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  try {
    let port = 0;
    for (let i = 0; i < 200 && !port; i++) { await sleep(100); try { port = +fs.readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0]; } catch (e) {} }
    const targets = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
    const ws = new WebSocket(targets.find(t => t.type === 'page').webSocketDebuggerUrl);
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
    let id = 0; const pending = {};
    ws.onmessage = ev => { const m = JSON.parse(ev.data); if (m.id && pending[m.id]) { pending[m.id](m); delete pending[m.id]; } };
    const send = (method, params) => new Promise(res => { const n = ++id; pending[n] = res; ws.send(JSON.stringify({ id: n, method, params: params || {} })); });
    const ev = async (js) => { const r = await send('Runtime.evaluate', { expression: '(async()=>{' + js + '})()', awaitPromise: true, returnByValue: true }); if (r.result.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails).slice(0, 800)); return r.result.result.value; };
    const shot = async (name) => { const s = await send('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(path.join(out, name + '.png'), Buffer.from(s.result.data, 'base64')); console.log('saved', name); };
    await send('Page.enable');
    await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false });
    await send('Page.navigate', { url: fileUrl(htmlPath) });
    await sleep(2500);
    // skip the start-up film
    await ev(`var o=document.getElementById('intro')||document.querySelector('.nx-intro,#nexusIntro'); if(o) o.click(); document.body.click();`);
    await sleep(12000);
    if (want.includes('home')) await shot('home');
    if (want.includes('clock')) {
      await ev(`document.querySelector('[data-act=clock]').click();`);
      await sleep(3500);
      for (const f of ['horizon', 'chronograph', 'orbit', 'editorial']) {
        const cur = await ev(`return document.querySelector('.nx-clock').getAttribute('data-face');`);
        await sleep(1200); await shot('clock-' + cur);
        await ev(`document.getElementById('xp').click();`); await sleep(1600);
      }
      await ev(`document.getElementById('xpClose').click();`); await sleep(800);
    }
    if (want.includes('night')) {
      await ev(`document.querySelector('[data-act=night]').click();`);
      for (const w of ['rings', 'cosmic', 'forest', 'totality']) {
        await ev(`var b=document.querySelector('[data-world=${w}]'); if(b&&!b.classList.contains('on')) b.click();`);
        await ev(`var t=Date.now(); var s=XP.ndDebug().frames; while(XP.ndDebug().frames<s+14&&Date.now()-t<120000) await new Promise(r=>setTimeout(r,200));`);
        // let the controls and the music bar fade before the picture is taken
        await ev(`var t=Date.now(); while(!document.getElementById('xp').classList.contains('nd-idle')&&Date.now()-t<15000) await new Promise(r=>setTimeout(r,200));`); await sleep(5200);
        await shot('night-' + w);
        console.log(' ', JSON.stringify(await ev(`var d=XP.ndDebug(); return {size:d.size,gov:d.governor,film:d.film,twoPass:d.twoPass};`)));
      }
      await ev(`document.getElementById('xpClose').click();`); await sleep(500);
    }
    console.log('errors', JSON.stringify(await ev('return window.__errors;')));
    ws.close();
  } finally { proc.kill('SIGKILL'); await sleep(300); try { fs.rmSync(temp, { recursive: true, force: true }); } catch (e) {} }
})().catch(e => { console.error(e); process.exit(1); });
