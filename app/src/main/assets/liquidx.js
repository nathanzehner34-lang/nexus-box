/* NEXUS — LIQUID DREAMS X (experimental)
   A separate, self-contained visual engine. The original Liquid Dreams (experiences.js) is untouched.

   What is in here:
   - RENDERER: its own WebGL canvas. Each world is one small fragment program drawn into a low-resolution
     buffer that also reads its own previous frame (liquid memory, trails, temporal smoothing). A particle
     pass (GPU points), a small bloom chain and a final colour pass follow. Only the world on screen runs.
   - WORLDS: Mercury (liquid chrome), Prism (iridescent fluid), Fractal Deep (3D fractal flight),
     Plasma Storm (lightning), Nebula Drift (cosmos), Hypnos (geometry) and Murmuration (particles).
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
uniform vec3 TP,P0,P1,P2,P3;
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
 vec3 col=world(uv);
 vec2 fl=flow(uv);
 vec2 td=uv-TP.xy;fl+=vec2(-td.y,td.x)*TP.z*exp(-dot(td,td)*7.)*.09;
 vec3 h=texture2D(prev,un-fl*asp).rgb;
 col=blendFb(col,h,uv);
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

  var WORLDS = [
    // ---------------------------------------------------------------- MERCURY
    { id: 'mercury', name: 'Mercury', tag: 'Liquid chrome and molten metal',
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
    { id: 'prism', name: 'Prism', tag: 'Iridescent fluid that remembers the music',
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
    { id: 'fractal', name: 'Fractal Deep', tag: 'An endless three-dimensional fractal flight',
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
    { id: 'plasma', name: 'Plasma Storm', tag: 'Lightning thrown by the drums',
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
    { id: 'nebula', name: 'Nebula Drift', tag: 'Deep-space clouds, dust and starlight', particles: { shape: 5, frac: .35, size: 1.5, gain: .8, spin: 0 },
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
    { id: 'hypnos', name: 'Hypnos', tag: 'Folding geometry on the beat',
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
    { id: 'swarm', name: 'Murmuration', tag: 'A living cloud of light', particles: { shape: -1, frac: 1, size: 2, gain: 1, spin: 1 },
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
vec3 blendFb(vec3 c,vec3 h,vec2 uv){float k=.84+.05*B3.w;h=fade8(hueTurn(h,.012),k);return c*(1.-k)*6.+h;}` }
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
  var FS_FINAL = PREC + `uniform sampler2D src,blm;uniform vec2 R;uniform float K,BLM,HQ,TR;
void main(){
 vec2 u=gl_FragCoord.xy/R,c=u-.5;vec3 col;
 if(HQ>.5){float ca=.0012+K*.0045;col=vec3(texture2D(src,u+c*ca).r,texture2D(src,u).g,texture2D(src,u-c*ca).b);}
 else col=texture2D(src,u).rgb;
 col+=texture2D(blm,u).rgb*BLM;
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
    abyss: { c: [[.01, .02, .06], [.03, .2, .5], [.1, .7, .95], [.7, 1, .95]], warm: 0 },
    magma: { c: [[.04, .005, .01], [.45, .04, .02], [1, .38, .05], [1, .85, .4]], warm: 1 },
    ultraviolet: { c: [[.02, 0, .06], [.28, .03, .55], [.85, .2, .95], [1, .7, .95]], warm: .45 },
    aurora: { c: [[0, .03, .04], [.02, .35, .3], [.2, .95, .5], [.75, 1, .7]], warm: .1 },
    rosegold: { c: [[.04, .01, .03], [.5, .08, .25], [1, .4, .45], [1, .82, .6]], warm: .85 },
    acid: { c: [[.01, .04, .01], [.1, .4, .05], [.7, 1, .1], [1, 1, .55]], warm: .4 },
    midnight: { c: [[0, .01, .05], [.05, .1, .5], [.35, .4, 1], [.8, .85, 1]], warm: .05 },
    sunset: { c: [[.05, 0, .08], [.55, .05, .4], [1, .45, .15], [1, .85, .45]], warm: .9 },
    chrome: { c: [[.012, .016, .03], [.1, .16, .3], [.38, .6, .85], [.72, .88, 1]], warm: .2 },
    neon: { c: [[.03, 0, .06], [.05, .3, .75], [1, .1, .6], [.6, 1, 1]], warm: .5 }
  };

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
  function govSave() {
    try {
      var all = readJson('ldx.perf', {}); if (all.gpu !== glInfo.renderer) all = { gpu: glInfo.renderer, worlds: {} };
      all.worlds[WORLDS[D.world].id] = { mode: G.mode, level: G.level }; setPref('ldx.perf', JSON.stringify(all));
    } catch (e) {}
  }
  function govLoad(worldId) {
    var all = readJson('ldx.perf', {}); var w = all && all.gpu === glInfo.renderer && all.worlds ? all.worlds[worldId] : null;
    if (w && LEVELS[w.level]) { G.mode = w.mode === 'half' ? 'half' : 'full'; G.level = Math.min(caps.maxLevel, w.level); }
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
      if (G.winIndex % 5 === 0) govSave();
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
    return { world: 0, prevWorld: -1, since: 0, xf: 1, xfDur: 3200, auto: pref('ldx.auto') !== '0', maxDwell: 90000, pending: null, pendingAt: 0,
      pal: 'abyss', palC: null, T: 40 + Math.random() * 200, journey: Math.random(), seed: Math.random(), song: '', songSeed: 1, songAt: 0, songPoll: 0, songPick: 0,
      rnd: rng((Date.now() ^ 0x9e3779b9) >>> 0), bolts: [0, 0, 0, 0], boltA: [0, 2, 4, 5], sym: 6, symT: 6, spin: 0, spinDir: 1, spinE: 1, twist: 0, kickRot: 0,
      sha: 0, shb: 0, morph: 1, morphAt: 0, touch: [0, 0, 0], touchOn: false, compileAt: 0, compileNext: 0, benchmark: null };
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
    D.prevWorld = D.world; D.world = i; D.since = now; D.xf = instant ? 1 : 0; D.xfDur = dur || 3200;
    D.seed = D.rnd(); D.maxDwell = (mu.live ? 70000 : 60000) + D.rnd() * 40000;
    D.pal = pickPalette(i, D.pal);
    if (!D.palC) D.palC = PALETTES[D.pal].c.map(function (c) { return c.slice(); });
    var pt = WORLDS[i].particles;
    if (pt) { D.sha = D.shb = pt.shape < 0 ? Math.floor(D.rnd() * 5) : pt.shape; D.morph = 1; D.morphAt = now; }
    if (G && !D.benchmark) { govLoad(WORLDS[i].id); sizeScene(); }
    try { setPref('ldx.world', WORLDS[i].id); } catch (e) {}
    return true;
  }
  function direct(now, dt) {
    var s = dt / 1000, w = WORLDS[D.world], dwell = now - D.since, i;
    // song identity (title + artist): a new song gets its own seed, a fresh palette and, soon after, a world chosen for it
    if (now > D.songPoll) {
      D.songPoll = now + 2000;
      var title = '';
      try { if (LDX._song) title = LDX._song; else if (A && A.nowPlaying) { var np = JSON.parse(A.nowPlaying() || '{}'); title = np.title && np.title !== 'null' ? String(np.title) + '|' + String(np.artist || '') : ''; } } catch (e) {}
      if (title && title !== D.song) { var first = !D.song; D.song = title; D.songSeed = hashStr(title); D.songAt = now; D.songPick = now + 6000; D.journey = (D.songSeed % 1000) / 1000; }
    }
    if (D.xf < 1) D.xf = Math.min(1, D.xf + dt / D.xfDur);
    if (D.pending) { if (now - D.pending.at > 6000) D.pending = null; else goWorld(D.pending.to, now, D.pending.dur); }
    else if (D.auto && D.xf >= 1 && !D.benchmark) {
      var barStart = !mu.live || (mu.frac < .12 && mu.beat % 4 === 0);
      if (D.songPick && now > D.songPick) { D.songPick = 0; if (dwell > 5000) goWorld(chooseWorld(), now, 2600); }
      else if (mu.dropHit && dwell > 20000) goWorld(chooseWorld(), now, 1300);
      else if (mu.section && dwell > 28000) D.sectionDue = now;
      else if (D.sectionDue && (barStart || now - D.sectionDue > 2500)) { D.sectionDue = 0; goWorld(chooseWorld(), now, 2800); }
      else if (dwell > D.maxDwell && (barStart || dwell > D.maxDwell + 2500)) goWorld(chooseWorld(), now, mu.live ? 3200 : 4500);
    }
    // time and colour flow with the music
    var tempoK = mu.live ? clamp(Math.sqrt(mu.bpm / 120), .8, 1.3) : 1;
    D.T += s * (mu.live ? (.45 + mu.energy * .9 + mu.mid * .3) * tempoK : .5);
    D.journey += s * (.004 + mu.energy * .012 + mu.vocal * .006);
    var tp = PALETTES[D.pal].c, k = 1 - Math.exp(-dt / 2200);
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
    D.touch[2] += ((D.touchOn ? 1 : 0) - D.touch[2]) * Math.min(1, dt / (D.touchOn ? 120 : 700));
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
    gl.uniform1f(U(P, 'T'), D.T); gl.uniform1f(U(P, 'TR'), (now / 1000) % 3600); gl.uniform1f(U(P, 'Q'), L.q);
    gl.uniform1f(U(P, 'XF'), D.xf); gl.uniform1f(U(P, 'KT'), Math.min(9, (now - mu.kickAt) / 1000));
    gl.uniform1f(U(P, 'EV'), sat((now - D.since) / 60000)); gl.uniform1f(U(P, 'SEED'), D.seed);
    gl.uniform4f(U(P, 'B1'), mu.bass, mu.lowmid, mu.mid, mu.high);
    gl.uniform4f(U(P, 'B2'), mu.kick, mu.snare, mu.hat, mu.energy);
    gl.uniform4f(U(P, 'B3'), mu.frac, mu.build, mu.drop, mu.vocal);
    gl.uniform4f(U(P, 'B4'), mu.pushS, D.journey % 64, mu.air, mu.sub);
    var id = WORLDS[D.world].id;
    if (id === 'plasma') { gl.uniform4f(U(P, 'X1'), D.bolts[0], D.bolts[1], D.bolts[2], D.bolts[3]); gl.uniform4f(U(P, 'X2'), D.boltA[0], D.boltA[1], D.boltA[2], D.boltA[3]); }
    else if (id === 'hypnos') gl.uniform4f(U(P, 'X1'), D.sym, D.spin, D.twist, D.spinE);
    else gl.uniform4f(U(P, 'X1'), id === 'fractal' ? D.kickRot : mu.kickStr, 0, 0, 0);
    gl.uniform3f(U(P, 'TP'), D.touch[0], D.touch[1], D.touch[2]);
    gl.uniform3fv(U(P, 'P0'), c[0]); gl.uniform3fv(U(P, 'P1'), c[1]); gl.uniform3fv(U(P, 'P2'), c[2]); gl.uniform3fv(U(P, 'P3'), c[3]);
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
    gl.uniform2f(U(F, 'R'), cv.width, cv.height); gl.uniform1f(U(F, 'K'), mu.kick * .6 + mu.drop * .5);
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
  // BENCHMARK — runs every world for a few seconds and reports what this hardware really did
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
  // UI — a small bar that appears on touch and fades away
  // ==================================================================
  var statsOn = false, statsAt = 0, barTimer = 0, toastTimer = 0, tapStart = null;
  var CSS = '.ldx-ui{position:absolute;inset:0;z-index:8;pointer-events:none;font-family:Roboto,"Segoe UI",system-ui,Arial,sans-serif;color:#eef1f8}' +
    '.ldx-bar{position:absolute;left:50%;bottom:3.2vh;transform:translateX(-50%);display:flex;gap:10px;padding:8px;border-radius:999px;background:rgba(8,10,18,.55);border:1px solid rgba(255,255,255,.1);backdrop-filter:blur(8px);pointer-events:auto;transition:opacity .5s}' +
    '.ldx-bar.ldx-off{opacity:0;pointer-events:none}' +
    '.ldx-bar button{min-height:46px;min-width:46px;padding:0 18px;border-radius:999px;border:1px solid rgba(255,255,255,.1);background:rgba(255,255,255,.05);color:#eef1f8;font:500 clamp(12px,1vw,15px) inherit;letter-spacing:.04em}' +
    '.ldx-bar button:active{background:rgba(255,255,255,.16)}.ldx-bar button.on{border-color:rgba(170,215,255,.55);background:rgba(150,200,255,.14)}' +
    '.ldx-toast{position:absolute;left:50%;top:6vh;transform:translateX(-50%);text-align:center;transition:opacity .8s;opacity:0;text-shadow:0 2px 18px rgba(0,0,0,.7)}' +
    '.ldx-toast b{display:block;font-weight:300;font-size:clamp(20px,2.2vw,34px);letter-spacing:.14em;text-transform:uppercase}.ldx-toast small{display:block;margin-top:6px;opacity:.7;font-size:clamp(11px,.9vw,14px);letter-spacing:.06em}' +
    '.ldx-tag{position:absolute;right:2vw;bottom:2.4vh;font-size:clamp(9px,.7vw,11px);letter-spacing:.22em;opacity:.38;transition:opacity .5s}' +
    '.ldx-stats{position:absolute;left:1.4vw;top:2vh;white-space:pre;font:clamp(10px,.82vw,13px)/1.5 monospace;background:rgba(0,0,0,.62);padding:10px 14px;border-radius:10px;display:none;max-width:70vw;overflow:hidden}';
  function buildUi() {
    if (!document.getElementById('ldx-style')) { var st = document.createElement('style'); st.id = 'ldx-style'; st.textContent = CSS; document.head.appendChild(st); }
    ui = document.createElement('div'); ui.className = 'ldx-ui';
    ui.innerHTML = '<div class="ldx-tag">LIQUID DREAMS X · EXPERIMENTAL</div><div class="ldx-toast"><b></b><small></small></div><div class="ldx-stats"></div>' +
      '<div class="ldx-bar ldx-off"><button data-a="next">Next world</button><button data-a="auto">Auto</button><button data-a="stats">Stats</button><button data-a="bench">Speed test</button></div>';
    layer.appendChild(ui);
    ui.querySelector('.ldx-bar').addEventListener('click', onBar);
    syncUi(); showBar();
  }
  function syncUi() { if (!ui) return; ui.querySelector('[data-a=auto]').className = D.auto ? 'on' : ''; ui.querySelector('[data-a=auto]').textContent = D.auto ? 'Auto: on' : 'Auto: off'; ui.querySelector('[data-a=stats]').className = statsOn ? 'on' : ''; }
  function chrome(on) { var x = document.getElementById('xpClose'), t = ui && ui.querySelector('.ldx-tag'); if (x) { x.style.transition = 'opacity .5s'; x.style.opacity = on ? '' : '0'; x.style.pointerEvents = on ? '' : 'none'; } if (t) t.style.opacity = on ? '' : '0'; }
  function showBar() { var b = ui.querySelector('.ldx-bar'); b.classList.remove('ldx-off'); chrome(true); clearTimeout(barTimer); barTimer = setTimeout(function () { if (ui) { b.classList.add('ldx-off'); chrome(false); } }, 4500); }
  function toast(a, b2) { var t = ui.querySelector('.ldx-toast'); t.querySelector('b').textContent = a; t.querySelector('small').textContent = b2 || ''; t.style.opacity = '1'; clearTimeout(toastTimer); toastTimer = setTimeout(function () { if (ui) t.style.opacity = '0'; }, 2600); }
  function onBar(e) {
    var a = e.target && e.target.getAttribute('data-a'); if (!a) return; e.stopPropagation(); showBar();
    var now = performance.now();
    if (a === 'next' && !D.benchmark) { var n = (D.world + 1) % WORLDS.length; goWorld(n, now, 2200); toast(WORLDS[n].name, WORLDS[n].tag); }
    else if (a === 'auto') { D.auto = !D.auto; setPref('ldx.auto', D.auto ? '1' : '0'); toast(D.auto ? 'Auto' : 'Manual', D.auto ? 'The music chooses the world' : 'Stays on this world'); }
    else if (a === 'stats') { statsOn = !statsOn; ui.querySelector('.ldx-stats').style.display = statsOn ? 'block' : 'none'; paintStats(); }
    else if (a === 'bench' && !D.benchmark) {
      statsOn = true; ui.querySelector('.ldx-stats').style.display = 'block'; toast('Speed test', 'About one minute. Leave the screen alone.');
      clearTimeout(barTimer); ui.querySelector('.ldx-bar').classList.add('ldx-off');
      benchStart(function () { paintStats(); toast('Speed test done', 'Take a photo of the numbers on the left'); });
    }
    syncUi();
  }
  function paintStats() {
    if (!ui || !statsOn) return;
    var st = govStats(), L = LEVELS[G.level], lines = [];
    lines.push('LIQUID DREAMS X  ' + WORLDS[D.world].name + (D.benchmark ? '   [speed test ' + Math.min(WORLDS.length, D.benchmark.i + 1) + '/' + WORLDS.length + ']' : ''));
    lines.push('fps ' + st.fps.toFixed(1) + '   slowest 1% ' + st.low1.toFixed(1) + '   missed ' + G.dropped);
    lines.push('pace ' + (G.mode === 'full' ? 'every refresh' : 'half rate') + ' (refresh ' + (1000 / G.vs).toFixed(0) + ' Hz)   level ' + G.level + '/' + caps.maxLevel + (G.thermalCap ? '   HEAT LIMIT' : ''));
    lines.push('picture ' + sceneW + 'x' + sceneH + ' -> screen ' + cv.width + 'x' + cv.height + '   detail ' + L.q + '   glow ' + (L.bloom ? 'on' : 'off'));
    lines.push('gpu ' + (glInfo.renderer || '?')); lines.push('gl ' + (glInfo.version || '?') + '   max texture ' + glInfo.maxTex + '   memory ' + caps.memGb + ' GB' + (A && A.thermalStatus ? '   heat ' + G.thermal : ''));
    lines.push('music ' + (mu.live ? 'live  ' + mu.bpm.toFixed(0) + ' bpm' : 'none') + '   bass ' + mu.feat.bass.toFixed(2) + ' bright ' + mu.feat.bright.toFixed(2) + ' drive ' + mu.feat.drive.toFixed(2) + ' voice ' + mu.feat.vocal.toFixed(2));
    var B = LDX.lastBenchmark || (D.benchmark ? { results: D.benchmark.out } : null);
    if (B && B.results.length) { lines.push(''); lines.push('SPEED TEST   fps / slowest 1%   at low, medium and high picture quality'); B.results.forEach(function (r) { lines.push((r.world + '          ').slice(0, 10) + (r.error ? r.error : r.levels.map(function (l) { return 'L' + l.level + ' ' + l.scene[1] + 'p ' + l.fps + '/' + l.low1; }).join('   '))); }); }
    ui.querySelector('.ldx-stats').textContent = lines.join('\n');
  }
  function uvOf(e) { var r = cv.getBoundingClientRect(); return [((e.clientX - r.left) / r.width - .5) * (r.width / r.height), .5 - (e.clientY - r.top) / r.height]; }
  function pDown(e) { if (e.target !== cv) return; var u = uvOf(e); D.touch[0] = u[0]; D.touch[1] = u[1]; D.touchOn = true; tapStart = { t: performance.now(), x: e.clientX, y: e.clientY }; }
  function pMove(e) { if (!D.touchOn) return; var u = uvOf(e); D.touch[0] = u[0]; D.touch[1] = u[1]; }
  function pUp(e) { D.touchOn = false; if (tapStart && performance.now() - tapStart.t < 350 && Math.abs(e.clientX - tapStart.x) + Math.abs(e.clientY - tapStart.y) < 24) showBar(); tapStart = null; }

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
  LDX.start = function (h) {
    if (alive) LDX.stop();
    host = h || {}; layer = host.layer || document.getElementById('xp'); A = host.A || null; MU = host.music || (window.NXV && window.NXV.musicTick ? window.NXV : null);
    LDX.errors = []; firstShown = false; frames = 0;
    cv = document.createElement('canvas');
    cv.style.cssText = 'position:absolute;top:0;left:0;width:100%;height:100%;opacity:0;transition:opacity .9s;touch-action:none;z-index:1';
    layer.appendChild(cv);
    try { gl = cv.getContext('webgl', { antialias: false, alpha: false, depth: false, stencil: false, preserveDrawingBuffer: false, powerPreference: 'high-performance' }) || cv.getContext('experimental-webgl'); } catch (e) { gl = null; }
    if (!gl) { layer.removeChild(cv); cv = null; return false; }
    mu = newMusic(); D = newDirector(); G = newGovernor();
    probe(); G.level = caps.memGb >= 4 ? 4 : 2; setupGl();
    if (LDX.errors.length) { LDX.stop(); return false; }
    alive = true;
    if (MU) { try { MU.musicReset(); } catch (e) {} }
    try { if (A) { if (A.meterDetail) A.meterDetail(true); A.meter(true); } } catch (e) {}
    tap();
    var want = pref('ldx.world'), wi = 0; WORLDS.forEach(function (w, i) { if (w.id === want) wi = i; });
    var now = performance.now();
    D.world = wi; D.since = now; D.pal = pickPalette(wi, ''); D.palC = PALETTES[D.pal].c.map(function (c) { return c.slice(); });
    var pt = WORLDS[wi].particles; if (pt) { D.sha = D.shb = pt.shape < 0 ? 0 : pt.shape; }
    govLoad(WORLDS[wi].id); sizeScene(); worldProg(wi);
    buildUi();
    cv.addEventListener('pointerdown', pDown); cv.addEventListener('pointermove', pMove); cv.addEventListener('pointerup', pUp); cv.addEventListener('pointercancel', pUp);
    cv.addEventListener('webglcontextlost', onLost); cv.addEventListener('webglcontextrestored', onRestored);
    window.addEventListener('resize', sizeCanvas);
    lastRaf = lastDraw = now; G.startedAt = now;
    raf = requestAnimationFrame(frame);
    return true;
  };
  LDX.stop = function () {
    if (alive && G && D && !D.benchmark) govSave();
    alive = false; cancelAnimationFrame(raf);
    clearTimeout(barTimer); clearTimeout(toastTimer);
    untap();
    window.removeEventListener('resize', sizeCanvas);
    if (cv) { cv.removeEventListener('pointerdown', pDown); cv.removeEventListener('pointermove', pMove); cv.removeEventListener('pointerup', pUp); cv.removeEventListener('pointercancel', pUp); cv.removeEventListener('webglcontextlost', onLost); cv.removeEventListener('webglcontextrestored', onRestored); }
    teardownGl(false);
    if (cv && cv.parentNode) cv.parentNode.removeChild(cv);
    chrome(true); var xb = document.getElementById('xpClose'); if (xb) xb.style.transition = '';
    if (ui && ui.parentNode) ui.parentNode.removeChild(ui);
    cv = gl = ui = null; statsOn = false;
  };
  LDX.running = function () { return alive; };
  LDX.debug = function () {
    if (!alive) return { alive: false };
    var st = govStats();
    return { alive: true, world: WORLDS[D.world].id, prevWorld: D.prevWorld >= 0 ? WORLDS[D.prevWorld].id : null, xf: D.xf, palette: D.pal, auto: D.auto, frames: frames, song: D.song,
      perf: { fps: st.fps, low1: st.low1, mode: G.mode, level: G.level, scene: [sceneW, sceneH], canvas: [cv.width, cv.height], dropped: G.dropped, refreshHz: 1000 / G.vs, thermal: G.thermal, thermalCap: G.thermalCap, changes: G.changes, bloom: bloomOn },
      gl: glInfo, caps: { maxCanvas: caps.maxCanvas, particles: caps.particles, memGb: caps.memGb },
      music: { live: mu.live, bass: mu.bass, mid: mu.mid, high: mu.high, kick: mu.kick, snare: mu.snare, hat: mu.hat, energy: mu.energy, vocal: mu.vocal, bpm: mu.bpm, kicks: mu.kickN, snares: mu.snareN, feat: JSON.parse(JSON.stringify(mu.feat)) },
      scores: scoreWorlds(), errors: LDX.errors.slice(), compiled: Object.keys(progs).filter(function (k) { return progs[k].ok; }), benchmark: !!D.benchmark };
  };
  LDX.benchmark = function (done, secs) { if (alive && !D.benchmark) benchStart(done, secs); };
  LDX.setWorld = function (id, instant) { if (!alive) return false; for (var i = 0; i < WORLDS.length; i++) if (WORLDS[i].id === id) return goWorld(i, performance.now(), 2200, instant); return false; };
  LDX.setAuto = function (on) { if (alive) { D.auto = !!on; syncUi(); } };
  // test hooks: drive frames by hand, read the picture back, force a governor level
  LDX._test = {
    step: function (now, dt) { step(now, dt); }, govFrame: function (now, dt) { govFrame(now, dt); }, gov: function () { return G; }, director: function () { return D; }, music: function () { return mu; },
    setLevel: function (l, mode) { G.level = l; if (mode) G.mode = mode; G.locked = true; sizeScene(); }, unlock: function () { G.locked = false; govReset(); },
    setPalette: function (id) { D.pal = id; D.palC = PALETTES[id].c.map(function (c) { return c.slice(); }); },
    pause: function () { cancelAnimationFrame(raf); }, levels: LEVELS, palettes: PALETTES,
    compileAll: function () { var ok = true; WORLDS.forEach(function (w, i) { var P = worldProg(i); if (P.ok === null) { P.ok = !!gl.getProgramParameter(P.p, gl.LINK_STATUS); if (!P.ok) { LDX.errors.push(w.id + ': ' + gl.getShaderInfoLog(P.f) + gl.getProgramInfoLog(P.p)); } } ok = ok && P.ok; });
      var PP = progs.points; if (PP.ok === null) { PP.ok = !!gl.getProgramParameter(PP.p, gl.LINK_STATUS); if (!PP.ok) LDX.errors.push('points: ' + gl.getShaderInfoLog(PP.v) + gl.getShaderInfoLog(PP.f) + gl.getProgramInfoLog(PP.p)); } return ok && PP.ok; },
    pixels: function () { var w = cv.width, h = cv.height, px = new Uint8Array(w * h * 4); gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px); return px; },
    canvas: function () { return cv; }
  };
})();
