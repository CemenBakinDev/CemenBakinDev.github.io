/* Time Heist without an end: the game's 28 islands, block for block as its
   generator places them (tools/bake_islands.py), and a camera that never
   arrives. On every island lies a small sea, in the sea lies the next island,
   at a hundredth of the size, and after the last comes the first. Everything
   is real geometry at every depth, so nothing is ever stretched.

   Units: an island's own half width is 1. The next one's 1 is `s` of that. */

const frame = document.querySelector("#d-timeheist .frame"), fig = frame && frame.closest("figure");
const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v)), mix = (a, b, t) => a + (b - a) * t;
const SEA = 6;          /* how far an island's sea reaches: past the frame when the island fills it */
const V = "?v=53";

/* Light and water. The colours of the blocks are the game's, the weather is ours. */
const hex = (h) => [16, 8, 0].map((s) => { const c = (h >> s & 255) / 255; return c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4; });
const MOOD = [
  { sun: [2.5, 2.25, 1.85], sky: [.40, .52, .74], deep: hex(0x0d3f6b), shoal: hex(0x3fb3b8) },   /* forenoon */
  { sun: [3.0, 1.78, .95], sky: [.50, .47, .64], deep: hex(0x23355f), shoal: hex(0xb98a72) },    /* evening */
  { sun: [2.15, 2.25, 2.35], sky: [.50, .58, .72], deep: hex(0x2b5a72), shoal: hex(0x9fd0d6) },  /* cold noon */
  { sun: [.62, .82, 1.3], sky: [.12, .17, .32], deep: hex(0x0a1a38), shoal: hex(0x24598a) },     /* moon */
  { sun: [2.7, 1.75, 1.5], sky: [.46, .42, .60], deep: hex(0x3a3f70), shoal: hex(0xd49aa2) },    /* dawn */
];
/* light green, dark rock, snow and so on: which weather becomes which island */
const WEATHER = [0, 1, 2, 0, 3, 4, 2, 1, 0, 4, 3, 0, 1, 2, 4, 0, 3, 2, 1, 0, 4, 0, 1, 2, 3, 0, 4, 1];

const HEAD = "#version 300 es\nprecision highp float; precision highp int; precision highp sampler2DShadow;\n";
const COMMON = `
uniform mat4 uVP; uniform vec3 uEye; uniform float uSpan, uTime; uniform vec4 uPool; uniform vec3 uSun, uSky, uDeep, uShoal, uGlow, uDir;
uniform mat4 uSM; uniform sampler2DShadow uShade; uniform sampler2D uMap;
float hash(vec3 p){ p=fract(p*vec3(.1031,.1030,.0973)); p+=dot(p,p.yxz+33.33); return fract((p.x+p.y)*p.z); }
float noise(vec3 p){ vec3 i=floor(p),f=fract(p); f=f*f*(3.-2.*f); return mix(mix(mix(hash(i),hash(i+vec3(1,0,0)),f.x),mix(hash(i+vec3(0,1,0)),hash(i+vec3(1,1,0)),f.x),f.y),mix(mix(hash(i+vec3(0,0,1)),hash(i+vec3(1,0,1)),f.x),mix(hash(i+vec3(0,1,1)),hash(i+vec3(1,1,1)),f.x),f.y),f.z); }
float shade(vec3 p, float nl){ vec3 s=(uSM*vec4(p,1.)).xyz*.5+.5; if(any(lessThan(s,vec3(0)))||any(greaterThan(s,vec3(1)))) return 1.; float b=mix(.006,.0016,nl), e=1.1/float(textureSize(uShade,0).x), a=0.; for(int i=0;i<6;i++){ float t=float(i)*2.4+hash(vec3(gl_FragCoord.xy,1.))*6.28, r=sqrt((float(i)+.5)/6.)*2.; a+=texture(uShade,vec3(s.xy+vec2(cos(t),sin(t))*r*e,s.z-b)); } return a/6.; }
vec3 tone(vec3 c){ c=c*(1.+c/3.2)/(1.+c); return pow(clamp(c,0.,1.),vec3(1./2.2)); }
`;
const PART_VS = HEAD + `
layout(location=0) in vec3 aP; layout(location=1) in vec3 aN;
layout(location=2) in vec3 iPos; layout(location=3) in vec3 iSize; layout(location=4) in vec4 iRot; layout(location=5) in vec4 iCol;
uniform mat4 uVP; out vec3 vP, vN, vL, vS; flat out vec3 vAx; flat out vec4 vC; flat out int vK, vT;
vec3 turn(vec4 q, vec3 v){ return v+2.*cross(q.xyz,cross(q.xyz,v)+q.w*v); }
void main(){ vec4 q=normalize(iRot); vec3 s=iSize/16000.; int f=int(iCol.w+.5); vT=f&3; vK=(f>>2)&7; vC=vec4(iCol.rgb/255.,(f&32)!=0?.0:1.);
 vL=aP; vS=s; vAx=aN; vN=turn(q,normalize(aN/max(s,1e-5))); vP=turn(q,aP*s)+iPos/16000.; gl_Position=uVP*vec4(vP,1.); gl_Position.z-=float(gl_InstanceID)*1.5e-7*gl_Position.w; /* two blocks in one plane: the smaller wins, every frame */ }`;
const PART_FS = HEAD + COMMON + `
in vec3 vP, vN, vL, vS; flat in vec3 vAx; flat in vec4 vC; flat in int vK, vT; out vec4 o;
void main(){
 { vec3 d=vP-uPool.xyz; if(d.y>-.0005&&dot(d.xz,d.xz)<uPool.w*uPool.w*.985) discard; }
 vec3 n=normalize(vN), v=normalize(uEye-vP); vec3 c=pow(vC.rgb,vec3(2.2)); vec3 st=vP*uSpan; float px=length(fwidth(st)); 
 /* what the game's material names say, close up only */
 float near=1.-smoothstep(.25,1.4,px);
 if(vK==1){ float g=noise(st*vec3(.35,.35,.35)); c*=.86+.28*g; if(n.y>.5){ float b=noise(st*vec3(2.6,1.,2.6)); c*=1.+near*(b-.5)*.5; } }
 else if(vK==2){ c*=.95+.08*noise(st*.5); c+=near*step(.985,hash(floor(st*5.)))*.25; }
 else if(vK==3){ c*=.93+.12*noise(st*1.4)+near*.08*(noise(st*7.)-.5); }
 else if(vK==4){ vec3 l=vL*vS*uSpan; vec3 a=vS.x>max(vS.y,vS.z)?l.xyz:vS.y>vS.z?l.yxz:l.zxy; float g=noise(vec3(a.x*.35,a.y*5.,a.z*5.)); c*=1.+near*(g-.5)*.55; float pl=abs(fract((a.y+a.z)*.9)-.5); c*=1.-near*.35*(1.-smoothstep(.0,.05+px*.6,pl)); }
 else if(vK==5){ float g=noise(st*vec3(.5,1.6,.5)); c*=.84+.3*g+near*.18*(noise(st*4.)-.5); }
 /* the light that catches an edge */
 if(vT==0){ vec3 d=(.5-abs(vL))*vS*uSpan+abs(vAx)*1e3; float e=min(d.x,min(d.y,d.z)), w=max(.10,px*.9); float big=smoothstep(.6,2.,min(vS.x+abs(vAx.x)*9.,min(vS.y+abs(vAx.y)*9.,vS.z+abs(vAx.z)*9.))*uSpan); c*=1.+.32*big*(1.-smoothstep(0.,w,e))*(1.-smoothstep(.3,1.2,px)); }
 float nl=max(dot(n,uDir),0.), sh=nl>0.?shade(vP+n*.002,nl):0.; vec2 m=texture(uMap,vP.xz/3.+.5).rg;
 float open=mix(1.,.45,m.g*smoothstep(.2,.9,n.y)), up=.5+.5*n.y;
 vec3 lit=uSun*nl*sh+uSky*(.35+.75*up)*open+uSun*.10*max(-n.y*.5+.5,0.)*.6;
 /* the sea below throws a little of itself on what stands in it */
 lit+=uShoal*.55*exp(-max(vP.y,0.)*22.)*(.6-.4*n.y);
 c*=lit; if(vK==2) c+=uSun*sh*pow(max(dot(reflect(-uDir,n),v),0.),24.)*.10;
 if(vK==6) c=pow(vC.rgb,vec3(2.2))*(2.2+.35*sin(uTime*2.+vP.x*30.));
 /* and so does the little sea that lies here */
 { vec3 d=vP-uPool.xyz; float r=length(d.xz)/uPool.w, h=max(d.y,0.)/uPool.w; c+=uGlow*(.75*exp(-max(r-1.,0.)*2.6-h*1.8))*(.35+.65*clamp(dot(n,normalize(vec3(-d.x,.35*uPool.w,-d.z)))+.4,0.,1.)); }
 float a=vK==7?.32+.18*sin(uTime*1.3+vP.x*14.+vP.z*9.):1.; o=vec4(tone(c),a); }`;
const SEA_VS = HEAD + `layout(location=0) in vec2 aP; uniform mat4 uVP; out vec3 vP; void main(){ vP=vec3(aP.x,0.,aP.y)*${SEA.toFixed(1)}*1.06; gl_Position=uVP*vec4(vP,1.); }`;
const SEA_FS = HEAD + COMMON + `
in vec3 vP; out vec4 o; uniform float uWhole;
void main(){ float r=length(vP.xz), pr=fwidth(r); vec3 v=normalize(uEye-vP); vec3 st=vP*uSpan; float px=length(fwidth(st.xz));
 vec2 u=vP.xz/3.+.5; float d=all(lessThan(abs(u-.5),vec2(.5)))?texture(uMap,u).r*.5:.5; d=mix(.5,d,smoothstep(1.5,1.3,max(abs(vP.x),abs(vP.z))));
 float t=uTime, k=1.-smoothstep(.5,3.,px);
 vec2 g=vec2(0); { vec2 q=vP.xz*uSpan; float A=.5; for(int i=0;i<4;i++){ float f=float(i); vec2 w=vec2(cos(f*2.1+.4),sin(f*2.1+.4)); float l=.16*pow(1.75,f); float ph=dot(q,w)*l+t*sqrt(l)*2.2+noise(vec3(q*l*.35,f+t*.12))*5.; g+=w*cos(ph)*A*l*(1.-smoothstep(.4,2.2,px*l)); A*=.62; } }
 vec3 n=normalize(vec3(-g.x*.35,1.,-g.y*.35));
 float sh=shade(vP+vec3(0,.002,0),1.); float sho=exp(-d*uSpan/9.)*.62+exp(-d*uSpan/28.)*.22;
 vec3 water=mix(uDeep,uShoal,sho); float fr=.03+.97*pow(1.-max(dot(n,v),0.),5.);
 vec3 c=water*(uSky*.9+uSun*(.16+.42*max(dot(n,uDir),0.)*sh)); c=mix(c,uSky*1.25,fr*.75);
 c+=uSun*sh*(pow(max(dot(reflect(-uDir,n),v),0.),160.)*.42+pow(max(dot(reflect(-uDir,n),v),0.),18.)*.022);
 /* two lines of surf that breathe on the shore */
 { float w=d*uSpan; float b=noise(vec3(vP.xz*uSpan*.22,t*.25))*2.2; float s1=1.6+sin(t*.7)*.7+b, s2=4.8+sin(t*.55+1.7)*1.1+b*1.4; float f=(1.-smoothstep(.0,.55+px,abs(w-s1)))*.55+(1.-smoothstep(.0,.4+px,abs(w-s2)))*.25; c=mix(c,vec3(.9,.95,1.)*(uSky+uSun*.42*sh),f*step(.02,d)*smoothstep(.0,.7,w)); }
 /* the rim: where this sea ends and the island it lies on begins */
 float rim=smoothstep(${(SEA * .955).toFixed(3)}-pr,${(SEA * .955).toFixed(3)}+pr,r); c=mix(c,c*.5+uShoal*(uSky+uSun*.3)*1.1+vec3(.10),rim*(1.-uWhole));
 float a=uWhole>.5?1.:1.-smoothstep(${SEA.toFixed(1)}-pr,${SEA.toFixed(1)}+pr,r); if(a<.01) discard; o=vec4(tone(c),a); }`;
const DEPTH_FS = HEAD + `flat in int vK; void main(){ if(vK==7||vK==6) discard; }`;

/* --- small matrices, column by column */
const mul = (a, b) => { const o = new Float32Array(16); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) { let s = 0; for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k]; o[c * 4 + r] = s; } return o; };
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], unit = (a) => { const l = Math.hypot(...a); return a.map((v) => v / l); };
const look = (eye, at) => { const z = unit(sub(eye, at)), x = unit(cross([0, 1, 0], z)), y = cross(z, x); return new Float32Array([x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, -dot(x, eye), -dot(y, eye), -dot(z, eye), 1]); };
const lens = (fov, asp, n, f) => { const t = 1 / Math.tan(fov / 2), k = 1 / (n - f); return new Float32Array([t / asp, 0, 0, 0, 0, t, 0, 0, 0, 0, (f + n) * k, -1, 0, 0, 2 * f * n * k, 0]); };
const flat = (r, n, f) => { const k = 1 / (n - f); return new Float32Array([1 / r, 0, 0, 0, 0, 1 / r, 0, 0, 0, 0, 2 * k, 0, 0, 0, (f + n) * k, 1]); };

/* --- the four shapes Roblox builds with, one unit across */
function shapes() {
  const out = [], face = (l, a, b, c, d, n) => { for (const p of d ? [a, b, c, a, c, d] : [a, b, c]) l.push(...p, ...n); };
  const box = []; for (let ax = 0; ax < 3; ax++) for (const s of [-1, 1]) { const n = [0, 0, 0]; n[ax] = s; const u = (ax + 1) % 3, v = (ax + 2) % 3, q = (a, b) => { const p = [0, 0, 0]; p[ax] = s / 2; p[u] = a / 2; p[v] = b / 2; return p; }; face(box, q(-1, -1), s > 0 ? q(1, -1) : q(-1, 1), q(1, 1), s > 0 ? q(-1, 1) : q(1, -1), n); } out.push(box);
  const cyl = [], N = 28, c = (i, x) => [x, Math.cos(i / N * Math.PI * 2) / 2, Math.sin(i / N * Math.PI * 2) / 2]; for (let i = 0; i < N; i++) { const a = c(i, -.5), b = c(i + 1, -.5), d = c(i, .5), e = c(i + 1, .5), na = [0, a[1] * 2, a[2] * 2], nb = [0, b[1] * 2, b[2] * 2]; for (const [p, n] of [[a, na], [e, nb], [d, na], [a, na], [b, nb], [e, nb]]) cyl.push(...p, ...n); face(cyl, [-.5, 0, 0], b, a, null, [-1, 0, 0]); face(cyl, [.5, 0, 0], d, e, null, [1, 0, 0]); } out.push(cyl);
  const ball = [], M = 10, Q = 18, s = (i, j) => { const t = i / M * Math.PI, f = j / Q * Math.PI * 2; return [Math.sin(t) * Math.cos(f) / 2, Math.cos(t) / 2, Math.sin(t) * Math.sin(f) / 2]; }; for (let i = 0; i < M; i++) for (let j = 0; j < Q; j++) for (const p of [s(i, j), s(i, j + 1), s(i + 1, j + 1), s(i, j), s(i + 1, j + 1), s(i + 1, j)]) ball.push(...p, p[0] * 2, p[1] * 2, p[2] * 2); out.push(ball);
  const w = [], h = .5; face(w, [-h, -h, -h], [h, -h, -h], [h, -h, h], [-h, -h, h], [0, -1, 0]); face(w, [-h, -h, h], [h, -h, h], [h, h, h], [-h, h, h], [0, 0, 1]); face(w, [-h, -h, -h], [-h, h, h], [h, h, h], [h, -h, -h], [0, .7071, -.7071]); face(w, [-h, -h, -h], [-h, -h, h], [-h, h, h], null, [-1, 0, 0]); face(w, [h, -h, -h], [h, h, h], [h, -h, h], null, [1, 0, 0]); out.push(w);
  return out;
}

async function start() {
  const cv = document.createElement("canvas"); cv.className = "dive-cv"; cv.setAttribute("aria-hidden", "true");
  const gl = cv.getContext("webgl2", { antialias: true, alpha: false, powerPreference: "high-performance" }); if (!gl) return;
  const [meta, bin] = await Promise.all([fetch("assets/islands.json" + V).then((r) => r.json()), fetch("assets/islands.bin" + V).then((r) => r.arrayBuffer())]);
  const N = meta.length, total = meta.reduce((a, m) => a + m.n.reduce((p, q) => p + q), 0);

  const program = (vs, fs) => { const p = gl.createProgram(); for (const [t, s] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) { const h = gl.createShader(t); gl.shaderSource(h, s); gl.compileShader(h); gl.attachShader(p, h); p.last = h; if (!gl.getShaderParameter(h, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(gl.getShaderInfoLog(h)); } gl.linkProgram(p); p.u = {}; const c = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); for (let i = 0; i < c; i++) { const a = gl.getActiveUniform(p, i); p.u[a.name] = gl.getUniformLocation(p, a.name); } return p; };
  const part = program(PART_VS, PART_FS), sea = program(SEA_VS, SEA_FS), depth = program(PART_VS, DEPTH_FS);
  const geo = shapes(), all = gl.createBuffer(), first = []; { const f = new Float32Array(geo.flat()); let at = 0; for (const g of geo) { first.push([at / 6, g.length / 6]); at += g.length; } gl.bindBuffer(gl.ARRAY_BUFFER, all); gl.bufferData(gl.ARRAY_BUFFER, f, gl.STATIC_DRAW); }
  const sheet = gl.createVertexArray(); gl.bindVertexArray(sheet); { const b = gl.createBuffer(), R = 64, l = []; gl.bindBuffer(gl.ARRAY_BUFFER, b); for (let i = 0; i < R; i++) l.push(0, 0, Math.cos((i + 1) / R * 6.28319), Math.sin((i + 1) / R * 6.28319), Math.cos(i / R * 6.28319), Math.sin(i / R * 6.28319)); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(l), gl.STATIC_DRAW); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0); }

  const DIR = unit([-.62, .74, -.42]), SM = mul(flat(1.42, .1, 6), look(DIR.map((v) => v * 3), [0, 0, 0])), SW = Math.min(innerWidth, innerHeight) < 600 ? 1024 : 2048;
  /* An island is made ready when the camera is about to need it, and let go when it is far behind. */
  const ready = new Map(); let stamp = 0;
  function island(i) {
    i = ((i % N) + N) % N; let q = ready.get(i); if (q) { q.used = ++stamp; return q; }
    const m = meta[i], n = m.n.reduce((a, b) => a + b), buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.bufferData(gl.ARRAY_BUFFER, new Uint8Array(bin, m.at, n * 24), gl.STATIC_DRAW);
    const vaos = []; let from = 0; m.n.forEach((c, t) => { if (c) { const v = gl.createVertexArray(); gl.bindVertexArray(v); gl.bindBuffer(gl.ARRAY_BUFFER, all); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 24, first[t][0] * 24); gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 24, first[t][0] * 24 + 12); gl.bindBuffer(gl.ARRAY_BUFFER, buf); for (const [l, k, ty, nz, w, base] of [[2, 3, gl.SHORT, false, 6, 0], [3, 3, gl.UNSIGNED_SHORT, false, 6, 6], [4, 4, gl.SHORT, true, 8, 12], [5, 4, gl.UNSIGNED_BYTE, false, 4, 20]]) { gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, k, ty, nz, w, base * n + from * w); gl.vertexAttribDivisor(l, 1); } vaos.push([v, first[t][1], c]); } from += c; });
    const map = gl.createTexture(); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, map); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG8, 64, 64, 0, gl.RG, gl.UNSIGNED_BYTE, new Uint8Array(bin, m.at + n * 24, 8192)); for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    const sh = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, sh); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, SW, SW); for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE], [gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    const fb = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, sh, 0); gl.drawBuffers([gl.NONE]); gl.readBuffer(gl.NONE); gl.viewport(0, 0, SW, SW); gl.depthMask(true); gl.clear(gl.DEPTH_BUFFER_BIT); gl.enable(gl.DEPTH_TEST); gl.disable(gl.BLEND); gl.useProgram(depth); gl.uniformMatrix4fv(depth.u.uVP, false, SM); for (const [v, c, k] of vaos) { gl.bindVertexArray(v); gl.drawArraysInstanced(gl.TRIANGLES, 0, c, k); } gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.deleteFramebuffer(fb);
    const [x, y, z, r] = m.pool.map((v) => v / m.span), best = m.pool[4]; q = { i, m, vaos, buf, map, sh, mood: MOOD[WEATHER[i % WEATHER.length]], pool: [x, y + .0025, z], best, r, s: r / SEA, at: [0, m.top / m.span * .3, 0], used: ++stamp }; ready.set(i, q);
    if (ready.size > 5) { let old = null; ready.forEach((v) => { if (!old || v.used < old.used) old = v; }); old.vaos.forEach((v) => gl.deleteVertexArray(v[0])); gl.deleteBuffer(old.buf); gl.deleteTexture(old.map); gl.deleteTexture(old.sh); ready.delete(old.i); }
    return q;
  }

  let W = 1, H = 1, z = 0, yaw = 0, pitch = .74, spinV = 0, play = !calm, clock = 0, want = null, seen = false, shown = -1, scale = 1, id = 0, last = 0;
  const wide = () => 2.45 * Math.max(1, 1.42 / (W / H)) ** .7, FOV = .62;
  const size = () => { const d = Math.min(devicePixelRatio || 1, 2) * scale, w = Math.round(cv.clientWidth * d), h = Math.round(cv.clientHeight * d); if (w && h && (w !== cv.width || h !== cv.height)) { cv.width = w; cv.height = h; } W = cv.width; H = cv.height; };
  /* f is how far through: slow at an island, quick between two */
  const ease = (f) => { const s = f * f * f * (f * (6 * f - 15) + 10); return mix(f, s, .8); };

  function set(p, q, eye, vp, glow, time) { const o = q.mood; gl.useProgram(p); gl.uniformMatrix4fv(p.u.uVP, false, vp); gl.uniform3fv(p.u.uEye, eye); gl.uniform1f(p.u.uSpan, q.m.span); gl.uniform1f(p.u.uTime, time); gl.uniform4f(p.u.uPool, ...q.pool, q.r); gl.uniform3fv(p.u.uSun, o.sun); gl.uniform3fv(p.u.uSky, o.sky); gl.uniform3fv(p.u.uDeep, o.deep); gl.uniform3fv(p.u.uShoal, o.shoal); gl.uniform3fv(p.u.uGlow, glow); gl.uniform3fv(p.u.uDir, DIR); gl.uniformMatrix4fv(p.u.uSM, false, SM); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, q.map); gl.uniform1i(p.u.uMap, 0); gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, q.sh); gl.uniform1i(p.u.uShade, 1); }

  /* the bearing at island k, wound on so that no turn is ever more than half a circle */
  const wound = [meta[0].pool[4]]; const bearing = (k) => { k = Math.max(0, k); while (wound.length <= k) { const a = wound.at(-1), d = meta[wound.length % N].pool[4] - a; wound.push(a + d - Math.round(d / 6.28319) * 6.28319); } return wound[k]; };
  const round = (k, f) => { const s = clamp((f - .6) / .4), t = s * s * (3 - 2 * s); return mix(bearing(k), bearing(k + 1), t); };
  function draw(time) {
    const k = Math.floor(z), f = ease(z - k), a = island(k), b = island(k + 1), c = f > .45 ? island(k + 2) : null;
    /* From D0 over this island to D1 over the next, both in this one's units. The
       point looked at slides so that one point of the picture never moves. */
    const D0 = wide(), D1 = D0 * a.s, D = D0 * Math.pow(a.s, f), end = b.at.map((v, i) => a.pool[i] + v * a.s), w = (D - D1) / (D0 - D1), T = end.map((v, i) => v + (a.at[i] - v) * w);
    /* It comes round to where the way in is free, and has turned by the time it matters. */
    const Y = yaw + round(k, f), P = pitch, dir = [Math.sin(Y) * Math.cos(P), Math.sin(P), Math.cos(Y) * Math.cos(P)], eye = T.map((v, i) => v + dir[i] * D);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, W, H); gl.enable(gl.DEPTH_TEST); gl.depthMask(true); gl.disable(gl.BLEND); gl.clearColor(...a.mood.deep.map((v) => Math.pow(v, 1 / 2.2) * .8), 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    const proj = lens(FOV, W / H, .03, 60);
    /* each world drawn in its own numbers: the camera is moved into it */
    const worlds = [[a, eye, T, D, f > .985 ? 2 : 1, b]]; { const e = sub(eye, a.pool).map((v) => v / a.s), t = sub(T, a.pool).map((v) => v / a.s); worlds.push([b, e, t, D / a.s, 0, c]); if (c) worlds.push([c, sub(e, b.pool).map((v) => v / b.s), sub(t, b.pool).map((v) => v / b.s), D / a.s / b.s, 0, null]); }
    for (const [q, e, t, d, whole, inner] of worlds) {
      if (whole === 2) continue;
      /* in units of the distance, so near and far planes fit at every depth */
      const n = 1 / d, m = look(e.map((v) => v * n), t.map((v) => v * n)); const vp = mul(mul(proj, m), new Float32Array([n, 0, 0, 0, 0, n, 0, 0, 0, 0, n, 0, 0, 0, 0, 1]));
      const glow = inner ? inner.mood.shoal.map((v, i) => (v * .5 + inner.mood.deep[i]) * .5) : [0, 0, 0];
      set(part, q, e, vp, glow, time); gl.disable(gl.BLEND); for (const [v, c2, i2] of q.vaos) { gl.bindVertexArray(v); gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); gl.drawArraysInstanced(gl.TRIANGLES, 0, c2, i2); }
      gl.disable(gl.BLEND); gl.enable(gl.SAMPLE_ALPHA_TO_COVERAGE); set(sea, q, e, vp, glow, time); gl.uniform1f(sea.u.uWhole, whole); gl.bindVertexArray(sheet); gl.drawArrays(gl.TRIANGLES, 0, 192); gl.disable(gl.SAMPLE_ALPHA_TO_COVERAGE);
    }
  }

  /* --- on the page */
  const nb = () => document.documentElement.dataset.lang !== "en", $ = (s) => ui.querySelector(s);
  const ui = document.createElement("div"); ui.className = "dive-ui";
  ui.innerHTML = `<p class="dive-say"><b></b><span></span></p><div class="dive-keys"><button type="button" class="dive-play"><svg viewBox="0 0 20 20" aria-hidden="true"><path class="a" d="M7 4.5v11M13 4.5v11"/><path class="b" d="M6.5 4.2v11.6L16 10Z"/></svg><span class="vh"></span></button><input type="range" min="0" max="${N}" step="0.01" value="0"><button type="button" class="dive-full"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3.5 8V3.5H8M12 3.5h4.5V8M16.5 12v4.5H12M8 16.5H3.5V12"/></svg><span class="vh"></span></button></div>`;
  frame.append(cv, ui); frame.classList.add("dive");
  const bar = $("input"), pb = $(".dive-play"), fb = $(".dive-full"); if (!frame.requestFullscreen) fb.hidden = true;
  const nice = (s) => s.replace(/(^| )\w/g, (m) => m.toUpperCase());
  const words = (force) => { const i = ((Math.round(z) % N) + N) % N; if (i === shown && !force) return; shown = i; const m = meta[i], n = m.n.reduce((a, b) => a + b); $("b").textContent = nice(m.name); $(".dive-say span").textContent = nb() ? `Øy ${i + 1} av ${N}, ${n} klosser` : `Island ${i + 1} of ${N}, ${n} blocks`; bar.setAttribute("aria-label", nb() ? "Hvilken øy" : "Which island"); bar.setAttribute("aria-valuetext", nice(m.name)); $(".dive-play span").textContent = play ? (nb() ? "Pause" : "Pause") : (nb() ? "Dykk" : "Dive"); $(".dive-full span").textContent = nb() ? "Hele skjermen" : "Full screen"; };
  const setPlay = (v) => { play = v; want = null; ui.classList.toggle("is-off", !v); words(true); wake(); };
  pb.onclick = () => setPlay(!play); fb.onclick = () => (document.fullscreenElement ? document.exitFullscreen() : frame.requestFullscreen());
  bar.oninput = () => { want = Math.floor(z / N) * N + +bar.value; if (play) { play = false; ui.classList.add("is-off"); words(true); } wake(); };
  new MutationObserver(() => words(true)).observe(document.documentElement, { attributes: true, attributeFilter: ["data-lang"] });
  let grab = null; cv.addEventListener("pointerdown", (e) => { grab = [e.clientX, e.clientY]; cv.setPointerCapture(e.pointerId); }); cv.addEventListener("pointermove", (e) => { if (!grab) return; const dx = e.clientX - grab[0], dy = e.clientY - grab[1]; grab = [e.clientX, e.clientY]; spinV = -dx * .006; yaw += spinV; if (e.pointerType === "mouse" || document.fullscreenElement) pitch = clamp(pitch + dy * .004, .5, 1.25); wake(); }); for (const t of ["pointerup", "pointercancel"]) cv.addEventListener(t, () => (grab = null));
  /* The wheel belongs to the page, except over the whole screen or with Ctrl, which is also what a pinch sends. */
  frame.addEventListener("wheel", (e) => { if (!document.fullscreenElement && !e.ctrlKey) return; e.preventDefault(); if (play) setPlay(false); want = (want ?? z) + clamp(-e.deltaY * (e.deltaMode ? 30 : 1), -200, 200) / (e.ctrlKey ? 160 : 900) * (e.ctrlKey ? 1 : -1); wake(); }, { passive: false });
  const move = (dt) => { if (play) { z += dt / 7.5; } else if (want !== null) { z += (want - z) * (1 - Math.exp(-dt * 6)); if (Math.abs(want - z) < .0004) { z = want; want = null; } } while (z < 0) { z += N; if (want !== null) want += N; } if (!grab) { yaw = play ? yaw * Math.exp(-dt * .5) + spinV : yaw + .018 * dt + spinV; spinV *= Math.exp(-dt * 5); } if (document.activeElement !== bar || play) bar.value = ((z % N) + N) % N; bar.style.setProperty("--at", ((z % N) / N * 100).toFixed(2) + "%"); };

  let slow = 0, count = 0;
  /* A machine that cannot keep up gets the still back, and its page. */
  let crawl = 0, stopped = false;
  const tick = (t) => { id = 0; if (stopped || !seen || document.hidden || gl.isContextLost()) return; const dt = last ? Math.min((t - last) / 1000, .06) : .016; if (last) { crawl = t - last > 120 ? crawl + 1 : 0; if (crawl > 6) { stopped = true; frame.classList.remove("is-in", "dive"); cv.remove(); ui.remove(); return; } count++; if (t - last > 24) slow++; if (count === 60) { if (slow > 20 && scale > .55) { scale *= .84; } slow = count = 0; } } last = t; clock += dt; size(); move(dt); words(); draw(clock); if (!calm || play || want !== null || grab || Math.abs(spinV) > 1e-4) id = requestAnimationFrame(tick); };
  function wake() { if (!id && seen && !document.hidden) { last = 0; id = requestAnimationFrame(tick); } }
  new IntersectionObserver((e) => { seen = e.at(-1).isIntersecting; wake(); }).observe(frame); document.addEventListener("visibilitychange", wake); new ResizeObserver(wake).observe(frame); document.addEventListener("fullscreenchange", wake);
  cv.addEventListener("webglcontextlost", () => frame.classList.remove("dive", "is-in"));
  ui.classList.toggle("is-off", !play); size(); words(true); draw(0); requestAnimationFrame(() => frame.classList.add("is-in"));
  window.__dive = { go(v) { play = false; want = null; z = v; size(); draw(clock); words(); }, get z() { return z; }, get scale() { return scale; }, total, turn(y, p) { yaw = y; pitch = p ?? pitch; }, bench(n) { const t = performance.now(), px = new Uint8Array(4); for (let i = 0; i < n; i++) { draw(i); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); } return (performance.now() - t) / n; } };
}

if (frame) { const near = new IntersectionObserver((e) => { if (!e.some((q) => q.isIntersecting)) return; near.disconnect(); start().catch((e) => console.info("The islands stay a picture:", e.message)); }, { rootMargin: "50% 0px" }); near.observe(frame); }
