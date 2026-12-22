/* The equaliser: ten peaking filters, their true combined curve, and the
   spectrum of what is playing behind it. The music is made here, note by
   note, wide enough to hear every band do its work. Silent until asked. */
const F = [32, 64, 125, 250, 500, 1000, 2000, 4000, 8000, 16000], Q = 1.1, TOP = 12, LO = 24, HI = 20000;
const PRE = [["Flat", "Flat", [0, 0, 0, 0, 0, 0, 0, 0, 0, 0]], ["Bass", "Bass", [6, 7, 5, 2, 0, -1, 0, 0, 1, 1]], ["Stemme", "Voice", [-6, -4, -2, 0, 2, 4, 4, 2, 0, -2]], ["Luft", "Air", [0, 0, -1, -1, 0, 0, 1, 3, 6, 7]]];
let ctx = null;

/* A peaking filter's gain in dB, by the formula the browser's own filter uses. */
const peak = (f, f0, g, sr = 48000) => { const A = 10 ** (g / 40), w = 2 * Math.PI * f0 / sr, a = Math.sin(w) / (2 * Q), c = Math.cos(w), W = 2 * Math.PI * f / sr, C = Math.cos(W), S = Math.sin(W), C2 = Math.cos(2 * W), S2 = Math.sin(2 * W); const m = (b0, b1, b2) => (b0 + b1 * C + b2 * C2) ** 2 + (b1 * S + b2 * S2) ** 2; return 10 * Math.log10(m(1 + a * A, -2 * c, 1 - a * A) / m(1 + a / A, -2 * c, 1 - a / A)); };

export function equaliser(el, skin, t, touch) {
  el.innerHTML = `<div class="eq-top"><button type="button" class="eq-play" aria-pressed="false"></button><span class="eq-pre"></span></div><div class="eq-pad"><canvas aria-hidden="true"></canvas>${F.map((f, i) => `<i role="slider" tabindex="0" data-i="${i}" aria-valuemin="-${TOP}" aria-valuemax="${TOP}" aria-label="${f < 1000 ? f + " Hz" : f / 1000 + " kHz"}"></i>`).join("")}</div>`;
  const $ = (s) => el.querySelector(s), pad = $(".eq-pad"), cv = $("canvas"), x = cv.getContext("2d"), dots = [...el.querySelectorAll("[role=slider]")], btn = $(".eq-play");
  const g = F.map(() => 0), goal = PRE[1][2].slice(); let on = false, id = 0, col = {}, nodes = null, timer = 0, bins = null, fall = null;
  const X = (f, w) => Math.log(f / LO) / Math.log(HI / LO) * w, Y = (d, h) => h / 2 - d / (TOP * 1.25) * h / 2;
  const label = () => { btn.textContent = on ? t("Stopp", "Stop") : t("Spill av", "Play"); btn.setAttribute("aria-pressed", on); $(".eq-pre").innerHTML = PRE.map((p, i) => `<button type="button" data-p="${i}">${t(p[0], p[1])}</button>`).join(""); };
  const tint = () => { const c = getComputedStyle(skin); for (const n of ["hi", "lo", "text", "say"]) col[n] = c.getPropertyValue("--v-" + n).trim() || "#fff"; wake(); };
  function draw() {
    id = 0; let busy = on; F.forEach((_, i) => { const d = goal[i] - g[i]; if (Math.abs(d) > .02) { g[i] += d * .22; busy = true; } else g[i] = goal[i]; }); if (nodes) { nodes.eq.forEach((n, i) => (n.gain.value = g[i])); nodes.pre.gain.value = 10 ** (-Math.max(0, ...curve(64)) * .6 / 20); }
    const r = Math.min(devicePixelRatio || 1, 2), w = cv.clientWidth, h = cv.clientHeight; if (!w || !h) return; if (cv.width !== Math.round(w * r) || cv.height !== Math.round(h * r)) { cv.width = w * r; cv.height = h * r; } x.setTransform(r, 0, 0, r, 0, 0); x.clearRect(0, 0, w, h);
    x.strokeStyle = col.text; x.globalAlpha = .1; x.lineWidth = 1; x.beginPath(); for (const d of [-10, -5, 0, 5, 10]) { x.moveTo(0, Y(d, h)); x.lineTo(w, Y(d, h)); } x.stroke(); x.globalAlpha = 1;
    if (nodes && (on || fall && fall.some((v) => v > .01))) { nodes.an.getByteFrequencyData(bins); const n = 56, sr = ctx.sampleRate / nodes.an.fftSize; fall ||= new Float32Array(n); x.fillStyle = col.lo; x.globalAlpha = .38; for (let i = 0; i < n; i++) { const a = LO * (HI / LO) ** (i / n), b = LO * (HI / LO) ** ((i + 1) / n); let m = 0; for (let j = Math.max(1, Math.floor(a / sr)); j <= Math.max(1, Math.ceil(b / sr)); j++) m = Math.max(m, bins[j] || 0); m = on ? m / 255 * (.72 + .5 * i / n) : 0; fall[i] = m > fall[i] ? fall[i] + (m - fall[i]) * .6 : fall[i] * .9; const H = fall[i] * h * .92; x.beginPath(); x.roundRect(i / n * w + 1.5, h - H, w / n - 3, H + 4, 3); x.fill(); if (fall[i] > .01) busy = true; } x.globalAlpha = 1; }
    const c = curve(Math.max(60, Math.round(w / 4))), L = x.createLinearGradient(0, 0, 0, h); x.beginPath(); c.forEach((d, i) => x.lineTo(i / (c.length - 1) * w, Y(d, h))); x.strokeStyle = col.hi; x.lineWidth = 2.5; x.lineJoin = "round"; x.stroke(); x.lineTo(w, h / 2); x.lineTo(0, h / 2); x.fillStyle = col.hi; x.globalAlpha = .13; x.fill(); x.globalAlpha = 1;
    dots.forEach((e, i) => { e.style.transform = `translate(${X(F[i], w)}px,${Y(sum(i), h)}px)`; e.setAttribute("aria-valuenow", Math.round(goal[i])); e.setAttribute("aria-valuetext", Math.round(goal[i]) + " dB"); }); if (busy) wake();
  }
  /* A handle sits on the curve, which its neighbours lift too; pulled, it moves its own share. */
  const others = (i) => F.reduce((s, f0, k) => s + (k !== i && g[k] ? peak(F[i], f0, g[k]) : 0), 0), sum = (i) => others(i) + g[i];
  const curve = (n) => Array.from({ length: n }, (_, i) => { const f = LO * (HI / LO) ** (i / (n - 1)); return F.reduce((s, f0, k) => s + (g[k] ? peak(f, f0, g[k]) : 0), 0); });
  const wake = () => { id ||= requestAnimationFrame(draw); };

  /* ---- the music: four chords, a slow arpeggio, a soft drum and a brush */
  function build() {
    ctx ||= new AudioContext(); const out = ctx.createGain(), an = ctx.createAnalyser(), pre = ctx.createGain(), lim = ctx.createDynamicsCompressor(); lim.threshold.value = -8; lim.ratio.value = 12; an.fftSize = 4096; an.smoothingTimeConstant = .72; an.minDecibels = -92; an.maxDecibels = -22; bins = new Uint8Array(an.frequencyBinCount);
    const eq = F.map((f) => { const n = ctx.createBiquadFilter(); n.type = "peaking"; n.frequency.value = f; n.Q.value = Q; return n; }), bus = ctx.createGain(); bus.connect(pre); let a = pre; for (const n of eq) { a.connect(n); a = n; } a.connect(lim); lim.connect(an); an.connect(out); out.connect(ctx.destination); out.gain.value = 0;
    const nz = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate), d = nz.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; nodes = { eq, bus, out, an, pre, nz };
  }
  const hz = (m) => 440 * 2 ** ((m - 69) / 12), CH = [[45, 60, 64, 67, 71], [41, 60, 64, 65, 69], [48, 59, 62, 64, 67], [43, 59, 62, 66, 69]];
  const note = (type, f, at, len, v, cutf) => { const o = ctx.createOscillator(), a = ctx.createGain(), l = ctx.createBiquadFilter(); o.type = type; o.frequency.value = f; o.detune.value = Math.random() * 10 - 5; l.type = "lowpass"; l.frequency.value = cutf; a.gain.setValueAtTime(0, at); a.gain.linearRampToValueAtTime(v, at + Math.min(.6, len * .2)); a.gain.exponentialRampToValueAtTime(1e-4, at + len); o.connect(l); l.connect(a); a.connect(nodes.bus); o.start(at); o.stop(at + len + .05); };
  const hush = (at, len, v, f) => { const s = ctx.createBufferSource(), a = ctx.createGain(), h = ctx.createBiquadFilter(); s.buffer = nodes.nz; h.type = "highpass"; h.frequency.value = f; a.gain.setValueAtTime(v, at); a.gain.exponentialRampToValueAtTime(1e-4, at + len); s.connect(h); h.connect(a); a.connect(nodes.bus); s.start(at, Math.random() * .5, len); };
  const kick = (at) => { const o = ctx.createOscillator(), a = ctx.createGain(); o.frequency.setValueAtTime(130, at); o.frequency.exponentialRampToValueAtTime(42, at + .12); a.gain.setValueAtTime(.55, at); a.gain.exponentialRampToValueAtTime(1e-4, at + .38); o.connect(a); a.connect(nodes.bus); o.start(at); o.stop(at + .4); };
  let beat = 0, when = 0; const B = 60 / 84 / 2;
  const plan = () => { while (when < ctx.currentTime + .5) { const c = CH[Math.floor(beat / 8) % 4], s = beat % 8; if (!s) { note("triangle", hz(c[0]), when, B * 8.4, .34, 500); note("sawtooth", hz(c[0] - 12), when, B * 8, .10, 240); for (const n of c.slice(1)) { note("sawtooth", hz(n), when, B * 9, .035, 1700); note("sawtooth", hz(n) * 1.004, when, B * 9, .028, 2600); } } if (s % 4 === 0) kick(when); if (s % 4 === 2) hush(when, .16, .12, 1800); hush(when, .05, s % 2 ? .035 : .06, 7000); note("triangle", hz(c[1 + (beat * 3 + (beat >> 2)) % 4] + 12), when, .5, .10, 5200); if (s === 3 || s === 6) note("sine", hz(c[1 + (beat * 5) % 4] + 24), when, .9, .05, 9000); beat++; when += B; } };
  const set = (v) => { on = v; if (v) { if (!nodes) build(); ctx.resume(); when = ctx.currentTime + .06; plan(); timer = setInterval(plan, 120); nodes.out.gain.cancelScheduledValues(0); nodes.out.gain.setTargetAtTime(.42, ctx.currentTime, .15); } else { clearInterval(timer); nodes?.out.gain.setTargetAtTime(0, ctx.currentTime, .06); } label(); wake(); };

  btn.onclick = () => { touch(); set(!on); }; $(".eq-pre").onclick = (e) => { const b = e.target.closest("[data-p]"); if (b) { touch(); PRE[b.dataset.p][2].forEach((v, i) => (goal[i] = v)); wake(); } };
  let hold = -1; const drag = (e) => { const r = pad.getBoundingClientRect(); goal[hold] = g[hold] = Math.max(-TOP, Math.min(TOP, (.5 - (e.clientY - r.y) / r.height) * TOP * 2.5 - others(hold))); wake(); };
  pad.onpointerdown = (e) => { touch(); e.stopPropagation(); const r = pad.getBoundingClientRect(), q = e.clientX - r.x; hold = F.reduce((b, f, i) => (Math.abs(X(f, r.width) - q) < Math.abs(X(F[b], r.width) - q) ? i : b), 0); pad.setPointerCapture(e.pointerId); dots[hold].classList.add("is-on"); drag(e); }; pad.onpointermove = (e) => hold >= 0 && drag(e); pad.onpointerup = pad.onpointercancel = () => { dots[hold]?.classList.remove("is-on"); hold = -1; };
  pad.addEventListener("keydown", (e) => { const i = +e.target.dataset.i, d = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1 }[e.key]; if (!d) return; goal[i] = Math.max(-TOP, Math.min(TOP, Math.round(goal[i]) + d)); touch(); e.preventDefault(); wake(); });
  const away = new IntersectionObserver((e) => { if (!e.at(-1).isIntersecting && on) set(false); }, { rootMargin: "60% 0px" }); away.observe(el); const hid = () => { if (document.hidden && on) set(false); }; document.addEventListener("visibilitychange", hid);
  const ro = new ResizeObserver(wake); ro.observe(pad); const lang = new MutationObserver(label); lang.observe(document.documentElement, { attributes: true, attributeFilter: ["data-lang"] });
  label(); tint(); return { tint, stop() { if (on) set(false); away.disconnect(); ro.disconnect(); lang.disconnect(); document.removeEventListener("visibilitychange", hid); } };
}
