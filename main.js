/* Alexander Fomin — portfolio
   Four small jobs: remember the language, remember the theme, keep the bar
   pointing at wherever you actually are, and drive the two buttons on the
   websites track. Nothing else.
   The page is fully readable with this file blocked — the track is a real
   scroll container, so it still scrolls without the buttons. */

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
    "prev":           ["Previous", "Forrige"],
    "next":           ["Next", "Neste"],
    "work":           ["Work", "Arbeid"],
    "tongues":        ["Languages", "Språk"],
    "cue":            ["Go to the work", "Gå til arbeidet"],
    "track-sites":    ["Client websites, scrolls sideways", "Kundenettsider, ruller sidelengs"],
    "track-software": ["Software projects, scrolls sideways", "Programvareprosjekter, ruller sidelengs"]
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
    "leadbot": ["Leadbot's review table: five businesses, each with a verdict chip reading bad site, social only, no site, or has a good site.",
       "Leadbots vurderingstabell: fem bedrifter, hver med en merkelapp som sier dårlig side, kun sosiale medier, ingen side, eller har en god side."],
    "timeheist": ["A contact sheet of twelve procedurally generated islands seen from above, each labelled with its name, coastline roundness percentage and summit height.",
       "Et kontaktark med tolv prosedyregenererte øyer sett ovenfra, hver merket med navn, kystlinjens rundhet i prosent og topphøyde."],
    "blurt": ["Blurt's opening screen on a phone: the wordmark set in a serif face, the line One prompt a day. Two minutes to answer, and yesterday's top post.",
       "Blurts åpningsskjerm på mobil: navnetrekket satt i en antikva, linjen One prompt a day. Two minutes to answer, og gårsdagens toppinnlegg."],
    "daedalus": ["The desktop with Monet's Impression, Sunrise as the wallpaper: a terminal with system information at the top left, the bar along the top, and the equaliser panel open on the right with its curve and spectrum.",
       "Skrivebordet med Monets Impression, soleil levant som bakgrunn: en terminal med systeminformasjon øverst til venstre, statuslinja langs toppen og equalizer-panelet åpent til høyre, med kurve og spekter."],
    "papercut": ["Papercut Labs' landing page listing PodNameFix, STLTidy and RefCheck, each with a one-line audience and a call to action.",
       "Papercut Labs' landingsside med PodNameFix, STLTidy og RefCheck, hver med én linje om hvem det er for og en handling."]
  };

  var labelled = Array.prototype.slice.call(document.querySelectorAll("[data-l10n]"));
  var described = Array.prototype.slice.call(document.querySelectorAll("[data-l10n-alt]"));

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


  /* --- the project tracks ------------------------------------------------
     Each section holds a row of small cards and a stack of full write-ups.
     Without this file the write-ups are all simply open and the row is an
     ordinary scrollable strip — so the enhancement is collapsing them, not
     revealing them, and nothing is unreachable if the script never runs. */

  var reduced = window.matchMedia("(prefers-reduced-motion: reduce)");

  Array.prototype.forEach.call(document.querySelectorAll(".track"), function (track) {
    var sec     = track.closest("section");
    if (!sec) return;
    var cards   = Array.prototype.slice.call(sec.querySelectorAll(".pcard"));
    var count   = sec.querySelector("[data-count]");
    var total   = sec.querySelector("[data-total]");
    var btns    = Array.prototype.slice.call(sec.querySelectorAll("[data-track]"));
    if (!cards.length) return;

    sec.setAttribute("data-enhanced", "");

    /* -- the row -- */

    /* The counter measures screenfuls, not cards. Counting cards claimed
       "1 / 5" on a row that showed all five at once and had nothing to
       scroll to — the number has to describe what moves, not what exists. */

    function pages() {
      return Math.max(1, Math.ceil((track.scrollWidth - 4) / track.clientWidth));
    }

    /* Measured against the distance that actually scrolls, not against whole
       screenfuls: the last page is usually a partial one, and dividing by
       clientWidth left the counter reading 1 while sitting at the far end. */
    function page() {
      var n = pages();
      var max = track.scrollWidth - track.clientWidth;
      if (n <= 1 || max <= 0) return 1;
      return 1 + Math.round((track.scrollLeft / max) * (n - 1));
    }

    function sync() {
      var n = pages();
      /* A row with one screenful has nothing to drive, so it shows no controls. */
      sec.classList.toggle("no-scroll", n <= 1);

      if (total) total.textContent = String(n);
      if (count) count.textContent = String(page());

      /* aria-disabled rather than disabled: a keyboard user paging to the end
         would otherwise have the focused button disabled underneath them, and
         the browser hands focus back to <body>. The click handler no-ops
         instead, so the button stays focusable and Tab order survives. */
      var atStart = track.scrollLeft <= 4;
      var atEnd = track.scrollLeft >= track.scrollWidth - track.clientWidth - 4;
      btns.forEach(function (b) {
        b.setAttribute("aria-disabled",
          String(b.dataset.track === "prev" ? atStart : atEnd));
      });
    }

    btns.forEach(function (b) {
      b.addEventListener("click", function () {
        if (b.getAttribute("aria-disabled") === "true") return;
        var dir = b.dataset.track === "next" ? 1 : -1;
        track.scrollBy({ left: dir * track.clientWidth,
                         behavior: reduced.matches ? "auto" : "smooth" });
      });
    });

    var ticking = false;
    track.addEventListener("scroll", function () {
      if (ticking) return;
      ticking = true;
      requestAnimationFrame(function () { sync(); ticking = false; });
    }, { passive: true });
    window.addEventListener("resize", sync, { passive: true });

    /* -- opening a project -- */

    function close(card) {
      var panel = document.getElementById(card.dataset.detail);
      card.setAttribute("aria-expanded", "false");
      card.classList.remove("is-open");
      if (panel) panel.classList.remove("is-open");
    }

    function open(card, focusPanel) {
      cards.forEach(function (c) { if (c !== card) close(c); });
      var panel = document.getElementById(card.dataset.detail);
      if (!panel) return;
      card.setAttribute("aria-expanded", "true");
      card.classList.add("is-open");
      panel.classList.add("is-open");
      if (focusPanel) {
        panel.scrollIntoView({ behavior: reduced.matches ? "auto" : "smooth", block: "nearest" });
      }
    }

    cards.forEach(function (card) {
      card.addEventListener("click", function (e) {
        e.preventDefault();
        if (card.getAttribute("aria-expanded") === "true") { close(card); return; }
        open(card, true);
        history.replaceState(null, "", "#" + card.dataset.detail);
      });
    });

    Array.prototype.forEach.call(sec.querySelectorAll("[data-close]"), function (b) {
      b.addEventListener("click", function () {
        var panel = b.closest(".detail");
        var card = cards.filter(function (c) { return c.dataset.detail === panel.id; })[0];
        if (!card) return;
        close(card);
        card.focus();
        card.scrollIntoView({ behavior: reduced.matches ? "auto" : "smooth",
                              block: "nearest", inline: "nearest" });
      });
    });

    sec.addEventListener("keydown", function (e) {
      if (e.key !== "Escape") return;
      var openCard = cards.filter(function (c) {
        return c.getAttribute("aria-expanded") === "true";
      })[0];
      if (openCard) { close(openCard); openCard.focus(); }
    });

    /* A link straight to a project opens it; otherwise the first one is
       already open. Landing with everything shut made the track a row of
       pictures with nothing to read, and left the section under it empty —
       the same reason the Norwegian introduction opens on the home page.
       Neither case scrolls: the reader still starts at the top of the
       section, with text already under the row. */
    var hash = (location.hash || "").slice(1);
    var deep = cards.filter(function (c) { return c.dataset.detail === hash; })[0];
    open(deep || cards[0], false);

    sync();
  });

  /* --- the three languages -----------------------------------------------
     Each sentence opens the same introduction written in that language. The
     introductions are open in the markup, so with this file blocked all three
     are simply readable; the enhancement is the closing. */

  var tongues = document.getElementById("tongues");
  if (tongues) {
    var lines = Array.prototype.slice.call(tongues.querySelectorAll(".tongue"));
    if (lines.length) {
      tongues.setAttribute("data-enhanced", "");

      var shutBio = function (btn) {
        var b = document.getElementById(btn.getAttribute("aria-controls"));
        btn.setAttribute("aria-expanded", "false");
        if (b) b.classList.remove("is-open");
      };

      var openBio = function (btn) {
        var b = document.getElementById(btn.getAttribute("aria-controls"));
        if (!b) return;
        lines.forEach(shutBio);
        btn.setAttribute("aria-expanded", "true");
        /* restart the stagger even when the same panel is reopened */
        b.classList.remove("is-open");
        void b.offsetWidth;
        b.classList.add("is-open");
      };

      lines.forEach(function (btn) {
        btn.addEventListener("click", function () {
          if (btn.getAttribute("aria-expanded") === "true") { shutBio(btn); return; }
          openBio(btn);
        });
      });

      /* The Norwegian line is open on arrival: the clients this page is for
         are Norwegian, and a section whose whole point is "pick one" should
         not open showing nothing picked. */
      var first = lines.filter(function (b) {
        return b.getAttribute("lang") === "nb";
      })[0] || lines[0];
      if (first) openBio(first);

      tongues.addEventListener("keydown", function (e) {
        if (e.key !== "Escape") return;
        var open = lines.filter(function (b) {
          return b.getAttribute("aria-expanded") === "true";
        })[0];
        if (open) { shutBio(open); open.focus(); }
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
