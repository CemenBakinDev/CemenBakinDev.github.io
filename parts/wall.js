/* Daedalus, to try: choose a picture and the bar and the terminal take their
   colours from it, by the measurement in colour.js. A picture of your own is
   read here and goes nowhere. */
import { measure, palette, hex } from "./colour.js?v=42";

const fig = document.getElementById("try");
if (fig) {
  const $ = (s) => fig.querySelector(s), screen = $(".try-screen"), art = $(".try-art"), out = $("output"), file = $("input[type=file]"), radios = [...fig.querySelectorAll("input[type=radio]")];
  const k = document.createElement("canvas"); k.width = 320; k.height = 180; const x = k.getContext("2d", { willReadFrequently: true });
  const nb = () => document.documentElement.dataset.lang !== "en", num = (v, d) => (nb() ? v.toFixed(d).replace(".", ",") : v.toFixed(d));
  let turn = 0, now = null;
  const read = (im) => { const w = im.naturalWidth, h = im.naturalHeight, wide = w / h > 16 / 9, cw = wide ? h * 16 / 9 : w, ch = wide ? h : w * 9 / 16; x.imageSmoothingQuality = "high"; x.drawImage(im, (w - cw) / 2, (h - ch) / 2, cw, ch, 0, 0, 320, 180); return measure(x.getImageData(0, 0, 320, 180).data); };
  const say = () => { if (!now) return; const { m, p, name } = now, row = (a, b, c) => `<span>${a}</span><i style="background:${c}"></i><span>${b}</span>`;
    out.innerHTML = `<b><em>~</em> vibe.py <span class="nm"></span></b>` + row(nb() ? "felt" : "field", `L ${num(m.field.L, 2)}  C ${num(m.field.C, 2)}  h ${Math.round(m.field.h)}°`, `oklch(${m.field.L} ${m.field.C} ${m.field.h})`) + row(nb() ? "aksent" : "accent", `L ${num(m.focal.L, 2)}  C ${num(m.focal.C, 2)}  h ${Math.round(m.focal.h)}°`, p.lo) + `<span>${nb() ? "andel" : "share"}</span><i></i><span>${num(m.focal.share * 100, 1)} % ${nb() ? "av bildet" : "of the picture"}</span><span>${nb() ? "kontrast" : "contrast"}</span><i></i><span>${num(p.contrast, 1)}:1</span>`; out.querySelector(".nm").textContent = name; };
  const show = async (src, name) => {
    const me = ++turn, im = new Image(); im.src = src; try { await im.decode(); } catch (e) { if (me === turn) fig.classList.add("is-bad"); return; } if (me !== turn) return; fig.classList.remove("is-bad");
    const m = read(im), p = palette(m); now = { m, p, name }; for (const n of ["top", "bottom", "text", "hi", "lo", "ink", "say", "pill", "edge", "surface"]) screen.style.setProperty("--v-" + n, p[n]);
    im.alt = ""; const old = [...art.children]; art.append(im); requestAnimationFrame(() => requestAnimationFrame(() => im.classList.add("is-in"))); setTimeout(() => old.forEach((e) => e.remove()), 700); say();
  };
  radios.forEach((r) => r.addEventListener("change", () => { if (r.checked) { fig.classList.remove("is-own"); show(r.value, r.dataset.name); file.value = ""; } }));
  let mine; const take = (f) => { if (!f || !f.type.startsWith("image/")) return; if (mine) URL.revokeObjectURL(mine); mine = URL.createObjectURL(f); radios.forEach((r) => (r.checked = false)); fig.classList.add("is-own"); show(mine, f.name); };
  file.addEventListener("change", () => take(file.files[0]));
  screen.addEventListener("dragover", (e) => e.preventDefault()); screen.addEventListener("drop", (e) => { e.preventDefault(); take(e.dataTransfer.files[0]); });
  new MutationObserver(say).observe(document.documentElement, { attributes: true, attributeFilter: ["data-lang"] });
  const clock = $(".try-clock"), tell = () => (clock.textContent = new Date().toLocaleTimeString("nb-NO", { hour: "2-digit", minute: "2-digit" })); tell(); setInterval(tell, 10000);
  fig.hidden = false; const near = new IntersectionObserver((e) => { if (e.some((q) => q.isIntersecting)) { near.disconnect(); const r = radios.find((r) => r.checked) || radios[0]; r.checked = true; show(r.value, r.dataset.name); } }, { rootMargin: "60% 0px" }); near.observe(fig);
}
