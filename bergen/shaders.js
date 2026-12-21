/* GLSL for the Bergen field. WebGL2 / GLSL ES 3.00.

   Units are loosely physical on purpose: the sun's illuminance is SUN_E, the
   moon is the sun times its real ratio, stars and city lights are emitters in
   the same units. One exposure value then decides what is visible, the way an
   eye does: in daylight the city lights are there and simply too faint to see,
   at night the sky is there and simply too dark. Nothing switches on or off. */

export const COMMON = /* glsl */ `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;

#define PI 3.14159265
uniform vec3 uSunDir;
uniform vec3 uMoonDir;
uniform vec3 uSunCol;      /* sun illuminance after the atmosphere, at the ground */
uniform vec3 uMoonCol;
uniform vec3 uCam;
uniform vec4 uGrid;        /* half width, half height, width, height (m) */
uniform vec4 uWx;          /* cloud cover, low cloud, fog, rain mm/h */
uniform vec4 uWx2;         /* temperature C, wind toward (rad), wind m/s, humidity */
uniform float uTime;       /* seconds, for motion only */
uniform float uNight;      /* 0 day .. 1 full night, from the sun's altitude */
uniform vec3 uFlash;       /* fireworks: their light on the cloud and the haze */
uniform sampler2D uSky;    /* sky-view table */
uniform sampler2D uNoise;  /* 256^2 random, tiling */
uniform sampler2D uFogMap; /* the fog's top and the town's light under it (FOG_BAKE_FS) */

vec2 gridUV(vec2 xz) { return (xz + uGrid.xy) / uGrid.zw; }

/* Sky-view table: azimuth across, altitude down, the altitude axis bent so
   most rows describe the few degrees around the horizon where all the colour
   is. */
vec2 skyUV(vec3 d) {
  float az = atan(d.x, -d.z) / (2.0 * PI) + 0.5;
  float alt = asin(clamp(d.y, -1.0, 1.0));
  float v = 0.5 + 0.5 * sign(alt) * sqrt(abs(alt) / (0.5 * PI));
  return vec2(az, v);
}
vec3 skyLUT(vec3 d) { return texture(uSky, skyUV(d)).rgb; }

/* The underside of an overcast deck. Inside a cloud light scatters so many
   times that it comes out nearly colourless, so this is the brightness of
   the light falling on the deck, kept grey with a tenth of its tint and a
   touch of blue: daylight under an overcast sky is cooler than sunlight, so
   a low sun does not turn a rainy noon sepia. At night the deck is lit from
   below by the city instead. */
vec3 deckFrom(vec3 zenith) {
  vec3 e = uSunCol * max(uSunDir.y, 0.0) + uMoonCol * max(uMoonDir.y, 0.0);
  vec3 sky = zenith * PI;
  vec3 tot = e * 0.55 + sky * 0.7;
  float L = dot(tot, vec3(0.2126, 0.7152, 0.0722)) / PI;
  vec3 tint = tot / max(1e-12, dot(tot, vec3(0.3333)));
  return L * mix(vec3(0.9, 0.95, 1.0), tint, 0.1);
}
vec3 deckDay() { return deckFrom(skyLUT(vec3(0.0, 1.0, 0.0))); }
/* At night the deck is lit from below by the town. Bergen's street lights
   are mostly LED now, so the cloud glows a neutral grey; the warm glow is
   kept low over the town (fogged). */
vec3 deckLight() { return deckDay() + vec3(0.84, 0.84, 0.87) * 5.5e-6 * uNight + uFlash; }

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * .1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float vnoise(vec2 p) { return texture(uNoise, p / 256.0).r; }
float fbm(vec2 p) {
  float a = 0.5, s = 0.0;
  for (int i = 0; i < 5; i++) { s += a * vnoise(p); p = p * 2.03 + vec2(17.1, 9.7); a *= 0.5; }
  return s;
}

/* How much thicker than the cleanest air the haze is, for the aerial
   perspective of land, water and lights alike. A dry clear day sees a
   hundred kilometres; air near saturation and rain cut that to a few, so in
   a downpour the far shore goes into the grey and the city stands in it, as
   it does in Bergen. Rain is the forecast's millimetres in the hour, so its
   term saturates. */
float hazeK() {
  float hum = clamp(uWx2.w, 0.0, 1.0);
  return 1.0 + hum * 2.5 + pow(hum, 8.0) * 14.0 + uWx.z * 12.0 + 22.0 * (1.0 - exp(-max(uWx.w, 0.0) / 1.5));
}

/* Fog that lies in the valleys. MET gives the share of the area under fog;
   here it is a layer on the water and in the bowl, its top uneven, from a
   few tens of metres to about a hundred and thirty, under the hillside
   houses, drifting with the wind, so the town goes into it in banks and
   the mountains stand up out of it. From inside a layer you would see
   nothing, so the camera's own stretch of water is left clear and the fog
   starts a few hundred metres out: the point is to see it lie. Only the
   part of a ray below the highest top can be in fog (fogWalk). Without fog
   in the forecast none of it runs. */
const float FOG_NEAR = 420.0;
float fogMax() { return 30.0 + 100.0 * clamp(uWx.z, 0.0, 1.0); }
/* Value noise read with a smooth step between texels instead of a
   straight line, so a bank's top is rounded, not a row of tents. */
float vnoiseS(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return texture(uNoise, (i + f + 0.5) / 256.0).r;
}
/* The fog at a point: its top as a share of 1.4 x fogMax(), and how thick
   it is there, 0.25 to 1. Baked into a map (FOG_BAKE_FS) when the fog has
   drifted, so a ray reads both with one texture fetch per stretch. */
vec2 fogShape(vec2 xz, vec2 drift) {
  float a = clamp(uWx.z, 0.0, 1.0);
  vec2 q = (xz + drift) / 1100.0;
  /* Banks a kilometre across; their edges and tops broken on a couple of
     hundred metres and again on sixty or so, so a top seen edge-on is a
     ragged line, not a wave. */
  /* Each octave turned against the last, so the bumps along a top do not
     line up on the noise's grid. */
  float n2 = vnoiseS(mat2(0.8, -0.6, 0.6, 0.8) * q * 5.3 + 5.3);
  float n3 = vnoiseS(mat2(0.28, 0.96, -0.96, 0.28) * q * 17.0 + 2.1);
  float n = vnoiseS(q) * 0.6 + n2 * 0.3 + n3 * 0.1;
  /* Set so the share of ground under a bank is MET's fraction, within a
     few per cent from 10 to 100 (measured on this noise). */
  float cover = smoothstep(0.62 - 0.55 * a, 0.90 - 0.45 * a, n);
  float top = cover * (0.3 + 0.8 * n2 + 0.3 * n3) / 1.4;
  /* Inside a bank it thins in places to where the town shows through. */
  float thick = 0.25 + 0.75 * smoothstep(0.3, 0.7, vnoiseS(q * 3.1 + 9.7));
  return vec2(top, thick);
}
/* Optical depth from the camera along d for len metres (len < 0: to the
   end of the layer); then, for its light, how high up the fog it was met,
   0 at the water to 1 at its top, and how much town lies under it. The
   ray is cut at fixed distances, each stretch twice the last, and the fog
   map is read at their ends, so neighbouring pixels share their samples
   and a bank's edge stays soft wherever a ray happens to end. Through each
   stretch the integral is exact: density 1 low down, then falling
   linearly to 0 at the top over most of the layer's height, so a top seen
   against a dark hill is soft, not cut out. */
float fogG(float h, float lo, float w) {
  float u = clamp(h, lo, lo + w) - lo;
  return min(h, lo) + u - u * u / (2.0 * w);
}
vec3 fogWalk(vec3 d, float len) {
  float top = fogMax();
  float t1 = len < 0.0 ? 30000.0 : len;
  /* A ray climbing out of the layer is done where it passes the highest
     top a bank can have, not the usual one, or lumps would be cut level. */
  if (d.y > 1e-4) t1 = min(t1, (top * 1.4 - uCam.y) / d.y);
  if (t1 <= FOG_NEAR) return vec3(0.0);
  float k = 2.0e-3 + 3.0e-3 * clamp(uWx.z, 0.0, 1.0);
  float ta = FOG_NEAR, tau = 0.0, hw = 0.0, tw = 0.0;
  vec3 mA = texture(uFogMap, gridUV(uCam.xz + d.xz * ta)).rgb;
  for (int i = 0; i < 6; i++) {
    float full = i == 5 ? 30000.0 : ta * 2.0;
    float tb = min(full, t1);
    /* The map is read at the stretch's two ends and runs straight between
       them, taken at the middle of the part this ray crosses: a ray that
       ends inside a stretch and one that runs on agree about the air they
       share, and where one stretch hands over to the next the fog does not
       change all at once, which drew a line across the far water. */
    vec3 mB = texture(uFogMap, gridUV(uCam.xz + d.xz * full)).rgb;
    vec3 map = mix(mA, mB, 0.5 * (tb - ta) / (full - ta));
    mA = mB;
    /* Near the camera the banks sink to a low skin on the water, back to
       their full height over a kilometre or so, taken where this ray's own
       stretch is, so the fog on the water has no seam, and nearer or
       farther with the thickness, so the edge is ragged, not an arc. */
    float near = smoothstep(FOG_NEAR, FOG_NEAR + 1100.0, 0.5 * (ta + tb) + (map.b - 0.6) * 800.0);
    float tp = top * 1.4 * map.r * (0.35 + 0.65 * near);
    float w = tp * 0.85 + 10.0, lo = tp - w;
    float ha = uCam.y + d.y * ta, hb = uCam.y + d.y * tb, dh = hb - ha;
    float g = abs(dh) > 0.05 ? (fogG(hb, lo, w) - fogG(ha, lo, w)) / dh
                             : clamp((tp - ha) / w, 0.0, 1.0);
    float sl = g * (tb - ta) * map.b;
    tau += sl;
    hw += sl * clamp((uCam.y + d.y * 0.5 * (ta + tb)) / max(tp, 1.0), 0.0, 1.0);
    tw += sl * map.g;
    /* Past this, under 0.3 % of what lies behind gets through. */
    if (full >= t1 || tau * k > 6.0) break;
    ta = full;
  }
  return tau > 0.0 ? vec3(tau * k, hw / tau, tw / tau) : vec3(0.0);
}

/* The fog's own light. Lit like the underside of a deck, brighter toward
   its top where the sky reaches it, glowing toward a low sun the way a
   cloud of droplets scatters forward, and at night lit from inside by the
   town's lamps. hor is the sky low down that way and deck the light under
   a deck (deckDay), both of which the callers have at hand already. */
vec3 fogLight(vec3 d, vec3 fw, vec3 hor, vec3 deck) {
  float up = fw.y;
  vec3 c = mix(deck, hor, 0.3 + 0.5 * up);
  float mu = max(dot(d, uSunDir), 0.0);
  c += uSunCol * (0.01 + 0.05 * pow(mu, 8.0)) * smoothstep(-0.02, 0.06, uSunDir.y);
  /* Droplets scatter every colour alike: fog is the light's tint gone
     greyer, never the sky's full blue or the low sun's ochre, and no
     brighter than the sky it lies under; in the blue hour greyer still, and
     by day a pearl grey a little brighter than the land. */
  float day = smoothstep(0.03, 0.15, uSunDir.y);
  c = mix(vec3(dot(c, vec3(0.2126, 0.7152, 0.0722))), c, 0.75 - 0.35 * uNight - 0.35 * day)
    * (0.72 + 0.25 * up) * (1.0 - 0.2 * uNight + 0.15 * day);
  /* At night it glows where there are lamps under it, warmest low down,
     and over the open fjord it stays dark. */
  c += vec3(0.95, 0.78, 0.6) * 3.5e-5 * uNight * fw.z * (1.1 - 0.6 * up) + uFlash * 1.5;
  return c;
}

/* ACES, Narkowicz fit. */
vec3 aces(vec3 x) {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}
`;

/* ------------------------------------------------------------------------ */
/* Full-screen triangle, shared by every screen pass. */
export const FULL_VS = /* glsl */ `#version 300 es
out vec2 vUV;
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  vUV = p;
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

/* ------------------------------------------------------------------------ */
/* The fog map: the fog's top (R) and thickness (B) from fogShape over the
   whole grid, drifting with the wind, and between them the town's lamps
   blurred (G, uGlow), for the fog's light at night. Redrawn when the fog
   has drifted a metre or two, not every frame. */
export const FOG_BAKE_FS = COMMON + /* glsl */ `
in vec2 vUV;
out vec4 o;
uniform sampler2D uGlow;
uniform vec2 uDrift;
void main() {
  vec2 xz = vUV * uGrid.zw - uGrid.xy;
  vec2 f = fogShape(xz, uDrift);
  o = vec4(f.x, texture(uGlow, vUV).r, f.y, 1.0);
}`;

/* ------------------------------------------------------------------------ */
/* The sky-view table, single scattering after Nishita, with ozone, which is
   what makes twilight blue instead of grey. Recomputed when the sun or the
   moon has moved, a few times a minute at most. */
export const SKY_LUT_FS = COMMON + /* glsl */ `
in vec2 vUV;
out vec4 o;
uniform float uMie;        /* Mie scattering at sea level: haze, from humidity */
uniform float uMoonE;      /* moon illuminance relative to the sun */
const float Re = 6360e3, Ra = 6420e3;
const vec3 bR = vec3(5.802e-6, 13.558e-6, 33.1e-6);
const vec3 bO = vec3(0.650e-6, 1.881e-6, 0.085e-6);

vec2 sphere(vec3 o, vec3 d, float r) {
  float b = dot(o, d), c = dot(o, o) - r * r, h = b * b - c;
  if (h < 0.0) return vec2(-1.0);
  h = sqrt(h);
  return vec2(-b - h, -b + h);
}
vec3 density(float h) {
  float oz = max(0.0, 1.0 - abs(h - 25000.0) / 15000.0);
  return vec3(exp(-h / 8000.0), exp(-h / 1200.0), oz);
}
vec3 extinction(vec3 d) { return bR * d.x + vec3(uMie * 1.11) * d.y + bO * d.z; }

vec3 transmittanceTo(vec3 p, vec3 l) {
  vec2 t = sphere(p, l, Ra);
  vec2 g = sphere(p, l, Re);
  if (g.x > 0.0) return vec3(0.0);
  float L = t.y, dt = L / 8.0;
  vec3 od = vec3(0.0);
  for (int i = 0; i < 8; i++) {
    vec3 q = p + l * (dt * (float(i) + 0.5));
    od += density(length(q) - Re) * dt;
  }
  return exp(-extinction(od));
}

vec3 scatter(vec3 dir, vec3 l, float E) {
  vec3 p = vec3(0.0, Re + max(uCam.y, 2.0), 0.0);
  vec2 t = sphere(p, dir, Ra);
  vec2 g = sphere(p, dir, Re);
  float L = g.x > 0.0 ? g.x : t.y;
  L = min(L, 300e3);
  float mu = dot(dir, l);
  float pr = 3.0 / (16.0 * PI) * (1.0 + mu * mu);
  float gg = 0.8;
  float pm = 3.0 / (8.0 * PI) * ((1.0 - gg * gg) * (1.0 + mu * mu)) /
             ((2.0 + gg * gg) * pow(1.0 + gg * gg - 2.0 * gg * mu, 1.5));
  vec3 sum = vec3(0.0), od = vec3(0.0);
  const int N = 20;
  float prev = 0.0;
  for (int i = 0; i < N; i++) {
    float f = (float(i) + 1.0) / float(N);
    float s = L * f * f;                 /* quadratic steps: dense near the eye */
    float ds = s - prev;
    vec3 q = p + dir * (s - ds * 0.5);
    prev = s;
    vec3 d = density(length(q) - Re);
    od += d * ds;
    vec3 tl = transmittanceTo(q, l);
    vec3 tv = exp(-extinction(od));
    sum += tv * tl * (bR * d.x * pr + uMie * d.y * pm) * ds;
  }
  return sum * E;
}

void main() {
  float az = (vUV.x - 0.5) * 2.0 * PI;
  float v = vUV.y * 2.0 - 1.0;
  float alt = sign(v) * v * v * 0.5 * PI;
  vec3 dir = vec3(sin(az) * cos(alt), sin(alt), -cos(az) * cos(alt));
  /* Rotated into a frame where y is up at the observer: the table is built in
     a local frame, so the sun's direction is the world one unchanged. */
  vec3 c = scatter(dir, uSunDir, 20.0) + scatter(dir, uMoonDir, 20.0 * uMoonE);
  /* Multiple scattering, approximated. Single scattering alone turns the
     twilight sky red from horizon to zenith; in reality light scattered twice
     fills it with blue, which is the blue hour. An isotropic term, strongest
     a few degrees after sunset and fading as the sun sinks, brighter toward
     the sun and near the horizon. */
  float sy = uSunDir.y;
  /* Flat to about three degrees below the horizon, then down by roughly a
     factor of ten every four degrees, as measured twilight is. */
  float tw = exp(32.0 * min(sy + 0.05, 0.0)) * (1.0 - 0.75 * smoothstep(-0.02, 0.12, sy));
  float toward = 0.6 + 0.4 * max(0.0, dot(normalize(vec3(dir.x, 0.0, dir.z) + 1e-5), normalize(vec3(uSunDir.x, 0.0, uSunDir.z) + 1e-5)));
  float up = 0.55 + 0.45 * smoothstep(0.6, 0.0, max(dir.y, 0.0));
  c += vec3(0.16, 0.30, 0.62) * 0.11 * tw * toward * up * smoothstep(-0.12, 0.0, dir.y + 0.05);
  o = vec4(c, 1.0);
}`;

/* ------------------------------------------------------------------------ */
/* Normals and ambient occlusion of the grid, once, at load. */
export const NORMAL_FS = COMMON + /* glsl */ `
in vec2 vUV;
out vec4 o;
uniform sampler2D uH;
uniform vec2 uTexel;
uniform float uRes;
float H(vec2 uv) { return texture(uH, uv).r; }
void main() {
  vec2 uv = vUV;
  float l = H(uv - vec2(uTexel.x, 0.0)), r = H(uv + vec2(uTexel.x, 0.0));
  float u = H(uv - vec2(0.0, uTexel.y)), d = H(uv + vec2(0.0, uTexel.y));
  /* +v is south, which is +z in the world. */
  vec3 n = normalize(vec3(l - r, 2.0 * uRes, u - d));
  float h0 = H(uv) + 2.0;
  float occ = 0.0;
  for (int k = 0; k < 12; k++) {
    float a = float(k) / 12.0 * 2.0 * PI + 0.3;
    vec2 dir = vec2(cos(a), sin(a));
    float best = 0.0;
    float t = 1.0;
    for (int s = 0; s < 7; s++) {
      vec2 q = uv + dir * uTexel * t;
      float rise = (H(q) - h0) / (t * uRes);
      best = max(best, rise);
      t *= 2.0;
    }
    occ += 1.0 - sin(atan(best));
  }
  o = vec4(n * 0.5 + 0.5, occ / 12.0);
}`;

/* ------------------------------------------------------------------------ */
/* Soft shadows from the key light, marched through the height field and
   stored per grid cell. Cheap enough to refresh as the sun moves. */
export const SHADOW_FS = COMMON + /* glsl */ `
in vec2 vUV;
out vec4 o;
uniform sampler2D uH;
uniform vec3 uKey;
void main() {
  vec2 xz = vUV * uGrid.zw - uGrid.xy;
  float h0 = texture(uH, vUV).r;
  if (uKey.y < -0.02) { o = vec4(0.0); return; }
  vec3 p = vec3(xz.x, max(h0, 0.0) + 3.0, xz.y);
  float res = 1.0, t = 20.0;
  for (int i = 0; i < 56; i++) {
    vec3 q = p + uKey * t;
    vec2 uv = gridUV(q.xz);
    if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0 || q.y > 1100.0) break;
    float d = q.y - texture(uH, uv).r;
    res = min(res, 24.0 * d / t);
    if (res < -0.2) break;
    t = t * 1.09 + 12.0;
  }
  o = vec4(smoothstep(-0.15, 1.0, res));
}`;

/* ------------------------------------------------------------------------ */
/* The sky, with the sun, the moon, the Milky Way and the clouds. */
export const SKY_FS = COMMON + /* glsl */ `
in vec2 vUV;
out vec4 o;
uniform mat4 uInvVP;
uniform float uMirror;
uniform mat3 uGal;         /* world direction to galactic */
uniform float uKp;
uniform float uAuroraOn;    /* 1 when NOAA's oval is loaded for now */
uniform float uNorthRad;    /* grid north's offset from true north */
uniform sampler2D uAurora;  /* green, red by true azimuth and elevation */
uniform float uMoonPhase;  /* illuminated fraction */
uniform float uSunE;
uniform vec3 uMoonTr;      /* the atmosphere's transmittance toward the moon */

/* Two cloud decks moving with the real wind. Their amount is the forecast's;
   their shapes are invented. */
float clouds(vec3 d, float alt, float cover, float scale, out float dist) {
  if (d.y <= 0.002) { dist = 30000.0; return cover; }
  float t = (alt - uCam.y) / d.y;
  dist = t;
  vec2 p = (uCam.xz + d.xz * t);
  vec2 wind = vec2(sin(uWx2.y), -cos(uWx2.y)) * uWx2.z * uTime;
  p = (p + wind) / scale;
  float n = fbm(p) * 0.65 + fbm(p * 3.1 + 7.0) * 0.35;
  float th = 1.0 - cover;
  float c = smoothstep(th - 0.08, th + 0.25, n * (0.55 + 0.6 * cover));
  /* A full deck is full: no gaps however the noise falls. */
  c = mix(c, 1.0, smoothstep(0.85, 1.0, cover));
  /* Toward the horizon a broken deck is seen edge-on and closes up. */
  return mix(c, cover, smoothstep(0.08, 0.0, d.y));
}

void main() {
  vec4 ndc = vec4(vUV * 2.0 - 1.0, 1.0, 1.0);
  vec4 w = uInvVP * ndc;
  vec3 d = normalize(w.xyz / w.w - uCam);
  if (uMirror > 0.5) d.y = -d.y;
  vec3 dd = d;
  dd.y = max(dd.y, 0.0);
  vec3 col = skyLUT(normalize(dd + vec3(0.0, 0.0001, 0.0)));

  /* The Milky Way: a band along galactic latitude 0, brighter toward the
     centre, cut by dust. Faint, and it should be: Bergen's sky is not dark. */
  vec3 g = uGal * d;
  float b = asin(clamp(g.z, -1.0, 1.0));
  float l = atan(g.y, g.x);
  float band = exp(-b * b * 22.0) * (0.55 + 0.45 * cos(l));
  /* Dust lanes run along the band, so the noise is stretched along l; kept
     soft, or at this brightness they read as streaks on the lens. */
  float dust = fbm(vec2(l * 4.0, b * 11.0));
  band *= mix(0.5, 1.0, smoothstep(0.3, 0.7, dust));
  col += vec3(0.85, 0.88, 1.0) * band * 1.6e-6 * (1.0 - uWx.x);

  /* Airglow and the city's own glow on the underside of the sky. */
  float hz = exp(-max(d.y, 0.0) * 6.0);
  col += vec3(0.16, 0.3, 1.0) * 1.1e-6 * (0.5 + 0.5 * hz) + vec3(1.0, 0.75, 0.55) * 3.5e-7 * hz * (0.4 + 2.0 * uWx.x);

  /* Aurora from NOAA's oval: where it is, read off what the oval puts in
     each direction of Bergen's sky; the curtains' folds and rays are noise
     on top of that. */
  if (uAuroraOn > 0.5 && d.y > 0.0) {
    float az = atan(d.x, -d.z) - uNorthRad;
    float el = asin(clamp(d.y, 0.0, 1.0));
    vec2 A = texture(uAurora, vec2(az / 6.2831853, el / 1.5707963)).rg;
    /* Curtains fold along the arc and drift; rays run up them, broken
       along their height. Cloud hides it as it hides the stars. */
    float waves = fbm(vec2(az * 5.0 + 0.7 * sin(el * 4.0 + uTime * 0.05) + uTime * 0.03, el * 1.5 + uTime * 0.015));
    float rays = pow(vnoise(vec2(az * 140.0 + el * 9.0, el * 2.5 + uTime * 0.3)), 3.0);
    float fold = smoothstep(0.32, 0.8, waves) * (0.45 + rays);
    float clear = 1.0 - min(1.0, uWx.x * 1.1 + uWx.z);
    col += (vec3(0.1, 1.0, 0.45) * A.x + vec3(0.8, 0.2, 0.6) * A.y * 0.35) * fold * clear * 2.5e-5;
  }
  /* Without the oval, from the live Kp index alone: at Bergen's latitude it
     sits low in the north and only shows at all from about Kp 4. */
  else if (uKp > 3.5 && d.y > 0.0) {
    float north = max(0.0, -d.z);
    float reach = smoothstep(3.5, 7.0, uKp);
    float h = d.y / max(0.12 + reach * 0.5, 1e-3);
    float curtain = smoothstep(0.0, 0.1, h) * exp(-h * 2.5);
    float az = atan(d.x, -d.z);
    float waves = fbm(vec2(az * 6.0 + uTime * 0.04, uTime * 0.02)) ;
    float rays = pow(vnoise(vec2(az * 140.0, uTime * 0.3)), 3.0);
    float a = curtain * north * north * smoothstep(0.35, 0.8, waves) * (0.5 + rays);
    col += mix(vec3(0.1, 1.0, 0.45), vec3(0.8, 0.2, 0.6), smoothstep(0.4, 1.2, h)) * a * reach * 2.5e-5;
  }

  /* Sun and moon discs. The moon is shaded as a sphere lit by the real sun
     direction, so its phase and the tilt of the terminator are not drawn but
     follow. */
  float sd = dot(d, uSunDir);
  float sunR = 0.00465;
  if (sd > cos(sunR)) {
    float r = acos(min(sd, 1.0)) / sunR;
    float limb = 1.0 - 0.6 * (1.0 - sqrt(max(0.0, 1.0 - r * r)));
    col += uSunCol * 2.2e4 * limb * smoothstep(1.0, 0.92, r);
  }
  float md = dot(d, uMoonDir);
  float moonR = 0.0047;
  if (md > cos(moonR * 1.2)) {
    vec3 up = abs(uMoonDir.y) < 0.99 ? vec3(0, 1, 0) : vec3(1, 0, 0);
    vec3 X = normalize(cross(up, uMoonDir)), Y = cross(uMoonDir, X);
    vec2 q = vec2(dot(d, X), dot(d, Y)) / moonR;
    float r2 = dot(q, q);
    if (r2 < 1.0) {
      vec3 n = normalize(q.x * X + q.y * Y - sqrt(1.0 - r2) * uMoonDir);
      float lit = max(0.0, dot(n, uSunDir));
      float maria = 0.72 + 0.28 * smoothstep(0.35, 0.65, fbm(q * 2.2 + 3.0));
      /* Full-moon surface radiance is about 1.6e-6 of the sun's disc; the
         dark side keeps a trace of earthshine. */
      vec3 moonL = vec3(1.0, 0.96, 0.9) * maria * (lit * 0.75 + 0.0006) * uMoonTr;
      col = mix(col, col + moonL, smoothstep(1.0, 0.92, r2));
    }
  }

  /* Clouds. Lit from the sun's side, darker underneath when thick, and lit
     orange from below at night by the city, which is what an overcast night
     in Bergen actually looks like. */
  float dist1, dist2;
  float high = clouds(d, 6500.0, uWx.x * 0.8, 9000.0, dist2) * 0.6;
  float low = clouds(d, 1400.0, max(uWx.x, uWx.y), 3200.0, dist1);
  vec3 amb = skyLUT(vec3(0.0, 1.0, 0.0)) * 2.2 + skyLUT(normalize(vec3(uSunDir.x, 0.25, uSunDir.z))) * 0.8;
  float silver = pow(max(0.0, sd), 12.0) * 2.0;
  vec3 lit = uSunCol * (0.12 + silver) + uMoonCol * 0.12 + amb * 0.5;
  vec3 glow = vec3(0.9, 0.75, 0.62) * 1.1e-6 * uNight;
  vec3 cHigh = lit * 1.1 + glow * 0.3;
  float thick = smoothstep(0.4, 1.0, max(uWx.x, uWx.y));
  vec3 deck = deckLight() * (0.75 + 0.5 * max(d.y, 0.0));
  vec3 cLow = mix(lit * 0.6 + glow, deck, thick);
  /* A thick deck reaches the horizon: there is no strip of clear sky
     under it, only the same grey. */
  float fade1 = mix(exp(-dist1 / 45000.0), 1.0, thick * 0.9), fade2 = exp(-dist2 / 90000.0);
  col = mix(col, cHigh, high * fade2);
  col = mix(col, cLow, low * fade1);

  /* Fog: the layer's own band along the horizon, uneven like its top, with
     the sky clear above it unless the forecast has cloud too. */
  if (uWx.z > 0.0) {
    vec3 fw = d.y > -0.01 ? fogWalk(normalize(vec3(d.x, max(d.y, 0.0005), d.z)), -1.0) : vec3(0.0);
    if (fw.x > 1e-3) col = mix(fogLight(d, fw, skyLUT(normalize(vec3(d.x, 0.03, d.z))), deckDay()), col, exp(-fw.x));
    /* On a foggy night the town's light hangs in the wet air above it: a
       low grey glow over the horizon in place of the stars. */
    col += vec3(0.9, 0.84, 0.76) * 5.0e-6 * uNight * clamp(uWx.z, 0.0, 1.0) * exp(-max(d.y, 0.0) / 0.12);
  }
  o = vec4(col, 1.0);
}`;

/* ------------------------------------------------------------------------ */
/* Stars as points. Positions are the catalogue's, rotated on the CPU into
   the observer's frame for this instant. */
export const STAR_VS = /* glsl */ `#version 300 es
precision highp float;
in vec3 aDir;      /* J2000 unit vector */
in vec2 aMag;      /* V magnitude, B-V */
uniform mat3 uStar;    /* J2000 to world */
uniform mat4 uVP;
uniform vec3 uCam;
uniform float uMirror;
uniform float uTime;
uniform float uPx;     /* device pixels per CSS pixel */
uniform float uCloud;
uniform float uSteady;   /* 1 for the planets */
out vec3 vCol;
out float vI;
vec3 bvColor(float bv) {
  float t = 4600.0 * (1.0 / (0.92 * bv + 1.7) + 1.0 / (0.92 * bv + 0.62));
  float x = clamp((t - 2500.0) / 9000.0, 0.0, 1.0);
  return mix(vec3(1.0, 0.62, 0.32), vec3(0.72, 0.8, 1.0), x) + 0.25;
}
void main() {
  vec3 d = uStar * aDir;
  if (uMirror > 0.5) d.y = -d.y;
  float alt = uMirror > 0.5 ? -d.y : d.y;
  /* Extinction: a star near the horizon looks through ~38 airmasses. */
  float airmass = 1.0 / (max(alt, 0.0) + 0.025 * exp(-11.0 * max(alt, 0.0)));
  float flux = pow(10.0, -0.4 * (aMag.x + 0.18 * airmass));
  /* Above magnitude -1 (Sirius) a planet is compressed the way the eye
     compresses it: in linear light Venus would bloom wider than the moon. */
  const float F0 = 2.5119;
  if (uSteady > 0.5 && flux > F0) flux = F0 * (1.0 + log(flux / F0));
  float tw = 1.0 + 0.35 * (1.0 - 0.85 * uSteady) * sin(uTime * (3.0 + fract(aMag.x * 91.7) * 7.0) + aMag.x * 40.0) * smoothstep(0.6, 0.0, alt);
  vI = flux * tw * 3.5e-3 * (1.0 - uCloud) * step(0.0, alt);
  vCol = bvColor(aMag.y);
  gl_Position = uVP * vec4(uCam + d * 1e4, 1.0);
  gl_Position.z = gl_Position.w * 0.99999;
  gl_PointSize = clamp(2.2 + 1.6 * (2.0 - aMag.x) * 0.25, 1.5, 4.5) * uPx;
}`;

export const STAR_FS = /* glsl */ `#version 300 es
precision highp float;
in vec3 vCol;
in float vI;
out vec4 o;
void main() {
  vec2 p = gl_PointCoord * 2.0 - 1.0;
  float r = dot(p, p);
  float a = exp(-r * 5.0);
  o = vec4(vCol * vI * a, 1.0);
}`;


/* Shared by everything that stands in the light: terrain and buildings. */
export const LIGHT = /* glsl */ `
uniform float uKeyMoon;   /* 1 when the shadow field was cast for the moon */

vec3 shade(vec3 alb, vec3 n, float ao, float sh) {
  float ns = max(0.0, dot(n, uSunDir));
  float nm = max(0.0, dot(n, uMoonDir));
  float shS = uKeyMoon > 0.5 ? 1.0 : sh;
  float shM = uKeyMoon > 0.5 ? sh : 1.0;
  float cover = max(uWx.x, uWx.y);
  /* A matte surface sends back albedo/pi of the light that falls on it. The
     sky's share is read from the sky table: the zenith, and the horizon
     toward and away from the sun. Under cloud the direct beam is spread
     into the diffuse share instead of being lost. */
  vec3 Lz = skyLUT(vec3(0.0, 1.0, 0.0));
  vec3 La = skyLUT(normalize(vec3(-uSunDir.x, 0.12, -uSunDir.z)));
  vec3 Lt = skyLUT(normalize(vec3(uSunDir.x, 0.12, uSunDir.z)));
  vec3 skyE = PI * (0.5 * Lz + 0.25 * La + 0.25 * Lt) * (0.55 + 0.45 * n.y);
  vec3 direct = uSunCol * ns * shS + uMoonCol * nm * shM;
  vec3 spread = (uSunCol * max(uSunDir.y, 0.0) + uMoonCol * max(uMoonDir.y, 0.0)) * 0.55;
  vec3 diff = skyE * (0.3 + 0.7 * ao) * (1.0 - 0.5 * cover)
            + spread * cover * (0.4 + 0.6 * ao) * (0.6 + 0.4 * n.y);
  /* Under a thick deck the light is the deck's own: grey with a touch of
     blue, so a low sun no longer gilds the walls that face it. Cover is the
     same for every pixel, so this costs nothing under a clearer sky. */
  if (cover > 0.5) {
    float g = smoothstep(0.5, 0.9, cover);
    diff = mix(diff, vec3(dot(diff, vec3(0.2126, 0.7152, 0.0722))) * vec3(0.9, 0.95, 1.0), g * 0.9);
    direct *= 1.0 - 0.6 * g;
  }
  return alb / PI * (direct * (1.0 - 0.88 * cover) + diff);
}

vec3 fogged(vec3 col, vec3 p) {
  vec3 v = p - uCam;
  float dist = length(v);
  vec3 d = v / dist;
  float hAvg = max(0.0, (uCam.y + p.y) * 0.5);
  float haze = hazeK();
  vec3 ext = vec3(5.8e-6, 13.6e-6, 33.1e-6) * exp(-hAvg / 8000.0) + vec3(4.4e-6 * haze) * exp(-hAvg / 1200.0);
  vec3 tr = exp(-ext * dist);
  vec3 dd = normalize(vec3(d.x, max(d.y, 0.0) + 0.02, d.z));
  /* Under a full deck the air is lit by the deck alone, so overcast haze
     is the deck's cool grey, not the low sun's warmth behind it. */
  vec3 hor = skyLUT(dd), deck = deckDay();
  vec3 inscat = mix(hor, deckLight() * 0.85, min(1.0, max(uWx.x, uWx.y) * 1.05));
  /* In fog the haze is droplets too, and greyer for it. */
  inscat = mix(inscat, vec3(dot(inscat, vec3(0.2126, 0.7152, 0.0722))), 0.75 * clamp(uWx.z, 0.0, 1.0));
  /* Low cloud: if the forecast has it, the upper slopes vanish into it. */
  float base = 520.0 - 260.0 * uWx.y;
  float inCloud = smoothstep(base, base + 180.0, p.y) * uWx.y;
  /* As bright as the deck looks in the same direction, so a summit in the
     cloud goes into the sky behind it instead of standing out pale. */
  vec3 cloudCol = deckLight() * (0.75 + 0.5 * max(d.y, 0.0));
  /* At night the city lights its own air: a warm dome low over the town,
     thicker when the air is wet. */
  inscat += vec3(1.0, 0.8, 0.62) * 3.5e-7 * uNight * (0.6 + uWx2.w + 9.0 * uWx.z) * exp(-max(p.y, 0.0) / 400.0);
  col = col * tr + inscat * (1.0 - tr);
  col = mix(col, cloudCol, inCloud * 0.92);
  /* Fog proper: the layer in the valleys (fogWalk). */
  if (uWx.z > 0.0) {
    vec3 fw = fogWalk(d, dist);
    if (fw.x > 1e-3) col = mix(fogLight(d, fw, hor, deck), col, exp(-fw.x));
  }
  return col;
}

`;

/* ------------------------------------------------------------------------ */
/* The terrain. A polar grid centred near the camera, so vertices are dense
   close by and sparse far away, which keeps them about one per data cell on
   screen at every distance. Heights are read in the vertex shader. */
export const TERRAIN_VS = COMMON + /* glsl */ `
in vec2 aXZ;
uniform mat4 uVP;
uniform sampler2D uH;
uniform float uMirror;
uniform float uFlat;   /* 1 for the water mesh */
out vec3 vPos;
out float vH;
float height(vec2 xz) {
  vec2 uv = gridUV(xz);
  if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) return -6.0;
  return texture(uH, uv).r;
}
void main() {
  float h = uFlat > 0.5 ? 0.0 : height(aXZ);
  /* The earth curves away: 1/(2R) with 13% refraction folded in. */
  float r = length(aXZ - uCam.xz);
  float drop = r * r / (2.0 * 6371e3 / 0.87);
  vec3 p = vec3(aXZ.x, h - drop, aXZ.y);
  vH = h;
  vPos = p;
  if (uMirror > 0.5) p.y = -p.y;
  gl_Position = uVP * vec4(p, 1.0);
}`;

export const TERRAIN_FS = COMMON + LIGHT + /* glsl */ `
in vec3 vPos;
in float vH;
out vec4 o;
uniform sampler2D uN;
uniform sampler2D uShadow;
uniform sampler2D uL;
uniform sampler2D uC;
uniform float uMirror;
uniform float uSnowLine;
uniform float uDebug;

void main() {
  if (uMirror > 0.5 && vPos.y < 0.0) discard;
  vec2 uv = gridUV(vPos.xz);
  vec4 nt = texture(uN, uv);
  vec3 n = normalize(nt.xyz * 2.0 - 1.0);
  float ao = nt.w;
  float sh = texture(uShadow, uv).r;
  float lights = texture(uL, uv).r;
  float dist = length(vPos - uCam);

  /* Detail the 25 m grid does not have: rock and heather texture, faded
     out with distance so it does not shimmer. */
  float near = smoothstep(6000.0, 400.0, dist);
  float n1 = fbm(vPos.xz / 60.0);
  float n2 = vnoise(vPos.xz / 9.0);
  vec2 g = vec2(vnoise(vPos.xz / 14.0 + 3.0), vnoise(vPos.xz / 14.0 + 9.0)) - 0.5;
  n = normalize(n + vec3(g.x, 0.0, g.y) * 0.5 * near);

  float slope = 1.0 - n.y;
  float can = texture(uC, uv).r * 127.5;     /* metres of trees or roofs */
  float urban = smoothstep(0.1, 0.45, lights);
  float wood = smoothstep(2.0, 7.0, can) * (1.0 - urban);
  float built = smoothstep(2.0, 6.0, can) * urban;
  /* December: the spruce is near black-green, the birch and oak bare and
     grey-brown, the open hill dead grass and heather, the tops bare rock. */
  vec3 spruce = mix(vec3(0.016, 0.026, 0.019), vec3(0.028, 0.038, 0.026), n2);
  vec3 bare   = mix(vec3(0.045, 0.040, 0.034), vec3(0.062, 0.054, 0.045), n2);
  vec3 forest = mix(spruce, bare, smoothstep(0.55, 0.78, n1) * smoothstep(250.0, 60.0, vH));
  vec3 grass  = mix(vec3(0.075, 0.07, 0.045), vec3(0.11, 0.095, 0.06), n2);
  vec3 heath  = mix(vec3(0.085, 0.072, 0.055), vec3(0.12, 0.10, 0.075), n2);
  vec3 rock   = mix(vec3(0.13, 0.13, 0.125), vec3(0.19, 0.185, 0.175), n2);
  vec3 town   = mix(vec3(0.08, 0.075, 0.072), vec3(0.16, 0.13, 0.11), hash12(floor(vPos.xz / 9.0)));
  vec3 alb = mix(grass, heath, smoothstep(150.0, 320.0, vH + n1 * 60.0));
  alb = mix(alb, rock, smoothstep(0.42, 0.7, slope + n1 * 0.25) * smoothstep(60.0, 200.0, vH));
  alb = mix(alb, rock * 0.9, smoothstep(480.0, 600.0, vH + n1 * 80.0) * 0.6);
  alb = mix(alb, forest, wood);
  alb = mix(alb, town * 0.85, urban * (1.0 - wood));
  alb = mix(alb, town, built);
  /* Rain darkens everything a little. */
  alb *= 1.0 - 0.25 * smoothstep(0.0, 1.0, uWx.w);
  /* Snow above the line, more of it on the flat and in the open; the
     forest holds less of it. */
  float snow = smoothstep(uSnowLine - 60.0, uSnowLine + 90.0, vH + n1 * 90.0)
             * smoothstep(0.55, 0.25, slope) * (1.0 - 0.6 * wood);
  alb = mix(alb, vec3(0.78, 0.8, 0.84), snow);

  vec3 col = shade(alb, n, ao, sh);

  /* City lights: the buildings OpenStreetMap knows about, broken into points
     with a per-cell hash so they read as windows and streets, not a smear. */
  float cell = 11.0;
  vec2 c = floor(vPos.xz / cell);
  float hsh = hash12(c);
  float pt = step(1.0 - lights * 0.35, hsh);
  vec2 f = fract(vPos.xz / cell) - 0.5;
  float spot = exp(-dot(f, f) * 40.0);
  /* Where a light point would be under a pixel it is drawn as its average,
     so the hills do not sparkle and crawl. */
  float px = fwidth(vPos.x / cell) + fwidth(vPos.z / cell);
  float glowAmt = mix(pt * spot, lights * 0.35 * 0.08, smoothstep(0.3, 1.2, px));
  vec3 lamp = mix(vec3(1.0, 0.6, 0.28), vec3(1.0, 0.86, 0.7), hash12(c + 7.0));
  col += lamp * glowAmt * 4.0e-4 * smoothstep(0.02, 0.2, lights) * (1.0 - wood * 0.8);

  col = fogged(col, vPos);
  if (uDebug > 0.5) col = uDebug < 1.5 ? vec3(can / 20.0, wood, urban) : uDebug < 2.5 ? vec3(sh) : vec3(ao);
  o = vec4(col, 1.0);
}`;

/* ------------------------------------------------------------------------ */
/* The fjord. Reflections come from the mirrored pass; the surface is moved by
   the real wind, and broken into rings when it rains. */
export const WATER_FS = COMMON + /* glsl */ `
in vec3 vPos;
in float vH;
out vec4 o;
uniform sampler2D uRefl;
uniform vec2 uView;     /* framebuffer size */
uniform float uSunE;
uniform sampler2D uShadow;  /* the key light's shadows, the land's own */
uniform float uKeyMoon;

/* Slopes of the surface, from a tiling normal map sampled twice at two
   scales drifting with the wind. The map is mipmapped, so distant water
   settles to its average instead of crawling. */
uniform sampler2D uWave;
vec2 waveGrad(vec2 p, float t) {
  vec2 wd = vec2(sin(uWx2.y), -cos(uWx2.y));
  vec2 side = vec2(-wd.y, wd.x);
  float v = 0.4 + uWx2.z * 0.12;
  vec2 a = texture(uWave, p / 37.0 + wd * t * v / 37.0).xy * 2.0 - 1.0;
  vec2 b = texture(uWave, mat2(0.8, -0.6, 0.6, 0.8) * p / 13.0 + (wd * 0.7 + side * 0.4) * t * v / 13.0).xy * 2.0 - 1.0;
  vec2 c = texture(uWave, p / 160.0 + wd * t * v * 0.6 / 160.0).xy * 2.0 - 1.0;
  return a + b * 0.6 + c * 0.8;
}

float ripples(vec2 p, float t) {
  float r = 0.0;
  for (int k = 0; k < 2; k++) {
    vec2 q = p / 1.3 + float(k) * 3.7;
    vec2 id = floor(q), f = fract(q) - 0.5;
    float h = hash12(id + float(k) * 17.0);
    float ph = fract(t * 0.9 + h);
    vec2 off = vec2(hash12(id + 3.1), hash12(id + 5.7)) - 0.5;
    float d = length(f - off * 0.5);
    r += sin((d - ph * 0.5) * 60.0) * smoothstep(0.5, 0.0, abs(d - ph * 0.5) * 6.0) * (1.0 - ph);
  }
  return r;
}

void main() {
  vec3 v = vPos - uCam;
  float dist = length(v);
  vec3 V = v / dist;
  /* Wind decides how broken the mirror is: near calm the mountains stand
     in the fjord, in a gale the reflection is a smear. */
  float rough = 0.03 + uWx2.z * 0.016;
  vec2 g = waveGrad(vPos.xz, uTime) * rough;
  float fade = smoothstep(9000.0, 300.0, dist);
  if (uWx.w > 0.05) {
    float e = 0.04;
    float r0 = ripples(vPos.xz, uTime);
    g += vec2(ripples(vPos.xz + vec2(e, 0.0), uTime) - r0, ripples(vPos.xz + vec2(0.0, e), uTime) - r0)
         * 0.004 * min(uWx.w, 4.0) * smoothstep(1500.0, 100.0, dist);
  }
  vec3 N = normalize(vec3(-g.x, 1.0, -g.y));
  float cosV = max(0.0, dot(N, -V));
  float fres = 0.02 + 0.98 * pow(1.0 - cosV, 5.0);

  vec2 suv = gl_FragCoord.xy / uView + vec2(N.x * 0.35, N.z * 1.0) * 0.4 / (1.0 + dist / 900.0);
  /* A rough surface smears a reflection along the line of sight, so the
     mirror is read a little up and down as well, further the more wind
     there is: in a breeze it is a soft streak, not the half-resolution
     mirror's steps. Near calm it is about a pixel, and the name and the
     mountains stand sharp in the water. */
  float spread = (0.0012 + (rough - 0.03) * 0.09) / (1.0 + dist / 900.0);
  vec2 dy = vec2(0.0, spread * 1.6);
  vec3 refl = texture(uRefl, suv).rgb * 0.5
            + (texture(uRefl, suv + dy).rgb + texture(uRefl, suv - dy).rgb) * 0.25;
  vec3 skyAmb = skyLUT(vec3(0.0, 1.0, 0.0));
  vec3 deep = vec3(0.004, 0.010, 0.012) * (skyAmb + deckLight() * max(uWx.x, uWx.y)) * 6.0;
  vec3 col = mix(deep, refl, fres);

  /* The sun's path on the water: a glitter that follows the wind. Water
     the mountains shade from the light does not mirror it: with the sun
     just behind Ulriken there is no path on the fjord below it. */
  float sh = texture(uShadow, gridUV(vPos.xz)).r;
  vec3 Hs = normalize(uSunDir - V);
  float spec = pow(max(0.0, dot(N, Hs)), 3000.0 / (1.0 + rough * 3.0)) * 50.0 * smoothstep(0.035, 0.2, rough);
  col += uSunCol * spec * fres * (1.0 - 0.9 * max(uWx.x, uWx.y)) * mix(sh, 1.0, uKeyMoon);
  vec3 Hm = normalize(uMoonDir - V);
  col += uMoonCol * pow(max(0.0, dot(N, Hm)), 600.0) * 120.0 * fres * mix(1.0, sh, uKeyMoon);

  /* Aerial perspective, the same as the land's. */
  float haze = hazeK();
  vec3 ext = vec3(5.8e-6, 13.6e-6, 33.1e-6) + vec3(4.4e-6 * haze);
  vec3 tr = exp(-ext * dist);
  vec3 hor = skyLUT(normalize(vec3(V.x, 0.02, V.z)));
  vec3 inscat = mix(hor, deckLight() * 0.85, max(uWx.x, uWx.y) * 0.85);
  inscat = mix(inscat, vec3(dot(inscat, vec3(0.2126, 0.7152, 0.0722))), 0.75 * clamp(uWx.z, 0.0, 1.0));
  col = col * tr + inscat * (1.0 - tr);
  if (uWx.z > 0.0) {
    vec3 fw = fogWalk(V, dist);
    if (fw.x > 1e-3) col = mix(fogLight(V, fw, hor, deckDay()), col, exp(-fw.x));
  }
  o = vec4(col, 1.0);
}`;

/* ------------------------------------------------------------------------ */
/* Bloom: a short downsample chain and back up, so the sun, the moon and the
   city lights bleed the way they do through a real lens. */
export const DOWN_FS = /* glsl */ `#version 300 es
precision highp float;
in vec2 vUV;
out vec4 o;
uniform sampler2D uSrc;
uniform vec2 uTexel;
uniform float uFirst;
uniform float uExposure;
uniform sampler2D uExp;
void main() {
  vec3 c = texture(uSrc, vUV).rgb * 4.0;
  c += texture(uSrc, vUV + uTexel * vec2(-1, -1)).rgb;
  c += texture(uSrc, vUV + uTexel * vec2(1, -1)).rgb;
  c += texture(uSrc, vUV + uTexel * vec2(-1, 1)).rgb;
  c += texture(uSrc, vUV + uTexel * vec2(1, 1)).rgb;
  c /= 8.0;
  if (uFirst > 0.5) {
    c *= uExposure * pow(10.0, texelFetch(uExp, ivec2(0), 0).r);
    float l = max(c.r, max(c.g, c.b));
    /* What bleeds is capped: the sun's disc is ten thousand times brighter
       than a street lamp, and uncapped it spreads into a white disc a fifth
       of the frame wide instead of a glow. */
    c *= smoothstep(1.4, 6.0, l) * min(1.0, 30.0 / max(l, 1e-4));
  }
  o = vec4(c, 1.0);
}`;

export const UP_FS = /* glsl */ `#version 300 es
precision highp float;
in vec2 vUV;
out vec4 o;
uniform sampler2D uSrc;
uniform vec2 uTexel;
void main() {
  vec3 c = vec3(0.0);
  c += texture(uSrc, vUV + uTexel * vec2(-1, 0)).rgb * 2.0;
  c += texture(uSrc, vUV + uTexel * vec2(1, 0)).rgb * 2.0;
  c += texture(uSrc, vUV + uTexel * vec2(0, -1)).rgb * 2.0;
  c += texture(uSrc, vUV + uTexel * vec2(0, 1)).rgb * 2.0;
  c += texture(uSrc, vUV + uTexel * vec2(-1, -1)).rgb;
  c += texture(uSrc, vUV + uTexel * vec2(1, -1)).rgb;
  c += texture(uSrc, vUV + uTexel * vec2(-1, 1)).rgb;
  c += texture(uSrc, vUV + uTexel * vec2(1, 1)).rgb;
  o = vec4(c / 12.0, 1.0);
}`;

/* ------------------------------------------------------------------------ */
/* The last pass: exposure, the bloom, rain on the glass when it is raining in
   Bergen, falling rain or snow, grain, and a dither so the dark gradients of
   a night sky do not band. */
export const FINAL_FS = /* glsl */ `#version 300 es
precision highp float;
in vec2 vUV;
out vec4 o;
uniform sampler2D uScene;
uniform sampler2D uBloom;
uniform float uExposure;
uniform sampler2D uExp;
uniform float uTime;
uniform vec2 uView;
uniform vec4 uWx;          /* cloud, low, fog, rain mm/h */
uniform vec4 uWx2;         /* temperature, wind toward, wind speed, humidity */
uniform float uLens;       /* 0 to turn the drops off (reduced motion) */
uniform float uNight;
uniform float uHigh;       /* 0 below ten degrees of sun .. 1 from about thirty */

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * .1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
vec3 hash32(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(.1031, .1030, .0973));
  p3 += dot(p3, p3.yxz + 33.33);
  return fract((p3.xxy + p3.yzz) * p3.zyx);
}
vec3 aces(vec3 x) {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}

/* Edges smoothed after the fact (FXAA, Lottes' console version): the scene
   is drawn without multisampling, which would cost more than this whole pass,
   so a ridge or a roof against the sky came out as a staircase. Where the
   brightness changes sharply, four half-texel diagonals give the edge's
   direction and the pixel is averaged along it; flat areas are left alone.
   Brightness is judged as it will be shown: exposed, tone-compressed and
   roughly in gamma, so a dark edge and a bright one are treated alike. */
float fxL(vec3 c, float E) {
  float l = dot(c * E, vec3(0.299, 0.587, 0.114));
  return sqrt(l / (1.0 + l));
}
vec3 fxaa(vec2 uv, float E) {
  vec2 px = 1.0 / vec2(textureSize(uScene, 0));
  vec3 rgbM = texture(uScene, uv).rgb;
  float lM = fxL(rgbM, E);
  float lNW = fxL(texture(uScene, uv + vec2(-0.5, -0.5) * px).rgb, E);
  float lNE = fxL(texture(uScene, uv + vec2(0.5, -0.5) * px).rgb, E);
  float lSW = fxL(texture(uScene, uv + vec2(-0.5, 0.5) * px).rgb, E);
  float lSE = fxL(texture(uScene, uv + vec2(0.5, 0.5) * px).rgb, E);
  float lMin = min(lM, min(min(lNW, lNE), min(lSW, lSE)));
  float lMax = max(lM, max(max(lNW, lNE), max(lSW, lSE)));
  if (lMax - lMin < max(0.04, lMax * 0.15)) return rgbM;
  vec2 dir = vec2(-((lNW + lNE) - (lSW + lSE)), (lNW + lSW) - (lNE + lSE));
  float reduce = max((lNW + lNE + lSW + lSE) * 0.03125, 1.0 / 128.0);
  dir = clamp(dir / (min(abs(dir.x), abs(dir.y)) + reduce), -8.0, 8.0) * px;
  vec3 a = 0.5 * (texture(uScene, uv - dir / 6.0).rgb + texture(uScene, uv + dir / 6.0).rgb);
  vec3 b = 0.5 * a + 0.25 * (texture(uScene, uv - dir * 0.5).rgb + texture(uScene, uv + dir * 0.5).rgb);
  float lB = fxL(b, E);
  return (lB < lMin || lB > lMax) ? a : b;
}

/* Drops on the lens: a grid of cells, each with one drop that slides down
   in fits and starts and leaves a short trail. Returns the refraction offset
   and how much of the pixel is under water. */
vec3 drops(vec2 uv, float t, float scale) {
  vec2 aspect = vec2(uView.x / uView.y, 1.0);
  vec2 p = uv * aspect * scale;
  p.y += t * 0.15;
  vec2 id = floor(p);
  vec2 f = fract(p) - 0.5;
  vec3 h = hash32(id);
  if (h.z > 0.55) return vec3(0.0);
  float ph = fract(t * (0.05 + h.y * 0.08) + h.x);
  float y = -0.45 + 0.9 * smoothstep(0.0, 1.0, ph) + sin(ph * 30.0 + h.x * 6.0) * 0.02;
  vec2 c = vec2((h.x - 0.5) * 0.6 + sin(y * 9.0 + h.y * 6.0) * 0.05, y);
  vec2 d = f - c;
  d.y *= 1.0 + 0.6 * smoothstep(0.0, 0.3, ph);
  float r = 0.12 + 0.08 * h.y;
  float drop = smoothstep(r, r * 0.6, length(d));
  float trail = smoothstep(0.035, 0.0, abs(f.x - c.x)) * smoothstep(c.y, c.y + 0.4, f.y) * smoothstep(0.5, c.y + 0.1, f.y) * 0.25;
  vec2 off = d / r * drop * 0.6;
  return vec3(off, max(drop, trail));
}

/* Falling precipitation, three layers at different depths, tilted by the
   wind. Rain is streaks; at or below freezing it is snow. */
float precip(vec2 uv, float t, float snow) {
  float sum = 0.0;
  vec2 wind = vec2(sin(uWx2.y), 0.0) * clamp(uWx2.z / 12.0, 0.0, 1.0);
  for (int i = 0; i < 3; i++) {
    float z = 1.0 + float(i) * 0.9;
    vec2 p = uv * vec2(uView.x / uView.y, 1.0) * (snow > 0.5 ? 14.0 + z * 16.0 : 6.0 + z * 9.0);
    float fall = snow > 0.5 ? 0.12 : 3.5;
    p.y += t * fall * (2.0 / z) * 2.0;
    p.x += p.y * wind.x * (snow > 0.5 ? 0.3 : 0.25) + (snow > 0.5 ? sin(t * 0.7 + p.y * 0.3) * 0.4 : 0.0);
    /* Rain is short streaks, a tenth of the screen at most, not lines down
       it, which read as scratches on the glass. */
    vec2 id = floor(p * vec2(1.0, snow > 0.5 ? 1.0 : 0.8));
    vec2 f = fract(p * vec2(1.0, snow > 0.5 ? 1.0 : 0.8)) - 0.5;
    float h = hash12(id + float(i) * 13.0);
    float x = f.x - (h - 0.5) * 0.7;
    if (snow > 0.5) {
      float y = f.y - (hash12(id + 2.0) - 0.5) * 0.7;
      float size = (0.04 + 0.06 * hash12(id + 5.0)) / z;
      sum += smoothstep(size, size * 0.2, length(vec2(x, y))) * step(0.35, h) * 1.4 / z;
    } else {
      sum += smoothstep(0.035 / z, 0.0, abs(x)) * smoothstep(0.5, 0.0, abs(f.y)) * step(0.86, h) / z;
    }
  }
  return sum;
}

void main() {
  vec2 uv = vUV;
  float rain = clamp(uWx.w / 2.5, 0.0, 1.0);
  float snowy = step(uWx2.x, 0.8);
  float wet = rain * uLens * (1.0 - snowy);
  vec2 off = vec2(0.0);
  float under = 0.0;
  if (wet > 0.01) {
    vec3 a = drops(uv, uTime, 3.0);
    vec3 b = drops(uv + 0.37, uTime * 1.13, 5.5);
    off = (a.xy + b.xy * 0.7) * 0.02;
    under = max(a.z, b.z) * wet;
  }
  float E = uExposure * pow(10.0, texelFetch(uExp, ivec2(0), 0).r);
  vec3 c = fxaa(uv - off * wet, E) * E;
  /* Off the drops, the glass is a little misted: blur toward the bloom. */
  vec3 bl = texture(uBloom, uv - off * wet).rgb;
  c += bl * 0.45;
  c = mix(c, c * 0.85 + bl * 0.5 + 0.004, wet * 0.35 * (1.0 - under));

  /* Thinner against the sky, where a bright streak shows most. */
  float pr = precip(uv, uTime, snowy) * clamp(uWx.w / 3.0, 0.0, 1.0) * uLens
           * mix(1.0, 0.45, smoothstep(0.45, 0.95, uv.y) * (1.0 - snowy));
  vec3 ambient = texture(uBloom, vec2(0.5, 0.6)).rgb + c * 0.3 + 0.03;
  c += ambient * pr * (snowy > 0.5 ? 0.9 : 0.22);

  c = aces(c);
  c = pow(c, vec3(1.0 / 2.2));
  /* A grey day is grey all the way down: mountains, city and water came out
     one murk. Under a thick deck by day the midtones are pulled apart a
     little, as a printer grades an overcast photograph; night is left alone. */
  float grade = 0.55 * smoothstep(0.45, 0.9, max(uWx.x, uWx.y)) * (1.0 - uNight);
  c = mix(c, c * c * (3.0 - 2.0 * c), max(grade, 0.3 * uHigh));
  c = max(mix(vec3(dot(c, vec3(0.2126, 0.7152, 0.0722))), c, 1.0 + 0.16 * uHigh), 0.0);
  /* Vignette and grain, slight. */
  vec2 q = uv - 0.5;
  c *= 1.0 - dot(q, q) * 0.35;
  float n = hash12(gl_FragCoord.xy + fract(uTime * 7.0) * 100.0) - 0.5;
  c += n * (1.5 / 255.0 + 0.012 * (1.0 - dot(c, vec3(0.33))));
  o = vec4(c, 1.0);
}`;

/* ------------------------------------------------------------------------ */
/* Buildings: OpenStreetMap outlines at the height the laser scan measured.
   Walls carry a grid of windows, one per 2.7 m by 3 m storey; at night a
   share of them is lit, a larger share in the evening than at four in the
   morning. */
export const BUILD_VS = COMMON + /* glsl */ `
in vec3 aPos;
in vec3 aNrm;
in vec3 aUV;      /* along the wall (m), up the wall (m), building id */
uniform mat4 uVP;
uniform float uMirror;
out vec3 vPos;
out vec3 vN;
out vec3 vUV;
void main() {
  float r = length(aPos.xz - uCam.xz);
  vec3 p = aPos;
  p.y -= r * r / (2.0 * 6371e3 / 0.87);
  vPos = p; vN = aNrm; vUV = aUV;
  if (uMirror > 0.5) p.y = -p.y;
  gl_Position = uVP * vec4(p, 1.0);
}`;

export const BUILD_FS = COMMON + LIGHT + /* glsl */ `
in vec3 vPos;
in vec3 vN;
in vec3 vUV;
out vec4 o;
uniform sampler2D uShadow;
uniform float uMirror;
uniform float uLit;       /* share of windows lit now */
/* Lit rooms are as bright at dusk as at midnight; only the exposure changes.
   Ours compresses a city night about fifty times against a real camera, so
   the windows get the same compression at dusk, or blue hour would show a
   city with every light off. */
uniform float uWinGain;
uniform float uSnowLine;

void main() {
  if (uMirror > 0.5 && vPos.y < 0.0) discard;
  vec3 n = normalize(vN);
  float id = vUV.z;
  float h = hash12(vec2(id, 3.7));
  float h2 = hash12(vec2(id, 9.1));
  bool roof = n.y > 0.5;
  /* Bergen's palette: white and cream timber, ochre, oxblood, grey stone,
     brick. Weighted toward white, as the city is. */
  vec3 wall = h < 0.38 ? vec3(0.35, 0.34, 0.325)
            : h < 0.52 ? vec3(0.50, 0.43, 0.32)
            : h < 0.62 ? vec3(0.50, 0.32, 0.12)
            : h < 0.72 ? vec3(0.32, 0.09, 0.07)
            : h < 0.88 ? vec3(0.30, 0.29, 0.28)
            : vec3(0.30, 0.14, 0.09);
  wall *= 0.8 + 0.32 * h2;
  /* Painted timber weathers: at full strength the colours read as a model
     of a city rather than the city, so they are taken most of the way to
     grey. */
  wall = mix(vec3(dot(wall, vec3(0.2126, 0.7152, 0.0722))), wall, 0.26);
  vec3 alb = roof ? mix(vec3(0.05, 0.05, 0.055), vec3(0.18, 0.07, 0.05), step(0.7, h2)) : wall;

  float dist = length(vPos - uCam);
  float emit = 0.0;
  if (!roof) {
    /* Windows. Their pattern fades to its average where a window would be
       smaller than a pixel. */
    vec2 cell = vec2(vUV.x / 2.7, (vUV.y - 0.6) / 3.0);
    vec2 f = fract(cell);
    float win = step(0.28, f.x) * step(f.x, 0.72) * step(0.3, f.y) * step(f.y, 0.78) * step(0.0, cell.y);
    float fw = max(fwidth(cell.x), fwidth(cell.y));
    win = mix(win, 0.2, smoothstep(0.25, 0.9, fw));
    float on = step(hash12(floor(cell) + id * 1.37), uLit);
    /* By day a window gives back the sky and reads only a little darker
       than the wall; black panes made every block a grid of dots. */
    alb = mix(alb, vec3(0.03, 0.035, 0.04), win * mix(0.45, 0.85, uNight));
    /* Far off, the window points carry the light (see WIN_VS). */
    emit = win * on * (1.0 - smoothstep(0.25, 0.5, fw));
  } else {
    float snow = smoothstep(uSnowLine - 40.0, uSnowLine + 60.0, vPos.y + 40.0 * h2);
    alb = mix(alb, vec3(0.75, 0.77, 0.8), snow);
  }
  float sh = texture(uShadow, gridUV(vPos.xz)).r;
  float ao = roof ? 1.0 : mix(0.4, 1.0, smoothstep(0.0, 9.0, vUV.y));
  vec3 col = shade(alb, n, ao, sh);
  /* Under a deck every wall saw the same sky, so a block's faces came out
     one flat tone and the city read as white boxes. Even through cloud the
     sky is brighter toward the sun, and a wall facing that way gets more. */
  if (!roof) col *= 1.0 + 0.2 * dot(normalize(n.xz + 1e-5), normalize(uSunDir.xz + vec2(1e-4, 0.0)));
  vec3 lamp = mix(vec3(1.0, 0.5, 0.18), vec3(1.0, 0.76, 0.48), hash12(floor(vUV.xy / vec2(2.7, 3.0)) + id * 1.3));
  col += lamp * emit * 3.6e-4 * uWinGain * mix(0.25, 2.0, pow(hash12(floor(vUV.xy / vec2(2.7, 3.0)) + id * 2.71), 2.0));
  col = fogged(col, vPos);
  o = vec4(col, 1.0);
}`;

/* ------------------------------------------------------------------------ */
/* Average brightness of the frame, for the eye's adaptation: each texel of a
   64 x 32 target is the mean log luminance of its patch of the scene. It is
   read back asynchronously a few frames later, so it never stalls. */
export const LUM_FS = /* glsl */ `#version 300 es
precision highp float;
in vec2 vUV;
out vec4 o;
uniform sampler2D uSrc;
uniform vec2 uCell;
void main() {
  float s = 0.0;
  for (int y = 0; y < 4; y++)
    for (int x = 0; x < 4; x++) {
      vec2 uv = vUV + (vec2(x, y) - 1.5) / 4.0 * uCell;
      vec3 c = texture(uSrc, uv).rgb;
      s += log(max(dot(c, vec3(0.2126, 0.7152, 0.0722)), 1e-9));
    }
  /* Centre-weighted: the middle of the frame is where the eye goes. The
     weight rides along in g, so the 1x1 mip holds sum(w log L) / sum(w). */
  vec2 d = (vUV - 0.5) * 2.0;
  float k = 1.2 - 0.7 * min(1.0, dot(d, d));
  o = vec4(s / 16.0 * k, k, 0.0, 1.0);
}`;

/* Exposure, adapted on the GPU: the frame's mean log luminance from the top
   mip of the table above, a target that puts it at the key, fenced around the
   prior curve, and eased from last frame's value. Nothing is read back. */
export const ADAPT_FS = /* glsl */ `#version 300 es
precision highp float;
out vec4 o;
uniform sampler2D uLum;
uniform sampler2D uPrev;
uniform float uLevel;
uniform vec4 uEx;          /* prior, key, fence, rate (1 = jump) */
void main() {
  vec2 m = textureLod(uLum, vec2(0.5), uLevel).rg;
  float logLum = m.x / max(m.y, 1e-6);
  float target = clamp(uEx.y - logLum / log(10.0), uEx.x - uEx.z, uEx.x + uEx.z);
  float prev = texelFetch(uPrev, ivec2(0), 0).r;
  o = vec4(mix(prev, target, uEx.w), 0.0, 0.0, 1.0);
}`;

/* ------------------------------------------------------------------------ */
/* Lit windows as points. At a kilometre a window is smaller than a pixel, so
   drawn as part of a wall it averages into a glowing facade, which is not
   what a city at night looks like. As a point it keeps its brightness and
   gives up its size: the sprite carries the window's light spread over the
   pixels it covers, which is how a camera sees it too. */
export const WIN_VS = COMMON + /* glsl */ `
in vec3 aPos;
in vec3 aNrm;      /* normal x, normal z, seed */
uniform mat4 uVP;
uniform float uMirror;
uniform float uLit;
uniform float uWinGain;
uniform float uPxAngle;   /* radians per framebuffer pixel */
out float vI;
out vec3 vCol;
void main() {
  vec3 p = aPos;
  vec3 toCam = uCam - p;
  float d = length(toCam);
  float facing = dot(vec2(aNrm.x, aNrm.y), toCam.xz / d);
  float seed = fract(sin(aNrm.z * 12.9898) * 43758.5453);
  float on = step(seed, uLit) * step(0.05, facing);
  float r = length(p.xz - uCam.xz);
  p.y -= r * r / (2.0 * 6371e3 / 0.87);
  if (uMirror > 0.5) p.y = -p.y;
  gl_Position = uVP * vec4(p, 1.0);
  /* Window 1.2 x 1.5 m, seen at an angle, over a sprite of s x s pixels. */
  float wpx = sqrt(1.8 * facing) / (d * uPxAngle);
  float s = max(1.6, wpx);
  /* In fog a window is a smudge, not a point: what comes straight through
     is dimmed, some of what is scattered stays round it, and the sprite
     grows to carry it. In wet air even a near one is a little soft. */
  float fogT = uWx.z > 0.0 && seed < uLit ? exp(-fogWalk(-toCam / d, d).x) : 1.0;
  float grow = 1.0 + (1.0 - fogT);
  float s0 = s;
  s *= grow;
  gl_PointSize = s;
  /* No two rooms are lit alike: most are dim, a few are bright. Given the
     same light they read as a grid of dots, not as a city. */
  float room = mix(0.1, 3.0, pow(fract(seed * 7.3), 3.0));
  /* Close enough that the wall draws its own windows: hand over. */
  float hand = 1.0 - smoothstep(2.0, 4.0, wpx);
  vI = on * hand * min(1.0, wpx * wpx / (s0 * s0) * 2.2) * 3.6e-4 * uWinGain * room
     * (fogT + 0.35 * (1.0 - fogT)) / (grow * grow);
  /* The dim ones are the warm ones: a lamp in a corner, not a ceiling. */
  vCol = mix(vec3(1.0, 0.44, 0.13), vec3(1.0, 0.74, 0.44), 0.3 * fract(seed * 3.1) + 0.7 * smoothstep(0.0, 2.0, room));
  if (on < 0.5) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
}`;

export const WIN_FS = /* glsl */ `#version 300 es
precision highp float;
in float vI;
in vec3 vCol;
out vec4 o;
void main() {
  vec2 q = gl_PointCoord * 2.0 - 1.0;
  float a = exp(-dot(q, q) * 2.5);
  o = vec4(vCol * vI * a * 1.8, 1.0);
}`;

/* ------------------------------------------------------------------------ */
/* Points of light that are not windows: the calendar's decorations and the
   fireworks. Like the windows they are smaller than a pixel at this range,
   so each is a sprite of about two pixels carrying the light the point would
   put on the sensor. Unlike the windows they go through the same air as the
   rest of the scene: haze reddens them with distance and fog takes them. */
export const GLOW = /* glsl */ `
uniform mat4 uVP;
uniform float uMirror;
uniform float uPxAngle;   /* radians per framebuffer pixel */
uniform float uWinGain;

vec3 air(vec3 p) {
  vec3 v = p - uCam;
  float dist = length(v);
  float hAvg = max(0.0, (uCam.y + p.y) * 0.5);
  float haze = hazeK();
  vec3 ext = vec3(5.8e-6, 13.6e-6, 33.1e-6) * exp(-hAvg / 8000.0) + vec3(4.4e-6 * haze) * exp(-hAvg / 1200.0);
  float base = 520.0 - 260.0 * uWx.y;
  float inCloud = smoothstep(base, base + 180.0, p.y) * uWx.y;
  return exp(-ext * dist) * (1.0 - 0.92 * inCloud);
}

/* Places p on screen, bent by the earth like the terrain, and returns the
   light it carries per sprite: flux in units of a lit window's at 1 m,
   divided over the pixels the sprite covers. */
vec3 glow(vec3 p, vec3 flux, out float size) {
  float r = length(p.xz - uCam.xz);
  p.y -= r * r / (2.0 * 6371e3 / 0.87);
  vec3 q = p;
  if (uMirror > 0.5) q.y = -q.y;
  gl_Position = uVP * vec4(q, 1.0);
  float d = length(uCam - p);
  /* Fog dims a lamp and spreads it, as it does the windows (WIN_VS). */
  float fogT = uWx.z > 0.0 ? exp(-fogWalk((p - uCam) / d, d).x) : 1.0;
  size = 1.8 * (2.0 - fogT);
  return flux * air(p) * (fogT + 0.35 * (1.0 - fogT)) * 6.5e-4 * uWinGain / (d * d * uPxAngle * uPxAngle * size * size);
}
`;

/* December's lights and May's flags: a fixed set of points the page makes
   from decor.json when the month comes round. */
export const DECOR_VS = COMMON + GLOW + /* glsl */ `
in vec3 aPos;
in vec4 aNrm;     /* colour, phase */
in vec2 aUV;      /* flux, twinkle */
uniform float uDecor;
out vec3 vCol;
void main() {
  float size;
  float tw = 1.0 - aUV.y * (0.5 + 0.5 * sin(uTime * (0.7 + 1.9 * fract(aNrm.w * 7.1)) + aNrm.w * 40.0));
  vCol = glow(aPos, aNrm.rgb * aUV.x * tw * uDecor, size);
  gl_PointSize = size;
  if (uDecor <= 0.0) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
}`;

/* The street lights: OpenStreetMap's lit roads, a lamp every 25 to 40 m
   (tools/bake_roads.py). Each has its own light sensor, so at dusk the city
   comes on a lamp at a time over about two degrees of the sun's fall,
   sooner under cloud. Drawn a little nearer than it stands along the line of
   sight: the same place on screen, but in front of the far terrain mesh,
   which is coarser than the heights the lamp was set on. */
export const STREET_VS = COMMON + GLOW + /* glsl */ `
in vec3 aPos;
in vec4 aNrm;     /* colour, the sun's height (degrees) it comes on below */
in vec2 aUV;      /* flux */
uniform float uSunDeg;
out vec3 vCol;
void main() {
  float on = clamp((aNrm.w - uSunDeg) / 0.4, 0.0, 1.0);
  vec3 v = aPos - uCam;
  float d = max(length(v), 1.0);
  vec3 p = uCam + v * (1.0 - min(0.5, (10.0 + d * 0.004) / d));
  /* Nearer than 1.5 km a lamp stops getting brighter: by the inverse
     square the ones in the centre would be some ten times the ones on the
     hillsides, and every one of them a white blot instead of a point. */
  float near = d * d / max(d * d, 1500.0 * 1500.0);
  float size;
  vCol = glow(p, aNrm.rgb * aUV.x * on * near, size);
  gl_PointSize = size;
  if (on <= 0.0) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
}`;

/* Fireworks. One instance per rocket, one vertex per spark and trail step:
   the CPU says where and how old each rocket is, the shader flies its
   sparks out from there with drag and gravity, which is all a spark does. */
export const FW_VS = COMMON + GLOW + /* glsl */ `
in vec4 aPos;     /* burst point, age (s; negative while rising) */
in vec4 aNrm;     /* colour, kind (0 peony, 1 willow, 2 glitter) */
in vec4 aUV;      /* launch height, burst speed, seed, rise time */
uniform float uSparks;
out vec3 vCol;
const int TRAIL = 4;

float h11(float x) { return fract(sin(x * 127.1) * 43758.5453); }

void main() {
  int id = gl_VertexID;
  int spark = id / TRAIL, tail = id - spark * TRAIL;
  float seed = aUV.z, kind = aNrm.w;
  float age = aPos.w - float(tail) * 0.045;
  vec3 p = aPos.xyz;
  vec3 flux = vec3(0.0);
  if (age < 0.0) {
    /* Still rising: only the first spark, a dim orange point climbing. */
    float rise = aUV.w;
    float u = clamp(1.0 + age / rise, 0.0, 1.0);
    p.y = aUV.x + (aPos.y - aUV.x) * (1.0 - (1.0 - u) * (1.0 - u));
    flux = spark == 0 && age > -rise ? vec3(1.0, 0.55, 0.25) * 3.0 * (1.0 - float(tail) * 0.25) : vec3(0.0);
  } else {
    float s = float(spark) + seed * 1000.0;
    float z = h11(s) * 2.0 - 1.0, a = h11(s + 0.37) * 6.2832;
    vec3 dir = vec3(sqrt(1.0 - z * z) * cos(a), z, sqrt(1.0 - z * z) * sin(a));
    float v0 = aUV.y * (0.85 + 0.3 * h11(s + 0.71));
    float k = kind > 0.5 && kind < 1.5 ? 2.2 : 1.5;
    float e = (1.0 - exp(-k * age)) / k;
    float g = kind > 0.5 && kind < 1.5 ? 6.0 : 9.8;
    vec2 windV = vec2(sin(uWx2.y), -cos(uWx2.y)) * uWx2.z * 0.6;
    p += dir * v0 * e + vec3(0.0, -1.0, 0.0) * (g / k) * (age - e) + vec3(windV.x, 0.0, windV.y) * age;
    float life = kind > 0.5 && kind < 1.5 ? 3.2 : kind > 1.5 ? 2.4 : 1.6;
    /* A star takes a moment to catch: without that, every burst would open
       as a hundred sparks on one pixel. */
    float fade = smoothstep(0.0, 0.14, age) * exp(-age / (life * 0.45)) * smoothstep(life, life * 0.6, age);
    /* White-hot for the first moments, then the star's own colour. */
    vec3 col = mix(vec3(1.0, 0.95, 0.85), aNrm.rgb, smoothstep(0.02, 0.25, age));
    float flick = kind > 1.5 ? step(0.55, h11(s + floor(age * 24.0))) * 2.2 : 1.0;
    flux = col * fade * flick * 2.2 * (1.0 - float(tail) * 0.24) * (float(spark) < uSparks ? 1.0 : 0.0);
    /* The burst itself: a flash at the centre for a tenth of a second. */
    if (spark == 0 && tail == 0) { p = aPos.xyz; flux += vec3(1.0, 0.95, 0.9) * 18.0 * exp(-age * 30.0); }
  }
  float size;
  vCol = glow(p, flux, size);
  gl_PointSize = size;
  if (dot(flux, flux) <= 0.0) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
}`;

export const GLOW_FS = /* glsl */ `#version 300 es
precision highp float;
in vec3 vCol;
out vec4 o;
void main() {
  vec2 q = gl_PointCoord * 2.0 - 1.0;
  o = vec4(vCol * exp(-dot(q, q) * 2.5) * 1.8, 1.0);
}`;

/* Fløibanen's two cars (bergen/floibanen.js says where): boxes the length
   of the real ones, their floors stepped up the slope so the ends stand
   upright, as a funicular car's do. Lit and fogged like the walls, drawn a
   little nearer than they run along the line of sight, like the street
   lights, and cut off where the rails go into a tunnel. */
export const CAR_VS = COMMON + /* glsl */ `
in vec3 aPos;
in vec3 aNrm;
in vec3 aUV;      /* along the car from its middle (m), up it (m), which car */
uniform mat4 uVP;
uniform float uMirror;
out vec3 vPos;
out vec3 vN;
out vec3 vUV;
void main() {
  float r = length(aPos.xz - uCam.xz);
  vec3 p = aPos;
  p.y -= r * r / (2.0 * 6371e3 / 0.87);
  vPos = p; vN = aNrm; vUV = aUV;
  vec3 v = p - uCam;
  float d = max(length(v), 1.0);
  p = uCam + v * (1.0 - min(0.5, (10.0 + d * 0.004) / d));
  if (uMirror > 0.5) p.y = -p.y;
  gl_Position = uVP * vec4(p, 1.0);
}`;

export const CAR_FS = COMMON + LIGHT + /* glsl */ `
in vec3 vPos;
in vec3 vN;
in vec3 vUV;
out vec4 o;
uniform sampler2D uShadow;
uniform float uMirror;
uniform vec4 uTun[2];     /* each car's two tunnels, from-to along its rails (m) */
uniform vec2 uCarS;       /* where each car's middle is along its rails (m) */
uniform float uCarLit;    /* the lights inside, on or off */
uniform float uWinGain;
void main() {
  if (uMirror > 0.5 && vPos.y < 0.0) discard;
  bool red = vUV.z < 0.5;
  float s = (red ? uCarS.x : uCarS.y) + vUV.x;
  vec4 t = red ? uTun[0] : uTun[1];
  if ((s > t.x && s < t.y) || (s > t.z && s < t.w)) discard;
  vec3 n = normalize(vN);
  bool roof = n.y > 0.6;
  float c = vUV.y;
  /* Rødhette red, Blåmann blue; windows from the waist to the roof, with a
     pillar every two metres along the sides. Under a pixel, their average. */
  vec3 body = red ? vec3(0.40, 0.035, 0.03) : vec3(0.03, 0.09, 0.40);
  float pillar = step(0.85, fract(vUV.x / 2.0));
  float glass = step(1.1, c) * step(c, 2.8) * (1.0 - pillar);
  float fw = max(fwidth(c), fwidth(vUV.x) * 0.25);
  glass = mix(glass, 0.42, smoothstep(0.35, 1.2, fw));
  /* The roof is grey glass in a frame of the car's colour: from below, at
     two kilometres, that colour is what carries. */
  vec3 alb = roof ? mix(body, vec3(0.14, 0.15, 0.16), 0.45) : mix(body, vec3(0.025, 0.03, 0.035), glass);
  if (!roof && c < 0.4) alb = vec3(0.04);
  float sh = texture(uShadow, gridUV(vPos.xz)).r;
  vec3 col = shade(alb, n, 1.0, sh);
  vec3 view = normalize(vPos - uCam);
  col += glass * skyLUT(reflect(view, n)) * 0.05;
  col += vec3(1.0, 0.93, 0.82) * glass * uCarLit * 5.0e-4 * uWinGain;
  o = vec4(fogged(col, vPos), 1.0);
}`;

/* The name, standing on the water. The page sets the name in type over the
   scene; this is the same name as a sheet of light placed in the world so
   that, seen from the camera, it lies exactly behind the type, its foot on
   the fjord (scene.js finds where). It is drawn only into the mirrored pass,
   so what the page shows is its reflection: under the type, upside down,
   and broken by the same waves that break the mountains'. */
export const NAME_VS = /* glsl */ `#version 300 es
uniform mat4 uVP;
uniform vec3 uCorner[4];   /* top left, top right, foot left, foot right */
out vec2 vUV;
out float vY;
void main() {
  vec3 p = uCorner[gl_VertexID];
  vUV = vec2(float(gl_VertexID & 1), float(gl_VertexID >> 1));
  vY = p.y;
  p.y = -p.y;
  gl_Position = uVP * vec4(p, 1.0);
}`;

export const NAME_FS = /* glsl */ `#version 300 es
precision highp float;
in vec2 vUV;
in float vY;
out vec4 o;
uniform sampler2D uName;   /* the type, white on clear */
uniform sampler2D uExp;
uniform float uExposure;
uniform float uGain;
void main() {
  if (vY < 0.0) discard;
  float a = texture(uName, vUV).a;
  /* As bright, after the eye has adapted, as the type over it: whatever the
     hour, the reflection is of the white name the page shows. */
  float ex = uExposure * pow(10.0, texelFetch(uExp, ivec2(0), 0).r);
  o = vec4(vec3(1.0, 0.98, 0.95) * a * uGain / ex, 0.0);
}`;

/* May's flags: real cloth, lit and fogged like the walls they hang by, not
   points of light. Each is a small grid that streams downwind and waves,
   and hangs limp when the air is still. */
export const FLAG_VS = COMMON + /* glsl */ `
in vec3 aPos;     /* the top of the hoist */
in vec3 aNrm;     /* u along the flag, v down it, seed */
in vec3 aUV;      /* width, height */
uniform mat4 uVP;
uniform float uMirror;
out vec3 vPos;
out vec3 vN;
out vec2 vF;
void main() {
  float u = aNrm.x, v = aNrm.y, seed = aNrm.z, w = aUV.x, h = aUV.y;
  float wind = uWx2.z;
  vec2 to = vec2(sin(uWx2.y), -cos(uWx2.y));
  float swing = sin(uTime * 0.31 + seed * 20.0) * 0.3 / (1.0 + wind * 0.3);
  vec2 dir = normalize(to + vec2(-to.y, to.x) * swing);
  vec2 side = vec2(-dir.y, dir.x);
  float limp = 1.0 - smoothstep(0.6, 5.0, wind);
  float k = 6.0, sp = 2.5 + wind * 0.7, amp = (0.05 + 0.05 * min(wind, 12.0) / 12.0) * w;
  float ph = u * k - uTime * sp + seed * 6.0;
  vec3 p = aPos + vec3(dir.x, 0.0, dir.y) * u * w * (1.0 - 0.85 * limp)
         + vec3(0.0, -v * h - limp * u * w * 0.8, 0.0)
         + vec3(side.x, 0.0, side.y) * sin(ph) * amp * u;
  vN = normalize(vec3(side.x, 0.0, side.y) - vec3(dir.x, 0.0, dir.y) * cos(ph) * k * amp * u / w);
  vF = vec2(u, v);
  float r = length(p.xz - uCam.xz);
  p.y -= r * r / (2.0 * 6371e3 / 0.87);
  vPos = p;
  if (uMirror > 0.5) p.y = -p.y;
  gl_Position = uVP * vec4(p, 1.0);
}`;

export const FLAG_FS = COMMON + LIGHT + /* glsl */ `
in vec3 vPos;
in vec3 vN;
in vec2 vF;
out vec4 o;
uniform sampler2D uShadow;
uniform float uMirror;
void main() {
  if (uMirror > 0.5 && vPos.y < 0.0) discard;
  /* The Norwegian flag, 22 by 16: red, a white cross four wide, a blue one
     two wide, centred eight in from the hoist. Under a pixel it is its own
     average, 61 % red, 18 % white, 21 % blue. */
  vec3 red = vec3(0.50, 0.03, 0.05), white = vec3(0.78), blue = vec3(0.02, 0.05, 0.26);
  float x = vF.x * 22.0, y = vF.y * 16.0;
  float c = min(abs(x - 8.0), abs(y - 8.0));
  vec3 alb = c < 1.0 ? blue : c < 2.0 ? white : red;
  float fw = max(fwidth(x), fwidth(y));
  alb = mix(alb, red * 0.614 + white * 0.182 + blue * 0.205, smoothstep(0.6, 2.5, fw));
  vec3 n = normalize(vN);
  if (dot(n, uCam - vPos) < 0.0) n = -n;
  float sh = texture(uShadow, gridUV(vPos.xz)).r;
  o = vec4(fogged(shade(alb, n, 1.0, sh), vPos), 1.0);
}`;
