const fs = require('fs');
const os = require('os');
const path = require('path');
const cp = require('child_process');
const assert = require('assert');

// The Liquid Dreams dream layer (LD_DREAM_SHADER): renders real experiences into a texture and runs the
// real dream pass over them for many frames in a real browser WebGL context, then measures that:
//  - the picture keeps evolving even when the experience underneath is frozen (liquid memory, current, veil);
//  - it never settles into a loop; music makes it move more; a metamorphosis transforms it strongly;
//  - it never washes out to white and keeps deep shadows; low motion calms the memory;
//  - each experience keeps its own character in the layer.
const root = path.resolve(__dirname, '../..');
const assets = path.join(root, 'app/src/main/assets');
const source = fs.readFileSync(path.join(assets, 'experiences.js'), 'utf8');
const shader = (source.match(/var LIQUID_DREAMS_SHADER = `([\s\S]*?)`;/) || [])[1];
const dream = (source.match(/var LD_DREAM_SHADER = `([\s\S]*?)`;/) || [])[1];
const headExpression = (source.match(/var GL_HEAD = ([\s\S]*?)\n  function glStart/) || [])[1];
const styleBlock = (source.match(/var LD_DREAM_STYLE = (\[[\s\S]*?\n  \]);/) || [])[1];
const paletteBlock = (source.match(/var LD_PALETTES = (\{[\s\S]*?\n  \});/) || [])[1];
assert(shader && dream && headExpression && styleBlock && paletteBlock, 'experience shader, dream layer, header, styles and palettes are present');
const glHead = Function('return (' + headExpression.trim().replace(/;\s*$/, '') + ')')();
const styles = Function('return (' + styleBlock + ')')();
const palettes = Function('return (' + paletteBlock + ')')();
assert.strictEqual(styles.length, 8, 'every experience has its own dream character');
assert.strictEqual(new Set(styles.map(s => JSON.stringify(s))).size, 8, 'no two experiences share a dream character');
// wiring: falls back to direct drawing, frees its textures on exit, survives snapshots
assert(/function dreamReady\(\)/.test(source) && /dreamFailed = true/.test(source), 'the dream layer falls back to direct drawing when render targets are unavailable');
assert(/dreamFree\(\); dreamP = null;/.test(source), 'exit frees the dream layer textures');
assert(/dt === 0 && dreamHas/.test(source), 'a snapshot redraw shows the finished frame without advancing the liquid memory');

const browser = process.env.LIQUID_DREAMS_BROWSER || [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'
].find(file => fs.existsSync(file));
assert(browser && fs.existsSync(browser), 'Edge or Chrome is required for the actual WebGL render check');
const fileUrl = file => 'file:///' + file.replace(/\\/g, '/').replace(/^\//, '');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'liquid-dreams-dreamscape-'));

const W = 160, H = 90;
const fns = ['deepFlowLD', 'iridescenceLD', 'etherLD', 'chromeLD', 'cosmicLD', 'organicLD', 'chromaticLD', 'prismaticLD'];
const envPal = ['deepteal', 'iridescent', 'violet', 'chrome', 'obsidian', 'aurora', 'flowing', 'ultraviolet'];
const page = `<!doctype html><meta charset="utf-8"><body><pre id="r">WAITING</pre><canvas id="c" width="${W}" height="${H}"></canvas><script>
const out=document.getElementById('r');
try{
const gl=document.getElementById('c').getContext('webgl',{preserveDrawingBuffer:true,alpha:false,antialias:false});
if(!gl)throw new Error('WebGL context unavailable');
function prog(fs){const c=(t,s)=>{const o=gl.createShader(t);gl.shaderSource(o,s);gl.compileShader(o);if(!gl.getShaderParameter(o,gl.COMPILE_STATUS))throw new Error(gl.getShaderInfoLog(o));return o};const p=gl.createProgram();gl.attachShader(p,c(gl.VERTEX_SHADER,'attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}'));gl.attachShader(p,c(gl.FRAGMENT_SHADER,${JSON.stringify(glHead)}+fs));gl.bindAttribLocation(p,0,'p');gl.linkProgram(p);if(!gl.getProgramParameter(p,gl.LINK_STATUS))throw new Error(gl.getProgramInfoLog(p));return p;}
const buf=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,buf);gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,3,-1,-1,3]),gl.STATIC_DRAW);gl.enableVertexAttribArray(0);gl.vertexAttribPointer(0,2,gl.FLOAT,false,0,0);
function rt(){const t=gl.createTexture();gl.bindTexture(gl.TEXTURE_2D,t);gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,${W},${H},0,gl.RGBA,gl.UNSIGNED_BYTE,null);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);const f=gl.createFramebuffer();gl.bindFramebuffer(gl.FRAMEBUFFER,f);gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,t,0);if(gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE)throw new Error('render target');gl.clearColor(0,0,0,1);gl.clear(gl.COLOR_BUFFER_BIT);return {t,f};}
function set(p,u){for(const[k,v]of Object.entries(u)){const l=gl.getUniformLocation(p,k);if(l===null)continue;if(typeof v==='number')gl.uniform1f(l,v);else if(v.length===2)gl.uniform2f(l,v[0],v[1]);else if(v.length===3)gl.uniform3f(l,v[0],v[1],v[2]);else gl.uniform4f(l,v[0],v[1],v[2],v[3]);}}
const SRC=${JSON.stringify(shader)},F=${JSON.stringify(fns)},PAL=${JSON.stringify(palettes)},EP=${JSON.stringify(envPal)},ST=${JSON.stringify(styles)};
const D=prog(${JSON.stringify(dream)});
const sc=rt(),h=[rt(),rt()],px=new Uint8Array(${W * H * 4});
function read(fb){gl.bindFramebuffer(gl.FRAMEBUFFER,fb);gl.readPixels(0,0,${W},${H},gl.RGBA,gl.UNSIGNED_BYTE,px);const n=${W * H},L=new Float32Array(n);let white=0,s=0,sn=0,dark=0;for(let i=0,j=0;i<px.length;i+=4,j++){const r=px[i],g=px[i+1],b=px[i+2],mx=Math.max(r,g,b),mn=Math.min(r,g,b);L[j]=.299*r+.587*g+.114*b;if(L[j]>205&&mx-mn<45)white++;if(L[j]<40)dark++;if(mx>40){s+=(mx-mn)/mx;sn++;}}return {L,white:white/n,dark:dark/n,sat:sn?s/sn:0};}
function diff(a,b){let d=0;for(let i=0;i<a.length;i++)d+=Math.abs(a[i]-b[i]);return d/a.length;}
// Runs the dream layer for a number of frames. frozen: the experience underneath stays on one frame.
function run(e,opt){
 const ep=prog(SRC.replace(/vec3 envLD\\(float id,vec2 p,float t\\)\\{[^\\n]*\\}/,'vec3 envLD(float id,vec2 p,float t){return '+F[e]+'(p,t);}'));
 const pc=PAL[EP[e]].c;let cur=0,flow=20,has=0,morph=0,kickAge=9,kn=0,kp=[0,0];const shots={};
 for(const k of [0,1]){gl.bindFramebuffer(gl.FRAMEBUFFER,h[k].f);gl.clear(gl.COLOR_BUFFER_BIT);}
 for(let f=0;f<opt.frames;f++){
  const t=f/30,beat=(t*2)%1,music=opt.music?(opt.low?.35:1):0;
  const kick=music*Math.exp(-beat*8),bass=music*(.45+.35*kick),mid=music*(.5+.2*Math.sin(t*1.3)),high=music*(.4+.3*Math.sin(t*7)),energy=music*.6;
  if(music&&beat<1/15){kickAge=0;kn++;kp=[((kn*.618)%1-.5)*1.3,((kn*.382+.2)%1-.5)*.8];}else kickAge+=1/30;
  if(opt.morphAt===f)morph=opt.low?.5:1;morph*=Math.exp(-33/2200);
  flow+=1/30*(1+mid*.5+energy*.4)*(opt.low?.4:1);
  const u={res:[${W},${H}],envA:e,envB:e,envMix:0,flowT:opt.frozen?20:flow,bassL:bass,midL:mid,highL:high,energyL:energy,kickL:kick,hatL:high*.5,musX:[0,0,0,kickAge],ldPush:0,moveAmt:.6,detailAmt:.6,complexity:.5,brightness:1,quality:0,gravPos:[0,0],gravStr:0,gravSpin:0,touchHue:0,spectral:PAL[EP[e]].s,spectralO:PAL[EP[e]].s,colorPhase:.2,colorWave:[0,0,0,0]};
  for(let i=0;i<4;i++){u['palN'+i]=pc[i];u['palO'+i]=pc[i];}
  if(!opt.frozen||f===0){gl.useProgram(ep);gl.bindFramebuffer(gl.FRAMEBUFFER,sc.f);gl.viewport(0,0,${W},${H});set(ep,u);gl.drawArrays(gl.TRIANGLES,0,3);}
  if(f===0)shots.scene=read(sc.f);
  if(opt.grab&&opt.grab.indexOf(f)>=0)shots['s'+f]=read(sc.f);
  gl.useProgram(D);gl.bindFramebuffer(gl.FRAMEBUFFER,h[1-cur].f);gl.viewport(0,0,${W},${H});
  gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,sc.t);gl.uniform1i(gl.getUniformLocation(D,'scene'),0);
  gl.activeTexture(gl.TEXTURE1);gl.bindTexture(gl.TEXTURE_2D,h[cur].t);gl.uniform1i(gl.getUniformLocation(D,'hist'),1);
  set(D,Object.assign({},u,{flowT:flow,morph,morphSpin:1,hasHist:has,lowM:opt.low?1:0,stepK:1,moveK:opt.low?.45:1,dreamA:ST[e].a,dreamB:ST[e].b,kickPos:kp,palA:pc[1],palB:pc[2],palC:pc[3]}));
  gl.drawArrays(gl.TRIANGLES,0,3);gl.activeTexture(gl.TEXTURE1);gl.bindTexture(gl.TEXTURE_2D,null);gl.activeTexture(gl.TEXTURE0);
  cur=1-cur;has=1;
  if(opt.grab&&opt.grab.indexOf(f)>=0)shots[f]=read(h[cur].f);
 }
 return shots;
}
const R={envs:[]};
for(let e=0;e<8;e++){
 // frozen experience, no music: the dream keeps evolving on its own
 const fz=run(e,{frames:121,frozen:true,grab:[60,75,90,120]});
 // live experience with music, and a metamorphosis at frame 60
 const mu=run(e,{frames:91,music:true,morphAt:60,grab:[59,72]});
 const qm=run(e,{frames:91,grab:[59,72]});
 const lo=run(e,{frames:91,music:true,low:true,morphAt:60,grab:[59,72]});
 R.envs.push({
  evolve:diff(fz[60].L,fz[90].L), sceneVsDream:diff(fz.scene.L,fz[120].L), loop:Math.min(diff(fz[60].L,fz[75].L),diff(fz[60].L,fz[90].L),diff(fz[60].L,fz[120].L)),
  musicMove:diff(mu[59].L,mu[72].L), quietMove:diff(qm[59].L,qm[72].L), lowMove:diff(lo[59].L,lo[72].L),
  white:Math.max(fz[120].white,mu[59].white,mu[72].white), sat:mu[72].sat, sceneSat:mu.s72.sat, dark:mu[72].dark, sceneDark:mu.s72.dark });
}
out.textContent='RES='+JSON.stringify(R);
}catch(err){out.textContent='ERROR='+(err.stack||err.message);}
</script>`;
const htmlPath = path.join(temp, 'dream.html');
fs.writeFileSync(htmlPath, page);
let run;
for (let attempt = 1; attempt <= 3; attempt++) {
  run = cp.spawnSync(browser, ['--headless=new', '--no-sandbox', '--disable-gpu-sandbox', '--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader', '--allow-file-access-from-files', '--disable-extensions', '--user-data-dir=' + path.join(temp, 'p' + attempt), '--virtual-time-budget=600000', '--dump-dom', fileUrl(htmlPath)], { encoding: 'utf8', timeout: 600000, maxBuffer: 64 * 1024 * 1024, windowsHide: true });
  if (!(run.error && run.error.code === 'ETIMEDOUT')) break;
}
if (run.error) throw run.error;
const m = run.stdout.match(/RES=([\s\S]*?)<\/pre>/);
if (!m) throw new Error((run.stdout.match(/ERROR=([\s\S]*?)<\/pre>/) || [])[1] || 'dream page returned no result ' + run.stderr.slice(-800));
const r = JSON.parse(m[1].replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>'));
const names = ['deepflow', 'iridescence', 'ether', 'chrome', 'cosmic', 'organic', 'chromatic', 'prismatic'];
r.envs.forEach((e, i) => {
  const n = names[i];
  console.log(n.padEnd(12), 'evolve', e.evolve.toFixed(2), 'loop', e.loop.toFixed(2), 'music', e.musicMove.toFixed(2), 'quiet', e.quietMove.toFixed(2), 'low', e.lowMove.toFixed(2), 'white', (e.white * 100).toFixed(2) + '%', 'sat', e.sat.toFixed(2), '/', e.sceneSat.toFixed(2), 'dark', e.dark.toFixed(2), '/', e.sceneDark.toFixed(2));
  assert(e.evolve > .25, n + ': the dream keeps transforming even when the experience underneath is frozen (' + e.evolve.toFixed(2) + ')');
  assert(e.sceneVsDream > 2, n + ': the dream layer visibly reshapes the experience (' + e.sceneVsDream.toFixed(2) + ')');
  assert(e.loop > .12, n + ': the dream never settles into an obvious loop (' + e.loop.toFixed(2) + ')');
  assert(e.musicMove > e.quietMove * 1.15, n + ': music moves the dreamscape more than silence (' + e.quietMove.toFixed(2) + ' -> ' + e.musicMove.toFixed(2) + ')');
  assert(e.lowMove < e.musicMove, n + ': Low motion calms the metamorphosis');
  assert(e.white < .004, n + ': never washes out to white (' + (e.white * 100).toFixed(2) + '%)');
  assert(e.dark > e.sceneDark * .6 - .035, n + ': keeps its deep shadows (' + e.sceneDark.toFixed(2) + ' -> ' + e.dark.toFixed(2) + ')');
  assert(e.sat > e.sceneSat * .8, n + ': keeps the colour rich (' + e.sceneSat.toFixed(2) + ' -> ' + e.sat.toFixed(2) + ')');
});
console.log('Liquid Dreams dream layer: all eight experiences keep evolving on their own, never loop, move more with music, transform on big moments, stay deep and colourful with no white wash, and calm down in Low motion.');
