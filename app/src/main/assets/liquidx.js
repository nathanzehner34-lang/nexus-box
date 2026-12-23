/* NEXUS — LIQUID DREAMS X
   The Liquid Dreams engine. It replaced the original Liquid Dreams (which lived in experiences.js): the five
   scenes kept from it (Ether, Liquid Chrome, Cosmic Melt, Chromatic Flow, Prismatic Depths) were rebuilt
   here as worlds. Controls: dock, panel, sliders, saved looks, Play All, tap / hold / two-finger touch.

   What is in here:
   - RENDERER: its own WebGL canvas. Each world is one small fragment program drawn into a low-resolution
     buffer that also reads its own previous frame (liquid memory, trails, temporal smoothing). A particle
     pass (GPU points), a small bloom chain and a final colour pass follow. Only the world on screen runs.
   - WORLDS: Mercury (flowing molten metal), Prism (iridescent fluid), Fractal Deep (3D fractal flight),
     Plasma Storm (lightning), Nebula Drift (cosmos), Hypnos (geometry), Murmuration (particles), Ether
     (silk), Liquid Chrome (a molten mirror under studio lights), Cosmic Melt (melting nebulae), Chromatic
     Flow (rivers of colour) and Prismatic Depths (endless folded layers).
   - TRANSITIONS: the new world grows through a liquid front while the old one keeps melting in memory.
     Only one world is rendered at a time, so a change costs no more than a normal frame.
   - DIRECTOR: listens to the shared six-band analysis (NXV.musicTick) plus the raw spectrum balance and
     decides the world, the colours, the motion and when to change (drops, section changes, new songs).
   - GOVERNOR: measures real frame pacing and moves resolution / detail / particles / frame rate
     (every refresh, or a locked half rate) up and down. Remembers what each world could hold on this box.

   Everything is procedural and local: no video, no network, no paid services. */
(function () {
  'use strict';
  var LDX = window.LDX = { version: 1 };
  var host = null, layer = null, A = null, MU = null;
  var cv = null, gl = null, ui = null, alive = false, raf = 0;
  var TAU = Math.PI * 2;
  function sat(x) { return x < 0 ? 0 : x > 1 ? 1 : x; }
  function clamp(x, a, b) { return x < a ? a : x > b ? b : x; }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function pref(k) { try { return host && host.pref ? host.pref(k) : localStorage.getItem('p_' + k); } catch (e) { return ''; } }
  function setPref(k, v) { try { if (A && A.setPref) A.setPref(k, String(v)); else localStorage.setItem('p_' + k, String(v)); } catch (e) {} }
  function readJson(k, d) { try { var v = pref(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } }
  function rng(seed) { var s = seed >>> 0 || 1; return function () { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; }; }
  function hashStr(str) { var h = 2166136261; for (var i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }

  // ==================================================================
  // SHADERS
  // ==================================================================
  var VS = 'attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}';
  var PREC = '#ifdef GL_FRAGMENT_PRECISION_HIGH\nprecision highp float;\n#else\nprecision mediump float;\n#endif\n';
  // B1 = bass, low-mid, mid, high      B2 = kick, snare, hat, energy
  // B3 = beat phase, build-up, drop, vocal presence      B4 = kick travel, colour journey, air, sub-bass
  var UNI = `
uniform vec2 R,KP;
uniform float T,TR,Q,XF,KT,EV,SEED;
uniform vec4 B1,B2,B3,B4,X1,X2;
uniform vec3 TP,PA0,PA1,PA2,PA3,PB0,PB1,PB2,PB3;
uniform vec4 CW;
uniform float GS,MV;
vec3 P0,P1,P2,P3;
`;
  var HEAD = PREC + UNI + `
uniform sampler2D prev,nz;
float n1(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return texture2D(nz,(i+f+.5)/256.).r;}
vec2 n2(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return texture2D(nz,(i+f+.5)/256.).gb;}
mat2 rot(float a){float c=cos(a),s=sin(a);return mat2(c,-s,s,c);}
vec3 ramp(float t){t=clamp(t,0.,1.);return t<.3333?mix(P0,P1,t*3.):t<.6666?mix(P1,P2,(t-.3333)*3.):mix(P2,P3,(t-.6666)*3.);}
vec3 irid(float t){return .5+.5*cos(6.2832*(t+vec3(0.,.33,.67)));}
float fbm(vec2 p){float s=0.,a=.5;for(int i=0;i<4;i++){s+=a*n1(p);p=mat2(1.62,1.22,-1.22,1.62)*p+vec2(17.3,9.1);a*=.5;if(Q<.5&&i==1)break;if(Q<1.5&&i==2)break;}return s;}
vec3 hueTurn(vec3 c,float a){vec3 k=vec3(.57735);float ca=cos(a),sa=sin(a);return c*ca+cross(k,c)*sa+k*dot(k,c)*(1.-ca);}
vec3 fade8(vec3 h,float k){return max(h*k-1.6/255.,0.);}
`;
  // Shared ending: liquid memory (the previous frame carried along the world's own current), the touch
  // vortex, and the transition front. During a change the old world is no longer drawn: it lives on in
  // the memory buffer, swirling and draining while the new world grows through a noise front.
  var FOOT = `
void main(){
 vec2 un=gl_FragCoord.xy/R;vec2 uv=(gl_FragCoord.xy-.5*R)/R.y;vec2 asp=vec2(R.y/R.x,1.);
 // COLOUR WAVE: a tap picks new colours, which spread from the finger and replace the old ones as they pass
 float wv=1.,front=0.;
 if(CW.w>.5){vec2 wd=uv-CW.xy;float dist=length(wd)+.02*(n1(uv*6.+CW.z*2.)-.5);wv=smoothstep(CW.z+.02,CW.z-.16,dist);float fz=(dist-CW.z)/.05;front=exp(-fz*fz);}
 P0=mix(PB0,PA0,wv);P1=mix(PB1,PA1,wv);P2=mix(PB2,PA2,wv);P3=mix(PB3,PA3,wv);
 // GRAVITY POINT: press and hold. The world is pulled, stretched and swirled into the finger, and springs back on release
 vec2 gd=uv-TP.xy;float gr=length(gd)+1e-4,gk=exp(-gr*gr/.42);
 float ga=GS*(2.6*exp(-gr*3.2)+.7*gk);
 vec2 wuv=TP.xy+rot(ga)*gd*(1.+GS*gk*1.7);
 vec3 col=world(wuv);
 vec2 fl=flow(uv)*MV;
 fl+=vec2(-gd.y,gd.x)*max(GS,0.)*exp(-gr*gr*7.)*.05;
 vec3 h=texture2D(prev,un-fl*asp).rgb;
 col=blendFb(col,h,uv);
 col+=mix(P2,P3,.4)*front*.16;
 float gc=clamp(GS,0.,1.),grr=(gr-.06)/.011;
 col*=1.-gc*.7*exp(-gr*gr*90.);
 col+=P3*gc*exp(-grr*grr)*.3;
 if(XF<.999){
  float n=n1(uv*1.7+SEED*7.)*.6+n1(uv*4.3-SEED*3.)*.4;
  float m=smoothstep(n-.22,n+.22,XF*1.5-.25);
  vec2 sw=vec2(-uv.y,uv.x)*.014-uv*.01+(n2(uv*3.+TR*.2)-.5)*.014;
  vec3 mh=texture2D(prev,un-sw*asp).rgb;
  mh=fade8(mh,.992);
  float ed=m*(1.-m)*4.;
  col=mix(mh,col,m)+mix(P2,P3,.3)*ed*ed*.22;
 }
 gl_FragColor=vec4(clamp(col,0.,1.),1.);
}`;

  // Shared by the Hyperspace worlds: an exact hash (one texel of the noise texture), the flight route, the
  // camera that rides it (looking ahead down the route, banking into bends, rolling with the music).
  var HYP = `
vec4 hs(vec2 c){return texture2D(nz,(floor(c)+.5)/256.);}
vec2 pth(float z){return vec2(sin(z*.21)+.55*sin(z*.117+1.7),cos(z*.173+.6)+.5*sin(z*.089+4.1));}
void cam(vec2 uv,float z,float amp,float fov,out vec3 ro,out vec3 rd){
 ro=vec3(pth(z)*amp,z);
 vec3 ta=vec3(pth(z+2.6)*amp,z+2.6);
 vec3 cw=normalize(ta-ro);
 float roll=X1.x*.8+(pth(z+1.3).x-pth(z).x)*amp*.55+X1.z;
 vec3 up=vec3(sin(roll),cos(roll),0.);
 vec3 cu=normalize(cross(cw,up)),cv=cross(cu,cw);
 rd=normalize(uv.x*cu+uv.y*cv+fov*cw);
}
`;
  var ALL_WORLDS = [
    // ---------------------------------------------------------------- MERCURY
    { id: 'mercury', cost: 1, name: 'Mercury', tag: 'Liquid chrome and molten metal',
      aff: { bass: .9, bright: -.2, drive: .1, tempo: -.5, calm: .3, regular: 0, vocal: .2 }, pals: ['chrome', 'magma', 'rosegold', 'midnight', 'sunset'],
      src: `
float hf(vec2 p){
 float t=T*.22;
 vec2 w=n2(p*.9+vec2(t,-t*.7))-.5;
 vec2 q=p+w*(1.5+B1.x*.9);
 float h=n1(q*1.25+vec2(-t*.6,t*.4))*.62+n1(q*2.6+vec2(t*.5,t*.3))*.3;
 if(Q>.5)h+=n1(q*5.7-t)*.1*(1.+B1.w);
 float d=length(p-KP*1.2);
 h+=sin(d*13.-KT*10.)*exp(-d*1.6-KT*2.2)*.1*X1.x;
 h+=B4.w*.14*exp(-dot(p,p)*.8);
 return h;
}
vec3 sky(vec3 r){
 float y=clamp(r.y*.7+.5,0.,1.);float a=atan(r.x*2.2,r.z+1e-4);
 vec3 c=mix(P0*.5,P1,smoothstep(.05,.55,y));c=mix(c,P2,smoothstep(.5,.95,y));
 float bar=smoothstep(.6,.95,sin(a*2.5+T*.07+y*2.)*.5+.5)*smoothstep(.2,.6,y);
 c+=mix(P3,irid(a*.4+y+B4.y)*P2,.35)*bar*.62;
 float low=smoothstep(.78,.98,sin(a*5.-T*.05)*.5+.5)*smoothstep(.6,.15,y);
 c+=P2*low*.55*(.5+B1.z);
 return c;
}
vec3 world(vec2 uv){
 vec2 p=rot(T*.012)*uv*(1.3-EV*.2);
 float e=.05;
 float h=hf(p),hx=hf(p+vec2(e,0.)),hy=hf(p+vec2(0.,e));
 vec3 n=normalize(vec3((h-hx)/e*.6,(h-hy)/e*.6,1.));
 vec3 r=reflect(vec3(0.,0.,-1.),n);
 r.xy=rot(T*.03+B4.x*.2)*r.xy;
 float fres=pow(1.-n.z,2.);
 vec3 c=sky(r)*(.42+.6*n.z);
 c+=irid(h*1.7+n.x*.6+B4.y+SEED)*fres*(.4+B1.w*.5+B3.w*.35)*mix(P2,vec3(1.),.35);
 float hot=smoothstep(.55,.22,h)*(B1.x*.8+B2.x*.5);
 c+=mix(P2,P1,.4)*hot*.6;
 float sp=pow(max(dot(r,normalize(vec3(-.35,.5,.8))),0.),50.);
 c+=P3*sp*(.3+B2.z*.7);
 return c*.84;
}
vec2 flow(vec2 uv){return vec2(0.);}
vec3 blendFb(vec3 c,vec3 h,vec2 uv){return mix(c,h,.3);}` },
    // ---------------------------------------------------------------- PRISM
    { id: 'prism', cost: 0, name: 'Prism', tag: 'Iridescent fluid that remembers the music',
      aff: { bass: 0, bright: .5, drive: .1, tempo: 0, calm: .2, regular: 0, vocal: .9 }, pals: ['neon', 'ultraviolet', 'aurora', 'rosegold', 'abyss'],
      src: `
float psi(vec2 p){float t=T*.1;return n1(p*1.4+vec2(t,-t*.6))+.5*n1(p*2.9+vec2(-t*.8,t));}
vec2 flow(vec2 uv){
 float e=.06;float a=psi(uv);
 vec2 g=vec2(psi(uv+vec2(e,0.))-a,psi(uv+vec2(0.,e))-a)/e;
 vec2 v=vec2(g.y,-g.x)*.0075*(.7+B1.z*1.3+B2.w*.9);
 v-=uv*.006*B2.x;
 return v;
}
vec3 world(vec2 uv){
 float s=psi(uv+3.),f=psi(uv*2.1-7.);
 float ridge=pow(1.-abs(fract(s*3.+T*.03)*2.-1.),6.);
 float thin=pow(1.-abs(fract(f*4.-T*.05)*2.-1.),10.);
 vec3 dye=mix(ramp(.35+f*.6),irid(s*1.3+f*.6+B4.y*2.+SEED)*mix(P2,vec3(1.),.5),.45);
 vec3 c=dye*(ridge*(.07+B1.z*.3+B3.w*.3)+thin*(.04+B1.w*.45+B2.z*.3));
 float d=length(uv-KP);
 c+=ramp(.72)*exp(-d*d*26.)*B2.x*.45;
 float sr=abs(length(uv+KP*.7)-.25-B2.y*.15);
 c+=ramp(.9)*exp(-sr*sr*900.)*B2.y*.4;
 return c;
}
vec3 blendFb(vec3 c,vec3 h,vec2 uv){
 h=hueTurn(h,.018+B1.w*.03);
 float g=dot(h,vec3(.3333));h=max(mix(vec3(g),h,1.035),0.);
 float keep=smoothstep(.55,1.15,psi(uv*.8+11.));
 h=fade8(h,.948+.036*keep);
 float l=max(h.r,max(h.g,h.b));
 return h+c*(1.-l)*(1.-l)+P0*.02;
}` },
    // ---------------------------------------------------------------- FRACTAL DEEP
    { id: 'fractal', cost: 2, name: 'Fractal Deep', tag: 'An endless three-dimensional fractal flight',
      aff: { bass: .2, bright: .2, drive: .8, tempo: .6, calm: -.6, regular: .3, vocal: -.2 }, pals: ['ultraviolet', 'abyss', 'acid', 'neon', 'magma'],
      src: `
vec4 ot;
float de(vec3 p,float s){
 float sc=1.;ot=vec4(1e3);
 for(int i=0;i<6;i++){
  if(Q<.5&&i==4)break;
  p=-1.+2.*fract(.5*p+.5);
  float r2=dot(p,p);
  ot=min(ot,vec4(abs(p),r2));
  float k=s/r2;p*=k;sc*=k;
 }
 return .25*abs(p.y)/sc;
}
vec3 world(vec2 uv){
 float tm=T*.1+B4.x*.03;
 float s=1.34+.2*sin(SEED*6.3+T*.013)+B4.w*.04+B1.x*.02;
 vec3 ro=vec3(2.8*cos(.1+.33*tm),.4+.3*cos(.37*tm),2.8*cos(.5+.35*tm));
 vec3 ta=vec3(1.9*cos(1.2+.41*tm),.4+.1*cos(.27*tm),1.9*cos(2.+.38*tm));
 float roll=.3*cos(.1*tm)+X1.x;
 vec3 cw=normalize(ta-ro),cp=vec3(sin(roll),cos(roll),0.),cu=normalize(cross(cw,cp)),cq=normalize(cross(cu,cw));
 vec3 rd=normalize(uv.x*cu+uv.y*cq+(1.55-B2.x*.18)*cw);
 float steps=Q<.5?20.:Q<1.5?30.:42.;
 float jit=fract(sin(dot(gl_FragCoord.xy,vec2(12.9898,78.233))+TR*61.)*43758.5453);
 float t=.01+jit*.012,n=0.,d=1.;
 for(int i=0;i<42;i++){
  if(float(i)>=steps)break;
  d=de(ro+rd*t,s);
  if(d<.0016*t||t>11.)break;
  t+=d;n+=1.;
 }
 float g=n/steps;
 vec3 c=vec3(0.);
 if(t<11.){
  vec3 ps=ro+rd*t;vec4 tr=ot;float e=.0012*t+.0004;
  vec3 nn=normalize(vec3(de(ps+vec3(e,0.,0.),s),de(ps+vec3(0.,e,0.),s),de(ps+vec3(0.,0.,e),s))-d);
  ot=tr;
  vec3 L=normalize(vec3(.5,.8,-.3));
  float dif=max(dot(nn,L),0.),bk=max(dot(nn,normalize(vec3(-.6,-.3,.6))),0.);
  float rim=pow(1.-max(dot(nn,-rd),0.),3.),sp=pow(max(dot(reflect(rd,nn),L),0.),24.);
  vec3 kc=mix(P2,P3,.4),bc=hueTurn(P2,2.4)*.8;
  vec3 base=mix(P1*.7,P2,clamp(4.*tr.y,0.,1.));
  base=mix(base,P3,pow(clamp(1.-2.*tr.z,0.,1.),8.)*.6);
  base=hueTurn(base,(tr.w-.3)*1.2+tr.x*1.4+SEED*2.);
  float occ=pow(clamp(tr.w*2.,0.,1.),1.2);
  float lines=pow(.5+.5*sin(tr.z*38.+tr.x*22.-T*.6),12.);
  float crev=pow(clamp(1.-tr.w*1.6,0.,1.),3.);
  c=base*(.06+kc*1.6*dif+bc*.6*bk+P1*.3*(.5+.5*nn.y))*occ*(1.+B1.z*.4);
  c+=kc*sp*.7*occ+mix(P2,P3,.5)*rim*occ*(.18+B1.x*.4+B2.x*.4);
  c+=P3*lines*(.06+B1.w*.5+B2.z*.5)*occ;
  c+=mix(P2,P3,.4)*crev*(.1+B1.x*.8+B2.x*.5);
 }
 c*=.2+.8*smoothstep(.02,.3,t);
 float fg=exp(-.02*t*t);
 c=c*fg+P1*.045*(1.-fg);
 return c*(1.-.3*dot(uv,uv));
}
vec2 flow(vec2 uv){return -uv*(.002+B2.x*.006);}
vec3 blendFb(vec3 c,vec3 h,vec2 uv){return mix(c,h,.42);}` },
    // ---------------------------------------------------------------- PLASMA STORM
    { id: 'plasma', cost: 1, name: 'Plasma Storm', tag: 'Lightning thrown by the drums',
      aff: { bass: .2, bright: .5, drive: 1, tempo: .4, calm: -.9, regular: -.2, vocal: -.1 }, pals: ['abyss', 'ultraviolet', 'neon', 'acid', 'midnight'],
      src: `
float bolt(vec2 p,float ang,float sd,float t){
 float r=length(p),a=atan(p.y,p.x);
 float da=mod(a-ang+3.14159,6.28318)-3.14159;
 float disp=(n1(vec2(r*5.+sd*13.,t*6.+sd))-.5)*.9+(n1(vec2(r*14.-sd*7.,t*9.))-.5)*.32;
 float x=(da+disp*smoothstep(0.,.5,r)*.62)*r;
 float y=(da-.25+disp*.8*smoothstep(.25,.7,r))*r;
 return (.0055/(abs(x)+.004)+.0022/(abs(y)+.004)*smoothstep(.3,.5,r))*smoothstep(.03,.13,r);
}
vec3 world(vec2 uv){
 vec2 p=uv;float r=length(p),t=T*.3;
 vec2 w=n2(p*1.3+t*.2)-.5;
 float f=fbm(p*1.8+w*1.5+vec2(0.,t*.25));
 float fil=pow(1.-abs(f*2.-1.),14.);
 vec3 c=ramp(f*.45)*.13*(.5+B2.w)+ramp(.5+f*.3)*fil*(.1+B1.z*.4+B3.w*.25);
 vec2 dr=p/max(r,1e-3);
 float td=n1(dr*2.3+vec2(sin(r*5.-t*2.)*.5,r*3.-t*1.6))+.5*n1(dr*5.2+vec2(-t,r*7.+t*2.));
 float ten=pow(1.-abs(td/1.5*2.-1.),16.)*smoothstep(.06,.2,r)*exp(-r*1.5);
 c+=mix(P2,P3,.35)*ten*(.35+B1.z*.9+B2.w*.7);
 float cn=n1(p*9.+t*3.)*.5+n1(p*21.-t*4.)*.5;
 float core=exp(-r*r*(34.-B1.x*16.));
 c+=mix(P1,P2,cn)*core*(.7+B2.x*.9)+P3*core*core*cn*.5;
 float rg=(r-.17-B1.x*.06-B2.x*.05)*30.;
 c+=mix(P2,P3,.3)*exp(-rg*rg)*(.22+B2.x*.3);
 float tt=floor(TR*24.)/24.;
 float b=bolt(p,X2.x,1.,tt)*X1.x+bolt(p,X2.y,2.,tt)*X1.y+bolt(p,X2.z,3.,tt)*X1.z;
 if(Q>.5)b+=bolt(p,X2.w,4.,tt)*X1.w;
 c+=mix(P3,vec3(1.),.3)*min(b,2.5)*.5+P2*min(b,7.)*.11;
 return c;
}
vec2 flow(vec2 uv){return uv*(-.007-B2.x*.014)+vec2(-uv.y,uv.x)*.003;}
vec3 blendFb(vec3 c,vec3 h,vec2 uv){h=fade8(hueTurn(h,.04),.78);return max(c,h);}` },
    // ---------------------------------------------------------------- NEBULA DRIFT
    { id: 'nebula', cost: 1, name: 'Nebula Drift', tag: 'Deep-space clouds, dust and starlight', particles: { shape: 5, frac: .35, size: 1.5, gain: .8, spin: 0 },
      aff: { bass: -.1, bright: 0, drive: -.7, tempo: -.6, calm: 1, regular: -.2, vocal: .3 }, pals: ['midnight', 'ultraviolet', 'sunset', 'aurora', 'rosegold'],
      src: `
float cloud(vec2 q,float t){vec2 w=n2(q*.7+t)-.5;return fbm(q+w*1.5);}
vec3 world(vec2 uv){
 vec2 p=rot(T*.008)*uv*(1.-EV*.15);float t=T*.05;
 vec3 c=P0*.3;
 float d0=smoothstep(.4,.74,cloud(p*1.1+vec2(t*.3,0.)+SEED,t)+B1.x*.08);
 c=mix(c,P1*(.5+.7*d0),d0*.8);
 float d1=smoothstep(.42,.85,cloud(p*1.9+vec2(-t*.5,t*.2)+7.3,t*1.4)+B1.z*.1+B3.w*.08);
 vec3 acc=hueTurn(P2,2.3);
 c=mix(c,mix(mix(P2,acc,smoothstep(.2,.8,n1(p*.8+SEED*9.))),P3,d1*d1*.5)*(.4+.75*d1),d1*.75);
 if(Q>.5){float d2=smoothstep(.5,.9,cloud(p*3.4+vec2(t*.8,-t*.3)+15.1,t*2.));c+=mix(P2,P3,.5)*d2*d2*(.25+B1.w*.5);}
 float dust=smoothstep(.45,.72,fbm(p*2.6+vec2(t*.2,3.)));
 c*=1.-dust*.55;
 vec2 cp=p-vec2(.22,.06);
 c+=mix(P2,P3,.4)*exp(-length(cp)*3.6)*(.22+B1.x*.45+B3.w*.3);
 for(int l=0;l<2;l++){
  float fl=float(l);vec2 g=p*(9.+fl*13.)+fl*31.;vec2 id=floor(g);
  vec4 hh=texture2D(nz,(id+.5)/256.);
  vec2 f=fract(g)-.5-(hh.gb-.5)*.7;
  float tw=.6+.4*sin(TR*(2.+hh.g*4.)+hh.b*40.);
  c+=mix(P3,irid(hh.g)*.6+.4,.45)*exp(-dot(f,f)*(fl<.5?130.:260.))*step(.8,hh.r)*tw*(.75+B2.z*1.6+B4.z*.6)*(1.-dust*.7);
 }
 return c;
}
vec2 flow(vec2 uv){return vec2(.0005,0.);}
vec3 blendFb(vec3 c,vec3 h,vec2 uv){return mix(c,h,.25);}` },
    // ---------------------------------------------------------------- HYPNOS
    { id: 'hypnos', cost: 0, name: 'Hypnos', tag: 'Folding geometry on the beat',
      aff: { bass: .1, bright: .2, drive: .5, tempo: .5, calm: -.3, regular: 1, vocal: -.1 }, pals: ['neon', 'acid', 'sunset', 'ultraviolet', 'aurora'],
      src: `
float pat(vec2 q,float k){
 float d=1e3,sc=1.;
 for(int i=0;i<4;i++){
  q=abs(q)-vec2(.5,.28+.1*sin(k));
  q=rot(.7854+k*.5+B1.z*.18)*q;q*=1.35;sc*=1.35;
  d=min(d,min(abs(q.x),abs(q.y))/sc);
  if(Q<.5&&i==2)break;
 }
 return d;
}
vec3 world(vec2 uv){
 vec2 p=rot(X1.y)*uv;
 float r=length(p)+1e-4,a=atan(p.y,p.x);
 float seg=6.28318/X1.x;a=abs(mod(a,seg)-seg*.5);
 vec2 f=vec2(cos(a),sin(a))*r;
 vec3 c=vec3(0.);float zt=T*.055+B4.x*.035;
 for(int l=0;l<3;l++){
  float fl=float(l),ph=fract(zt+fl/3.);
  float s=exp2((1.-ph)*3.2)*.3,w=sin(ph*3.14159);w*=w;
  float k=SEED*6.+fl*2.1+EV*1.2+X1.z;
  float d=pat(f*s,k)/s;
  float line=.0022/(d+.0016);
  vec3 lc=mix(ramp(.45+fract(ph+fl*.37)*.55),irid(ph*2.+fl*.33+B4.y+r*.5)*mix(P2,vec3(1.),.4),.5);
  c+=lc*min(line,3.5)*w*(.42+B1.z*.4+B2.w*.4+(l==0?B2.z*.7:0.));
  float cell=fract(d*s*5.+k*.3+ph);
  c+=ramp(.15+cell*.5)*w*(.05+.16*step(.5,cell)*(.5+B1.x))*smoothstep(.0,.015,d);
 }
 float br=fract(B3.x);float rr=(r-br*1.4)*11.;
 c+=mix(P2,P3,.5)*exp(-rr*rr)*(1.-br)*(.12+B2.x*.5);
 c+=P2*exp(-r*r*45.)*(.1+B1.x*.3);
 return c*(1.-.3*r*r);
}
vec2 flow(vec2 uv){return uv*(.008+B2.x*.012)+vec2(-uv.y,uv.x)*.005*X1.w;}
vec3 blendFb(vec3 c,vec3 h,vec2 uv){h=fade8(hueTurn(h,.05+B1.w*.05),.8);return max(c,h);}` },
    // ---------------------------------------------------------------- MURMURATION
    { id: 'swarm', cost: 0, name: 'Murmuration', tag: 'A living cloud of light', particles: { shape: -1, frac: 1, size: 2, gain: 1, spin: 1 },
      aff: { bass: -.1, bright: .7, drive: .2, tempo: .1, calm: .1, regular: 0, vocal: .5 }, pals: ['aurora', 'rosegold', 'abyss', 'sunset', 'neon'],
      src: `
vec3 world(vec2 uv){
 float r=length(uv);
 float f=n1(uv*1.3+T*.05)*.6+n1(uv*2.9-T*.04)*.4;
 return ramp(.08+f*.22)*.035*exp(-r*r*1.4)*(.6+B1.x*.9)+P1*exp(-r*r*6.)*.025*(1.+B2.x);
}
vec2 flow(vec2 uv){
 float e=.07,t=T*.08;float a=n1(uv*1.6+t);
 vec2 g=vec2(n1(uv*1.6+vec2(e,0.)+t)-a,n1(uv*1.6+vec2(0.,e)+t)-a)/e;
 return vec2(g.y,-g.x)*.004*(.5+B1.z)+uv*(.003+B2.x*.006);
}
vec3 blendFb(vec3 c,vec3 h,vec2 uv){float k=.84+.05*B3.w;h=fade8(hueTurn(h,.012),k);return c*(1.-k)*6.+h;}` },
    // ---------------------------------------------------------------- ETHER
    // Silk in soft light: veils of cloth at six depths, each folding and twisting on its own current. The
    // folds catch a key light, the weave shows as fine threads, a beam falls through turning dust.
    { id: 'ether', cost: 1, name: 'Ether', tag: 'Silk in soft light',
      aff: { bass: -.3, bright: .3, drive: -.6, tempo: -.5, calm: .9, regular: 0, vocal: .7 }, pals: ['ultraviolet', 'rosegold', 'midnight', 'aurora', 'sunset'],
      src: `
float mote(vec2 p,float sc,vec2 v){vec2 g=p*sc+v*T;vec2 id=floor(g);vec4 h=texture2D(nz,(id+.5)/256.);vec2 f=fract(g)-.5-(h.gb-.5)*.6;return step(.8,h.r)*exp(-dot(f,f)*90.)*(.5+.5*sin(TR*(1.+h.g*3.)+h.b*30.));}
vec3 world(vec2 uv){
 vec2 p=uv*(1.22-EV*.1);float t=T*.5;
 vec3 c=mix(P0*.55,P1*.2,smoothstep(-.9,.9,p.y*.8-p.x*.3));
 c+=P1*smoothstep(.4,.85,fbm(p*1.1+vec2(t*.04,0.)))*.1;
 vec2 lp=p-vec2(-.75,.55);
 c+=mix(P2,P3,.5)*exp(-dot(lp,lp)*1.2)*(.15+B2.w*.08);
 float bx=p.x+.62+(p.y-.5)*.55,beam=exp(-bx*bx*4.5)*smoothstep(-.9,.7,p.y);
 c+=mix(P2,P3,.6)*beam*(.06+B2.w*.05+B3.w*.05);
 c+=P3*(mote(p,20.,vec2(.02,-.03))+mote(p+3.,34.,vec2(-.015,-.02)))*beam*(.5+B2.z*1.2+B4.z);
 float glit=0.;
 for(int i=0;i<5;i++){
  if(Q<.5&&i>3)break;
  float fi=float(i),dep=fi/4.;
  float x=p.x*(.62+.38*dep)+fi*1.9+t*.05;
  vec2 wv=n2(vec2(x*.3+fi*3.1,t*.1+fi))-.5;
  float kx=(p.x+1.4-KT*(1.6+fi*.15))*2.4;
  float sw=exp(-kx*kx)*exp(-KT*1.3)*(.05+B1.x*.05)*X1.x;
  float y=sin(x*(.7+fi*.08)+t*(.25+fi*.03)+fi*1.7)*(.2+.04*fi)*(.55+.45*MV)+wv.x*.55+(fi-2.)*.27+B1.x*.05*sin(x*1.4+fi)+sw;
  // the ribbon turns over along its length: it narrows to an edge, then shows its other face
  float tn=cos(x*.85+t*.22+fi*2.3+wv.y*2.5),ta=sqrt(tn*tn+.03);
  float w=(.3+.14*n1(vec2(x*.5-t*.15,fi*7.))+B1.z*.03)*(.75+.4*dep)*(.14+.86*ta);
  float d=(p.y-y)/w;
  float body=smoothstep(1.,.9,abs(d));
  float fo=n1(vec2(x*1.1+fi*5.,d*.9+t*.25));
  float ph=d*(2.7+fi*.3)*(.5+.5*ta)+sin(x*1.5+t*.4+fi*2.1+B1.z)*1.5+(fo-.5)*7.;
  float dif=.5+.5*cos(ph);
  float sheen=pow(dif,10.);
  float face=smoothstep(-.12,.12,tn);
  vec3 a=mix(ramp(.3+dep*.16),ramp(.7),dif*.6);
  vec3 b=hueTurn(ramp(.46+.14*sin(fi*2.)),.9+fi*.3);
  vec3 silk=mix(a,mix(b*.75,b,dif),face*.75+.12);
  float lit=.1+1.15*pow(dif,1.5)+sheen*.9*(.5+B1.w+B3.w*.5);
  lit*=.55+.45*smoothstep(1.,.2,abs(d));
  float near=.62+.38*dep;
  c=mix(c*(1.-body*.25),silk*lit*near,body*(.74+.2*dif));
  float rim=(abs(d)-.95)*14.;
  c+=mix(P2,P3,.6)*exp(-rim*rim)*body*(.1+B1.w*.16+B2.y*.12)*near;
  glit=max(glit,body*sheen*near);
 }
 c+=mix(P3,vec3(1.),.3)*mote(p*vec2(1.,2.6),26.,vec2(.3,0.))*glit*(.25+B1.w*.9+B2.z*.9);
 if(Q>.5)for(int i=0;i<2;i++){
  float fi=float(i);
  float y=sin(p.x*(1.3+fi*.4)-t*(.44+fi*.1)+fi*2.4)*.34+.1*sin(p.x*3.1+t*.6+fi)+(fi-.5)*.4;
  float dy=abs(p.y-y);
  c+=mix(P2,hueTurn(P3,1.2+fi),.5)*(exp(-dy*150.)*.2+exp(-dy*28.)*.04)*(.4+B2.w*.4+B1.w*.5+B2.y*.8);
 }
 return c*(1.-.25*dot(uv,uv));
}
vec2 flow(vec2 uv){return vec2(.0009,0.);}
vec3 blendFb(vec3 c,vec3 h,vec2 uv){return mix(c,h,.34);}` },
    // ---------------------------------------------------------------- LIQUID CHROME
    // A molten mirror in a photo studio: domes of chrome rise from the pool and merge, and the surface
    // reflects rows of strip lights, a bright horizon and two coloured panels. Kicks send rings across it.
    { id: 'chrome', cost: 1, name: 'Liquid Chrome', tag: 'A molten mirror under studio lights',
      aff: { bass: .6, bright: .2, drive: .3, tempo: .1, calm: -.1, regular: .5, vocal: -.2 }, pals: ['chrome', 'midnight', 'rosegold', 'abyss', 'neon'],
      src: `
float hf(vec2 p){
 float t=T*.3;
 vec2 w=n2(p*.5+vec2(t*.25,-t*.2))-.5;
 vec2 q=p+w*(.8+B1.x*.5)*(.5+.5*MV);
 float h=sin(q.x*1.5+t*.5)*cos(q.y*1.7-t*.4)*.3+sin((q.x+q.y)*2.3+t*.6)*.14;
 float m=0.;
 for(int i=0;i<5;i++){
  if(Q<.5&&i>2)break;
  float fi=float(i);
  vec2 cc=vec2(sin(t*(.31+fi*.07)+fi*2.4)*1.15,cos(t*(.27+fi*.05)+fi*1.3)*.55);
  float r=.24+.12*fract(fi*.618+SEED)+B1.x*.07;
  vec2 d=q-cc;m+=exp(-dot(d,d)/(r*r));
 }
 h+=smoothstep(.15,1.5,m)*.85*(1.+B4.w*.3);
 float d=length(p-KP*1.1);
 h+=sin(d*24.-KT*15.)*exp(-d*1.7-KT*2.4)*.06*X1.x;
 h+=(n1(q*2.1-t*.6)-.5)*.16;
 if(Q>.5)h+=(n1(q*5.+t)-.5)*.04*(1.+B1.w*2.5);
 return h;
}
vec3 studio(vec3 r){
 float y=r.y,x=r.x;
 vec3 c=mix(P0*.3,P1*.4,smoothstep(-1.,0.,y));
 c=mix(c,P1*.75+P2*.2,smoothstep(-.1,.45,y));
 c=mix(c,P0*.5,smoothstep(.6,1.,y));
 float hz=(y-.03)*20.;c+=mix(P3,P2,.25)*exp(-hz*hz)*.9;
 float sx=x*2.6+sin(T*.04)*.7;
 float strips=smoothstep(.55,.85,sin(sx*3.1416)*.5+.5)*smoothstep(.16,.28,y)*smoothstep(.95,.62,y);
 c+=mix(P3,vec3(1.),.3)*strips;
 float p1=x-.5*sin(T*.07),p2=x+.2-.6*sin(T*.05+2.);
 c+=hueTurn(P2,2.6)*.8*smoothstep(.2,.05,abs(p1))*smoothstep(-.5,-.2,y)*smoothstep(.1,-.06,y)*(.75+B1.z*.5+B2.y*.6);
 c+=P2*smoothstep(.14,.03,abs(p2))*smoothstep(-.92,-.62,y)*smoothstep(-.28,-.48,y)*(.75+B2.w*.5);
 float fl=(y+.62)*6.;c+=hueTurn(P2,-1.6)*.3*exp(-fl*fl);
 return c;
}
vec3 world(vec2 uv){
 vec2 p=uv*(1.2-EV*.12);
 float e=.012;
 float h=hf(p),hx=hf(p+vec2(e,0.)),hy=hf(p+vec2(0.,e));
 vec3 n=normalize(vec3((h-hx)/e*.62,(h-hy)/e*.62,1.));
 vec3 v=normalize(vec3(uv*.45,-1.));
 vec3 r=reflect(v,n);
 r.xy=rot(.12*sin(T*.03))*r.xy;
 float fres=pow(1.-max(dot(n,-v),0.),2.5);
 vec3 c=studio(r)*(.62+.38*smoothstep(-.6,.8,h));
 vec3 ano=irid(h*1.1+fres*2.2+B4.y+SEED);
 c+=mix(ano,ano*P2*1.6,.5)*smoothstep(.03,.4,fres)*(.14+B1.z*.14+B3.w*.12)*(.4+.6*dot(c,vec3(.3,.5,.2)));
 float sp=pow(max(dot(r,normalize(vec3(-.3,.55,.78))),0.),90.);
 c+=mix(P3,vec3(1.),.4)*sp*(.7+B2.z*.6);
 if(Q>.5){
  vec2 gg=p*6.;vec2 gi=floor(gg);vec4 gh=texture2D(nz,(gi+31.5)/256.);
  vec2 gf=fract(gg)-.5-(gh.gb-.5)*.6;
  float tw=pow(max(0.,sin(TR*(.9+gh.g*1.2)+gh.r*40.)),6.);
  float star=exp(-abs(gf.x)*70.-abs(gf.y)*7.)+exp(-abs(gf.y)*70.-abs(gf.x)*7.)+exp(-dot(gf,gf)*500.)*1.5;
  c+=mix(P3,vec3(1.),.4)*star*tw*step(.5,gh.r)*smoothstep(.45,.9,dot(c,vec3(.3,.5,.2)))*(.5+B2.z*.9);
 }
 return c*.9*(1.-.3*dot(uv,uv));
}
vec2 flow(vec2 uv){return vec2(0.);}
vec3 blendFb(vec3 c,vec3 h,vec2 uv){return mix(c,h,.16);}` },
    // ---------------------------------------------------------------- COSMIC MELT
    // Nebulae running like melting light: two gases fold through each other round a star-forming core and
    // sag downward in long streaks; dust lanes cross them and the brightest gas drips in the picture's memory.
    { id: 'cosmic', cost: 1, name: 'Cosmic Melt', tag: 'Nebulae melting like liquid light',
      aff: { bass: .4, bright: -.1, drive: -.2, tempo: -.4, calm: .5, regular: -.3, vocal: .4 }, pals: ['sunset', 'ultraviolet', 'magma', 'abyss', 'rosegold'],
      src: `
vec3 world(vec2 uv){
 vec2 p=rot(T*.006)*uv*(1.1-EV*.12);float t=T*.12;
 vec2 q=p;q.y+=t*.14;
 vec2 w=vec2(fbm(q*1.1+vec2(t*.15,0.)),fbm(q*1.1+vec2(4.7,t*.11)));
 w.x+=.2*sin(q.y*1.7+t*.8)*(.6+B1.x*.5)*MV;
 vec2 qq=vec2(q.x*1.25,q.y*.6);
 float n=fbm(qq*1.5+(w-.47)*(2.7+B1.z*.7));
 float wisp=fbm(qq*2.3-(w-.47)*2.1+2.);
 float dust=fbm(q*2.7-(w-.47)*1.4+7.);
 float neb=pow(smoothstep(.3,.72,n),1.3)*(1.+B1.x*.35);
 float gas2=smoothstep(.4,.6,w.x-w.y*.4+.1*sin(t*.4)+.2);
 vec3 g1=ramp(.22+n*.6),g2=hueTurn(ramp(.4+n*.45),-1.3);
 vec3 c=P0*.3+mix(g1,g2,gas2*.75)*neb*1.2;
 c+=mix(ramp(.5+w.y*.3),hueTurn(P2,-1.3),gas2*.5)*pow(smoothstep(.42,.75,wisp),2.)*.5;
 c+=ramp(.8+w.x*.2)*pow(smoothstep(.52,.82,n),2.)*(.5+B1.x*.4);
 float fil=pow(1.-abs(wisp*2.-1.),9.+B1.w*6.);
 c+=hueTurn(mix(P2,P3,.4),-1.3+gas2*1.3)*fil*neb*(.32+B1.w*.5+B2.y*.5);
 c*=1.-smoothstep(.46,.7,dust)*.72;
 vec2 cp=p-vec2(.2*sin(t*.3),.08*cos(t*.37));float cr=length(cp);
 c+=mix(P2,P3,.6)*(exp(-cr*2.8)*(.2+B1.x*.16)+exp(-cr*13.)*(.25+B2.x*.45))*(.4+neb);
 float rg=(cr-KT*.75)/.06;c+=hueTurn(P2,-1.3)*exp(-rg*rg)*exp(-KT*2.2)*.4*X1.x*(.3+neb);
 for(int l=0;l<3;l++){
  if(Q<.5&&l>1)break;
  float fl=float(l);vec2 g=(p+vec2(T*.002*(fl+1.),0.))*(2.6+fl*fl*8.)+fl*31.;vec2 id=floor(g);
  vec4 hh=texture2D(nz,(id+.5)/256.);
  vec2 f=fract(g)-.5-(hh.gb-.5)*.6;
  float tw=.6+.4*sin(TR*(1.5+hh.g*4.)+hh.b*40.);
  float core=exp(-dot(f,f)*(l==0?900.:l==1?240.:300.));
  float spk=l==0?(exp(-abs(f.x)*60.-abs(f.y)*7.)+exp(-abs(f.y)*60.-abs(f.x)*7.))*.35:0.;
  c+=mix(P3,irid(hh.g)*.6+.4,.45)*(core*(l==0?1.3:.8)+spk)*step(l==0?.74:.8,hh.r)*tw*(.6+B2.z*1.5+B4.z*.6)*(1.-smoothstep(.46,.7,dust)*.7);
 }
 return c*(1.-.2*dot(uv,uv));
}
vec2 flow(vec2 uv){return vec2(.0002*sin(uv.y*5.+T*.2),-.0016-B1.x*.0022);}
vec3 blendFb(vec3 c,vec3 h,vec2 uv){h=fade8(h,.95);return mix(c,max(c,h*.94),.72);}` },
    // ---------------------------------------------------------------- CHROMATIC FLOW
    // Rivers of liquid colour: space is folded twice and marbled into bands that stream across the screen,
    // each band its own colour, lit like a wet surface, with a slower river showing through underneath.
    { id: 'chromatic', cost: 2, name: 'Chromatic Flow', tag: 'Rivers of liquid colour',
      aff: { bass: .1, bright: .4, drive: .3, tempo: .2, calm: 0, regular: .1, vocal: .8 }, pals: ['neon', 'sunset', 'aurora', 'ultraviolet', 'rosegold'],
      src: `
float mar(vec2 p,float t,float k,out vec2 w){
 vec2 a=vec2(fbm(p+vec2(0.,t*.07)),fbm(p+vec2(5.2,1.3)-vec2(t*.06,0.)));
 w=vec2(fbm(p+k*a+vec2(1.7,9.2)+vec2(t*.05,0.)),fbm(p+k*a+vec2(8.3,2.8)-vec2(0.,t*.045)));
 return fbm(p+k*w);
}
vec3 band(float idx){
 float sel=.36+.3*mod(idx,2.)+.2*step(.7,fract(idx*.618));
 return hueTurn(ramp(sel),1.1*sin(idx*1.7+B4.y*3.+SEED*6.));
}
vec3 world(vec2 uv){
 float t=T*.9;
 vec2 p=uv*(1.15-EV*.1);float r=length(p);
 float sg=(r-KT*.8)/.16;float surge=exp(-sg*sg)*exp(-KT*2.)*X1.x;
 p*=1.-surge*.05-B1.x*.035*MV;
 vec2 tw=rot(.25*sin(t*.03)+B1.z*.12*sin(t*.11))*p;
 tw+=B1.z*.035*vec2(sin(tw.y*3.+t*.4),cos(tw.x*2.5-t*.35));
 float fB=fbm(tw*.7+vec2(t*.01,0.)+11.+vec2(sin(t*.05),cos(t*.04))*.6);
 float bandsB=fB*5.+tw.y*1.2-t*.05;
 vec3 col=band(floor(bandsB)+40.)*(.1+.12*smoothstep(.3,.7,fB));
 float k=1.9+B1.x*.26*MV+surge*.18+B2.w*.2;
 vec2 q=tw*vec2(.8,1.3)+vec2(-t*.03,t*.01);
 vec2 w;float f=mar(q,t+B4.x*.5,k,w);
 float nb=3.6+EV*1.2+B2.w*1.6;
 float bd=(tw.y*1.4+f*2.6+w.x*1.6)*nb*.75-t*.13-B4.x*.3;
 float idx=floor(bd),fr=fract(bd);
 vec3 cA=band(idx),cB=band(idx+1.);
 vec3 liq=mix(cA,cB,smoothstep(.45,1.,fr));
 liq*=.7+.45*smoothstep(0.,.8,fr);
 float lines=.5+.5*sin(f*46.+w.y*18.-t*.3);
 liq*=.86+.22*pow(lines,2.+B1.w*4.);
 float s1=(1.-fr)*14.;liq*=1.-.55*exp(-s1*s1)-.3*exp(-fr*25.);
 float fx=fbm(q+vec2(.02,0.)+k*w),fy=fbm(q+vec2(0.,.02)+k*w);
 vec3 n=normalize(vec3((f-fx)*6.,(f-fy)*6.,1.));
 float dif=.55+.45*dot(n,normalize(vec3(-.5,.6,.65)));
 float sp=pow(max(dot(reflect(vec3(0.,0.,-1.),n),normalize(vec3(-.35,.5,.8))),0.),26.);
 liq*=dif*(.75+.35*smoothstep(.2,.8,f));
 liq+=mix(cB,P3,.5)*sp*(.34+B2.w*.25+B2.z*.3);
 float edge=exp(-abs(fr-.06)*(40.+B1.w*40.));
 liq+=mix(cB,hueTurn(P3,2.6),.4)*edge*(.14+B1.w*.4+B2.z*.3);
 float body=smoothstep(.2,.42,f+.06*sin(t*.07));
 col=mix(col,liq,body*(.88+.1*B2.w));
 col+=liq*.08*(1.-body);
 col+=mix(P2,P3,.5)*surge*.1;
 return col*(1.-.22*dot(uv,uv));
}
vec2 flow(vec2 uv){return vec2(.0012+B2.w*.001,0.);}
vec3 blendFb(vec3 c,vec3 h,vec2 uv){return mix(c,h,.3);}` },
    // ---------------------------------------------------------------- PRISMATIC DEPTHS
    // Layers of folded, translucent colour coming toward you without end: each layer is a new fractal
    // pattern, split into spectrum colours by its depth and slope, and dissolves as it passes the screen.
    { id: 'prismatic', cost: 2, name: 'Prismatic Depths', tag: 'Endless layers of prismatic colour',
      aff: { bass: .2, bright: .5, drive: .4, tempo: .3, calm: -.2, regular: .4, vocal: .1 }, pals: ['ultraviolet', 'neon', 'abyss', 'aurora', 'acid'],
      src: `
vec3 lay(vec2 p,float t,float sd,float it){
 vec2 z=p;
 vec2 c=vec2(.52+.08*sin(t*.045+sd)+B1.z*.02*sin(t*.25+sd*2.),.62+.08*cos(t*.035+sd*1.7));
 float acc=0.,edge=0.;
 mat2 R=rot(t*.02+sd+B1.z*.12*sin(t*.12+sd));
 for(int i=0;i<7;i++){
  if(float(i)>=it)break;
  z=abs(R*z)/max(dot(z,z),.06)-c;
  acc+=exp(-length(z)*2.2);
  edge+=exp(-abs(z.x*z.y)*(20.+B1.w*30.));
 }
 return vec3(acc/it,edge/it,length(z));
}
vec3 world(vec2 uv){
 float t=T*.8;vec2 p=uv;
 float zt=t*.04+B4.x*.2;
 float breath=1.+B1.x*.05*MV*sin(t*.9)+B1.x*.03*MV;
 float it=(Q<.5?3.:Q<1.5?4.:5.)+floor(B2.w*1.3);
 vec3 col=P0*.3;
 float hz=fbm(p*.8+vec2(t*.01,-t*.008));
 col+=mix(P1,hueTurn(P2,2.1),hz)*smoothstep(.4,.8,hz)*.07;
 for(int L=0;L<3;L++){
  float fl=float(L);
  float ph=fract(zt+fl/3.);
  float sc=exp2(2.3-ph*2.9)*breath;
  float vis=smoothstep(0.,.25,ph)*smoothstep(1.,.72,ph);
  float sd=floor(zt+fl/3.)*1.7+fl*2.3+SEED*5.;
  vec2 q=rot(sd+t*.012*(fl-1.))*p*sc*.5;
  vec3 ly=lay(q,t,sd,it);
  float h=ly.x*2.2+ly.z*.35+ph*.6+sd*.13+t*.02+B4.y;
  vec3 pc=mix(ramp(.25+fract(h)*.6),irid(h)*irid(h)*1.25,.62);
  pc=mix(pc,hueTurn(ramp(.6+.3*sin(h*3.)),1.2+fl),.25);
  float dens=smoothstep(.1,.46,ly.x);
  col=mix(col,col*.22+pc*1.05,dens*vis*.88);
  col*=1.-vis*(1.-dens)*.42;
  col+=mix(pc,hueTurn(P3,2.4),.4)*ly.y*vis*(.5+B1.w*.3+B2.z*.5);
  col+=pc*pow(dens,3.)*vis*(.4+B1.x*.15+B2.x*.25);
 }
 col+=mix(P2,hueTurn(P3,2.),.5)*exp(-dot(p,p)*3.)*(.06+B2.w*.07+B2.x*.08);
 return col*(1.-.25*dot(uv,uv));
}
vec2 flow(vec2 uv){return -uv*(.0025+B2.x*.006);}
vec3 blendFb(vec3 c,vec3 h,vec2 uv){return mix(c,h,.36);}` },
    // ================================================================ HYPERSPACE
    // The worlds below belong to Hyperspace (its own home tile). They share a few pieces (HYP): a flight
    // route that never repeats (sums of waves that never line up), a camera that rides it and banks into the
    // bends, and a tunnel tracer. Flight time T is measured from the start of each tunnel plus a random start
    // along the route, so every visit is a different stretch and the numbers stay small and exact.
    // X1 = roll (turns over on snares), slow twist, kick nudge, kick strength.
    // ---------------------------------------------------------------- WORMHOLE
    { id: 'wormhole', set: 'hyper', cost: 1, name: 'Wormhole', tag: 'A living tunnel of liquid light',
      aff: { bass: .7, bright: -.1, drive: .3, tempo: .1, calm: .1, regular: 0, vocal: .2 }, pals: ['ultraviolet', 'abyss', 'neon', 'magma', 'aurora', 'midnight'],
      src: HYP + `
float wh(float th,float z){
 vec2 w=vec2(cos(th),sin(th));
 float n=n1(w*1.7+vec2(z*.36,-z*.25));
 float v=n1(w*3.3+vec2(z*.75+n*1.7,z*.3-T*.18));
 float h=n*.55+(1.-abs(2.*v-1.))*.45;
 if(Q>.5)h+=(n1(w*7.+vec2(-z*1.4,z*.9+T*.25))-.5)*.12;
 return h;
}
vec3 world(vec2 uv){
 float Z=T*4.4+B4.x*.35;
 vec3 ro,rd;cam(uv,Z,1.3,1.02-B2.x*.1,ro,rd);
 float steps=Q<.5?18.:Q<1.5?26.:34.;
 float t=0.,d=1.;vec3 p=ro;vec2 q=vec2(0.);
 for(int i=0;i<34;i++){
  if(float(i)>=steps)break;
  p=ro+rd*t;q=p.xy-pth(p.z)*1.3;
  float rad=1.12+.13*sin(p.z*.7+T*.5)+.09*sin(p.z*.23-T*.31)+B1.x*.1;
  d=rad-length(q);
  if(d<.004+.004*t||t>30.)break;
  t+=d*.9;
 }
 float zz=p.z,th=atan(q.y,q.x)+zz*.2+T*.12+X1.y;
 float e=.05+.006*t;
 float h=wh(th,zz),ha=wh(th+e,zz),hz=wh(th,zz+e);
 vec3 rin=-normalize(vec3(q,0.)+1e-5),tg=vec3(-rin.y,rin.x,0.);
 vec3 n=normalize(rin-(tg*(ha-h)+vec3(0.,0.,1.)*(hz-h))/e*.55);
 vec3 r=reflect(rd,n);
 float face=clamp(dot(n,-rd),0.,1.),fres=pow(1.-face,3.);
 // what the liquid wall mirrors: the dark tube, the light at the end, and bands of coloured light going by
 float ra=atan(r.y,r.x);
 vec3 env=mix(P0*.5,P1*.7,smoothstep(-.4,.7,r.z));
 env+=mix(P2,P3,.5)*pow(max(r.z,0.),5.)*(.7+B2.x*.5);
 float bars=smoothstep(.55,.95,sin(ra*3.+zz*.35-T*.9)*.5+.5);
 env+=mix(P2,irid(ra*.3+zz*.06+B4.y)*P2*1.4,.5)*bars*(.4+B1.z*.5);
 vec3 c=env*(.22+.78*fres)+ramp(.1+.5*h)*(.05+.2*h);
 float sp=pow(max(dot(r,normalize(vec3(-rin.xy*.5,1.))),0.),26.);
 c+=mix(P2,P3,.7)*sp*(.5+B2.z*.6+B1.w*.4);
 // light gathers in the valleys and runs down the tunnel
 float val=smoothstep(.5,.2,h);
 float band=pow(.5+.5*sin(zz*1.4-T*3.2+h*4.),3.);
 float kz=zz-Z-KT*16.;float pulse=exp(-kz*kz*.8)*exp(-KT*1.4)*X1.w;
 c+=mix(P1,P2,.6)*val*(.16+.5*band+B1.x*.5+B2.x*.4);
 c+=mix(P2,P3,.6)*pulse*(.35+val*.8);
 float crest=smoothstep(.72,.95,h);
 c+=irid(h*1.5+zz*.05+B4.y)*mix(P2,vec3(1.),.25)*crest*(.2+B1.w*.6+B2.z*.6);
 float fg=exp(-t*.1);
 vec3 deep=mix(P0,P1,.6)*.55+mix(P1,P2,.5)*(.06+B1.x*.12+B3.y*.2);
 c=c*fg+deep*(1.-fg);
 float far=smoothstep(12.,30.,t);
 c+=mix(P2,P3,.55)*far*far*(.5+B2.w*.2+B2.x*.25);
 return c*(1.-.28*dot(uv,uv));
}
vec2 flow(vec2 uv){return uv*(.0035+B2.x*.007+B3.z*.005);}
vec3 blendFb(vec3 c,vec3 h,vec2 uv){return mix(c,h,.3);}` },
    // ---------------------------------------------------------------- LIGHTSPEED
    { id: 'lightspeed', set: 'hyper', cost: 0, name: 'Lightspeed', tag: 'Stars pulled into lines of light',
      aff: { bass: 0, bright: .6, drive: .7, tempo: .7, calm: -.5, regular: .2, vocal: -.1 }, pals: ['midnight', 'abyss', 'neon', 'chrome', 'ultraviolet', 'sunset'],
      src: HYP + `
vec3 world(vec2 uv){
 vec2 c=uv-vec2(sin(T*.11)+.5*sin(T*.071+2.),cos(T*.093)+.4*sin(T*.057))*.1;
 c=rot(X1.x*.55+X1.z)*c;
 float r=length(c)+1e-4,a=atan(c.y,c.x),w=1./r,lr=log(r);
 vec2 e=vec2(cos(a),sin(a));
 float sp=1.+B2.w*.5+B3.z*.6;
 vec3 col=P0*.35;
 // far clouds the stars are flying out of
 float neb=fbm(e*1.2+vec2(lr*1.05-T*.2,lr*.6+SEED*9.));
 float neb2=n1(e*2.4+vec2(-lr*1.6+T*.27,lr+3.));
 col+=ramp(.15+neb*.6)*smoothstep(.42,.85,neb)*(.22+.3*neb2)*(.5+B1.z*.6)*smoothstep(.02,.3,r)*smoothstep(1.3,.3,r);
 for(int L=0;L<5;L++){
  if(Q<.5&&L==3)break;
  if(Q<1.5&&L==4)break;
  float fl=float(L);
  float N=34.+fl*26.;
  float u=a/6.2832*N,v=w*(.42+fl*.2)+T*(1.2+fl*.75)*sp;
  vec2 id=vec2(floor(u),floor(v));
  vec4 h=hs(vec2(mod(id.x,N)+fl*41.,mod(id.y,256.)));
  vec2 f=vec2(fract(u),fract(v))-.5;
  float dx=(f.x-(h.y-.5)*.7)*6.2832/N*r;
  float wd=.0016+.0045*r*(.5+h.z);
  float line=exp(-dx*dx/(wd*wd));
  float body=smoothstep(.5,-.42,f.y)*smoothstep(-.5,-.44,f.y);
  float head=exp(-(f.y+.4)*(f.y+.4)*90.);
  float on=step(.8-fl*.02,h.x)*smoothstep(.03+fl*.012,.22+fl*.03,r);
  vec3 sc=mix(ramp(.42+h.z*.5),P3,.12+.45*head);
  if(h.w>.6)sc=mix(sc,hueTurn(P2,1.2+h.z*3.)*1.1,.7);
  col+=sc*on*line*(body*(.28+h.w*.5)+head*1.2)*(.8+B1.w*.9+B2.z*.7);
 }
 // faint rings of light going by, like the ribs of a tunnel
 float gate=pow(.5+.5*sin(6.2832*(w*.26+T*.55*sp)),40.);
 col+=mix(P1,P2,.6)*gate*smoothstep(.06,.5,r)*(.05+B1.x*.22+B3.y*.2);
 float rr=KT*1.5;float sh=(r-rr)/(.012+rr*.04);
 col+=mix(P2,P3,.5)*exp(-sh*sh)*exp(-KT*2.6)*X1.w*.7;
 col+=mix(P2,P3,.5)*exp(-r*r*1400.)*(.8+B2.x*.6);
 col+=mix(P1,P2,.6)*exp(-r*7.)*(.34+B2.w*.3+B1.x*.25);
 return col*(1.-.25*dot(uv,uv));
}
vec2 flow(vec2 uv){return uv*(.008+B2.x*.012+B2.w*.008);}
vec3 blendFb(vec3 c,vec3 h,vec2 uv){return max(c,fade8(h,.74+B2.w*.1));}` },
    // ---------------------------------------------------------------- LIGHT TUNNEL
    { id: 'gates', set: 'hyper', cost: 1, name: 'Light Tunnel', tag: 'A corridor of light gates at full speed',
      aff: { bass: .3, bright: .3, drive: .6, tempo: .5, calm: -.3, regular: .8, vocal: -.2 }, pals: ['neon', 'midnight', 'ultraviolet', 'sunset', 'acid', 'chrome'],
      src: HYP + `
vec3 world(vec2 uv){
 float NS=SEED<.34?6.:SEED<.67?8.:4.;
 float seg=6.2832/NS,hw=1.1*tan(seg*.5);
 float Z=T*6.+B4.x*.4;
 vec3 ro,rd;cam(uv,Z,.85,1.-B2.x*.09,ro,rd);
 float steps=Q<.5?18.:Q<1.5?26.:34.;
 float t=0.,d=1.,pa=0.,haze=0.,tw=.035*sin(SEED*40.);vec3 p=ro;vec2 q=vec2(0.);
 for(int i=0;i<34;i++){
  if(float(i)>=steps)break;
  p=ro+rd*t;q=rot(p.z*tw)*(p.xy-pth(p.z)*.85);
  float aa=atan(q.y,q.x)+seg*.5;
  pa=mod(aa,seg)-seg*.5;
  d=1.1-length(q)*cos(pa);
  if(d<.003+.003*t||t>42.)break;
  // light hanging in the air at each gate
  haze+=exp(-abs(fract(p.z*.5)-.5)*9.)*d*exp(-t*.07);
  t+=d*.92;
 }
 float fi=floor((atan(q.y,q.x)+seg*.5)/seg);
 float fx=length(q)*sin(pa);
 float zc=p.z*.5,fz=fract(zc)-.5,id=floor(zc);
 float row=7.+floor(SEED*90.);
 vec4 h=hs(vec2(mod(id,256.),row));
 vec4 hf=hs(vec2(mod(fi+NS,NS)+3.,row+1.));
 float chase=pow(.5+.5*sin(id*.8-T*5.),3.);
 float kz=p.z-Z-KT*22.;float pulse=exp(-kz*kz*.35)*exp(-KT*1.6)*X1.w;
 float lit=.3+.7*chase+pulse*1.2+B2.x*.4;
 vec3 rc=hueTurn(ramp(.45+.55*h.x),(h.y-.5)*1.5);
 if(h.z>.74)rc=mix(rc,irid(h.y+B4.y)*mix(P2,vec3(1.),.25),.6);
 vec2 nq=rot(-p.z*tw)*(-vec2(cos(fi*seg),sin(fi*seg)));
 float face=clamp(dot(vec3(nq,0.),-rd),0.,1.),graze=pow(1.-face,1.5);
 float bar=exp(-abs(fz)*90.);
 float glow=exp(-abs(fz)*7.);
 float sheen=exp(-abs(fz)*2.2);
 float edge=exp(-(hw-abs(fx))*26.);
 float gx=abs(fract(fx/hw*2.)-.5),gz=abs(fract(zc*4.)-.5);
 float grid=Q>.5?smoothstep(.46,.5,max(gx,gz)):0.;
 float pan=.75+.25*hs(vec2(floor(fx/hw*2.+8.)+fi*5.,mod(floor(zc*4.),256.))).x;
 vec3 c=(P0*.4+P1*.06)*pan;
 c+=rc*glow*.3*lit;
 c+=rc*sheen*graze*.4*lit*pan;
 c+=mix(rc,P3,.35)*bar*(1.+lit);
 c+=mix(P2,P3,.3)*edge*(.35+.35*chase+B1.w*.5+B2.z*.4);
 // strips of light running along some of the walls
 float dash=smoothstep(.0,.06,fract(zc*.5-T*1.6+hf.y)-.45)*step(.5,hf.x);
 c+=mix(P2,P3,.5)*exp(-abs(fx)*46.)*dash*(.45+B1.z*.7+B2.z*.5);
 c-=P1*grid*.03;c=max(c,0.);
 c+=P1*grid*.1*glow*3.;
 float fg=exp(-t*.055);
 vec3 deep=mix(P0,P1,.7)*.4+mix(P1,P2,.5)*(B1.x*.1+B3.y*.2);
 c=c*fg+deep*(1.-fg);
 c+=mix(P1,P2,.55)*haze*(.2+.3*chase+B1.x*.25+B2.x*.2);
 float far=smoothstep(22.,42.,t);
 c+=mix(P2,P3,.5)*far*far*(.5+B2.x*.25+B2.w*.2);
 return c*(1.-.26*dot(uv,uv));
}
vec2 flow(vec2 uv){return uv*(.003+B2.x*.007);}
vec3 blendFb(vec3 c,vec3 h,vec2 uv){return mix(c,max(c,fade8(h,.88)),.28);}` },
    // ---------------------------------------------------------------- PLASMA CONDUIT
    { id: 'conduit', set: 'hyper', cost: 2, name: 'Plasma Conduit', tag: 'Veils of glowing gas wrapped round the route',
      aff: { bass: .5, bright: .1, drive: -.1, tempo: -.3, calm: .7, regular: -.2, vocal: .6 }, pals: ['aurora', 'rosegold', 'ultraviolet', 'abyss', 'sunset', 'magma'],
      src: HYP + `
vec3 world(vec2 uv){
 float Z=T*3.2+B4.x*.3;
 vec3 ro,rd;cam(uv,Z,1.,1.-B2.x*.08,ro,rd);
 float per=Q<.5?9.:Q<1.5?11.:13.;
 float t=0.;vec3 acc=vec3(0.);float tr=1.;
 // three veils, one inside the other: the ray goes through the inner ones to reach the outer
 for(int k=0;k<3;k++){
  float fk=float(k);
  if(Q<.5&&k==0)continue;
  float R=.62+fk*.34+B1.x*.05*(fk+1.);
  float d=1.;vec3 p=ro;vec2 q=vec2(0.);
  for(int i=0;i<13;i++){
   if(float(i)>=per)break;
   p=ro+rd*t;q=p.xy-pth(p.z);
   d=R+.07*sin(p.z*(.8+fk*.3)+T*.4+fk*2.)-length(q);
   if(d<.004+.004*t||t>26.)break;
   t+=d*.95;
  }
  if(t>26.)break;
  float th=atan(q.y,q.x)+p.z*(.16+fk*.07)*(fk==1.?-1.:1.)+X1.y+fk*2.1;
  vec2 w=vec2(cos(th),sin(th));
  float zz=p.z+fk*13.;
  float n=n1(w*(1.3+fk*.5)+vec2(zz*.42,-zz*.3)+T*.05);
  float m=n1(w*(3.+fk)+vec2(-zz*.9+n*1.8,zz*.5)-T*.09);
  float veil=smoothstep(.42,.7,n*.6+m*.4);
  float fil=pow(1.-abs(2.*m-1.),8.)*smoothstep(.3,.6,n);
  float fine=Q>.5?pow(1.-abs(2.*n1(w*9.+vec2(zz*1.7,-zz*1.1+m*2.))-1.),10.)*veil:0.;
  vec3 ec=ramp(.2+.6*n+.16*sin(zz*.31+SEED*6.+fk));
  ec=mix(ec,irid(m*1.2+zz*.04+B4.y+fk*.3)*mix(P2,vec3(1.),.2),.3);
  float fo=exp(-t*.11);
  float al=(fk>1.5?.55+.45*veil:veil*.85);
  vec3 lc=ec*(.12+.9*veil)*(.7+B1.z*.6+B3.w*.4);
  lc+=mix(P2,P3,.6)*fil*(.5+B2.y*1.8+B1.w*.8);
  lc+=P3*fine*(.2+B2.z*.6);
  acc+=tr*fo*lc*(fk>1.5?.6:1.);
  tr*=1.-al*fo;
  t+=.06;
 }
 vec2 fwd=rd.xy/max(rd.z,.2);
 vec3 bgc=P0*.5+mix(P2,P3,.5)*exp(-dot(fwd,fwd)*11.)*(.6+B2.x*.4+B2.w*.3)+P1*exp(-dot(fwd,fwd)*1.8)*.26;
 vec3 c=acc+bgc*tr;
 return c*(1.-.26*dot(uv,uv));
}
vec2 flow(vec2 uv){return uv*(.0035+B2.x*.006);}
vec3 blendFb(vec3 c,vec3 h,vec2 uv){return mix(c,h,.34);}` },
    // ---------------------------------------------------------------- EVENT HORIZON
    { id: 'horizon', set: 'hyper', cost: 1, name: 'Event Horizon', tag: 'Falling forever into a spiral of light',
      aff: { bass: .6, bright: -.3, drive: .1, tempo: -.2, calm: .4, regular: .2, vocal: .3 }, pals: ['magma', 'sunset', 'ultraviolet', 'rosegold', 'abyss', 'acid'],
      src: HYP + `
vec3 world(vec2 uv){
 float arms=SEED<.4?2.:SEED<.75?3.:4.;
 vec2 c=uv-vec2(sin(T*.09),cos(T*.073+1.))*.07;
 c=rot(X1.x*.4+X1.z)*c;
 float r=length(c)+1e-4,a=atan(c.y,c.x),lr=log(r);
 vec2 e=vec2(cos(a),sin(a));
 float t=T*.5;
 float dp=lr*1.15+t*1.25+B4.x*.1;
 float n=fbm(e*(1.15+.25*sin(lr*1.3+t*.2))+vec2(dp*1.2,-dp*.75));
 float n3=n1(e*3.1+vec2(-dp*2.3,dp*1.4));
 float spc=a*arms/6.2832+lr*(1.25+.2*sin(t*.13))-t*.3;
 float band=pow(.5+.5*sin(6.2832*(spc+n*.85)),2.2);
 float fine=pow(.5+.5*sin(6.2832*(spc*3.+n*1.8+n3*.6+dp*.4)),5.);
 float rh=.105+B1.x*.02+B4.w*.012;
 float heat=exp(-(r-rh)*3.);
 // cool at the rim of the disc, hot where it falls in
 vec3 dc=ramp(.12+.5*n+.38*heat);
 dc=mix(dc,hueTurn(dc,1.3),(1.-heat)*.5*n3);
 vec3 col=dc*(.12+.85*band*(.4+n));
 col+=mix(P2,P3,.3+.5*heat)*fine*band*(.2+B1.w*.5+B2.z*.5);
 col+=irid(spc*.5+n+B4.y)*P2*fine*(1.-band)*.16;
 col*=.35+1.6*heat*(.8+B1.x*.5);
 // sparks caught in the spiral
 if(Q>.5){
  float K=6.*arms;vec2 g=vec2(spc*6.,dp*2.2);vec2 id=floor(g);vec4 h=hs(vec2(mod(id.x,K)+11.,mod(id.y,256.)));
  vec2 f=fract(g)-.5-(h.yz-.5)*.6;
  col+=mix(P2,P3,.7)*step(.55,h.x)*exp(-dot(f,f)*(160.+h.w*500.))*(.6+B1.w*1.2+B2.z)*smoothstep(rh+.05,.3,r);
 }
 float hole=smoothstep(rh,rh+.035,r);
 float rg=(r-rh-.03)/.016;
 float kr=KT*.9+rh;float ks=(r-kr)/(.015+KT*.05);
 col*=hole;
 col+=mix(P2,P3,.65)*exp(-rg*rg)*(.75+B1.x*.5+B2.x*.5)*(.7+.3*sin(a*arms+t*2.+n*6.));
 col+=mix(P2,P3,.4)*exp(-ks*ks)*exp(-KT*2.2)*X1.w*.5*hole;
 return col*(1.-.24*dot(uv,uv));
}
vec2 flow(vec2 uv){float r=length(uv)+1e-3;return (uv*(.003+B2.x*.006)+vec2(-uv.y,uv.x)*.0035)*smoothstep(.08,.3,r);}
vec3 blendFb(vec3 c,vec3 h,vec2 uv){return mix(c,max(c,fade8(h,.9)),.36);}` }
  ];

  // Particles: every point's position is computed on the GPU from four random numbers and the music.
  var PVS = 'attribute vec4 s;' + UNI + `
uniform float SHA,SHB,MORPH,PS,ASP,SPIN,GAIN;
varying vec3 vC;
mat2 rot(float a){float c=cos(a),s=sin(a);return mat2(c,-s,s,c);}
vec3 ramp(float t){t=clamp(t,0.,1.);return t<.3333?mix(P0,P1,t*3.):t<.6666?mix(P1,P2,(t-.3333)*3.):mix(P2,P3,(t-.6666)*3.);}
vec3 shape(float id,vec4 s){
 float u=s.x*6.2832,v=s.y;
 if(id<.5){float z=v*2.-1.,rr=sqrt(max(0.,1.-z*z));float k=.62+.26*step(.5,s.z)+.07*sin(z*9.+u*3.+T*.4);return vec3(rr*cos(u),rr*sin(u),z)*k;}
 if(id<1.5){float w=v*6.2832,a=.75,b=.27+.08*sin(u*3.+T*.3);return vec3((a+b*cos(w))*cos(u),(a+b*cos(w))*sin(u),b*sin(w));}
 if(id<2.5){float rr=pow(v,.62)*1.15,arm=floor(s.z*3.)/3.*6.2832,ang=arm+rr*4.6+(s.w-.5)*.7*(1.-rr*.5)-T*.05;return vec3(rr*cos(ang),(s.z-.5)*.14*(1.25-rr),rr*sin(ang));}
 if(id<3.5){vec2 g=s.xy*2.6-1.3;return vec3(g.x,.2*sin(g.x*4.+T*.8)+.2*cos(g.y*3.5-T*.6),g.y);}
 if(id<4.5){float t=s.x*18.85;return vec3(sin(t*.5)*.95,cos(t*.3333+1.)*.6,sin(t*.25+2.)*.85)+(s.yzw-.5)*.16;}
 return vec3((s.xy-.5)*vec2(5.2,3.2),fract(s.z-T*.012-B4.x*.02)*4.2-1.9);
}
void main(){
 P0=PA0;P1=PA1;P2=PA2;P3=PA3;
 vec3 a=shape(SHA,s),b=shape(SHB,s);
 float m=smoothstep(0.,1.,clamp(MORPH*1.4-s.w*.4,0.,1.));
 vec3 p=mix(a,b,m);
 float ns=s.z*40.;
 if(SPIN>.5){
  vec3 dir=normalize(p+vec3(1e-3));
  p+=dir*(B1.x*.16+B2.x*.2*s.w)+vec3(sin(T*.7+ns),cos(T*.6+ns*1.3),sin(T*.5+ns*.7))*(.03+B1.z*.07+B2.y*.1);
  p.xz=rot(T*.1+B4.x*.15)*p.xz;p.yz=rot(.5+sin(T*.04)*.4)*p.yz;
 }
 float z=p.z+2.4;
 vec2 q=p.xy/z*2.3;
 gl_Position=vec4(q.x/ASP,q.y,0.,1.);
 gl_PointSize=max(1.,PS*(1.+B2.z*s.z*1.6)/z*(.55+s.w));
 float tw=SPIN>.5?1.:(.5+.5*sin(TR*3.+ns))*smoothstep(-1.9,-1.,p.z)*smoothstep(2.3,1.6,p.z);
 vec3 pc=ramp(.34+.62*fract(s.z+B4.y*.5));
 if(s.y>.86)pc=mix(pc,.5+.5*cos(6.2832*(s.x+B4.y+vec3(0.,.33,.67))),.6);
 vC=pc*(.2+.34*s.w+B2.z*.3*s.y+B3.w*.1+B2.x*.12)*GAIN*tw;
}`;
  var PFS = PREC + 'varying vec3 vC;void main(){float d=length(gl_PointCoord-.5);gl_FragColor=vec4(vC*smoothstep(.5,.08,d),1.);}';
  var FS_COPY = PREC + 'uniform sampler2D src;uniform vec2 R;void main(){gl_FragColor=texture2D(src,gl_FragCoord.xy/R);}';
  var FS_DOWN = PREC + `uniform sampler2D src;uniform vec2 R;
void main(){vec2 u=gl_FragCoord.xy/R,o=.6/R;
 vec3 c=(texture2D(src,u+o).rgb+texture2D(src,u-o).rgb+texture2D(src,u+vec2(o.x,-o.y)).rgb+texture2D(src,u+vec2(-o.x,o.y)).rgb)*.25;
 float l=max(c.r,max(c.g,c.b));gl_FragColor=vec4(c*smoothstep(.45,.95,l),1.);}`;
  var FS_BLUR = PREC + `uniform sampler2D src;uniform vec2 R,D;
void main(){vec2 u=gl_FragCoord.xy/R,a=D*1.385/R,b=D*3.231/R;
 gl_FragColor=vec4(texture2D(src,u).rgb*.227+(texture2D(src,u+a).rgb+texture2D(src,u-a).rgb)*.316+(texture2D(src,u+b).rgb+texture2D(src,u-b).rgb)*.0703,1.);}`;
  // Final colour: a slight colour fringe on kicks, glow, a tone curve that keeps hue and saturation
  // (it scales by the brightest channel, so bright colours never bleach to white), vignette and dither.
  var FS_FINAL = PREC + `uniform sampler2D src,blm;uniform vec2 R;uniform float K,BLM,HQ,TR,BRT,HUE;
void main(){
 vec2 u=gl_FragCoord.xy/R,c=u-.5;vec3 col;
 if(HQ>.5){float ca=.0012+K*.0045;col=vec3(texture2D(src,u+c*ca).r,texture2D(src,u).g,texture2D(src,u-c*ca).b);}
 else col=texture2D(src,u).rgb;
 col+=texture2D(blm,u).rgb*BLM;
 if(HUE>.002){vec3 hk=vec3(.57735);float hc=cos(HUE),hs=sin(HUE);col=max(col*hc+cross(hk,col)*hs+hk*dot(hk,col)*(1.-hc),0.);}
 col*=BRT;
 float l=max(col.r,max(col.g,col.b))+1e-4;
 col*=(1.-exp(-l*1.55))/l;
 float g=dot(col,vec3(.299,.587,.114));
 col=max(mix(vec3(g),col,1.16),0.);
 col*=1.-dot(c,c)*.55;
 col+=(fract(sin(dot(gl_FragCoord.xy,vec2(12.9898,78.233))+TR)*43758.5453)-.5)/255.;
 gl_FragColor=vec4(col,1.);
}`;

  // Colours: dark to bright. The brightest stop is a tinted light, never plain white.
  var PALETTES = {
    abyss: { name: 'Abyss', c: [[.01, .02, .06], [.03, .2, .5], [.1, .7, .95], [.7, 1, .95]], warm: 0 },
    magma: { name: 'Magma', c: [[.04, .005, .01], [.45, .04, .02], [1, .38, .05], [1, .85, .4]], warm: 1 },
    ultraviolet: { name: 'Ultraviolet', c: [[.02, 0, .06], [.28, .03, .55], [.85, .2, .95], [1, .7, .95]], warm: .45 },
    aurora: { name: 'Aurora', c: [[0, .03, .04], [.02, .35, .3], [.2, .95, .5], [.75, 1, .7]], warm: .1 },
    rosegold: { name: 'Rose Gold', c: [[.04, .01, .03], [.5, .08, .25], [1, .4, .45], [1, .82, .6]], warm: .85 },
    acid: { name: 'Acid', c: [[.01, .04, .01], [.1, .4, .05], [.7, 1, .1], [1, 1, .55]], warm: .4 },
    midnight: { name: 'Midnight', c: [[0, .01, .05], [.05, .1, .5], [.35, .4, 1], [.8, .85, 1]], warm: .05 },
    sunset: { name: 'Sunset', c: [[.05, 0, .08], [.55, .05, .4], [1, .45, .15], [1, .85, .45]], warm: .9 },
    chrome: { name: 'Liquid Chrome', c: [[.012, .016, .03], [.1, .16, .3], [.38, .6, .85], [.72, .88, 1]], warm: .2 },
    neon: { name: 'Neon', c: [[.03, 0, .06], [.05, .3, .75], [1, .1, .6], [.6, 1, 1]], warm: .5 }
  };

  // ==================================================================
  // SETTINGS — kept under their own keys
  // ==================================================================
  var RANGES = { speed: [.2, 2], movement: [0, 2], audio: [.3, 2], bass: [.3, 2], colorSpeed: [.25, 3], brightness: [.6, 1.5], detail: [0, 2], complexity: [0, 2] };
  var DEFAULTS = { v: 1, world: 'mercury', color: 'auto', auto: true, speed: 1, movement: 1, audio: 1, bass: 1, colorSpeed: 1, brightness: 1, detail: 1, complexity: 1, lowMotion: false, touch: true };
  var PAL_ORDER = ['abyss', 'neon', 'ultraviolet', 'magma', 'aurora', 'rosegold', 'acid', 'midnight', 'sunset', 'chrome'];
  var PLAY_V = [10, 30, 60], PLAY_C = [10, 20, 30];
  var S = null, presets = [], play = null;
  // Two experiences share this engine, each with its own worlds, settings, saved looks and Play All:
  // Liquid Dreams X, and Hyperspace (the endless flight through wormholes and light tunnels).
  var MODES = { ldx: { set: 'ldx', key: 'ldx', title: 'Liquid Dreams X', world: 'mercury' }, hyper: { set: 'hyper', key: 'hsx', title: 'Hyperspace', world: 'wormhole' } };
  var MODE = MODES.ldx;
  function worldsOf(m) { return ALL_WORLDS.filter(function (w) { return (w.set || 'ldx') === m.set; }); }
  var WORLDS = worldsOf(MODE);
  function worldIndex(id) { for (var i = 0; i < WORLDS.length; i++) if (WORLDS[i].id === id) return i; return -1; }
  function normalize(v) {
    var src = v && typeof v === 'object' ? v : {}, n = Object.assign({}, DEFAULTS);
    Object.keys(DEFAULTS).forEach(function (k) { if (k in src && k !== 'v') n[k] = src[k]; });
    if (worldIndex(n.world) < 0) n.world = MODE.world;
    if (n.color !== 'auto' && !PALETTES[n.color]) n.color = 'auto';
    n.auto = n.auto !== false; n.lowMotion = n.lowMotion === true; n.touch = n.touch !== false;
    Object.keys(RANGES).forEach(function (k) { var x = Number(n[k]), r = RANGES[k]; n[k] = Math.max(r[0], Math.min(r[1], isFinite(x) ? x : DEFAULTS[k])); });
    n.v = 1; return n;
  }
  function loadSettings() {
    var saved = readJson(MODE.key + '.settings', null);
    if (!saved && MODE.key !== 'ldx') saved = {};
    if (!saved) {
      // First time here on a box that had the original Liquid Dreams: start from the look tuned there (sliders,
      // Low motion, touch on/off, and the scene if it is one of the five that moved here). Its old saved
      // settings are only read, never changed.
      var old = readJson('liquidDreams.settings', null); saved = {};
      if (old && typeof old === 'object') { ['speed', 'movement', 'audio', 'bass', 'colorSpeed', 'brightness', 'detail', 'complexity', 'lowMotion', 'touch'].forEach(function (k) { if (k in old) saved[k] = old[k]; }); if (worldIndex(old.env) >= 0) saved.world = old.env; }
    }
    S = normalize(saved);
    presets = readJson(MODE.key + '.presets', []); if (!Array.isArray(presets)) presets = [];
    presets = presets.filter(function (q) { return q && typeof q === 'object'; }).map(function (q) { return { name: String(q.name || 'Saved look'), settings: normalize(q.settings) }; });
    var pl = readJson(MODE.key + '.playAll', null) || {}, vis = pl.visual || {}, col = pl.color || {};
    play = { visual: { on: vis.on === true, secs: PLAY_V.indexOf(+vis.secs) >= 0 ? +vis.secs : 30, due: 0 }, color: { on: col.on === true, secs: PLAY_C.indexOf(+col.secs) >= 0 ? +col.secs : 20, due: 0 } };
  }
  function saveSettings() { setPref(MODE.key + '.settings', JSON.stringify(S)); }
  function savePlay() { setPref(MODE.key + '.playAll', JSON.stringify({ visual: { on: play.visual.on, secs: play.visual.secs }, color: { on: play.color.on, secs: play.color.secs } })); }
  function low() { return S.lowMotion; }

  // ==================================================================
  // GL plumbing
  // ==================================================================
  var progs = {}, quad = null, seeds = null, seedCount = 0, noiseTex = null, parallel = null;
  var rtA = null, rtB = null, rtBloom1 = null, rtBloom2 = null, sceneW = 0, sceneH = 0, bloomOn = false;
  var glInfo = {};
  function shader(type, src) { var o = gl.createShader(type); gl.shaderSource(o, src); gl.compileShader(o); return o; }
  function link(name, vs, fs, attr) {
    var p = gl.createProgram(), v = shader(gl.VERTEX_SHADER, vs), f = shader(gl.FRAGMENT_SHADER, fs);
    gl.attachShader(p, v); gl.attachShader(p, f); gl.bindAttribLocation(p, 0, attr || 'p'); gl.linkProgram(p);
    var P = { p: p, v: v, f: f, loc: {}, ok: null, warm: false, name: name };
    progs[name] = P; return P;
  }
  // true once the program has finished linking (never waits when the GPU can compile in the background)
  function linked(P) {
    if (P.ok !== null) return true;
    if (parallel && !gl.getProgramParameter(P.p, parallel.COMPLETION_STATUS_KHR)) return false;
    P.ok = !!gl.getProgramParameter(P.p, gl.LINK_STATUS);
    if (!P.ok) { P.err = (gl.getShaderInfoLog(P.f) || '') + (gl.getShaderInfoLog(P.v) || '') + (gl.getProgramInfoLog(P.p) || ''); LDX.errors.push(P.name + ': ' + P.err); }
    return true;
  }
  function U(P, n) { if (!(n in P.loc)) P.loc[n] = gl.getUniformLocation(P.p, n); return P.loc[n]; }
  function rt(w, h) {
    var tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    var fb = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT);
    return { tex: tex, fb: fb, w: w, h: h };
  }
  function rtFree(t) { if (t && gl) { try { gl.deleteFramebuffer(t.fb); gl.deleteTexture(t.tex); } catch (e) {} } }
  function useQuad(P) { gl.useProgram(P.p); gl.bindBuffer(gl.ARRAY_BUFFER, quad); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0); }
  function bindTex(P, name, unit, tex) { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, tex); gl.uniform1i(U(P, name), unit); }
  function target(t) { gl.bindFramebuffer(gl.FRAMEBUFFER, t ? t.fb : null); if (t) { gl.viewport(0, 0, t.w, t.h); } else gl.viewport(0, 0, cv.width, cv.height); }
  function blit(P, src, dst) { useQuad(P); target(dst); bindTex(P, 'src', 0, src.tex); gl.uniform2f(U(P, 'R'), dst ? dst.w : cv.width, dst ? dst.h : cv.height); gl.drawArrays(gl.TRIANGLES, 0, 3); }

  // Scene buffers follow the governor's level. On a size change the picture is copied into the new
  // buffers first, so the liquid memory (and the screen) never blanks.
  function sizeScene() {
    var L = LEVELS[G.level];
    var w = Math.max(96, Math.round(cv.width * L.s)), h = Math.max(54, Math.round(cv.height * L.s));
    bloomOn = L.bloom;
    if (rtA && w === sceneW && h === sceneH) return;
    var nA = rt(w, h), nB = rt(w, h);
    if (rtA && progs.copy && progs.copy.ok) { blit(progs.copy, rtA, nA); blit(progs.copy, rtA, nB); }
    rtFree(rtA); rtFree(rtB); rtFree(rtBloom1); rtFree(rtBloom2);
    rtA = nA; rtB = nB; sceneW = w; sceneH = h;
    var bw = Math.max(48, Math.round(w / 3)), bh = Math.max(27, Math.round(h / 3));
    rtBloom1 = rt(bw, bh); rtBloom2 = rt(bw, bh);
  }
  function sizeCanvas() {
    if (!cv) return;
    var dpr = Math.min(window.devicePixelRatio || 1, 2), cw = layer.clientWidth || 1280, ch = layer.clientHeight || 720;
    var w = cw * dpr, h = ch * dpr, cap = caps.maxCanvas;
    if (w > cap) { h = h * cap / w; w = cap; }
    cv.width = Math.max(2, Math.round(w)); cv.height = Math.max(2, Math.round(h));
    if (gl) sizeScene();
  }

  // ==================================================================
  // GOVERNOR — adaptive quality from measured frame pacing
  // ==================================================================
  // s = scene resolution as a share of the screen, q = shader detail tier, pt = share of the particles.
  var LEVELS = [
    { s: .26, q: 0, bloom: false, pt: .25 }, { s: .31, q: 0, bloom: false, pt: .35 }, { s: .36, q: 0, bloom: true, pt: .5 },
    { s: .42, q: 1, bloom: true, pt: .5 }, { s: .5, q: 1, bloom: true, pt: .7 }, { s: .58, q: 1, bloom: true, pt: .8 },
    { s: .66, q: 2, bloom: true, pt: 1 }, { s: .76, q: 2, bloom: true, pt: 1 }, { s: .88, q: 2, bloom: true, pt: 1 }, { s: 1, q: 2, bloom: true, pt: 1 }
  ];
  var FLOOR_FULL = 2;   // below this, a locked half rate looks better than a blurrier full rate
  var caps = { maxCanvas: 1920, maxLevel: 9, memGb: 2, particles: 16000 };
  var G = null;
  function newGovernor() {
    return { mode: 'full', level: caps.memGb >= 4 ? 4 : 2, vs: 16.67, vsN: 0, parity: 0, win: { n: 0, late: 0, sum: 0, skip: 20 }, stable: 0, lastUpAt: -1, winIndex: 0,
      ceil: 99, ceilUntil: 0, ceilBackoff: 30000, probing: false, fullRetryAt: 0, fullBackoff: 60000, downs: [], thermal: 0, thermalAt: 0, thermalCap: false,
      ring: new Float32Array(600), ringN: 0, ringI: 0, dropped: 0, drawn: 0, startedAt: 0, changes: 0, locked: false };
  }
  // No set-up and no test to run: the first guess comes from the graphics chip's name and the RAM, every
  // frame after that is measured, and what a world could hold is saved. A world not seen yet starts from
  // what the others learned (shifted by how heavy it is). A different chip starts over by itself.
  function gpuGuess() {
    var r = String(glInfo.renderer || '').toLowerCase(), m;
    if ((m = /adreno[^0-9]*(\d)\d\d/.exec(r))) return +m[1] >= 7 ? 8 : +m[1] === 6 ? 6 : +m[1] === 5 ? 4 : 2;
    if ((m = /mali-g(\d+)/.exec(r))) return +m[1] >= 76 ? 6 : +m[1] >= 71 ? 5 : +m[1] >= 51 ? 3 : 2;
    if (/mali-t[78]/.test(r)) return 2;
    if (/mali|powervr|sgx|vivante|videocore/.test(r)) return 1;
    if (/apple|nvidia|geforce|radeon|intel/.test(r)) return 7;
    return caps.memGb >= 6 ? 5 : caps.memGb >= 4 ? 4 : 2;
  }
  function govSave() {
    try {
      var all = readJson('ldx.perf', {}); if (all.gpu !== glInfo.renderer) all = { gpu: glInfo.renderer, worlds: {} };
      var w = WORLDS[D.world];
      all.worlds[w.id] = { mode: G.mode, level: G.level };
      all.base = G.level + w.cost - (G.mode === 'half' ? 3 : 0);
      setPref('ldx.perf', JSON.stringify(all));
    } catch (e) {}
  }
  function govLoad(worldId) {
    var all = readJson('ldx.perf', {}), same = all && all.gpu === glInfo.renderer, w = same && all.worlds ? all.worlds[worldId] : null, cost = 0;
    WORLDS.forEach(function (x) { if (x.id === worldId) cost = x.cost; });
    if (w && LEVELS[w.level]) { G.mode = w.mode === 'half' ? 'half' : 'full'; G.level = Math.min(caps.maxLevel, w.level); G.source = 'remembered'; }
    else {
      var base = (same && isFinite(all.base) ? all.base : gpuGuess()) - cost;
      if (base >= FLOOR_FULL) { G.mode = 'full'; G.level = Math.min(caps.maxLevel, base); } else { G.mode = 'half'; G.level = clamp(base + 3, 0, caps.maxLevel); }
      G.source = same && isFinite(all.base) ? 'learned from other worlds' : 'first guess from the chip';
    }
    G.probing = false; G.goodRun = 0; govReset();
  }
  function govReset() { G.win = { n: 0, late: 0, sum: 0, skip: 20 }; G.stable = 0; }
  function govApply() { G.changes++; sizeScene(); govReset(); }
  function govDown(now) {
    if (G.goodRun >= 10) G.downs.push(now);   // a step down after a long steady spell: the box is slowing (heat)
    G.stable = 0; G.goodRun = 0;
    if (G.probing) {            // the try at every-refresh failed: back to the locked half rate, retry later
      G.probing = false; G.mode = 'half'; G.level = Math.min(caps.maxLevel, G.level + 3);
      G.fullRetryAt = now + G.fullBackoff; G.fullBackoff = Math.min(600000, G.fullBackoff * 2); return govApply();
    }
    if (G.winIndex - G.lastUpAt <= 2 && G.lastUpAt >= 0) {   // the step up was too much: hold below it for a while
      G.ceil = G.level - 1; G.ceilUntil = now + G.ceilBackoff; G.ceilBackoff = Math.min(300000, G.ceilBackoff * 2);
    }
    if (G.level > (G.mode === 'full' ? FLOOR_FULL : 0)) G.level--;
    else if (G.mode === 'full') { G.mode = 'half'; G.level = Math.min(caps.maxLevel, G.level + 2); G.fullRetryAt = now + G.fullBackoff; }
    else return;
    govApply();
  }
  function govUp(now) {
    var ceil = now < G.ceilUntil ? G.ceil : 99, top = Math.min(caps.maxLevel, ceil, G.thermalCap ? 4 : 99);
    if (G.level < top) { G.level++; G.lastUpAt = G.winIndex; return govApply(); }
    // at the top of the half rate with room to spare: try every refresh at a lower resolution
    if (G.mode === 'half' && G.level >= 6 && now > G.fullRetryAt && !G.thermalCap) { G.mode = 'full'; G.level -= 3; G.probing = true; govApply(); }
  }
  function govFrame(now, dt) {
    G.ring[G.ringI] = dt; G.ringI = (G.ringI + 1) % G.ring.length; if (G.ringN < G.ring.length) G.ringN++;
    G.drawn++;
    var tgt = G.vs * (G.mode === 'half' ? 2 : 1);
    if (dt > tgt * 1.45) G.dropped += Math.max(1, Math.round(dt / tgt) - 1);
    if (G.locked) return;
    var w = G.win;
    if (w.skip > 0) { w.skip--; return; }
    w.n++; w.sum += dt; if (dt > tgt * 1.45) w.late++;
    if (w.n < 60 && (w.sum < 1500 || w.n < 12)) return;   // a window is 60 frames, or a second and a half when frames are slow
    var mean = w.sum / w.n, lateShare = w.late / w.n;
    G.win = { n: 0, late: 0, sum: 0, skip: 0 }; G.winIndex++;
    // heat: the box reports it (Android 10+), or the picture keeps having to step down
    if (now - G.thermalAt > 5000) {
      G.thermalAt = now;
      try { if (A && A.thermalStatus) G.thermal = Number(A.thermalStatus()) || 0; } catch (e) {}
      G.downs = G.downs.filter(function (t) { return now - t < 180000; });
      G.thermalCap = G.thermal >= 3 || (G.thermalCap && G.thermal >= 2) || G.downs.length >= 3;
      if (G.thermal >= 3 && (G.mode === 'full' || G.level > 4)) { G.mode = 'half'; G.level = Math.min(G.level, 4); G.fullRetryAt = now + 300000; return govApply(); }
    }
    if (lateShare > .1 || mean > tgt * 1.12) { if (mean > tgt * 2 && G.level > (G.mode === 'full' ? FLOOR_FULL : 0) + 1 && !G.probing) G.level--; govDown(now); }
    else if (lateShare <= .02 && mean < tgt * 1.05) {
      if (G.probing) { G.probing = false; G.fullBackoff = 60000; }
      G.goodRun = (G.goodRun || 0) + 1;
      if (++G.stable >= 2) { G.stable = 0; govUp(now); }
      if (G.goodRun === 3 || G.winIndex % 10 === 0) { G.source = 'measured'; if (!D.benchmark) govSave(); }
    } else G.stable = 0;
  }
  function govStats() {
    var n = G.ringN; if (!n) return { fps: 0, low1: 0, frameMs: 0 };
    var a = Array.prototype.slice.call(G.ring, 0, n).sort(function (x, y) { return x - y; }), sum = 0;
    for (var i = 0; i < n; i++) sum += a[i];
    var mean = sum / n, p99 = a[Math.min(n - 1, Math.floor(n * .99))];
    return { fps: 1000 / mean, low1: 1000 / p99, frameMs: mean, worstMs: a[n - 1] };
  }

  // ==================================================================
  // MUSIC — the shared six-band analysis, plus the raw spectrum balance for a song's character
  // ==================================================================
  var mu = null, tapPrev = null, tapOn = false, rawNow = [0, 0, 0, 0, 0, 0], rawAt = 0;
  function newMusic() {
    return { live: false, bass: 0, sub: 0, lowmid: 0, mid: 0, high: 0, air: 0, kick: 0, snare: 0, hat: 0, energy: 0, build: 0, drop: 0, vocal: 0, frac: 0, bpm: 120,
      kickAt: -1e9, kickStr: 0, push: 0, pushS: 0, kickN: 0, snareN: 0, kp: [0, 0], kickHit: false, snareHit: false, hatHit: false, dropHit: false, beat: 0,
      eFast: 0, eSlow: 0, sectionAt: -1e9, sectionHold: 0, section: false, kickTimes: [],
      // the song's character (0..1 each): slow averages, measured against this session's own norms
      feat: { bass: .5, bright: .5, drive: .3, tempo: .5, calm: .5, regular: .5, vocal: .3 },
      avg: { bassR: .5, brightR: .15 }, norm: { bassR: .5, brightR: .15, bassV: .02, brightV: .01 } };
  }
  function tap() {
    var nx = window.Nexus || (window.Nexus = {});
    tapPrev = nx._meter6; tapOn = true;
    nx._meter6 = function (a, b, c, d, e, f) {
      rawNow[0] = +a || 0; rawNow[1] = +b || 0; rawNow[2] = +c || 0; rawNow[3] = +d || 0; rawNow[4] = +e || 0; rawNow[5] = +f || 0; rawAt = performance.now();
      if (tapPrev) tapPrev(a, b, c, d, e, f);
    };
    nx._meter6._ldx = true;
  }
  function untap() { if (tapOn && window.Nexus && window.Nexus._meter6 && window.Nexus._meter6._ldx) window.Nexus._meter6 = tapPrev; tapOn = false; tapPrev = null; }
  function listen(now, dt) {
    var M = null, s = dt / 1000;
    function ez(cur, tg, up, dn) { return cur + (tg - cur) * (1 - Math.exp(-dt / (tg > cur ? up : dn))); }
    if (MU && MU.musicTick) { try { M = MU.musicTick(now, dt || 16); } catch (e) { M = null; } }
    var live = !!(M && M.live);
    mu.live = live; mu.kickHit = mu.snareHit = mu.hatHit = mu.dropHit = false;
    if (live) {
      mu.bass = ez(mu.bass, Math.max(M.sub * .5 + M.bass * .5, M.kick * .75), 60, 380);
      mu.sub = ez(mu.sub, M.sub, 80, 500); mu.lowmid = ez(mu.lowmid, M.lowmid, 120, 500); mu.mid = ez(mu.mid, M.lowmid * .35 + M.mid * .65, 120, 600);
      mu.high = ez(mu.high, Math.max(M.high, M.hat * .6), 50, 300); mu.air = ez(mu.air, M.air, 50, 300);
      mu.kick = M.kick; mu.snare = M.snare; mu.hat = M.hat;
      mu.energy = ez(mu.energy, Math.min(1, M.energy * 1.25), 200, 1200);
      mu.build = M.build; mu.drop = M.dropEnv || 0; mu.frac = M.frac; mu.beat = M.beat; mu.bpm = M.bpm;
      // voice / lead melody: sustained midrange that the drums do not explain
      var perc = Math.max(M.kick, M.snare);
      mu.vocal = ez(mu.vocal, sat(((M.mid * .75 + M.lowmid * .45) * (1 - .55 * perc) - .12) * 1.4), 180, 700);
      if (M.kickHit) {
        mu.kickHit = true; mu.kickStr = M.strength; mu.push += .1 + M.strength * .2; mu.kickN++;
        mu.kp = [(((mu.kickN * .618034) % 1) - .5) * 1.3, (((mu.kickN * .381966 + .2) % 1) - .5) * .8];
        if (now - mu.kickAt < 1500) { mu.kickTimes.push(now - mu.kickAt); if (mu.kickTimes.length > 8) mu.kickTimes.shift(); }
        mu.kickAt = now;
      }
      if (M.snareHit) { mu.snareHit = true; mu.snareN++; }
      if (M.hatHit) mu.hatHit = true;
      if (M.drop) mu.dropHit = true;
      // sections: the three-second energy leaving the twenty-second energy
      mu.eFast += (M.energy - mu.eFast) * Math.min(1, s / 3); mu.eSlow += (M.energy - mu.eSlow) * Math.min(1, s / 20);
      mu.sectionHold = Math.abs(mu.eFast - mu.eSlow) > .2 ? mu.sectionHold + dt : 0;
      mu.section = false;
      if (mu.sectionHold > 1500 && now - mu.sectionAt > 12000) { mu.section = true; mu.sectionAt = now; mu.sectionHold = 0; }
      // character
      var F = mu.feat, k = Math.min(1, s / (D && now - D.songAt < 7000 ? 2 : 8)), tot = 0, i;
      for (i = 0; i < 6; i++) tot += rawNow[i];
      if (tot > .004 && now - rawAt < 1500) {
        var bassR = (rawNow[0] + rawNow[1]) / tot, brightR = (rawNow[4] + rawNow[5]) / tot, kn = Math.min(1, s / 240), N = mu.norm;
        mu.avg.bassR += (bassR - mu.avg.bassR) * k; mu.avg.brightR += (brightR - mu.avg.brightR) * k;
        N.bassR += (bassR - N.bassR) * kn; N.brightR += (brightR - N.brightR) * kn;
        N.bassV += (Math.pow(mu.avg.bassR - N.bassR, 2) - N.bassV) * kn; N.brightV += (Math.pow(mu.avg.brightR - N.brightR, 2) - N.brightV) * kn;
        F.bass = sat(.5 + (mu.avg.bassR - N.bassR) / (Math.sqrt(N.bassV) * 3 + .03));
        F.bright = sat(.5 + (mu.avg.brightR - N.brightR) / (Math.sqrt(N.brightV) * 3 + .02));
      }
      F.drive += (sat(M.activity * .7 + M.energy * .6) - F.drive) * k;
      F.calm += (sat(1 - M.activity * 1.6 - M.energy * .5) - F.calm) * k;
      F.tempo += (sat((M.bpm - 75) / 95) - F.tempo) * k;
      F.vocal += (mu.vocal - F.vocal) * k;
      if (mu.kickTimes.length >= 5) {
        var m = 0, v = 0; mu.kickTimes.forEach(function (x) { m += x; }); m /= mu.kickTimes.length;
        mu.kickTimes.forEach(function (x) { v += (x - m) * (x - m); }); v = Math.sqrt(v / mu.kickTimes.length) / m;
        F.regular += (sat(1 - v * 5) - F.regular) * k;
      } else F.regular += (0 - F.regular) * k * .3;
    } else {
      var d = Math.exp(-dt / 500);
      mu.bass *= d; mu.sub *= d; mu.lowmid *= d; mu.mid *= d; mu.high *= d; mu.air *= d; mu.kick *= d; mu.snare *= d; mu.hat *= d; mu.energy *= d; mu.build *= d; mu.drop *= d; mu.vocal *= d;
      mu.frac = (mu.frac + s / 1.6) % 1; mu.section = false;
    }
    mu.pushS += (mu.push - mu.pushS) * Math.min(1, dt / 220);
    if (mu.push > 2000) { mu.push -= 2000; mu.pushS -= 2000; }
  }

  // ==================================================================
  // DIRECTOR — which world, which colours, when to change
  // ==================================================================
  var D = null;
  function newDirector() {
    return { world: 0, prevWorld: -1, since: 0, xf: 1, xfDur: 3200, maxDwell: 90000, pending: null, pendingAt: 0,
      pal: 'abyss', palC: null, T: 40 + Math.random() * 200, tBase: 0, journey: Math.random(), seed: Math.random(), song: '', songSeed: 1, songAt: 0, songPoll: 0, songPick: 0,
      rnd: rng((Date.now() ^ 0x9e3779b9) >>> 0), bolts: [0, 0, 0, 0], boltA: [0, 2, 4, 5], sym: 6, symT: 6, spin: 0, spinDir: 1, spinE: 1, twist: 0, kickRot: 0,
      sha: 0, shb: 0, morph: 1, morphAt: 0, wave: null, grav: { x: 0, y: 0, held: false, s: 0, v: 0 }, hue: 0, hueT: 0, compileAt: 0, compileNext: 0, benchmark: null };
  }
  function pickPalette(w, avoid) {
    var list = WORLDS[w].pals, warmWant = mu.live ? sat(.25 + mu.feat.bass * .6 - mu.feat.bright * .3 + mu.feat.drive * .15) : D.rnd();
    var best = list[0], bs = -1e9;
    list.forEach(function (id, i) {
      if (id === avoid) return;
      var sc = -Math.abs(PALETTES[id].warm - warmWant) * 1.2 - i * .06 + D.rnd() * .5;
      if (sc > bs) { bs = sc; best = id; }
    });
    return best;
  }
  function scoreWorlds() {
    var F = mu.feat, out = [];
    WORLDS.forEach(function (w, i) {
      var sc = 0; if (mu.live) Object.keys(w.aff).forEach(function (k) { sc += w.aff[k] * ((F[k] || 0) - .5) * 2; });
      // each song leans its own way: the same track always pulls toward the same worlds
      var sr = rng(D.songSeed + i * 7919)(); sc += (sr - .5) * (mu.live ? .9 : 0) + D.rnd() * (mu.live ? .35 : 2);
      if (i === D.world) sc = -1e9; else if (i === D.prevWorld) sc -= 1.2;
      out.push(sc);
    });
    return out;
  }
  function chooseWorld() { var s = scoreWorlds(), b = 0; for (var i = 1; i < s.length; i++) if (s[i] > s[b]) b = i; return b; }
  function worldProg(i) { return progs['w:' + WORLDS[i].id] || link('w:' + WORLDS[i].id, VS, HEAD + WORLDS[i].src + FOOT); }
  function goWorld(i, now, dur, instant) {
    i = ((i % WORLDS.length) + WORLDS.length) % WORLDS.length;
    var P = worldProg(i);
    if (!linked(P)) { D.pending = { to: i, dur: dur, at: now }; return false; }   // still compiling: start when it is ready
    if (!P.ok) return false;
    D.pending = null;
    if (i === D.world && D.benchmark) return true;
    if (G && D.since && !D.benchmark) govSave();
    D.prevWorld = D.world; D.world = i; D.since = now; D.xf = instant ? 1 : 0; D.xfDur = (dur || 3200) * (low() ? 1.6 : 1);
    D.seed = D.rnd(); D.tBase = D.T; D.maxDwell = (mu.live ? 70000 : 60000) + D.rnd() * 40000;
    if (!D.wave) D.pal = S.color === 'auto' ? pickPalette(i, D.pal) : S.color;
    if (!D.palC) D.palC = PALETTES[D.pal].c.map(function (c) { return c.slice(); });
    var pt = WORLDS[i].particles;
    if (pt) { D.sha = D.shb = pt.shape < 0 ? Math.floor(D.rnd() * 5) : pt.shape; D.morph = 1; D.morphAt = now; }
    if (G && !D.benchmark) { govLoad(WORLDS[i].id); sizeScene(); }
    if (!D.benchmark && S.world !== WORLDS[i].id) { S.world = WORLDS[i].id; saveSettings(); }
    play.visual.due = 0; if (ui) syncUi();
    return true;
  }
  function direct(now, dt) {
    var s = dt / 1000, w = WORLDS[D.world], dwell = now - D.since, i;
    // song identity (title + artist): a new song gets its own seed, a fresh palette and, soon after, a world chosen for it
    if (now > D.songPoll) {
      D.songPoll = now + 2000;
      var title = '';
      try { if (LDX._song) title = LDX._song; else if (A && A.nowPlaying) { var np = JSON.parse(A.nowPlaying() || '{}'); var tt = np.title && np.title !== 'null' ? String(np.title).trim() : '', ar = np.artist && np.artist !== 'null' ? String(np.artist).trim() : ''; title = tt ? tt + '|' + ar : ''; trackLabel(np.playing && tt ? tt + (ar ? ' — ' + ar : '') : ''); } } catch (e) {}
      if (title && title !== D.song) { var first = !D.song; D.song = title; D.songSeed = hashStr(title); D.songAt = now; D.songPick = now + 6000; D.journey = (D.songSeed % 1000) / 1000; }
    }
    if (D.xf < 1) D.xf = Math.min(1, D.xf + dt / D.xfDur);
    if (D.pending) { if (now - D.pending.at > 6000) D.pending = null; else goWorld(D.pending.to, now, D.pending.dur); }
    else if (play.visual.on && !D.benchmark) {
      // Visual Play All: every world in order on its own clock (it takes over from the music's choice)
      if (!play.visual.due) play.visual.due = now + play.visual.secs * 1000; else if (now >= play.visual.due && D.xf >= 1) goWorld(D.world + 1, now, 2400);
    }
    else if (S.auto && D.xf >= 1 && !D.benchmark) {
      var barStart = !mu.live || (mu.frac < .12 && mu.beat % 4 === 0);
      if (D.songPick && now > D.songPick) { D.songPick = 0; if (dwell > 5000) goWorld(chooseWorld(), now, 2600); }
      else if (mu.dropHit && dwell > 20000) goWorld(chooseWorld(), now, 1300);
      else if (mu.section && dwell > 28000) D.sectionDue = now;
      else if (D.sectionDue && (barStart || now - D.sectionDue > 2500)) { D.sectionDue = 0; goWorld(chooseWorld(), now, 2800); }
      else if (dwell > D.maxDwell && (barStart || dwell > D.maxDwell + 2500)) goWorld(chooseWorld(), now, mu.live ? 3200 : 4500);
    }
    if (play.color.on && !D.benchmark) { if (!play.color.due) play.color.due = now + play.color.secs * 1000; else if (now >= play.color.due) { colorShift(true); play.color.due = now + play.color.secs * 1000; } } else play.color.due = 0;
    // time and colour flow with the music
    var lo = low();
    var tempoK = mu.live ? clamp(Math.sqrt(mu.bpm / 120), .8, 1.3) : 1;
    D.T += s * (mu.live ? (.45 + mu.energy * .9 + mu.mid * .3) * tempoK : .5) * S.speed * (lo ? .4 : 1) * (.6 + .4 * Math.min(1.5, S.movement));
    D.journey += s * (.004 + mu.energy * .012 + mu.vocal * .006) * S.colorSpeed * (lo ? .4 : 1);
    var tp = PALETTES[D.pal].c, k = 1 - Math.exp(-dt / (2200 / S.colorSpeed * (lo ? 1.6 : 1)));
    for (i = 0; i < 4; i++) for (var c = 0; c < 3; c++) D.palC[i][c] += (tp[i][c] - D.palC[i][c]) * k;
    // world-specific motion
    for (i = 0; i < 4; i++) D.bolts[i] *= Math.exp(-dt / 170);
    if (mu.kickHit) { D.bolts[0] = .6 + mu.kickStr * .6; D.boltA[0] = D.rnd() * TAU; if (mu.kickStr > .75) { D.bolts[1] = mu.kickStr; D.boltA[1] = D.boltA[0] + 1.6 + D.rnd() * 3; } D.kickRot += (D.rnd() - .5) * .12; }
    if (mu.snareHit) { D.bolts[2] = 1; D.boltA[2] = D.rnd() * TAU; D.bolts[3] = .7; D.boltA[3] = D.boltA[2] + 2 + D.rnd() * 2; D.spinDir = -D.spinDir; }
    if (mu.live) { var hold = .1 + mu.energy * .28 + mu.mid * .12; for (i = 0; i < 2; i++) { if (D.bolts[i * 2] < hold) { if (D.rnd() < dt / 900) D.boltA[i * 2] += (D.rnd() - .5) * 1.4; D.bolts[i * 2] = hold; } } }
    D.spinE += (D.spinDir - D.spinE) * Math.min(1, dt / 500);
    D.spin += s * D.spinE * (.05 + mu.energy * .12 + mu.mid * .06);
    var SYM = [6, 4, 8, 5, 3, 6, 8, 12];
    D.symT = SYM[(Math.floor((mu.live ? mu.beat : now / 2400) / 16) + Math.floor(D.seed * 8)) % SYM.length];
    D.sym += (D.symT - D.sym) * Math.min(1, dt / 420); if (Math.abs(D.sym - D.symT) < .004) D.sym = D.symT;
    D.twist += s * (.03 + mu.high * .1);
    // particle shapes: a new form every sixteen beats (or on a drop), spread across the swarm
    if (w.particles && w.particles.shape < 0) {
      if (D.morph < 1) D.morph = Math.min(1, D.morph + dt / (mu.live ? 2400 : 4000));
      else if (now - D.morphAt > (mu.live ? Math.max(6000, 16 * 60000 / mu.bpm) : 14000) || (mu.dropHit && now - D.morphAt > 3000)) {
        D.sha = D.shb; D.shb = (D.shb + 1 + Math.floor(D.rnd() * 4)) % 5; D.morph = 0; D.morphAt = now;
      }
    }
    // Gravity Point: a damped spring. Held, it pulls in hard; released, it overshoots outward and settles.
    var g = D.grav, K = g.held ? 42 : 16, Dm = g.held ? 10 : 3.6;
    g.v += (((g.held ? 1 : 0) - g.s) * K - g.v * Dm) * s; g.s = clamp(g.s + g.v * s, -.45, 1.15);
    if (!g.held && Math.abs(g.s) < .002 && Math.abs(g.v) < .004) { g.s = 0; g.v = 0; }
    D.hue += (D.hueT - D.hue) * Math.min(1, dt / (D.hueT > D.hue ? 900 : 1400));
    if (D.wave) { D.wave.r += s * (lo ? .75 : 1.15); if (D.wave.r > D.wave.max) { var wq = D.wave.queued; D.wave = null; if (wq) startWave(wq.x, wq.y); } }
    // the other worlds compile quietly in the background, one at a time, never during a change
    if (D.xf >= 1 && now > D.compileAt && D.compileNext < WORLDS.length) {
      var P = worldProg(D.compileNext);
      if (linked(P)) { warm(P); D.compileNext++; D.compileAt = now + (parallel ? 300 : 2500); if (!parallel) govReset(); }
    }
  }
  // first use of a program can stall on a phone GPU: draw one tiny off-screen frame ahead of time
  function warm(P) {
    if (P.warm || !P.ok || !rtBloom2) return; P.warm = true;
    try { useQuad(P); gl.bindFramebuffer(gl.FRAMEBUFFER, rtBloom2.fb); gl.viewport(0, 0, 2, 2); setWorldUniforms(P, 0, 2, 2); gl.drawArrays(gl.TRIANGLES, 0, 3); } catch (e) {}
  }

  // ==================================================================
  // FRAME
  // ==================================================================
  var lastRaf = 0, lastDraw = 0, frames = 0;
  function setWorldUniforms(P, now, w, h) {
    var L = LEVELS[G.level], c = D.palC, pl = P.p;
    gl.uniform2f(U(P, 'R'), w, h); gl.uniform2f(U(P, 'KP'), mu.kp[0], mu.kp[1]);
    gl.uniform1f(U(P, 'T'), WORLDS[D.world].set === 'hyper' ? D.T - D.tBase + 20 + D.seed * 400 : D.T); gl.uniform1f(U(P, 'TR'), (now / 1000) % 3600); gl.uniform1f(U(P, 'Q'), S.complexity < .6 ? Math.max(0, L.q - 1) : L.q);
    gl.uniform1f(U(P, 'XF'), D.xf); gl.uniform1f(U(P, 'KT'), Math.min(9, (now - mu.kickAt) / 1000));
    gl.uniform1f(U(P, 'EV'), sat((now - D.since) / 60000 * (.5 + .5 * S.complexity))); gl.uniform1f(U(P, 'SEED'), D.seed);
    // sensitivity, bass response and fine detail shape what the picture hears; Low motion softens it
    var lo = low(), re = S.audio * (lo ? .35 : 1), bk = re * S.bass, dk = re * (.4 + .6 * S.detail), m1 = Math.min;
    gl.uniform4f(U(P, 'B1'), m1(1, mu.bass * bk), m1(1, mu.lowmid * re), m1(1, mu.mid * re), m1(1, mu.high * dk));
    gl.uniform4f(U(P, 'B2'), m1(1, mu.kick * bk), m1(1, mu.snare * re), m1(1, mu.hat * dk), m1(1, mu.energy * re));
    gl.uniform4f(U(P, 'B3'), mu.frac, mu.build * re, lo ? 0 : mu.drop, m1(1, mu.vocal * re));
    gl.uniform4f(U(P, 'B4'), mu.pushS * (lo ? .3 : 1), D.journey % 64, m1(1, mu.air * dk), m1(1, mu.sub * bk));
    var id = WORLDS[D.world].id;
    var bz = lo ? .3 : re;
    if (id === 'plasma') { gl.uniform4f(U(P, 'X1'), m1(1.2, D.bolts[0] * bz), m1(1.2, D.bolts[1] * bz), m1(1.2, D.bolts[2] * bz), m1(1.2, D.bolts[3] * bz)); gl.uniform4f(U(P, 'X2'), D.boltA[0], D.boltA[1], D.boltA[2], D.boltA[3]); }
    else if (id === 'hypnos') gl.uniform4f(U(P, 'X1'), D.sym, D.spin, D.twist, D.spinE);
    else if (WORLDS[D.world].set === 'hyper') gl.uniform4f(U(P, 'X1'), D.spin, D.twist, D.kickRot, mu.kickStr);   // roll, slow twist, kick nudge, kick strength
    else gl.uniform4f(U(P, 'X1'), id === 'fractal' ? D.kickRot : mu.kickStr, 0, 0, 0);
    gl.uniform3f(U(P, 'TP'), D.grav.x, D.grav.y, 0); gl.uniform1f(U(P, 'GS'), D.grav.s); gl.uniform1f(U(P, 'MV'), S.movement * (lo ? .45 : 1));
    var wv = D.wave, o = wv ? wv.from : c;
    gl.uniform4f(U(P, 'CW'), wv ? wv.x : 0, wv ? wv.y : 0, wv ? wv.r : 0, wv ? 1 : 0);
    gl.uniform3fv(U(P, 'PA0'), c[0]); gl.uniform3fv(U(P, 'PA1'), c[1]); gl.uniform3fv(U(P, 'PA2'), c[2]); gl.uniform3fv(U(P, 'PA3'), c[3]);
    gl.uniform3fv(U(P, 'PB0'), o[0]); gl.uniform3fv(U(P, 'PB1'), o[1]); gl.uniform3fv(U(P, 'PB2'), o[2]); gl.uniform3fv(U(P, 'PB3'), o[3]);
  }
  function render(now) {
    var W = WORLDS[D.world], P = worldProg(D.world), L = LEVELS[G.level];
    if (!linked(P) || !P.ok) return false;
    // 1. the world, reading its own previous frame
    useQuad(P); target(rtA);
    bindTex(P, 'prev', 0, rtB.tex); bindTex(P, 'nz', 1, noiseTex);
    setWorldUniforms(P, now, rtA.w, rtA.h);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    // 2. particles, added as light
    var pt = W.particles, PP = progs.points;
    if (pt && PP && linked(PP) && PP.ok) {
      var n = Math.floor(seedCount * pt.frac * L.pt * (D.xf < 1 ? D.xf : 1));
      if (n > 0) {
        gl.useProgram(PP.p); gl.bindBuffer(gl.ARRAY_BUFFER, seeds); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 0, 0);
        setWorldUniforms(PP, now, rtA.w, rtA.h);
        gl.uniform1f(U(PP, 'SHA'), D.sha); gl.uniform1f(U(PP, 'SHB'), D.shb); gl.uniform1f(U(PP, 'MORPH'), D.morph);
        gl.uniform1f(U(PP, 'PS'), pt.size * rtA.h / 300); gl.uniform1f(U(PP, 'ASP'), rtA.w / rtA.h); gl.uniform1f(U(PP, 'SPIN'), pt.spin);
        gl.uniform1f(U(PP, 'GAIN'), pt.gain * Math.sqrt(seedCount * pt.frac / Math.max(1, n)) * (pt.spin ? 16000 / seedCount : 1));
        gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE);
        gl.drawArrays(gl.POINTS, 0, n);
        gl.disable(gl.BLEND);
      }
    }
    // 3. glow
    if (bloomOn) {
      var Dn = progs.down, Bl = progs.blur;
      blit(Dn, rtA, rtBloom1);
      useQuad(Bl); target(rtBloom2); bindTex(Bl, 'src', 0, rtBloom1.tex); gl.uniform2f(U(Bl, 'R'), rtBloom2.w, rtBloom2.h); gl.uniform2f(U(Bl, 'D'), 1, 0); gl.drawArrays(gl.TRIANGLES, 0, 3);
      target(rtBloom1); bindTex(Bl, 'src', 0, rtBloom2.tex); gl.uniform2f(U(Bl, 'D'), 0, 1); gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    // 4. the screen
    var F = progs.final; useQuad(F); target(null);
    bindTex(F, 'src', 0, rtA.tex); bindTex(F, 'blm', 1, rtBloom1.tex);
    gl.uniform2f(U(F, 'R'), cv.width, cv.height); gl.uniform1f(U(F, 'K'), low() ? 0 : Math.min(1, (mu.kick * .6 + mu.drop * .5) * S.audio));
    gl.uniform1f(U(F, 'BRT'), S.brightness); gl.uniform1f(U(F, 'HUE'), D.hue * 1.4);
    gl.uniform1f(U(F, 'BLM'), bloomOn ? .55 + mu.energy * .2 : 0); gl.uniform1f(U(F, 'HQ'), L.q > 0 ? 1 : 0); gl.uniform1f(U(F, 'TR'), (now / 1000) % 61);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    var t = rtA; rtA = rtB; rtB = t; frames++;
    return true;
  }
  function step(now, dt) {
    listen(now, dt); direct(now, dt);
    if (D.benchmark) benchTick(now);
    var ok = render(now);
    if (ok && !firstShown) { firstShown = true; cv.style.opacity = '1'; }
    if (statsOn && now - statsAt > 500) { statsAt = now; paintStats(); }
  }
  var firstShown = false;
  function frame(now) {
    if (!alive) return;
    raf = requestAnimationFrame(frame);
    var d = now - lastRaf; lastRaf = now;
    // the display's refresh interval, learned from undisturbed frames
    if (d > 5 && d < 45) { if (d < G.vs * .8) G.vs += (d - G.vs) * .3; else if (d < G.vs * 1.25 || G.vsN < 5) G.vs += (d - G.vs) * (G.vsN < 20 ? .2 : .02); G.vsN++; }
    if (G.mode === 'half') { G.parity ^= 1; if (G.parity) return; }
    var dt = Math.min(100, Math.max(0, now - lastDraw)); lastDraw = now;
    if (document.hidden) return;
    govFrame(now, dt);
    step(now, dt);
  }

  // ==================================================================
  // DEVELOPER SPEED TEST — not part of normal use and has no button: the governor above does all tuning by
  // itself. LDX.benchmark() runs every world at three fixed levels for diagnostics
  // ==================================================================
  var BENCH_LEVELS = [2, 5, 8];
  function benchStart(done, secs) {
    D.benchmark = { i: 0, li: 0, at: 0, secs: secs || 3, out: [], done: done, saved: { world: D.world, mode: G.mode, level: G.level } };
    benchNext(performance.now());
  }
  function benchNext(now) {
    var B = D.benchmark;
    if (B.i >= WORLDS.length) {
      D.benchmark = null; G.locked = false;
      LDX.lastBenchmark = { gpu: glInfo, canvas: [cv.width, cv.height], refreshHz: +(1000 / G.vs).toFixed(1), results: B.out, at: new Date().toISOString() };
      try {
        setPref('ldx.bench', JSON.stringify(LDX.lastBenchmark));
        // start every world where it measured well: the best level that held the refresh rate, else the best that held half
        var all = { gpu: glInfo.renderer, worlds: {} }, hz = 1000 / G.vs;
        B.out.forEach(function (r) {
          if (!r.levels) return; var full = -1, half = -1;
          r.levels.forEach(function (l) { if (l.fps >= hz * .95 && l.low1 >= hz * .7) full = l.level; if (l.fps >= hz * .475 && l.low1 >= hz * .35) half = l.level; });
          all.worlds[r.world] = full >= FLOOR_FULL ? { mode: 'full', level: full } : { mode: 'half', level: Math.max(0, half) };
        });
        setPref('ldx.perf', JSON.stringify(all));
      } catch (e) {}
      goWorld(B.saved.world, now, 1500);
      if (B.done) B.done(LDX.lastBenchmark); return;
    }
    if (!goWorld(B.i, now, 500)) { if (!D.pending) { B.out.push({ world: WORLDS[B.i].id, error: 'shader failed' }); B.i++; B.li = 0; return benchNext(now); } B.at = 0; return; }
    if (B.li === 0) B.out.push({ world: WORLDS[B.i].id, levels: [] });
    G.mode = 'full'; G.parity = 0; G.level = Math.min(caps.maxLevel, BENCH_LEVELS[B.li]); G.locked = true; sizeScene();
    G.ringN = 0; G.ringI = 0; G.dropped = 0; B.at = now; B.warm = true;
  }
  function benchTick(now) {
    var B = D.benchmark; if (!B) return;
    if (D.pending) return; if (!B.at) return benchNext(now);
    if (B.warm && now - B.at > 1000) { B.warm = false; G.ringN = 0; G.ringI = 0; G.dropped = 0; }
    if (now - B.at > B.secs * 1000) {
      var st = govStats();
      B.out[B.out.length - 1].levels.push({ level: G.level, scene: [sceneW, sceneH], fps: +st.fps.toFixed(1), low1: +st.low1.toFixed(1) });
      B.li++; if (B.li >= BENCH_LEVELS.length) { B.li = 0; B.i++; }
      benchNext(now);
    }
  }

  // ==================================================================
  // UI AND TOUCH — dock, controls panel and gestures (the .ld-* styles in style.css)
  // ==================================================================
  var statsOn = false, statsAt = 0, idleTimer = 0, toastTimer = 0, panel = null, clean = false, gestures = {}, pointers = 0;
  var ICONS = {
    exit: '<svg viewBox="0 0 24 24"><path d="M14.5 6.5L9 12l5.5 5.5"/><path d="M9.5 12H20"/><path d="M4 4.5v15"/></svg>',
    next: '<svg viewBox="0 0 24 24"><path d="M9 6l6 6-6 6"/></svg>',
    controls: '<svg viewBox="0 0 24 24"><path d="M4 7h10M18 7h2M4 17h4M12 17h8"/><circle cx="16" cy="7" r="2"/><circle cx="10" cy="17" r="2"/></svg>'
  };
  var CSS = '.ldx-stats{position:absolute;left:1.4vw;top:2vh;white-space:pre;font:clamp(10px,.82vw,13px)/1.5 monospace;background:rgba(0,0,0,.62);padding:10px 14px;border-radius:10px;display:none;max-width:70vw;overflow:hidden;pointer-events:none;color:#eef1f8}';
  function cssCol(c) { return 'rgb(' + c.map(function (v) { return Math.round(Math.min(1, v) * 255); }).join(',') + ')'; }
  function swatch(id) { var c = PALETTES[id].c; return 'linear-gradient(135deg,' + cssCol(c[1]) + ' 0%,' + cssCol(c[2]) + ' 55%,' + cssCol(c[3]) + ' 100%)'; }
  function slider(key, label) { var r = RANGES[key]; return '<label class="ld-slider"><span>' + label + '</span><output data-out="' + key + '"></output><input type="range" min="' + r[0] + '" max="' + r[1] + '" step=".05" data-setting="' + key + '"></label>'; }
  function colorName() { return S.color === 'auto' ? 'Auto · ' + PALETTES[D.pal].name : PALETTES[S.color].name; }
  function buildUi() {
    if (!document.getElementById('ldx-style')) { var st = document.createElement('style'); st.id = 'ldx-style'; st.textContent = CSS; document.head.appendChild(st); }
    ui = document.createElement('div'); ui.className = 'ld-ui ldx-ui';
    ui.innerHTML =
      '<div class="ld-toast" aria-live="polite"></div><div class="ldx-stats"></div>' +
      '<nav class="ld-dock" aria-label="' + MODE.title + '">' +
      '<button class="ld-exit" type="button" data-action="exit" aria-label="Exit ' + MODE.title + '">' + ICONS.exit + '<span>Exit</span></button>' +
      '<div class="ld-dock-mid">' +
      '<button class="ld-next" type="button" data-action="next" aria-label="Next world"><span class="ld-k">World</span><b data-envname></b>' + ICONS.next + '</button>' +
      '<button class="ld-shift" type="button" data-action="shift" aria-label="Color Shift: next palette"><i class="ld-shift-sw" data-shiftsw></i><span class="ld-k">Color Shift</span><b data-palname></b></button>' +
      '</div>' +
      '<button class="ld-ctl" type="button" data-action="controls" aria-label="Show ' + MODE.title + ' controls">' + ICONS.controls + '<span>Controls</span></button>' +
      '</nav>' +
      '<section class="ld-panel ld-hidden" aria-label="' + MODE.title + ' controls">' +
      '<header><div><b>' + MODE.title + '</b><small data-now></small></div><button class="ld-x" type="button" data-action="close" aria-label="Close controls">×</button></header>' +
      '<div class="ld-title">World</div><div class="ld-envs">' + WORLDS.map(function (w) {
        return '<button type="button" data-env="' + w.id + '"><span class="ld-sw" style="background:' + swatch(w.pals[0]) + '"></span><b>' + w.name + '</b><small>' + w.tag + '</small></button>';
      }).join('') + '</div>' +
      '<div class="ld-title">Colour</div><div class="ld-colors">' +
      '<button type="button" data-color="auto"><span class="ld-dot ld-dot-sig"></span>Auto (follows the music)</button>' +
      PAL_ORDER.map(function (k) { return '<button type="button" data-color="' + k + '"><span class="ld-dot" style="background:' + swatch(k) + '"></span>' + PALETTES[k].name + '</button>'; }).join('') + '</div>' +
      '<div class="ld-title">Play All</div><div class="ld-play">' +
      '<div class="ld-play-row" data-play-row="visual"><button type="button" class="ld-play-sw" data-play="visual" aria-pressed="false"></button><span class="ld-play-k">Visual Play All<small>All ' + WORLDS.length + ' worlds, in order</small></span><div class="ld-play-secs">' +
      PLAY_V.map(function (n) { return '<button type="button" data-play-secs="visual:' + n + '">' + (n < 60 ? n + 's' : '1 min') + '</button>'; }).join('') + '</div></div>' +
      '<div class="ld-play-row" data-play-row="color"><button type="button" class="ld-play-sw" data-play="color" aria-pressed="false"></button><span class="ld-play-k">Colour Play All<small>Every palette, world stays</small></span><div class="ld-play-secs">' +
      PLAY_C.map(function (n) { return '<button type="button" data-play-secs="color:' + n + '">' + n + 's</button>'; }).join('') + '</div></div></div>' +
      '<div class="ld-quick"><button type="button" data-action="auto">Music picks</button><button type="button" data-action="lowmotion">Low motion</button><button type="button" data-action="shuffle">Shuffle</button></div>' +
      '<div class="ld-quick" style="margin-top:6px"><button type="button" data-action="clean">Clean screen</button><button type="button" data-action="stats">Stats</button><button type="button" data-action="reset">Defaults</button></div>' +
      '<details class="ld-group" open><summary>Motion</summary>' + slider('speed', 'Animation speed') + slider('movement', 'Movement intensity') + slider('colorSpeed', 'Colour transition speed') + '</details>' +
      '<details class="ld-group"><summary>Sound</summary>' + slider('audio', 'Audio sensitivity') + slider('bass', 'Bass response') + '</details>' +
      '<details class="ld-group"><summary>Look</summary>' + slider('brightness', 'Brightness') + slider('detail', 'Fine detail') + slider('complexity', 'Visual complexity') + '</details>' +
      '<details class="ld-group"><summary>Touch &amp; saved looks</summary>' +
      '<div class="ld-drive"><button type="button" data-action="touch"></button><span>Tap: a new colour spreads from your finger. Press and hold, then drag: Gravity Point. Two fingers: shift hue.</span></div>' +
      '<div class="ld-save"><input data-name maxlength="24" placeholder="Name this look"><button type="button" data-action="save">Save</button></div>' +
      '<div class="ld-presets"></div></details>' +
      '<button class="ld-return" type="button" data-action="exit">Return to Nexus</button></section><div class="ld-track" aria-live="polite"></div>';
    layer.appendChild(ui);
    panel = ui.querySelector('.ld-panel');
    ui.addEventListener('click', onClick); ui.addEventListener('change', onChange); ui.addEventListener('input', onInput);
    presetList(); syncUi(); wake();
  }
  function presetList() {
    var box = ui.querySelector('.ld-presets'); box.innerHTML = '';
    if (!presets.length) { box.innerHTML = '<small class="ld-empty">No saved looks yet</small>'; return; }
    presets.forEach(function (q, i) {
      var row = document.createElement('div'); row.className = 'ld-preset';
      var load = document.createElement('button'); load.type = 'button'; load.dataset.load = String(i); load.textContent = q.name;
      var del = document.createElement('button'); del.type = 'button'; del.dataset.delete = String(i); del.textContent = '×'; del.setAttribute('aria-label', 'Delete ' + q.name);
      row.appendChild(load); row.appendChild(del); box.appendChild(row);
    });
  }
  function syncUi() {
    if (!ui) return;
    var w = WORLDS[D.world];
    ui.querySelectorAll('[data-setting]').forEach(function (el) { el.value = S[el.dataset.setting]; });
    ui.querySelectorAll('[data-out]').forEach(function (el) { el.textContent = Math.round(S[el.dataset.out] * 100) + '%'; });
    ui.querySelectorAll('[data-env]').forEach(function (el) { var on = el.dataset.env === w.id; el.classList.toggle('selected', on); el.setAttribute('aria-pressed', on); });
    ui.querySelectorAll('[data-color]').forEach(function (el) { var on = el.dataset.color === S.color; el.classList.toggle('selected', on); el.setAttribute('aria-pressed', on); });
    ui.querySelector('[data-action="lowmotion"]').classList.toggle('selected', S.lowMotion);
    ui.querySelector('[data-action="auto"]').classList.toggle('selected', S.auto);
    ui.querySelector('[data-action="stats"]').classList.toggle('selected', statsOn);
    var tb = ui.querySelector('[data-action="touch"]'); tb.textContent = S.touch ? 'Touch effects: On' : 'Touch effects: Off'; tb.classList.toggle('selected', S.touch);
    ui.querySelector('[data-now]').textContent = w.name + ' · ' + colorName();
    ui.querySelector('[data-envname]').textContent = w.name;
    ui.querySelector('[data-palname]').textContent = colorName();
    ui.querySelector('[data-shiftsw]').style.background = swatch(D.pal);
    ['visual', 'color'].forEach(function (k) {
      var sw = ui.querySelector('[data-play="' + k + '"]'); sw.textContent = play[k].on ? 'On' : 'Off'; sw.classList.toggle('selected', play[k].on); sw.setAttribute('aria-pressed', play[k].on);
      ui.querySelectorAll('[data-play-secs^="' + k + ':"]').forEach(function (el) { el.classList.toggle('selected', +el.dataset.playSecs.split(':')[1] === play[k].secs); });
    });
  }
  function wake() { if (!ui) return; ui.classList.remove('ld-idle'); clearTimeout(idleTimer); idleTimer = setTimeout(function () { if (alive && ui) ui.classList.add('ld-idle'); }, 5000); }
  function showToast(main, sub) {
    if (!ui) return; var t = ui.querySelector('.ld-toast'); t.innerHTML = ''; var b = document.createElement('b'); b.textContent = main; t.appendChild(b);
    if (sub) { var sm = document.createElement('small'); sm.textContent = sub; t.appendChild(sm); }
    t.classList.add('on'); clearTimeout(toastTimer); toastTimer = setTimeout(function () { if (ui) t.classList.remove('on'); }, 1800);
  }
  function openPanel() { clean = false; ui.classList.remove('ld-clean'); panel.classList.remove('ld-hidden'); wake(); }
  function closePanel() { panel.classList.add('ld-hidden'); wake(); }
  function conceal() { clean = true; ui.classList.add('ld-clean'); panel.classList.add('ld-hidden'); ui.classList.add('ld-idle'); clearTimeout(idleTimer); }
  function setColor(key, quiet) {
    S.color = key; D.wave = null;
    if (key !== 'auto') D.pal = key; else D.pal = pickPalette(D.world, D.pal);
    saveSettings(); syncUi(); if (!quiet) showToast(PALETTES[D.pal].name, key === 'auto' ? 'Colour follows the music' : 'Color Shift');
  }
  // COLOR SHIFT: the next palette; the world stays as it is
  function colorShift(fromPlay) { var i = PAL_ORDER.indexOf(D.pal); setColor(PAL_ORDER[(i + 1) % PAL_ORDER.length], false); if (!fromPlay) play.color.due = 0; }
  function nextWorld() { if (D.benchmark) return; var n = (D.world + 1) % WORLDS.length; goWorld(n, performance.now(), 2200); showToast(WORLDS[n].name, WORLDS[n].tag); }
  function shuffle() {
    var n; do { n = Math.floor(Math.random() * WORLDS.length); } while (n === D.world);
    S.color = PAL_ORDER[Math.floor(Math.random() * PAL_ORDER.length)]; D.pal = S.color; D.wave = null;
    goWorld(n, performance.now(), 2200); saveSettings(); syncUi(); showToast(WORLDS[n].name, PALETTES[S.color].name);
  }
  function applySettings(next) {
    S = normalize(next); D.wave = null;
    if (S.color !== 'auto') D.pal = S.color;
    var wi = worldIndex(S.world); if (wi !== D.world) goWorld(wi, performance.now(), 2200);
    play.visual.due = play.color.due = 0; saveSettings(); syncUi();
  }
  function onClick(e) {
    var t = e.target.closest('button'); if (!t) return; e.stopPropagation(); wake();
    var d = t.dataset;
    if (d.env) { var wi = worldIndex(d.env); if (wi !== D.world) { goWorld(wi, performance.now(), 2200); showToast(WORLDS[wi].name, WORLDS[wi].tag); } return; }
    if (d.color) { setColor(d.color, false); play.color.due = 0; return; }
    if (d.play) { var pk = d.play; play[pk].on = !play[pk].on; play[pk].due = 0; savePlay(); syncUi(); showToast(pk === 'visual' ? 'Visual Play All' : 'Colour Play All', play[pk].on ? 'On · every ' + (play[pk].secs < 60 ? play[pk].secs + ' seconds' : '1 minute') : 'Off'); return; }
    if (d.playSecs) { var parts = d.playSecs.split(':'); play[parts[0]].secs = +parts[1]; play[parts[0]].due = 0; savePlay(); syncUi(); return; }
    if (d.load !== undefined) { var q = presets[+d.load]; if (q) { applySettings(q.settings); showToast(q.name, 'Saved look'); } return; }
    if (d.delete !== undefined) { presets.splice(+d.delete, 1); setPref(MODE.key + '.presets', JSON.stringify(presets)); presetList(); return; }
    switch (d.action) {
      case 'next': nextWorld(); break;
      case 'shift': colorShift(false); break;
      case 'controls': if (panel.classList.contains('ld-hidden')) openPanel(); else closePanel(); break;
      case 'close': closePanel(); break;
      case 'exit': var x = document.getElementById('xpClose'); if (x) x.click(); if (alive && LDX._exit) LDX._exit(); break;
      case 'shuffle': shuffle(); break;
      case 'clean': conceal(); break;
      case 'auto': S.auto = !S.auto; saveSettings(); syncUi(); showToast(S.auto ? 'Music picks: On' : 'Music picks: Off', S.auto ? 'The music chooses the world' : 'Stays on this world'); break;
      case 'lowmotion': S.lowMotion = !S.lowMotion; saveSettings(); syncUi(); break;
      case 'touch': S.touch = !S.touch; if (!S.touch) resetTouch(); saveSettings(); syncUi(); break;
      case 'stats': statsOn = !statsOn; ui.querySelector('.ldx-stats').style.display = statsOn ? 'block' : 'none'; paintStats(); syncUi(); break;
      case 'reset': applySettings({ world: S.world }); showToast('Defaults', 'Settings restored'); break;
      case 'save':
        var name = (ui.querySelector('[data-name]').value || '').trim();
        if (name) { presets.unshift({ name: name, settings: Object.assign({}, S, { color: S.color === 'auto' ? D.pal : S.color }) }); presets = presets.slice(0, 12); setPref(MODE.key + '.presets', JSON.stringify(presets)); ui.querySelector('[data-name]').value = ''; presetList(); showToast(name, 'Look saved'); }
        break;
    }
  }
  function onChange(e) { var el = e.target; if (!el.dataset.setting) return; S[el.dataset.setting] = parseFloat(el.value); S = normalize(S); syncUi(); saveSettings(); }
  function onInput(e) { var el = e.target; if (!el.dataset.setting || el.type !== 'range') return; S[el.dataset.setting] = parseFloat(el.value); syncUi(); }
  function paintStats() {
    if (!ui || !statsOn) return;
    var st = govStats(), L = LEVELS[G.level], lines = [];
    lines.push(MODE.title.toUpperCase() + '  ' + WORLDS[D.world].name);
    lines.push('fps ' + st.fps.toFixed(1) + '   slowest 1% ' + st.low1.toFixed(1) + '   missed ' + G.dropped);
    lines.push('pace ' + (G.mode === 'full' ? 'every refresh' : 'half rate') + ' (refresh ' + (1000 / G.vs).toFixed(0) + ' Hz)   level ' + G.level + '/' + caps.maxLevel + '  auto: ' + (G.source || '') + (G.thermalCap ? '   HEAT LIMIT' : ''));
    lines.push('picture ' + sceneW + 'x' + sceneH + ' -> screen ' + cv.width + 'x' + cv.height + '   detail ' + L.q + '   glow ' + (L.bloom ? 'on' : 'off'));
    lines.push('gpu ' + (glInfo.renderer || '?')); lines.push('gl ' + (glInfo.version || '?') + '   max texture ' + glInfo.maxTex + '   memory ' + caps.memGb + ' GB' + (A && A.thermalStatus ? '   heat ' + G.thermal : ''));
    lines.push('music ' + (mu.live ? 'live  ' + mu.bpm.toFixed(0) + ' bpm' : 'none') + '   bass ' + mu.feat.bass.toFixed(2) + ' bright ' + mu.feat.bright.toFixed(2) + ' drive ' + mu.feat.drive.toFixed(2) + ' voice ' + mu.feat.vocal.toFixed(2));
    ui.querySelector('.ldx-stats').textContent = lines.join('\n');
  }
  // TOUCH. Tap: a new palette spreads from the exact point. Press and hold (or drag): Gravity Point follows
  // the finger and springs back on release. Two fingers: hue shift.
  function uvOf(e) { var r = layer.getBoundingClientRect(), w = Math.max(1, r.width), h = Math.max(1, r.height); return [(clamp((e.clientX - r.left) / w, 0, 1) - .5) * (w / h), .5 - clamp((e.clientY - r.top) / h, 0, 1)]; }
  function resetTouch() { Object.keys(gestures).forEach(function (k) { clearTimeout(gestures[k].timer); }); gestures = {}; pointers = 0; if (D) { D.hueT = 0; D.grav.held = false; } }
  function startWave(x, y) {
    if (D.wave) { D.wave.queued = { x: x, y: y }; return; }
    var options = PAL_ORDER.filter(function (k) { return k !== D.pal; }), key = options[Math.floor(Math.random() * options.length)];
    var asp = cv.width / Math.max(1, cv.height), far = Math.max(Math.hypot(asp / 2 + Math.abs(x), .5 + Math.abs(y)), .3);
    D.wave = { x: x, y: y, r: 0, max: far + .2, from: D.palC.map(function (c) { return c.slice(); }), key: key, queued: null };
    D.pal = key; D.palC = PALETTES[key].c.map(function (c) { return c.slice(); });
    // with Colour on Auto a tap is a moment (the music picks again at the next world); with a chosen colour it becomes the choice
    if (S.color !== 'auto') { S.color = key; saveSettings(); }
    play.color.due = 0; syncUi(); showToast('COLOUR', PALETTES[key].name);
  }
  function startGravity(g) { g.grav = true; D.grav.held = true; D.grav.x = g.last[0]; D.grav.y = g.last[1]; }
  function pDown(e) {
    if (!alive || !ui || ui.contains(e.target)) return;
    wake();
    if (clean) { clean = false; ui.classList.remove('ld-clean'); }
    if (!S.touch) return;
    e.preventDefault();
    var u = uvOf(e), id = e.pointerId, g = { start: u, last: u, multi: false, grav: false, timer: 0 };
    gestures[id] = g; pointers++;
    if (pointers >= 2) { Object.keys(gestures).forEach(function (k) { var o = gestures[k]; o.multi = true; clearTimeout(o.timer); }); D.hueT = 1; D.grav.held = false; }
    else g.timer = setTimeout(function () { if (gestures[id] === g && !g.multi) startGravity(g); }, 170);
    try { layer.setPointerCapture(id); } catch (_e) {}
  }
  function pMove(e) {
    var g = gestures[e.pointerId]; if (!g || !S.touch) return;
    e.preventDefault(); var u = uvOf(e); g.last = u;
    if (pointers > 1 || g.multi) { D.hueT = 1; return; }
    if (!g.grav && Math.hypot(u[0] - g.start[0], u[1] - g.start[1]) > .03) { clearTimeout(g.timer); startGravity(g); }
    if (g.grav) { D.grav.x = u[0]; D.grav.y = u[1]; }
  }
  function pEnd(e, cancelled) {
    var g = gestures[e.pointerId]; if (!g) return;
    clearTimeout(g.timer); delete gestures[e.pointerId]; pointers = Math.max(0, pointers - 1);
    if (g.multi) { D.hueT = pointers > 1 ? 1 : 0; return; }
    if (g.grav) { D.grav.held = false; return; }
    if (!cancelled) startWave(g.start[0], g.start[1]);
  }
  function pUp(e) { pEnd(e, false); }
  function pCancel(e) { pEnd(e, true); }
  // the playing song, shown quietly above the dock (the same label the original has)
  function trackLabel(title) { if (ui) ui.querySelector('.ld-track').textContent = title || ''; }

  // ==================================================================
  // START / STOP
  // ==================================================================
  function probe() {
    var dbg = gl.getExtension('WEBGL_debug_renderer_info');
    glInfo = { renderer: String((dbg && gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) || gl.getParameter(gl.RENDERER) || ''), vendor: String((dbg && gl.getParameter(dbg.UNMASKED_VENDOR_WEBGL)) || ''),
      version: String(gl.getParameter(gl.VERSION) || ''), glsl: String(gl.getParameter(gl.SHADING_LANGUAGE_VERSION) || ''), maxTex: gl.getParameter(gl.MAX_TEXTURE_SIZE),
      highp: (function () { try { var f = gl.getShaderPrecisionFormat(gl.FRAGMENT_SHADER, gl.HIGH_FLOAT); return !!(f && f.precision > 0); } catch (e) { return false; } })(),
      pointMax: (gl.getParameter(gl.ALIASED_POINT_SIZE_RANGE) || [1, 1])[1], parallelCompile: !!parallel,
      screen: [screen.width, screen.height, window.devicePixelRatio || 1], view: [layer.clientWidth, layer.clientHeight] };
    var mem = 0; try { mem = Number(A && A.deviceMemoryGb ? A.deviceMemoryGb() : 0); } catch (e) {}
    if (!mem) mem = Number(navigator.deviceMemory) || 2;
    caps.memGb = mem;
    // RAM sets the ceilings; the governor finds the real operating point below them
    caps.maxCanvas = mem >= 6 ? 1920 : mem >= 4 ? 1600 : 1280;
    caps.particles = mem >= 6 ? 48000 : mem >= 4 ? 28000 : 16000;
    caps.maxLevel = 9;
  }
  function onLost(e) { e.preventDefault(); cancelAnimationFrame(raf); LDX.contextLost = (LDX.contextLost || 0) + 1; }
  function onRestored() { if (!alive) return; try { teardownGl(true); setupGl(); lastRaf = lastDraw = performance.now(); raf = requestAnimationFrame(frame); } catch (e) {} }
  function setupGl() {
    progs = {};
    parallel = gl.getExtension('KHR_parallel_shader_compile');
    quad = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, quad); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    var r = rng(7), n = 256 * 256 * 4, px = new Uint8Array(n), i;
    for (i = 0; i < n; i++) px[i] = Math.floor(r() * 256);
    noiseTex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, noiseTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 256, 256, 0, gl.RGBA, gl.UNSIGNED_BYTE, px);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
    seedCount = caps.particles; var sd = new Float32Array(seedCount * 4), r2 = rng(99);
    for (i = 0; i < sd.length; i++) sd[i] = r2();
    seeds = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, seeds); gl.bufferData(gl.ARRAY_BUFFER, sd, gl.STATIC_DRAW);
    gl.disable(gl.DEPTH_TEST); gl.disable(gl.BLEND);
    link('copy', VS, FS_COPY); link('down', VS, FS_DOWN); link('blur', VS, FS_BLUR); link('final', VS, FS_FINAL); link('points', PVS, PFS, 's');
    ['copy', 'down', 'blur', 'final'].forEach(function (k) { var P = progs[k]; P.ok = !!gl.getProgramParameter(P.p, gl.LINK_STATUS); if (!P.ok) LDX.errors.push(k + ': ' + gl.getShaderInfoLog(P.f) + gl.getProgramInfoLog(P.p)); });
    rtA = rtB = rtBloom1 = rtBloom2 = null; sceneW = sceneH = 0;
    sizeCanvas();
  }
  function teardownGl(keepContext) {
    if (!gl) return;
    try {
      Object.keys(progs).forEach(function (k) { var P = progs[k]; gl.deleteShader(P.v); gl.deleteShader(P.f); gl.deleteProgram(P.p); });
      rtFree(rtA); rtFree(rtB); rtFree(rtBloom1); rtFree(rtBloom2);
      if (noiseTex) gl.deleteTexture(noiseTex); if (quad) gl.deleteBuffer(quad); if (seeds) gl.deleteBuffer(seeds);
      if (!keepContext) { var lose = gl.getExtension('WEBGL_lose_context'); if (lose) lose.loseContext(); }
    } catch (e) {}
    progs = {}; rtA = rtB = rtBloom1 = rtBloom2 = noiseTex = quad = seeds = null;
  }
  LDX.errors = [];
  LDX.worlds = WORLDS.map(function (w) { return { id: w.id, name: w.name, tag: w.tag }; });
  LDX.hyperWorlds = worldsOf(MODES.hyper).map(function (w) { return { id: w.id, name: w.name, tag: w.tag }; });
  LDX.mode = 'ldx';
  LDX.start = function (h) {
    if (alive) LDX.stop();
    MODE = MODES[h && h.mode === 'hyper' ? 'hyper' : 'ldx']; WORLDS = worldsOf(MODE); LDX.mode = MODE.set;
    host = h || {}; layer = host.layer || document.getElementById('xp'); A = host.A || null; MU = host.music || (window.NXV && window.NXV.musicTick ? window.NXV : null);
    LDX.errors = []; firstShown = false; frames = 0;
    cv = document.createElement('canvas');
    cv.style.cssText = 'position:absolute;top:0;left:0;width:100%;height:100%;opacity:0;transition:opacity .9s;touch-action:none;z-index:1';
    layer.appendChild(cv);
    try { gl = cv.getContext('webgl', { antialias: false, alpha: false, depth: false, stencil: false, preserveDrawingBuffer: false, powerPreference: 'high-performance' }) || cv.getContext('experimental-webgl'); } catch (e) { gl = null; }
    if (!gl) { layer.removeChild(cv); cv = null; return false; }
    loadSettings();
    mu = newMusic(); D = newDirector(); G = newGovernor();
    probe(); G.level = clamp(gpuGuess(), 0, caps.maxLevel); setupGl();
    if (LDX.errors.length) { LDX.stop(); return false; }
    alive = true;
    if (MU) { try { MU.musicReset(); } catch (e) {} }
    try { if (A) { if (A.meterDetail) A.meterDetail(true); A.meter(true); } } catch (e) {}
    tap();
    var wi = Math.max(0, worldIndex(S.world));
    var now = performance.now();
    D.world = wi; D.since = now; D.tBase = D.T; D.pal = S.color === 'auto' ? pickPalette(wi, '') : S.color; D.palC = PALETTES[D.pal].c.map(function (c) { return c.slice(); });
    var pt = WORLDS[wi].particles; if (pt) { D.sha = D.shb = pt.shape < 0 ? 0 : pt.shape; }
    govLoad(WORLDS[wi].id); sizeScene(); worldProg(wi);
    // the dock, panel and toast styles in style.css are scoped to this class
    layer.classList.add('liquid-dreams'); var xb0 = document.getElementById('xpClose'); if (xb0) xb0.style.display = 'none';
    buildUi();
    layer.addEventListener('pointerdown', pDown); layer.addEventListener('pointermove', pMove); layer.addEventListener('pointerup', pUp); layer.addEventListener('pointercancel', pCancel);
    cv.addEventListener('webglcontextlost', onLost); cv.addEventListener('webglcontextrestored', onRestored);
    window.addEventListener('resize', sizeCanvas);
    lastRaf = lastDraw = now; G.startedAt = now;
    raf = requestAnimationFrame(frame);
    return true;
  };
  LDX.stop = function () {
    if (alive && G && D && !D.benchmark) govSave();
    alive = false; cancelAnimationFrame(raf);
    clearTimeout(toastTimer);
    untap();
    window.removeEventListener('resize', sizeCanvas);
    if (layer) { layer.removeEventListener('pointerdown', pDown); layer.removeEventListener('pointermove', pMove); layer.removeEventListener('pointerup', pUp); layer.removeEventListener('pointercancel', pCancel); layer.classList.remove('liquid-dreams'); }
    resetTouch(); clearTimeout(idleTimer);
    if (ui) { ui.removeEventListener('click', onClick); ui.removeEventListener('change', onChange); ui.removeEventListener('input', onInput); }
    if (cv) { cv.removeEventListener('webglcontextlost', onLost); cv.removeEventListener('webglcontextrestored', onRestored); }
    teardownGl(false);
    if (cv && cv.parentNode) cv.parentNode.removeChild(cv);
    var xb = document.getElementById('xpClose'); if (xb) xb.style.display = '';
    if (ui && ui.parentNode) ui.parentNode.removeChild(ui);
    cv = gl = ui = panel = null; statsOn = false; clean = false;
  };
  LDX.running = function () { return alive; };
  LDX.debug = function () {
    if (!alive) return { alive: false };
    var st = govStats();
    return { alive: true, mode: MODE.set, world: WORLDS[D.world].id, prevWorld: D.prevWorld >= 0 ? WORLDS[D.prevWorld].id : null, xf: D.xf, palette: D.pal, auto: S.auto, frames: frames, settings: JSON.parse(JSON.stringify(S)), play: { visual: { on: play.visual.on, secs: play.visual.secs }, color: { on: play.color.on, secs: play.color.secs } }, presets: presets.length,
      touch: { wave: D.wave ? { r: D.wave.r, key: D.wave.key } : null, gravity: D.grav.s, held: D.grav.held, hue: D.hue }, panelOpen: !!(panel && !panel.classList.contains('ld-hidden')), clean: clean, song: D.song,
      perf: { fps: st.fps, low1: st.low1, mode: G.mode, level: G.level, source: G.source, guess: gpuGuess(), scene: [sceneW, sceneH], canvas: [cv.width, cv.height], dropped: G.dropped, refreshHz: 1000 / G.vs, thermal: G.thermal, thermalCap: G.thermalCap, changes: G.changes, bloom: bloomOn },
      gl: glInfo, caps: { maxCanvas: caps.maxCanvas, particles: caps.particles, memGb: caps.memGb },
      music: { live: mu.live, bass: mu.bass, mid: mu.mid, high: mu.high, kick: mu.kick, snare: mu.snare, hat: mu.hat, energy: mu.energy, vocal: mu.vocal, bpm: mu.bpm, kicks: mu.kickN, snares: mu.snareN, feat: JSON.parse(JSON.stringify(mu.feat)) },
      scores: scoreWorlds(), errors: LDX.errors.slice(), compiled: Object.keys(progs).filter(function (k) { return progs[k].ok; }), benchmark: !!D.benchmark };
  };
  LDX.benchmark = function (done, secs) { if (alive && !D.benchmark) benchStart(done, secs); };
  LDX.setWorld = function (id, instant) { if (!alive) return false; for (var i = 0; i < WORLDS.length; i++) if (WORLDS[i].id === id) return goWorld(i, performance.now(), 2200, instant); return false; };
  LDX.setAuto = function (on) { if (alive) { S.auto = !!on; syncUi(); } };
  // test hooks: drive frames by hand, read the picture back, force a governor level
  LDX._test = {
    step: function (now, dt) { step(now, dt); }, ui: function () { return ui; }, tap: function (x, y) { startWave(x, y); }, govFrame: function (now, dt) { govFrame(now, dt); }, gov: function () { return G; }, director: function () { return D; }, music: function () { return mu; },
    setLevel: function (l, mode) { G.level = l; if (mode) G.mode = mode; G.locked = true; sizeScene(); }, unlock: function () { G.locked = false; govReset(); },
    setPalette: function (id) { D.pal = id; D.wave = null; D.palC = PALETTES[id].c.map(function (c) { return c.slice(); }); },
    pause: function () { cancelAnimationFrame(raf); }, levels: LEVELS, palettes: PALETTES,
    compileAll: function () { var ok = true; WORLDS.forEach(function (w, i) { var P = worldProg(i); if (P.ok === null) { P.ok = !!gl.getProgramParameter(P.p, gl.LINK_STATUS); if (!P.ok) { LDX.errors.push(w.id + ': ' + gl.getShaderInfoLog(P.f) + gl.getProgramInfoLog(P.p)); } } ok = ok && P.ok; });
      var PP = progs.points; if (PP.ok === null) { PP.ok = !!gl.getProgramParameter(PP.p, gl.LINK_STATUS); if (!PP.ok) LDX.errors.push('points: ' + gl.getShaderInfoLog(PP.v) + gl.getShaderInfoLog(PP.f) + gl.getProgramInfoLog(PP.p)); } return ok && PP.ok; },
    pixels: function () { var w = cv.width, h = cv.height, px = new Uint8Array(w * h * 4); gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px); return px; },
    canvas: function () { return cv; }
  };
})();
