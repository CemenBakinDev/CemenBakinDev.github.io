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
uniform vec4 uWx;          /* cloud cover, low cloud, fog, rain mm/h at the camera */
uniform vec4 uWx2;         /* temperature C, wind toward (rad), wind m/s, humidity */
uniform vec4 uRain;        /* the most it rains anywhere (0: nowhere), the table's
                              middle (rad), how much it hides a km, the rainbow */
uniform float uTime;       /* seconds, for motion only */
uniform float uNight;      /* 0 day .. 1 full night, from the sun's altitude */
uniform vec3 uFlash;       /* fireworks: their light on the cloud and the haze */
uniform float uStorm;      /* 1 under the imagined aurora the page opens on */
uniform sampler2D uSky;    /* sky-view table */
uniform sampler2D uNoise;  /* 256^2 random, tiling */
uniform sampler2D uFogMap; /* the fog's top and the town's light under it (FOG_BAKE_FS) */
uniform sampler2D uRainMap; /* the rain along and at the end of a line of sight (RAIN_BAKE_FS) */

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
/* A sky full of aurora is light enough to see by: its glow is part of the
   sky everything else is lit from. */
vec3 skyLUT(vec3 d) { return texture(uSky, skyUV(d)).rgb + uStorm * vec3(0.05, 0.62, 0.36) * 6.0e-6 * (0.35 + 0.65 * smoothstep(-0.1, 0.5, d.y)); }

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
  return L * mix(vec3(0.95, 0.963, 1.02), tint, 0.07);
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
/* The town's middle, on the grid. */
const vec2 TOWN = vec2(200.0, 300.0);
/* The cloud map: 92 degrees across round where the camera looks, 32 up. */
vec2 cloudUV(vec3 d, float mid) {
  float a = atan(d.x, -d.z) - mid;
  a -= 6.2831853 * floor(a / 6.2831853 + 0.5);
  return vec2(0.5 + a / 1.6057, asin(clamp(d.y, 0.0, 1.0)) / 0.5585);
}
float vnoise(vec2 p) { return texture(uNoise, p / 256.0).r; }
float fbm(vec2 p) {
  float a = 0.5, s = 0.0;
  for (int i = 0; i < 5; i++) { s += a * vnoise(p); p = p * 2.03 + vec2(17.1, 9.7); a *= 0.5; }
  return s;
}

/* Value noise read with a smooth step between texels instead of a
   straight line, so a bank's top is rounded, not a row of tents. */
float vnoiseS(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return texture(uNoise, (i + f + 0.5) / 256.0).r;
}

/* How much thicker than the cleanest air the haze is, for the aerial
   perspective of land, water and lights alike. A dry clear day sees a
   hundred kilometres; air near saturation cuts that to tens. Rain has its
   own place and its own veil (rained). Until 2026-12-21 the dry day saw 250
   km and the town two kilometres off stood as hard as one close by, a model
   on a table; twice
   as thick gives the hills their layers and keeps the town crisp. */
float hazeK() {
  float hum = clamp(uWx2.w, 0.0, 1.0);
  return 2.1 * (1.0 + hum * 2.2) + pow(hum, 8.0) * 14.0 + uWx.z * 12.0;
}

/* Rain where the radar has it (rain.js). It falls from the cloud deck, so a
   line of sight that climbs leaves it where it meets the deck, and one that
   ends on a hill has gone through only the rain in front of that hill: a
   shower over the town veils Ulriken behind it, one behind Ulriken hangs in
   the sky over a dry hill. Returns the rain passed through (its km weighted
   by how much each hides, RAIN_BAKE_FS), the rain, mm/h, where the line
   ends, and the same without its raggedness, for the cloud. The wind carries
   the drops along as they fall, so a shaft leans. */
const float RAIN_AZ = 1.0471976, RAIN_FAR = 24000.0, RAIN_TOP = 1400.0;
vec3 rainAlong(vec3 d, float len) {
  float flat_ = max(length(d.xz), 1e-4);
  if (d.y > 1e-4) len = min(len, (RAIN_TOP - uCam.y) / d.y);
  float az = atan(d.x, -d.z);
  float fall = uWx2.x < 0.8 ? 1.5 : 7.0;
  az += sin(uWx2.y - az) * min(uWx2.z / fall, 1.2) * 0.6 * max(d.y, 0.0) / flat_;
  float a = az - uRain.y;
  a -= 6.2831853 * floor(a / 6.2831853 + 0.5);
  return textureLod(uRainMap, vec2(0.5 + a / (2.0 * RAIN_AZ), sqrt(max(len, 0.0) * flat_ / RAIN_FAR)), 0.0).rgb;
}
vec3 rainTo(vec3 p) {
  vec3 v = p - uCam;
  float len = length(v);
  return uRain.x > 0.0 ? rainAlong(v / len, len) : vec3(0.0);
}
/* Under a shower's own cloud the sun does not reach the ground. */
float rainShade(float mm) { return 1.0 - 0.8 * smoothstep(0.05, 0.6, mm); }

/* In the blue hour what light there is is blue, and a shower, which the grey
   deck lights by day, is blue with it. */
vec3 rainHue() {
  /* By day too a wet deck is the colder for the light it swallows. */
  vec3 day = mix(vec3(1.0), vec3(0.9, 1.0, 1.13), smoothstep(0.0, 1.0, uRain.x));
  return mix(vec3(1.0), mix(day, vec3(0.96, 1.13, 1.48), smoothstep(0.02, -0.06, uSunDir.y)), 1.0 - uNight);
}

/* Where the low clouds are, seen from above: how far the weather is over the
   edge of a cloud at a point of the ground, 0 at its rim and up. The
   forecast says how much of the sky they cover, not where, so the shapes are
   noise and the edge is set to leave that share of it. The sky (CLOUD_FS)
   and the clouds' shadows on the land (cloudSun) read the same. */
const float CLOUD_LOW = 950.0, CLOUD_TALL = 1500.0;
vec2 cloudDrift() { return vec2(sin(uWx2.y), -cos(uWx2.y)) * uWx2.z * uTime; }
float cloudOver(vec2 xz, float cover) {
  vec2 q = (xz - cloudDrift()) / 1500.0;
  float n = vnoiseS(q) * 0.6 + vnoiseS(mat2(0.8, -0.6, 0.6, 0.8) * q * 2.3 + 5.3) * 0.4;
  /* The edge at the noise's own quantile, so what is left is the forecast's share. */
  return n - (0.735 - 0.35 * cover - 0.27 * smoothstep(0.75, 1.0, cover) + 0.2 * smoothstep(0.1, 0.0, cover));
}
/* The share of the sun that gets past them to p. A sheet that is closed has
   no holes to let it through: there shade() dims it evenly, as before. */
float gSun = -1.0;
/* 1 when the sun stands high behind the town as the camera sees it, a summer
   forenoon: all that is in view is then a shaded side. */
float backlit() {
  if (uSunDir.y < 0.1) return 0.0;
  return smoothstep(0.35, 0.95, dot(normalize(uSunDir.xz), vec2(0.643, 0.766))) * smoothstep(0.1, 0.4, uSunDir.y);
}
void cloudSun(vec3 p) {
  float cover = max(uWx.x, uWx.y);
  if (cover < 0.04 || cover > 0.96 || uSunDir.y < 0.03) return;
  vec2 q = p.xz + uSunDir.xz / max(uSunDir.y, 0.12) * (CLOUD_LOW + 350.0 - p.y);
  float hole = 1.0 - smoothstep(0.0, 0.13, cloudOver(q, cover));
  float even = 1.0 - 0.88 * cover;
  gSun = mix(mix(mix(0.3, 0.6, backlit()), 1.0, hole), even, smoothstep(0.82, 0.96, cover));
}

/* The veil's own light, and the rainbow in it. Drops send back the light
   they stand in, mostly the grey deck's, a little darker than the sky low
   down that way when there is one, and glow toward a low sun that reaches
   in under the cloud. At night it is the town that lights them. The bow is
   where it is: a ring 42 degrees round the point opposite the sun, the
   fainter one with its colours turned at 51, drawn only when the sun is out
   behind the camera while it rains in front (uRain.w). rn is what rainAlong
   said, which the callers have at hand. */
vec3 rained(vec3 col, vec3 d, vec3 rn, vec3 hor, vec3 deck) {
  float hid = 1.0 - exp(-rn.x * uRain.z);
  if (hid < 1e-3) return col;
  float cover = max(uWx.x, uWx.y);
  deck += vec3(0.84, 0.84, 0.87) * 5.5e-6 * uNight + uFlash;
  vec3 c = mix(mix(hor, deck, 0.6) * 0.66, deck * mix(0.6, 0.62, uNight), smoothstep(0.4, 0.95, cover));
  c = mix(vec3(dot(c, vec3(0.2126, 0.7152, 0.0722))) * vec3(0.95, 0.99, 1.04), c, 0.35) * rainHue();
  float mu = max(dot(d, uSunDir), 0.0);
  c += uSunCol * 0.05 * pow(mu, 10.0) * (1.0 - cover) * smoothstep(-0.02, 0.06, uSunDir.y);
  /* The town lights the rain that falls on it, amber low over the roofs. */
  vec2 to = normalize(TOWN - uCam.xz);
  c += vec3(1.0, 0.7, 0.42) * 2.6e-5 * uNight * exp(-max(d.y, 0.0) / 0.075) * (0.35 + 0.65 * smoothstep(0.75, 1.0, dot(normalize(d.xz), to)));
  if (uRain.w > 0.0) {
    float th = degrees(acos(clamp(-dot(d, uSunDir), -1.0, 1.0)));
    vec3 p = (vec3(th) - vec3(42.2, 41.5, 40.8)) / 0.5, q = (vec3(th) - vec3(50.4, 51.3, 52.4)) / 0.8;
    c += uSunCol * uRain.w * (exp(-p * p) + 0.22 * exp(-q * q) + 0.12 * smoothstep(42.5, 36.0, th));
  }
  return mix(col, c, hid);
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
/* Full-screen triangle, shared by every screen pass. The sky's copy
   stands at the far plane: drawn after the land and the water, it is
   worked out only where neither is. */
const fullVS = (z) => /* glsl */ `#version 300 es
out vec2 vUV;
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  vUV = p;
  gl_Position = vec4(p * 2.0 - 1.0, ${z}, 1.0);
}`;
export const FULL_VS = fullVS("0.0"), FAR_VS = fullVS("1.0");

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
/* The rain table: across, the direction from the camera, RAIN_AZ to either
   side; up, the distance, its square root. uRate holds the rain itself laid
   out the same way (rain.js: field), about a value every couple of
   kilometres; showers are more ragged than that, so noise that drifts with
   the wind breaks it up around its own average. R is the rain added up from
   the camera out to there, each kilometre counted by how much it hides,
   which grows as the rain to the power 0.63 (Atlas 1953); G is the rain
   there and B the same before the noise. Redrawn when the rain changes or has
   drifted, a quarter a frame. */
export const RAIN_BAKE_FS = COMMON + /* glsl */ `
in vec2 vUV;
out vec4 o;
uniform sampler2D uRate;
uniform vec2 uDrift;
float rainAt(float v) {
  float base = texture(uRate, vec2(vUV.x, v)).r;
  if (base < 0.01) return 0.0;
  float az = uRain.y + (vUV.x - 0.5) * 2.0 * RAIN_AZ, r = RAIN_FAR * v * v;
  vec2 q = (uCam.xz + vec2(sin(az), -cos(az)) * r + uDrift) / 1500.0;
  float n = 0.65 * vnoiseS(q) + 0.35 * vnoiseS(mat2(0.8, -0.6, 0.6, 0.8) * q * 3.7 + 5.3);
  /* Seen from far off a shaft is strands, side by side; up close, where
     the line runs along the water, it is only rain. */
  float strand = (vnoiseS(vec2(az * 55.0 + 0.1 * uDrift.x / 1500.0, v * 6.0)) - 0.5) * smoothstep(0.35, 0.6, v);
  return max(base * (0.2 + 1.6 * smoothstep(0.2, 0.8, n)) * (1.0 + 1.3 * strand) - 0.04, 0.0);
}
void main() {
  const int N = 28;
  float sum = 0.0, dv = vUV.y / float(N);
  for (int i = 0; i < N; i++) {
    float v = dv * (float(i) + 0.5), mm = rainAt(v);
    if (mm > 0.0) sum += pow(mm, 0.63) * 2.0 * v * dv;
  }
  o = vec4(sum * RAIN_FAR * 1.0e-3, rainAt(vUV.y), texture(uRate, vUV).r, 1.0);
}`;

/* ------------------------------------------------------------------------ */
/* The shade under the page's type (renderer.js: drawShade). Its shape is
   the one first.css gives .scene::after for the stills: from the foot up,
   the share of each of its two strengths, sf at the foot and sn over the
   name. Change both together. A phone on its side sets the line over the
   name two thirds of the way up, past the reach of that shape: there it is
   stretched (uReach) until the highest line is where it would be on a
   laptop. */
const SCRIM = /* glsl */ `
/* Navy, as deep water is: near-black turned a cloud in the fjord brown. */
const vec3 SCRIM = vec3(2.0, 20.0, 46.0) / 255.0;
/* How dark the scrim is at height y (0 at the foot), s.x its strength at
   the foot and s.y over the name: the larger of two smooth ramps, so it
   only ever deepens toward the foot. It was a sum of straight pieces whose
   name part gave way to a lighter foot under the name: the darkest band
   then sat behind the line over the name, at the same height every hour,
   and reviewers saw a dark strip laid on the water (2026-12-21). */
float scrimA(float y, vec2 s) {
  return max(s.x * smoothstep(0.30, 0.16, y), s.y * smoothstep(0.55, 0.30, y));
}`;

/* For each sampled point, and each line of type it lies behind, the share
   of the scrim that brings it down to what that line needs (uTop, an sRGB
   grey). A point is taken as the grey of its own luminance, which is what
   the scrim, a near-black, darkens. */
export const SHADE_NEED_FS = /* glsl */ `#version 300 es
precision highp float;
out vec4 o;
uniform sampler2D uSrc;
uniform vec4 uBox[3];      /* in sample points: x0, y0, x1, y1 (past the end) */
uniform float uTop[3];
uniform int uBoxes;
${SCRIM}
float toLin(float c) { return c <= 0.04045 ? c / 12.92 : pow((c + 0.055) / 1.055, 2.4); }
void main() {
  vec3 c = texelFetch(uSrc, ivec2(gl_FragCoord.xy), 0).rgb;
  float l = dot(vec3(toLin(c.r), toLin(c.g), toLin(c.b)), vec3(0.2126, 0.7152, 0.0722));
  float v = l <= 0.0031308 ? l * 12.92 : 1.055 * pow(l, 1.0 / 2.4) - 0.055;
  vec3 need = vec3(0.0);
  for (int b = 0; b < 3; b++) {
    vec4 r = uBox[b];
    if (b < uBoxes && all(greaterThanEqual(gl_FragCoord.xy, r.xy)) && all(lessThan(gl_FragCoord.xy, r.zw)))
      need[b] = max(v - uTop[b], 0.0) / max(v - SCRIM.g, 1e-3);
  }
  o = vec4(need, 1.0);
}`;

/* For each line (64 columns each) and each row of points behind it: how
   many of the row's points need more than q / 64 of the scrim, q being the
   column. Counted once, so that SHADE_SOLVE_FS can try a strength by adding
   up a column of rows instead of looking at every point again. */
export const SHADE_COUNT_FS = /* glsl */ `#version 300 es
precision highp float;
out vec4 o;
uniform sampler2D uNeed;
uniform vec4 uBox[3];
uniform int uBoxes;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  int b = p.x / 64;
  float q = float(p.x - b * 64) / 64.0, n = 0.0;
  if (b < uBoxes) {
    ivec4 r = ivec4(uBox[b]);
    if (p.y >= r.y && p.y < r.w)
      for (int x = r.x; x < r.z; x++) if (texelFetch(uNeed, ivec2(x, p.y), 0)[b] > q) n += 1.0;
  }
  o = vec4(n, 0.0, 0.0, 1.0);
}`;

/* One fragment for each strength over the name (x: 0 to 0.6 in steps of
   0.025) and each line (y): the least strength at the foot, from 0.15 up,
   that leaves no more than one point in twenty behind the line short of
   what it needs. If not even 0.85 does, the line is served as well as it
   can be: the least strength that leaves no more short than 0.85 would,
   and 9 added to say so. A row's strength is rounded down to the count's 64
   steps, which errs on the dark side, by a sixty-fourth at most. */
export const SHADE_SOLVE_FS = /* glsl */ `#version 300 es
precision highp float;
out vec4 o;
uniform sampler2D uCount;
uniform vec4 uBox[3];
uniform int uBoxes;
uniform float uH;
uniform float uReach;
${SCRIM}
int misses(int b, ivec4 r, float sf, float sn) {
  float m = 0.0;
  for (int y = r.y; y < r.w; y++) {
    int q = int(floor(scrimA((float(y) + 0.5) / uH / uReach, vec2(sf, sn)) * 64.0));
    if (q < 64) m += texelFetch(uCount, ivec2(b * 64 + q, y), 0).r;
  }
  return int(m + 0.5);
}
void main() {
  int b = int(gl_FragCoord.y);
  float sn = floor(gl_FragCoord.x) * 0.025;
  if (b >= uBoxes) { o = vec4(0.0); return; }
  ivec4 r = ivec4(uBox[b]);
  int allow = (r.z - r.x) * (r.w - r.y) / 20, most = misses(b, r, 0.85, sn);
  int goal = max(allow, most);
  float sf = 0.15;
  if (misses(b, r, 0.15, sn) > goal) {
    float lo = 0.15, hi = 0.85;
    for (int i = 0; i < 6; i++) {
      float m = 0.5 * (lo + hi);
      if (misses(b, r, m, sn) <= goal) hi = m; else lo = m;
    }
    sf = hi;
  }
  o = vec4(sf + (most > allow ? 9.0 : 0.0), 0.0, 0.0, 1.0);
}`;

/* The lightest pair that serves every line (the darkness it lays on the
   picture, summed up its height), eased toward from the last one; uRate is the share of the way
   taken now, rising and falling, and 1 jumps. If some line cannot be
   served, the most over the name, and at the foot what the lines ask. The
   most is 0.6: at 0.85 one small line over a bright roof turned the whole
   fjord black (2026-12-22), and the name never needs more. */
export const SHADE_PICK_FS = /* glsl */ `#version 300 es
precision highp float;
out vec4 o;
uniform sampler2D uSolve;
uniform sampler2D uPrev;
uniform int uBoxes;
uniform vec2 uRate;
${SCRIM}
void main() {
  vec2 best = vec2(0.85, 0.6);
  float cost = 1e9;
  for (int k = 0; k < 25; k++) {
    float sf = 0.15;
    for (int b = 0; b < 3; b++) if (b < uBoxes) sf = max(sf, texelFetch(uSolve, ivec2(k, b), 0).r);
    float sn = float(k) * 0.025, c = 0.0;
    for (int i = 0; i < 24; i++) c += scrimA((float(i) + 0.5) * 0.025, vec2(sf, sn));
    if (sf <= 0.85 && c < cost) { cost = c; best = vec2(sf, sn); }
  }
  if (cost > 1e8) {
    best.x = 0.15;
    for (int b = 0; b < 3; b++) if (b < uBoxes) { float v = texelFetch(uSolve, ivec2(24, b), 0).r; best.x = max(best.x, v > 8.0 ? v - 9.0 : v); }
  }
  vec2 prev = texelFetch(uPrev, ivec2(0), 0).rg;
  o = vec4(mix(prev, best, mix(vec2(uRate.y), vec2(uRate.x), step(prev, best))), 0.0, 1.0);
}`;

/* The scrim itself, over the finished frame (premultiplied, blended over). */
export const SHADE_FS = /* glsl */ `#version 300 es
precision highp float;
out vec4 o;
uniform sampler2D uShade;
uniform float uH;
uniform float uReach;
${SCRIM}
void main() {
  float a = scrimA(gl_FragCoord.y / uH / uReach, texelFetch(uShade, ivec2(0), 0).rg);
  o = vec4(SCRIM * a, a);
}`;

/* ------------------------------------------------------------------------ */
/* The fjord's waves (ocean.js says what goes into them). Two patches of
   128 x 128 waves side by side in one 256 x 128 float texture: the long
   one (61 m) on the left, the short one (7.9 m) on the right. Each frame
   the spectrum is advanced in time (SPECTRUM_FS), turned into the surface
   by an inverse FFT, two passes across and two down (FFT_FS), and each
   patch's slopes and foam are written out with mipmaps (SURFACE_FS); a
   last pass keeps the foam's share where it should be (FOAM_CTL_FS). */
const OCEAN = /* glsl */ `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
#define PI 3.14159265
#define G 9.81
const int NW = 128;
`;

/* The surface's spectrum at time t: for each wave vector k the height
   h(k,t) = h0(k) e^(-iwt) + conj(h0(-k)) e^(iwt), where h0 is a fixed
   random phase scaled by the spectrum, and from it the slopes and how the
   surface folds, packed two real fields to a complex number:
   (i kx h + i (i kz h), kx^2/k h + i kz^2/k h). Frequencies are rounded to
   multiples of 2 pi / LOOP so the field repeats every LOOP seconds and the
   time stays small enough for single precision. */
export const SPECTRUM_FS = OCEAN + /* glsl */ `
out vec4 o;
uniform sampler2D uGauss;   /* RG: a random phase per wave, as sqrt(2) (cos, sin) */
uniform vec4 uSeaA;         /* wind sea: alpha, peak frequency, direction, - */
uniform vec4 uSeaB;         /* older sea: the same */
uniform vec3 uPatch;        /* L0, L1, split wavenumber */
uniform float uT;           /* seconds, already wrapped to LOOP */
uniform float uLoop;
uniform float uHeight;      /* 1: write the height instead, for checking */

float energy(vec2 k, vec4 p) {
  if (p.x <= 0.0) return 0.0;
  float kl = length(k), w = sqrt(G * kl);
  float s = w <= p.y ? 0.07 : 0.09;
  float r = exp(-(w - p.y) * (w - p.y) / (2.0 * s * s * p.y * p.y));
  float q = p.y / w;
  float S = p.x * G * G / (w * w * w * w * w) * exp(-1.25 * q * q * q * q) * pow(3.3, r);
  float th = atan(k.y, k.x) - p.z;
  th = mod(th + PI, 2.0 * PI) - PI;
  float x = w / p.y;
  float b = x < 0.95 ? 2.61 * pow(x, 1.3) : x < 1.6 ? 2.28 * pow(x, -1.3) : pow(10.0, -0.4 + 0.8393 * exp(-0.567 * log(x * x)));
  float c = cosh(min(b * abs(th), 40.0));
  return S * b / (2.0 * tanh(b * PI)) / (c * c) * G / (2.0 * w) / kl;
}

vec2 cmul(vec2 a, vec2 b) { return vec2(a.x * b.x - a.y * b.y, a.x * b.y + a.y * b.x); }

void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  int c = p.x / NW;
  ivec2 n = ivec2(p.x - c * NW, p.y);
  float L = c == 0 ? uPatch.x : uPatch.y;
  vec2 m = vec2(n.x < NW / 2 ? n.x : n.x - NW, n.y < NW / 2 ? n.y : n.y - NW);
  vec2 k = m * 2.0 * PI / L;
  float kl = length(k);
  if (kl < 1e-6 || (c == 0) != (kl < uPatch.z)) { o = vec4(0.0); return; }
  float dk2 = (2.0 * PI / L) * (2.0 * PI / L);
  ivec2 nm = ivec2((NW - n.x) % NW, (NW - n.y) % NW);
  vec2 xi = texelFetch(uGauss, ivec2(c * NW + n.x, n.y), 0).rg;
  vec2 xm = texelFetch(uGauss, ivec2(c * NW + nm.x, nm.y), 0).rg;
  float a = sqrt((energy(k, uSeaA) + energy(k, uSeaB)) * dk2 * 0.25);
  float am = sqrt((energy(-k, uSeaA) + energy(-k, uSeaB)) * dk2 * 0.25);
  float w0 = 2.0 * PI / uLoop;
  float w = floor(sqrt(G * kl) / w0) * w0;
  vec2 e = vec2(cos(w * uT), sin(w * uT));
  vec2 h = cmul(xi * a, vec2(e.x, -e.y)) + cmul(vec2(xm.x, -xm.y) * am, e);
  if (uHeight > 0.5) { o = vec4(h, 0.0, 0.0); return; }
  vec2 sx = vec2(-k.x * h.y, k.x * h.x), sz = vec2(-k.y * h.y, k.y * h.x);
  vec2 jx = k.x * k.x / kl * h, jz = k.y * k.y / kl * h;
  o = vec4(sx.x - sz.y, sx.y + sz.x, jx.x - jz.y, jx.y + jz.x);
}`;

/* One radix-R step of a Stockham inverse FFT, across (uVert 0) or down,
   written as a gather: output i, after steps that so far make Ns, is
   sum over m of in[j + m N/R] e^(i 2 pi m (k + r Ns) / (Ns R)), with k = i
   mod Ns, r = (i / Ns) mod R and j = (i / (Ns R)) Ns + k. Two steps, R = 8
   then 16, leave the 128 points in natural order: fewer, wider passes,
   since on a laptop's graphics each pass costs more to start than to run.
   Checked against the radix-2 steps it replaced, themselves checked
   against numpy's ifft to 1.6e-14. */
export const FFT_FS = OCEAN + /* glsl */ `
out vec4 o;
uniform sampler2D uIn;
uniform int uNs;
uniform int uR;
uniform int uVert;

vec2 cmul(vec2 a, vec2 b) { return vec2(a.x * b.x - a.y * b.y, a.x * b.y + a.y * b.x); }

void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  int base = uVert == 0 ? (p.x / NW) * NW : 0;
  int i = uVert == 0 ? p.x - base : p.y;
  int k = i % uNs, r = (i / uNs) % uR, j = (i / (uNs * uR)) * uNs + k, stride = NW / uR;
  float th = 2.0 * PI * float(k + r * uNs) / float(uNs * uR);
  vec4 acc = vec4(0.0);
  for (int m = 0; m < 16; m++) {
    if (m >= uR) break;
    int at = j + m * stride;
    vec4 v = texelFetch(uIn, uVert == 0 ? ivec2(base + at, p.y) : ivec2(p.x, at), 0);
    vec2 w = vec2(cos(th * float(m)), sin(th * float(m)));
    acc += vec4(cmul(w, v.xy), cmul(w, v.zw));
  }
  o = acc;
}`;

/* A patch's surface for the water to read: the slopes (RG), their square
   (B), so that after mipmapping B - R^2 - G^2 is how much the slopes vary
   inside a pixel's footprint, and the foam as it shows (A). The fold is J =
   (1 + Jxx)(1 + Jzz): where it drops under the threshold a crest is
   breaking. The foam a break leaves (oFoam, kept for the next step) spreads
   out as it fades, with a time constant of a few seconds, so a whitecap is
   a patch, not the point where the fold was deepest; spreading moves foam
   around without adding any. What shows is a sharp step of it: a white
   patch that shrinks as it fades, which far off, mipmapped, averages to the
   share of the water it covers. Only the long patch's crests break. */
export const SURFACE_FS = OCEAN + /* glsl */ `
layout(location = 0) out vec4 o;
layout(location = 1) out vec4 oFoam;
uniform sampler2D uFFT;
uniform sampler2D uPrev;  /* the foam as it was (oFoam), the long patch's */
uniform int uC;
uniform vec4 uFoam;   /* threshold, decay this step, half width of the step, spread this step */
uniform sampler2D uCtl;  /* FOAM_CTL_FS: the threshold's correction, in J's standard deviations */
float prevFoam(ivec2 p) { return texelFetch(uPrev, ivec2((p.x + NW) % NW, (p.y + NW) % NW), 0).r; }
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  vec4 a = texelFetch(uFFT, ivec2(uC * NW + p.x, p.y), 0);
  vec2 s = a.xy;
  float J = (1.0 + a.z) * (1.0 + a.w);
  float thr = uFoam.x + 3.0 * uFoam.z * texelFetch(uCtl, ivec2(0), 0).r;
  float fresh = uC == 0 && uFoam.z > 0.0 ? smoothstep(thr + uFoam.z, thr - uFoam.z, J) : 0.0;
  float here = prevFoam(p);
  float around = 0.25 * (prevFoam(p + ivec2(1, 0)) + prevFoam(p - ivec2(1, 0)) + prevFoam(p + ivec2(0, 1)) + prevFoam(p - ivec2(0, 1)));
  float foam = uC == 0 ? max(mix(here, around, uFoam.w) * uFoam.y, fresh) : 0.0;
  o = vec4(s, dot(s, s), 0.15 * smoothstep(0.04, 0.3, foam) + 0.85 * smoothstep(0.3, 0.7, foam));
  oFoam = vec4(foam);
}`;

/* How much foam there is, held to Monahan's share: the foam texture's last
   mip level is its mean, the share of the patch under foam, and the
   threshold moves to close the gap over some seconds. The spreading and
   fading foam covers more than the breaking that makes it, by a factor no
   formula gives; this measures it instead. One pixel. */
export const FOAM_CTL_FS = OCEAN + /* glsl */ `
out vec4 o;
uniform sampler2D uSurf;  /* the long patch's surface (SURFACE_FS), its foam in A */
uniform sampler2D uCtl;
uniform vec3 uWant;   /* share wanted, gain times this step's seconds, 1 to reset */
void main() {
  float z = uWant.z > 0.5 ? 0.0 : texelFetch(uCtl, ivec2(0), 0).r;
  float c = textureLod(uSurf, vec2(0.5), 7.0).a;
  /* The error in proportion, not in log: its mean is zero exactly when the
     share averaged over time is the one wanted, even when one whitecap is
     most of it. */
  if (uWant.x > 0.0) z += uWant.y * clamp((uWant.x - c) / uWant.x, -10.0, 1.0);
  o = vec4(clamp(z, -2.5, 2.5));
}`;

/* ------------------------------------------------------------------------ */
/* Streaks. Rough water smears a reflection up and down far more than
   across: a lamp on the far shore becomes a column. Mipmaps blur both ways
   alike, so the mirror is also kept blurred up and down only, by 1, 2, 4 ...
   256 rows, each copy half the height of the one before and made from it
   with one linear tap halfway between two rows. Copies 0, 2, 4, 6, 8 share
   one texture and 1, 3, 5, 7 another, so the two copies a pixel mixes are
   always in different textures; each texture is mipmapped for the blur
   across. Every copy has a margin that repeats its edge, so the blur at its
   top and bottom does not reach the next copy. */
export const STREAK_FS = /* glsl */ `#version 300 es
precision highp float;
out vec4 o;
uniform sampler2D uSrc;
uniform vec3 uFrom;  /* source: first row, rows, the texture's height */
uniform vec2 uTo;    /* this copy: first row, rows */
void main() {
  float t = clamp((gl_FragCoord.y - uTo.x) / uTo.y, 0.0, 1.0);
  float y = clamp(uFrom.x + t * uFrom.y, uFrom.x + 0.5, uFrom.x + uFrom.y - 0.5);
  /* Four rows, 1 3 3 1, not the two under it: with two a lamp's light went from
     one row to the next in a jump as the camera moved, and its column on the
     water blinked (2026-12-22). HALF_FS is the same for the mipmaps. */
  float x = gl_FragCoord.x / float(textureSize(uSrc, 0).x), lo = uFrom.x + 0.5, hi = uFrom.x + uFrom.y - 0.5;
  o = 0.5 * (textureLod(uSrc, vec2(x, clamp(y - 0.75, lo, hi) / uFrom.z), 0.0)
           + textureLod(uSrc, vec2(x, clamp(y + 0.75, lo, hi) / uFrom.z), 0.0));
}`;
export const HALF_FS = /* glsl */ `#version 300 es
precision highp float;
out vec4 o;
uniform sampler2D uSrc;    /* the level above */
uniform vec2 uTo;          /* this level's size */
void main() {
  vec2 uv = gl_FragCoord.xy / uTo, e = 0.75 / vec2(textureSize(uSrc, 0));
  o = 0.25 * (textureLod(uSrc, uv - e, 0.0) + textureLod(uSrc, uv + e, 0.0)
            + textureLod(uSrc, uv + vec2(e.x, -e.y), 0.0) + textureLod(uSrc, uv + vec2(-e.x, e.y), 0.0));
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
/* The clouds' stuff: a cube of noise that tiles, 64 to a side, made once at
   load, a slice at a time. Red is billows (Perlin noise swelled by cells, as
   Schneider and Vos made theirs, 2015), green finer cells, to eat the edges
   with. */
export const PUFF_FS = /* glsl */ `#version 300 es
precision highp float;
in vec2 vUV;
out vec4 o;
uniform float uZ;
vec3 h33(vec3 p, float n) {
  p = mod(p, n);
  p = fract(p * vec3(0.1031, 0.1030, 0.0973));
  p += dot(p, p.yxz + 33.33);
  return fract((p.xxy + p.yxx) * p.zyx);
}
float cells(vec3 p, float n) {
  p *= n;
  vec3 i = floor(p), f = p - i;
  float d = 1.0;
  for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++) for (int z = -1; z <= 1; z++) {
    vec3 g = vec3(x, y, z), v = g + h33(i + g, n) - f;
    d = min(d, dot(v, v));
  }
  return 1.0 - sqrt(d);
}
float grad(vec3 i, vec3 f, float n) { return dot(h33(i, n) * 2.0 - 1.0, f); }
float perlin(vec3 p, float n) {
  p *= n;
  vec3 i = floor(p), f = p - i, u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  vec2 e = vec2(0.0, 1.0);
  return mix(mix(mix(grad(i, f, n), grad(i + e.yxx, f - e.yxx, n), u.x), mix(grad(i + e.xyx, f - e.xyx, n), grad(i + e.yyx, f - e.yyx, n), u.x), u.y),
             mix(mix(grad(i + e.xxy, f - e.xxy, n), grad(i + e.yxy, f - e.yxy, n), u.x), mix(grad(i + e.xyy, f - e.xyy, n), grad(i + e.yyy, f - e.yyy, n), u.x), u.y), u.z);
}
void main() {
  vec3 p = vec3(vUV, uZ);
  float w4 = cells(p, 4.0), w8 = cells(p, 8.0), w16 = cells(p, 16.0);
  float pn = clamp(0.5 + 0.8 * (perlin(p, 4.0) + 0.5 * perlin(p, 8.0) + 0.25 * perlin(p, 16.0)), 0.0, 1.0);
  float w = w4 * 0.625 + w8 * 0.25 + w16 * 0.125;
  o = vec4(clamp((pn - (w - 1.0)) / (2.0 - w), 0.0, 1.0), w8 * 0.65 + w16 * 0.35, 0.0, 1.0);
}`;

/* The low clouds, solid: a volume between 950 and 2450 m that every line of
   sight is walked through, a step at a time, and from each step toward the
   sun to see how much of its light is left there. That is far too much for
   every frame, and clouds are slow: they are drawn into a map of the sky the
   camera sees, a strip a frame, and the sky fades from one map to the next
   (renderer.js: drawClouds). What is kept has no colour in it, only how much
   sun and how much sky reaches the cloud, how far off it is and how much it
   hides, so the light on it still changes with every frame. */
export const CLOUD_FS = COMMON + /* glsl */ `
precision highp sampler3D;
in vec2 vUV;
out vec4 o;
uniform sampler3D uPuff;
uniform float uMid;
uniform vec3 uKey;
float gCover, gShut, gAmt;
/* How thick the cloud is at p, 0 to 1; fine is 0 where only its bulk counts. */
float puff(vec3 p, float fine) {
  float h = (p.y - CLOUD_LOW) / CLOUD_TALL;
  if (h < -0.12 || h > 1.0) return 0.0;
  vec3 q = p; q.xz -= cloudDrift();
  /* The base is not a ruled line: seen edge-on from below that was streaks. */
  float low = (vnoiseS(q.xz / 420.0) * 0.6 + vnoiseS(q.zx / 170.0 + 3.0) * 0.4 - 0.5) * 0.16;
  /* Heaps: flat below, round on top, and taller the farther in from the rim,
     as a dome is (the root): in proportion they were cones, and the small ones
     hung in the sky as white triangles (2026-12-22). */
  /* A day of few clouds has low ones. */
  float big = smoothstep(0.1, 0.55, gCover), top = clamp(0.06 + 1.6 * sqrt(max(gAmt, 0.0)), 0.0, 0.95) * mix(0.36, 1.0, big);
  float heap = smoothstep(-0.02, 0.11, h - low) * smoothstep(top, top * 0.35, h) * smoothstep(-0.02, 0.16, gAmt);
  /* A sheet: its underside sags and lifts, and it is thin in places. */
  float sag = vnoiseS(q.xz / 1500.0 + 4.0) * 0.6 + vnoiseS(q.zx / 610.0 + 9.0) * 0.4;
  float thin = 0.2 + 0.55 * smoothstep(0.26, 0.74, vnoiseS(q.xz / vec2(2500.0, 1900.0) + 13.0) * 0.5 + vnoiseS(mat2(0.8, -0.6, 0.6, 0.8) * q.xz / 1050.0 + 2.0) * 0.34 + vnoiseS(q.zx / 480.0 + 5.0) * 0.16);
  float lid = smoothstep(-0.1 + 0.2 * sag, 0.03 + 0.2 * sag, h) * smoothstep(0.0, -0.16, h - thin);
  float body = mix(heap, lid, gShut);
  if (body <= 0.0) return 0.0;
  vec4 a = textureLod(uPuff, q / vec3(2300.0, 1900.0, 2300.0), 0.0);
  /* The billows are taken out of it, less where the cloud is well inside. */
  /* Smaller billows on the big ones, most of them on top: cauliflower. */
  float knob = textureLod(uPuff, q / 740.0 + 0.17, 0.0).r;
  float r = clamp((a.r + (knob - 0.62) * 0.42 * (1.0 - gShut) - 0.45) / 0.36, 0.0, 1.0), need = mix(0.94, 1.0, gShut) * body;
  r = mix(r, 0.22 + 0.78 * r, gShut);
  float d = clamp((r - (1.0 - need)) / max(need, 0.05), 0.0, 1.0);
  if (d <= 0.0 || fine < 0.5) return d * body;
  float e = textureLod(uPuff, q / 430.0 + 0.3, 0.0).g * 0.62 + textureLod(uPuff, q.zxy / 170.0, 0.0).g * 0.38;
  e = mix(e, 1.0 - e, clamp(h * 4.0, 0.0, 1.0));
  return min(1.35 * clamp((d - e * 0.36) / (1.0 - e * 0.36), 0.0, 1.0), 1.0) * body;
}
void at(vec3 p, vec3 d, float t) {
  gCover = max(uWx.x, uWx.y);
  /* It does not rain out of a clear sky: over a shower the cloud closes. */
  if (uRain.x > 0.0) gCover = mix(gCover, 1.0, smoothstep(0.02, 0.4, rainAlong(normalize(vec3(d.x, 0.0, d.z)), t).z));
  gShut = smoothstep(0.78, 0.98, gCover);
  /* Leaning and bulging with the height, or a heap is a block sawn straight up. */
  gAmt = cloudOver(p.xz + mix(60.0, 170.0, smoothstep(0.1, 0.55, gCover)) * sin(p.yy / vec2(190.0, 230.0) + p.zx / 410.0) + uKey.zx * (p.y - CLOUD_LOW) * 0.12, gCover);
}
void main() {
  float az = uMid + (vUV.x - 0.5) * 1.6057, el = vUV.y * 0.5585;
  vec3 d = vec3(sin(az) * cos(el), sin(el), -cos(az) * cos(el));
  /* The earth falls away under a far cloud: height at t is y + t dy + t t / 2R. */
  const float R2 = 1.0 / (2.0 * 6371e3);
  float y0 = CLOUD_LOW - 0.1 * CLOUD_TALL - uCam.y, y1 = CLOUD_LOW + CLOUD_TALL - uCam.y;
  float t0 = 2.0 * y0 / (d.y + sqrt(d.y * d.y + 4.0 * R2 * y0)), t1 = 2.0 * y1 / (d.y + sqrt(d.y * d.y + 4.0 * R2 * y1));
  t1 = min(t1, t0 + 16000.0);
  /* Long steps through clear air and, once in a cloud, back one and on in
     short ones. */
  float big = (t1 - t0) / 96.0, small = max(big * 0.4, 28.0), t = t0 + small * fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))), dt = big;
  int out_ = 0;
  float T = 1.0, S = 0.0, A = 0.0, D = 0.0;
  /* Under a closed sheet the light comes from all of the sky above it. */
  float shut0 = smoothstep(0.78, 0.98, max(uWx.x, uWx.y));
  vec3 key = normalize(mix(vec3(uKey.x, max(uKey.y, 0.03), uKey.z), vec3(0.0, 1.0, 0.0), shut0 * 0.75));
  const float K = 0.011;
  for (int i = 0; i < 210 && t < t1; i++) {
    vec3 p = vec3(uCam.x + d.x * t, uCam.y + d.y * t + t * t * R2, uCam.z + d.z * t);
    at(p, d, t);
    bool near = dt < big;
    float c = puff(p, near ? 1.0 : 0.0);
    if (!near && c > 0.0) { t -= big - small; dt = small; out_ = 0; continue; }
    if (c > 0.003) {
      out_ = 0;
      float tau = 0.0, l = 45.0, s = 45.0;
      for (int j = 0; j < 5; j++) { tau += puff(p + key * s, j < 2 ? 1.0 : 0.0) * l * 1.5; l *= 1.9; s += l * 1.2; }
      tau *= K;
      /* Light turned aside once or many times: the second term is what goes
         on through a thick cloud, and keeps its heart from black. */
      float sun = (0.72 * exp(-tau) + 0.28 * exp(-tau * 0.22)) * (0.55 + 0.45 * (1.0 - exp(-c * 9.0)));
      float h = clamp((p.y - CLOUD_LOW) / CLOUD_TALL, 0.0, 1.0);
      float up = clamp(0.12 + h * 1.5, 0.0, 1.0) * mix(1.0, 0.75, c);
      float a = 1.0 - exp(-c * K * 1.6 * dt);
      S += T * a * sun; A += T * a * up; D += T * a * t;
      T *= 1.0 - a;
      if (T < 0.01) break;
    } else if (near && ++out_ > 7) dt = big;
    t += dt;
  }
  /* The last hundredth is taken for all: no thin film of sky through a cloud. */
  float al = 1.0 - T, k = al > 0.985 ? 1.0 / al : 1.0;
  o = vec4(S, A, D / 40000.0, al) * k;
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

uniform sampler2D uCloudA; /* the low clouds (CLOUD_FS), the last two of them */
uniform sampler2D uCloudB;
uniform vec3 uCloud;       /* how far from A to B, the map's middle (rad), how much of them shows */
vec4 lowClouds(vec3 d) {
  vec2 uv = cloudUV(d, uCloud.y);
  /* Each line of sight starts its steps a little apart from its neighbours'
     (CLOUD_FS), in a pattern three texels wide: read over those three it is
     gone. One read alone left the clouds' edges grainy. */
  vec4 c = vec4(0.0);
  for (int i = 0; i < 4; i++) {
    /* On the turn, so no two share a row: square to the map they left a weave. */
    vec2 q = uv + mat2(0.894, 0.447, -0.447, 0.894) * (vec2(i & 1, i >> 1) * 1.6 - 0.8) * (1.0 + 3.0 * smoothstep(0.85, 1.0, max(uWx.x, uWx.y))) / vec2(textureSize(uCloudA, 0));
    c += mix(texture(uCloudA, q), texture(uCloudB, q), uCloud.x);
  }
  return c * 0.25;
}

/* High cloud: ice, combed out by the wind up there. Thin fibres on a layer
   that curves down toward the horizon. */
float cirrus(vec3 d, float cover, out float dist) {
  dist = (6500.0 - uCam.y) / max(d.y, 0.02);
  if (d.y <= 0.002 || cover <= 0.01) return 0.0;
  vec2 p = (uCam.xz + d.xz * 6500.0 / (d.y + 0.1) - cloudDrift() * 1.6) / 9000.0;
  p = mat2(0.86, 0.5, -0.5, 0.86) * p;
  vec2 bend = vec2(vnoiseS(p * 0.9 + 3.0), vnoiseS(p * 0.9 + 21.0)) - 0.5;
  p += bend * 1.1;
  float body = vnoiseS(p * vec2(0.7, 1.5) + 9.0) * 0.6 + vnoiseS(p * vec2(1.3, 3.4)) * 0.4;
  float comb = vnoiseS(p * vec2(2.2, 15.0)) * 0.5 + vnoiseS(p * vec2(5.0, 37.0) + bend * 4.0) * 0.3 + vnoiseS(p * vec2(11.0, 80.0)) * 0.2;
  float c = smoothstep(0.85 - 0.75 * cover, 1.25 - 0.75 * cover, body + (comb - 0.5) * 0.55);
  return c * (0.45 + 0.75 * comb) * smoothstep(0.0, 0.1, d.y);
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

  /* Airglow and the city's own glow on the underside of the sky. A town of
     three hundred thousand lights its sky to many times the airglow, most
     of it low, over the town: without it the ridges were black on black and
     a label hung over nothing (2026-12-21). Damp air and cloud carry more. */
  float hz = exp(-max(d.y, 0.0) * 6.0);
  float dome = exp(-max(d.y, 0.0) / 0.08) * 0.85 + exp(-max(d.y, 0.0) / 0.4) * 0.15;
  col += vec3(0.16, 0.3, 1.0) * 1.1e-6 * (0.5 + 0.5 * hz)
       + vec3(1.0, 0.8, 0.62) * 5.5e-6 * uNight * dome * (0.6 + 0.4 * uWx.y + 1.2 * uWx.x);

  /* Aurora from NOAA's oval: where it is, read off what the oval puts in
     each direction of Bergen's sky; the curtains' folds and rays are noise
     on top of that. */
  if (uStorm > 0.5) {}   /* the imagined one is hung in front (CURTAIN_VS) */
  else if (uAuroraOn > 0.5 && d.y > 0.0) {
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
     follow. Not in the mirror: the water draws their light itself (glint in
     WATER_FS), as the mirror's blur would spread a disc this bright, ten
     thousand times the sky, evenly as far as it reaches. */
  float sd = dot(d, uSunDir);
  float sunR = 0.00465;
  if (sd > cos(sunR) && uMirror < 0.5) {
    float r = acos(min(sd, 1.0)) / sunR;
    float limb = 1.0 - 0.6 * (1.0 - sqrt(max(0.0, 1.0 - r * r)));
    col += uSunCol * 2.2e4 * limb * smoothstep(1.0, 0.92, r);
  }
  float md = dot(d, uMoonDir);
  float moonR = 0.0047;
  if (md > cos(moonR * 1.2) && uMirror < 0.5) {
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

  /* Clouds. */
  vec3 rn = uRain.x > 0.0 ? rainAlong(d, 1e5) : vec3(0.0);
  float cover = max(uWx.x, uWx.y);
  if (uCloud.z > 0.0) {
    vec3 zen = skyLUT(vec3(0.0, 1.0, 0.0));
    vec3 amb = zen * 2.2 + skyLUT(normalize(vec3(uSunDir.x, 0.25, uSunDir.z))) * 0.8;
    /* Inside a cloud the sky's blue has been mixed with everything else. */
    amb = mix(vec3(dot(amb, vec3(0.2126, 0.7152, 0.0722))), amb, mix(0.42, 0.22, smoothstep(0.24, 0.06, uSunDir.y) * (1.0 - uNight)));   /* less by a low sun: against its gold the shade was purple */
    float shut = smoothstep(0.7, 0.98, uWx.x), distH;
    if (shut < 1.0) {
      float hi = cirrus(d, uWx.x * 0.8, distH) * (1.0 - shut) * exp(-distH / 90000.0) * uCloud.z;
      col = mix(col, uSunCol * (0.11 + 0.9 * pow(max(sd, 0.0), 14.0)) + uMoonCol * 0.12 + amb * 0.36, hi * 0.8);
    }
    vec4 k = lowClouds(d);
    /* The map is coarser than the screen: what is finer, the torn threads of a
       cloud's edge, is put on here, on the cloud itself, so it moves with it. */
    if (k.a > 0.004 && k.a < 0.996) {
      /* Laid out by where one looks, moving as a cloud 8 km off does. By the
         cloud's own distance, which comes in steps, the threads broke into
         little stairs along every edge; on a level sheet they were streaks. */
      vec2 q = vec2(atan(d.x, -d.z), d.y) * 150.0;
      q.x -= dot(cloudDrift(), vec2(-0.766, 0.643)) / 53.0;
      float n = vnoiseS(q) * 0.5 + vnoiseS(mat2(0.8, -0.6, 0.6, 0.8) * q * 2.3 + 7.0) * 0.3 + vnoiseS(mat2(0.28, 0.96, -0.96, 0.28) * q * 5.1) * 0.2;
      float to = clamp(k.a + (n - 0.55) * 2.3 * k.a * (1.0 - k.a), 0.0, 1.0);
      k *= to / k.a;
    }
    float closed = max(smoothstep(0.8, 0.98, cover), smoothstep(0.05, 0.75, rn.z));
    float a = max(k.a, closed) * uCloud.z;      /* a closed sheet has no holes */
    if (a > 0.002) {
      bool any = k.a > 0.0005;   /* under where it starts to show, or its rim is a line of the default's colour */
      float sun = any ? k.r / k.a : 0.5, up = any ? k.g / k.a : 0.2, dist = any ? k.b / k.a * 40000.0 : 1000.0 / max(d.y, 0.02);
      /* Where a closed sheet fills a hole between the heaps, their last thin
         edge says nothing sure about the light: it goes over into the sheet's
         own evenly. Cut off sharply the holes were flat brown patches with a
         knot in them on an overcast night (2026-12-22). */
      float own = mix(1.0, smoothstep(0.1, 1.0, k.a), closed);
      sun = mix(mix(0.5, 0.24, uNight), sun, own);   /* at night 0.5 was a pale patch with a dark knot in it */
      up = mix(0.2, up, own); dist = mix(1000.0 / max(d.y, 0.02), dist, own);
      /* A cloud throws light on, toward where it was going most of all: the
         rim round the sun is on fire, the side away from it plain white. */
      float mu = max(sd, 0.0), ph = 0.13 + 0.34 * pow(mu, 6.0) + 0.8 * pow(mu, 40.0);
      /* A low sun gilds them: the eye sees that against their blue shade. */
      float gold = smoothstep(0.24, 0.03, uSunDir.y) * smoothstep(-0.06, 0.0, uSunDir.y);
      ph += 0.2 * gold;
      vec3 c = (uSunCol * ph + vec3(dot(uMoonCol, vec3(0.3333))) * mix(uMoonCol / max(dot(uMoonCol, vec3(0.3333)), 1e-12), vec3(0.85, 0.95, 1.2), closed) * mix(1.0, 0.4, closed) * (0.1 + 0.6 * pow(max(md, 0.0), 8.0))) * sun + amb * mix(0.25, 0.43, up);
      /* Just after sunset the sun still finds them up there. */
      float after = smoothstep(0.03, -0.02, uSunDir.y) * smoothstep(-0.16, -0.05, uSunDir.y);
      c += skyLUT(normalize(vec3(uSunDir.x, 0.03, uSunDir.z))) * vec3(1.25, 0.82, 0.78) * after * sun * (0.75 + 0.5 * mu);
      /* A closed deck is lit through itself: bright where it is thin, dark
         where it hangs. */
      vec3 deck = deckDay() * mix(0.4, 1.7, smoothstep(0.03, 0.72, sun)) * mix(1.0, 0.8, smoothstep(0.1, 2.0, rn.z)) * mix(vec3(1.0), rainHue(), step(0.001, uRain.x));
      c = mix(c, deck, closed * (1.0 - uNight * 0.9));
      /* And at night from under, by the town: most over the middle of it,
         less where the cloud hangs farther off. A sheet is bright in the same
         places as by day: the other way round the two cancelled out at dusk. */
      vec2 off = uCam.xz + d.xz * dist - TOWN;
      float near = 1.0 / (1.0 + dot(off, off) / 1.6e7);
      c += (mix(vec3(0.5, 0.56, 0.8), vec3(0.8, 0.75, 0.8), near) * (1.6 + 9.0 * near) * 1.0e-6 * uNight + uFlash) * (0.3 + 0.9 * (1.0 - up)) * mix(mix(1.5, 0.75, sun), mix(0.75, 1.8, smoothstep(0.05, 0.62, sun)), closed);
      /* The air in front of it. */
      vec3 low = skyLUT(normalize(vec3(d.x, max(d.y, 0.04), d.z)));
      c = mix(mix(low, c, 1.0 - closed), c, exp(-dist / mix(52000.0, 26000.0, closed)));
      col = mix(col, c, a);
    }
  }

  /* Less than half of it: one looks up at the very cloud it falls from, and its folds
     are the picture; as much as over the land left the sky a blank wall. */
  if (uRain.x > 0.0) col = rained(col, d, vec3(rn.x * mix(0.42, 0.3, smoothstep(0.0, 0.5, uNight)), rn.yz), skyLUT(normalize(vec3(d.x, 0.03, d.z))), deckDay());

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
/* The aurora the page opens on. Imagined, but hung the way the real one
   hangs: thin sheets along the magnetic field, so nearly upright, each
   standing on a winding line far off, its lower edge at one height and
   sharp, its top a long fade. The line folds back over itself, so a sheet
   passes behind and in front of itself, and that is what makes curtains of
   it. Each is a ribbon of triangles, added to the sky; no buffer, the
   vertex's number says where on the ribbon it is. Heights and distances are
   in units of the lower edge's height (100 km). */
export const CURTAINS = 5, CURTAIN_N = 900;
export const CURTAIN_VS = /* glsl */ `#version 300 es
precision highp float;
uniform mat4 uVP;
uniform vec3 uCam;
uniform float uMirror;
uniform float uTime;
uniform float uAim;      /* where the camera looks, rad */
out vec3 vS;             /* along the sheet, height over its edge, which sheet */
out float vSeen;         /* how much of the sheet the eye looks along */
const float TOP = 3.4;
vec2 line(float u, float k) {
  float T = uTime + 60.0, p = k * 2.1;   /* starts where it hangs best over the town */
  float base = k < 0.5 ? 9.6 : k < 1.5 ? 14.0 : k < 2.5 ? 7.0 : k < 3.5 ? 4.6 : 2.9;
  float big = sin(u * (4.3 + 0.7 * k) + p + T * 0.017), mid = u * (10.5 - 0.8 * k) + p * 1.7 - T * 0.05;
  float small = u * (31.0 - 2.0 * k) + p * 3.0 + T * 0.13;
  float some = 0.5 + 0.5 * sin(u * 5.1 + p * 2.3 - T * 0.031);
  float az = u + (0.050 + 0.075 * some) * sin(mid) + 0.016 * (1.3 - some) * sin(small);
  float D = base * (1.0 + 0.20 * big + (0.07 + 0.13 * some) * cos(mid + 0.5) + 0.03 * cos(small));
  return vec2(az, D);
}
vec2 plan(vec2 l) { return vec2(sin(l.x), cos(l.x)) * l.y; }
void main() {
  float k = float(gl_InstanceID), n = float(gl_VertexID >> 1), top = float(gl_VertexID & 1);
  float du = 2.4 / ${CURTAIN_N}.0, u = n * du - 1.2;
  vec2 l = line(u, k), a = plan(l);
  vec2 t = plan(line(u + du * 0.5, k)) - plan(line(u - du * 0.5, k));
  float across = abs(t.x * a.y - t.y * a.x) / max(length(t) * length(a), 1e-6);
  /* Along the sheet both ways to where it turns back, as the eye sees it: how
     far that is (x), and how deep the fold beyond it goes (y). The sheet
     fades in from the turn over 2.5 degrees, as it has a thickness and ended in
     a cut like glass; over less at a shallow fold, or that would be a gap.
     And a stretch that is itself only a sliver between two turns, a bright
     hairline up through the sky, fades away whole (2026-12-22). */
  float way = line(u + 0.0015, k).x > line(u - 0.0015, k).x ? 1.0 : -1.0, seen = 1.0, span = 0.0;
  for (int e = -1; e <= 1; e += 2) {
    float was = l.x, off = 0.0, deep = 0.0, turned = 0.0;
    for (int i = 1; i <= 10; i++) {
      float z = line(u + float(e * i) * 0.008, k).x, go = (z - was) * way * float(e);
      was = z;
      if (turned < 0.5 && go >= 0.0) off += go;
      else if (go < 0.0) { turned = 1.0; deep -= go; }
      else break;
    }
    if (turned > 0.5) { seen *= mix(1.0, smoothstep(0.0, clamp(deep, 0.002, 0.045), off), smoothstep(0.001, 0.008, deep)); span += off; }
    else span += 1.0;
  }
  seen *= smoothstep(0.004, 0.05, span);
  /* Brighter toward a fold. In the fjord a third less, or it fights the name. */
  vSeen = seen / sqrt(across * across + 0.12) * (uMirror > 0.5 ? 0.68 : 1.0);
  float h = top * TOP;
  /* Near enough the length along the sheet: it grows with both. */
  vS = vec3(u * 11.0 + 0.55 * l.y + 7.0 * (l.x - u), h, k);
  float az = l.x + uAim;
  vec3 d = vec3(sin(az), (1.0 + h) / l.y, -cos(az));
  if (uMirror > 0.5) d.y = -d.y;
  gl_Position = uVP * vec4(uCam + d * 1e4, 1.0);
  gl_Position.z = gl_Position.w * 0.99999;
}`;

/* Light along the field lines: rays run up the sheet, each to its own
   height. Green is oxygen from 100 km; over it red oxygen and blue nitrogen
   in sunlight make violet; the pink hem is nitrogen, in strong storms. */
export const CURTAIN_FS = /* glsl */ `#version 300 es
precision highp float;
uniform highp sampler2D uNoise;
uniform float uTime;
in vec3 vS;
in float vSeen;
out vec4 o;
float vnoiseS(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return textureLod(uNoise, (i + f + 0.5) / 256.0, 0.0).r;
}
void main() {
  float s = vS.x, h = vS.y, k = vS.z, T = uTime + 60.0;
  float wide = vnoiseS(vec2(s * 0.42 + T * 0.035, k * 9.0 + T * 0.02));
  float ray = vnoiseS(vec2(s * 3.1 - T * 0.10, k * 5.0 + T * 0.11));
  float fine = vnoiseS(vec2(s * 9.0 + T * 0.13, k * 3.0 + T * 0.3));
  float lit = smoothstep(0.18, 0.68, wide), r = 0.62 * ray + 0.38 * fine;
  r *= r;
  float tall = 0.14 + 0.24 * lit + 0.62 * r;
  /* The lower edge glows into the dark: a hard one was a pencil line round every
     fold, and the sheets looked cut from glass. Uneven too, as the rays reach
     down differently (2026-12-22). */
  float foot = 0.10 * ray + 0.05 * fine;
  float hem = smoothstep(0.0, 1.0, clamp((h - foot * 0.6) / (0.17 + 0.12 * (1.0 - lit)), 0.0, 1.0));
  vec3 c = vec3(0.04, 1.0, 0.34) * exp(-h / tall)
         + vec3(0.56, 0.06, 1.0) * 1.2 * smoothstep(0.1, 0.8, h) * exp(-h / (tall * 2.4))
         + vec3(1.0, 0.10, 0.45) * 0.4 * lit * exp(-h * h / 0.02);
  float weight = k < 0.5 ? 1.0 : k < 1.5 ? 0.65 : k < 2.5 ? 0.9 : 0.6;
  o = vec4(c * hem * smoothstep(3.4, 2.4, h) * vSeen * (0.05 + lit) * (0.22 + 1.7 * r) * weight * 4.3e-5, 0.0);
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
uniform highp vec4 uRain;
uniform highp sampler2D uRainMap;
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
  /* A bright planet high in the sky is mirrored close to the camera, right
     under the type, where the ripples break it into a lone column of sparks
     that read as dead pixels (2026-12-21). In the water the stars and
     planets are a quarter as bright: still there on a calm night. */
  if (uMirror > 0.5) vI *= 0.25;
  /* Behind a shower's cloud there are none (SKY_FS). */
  if (uRain.x > 0.0 && alt > 0.0) {
    float a = atan(d.x, -d.z) - uRain.y;
    a -= 6.2831853 * floor(a / 6.2831853 + 0.5);
    float r = (1400.0 - uCam.y) * length(d.xz) / alt;
    vec2 rn = textureLod(uRainMap, vec2(0.5 + a / 2.0943951, sqrt(r / 24000.0)), 0.0).rb;
    vI *= (1.0 - 0.97 * smoothstep(0.0, 1.0, rn.y)) * exp(-rn.x * uRain.z);
  }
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
  /* What the ground sends back up: a wall sees the sunlit ground below it
     as much as the sky above (an albedo of about 0.24, streets and the
     pale walls opposite, over the half of its view that is ground). Without it a wall out of the sun had the blue sky
     alone, and a town lit from behind read blue-grey (2026-12-21). */
  diff += (uSunCol * max(uSunDir.y, 0.0) * (1.0 - 0.88 * cover) + uMoonCol * max(uMoonDir.y, 0.0))
        * vec3(0.125, 0.115, 0.1) * (1.0 - n.y) * (0.4 + 0.6 * ao);
  /* With the sun behind the town, a summer forenoon, everything the camera
     sees is a shaded side, and town and wood were grey-blue and dull. They
     look out on a bright fjord and half a sky lit from the front: that light. */
  float behind = backlit() * (1.0 - smoothstep(0.5, 0.9, cover));
  diff *= 1.0 + vec3(0.85, 0.7, 0.45) * behind;
  /* Under a thick deck the light is the deck's own: grey with a touch of
     blue, so a low sun no longer gilds the walls that face it. Cover is the
     same for every pixel, so this costs nothing under a clearer sky. */
  if (cover > 0.5) {
    float g = smoothstep(0.5, 0.9, cover);
    diff = mix(diff, vec3(dot(diff, vec3(0.2126, 0.7152, 0.0722))) * vec3(0.9, 0.95, 1.0), g * 0.9);
    direct *= 1.0 - 0.6 * g;
  }
  return alb / PI * (direct * (gSun < 0.0 ? 1.0 - 0.88 * cover : gSun) + diff);
}

/* rn: rainAlong to p, read when it rains (rainTo). */
vec3 fogged(vec3 col, vec3 p, vec3 rn) {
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
  float inCloud = 0.0;
  if (uWx.y > 0.0 || uRain.x > 0.0) {
    /* Its foot is torn, and in the rain scraps of it hang down the slopes
       and drift along them. */
    vec2 q = (p.xz - cloudDrift()) / 520.0 + vec2(p.y, -p.y) / 700.0;
    float torn = vnoiseS(q) * 0.62 + vnoiseS(mat2(0.8, -0.6, 0.6, 0.8) * q * 2.9 + 3.1) * 0.38;
    inCloud = smoothstep(base, base + 200.0, p.y + (torn - 0.5) * 420.0) * uWx.y;
    float wet = smoothstep(0.1, 1.5, rn.y) * smoothstep(1500.0, 3000.0, dist);
    float scrap = smoothstep(0.5, 0.78, torn) * smoothstep(50.0, 140.0, p.y) * wet;
    inCloud = max(inCloud, 0.8 * scrap);
  }
  /* As bright as the deck looks in the same direction, so a summit in the
     cloud goes into the sky behind it instead of standing out pale. */
  vec3 cloudCol = deckLight() * mix(0.68, 0.42 - 0.14 * smoothstep(150.0, 700.0, p.y), uNight) * rainHue();
  /* At night the city lights its own air: a warm dome low over the town,
     thicker when the air is wet. */
  inscat += vec3(1.0, 0.74, 0.5) * 3.5e-7 * uNight * (0.6 + uWx2.w + 9.0 * uWx.z + 9.0 * smoothstep(0.0, 1.5, rn.y)) * exp(-max(p.y, 0.0) / 400.0);
  col = col * tr + inscat * (1.0 - tr);
  col = mix(col, cloudCol, inCloud * mix(0.88, 0.5, uNight));   /* at night Ulriken was gone altogether */
  /* At night less of it, as in the sky (SKY_FS), or a far mountain was one pale
     cut-out against a darker sky (2026-12-22). */
  if (uRain.x > 0.0) col = rained(col, d, vec3(rn.x * mix(1.0, 0.34, uNight), rn.yz), hor, deck);
  /* Fog proper: the layer in the valleys (fogWalk). */
  if (uWx.z > 0.0) {
    vec3 fw = fogWalk(d, dist);
    if (fw.x > 1e-3) col = mix(fogLight(d, fw, hor, deck), col, exp(-fw.x));
  }
  return col;
}

`;

/* Light from the key reaching p past the buildings: 1 in the open, 0 behind
   a block, soft over the edge (the hardware compares four texels). */
const BSH = /* glsl */ `
uniform highp sampler2DShadow uBShadow;
uniform mat4 uBVP;
uniform vec2 uBOn;        /* on, depth bias */
float bShade(vec3 p, vec3 n) {
  if (uBOn.x < 0.5) return 1.0;
  vec3 s = (uBVP * vec4(p + n * 0.4, 1.0)).xyz * 0.5 + 0.5;
  if (s.x < 0.0 || s.y < 0.0 || s.x > 1.0 || s.y > 1.0 || s.z < 0.0) return 1.0;
  /* Beyond the far plane is still behind whatever the map holds. */
  return texture(uBShadow, vec3(s.xy, min(s.z, 1.0) - uBOn.y));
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

export const TERRAIN_FS = COMMON + LIGHT + BSH + /* glsl */ `
/* What the 25 m grid leaves out: crowns in the woods, knolls and gullies on
   the open hill. Its slope in xy, its height (-1 to 1) in z. An octave goes
   when it is under a couple of pixels, so it is as fine as the screen can
   show at every distance and never crawls. foot: metres to a pixel. */
float lump(vec2 p) { return textureLod(uNoise, p / 256.0, 0.0).r; }
vec3 relief(vec2 p, float foot, float wood) {
  vec3 s = vec3(0.0);
  float L = 34.0;
  p = mat2(0.8, 0.6, -0.6, 0.8) * p;   /* the 64 m size is the gullies' now */
  for (int i = 1; i < 6; i++) {
    float k = smoothstep(0.8, 0.25, foot / L) * mix(i < 2 ? 0.4 : 1.15, i < 3 ? 0.45 : 1.4, wood);
    if (k > 0.0) {
      vec2 q = p / L + float(i) * 13.7;
      float a = lump(q), e = 0.35;
      s += k * vec3((vec2(lump(q + vec2(e, 0.0)), lump(q + vec2(0.0, e))) - a) / e, (a - 0.5) * 0.7);
    }
    p = mat2(0.8, 0.6, -0.6, 0.8) * p;
    L *= 0.53;
  }
  return s;
}
/* What water has cut into a hillside: gullies that run down the fall line
   with ribs between them, each size following the one above it. The laser's
   grid is 25 m, and round lumps alone made the mountains blotchy: a slope has
   a direction (2026-12-22). In every cell a wave lies across the slope, and
   neighbours are blended. g: the slope, metres up to a metre in x and z. Back
   comes the slope these add in xy, and rib (1) or gully (-1) in z. */
vec3 gullies(vec2 p, vec2 g, float foot) {
  vec3 sum = vec3(0.0);
  float L = 210.0, amp = 1.0;
  for (int i = 0; i < 4; i++) {
    float k = amp * smoothstep(0.5, 0.16, foot / L);
    if (k > 0.01) {
      vec2 side = normalize(vec2(-g.y, g.x) + 1e-5) * 5.2, q = p / L - 0.5, c = floor(q), f = q - c;
      vec3 a = vec3(0.0); float w = 1e-4;
      /* The four cells round the point, each with its middle a little off:
         nine looked no better and took twice the time. */
      for (int j = 0; j < 4; j++) {
        vec2 o = vec2(j & 1, j >> 1);
        float h = hash12(c + o + float(i) * 31.0);
        vec2 d = f - o - (vec2(h, fract(h * 57.3)) - 0.5) * 0.5;
        float u = max(1.0 - dot(d, d) * 1.35, 0.0), t = dot(d, side) + fract(h * 913.7) * 6.28;
        u *= u;
        a += u * vec3(-sin(t) * side, cos(t)); w += u;
      }
      a /= w;
      sum += k * vec3(a.xy * 0.16, a.z);
      g += a.xy * 0.1 * k;
    }
    L *= 0.46; amp *= 0.8;
  }
  return sum;
}
in vec3 vPos;
in float vH;
out vec4 o;
uniform sampler2D uN;
uniform sampler2D uShadow;
uniform sampler2D uL;
uniform sampler2D uC;
uniform float uMirror;
uniform float uSeason;     /* 0 winter, 1 summer (scene.js: seasonAt) */
uniform float uSnowLine;
uniform float uDebug;

void main() {
  if (uMirror > 0.5 && vPos.y < 0.0) discard;
  vec2 uv = gridUV(vPos.xz);
  vec4 nt = texture(uN, uv);
  vec3 n = normalize(nt.xyz * 2.0 - 1.0);
  float ao = nt.w;
  vec2 fall = -n.xz / max(n.y, 0.2);
  float foot = length(vPos - uCam) * 6.0e-4;
  float sh = texture(uShadow, uv).r;
  float lights = texture(uL, uv).r;

  float n1 = fbm(vPos.xz / 60.0);
  /* Anything drawn per 9 m (the noise below, the town's lots) is its
     average where 9 m is under a pixel or two: unfiltered, the far suburbs
     were a speckle of light and dark dots, read as noise (2026-12-21). */
  float lotPx = smoothstep(0.35, 0.9, length(fwidth(vPos.xz)) / 9.0);
  float n2 = mix(vnoise(vPos.xz / 9.0), 0.5, lotPx);
  float slope = 1.0 - n.y;
  float can = texture(uC, uv).r * 127.5;     /* metres of trees or roofs */
  float urban = smoothstep(0.1, 0.45, lights);
  /* On a hillside the gullies hold the trees and the ribs are bare. */
  float steep = smoothstep(0.08, 0.35, length(fall)) * smoothstep(20.0, 90.0, vH) * (1.0 - urban);
  vec3 cut = uMirror > 0.5 || steep < 0.01 ? vec3(0.0) : gullies(vPos.xz, fall, foot) * steep;
  /* Far off the big shapes carry a mountain; every rib as dark as near by made it
     mottled (2026-12-22). */
  cut *= mix(1.0, 0.5, smoothstep(2500.0, 6000.0, length(vPos - uCam)));
  float wood = smoothstep(2.8, 5.4, can - cut.z * 1.6 + (n1 - 0.5) * 3.0) * (1.0 - urban);
  float built = smoothstep(2.0, 6.0, can) * urban;
  /* Crowns and knolls stand up. Laid flat on the ground the pattern was
     squeezed on every slope seen from the side, into strokes like brushed
     fur (2026-12-22), so it is laid on an upright sheet across the view:
     metres sideways, and metres up with a little of the way in. */
  const vec2 ACROSS = vec2(-0.731, 0.682), INTO = vec2(0.682, 0.731);
  vec2 up = vec2(dot(vPos.xz, ACROSS), vPos.y * 0.75 + dot(vPos.xz, INTO) * 0.05);
  float fp = length(dFdx(up));
  /* The mirror is blurred by the waves: it goes without. */
  vec3 rel = uMirror > 0.5 ? vec3(0.0) : relief(up, fp * 0.8, wood) * (1.0 - 0.9 * urban) * smoothstep(1.0, 8.0, vH);
  n = normalize(n - vec3(ACROSS.x * rel.x, rel.y, ACROSS.y * rel.x) * mix(0.27, 0.42, wood));
  n = normalize(n - vec3(cut.x, 0.0, cut.y) * mix(0.5, 0.3, wood) * n.y);
  /* December: the spruce is near black-green, the birch and oak bare and
     grey-brown, the open hill dead grass and heather, the tops bare rock.
     In summer (uSeason) the birch and oak are in leaf and the grass is
     green; the heather and the spruce change little. Until 2026-12-21 the
     December palette stood all year, and an August noon showed a dry,
     sand-coloured city. */
  vec3 spruce = mix(vec3(0.019, 0.026, 0.014), vec3(0.032, 0.038, 0.02), n2);
  vec3 bare   = mix(vec3(0.045, 0.040, 0.034), vec3(0.062, 0.054, 0.045), n2);
  vec3 leaf   = mix(vec3(0.034, 0.043, 0.014), vec3(0.054, 0.062, 0.02), n2);
  vec3 forest = mix(spruce, mix(bare, leaf, uSeason), smoothstep(0.55, 0.78, n1) * smoothstep(250.0, 60.0, vH));
  vec3 grass  = mix(mix(vec3(0.075, 0.07, 0.045), vec3(0.11, 0.095, 0.06), n2),
                    mix(vec3(0.06, 0.068, 0.026), vec3(0.086, 0.092, 0.038), n2), uSeason);
  vec3 heath  = mix(mix(vec3(0.085, 0.072, 0.055), vec3(0.12, 0.10, 0.075), n2),
                    mix(vec3(0.074, 0.072, 0.05), vec3(0.104, 0.098, 0.068), n2), uSeason);
  vec3 rock   = mix(vec3(0.13, 0.13, 0.125), vec3(0.19, 0.185, 0.175), n2);
  /* The town's ground: lots of 9 m, paved (asphalt, setts, the quays'
     stone) or gardens, which follow the season. Paved was a warm beige,
     which read as sand along every quay. */
  float lot = mix(mix(0.62, 0.84, step(0.42, hash12(floor(vPos.xz / 9.0)))), 0.72, max(lotPx, smoothstep(12.0, 35.0, vH)));   /* on the slopes the lots were a checkerboard */
  vec3 paved  = mix(vec3(0.075, 0.074, 0.072), vec3(0.12, 0.115, 0.108), mix(hash12(floor(vPos.xz / 9.0) + 17.0), 0.5, max(lotPx, smoothstep(12.0, 35.0, vH))));
  vec3 garden = mix(bare * 1.4, leaf * 1.25, uSeason);
  vec3 town   = mix(paved, garden, lot * smoothstep(2.0, 12.0, vH));
  vec3 alb = mix(grass, heath, smoothstep(150.0, 320.0, vH + n1 * 60.0));
  alb = mix(alb, rock, smoothstep(0.42, 0.7, slope + n1 * 0.25) * smoothstep(60.0, 200.0, vH));
  alb = mix(alb, rock * 0.74, smoothstep(480.0, 600.0, vH + n1 * 80.0) * 0.6);
  /* Ribs of bare rock, and greener, damper gullies between them. */
  alb = mix(alb, rock * 0.72, smoothstep(0.45, 1.15, cut.z + slope * 0.9) * smoothstep(140.0, 420.0, vH) * 0.5);
  alb *= 1.0 + 0.2 * clamp(cut.z, -1.3, 1.0);
  /* What stands on an open hillside: scrub, thinning out upward and thickest
     in the gullies, and crags, wide and low with a dark foot, more of them the
     steeper and higher it is. Without anything between a gully and a pixel
     the hills were smears beside a crisp town (2026-12-22). Laid on the
     upright sheet, as relief() is, and gone where it is under a pixel. */
  float crag = 0.0, bold = mix(1.0, 0.35, smoothstep(3000.0, 6500.0, length(vPos - uCam))), open = (1.0 - wood) * (1.0 - urban) * smoothstep(15.0, 60.0, vH);
  if (uMirror < 0.5 && open > 0.01) {
    float f1 = smoothstep(0.75, 0.3, fp / 15.0), f2 = smoothstep(0.75, 0.3, fp / 6.0);
    vec2 u1 = mat2(0.8, 0.6, -0.6, 0.8) * up, u2 = mat2(0.97, 0.24, -0.24, 0.97) * up;
    float c = lump(u2 / vec2(44.0, 17.0) + 3.7) * 0.6 + mix(0.5, lump(u2 / vec2(15.0, 7.0) + 11.0), f2) * 0.4;
    float tc = 0.72 - 0.13 * smoothstep(0.04, 0.3, slope) - 0.13 * smoothstep(180.0, 520.0, vH) - 0.05 * cut.z;
    crag = smoothstep(tc, tc + 0.07, c) * f1 * open;
    float base = smoothstep(tc - 0.09, tc, c) * f1 * open * (1.0 - crag);
    alb = mix(alb, rock * (0.62 + 0.6 * mix(0.5, lump(u2 / 5.0), f2)), crag * 0.78 * bold);
    alb *= 1.0 - 0.32 * base * bold;
    float v = lump(u1 / 15.0) * 0.5 + mix(0.5, lump(u1 / 6.1 + 9.0), f2) * 0.5;
    float tb = 0.5 + 0.2 * smoothstep(120.0, 480.0, vH) + 0.09 * cut.z;
    float bush = smoothstep(tb, tb + 0.05, v) * f1 * open * (1.0 - crag);
    alb = mix(alb, forest * (0.75 + 0.7 * smoothstep(tb, tb + 0.25, v)), bush * 0.95);
    n = normalize(n + vec3(0.0, 0.5 * (smoothstep(tb, tb + 0.25, v) - 0.4) * bush + 0.2 * crag - 0.22 * base, 0.0));
  }
  alb = mix(alb, forest, wood);
  alb = mix(alb, town * 0.85, urban * (1.0 - wood));
  alb = mix(alb, town, built);
  /* The shore. In town it is quays, stone and asphalt to the edge; the light
     count thins out over the water, so they came out as lawn, and the city
     stood on green slabs with hard edges (2026-12-21). Elsewhere the last
     metre or so is bare rock, dark where the tide wets it. */
  float quay = smoothstep(4.0, 1.5, vH) * smoothstep(0.0, 0.08, lights) * (1.0 - wood);
  alb = mix(alb, paved * 0.9, quay);
  alb = mix(alb, mix(vec3(0.05, 0.048, 0.042), rock * 0.75, smoothstep(0.3, 1.2, vH + n2 * 0.4)),
            smoothstep(1.8, 0.6, vH + n2 * 0.5) * (1.0 - quay));
  /* Where it rains the ground is darker and the sun is off it. */
  /* Between the crowns and in the gullies it is darker. */
  alb *= clamp(1.0 + rel.z * mix(0.5, 1.1, wood), 0.4, 1.7);
  ao *= clamp(1.0 + rel.z * 0.8, 0.45, 1.0) * clamp(1.0 + 0.3 * cut.z, 0.6, 1.0);
  if (sh > 0.004) sh *= bShade(vPos, n);
  vec3 rn = rainTo(vPos);
  if (uRain.x > 0.0) {
    alb *= 1.0 - 0.25 * smoothstep(0.0, 1.0, rn.y);
    sh *= rainShade(rn.y);
  }
  /* Snow above the line, more of it on the flat and in the open; the
     forest holds less of it. */
  float snow = smoothstep(uSnowLine - 60.0, uSnowLine + 90.0, vH + n1 * 90.0)
             * smoothstep(0.55, 0.25, slope) * (1.0 - 0.6 * wood) * (1.0 - 0.7 * crag);
  alb = mix(alb, vec3(0.78, 0.8, 0.84), snow);

  cloudSun(vPos);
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
  /* Since the buildings carry their own windows and the roads their own
     lamps, this is only the light those leave on the ground: a third of
     what it was, which at a distance had become pale slabs on the hillsides
     with hard edges, read as snow or as a texture (2026-12-21). */
  col += lamp * glowAmt * 0.6e-4 * smoothstep(0.02, 0.3, lights) * (1.0 - wood * 0.8);

  col = fogged(col, vPos, rn);
  if (uDebug > 0.5) col = uDebug < 1.5 ? vec3(can / 20.0, wood, urban) : uDebug < 2.5 ? vec3(sh) : vec3(ao);
  o = vec4(col, 1.0);
}`;

/* ------------------------------------------------------------------------ */
/* The fjord. Reflections come from the mirrored pass; the surface is the
   two wave patches (SPECTRUM_FS), read as slopes, with whatever they hold
   inside one pixel turned into a spread of slopes for the light, so the
   water is the same sea near and far (Bruneton, Neyret and Holzschuch
   2010). Broken into rings when it rains. */
export const WATER_FS = COMMON + /* glsl */ `
in vec3 vPos;
uniform float uKeyMoon;
in float vH;
out vec4 o;
uniform sampler2D uReflA;   /* the mirror, streaked (STREAK_FS): copies 0, 2, 4, 6, 8 */
uniform sampler2D uReflB;   /* and 1, 3, 5, 7 */
uniform vec2 uLvA[5];       /* each copy's first row and rows */
uniform vec2 uLvB[4];
uniform vec2 uReflH;        /* the two textures' heights */
uniform vec2 uJit;          /* how far this frame was moved, in pixels */
uniform vec2 uView;     /* framebuffer size */
uniform float uSunE;
uniform sampler2D uShadow;  /* the key light's shadows, the land's own */
uniform float uPxAngle;     /* radians per framebuffer pixel */
uniform sampler2D uSurf0;   /* the long patch: slopes, their square, foam */
uniform sampler2D uSurf1;   /* the short one */
uniform vec4 uSea;   /* 1/L0, 1/L1, mean square slope of the ripples too short for the patches, wind m/s */
uniform vec2 uGust;  /* how far the gusts have drifted, m */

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

/* Light from a source of irradiance E in direction l off a surface whose
   slopes are spread around s with total variance v (Cox and Munk): the
   share of facets tilted to send it to the eye, times their Fresnel. */
vec3 glint(vec3 E, vec3 l, vec3 V, vec2 s, float v) {
  vec3 H = normalize(l - V);
  if (H.y <= 0.0 || l.y <= -0.02) return vec3(0.0);
  vec2 z = -H.xz / H.y - s;
  float p = exp(-dot(z, z) / v) / (PI * v);
  float f = 0.02 + 0.98 * pow(1.0 - max(dot(H, -V), 0.0), 5.0);
  float c2 = H.y * H.y;
  return E * f * p / (4.0 * max(-V.y, 0.01) * c2 * c2);
}

/* The mirror's light for a mean slope s with sd's spread about it, in
   radians. A tilt toward the camera raises the reflected ray by twice the
   tilt, a sideways one turns it a little; the spread blurs it, up and down
   far more than across. The mirror is half the screen's size, so blur is
   measured in its texels: a standard deviation, which a box 3.5 times as
   wide matches. Across, the mipmaps (no more than 16 texels: past that it
   is the open sky, smooth anyway); up and down, the rest from the streaked
   copies (STREAK_FS). */
/* The slopes are read over a little more than the pixel. At this grazing angle
   a pixel is metres long on the water, so two neighbours would catch waves
   that have nothing to do with each other and the edge of a reflection would
   be salt and pepper; what the wider read leaves out goes into the blur. */
const float COHERE = 2.0;
const float SUN_PATH = 1.1, SUN_HIGH = 0.1;
vec3 mirrorAt(vec2 s, float sd, vec3 V) {
  vec2 hv = normalize(V.xz), hs = vec2(-hv.y, hv.x);
  float tv = dot(s, hv), ts = -dot(s, hs);
  float grz = max(-V.y, 0.02);
  vec2 suv = (gl_FragCoord.xy - uJit) / uView    /* the mirror holds still while the scene is moved in its pixel */
           + vec2(2.0 * ts * grz / (uPxAngle * uView.x), -2.0 * tv / (uPxAngle * uView.y));
  /* A blur along one axis alone leaves every wall's edge a straight line down
     the water, so across it is never less than a fifth of it. */
  float byT = sd / uPxAngle, bxT = byT * max(grz, 0.2);
  float lx = min(log2(max(1.0, 2.2 * bxT)), 4.0);
  float ky = clamp(log2(max(1.0, 3.5 * byT)) - lx, 0.0, 7.999);
  float sy = clamp(suv.y, 0.0, 1.0);
  int k = int(ky);
  float fk = ky - float(k);
  bool even = (k & 1) == 0;
  vec2 la = uLvA[(even ? k : k + 1) >> 1], lb = uLvB[(even ? k + 1 : k) >> 1];
  vec3 ra = textureLod(uReflA, vec2(suv.x, (la.x + sy * la.y) / uReflH.x), lx).rgb;
  vec3 rb = textureLod(uReflB, vec2(suv.x, (lb.x + sy * lb.y) / uReflH.y), lx).rgb;
  return mix(ra, rb, even ? fk : 1.0 - fk);
}
void main() {
  vec3 v = vPos - uCam;
  float dist = length(v);
  vec3 V = v / dist;
  /* Where the two wave patches are read, and how fast that changes
     across the pixel. */
  vec2 uv0 = vPos.xz * uSea.x, dx0 = dFdx(uv0) * COHERE, dy0 = dFdy(uv0) * COHERE;
  float calm = smoothstep(2.6, 0.8, uSea.w), rise = smoothstep(3.0, 12.0, uSea.w);
  float wide = COHERE * (1.0 + 2.0 * calm);
  vec2 uvB = vPos.xz * uSea.y, dxB = dFdx(uvB) * wide, dyB = dFdy(uvB) * wide;
  /* It repeats every 7.9 m, which far off is a grid of dots: pushed about by
     a slow noise, no two copies lie in line. */
  uvB += 0.8 * vec2(vnoiseS(vPos.xz / 31.0), vnoiseS(vPos.zx / 27.0 + 9.0));
  /* Under a full deck the horizon is the deck, toward the sun as well: the
     haze over the water kept the sunset's orange on a grey day. */
  vec3 hor = mix(skyLUT(normalize(vec3(V.x, 0.02, V.z))), deckLight() * 0.95, smoothstep(0.7, 0.98, uWx.x));

  /* Gusts: the wind is not the same everywhere. Patches of stronger and
     weaker air drift downwind, and the short patch's wavelets come with
     them, from 0.7 m/s (qT): up close they ripple the reflection. Where a
     pixel spans many of them, though, their average blurs it away, and
     the eye still finds the town's reflection between them in a light
     breeze (Beaufort's crests "of glassy appearance" go up to 3.3 m/s; a
     harbour's slicks keep it so). So their blur, and the ripples shorter
     still, come in only where the gusts are over 2.5 m/s, all of it over 5
     (q): a light breeze smears the reflection, cat's paws come and go
     across it, and by a moderate breeze it is gone. Far off a patch is a few
     pixels high, and a lull there held a sharp piece of a dark hill between
     two ruled edges: the gusts even out with the distance. They did from
     400 m, and between there and the shore the patches, a dozen pixels high,
     lay on the water as light and dark smears, a bright one under a dusk
     sky: two reviews running took them for seams (2026-12-21). Now from
     150 m, wholly by 700, so the cat's paws are near, where they are big. */
  float gn = mix(vnoiseS((vPos.xz - uGust) / 120.0), 0.5, smoothstep(150.0, 700.0, dist));
  float u = uSea.w * (0.45 + 1.1 * gn);
  float gs = sqrt(u / max(uSea.w, 0.1));
  float qT = smoothstep(0.7, 2.0, u) * gs, q = smoothstep(2.5, 5.0, u) * gs;

  /* The long patch repeats every 61 m, which the eye finds at once in the
     foam. It is read twice, turned twelve degrees one way and twelve the
     other, so the two copies' grids do not line up (a shift alone would
     leave the same grid), and a slow noise picks between them, sharply,
     so each stretch of water is mostly one or the other. The waves turn
     with their copy, well inside the spread of a wind sea's directions;
     the slopes are turned back into the world's axes, and scaled so where
     the two mix their spread is still the sea's. */
  float pick = smoothstep(0.3, 0.7, vnoiseS(vPos.xz / 95.0 + 11.0));
  const mat2 R1 = mat2(0.97815, -0.20791, 0.20791, 0.97815), R2 = mat2(0.97815, 0.20791, -0.20791, 0.97815);
  /* The crests were all as high and lay all one way, and the eye took them for
     a texture (2026-12-22). So the patch is bent by a slow noise, which turns
     them ten degrees or so here and there, and they come in sets: rougher and
     smoother stretches of a hundred metres, drawn out across the wind, with
     smaller ones in them, wandering off with the gusts. */
  vec2 wv = vec2(sin(uWx2.y), -cos(uWx2.y)), wp = vec2(dot(vPos.xz - uGust * 0.35, wv), dot(vPos.xz - uGust * 0.35, vec2(-wv.y, wv.x)));
  uv0 += (vec2(vnoiseS(vPos.xz / 71.0 + 5.0), vnoiseS(vPos.zx / 83.0 + 17.0)) - 0.5) * 20.0 * uSea.x;
  float sets = vnoiseS(wp / vec2(62.0, 150.0) + 2.0) * 0.55 + vnoiseS(mat2(0.9, -0.44, 0.44, 0.9) * wp / vec2(21.0, 48.0) + 8.0) * 0.45;
  sets = mix(0.08, 1.12, smoothstep(0.26, 0.8, sets));   /* over 1.2 they were a fingerprint */
  vec2 uv1 = R1 * uv0, dx1 = R1 * dx0, dy1 = R1 * dy0;
  vec2 uv2 = R2 * uv0 + vec2(0.537, 0.281), dx2 = R2 * dx0, dy2 = R2 * dy0;
  /* Each copy is read twice: filtered over the pixel, for the light, and
     the one texel under its centre, for the sun and moon (below). */
  vec4 A1 = vec4(0.0), A2 = vec4(0.0);
  vec2 P1 = vec2(0.0), P2 = vec2(0.0);
  float foamA = 0.0;
  if (pick < 0.999) {
    A1 = textureGrad(uSurf0, uv1, dx1, dy1);
    A1.xy = A1.xy * R1;
    P1 = textureLod(uSurf0, uv1, 0.0).xy * R1;
  }
  if (pick > 0.001) {
    A2 = textureGrad(uSurf0, uv2, dx2, dy2);
    A2.xy = A2.xy * R2;
    P2 = textureLod(uSurf0, uv2, 0.0).xy * R2;
  }
  float w1 = 1.0 - pick, w2 = pick, wn = inversesqrt(w1 * w1 + w2 * w2);
  vec2 sA = (A1.xy * w1 + A2.xy * w2) * wn * sets;
  foamA = A1.a * w1 + A2.a * w2;
  float varA = (max(A1.z - dot(A1.xy, A1.xy), 0.0) * w1 * w1 + max(A2.z - dot(A2.xy, A2.xy), 0.0) * w2 * w2) * wn * wn;
  vec4 B = textureGrad(uSurf1, uvB, dxB, dyB);
  B.xy *= mix(1.15, 1.25 * sets, 0.6);
  vec2 s = sA + B.xy * qT;
  float varB = (max(B.z - dot(B.xy, B.xy), 0.0) + uSea.z) * q * q;
  vec2 sP = (P1 * w1 + P2 * w2) * wn * sets + B.xy * qT;
  vec2 sF = sP + (textureLod(uSurf1, uvB, 0.0).xy - B.xy) * q;
  float var = varA + varB;
  if (uWx.w > 0.05) {
    float e = 0.04;
    float r0 = ripples(vPos.xz, uTime);
    vec2 rs = vec2(ripples(vPos.xz + vec2(e, 0.0), uTime) - r0, ripples(vPos.xz + vec2(0.0, e), uTime) - r0)
         * 0.004 * min(uWx.w, 4.0) * smoothstep(1500.0, 100.0, dist);
    s += rs; sP += rs; sF += rs;
  }
  /* Right under the camera, the foot of a tall phone, each wavelet is dozens of
     pixels long and the water looked like crumpled foil: flatter there. */
  float foot = mix(0.55, 1.0, smoothstep(30.0, 170.0, dist));
  s *= foot; sP *= foot; sF *= foot;
  vec3 N = normalize(vec3(-s.x, 1.0 / (1.0 + 0.8 * rise), -s.y));
  float cosV = max(0.0, dot(N, -V));
  /* Averaged over the slopes in the pixel (Bruneton, Neyret and Holzschuch
     2010): ruffled water mirrors less at a grazing angle than smooth water. */
  float sg = sqrt(var);
  float fres = 0.02 + 0.98 * pow(1.0 - cosV, 5.0 * exp(-2.69 * sg)) / (1.0 + 22.7 * pow(sg, 1.5));
  /* Cat's paws: the stronger gusts lie darker on the water. */
  fres *= 1.0 - 0.45 * (gn - 0.5) * (1.0 - calm);

  /* How far the waves throw the reflection about. The true reach (1) wipes the
     town and the name out of the water from a light breeze on; here they stay,
     broken by the waves, and give way as the wind grows. */
  float tilt = mix(mix(0.24, 0.32, rise), 0.6, calm), soft = mix(mix(0.035, 0.1, rise), 0.3, calm);

  /* The mirror read where a tilted facet sends the eye (mirrorAt): twice
     as smooth water would, averaged over the pixel's slopes, so ruffled
     water is the sky's colour by day and draws each lamp into a column by
     night. Single glints on top of the columns were tried: at this range
     each is one pixel, and hundreds of them are noise. */
  /* Under the opening's aurora every curtain has a bright lower edge, and the
     waves, one like the next, cut it into the teeth of a comb (2026-12-22). There
     they throw it about less and draw it out more, away from the far shore,
     where the lamps are to stay points. */
  float melt = uStorm * smoothstep(0.025, 0.07, -V.y);
  vec3 refl = mirrorAt(s * tilt * (1.0 - 0.6 * melt), sqrt(var * 0.5) * soft + melt * 0.0018, V);
  /* Facets that face the eye in rough water look higher up than the mirror
     reaches: the open sky's own colour. */
  float cover = max(uWx.x, uWx.y);
  vec3 up = mix(skyLUT(normalize(vec3(V.x, max(-V.y, 0.0) + 0.35, V.z))), deckLight() * 0.85, cover * 0.85);
  refl = mix(refl, up, 0.4 * rise);
  const vec3 LUMA = vec3(0.2126, 0.7152, 0.0722);
  /* Near by, where the eye looks down into it, the water lends its own blue
     to what it mirrors: a white cloud there was a muddy grey patch behind the
     name, as reviewers kept saying. Not a low sun's gold, not a deck. */
  float inTo = smoothstep(0.02, 0.13, -V.y) * (1.0 - uNight) * smoothstep(0.12, 0.35, uSunDir.y) * (1.0 - smoothstep(0.75, 0.95, cover));
  refl = mix(refl, dot(refl, LUMA) * vec3(0.45, 0.82, 1.45), 0.6 * inTo);
  vec3 skyAmb = skyLUT(vec3(0.0, 1.0, 0.0));
  vec3 deep = vec3(0.004, 0.010, 0.012) * (skyAmb + deckLight() * cover) * 6.0;
  /* Under a deck the light that comes back up is as grey as what went down. */
  deep = mix(deep, vec3(dot(deep, LUMA)), 0.6 * cover);
  vec3 col = mix(deep, refl, fres);

  /* Sun and moon on the water, from a mirror-smooth reflection to the
     glitter of a gale. It is the facet under the pixel's centre, both
     patches' (sF), that catches the sun, the ripples too short for them
     spreading it: far off that is a random facet, so the path is glints, as
     it is to the eye, and on average still the light the slopes give. On
     calm water the spread is the sun's own size, so its reflection is a
     disc. A third of the waves' spread (more as the sea gets up) is given to each glint rather than
     to where the facet points, so no one pixel takes a whole glint's light
     (the bloom would make it a ball); the facet is drawn in by as much, so
     the path is as wide as before. Water the mountains shade from the light
     does not show it: with the sun just behind Ulriken there is no path on
     the fjord below it. */
  /* The shadow field is a value every 50 m, and its edge lay on the water as
     a ruled block: it is read four times round the point and softened. */
  vec2 suv = gridUV(vPos.xz), so = 36.0 / uGrid.zw;
  float sh = 0.25 * (texture(uShadow, suv + so * vec2(1.0, 0.4)).r + texture(uShadow, suv + so * vec2(-1.0, -0.4)).r
                   + texture(uShadow, suv + so * vec2(-0.4, 1.0)).r + texture(uShadow, suv + so * vec2(0.4, -1.0)).r);
  vec3 rn = uRain.x > 0.0 ? rainAlong(V, dist) : vec3(0.0);
  sh *= rainShade(rn.y);
  /* A high sun's path is half the water, and glinting pixel by pixel all of
     it flickers like a dead channel: there it is mostly a sheen, and wholly
     one far off, where a pixel spans several waves and which facet it takes
     is chance. */
  float high = smoothstep(0.2, 0.5, uSunDir.y);
  float own = mix(mix(0.33, 0.6, rise), mix(0.86, 0.985, smoothstep(0.7, 3.0, length(dy0) * 128.0)), high);
  float vg = max(uSea.z * q * q + own * max(var - uSea.z * q * q, 0.0), 1.1e-5);
  vec2 sG = s + (sF - s) * sqrt(1.0 - own);
  /* None through a full deck: a tenth of the sun is still a hundred times the
     water, and lay on it as an orange stain (2026-12-22). */
  float lit = (1.0 - 0.9 * cover) * (1.0 - smoothstep(0.7, 0.97, cover));
  vec3 sun = glint(uSunCol, uSunDir, V, sG, vg) * lit * mix(sh, 1.0, uKeyMoon);
  /* On ruffled water a high sun's path is wide and, as bright as it really is,
     a white hole in the picture that swallows the name lying over it. It is
     held to about the sky at the horizon; a mirror keeps its disc. A high
     sun's is white, not yellow: dimmed, yellow on blue is gravel. */
  float top = mix(SUN_PATH * (1.0 - 0.5 * rise), 60.0, calm) * dot(hor, LUMA);
  sun *= mix(vec3(1.0), vec3(0.7, 0.98, 1.42) * SUN_HIGH, high);
  col += sun / (1.0 + dot(sun, LUMA) / max(top, 1e-9));
  /* The moon's is wider and softer: single facets of it read as noise. */
  col += glint(uMoonCol, uMoonDir, V, s + (sF - s) * 0.35 * (1.0 - 0.6 * rise), vg + 0.6 * var) * lit * mix(1.0, sh, uKeyMoon);

  /* Whitecaps go with the gusts: their share of the water grows as the
     wind's 3.41st power (Monahan's), divided by that power's mean over the
     gust field, 1.293, so on average the share is still the one held on
     the patch; what is drawn of it is less (below). */
  float foam = 0.0;
  if (uSea.w > 6.5) {
    /* A whitecap is a crest tipping over: long across the wind and thin along
       it. The patch holds it as a round spot of a few texels, so it is read a
       little up and down the wind too and only what all three share is kept.
       Far off, where a pixel spans several, it is their average. */
    vec2 wd = vec2(sin(uWx2.y), -cos(uWx2.y)) * 0.8 * uSea.x;
    bool one = pick < 0.5;
    vec2 uvF = one ? uv1 : uv2, dw = (one ? R1 : R2) * wd;
    vec2 fx = (one ? dx1 : dx2) * 0.5, fy = (one ? dy1 : dy2) * 0.5;
    float thin = min(textureGrad(uSurf0, uvF, fx, fy).a,
                 min(textureGrad(uSurf0, uvF + dw, fx, fy).a, textureGrad(uSurf0, uvF - dw, fx, fy).a));
    float gustier = min(pow(u / max(uSea.w, 0.1), 3.41) / 1.293, 2.5);
    float near = smoothstep(3.0, 0.8, length(dy0) * 128.0);
    /* Most of the time a stretch of water has none, then a few together. */
    float herd = smoothstep(0.48, 0.78, vnoiseS((vPos.xz - uGust * 0.5) / 26.0));
    /* Up close a flake would show its texels as a sheet of ice: it is eaten
       into by noise finer than they are, drawn out along the crest. */
    vec2 al = normalize(vec2(-wd.y, wd.x)), ac = vec2(-al.y, al.x);
    vec2 fp = vec2(dot(vPos.xz, al) * 1.1, dot(vPos.xz, ac) * 3.2);
    float bite = 0.95 * (0.6 * vnoiseS(fp) + 0.4 * vnoiseS(fp * 2.7 + 5.0));
    foam = mix(0.55 * max(thin - 0.6 * bite, 0.0), smoothstep(0.0, 0.4, thin - bite), near) * herd * gustier * smoothstep(8.0, 14.0, uSea.w);
  }
  /* Foam is white and matte: the sun on it where the land does not shade
     it, and the sky's light, from the zenith and the horizon behind it,
     both read already. */
  vec3 foamL = 0.8 / PI * (uSunCol * max(uSunDir.y, 0.0) * mix(sh, 1.0, uKeyMoon) * (1.0 - 0.88 * cover)
             + uMoonCol * max(uMoonDir.y, 0.0) + PI * (0.55 * skyAmb + 0.45 * hor) * (1.0 + 0.4 * cover));
  foamL = mix(foamL, dot(foamL, LUMA) * vec3(0.88, 1.01, 1.2), 0.8);
  col = mix(col, foamL, clamp(foam, 0.0, 1.0));

  /* Aerial perspective, the same as the land's. */
  float haze = hazeK();
  vec3 ext = vec3(5.8e-6, 13.6e-6, 33.1e-6) + vec3(4.4e-6 * haze);
  vec3 tr = exp(-ext * dist);
  vec3 inscat = mix(hor, deckLight() * 0.85, max(uWx.x, uWx.y) * 0.85);
  inscat = mix(inscat, vec3(dot(inscat, vec3(0.2126, 0.7152, 0.0722))), 0.75 * clamp(uWx.z, 0.0, 1.0));
  col = col * tr + inscat * (1.0 - tr);
  if (uRain.x > 0.0) col = rained(col, V, rn, hor, deckDay());
  if (uWx.z > 0.0) {
    vec3 fw = fogWalk(V, dist);
    if (fw.x > 1e-3) col = mix(fogLight(V, fw, hor, deckDay()), col, exp(-fw.x));
  }
  o = vec4(col, 0.0);     /* 0: RESOLVE_FS must know water */
}`;

/* The mirror gathered over frames like the scene, before the water reads it.
   Without this a house in it moved a whole pixel at a time, and the lamps behind
   its edge went out and came back along the shore (2026-12-22). */
export const MIRROR_FS = /* glsl */ `#version 300 es
precision highp float;
out vec4 o;
uniform sampler2D uScene;
uniform highp sampler2D uDepth;
uniform sampler2D uHist;
uniform vec2 uOut;
uniform mat4 uBack;        /* this frame's clip space to the last one's */
uniform float uKeep;       /* the most frames kept */
/* Catmull-Rom in five reads (the corners left out), so what is carried from
   frame to frame stays sharp under the camera's slow drift. */
vec4 hist(vec2 uv) {
  vec2 p = uv * uOut, c = floor(p - 0.5) + 0.5, f = p - c;
  if (all(lessThan(min(f, 1.0 - f), vec2(0.004)))) return textureLod(uHist, (c + step(0.5, f)) / uOut, 0.0);
  vec2 w0 = f * (-0.5 + f * (1.0 - 0.5 * f)), w1 = 1.0 + f * f * (-2.5 + 1.5 * f);
  vec2 w2 = f * (0.5 + f * (2.0 - 1.5 * f)), w3 = f * f * (-0.5 + 0.5 * f), w12 = w1 + w2;
  vec2 a = (c - 1.0) / uOut, b = (c + w2 / w12) / uOut, d = (c + 2.0) / uOut;
  vec4 s = textureLod(uHist, b, 0.0) * w12.x * w12.y
         + textureLod(uHist, vec2(b.x, a.y), 0.0) * w12.x * w0.y + textureLod(uHist, vec2(b.x, d.y), 0.0) * w12.x * w3.y
         + textureLod(uHist, vec2(a.x, b.y), 0.0) * w0.x * w12.y + textureLod(uHist, vec2(d.x, b.y), 0.0) * w3.x * w12.y;
  return max(s / (w12.x * w12.y + w12.x * (w0.y + w3.y) + w12.y * (w0.x + w3.x)), 0.0);
}
void main() {
  ivec2 c = ivec2(gl_FragCoord.xy);
  vec2 uv = gl_FragCoord.xy / uOut;
  vec3 now = min(texelFetch(uScene, c, 0).rgb, vec3(6e4));
  vec4 was = uBack * vec4(uv * 2.0 - 1.0, texelFetch(uDepth, c, 0).r * 2.0 - 1.0, 1.0);
  vec2 pv = was.xy / was.w * 0.5 + 0.5;
  bool gone = uKeep < 0.5 || any(lessThan(pv, vec2(0.0))) || any(greaterThan(pv, vec2(1.0)));
  vec4 old = gone ? vec4(0.0) : hist(pv);
  float n = gone ? 0.0 : min(old.a, uKeep);
  o = vec4(mix(old.rgb, now, 1.0 / (n + 1.0)), n + 1.0);
}`;


/* ------------------------------------------------------------------------ */
/* Many frames made into one. The town does not move, so each frame is drawn a
   fraction of a pixel to the side of the last (renderer.js: JITTER) and what
   they saw is gathered here, at the page's own resolution: every edge, window
   and lamp ends up with a dozen samples or more where a frame has one. It
   took over from a filter that smoothed edges after the fact and a second
   that sharpened them again, and the town between the two was soft
   (2026-12-22).

   Where a pixel was last frame comes from its depth and the two cameras.
   What was gathered there is trusted as long as it looks like what the frame
   shows now: loosely on land and houses, which only the light changes,
   strictly on water and sky and whenever the view or the hour moves. rgb is
   exposed light, a the samples behind it. The scene's alpha is 0 on water. */
export const RESOLVE_FS = /* glsl */ `#version 300 es
precision highp float;
out vec4 o;
uniform sampler2D uScene;
uniform highp sampler2D uDepth;
uniform sampler2D uHist;
uniform sampler2D uExp;
uniform sampler2D uExpWas;
uniform float uExposure;
uniform vec2 uIn;          /* the scene's pixels */
uniform vec2 uOut;         /* the page's */
uniform vec2 uJit;         /* how far this frame was moved, in the scene's pixels */
uniform mat4 uBack;        /* this frame's clip space to the last one's */
uniform float uKeep;       /* 0: there is nothing gathered yet */
uniform float uDay;        /* 1: no stars out */
uniform float uTurn;       /* 1 while the hour is being wound, the camera travels or rockets fly */
uniform float uMost;       /* the most frames kept then */
/* Brightness squeezed while it is averaged, so one glint does not outweigh a
   dozen samples; gently, or a lamp smaller than a pixel lost its light. */
vec3 tone(vec3 c) { return c / (1.0 + 0.1 * max(c.r, max(c.g, c.b))); }
vec3 untone(vec3 c) { return c / max(1.0 - 0.1 * max(c.r, max(c.g, c.b)), 1e-3); }
/* Catmull-Rom in five reads (the corners left out), so what is carried from
   frame to frame stays sharp under the camera's slow drift. */
vec4 hist(vec2 uv) {
  vec2 p = uv * uOut, c = floor(p - 0.5) + 0.5, f = p - c;
  if (all(lessThan(min(f, 1.0 - f), vec2(0.004)))) return textureLod(uHist, (c + step(0.5, f)) / uOut, 0.0);
  vec2 w0 = f * (-0.5 + f * (1.0 - 0.5 * f)), w1 = 1.0 + f * f * (-2.5 + 1.5 * f);
  vec2 w2 = f * (0.5 + f * (2.0 - 1.5 * f)), w3 = f * f * (-0.5 + 0.5 * f), w12 = w1 + w2;
  vec2 a = (c - 1.0) / uOut, b = (c + w2 / w12) / uOut, d = (c + 2.0) / uOut;
  vec4 s = textureLod(uHist, b, 0.0) * w12.x * w12.y
         + textureLod(uHist, vec2(b.x, a.y), 0.0) * w12.x * w0.y + textureLod(uHist, vec2(b.x, d.y), 0.0) * w12.x * w3.y
         + textureLod(uHist, vec2(a.x, b.y), 0.0) * w0.x * w12.y + textureLod(uHist, vec2(d.x, b.y), 0.0) * w3.x * w12.y;
  return max(s / (w12.x * w12.y + w12.x * (w0.y + w3.y) + w12.y * (w0.x + w3.x)), 0.0);
}
void main() {
  float E = uExposure * pow(10.0, texelFetch(uExp, ivec2(0), 0).r);
  vec2 uv = gl_FragCoord.xy / uOut, q = uv * uIn + uJit, grain = uOut / uIn;
  ivec2 c = ivec2(floor(q)), top = ivec2(uIn) - 1;
  vec3 sum = vec3(0.0), m1 = vec3(0.0), m2 = vec3(0.0);
  float ws = 0.0, z = 1.0, land = 0.0;
  /* The pixel and its four neighbours; the corners cost a millisecond and
     nobody could tell. */
  for (int i = 0; i < 5; i++) {
      ivec2 k = i == 0 ? ivec2(0) : i == 1 ? ivec2(1, 0) : i == 2 ? ivec2(-1, 0) : i == 3 ? ivec2(0, 1) : ivec2(0, -1);
      ivec2 t = clamp(c + k, ivec2(0), top);
      vec4 s = texelFetch(uScene, t, 0);
      vec3 v = tone(min(s.rgb * E, vec3(3e4)));
      vec2 d = (vec2(c + k) + 0.5 - q) * grain;
      float w = exp(-3.6 * dot(d, d));
      sum += v * w; ws += w;
      m1 += v; m2 += v * v;
      z = min(z, texelFetch(uDepth, t, 0).r);
      land = max(land, step(0.5, s.a));
    }
  vec3 now = sum / max(ws, 1e-4);
  /* A day's sky has no edges to gather, and it is a third of the picture. */
  if (z >= 0.9999999 && uDay > 0.5) { o = vec4(untone(now), 4.0); return; }
  vec4 was = uBack * vec4(uv * 2.0 - 1.0, z * 2.0 - 1.0, 1.0);
  vec2 pv = was.xy / was.w * 0.5 + 0.5;
  bool gone = uKeep < 0.5 || any(lessThan(pv, vec2(0.0))) || any(greaterThan(pv, vec2(1.0)));
  float still = 1.0 - smoothstep(0.3, 2.5, length((pv - uv) * uOut));
  float solid = land * step(z, 0.9999999) * still * (1.0 - uTurn);
  float n = 0.0;
  vec3 old = now;
  if (!gone) {
    vec4 h = land > 0.5 ? hist(pv) : textureLod(uHist, pv, 0.0);    /* the water moves: it keeps too little to need care */
    n = h.a;
    old = tone(min(h.rgb * pow(10.0, texelFetch(uExp, ivec2(0), 0).r - texelFetch(uExpWas, ivec2(0), 0).r), vec3(3e4)));
    m1 /= 5.0;
    vec3 sd = sqrt(max(m2 / 5.0 - m1 * m1, 0.0)) * mix(mix(1.25, 0.9, uTurn), 3.5, solid) + mix(0.002, 0.03, solid);
    vec3 e = old - m1, k = abs(e) / max(sd, 1e-5);
    float far = max(k.x, max(k.y, k.z));
    if (far > 1.0) { old = m1 + e / far; n = min(n, mix(3.0, 8.0, solid)); }
  }
  float water = 1.0 - land, sky = land * step(0.9999999, z);
  n = min(n, mix(mix(mix(6.0, 20.0, solid), 10.0, sky * still * (1.0 - uTurn)), 1.6, water));
  n = min(n, mix(20.0, uMost, uTurn));
  float w = clamp(ws, mix(0.02, 0.35, uTurn), 1.5);
  o = vec4(untone(mix(old, now, w / (n + w))), n + w);
}`;

/* Bloom: a short downsample chain and back up, so the sun, the moon and the
   city lights bleed the way they do through a real lens. */
export const DOWN_FS = /* glsl */ `#version 300 es
precision highp float;
in vec2 vUV;
out vec4 o;
uniform sampler2D uSrc;
uniform vec2 uTexel;
uniform float uFirst;
void main() {
  vec3 c = texture(uSrc, vUV).rgb * 4.0;
  c += texture(uSrc, vUV + uTexel * vec2(-1, -1)).rgb;
  c += texture(uSrc, vUV + uTexel * vec2(1, -1)).rgb;
  c += texture(uSrc, vUV + uTexel * vec2(-1, 1)).rgb;
  c += texture(uSrc, vUV + uTexel * vec2(1, 1)).rgb;
  c /= 8.0;
  if (uFirst > 0.5) {
    float l = max(c.r, max(c.g, c.b));
    /* What bleeds is capped: the sun's disc is ten thousand times brighter
       than a street lamp, and uncapped it spreads into a white disc a fifth
       of the frame wide instead of a glow. */
    c *= smoothstep(1.0, 5.0, l) * min(1.0, 30.0 / max(l, 1e-4));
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
/* The last pass: exposure, the bloom, rain on the glass when it is raining at
   the camera, falling rain or snow, grain, and a dither so the dark gradients of
   a night sky do not band. */
export const FINAL_FS = /* glsl */ `#version 300 es
precision highp float;
in vec2 vUV;
out vec4 o;
uniform sampler2D uScene;
uniform sampler2D uBloom;
uniform float uSharp;      /* more, the fewer rows were drawn (renderer.js) */
uniform float uTime;
uniform vec2 uView;
uniform vec4 uWx;          /* cloud, low, fog, rain mm/h at the camera */
uniform vec4 uWx2;         /* temperature, wind toward, wind speed, humidity */
uniform float uLens;       /* 0 to turn the drops off (reduced motion) */
uniform float uNight;
uniform float uHigh;       /* 0 below ten degrees of sun .. 1 from about thirty */
uniform vec3 uWB;          /* the eye's white balance (scene.js: whiteBalance) */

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

/* A pixel's difference from its four neighbours made a little larger, which
   gives back what gathering many samples into one softens. Judged and clipped
   in brightness as shown, so no edge gets a white line round it. */
float fxL(vec3 c) {
  float l = dot(c, vec3(0.299, 0.587, 0.114));
  return sqrt(l / (1.0 + l));
}
vec3 crisp(vec2 uv) {
  vec2 r = 1.0 / vec2(textureSize(uScene, 0));
  vec3 c = texture(uScene, uv).rgb;
  float l = fxL(c);
  float a = fxL(texture(uScene, uv + vec2(r.x, 0.0)).rgb), b = fxL(texture(uScene, uv - vec2(r.x, 0.0)).rgb);
  float d = fxL(texture(uScene, uv + vec2(0.0, r.y)).rgb), e = fxL(texture(uScene, uv - vec2(0.0, r.y)).rgb);
  float lo = min(l, min(min(a, b), min(d, e))), hi = max(l, max(max(a, b), max(d, e)));
  float s = clamp(l + (l - 0.25 * (a + b + d + e)) * uSharp, lo - 0.15 * (hi - lo), hi + 0.12 * (hi - lo));
  s = clamp(s, 0.0, 0.985);
  /* Back from fxL to light. */
  float s2 = s * s, l2 = min(l * l, 0.9702);
  return c * clamp((s2 / (1.0 - s2)) / max(l2 / (1.0 - l2), 1e-6), 0.5, 1.8);
}

/* Drops on the lens: each a little ball of water that shows the scene
   upside down. Out of focus, as the eye is on the
   town. Most sit still, grow and dry up; a few run. Only in a real downpour: in less they were smudges. Returns where the pixel should look instead (as an offset)
   and how much of it is under water; e is how near a drop's rim it is. */
vec3 bead(vec2 f, float r, inout float e) {
  float l = length(f) / r;
  if (l >= 1.0) return vec3(0.0);
  e = max(e, l * l);
  return vec3(-f / r * (0.5 + 0.5 * l), smoothstep(1.0, 0.45, l));
}
vec3 still(vec2 p, float t, float amount, inout float e) {
  vec2 id = floor(p), f = fract(p) - 0.5;
  vec3 h = hash32(id + 0.5);
  if (h.z > amount) return vec3(0.0);
  float life = fract(t * 0.045 * (0.6 + h.x) + h.y);
  float r = (0.07 + 0.2 * h.x * h.x) * smoothstep(0.0, 0.06, life) * smoothstep(1.0, 0.75, life);
  vec2 c = (h.xy - 0.5) * 0.5;
  f -= c;
  f *= vec2(1.0 + 0.25 * f.y, 1.0 + 0.12 * h.y);
  return r > 0.01 ? bead(f, r, e) : vec3(0.0);
}
vec3 running(vec2 p, float t, float amount, inout float e) {
  vec2 cell = vec2(1.0, 0.22);
  vec2 q = p * cell;
  float col = floor(q.x), hc = hash12(vec2(col, 7.3));
  q.y += t * 0.045 * (0.7 + 0.6 * hc) + hc * 5.0;
  vec2 id = floor(q), f = (fract(q) - 0.5) / cell;
  vec3 h = hash32(id + 3.7);
  if (h.z > amount) return vec3(0.0);
  float ph = fract(t * (0.03 + 0.03 * h.y) + h.x);
  /* It waits, then goes, then waits. */
  float y = (0.42 - 0.84 * (ph + 0.055 * sin(ph * 25.0 + h.y * 6.0))) / cell.y;
  float sway = (h.x - 0.5) * 0.5 + 0.09 * sin(f.y * 1.7 + h.y * 9.0);
  vec2 d = f - vec2(sway, y);
  vec3 o = bead(d * vec2(1.0, d.y > 0.0 ? 0.62 : 0.95), 0.15 + 0.05 * h.y, e);
  /* What it leaves behind breaks up into beads. */
  float up = d.y;
  if (o.z == 0.0 && up > 0.0 && up < 2.6) {
    float k = floor(f.y * 5.0);
    vec2 g = vec2(d.x + 0.05 * (hash12(vec2(k, h.x * 99.0)) - 0.5), (fract(f.y * 5.0) - 0.5) / 5.0);
    o = bead(g, 0.065 * (1.0 - up / 2.6) * (0.5 + 0.5 * hash12(vec2(k, 3.0))), e);
  }
  return o;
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
      sum += smoothstep(0.028 / sqrt(z), 0.0, abs(x)) * smoothstep(0.5, 0.05, abs(f.y)) * step(0.6, h) / z;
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
  float edge = 0.0, pour = wet * smoothstep(1.2, 4.0, uWx.w);
  if (pour > 0.01) {
    vec2 p = uv * vec2(uView.x / uView.y, 1.0);
    vec3 a = running(p * 7.0, uTime, 0.03 + 0.1 * pour, edge);
    if (a.z == 0.0) a = still(p * 11.0 + 4.1, uTime, 0.06 * pour, edge);
    if (a.z == 0.0) a = still(p * 27.0, uTime * 1.3, 0.1 * pour, edge);
    off = a.xy * vec2(uView.y / uView.x, 1.0) * 0.16;
    under = a.z;
  }
  vec3 c = crisp(uv);
  vec3 bl = texture(uBloom, uv).rgb;
  /* Wet air and wet glass: lamps wear a wider halo. */
  c += bl * mix(0.45, 0.62 + 0.5 * wet, uNight);
  if (under > 0.0) {
    vec2 w = clamp(uv + off, 0.002, 0.998);
    vec3 in_ = texture(uScene, w).rgb + texture(uBloom, w).rgb * 0.7;
    in_ = mix(in_, c, 0.35) * (1.1 - 0.16 * edge);
    /* Only what is brighter than behind it: a drop full of dark hill was a
       smudge on the sky. */
    c = mix(c, max(in_, c * 0.96), under * 0.85 * smoothstep(0.0, 0.3, pour));
  }

  /* Thinner against the sky, where a bright streak shows most. */
  float pr = uWx.w <= 0.0 || uLens <= 0.0 ? 0.0 : precip(uv, uTime, snowy) * clamp(uWx.w / 3.0, 0.0, 1.0) * uLens
           * mix(1.0, 0.45, smoothstep(0.45, 0.95, uv.y) * (1.0 - snowy));
  vec3 ambient = texture(uBloom, vec2(0.5, 0.6)).rgb + c * 0.3 + 0.03;
  c += (snowy > 0.5 ? ambient * 1.5 : mix(ambient * 0.5, bl * 2.4 + ambient * 0.3, uNight)) * pr;

  c *= uWB;
  /* Channel by channel a bright amber lamp burns out to white. At night most
     of its hue is kept: the curve takes the strongest channel, and the other
     two follow it. */
  float top = max(c.r, max(c.g, c.b));
  c = mix(aces(c), c / max(top, 1e-6) * aces(vec3(top)), 0.6 * uNight);
  c = pow(c, vec3(1.0 / 2.2));
  /* In the dark the eye sees blue before red (Purkinje): what no lamp
     reaches goes toward navy, and the lamps keep their colour, on the water
     too, where half of it turned them pink. The sky came
     out brown (2026-12-22). */
  float yl = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = mix(c, yl * vec3(0.55, 0.93, 1.95) * 1.12, uNight * 0.8 * (1.0 - smoothstep(0.1, 0.42, yl)) * (1.0 - smoothstep(0.3, 0.65, (c.r - c.b) / max(c.r, 1e-3))));
  /* A grey day is grey all the way down: mountains, city and water came out
     one murk. Under a thick deck by day the midtones are pulled apart a
     little, as a printer grades an overcast photograph; night is left alone. */
  float grade = 0.8 * smoothstep(0.45, 0.9, max(uWx.x, uWx.y)) * (1.0 - uNight);
  grade = min(1.0, grade * (1.0 + 0.5 * clamp(uWx.w, 0.0, 1.0)));
  c = mix(c, c * c * (3.0 - 2.0 * c), max(grade, 0.55 * uHigh));
  c = max(mix(vec3(dot(c, vec3(0.2126, 0.7152, 0.0722))), c, 1.0 + 0.26 * uHigh), 0.0);
  /* A low sun leaves the sky between its yellow horizon and the blue above
     a green-grey, and the water gives it back: it read as a colour error,
     not as winter noon (2026-12-21). A near-grey loses half of a green
     lead, never more, so it cannot turn pink; anything with a colour of its
     own (the hills, the water's blue) keeps it. */
  float gLead = max(c.g - max(c.r, c.b), 0.0) * (1.0 - smoothstep(0.06, 0.2, max(c.r, max(c.g, c.b)) - min(c.r, min(c.g, c.b))));
  c.g -= 0.5 * gLead;
  /* Vignette and grain, slight. */
  vec2 q = uv - 0.5;
  c *= 1.0 - dot(q, q) * 0.35;
  float n = hash12(gl_FragCoord.xy + fract(uTime * 7.0) * 100.0) - 0.5;
  c += n * (1.5 / 255.0 + 0.012 * (1.0 - dot(c, vec3(0.33))));
  o = vec4(c, 1.0);
}`;

/* The buildings' shadows. The height field's shadow (SHADOW_FS) is 25 m a
   cell and has no buildings in it, so at noon every street between the
   blocks was in sun and the town read as boxes on a lit table (2026-12-21).
   The buildings are drawn once more from the key light, depth only, when it
   moves (renderer.js: drawBShadow), and land and buildings look them up. */
export const BSH_VS = COMMON + /* glsl */ `
in vec3 aPos;
uniform mat4 uVP;
void main() {
  float r = length(aPos.xz - uCam.xz);
  vec3 p = aPos;
  p.y -= r * r / (2.0 * 6371e3 / 0.87);
  gl_Position = uVP * vec4(p, 1.0);
}`;

export const BSH_FS = /* glsl */ `#version 300 es
precision mediump float;
void main() {}`;

/* ------------------------------------------------------------------------ */
/* Buildings: OpenStreetMap outlines at the height the laser scan measured.
   Walls carry a grid of windows, one per 2.7 m by 3 m storey; at night a
   share of them is lit, a larger share in the evening than at four in the
   morning. */
export const BUILD_VS = COMMON + /* glsl */ `
in vec3 aPos;
in vec3 aNrm;
in vec3 aUV;      /* along the wall (m), up the wall (m), building id * 8 + part */
in vec4 aDim;     /* scene.js: buildingMesh */
uniform mat4 uVP;
uniform float uMirror;
out vec3 vPos;
out vec3 vN;
out vec2 vUV;
flat out vec2 vId;      /* building, part */
flat out vec4 vBays;    /* bays, storeys, the wall's length and height (m) */
flat out vec2 vKind;    /* the house's kind, 1 under a pitched roof */
void main() {
  float r = length(aPos.xz - uCam.xz);
  vec3 p = aPos;
  p.y -= r * r / (2.0 * 6371e3 / 0.87);
  vPos = p; vN = aNrm; vUV = aUV.xy;
  vId = vec2(floor(aUV.z / 8.0), mod(aUV.z, 8.0));
  vBays = vec4(mod(aDim.xy, 256.0), aDim.zw * 0.01);
  vKind = floor(aDim.xy / 256.0);
  if (uMirror > 0.5) p.y = -p.y;
  gl_Position = uVP * vec4(p, 1.0);
}`;

/* The light in a room: amber lamps, warm white, now and then the cool white
   of an office or the blue of a screen. A block leans one way (b), as whole
   floors of offices do. */
const ROOM = `
vec3 roomLight(float h, float b) {
  h = fract(h * 7.13);
  vec3 warm = mix(vec3(1.0, 0.36, 0.08), vec3(1.0, 0.62, 0.27), h);
  vec3 cool = mix(vec3(1.0, 0.84, 0.62), vec3(0.72, 0.86, 1.0), h * h);
  return h > 0.965 ? vec3(0.32, 0.5, 1.0) : mix(warm, cool, step(0.8, b) * 0.85 + step(0.85, h) * (1.0 - step(0.8, b)) * 0.7);
}
`;

export const BUILD_FS = COMMON + LIGHT + BSH + ROOM + /* glsl */ `
in vec3 vPos;
in vec3 vN;
in vec2 vUV;
flat in vec2 vId;
flat in vec4 vBays;
flat in vec2 vKind;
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

/* How much of a pixel w wide, centred on x, lies between a and b: what a
   frame or a cornice thinner than a pixel should weigh in it. */
float span(float x, float w, float a, float b) {
  return clamp((min(x + w * 0.5, b) - max(x - w * 0.5, a)) / w, 0.0, 1.0);
}

void main() {
  if (uMirror > 0.5 && vPos.y < 0.0) discard;
  vec3 n = normalize(vN);
  float id = vId.x, part = vId.y, kind = vKind.x;
  /* A long front is several houses side by side, or built in stages: every
     twenty metres or so it takes another paint, or another shade of it. */
  float bay = floor((vUV.x - 0.7) * vBays.x / max(vBays.z - 1.4, 0.1)), each = max(3.0, floor(20.0 * vBays.x / max(vBays.z, 1.0)));
  float sec = part < 0.5 && vBays.z > 30.0 ? floor(clamp(bay, 0.0, vBays.x - 1.0) / each) : 0.0;
  float h = hash12(vec2(id + (kind < 1.5 ? sec * 7.3 : 0.0), 3.7));
  float h2 = hash12(vec2(id, 9.1));
  float dist = length(vPos - uCam);
  vec2 px = max(fwidth(vUV), vec2(1e-3)) * 0.8;    /* metres of wall to a pixel */

  /* Bergen's palette. Timber: white, cream, ochre, oxblood, grey. The older
     blocks: plaster in cream, sand, rose and pale grey, some brick. The
     newer: white, greys, brick. */
  vec3 wall;
  if (kind < 0.5)
    wall = h < 0.42 ? vec3(0.52, 0.51, 0.48) : h < 0.56 ? vec3(0.50, 0.43, 0.31) : h < 0.68 ? vec3(0.47, 0.30, 0.11)
         : h < 0.82 ? vec3(0.29, 0.085, 0.055) : h < 0.92 ? vec3(0.27, 0.29, 0.30) : vec3(0.2, 0.26, 0.24);
  else if (kind < 1.5)
    wall = h < 0.26 ? vec3(0.48, 0.44, 0.35) : h < 0.46 ? vec3(0.46, 0.36, 0.22) : h < 0.6 ? vec3(0.45, 0.36, 0.28)
         : h < 0.8 ? vec3(0.42, 0.41, 0.39) : vec3(0.23, 0.115, 0.085);
  else if (kind < 3.5)
    wall = h < 0.36 ? vec3(0.49, 0.475, 0.44) : h < 0.5 ? vec3(0.31, 0.305, 0.3) : h < 0.62 ? vec3(0.44, 0.34, 0.2) : h < 0.78 ? vec3(0.19, 0.1, 0.078)
         : h < 0.9 ? vec3(0.36, 0.3, 0.22) : vec3(0.13, 0.135, 0.14);
  else
    wall = h < 0.35 ? vec3(0.4, 0.4, 0.39) : h < 0.6 ? vec3(0.2, 0.08, 0.06) : h < 0.8 ? vec3(0.2, 0.2, 0.205) : vec3(0.42, 0.37, 0.28);
  /* A long office block was built in stages: every so often one in pale render. */
  float stage = hash12(vec2(sec + 2.0, id * 1.7));
  if (kind > 1.5 && kind < 3.5 && vBays.z > 45.0 && part < 0.5 && stage > 0.58) wall = mix(vec3(0.44, 0.43, 0.4), vec3(0.4, 0.34, 0.25), step(0.8, stage));
  /* A drawn-in top floor is zinc and glass. */
  if (kind > 1.5 && kind < 2.5 && part < 0.5 && vBays.y < 1.5) wall = vec3(0.13, 0.135, 0.145);
  wall *= 0.86 + 0.24 * h2;
  wall *= 0.87 + 0.26 * hash12(vec2(sec, id + 0.5));
  /* Painted timber weathers: at full strength the colours read as a model
     of a city rather than the city. */
  wall = mix(vec3(dot(wall, vec3(0.2126, 0.7152, 0.0722))), wall, 0.78);
  vec3 alb = wall;
  float emit = 0.0, glass = 0.0, ao = 1.0;
  vec2 pane = vec2(0.0);

  if (part < 0.5 && vBays.x > 0.5) {
    /* The wall: whole bays and whole storeys, fitted to it. In metres from
       the bay's middle and the storey's floor. */
    vec2 cell = vec2((vUV.x - 0.7) * vBays.x / (vBays.z - 1.4), (vUV.y - 0.5) * vBays.y / (vBays.w - 1.0));
    vec2 size = vec2((vBays.z - 1.4) / vBays.x, (vBays.w - 1.0) / vBays.y);
    pane = floor(cell);
    float in01 = step(0.0, cell.x) * step(cell.x, vBays.x) * step(0.0, cell.y) * step(cell.y, vBays.y);
    vec2 q = vec2((fract(cell.x) - 0.5) * size.x, fract(cell.y) * size.y);
    float ground = 1.0 - step(1.0, cell.y), r = hash12(pane + id * 5.7);
    /* Half the width of the opening, its sill and its head. */
    vec3 w = kind < 0.5 ? vec3(0.62, 0.85, 2.3) : kind < 1.5 ? vec3(0.66, 0.8, 2.75)
           : kind < 2.5 ? vec3(size.x * 0.5 - 0.09, 0.95, 2.7) : kind < 3.5 ? vec3(0.95, 0.75, 2.35) : vec3(0.8, 1.6, 2.7);
    w.z = min(w.z, size.y - 0.3);
    float shop = kind > 0.5 && kind < 2.5 && h2 > 0.35 && vBays.y > 1.5 ? ground : 0.0;
    if (shop > 0.5) w = vec3(size.x * 0.5 - 0.28, 0.45, min(2.9, size.y - 0.45));
    if (kind > 3.5) in01 *= step(0.55, r);
    float edge = kind < 1.5 ? 0.13 : 0.07;
    float hole = span(q.x, px.x, -w.x, w.x) * span(q.y, px.y, w.y, w.z) * in01;
    float inner = span(q.x, px.x, -w.x + edge, w.x - edge) * span(q.y, px.y, w.y + edge, w.z - edge) * in01;
    /* A post down the middle and, in the old houses, a bar across. */
    float bars = kind > 1.5 && kind < 2.5 ? 0.0 : span(q.x, px.x, -0.05, 0.05);
    if (kind < 1.5) bars = max(bars, span(q.y, px.y, mix(w.y, w.z, 0.68) - 0.045, mix(w.y, w.z, 0.68) + 0.045));
    glass = inner * (1.0 - bars * 0.9);
    vec3 frame = kind < 1.5 && h2 > 0.12 ? vec3(0.5, 0.49, 0.47) : kind > 2.5 ? vec3(0.42) : vec3(0.1);

    float top = vBays.w;
    if (kind < 0.5) {
      /* Corner boards, painted as the frames. */
      alb = mix(alb, frame, 0.85 * max(span(vUV.x, px.x, 0.0, 0.2), span(vUV.x, px.x, vBays.z - 0.2, vBays.z)));
    } else if (kind < 1.5) {
      /* A ground floor in darker stone, a band over it, and a cornice with
         its own shadow. */
      alb *= mix(1.0, 0.8, ground * step(1.5, vBays.y));
      float line = 0.5 + size.y;
      alb = mix(alb, wall * 1.22, span(vUV.y, px.y, line - 0.05, line + 0.25) * step(1.5, vBays.y));
      alb = mix(alb, wall * 1.25, span(vUV.y, px.y, top - 0.45, top));
      alb *= 1.0 - 0.45 * span(vUV.y, px.y, top - 0.85, top - 0.45);
      /* Under each window a sill. */
      alb = mix(alb, wall * 1.25, span(q.x, px.x, -w.x - 0.12, w.x + 0.12) * span(q.y, px.y, w.y - 0.14, w.y) * in01);
    } else if (kind < 2.5) {
      /* Slabs between the bands of glass, with a joint in each. */
      alb *= 1.0 - 0.3 * span(abs(q.x), px.x, size.x * 0.5 - 0.05, size.x * 0.5);
    } else if (kind < 3.5) {
      alb *= 1.0 - 0.18 * span(q.y, px.y, 0.0, 0.12);
    }
    alb = mix(alb, frame, max(hole - glass, 0.0));
    /* Flats have a balcony at every other bay: a white front before the
       door, the shade of the slab above over it. */
    if (kind > 2.5 && kind < 3.5) {
      float on = step(0.5, fract((pane.x + floor(h * 7.0)) * 0.5)) * step(0.5, cell.y) * in01 * step(3.5, vBays.z);
      float wide = span(q.x, px.x, -size.x * 0.44, size.x * 0.44);
      alb *= 1.0 - 0.5 * on * wide * span(q.y, px.y, 1.05, size.y);
      float front = on * wide * span(q.y, px.y, -0.15, 1.05);
      alb = mix(alb, h2 < 0.6 ? vec3(0.46) : wall * 0.6 + 0.12, front);
      glass *= 1.0 - front;
    }
    if (shop > 0.5) {
      /* The sign over a shop, or its awning. */
      vec3 sign = r > 0.7 ? vec3(0.32, 0.07, 0.05) : r > 0.5 ? vec3(0.06, 0.12, 0.1) : vec3(0.07);
      alb = mix(alb, sign, span(q.x, px.x, -w.x, w.x) * span(q.y, px.y, w.z, w.z + 0.35) * in01 * step(0.3, r));
    }
    /* Where one house or stage meets the next, a gap with its downpipe. */
    float joint = step(30.0, vBays.z) * step(0.5, pane.x) * step(mod(pane.x, each), 0.5) * step(pane.x, vBays.x - 1.5);
    alb *= 1.0 - 0.55 * joint * span(q.x, px.x, -size.x * 0.5, -size.x * 0.5 + 0.35);
    if (kind > 3.5) {
      /* A shed is boarded upright, with big doors at the ground. */
      alb *= mix(1.0, 0.86 + 0.28 * hash12(vec2(floor(vUV.x / 0.6), id)), step(px.x, 0.8));
      alb = mix(alb, h2 < 0.5 ? vec3(0.4, 0.39, 0.37) : vec3(0.07, 0.085, 0.08), span(q.x, px.x, -1.4, 1.4) * span(vUV.y, px.y, 0.0, min(3.1, vBays.w - 0.7)) * step(0.6, r) * in01);
    }
    /* Where a window is smaller than a pixel, the average of all that. */
    float fw = max(fwidth(cell.x), fwidth(cell.y)), far = smoothstep(0.35, 1.0, fw);
    glass = mix(glass, clamp(2.0 * w.x * (w.z - w.y) / (size.x * size.y), 0.0, 1.0) * 0.72 * (kind > 3.5 ? 0.45 : 1.0), far);
    float on = step(hash12(pane + id * 1.37), uLit);
    emit = glass * on * (1.0 - smoothstep(0.25, 0.5, fw));    /* far off, the window points carry the light (WIN_VS) */
    /* Weather on the walls: faint streaks down them. */
    alb *= mix(0.93 + 0.14 * vnoise(vec2(vUV.x * 0.8, id * 37.0)), 1.0, far);
  } else if (part > 5.5 && part < 6.5) {
    /* A dormer: a white front with one window in it. */
    glass = span(vUV.x, px.x, 0.42, 1.48) * span(vUV.y, px.y, 0.3, vBays.w - 0.32);
    alb = mix(vec3(0.46, 0.455, 0.44), vec3(0.4), glass);
    emit = glass * step(hash12(vec2(id, floor(vPos.x))), uLit);
  }
  if (part < 0.5) {
    /* The eaves' shade on the wall under them. */
    if (vKind.y > 0.5) alb *= 1.0 - 0.42 * span(vUV.y, px.y, vBays.w - 0.75, vBays.w);
    /* Where a block meets the ground it darkens: plinth stone, the street's
       shade, grime splashed up. On a quay its foot is the quay's stone, so
       no pale wall stands straight in the water. Heights here are above the
       sea, the earth's curve (BUILD_VS) undone. */
    alb = mix(alb, vec3(0.12, 0.118, 0.112), 0.75 * span(vUV.y, px.y, -9.0, 0.45));
    vec2 dc = vPos.xz - uCam.xz;
    float y0 = vPos.y + dot(dc, dc) / (2.0 * 6371e3 / 0.87);
    float foot = smoothstep(1.4, 2.4, y0);
    alb = mix(vec3(0.065, 0.066, 0.064), alb, foot);
    glass *= foot; emit *= foot;
    /* And it sees more of the sky the higher up it is. */
    ao = mix(0.45, 1.0, smoothstep(0.0, 8.0, vUV.y)) * mix(0.86, 1.0, clamp(vUV.y / max(vBays.w, 1.0), 0.0, 1.0));
  } else if (part < 1.5) {
    /* A pitched roof is slate or black-painted steel, red tile, or grey; its
       courses and the years show as faint bands and stains. */
    alb = h2 < 0.48 ? vec3(0.07, 0.072, 0.08) : h2 < 0.8 ? vec3(0.17, 0.074, 0.05) : vec3(0.14, 0.142, 0.15);
    alb *= 0.84 + 0.32 * vnoise(vec2(vUV.x * 0.5 + id, vUV.y * 9.0));
    alb *= 1.0 - 0.25 * smoothstep(0.93, 1.0, vUV.y);
  } else if (part < 2.5) {
    /* A flat one is felt, gravel or, on a few, sedum. */
    alb = h2 < 0.5 ? vec3(0.075, 0.077, 0.082) : h2 < 0.9 ? vec3(0.15, 0.147, 0.14) : vec3(0.085, 0.095, 0.04);
    alb *= 0.8 + 0.4 * vnoise(vPos.xz * 0.21 + id);
  } else if (part < 3.5) {
    alb = kind > 0.5 ? wall * 0.8 + 0.06 : h2 > 0.12 ? vec3(0.44, 0.435, 0.42) : vec3(0.12);
  } else if (part < 4.5) {
    alb = h2 < 0.6 ? vec3(0.22, 0.1, 0.07) : vec3(0.2, 0.195, 0.19);
  } else if (part < 5.5) {
    alb = h2 < 0.5 ? vec3(0.28, 0.285, 0.29) : vec3(0.17, 0.172, 0.18);
  }
  if (part > 6.5) {
    /* The quay and its boats (scene.js: SHORE). */
    float m = floor(vUV.x + 0.5);
    alb = m < 0.5 ? vec3(0.17, 0.165, 0.155) : m < 1.5 ? vec3(0.27, 0.262, 0.245) : m < 2.5 ? vec3(0.62, 0.62, 0.6) : m < 3.5 ? vec3(0.085, 0.048, 0.028)
        : m < 4.5 ? vec3(0.025, 0.045, 0.09) : m < 5.5 ? vec3(0.03, 0.036, 0.042) : m < 6.5 ? vec3(0.42, 0.4, 0.36) : vec3(0.3, 0.05, 0.035);
    if (m < 0.5) {
      /* Coursed stone with a pale kerb, dark and green where the tide wets it. */
      alb *= 0.72 + 0.56 * vnoise(vec2(vUV.y * 0.7, floor(vPos.y / 0.6) * 5.3));
      alb = mix(alb, vec3(0.33, 0.325, 0.31), smoothstep(1.35, 1.5, vPos.y));
      alb = mix(alb, vec3(0.045, 0.05, 0.036), smoothstep(0.75, 0.25, vPos.y));
      /* Tyres hung out for the boats. */
      alb *= 1.0 - 0.7 * step(abs(fract(vUV.y / 6.0) - 0.5) * 6.0, 0.42) * step(0.45, vPos.y) * step(vPos.y, 1.3);
    }
    if (m > 1.5 && m < 4.5) alb = mix(vec3(0.09, 0.03, 0.022), alb, smoothstep(0.1, 0.22, vPos.y));
  }
  if (n.y > 0.5) {
    float snow = smoothstep(uSnowLine - 40.0, uSnowLine + 60.0, vPos.y + 40.0 * h2);
    alb = mix(alb, vec3(0.75, 0.77, 0.8), snow);
  }
  /* From across the fjord a house is a few pixels, and near-white walls beside
     black panes and red tiles were a restless field of small boxes. The pale
     walls come down toward the others, the tiles are less red and the panes less
     black. The dark roofs stay: they are what gives the town its lines, and
     lifted too it was all milk. In full only in the sun; a grey day has no glare to
     take down, and the town went dim (2026-12-22). */
  float over = smoothstep(700.0, 1700.0, dist) * step(part, 6.5), lum = dot(alb, vec3(0.2126, 0.7152, 0.0722));
  alb = mix(alb, mix(vec3(lum), alb, part > 0.5 && part < 1.5 ? 0.62 : 0.88) * pow(0.2 / max(lum, 0.2), 0.24 + 0.38 * smoothstep(0.2, 0.5, uSunDir.y) * (1.0 - 0.9 * max(uWx.x, uWx.y))) * vec3(1.03, 1.0, 0.95), over);
  alb = mix(alb, mix(vec3(0.025, 0.028, 0.032), alb, 0.3 * over), glass);

  float sh = texture(uShadow, gridUV(vPos.xz)).r * bShade(vPos, n);
  vec3 rn = rainTo(vPos);
  if (uRain.x > 0.0) sh *= rainShade(rn.y);
  /* Far off, where a house is a pixel or two, its white wall and dark roof
     took turns from one pixel to the next and the far suburbs were a
     speckle of white dots, read as noise (2026-12-21). There a building
     goes toward the town's own grey and is lit more as the ground is, so
     the settlement reads as a tone on the slope, as it does to the eye. By
     distance: by the size of a pixel on the face, every flat roof seen
     edge-on was far off too, and came out white (2026-12-22). */
  float far = smoothstep(1700.0, 5000.0, dist);
  /* A mile off the big pale blocks were the brightest thing in the town: each
     gets a tone of its own. */
  if (part < 0.5) alb *= mix(1.0, 0.55 + 0.42 * hash12(vec2(id, 33.0)), smoothstep(1900.0, 3000.0, dist) * step(0.5, kind));
  alb = mix(alb, vec3(0.24, 0.235, 0.22) * mix(0.8, 1.05, h2), far * 0.6);
  sh = mix(sh, 1.0, far * 0.4);
  ao = mix(ao, 1.0, far);
  cloudSun(vPos);
  vec3 col = shade(alb, normalize(mix(n, vec3(0.0, 1.0, 0.0), far * 0.5)), ao, sh);
  /* Under a deck every wall saw the same sky, so a block's faces came out
     one flat tone and the city read as white boxes. Even through cloud the
     sky is brighter toward the sun, and a wall facing that way gets more. */
  if (n.y < 0.5) col *= 1.0 + 0.2 * dot(normalize(n.xz + 1e-5), normalize(uSunDir.xz + vec2(1e-4, 0.0)));
  /* The walls that face the fjord have their backs to the noon sun and see a
     street in full light: a little of its warmth, or the town goes mauve. */
  float noon = smoothstep(0.25, 0.7, uSunDir.y) * (1.0 - 0.8 * max(uWx.x, uWx.y));
  if (n.y < 0.5) col *= mix(vec3(1.0), vec3(1.1, 1.03, 0.9), noon);
  /* The front row sees the bright fjord and its own sunlit quay as well. */
  if (n.y < 0.5) col *= 1.0 + 0.2 * noon * (1.0 - smoothstep(1500.0, 2100.0, dist)) * (1.0 - smoothstep(12.0, 34.0, vPos.y));
  if (glass > 0.01) {
    /* A pane gives back the sky it faces, no two hung quite alike; some have
       a curtain or a blind behind them. */
    float t = hash12(pane + id * 3.3);
    vec3 v = (vPos - uCam) / dist, r = reflect(v, normalize(n + vec3(0.0, (t - 0.35) * 0.16, 0.0)));
    r.y = max(r.y, 0.03);
    vec3 sky = mix(skyLUT(normalize(r)), deckLight(), clamp(max(uWx.x, uWx.y), 0.0, 1.0));
    float c = 1.0 - max(dot(-v, n), 0.0);
    col += sky * glass * (0.1 + 0.6 * c * c * c * c + 0.16 * t * t) * (0.35 + 0.65 * ao) * (1.0 - 0.6 * far);
  }
  vec3 lamp = roomLight(hash12(pane + id * 1.3), hash12(vec2(id, 21.7)));
  col += lamp * emit * 1.9e-4 * uWinGain * mix(0.25, 2.0, pow(hash12(pane + id * 2.71), 2.0));
  col = fogged(col, vPos, rn);
  o = vec4(col, 1.0);
}`;

/* ------------------------------------------------------------------------ */
/* The trees the laser scan found near the town (tools/bake_trees.py): each an
   upright sheet turned to the camera, with a crown painted on it as if it
   were round. Broad-leaved ones are bare in winter; one in five is a spruce. */
export const TREE_VS = COMMON + /* glsl */ `
in vec4 aPos;      /* foot, height */
uniform mat4 uVP;
uniform float uMirror;
out vec2 vQ;
out vec3 vPos;
flat out vec4 vTree;   /* seed, spruce, half its width, height */
flat out vec3 vMid;
void main() {
  float seed = hash12(aPos.xz * 0.37), spruce = step(0.5 + 0.42 * vnoise(aPos.xz / 70.0), hash12(aPos.zx * 0.71 + 3.0));
  vec2 to = uCam.xz - aPos.xz;
  float r = length(to), wide = aPos.w * mix(0.24 + 0.24 * fract(seed * 5.3), 0.15 + 0.08 * seed, spruce);   /* half of it: a crown is about as wide as two thirds of its height */
  if (uMirror > 0.5) wide *= 1.5;   /* only the scan's own trees are drawn there (treePoints): blurred, they close the wood alone */
  vec2 side = vec2(-to.y, to.x) / r;
  vQ = vec2(float(gl_VertexID & 1), float(gl_VertexID >> 1)) * 2.0 - 1.0;
  vec3 p = vec3(aPos.x, aPos.y, aPos.z);
  vMid = p + vec3(0.0, aPos.w * 0.6, 0.0);
  p.xz += side * vQ.x * wide;
  p.y += (vQ.y * 0.5 + 0.5) * aPos.w - r * r / (2.0 * 6371e3 / 0.87);
  vPos = p;
  vTree = vec4(seed, spruce, wide, aPos.w);
  if (uMirror > 0.5) p.y = -p.y;
  gl_Position = uVP * vec4(p, 1.0);
}`;

export const TREE_FS = COMMON + LIGHT + BSH + /* glsl */ `
in vec2 vQ;
in vec3 vPos;
flat in vec4 vTree;
flat in vec3 vMid;
out vec4 o;
uniform sampler2D uShadow;
uniform float uMirror;
uniform float uSeason;
void main() {
  if (uMirror > 0.5 && vPos.y < 0.0) discard;
  float seed = vTree.x;
  vec2 q = vec2(vQ.x, (vQ.y - 0.05) / 0.95), m = vQ * vTree.zw * vec2(1.0, 0.5);
  float a = vnoise(m * 0.75 + seed * 91.0), b = vnoise(m * 1.9 + seed * 47.0);
  float c = vnoise(m * 4.3 + seed * 13.0);
  float lump = a * 0.5 + b * 0.32 + c * 0.18, green = smoothstep(0.08, 0.45, uSeason), leafy = max(green, vTree.y), k, e;
  if (vTree.y > 0.5) {
    /* A cone in tiers. */
    float w = (1.0 - vQ.y) * 0.5;
    e = w * (0.86 + 0.3 * fract(vQ.y * 3.5 + seed)) + (b - 0.5) * 0.2 - abs(vQ.x);
    k = abs(vQ.x) / max(w, 0.05);
  } else {
    /* No two crowns alike: some are egg-shaped, some lean, some spread. */
    q.x += (q.y * 0.5 + 0.3) * (fract(seed * 23.0) - 0.5) * 0.35;
    q.x *= 1.0 + (q.y + 0.2) * (fract(seed * 11.0) - 0.35) * 0.6;
    float r = length(q);
    e = 0.62 + 0.62 * lump - r;
    k = r;
    /* Bare in winter: twigs with sky between them. */
    if (e < 0.0 && !(abs(vQ.x) < 0.06 && vQ.y < 0.0)) discard;
    if (b < mix(0.5, 0.12, leafy) * k) discard;
    e = 1.0;
  }
  if (e < 0.0) discard;
  vec3 back = normalize(vec3(uCam.x - vMid.x, 0.0, uCam.z - vMid.z)), side = vec3(-back.z, 0.0, back.x);
  k = min(k, 0.97);
  vec3 n = normalize(side * (vQ.x + (a - 0.5) * 1.1) + vec3(0.0, 1.0, 0.0) * (q.y * 0.8 + 0.3 + (b - 0.5) * 0.9 + (c - 0.5) * 0.9) + back * sqrt(1.0 - k * k));
  /* Birch is light and yellowish, oak and elm dark, willow greyer. */
  float sort_ = fract(seed * 7.7);
  vec3 leaf = sort_ < 0.4 ? vec3(0.04, 0.056, 0.022) : sort_ < 0.75 ? vec3(0.062, 0.076, 0.028) : sort_ < 0.92 ? vec3(0.094, 0.098, 0.036) : vec3(0.07, 0.08, 0.05);
  leaf = mix(leaf, vec3(0.062, 0.074, 0.028), 0.35) * (0.88 + 0.24 * fract(seed * 3.1));
  vec3 alb = mix(mix(vec3(0.06, 0.05, 0.04), leaf, green), vec3(0.022, 0.036, 0.018), vTree.y);
  alb *= 0.65 + 0.7 * lump;
  float ao = clamp(0.3 + 0.5 * (vQ.y * 0.5 + 0.5) + 0.4 * (lump - 0.3), 0.1, 1.0);
  float sh = texture(uShadow, gridUV(vMid.xz)).r * bShade(vec3(vPos.x, max(vPos.y, vMid.y - vTree.w * 0.2), vPos.z) + back * 1.5, n);
  vec3 rn = rainTo(vPos);
  if (uRain.x > 0.0) sh *= rainShade(rn.y);
  cloudSun(vMid);
  vec3 col = shade(alb, n, ao, sh * (0.5 + 0.5 * ao));
  /* With the sun behind them leaves let some of it through, yellower than
     they send it back: without that the wood on Nordnes was a black lump at
     every forenoon (2026-12-22). */
  col += alb * vec3(1.25, 1.35, 0.55) / PI * uSunCol * max(dot(-back, uSunDir) + 0.25, 0.0) * 0.27 * green * (1.0 - vTree.y) * (0.35 + 0.65 * lump) * ao
       * texture(uShadow, gridUV(vMid.xz)).r * (gSun < 0.0 ? 1.0 - 0.88 * max(uWx.x, uWx.y) : gSun);
  o = vec4(fogged(col, vPos, rn), 1.0);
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
uniform vec2 uCut;         /* after a leap in time: the share of the way to go this frame, brighter and darker; 0 when there was none */
void main() {
  vec2 m = textureLod(uLum, vec2(0.5), uLevel).rg;
  float logLum = m.x / max(m.y, 1e-6);
  float target = clamp(uEx.y - logLum / log(10.0), uEx.x - uEx.z, uEx.x + uEx.z);
  /* x: the exposure; y: how bright the frame came out with it. */
  vec2 prev = texelFetch(uPrev, ivec2(0), 0).rg;
  float lum = logLum / log(10.0), e = mix(prev.x, target, uEx.w);
  /* The time control can bring noon to a picture exposed for midnight, some
     five thousand times too bright: the frame was white until the exposure
     had come down (2026-12-22). What eases then is what is seen, not the
     exposure: from the brightness of the last frame to that of the new
     light, never past it. */
  if (uCut.x > 0.0) {
    float to = target + lum;
    e = mix(prev.y, to, to > prev.y ? uCut.x : uCut.y) - lum;
  }
  o = vec4(e, e + lum, 0.0, 1.0);
}`;

/* ------------------------------------------------------------------------ */
/* Lit windows as points. At a kilometre a window is smaller than a pixel, so
   drawn as part of a wall it averages into a glowing facade, which is not
   what a city at night looks like. As a point it keeps its brightness and
   gives up its size: the sprite carries the window's light spread over the
   pixels it covers, which is how a camera sees it too. */
export const WIN_VS = COMMON + ROOM + /* glsl */ `
in vec3 aPos;
in vec3 aNrm;      /* normal x, normal z, seed */
uniform mat4 uVP;
uniform float uMirror;
uniform float uLit;
uniform float uWinGain;
uniform float uPxAngle;   /* radians per framebuffer pixel */
/* Over ruffled water a lamp is a column of light, however hard it blows; spread
   as thin as the blur spreads it, it was lost, and a wet night's fjord was a
   black hole. So in the mirror the lamps themselves shine stronger (uColumn,
   renderer.js: columnGain), all but those high on the hillsides, whose light lies
   near by, where it was one stain. The water used to pick out what stood over
   the sky in the blurred mirror and multiply that by up to 27: whatever was
   near the limit came and went, whole columns at a time (2026-12-22). */
uniform float uColumn;
float column(vec3 p, float d) { return uMirror > 0.5 ? mix(1.0, uColumn, smoothstep(0.12, 0.03, (p.y - uCam.y) / d)) : 1.0; }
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
  /* A little nearer than its wall, or the wall's own corners cut the glow. */
  p += toCam / d * (3.0 + d * 0.002);
  p.y -= r * r / (2.0 * 6371e3 / 0.87);
  if (uMirror > 0.5) p.y = -p.y;
  gl_Position = uVP * vec4(p, 1.0);
  /* Window 1.2 x 1.5 m, seen at an angle, over a sprite of s x s pixels. */
  float wpx = sqrt(1.8 * facing) / (d * uPxAngle);
  /* Never under three pixels, though the light it carries is a window's:
     on one or two it had no room to be round, and the town was a field of
     hard square dots (2026-12-22). */
  float s = max(uMirror > 0.5 ? 2.8 : 3.4, wpx + 1.8);   /* the mirror has half the rows */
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
  vI = on * hand * min(1.0, wpx * wpx / (s0 * s0) * 5.2) * 3.6e-4 * uWinGain * room
     * (fogT + 0.35 * (1.0 - fogT)) / (grow * grow) * column(aPos, d);
  /* The dim ones are the warm ones: a lamp in a corner, not a ceiling. */
  vCol = roomLight(seed, fract(seed * 91.7));
  /* Rain takes some of its light and leaves it a point. */
  if (uRain.x > 0.0 && vI > 0.0) vI *= exp(-0.8 * rainAlong(-toCam / d, d).x * uRain.z);
  if (on < 0.5) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
}`;

export const WIN_FS = /* glsl */ `#version 300 es
precision highp float;
in float vI;
in vec3 vCol;
out vec4 o;
void main() {
  vec2 q = gl_PointCoord * 2.0 - 1.0;
  float r2 = dot(q, q);
  if (r2 > 1.0) discard;
  o = vec4(vCol * vI * (exp(-r2 * 4.5) - 0.0111), 1.0);
}`;

/* ------------------------------------------------------------------------ */
/* Points of light that are not windows: the calendar's decorations and the
   fireworks. Like the windows they are smaller than a pixel at this range,
   so each is a sprite of three or four pixels carrying the light the point would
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

uniform float uColumn;   /* as in WIN_VS */
float column(vec3 p, float d) { return uMirror > 0.5 ? mix(1.0, uColumn, smoothstep(0.12, 0.03, (p.y - uCam.y) / d)) : 1.0; }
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
  /* Fog and rain dim a lamp and spread it, as they do the windows (WIN_VS). */
  float fogT = uWx.z > 0.0 ? exp(-fogWalk((p - uCam) / d, d).x) : 1.0;
  if (uRain.x > 0.0) fogT *= exp(-rainAlong((p - uCam) / d, d).x * uRain.z);
  size = (uMirror > 0.5 ? 2.8 : 3.6) * (2.0 - fogT);
  return flux * column(p, d) * air(p) * (fogT + 0.35 * (1.0 - fogT)) * 6.5e-4 * uWinGain / (d * d * uPxAngle * uPxAngle * size * size);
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
  gl_PointSize = size * 2.2;   /* room for the glow round it (LAMP_FS) */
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

/* A street lamp: the point itself as in GLOW_FS, and round it a faint glow, the
   road and the leaves it lights. A bare point was a bead on a string. */
export const LAMP_FS = /* glsl */ `#version 300 es
precision highp float;
in vec3 vCol;
out vec4 o;
void main() {
  vec2 q = gl_PointCoord * 2.0 - 1.0;
  float r2 = dot(q, q);
  if (r2 > 1.0) discard;
  o = vec4(vCol * (exp(-r2 * 24.0) * 3.4 + 0.2 * (exp(-r2 * 4.0) - 0.0183)), 1.0);
}`;
export const GLOW_FS = /* glsl */ `#version 300 es
precision highp float;
in vec3 vCol;
out vec4 o;
void main() {
  vec2 q = gl_PointCoord * 2.0 - 1.0;
  float r2 = dot(q, q);
  if (r2 > 1.0) discard;
  o = vec4(vCol * (exp(-r2 * 5.0) - 0.0067) * 3.6, 1.0);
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
  o = vec4(fogged(col, vPos, rainTo(vPos)), 1.0);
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
  /* Only the lower half of the letters comes back, fading upward: the whole
     name upside down read as a trick, three reviews running (2026-12-21). */
  float a = texture(uName, vUV).a * smoothstep(0.5, 0.92, vUV.y);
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
  o = vec4(fogged(shade(alb, n, 1.0, sh), vPos, rainTo(vPos)), 1.0);
}`;
