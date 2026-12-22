/* Daedalus, to try: a small Hyprland. Windows live in a binary tree per
   workspace and split the way dwindle does it; the keys, the borders, the
   gaps and the way a window pops in are the real desktop's. Choose a picture
   and everything takes its colours from it, by the measurement in colour.js.
   A picture of your own is read here and goes nowhere. The equaliser is ten
   real filters, on music made here on the spot (parts/eq.js). */
import { measure, palette, hex } from "./colour.js?v=51";

const fig = document.getElementById("try"), calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
if (fig) {
  const $ = (s, r = fig) => r.querySelector(s), $$ = (s, r = fig) => [...r.querySelectorAll(s)];
  const screen = $(".try-screen"), art = $(".try-art"), desk = $(".wm"), keys = $(".wm-keys"), file = $("input[type=file]"), radios = $$("input[type=radio]");
  const nb = () => document.documentElement.dataset.lang !== "en", t = (n, e) => (nb() ? n : e), two = (n, e) => `<span lang="nb">${n}</span><span lang="en">${e}</span>`;
  const num = (v, d) => (nb() ? v.toFixed(d).replace(".", ",") : v.toFixed(d)), esc = (s) => s.replace(/[&<>"]/g, (m) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[m]);

  /* ------------------------------------------------ the windows */
  const wins = new Map(), trees = [null, null, null, null]; let ws = 0, foc = null, uid = 0, on = 0, last = 0;
  const narrow = () => desk.clientWidth < 560, gap = () => (narrow() ? 7 : 10);
  const leaf = (id) => ({ id }), end = (n) => (n.a ? end(n.b) : n.id);
  const find = (n, id, p = null) => (!n ? null : n.id === id ? { n, p } : n.a ? find(n.a, id, n) || find(n.b, id, n) : null);
  function insert(id, near, side) {
    const T = trees[ws]; if (!T) { trees[ws] = leaf(id); return; }
    const { n } = find(T, near) || find(T, end(T)), r = wins.get(n.id).to || { w: 2, h: 1 };
    const row = side ? side === "l" || side === "r" : narrow() ? false : r.w > r.h, was = leaf(n.id), me = leaf(id), first = side === "l" || side === "t";
    delete n.id; Object.assign(n, { row, r: .5, a: first ? me : was, b: first ? was : me });
  }
  function cut(id) { const i = trees.findIndex((T) => find(T, id)); if (i < 0) return; const q = find(trees[i], id); if (!q.p) { trees[i] = null; return; } const k = q.p.a === q.n ? q.p.b : q.p.a; for (const z of ["id", "a", "b", "row", "r"]) delete q.p[z]; Object.assign(q.p, k); }
  function tile() {
    const G = gap(), W = desk.clientWidth, H = desk.clientHeight, bars = [];
    trees.forEach((T, i) => { const go = (n, x, y, w, h) => { if (!n) return; if (n.id) { put(wins.get(n.id), { x, y, w, h }); return; } const a = ((n.row ? w : h) - G) * n.r; if (i === ws) bars.push({ n, row: n.row, x: n.row ? x + a : x, y: n.row ? y : y + a, w: n.row ? G : w, h: n.row ? h : G, from: n.row ? x : y, all: (n.row ? w : h) - G }); if (n.row) { go(n.a, x, y, a, h); go(n.b, x + a + G, y, w - a - G, h); } else { go(n.a, x, y, w, a); go(n.b, x, y + a + G, w, h - a - G); } }; go(T, 0, 0, W, H); });
    wins.forEach((w) => { if (w.free && !w.hold) put(w, { w: Math.min(w.to.w, W - 16), h: Math.min(w.to.h, H - 16), x: Math.max(0, Math.min(W - w.to.w, w.to.x)), y: Math.max(0, Math.min(H - w.to.h, w.to.y)) }); w.e.classList.toggle("is-away", w.ws !== ws); w.e.inert = w.ws !== ws; });
    /* between two windows there is a line to pull */
    $$(".wm-split", desk).forEach((e) => e.remove()); for (const b of bars) { const e = document.createElement("i"); e.className = "wm-split" + (b.row ? " is-row" : ""); e.style.cssText = `left:${b.x}px;top:${b.y}px;width:${b.w}px;height:${b.h}px`; e.onpointerdown = (d) => { d.preventDefault(); touch(); e.setPointerCapture(d.pointerId); const o = desk.getBoundingClientRect(); e.onpointermove = (m) => { b.n.r = Math.max(.18, Math.min(.82, ((b.row ? m.clientX - o.x : m.clientY - o.y) - b.from) / b.all)); lay(true); const p = b.from + b.all * b.n.r; e.style[b.row ? "left" : "top"] = p + "px"; }; e.onpointerup = () => { e.onpointermove = null; tile(); }; }; desk.append(e); }
    $$(".try-ws button", screen).forEach((b, i) => { b.classList.toggle("on", i === ws); b.classList.toggle("has", wins.size > 0 && [...wins.values()].some((w) => w.ws === i)); b.setAttribute("aria-pressed", i === ws); });
    desk.classList.toggle("is-empty", ![...wins.values()].some((w) => w.ws === ws)); run();
  }
  const lay = (snap) => { const G = gap(), go = (n, x, y, w, h) => { if (n.id) { put(wins.get(n.id), { x, y, w, h }, snap); return; } const a = ((n.row ? w : h) - G) * n.r; if (n.row) { go(n.a, x, y, a, h); go(n.b, x + a + G, y, w - a - G, h); } else { go(n.a, x, y, w, a); go(n.b, x, y + a + G, w, h - a - G); } }; if (trees[ws]) go(trees[ws], 0, 0, desk.clientWidth, desk.clientHeight); run(); };
  const put = (w, to, snap) => { w.to = to; if (!w.at || snap) { w.at = { ...to }; w.v = { x: 0, y: 0, w: 0, h: 0 }; } };
  /* Hyprland's windows move on a spring; so do these. They sleep when still. */
  function step(now) {
    on = 0; const dt = Math.min((now - (last || now - 16)) / 1000, .04); last = now; let busy = false;
    wins.forEach((w) => { if (!w.at) return; for (let i = 0; i < 3; i++) for (const k of ["x", "y", "w", "h"]) { if (w.hold && (k === "x" || k === "y")) continue; if (calm) { w.at[k] = w.to[k]; continue; } w.v[k] += ((w.to[k] - w.at[k]) * 330 - w.v[k] * 31) * dt / 3; w.at[k] += w.v[k] * dt / 3; if (Math.abs(w.to[k] - w.at[k]) > .3 || Math.abs(w.v[k]) > 4) busy = true; else { w.at[k] = w.to[k]; w.v[k] = 0; } } if (w.hold) w.grip?.(); const s = w.e.style; s.width = w.at.w + "px"; s.height = w.at.h + "px"; s.transform = `translate(${w.at.x}px,${w.at.y}px)`; });
    if (busy) run(); else last = 0;
  }
  const run = () => { on ||= requestAnimationFrame(step); };
  function focus(id) { foc = wins.has(id) ? id : null; wins.forEach((w) => w.e.classList.toggle("is-on", w.id === foc)); }
  const newest = () => { const l = [...wins.values()].filter((w) => w.ws === ws); return l.length ? l.at(-1).id : null; };
  function open(kind, side) {
    const e = document.createElement("section"), id = ++uid, w = { id, e, kind, ws }; e.className = "wm-win is-" + kind; e.innerHTML = `<div class="wm-in"></div>`; desk.append(e); wins.set(id, w);
    insert(id, foc, side); KIND[kind]($(".wm-in", e), w); tile(); focus(id); e.addEventListener("pointerdown", () => focus(id), true); grab(w); requestAnimationFrame(() => requestAnimationFrame(() => e.classList.add("is-in"))); return w;
  }
  function close(id) { const w = wins.get(id); if (!w) return; w.stop?.(); cut(id); wins.delete(id); w.e.classList.remove("is-in"); w.e.inert = true; setTimeout(() => w.e.remove(), 170); tile(); focus(newest()); }
  function float(id) { const w = wins.get(id); if (!w) return; if (w.free) { w.free = false; w.e.classList.remove("is-free"); insert(id, [...wins.values()].find((o) => o !== w && o.ws === ws && !o.free)?.id); } else { cut(id); w.free = true; w.e.classList.add("is-free"); const W = desk.clientWidth, H = desk.clientHeight, ww = Math.min(W * .62, 520), h = Math.min(H * .66, 330); w.to = { x: (W - ww) / 2, y: (H - h) / 2, w: ww, h }; } tile(); }
  const turn = (id) => { const T = trees[ws], q = T && find(T, id); if (q?.p) { q.p.row = !q.p.row; tile(); } };
  const go = (i) => { ws = i; tile(); focus(newest()); }, send = (id, i) => { const w = wins.get(id); if (!w || i === ws) return; if (!w.free) cut(id); const from = ws; w.ws = ws = i; if (!w.free) insert(id, newest() === id ? null : newest()); ws = from; tile(); focus(newest()); };
  const aim = (d) => { const a = wins.get(foc)?.to; if (!a) return focus(newest()); let best = null, far = 1e9; wins.forEach((w) => { if (w.id === foc || w.ws !== ws) return; const dx = w.to.x + w.to.w / 2 - a.x - a.w / 2, dy = w.to.y + w.to.h / 2 - a.y - a.h / 2, f = { l: -dx, r: dx, t: -dy, b: dy }[d], s = d === "l" || d === "r" ? Math.abs(dy) : Math.abs(dx); if (f > 4 && f + s * 2 < far) { far = f + s * 2; best = w.id; } }); if (best) focus(best); };
  /* A window is held anywhere that is not a control, since there are no title
     bars; let go over another and it splits that one, on the side you are on. */
  function grab(w) {
    let d = null; const e = w.e;
    e.addEventListener("pointerdown", (p) => { if (p.button || p.target.closest("button,a,.eq-pad") || p.pointerType === "touch" && p.target.closest(".term")) return; const b = e.getBoundingClientRect(); d = { x: p.clientX, y: p.clientY, u: (p.clientX - b.x) / b.width, v: (p.clientY - b.y) / b.height, id: p.pointerId }; });
    e.addEventListener("pointermove", (p) => {
      if (!d) return; const dx = p.clientX - d.x, dy = p.clientY - d.y; if (!w.hold) { if (Math.hypot(dx, dy) < 7) return; touch(); w.hold = true; e.setPointerCapture(d.id); e.classList.add("is-held"); getSelection()?.removeAllRanges(); }
      const o = desk.getBoundingClientRect(), x = p.clientX - o.x, y = p.clientY - o.y; w.grip = () => { w.at.x = x - d.u * w.at.w; w.at.y = y - d.v * w.at.h; }; w.grip(); if (w.free) { w.to.x = w.at.x; w.to.y = w.at.y; } run(); if (w.free) return; wins.forEach((q) => { if (q === w || q.ws !== ws || q.free || !q.to) return; const r = q.to; if (x < r.x || y < r.y || x > r.x + r.w || y > r.y + r.h) return; const u = (x - r.x) / r.w - .5, v = (y - r.y) / r.h - .5, s = Math.abs(u) > Math.abs(v) ? (u < 0 ? "l" : "r") : v < 0 ? "t" : "b", k = q.id + s; if (w.over === k || performance.now() - (w.when || 0) < 260) return; w.over = k; w.when = performance.now(); cut(w.id); insert(w.id, q.id, s); tile(); });
    });
    const up = () => { d = null; if (!w.hold) return; w.hold = false; w.over = null; e.classList.remove("is-held"); w.block = performance.now(); tile(); }; e.addEventListener("pointerup", up); e.addEventListener("pointercancel", up);
  }

  /* ------------------------------------------------ the colours */
  const k = document.createElement("canvas"); k.width = 320; k.height = 180; const x = k.getContext("2d", { willReadFrequently: true });
  let turnNo = 0, now = null;
  const read = (im) => { const w = im.naturalWidth, h = im.naturalHeight, wide = w / h > 16 / 9, cw = wide ? h * 16 / 9 : w, ch = wide ? h : w * 9 / 16; x.imageSmoothingQuality = "high"; x.drawImage(im, (w - cw) / 2, (h - ch) / 2, cw, ch, 0, 0, 320, 180); return measure(x.getImageData(0, 0, 320, 180).data); };
  const vibe = () => { if (!now) return ""; const { m, p, name } = now, row = (a, b, c) => `<span>${a}</span><i style="background:${c}"></i><span>${b}</span>`;
    return `<div class="vibe"><b>${esc(name)}</b>` + row(t("felt", "field"), `L ${num(m.field.L, 2)}  C ${num(m.field.C, 2)}  h ${Math.round(m.field.h)}°`, `oklch(${m.field.L} ${m.field.C} ${m.field.h})`) + row(t("aksent", "accent"), `L ${num(m.focal.L, 2)}  C ${num(m.focal.C, 2)}  h ${Math.round(m.focal.h)}°`, p.lo) + `<span>${t("andel", "share")}</span><i></i><span>${num(m.focal.share * 100, 1)} % ${t("av bildet", "of the picture")}</span><span>${t("tekst", "text")}</span><i style="background:${p.text}"></i><span>${num(p.contrast, 1)}:1 ${t("mot linja", "on the bar")}</span></div>`; };
  const show = async (src, name) => {
    const me = ++turnNo, im = new Image(); im.src = src; try { await im.decode(); } catch (e) { if (me === turnNo) fig.classList.add("is-bad"); return; } if (me !== turnNo) return; fig.classList.remove("is-bad");
    const m = read(im), p = palette(m); now = { m, p, name, src }; for (const n of ["top", "bottom", "text", "hi", "lo", "ink", "say", "pill", "edge", "surface"]) screen.style.setProperty("--v-" + n, p[n]);
    im.alt = ""; const old = [...art.children]; art.append(im); requestAnimationFrame(() => requestAnimationFrame(() => im.classList.add("is-in"))); setTimeout(() => old.forEach((e) => e.remove()), 700);
    wins.forEach((w) => w.tint?.());
  };

  /* ------------------------------------------------ what runs in them */
  const WALLS = radios.map((r) => r.dataset.name.split(".")[0]);
  const KIND = {
    term(box, w) {
      box.innerHTML = `<div class="term"><div class="out" aria-live="polite"></div><label><span class="ps">~</span><input autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" enterkeyhint="send"></label></div>`;
      const pane = $(".term", box), out = $(".out", box), inp = $("input", box), past = []; let at = 0; inp.setAttribute("aria-label", t("Kommando", "Command"));
      const print = (h) => { out.insertAdjacentHTML("beforeend", `<div>${h}</div>`); while (out.children.length > 60) out.firstChild.remove(); pane.scrollTop = 1e6; }, k = (c, n, e) => `<button type="button" data-run="${c}">${c}</button>${" ".repeat(Math.max(1, 10 - c.length))}${t(n, e)}`;
      const DO = {
        help: () => print([k("vibe", "mål bakgrunnsbildet på nytt", "measure the wallpaper again"), k("wall", "neste bilde, nye farger", "next picture, new colours"), k("eq", "equalizeren", "the equaliser"), k("colours", "paletten", "the palette"), k("binds", "tastene", "the keys"), k("fetch", "hva dette er", "what this is"), k("clear", "tøm vinduet", "empty the window")].join("\n")),
        vibe: () => print(vibe()), eq: () => { open("eq"); }, colours: () => { open("pal"); }, clear: () => (out.innerHTML = ""), exit: () => close(w.id),
        binds: () => print(BINDS.map(([key, n, e]) => `<em>${key.padEnd(8)}</em>${t(n, e)}`).join("\n")),
        fetch: () => print([["os", "Arch Linux"], ["wm", "Hyprland, dwindle"], [t("skall", "shell"), "Daedalus, 9 800 " + t("linjer QML", "lines of QML")], [t("lyd", "sound"), "PipeWire, EasyEffects"], [t("her", "here"), t("en etterligning i nettleseren", "an imitation in your browser")]].map(([a, b]) => `<em>${a.padEnd(8)}</em>${b}`).join("\n")),
        wall(a) { const i = a ? WALLS.findIndex((n) => n.startsWith(a)) : (radios.findIndex((r) => r.checked) + 1) % radios.length; if (i < 0) return print(t("Velg en av: ", "One of: ") + WALLS.join(", ")); radios[i].checked = true; radios[i].dispatchEvent(new Event("change")); print(WALLS[i]); },
      }; Object.assign(DO, { hjelp: DO.help, farger: DO.colours, colors: DO.colours, "vibe.py": DO.vibe, fastfetch: DO.fetch, neofetch: DO.fetch, ls: () => print(WALLS.map((n) => n + ".jpg").join("  ")), taster: DO.binds });
      w.cmd = (s) => { print(`<span class="ps">~</span> ${esc(s)}`); const [c, a] = s.trim().toLowerCase().split(/\s+/); if (!c) return; past.push(s); at = past.length; Object.hasOwn(DO, c) ? DO[c](a) : print(t(`Fant ikke ${esc(c)}. Prøv <button type="button" data-run="help">help</button>`, `No ${esc(c)} here. Try <button type="button" data-run="help">help</button>`)); };
      w.hint = () => print(t(`Klikk her og skriv, eller prøv <button type="button" data-run="help">help</button>`, `Click here and type, or try <button type="button" data-run="help">help</button>`));
      w.type = async (s) => { for (const ch of s) { if (!wins.has(w.id) || touched) return; inp.value += ch; await wait(60); } await wait(260); if (touched) { inp.value = ""; return; } inp.value = ""; w.cmd(s); };
      inp.addEventListener("keydown", (e) => { if (e.key === "Enter") { touch(); w.cmd(inp.value); inp.value = ""; } else if (e.key === "ArrowUp" && past.length) { at = Math.max(0, at - 1); inp.value = past[at]; e.preventDefault(); } else if (e.key === "ArrowDown") { at = Math.min(past.length, at + 1); inp.value = past[at] || ""; e.preventDefault(); } else if (e.key === "Escape") { screen.focus({ preventScroll: true }); } });
      box.addEventListener("click", (e) => { const b = e.target.closest("[data-run]"); if (b) { touch(); w.cmd(b.dataset.run); } else if (!(w.block && performance.now() - w.block < 60) && !String(getSelection())) inp.focus({ preventScroll: true }); });
    },
    pal(box, w) { w.tint = () => { if (!now) return; const p = now.p; box.innerHTML = `<div class="pal">` + [["hi", p.hi], ["lo", p.lo], ["say", p.say], ["text", p.text], ["ink", p.ink], ["bg", p.surface.replace(/ \/ [\d.]+/, "")]].map(([n, c]) => `<div style="background:${c};color:${n === "ink" || n === "bg" ? p.text : p.ink}"><b>${n}</b><span>${c.startsWith("#") ? c : "#" + c.match(/\d+/g).slice(0, 3).map((v) => (+v).toString(16).padStart(2, "0")).join("").toUpperCase()}</span></div>`).join("") + `</div>`; }; w.tint(); },
    eq(box, w) { box.innerHTML = `<div class="eq"></div>`; import("./eq.js?v=51").then(({ equaliser }) => { if (!wins.has(w.id)) return; const q = equaliser($(".eq", box), screen, t, touch); w.stop = q.stop; w.tint = q.tint; }); },
  };

  /* ------------------------------------------------ hands */
  const BINDS = [["Q", "ny terminal", "new terminal"], ["C", "lukk vinduet", "close the window"], ["V", "la det flyte, eller ikke", "float it, or not"], ["J", "snu delingen", "turn the split"], ["1 - 4", "arbeidsflate", "workspace"], ["⇧1 - 4", "flytt vinduet dit", "move the window there"], ["← → ↑ ↓", "bytt fokus", "move focus"]];
  const ACT = { q: () => open("term"), c: () => close(foc), v: () => float(foc), f: () => float(foc), j: () => turn(foc), e: () => open("eq") };
  let touched = false; const touch = () => { touched = true; }, wait = (ms) => new Promise((r) => setTimeout(r, calm ? 0 : ms));
  const act = (a) => { touch(); if (a === "q") return void (wins.size < 12 && open("term").hint()); if (wins.size > 11 && (a === "q" || a === "e")) return; ACT[a]?.(); };
  keys.innerHTML = [["q", "Terminal", "Terminal"], ["e", "Equalizer", "Equaliser"], ["v", "Flyt", "Float"], ["j", "Snu", "Turn"], ["c", "Lukk", "Close"]].map(([c, n, e]) => `<button type="button" data-act="${c}"><kbd>${c.toUpperCase()}</kbd>${two(n, e)}</button>`).join("");
  keys.addEventListener("click", (e) => { const b = e.target.closest("[data-act]"); if (b) act(b.dataset.act); });
  $(".try-ws", screen).addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) { touch(); go(+b.textContent - 1); } });
  $(".try-pill", screen).addEventListener("click", () => { const w = [...wins.values()].find((w) => w.kind === "eq" && w.ws === ws); touch(); w ? close(w.id) : open("eq"); });
  screen.addEventListener("keydown", (e) => {
    const typing = e.target.matches?.("input,textarea") && !e.altKey; if (typing || e.ctrlKey || e.metaKey || e.target.closest?.(".eq-pad") && e.key.startsWith("Arrow")) return;
    const d = e.code.match(/^Digit([1-4])$/), arrow = { ArrowLeft: "l", ArrowRight: "r", ArrowUp: "t", ArrowDown: "b" }[e.key], key = e.key.toLowerCase();
    if (d) e.shiftKey ? send(foc, d[1] - 1) : go(d[1] - 1); else if (arrow) aim(arrow); else if (ACT[key]) act(key); else if (e.key === "Enter" && e.target === screen && wins.get(foc)?.kind === "term") $("input", wins.get(foc).e).focus({ preventScroll: true }); else return; touch(); e.preventDefault();
    if (!screen.contains(document.activeElement)) screen.focus({ preventScroll: true });
  });

  radios.forEach((r) => r.addEventListener("change", () => { if (r.checked) { fig.classList.remove("is-own"); show(r.value, r.dataset.name); file.value = ""; } }));
  let mine; const take = (f) => { if (!f || !f.type.startsWith("image/")) return; if (mine) URL.revokeObjectURL(mine); mine = URL.createObjectURL(f); radios.forEach((r) => (r.checked = false)); fig.classList.add("is-own"); show(mine, f.name); };
  file.addEventListener("change", () => take(file.files[0]));
  screen.addEventListener("dragover", (e) => e.preventDefault()); screen.addEventListener("drop", (e) => { e.preventDefault(); take(e.dataTransfer.files[0]); });
  const clock = $(".try-clock"), tell = () => (clock.textContent = new Date().toLocaleTimeString("nb-NO", { hour: "2-digit", minute: "2-digit" })); tell(); setInterval(tell, 10000);
  new ResizeObserver(() => { if (wins.size) { tile(); wins.forEach((w) => { if (w.at) { w.at = { ...w.to }; w.v = { x: 0, y: 0, w: 0, h: 0 }; } }); } }).observe(desk);
  fig.hidden = false;
  /* It sets itself up once, in view, and stops the moment somebody takes over. */
  const load = new IntersectionObserver((e) => { if (e.some((q) => q.isIntersecting)) { load.disconnect(); const r = radios.find((r) => r.checked) || radios[0]; r.checked = true; show(r.value, r.dataset.name); } }, { rootMargin: "60% 0px" }); load.observe(fig);
  const play = new IntersectionObserver(async (e) => { if (!e.some((q) => q.isIntersecting)) return; play.disconnect(); for (let i = 0; i < 60 && !now; i++) await new Promise((r) => setTimeout(r, 50)); if (touched) return; const w = open("term"); await wait(420); await w.type("vibe"); await wait(620); if (touched) return; open("eq"); if (narrow()) return; await wait(620); if (touched) return; focus(w.id); open("pal", "b"); await wait(500); if (!touched) focus(w.id); }, { threshold: .35 }); play.observe(screen);
  window.__wm = { open, close, go, send, float, wins, get ws() { return ws; }, get foc() { return foc; } };
}
