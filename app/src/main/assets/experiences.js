/* NEXUS experiences: Clock, Lyrics, Webcams, Night Drive and the Liquid Dreams X launcher.
   The Visuals themes are in visuals.js and are started from here (XP.open).
   Loaded only the first time one is opened. Each one only draws while it is on screen. */
(function () {
  'use strict';
  var N = window.NX, A = N.A, $ = N.$;
  var layer = $('xp'), cv = $('xpc'), cx = cv.getContext('2d', { alpha: false });
  var reportedMemoryGb = 0;
  try { reportedMemoryGb = Number(A && A.deviceMemoryGb ? A.deviceMemoryGb() : 0); } catch (e) {}
  if (!reportedMemoryGb) reportedMemoryGb = Number(navigator.deviceMemory) || 2;
  var HIGH_MEMORY_DEVICE = reportedMemoryGb >= 6;
  // Quality adjusts to frame time, while the RAM tier sets safe resolution and particle ceilings.
  var QMIN = HIGH_MEMORY_DEVICE ? 0.42 : 0.34, QMAX = HIGH_MEMORY_DEVICE ? 0.9 : 0.8;
  var S = Math.min(QMAX, Math.max(QMIN, parseFloat(N.pref ? N.pref('xpq') : '') || (HIGH_MEMORY_DEVICE ? 0.68 : 0.48)));
  var W = 0, H = 0;
  var running = null, raf = 0, timers = [], last = 0, xpDom = [], curDraw = null;
  var perf = { n: 0, slow: 0, since: 0 }, pendingSize = false;
  function saveQ() { try { if (A) A.setPref('xpq', String(S)); else localStorage.setItem('p_xpq', String(S)); } catch (e) {} }
  function tuneQuality(now, gap, took) {
    if (!perf.since) { perf.since = now; perf.prev = now; }
    var late = perf.prev && now - perf.prev > gap * 1.6;
    perf.prev = now;
    perf.n++; if (took > gap * .7 || late) perf.slow++;
    if (now - perf.since < 3000) return;
    var slowShare = perf.slow / perf.n;
    var old = S;
    if (slowShare > .3 && S > QMIN) S = Math.max(QMIN, Math.round((S - .1) * 10) / 10);
    else if (slowShare < .05 && S < QMAX) S = Math.min(QMAX, Math.round((S + .1) * 10) / 10);
    perf = { n: 0, slow: 0, since: now };
    // the resize waits for the next frame's draw: resizing clears the canvas, and doing it
    // between frames left one black frame on screen every time quality changed
    if (S !== old) { pendingSize = true; saveQ(); }
  }

  function size() {
    W = cv.width = Math.max(1, Math.floor(layer.clientWidth * S)); H = cv.height = Math.max(1, Math.floor(layer.clientHeight * S));
    if (glc) { glc.width = Math.max(1, Math.floor(layer.clientWidth * S * GLX)); glc.height = Math.max(1, Math.floor(layer.clientHeight * S * GLX)); }
    if (atmosphereCanvas) { atmosphereCanvas.width = W; atmosphereCanvas.height = H; }
  }


  // Isolated offline asset-pack store for future downloadable worlds. Packs are
  // declarative data and verified media only; they cannot execute downloaded JS.
  // Nothing is fetched until a caller explicitly invokes XP.Packs.install().
  var PACK_DB = 'nexus-visual-worlds-v1';
  function openPackDb() {
    return new Promise(function (resolve, reject) {
      if (!window.indexedDB) { reject(new Error('Offline world storage is not available')); return; }
      var req = indexedDB.open(PACK_DB, 1);
      req.onupgradeneeded = function () { var db = req.result; if (!db.objectStoreNames.contains('packs')) db.createObjectStore('packs', { keyPath: 'id' }); if (!db.objectStoreNames.contains('assets')) db.createObjectStore('assets', { keyPath: 'key' }); };
      req.onsuccess = function () { resolve(req.result); }; req.onerror = function () { reject(req.error || new Error('Could not open offline world storage')); };
    });
  }
  function validateWorldPack(m) {
    if (!m || !/^[a-z0-9][a-z0-9_-]{1,63}$/.test(m.id || '') || !/^\d+\.\d+\.\d+$/.test(m.version || '') || (m.engine && m.engine !== 'nexus-scene-v1')) throw new Error('Invalid world pack identity, engine or version');
    if (typeof m.description !== 'string' || !m.description.trim() || m.description.length > 500 || typeof m.preview !== 'string' || !m.preview.trim()) throw new Error('World pack description and preview are required');
    var variants = Array.isArray(m.variants) && m.variants.length ? m.variants : [{ minMemoryGb: 0, assets: m.assets || [] }];
    if (variants.length > 4) throw new Error('World packs may provide up to four hardware variants');
    variants.forEach(function (variant) {
      if (!isFinite(+variant.minMemoryGb) || !Array.isArray(variant.assets) || !variant.assets.length || variant.assets.length > 96) throw new Error('Invalid world pack quality variant');
      variant.assets.forEach(function (a) {
        if (!a || !/^(?!\/)(?!.*\.\.)[a-zA-Z0-9_./-]+$/.test(a.path || '') || !/^https:\/\//i.test(a.url || '') || !/^[a-f0-9]{64}$/i.test(a.sha256 || '') || !isFinite(+a.size) || a.size <= 0 || +a.size > 268435456 || /javascript|text\/html/i.test(a.mime || '') || /\.(?:js|mjs|html?)$/i.test(a.path)) throw new Error('Invalid, executable or unverifiable world asset');
      });
    });
    return variants;
  }
  function txDone(tx) { return new Promise(function (resolve, reject) { tx.oncomplete = resolve; tx.onerror = tx.onabort = function () { reject(tx.error || new Error('World storage transaction failed')); }; }); }
  function packKey(id, version, path) { return id + '@' + version + '/' + path; }
  async function getPackAssetRecord(db, key) { return new Promise(function (resolve, reject) { var req = db.transaction('assets').objectStore('assets').get(key); req.onsuccess = function () { resolve(req.result || null); }; req.onerror = function () { reject(req.error); }; }); }
  async function savePackAsset(db, record) { var tx = db.transaction('assets', 'readwrite'); tx.objectStore('assets').put(record); await txDone(tx); }
  async function packBytes(url, onProgress) {
    var response = await fetch(url, { credentials: 'omit', cache: 'no-store' });
    if (!response.ok || !response.body || !response.body.getReader) throw new Error('World asset download failed (' + response.status + ')');
    var total = +(response.headers.get('Content-Length') || 0), reader = response.body.getReader(), chunks = [], received = 0;
    while (true) { var part = await reader.read(); if (part.done) break; chunks.push(part.value); received += part.value.length; if (onProgress) onProgress(received, total); }
    var bytes = new Uint8Array(received), offset = 0; chunks.forEach(function (chunk) { bytes.set(chunk, offset); offset += chunk.length; }); return bytes;
  }
  async function sha256Hex(bytes) {
    if (!window.crypto || !crypto.subtle) throw new Error('Secure SHA-256 verification is unavailable on this WebView');
    var digest = await crypto.subtle.digest('SHA-256', bytes), out = '';
    new Uint8Array(digest).forEach(function (b) { out += b.toString(16).padStart(2, '0'); }); return out;
  }
  async function installWorldPack(manifest, onProgress) {
    var variants = validateWorldPack(manifest), memory = reportedMemoryGb || 2, variant = variants.filter(function (v) { return +v.minMemoryGb <= memory; }).sort(function (a, b) { return +a.minMemoryGb - +b.minMemoryGb; }).pop();
    if (!variant) throw new Error('This world has no quality profile for the available device');
    var assets = variant.assets, total = assets.reduce(function (n, a) { return n + (+a.size || 0); }, 0), cap = memory >= 6 ? 536870912 : 268435456;
    if (total > cap) throw new Error('World exceeds the local storage limit for this device');
    if (navigator.storage && navigator.storage.estimate) { var usage = await navigator.storage.estimate(); if (usage.quota && usage.usage + total > usage.quota * .88) throw new Error('Not enough device storage for this world'); }
    var installed = await listWorldPacks(), previous = installed.find(function (p) { return p.id === manifest.id; });
    var db = await openPackDb(), done = 0, completed = 0, record = { id: manifest.id, version: manifest.version, status: 'installing', activeVersion: previous && previous.activeVersion || '', description: manifest.description, preview: manifest.preview, engine: manifest.engine || 'nexus-scene-v1', updated: Date.now(), variantGb: +variant.minMemoryGb };
    var metaTx = db.transaction('packs', 'readwrite'); metaTx.objectStore('packs').put(record); await txDone(metaTx);
    try {
      for (var i = 0; i < assets.length; i++) {
        var asset = assets[i], key = packKey(manifest.id, manifest.version, asset.path), cached = await getPackAssetRecord(db, key);
        if (cached && cached.sha256 === asset.sha256.toLowerCase()) { done += asset.size; completed++; if (onProgress) onProgress({ id: manifest.id, version: manifest.version, completed: completed, count: assets.length, loaded: done, total: total }); continue; }
        var bytes = await packBytes(asset.url, function (loaded, contentLength) { if (onProgress) onProgress({ id: manifest.id, version: manifest.version, path: asset.path, completed: completed, count: assets.length, loaded: done + loaded, total: total || done + contentLength }); });
        if (bytes.length !== +asset.size) throw new Error('Unexpected size for ' + asset.path);
        var digest = await sha256Hex(bytes); if (digest !== asset.sha256.toLowerCase()) throw new Error('Integrity check failed for ' + asset.path);
        await savePackAsset(db, { key: key, id: manifest.id, version: manifest.version, path: asset.path, mime: asset.mime || 'application/octet-stream', sha256: digest, bytes: bytes.buffer });
        done += bytes.length; completed++; if (onProgress) onProgress({ id: manifest.id, version: manifest.version, completed: completed, count: assets.length, loaded: done, total: total });
      }
      record.status = 'ready'; record.activeVersion = manifest.version; var readyTx = db.transaction('packs', 'readwrite'); readyTx.objectStore('packs').put(record); await txDone(readyTx); db.close(); return record;
    } catch (err) {
      record.status = record.activeVersion ? 'ready' : 'partial'; record.error = String(err && err.message || err); var failTx = db.transaction('packs', 'readwrite'); failTx.objectStore('packs').put(record); await txDone(failTx); db.close(); throw err;
    }
  }
  async function listWorldPacks() {
    var db = await openPackDb(); return new Promise(function (resolve, reject) { var req = db.transaction('packs').objectStore('packs').getAll(); req.onsuccess = function () { resolve(req.result || []); db.close(); }; req.onerror = function () { db.close(); reject(req.error); }; });
  }
  async function openWorldPackAsset(id, path) {
    var db = await openPackDb(), packs = await listWorldPacks(), pack = packs.find(function (p) { return p.id === id && p.activeVersion; });
    if (!pack) { db.close(); throw new Error('World is not installed for offline use'); }
    var asset = await getPackAssetRecord(db, packKey(id, pack.activeVersion || pack.version, path)); db.close();
    if (!asset) throw new Error('World asset is missing from local storage'); return URL.createObjectURL(new Blob([asset.bytes], { type: asset.mime }));
  }
  async function removeWorldPack(id) {
    var db = await openPackDb(), all = await new Promise(function (resolve, reject) { var req = db.transaction('assets').objectStore('assets').getAllKeys(); req.onsuccess = function () { resolve(req.result || []); }; req.onerror = function () { reject(req.error); }; });
    var tx = db.transaction(['assets', 'packs'], 'readwrite'); all.forEach(function (key) { if (String(key).indexOf(id + '@') === 0) tx.objectStore('assets').delete(key); }); tx.objectStore('packs').delete(id); await txDone(tx); db.close(); return true;
  }

  // ---- Graphics-chip (WebGL) visuals: the sharpest, smoothest look for the least effort ----
  var glc = null, gl = null, GLX = 1.25, glBuf = null, glProgs = {}, glPending = {};
  var atmosphereCanvas = null, atmosphereCtx = null, atmosphereParticles = [], atmosphereProfile = null, atmosphereLast = 0;
  // Atmosphere layer for the utility experiences (Clock, Lyrics, Webcams use the neon family).
  var ATMOSPHERE_PROFILES = {
    space: [[], 212, 0],
    fluid: [[], 184, 1],
    prism: [[], 296, 2],
    organic: [[], 326, 3],
    neon: [[], 258, 4]
  };

  function atmosphereFamily(name) {
    var keys = Object.keys(ATMOSPHERE_PROFILES);
    for (var i = 0; i < keys.length; i++) if (ATMOSPHERE_PROFILES[keys[i]][0].indexOf(name) >= 0) return keys[i];
    return 'neon';
  }
  function ensureAtmosphere() {
    if (!atmosphereCanvas) {
      atmosphereCanvas = document.createElement('canvas');
      atmosphereCanvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:0';
      atmosphereCanvas.setAttribute('aria-hidden', 'true');
      atmosphereCtx = atmosphereCanvas.getContext('2d', { alpha: true });
    }
    var anchor = glc || cv;
    if (atmosphereCanvas.parentNode !== layer || atmosphereCanvas.previousSibling !== anchor) layer.insertBefore(atmosphereCanvas, anchor.nextSibling);
    atmosphereCanvas.width = W; atmosphereCanvas.height = H;
  }
  function resetAtmosphere(name) {
    // The five Visuals carry their own complete lighting, so no overlay is drawn over them.
    if (isVisual(name)) { atmosphereProfile = null; atmosphereParticles = []; if (atmosphereCtx) atmosphereCtx.clearRect(0, 0, atmosphereCanvas.width, atmosphereCanvas.height); return; }
    if (name === 'nightdrive' || name === 'liquidx' || name === 'clockface') { atmosphereProfile = null; atmosphereParticles = []; if (atmosphereCtx) atmosphereCtx.clearRect(0, 0, atmosphereCanvas.width, atmosphereCanvas.height); return; }
    atmosphereProfile = ATMOSPHERE_PROFILES[atmosphereFamily(name)]; atmosphereLast = 0;
    ensureAtmosphere();
    var seed = 271 + String(name).split('').reduce(function (n, c) { return (n * 33 + c.charCodeAt(0)) >>> 0; }, 0), count = HIGH_MEMORY_DEVICE ? 88 : 30;
    function random() { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; }
    atmosphereParticles = [];
    for (var i = 0; i < count; i++) atmosphereParticles.push({ x: random(), y: random(), z: .18 + random() * .82, phase: random() * 6.283, drift: .25 + random() * .9 });
  }
  function renderAtmosphere(now) {
    if (!atmosphereCtx || !atmosphereProfile || !XP.active) return;
    var dt = atmosphereLast ? Math.min(48, now - atmosphereLast) : 16; atmosphereLast = now;
    var energy = window.BEAT && window.BEAT.live && Date.now() - window.BEAT.live < 1500 ? Math.min(1, window.BEAT.e || 0) : 0;
    var bass = energy ? Math.min(1, window.BEAT.k || 0) : 0, mid = energy ? Math.min(1, window.BEAT.mid || 0) : 0, treble = energy ? Math.min(1, window.BEAT.high || 0) : 0;
    var t = now * .001, hue = (atmosphereProfile[1] + t * (4 + mid * 18) + treble * 38) % 360, ctx = atmosphereCtx;
    ctx.clearRect(0, 0, W, H); ctx.save(); ctx.globalCompositeOperation = 'lighter';
    var strength = HIGH_MEMORY_DEVICE ? .22 : .16, pulse = .08 + bass * .23 + energy * .11;
    if (atmosphereProfile[2] === 0) {
      // Space scenes gain a layered star parallax and soft radial lensing.
      for (var s = 0; s < atmosphereParticles.length; s++) {
        var star = atmosphereParticles[s], sx = ((star.x + t * star.drift * .006 * star.z) % 1) * W;
        var sy = (star.y + Math.sin(t * .18 + star.phase) * .008) * H, radius = (.45 + star.z * 1.6 + treble * 1.2) * S;
        ctx.fillStyle = 'hsla(' + (hue + star.phase * 16) % 360 + ',100%,82%,' + (strength * (.2 + star.z * .5 + energy * .18)) + ')';
        ctx.beginPath(); ctx.arc(sx, sy, radius, 0, 6.283); ctx.fill();
        if (bass > .25 && s % 5 === 0) { ctx.strokeStyle = 'hsla(' + hue + ',100%,75%,' + (bass * .15) + ')'; ctx.lineWidth = S; ctx.beginPath(); ctx.moveTo(sx, sy); ctx.lineTo(sx - star.drift * bass * 12 * S, sy); ctx.stroke(); }
      }
      var lens = ctx.createRadialGradient(W * (.5 + Math.sin(t * .13) * .13), H * .5, 0, W * .5, H * .5, Math.max(W, H) * .62);
      lens.addColorStop(0, 'hsla(' + hue + ',100%,64%,' + (.035 + energy * .035) + ')'); lens.addColorStop(1, 'rgba(0,0,0,0)'); ctx.fillStyle = lens; ctx.fillRect(0, 0, W, H);
    } else if (atmosphereProfile[2] === 1) {
      // Fluid scenes gain independent caustic currents at three depths.
      for (var w = 0; w < 5; w++) {
        var phase = t * (.22 + w * .035) * (w % 2 ? -1 : 1) + w * 1.27, base = H * (.16 + w * .16), amp = H * (.035 + energy * .025 + bass * .02);
        var grad = ctx.createLinearGradient(0, base - amp, W, base + amp);
        grad.addColorStop(0, 'hsla(' + (hue + w * 27) % 360 + ',100%,70%,0)'); grad.addColorStop(.48, 'hsla(' + (hue + w * 27) % 360 + ',100%,82%,' + (strength * .3) + ')'); grad.addColorStop(1, 'hsla(' + (hue + w * 27) % 360 + ',100%,70%,0)');
        ctx.beginPath();
        for (var x = 0; x <= 20; x++) { var u = x / 20, y = base + Math.sin(u * 7 + phase) * amp + Math.sin(u * 15 - phase * 1.4) * amp * .28; if (!x) ctx.moveTo(u * W, y); else ctx.lineTo(u * W, y); }
        ctx.strokeStyle = grad; ctx.lineWidth = (1.2 + treble * 2) * S; ctx.stroke();
      }
    } else if (atmosphereProfile[2] === 2) {
      // Optical scenes gain a mirrored spectral corona and beat-driven refraction arcs.
      var cx0 = W * (.5 + Math.sin(t * .19) * .045), cy0 = H * (.5 + Math.cos(t * .17) * .035), radius0 = Math.min(W, H) * (.19 + pulse * .12);
      for (var ray = 0; ray < 12; ray++) {
        var angle = t * (.08 + mid * .12) + ray * 6.283 / 12, reach = radius0 * (1.25 + .22 * Math.sin(t * .7 + ray));
        ctx.strokeStyle = 'hsla(' + (hue + ray * 9) % 360 + ',100%,78%,' + (strength * (.12 + treble * .18)) + ')'; ctx.lineWidth = (1 + treble * 1.4) * S;
        ctx.beginPath(); ctx.moveTo(cx0 + Math.cos(angle) * radius0 * .35, cy0 + Math.sin(angle) * radius0 * .35); ctx.lineTo(cx0 + Math.cos(angle) * reach, cy0 + Math.sin(angle) * reach); ctx.stroke();
      }
      ctx.strokeStyle = 'hsla(' + hue + ',100%,82%,' + (strength * (.12 + bass * .2)) + ')'; ctx.lineWidth = Math.max(S, 1 + bass * 2) * S;
      ctx.beginPath(); ctx.ellipse(cx0, cy0, radius0 * (1 + bass * .28), radius0 * .48, t * .11, 0, 6.283); ctx.stroke();
    } else if (atmosphereProfile[2] === 3) {
      // Organic scenes gain drifting depth spores and living filaments.
      for (var p = 0; p < atmosphereParticles.length; p++) {
        var mote = atmosphereParticles[p], mx = ((mote.x + Math.sin(t * .15 + mote.phase) * .025 + t * .002 * mote.drift) % 1) * W;
        var my = (mote.y + Math.cos(t * .19 + mote.phase) * .018 - dt * .000012 * mote.z + 1) % 1 * H, mr = (.8 + mote.z * 2 + treble * 1.4) * S;
        ctx.fillStyle = 'hsla(' + (hue + mote.phase * 12) % 360 + ',100%,75%,' + (strength * (.18 + mote.z * .36 + energy * .18)) + ')'; ctx.beginPath(); ctx.arc(mx, my, mr, 0, 6.283); ctx.fill();
        if (p % 6 === 0) { ctx.strokeStyle = 'hsla(' + hue + ',100%,68%,' + (strength * .12) + ')'; ctx.lineWidth = S; ctx.beginPath(); ctx.moveTo(mx, my); ctx.quadraticCurveTo(mx + Math.sin(t + p) * W * .025, my - H * .025, mx + Math.cos(t + p) * W * .04, my - H * .06); ctx.stroke(); }
      }
    } else {
      // Neon and architectural scenes gain independent perspective beams and pulse halos.
      for (var beam = 0; beam < 7; beam++) {
        var bx = W * (.12 + beam * .13 + Math.sin(t * .2 + beam) * .025), sway = Math.sin(t * .35 + beam * .8) * W * (.035 + mid * .02);
        var bg = ctx.createLinearGradient(bx, 0, bx + sway, H); bg.addColorStop(0, 'hsla(' + (hue + beam * 24) % 360 + ',100%,68%,0)'); bg.addColorStop(.52, 'hsla(' + (hue + beam * 24) % 360 + ',100%,74%,' + (strength * (.08 + treble * .08)) + ')'); bg.addColorStop(1, 'hsla(' + (hue + beam * 24) % 360 + ',100%,68%,0)');
        ctx.strokeStyle = bg; ctx.lineWidth = (2 + bass * 5) * S; ctx.beginPath(); ctx.moveTo(bx, 0); ctx.bezierCurveTo(bx + sway, H * .32, bx - sway, H * .66, bx + sway * .3, H); ctx.stroke();
      }
    }
    // A restrained chromatic vignette adds depth without flattening the source scene.
    var edge = ctx.createRadialGradient(W * .5, H * .5, Math.min(W, H) * .18, W * .5, H * .5, Math.max(W, H) * .72);
    edge.addColorStop(0, 'rgba(0,0,0,0)'); edge.addColorStop(1, 'hsla(' + (hue + 215) % 360 + ',100%,30%,' + (.035 + energy * .025) + ')'); ctx.globalCompositeOperation = 'source-over'; ctx.fillStyle = edge; ctx.fillRect(0, 0, W, H);
    ctx.restore();
  }
  var GL_HEAD = '#ifdef GL_FRAGMENT_PRECISION_HIGH\nprecision highp float;\n#else\nprecision mediump float;\n#endif\n' +
    'uniform vec2 res; uniform float time, hue, kick, energy;\n' +
    'vec3 pal(float t){ return .5 + .5 * cos(6.28318 * (t + vec3(0., .33, .67))); }\n' +
    'float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }\n' +
    'float noise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.-2.*f);' +
    ' return mix(mix(hash(i), hash(i+vec2(1,0)), f.x), mix(hash(i+vec2(0,1)), hash(i+vec2(1,1)), f.x), f.y); }\n';
  function glStart(name, frag) {
    var api = glUse(name, frag); if (!api) return null;
    glc.style.display = 'block'; cv.style.visibility = 'hidden';
    size();
    return api;
  }
  function glApi(prog) {
    function U(n) { if (!(n in prog.loc)) prog.loc[n] = gl.getUniformLocation(prog, n); return prog.loc[n]; }
    return {
      f: function (n, v) { gl.uniform1f(U(n), v); },
      v2: function (n, a, b2) { gl.uniform2f(U(n), a, b2); },
      v4a: function (n, arr) { gl.uniform4fv(U(n), arr); },
      v3a: function (n, arr) { gl.uniform3fv(U(n), arr); },
      v3: function (n, c) { gl.uniform3f(U(n), c[0], c[1], c[2]); },
      draw: function (now, b, hueDeg) {
        gl.viewport(0, 0, glc.width, glc.height);
        gl.uniform2f(U('res'), glc.width, glc.height);
        gl.uniform1f(U('time'), now / 1000);
        gl.uniform1f(U('hue'), (hueDeg || 0) / 360);
        gl.uniform1f(U('kick'), b ? b.k : 0); gl.uniform1f(U('energy'), b ? b.e : 0);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      }
    };
  }
  // Starts linking a program without waiting for it (the GPU compiles it in the background).
  function glPrepare(name, frag) {
    if (!ensureGl() || glProgs[name] || glPending[name]) return;
    try {
      var vs = gl.createShader(gl.VERTEX_SHADER), fs = gl.createShader(gl.FRAGMENT_SHADER), p = gl.createProgram();
      gl.shaderSource(vs, 'attribute vec2 p; void main(){ gl_Position = vec4(p, 0., 1.); }'); gl.compileShader(vs);
      gl.shaderSource(fs, GL_HEAD + frag); gl.compileShader(fs);
      gl.attachShader(p, vs); gl.attachShader(p, fs); gl.linkProgram(p);
      glPending[name] = p;
    } catch (e) {}
  }
  // True when a prepared program can be used without making the screen wait.
  function glReady(name) {
    if (glProgs[name]) return true;
    var p = glPending[name]; if (!p) return false;
    var ext = gl.getExtension('KHR_parallel_shader_compile');
    return !ext || !!gl.getProgramParameter(p, ext.COMPLETION_STATUS_KHR);
  }
  function glProgram(name, frag) {
    var prog = glProgs[name];
    if (!prog && glPending[name]) {
      var pp = glPending[name]; delete glPending[name];
      if (gl.getProgramParameter(pp, gl.LINK_STATUS)) { prog = pp; prog.loc = {}; glProgs[name] = prog; }
      else { try { gl.deleteProgram(pp); } catch (e) {} }
    }
    if (!prog) {
      function sh(type, src) { var o = gl.createShader(type); gl.shaderSource(o, src); gl.compileShader(o); if (!gl.getShaderParameter(o, gl.COMPILE_STATUS)) { console.log(gl.getShaderInfoLog(o)); return null; } return o; }
      var vs = sh(gl.VERTEX_SHADER, 'attribute vec2 p; void main(){ gl_Position = vec4(p, 0., 1.); }'), fs = sh(gl.FRAGMENT_SHADER, GL_HEAD + frag);
      if (!vs || !fs) return null;
      prog = gl.createProgram(); gl.attachShader(prog, vs); gl.attachShader(prog, fs); gl.linkProgram(prog);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return null;
      prog.loc = {}; glProgs[name] = prog;
    }
    return prog;
  }
  // Switches to a program (compiling it now only if it was never prepared). No resize, no restyle.
  function glUse(name, frag) {
    if (!ensureGl()) return null;
    var prog = glProgram(name, frag); if (!prog) return null;
    gl.useProgram(prog);
    var pl = gl.getAttribLocation(prog, 'p'); gl.bindBuffer(gl.ARRAY_BUFFER, glBuf); gl.enableVertexAttribArray(pl); gl.vertexAttribPointer(pl, 2, gl.FLOAT, false, 0, 0);
    return prog.api || (prog.api = glApi(prog));
  }
  // Creates the shared WebGL canvas and context once (without showing it).
  function ensureGl() {
    if (!glc) {
      glc = document.createElement('canvas');
      glc.style.cssText = 'position:absolute;top:0;left:0;width:100%;height:100%;display:none';
      cv.parentNode.insertBefore(glc, cv.nextSibling);
      // preserveDrawingBuffer stays off: on the box's tile-based GPU keeping it on costs a full-screen
      // copy every frame. Snapshots (crossfades) redraw the current frame first, then copy it (glRedraw).
      try { gl = glc.getContext('webgl', { antialias: false, alpha: false, depth: false, preserveDrawingBuffer: false, powerPreference: 'high-performance' }) || glc.getContext('experimental-webgl'); } catch (e) { gl = null; }
      if (gl) {
        glBuf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, glBuf);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
      }
    }
    return gl;
  }
  // Re-renders the current frame into the drawing buffer so it can be copied in this same task.
  function glRedraw() { try { if (running && curDraw && glc && glc.style.display !== 'none') curDraw(last); } catch (e) {} }
  function glStop() { if (glc) glc.style.display = 'none'; cv.style.visibility = ''; }
  function later(fn, ms) { var t = setTimeout(fn, ms); timers.push(t); return t; }
  function every(fn, ms) { var t = setInterval(fn, ms); timers.push(t); return t; }
  function text(id, v) { $(id).innerHTML = v || ''; }
  function loop(draw, fps, minFps, pace) {
    var gap = 1000 / (fps || 30);
    curDraw = draw;
    function f(now) {
      if (!running) return;
      raf = requestAnimationFrame(f);
      // a pacer (Night Drive's governor) decides by itself which screen refreshes are drawn and at what size
      if (pace) { if (!pace.tick(now)) return; last = now; draw(now); return; }
      var targetGap = Math.max(gap, 1000 / (minFps || (HIGH_MEMORY_DEVICE ? 30 : 20)));
      if (now - last < targetGap - 4) return;          // slack: screen refreshes land a hair early or late; without it frames were skipped
      last = now;
      if (pendingSize) { pendingSize = false; size(); }
      var t0 = performance.now(); draw(now); renderAtmosphere(now); tuneQuality(now, targetGap, performance.now() - t0);
    }
    perf = { n: 0, slow: 0, since: 0 };
    raf = requestAnimationFrame(f);
  }








  // ==================================================================
  // NIGHT DRIVE — a continuous journey along a neon highway through
  // alien worlds. The camera, the road, the controls and the audio are
  // shared; a world supplies only its sky, its horizon haze and the
  // ground either side of the road, so another world is a new ND_WORLDS
  // entry rather than another experience.
  // ==================================================================
  var ND_HEAD = `
uniform float travel, night, react, mids, highs, q, fadeIn;
// music, split so each kind of element answers its own part of the sound:
//   bass  — sustained sub and bass (big elements)      mids  — body of the music (lighting, plants, ribbons)
//   highs — hats and air (stars, small lights, dust)    kick / snare / hat — short envelopes on each hit
//   pulseT / pulseS — seconds since, and strength of, the last four kicks: each one becomes a pulse of
//   light that travels away down the road or outward through the rings
//   burst — seconds since the last snare (particle bursts)   drift — particle travel, faster on the beat
uniform float bass, snare, hat, burst, drift, flip;
uniform vec4 pulseT, pulseS;
uniform vec4 mA0, mB0, mA1, mB1, mA2, mB2;   // up to three shooting stars in flight
uniform vec3 cA, cB, cC, cD;
// The camera: a driver's-eye view that looks ahead into the bends, banks with them, rides the
// suspension on the bass and the kicks and widens on a drop (all eased in the app). camK is the
// lens (1.12 = the original view); the sky texture is drawn with its own, wider copy of the camera,
// so the cached sky can always be looked up by direction, wherever the camera has moved since.
uniform vec3 camR, camU, camF, skR, skU, skF;
uniform float camK, skK, boost, camSus;
// the weather: rain, snow and fog (0..1, eased), live from the forecast or picked by hand
uniform float wRain, wSnow, wFog;
vec3 ndRay(vec2 uv, vec3 R, vec3 U, vec3 F, float k){
 if(k < .01) return normalize(vec3(uv.x*1.12, uv.y*1.12 + .085, -1.));   // no camera given: the classic view
 return normalize(R*(uv.x*k) + U*(uv.y*k + .085) + F);
}
// where direction d lands on the screen of a camera (uv), and whether it lies in front of it (z)
vec3 ndProj(vec3 d, vec3 R, vec3 U, vec3 F, float k){
 if(k < .01){ R = vec3(1., 0., 0.); U = vec3(0., 1., 0.); F = vec3(0., 0., -1.); k = 1.12; }
 float c = dot(d, F);
 return vec3(dot(d, R)/max(c, 1e-4)/k, (dot(d, U)/max(c, 1e-4) - .085)/k, c);
}
vec3 gRd = vec3(0., 0., -1.);
// roughly one pixel of the sky texture, in sky units (for soft, alias-free edges)
float ndPx(){ return 1.9/res.y; }
float fbm(vec2 p, float oct){ float v=0., a=.5; mat2 m=mat2(1.6,1.2,-1.2,1.6);
 for(int i=0;i<5;i++){ if(float(i)>=oct) break; v+=a*noise(p); p=m*p+vec2(3.1,1.7); a*=.5; } return v; }
// The road winds and rolls as smooth functions of distance driven, so its shape keeps
// changing for the whole journey instead of looping back on a short cycle.
float curveAt(float z){ return 16.*sin(z*.0021) + 9.*sin(z*.00085+1.7) + 5.*sin(z*.0047+4.1); }
float hillAt(float z){ return 7.*sin(z*.0013+2.2) + 3.5*sin(z*.0031+.6); }
// One beat pulse: a band of light leaving the camera when the kick lands and racing away down the road.
float ndPk(float age, float s, float zd, float v){
 if(age > 3.) return 0.;
 float zp = 3. + age*v, w = 4. + zp*.22;
 float x = (zd - zp)/w;
 return s * exp(-x*x) * exp(-age*.9);
}
// the four most recent kicks travelling down the road at once (zd = distance ahead)
float ndPulse(float zd, float v){
 return react*(ndPk(pulseT.x, pulseS.x, zd, v) + ndPk(pulseT.y, pulseS.y, zd, v) + ndPk(pulseT.z, pulseS.z, zd, v) + ndPk(pulseT.w, pulseS.w, zd, v));
}
// The night sky's stars, in three classes: dense faint dust, ordinary field stars and rare bright stars,
// each with its own colour temperature. p is a sky position in radians-like units. Stars twinkle on
// their own clocks; with music, only some field and bright stars catch the hats, each on its own threshold.
vec3 ndStarField(vec2 p, float t, float dens){
 // dust: a dense veil of faint pinpoints
 vec2 g = p*118.;
 vec2 id = floor(g), f = fract(g) - .5;
 float h = hash(id);
 float thr = .62 - dens*.30;
 vec3 o = vec3(0.);
 if(h > thr) o += mix(vec3(.78,.86,1.), vec3(1.,.93,.85), step(.5, fract(h*53.3))) * exp(-dot(f,f)*900.) * (.16 + .34*(h-thr)/(1.-thr)) * (.75 + .25*sin(t*(1.3+h*2.) + h*60.));
 // field and bright stars on one coarser grid: the hash picks the class, the colour temperature and the clock
 g = p*38. + 31.7; id = floor(g); f = fract(g) - .5;
 h = hash(id);
 thr = .80 - dens*.06;
 if(h > thr){
  float h2 = fract(h*91.7), mag = (h - thr)/(1. - thr);
  f -= (vec2(h2, fract(h*37.1)) - .5)*.62;
  float r2 = dot(f, f), tc = fract(h*53.3);
  vec3 c = tc < .5 ? vec3(.76,.85,1.) : (tc < .8 ? vec3(1.,.97,.92) : (tc < .93 ? vec3(1.,.84,.60) : vec3(1.,.64,.46)));
  float tw = .72 + .28*sin(t*(1.1 + h2*3.1) + h*70.);
  float sparkle = (hat*1.3*step(.62, h2) + highs*.45*step(.8, fract(h2*7.)))*react;
  float big = step(.82, mag);
  float k = mix(700., 170., big);
  float spk = (exp(-abs(f.x)*30. - f.y*f.y*2200.) + exp(-abs(f.y)*30. - f.x*f.x*2200.))*big*.3*mag;
  o += c*(exp(-r2*k)*(.5 + 1.9*mag) + exp(-r2*14.)*.05*big + spk)*(tw + sparkle);
 }
 return o;
}
// One shooting star. The app launches them at random moments, each with its own start, direction,
// length, speed and brightness (a = start x, start y, angle, progress 0..1; b = length, distance
// travelled, brightness, warmth), so no two look alike and they never keep time with each other.
vec3 ndMeteor(vec2 p, vec4 a, vec4 b){
 if(a.w <= 0. || a.w >= 1.) return vec3(0.);
 vec2 dir = vec2(cos(a.z), sin(a.z));
 vec2 rel = p - (a.xy + dir*a.w*b.y);
 float al = dot(rel, -dir);
 if(al < -.02 || al > b.x) return vec3(0.);
 float d = dot(rel, vec2(-dir.y, dir.x));
 float w = .0016 + max(al, 0.)*.006;
 float tail = pow(1. - clamp(al/b.x, 0., 1.), 2.2);
 vec3 c = mix(vec3(.82,.92,1.), vec3(1.,.86,.7), b.w);
 return c*(exp(-d*d/(w*w))*tail + exp(-dot(rel,rel)*26000.)*1.6)*sin(a.w*3.14159)*b.z*(1. + highs*react*.35);
}
vec3 ndMeteors(vec2 p){ return ndMeteor(p, mA0, mB0) + ndMeteor(p, mA1, mB1) + ndMeteor(p, mA2, mB2); }
#ifdef ND_SKYTEX
uniform sampler2D skyTex;
// The sky as a mirror sees it from this pixel (for wet road, glassy plains, still water): the sky
// texture read at the mirrored screen position, with a small jitter for ripples or roughness. It fades
// out where the mirrored point would lie above the top of the screen.
// returns the reflected colour and how much of it is on screen (a)
vec4 ndMirror(vec2 jit){
 vec3 m = ndProj(vec3(gRd.x, -gRd.y, gRd.z), skR, skU, skF, skK);
 vec2 mf = (m.xy + jit)*res.y + .5*res;
 vec4 s = texture2D(skyTex, clamp(mf/res, 0., 1.));
 return vec4(s.rgb*s.rgb*4., (1. - smoothstep(res.y*.9, res.y, mf.y))*step(0., m.z));
}
// the cached sky in direction d
vec4 ndSkyTex(vec3 d){
 vec3 m = ndProj(d, skR, skU, skF, skK);
 return texture2D(skyTex, clamp((m.xy*res.y + .5*res)/res, 0., 1.));
}
#else
vec4 ndMirror(vec2 jit){ return vec4(0.); }
#endif
// A distant spiral galaxy seen at an angle: a bright core, two arms winding out with dust between them.
// c = centre (sky coordinates), s = size, tilt = how flat it looks, rot = its turn on the sky.
vec3 ndGalaxy(vec2 p, vec2 c, float s, float tilt, float rot, vec3 tint){
 vec2 d = (p - c)/s;
 if(dot(d, d) > 1.6) return vec3(0.);
 float cr = cos(rot), sr = sin(rot);
 d = vec2(d.x*cr - d.y*sr, (d.x*sr + d.y*cr)/tilt);
 float r = length(d), a = atan(d.y, d.x);
 float arms = pow(.5 + .5*sin(2.*a - log(r + .02)*5.2), 2.2);
 float body = exp(-r*3.2)*(.35 + .65*arms);
 float grain = .6 + .4*noise(d*14. + c*9.);
 float lane = 1. - .5*smoothstep(.55, .9, sin(2.*a - log(r + .02)*5.2 + 1.3))*smoothstep(.15, .5, r);
 return (mix(tint, vec3(1.,.92,.85), exp(-r*9.))*body*grain*lane*.55 + vec3(1.,.95,.9)*exp(-r*r*160.)*.9)*(1. - smoothstep(.6, 1.25, r*r));
}
// The sky's own coordinates (azimuth, elevation), shared by every world.
vec2 ndSkyP(vec3 rd){ return vec2(atan(rd.x, -rd.z), rd.y/max(length(rd.xz), 1e-4)); }
// How much open sky a pixel shows (1) rather than a planet, moon, hill or tree line (0); each world's
// ndSky sets it. Shooting stars are drawn only where the sky is open.
float gSkyOpen = 1.;
`;

  // Every world implements these three, and nothing else.
  //   ndSky   — everything above the road: sky, celestial bodies, horizon silhouettes
  //   ndHaze  — the cheap colour the road fades into at the horizon
  //   ndGround— the terrain either side of the asphalt
  //   ndRoadFx— light the world adds on top of the asphalt (return the road unchanged for none)
  //   optional: #define ND_OVERLAY and ndOverlay(col, rd, uv, t) for standing objects drawn last
  var ND_MAIN = `
// With ND_SKYTEX the sky is drawn by its own pass into a texture every other frame (it changes slowly)
// and read back here, so the frame's budget goes to resolution and to the moving scenery. Stored as
// sqrt(c/4): HDR up to 4 and fine steps in the darks; alpha carries how open the sky is (shooting stars).
void main(){
 vec2 uv = (gl_FragCoord.xy - .5*res)/res.y;
 float t = time, tr = travel;
 vec3 ro = vec3(0.);
 vec3 rd = ndRay(uv, camR, camU, camF, camK);
 gRd = rd;
 // how much of this pixel is ground; the sky is only drawn where some of it can be seen
 float groundMix = 1. - smoothstep(-.02, -.0015, rd.y);
 vec3 col = vec3(0.);
 if(groundMix < 1.){
  #ifdef ND_SKYTEX
  vec4 sk = ndSkyTex(rd);
  col = sk.rgb*sk.rgb*4.; gSkyOpen = sk.a;
  #else
  col = ndSky(rd, t);
  #endif
  col += ndMeteors(ndSkyP(rd))*gSkyOpen;
  // cloud cover: rain, snow and fog veil the stars and lift the sky toward the haze
  float overcast = max(wRain*.85, max(wSnow*.75, wFog*.55));
  if(overcast > .001){
   vec3 hz = ndHaze(rd, t);
   hz = mix(vec3(dot(hz, vec3(.3, .5, .2))), hz, .45)*.75;   // a grey, slightly tinted cloud deck
   float cl = .65 + .35*noise(vec2(atan(rd.x, -rd.z)*3. + t*.01, rd.y*7.));
   col = mix(col, hz*(.7 + .3*cl), overcast*(.25 + .3*smoothstep(-.05, .5, rd.y)));
  }
 }
 float camH = 2.35;
 if(rd.y < -.0015){
  // Hills are measured relative to the road under the camera, so the camera always rides the
  // same height above the asphalt: the highway keeps one size and never swallows the view.
  float h0 = hillAt(tr);
  float zf = camH/(-rd.y);
  float tg = max(camH + (hillAt(tr + zf) - h0)*.26, camH*.45)/(-rd.y);
  vec3 g = ro + rd*tg;
  float zd = -g.z, wz = tr + zd, fade = exp(-zd*.0042);
  float xr = g.x - curveAt(wz)*min(1., zd*.0026);
  float edge = abs(xr), HALF = 11.0;
  // the terrain is only drawn where the road does not fully cover it
  float roadMix = 1. - smoothstep(HALF+.2, HALF+1.6, edge);
  vec3 ground = roadMix < 1. ? ndGround(xr, wz, fade) : vec3(0.);
  if(edge < HALF+1.6){
   float grain = noise(vec2(xr*2.4, wz*2.4))*.5 + noise(vec2(xr*9., wz*9.))*.25;
   // fine asphalt texture close to the camera (it fades out before it could shimmer in the distance)
   float near3 = fade*fade*fade;
   grain += (noise(vec2(xr*31., wz*31.)) - .5)*.5*near3*smoothstep(.55, .9, fade);
   vec3 road = vec3(.024,.025,.040) + grain*.018;
   // headlights: two overlapping pools of cool light reaching down the road, dipping and lifting as
   // the suspension rides the bass (the beams ride with the driver's seat, not with the lens)
   float hlz = zd*(1. - camSus*.5);
   float beam = exp(-pow(g.x/(1.6 + hlz*.13), 2.))*smoothstep(2.5, 9., hlz)*exp(-hlz*.028);
   vec3 hl = mix(vec3(.80,.86,1.), cA, .15)*beam;
   // asphalt up close: worn, darker and glossier wheel tracks in every lane, and the aggregate's
   // tiny stones catching the light; both fade with distance before they could shimmer
   float lanePos = fract(edge/3.7);
   float track = (exp(-pow((lanePos - .27)*8., 2.)) + exp(-pow((lanePos - .73)*8., 2.)))*smoothstep(.0, .4, fade);
   road *= 1. - .16*track;
   // (each stone is a small round glint at its own place in its cell, never a square tile)
   vec2 sg = vec2(xr, wz)*6.5; vec2 si = floor(sg); float sh = hash(si);
   vec2 sf = fract(sg) - .5 - (vec2(fract(sh*13.7), fract(sh*31.1)) - .5)*.6;
   float stone = step(.86, sh)*exp(-dot(sf, sf)*55.)*near3;
   road += vec3(.55,.6,.75)*stone*.06;
   // wet sheen: the sky smeared down the asphalt
   float wet = (1.-smoothstep(.1,1.05,edge/HALF));
   road += mix(cB, cC, .45) * .022 * wet * (1.-night*.45);
   road += mix(cB, vec3(1.), .25) * .02 * exp(-abs(xr+3.)*.10) * smoothstep(.0,.25,fade) * (1.-night*.3);
   road += mix(cA, cB, .5) * .028 * (.5+.5*sin(wz*.02)) * wet * fade;
   // lines widen gently with distance so far edges stay clean instead of shimmering
   float aa = zd*.0045;
   // dashed lane markings
   float dash = smoothstep(.40, .44, fract(wz*.085)) * (1.-smoothstep(.96, 1., fract(wz*.085)));
   float lane1 = (1.-smoothstep(.0,.34+aa,abs(edge-3.7))) * dash;
   float lane2 = (1.-smoothstep(.0,.30+aa,abs(edge-7.4))) * dash;
   road += vec3(.85,.88,.98)*(lane1*.55+lane2*.45)*fade*(.6 + beam*1.4);
   road += hl*(.07 + grain*.06);
   // neon shoulders: the colour leans toward the second palette colour with the music, light
   // pulses race along the edges with the beat, and the glow swells with the energy
   // the mids warm the neon's colour and level; each kick sends a band of light racing away
   // down both shoulders (travelling, never the whole edge at once); a faint idle chase runs without music
   float midL = react*clamp(mids, 0., 1.);
   vec3 neon = mix(cA, cC, clamp(midL*.75, 0., .7));
   neon = mix(neon, cD, .22*(.5+.5*sin(wz*.003 + t*.15)));
   #ifdef ND_NEON
   neon = ndNeon(neon, wz, t);
   #endif
   float run = pow(.5+.5*sin(wz*.055 - t*2.2), 8.) * .12 + ndPulse(zd, 130.)*1.5;
   float sL = (1.-smoothstep(.0,.62+aa,abs(edge-HALF)));
   float core = (1.-smoothstep(.0,.22+aa*.5,abs(edge-HALF)));
   road += neon*sL*(1.55 + midL*.45 + run*2.2);
   road += mix(neon, vec3(1.), .55)*core*(.7 + midL*.3 + run);
   road += mix(neon, cB, .5)*exp(-abs(edge-HALF)*1.1)*.5*(1. + midL*.6 + run*.8);
   road += mix(cB, neon, .4)*exp(-abs(edge-HALF)*.38)*.11*(1.-smoothstep(0.,HALF,edge))*(1. + midL*.5 + run*.4);
   road += mix(neon, cD, .5)*exp(-abs(edge-HALF)*.9)*.16*(1.-fade)*(.8 + bass*react*.6);
   // wet asphalt: glossy patches mirror the world's own horizon (strongest at a grazing angle,
   // far down the road), the neon shoulders reflect as soft streaks, and the lane paint glows
   float gloss = .55 + .45*smoothstep(.3, .75, noise(vec2(xr*.22, wz*.035))) + .25*track;
   // rain: the whole road turns to a dark mirror, and rings spread where the drops land
   gloss *= 1. + wRain*1.3;
   road *= 1. - wRain*.3;
   float ring = 0.;
   if(wRain > .01 && fade > .25){
    vec2 rg = vec2(xr, wz)*.55; vec2 ri = floor(rg), rf = fract(rg) - .5;
    float rh = hash(ri), rr = fract(t*1.4 + rh);
    vec2 ro = (vec2(fract(rh*13.7), fract(rh*31.1)) - .5)*.5;
    ring = exp(-pow((length(rf - ro) - rr*.3)*40., 2.))*(1. - rr)*(1. - rr)*wRain*smoothstep(.3, .6, fade)*(1. - smoothstep(.85, .97, fade))*step(.35, rh)*.6;
   }
   float fres = pow(1. - clamp(-rd.y*5.5, 0., 1.), 3.);
   vec3 mirror = ndHaze(vec3(rd.x, -rd.y, rd.z), t);
   #ifdef ND_SKYTEX
   // the wet road mirrors the actual sky (moon, planet, galaxy, clouds), rippled a little
   {
    // (two taps set apart sideways and stretched toward you: a rough wet surface smears what it mirrors,
    //  so hard shapes in the sky and treeline never land on the road as hard-edged stripes)
    vec2 rip = vec2((noise(vec2(xr*.6, wz*.25)) - .5)*.012*fade, ring*.01);
    vec2 sp = vec2(.006 + .01*fade, 0.);
    vec4 refl = (ndMirror(rip + sp) + ndMirror(rip - sp + vec2(0., .006)))*.5;
    mirror = mix(mirror, refl.rgb*.9 + mirror*.15, refl.a);
   }
   #endif
   // a dark, glossy surface: it shows the world's own light more than its own colour
   road += mirror * (.08 + .55*fres) * gloss * .5 * (1. - .3*night);
   road += mirror * ring * .5;
   // snow banks along both edges of the road
   road = mix(road, mix(vec3(.30,.34,.44), ndHaze(rd, t), .4)*(1. - night*.35), wSnow*.6*smoothstep(8.2, 11.6, edge)*(.6 + .4*noise(vec2(xr*1.3, wz*.4))));
   // reflective studs along the lane lines glint as they come toward you
   float sz = abs(fract(wz/9. + .5) - .5)*9.;
   float studs = exp(-(pow(abs(edge - 3.7), 2.) + sz*sz)*30.) + exp(-(pow(abs(edge - 7.4), 2.) + sz*sz)*30.);
   road += mix(neon, vec3(1.), .55) * studs * smoothstep(.15, .6, fade) * .9;
   road += neon * exp(-abs(edge - (HALF - 1.6))*.75) * (.05 + .10*fres) * gloss * (1. + run*.9);
   road += vec3(.85,.88,.98) * (lane1*.55 + lane2*.45) * .25 * fres * gloss;
   road += vec3(.75,.82,1.) * (1.-smoothstep(.0, .9+aa*2., abs(edge-3.7)))*dash * .05 * fade;
   road = ndRoadFx(road, xr, wz, edge, fade);
   ground = mix(ground, road, roadMix);
  }
  ground = mix(ndHaze(rd, t), ground, fade);
  // snow lying on the land, and fog closing in on the distance
  if(wSnow > .001) ground = mix(ground, mix(vec3(.28,.32,.42), ndHaze(rd, t), .35)*(1. - night*.35)*(.75 + .25*noise(vec2(g.x*.15, wz*.05))), wSnow*.55*smoothstep(10.5, 13., edge));
  if(wFog > .001) ground = mix(ndHaze(rd, t)*(1. + wFog*.25), ground, exp(-zd*wFog*.016));
  col = mix(col, ground, groundMix);
 }
 #ifdef ND_OVERLAY
 // worlds with things standing up off the ground (trees, plants) draw them over sky and terrain here
 col = ndOverlay(col, rd, uv, t);
 #endif
 // fog lies thickest along the horizon, over everything
 if(wFog > .001) col = mix(col, ndHaze(rd, t)*(1. + wFog*.3), wFog*.55*exp(-abs(rd.y + .01)*9.));
 float lum = dot(col, vec3(.299,.587,.114));
 col = max(mix(vec3(lum), col, 1.14), 0.);
 col = col*(2.51*col+.03)/(col*(2.43*col+.59)+.14);
 col = pow(clamp(col,0.,1.), vec3(.95));
 #ifndef ND_POST
 col *= .80 + .20*(1.-smoothstep(.3,1.45, length(uv*vec2(.78,1.))));
 // the world rises out of black when it starts or changes, instead of cutting in
 col *= fadeIn;
 col += (hash(gl_FragCoord.xy + fract(t*11.))-.5)/255.*2.;
 #endif
 gl_FragColor = vec4(clamp(col,0.,1.), 1.);
}
`;

  // The sky pass: the world's ndSky alone, written to the sky texture (see ND_MAIN).
  var ND_SKYPASS = `
void main(){
 vec2 uv = (gl_FragCoord.xy - .5*res)/res.y;
 vec3 rd = ndRay(uv, skR, skU, skF, skK);
 if(rd.y < -.06){ gl_FragColor = vec4(0.); return; }
 vec3 c = sqrt(clamp(ndSky(rd, time)/4., 0., 1.));
 c += (hash(gl_FragCoord.xy + fract(time*7.3)) - .5)/255.;
 gl_FragColor = vec4(c, gSkyOpen);
}
`;

  // ---- World 1: CELESTIAL RINGS ----
  var ND_CELESTIAL_RINGS = `
const vec3 PC = vec3(-430., 300., -1150.);   // planet centre, held in camera space so it
const float PR = 300.;                       // stays a landmark for the whole journey
const vec3 GREEN = vec3(.16, 1., .46);       // the roadside lights' signature colour
const vec3 M1C = vec3(395., 262., -1240.);   // an icy moon to the right of the giant
const float M1R = 30.;
const vec3 M2C = vec3(-95., 128., -880.);    // a small dark moon riding in front of the rings
const float M2R = 11.;
vec2 rgSky(vec3 rd){ return vec2(atan(rd.x, -rd.z), rd.y/max(length(rd.xz), 1e-4)); }
// Deep sky: a broad emission nebula with dark dust lanes, bright knots and fine filaments.
// It drifts very slowly and never pulses: the sky stays a sky, not a light show.
vec3 ndNebula(vec3 rd, float t){
 vec2 p = vec2(atan(rd.x,-rd.z)*1.25, rd.y*1.9);
 // two levels of warping fold the gas into sheets and filaments (drawn in the sky pass, every other frame)
 vec2 w1 = vec2(fbm(p*1.2 + vec2(t*.004, 0.), 4.), fbm(p*1.2 + vec2(5.2, -t*.003), 4.)) - .5;
 vec2 w2 = vec2(fbm(p*2.4 + w1*2.2 + 1.7, 3.), fbm(p*2.4 + w1*2.2 + 8.3, 3.)) - .5;
 float n = fbm(p*1.6 + w2*2.3 + w1*.8, 5.);
 float m = smoothstep(.32, .86, n);
 // large slow zones decide whether a stretch of sky runs magenta, violet or turquoise
 float zone = fbm(p*.42 + vec2(t*.002, 1.7), 2.);
 vec3 c = mix(cC, cB, smoothstep(.30, .72, zone));
 c = mix(c, cD, smoothstep(.62, .95, zone)*.6);
 c = mix(c, mix(c, vec3(1.), .55), smoothstep(.70, .97, n)*.4);
 // bright ridges where the density crosses a level: the fine, lit edges of the folds
 float fil = pow(max(1. - abs(n - .56)*9., 0.), 3.)*smoothstep(.3, .6, n);
 float fil2 = pow(1. - abs(noise(p*7.5 + w2*5.) - .5)*2., 9.)*m;
 // dust: dark, sharp-edged lanes in front of the glow
 float dust = smoothstep(.50, .66, fbm(p*3.3 - w2*3. + 11., 4.))*smoothstep(.22, .6, n);
 // star-forming knots: a few small bright clumps buried in the brightest gas
 float knot = smoothstep(.78, .95, noise(p*9. + w1*3.))*smoothstep(.6, .85, n);
 vec3 o = c*m*.30 + mix(c, cB, .4)*smoothstep(.18, .7, n)*.07 + mix(c, vec3(1.,.9,1.), .45)*(fil*.10 + fil2*.12)
        + mix(c, vec3(1.), .6)*knot*.22;
 return o*(1. - dust*.82)*(1. - night*.30);
}
// How much of the main rings lies at radius r (in planet radii): three rings, two clear gaps.
float ringMask(float r){
 float a = smoothstep(1.18,1.27,r)*(1.-smoothstep(1.60,1.66,r));
 float b = smoothstep(1.70,1.76,r)*(1.-smoothstep(2.28,2.35,r));
 float c = smoothstep(2.42,2.47,r)*(1.-smoothstep(2.70,2.86,r));
 return a*.45 + b + c*.35;
}
// One ring ripple: when a kick lands a bright wave leaves the planet and rolls out through the rings.
float rgRip(float age, float s, float r){
 if(age > 2.6) return 0.;
 float x = (r - (1.18 + age*.85))*10.;
 return s*exp(-x*x)*exp(-age*1.1);
}
float rgRipples(float r){
 return react*(rgRip(pulseT.x, pulseS.x, r) + rgRip(pulseT.y, pulseS.y, r) + rgRip(pulseT.z, pulseS.z, r) + rgRip(pulseT.w, pulseS.w, r));
}
// The giant: analytic sphere, banded clouds, terminator, lit limb and the rings' shadow.
vec4 ndPlanet(vec3 ro, vec3 rd, vec3 L, vec3 rn, float t, out float tHit){
 tHit = 1e9;
 vec3 oc = ro - PC;
 float b = dot(oc, rd), c = dot(oc,oc) - PR*PR, d = b*b - c;
 if(d < 0.) return vec4(0.);
 float tt = -b - sqrt(d);
 if(tt < 0.) return vec4(0.);
 tHit = tt;
 vec3 pos = ro + rd*tt, n = (pos - PC)/PR;
 float lat = n.y;
 vec2 uvp = vec2(atan(n.z, n.x)*1.1 + t*.004 + drift*.008, lat*2.6);
 float bands = fbm(vec2(uvp.x*.8, uvp.y*2.4), 3.+q);
 float swirl = fbm(uvp*2.2 + bands*1.4, 3.);
 // fine cloud streaks sheared along the belts give the bands a real texture close up
 float streak = noise(vec2(uvp.x*7. + swirl*3., lat*38. + bands*6.));
 float band = smoothstep(.22,.86, .5 + .5*sin(lat*11.0 + bands*5.0 + swirl*1.9 + (streak-.5)*.8));
 float polar = 1.-pow(abs(lat),2.6);
 vec3 deep = mix(vec3(.006,.006,.030), vec3(.030,.016,.082), band);
 vec3 cloud = mix(mix(cB*.42, cC*.55, band*.5), vec3(.52,.34,.95), band*.7);
 cloud *= .86 + .28*streak;
 vec3 lit = mix(deep, cloud, (.22+band*.52)*polar);
 float lam = max(dot(n, L), 0.), term = pow(lam, .7);
 float dl = dot(L, rn);
 float rs = 0.;
 if(abs(dl) > 1e-3){ float k = dot(PC - pos, rn)/dl; if(k > 0.) rs = ringMask(length(pos + L*k - PC)/PR); }
 term *= 1. - rs*.5;
 // limb darkening: the edge of the disc dims as the light passes through more atmosphere
 float mu = max(dot(n,-rd), 0.);
 vec3 col = lit * (.04 + 1.25*term) * (.55 + .45*sqrt(mu));
 // the bright cloud tops glow up with the bass (the giant breathes with the low end)
 col += mix(cA, vec3(1.), .25) * pow(smoothstep(.58,.93,swirl),2.5) * (.04+term*.85) * (.6 + bass*react*.55) * polar;
 col += mix(cC, vec3(1.,.8,1.), .3) * pow(smoothstep(.55,.92,band*swirl+.12),3.) * term * .45;
 float storm = smoothstep(.78, .95, noise(vec2(uvp.x*3.2, uvp.y*7.)));
 col += mix(cC, vec3(1.,.85,.95), .4) * storm * band * polar * (.05 + term*.35);
 float ndl = dot(n, L);
 col += mix(cC, vec3(1.,.66,.62), .4) * exp(-abs(ndl - .02)*5.5) * polar * band * .10;
 // lightning flickering inside the night side's clouds on the snare (a new place each time)
 float flash = floor(time*2.5);
 float bolt = smoothstep(.72, .95, noise(uvp*vec2(4., 8.) + vec2(hash(vec2(flash, 1.))*40., hash(vec2(flash, 2.))*40.))) * smoothstep(.05, .3, -ndl);
 col += vec3(.62,.68,1.) * bolt * (.3 + swirl) * snare * react * .45;
 // aurorae: curtains of light round both poles, brightest on the night side; the mids set their
 // flicker, the bass their strength, and each kick sends a bright wave racing round the oval
 float alat = abs(lat), lon = atan(n.z, n.x);
 float oval = exp(-pow((alat - .80 - .03*sin(lon*3. + t*.05))/.045, 2.));
 float curtain = noise(vec2(lon*9. + t*.08 + drift*.05, alat*30.))*.7 + noise(vec2(lon*23. - t*.12, 3.))*.5;
 float wave = react*exp(-pow(fract(lon*.159 - pulseT.x*.45) - .5, 2.)*30.)*pulseS.x*exp(-pulseT.x*.8);
 col += mix(GREEN, cD, .4 + .3*sin(lon*2. + t*.05))*oval*curtain*(1. - term*.7)*(.22 + mids*react*.45 + bass*react*.3 + wave*1.6);
 float fres = pow(1.-mu, 3.2);
 col += mix(cB, vec3(.88,.93,1.), .45) * fres * (.22 + term*2.1);
 col += cB * pow(1.-mu, 7.) * .35;
 return vec4(col, 1.);
}
// A small moon: cratered, lit by the same star, with a thin bright crescent.
vec4 rgMoon(vec3 rd, vec3 C, float R, vec3 L, vec3 tint, float seed, out float tHit, out float miss){
 tHit = 1e9;
 float b = dot(C, rd);
 miss = sqrt(max(dot(C,C) - b*b, 0.))/R;
 if(miss > 1. || b < 0.) return vec4(0.);
 float tt = b - sqrt(R*R*(1. - miss*miss));
 tHit = tt;
 vec3 n = (rd*tt - C)/R;
 vec2 uv = vec2(atan(n.z, n.x), n.y)*2.4 + seed;
 float mare = fbm(uv*1.3, 3.);
 float crater = smoothstep(.62, .8, noise(uv*5.)) - smoothstep(.8, .9, noise(uv*5.))*.6;
 float alb = .55 + .35*mare + crater*.18;
 float lam = max(dot(n, L), 0.);
 vec3 col = tint*alb*(.015 + 1.15*pow(lam, .8));
 col += tint*pow(1. - max(dot(n,-rd),0.), 4.)*lam*.6;
 return vec4(col, 1. - smoothstep(.985, 1., miss));
}
// The rings: three broad rings full of fine ringlets, sharp bright edges and dark gaps, shaded
// across their width, turning slowly, lit by the same star and shadowed by the planet.
// Music: the bass swells the main B ring's density glow, each kick sends a ripple rolling outward,
// the mids shift the hue of the ripples and the highs make the finest ringlets glitter.
vec4 ndRings(vec3 ro, vec3 rd, vec3 rn, vec3 L, float t, out float tRing, out vec3 glow){
 tRing = 1e9; glow = vec3(0.);
 float den = dot(rd, rn);
 if(abs(den) < 1e-4) return vec4(0.);
 float tt = dot(PC - ro, rn)/den;
 if(tt < 0.) return vec4(0.);
 tRing = tt;
 vec3 pos = ro + rd*tt;
 vec3 rel = pos - PC;
 float r = length(rel)/PR;
 glow = mix(cA, cB, smoothstep(1.4, 2.6, r)) * exp(-pow((r-1.95)/.95, 2.)) * .07;
 if(r < 1.16 || r > 2.9) return vec4(0.);
 vec3 ax = normalize(cross(rn, vec3(0.,0.,1.))), ay = cross(rn, ax);
 float ang = atan(dot(rel, ay), dot(rel, ax));
 float mask = ringMask(r);
 float band = fbm(vec2(r*4.6, 1.3), 2.+q);
 float ringlets = .5+.5*sin(r*92. + band*6.);
 float fineR = .5+.5*sin(r*233. + band*3.);
 // the finest grooves: hundreds of ringlets, softened with distance so they never shimmer
 float hair = .5+.5*sin(r*610. + band*9.);
 float clumps = .82 + .18*sin(ang*5. - t*.05 + r*9.) * sin(ang*2. + t*.03);
 // spokes: faint radial smudges drifting round with the ring, as seen on real gas giants
 float spokes = 1. - .16*smoothstep(.3, 1., sin(ang*7. - t*.04 + sin(ang*3. + r*4.)*1.5))*smoothstep(1.75,1.9,r)*(1.-smoothstep(2.15,2.3,r));
 float zones = .45 + .55*smoothstep(.25, .70, band);
 float dens = mask * zones * (.70 + .15*ringlets + .08*fineR + .07*hair) * clumps * spokes;
 float lines = exp(-pow((r-1.755)*110.,2.)) + exp(-pow((r-2.30)*95.,2.))*.8 + exp(-pow((r-2.455)*150.,2.))*.6
             + exp(-pow((r-1.26)*120.,2.))*.4;
 float along = dot(-rel, L);
 float distAx = length(-rel - L*along);
 float shadow = (along > 0. && distAx < PR) ? 1.-smoothstep(PR*.72, PR, distAx) : 0.;
 float litFace = step(0., dot(rn, L)*dot(rn, -rd));
 float light = mix(.55, 1.15, litFace) * (1. - shadow*.85);
 vec3 col = mix(mix(cB, cA, smoothstep(1.2, 1.85, r)), mix(cC, vec3(1., .78, .62), .25), smoothstep(1.95, 2.8, r));
 col = mix(col, vec3(.95,.95,1.), .18*ringlets*smoothstep(1.7,1.9,r)*(1.-smoothstep(2.2,2.35,r)));
 col = mix(col, cD, .18*(.5+.5*sin(r*6.+t*.07)));
 vec3 o = col * (.45 + dens*1.9) * light;
 o += mix(col, vec3(1.), .55) * lines * (1. - shadow*.7);
 // bass: the dense B ring glows up from inside, strongest in its brightest zones
 float bRing = smoothstep(1.70,1.80,r)*(1.-smoothstep(2.22,2.33,r));
 o += mix(col, vec3(1.), .3) * bass*react * bRing * zones * dens * .55;
 // kicks: ripples of light rolling outward
 float wave = rgRipples(r);
 o += mix(cA, cC, .35 + mids*react*.4) * wave * (.55 + dens*1.2) * mask;
 // highs: the finest ringlets glitter
 o += mix(col, vec3(1.), .6) * highs*react * pow(fineR, 6.) * mask * .45;
 // energy flowing round the rings: long soft arcs of light travelling along the brightest bands
 float flowA = pow(.5 + .5*sin(ang*3. - t*.32 + r*7.), 8.)*smoothstep(.45, .95, ringlets) + pow(.5 + .5*sin(ang*5. + t*.21 - r*11.), 10.)*.6*fineR;
 o += mix(col, vec3(1.), .35)*flowA*mask*zones*.20*light;
 // ice in the rings catching the light: tiny glints that come and go
 vec2 gq = vec2(r*240., ang*80.);
 float gh = hash(floor(gq));
 o += vec3(.9,.95,1.)*step(.982, gh)*exp(-dot(fract(gq) - .5, fract(gq) - .5)*18.)*mask*(.4 + .6*sin(t*1.7 + gh*60.))*.45*light;
 float alpha = clamp(dens*1.35 + lines*.6 + wave*.25*mask, 0., .97);
 return vec4(o, alpha);
}
// Roadside lights: two rows of green lights down both sides. Each kick sends a pulse of light racing
// away down the rows; the mids raise their level; the hats make a scattered few sparkle; the bass
// swells the big outer row. Without music they glow steadily with a slow idle shimmer.
vec3 ndLamp(float ax, float side, float wz, float zd, float t, float fr, float X, float sp, float cz, float pulse){
 float zc = max(zd + (cz*sp - wz), .5);
 // each light is a bright lens set in the ground with a soft halo, throwing a pool of light around it
 float sx = ax/zd - X/zc, sy = 2.35/zd;
 float d = length(vec2(sx, 2.35/zc - sy));
 float pool = exp(-(pow(ax - X, 2.)/2.2 + pow(wz - cz*sp, 2.)/7.));
 float rad = (.0032 + .16/zc)*(1. + fr*.35);
 float h = hash(vec2(cz*1.7 + side*13. + fr*31., 4.2));
 float swell = .5+.5*sin(cz*.21 - t*.6 + h*6.28);
 float tw = .82 + .18*sin(t*(1.6+h*3.) + h*40.);
 float b = (.55 + .25*swell + mids*react*.55 + pulse*1.6*(.7+.3*h)
           + hat*react*1.6*step(.78, h) + bass*react*.9*fr
           + snare*react*1.4*step(0., side*flip)) * tw;
 vec3 c = mix(GREEN, mix(GREEN, vec3(.6,1.,.85), .5), h);
 c = mix(c, cA, step(.88, h)*.55);
 c = mix(c, mix(GREEN, cD, .5), fr*.45);
 // a white-hot core inside the coloured glow, and a faint horizontal glint across the lens
 vec3 o = c * b * (exp(-d*d/(rad*rad))*3.0 + exp(-d/(rad*1.5))*.6 + exp(-d/(rad*3.2))*.10);
 o += mix(c, vec3(1.), .7) * b * exp(-d*d/(rad*rad*.12))*1.2;
 o += c * b * exp(-abs(sx)/(rad*2.2) - pow((2.35/zc - sy)/(rad*.2), 2.))*.08;
 return o + c*b*pool*.09;
}
vec3 ndLights(float xr, float wz, float zd, float t){
 float ax = abs(xr), side = sign(xr);
 vec3 o = vec3(0.);
 // the beat pulses are smooth along the road, so one look-up serves every lamp around this point
 float pulse = ndPulse(zd, 120.);
 for(int row=0; row<2; row++){
  float fr = float(row);
  float X = mix(12.6, 16.8, fr), sp = mix(6., 10., fr);
  float u = wz/sp, cz = floor(u + .5), cn = cz + (u > cz ? 1. : -1.);
  o += ndLamp(ax, side, wz, zd, t, fr, X, sp, cz, pulse) + ndLamp(ax, side, wz, zd, t, fr, X, sp, cn, pulse);
 }
 return o;
}
vec3 ndRoadFx(vec3 road, float xr, float wz, float edge, float fade){
 // the green lights spill across the wet asphalt near each shoulder, carrying the same pulses
 float zd = -log(max(fade, 1e-4))/.0042;
 float lampNear = pow(.5+.5*cos(6.28318*wz/6.), 4.);
 float spill = exp(-abs(11.-edge)*.42) * (.07 + .05*lampNear + mids*react*.05 + ndPulse(zd, 120.)*.25);
 return road + GREEN * spill * fade + mix(GREEN, cA, .5) * exp(-abs(11.-edge)*.12) * .012 * fade;
}
vec3 horizonTint(){ return mix(mix(cA, cD, .45), cB, .35); }
vec3 ndHaze(vec3 rd, float t){
 vec3 skyLow = mix(vec3(.050,.070,.170), vec3(.016,.024,.072), night);
 return skyLow + horizonTint()*.18*(1.-night*.55) + GREEN*.012;
}
vec3 ndGround(float xr, float wz, float fade){
 float zd = -log(max(fade, 1e-4))/.0042;
 float gn = fbm(vec2(xr*.035, wz*.012), 2.);
 // a plain of dark glassy rock: broken plates with lighter seams, glossy toward the horizon
 float seam = 1. - smoothstep(.0, .06, abs(gn - .5));
 vec3 c = mix(vec3(.012,.012,.030), vec3(.030,.026,.062), gn) * (1.-night*.35);
 c += mix(cB, horizonTint(), .5) * seam * .04 * fade * fade;
 c += horizonTint() * (.05*(1.-fade) + .22*pow(1.-fade, 2.5)) * (1.-night*.4);
 // the plain is dark glass in broken plates: each plate mirrors the sky at its own slight tilt
 vec2 pg = vec2(xr*.11, wz*.06); vec2 pid = floor(pg + .5*noise(pg*.7));
 vec2 tilt = (vec2(hash(pid), hash(pid + 3.1)) - .5)*.012;
 vec4 mir = ndMirror(tilt);
 float pf = pow(1. - fade, .6);
 c += mir.rgb*mir.a*(.10 + .30*pf)*(.7 + .3*hash(pid + 7.)) * (1. - seam*.6);
 // frost crystals catching the light, sparkling with the highs
 vec2 g = vec2(xr, wz)*vec2(1.3, .55); vec2 gi = floor(g); float gh = hash(gi);
 float crys = step(.86, gh) * exp(-dot(fract(g)-.5, fract(g)-.5)*55.) * fade;
 c += mix(vec3(.75,.9,1.), GREEN, .25) * crys * (.18 + .12*sin(time*(1.+gh*3.) + gh*40.) + highs*react*.5*step(.93, gh));
 return c + ndLights(xr, wz, zd, time);
}
vec3 ndSky(vec3 rd, float t){
 vec3 ro = vec3(0.);
 vec3 L = normalize(vec3(-.62, .52, .58));
 vec3 rn = normalize(normalize(vec3(.30, .92, -.16)) + vec3(.045*sin(t*.021), 0., .05*sin(t*.017+1.3)));
 vec3 skyTop = mix(vec3(.014,.012,.062), vec3(.005,.004,.026), night);
 vec3 skyMid = mix(vec3(.030,.026,.105), vec3(.011,.009,.046), night);
 vec3 skyLow = mix(vec3(.050,.070,.170), vec3(.016,.024,.072), night);
 vec3 col = mix(mix(skyLow, skyMid, smoothstep(-.04,.20,rd.y)), skyTop, smoothstep(.12,.62,rd.y));
 vec2 sp = rgSky(rd);
 float bb = dot(PC, rd), miss = sqrt(max(dot(PC,PC) - bb*bb, 0.))/PR;
 // the nebula and stars are skipped where the planet's disc will cover them anyway
 if(miss > .98){
  col += ndNebula(rd, t);
  // stars thin out toward the horizon, where the air is thickest
  if(sp.y > -.01) col += ndStarField(sp, t, .25) * (.5+night*.6) * smoothstep(-.01, .12, sp.y);
  // a far spiral galaxy and a smaller one beyond it
  col += ndGalaxy(sp, vec2(.60, .50), .075, .42, .5, mix(cB, cA, .5))*(.8 + .2*night);
  col += ndGalaxy(sp, vec2(-.78, .58), .035, .7, 2.1, mix(cC, cB, .5))*.7;

 }
 if(miss > 1.) col += mix(cB, cA, .35) * exp(-(miss-1.)*7.) * (.22 + bass*react*.10);
 col += mix(cB, cC, .4) * exp(-max(miss-1.,0.)*1.6) * .05;
 // the two moons; the icy one carries a faint halo that brightens with the bass
 float tM1, mM1, tM2, mM2;
 vec4 m1 = rgMoon(rd, M1C, M1R, L, mix(vec3(.82,.9,1.), cA, .2), 3.1, tM1, mM1);
 col += mix(cA, vec3(.8,.9,1.), .5) * exp(-max(mM1-1., 0.)*6.) * (.05 + bass*react*.09) * step(1., mM1);
 col = mix(col, m1.rgb, m1.a);
 float tP, tR; vec3 rGlow; vec4 P = ndPlanet(ro, rd, L, rn, t, tP);
 vec4 Rg = ndRings(ro, rd, rn, L, t, tR, rGlow);
 if(tR < tP) col += rGlow;
 bool front = Rg.a > 0. && tR < tP;
 if(Rg.a > 0. && !front) col = mix(col, Rg.rgb, Rg.a);
 if(P.a > 0.) col = mix(col, P.rgb, P.a);
 if(front) col = mix(col, Rg.rgb, Rg.a);
 vec4 m2 = rgMoon(rd, M2C, M2R, L, vec3(.62,.56,.72), 8.7, tM2, mM2);
 col = mix(col, m2.rgb, m2.a);
 gSkyOpen = (1. - P.a)*(1. - Rg.a)*(1. - m1.a)*(1. - m2.a);
 // an open horizon: a luminous band where sky meets the plain and thin haze strata for distance
 float az = sp.x, el = sp.y;
 float lowSky = exp(-max(el, 0.)*9.);
 col += horizonTint() * (exp(-abs(el)*30.)*.42 + lowSky*.12) * (1.-night*.45);
 col += mix(horizonTint(), vec3(1.), .5) * exp(-abs(el)*140.) * .25;
 if(el < .16){
  float s = fbm(vec2(az*2.6 + t*.006, el*46.), 2.);
  col += mix(cB, cD, .35) * smoothstep(.45,.82,s) * exp(-max(el,0.)*28.) * .14 * (1.-night*.3);
 }
 col += GREEN * exp(-abs(el)*45.) * exp(-az*az*3.) * .05;
 return col;
}
#define ND_OVERLAY
// Ring dust: glittering motes drifting across the view between the camera and the plain. The highs
// make them twinkle and each snare throws them outward in a brief burst.
vec3 ndOverlay(vec3 col, vec3 rd, vec2 uv, float t){
 vec2 P = rd.xy/(-rd.z);
 float bst = burst < 1.2 ? (1. - burst/1.2) : 0.;
 for(int i=0;i<3;i++){ float fi = float(i);
  if(fi > 1. + q) break;
  float ph = fract(travel*.006 + fi/3.);
  float dz = mix(70., 6., ph);
  vec2 g = P*dz*.32*(1. + bst*react*.25*ph) + vec2(fi*7.3 + t*.05, sin(t*.2 + fi)*.4);
  vec2 gi = floor(g), gf = fract(g) - .5;
  float h = hash(gi + fi*13.);
  if(h < .86) continue;
  vec2 o = (vec2(fract(h*13.1), fract(h*29.7)) - .5)*.6;
  float r = length(gf - o);
  float size = .025 + .03*fract(h*5.3);
  float a = smoothstep(0., .2, ph) * (1. - smoothstep(.8, 1., ph));
  if(P.y < 0.) a *= 1. - .8*(1. - smoothstep(3.6, 5.2, abs(P.x)/max(-P.y, 1e-3)));
  float tw = .55 + .45*sin(t*(1.7 + h*3.) + h*50.) + highs*react*.9*step(.93, h) + bst*react*.8;
  col += mix(cA, GREEN, step(.95, h)*.6) * exp(-r*r/(size*size)) * a * tw * .35;
 }
 return col;
}
`;

  // ---- World 2: COSMIC HIGHWAY ----
  // A galaxy arching over the road, neon light ribbons sweeping the horizon on both sides, soft
  // blue hills, and long-exposure light trails streaming along the lanes. Music: bass beats pulse
  // the trails and the horizon, overall loudness lifts the galaxy, mids swell the ribbons and
  // highs make the stars flare.
  var ND_COSMIC_HIGHWAY = `
// The galaxy band runs from high on the right down to the horizon just left of the road.
const vec2 GAL_A = vec2(.62, .78), GAL_B = vec2(-.30, -.02);
const vec2 GAL_CORE = vec2(.02, .33);
vec2 chSky(vec3 rd){ return vec2(atan(rd.x, -rd.z), rd.y / max(length(rd.xz), 1e-4)); }
float chBand(vec2 p, out float along){
 vec2 d = normalize(GAL_A - GAL_B), q = p - GAL_B;
 along = dot(q, d);
 return dot(q, vec2(-d.y, d.x));
}
vec3 chStars(vec2 p, float bandMask, float t){
 // the shared three-class star field, crowded along the galaxy band
 return ndStarField(p, t, bandMask*.9 + .1);
}
vec3 chGalaxy(vec2 p, float t, out float mask){
 float along, d = chBand(p, along);
 float wob = fbm(vec2(along*3.2, 1.7), 2.)-.5;
 float w = .085 + .05*fbm(vec2(along*2.1+4., .3), 2.);
 float body = exp(-pow((d - wob*.05)/w, 2.));
 mask = body;
 vec3 halo = mix(cB, vec3(.25,.45,1.), .5) * exp(-pow(d/(w*3.2),2.)) * .16;
 float coreD = length((p - GAL_CORE)*vec2(1.,1.25));
 // far from the band there is only its soft halo, so skip the cloud detail there
 if(abs(d) > w*3.6 && coreD > .85) return halo;
 // clumpy star clouds and dark dust lanes along the band
 vec2 bp = vec2(along*9., d*26.);
 float cloud = fbm(bp + vec2(t*.01, 0.), 5.);
 // dust lanes in two scales: broad dark rifts and fine filaments of dust across the star clouds
 float lanes = smoothstep(.50,.74, fbm(vec2(along*5.5+9., d*40.+wob*6.), 4.));
 lanes = max(lanes, smoothstep(.62, .8, fbm(vec2(along*16. + 2., d*90. + wob*9.), 3.))*.7);
 // the galaxy's core swells with the bass: one big element, not the whole band
 float core = exp(-coreD*7.5) + exp(-coreD*20.)*bass*react*.8;
 float lum = body*(.30 + cloud*.85)*(1.-lanes*.62) + core*(.9 + cloud*.6);
 vec3 c = mix(cB*.95, mix(cB, cC, .45), smoothstep(.35,.8,cloud));
 c = mix(c, vec3(.95,.86,1.), smoothstep(.55,1.2,core + cloud*body*.4));
 // fine resolved stars sprinkled through the star clouds
 vec2 sg = p*170.; float sh = hash(floor(sg));
 lum += step(.80, sh)*body*exp(-dot(fract(sg)-.5, fract(sg)-.5)*30.)*(.5 + .5*cloud);
 return c*lum*.78 + halo;
}
// Neon light ribbons sweeping across the sky near the horizon, mostly out to the sides.
vec3 chRibbons(vec2 p, float t){
 vec3 o = vec3(0.);
 for(int i=0;i<7;i++){ float fi=float(i);
  float side = mod(fi,2.)*2.-1.;                      // alternate right / left
  float base = .040 + fi*.021;
  float y = base + .055*sin(p.x*(2.6+fi*.5)*side + fi*1.9 + t*.22 + travel*.0003)
                 + .022*sin(p.x*7.1 - t*.35 + fi*4.);
  y += .012*mids*react*sin(p.x*11. + t*1.7 + fi);
  float dy = abs(p.y - y);
  float out_ = smoothstep(.04,.42, p.x*side + .08);   // sweep in from the edges toward the road
  float seg = .25 + .75*pow(.5 + .5*sin((p.x*.9*side + fi*.37 - t*.035 - travel*.00006)*6.28318), 1.5);
  vec3 c = mod(fi,3.)==0. ? cC : (mod(fi,3.)==1. ? cA : mix(cB, cC, .5));
  // the mids light the ribbons' bright cores; their wide soft glow stays as it is
  float glow = exp(-dy*420.)*1.1*(.55 + mids*react*1.1) + exp(-dy*70.)*.22*(.55 + mids*react*.12) + exp(-dy*16.)*.05*.55;
  o += mix(c, vec3(1.), exp(-dy*900.)*.5) * glow * out_ * seg;
 }
 return o;
}
float chHill(float az, float lay, float tr){
 float x = az*(1.5+lay*1.2) + tr*(.00012+lay*.0003*(1.-lay*.4));
 float h = .018 + .075*pow(fbm(vec2(x, lay*7.3), 3.), 1.6) + .022*sin(x*1.3+lay*2.+1.);
 // the road runs out through a low gap between the hills
 return h*mix(.35, 1., smoothstep(.04,.30, abs(az + .02))) - lay*.008 + step(1.5, lay)*.03;
}
// Great clouds of gas either side of the galaxy (drawn in the sky pass): folded by two levels of
// warping into sheets and filaments, lit along their ridges, cut by dark dust, deepening from magenta
// to violet and teal across their width.
vec3 chNebula(vec2 p, float t){
 float cl = exp(-pow((p.x+.62)/.36, 2.) - pow((p.y-.30)/.30, 2.)) + exp(-pow((p.x-.70)/.32, 2.) - pow((p.y-.22)/.26, 2.))*.9
          + exp(-pow((p.x-.15)/.5, 2.) - pow((p.y-.55)/.2, 2.))*.35;
 if(cl < .03) return vec3(0.);
 vec2 q = p*vec2(2.1, 3.2);
 vec2 w1 = vec2(fbm(q + vec2(t*.005, 0.), 4.), fbm(q + vec2(4.7, -t*.004), 4.)) - .5;
 vec2 w2 = vec2(fbm(q*1.9 + w1*2.4 + 2.3, 3.), fbm(q*1.9 + w1*2.4 + 7.1, 3.)) - .5;
 float n = fbm(q*1.15 + w2*2.6 + w1, 5.);
 float m = smoothstep(.34, .80, n)*cl;
 float zone = fbm(q*.35 + 3.3, 2.);
 vec3 c = mix(cC, cD, smoothstep(.3, .7, zone + (n - .5)*.6));
 c = mix(c, cB, smoothstep(.55, .9, zone)*.5);
 c = mix(c, vec3(1.,.9,1.), smoothstep(.74, .97, n)*.35);
 float ridge = pow(max(1. - abs(n - .58)*8., 0.), 3.)*cl;
 float fil = pow(1. - abs(noise(q*5.6 + w2*4.) - .5)*2., 8.)*m;
 float dust = smoothstep(.5, .68, fbm(q*2.6 - w2*3.2 + 9., 4.))*smoothstep(.2, .55, n)*cl;
 vec3 o = c*m*.75 + mix(c, vec3(1.), .45)*(ridge*.22 + fil*.35);
 return o*(1. - dust*.8)*.75;
}
#define ND_OVERLAY
// Light gates: every 230 m the highway passes beneath a great arch of neon, segmented into running
// lights. The arches come out of the haze, tower overhead and sweep past; each kick sends a surge of
// light along the road that flares every gate it reaches, the bass thickens their glow, the mids run the
// chasing segments faster and the hats spark the nodes at their joints.
vec3 ndOverlay(vec3 col, vec3 rd, vec2 uv, float t){
 const float GS = 150., GR = 15.;
 if(rd.z > -.05) return col;
 float h0 = hillAt(travel);
 float zg = rd.y < -.0015 ? 2.35/(-rd.y) : 1e9;     // how far away this pixel's ground is
 float n0 = floor((travel + 6.)/GS) + 1.;
 for(int i = 3; i >= 0; i--){ float fi = float(i);
  if(fi > 2. + q) continue;
  float gz = (n0 + fi)*GS, zd = gz - travel;
  float tt = zd/(-rd.z);
  if(tt*(-rd.y) > 2.35 + 30. && rd.y < 0.) continue;
  if(zg < zd*.97) continue;
  vec3 p = rd*tt;
  float X = curveAt(gz)*min(1., zd*.0026), base = -(2.35 + (hillAt(gz) - h0)*.26);
  vec2 qv = vec2(p.x - X, (p.y - base)/1.25);
  if(qv.y < -.5) continue;
  float r = length(qv), d = abs(r - GR);
  if(d > 16.) continue;
  float pw = tt*1.4/res.y;                         // one pixel, in metres at this distance
  float wid = max(.22, pw*1.3);
  float k = (.22/wid);
  float ang = atan(qv.y, qv.x);
  float sf = fract(ang*7.64 - t*(.6 + mids*react*1.6) - fi*.3);
  float segs = smoothstep(.15, .35, sf)*(1. - smoothstep(.8, 1., sf));
  float pk = ndPulse(zd, 150.);
  float fade = exp(-zd*.0042);
  vec3 c = mod(n0 + fi, 3.) < 1. ? cA : (mod(n0 + fi, 3.) < 2. ? cC : mix(cB, cD, .5));
  float core = exp(-d*d/(wid*wid))*k, glow = exp(-d/(wid*5.))*.12 + exp(-d*.25)*.035;
  float node = exp(-pow((fract(ang*7.64/2. + .25) - .5)*14., 2.))*exp(-d*d/(wid*wid*4.))*(.3 + hat*react*2.2);
  vec3 g = c*(core*(.55 + .8*segs + pk*2.5) + glow*(1. + pk*1.5)) + mix(c, vec3(1.), .5)*node*k;
  g *= step(-.2, qv.y)*fade*(.8 + .2*fade);
  col += g;
 }
 return col;
}
vec3 horizonGlow(){ return mix(cC, cB, .35); }
// A planetary nebula far off to the right: a glowing shell around a white dwarf, with a pulsar's twin
// jets beside it. The shell swells with the bass; the jets fire on each kick.
vec3 chEye(vec2 p){
 vec2 e = (p - vec2(-.58, .37))*vec2(1., 1.3);
 float r = length(e);
 if(r > .12) return vec3(0.);
 float a = atan(e.y, e.x);
 // a soft, slightly uneven shell: brighter along one rim, a filmy glow inside, a faint outer halo
 float shell = exp(-pow((r - .033 - .0015*sin(a*3. + 1.))*62., 2.))*(.6 + .4*sin(a + .8));
 float inner = exp(-r*r*1100.)*.22, outer = exp(-pow((r - .055)*24., 2.))*.07;
 vec3 c = mix(cD, cC, smoothstep(.02, .05, r))*shell*(.45 + bass*react*.6) + mix(cD, cB, .5)*inner + mix(cC, cB, .5)*outer;
 c += vec3(.9,.95,1.)*exp(-r*r*40000.)*2.;
 vec2 j = p - vec2(-.47, .43);
 vec2 jd = normalize(vec2(.5, 1.));
 float along = dot(j, jd), across = dot(j, vec2(-jd.y, jd.x));
 float jet = exp(-across*across*90000.)*exp(-abs(along)*28.)*(.25 + kick*react*1.4);
 c += mix(cA, vec3(1.), .4)*(jet + exp(-dot(j,j)*30000.)*1.2);
 return c;
}
vec3 ndHaze(vec3 rd, float t){
 vec3 low = mix(vec3(.05,.07,.20), vec3(.02,.03,.10), night);
 return low + mix(cC, cB, .45)*.17*(1.-night*.45);
}
vec3 ndGround(float xr, float wz, float fade){
 float gn = fbm(vec2(xr*.03, wz*.010), 3.);
 // moonlit fields: dark blue-green grass with lighter patches
 float gx = fbm(vec2(xr*.11, wz*.05), 2.);
 vec3 c = mix(vec3(.030,.050,.120), vec3(.060,.090,.200), gn*.7 + gx*.3) * (1.-night*.25);
 // distance haze: the far fields take on the blue of the night sky
 c = mix(c, mix(vec3(.10,.12,.32), cB*.45, .3)*(1.-night*.25), (1.-smoothstep(.3,1.,fade))*.8);
 // the sky glow rolling across the fields
 c += mix(cB, cA, .4) * .035 * smoothstep(.4,.9,gn) * fade;
 // a still lake off to the left catching the galaxy and the horizon glow
 float lake = smoothstep(.52,.6, fbm(vec2(xr*.012+3., wz*.0016), 3.)) * (1.-smoothstep(-40.,-24., xr));
 vec3 water = mix(vec3(.03,.05,.14), mix(cB, cA, .5)*.32, .5+.5*sin(wz*.06 + xr*.2 + time*.6)) ;
 // the still lake mirrors the galaxy above it, broken by slow ripples
 vec4 lm = ndMirror(vec2(.004*sin(wz*.05 + time*.8 + xr*.1), .003*sin(xr*.3 + time*.6)));
 water = mix(water, lm.rgb*.85 + water*.3, lm.a*.9);
 // dew on the fields: a soft, rough sheen of the sky over the whole plain, stronger toward the horizon
 vec4 dm = ndMirror(vec2(noise(vec2(xr*.4, wz*.12)) - .5, noise(vec2(xr*.3 + 5., wz*.1)) - .5)*.02);
 c += dm.rgb*dm.a*(.05 + .16*pow(1. - fade, 1.5))*(.6 + .4*gx);
 // grass close by: fine streaks running along the ground, catching the galaxy's light
 float blade = noise(vec2(xr*3.5, wz*.9))*noise(vec2(xr*9., wz*2.2));
 c *= .85 + .45*blade*smoothstep(.3, .8, fade);
 water += mix(cC, cB, .5) * (.08 + bass*react*.07) * (1.-fade);
 c = mix(c, water, lake);
 // distant settlement lights near the horizon
 float lights = step(.93, hash(floor(vec2(xr*.35, wz*.05)))) * (1.-smoothstep(.1,.55, fade));
 c += mix(cA, vec3(1.,.85,.7), hash(floor(vec2(xr*.35, wz*.05))+2.)) * lights * .6;
 // posts along the shoulder carrying small lights
 // posts along the shoulder carrying small lights; each kick runs a pulse of light away along them
 float zd = -log(max(fade, 1e-4))/.0042;
 float post = (1.-smoothstep(.0,.6, abs(abs(xr)-14.5))) * step(.85, fract(wz*.03));
 c += mix(cA, cC, step(0., xr)) * post * fade * (.45 + mids*react*.3 + ndPulse(zd, 130.)*2.2);
 return c;
}
// Long-exposure light trails streaming along the lanes, brightening on every beat.
vec3 ndRoadFx(vec3 road, float xr, float wz, float edge, float fade){
 vec3 add = vec3(0.);
 float zd = -log(max(fade, 1e-4))/.0042;
 float pk = ndPulse(zd, 150.);
 for(int i=0;i<10;i++){ float fi=float(i);
  float h = hash(vec2(fi, 9.3)), h2 = hash(vec2(fi, 4.1));
  float side = fi < 4.5 ? -1. : 1.;
  float x = side*(.6 + h*9.6) + .45*sin(wz*.009 + fi*2.3);
  float wd = .14 + h2*.32;
  float d = abs(xr - x)/wd;
  // long streaks that keep flowing, oncoming on the left and away on the right
  float stream = fract(wz*(.0022 + h2*.0016) - time*(.16 + h*.14)*side*-1. + h*7.);
  float run = smoothstep(.0,.08, stream)*(1.-smoothstep(.35,1., stream));
  vec3 c = mod(fi,3.)==0. ? cC : (mod(fi,3.)==1. ? mix(cC, cB, .5) : mix(cC, vec3(1.,.55,.95), .4));
  if(mod(fi,5.)==4.) c = mix(cB, cA, .45);
  float line = exp(-d*d*2.2)*.75 + exp(-d*.9)*.22;
  // each kick sends packets of light racing away along the trails, a little staggered per trail
  float packet = pk*(.55 + .45*h2);
  add += mix(c, vec3(1.,.93,1.), exp(-d*d*9.)*.55 + packet*.4) * line * (.18 + .82*run + packet*1.4) * (.8 + mids*react*.45*exp(-d*d*1.5));
 }
 // the wet road mirrors the horizon glow and the galaxy above it, shimmering as it nears
 float shimmer = .75 + .25*sin(wz*.35 + xr*.8 + time*1.3);
 add += horizonGlow() * exp(-xr*xr*.012) * pow(1.-fade, 1.5) * .9 * shimmer;
 add += mix(cB, cC, .5) * exp(-pow((xr+2.5)*.09, 2.)) * (1.-fade) * fade * .25 * shimmer;
 add += mix(cC, cB, .5) * exp(-abs(xr)*.18) * .05 * (1.-fade*.6);
 // the mids lift the trails' level as a whole; the beats travel as the packets above
 return road*.85 + add * .78 * (.45 + .55*fade);
}
vec3 ndSky(vec3 rd, float t){
 vec2 p = chSky(rd);
 float top = smoothstep(.02,.65,p.y);
 vec3 skyLow = mix(vec3(.06,.08,.26), vec3(.025,.035,.13), night);
 vec3 skyTop = mix(vec3(.010,.014,.075), vec3(.004,.006,.032), night);
 vec3 col = mix(skyLow, skyTop, pow(top,.7));
 // violet wash where the galaxy meets the horizon
 col += mix(cB, cC, .3) * exp(-pow((p.x+.05)/.6,2.))*exp(-max(p.y,0.)*5.)*.22;
 float gmask;
 col += chNebula(p, t) * (1.-night*.2);
 col += chGalaxy(p, t, gmask) * (1.-night*.15);
 col += chStars(p, gmask, t) * (.55 + night*.45);
 col += chEye(p);
 col += ndGalaxy(p, vec2(.36, .40), .06, .38, -.4, mix(cB, cD, .4));
 col += ndGalaxy(p, vec2(-.25, .48), .03, .8, 1.2, mix(cC, cB, .3))*.8;
 col += ndGalaxy(p, vec2(.86, .62), .025, .5, .9, cB)*.6;
 // a handful of brilliant stars with long diffraction spikes, placed like a composed shot
 for(int i=0;i<5;i++){ float fi=float(i);
  vec2 sp = i==0 ? vec2(-.50,.48) : (i==1 ? vec2(.32,.56) : (i==2 ? vec2(.44,.27) : (i==3 ? vec2(-.24,.62) : vec2(.66,.47))));
  vec2 f = p - sp;
  if(dot(f,f) > .032) continue;              // its rays fade out well inside this distance
  float sz = i==0 ? 1.3 : (i==1 ? 1. : .75);
  // each brilliant star catches the hats on its own threshold, so they never flare together
  float tw = .8 + .2*sin(t*(1.1+fi*.37) + fi*3.) + react*(hat*step(.3 + fi*.12, highs)*.9 + highs*.25);
  float spk = exp(-abs(f.x)*30./sz - f.y*f.y*9000.) + exp(-abs(f.y)*30./sz - f.x*f.x*9000.);
  spk += (exp(-abs(f.x+f.y)*90./sz - pow(f.x-f.y,2.)*14000.) + exp(-abs(f.x-f.y)*90./sz - pow(f.x+f.y,2.)*14000.))*.35;
  // the music brightens the star itself and its spikes; its wide soft halo stays put
  float core = exp(-dot(f,f)*5200./sz), halo = exp(-dot(f,f)*260./sz)*.18;
  col += mix(vec3(.85,.92,1.), cA, .25) * ((spk*.8 + core*1.4) * tw + halo*1.4*(.8 + .2*sin(t*(1.1+fi*.37) + fi*3.))) * sz;
 }
 if(p.y < .30) col += chRibbons(p, t);
 // the bright glow on the horizon where the road disappears
 col += mix(cC, cB, .35) * exp(-abs(p.y)*16.) * exp(-p.x*p.x*6.) * .42;
 // the bass swells a tight core of that glow, right where the road meets the sky
 col += mix(cC, vec3(1.,.85,1.), .3) * exp(-abs(p.y)*55.) * exp(-p.x*p.x*22.) * bass*react*.5;
 col += mix(cA, cB, .5) * exp(-abs(p.y)*40.) * .18;
 // soft rolling hills, far range first, each lit along its crest; the farthest is pale with distance
 if(p.y < .16) for(int i=2;i>=0;i--){ float lay=float(i);
  float h = chHill(p.x, lay, travel);
  if(p.y < h){
   gSkyOpen = 0.;
   float sh = smoothstep(.0,.06, h-p.y);
   vec3 hill = mix(vec3(.075,.10,.27), vec3(.030,.042,.12), lay*.0 + max(1.-lay,0.)*.55) * (1.-night*.3);
   hill = mix(hill, mix(skyLow, horizonGlow(), .35), step(1.5, lay)*.55);
   hill = mix(hill, hill*.55, sh);
   // the slopes are not flat colour: folds and gullies across each range
   float fold = fbm(vec2(p.x*(9. + lay*6.) + lay*3., (h - p.y)*(40. + lay*20.)), 3.);
   hill *= .72 + .56*fold;
   hill += mix(cB, cA, .3) * .06 * (1.-sh);
   col = mix(col, hill, .92);
   // moonlit ridges: the crest of each range catches the light; mist pools in the valleys behind it
   col += mix(cA, cB, .5) * exp(-max(h-p.y,0.)*160.) * (.32 + mids*react*.18) * max(1.-lay*.35, .2);
   col += mix(skyLow, horizonGlow(), .5) * exp(-max(p.y - (h - .03), 0.)*60.) * smoothstep(.0, .03, h - p.y) * .05 * lay;
  }
 }
 // a far-off settlement strung along the horizon, its lights twinkling
 if(abs(p.y - .004) < .02 && p.y > chHill(p.x, 0., travel)){
  float cx = floor(p.x*170.), hh = hash(vec2(cx, 3.1));
  float lt = step(.62, hh) * exp(-pow((fract(p.x*170.)-.5)*3.4, 2.)) * exp(-pow((p.y-.005-hh*.007)*520., 2.)) * 1.6;
  col += mix(vec3(1.,.85,.6), cA, step(.9, hh)) * lt * (.55 + .45*sin(t*(1.+hh*3.) + hh*30.)) * (1. + highs*react*.6);
 }
 // just below the horizon the hills give way to the far haze, so the ground meets them softly
 col = mix(col, ndHaze(rd, t), (1.-smoothstep(-.012,.0,p.y)));
 return col;
}
`;

  // ---- World 3: ENCHANTED FOREST ----
  var ND_ENCHANTED_FOREST = `
#define ND_OVERLAY
// ENCHANTED FOREST: an old, enormous woodland at night. The highway runs straight through it; trees stand
// in many ranks either side, each rank further into the mist: near trees with furrowed bark, limbs and
// lacy crowns of leaves or drooping needles, then ranks that fade to silhouettes and finally to haze.
// The moon hangs over the road; its light silvers the edges of leaves and bark, falls in faint shafts
// and lights the mist. Magic is an accent: a few glowing fungi, flowers, fern tips and fireflies.
const float CAMH = 2.35;
// Forest scale: everything is built FS times larger than human scale so it passes at the same calm
// rate as the scenery of the other worlds. The road is untouched.
const float FS = 3.0;
const vec2 MOON = vec2(-.13, .33);           // the moon's place in the sky (azimuth, elevation)
vec3 efEmerald(){ return mix(vec3(.10,.95,.55), cD, .25); }
vec3 efCyan(){ return mix(vec3(.15,.95,1.), cA, .25); }
vec3 efViolet(){ return mix(vec3(.55,.30,1.), cB, .35); }
vec3 efPink(){ return mix(vec3(1.,.35,.80), cC, .3); }
vec3 efMoon(){ return vec3(.62,.74,.95); }
// the moonlight's direction on screen, from what is being lit toward the moon (set per pixel, so
// trees left of the moon are lit on their right and those right of it on their left)
vec2 gL = vec2(0., 1.);
vec2 efL(){ return gL; }
float efRoadX(float zd){ return curveAt(travel+zd)*min(1., zd*.0026); }
float efGroundH(float zd, float h0){ return max(CAMH + (hillAt(travel+zd)-h0)*.26, CAMH*.45); }
// the moonlit haze between the trees: blue-grey, a little brighter toward the moon
vec3 efFog(float t){ return mix(vec3(.060,.104,.140), vec3(.028,.056,.080), night) + efCyan()*.02; }
vec3 ndHaze(vec3 rd, float t){ return efFog(t)*1.3 + efMoon()*.035; }

// ---- the sky (drawn in the sky pass) ----
vec3 ndSky(vec3 rd, float t){
 vec2 sp = ndSkyP(rd);
 float up = clamp(sp.y, 0., 1.2);
 vec2 dm = sp - MOON; float md = length(dm);
 // deep night overhead, a pale moonlit band low down, the glow around the moon
 vec3 col = mix(vec3(.070,.118,.165), vec3(.004,.012,.034), smoothstep(-.02, .55, up));
 col = mix(col, col*.62, night*.6);
 col += efMoon()*(exp(-md*3.2)*.075 + exp(-md*11.)*.10 + exp(-md*38.)*.16)*(1. - night*.25);
 // moonlit haze hanging over the forest: brightest low down and toward the moon
 col += mix(efFog(t), efMoon()*.5, .3)*exp(-max(sp.y, 0.)*9.)*(.45 + .55*exp(-abs(sp.x - MOON.x)*2.))*.55;
 // stars, thinned by the moon's glare and by the haze near the trees
 if(sp.y > .02) col += ndStarField(sp, t, .15) * smoothstep(.03, .2, sp.y) * (1. - exp(-md*4.)*.85) * (.55 + night*.5);
 // high cloud in thin, torn layers, silvered where the moon is behind it
 if(sp.y > .06){
  vec2 cq = vec2(sp.x*1.8 + t*.003, sp.y*5.2);
  vec2 w = vec2(fbm(cq*1.3 + 4., 3.), fbm(cq*1.3 + 9.2, 3.)) - .5;
  float cl = fbm(cq + w*1.6, 4.);
  float cm = smoothstep(.48, .78, cl)*smoothstep(.06, .22, sp.y);
  float edge = smoothstep(.48, .6, cl) - smoothstep(.62, .78, cl);
  col = mix(col, col*.5 + efFog(t)*.35, cm*.65);
  col += efMoon()*(edge*.06 + cm*.05)*exp(-md*2.2);
 }
 // the moon: a bright disc with darker seas, a soft limb and a ring of halo
 if(md < .07){
  float disc = 1. - smoothstep(.035 - ndPx(), .035 + ndPx()*.4, md);
  vec2 mu = dm/.035;
  float seas = smoothstep(.42, .68, fbm(mu*1.9 + 4., 4.));
  float crater = smoothstep(.62, .8, noise(mu*6.5 + 2.));
  vec3 mc = vec3(.88,.92,.99)*(1. - .30*seas - .08*crater)*(1. - .22*dot(mu, mu));
  col = mix(col, mc*1.25, disc);
 }
 col += efMoon()*exp(-abs(md - .14)*60.)*.012;
 gSkyOpen = 1.;
 return col;
}

vec3 ndGround(float xr, float wz, float fade){
 float side = sign(xr);
 vec2 fw = vec2(xr, wz)/FS;   // forest units
 // the forest floor: moss, leaf litter and needles, darker under the trees, moonlit where they open up
 float n = fbm(fw*vec2(.12, .07), 2.);
 float litter = noise(fw*vec2(1.4, .9));
 float fine = noise(fw*vec2(5.2, 3.1))*fade;
 vec3 c = mix(vec3(.008,.018,.015), vec3(.030,.058,.044), n);
 c = mix(c, vec3(.046,.040,.030), smoothstep(.55, .8, litter)*.55);
 c *= .8 + .4*fine;
 c += efMoon()*.045*smoothstep(.45, .8, n)*smoothstep(.3, .7, litter);
 c = mix(c, efFog(time)*1.5, (1.-fade)*.8);
 // roots of the nearest trees spread across the floor; each kick sends light running out along them
 float L = 18., S = 15.;
 float cell = floor((fw.y - hash(vec2(side,3.))*S)/S + .5);
 float tz = cell*S + hash(vec2(cell, side))*5.;
 vec2 d = vec2(fw.x - side*(L + hash(vec2(cell, side+5.))*3.), fw.y - tz);
 float r = length(d);
 if(r < 20.){
  float a = atan(d.y, d.x);
  float twist = noise(vec2(r*.25, cell))*1.6;
  float root = pow(abs(cos(a*3. + twist + cell)), 40.*(1.+r*.04)) * exp(-r*.12) * smoothstep(1.,3.,r);
  c = mix(c, vec3(.010,.010,.009), root*.85);
  c += efMoon()*root*.03*fade;
  float run = pulseS.x*exp(-pow((r - pulseT.x*14.)*.5, 2.))*exp(-pulseT.x*1.3)
            + pulseS.y*exp(-pow((r - pulseT.y*14.)*.5, 2.))*exp(-pulseT.y*1.3);
  c += mix(efCyan(), efEmerald(), .5) * root * run * react * .8 * fade;
 }
 // a few bioluminescent specks in the moss that catch the hats
 vec2 g = fw*vec2(1.6, .9); vec2 gi = floor(g); float gh = hash(gi + side);
 float spk = step(.9, gh) * exp(-dot(fract(g)-.5, fract(g)-.5)*45.);
 c += mix(efCyan(), vec3(.7,1.,1.), .4) * spk * (.18 + .15*sin(time*1.5 + gh*30.) + highs*react*.8*step(.95, gh)) * (.3 + .7*fade);
 return c;
}

vec3 ndRoadFx(vec3 road, float xr, float wz, float edge, float fade){
 // moonlight lying on the wet road, the shoulders' glitter catching the hats
 vec3 add = efMoon()*.025*(1.-fade*.4);
 vec2 g = vec2(xr*3., wz*1.2); float h = hash(floor(g));
 add += efCyan() * step(.92, h) * exp(-dot(fract(g)-.5, fract(g)-.5)*30.) * exp(-abs(edge-11.6)*1.2) * fade * (.4 + hat*react*1.2);
 return road*.8 + add;
}

// ---- trees ----
// Leaf texture: clusters of leaves with single leaves breaking out at the edges. Two octaves near,
// one far (lod), so far crowns stay smooth instead of shimmering.
float efLeaf(vec2 w, float id, float lod){
 // octaves turned against each other, so the leaf clusters never line up into a grid
 float n = noise(mat2(.8, .6, -.6, .8)*w*1.7 + id*3.1);
 if(lod < .5) n = n*.6 + noise(mat2(.36, -.93, .93, .36)*w*4.9 - id)*.4;
 return n;
}
// One near tree, a camera-facing cut-out at its own depth, in tree units (w.x across the trunk,
// w.y up from the ground). Three kinds: a broadleaf giant (furrowed trunk, limbs, a wide crown of leaf
// masses), a tall spruce (narrow, drooping tiers of needles) and a pale birch (slender, sparse crown).
// Light comes from the moon: dark masses with silvered edges, never round shaded balls.
// returns colour and coverage
vec4 efTree(vec2 P, float side, float zd, float X, float id, float hr, float h0, float lod){
 float gh = efGroundH(zd, h0);
 vec2 w = vec2(P.x*zd - X, P.y*zd + gh)/FS;
 float ppw = zd*1.2/res.y/FS;                       // one pixel in tree units
 float kr = fract(id*.137 + hr*3.1);
 float kind = kr < .5 ? 0. : (kr < .82 ? 1. : 2.);  // 0 broadleaf, 1 spruce, 2 birch
 float Ht = kind == 1. ? 27. + hr*10. : (kind == 2. ? 19. + hr*7. : 21. + hr*9.);
 float span = kind == 0. ? 9.5 : (kind == 1. ? 6. : 5.);
 if(w.y < -.5 || w.y > Ht + 1.5 || abs(w.x) > span + 1.) return vec4(0.);
 float crownBot = kind == 1. ? Ht*.18 : (kind == 2. ? Ht*.45 : Ht*.42);
 if(w.y < crownBot && abs(w.x) > 3.5) return vec4(0.);
 vec2 L2 = efL();
 float lean = .7*sin(id*1.7);
 float tx = w.x - lean*w.y/Ht - .25*sin(w.y*.19 + id);
 float trunkTop = kind == 1. ? Ht*.97 : (kind == 2. ? Ht*.9 : Ht*.66);
 float baseR = kind == 2. ? .45 + hr*.2 : .8 + hr*.45;
 float tr = mix(baseR, baseR*.35, clamp(w.y/trunkTop, 0., 1.)) + (kind == 2. ? .5 : 1.3)*exp(-max(w.y, 0.)*1.2);
 float du = tx/tr;
 vec3 col = vec3(0.); float a = 0.;
 // ---- trunk ----
 float trunk = (1. - smoothstep(1. - ppw/tr, 1. + ppw/tr, abs(du))) * step(w.y, trunkTop);
 if(trunk > 0.){
  float lit = clamp(du*sign(L2.x)*.8 + .2, 0., 1.);          // the moon side of the trunk
  vec3 bc;
  if(kind == 2.){
   // birch: pale bark with dark horizontal marks, catching the moonlight
   float mark = smoothstep(.62, .8, noise(vec2(du*2. + id, w.y*2.4)))*smoothstep(.3, .6, noise(vec2(du, w.y*.4 + id)));
   bc = mix(vec3(.05,.055,.06), vec3(.30,.33,.38), lit)*(1. - mark*.8);
  } else {
   // deep vertical furrows between plates of bark, broken by cross-cracks
   float ridge = noise(vec2(du*4.6 + id*7., w.y*.16));
   float fine = lod > .5 ? .5 : noise(vec2(du*13., w.y*.8 + id));
   float furrow = 1. - smoothstep(.0, .22 + ppw*2., abs(fract(du*2.7 + ridge*1.4) - .5));
   float crack = lod > .5 ? 0. : smoothstep(.78, .92, noise(vec2(du*3., w.y*2.2 + id)))*.6;
   float plate = .55 + .6*(ridge - .5) + .4*(fine - .5);
   bc = mix(vec3(.012,.012,.013), vec3(.075,.08,.092), lit*lit)*plate*(1. - furrow*.75)*(1. - crack);
   // moss climbing the shaded side near the ground
   float moss = smoothstep(.5, .72, noise(vec2(du*2.2, w.y*.45 + id)))*(1. - smoothstep(1.5, 7., w.y))*(1. - lit*.6);
   bc = mix(bc, vec3(.022,.055,.03)*(.7 + .6*fine), moss*.85);
  }
  // a thin silver line of moonlight along the trunk's edge
  bc += efMoon()*pow(clamp(du*sign(L2.x), 0., 1.), 7.)*(kind == 2. ? .22 : .12);
  col = bc; a = trunk;
  // shelf fungi on a few old trunks glow softly; they swell with the bass
  if(kind == 0. && fract(id*.53) > .6 && w.y < trunkTop*.6){
   float fy = fract(w.y*.22 + id) - .5, fx = abs(du) - .92;
   float shelf = (1. - smoothstep(.0, .08 + ppw, abs(fy*1.6 + fx*fx*.6)))*(1. - smoothstep(.0, .35, abs(fx)))*step(.5, fract(floor(w.y*.22 + id)*.37));
   col = mix(col, efCyan()*(.25 + bass*react*.7), shelf*.9);
  }
 }
 // ---- the crown ----
 float leaf = efLeaf(w, id, lod);
 float fc = 0.; float edgeD = 9.; float depthIn = 0.;
 if(kind == 1.){
  // spruce: tiers of drooping needles from near the ground to a narrow spire; the needle texture is
  // one look-up shared by every tier
  float needleN = noise(vec2(w.x*3.4 + id, w.y*9.));
  for(int i=0;i<8;i++){ float fi = float(i);
   float y0 = crownBot + (Ht - crownBot)*fi/8.2, th = (Ht - crownBot)*.2;
   float hw = (Ht - y0)*.27*(1. + .1*sin(id + fi*2.));
   float dx = abs(w.x - lean*w.y/Ht);
   float droop = th*.38*(dx/hw)*(dx/hw);
   float v = (w.y - y0 + droop)/th;
   if(v < 0. || v > 1.) continue;
   // needles: fine streaks that hang from each bough
   float needle = fract(needleN + fi*.37);
   float width = hw*pow(1. - v, .9)*(1. + .2*(leaf - .5) + .14*(needle - .5));
   float c = (1. - smoothstep(width - ppw*1.5, width + ppw, dx))*smoothstep(.0, .1 + (needle - .5)*.12, v);
   if(c > 0.){ fc = max(fc, c); edgeD = min(edgeD, (width - dx)/max(width, .1)); depthIn = max(depthIn, v); }
  }
 } else {
  // broadleaf and birch: a crown of overlapping leaf masses, broken up into leaves at its edge
  vec2 cc0 = vec2(side*3.4 + lean, Ht*.78), cc1 = vec2(-side*2.6 + lean, Ht*.72), cc2 = vec2(lean*.8, Ht*.92);
  vec2 cc3 = vec2(side*6. + lean, Ht*.6), cc4 = vec2(-side*1. + lean, Ht*.58);
  float sc = kind == 2. ? .62 : 1.;
  float dmin = 9.;
  for(int i=0;i<5;i++){
   if(kind == 2. && i > 2) break;
   vec2 c = i==0 ? cc0 : (i==1 ? cc1 : (i==2 ? cc2 : (i==3 ? cc3 : cc4)));
   c.x *= sc;
   float rr = (3.8 + 1.4*fract(id*(1.3 + float(i)*.71)))*sc;
   vec2 qv = (w - c)/vec2(rr*1.1, rr*.8);
   dmin = min(dmin, length(qv));
  }
  // the edge dissolves into leaves: deep inside it is solid, near the outline only the leaf clusters remain
  float d = dmin + (leaf - .5)*.55;
  fc = 1. - smoothstep(.92 - ppw*.5, 1. + ppw*.5, d);
  fc *= 1. - smoothstep(.64, .78, leaf)*smoothstep(.55, .95, dmin)*.9;   // holes near the edge
  edgeD = 1. - d; depthIn = 1. - clamp(dmin, 0., 1.);
  // limbs from the trunk up into the crown, seen through the gaps
  if(w.y > trunkTop*.7 && lod < .5){
   vec2 b0 = vec2(lean*trunkTop/Ht, trunkTop);
   for(int i=0;i<3;i++){
    vec2 e = (i==0 ? cc0 : (i==1 ? cc1 : cc3))*vec2(sc, 1.);
    vec2 pa = w - b0, ba = e - b0;
    float hh = clamp(dot(pa, ba)/dot(ba, ba), 0., 1.);
    float th = mix(.5, .1, hh)*(kind == 2. ? .5 : 1.);
    float lm = 1. - smoothstep(th - ppw, th + ppw, length(pa - ba*hh));
    if(lm > a){ col = kind == 2. ? vec3(.2,.22,.26) : vec3(.022,.02,.022); a = lm; }
   }
  }
 }
 if(fc > 0.){
  // leaves: near-black green deep inside, lighter where the leaf clusters face the moon, silvered at the
  // outline on the moon's side; a little variation from tree to tree
  float tint = fract(id*.71);
  vec3 dark = mix(vec3(.004,.012,.010), vec3(.006,.010,.016), tint);
  vec3 lit = mix(mix(vec3(.07,.15,.10), vec3(.05,.13,.14), tint), efMoon()*.3, .3);
  float face = smoothstep(.35, .85, leaf)*(.45 + .55*smoothstep(.0, .6, 1. - depthIn));
  vec3 lc = mix(dark, lit, face*face);
  vec2 qn = vec2(w.x - lean*w.y/Ht, w.y - Ht*.7);
  float toMoon = smoothstep(-.2, .8, dot(normalize(qn + 1e-4), L2));
  lc += efMoon()*.2*(1. - smoothstep(.0, .25, edgeD))*toMoon*smoothstep(.4, .75, leaf);
  lc *= .7 + .3*smoothstep(-.2, .6, (w.y - crownBot)/(Ht - crownBot));   // the underside is darker
  col = a > 0. ? mix(col, lc, fc) : lc;
  a = max(a, fc);
 }
 if(a <= 0.) return vec4(0.);
 return vec4(col, a);
}
// A distant tree: just its silhouette (spire or rounded crown with a lacy edge, and its trunk), lit
// only along the moonward edge. Used for the ranks that fade into the mist. returns (coverage, rim)
vec2 efFarTree(vec2 P, float zd, float X, float id, float h0){
 float gh = efGroundH(zd, h0);
 vec2 w = vec2(P.x*zd - X, P.y*zd + gh)/FS;
 float ppw = zd*1.2/res.y/FS;
 float hr = fract(id*.61), con = step(.45, fract(id*.37));
 float Ht = con > .5 ? 26. + hr*12. : 20. + hr*10.;
 if(w.y < -.5 || w.y > Ht + 1. || abs(w.x) > 9.) return vec2(0.);
 float lace = noise(w*.9 + id*2.);
 float cb = con > .5 ? Ht*.16 : Ht*.4, cov = 0., rim = 0.;
 if(w.y > cb){
  float v = (w.y - cb)/(Ht - cb);
  float width = con > .5 ? (1. - v)*Ht*.26*(1. + .35*sin(v*28. + id)*(1. - v)) : 7.5*sqrt(max(1. - pow(v*2. - 1., 2.), 0.))*(.9 + .2*sin(id));
  width *= .85 + .4*(lace - .5);
  float dx = abs(w.x);
  cov = 1. - smoothstep(width - ppw, width + ppw*1.5, dx);
  rim = (1. - smoothstep(.0, .6 + ppw*2., width - dx))*cov;
 }
 float tw = .55 + hr*.35 + 1.*exp(-max(w.y, 0.)*1.3);
 cov = max(cov, (1. - smoothstep(tw - ppw, tw + ppw, abs(w.x - .2*sin(w.y*.2 + id))))*step(w.y, cb + 1.));
 return vec2(cov, rim);
}
// A clump of mushrooms at the roadside: one to three of a single variety (round-capped, slender
// conical or wide parasol), with stems, shaded caps, dark gills and a glowing rim. The caps' inner
// light follows the bass and pops on each kick; only some clumps glow strongly.
vec3 efMushrooms(vec3 col, vec2 w, float ppw, float h, float f, vec3 fog){
 float var = fract(h*7.7);
 float glowy = step(.55, fract(h*3.3));
 vec3 mc = h > .8 ? efPink() : (h > .62 ? efViolet() : efCyan());
 float lum = (.18 + .82*glowy)*(.6 + bass*react*1.1 + kick*react*.8);
 for(int i=0;i<3;i++){ float fi = float(i);
  float hi = fract(h*(13.1 + fi*7.3));
  if(i > 0 && hi < .4) continue;
  float sz = (1. + 1.2*fract(h*5.1))*(1. - fi*.25)*.95;
  vec2 m = w - vec2((fi - .8)*sz*.9*(.6 + hi), 0.);
  float stemH = sz*(var < .33 ? .8 : (var < .66 ? 1.2 : 1.1));
  float sw = sz*(var < .33 ? .09 : .065)*(1. + .4*(1. - clamp(m.y/stemH, 0., 1.)));
  float stem = (1. - smoothstep(sw, sw + ppw, abs(m.x + .05*sz*sin(m.y*2./sz + hi*6.))))*step(0., m.y)*step(m.y, stemH);
  vec2 cq;
  float capR = sz*(var < .33 ? .55 : (var < .66 ? .38 : .8));
  float capH = sz*(var < .33 ? .48 : (var < .66 ? .62 : .22));
  cq = (m - vec2(0., stemH))/vec2(capR, capH);
  // round dome, tall rounded bell (narrowing toward its tip) or a wide flat parasol
  float shape = var < .33 ? length(cq) : (var < .66 ? length(vec2(cq.x*(1. + .35*max(cq.y, 0.)), cq.y)) : length(cq));
  float cap = (1. - smoothstep(1., 1. + ppw/capH, shape))*step(-.18, cq.y);
  float under = step(cq.y, .05)*cap;
  if(stem + cap > 0.){
   float lam = clamp(.55 + cq.y*.5 - cq.x*.35, 0., 1.);
   vec3 capC = mix(mc*.12, mc*.5, lam) + mc*lum*(.25 + .55*(1. - lam));
   // pale spots on the round caps
   if(var < .33){ vec2 sg = cq*3.2 + hi*9.; float sh = hash(floor(sg)); capC += vec3(.7,.8,.85)*step(.72, sh)*exp(-dot(fract(sg)-.5, fract(sg)-.5)*14.)*.25*lam; }
   capC = mix(capC, mc*lum*.9 + vec3(.01), under*.7);       // gills glow softly from underneath
   vec3 stC = mix(vec3(.05,.06,.065), vec3(.14,.16,.18), clamp(.5 - m.x/sw*.4, 0., 1.)) + mc*lum*.15;
   vec3 c = mix(stC, capC, cap);
   col = mix(col, mix(fog, c, f), max(cap, stem));
  }
  float rim = exp(-max(shape - 1., 0.)*3.2)*step(-.3, cq.y)*(1. - cap);
  col += mc*rim*lum*.3*f;
 }
 return col;
}
// A fern: five or six arching fronds with serrated leaflets, rising from one root. A few carry
// glowing tips that follow the mids.
vec3 efFern(vec3 col, vec2 w, float ppw, float h, float f, vec3 fog){
 float sz = 1.4 + 1.3*fract(h*3.9);
 if(w.y < -.1 || w.y > sz*1.3 || abs(w.x) > sz*1.6) return col;
 float cov = 0., tip = 0., shade = 0.;
 vec2 L2 = efL();
 for(int i=0;i<6;i++){ float fi = float(i);
  float ang = (-1.15 + fi*.46 + (fract(h*(3.1 + fi)) - .5)*.3);
  float len = sz*(1.05 - abs(ang)*.25);
  float cs = cos(ang), sn = sin(ang);
  vec2 r = vec2(w.x*cs - w.y*sn, w.x*sn + w.y*cs);    // r.y along the frond, r.x across
  float u = r.y/len;
  if(u < 0. || u > 1.) continue;
  float curve = sign(ang)*u*u*len*.35;
  float wid = len*.16*sin(3.14159*min(u*1.2, 1.))*(.55 + .45*abs(sin(u*len*9.)));
  float d = abs(r.x - curve);
  float c = 1. - smoothstep(wid - ppw, wid + ppw, d);
  float rib = 1. - smoothstep(.0, ppw*1.5 + .02, d);
  if(c > cov){ cov = c; shade = clamp(.5 + sn*L2.x*.8 + u*.3, 0., 1.)*(1. - rib*.5); tip = smoothstep(.8, 1., u); }
 }
 if(cov <= 0.) return col;
 vec3 fc = mix(vec3(.008,.03,.02), vec3(.07,.15,.10), shade);
 float glowTips = step(.6, fract(h*11.3));
 fc += efEmerald()*tip*glowTips*(.15 + mids*react*.9);
 return mix(col, mix(fog, fc, f), cov);
}
// A boulder with a cap of moss, rounded by the moonlight.
vec3 efRock(vec3 col, vec2 w, float ppw, float h, float f, vec3 fog){
 float rw = 1.3 + 1.6*fract(h*5.7), rh = rw*(.5 + .25*fract(h*9.1));
 vec2 q = (w - vec2(0., rh*.35))/vec2(rw, rh);
 if(q.y < -.4) return col;
 float n = noise(w*2.2 + h*20.);
 float d = length(q) + (n - .5)*.18;
 float cov = (1. - smoothstep(1. - ppw/rh, 1. + ppw/rh, d))*step(-.35, q.y);
 if(cov <= 0.) return col;
 vec3 nrm = vec3(q, sqrt(max(1. - dot(q, q), 0.)));
 float lam = clamp(dot(nrm, normalize(vec3(efL()*.8, .6))), 0., 1.);
 vec3 rc = mix(vec3(.018,.02,.026), vec3(.13,.14,.16), lam*lam)*(.7 + .5*n);
 rc = mix(rc, vec3(.03,.08,.04)*(.5 + lam), smoothstep(.15, .55, q.y + (n - .5)*.5)*.85);
 return mix(col, mix(fog, rc, f), cov);
}
// A clump of night flowers: slender stems, each with a softly glowing bell; they open up with the mids.
vec3 efFlowers(vec3 col, vec2 w, float ppw, float h, float f, vec3 fog){
 vec3 fcol = fract(h*4.1) > .5 ? efPink() : mix(efViolet(), efCyan(), .4);
 for(int i=0;i<3;i++){ float fi = float(i);
  float hi = fract(h*(7.3 + fi*5.1));
  float sx = (fi - 1.)*.55 + (hi - .5)*.4, ht = 1.1 + 1.2*hi;
  vec2 m = w - vec2(sx, 0.);
  float bend = .25*sin(time*.6 + hi*6.)*m.y/ht;
  float st = (1. - smoothstep(.035, .035 + ppw, abs(m.x - bend)))*step(0., m.y)*step(m.y, ht);
  col = mix(col, mix(fog, vec3(.02,.06,.035), f), st);
  vec2 bq = m - vec2(bend, ht);
  float bl = length(bq*vec2(1., 1.3));
  float bell = 1. - smoothstep(.16, .16 + ppw, bl);
  float open = .5 + .5*clamp(mids*react*1.6, 0., 1.);
  col = mix(col, mix(fog, fcol*(.35 + open*.6), f), bell);
  col += fcol*exp(-bl*bl*14.)*(.12 + open*.35)*f;
 }
 return col;
}


// Grass and low growth along the verge: fine blades in two layers, lighter at their moonlit tips.
float efGrass(vec2 w, float ppw, float h, out float tip){
 tip = 0.;
 if(w.y < -.05 || w.y > 1.6) return 0.;
 float cov = 0.;
 for(int j=0;j<2;j++){ float fj = float(j);
  float bx = w.x*(2.6 + fj*1.3) + fj*.37 + h*9.;
  float bi = floor(bx), bf = fract(bx) - .5;
  float hb = hash(vec2(bi, h*17. + fj)), ht = (.45 + 1.0*hb)*(1. - fj*.25);
  float u = clamp(w.y/ht, 0., 1.);
  float bend = (hb - .5)*1.1*u*u;
  float wd = .09*(1. - u) + ppw*.6;
  float c = (1. - smoothstep(wd - ppw*.6, wd + ppw*.6, abs(bf - bend)))*step(w.y, ht);
  if(c > cov){ cov = c; tip = u; }
 }
 return cov;
}

vec3 ndOverlay(vec3 col, vec3 rd, vec2 uv, float t){
 vec2 P = rd.xy/(-rd.z);
 float fogK = .0055/sqrt(FS), h0 = hillAt(travel);
 vec3 fog = efFog(t);
 float c0 = efRoadX(140.)/140.;
 float side = P.x > c0 ? 1. : -1.;
 gL = normalize(vec2((MOON.x - P.x)*1.6, 1.));
 vec2 sp = ndSkyP(rd);
 float mdist = length(sp - MOON);
 // ---- the far ranks: silhouettes fading into moonlit haze, a veil of mist between each ----
 for(int li=4; li>=1; li--){ float lf = float(li);
  if(lf > 3. + q) continue;
  // mist lying at the foot of this rank (laid before the rank's own trees, and on both sides of the road
  // alike: it used to be skipped wherever the rank had no tree to draw, which left a seam down the road)
  float my = P.y + .012*lf;
  col = mix(col, fog*1.55 + efMoon()*.02, (1. - smoothstep(-.05, .06, my))*smoothstep(-.12, -.02, P.y)*.18);
  float L = (lf == 4. ? 230. : (lf == 3. ? 132. : (lf == 2. ? 78. : 47.)))*FS, S = (10. + lf*3.)*FS;
  // one step of the road-curve correction is plenty this far out
  float zd = (side*L + efRoadX(L/max(abs(P.x),.02)))/P.x;
  if(zd < 3. || zd > 2600.*FS) continue;
  float off = hash(vec2(lf, side))*S;
  float base = floor((travel + zd - off)/S);
  // depth: farther ranks are paler and bluer, nearer ones darker and crisper
  float dk = lf == 4. ? .3 : (lf == 3. ? .48 : (lf == 2. ? .66 : .8));
  // the haze glows brighter toward the moon, so the ranks stand out against it as silhouettes
  vec3 haze = fog*1.9 + efMoon()*.07*exp(-abs(P.x - MOON.x)*1.6);
  vec3 rankCol = mix(haze, vec3(.006,.012,.014), dk);
  for(int k=1;k>=0;k--){
   float cell = base + float(k);
   float hc = hash(vec2(cell, lf + side*7.));
   float tzd = cell*S + off + hc*S*.5 - travel;
   if(tzd < 2.5) continue;
   float X = efRoadX(tzd) + side*(L + fract(hc*13.7)*S*.6);
   vec2 ft = efFarTree(P, tzd, X, cell*3.1 + lf*17. + side*5., h0);
   if(ft.x > 0.){
    vec3 c = rankCol + efMoon()*ft.y*.07*(1. - dk*.5)*(1. - smoothstep(.1, 1.2, mdist));
    col = mix(col, c, ft.x);
    gSkyOpen = 0.;
   }
  }
 }
 // ---- the near trees: two ranks with full detail, farthest first ----
 for(int li=1; li>=0; li--){ float lf = float(li);
  float L = (17. + lf*12.)*FS, S = (13. + lf*3.)*FS;
  float zd = (side*L + efRoadX(L/max(abs(P.x),.02)))/P.x;
  zd = (side*L + efRoadX(zd))/P.x;
  if(zd < 3. || zd > 700.*FS) continue;
  float off = hash(vec2(lf + 3., side))*S;
  float base = floor((travel + zd - off)/S);
  for(int k=1;k>=-1;k--){
   if(k < 0 && lf > 0.) break;
   float cell = base + float(k);
   float hc = hash(vec2(cell, lf + side*7. + 3.));
   float tz = cell*S + off + hc*S*.45;
   float tzd = tz - travel;
   if(tzd < 2.5) continue;
   float id = cell*3.1 + lf*17. + side*5.;
   float X = efRoadX(tzd) + side*(L + fract(hc*13.7)*4.*FS);
   vec4 tr = efTree(P, side, tzd, X, id, fract(hc*31.3), h0, lf);
   if(tr.a > 0.){
    // distance haze, and mist that thickens toward the ground
    float hgt = (P.y*tzd + efGroundH(tzd, h0))/FS;
    float f = exp(-tzd*fogK)*(.6 + .4*smoothstep(0., 7., hgt));
    col = mix(col, mix(fog*1.2, tr.rgb, f), tr.a);
    gSkyOpen = 0.;
   }
  }
 }
 // ---- the verge: grass, ferns, rocks, night flowers and now and then a clump of mushrooms ----
 if(P.y < .1) for(int vr=0; vr<2; vr++){
  float far = vr == 0 ? 1. : 0.;
  float Lm = mix(15., 26., far), Sm = mix(4.5, 6., far)*FS;
  float zd = (side*Lm + efRoadX(Lm/max(abs(P.x),.02)))/P.x;
  zd = (side*Lm + efRoadX(zd))/P.x;
  if(zd > 3. && zd < 260.){
   float base = floor((travel + zd)/Sm);
   for(int k=1;k>=0;k--){
    float cell = base + float(k);
    float h = hash(vec2(cell, side*3. + far*11.));
    float tzd = cell*Sm + fract(h*17.3)*2.*FS - travel;
    if(tzd < 2.5) continue;
    float X = efRoadX(tzd) + side*(Lm + (fract(h*23.1) - .3)*3.);
    vec2 w = vec2(P.x*tzd - X, P.y*tzd + efGroundH(tzd, h0));
    float ppw = tzd*1.2/res.y;
    float f = exp(-tzd*fogK);
    float kind = fract(h*41.7);
    if(far > .5){ w /= 1.35; ppw /= 1.35; kind = .3 + kind*.52; }
    if(kind < .2) col = efMushrooms(col, w, ppw, h, f, fog);
    else if(kind < .6) col = efFern(col, w, ppw, h, f, fog);
    else if(kind < .8) col = efRock(col, w, ppw, h, f, fog);
    else col = efFlowers(col, w, ppw, h, f, fog);
   }
  }
 }
 // grass along the edge of the shoulder, between the plants
 if(P.y < .02){
  float Lg = 13.2;
  float zd = (side*Lg + efRoadX(Lg/max(abs(P.x),.02)))/P.x;
  zd = (side*Lg + efRoadX(zd))/P.x;
  if(zd > 2.5 && zd < 150.){
   // the grass stands in a strip along the shoulder: blades are spaced along the road (z), and one
   // pixel spans more of that distance the farther away it is
   float gy = P.y*zd + efGroundH(zd, h0);
   float ppw = zd*1.2/res.y*zd/Lg, tip;
   float g = efGrass(vec2(travel + zd, gy), ppw, side, tip);
   float f = exp(-zd*fogK);
   vec3 gc = mix(vec3(.006,.018,.01), vec3(.05,.10,.07) + efMoon()*.05, tip*tip);
   // once a blade is thinner than a pixel the grass is drawn as the share of it that would show,
   // never as a solid block
   float thin = clamp(.12/(ppw + .02), 0., 1.);
   col = mix(col, mix(fog, gc, f), g*.9*thin*(1. - smoothstep(25., 70., zd)));
  }
 }
 // ---- moonlight: soft shafts falling between the trees, and a low mist drifting through them ----
 if(P.y > -.2){
  vec2 dv = P - MOON; float ang = atan(dv.x, -dv.y);
  float beams = smoothstep(.45, .85, noise(vec2(ang*11., t*.025)))*smoothstep(.06, .35, length(dv));
  // (the shafts end in the mist above the ground, so they never lie on the road as a pale strip)
  col += efMoon()*beams*exp(-length(dv)*1.5)*(.11 + bass*react*.09)*(1. - smoothstep(.0, 1.25, abs(ang)))*smoothstep(-.03, .08, P.y)*smoothstep(.0, .25, abs(dv.x) + .1);
 }
 {
  // (a thin layer at the trees' feet: kept low so it never lies over the road as a flat pale sheet)
  float mz = P.y + .012;
  float band = exp(-mz*mz*900.);
  if(band > .01){
   float mn = fbm(vec2(P.x*2.6 + t*.012 - travel*.00015, P.y*9. - t*.01), 2.);
   col = mix(col, fog*1.8 + efMoon()*.045, band*smoothstep(.3, .8, mn)*.42);
  }
 }
 // ---- fireflies: a few soft lights wandering over the verges; the hats make them flare ----
 for(int i=0;i<8;i++){ float fi = float(i);
  if(fi > 3. + q*4.) break;
  float hs = hash(vec2(fi, 5.1));
  vec2 fp = vec2((hs < .5 ? -1. : 1.)*(.35 + .5*fract(hs*7.)), -.03 + .14*fract(hs*13.));
  fp += vec2(sin(time*(.21 + hs*.2) + fi*2.), sin(time*(.33 + hs*.15) + fi)*.6)*.05;
  float fr = length(P - fp);
  float blink = pow(.5 + .5*sin(time*(.7 + hs) + fi*3.), 3.) + hat*react*step(.5, hs);
  col += mix(vec3(.75,1.,.6), efCyan(), hs) * (exp(-fr*fr*12000.)*1.1 + exp(-fr*fr*700.)*.14) * blink;
 }
 // ---- motes drifting in the moonlight; they speed up on the beat, scatter on the snare and twinkle
 //      with the highs ----
 float bst = burst < 1. ? 1. - burst : 0.;
 for(int i=0;i<4;i++){ float fi = float(i);
  if(fi > 2. + q) break;
  float ph = fract(drift*.35 + fi/4.);
  float dz = mix(60., 4., ph)*FS;
  vec2 g = P*dz/FS*(1. + bst*react*.3*ph) + vec2(fi*7.3, 0.) + vec2(sin(time*.3+fi)*.3, time*.08);
  vec2 gi = floor(g), gf = fract(g) - .5;
  float h = hash(gi + fi*13.);
  if(h < .9) continue;
  vec2 o = (vec2(fract(h*13.1), fract(h*29.7)) - .5)*.6;
  float r = length(gf - o);
  float size = .016 + .016*h;
  float a = smoothstep(0., .15, ph) * (1. - smoothstep(.85, 1., ph));
  if(P.y < 0.) a *= 1. - .85*(1. - smoothstep(3.6, 5.2, abs(P.x)/max(-P.y, 1e-3)));
  a *= 1. - .6*smoothstep(.05, .3, P.y);
  float tw = .45 + .4*sin(time*(1.5+h*3.) + h*50.) + highs*react*.9*step(.94, h) + bst*react*.6;
  col += mix(efMoon(), h > .96 ? efCyan() : efEmerald(), fract(h*7.)*.7) * exp(-r*r/(size*size)) * a * tw * .4;
 }
 return col;
}
`;

  // ---- World 4: TOTALITY ----
  // A drive across a vast salt flat in the minutes of a total solar eclipse. The moon has covered the
  // sun: a black disc ringed by the pearly corona, its streamers reaching far into a deep blue sky in
  // which the brightest stars have come out, while all around the horizon burns the strange 360-degree
  // sunset of totality (beyond the moon's shadow the sky is still lit). A thin film of water lies on
  // the salt, so the flats mirror all of it; where they are dry the crust shows its hexagonal plates.
  // Music: the bass swells the corona and pushes its streamers outward; each kick sends a ring of light
  // out through the corona and a ripple across the mirror; the mids turn the streamers and send the
  // eclipse's shadow bands rippling over the salt; the hats light Baily's beads on the moon's rim and
  // glint in the salt; the snare lifts a prominence; a drop opens the diamond ring.
  var ND_TOTALITY = `
#define ND_NEON
// the shoulders are not neon here: a soft line of pearl light, warming toward amber with the mids
vec3 ndNeon(vec3 n, float wz, float t){ return mix(vec3(.55, .6, .78), vec3(.95, .62, .38), .3 + .3*mids*react)*.55; }
const vec2 SUN = vec2(.16, .23);             // the eclipse's place in the sky (azimuth, elevation)
const float SR = .058;                       // the moon's apparent radius
vec3 ttAmber(){ return vec3(1., .52, .2); }
vec3 ttRose(){ return mix(vec3(1., .36, .44), cC, .35); }
vec3 ttPearl(){ return mix(vec3(.9, .94, 1.), cA, .18); }
// the twilight that rings the whole horizon, warm at the rim and cooling upward
vec3 ttTwilight(float el, float az){
 float e = max(el, 0.);
 float glow = .75 + .25*sin(az*1.7 + 1.1) + .12*sin(az*4.3 + travel*.00002);
 vec3 c = ttAmber()*(exp(-e*26.)*.75 + exp(-e*80.)*.5) + ttRose()*exp(-e*9.)*.30 + mix(cD, cB, .5)*exp(-e*3.5)*.12;
 return c*glow*(.8 + energy*react*.35);
}
float ttRing(float age, float s, float r){
 if(age > 3.) return 0.;
 float x = (r - (1.05 + age*3.2))*3.2;
 return s*exp(-x*x)*exp(-age*1.2);
}
// the corona: rd's angle and distance (in moon radii) from the eclipse
vec3 ttCorona(vec2 d, float t){
 float r = length(d)/SR, a = atan(d.y, d.x);
 if(r < .9) return vec3(0.);
 r = max(r, 1.);
 float spin = t*.012 + drift*.06;
 // long streamers: a few broad petals, a field of fine rays between them, all slowly turning
 float pet = pow(.5 + .5*sin(a*2. + .6 + sin(a*3. + spin)*.5), 3.)*.9 + pow(.5 + .5*sin(a*5. - spin*1.3 + 1.7), 6.)*.6;
 float rays = noise(vec2(a*26. + spin*4., r*.35 - t*.03));
 rays = pow(rays, 3.)*1.6 + pow(noise(vec2(a*70. - spin*3., r*.2)), 6.)*(1.2 + highs*react*1.6);
 // the bass makes the corona reach farther
 float reach = 2.6 + pet*4.2 + bass*react*2.2;
 float fall = exp(-(r - 1.)/reach*1.6)/pow(r, 1.6);
 float inner = exp(-(r - 1.)*7.)*1.4;
 float kickRing = react*(ttRing(pulseT.x, pulseS.x, r) + ttRing(pulseT.y, pulseS.y, r) + ttRing(pulseT.z, pulseS.z, r));
 vec3 c = ttPearl()*(inner + fall*(.55 + .9*pet + .55*rays))*(1. + bass*react*.35);
 c += mix(cB, cD, .5 + .5*sin(a*2. + spin))*fall*pet*.35;
 c += mix(ttPearl(), cA, .5)*kickRing*fall*3.2;
 return c*.5;
}
vec3 ndHaze(vec3 rd, float t){
 return mix(vec3(.05, .06, .13), vec3(.025, .03, .08), night) + ttTwilight(.002, atan(rd.x, -rd.z))*.6;
}
// distant ranges: jagged, the far one pale with haze
float ttRange(float az, float lay){
 float x = az*(2.2 + lay*1.7) + lay*4.1;
 float h = fbm(vec2(x, lay*3.3), 4.);
 h = .004 + .05*pow(h, 1.6) + .016*pow(abs(sin(x*1.7 + lay)), 8.);
 return h*(1. - lay*.35)*mix(.55, 1., smoothstep(.0, .35, abs(az - .05)));
}
vec3 ndSky(vec3 rd, float t){
 vec2 sp = ndSkyP(rd);
 float el = sp.y, az = sp.x;
 vec2 d = sp - SUN; float dm = length(d);
 // under the moon's shadow the sky is a deep, luminous blue, darkest around the eclipse
 vec3 col = mix(vec3(.022, .034, .088), vec3(.008, .012, .040), smoothstep(-.02, .7, el));
 col = mix(col, col*.6, night*.5);
 col *= .75 + .25*smoothstep(.0, .6, dm);
 col += ttTwilight(el, az);
 // a faint cool glow around the corona (scattered light)
 col += mix(cB, ttPearl(), .4)*exp(-dm*4.)*.05*(1. + bass*react*.4);
 // stars and the planets that come out during totality
 if(el > .01) col += ndStarField(sp, t, .22)*smoothstep(.02, .18, el)*(.45 + .45*night)*(1. - exp(-dm*6.)*.9);
 vec2 ve = sp - vec2(.38, .14); col += vec3(1., .95, .85)*(exp(-dot(ve, ve)*90000.)*2. + exp(-dot(ve, ve)*3000.)*.08);
 vec2 ju = sp - vec2(-.27, .37); col += vec3(1., .93, .8)*(exp(-dot(ju, ju)*120000.)*1.3 + exp(-dot(ju, ju)*5000.)*.04);
 // the eclipse
 if(dm < SR*14.){
  col += ttCorona(d, t);
  float a = atan(d.y, d.x);
  // prominences: small rose flames on the rim, lifted by the snare
  float prom = pow(max(noise(vec2(a*9., t*.06)) - .45, 0.)*2., 2.)*exp(-pow((dm/SR - 1.03)/(.035 + .05*snare*react), 2.));
  col += ttRose()*prom*(1.1 + snare*react*1.8);
  // the moon: black, with the faintest earthshine
  float disc = 1. - smoothstep(SR - ndPx()*1.6, SR + ndPx()*.8, dm);
  vec3 moon = vec3(.006, .008, .016)*(1. + .6*noise(d/SR*3. + 2.));
  col = mix(col, moon, disc);
  // Baily's beads: points of sunlight through valleys on the moon's rim, catching the hats
  float bead = 0.;
  for(int i = 0; i < 5; i++){ float fi = float(i);
   float ba = -.45 + fi*.21 + .05*sin(fi*7.1);
   vec2 bp = SUN + vec2(cos(ba), sin(ba))*SR;
   float bh = hash(vec2(fi, 3.3));
   bead += exp(-dot(sp - bp, sp - bp)*(260000. + bh*200000.))*(.15 + hat*react*1.5*step(.35, bh) + highs*react*.3);
  }
  col += ttPearl()*bead*1.4;
  // the diamond ring: on a drop a single blazing point opens on the rim and its glare fills the sky
  vec2 dp = sp - (SUN + vec2(cos(-.7), sin(-.7))*SR);
  float dr = dot(dp, dp);
  col += mix(ttPearl(), vec3(1., .9, .75), .4)*boost*(exp(-dr*60000.)*2.5 + exp(-dr*900.)*.18 + exp(-abs(dp.y)*700. - abs(dp.x)*9.)*.25);
 }
 // the mountain ranges ringing the flats, far range first, with the twilight glowing behind them
 gSkyOpen = 1.;
 if(el < .07) for(int i = 1; i >= 0; i--){ float lay = float(i);
  float h = ttRange(az, lay);
  float cov = 1. - smoothstep(h - ndPx(), h + ndPx(), el);
  if(cov > 0.){
   gSkyOpen *= 1. - cov;
   vec3 m = mix(vec3(.012, .014, .03), vec3(.05, .05, .09) + ttTwilight(.0, az)*.12, lay*.8);
   float fold = fbm(vec2(az*40. + lay*9., (h - el)*120.), 3.);
   m *= .75 + .5*fold;
   // the crest catches the corona and the twilight
   m += mix(ttAmber(), ttPearl(), .5)*exp(-max(h - el, 0.)*400.)*.08*(1. - lay*.5);
   col = mix(col, m, cov);
  }
 }
 // a low band of haze lying on the flats
 col = mix(col, ndHaze(rd, t), exp(-abs(el)*90.)*.35);
 return col;
}
// the salt crust's hexagonal plates: distance to the nearest plate edge (0 on the ridge) and a plate id
vec3 ttHex(vec2 p){
 vec2 s = vec2(1., 1.7320508);
 vec2 a = mod(p, s) - s*.5, b = mod(p - s*.5, s) - s*.5;
 vec2 g = dot(a, a) < dot(b, b) ? a : b;
 vec2 q = abs(g);
 return vec3(.5 - max(dot(q, s*.5), q.x), p - g);
}
// the eclipse's shadow bands: faint ripples of light racing over the ground, quickened by the mids
float ttBands(float xr, float wz){
 float ph = wz*.09 + xr*.035 - time*(1.3 + mids*react*2.2) - drift*1.5;
 return .5 + .5*sin(ph + 1.4*sin(xr*.05 + wz*.013 + time*.3));
}
vec3 ndGround(float xr, float wz, float fade){
 float zd = -log(max(fade, 1e-4))/.0042;
 vec2 w = vec2(xr, wz);
 // where the salt is wet a film of water lies on it as a mirror; where it is dry the plates show
 float wet = smoothstep(.30, .48, fbm(w*vec2(.012, .006) + 3., 3.));
 wet = max(wet, smoothstep(.1, .7, 1. - fade)*.85);
 vec3 hx = ttHex(w*.16 + vec2(noise(w*.05)*.6, 0.));
 float aa = .05 + zd*.004;
 float ridge = (1. - smoothstep(0., aa, hx.x))*fade;
 float plate = hash(floor(hx.yz*3.));
 vec3 salt = mix(vec3(.05, .055, .085), vec3(.08, .08, .115), plate*.5)*(1. - night*.3);
 salt += mix(ttPearl(), ttAmber(), .25)*ridge*.08;
 salt += ttTwilight(.01, atan(xr, zd + 1.))*.05*(1. - fade);
 // the mirror: the corona, the stars and the burning horizon, shivering with the ripples a kick sends
 // out across the water and with the slow breeze
 float rip = 0.;
 for(int i = 0; i < 2; i++){ float age = i == 0 ? pulseT.x : pulseT.y, st = i == 0 ? pulseS.x : pulseS.y;
  float rr = length(vec2(xr*.6, zd)) - age*55.;
  rip += st*sin(rr*.9)*exp(-rr*rr*.004)*exp(-age*1.1);
 }
 vec2 jit = vec2(noise(w*vec2(.3, .12) + time*.2) - .5, noise(w*vec2(.25, .1) - time*.17) - .5)*.004;
 jit.y += rip*react*.026*fade;
 vec4 m = ndMirror(jit);
 vec3 water = mix(ndHaze(vec3(0., .01, -1.), time)*.6, m.rgb*.92, m.a);
 // the ripple's crest catches the corona's light as it runs out over the water
 water += mix(ttPearl(), cA, .4)*max(rip, 0.)*react*.07*fade;
 vec3 c = mix(salt, water + salt*.15, wet*.9);
 // shadow bands over everything near
 c *= .86 + .28*ttBands(xr, wz)*fade*(.5 + .5*highs*react + .3*mids*react);
 // salt glints: tiny crystals catching the corona, the hats make a few flare
 vec2 g = w*vec2(1.4, .7); vec2 gi = floor(g); float gh = hash(gi);
 c += ttPearl()*step(.9, gh)*exp(-dot(fract(g) - .5, fract(g) - .5)*60.)*fade*fade*(1. - wet)*(.14 + hat*react*1.2*step(.96, gh));
 // amber reflector posts along both shoulders; each kick sends a pulse of light away along them
 float post = (1. - smoothstep(.0, .35, abs(abs(xr) - 12.4)))*smoothstep(.93, .97, fract(wz*.04));
 c += ttAmber()*post*fade*(.6 + ndPulse(zd, 140.)*3. + mids*react*.4);
 return c;
}
vec3 ndRoadFx(vec3 road, float xr, float wz, float edge, float fade){
 float zd = -log(max(fade, 1e-4))/.0042;
 // a causeway of dark tar across the salt: the eclipse lies on it as a long glare toward the horizon,
 // the shoulders are dusted white with salt, and the reflectors' amber spills across the edges
 vec3 add = mix(ttPearl(), ttAmber(), .3)*exp(-pow((xr + 2.)*.12, 2.))*pow(1. - fade, 2.)*.25;
 add += mix(vec3(.12, .12, .16), ttPearl()*.2, .5)*smoothstep(8.5, 11.5, edge)*fade*.25;
 add += ttAmber()*exp(-abs(edge - 12.)*.6)*.04*fade*(1. + ndPulse(zd, 140.)*2.);
 road *= .82 + .3*ttBands(xr, wz)*fade*.6;
 return road + add;
}
`;

  var ND_WORLDS = [
    // cost: how heavy a world is to draw, in governor levels. It only shifts the first guess for a world
    // not driven yet (the forest's trees are drawn every frame); after that each world is measured.
    { id: 'rings', name: 'CELESTIAL RINGS', frag: ND_CELESTIAL_RINGS, cost: 0 },
    { id: 'cosmic', name: 'COSMIC HIGHWAY', frag: ND_COSMIC_HIGHWAY, cost: 1 },
    { id: 'forest', name: 'ENCHANTED FOREST', frag: ND_ENCHANTED_FOREST, cost: 2 },
    { id: 'totality', name: 'TOTALITY', frag: ND_TOTALITY, cost: 0 }
  ];
  var ND_PALETTES = [
    ['ultraviolet', 'ULTRAVIOLET', [.25, .72, 1], [.52, .35, 1], [1, .35, .85], [.25, .95, .82]],
    ['electric', 'ELECTRIC', [.20, .86, 1], [.28, .46, 1], [.72, .34, 1], [.22, 1, .80]],
    ['nebula', 'NEBULA', [.42, .62, 1], [.70, .32, 1], [1, .30, .66], [.45, .90, 1]],
    ['aurora', 'AURORA', [.34, 1, .82], [.44, .56, 1], [.82, .44, 1], [.30, .96, .96]]
  ];
  // AUTO follows the real clock: dusk round sunset, night through the evening, deep night after midnight
  // and a slow lightening toward dawn (from the day's sunset and sunrise where the forecast gives them)
  var ND_TIMES = [['auto', 'AUTO', -1], ['dusk', 'DUSK', 0], ['night', 'NIGHT', .55], ['deep', 'DEEP NIGHT', 1]];
  // the weather on the drive: LIVE takes it from the forecast for where the box is
  var ND_WEATHER = [['live', 'LIVE'], ['clear', 'CLEAR'], ['rain', 'RAIN'], ['snow', 'SNOW'], ['fog', 'FOG']];
  function ndClockNight() {
    var X = window.Nexus || {}, w = X.weatherInfo ? X.weatherInfo() : null;
    var h = X.localHour ? X.localHour() : (new Date().getHours() + new Date().getMinutes() / 60);
    var ss = w && w.sunset != null ? w.sunset : 18, sr = w && w.sunrise != null ? w.sunrise : 7;
    var t = ((h - ss) % 24 + 24) % 24, len = ((sr - ss) % 24 + 24) % 24 || 12;
    if (t >= len) return 0;                                   // daytime: the drive shows dusk
    var mid = len * .5;
    if (t < 1.4) return .55 * t / 1.4;                        // the hour after sunset
    if (t < mid) return .55 + .45 * (t - 1.4) / Math.max(.1, mid - 1.4);
    var left = len - t;
    if (left < 1.3) return .3 * left / 1.3;                   // dawn
    return .3 + .7 * Math.min(1, (left - 1.3) / Math.max(.1, mid - 1.3));
  }
  function ndLiveWeather(out) {
    var X = window.Nexus || {}, w = X.weatherInfo ? X.weatherInfo() : null, c = w && w.code != null ? +w.code : -1;
    out.rain = c >= 51 && c <= 57 ? .35 : c === 61 || c === 80 ? .5 : c === 63 || c === 81 ? .75 : c === 65 || c === 82 ? 1 : c === 66 || c === 67 ? .7 : c >= 95 ? 1 : 0;
    out.snow = c === 71 || c === 85 ? .45 : c === 73 ? .7 : c === 75 || c === 86 ? 1 : c === 77 ? .4 : 0;
    out.fog = c === 45 || c === 48 ? .8 : c === 3 ? .2 : 0;
    out.storm = c >= 95 ? 1 : 0;
    return out;
  }
  var ND_SPEEDS = [['drift', 'DRIFT', 42], ['cruise', 'CRUISE', 96], ['fast', 'FAST', 168]];

  function ndFind(list, id, fallback) {
    for (var i = 0; i < list.length; i++) if (list[i][0] === id) return list[i];
    return fallback || list[0];
  }
  function ndWorld(id) {
    for (var i = 0; i < ND_WORLDS.length; i++) if (ND_WORLDS[i].id === id) return ND_WORLDS[i];
    return ND_WORLDS[0];
  }
  function ndSave(key, val) { try { if (A && A.setPref) A.setPref(key, String(val)); else localStorage.setItem('p_' + key, String(val)); } catch (e) {} }

  // ---- Night Drive: the camera's own look ----
  // The drive is drawn into a texture and finished like a film frame rather than shown raw: bright
  // light blooms into the air at two sizes (a tight glow and a wide halo), the brightest lights throw a
  // faint horizontal lens streak, a soft haze of the world's own light hangs over the horizon, the
  // ground streams with motion blur toward the vanishing point (stars and sky stay sharp), the corners
  // pick up a touch of lens colour fringing and darken gently, the tones get a filmic grade, and a fine
  // moving grain sits over everything. The bloom work is done at a quarter of the resolution, so the
  // whole finish costs about one extra full-screen pass.
  var NDP_DOWN = `
uniform sampler2D src; uniform vec2 px; uniform float thr;
void main(){
 vec2 uv = gl_FragCoord.xy/res;
 vec3 c = texture2D(src, uv + px*vec2(-1., -1.)).rgb + texture2D(src, uv + px*vec2(1., -1.)).rgb
        + texture2D(src, uv + px*vec2(-1., 1.)).rgb + texture2D(src, uv + px*vec2(1., 1.)).rgb;
 c *= .25;
 float l = max(c.r, max(c.g, c.b));
 gl_FragColor = vec4(c*smoothstep(thr, thr + .4, l), 1.);
}
`;
  var NDP_BLUR = `
uniform sampler2D src; uniform vec2 dir;
void main(){
 vec2 uv = gl_FragCoord.xy/res;
 vec3 c = texture2D(src, uv).rgb*.227;
 c += (texture2D(src, uv + dir*1.385).rgb + texture2D(src, uv - dir*1.385).rgb)*.316;
 c += (texture2D(src, uv + dir*3.231).rgb + texture2D(src, uv - dir*3.231).rgb)*.070;
 gl_FragColor = vec4(c, 1.);
}
`;
  var NDP_STREAK = `
uniform sampler2D src; uniform vec2 dir;
void main(){
 vec2 uv = gl_FragCoord.xy/res;
 vec3 c = texture2D(src, uv).rgb; float wsum = 1.;
 for(int i = 1; i <= 6; i++){ float fi = float(i), w = exp(-fi*.45);
  c += (texture2D(src, uv + dir*fi).rgb + texture2D(src, uv - dir*fi).rgb)*w; wsum += 2.*w; }
 gl_FragColor = vec4(c/wsum, 1.);
}
`;
  var NDP_COMP = `
uniform sampler2D scene, glowA, glowB, streak, prev;
uniform vec2 vp, upv, pvp;
uniform float mblur, bloomK, hazeK, grainK, fadeIn, xf, wRain, wSnow, flash, wspeed, sharpK;
uniform vec3 tint;
// Changing world: the new world opens out from the vanishing point through a soft, ragged edge, while the
// last picture of the old one keeps rushing toward you (it is zoomed in as it goes), so the drive never stops.
float gReveal = 1.;
vec3 S(vec2 uv){ return texture2D(scene, uv).rgb; }
void main(){
 vec2 uv = gl_FragCoord.xy/res;
 float asp = res.x/res.y;
 vec2 d = uv - vp, da = d*vec2(asp, 1.);
 if(xf < .999){
  float r = length((uv - pvp)*vec2(asp, 1.)), n = noise(uv*vec2(7., 5.) + time*.3)*.28;
  float e = xf*xf*(3. - 2.*xf), radius = e*1.7;
  gReveal = 1. - smoothstep(radius - .28, radius, r + n);
 }
 // motion blur: only below the horizon (the road and the ground), stronger toward the edges
 float below = smoothstep(.01, -.10, dot(da, upv));
 vec2 st = d*mblur*below*min(length(da)*1.6, 1.);
 vec3 c = S(uv);
 if(dot(st, st) > 1e-7){
  c = c*.28 + S(uv - st*.25)*.24 + S(uv - st*.5)*.2 + S(uv - st*.75)*.16 + S(uv - st)*.12;
 } else if(sharpK > .001){
  // contrast-adaptive sharpening (sky, horizon and scenery): edges and stars are drawn crisply, most where
  // the picture is rendered below the screen's own resolution; flat areas and strong edges are left alone
  vec2 px = 1./res;
  vec3 n = S(uv + vec2(0., px.y)), s2 = S(uv - vec2(0., px.y)), e2 = S(uv + vec2(px.x, 0.)), w2 = S(uv - vec2(px.x, 0.));
  vec3 mn = min(c, min(min(n, s2), min(e2, w2))), mx = max(c, max(max(n, s2), max(e2, w2)));
  vec3 amp = sqrt(clamp(min(mn, 1. - mx)/max(mx, vec3(.002)), 0., 1.));
  vec3 wgt = amp*(-1./mix(8., 5., sharpK));
  c = max((c + (n + s2 + e2 + w2)*wgt)/(1. + 4.*wgt), 0.);
 }
 // a little lens colour fringing toward the corners
 vec2 d0 = uv - .5; float e = dot(d0, d0);
 // (not over the motion-blurred ground, where single taps would fringe the streaks)
 vec2 ca = d0*e*.008*(1. - below);
 if(dot(ca, ca) > 1e-9){ c.r = mix(c.r, S(uv - ca).r, .6); c.b = mix(c.b, S(uv + ca).b, .6); }
 vec3 g1 = texture2D(glowA, uv).rgb, g2 = texture2D(glowB, uv).rgb, s = texture2D(streak, uv).rgb;
 // bloom: light spills into the air round everything bright, a wide halo beyond it, warm at its edge
 c += g1*.42*bloomK + g2*.38*bloomK + g2*vec3(.08, .025, .0)*bloomK;
 // a faint horizontal streak from the brightest lights
 c += s*mix(vec3(1.), tint, .55)*.28*bloomK;
 // haze: the world's own light hanging in the air over the horizon, drifting slowly
 float hz = exp(-pow(dot(da, upv) + .01, 2.)/.012);
 float drift = .55 + .45*noise(vec2(uv.x*3.2 + time*.012, uv.y*9. - time*.006));
 c += (g2*1.4 + g1*.3)*hz*drift*hazeK;
 // weather in the air: rain and snow stream out of the vanishing point toward you, lit by the scene's own light
 if(wRain + wSnow > .001){
  vec2 q = (uv - vp)*vec2(asp, 1.);
  float rr = length(q), ang = atan(q.y, q.x);
  vec3 lit = vec3(.06, .065, .085) + g2*1.5 + g1*.6;
  float wx = 0.;
  for(int i = 0; i < 2; i++){ float fi = float(i);
   float N = 46. + fi*31., sec = ang*N/6.28318, cell = floor(sec), fs = fract(sec) - .5;
   float h = hash(vec2(cell, fi*7.3 + 1.));
   if(wRain > .001){
    float pos = fract(log(rr + .03)*(1.1 + fi*.4) - wspeed*(1.1 + fi*.5) - h*3.);
    wx += wRain*exp(-fs*fs*(300. + fi*260.))*smoothstep(.0, .06, pos)*(1. - smoothstep(.1, .2, pos))*step(.5, h)*(.55 + .4*fi);
   }
   if(wSnow > .001){
    // each flake's place along its ray, solved from the same stream so it drifts out smoothly
    float a = .8 + fi*.3, b = .35 + fi*.2, Lp = log(rr + .03)*a - wspeed*b - h*3.;
    float rc = exp((floor(Lp) + .5 + wspeed*b + h*3.)/a) - .03;
    float ac = (cell + .5 + .25*sin(wspeed*3. + h*20.))*6.28318/N;
    vec2 fc = vec2(cos(ac), sin(ac))*rc;
    float sz = .003 + .016*rc;
    wx += wSnow*exp(-dot(q - fc, q - fc)/(sz*sz))*step(.45, h)*(1.4 + .4*fi);
   }
  }
  c += lit*wx*smoothstep(.03, .3, rr)*1.6;
 }
 // lightning in a thunderstorm: the sky flashes, brightest high up
 c += vec3(.55, .6, .82)*flash*(.18 + .55*smoothstep(-.1, .5, dot(da, upv)));
 // filmic grade: a soft S-curve, cool lifted shadows, highlights rolled off gently
 // the added light is rolled off with the colour kept (a soft shoulder), so glows never burn to white
 float m = max(c.r, max(c.g, c.b));
 if(m > .72) c *= (.72 + .28*(1. - exp(-(m - .72)*2.6)))/m;
 float lum = dot(c, vec3(.299, .587, .114));
 c += vec3(.006, .011, .022)*(1. - smoothstep(.0, .3, lum));
 c = clamp(c, 0., 1.);
 c = mix(c, c*c*(3. - 2.*c), .22);
 // vignette and grain
 c *= .80 + .20*(1. - smoothstep(.25, .95, length(d0*vec2(asp*.62, 1.))));
 c += (hash(gl_FragCoord.xy + fract(time*13.1)*91.) - .5)*grainK*(.55 + .45*(1. - lum));
 c = clamp(c, 0., 1.)*fadeIn;
 // the old world's last finished picture, rushing toward you as the new one opens out of the distance
 if(gReveal < .999) c = mix(texture2D(prev, pvp + (uv - pvp)*(1. - .18*xf)).rgb, c, gReveal);
 gl_FragColor = vec4(c, 1.);
}
`;


  // ---- Night Drive: automatic picture quality (the same idea as the Liquid Dreams X governor) ----
  // Night Drive used to be drawn at a fixed share of the screen and at most 30 frames a second (20 on a
  // 2 GB box). Now every frame is timed and the picture finds the best the box can hold by itself:
  // ten sharpness levels (30% of the screen up to the full screen) and three steady frame rates (every
  // screen refresh, every second one, every third one: 60 / 30 / 20 on a 60 Hz screen). It steps up
  // when frames arrive on time, steps down when they are late, prefers a smooth rate over a few more
  // pixels, backs off when the box reports heat, and remembers what each world could hold on this
  // graphics chip, so the next drive starts already tuned. Nothing to set up and nothing to run.
  var ND_LEVELS = [.3, .36, .42, .5, .58, .66, .76, .86, .94, 1];
  function ndGpuName() {
    try { var e = gl.getExtension('WEBGL_debug_renderer_info'); return String((e && gl.getParameter(e.UNMASKED_RENDERER_WEBGL)) || gl.getParameter(gl.RENDERER) || 'unknown'); } catch (er) { return 'unknown'; }
  }
  // first guess, before anything has been measured: 1 (weakest) to 8, from the chip's name and the RAM
  function ndGpuPower(name) {
    var r = String(name || '').toLowerCase(), m;
    if ((m = /adreno[^0-9]*(\d)\d\d/.exec(r))) return +m[1] >= 7 ? 8 : +m[1] === 6 ? 6 : +m[1] === 5 ? 4 : 2;
    if ((m = /mali-g(\d+)/.exec(r))) return +m[1] >= 76 ? 6 : +m[1] >= 71 ? 5 : +m[1] >= 51 ? 3 : 2;
    if (/mali-t[78]/.test(r)) return 2;
    if (/mali|powervr|sgx|vivante|videocore/.test(r)) return 1;
    if (/apple|nvidia|geforce|radeon|intel/.test(r)) return 7;
    return reportedMemoryGb >= 6 ? 5 : reportedMemoryGb >= 4 ? 4 : 2;
  }
  function ndGovernor(onChange) {
    var G = { div: 2, level: 2, vs: 16.67, vsN: 0, lastRaf: 0, lastDraw: 0, phase: 0, win: { n: 0, late: 0, sum: 0, skip: 20 }, stable: 0, good: 0, lastUpAt: -1, winIndex: 0,
      ceil: 99, ceilUntil: 0, ceilBackoff: 30000, probing: false, retryAt: 0, retryBackoff: 60000, thermal: 0, thermalAt: 0, thermalCap: false, downs: [],
      gpu: ndGpuName(), world: '', cost: 0, source: '', changes: 0, drawn: 0, late: 0, locked: false, lastDt: 16.67 };
    function read() { try { var v = N.pref ? N.pref('nd.perf') : ''; var o = v ? JSON.parse(v) : null; return o && o.gpu === G.gpu && o.worlds ? o : null; } catch (e) { return null; } }
    function reset() { G.win = { n: 0, late: 0, sum: 0, skip: 20 }; G.stable = 0; }
    function clampLevel() { G.level = Math.max(0, Math.min(ND_LEVELS.length - 1, G.level)); G.div = Math.max(1, Math.min(3, G.div)); }
    function apply() { clampLevel(); G.changes++; reset(); onChange(G); }
    G.scale = function () { return ND_LEVELS[G.level]; };
    G.save = function () {
      if (G.locked || !G.world) return;
      try {
        var all = read() || { gpu: G.gpu, worlds: {} };
        all.worlds[G.world] = { div: G.div, level: G.level };
        all.base = G.level - (G.div - 1) * 3 + G.cost;
        ndSave('nd.perf', JSON.stringify(all));
      } catch (e) {}
    };
    // a world starts from what it held last time; a world not driven yet starts from what the others
    // learned (shifted by how heavy it is); with nothing learned, from the chip's name
    G.load = function (worldId, cost) {
      G.world = worldId; G.cost = cost || 0;
      var all = read(), w = all && all.worlds[worldId];
      if (w && ND_LEVELS[w.level] && w.div >= 1 && w.div <= 3) { G.div = w.div; G.level = w.level; G.source = 'remembered'; }
      else {
        // one number for "how much this box can do": the level it holds at every refresh (negative = needs a slower rate)
        var base = all && isFinite(all.base) ? all.base - G.cost : Math.round(ndGpuPower(G.gpu) * 1.5 - 5) - G.cost;
        if (base >= 2) { G.div = 1; G.level = base; } else if (base >= -1) { G.div = 2; G.level = base + 3; } else { G.div = 3; G.level = base + 6; }
        G.source = all && isFinite(all.base) ? 'learned from other worlds' : 'first guess from the chip';
        // A box with little memory, before anything has been measured: start no heavier than Night Drive used
        // to run there (about 40% of the screen, every third refresh) and let the measuring earn anything more.
        if (G.source === 'first guess from the chip' && reportedMemoryGb < 4 && (G.div < 3 || G.level > 2 - Math.min(1, G.cost))) { G.div = 3; G.level = 2 - Math.min(1, G.cost); }
      }
      G.probing = false; G.good = 0; G.ceil = 99; G.ceilUntil = 0; clampLevel(); reset();
    };
    function down(now) {
      if (G.good >= 10) G.downs.push(now);   // a step down after a long steady spell: the box is slowing (heat)
      G.stable = 0; G.good = 0;
      if (G.probing) {   // the try at a faster rate failed: back to the slower one, and wait longer before the next try
        G.probing = false; G.div++; G.level += 3; G.retryAt = now + G.retryBackoff; G.retryBackoff = Math.min(600000, G.retryBackoff * 2); return apply();
      }
      if (G.lastUpAt >= 0 && G.winIndex - G.lastUpAt <= 2) { G.ceil = G.level - 1; G.ceilUntil = now + G.ceilBackoff; G.ceilBackoff = Math.min(300000, G.ceilBackoff * 2); }
      var floor = G.div < 3 ? 2 : 0;   // below this a slower, steady rate looks better than a blurrier picture
      if (G.level > floor) G.level--;
      else if (G.div < 3) { G.div++; G.level += 2; G.retryAt = now + G.retryBackoff; }
      else return;
      apply();
    }
    function up(now) {
      var top = Math.min(ND_LEVELS.length - 1, now < G.ceilUntil ? G.ceil : 99, G.thermalCap ? 4 : 99);
      // smoothness first: once the picture is reasonably sharp, spare power goes to a faster rate
      if (G.div > 1 && G.level >= 5 && now > G.retryAt && !G.thermalCap) { G.div--; G.level -= 3; G.probing = true; return apply(); }
      if (G.level < top) { G.level++; G.lastUpAt = G.winIndex; apply(); }
    }
    // called on every screen refresh; true when this refresh should be drawn
    G.tick = function (now) {
      var d = now - G.lastRaf; G.lastRaf = now;
      if (d > 5 && d < 45) { if (d < G.vs * .8) G.vs += (d - G.vs) * .3; else if (d < G.vs * 1.25 || G.vsN < 5) G.vs += (d - G.vs) * (G.vsN < 20 ? .2 : .02); G.vsN++; }
      // by the clock, not by counting calls: a frame that overran its refresh must not push the next one a whole refresh later
      if (G.div > 1 && G.lastDraw && now - G.lastDraw < G.vs * (G.div - .5)) return false;
      var dt = G.lastDraw ? now - G.lastDraw : G.vs * G.div; G.lastDraw = now; G.lastDt = dt;
      if (document.hidden || dt > 400) { reset(); return true; }   // back from a pause: that gap is not a slow frame
      G.frame(now, dt);
      return true;
    };
    G.frame = function (now, dt) {
      var tgt = G.vs * G.div, w = G.win;
      G.drawn++; if (dt > tgt * 1.45) G.late++;
      if (G.locked) return;
      if (w.skip > 0) { w.skip--; return; }
      w.n++; w.sum += dt; if (dt > tgt * 1.45) w.late++;
      if (w.n < 60 && (w.sum < 1500 || w.n < 12)) return;
      var mean = w.sum / w.n, lateShare = w.late / w.n;
      G.win = { n: 0, late: 0, sum: 0, skip: 0 }; G.winIndex++;
      if (now - G.thermalAt > 5000) {
        G.thermalAt = now;
        try { if (A && A.thermalStatus) G.thermal = Number(A.thermalStatus()) || 0; } catch (e) {}
        G.downs = G.downs.filter(function (t) { return now - t < 180000; });
        G.thermalCap = G.thermal >= 3 || (G.thermalCap && G.thermal >= 2) || G.downs.length >= 3;
        if (G.thermal >= 3 && (G.div === 1 || G.level > 4)) { G.div = Math.max(2, G.div); G.level = Math.min(G.level, 4); G.retryAt = now + 300000; return apply(); }
      }
      if (lateShare > .1 || mean > tgt * 1.12) { if (mean > tgt * 2 && G.level > 3 && !G.probing) G.level--; down(now); }
      else if (lateShare <= .02 && mean < tgt * 1.05) {
        if (G.probing) { G.probing = false; G.retryBackoff = 60000; }
        G.good++;
        if (++G.stable >= 2) { G.stable = 0; up(now); }
        if (G.good === 3 || G.winIndex % 10 === 0) { G.source = 'measured'; G.save(); }
      } else G.stable = 0;
    };
    G.stats = function () { return { fps: 1000 / (G.vs * G.div), refreshHz: 1000 / G.vs, every: G.div, level: G.level, scale: ND_LEVELS[G.level], source: G.source, gpu: G.gpu, thermal: G.thermal, thermalCap: G.thermalCap, changes: G.changes, drawn: G.drawn, late: G.late }; };
    return G;
  }

  var MET_A = ['mA0', 'mA1', 'mA2'], MET_B = ['mB0', 'mB1', 'mB2'];
  function nightDrive() {
    var world = ndWorld(N.pref('ndWorld') || 'rings');
    var palette = ndFind(ND_PALETTES, N.pref('ndPalette') || 'ultraviolet');
    var timeOfNight = ndFind(ND_TIMES, N.pref('ndTime') || 'auto');
    var weatherSel = ndFind(ND_WEATHER, N.pref('ndWeather') || 'live');
    var wx = { rain: 0, snow: 0, fog: 0, storm: 0 }, wxCur = { rain: 0, snow: 0, fog: 0 }, flash = 0, flashWait = 6, wspeed = 0, clockNight = ndClockNight(), clockAt = 0;
    function nightTarget() { return timeOfNight[2] < 0 ? clockNight : timeOfNight[2]; }
    function weatherTick(now, dt) {
      if (now - clockAt > 20000) { clockAt = now; clockNight = ndClockNight(); }
      var sel = weatherSel[0];
      if (sel === 'live') ndLiveWeather(wx);
      else { wx.rain = sel === 'rain' ? .8 : 0; wx.snow = sel === 'snow' ? .8 : 0; wx.fog = sel === 'fog' ? .75 : 0; wx.storm = 0; }
      var k = Math.min(1, dt * .6);
      wxCur.rain += (wx.rain - wxCur.rain) * k; wxCur.snow += (wx.snow - wxCur.snow) * k; wxCur.fog += (wx.fog - wxCur.fog) * k;
      // lightning: now and then in a thunderstorm, a double flicker
      flash *= Math.exp(-dt * 9);
      if (wx.storm) { flashWait -= dt; if (flashWait <= 0) { flash = 1; flashWait = 5 + Math.random() * 10; setTimeout(function () { flash = Math.max(flash, .7); }, 140); } }
      // the rain and snow stream past faster the faster the drive goes
      wspeed = (wspeed + dt * (.5 + speed[2] / 96 * (1 + surge + cam.boost * .7))) % 1000;
    }
    var speed = ndFind(ND_SPEEDS, N.pref('ndSpeed') || 'cruise');
    var react = N.pref('ndReact') !== '0';
    var oldGLX = GLX, gov = null;
    // the picture's size follows the governor: a share of the screen (never wider than 1920 pixels)
    function govSize() { GLX = Math.min(gov.scale(), 1920 / Math.max(1, layer.clientWidth)) / S; size(); }
    var quality = HIGH_MEMORY_DEVICE ? 1 : 0;
    var travel = 0, lastNow = 0, frames = 0, beat = null, g = null, failed = false, surge = 0, fadeStart = 0, resized = false;
    // Music comes from the shared analyser in visuals.js (six bands, kick / snare / hat onsets, tempo),
    // falling back to the older three-band feed. Every element listens to its own part of the sound.
    var NM = window.NXV && NXV.musicTick ? NXV : null;
    var mus = { k: 0, e: 0, bass: 0, mid: 0, high: 0, hat: 0, snare: 0, live: false, kicks: 0, snares: 0 };
    var pulseT = [99, 99, 99, 99], pulseS = [0, 0, 0, 0], burstAge = 99, drift = 0, shower = 0, lastPulseAt = 0, flip = 1;
    // Shooting stars are launched here at random moments, each with its own look (see ndMeteor).
    var mets = [null, null, null], metWait = [1.5 + Math.random() * 4, 5 + Math.random() * 6, 9 + Math.random() * 9], metLog = [];

    function beatOn() {
      if (!beat) beat = beatTracker({ quiet: true });
      if (NM) { try { NM.musicReset(); if (A && A.meterDetail) A.meterDetail(true); } catch (e) {} }
    }
    function beatOff() { beat = null; try { if (A) { if (A.meterDetail) A.meterDetail(false); A.meter(false); } } catch (e) {} }
    if (react) beatOn();

    function kickPulse(strength) {
      pulseT.unshift(0); pulseT.pop(); pulseS.unshift(Math.max(.45, Math.min(1, strength))); pulseS.pop();
      // the ride answers the kick: the suspension dips and the lens kicks a touch wider
      cam.susV -= .7 + strength * .9; cam.zoomV += 1.2 + strength * 1.6;
    }
    // ---- the camera ----
    // A driver's-eye camera that looks ahead into the bends (yaw), banks with them (roll), rides the
    // suspension (a spring the bass presses down and every kick strikes), sways a little with the mids,
    // narrows as a build-up tightens and widens and surges forward on a drop. Everything is a spring or an
    // eased value, so the picture never jumps.
    var cam = { yaw: 0, roll: 0, sus: 0, susV: 0, zoomP: 0, zoomV: 0, boost: 0, build: 0, buildT: 0, swayPh: 0, k: 1.12 };
    var camRv = [1, 0, 0], camUv = [0, 1, 0], camFv = [0, 0, -1], skRv = [1, 0, 0], skUv = [0, 1, 0], skFv = [0, 0, -1], skK = 1.4;
    function ndCurveJS(z) { return 16 * Math.sin(z * .0021) + 9 * Math.sin(z * .00085 + 1.7) + 5 * Math.sin(z * .0047 + 4.1); }
    function roadX(zd) { return ndCurveJS(travel + zd) * Math.min(1, zd * .0026); }
    function camTick(dt) {
      var yawT = Math.atan2(roadX(110), 110) * .8, curv = roadX(170) / 170 - roadX(60) / 60;
      cam.swayPh += dt * (.45 + (react ? mus.mid : 0) * 1.2);
      var rollT = Math.max(-.07, Math.min(.07, curv * 1.5)) + (react ? mus.mid : 0) * .007 * Math.sin(cam.swayPh);
      cam.yaw += (yawT - cam.yaw) * Math.min(1, dt * 1.6); cam.roll += (rollT - cam.roll) * Math.min(1, dt * 1.4);
      var sub = dt > .03 ? 2 : 1, h = dt / sub;
      for (var i = 0; i < sub; i++) {
        cam.susV += ((-(react ? mus.bass : 0) * .35 - cam.sus) * 40 - cam.susV * 7.5) * h; cam.sus += cam.susV * h;
        cam.zoomV += (-cam.zoomP * 55 - cam.zoomV * 9) * h; cam.zoomP += cam.zoomV * h;
      }
      cam.boost *= Math.exp(-dt / 3.2);
      cam.build += ((react ? cam.buildT : 0) - cam.build) * Math.min(1, dt * 1.2);
      var pitch = cam.sus * .022, cy = Math.cos(cam.yaw), sy = Math.sin(cam.yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
      var F = [sy * cp, sp, -cy * cp], R = [-F[2], 0, F[0]], rl = Math.sqrt(R[0] * R[0] + R[2] * R[2]) || 1; R[0] /= rl; R[2] /= rl;
      var U = [R[1] * F[2] - R[2] * F[1], R[2] * F[0] - R[0] * F[2], R[0] * F[1] - R[1] * F[0]];
      var cr = Math.cos(cam.roll), sr = Math.sin(cam.roll);
      for (var j = 0; j < 3; j++) { camRv[j] = R[j] * cr + U[j] * sr; camUv[j] = U[j] * cr - R[j] * sr; camFv[j] = F[j]; }
      cam.k = 1.12 * (1 + cam.zoomP * .1) * (1 + cam.boost * .14) * (1 - cam.build * .06);
    }
    // Reads the music for this frame. Values ease rather than jump, and all of them fall to zero
    // within a second or two when the music stops: nothing here moves on a timer of its own.
    // fixed buffers for the per-frame uniforms, so the drive allocates nothing while it runs
    var metA = [new Float32Array(4), new Float32Array(4), new Float32Array(4)], metB = [new Float32Array(4), new Float32Array(4), new Float32Array(4)];
    var pulseTU = new Float32Array(4), pulseSU = new Float32Array(4), lastDt = .016;
    function ease(k) { return Math.min(1, lastDt * k); }
    function listen(now, dt) {
      lastDt = dt;
      if (!react) { mus.k = mus.e = mus.bass = mus.mid = mus.high = mus.hat = mus.snare = 0; mus.live = false; return; }
      var M6 = NM ? NM.musicTick(now, dt * 1000) : null;
      if (M6 && (M6.live || !beat || !beat.live)) {
        mus.live = M6.live;
        mus.k = M6.kick; mus.hat = M6.hat; mus.snare = M6.snare; mus.e = M6.energy;
        var lowB = Math.max(M6.sub, M6.bass) * (.55 + .45 * M6.activity);
        mus.bass += (lowB - mus.bass) * ease(lowB > mus.bass ? 9 : 2.5);
        mus.mid += ((M6.lowmid * .35 + M6.mid * .65) - mus.mid) * ease(5);
        mus.high += ((M6.high * .6 + M6.air * .4) - mus.high) * ease(8);
        if (M6.kickHit && M6.live) kickPulse(M6.strength || .7);
        if (M6.snareHit && M6.live) { burstAge = 0; flip = -flip; }
        if (M6.drop) { shower = 1; cam.boost = 1; }
        else if (M6.build > .65 && M6.live) shower = Math.max(shower, (M6.build - .65) * 1.2);
        cam.buildT = M6.live ? Math.max(0, (M6.build || 0) - .3) / .7 : 0;
      } else if (beat) {
        beat.tick(now);
        mus.live = beat.live;
        mus.k = beat.k; mus.e = beat.e;
        // the older feed's mid and high bands are tiny raw magnitudes: scale them to 0..1
        mus.bass += (Math.min(1, beat.bass * .9) - mus.bass) * ease(6);
        mus.mid += (Math.min(1, beat.mid * 9) - mus.mid) * ease(5);
        mus.high += (Math.min(1, beat.high * 12) - mus.high) * ease(8);
        mus.hat *= Math.exp(-dt * 10); mus.snare *= Math.exp(-dt * 7);
        if (beat.hit) kickPulse(beat.k || .7);
        if (beat.drop) { shower = 1; cam.boost = 1; }
      }
    }
    function launchMeteor(i) {
      var r = Math.random;
      mets[i] = { x: -.85 + 1.7 * r(), y: .24 + .30 * r(), ang: -.35 - 2.45 * r(), len: .05 + .24 * r(), dist: .22 + .5 * r(),
        br: .5 + 1.3 * r(), warm: r() < .25 ? 1 : 0, dur: .45 + 1.1 * r(), u: 0 };
      metLog.push({ at: lastNow, ang: mets[i].ang, len: mets[i].len, dur: mets[i].dur, br: mets[i].br }); if (metLog.length > 12) metLog.shift();
    }
    function skyTick(dt) {
      for (var i = 0; i < 3; i++) {
        var m = mets[i];
        if (m) { m.u += dt / m.dur; if (m.u >= 1) { mets[i] = null; metWait[i] = (2.5 + Math.random() * 11) / (1 + shower * 5); } }
        else if ((metWait[i] -= dt) <= 0) launchMeteor(i);
      }
      shower *= Math.exp(-dt / 7);
    }
    function sendMeteors(g) {
      for (var i = 0; i < 3; i++) {
        var m = mets[i];
        var a = metA[i], b2 = metB[i];
        if (m) { a[0] = m.x; a[1] = m.y; a[2] = m.ang; a[3] = m.u; b2[0] = m.len; b2[1] = m.dist; b2[2] = m.br; b2[3] = m.warm; }
        else { a[3] = 0; }
        g.v4a(MET_A[i], a); g.v4a(MET_B[i], b2);
      }
    }

    // Two passes: the sky is drawn into a texture every other frame (it changes slowly) and the main pass
    // reads it, so the frame's budget goes to the moving road and scenery. If the GPU cannot render to a
    // texture, the single-pass program (sky drawn every frame) is used instead.
    var sky = null, skyAt = -1, skyW = 0, skyH = 0, skyLoc = null, twoPass = false;
    function skyFree() {
      if (sky) { try { gl.deleteFramebuffer(sky.fb); gl.deleteTexture(sky.tex); } catch (e) {} }
      sky = null; skyW = skyH = 0;
    }
    function skyTarget() {
      if (sky && skyW === glc.width && skyH === glc.height) return true;
      skyFree();
      try {
        var tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, glc.width, glc.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        var fb = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
        var ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        sky = { tex: tex, fb: fb }; skyW = glc.width; skyH = glc.height; skyAt = -1;
        if (!ok) { skyFree(); return false; }
        return true;
      } catch (e) { skyFree(); return false; }
    }
    var gSky = null;
    // ---- the film finish (see NDP_COMP): render targets and the four small programs ----
    var post = null, postP = null, postOk = false, PD = '';
    function rt(w, h) {
      var tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      var fb = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      var ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      var t = { tex: tex, fb: fb, w: w, h: h };
      if (!ok) { try { gl.deleteFramebuffer(fb); gl.deleteTexture(tex); } catch (e) {} return null; }
      return t;
    }
    function postFree(keepPrev) {
      if (post) ['scene', 'a', 'b', 'c', 'd', 'prev'].forEach(function (k) {
        if (keepPrev && k === 'prev') return; var t = post[k]; if (t) { try { gl.deleteFramebuffer(t.fb); gl.deleteTexture(t.tex); } catch (e) {} } });
      post = null;
    }
    function postTarget() {
      var w = glc.width, h = glc.height;
      if (post && post.w === w && post.h === h) return true;
      // (a new size, e.g. another world's render scale: the old world's last picture is kept for the reveal)
      var keep = post && xfAt >= 0 ? post.prev : null;
      postFree(!!keep);
      try {
        var qw = Math.max(8, Math.round(w / 4)), qh = Math.max(8, Math.round(h / 4));
        var p = { w: w, h: h, scene: rt(w, h), a: rt(qw, qh), b: rt(qw, qh), c: rt(qw, qh), d: rt(qw, qh), prev: keep || rt(w, h) };
        post = p;
        if (!p.scene || !p.a || !p.b || !p.c || !p.d || !p.prev) { postFree(); return false; }
        if (!keep) xfAt = -1;
        return true;
      } catch (e) { postFree(); return false; }
    }
    function postPrograms() {
      if (postP) return true;
      var names = { down: NDP_DOWN, blur: NDP_BLUR, streak: NDP_STREAK, comp: NDP_COMP }, out = {};
      for (var k in names) { var api = glUse('ndp-' + k, names[k]); if (!api) return false; out[k] = { api: api, prog: glProgs['ndp-' + k] }; }
      postP = out; return true;
    }
    function tex(prog, name, unit, t) {
      gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, t);
      if (!(name in prog.loc)) prog.loc[name] = gl.getUniformLocation(prog, name);
      gl.uniform1i(prog.loc[name], unit);
    }
    function pass(P, target, setup, now) {
      gl.useProgram(P.prog);
      gl.bindFramebuffer(gl.FRAMEBUFFER, target ? target.fb : null);
      var w = target ? target.w : glc.width, h = target ? target.h : glc.height;
      gl.viewport(0, 0, w, h);
      P.api.v2('res', w, h); P.api.f('time', now / 1000);
      setup(P.prog, P.api, w, h);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    // where the road vanishes on screen and which way is up there (for the motion blur and the haze)
    var palCur = null, nightCur = timeOfNight[2] < 0 ? clockNight : timeOfNight[2];
    var vpU = [.5, .45], upU = [0, 1], mblurNow = 0, xfAt = -1, pvpU = [.5, .45], XF_MS = 1900;
    function xfNow(now) { if (xfAt < 0) return 1; var k = Math.min(1, (now - xfAt) / XF_MS); if (k >= 1) xfAt = -1; return k; }
    // keeps the finished picture of the world being left, for the reveal into the next one
    function captureForChange() {
      if (!postOk || !post || !postP || frames < 2) return false;
      var now = performance.now();
      try {
        runPost(now, 1, post.prev);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        pvpU[0] = vpU[0]; pvpU[1] = vpU[1]; xfAt = now;
        return true;
      } catch (e) { xfAt = -1; return false; }
    }
    function projectDir(d) {
      var c = d[0] * camFv[0] + d[1] * camFv[1] + d[2] * camFv[2];
      if (c < 1e-3) return null;
      var a = (d[0] * camRv[0] + d[1] * camRv[1] + d[2] * camRv[2]) / c / cam.k;
      var b = ((d[0] * camUv[0] + d[1] * camUv[1] + d[2] * camUv[2]) / c - .085) / cam.k;
      return [.5 + a * glc.height / glc.width, .5 + b];
    }
    function postView(dt) {
      var z = 600, x = roadX(z), y = -2.35, p1 = projectDir([x, y, -z]), p2 = projectDir([x, y + 40, -z]);
      if (p1 && p2) {
        vpU[0] = p1[0]; vpU[1] = p1[1];
        var asp = glc.width / glc.height, ux = (p2[0] - p1[0]) * asp, uy = p2[1] - p1[1], ul = Math.sqrt(ux * ux + uy * uy) || 1;
        upU[0] = ux / ul; upU[1] = uy / ul;
      }
      // the blur follows the speed actually driven (so drops and surges smear the road more)
      var rate = Math.min(3, (speed[2] * (1 + surge + cam.boost * .7 + cam.build * .15)) / 96);
      mblurNow += ((.035 + .05 * rate) - mblurNow) * Math.min(1, dt * 4);
    }
    function runPost(now, fk, into) {
      var P = postP, S0 = post.scene, A = post.a, B = post.b, C = post.c, D = post.d;
      pass(P.down, A, function (pr, api) { tex(pr, 'src', 0, S0.tex); api.v2('px', 1 / S0.w, 1 / S0.h); api.f('thr', .6); }, now);
      // tight glow: A -> B -> A ; wide halo: A -> C -> B (wider steps); lens streak: A -> D
      pass(P.blur, B, function (pr, api) { tex(pr, 'src', 0, A.tex); api.v2('dir', 1 / A.w, 0); }, now);
      pass(P.blur, C, function (pr, api) { tex(pr, 'src', 0, B.tex); api.v2('dir', 0, 1 / A.h); }, now);
      pass(P.streak, D, function (pr, api) { tex(pr, 'src', 0, A.tex); api.v2('dir', 4 / A.w, 0); }, now);
      pass(P.blur, A, function (pr, api) { tex(pr, 'src', 0, C.tex); api.v2('dir', 3.2 / A.w, 0); }, now);
      pass(P.blur, B, function (pr, api) { tex(pr, 'src', 0, A.tex); api.v2('dir', 0, 3.2 / A.h); }, now);
      var xf = into ? 1 : xfNow(now);
      pass(P.comp, into || null, function (pr, api) {
        tex(pr, 'scene', 0, S0.tex); tex(pr, 'glowA', 1, C.tex); tex(pr, 'glowB', 2, B.tex); tex(pr, 'streak', 3, D.tex); tex(pr, 'prev', 4, into ? S0.tex : post.prev.tex);
        api.v2('vp', vpU[0], vpU[1]); api.v2('upv', upU[0], upU[1]); api.v2('pvp', pvpU[0], pvpU[1]); api.f('xf', xf);
        api.f('mblur', mblurNow); api.f('bloomK', .75 + (react ? mus.bass * .3 : 0)); api.f('hazeK', .55 + (react ? mus.mid * .25 : 0));
        api.f('grainK', .045); api.f('fadeIn', fk); api.v3('tint', palette[2]);
        api.f('sharpK', into ? 0 : Math.max(.35, Math.min(1, 1.15 - (gov ? gov.scale() : 1) * .7)));
        api.f('wRain', wxCur.rain); api.f('wSnow', wxCur.snow); api.f('flash', flash); api.f('wspeed', wspeed);
      }, now);
      gl.activeTexture(gl.TEXTURE0);
    }
    function build() {
      if (!ensureGl()) { failed = true; text('xpMid', 'NIGHT DRIVE NEEDS WEBGL GRAPHICS'); $('xpMid').style.color = '#9fd0ff'; return false; }
      if (!gov) gov = ndGovernor(function () { resized = true; });
      else gov.save();
      gov.load(world.id, world.cost || 0); govSize(); resized = false;
      skyFree(); twoPass = false; gSky = null;
      postOk = !!ensureGl() && postPrograms() && postTarget();
      PD = postOk ? '#define ND_POST\n' : '';
      g = glStart('nd-' + world.id + '-2p' + (postOk ? 'f' : ''), PD + '#define ND_SKYTEX\n' + ND_HEAD + world.frag + ND_MAIN);
      if (g) {
        var mainProg = glProgs['nd-' + world.id + '-2p' + (postOk ? 'f' : '')];
        gSky = glUse('nd-' + world.id + '-sky', ND_HEAD + world.frag + ND_SKYPASS);
        gl.useProgram(mainProg);
        twoPass = !!gSky && skyTarget();
        if (twoPass) { skyLoc = gl.getUniformLocation(mainProg, 'skyTex'); }
      }
      if (!twoPass) { g = glStart('nd-' + world.id + (postOk ? 'f' : ''), PD + ND_HEAD + world.frag + ND_MAIN); gSky = null; }
      failed = !g; fadeStart = 0;
      if (failed) { text('xpMid', 'NIGHT DRIVE NEEDS WEBGL GRAPHICS'); $('xpMid').style.color = '#9fd0ff'; }
      return !!g;
    }
    build();

    // ---- controls: hidden until touched, gone again a few seconds later ----
    var ui = document.createElement('div');
    ui.className = 'nd-ui';
    function chips(rowId, list, selected) {
      return list.map(function (it) {
        return '<button type="button" data-' + rowId + '="' + it[0] + '"' + (it[0] === selected ? ' class="on" aria-pressed="true"' : ' aria-pressed="false"') + '>' + it[1] + '</button>';
      }).join('');
    }
    function render() {
      ui.innerHTML =
        '<div class="nd-bar">' +
        '<div class="nd-row"><span>WORLD</span>' + ND_WORLDS.map(function (w) {
          return '<button type="button" data-world="' + w.id + '"' + (w.id === world.id ? ' class="on" aria-pressed="true"' : ' aria-pressed="false"') + '>' + w.name + '</button>';
        }).join('') + '</div>' +
        '<div class="nd-row"><span>TIME</span>' + chips('time', ND_TIMES, timeOfNight[0]) + '</div>' +
        '<div class="nd-row"><span>WEATHER</span>' + chips('weather', ND_WEATHER, weatherSel[0]) + '</div>' +
        '<div class="nd-row"><span>COLOUR</span>' + chips('palette', ND_PALETTES, palette[0]) + '</div>' +
        '<div class="nd-row"><span>SPEED</span>' + chips('speed', ND_SPEEDS, speed[0]) + '</div>' +
        '<div class="nd-row"><span>MUSIC</span><button type="button" data-react="t"' + (react ? ' class="on" aria-pressed="true"' : ' aria-pressed="false"') + '>' + (react ? 'REACTIVE' : 'OFF') + '</button></div>' +
        '</div>';
    }
    render();
    layer.appendChild(ui); xpDom.push(ui);

    var idleTimer = 0, alive = true;
    function wake() {
      layer.classList.remove('nd-idle');
      clearTimeout(idleTimer);
      idleTimer = setTimeout(function () { if (alive) layer.classList.add('nd-idle'); }, 4200);
    }
    wake();

    ui.addEventListener('click', function (e) {
      var b = e.target.closest && e.target.closest('button');
      wake();
      if (!b) return;
      e.stopPropagation();
      if (b.dataset.world && b.dataset.world !== world.id) {
        var revealed = captureForChange();
        world = ndWorld(b.dataset.world); ndSave('ndWorld', world.id); build();
        if (revealed && postOk) { fadeStart = -1; xfAt = performance.now(); } else xfAt = -1;
      }
      else if (b.dataset.time) { timeOfNight = ndFind(ND_TIMES, b.dataset.time); ndSave('ndTime', timeOfNight[0]); clockAt = 0; }
      else if (b.dataset.weather) { weatherSel = ndFind(ND_WEATHER, b.dataset.weather); ndSave('ndWeather', weatherSel[0]); }
      else if (b.dataset.palette) { palette = ndFind(ND_PALETTES, b.dataset.palette); ndSave('ndPalette', palette[0]); }
      else if (b.dataset.speed) { speed = ndFind(ND_SPEEDS, b.dataset.speed); ndSave('ndSpeed', speed[0]); }
      else if (b.dataset.react) { react = !react; ndSave('ndReact', react ? '1' : '0'); if (react) beatOn(); else beatOff(); }
      render();
    });
    layer.addEventListener('pointerdown', wake);

    if (!failed) loop(function (now) {
      var dt = lastNow ? Math.min(.1, (now - lastNow) / 1000) : .016;
      lastNow = now;
      // the governor asked for a new picture size: it changes here, just before the frame is drawn, so no blank frame shows
      if (resized) { resized = false; govSize(); }
      listen(now, dt);
      for (var pi = 0; pi < 4; pi++) pulseT[pi] += dt;
      burstAge += dt;
      // particles drift on their own and hurry along when the kicks land
      drift += dt * (.12 + (react ? mus.k * .55 + mus.e * .1 : 0));
      if (drift > 1e4) drift -= 1e4;
      skyTick(dt);
      // the drive surges with the music's energy and eases back when it calms (never jumps)
      surge += ((react ? Math.min(1, mus.e) * .4 : 0) - surge) * Math.min(1, dt * 1.5);
      travel += speed[2] * dt * (1 + surge + cam.boost * .7 + cam.build * .15);
      camTick(dt);
      weatherTick(now, dt);
      if (travel > 1e7) travel -= 1e7;   // stays in float range on a very long journey
      if (!fadeStart) fadeStart = now;
      // after a resolution change the sky texture is remade; if that ever fails, drop to one pass
      if (twoPass && !skyTarget()) { twoPass = false; gSky = null; g = glStart('nd-' + world.id + (postOk ? 'f' : ''), PD + ND_HEAD + world.frag + ND_MAIN); if (!g) return; }
      // the film finish: if its targets cannot be (re)made, drop back to drawing straight to the screen
      if (postOk && !postTarget()) { postOk = false; build(); if (!g) return; }
      // the sky texture is refreshed every other frame (and at once after a resize or world change)
      if (twoPass && (skyAt < 0 || frames - skyAt >= 2)) {
        gl.useProgram(glProgs['nd-' + world.id + '-sky']);
        for (var cj = 0; cj < 3; cj++) { skRv[cj] = camRv[cj]; skUv[cj] = camUv[cj]; skFv[cj] = camFv[cj]; }
        skK = cam.k * 1.3;
        setUniforms(gSky, now);
        gl.bindFramebuffer(gl.FRAMEBUFFER, sky.fb);
        gSky.draw(now, mus, 0);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.useProgram(glProgs['nd-' + world.id + '-2p' + (postOk ? 'f' : '')]);
        skyAt = frames;
      }
      gl.useProgram(glProgs['nd-' + world.id + (twoPass ? '-2p' : '') + (postOk ? 'f' : '')]);
      if (postOk) { postView(dt); gl.bindFramebuffer(gl.FRAMEBUFFER, post.scene.fb); }
      if (twoPass) { gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, sky.tex); gl.uniform1i(skyLoc, 0); }
      setUniforms(g, now);
      g.draw(now, mus, 0);
      if (postOk) { var fk0 = Math.min(1, (now - fadeStart) / 1600); runPost(now, postOk && fadeStart ? fk0 * fk0 * (3 - 2 * fk0) : 1); }
      frames++;
    }, 60, 20, gov);
    function setUniforms(g, now) {
      g.f('travel', travel);
      g.f('night', nightCur);
      g.f('wRain', wxCur.rain); g.f('wSnow', wxCur.snow); g.f('wFog', wxCur.fog);
      g.f('react', react ? 1 : 0);
      g.f('mids', mus.mid);
      g.f('highs', mus.high);
      g.f('bass', mus.bass);
      g.f('hat', mus.hat);
      g.f('snare', mus.snare);
      g.f('burst', burstAge);
      g.f('drift', drift);
      g.f('flip', flip);
      for (var pj = 0; pj < 4; pj++) { pulseTU[pj] = pulseT[pj]; pulseSU[pj] = pulseS[pj]; }
      g.v4a('pulseT', pulseTU);
      g.v4a('pulseS', pulseSU);
      sendMeteors(g);
      g.f('q', quality);
      // ease the world in from black over 1.6 s when it starts or another world is picked
      var fk = Math.min(1, (now - fadeStart) / 1600);
      g.f('fadeIn', fk * fk * (3 - 2 * fk));
      // a new colour or time of night flows in over about a second instead of jumping
      var ek = Math.min(1, lastDt * 2.2);
      for (var ci = 0; ci < 4; ci++) for (var cj2 = 0; cj2 < 3; cj2++) {
        if (!palCur) break;
        palCur[ci][cj2] += (palette[2 + ci][cj2] - palCur[ci][cj2]) * (g === gSky ? 0 : ek);
      }
      if (!palCur) palCur = [palette[2].slice(), palette[3].slice(), palette[4].slice(), palette[5].slice()];
      if (g !== gSky) nightCur += (nightTarget() - nightCur) * ek;
      g.v3('cA', palCur[0]); g.v3('cB', palCur[1]); g.v3('cC', palCur[2]); g.v3('cD', palCur[3]);
      g.f('boost', cam.boost); g.f('camSus', cam.sus);
      g.v3('camR', camRv); g.v3('camU', camUv); g.v3('camF', camFv); g.f('camK', cam.k);
      g.v3('skR', skRv); g.v3('skU', skUv); g.v3('skF', skFv); g.f('skK', skK);
    }

    XP.cleanupCurrent = function () {
      alive = false;
      clearTimeout(idleTimer);
      layer.removeEventListener('pointerdown', wake);
      layer.classList.remove('nd-idle');
      try { if (gov) gov.save(); } catch (e) {}
      GLX = oldGLX;
      beat = null;
      skyFree(); postFree();
      try { gl.bindFramebuffer(gl.FRAMEBUFFER, null); } catch (e) {}
    };
    XP.ndDebug = function () {
      return { world: world.id, palette: palette[0], time: timeOfNight[0], speed: speed[0], react: react,
        travel: travel, frames: frames, gl: !!g, quality: quality, glx: GLX, governor: gov ? gov.stats() : null, fade: fadeStart ? Math.min(1, (lastNow - fadeStart) / 1600) : 0,
        idle: layer.classList.contains('nd-idle'), controls: !!ui.parentNode, beat: !!beat, twoPass: twoPass, film: postOk, skyAt: skyAt, size: glc ? [glc.width, glc.height] : null,
        music: { live: mus.live, kick: mus.k, bass: mus.bass, mid: mus.mid, high: mus.high, hat: mus.hat, snare: mus.snare, energy: mus.e },
        weather: { pick: weatherSel[0], rain: wxCur.rain, snow: wxCur.snow, fog: wxCur.fog, flash: flash }, night: nightCur, nightTarget: nightTarget(),
        pulses: pulseT.slice(), burst: burstAge, cam: { yaw: cam.yaw, roll: cam.roll, sus: cam.sus, zoom: cam.k, boost: cam.boost, build: cam.build }, drift: drift, shower: shower, meteors: mets.filter(Boolean).length, metLog: metLog.slice(), analyser: !!NM };
    };
  }

  // LIQUID DREAMS X: its engine is in liquidx.js with its own canvas, loaded the first time it is opened.
  // It replaced the original Liquid Dreams, whose five kept scenes now live there as worlds.
  function liquidX() {
    function begin() {
      if (running !== 'liquidx' || !window.LDX || LDX.running()) return;
      if (!LDX.start({ layer: layer, A: A, pref: N.pref, music: window.NXV })) { text('xpMid', 'Liquid Dreams X needs WebGL graphics'); return; }
      cv.style.visibility = 'hidden';
      XP.cleanupCurrent = function () { try { LDX.stop(); } catch (e) {} cv.style.visibility = ''; };
    }
    if (window.LDX) return begin();
    var sc = document.createElement('script'); sc.src = 'liquidx.js'; sc.onload = begin; document.body.appendChild(sc);
  }
  function isVisual(name) { return !!(window.NXV && NXV.order.indexOf(name) >= 0); }
  var XP = window.XP = {
    redraw: glRedraw,
    active: false,
    current: null,
    cleanupCurrent: null,
    onMeter: null,
    Packs: { schemaVersion: 1, validate: validateWorldPack, install: installWorldPack, list: listWorldPacks, asset: openWorldPackAsset, remove: removeWorldPack },
    // The six Visuals themes live in visuals.js (window.NXV), with their own 3D renderer.
    visuals: window.NXV ? NXV.order.slice() : [],
    previews: function (cb) { if (window.NXV) NXV.previews(cb); else cb({}); },
    // Switch between the five visuals without leaving Visuals: the last frame dissolves over the new one.
    switchTo: function (name) { if (!isVisual(name)) return; NXV.snapshot(); XP.open(name); },
    open: function (name, opts) {
      if (name === 'liquiddreams') name = 'liquidx';   // the old name (saved layouts, voice) opens Liquid Dreams X
      var known = isVisual(name) || ({ webcams: 1, clockface: 1, lyrics: 1, nightdrive: 1, liquidx: 1 })[name];
      if (!known) return false;
      XP.close(true);
      layer.classList.remove('hidden');
      layer.classList.toggle('night-drive', name === 'nightdrive');
      layer.classList.remove('nd-idle');
      $('xpClose').style.display = '';
      size();
      XP.active = true;
      XP.current = name;
      running = name;
      GLX = 1.25;
      resetAtmosphere(name);
      text('xpTop'); text('xpMid'); text('xpBottom');
      $('xpMid').style.color = '#fff'; $('xpMid').style.top = ''; $('xpMid').style.transform = '';
      if (isVisual(name)) { cv.style.visibility = 'hidden'; if (!NXV.start(name, opts)) { cv.style.visibility = ''; text('xpMid', 'This screen needs WebGL graphics for Visuals'); } return true; }
      ({ webcams: webcams, clockface: clockface, lyrics: lyrics, nightdrive: nightDrive, liquidx: liquidX })[name]();
      return true;
    },
    close: function (quiet) {
      running = null;
      if (XP.cleanupCurrent) { XP.cleanupCurrent(); XP.cleanupCurrent = null; }
      if (window.NXV) NXV.stop(quiet);
      glStop();
      if (atmosphereCtx) atmosphereCtx.clearRect(0, 0, atmosphereCanvas.width, atmosphereCanvas.height);
      atmosphereParticles = []; atmosphereProfile = null;
      xpDom.forEach(function (d) { if (d.parentNode) d.parentNode.removeChild(d); }); xpDom = [];
      cancelAnimationFrame(raf);
      timers.forEach(function (t) { clearTimeout(t); clearInterval(t); });
      timers = [];
      XP.onMeter = null;
      try { if (A) { if (A.meterDetail) A.meterDetail(false); A.meter(false); } } catch (e) {}
      if (XP.active && !quiet) N.stopTalking();
      XP.active = false;
      XP.current = null;
      // Leaving Visuals entirely releases the shader programs, head mesh and render buffer.
      layer.classList.remove('liquid-dreams');
      layer.classList.remove('night-drive'); layer.classList.remove('nd-idle');
      delete XP.ndDebug;
      $('xpClose').style.display = '';
      layer.classList.add('hidden');
      layer.onclick = null;
    }
  };
  $('xpClose').addEventListener('click', function (e) { e.stopPropagation(); XP.close(); if (window.onXpUserClose) window.onXpUserClose(); });
  window.addEventListener('resize', function () { if (XP.active) size(); });


  // ==================================================================
  // MUSIC VISUALS (all silent, all react to the music)
  // ==================================================================
  // Shared beat input: B.e = energy (0-1), B.k = kick (bass hit, 0-1), B.hit = true on the frame a kick lands.
  // If no music signal is coming in, it falls back to a steady 120 BPM so visuals never sit still.
  function beatTracker(opts) {
    var quiet = !!(opts && opts.quiet);
    // Music playing  -> energy + kicks follow the real beat.
    // No music       -> everything eases to calm (no fake beat, no pulsing, no flashes).
    var B = window.BEAT, b = { e: 0, k: 0, mid: 0, high: 0, bass: 0, level: 0, hit: false, live: false, lastKicks: B ? B.kicks : 0, lastHit: 0, musicAt: 0 };
    XP.onMeter = function () {};
    try { if (A) A.meter(true); } catch (e) {}
    var musicOn = !A, nextCheck = 0;
    b.tick = function (now) {
      now = now || performance.now();
      if (B) B.tick();
      if (A && now > nextCheck) { nextCheck = now + 1000; try { musicOn = !!A.isMusicActive(); } catch (e) { musicOn = true; } }
      var live = !!(B && Date.now() - B.live < 1500 && musicOn);
      b.live = live;
      if (live) {
        b.e += ((B.e || 0) - b.e) * .18;
        b.k = B.k || 0;
        b.mid += ((B.mid || 0) - b.mid) * .22; b.high += ((B.high || 0) - b.high) * .24;
        // Absolute bands (not peak-relative like e): a quiet, unvarying passage stays quiet here
        // instead of drifting up once the recent peak has had time to decay away.
        b.bass += ((B.bass || 0) - b.bass) * .3; b.level += ((B.level || 0) - b.level) * .22;
        var fresh = B.kicks !== b.lastKicks; b.lastKicks = B.kicks;
        b.hit = fresh && now - b.lastHit > 230; if (b.hit) b.lastHit = now;
        // THE DROP: the music was quiet/building, then slams in
        b.slow = (b.slow === undefined ? b.e : b.slow + (b.e - b.slow) * .012);
        b.drop = b.hit && b.k > .8 && b.e > .45 && b.e > b.slow * 1.9 && now - (b.lastDrop || 0) > 9000;
        if (b.drop) { b.lastDrop = now; if (!quiet) dropFlash(); }
      } else {
        b.e *= .9; b.k *= .8; b.mid *= .85; b.high *= .85; b.bass *= .85; b.level *= .9; b.hit = false; b.drop = false; if (B) b.lastKicks = B.kicks;
      }
      return Math.max(b.e * .8, b.k);
    };
    return b;
  }

  function dropFlash() {
    var d = $('xpDrop'); if (!d) { d = document.createElement('div'); d.id = 'xpDrop'; layer.appendChild(d); }
    d.style.transition = 'none'; d.style.opacity = .55; d.style.transform = 'scale(1)';
    void d.offsetWidth; d.style.transition = 'opacity .9s ease-out, transform .9s ease-out'; d.style.opacity = 0; d.style.transform = 'scale(1.6)';
  }






  // Colour that changes with the music: every beat moves to a new colour and glides there smoothly.
  function beatHue(start, step) {
    var h = { cur: start || 200, target: start || 200, step: step || 70 };
    h.tick = function (hit) {
      if (hit) h.target = (h.target + h.step * (.7 + Math.random() * .6)) % 360;
      var d = ((h.target - h.cur + 540) % 360) - 180;
      h.cur = (h.cur + d * .1 + 360) % 360;
      return h.cur;
    };
    return h;
  }









  // ==================================================================
  // GRAPHICS-CHIP VISUALS (sharp, smooth, music-synced)
  // ==================================================================







  // ==================================================================
  // WEBCAM WALL — nine live cameras from around the world, security-room style
  // ==================================================================
  var imgCbs = {}, imgSeq = 0;
  Nexus._img = function (id, data) { var cb = imgCbs[id]; delete imgCbs[id]; if (cb) cb(data); };
  function loadImg(url, cb) {
    var bust = url + (url.indexOf('?') < 0 ? '?' : '&') + 't=' + Math.floor(Date.now() / 30000);
    if (A && A.fetchImage) { var id = 'i' + (++imgSeq); imgCbs[id] = cb; A.fetchImage(id, bust, 'https://www.skylinewebcams.com/'); }
    else { var im = new Image(); im.onload = function () { cb(bust); }; im.onerror = function () { cb(''); }; im.src = bust; }
  }
  var CAMS = [
    ['TOKYO · SHIBUYA', 1825, 'japan/kanto/tokyo/tokyo-shibuya-scramble-crossing', 'Asia/Tokyo'],
    ['TOKYO · KABUKICHO', 2999, 'japan/kanto/tokyo/shinjuku-kabukicho', 'Asia/Tokyo'],
    ['LAS VEGAS · FREMONT ST', 5925, 'united-states/nevada/las-vegas/fremont-street', 'America/Los_Angeles'],
    ['LOS ANGELES · VENICE BEACH', 2806, 'united-states/california/los-angeles/venice-beach', 'America/Los_Angeles'],
    ['HOLLYWOOD BLVD', 6233, 'united-states/california/los-angeles/hollywood-boulevard', 'America/Los_Angeles'],
    ['ST. MAARTEN · MAHO BEACH', 4682, 'sint-maarten/saint-martin/simpson-bay/maho-beach', 'America/Lower_Princes'],
    ['FINLAND · NORTHERN LIGHTS', 5226, 'finland/lapland/rovaniemi/northern-lights', 'Europe/Helsinki'],
    ['ICELAND · NORTHERN LIGHTS', 2698, 'iceland/sueurland/blaskogabygge/apavatn-northern-lights', 'Atlantic/Reykjavik'],
    ['HAWAII · KILAUEA VOLCANO', 3842, 'united-states/hawaii/pahoa/kilauea-volcano', 'Pacific/Honolulu'],
    ['MEXICO · POPOCATEPETL VOLCANO', 5827, 'mexico/puebla/san-pedro-benito-juarez/popocatepetl', 'America/Mexico_City'],
    ['KENYA · MASAI MARA', 4905, 'kenya/rift-valley-province/nakuru/masai-mara', 'Africa/Nairobi'],
    ['JAPAN · MOUNT FUJI', 1871, 'japan/yamanashi-prefecture/fujikawaguchiko/mount-fuji', 'Asia/Tokyo'],
    ['TOKYO TOWER', 1855, 'japan/kanto/tokyo/tokyo-tower', 'Asia/Tokyo'],
    ['SEOUL · HONGDAE', 5817, 'south-korea/seoul-capital/seoul/hongdae', 'Asia/Seoul'],
    ['BANGKOK · SUKHUMVIT', 5185, 'thailand/central-thailand/bangkok/sukhumvit', 'Asia/Bangkok'],
    ['DUBLIN · TEMPLE BAR', 4883, 'ireland/leinster/dublin/temple-bar', 'Europe/Dublin'],
    ['LONDON · ABBEY ROAD', 1207, 'united-kingdom/england/london/london-abbey-road', 'Europe/London'],
    ['RIO · COPACABANA', 604, 'brasil/rio-de-janeiro/rio-de-janeiro/copacabana-beach', 'America/Sao_Paulo'],
    ['MIAMI · COLLINS AVE', 5499, 'united-states/florida/miami/collins-avenue', 'America/New_York'],
    ['NEW YORK · MANHATTAN', 545, 'united-states/new-york/new-york/new-york-manhattan', 'America/New_York'],
    ['TEXAS · SPACEX STARSHIP', 2286, 'united-states/texas/south-padre-island/spacex-starship-launch-facility', 'America/Chicago'],
    ['VANCOUVER', 5590, 'canada/british-columbia/vancouver/panorama', 'America/Vancouver'],
    ['CALGARY', 2063, 'canada/alberta/calgary/calgary-skyline', 'America/Edmonton'],
    ['REVELSTOKE · RAILWAY', 2372, 'canada/british-columbia/revelstoke/railfan', 'America/Vancouver'],
    ['TOFINO · LONG BEACH', 2402, 'canada/british-columbia/tofino/long-beach', 'America/Vancouver'],
    ['SYDNEY', 4885, 'australia/new-south-wales/sydney/panorama', 'Australia/Sydney'],
    ['AMSTERDAM · DAM SQUARE', 1794, 'netherlands/north-holland/amsterdam/amsterdam-dam-square', 'Europe/Amsterdam'],
    ['VATICAN · ST. PETER\'S', 1814, 'citta-del-vaticano/citta-del-vaticano/citta-del-vaticano/vaticano-piazza-san-pietro', 'Europe/Rome'],
    ['ISTANBUL · GOLDEN HORN', 5209, 'turkey/marmara/istanbul/golden-horn', 'Europe/Istanbul'],
    ['OSAKA · SHINSAIBASHI', 5964, 'japan/kansai/osaka/shinsaibashi', 'Asia/Tokyo'],
    ['SINGAPORE', 1263, 'republic-of-singapore/singapore/singapore/singapore', 'Asia/Singapore'],
    ['CHICAGO · SKYDECK', 5104, 'united-states/illinois/chicago/skydeck', 'America/Chicago']
  ];
  function camTime(tz) { try { return new Date().toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: tz }); } catch (e) { return ''; } }
  function webcams() {
    cv.style.visibility = 'hidden';
    var wrap = document.createElement('div'); wrap.id = 'camwall'; layer.appendChild(wrap);
    xpDom.push(wrap);
    var pick = [];
    function shuffle() { var pool = CAMS.slice(); pick = []; while (pick.length < 9) pick.push(pool.splice(Math.random() * pool.length | 0, 1)[0]); }
    function tileHtml(c, i) {
      return '<div class="cam" data-i="' + i + '"><div class="camimg"></div><div class="camlost">SIGNAL LOST</div>' +
        '<div class="camlab"><span class="rec">●</span> CAM ' + ('0' + (i + 1)).slice(-2) + ' · ' + c[0] + '</div><div class="camtime"></div></div>';
    }
    function setImg(el, data) {
      var im = el.querySelector('.camimg'), lost = el.querySelector('.camlost');
      if (data) { im.style.backgroundImage = 'url("' + data + '")'; im.style.opacity = 1; lost.style.display = 'none'; }
      else if (!im.style.backgroundImage) lost.style.display = 'flex';
    }
    function refreshWall() {
      Array.prototype.forEach.call(wrap.querySelectorAll('.cam'), function (el) {
        var c = pick[+el.getAttribute('data-i')];
        loadImg('https://cdn.skylinewebcams.com/live' + c[1] + '.jpg', function (d) { if (el.parentNode) setImg(el, d); });
      });
    }
    function tickTimes() { Array.prototype.forEach.call(wrap.querySelectorAll('.cam'), function (el) { var c = pick[+el.getAttribute('data-i')]; if (c) el.querySelector('.camtime').textContent = camTime(c[3]); }); var big = wrap.querySelector('.bigtime'); if (big && wrap.bigCam) big.textContent = camTime(wrap.bigCam[3]); }
    function showWall() {
      wrap.bigCam = null;
      wrap.innerHTML = '<div class="camgrid">' + pick.map(tileHtml).join('') + '</div>' +
        '<div class="cambar"><span class="cambtn" id="camShuffle">⟳ NEW CAMERAS</span><span class="camnote">TAP A CAMERA TO GO FULL SCREEN</span></div>';
      Array.prototype.forEach.call(wrap.querySelectorAll('.cam'), function (el) { el.onclick = function (e) { e.stopPropagation(); showOne(pick[+el.getAttribute('data-i')]); }; });
      $('camShuffle').onclick = function (e) { e.stopPropagation(); shuffle(); showWall(); };
      refreshWall(); tickTimes();
    }
    function showOne(c) {
      wrap.bigCam = c;
      wrap.innerHTML = '<div class="cambig"><div class="camimg"></div><div class="camlost">CONNECTING…</div>' +
        '<div class="camlab big"><span class="rec">●</span> LIVE · ' + c[0] + ' · <span class="bigtime"></span></div></div>' +
        '<div class="cambar"><span class="cambtn" id="camBack">◀ ALL CAMERAS</span><span class="cambtn go" id="camLive">▶ LIVE VIDEO</span></div>';
      var el = wrap.querySelector('.cambig');
      function load() { loadImg('https://cdn.skylinewebcams.com/live' + c[1] + '.jpg', function (d) { if (el.parentNode) setImg(el, d); }); }
      load(); wrap.bigTimer = load;
      $('camBack').onclick = function (e) { e.stopPropagation(); showWall(); };
      $('camLive').onclick = function (e) { e.stopPropagation(); var ok = A && A.openUrl && A.openUrl('https://www.skylinewebcams.com/en/webcam/' + c[2] + '.html'); if (!ok) { try { A && A.toast('No web browser on the box to play live video'); } catch (er) {} } };
      tickTimes();
    }
    shuffle(); showWall();
    text('xpTop', 'NEXUS SURVEILLANCE NETWORK · LIVE FEEDS');
    every(function () { if (wrap.bigCam) { if (wrap.bigTimer) wrap.bigTimer(); } }, 6000);
    every(function () { if (!wrap.bigCam) refreshWall(); }, 45000);
    every(tickTimes, 15000);
  }


















  // ---------------- CLOCK: four faces, tap to change ----------------
  // Drawn by the browser itself (text and vector shapes at the screen's own resolution), not on the
  // low-resolution drawing canvas the old clock used, so every edge is sharp on any screen. Faces:
  //   HORIZON      a large thin-weight time over a hairline that fills across each minute
  //   CHRONOGRAPH  an analogue watch: brushed dial, applied indices, faceted hands, sweeping seconds
  //   ORBIT        three fine rings (hours, minutes, seconds) round the time
  //   EDITORIAL    the time in words, set like a magazine title
  // The accent colour follows the time of day, the time is the corrected local time (not the box's own
  // clock, which can be wrong), and the whole face drifts a few pixels each minute so nothing burns in
  // when it runs as the screensaver.
  function clockface() {
    var STY = ['HORIZON', 'CHRONOGRAPH', 'ORBIT', 'EDITORIAL'], si = Math.max(0, STY.indexOf(N.pref ? N.pref('clockStyle') : ''));
    var DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'], MON = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
    var NS = 'http://www.w3.org/2000/svg';
    function save() { try { if (A) A.setPref('clockStyle', STY[si]); else localStorage.setItem('p_clockStyle', STY[si]); } catch (e) {} }
    function nowParts() {
      var off = parseInt(N.pref ? N.pref('utcoff') : '', 10), ms = Date.now(), d;
      if (isNaN(off)) { d = new Date(ms); return { h: d.getHours(), m: d.getMinutes(), s: d.getSeconds() + d.getMilliseconds() / 1000, dow: d.getDay(), day: d.getDate(), mon: d.getMonth() }; }
      d = new Date(ms + off * 1000);
      return { h: d.getUTCHours(), m: d.getUTCMinutes(), s: d.getUTCSeconds() + d.getUTCMilliseconds() / 1000, dow: d.getUTCDay(), day: d.getUTCDate(), mon: d.getUTCMonth() };
    }
    function wx() { var w = N.weather ? N.weather() : null; return w && w.temp !== undefined && w.temp !== null && w.temp !== '' ? { temp: w.temp + '°', desc: String(w.desc || '') } : null; }
    function words(h, m) {
      var n = ['twelve', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven'], r = Math.round(m / 5) * 5, hh = h % 12;
      if (r === 60) { r = 0; hh = (hh + 1) % 12; }
      var mins = { 0: '', 5: 'five past', 10: 'ten past', 15: 'quarter past', 20: 'twenty past', 25: 'twenty-five past', 30: 'half past', 35: 'twenty-five to', 40: 'twenty to', 45: 'quarter to', 50: 'ten to', 55: 'five to' }[r];
      if (r > 30) hh = (hh + 1) % 12;
      return { lead: r === 0 ? 'it\u2019s' : mins, hour: n[hh], tail: r === 0 ? 'o\u2019clock' : '' };
    }
    // the accent follows the day: amber at dawn, clear blue by day, rose at dusk, indigo at night
    function accent(h) {
      var K = [[0, 232], [5, 250], [7, 34], [10, 205], [16, 212], [19, 332], [21, 268], [24, 232]], i = 0;
      while (i < K.length - 2 && h >= K[i + 1][0]) i++;
      var a = K[i], b = K[i + 1], k = (h - a[0]) / (b[0] - a[0]), d = ((b[1] - a[1] + 540) % 360) - 180;
      return (a[1] + d * k + 360) % 360;
    }

    // ---- the chronograph dial (vector) ----
    function dialSvg() {
      var s = '<svg class="nxc-dial" viewBox="0 0 400 400" aria-hidden="true"><defs>' +
        '<linearGradient id="nxcBezel" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f4f6fa"/><stop offset=".28" stop-color="#8b93a3"/><stop offset=".5" stop-color="#e9edf3"/><stop offset=".74" stop-color="#5d6575"/><stop offset="1" stop-color="#c9cfda"/></linearGradient>' +
        '<linearGradient id="nxcBezelIn" x1="1" y1="1" x2="0" y2="0"><stop offset="0" stop-color="#dfe4ec"/><stop offset=".5" stop-color="#4a5160"/><stop offset="1" stop-color="#aab1bf"/></linearGradient>' +
        '<radialGradient id="nxcFace" cx=".36" cy=".3" r=".9"><stop offset="0" stop-color="#22304f"/><stop offset=".55" stop-color="#0d1426"/><stop offset="1" stop-color="#05070f"/></radialGradient>' +
        '<linearGradient id="nxcIdx" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#ffffff"/><stop offset=".5" stop-color="#c3cad6"/><stop offset=".5" stop-color="#eef1f6"/><stop offset="1" stop-color="#8f97a6"/></linearGradient>' +
        '</defs>' +
        '<circle cx="200" cy="200" r="197" fill="url(#nxcBezel)"/><circle cx="200" cy="200" r="186" fill="url(#nxcBezelIn)"/><circle cx="200" cy="200" r="181" fill="#03050a"/>' +
        '<circle cx="200" cy="200" r="179" fill="url(#nxcFace)"/>' +
        '<circle cx="200" cy="200" r="120" fill="none" stroke="#fff" stroke-opacity=".045" stroke-width="1"/><circle cx="200" cy="200" r="64" fill="none" stroke="#fff" stroke-opacity=".04" stroke-width="1"/>';
      for (var k = 0; k < 60; k++) {
        var big = k % 5 === 0;
        if (!big) s += '<line x1="200" y1="27" x2="200" y2="35" stroke="#dfe6f5" stroke-opacity=".5" stroke-width="1.1" transform="rotate(' + k * 6 + ' 200 200)"/>';
        else if (k === 0) s += '<g transform="rotate(0 200 200)"><rect x="189.5" y="27" width="8" height="34" rx="1.5" fill="url(#nxcIdx)"/><rect x="202.5" y="27" width="8" height="34" rx="1.5" fill="url(#nxcIdx)"/></g>';
        else if (k !== 15) s += '<rect x="196" y="27" width="8" height="' + (k % 15 === 0 ? 34 : 24) + '" rx="1.5" fill="url(#nxcIdx)" transform="rotate(' + k * 6 + ' 200 200)"/>';
        if (big) s += '<circle cx="200" cy="20.5" r="1.9" class="nxc-lume" transform="rotate(' + k * 6 + ' 200 200)"/>';
      }
      s += '<text x="200" y="128" class="nxc-brand">NEXUS</text><text x="200" y="145" class="nxc-sub">AUTOMATIC</text>' +
        '<rect x="318" y="186" width="44" height="28" rx="3" fill="#f3f5f9"/><rect x="318" y="186" width="44" height="28" rx="3" fill="none" stroke="#8f97a6" stroke-width="1.4"/><text x="340" y="207" class="nxc-date" data-c="dnum"></text>' +
        '<text x="200" y="282" class="nxc-day" data-c="dow3"></text>' +
        '</svg>';
      // The hands are separate layers over the dial, turned with a CSS transform: the graphics chip just
      // rotates a finished picture, so the dial (gradients, indices, lettering) is painted once and never
      // again. Each hand is a pair of facets (a lit side and a shaded side) over a soft offset shadow.
      function layer(key, inner) { return '<svg class="nxc-hand" viewBox="0 0 400 400" aria-hidden="true" data-c="' + key + '">' + inner + '</svg>'; }
      s += layer('hh', '<polygon points="196,214 200,92 204,214 200,226" fill="#000" opacity=".4" transform="translate(3 5)"/><polygon points="200,226 193.5,200 200,92" fill="#f7f9fc"/><polygon points="200,226 206.5,200 200,92" fill="#aab2c0"/>') +
        layer('mh', '<polygon points="197,216 200,44 203,216 200,230" fill="#000" opacity=".4" transform="translate(3 6)"/><polygon points="200,230 195,200 200,44" fill="#f7f9fc"/><polygon points="200,230 205,200 200,44" fill="#aab2c0"/>') +
        layer('sh', '<line x1="200" y1="246" x2="200" y2="30" stroke="#000" stroke-opacity=".35" stroke-width="1.6" transform="translate(3 7)"/><line x1="200" y1="246" x2="200" y2="30" class="nxc-sec" stroke-width="1.6"/><rect x="197.2" y="218" width="5.6" height="28" rx="2.8" class="nxc-secfill"/><circle cx="200" cy="62" r="3.4" class="nxc-secfill"/>') +
        '<svg class="nxc-cap" viewBox="0 0 400 400" aria-hidden="true"><defs><linearGradient id="nxcGlass" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".13"/><stop offset=".45" stop-color="#fff" stop-opacity="0"/></linearGradient></defs>' +
        '<circle cx="200" cy="200" r="7" fill="#e9edf3"/><circle cx="200" cy="200" r="3" class="nxc-secfill"/><circle cx="200" cy="200" r="179" fill="url(#nxcGlass)"/></svg>';
      return '<div class="nxc-dialbox">' + s + '</div>';
    }
    function ringSvg() {
      var R = [[176, 3], [158, 5], [136, 8]], s = '<svg class="nxc-rings" viewBox="0 0 400 400" aria-hidden="true">', heads = '';
      for (var k = 0; k < 60; k++) s += '<line x1="200" y1="6" x2="200" y2="' + (k % 5 === 0 ? 14 : 10) + '" stroke="#fff" stroke-opacity="' + (k % 5 === 0 ? .5 : .2) + '" stroke-width="1" transform="rotate(' + k * 6 + ' 200 200)"/>';
      R.forEach(function (r, i) {
        var c = (2 * Math.PI * r[0]).toFixed(2);
        // the glow is a wider, fainter copy of the arc (a plain stroke: no blur filter to recompute)
        s += '<circle cx="200" cy="200" r="' + r[0] + '" fill="none" stroke="#fff" stroke-opacity=".07" stroke-width="' + r[1] + '"/>' +
          '<circle cx="200" cy="200" r="' + r[0] + '" fill="none" class="nxc-arc nxc-arc' + i + ' nxc-arcglow" stroke-width="' + (r[1] + 7) + '" stroke-linecap="round" stroke-dasharray="' + c + '" stroke-dashoffset="' + c + '" transform="rotate(-90 200 200)" data-c="glow' + i + '"/>' +
          '<circle cx="200" cy="200" r="' + r[0] + '" fill="none" class="nxc-arc nxc-arc' + i + '" stroke-width="' + r[1] + '" stroke-linecap="round" stroke-dasharray="' + c + '" stroke-dashoffset="' + c + '" transform="rotate(-90 200 200)" data-c="arc' + i + '" data-len="' + c + '"/>';
        heads += '<svg class="nxc-hand" viewBox="0 0 400 400" aria-hidden="true" data-c="head' + i + '"><circle cx="200" cy="' + (200 - r[0]) + '" r="' + (r[1] * .5 + 6) + '" fill="#fff" opacity=".16"/><circle cx="200" cy="' + (200 - r[0]) + '" r="' + (r[1] * .5 + 2.2) + '" fill="#fff"/></svg>';
      });
      return s + '</svg>' + heads;
    }

    var root = document.createElement('div'); root.className = 'nx-clock'; root.setAttribute('role', 'img');
    root.innerHTML =
      '<div class="nxc-bg"><i></i><i></i><i></i></div><div class="nxc-vig"></div>' +
      '<div class="nxc-stage">' +
      '<section class="nxc-face nxc-horizon"><div class="nxc-time"><span data-c="hm"></span><sup data-c="ap"></sup></div>' +
      '<div class="nxc-line" data-c="line"><i data-c="fill"></i><b data-c="dot"></b></div>' +
      '<div class="nxc-meta"><span data-c="date"></span><span class="nxc-sep nxc-wsep"></span><span data-c="wx"></span></div></section>' +
      '<section class="nxc-face nxc-chrono"><div class="nxc-col nxc-left"><div class="nxc-big" data-c="dow"></div><div class="nxc-small" data-c="date2"></div></div>' + dialSvg() +
      '<div class="nxc-col nxc-right"><div class="nxc-big" data-c="temp"></div><div class="nxc-small" data-c="desc"></div></div></section>' +
      '<section class="nxc-face nxc-orbit"><div class="nxc-ringbox">' + ringSvg() + '<div class="nxc-core"><div class="nxc-time"><span data-c="hm2"></span></div><div class="nxc-ap" data-c="ap2"></div></div></div>' +
      '<div class="nxc-meta"><span data-c="date3"></span><span class="nxc-sep nxc-wsep"></span><span data-c="wx3"></span></div></section>' +
      '<section class="nxc-face nxc-editorial"><div class="nxc-lead" data-c="lead"></div><div class="nxc-hour" data-c="hour"></div><div class="nxc-tail" data-c="tail"></div>' +
      '<div class="nxc-meta"><span data-c="hm4"></span><span class="nxc-sep"></span><span data-c="date4"></span><span class="nxc-sep nxc-wsep"></span><span data-c="wx4"></span></div></section>' +
      '</div><div class="nxc-hint" data-c="hint"></div>';
    layer.appendChild(root); xpDom.push(root);
    var el = {}; Array.prototype.forEach.call(root.querySelectorAll('[data-c]'), function (n) { el[n.getAttribute('data-c')] = n; });
    var shown = {};
    function put(k, v) { if (shown[k] !== v && el[k]) { shown[k] = v; el[k].textContent = v; } }
    var hintTimer = 0;
    function hint() {
      put('hint', N.saver && N.saver() ? 'Tap to go back' : STY[si].charAt(0) + STY[si].slice(1).toLowerCase() + '  ·  tap for another face');
      root.classList.add('nxc-hinting'); clearTimeout(hintTimer); hintTimer = later(function () { root.classList.remove('nxc-hinting'); }, 3200);
    }
    function face() { root.setAttribute('data-face', STY[si].toLowerCase()); arcAt = 0; hint(); }
    layer.onclick = function (e) {
      if (e.target.closest && e.target.closest('#xpClose,#xpNext')) return;
      if (N.saver && N.saver()) { N.saverOff(); XP.close(); return; }
      si = (si + 1) % STY.length; save(); face();
    };
    text('xpTop', ''); text('xpBottom', '');
    face();

    // What moves every frame is moved with CSS transforms only (hands, ring heads, the minute line and its
    // dot): the graphics chip slides finished layers and nothing is repainted. The ring arcs do have to be
    // repainted to grow, so they are redrawn five times a second, which the eye cannot tell from thirty.
    var lastSec = -1, lastMin = -1, lineW = 0, arcAt = 0;
    function rot(n, deg) { if (n) n.style.transform = 'rotate(' + deg.toFixed(2) + 'deg)'; }
    function arc(i, frac) {
      var a = el['arc' + i], g = el['glow' + i]; if (!a) return;
      var off = (a.getAttribute('data-len') * (1 - Math.max(.0001, frac))).toFixed(2);
      a.setAttribute('stroke-dashoffset', off); if (g) g.setAttribute('stroke-dashoffset', off);
    }
    loop(function (now) {
      var t = nowParts(), st = STY[si], whole = Math.floor(t.s);
      if (st === 'CHRONOGRAPH') { rot(el.sh, t.s * 6); rot(el.mh, (t.m + t.s / 60) * 6); rot(el.hh, ((t.h % 12) + t.m / 60 + t.s / 3600) * 30); }
      else if (st === 'ORBIT') {
        var fs = t.s / 60, fm = (t.m + t.s / 60) / 60, fh = ((t.h % 12) + t.m / 60) / 12;
        rot(el.head0, fs * 360); rot(el.head1, fm * 360); rot(el.head2, fh * 360);
        if (now - arcAt > 200 || now < arcAt) { arcAt = now; arc(0, fs); arc(1, fm); arc(2, fh); }
      }
      else if (st === 'HORIZON') {
        var f = t.s / 60;
        if (!lineW || whole !== lastSec) lineW = el.line ? el.line.clientWidth : 0;
        if (el.fill) el.fill.style.transform = 'scaleX(' + f.toFixed(4) + ')'; if (el.dot) el.dot.style.transform = 'translate3d(' + (f * lineW).toFixed(1) + 'px,0,0)';
      }
      if (whole === lastSec) return; lastSec = whole;
      // everything written is refreshed once a second, and only when it has changed
      var h12 = t.h % 12 || 12, hm = h12 + ':' + (t.m < 10 ? '0' : '') + t.m, ap = t.h < 12 ? 'AM' : 'PM';
      var date = DAYS[t.dow] + ', ' + MON[t.mon] + ' ' + t.day, w = wx(), wline = w ? w.temp + (w.desc ? '  ' + w.desc : '') : '';
      put('hm', hm); put('ap', ap); put('hm2', hm); put('ap2', ap); put('hm4', hm + ' ' + ap);
      put('date', date); put('date3', date); put('date4', date); put('wx', wline); put('wx3', wline); put('wx4', wline);
      put('dow', DAYS[t.dow]); put('date2', MON[t.mon] + ' ' + t.day); put('temp', w ? w.temp : ''); put('desc', w ? w.desc : '');
      put('dnum', String(t.day)); put('dow3', DAYS[t.dow].slice(0, 3).toUpperCase());
      var wd = words(t.h, t.m); put('lead', wd.lead); put('hour', wd.hour); put('tail', wd.tail);
      root.classList.toggle('nxc-nowx', !w);
      if (t.m !== lastMin) {
        lastMin = t.m;
        root.style.setProperty('--nxc-h', accent(t.h + t.m / 60).toFixed(1));
        // screensaver care: a slow wander of a few pixels, a new spot each minute
        var k = t.h * 60 + t.m;
        root.style.setProperty('--nxc-dx', (Math.sin(k * .7) * 10).toFixed(1) + 'px'); root.style.setProperty('--nxc-dy', (Math.cos(k * .53) * 7).toFixed(1) + 'px');
      }
    }, 30, 30);
  }

  // ---------------- LIVE LYRICS: the words of the song that's playing, in time with the music ----------------
  function lyrics() {
    var b = beatTracker(), hue = beatHue(260, 40), cur = '', lines = null, plain = null, status = 'Play a song and the words show up here',
      basePos = 0, posAt = performance.now(), playing = true, dur = 0, title = '', artist = '', hasPos = false;
    function parse(lrc) { var out = []; String(lrc).split('\n').forEach(function (l) { var m = /^\[(\d+):(\d+(?:\.\d+)?)\](.*)$/.exec(l.trim()); if (m) out.push([(+m[1]) * 60 + parseFloat(m[2]), m[3].trim() || '♪']); }); return out; }
    function use(j, key) {
      if (cur !== key) return true;
      if (j && j.syncedLyrics) { lines = parse(j.syncedLyrics); status = ''; return true; }
      if (j && j.plainLyrics) { plain = j.plainLyrics.split('\n').filter(function (x) { return x.trim(); }); status = ''; return true; }
      if (j && j.instrumental) { status = '♪ INSTRUMENTAL ♪'; return true; }
      return false;
    }
    function check() {
      var np = {}; try { np = JSON.parse(A ? A.nowPlaying() : '{}'); } catch (e) {}
      if (!A) { status = 'Lyrics work on the box when a song is playing'; return; }
      if (np.access === false) { status = 'Turn on Settings → ALLOW NEXUS TO SEE WHAT\'S PLAYING'; return; }
      var t = np.title && np.title !== 'null' ? np.title : '', ar = np.artist && np.artist !== 'null' ? np.artist : '';
      if (typeof np.pos === 'number' && np.pos >= 0) { basePos = np.pos / 1000; posAt = performance.now(); hasPos = true; }
      playing = np.playing !== false; if (np.dur > 0) dur = np.dur / 1000;
      if (!t) { if (!cur) status = 'Play a song and the words show up here'; return; }
      var key = t + '|' + ar; if (key === cur) return;
      cur = key; title = t; artist = ar; lines = null; plain = null; status = 'Finding the words…';
      if (!hasPos) { basePos = 0; posAt = performance.now(); }
      var clean = t.replace(/\s*[\(\[][^\)\]]*[\)\]]/g, '').replace(/\s+-\s+.*$/, '').trim();
      N.http('GET', 'https://lrclib.net/api/get?artist_name=' + encodeURIComponent(ar) + '&track_name=' + encodeURIComponent(clean)).then(function (r) {
        var j = null; try { j = JSON.parse(r.text); } catch (e) {}
        if (r.status === 200 && use(j, key)) return;
        return N.http('GET', 'https://lrclib.net/api/search?q=' + encodeURIComponent(ar + ' ' + clean)).then(function (r2) {
          var arr = []; try { arr = JSON.parse(r2.text) || []; } catch (e) {}
          var best = null; for (var i = 0; i < arr.length; i++) { if (arr[i].syncedLyrics) { best = arr[i]; break; } if (!best && arr[i].plainLyrics) best = arr[i]; }
          if (!use(best, key) && cur === key) status = r2.status === 200 ? 'No words found for this one' : 'Can\'t reach the lyrics service right now';
        });
      });
    }
    function wrap(txt, maxW) { var words = txt.split(' '), out = [], line = ''; words.forEach(function (w) { var t2 = line ? line + ' ' + w : w; if (cx.measureText(t2).width > maxW && line) { out.push(line); line = w; } else line = t2; }); if (line) out.push(line); return out; }
    check(); every(check, 2000);
    text('xpTop', 'LIVE LYRICS');
    loop(function (now) {
      var p = b.tick(now), hh = hue.tick(b.hit), U = Math.min(W, H), t = now / 1000;
      var g = cx.createLinearGradient(0, 0, W, H); g.addColorStop(0, 'hsl(' + hh + ',70%,' + (7 + p * 5) + '%)'); g.addColorStop(1, 'hsl(' + ((hh + 70) % 360) + ',80%,' + (4 + p * 3) + '%)');
      cx.globalAlpha = 1; cx.globalCompositeOperation = 'source-over'; cx.fillStyle = g; cx.fillRect(0, 0, W, H);
      cx.globalCompositeOperation = 'lighter';
      for (var i = 0; i < 3; i++) { var bx = W * (.5 + .4 * Math.sin(t * .13 + i * 2.1)), by = H * (.5 + .35 * Math.cos(t * .17 + i * 1.7)), br = U * (.5 + p * .15);
        var rg = cx.createRadialGradient(bx, by, 0, bx, by, br); rg.addColorStop(0, 'hsla(' + ((hh + i * 60) % 360) + ',100%,50%,.16)'); rg.addColorStop(1, 'hsla(0,0%,0%,0)'); cx.fillStyle = rg; cx.fillRect(0, 0, W, H); }
      cx.globalCompositeOperation = 'source-over'; cx.textAlign = 'center'; cx.textBaseline = 'middle';
      cx.font = '600 ' + Math.round(U * .035) + 'px monospace'; cx.fillStyle = 'rgba(255,255,255,.55)';
      if (title) cx.fillText((title + (artist ? '  ·  ' + artist : '')).toUpperCase().slice(0, 60), W / 2, H * .1);
      var pos = basePos + (playing ? (now - posAt) / 1000 : 0);
      if (status || (!lines && !plain)) { cx.font = '600 ' + Math.round(U * .06) + 'px sans-serif'; cx.fillStyle = '#cfe0ff'; wrap(status, W * .8).forEach(function (l, k) { cx.fillText(l, W / 2, H / 2 + k * U * .08); }); return; }
      var list, idx, frac = 0;
      if (lines) { list = lines.map(function (l) { return l[1]; }); idx = -1; for (var k = 0; k < lines.length; k++) { if (lines[k][0] <= pos + .25) idx = k; else break; }
        if (idx >= 0) frac = Math.min(1, (pos + .25 - lines[idx][0]) / .35); }
      else { list = plain; var prog = dur > 0 ? pos / dur : pos / 210; idx = Math.max(0, Math.min(list.length - 1, Math.floor(prog * list.length))); frac = 1; }
      var big = Math.round(U * .105), small = Math.round(U * .05), y = H * .5;
      cx.font = '800 ' + big + 'px sans-serif';
      var curLines = idx >= 0 ? wrap(list[idx], W * .86) : ['♪'], bh = curLines.length * big * 1.15;
      cx.shadowColor = 'hsl(' + hh + ',100%,60%)'; cx.shadowBlur = U * .04 * (1 + p); cx.fillStyle = '#fff'; cx.globalAlpha = .35 + .65 * frac;
      curLines.forEach(function (l, k) { cx.fillText(l, W / 2, y - bh / 2 + big * .58 + k * big * 1.15 + (1 - frac) * U * .02); });
      cx.shadowBlur = 0; cx.font = '600 ' + small + 'px sans-serif';
      for (var d = 1; d <= 2; d++) {
        cx.globalAlpha = d === 1 ? .5 : .25;
        if (idx - d >= 0) cx.fillText(wrap(list[idx - d], W * .86)[0], W / 2, y - bh / 2 - d * small * 1.6);
        if (idx + d < list.length) cx.fillText(wrap(list[idx + d], W * .86)[0], W / 2, y + bh / 2 + d * small * 1.6);
      }
      cx.globalAlpha = 1;
      if (!lines && plain) { cx.font = '600 ' + Math.round(U * .028) + 'px monospace'; cx.fillStyle = 'rgba(255,255,255,.4)'; cx.fillText('THESE WORDS AREN\'T TIMED TO THE SONG', W / 2, H * .93); }
    }, 30);
  }
})();
