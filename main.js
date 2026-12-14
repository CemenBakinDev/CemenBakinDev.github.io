/* Alexander Fomin — portfolio
   Three small jobs: remember the language, remember the theme, and keep the
   bar pointing at wherever you actually are. The opening scene is home.js.
   Every page is fully readable with this file blocked. */

(function () {
  "use strict";

  var root = document.documentElement;
  var store = {
    get: function (k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set: function (k, v) { try { localStorage.setItem(k, v); } catch (e) { /* private mode */ } }
  };

  /* --- language --------------------------------------------------------- */

  var langButtons = Array.prototype.slice.call(document.querySelectorAll("[data-setlang]"));

  /* A control's accessible name is copy like any other. Everything visible
     ships twice and the CSS picks one; an aria-label cannot, so these follow
     the switch from here. They ship Norwegian in the markup, with the rest of
     the page, so a screen reader is never reading English names off a document
     that declares itself nb — which is what it did before. English first, then
     Norwegian. */

  var LABELS = {
    "sections":       ["Sections", "Seksjoner"],
    "language":       ["Language", "Språk"],
    "theme":          ["Switch colour scheme", "Bytt fargetema"],
    "menu":           ["Menu", "Meny"],
    "prev":           ["Previous", "Forrige"],
    "next":           ["Next", "Neste"],
    "work":           ["Work", "Arbeid"],
    "tongues":        ["Languages", "Språk"],
    "cue":            ["Go to the work", "Gå til arbeidet"],
    "chapters":       ["Projects", "Prosjekter"],
    "clock":          ["Time of day in Bergen", "Klokkeslett i Bergen"],
    "moments":        ["Moments", "Øyeblikk"]
  };

  /* Image descriptions are the same problem as a label: one attribute, two
     languages. They ship Norwegian and switch here. A screen reader on the
     default page was describing the screenshots in English. */

  var ALTS = {
    "ss-desk": ["SoulScaler's home page: the headline Nettsiden selger. Systemet følger opp. in white over a dark starfield, two buttons beneath it, and the AI chat open in the corner.",
       "SoulScalers forside: overskriften Nettsiden selger. Systemet følger opp. i hvitt over en mørk stjernehimmel, to knapper under, og AI-chatten åpen i hjørnet."],
    "ss-mob": ["The same page on a phone, the headline stacked over four lines and the chat prompt sitting above its button.",
       "Samme side på mobil, med overskriften stablet over fire linjer og chat-meldingen over knappen sin."],
    "el-desk": ["Eltervåg Gruppen's home page: the headline Folk, biler og utstyr når du mangler kapasitet, beside a photograph of a white Scania truck.",
       "Eltervåg Gruppens forside: overskriften Folk, biler og utstyr når du mangler kapasitet, ved siden av et bilde av en hvit Scania-lastebil."],
    "el-mob": ["The same page on a phone, the headline stacked and the phone number still in the bar.",
       "Samme side på mobil, med overskriften stablet og telefonnummeret fortsatt i menylinja."],
    "lc-desk": ["LC Pulverlakk's home page: the headline Overflatebehandling for industri som stiller krav over a dark photograph of a coating booth.",
       "LC Pulverlakks forside: overskriften Overflatebehandling for industri som stiller krav over et mørkt bilde av en lakkeringsboks."],
    "lc-mob": ["The same page on a phone, with the corrosion classes still in the opening paragraph.",
       "Samme side på mobil, med korrosjonsklassene fortsatt i ingressen."],
    "leadbot": ["Leadbot's review table: three businesses, each with a verdict chip reading bad site, social only, or has a good site; the last row is greyed out.",
       "Leadbots vurderingstabell: tre bedrifter, hver med en merkelapp som sier dårlig side, kun sosiale medier eller har en god side; den siste raden er nedtonet."],
    "timeheist": ["A contact sheet of eight procedurally generated islands seen from above, each labelled with its name, coastline roundness percentage and summit height.",
       "Et kontaktark med åtte prosedyregenererte øyer sett ovenfra, hver merket med navn, kystlinjens rundhet i prosent og topphøyde."],
    "blurt": ["Blurt's opening screen on a phone: the wordmark set in a serif face, the line One prompt a day. Two minutes to answer, and yesterday's top post.",
       "Blurts åpningsskjerm på mobil: navnetrekket satt i en antikva, linjen One prompt a day. Two minutes to answer, og gårsdagens toppinnlegg."],
    "daedalus": ["The desktop with Monet's Impression, Sunrise as the wallpaper: a terminal with system information at the top left, the bar along the top, and the equaliser panel open on the right with its curve and spectrum.",
       "Skrivebordet med Monets Impression, soleil levant som bakgrunn: en terminal med systeminformasjon øverst til venstre, statuslinja langs toppen og equalizer-panelet åpent til høyre, med kurve og spekter."],
    "papercut": ["Papercut Labs' landing page: the headline, then PodNameFix and STLTidy, each with a one-line audience and a call to action.",
       "Papercut Labs' landingsside: overskriften, så PodNameFix og STLTidy, hver med én linje om hvem det er for og en handling."]
  };

  var labelled = Array.prototype.slice.call(document.querySelectorAll("[data-l10n]"));
  var described = Array.prototype.slice.call(document.querySelectorAll("[data-l10n-alt]"));
  /* The theme switch is named by the word it shows (Light or Dark), so a
     voice user can say what they see; what it does goes in its title. */
  var titled = Array.prototype.slice.call(document.querySelectorAll("[data-l10n-title]"));

  function setLabels(lang) {
    var i = lang === "nb" ? 1 : 0;
    labelled.forEach(function (el) {
      var pair = LABELS[el.getAttribute("data-l10n")];
      if (pair) el.setAttribute("aria-label", pair[i]);
    });
    described.forEach(function (el) {
      var pair = ALTS[el.getAttribute("data-l10n-alt")];
      if (pair) el.setAttribute("alt", pair[i]);
    });
    titled.forEach(function (el) {
      var pair = LABELS[el.getAttribute("data-l10n-title")];
      if (pair) el.setAttribute("title", pair[i]);
    });
  }

  function setLang(lang, remember) {
    root.setAttribute("data-lang", lang);
    root.setAttribute("lang", lang);
    langButtons.forEach(function (b) {
      b.setAttribute("aria-pressed", String(b.dataset.setlang === lang));
    });
    setLabels(lang);
    if (remember) store.set("lang", lang);
  }

  /* Norwegian is the ground state, not a guess about the visitor. The clients
     this site is for are Norwegian businesses, so the page opens in their
     language and English is a choice the reader makes. The markup ships as
     nb, so with this file blocked the page is still Norwegian; the browser is
     no longer sniffed, and only a remembered choice moves it. */
  var savedLang = store.get("lang");
  if (savedLang === "en" || savedLang === "nb") setLang(savedLang, false);

  langButtons.forEach(function (b) {
    b.addEventListener("click", function () { setLang(b.dataset.setlang, true); });
  });

  /* --- theme ------------------------------------------------------------
     Default is the system setting: no attribute at all. The button writes an
     explicit choice, which then wins in both directions. */

  var savedTheme = store.get("theme");
  if (savedTheme === "light" || savedTheme === "dark") root.setAttribute("data-theme", savedTheme);

  /* --- menu -------------------------------------------------------------
     Below the width where the section links fit in the bar, a button opens
     them as a sheet under it. Any link, Escape, a tap outside or a scroll
     closes it. */

  var menuBtn = document.getElementById("menu");
  var topbar = document.getElementById("topbar");
  if (menuBtn && topbar) {
    var setMenu = function (open) {
      topbar.classList.toggle("menu-open", open);
      menuBtn.setAttribute("aria-expanded", open ? "true" : "false");
    };
    menuBtn.addEventListener("click", function (e) {
      e.stopPropagation();
      setMenu(!topbar.classList.contains("menu-open"));
    });
    topbar.querySelectorAll(".secnav a").forEach(function (a) {
      a.addEventListener("click", function () { setMenu(false); });
    });
    document.addEventListener("click", function (e) {
      if (topbar.classList.contains("menu-open") && !topbar.contains(e.target)) setMenu(false);
    });
    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape" && topbar.classList.contains("menu-open")) { setMenu(false); menuBtn.focus(); }
    });
    var menuY = 0;
    window.addEventListener("scroll", function () {
      if (!topbar.classList.contains("menu-open")) { menuY = window.scrollY; return; }
      if (Math.abs(window.scrollY - menuY) > 40) setMenu(false);
    }, { passive: true });
  }

  var themeBtn = document.getElementById("theme");
  if (themeBtn) {
    themeBtn.addEventListener("click", function () {
      var prefersDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
      var current = root.getAttribute("data-theme") || (prefersDark ? "dark" : "light");
      var next = current === "dark" ? "light" : "dark";
      root.setAttribute("data-theme", next);
      store.set("theme", next);
    });
  }


  /* The work pages used to collapse their write-ups behind a sideways row
     of cards, one open at a time. They are chapters now, all open, and the
     cards are a table of contents made of ordinary links: nothing to drive. */

  /* --- the three languages -----------------------------------------------
     Each sentence opens the same introduction written in that language. The
     introductions are open in the markup, so with this file blocked all three
     are simply readable; the enhancement is the closing. */

  var tongues = document.getElementById("tongues");
  if (tongues) {
    var lines = Array.prototype.slice.call(tongues.querySelectorAll(".tongue"));
    if (lines.length) {
      tongues.setAttribute("data-enhanced", "");

      /* One sentence at a time, with its introduction, and a switch under it
         set as the bar's EN/NO is: the codes, the open one in full ink. Each
         button is named in its own language for a screen reader. */
      var NAMES = { nb: ["NO", "Norsk"], en: ["EN", "English"], ru: ["RU", "Русский"] };
      var sw = document.createElement("div");
      sw.className = "tongue-switch";
      var bios = lines.map(function (line) {
        return document.getElementById("bio-" + line.getAttribute("lang"));
      });
      var btns = lines.map(function (line, i) {
        var lang = line.getAttribute("lang"), name = NAMES[lang] || [lang.toUpperCase(), lang];
        var b = document.createElement("button");
        b.type = "button";
        b.textContent = name[0];
        /* No lang on the button itself: the page hides every [lang="en"]
           while it is read in Norwegian, and this one must always show. Its
           name holds the code it shows, so voice control can say it. */
        b.setAttribute("aria-label", name[1] + " (" + name[0] + ")");
        b.setAttribute("aria-pressed", "false");
        if (bios[i]) b.setAttribute("aria-controls", bios[i].id);
        b.addEventListener("click", function () { show(i); });
        sw.appendChild(b);
        return b;
      });
      tongues.appendChild(sw);

      var shown = -1;
      var show = function (k) {
        if (k === shown) return;
        shown = k;
        lines.forEach(function (line, i) {
          var on = i === k;
          line.classList.toggle("is-shown", on);
          btns[i].setAttribute("aria-pressed", String(on));
          if (bios[i]) bios[i].classList.toggle("is-open", on);
        });
        /* Nothing to restart: the sentence and its lines come out of
           display: none, which starts their arrival again by itself. */
      };

      /* The sentence in the language the site is read in opens on arrival,
         Norwegian unless English was chosen: a section whose whole point is
         "pick one" should not open showing nothing picked. */
      var pick = function () {
        var want = root.getAttribute("data-lang") === "en" ? "en" : "nb";
        for (var i = 0; i < lines.length; i++) if (lines[i].getAttribute("lang") === want) return i;
        return 0;
      };
      show(pick());
      langButtons.forEach(function (b) {
        b.addEventListener("click", function () { show(pick()); });
      });
    }
  }

  /* --- the bar ----------------------------------------------------------
     Two states to keep in step with the scroll: the hairline, which appears
     once the masthead is behind you, and the section mark.

     The mark follows the section whose heading most recently passed the
     reading line (a third of the way down the viewport). Scroll position,
     not intersection ratio: a tall case and a short one should feel the
     same. "Also built" has no mark of its own — it is more work, so it
     stays under Work, which is where its heading sits in the order. */

  var bar = document.getElementById("topbar");

  var links = Array.prototype.slice.call(document.querySelectorAll(".secnav a[data-spy]"));
  var targets = links.map(function (a) {
    return { link: a, el: document.getElementById(a.dataset.spy) };
  }).filter(function (t) { return t.el; });

  var current = null;
  var scrolled = null;

  function offsetTop(el) {
    var y = 0;
    for (var n = el; n; n = n.offsetParent) y += n.offsetTop;
    return y;
  }

  function update() {
    if (bar) {
      var isScrolled = window.scrollY > 8;
      if (isScrolled !== scrolled) {
        bar.classList.toggle("is-scrolled", isScrolled);
        scrolled = isScrolled;
      }
    }

    if (!targets.length) return;

    var line = window.scrollY + window.innerHeight * 0.33;
    var active = null;   /* in the masthead, nothing is current yet */

    for (var i = 0; i < targets.length; i++) {
      if (offsetTop(targets[i].el) <= line) active = targets[i];
    }
    /* at the very bottom the last section wins, however short it is */
    if (window.innerHeight + window.scrollY >= document.body.offsetHeight - 4) {
      active = targets[targets.length - 1];
    }
    if (active === current) return;
    if (current) current.link.removeAttribute("aria-current");
    if (active) active.link.setAttribute("aria-current", "true");
    current = active;
  }

  var ticking = false;
  function onScroll() {
    if (ticking) return;
    ticking = true;
    requestAnimationFrame(function () { update(); ticking = false; });
  }

  window.addEventListener("scroll", onScroll, { passive: true });
  window.addEventListener("resize", onScroll, { passive: true });
  update();
})();

/* --- for whoever opens the console ----------------------------------------
   The ridge from Lyderhorn to Ulriken as the camera on the front page sees
   it, from the bake's own skyline (tools/console_art.py writes ART), and
   where to read how it is made. Once per tab. */
(function () {
  if (!window.console || sessionStorage.getItem("hello")) return;
  try { sessionStorage.setItem("hello", "1"); } catch (e) { /* private mode */ }
  /* console-art:start */
  var ART = "██▇▆▃▃▃▃▄▄▄▂\n█████████████▇▆▅▄▃▂▂▃▆▆▆▆▅▂▁                                  ▁▁\n████████████████████████████▇▄▂                        ▁▂▃▅▆▇███\n████████████████████████████████▇██▇▇▇▇▇▆▅▅▃▁       ▂▆██████████\n█████████████████████████████████████████████████▇▆▇████████████\n                       ^ Ulriken, 643 m";
  /* console-art:end */
  var nb = document.documentElement.getAttribute("lang") === "nb";
  var mono = "font-family: ui-monospace, monospace; line-height: 1.15;";
  console.log("%c" + ART, mono + " color: #c9a86a;");
  console.log("%c" + (nb
    ? "Hei. Byen på forsiden tegnes i nettleseren din med WebGL2, fra Kartverkets laserdata, uten biblioteker og uten byggesteg."
    : "Hi. The city on the front page is drawn in your browser with WebGL2, from Kartverket’s laser survey, with no libraries and no build step.")
    + "\n" + (nb ? "Slik er det gjort, med hvert tall sjekket: " : "How it is made, every number checked: ") + location.origin + "/kolofon.html"
    + "\n" + (nb ? "Kildekoden: " : "The source: ") + "https://github.com/CemenBakinDev/CemenBakinDev.github.io"
    + "\n" + (nb ? "Oppdrag: " : "Work: ") + "kontakt@alexanderfomin.no",
    mono + " color: inherit;");
})();

/* --- offline ---------------------------------------------------------------
   sw.js keeps what this browser has loaded from the site, so it opens
   without a network. It starts after the page has loaded; this tells it what
   the page already had by then, which it takes from the browser's cache. */
(function () {
  if (!("serviceWorker" in navigator) || location.protocol !== "https:" && location.hostname !== "127.0.0.1" && location.hostname !== "localhost") return;
  window.addEventListener("load", function () {
    navigator.serviceWorker.register("/sw.js").then(function () {
      return navigator.serviceWorker.ready;
    }).then(function (reg) {
      var page = location.href.split("#")[0];
      var keep = [page].concat(performance.getEntriesByType("resource").map(function (r) { return r.name; }));
      if (reg.active) reg.active.postMessage({ page: page, keep: keep });
    }).catch(function () { /* no worker: the site works as before, online */ });
  });
})();

