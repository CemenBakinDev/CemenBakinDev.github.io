/* Which still the front page opens on: the one nearest the light in Bergen
   right now, by the sun's height (day above 4 degrees, dusk down to -5, the
   blue hour down to -14, night below). The borders are where the live scene,
   rendered at many heights, stops looking most like one still and starts
   looking like the next. The sun comes from the usual short series for its
   declination and the equation of time, within about a degree of
   bergen/astro.js (tools/check_light.mjs runs this file against it over two
   years). tools/first_screen.py copies it into the head of index.html, so it
   runs before anything is fetched; without JavaScript the page shows dusk. */
(function () {
  var d = new Date(), r = Math.PI / 180,
      n = (d - Date.UTC(d.getUTCFullYear(), 0, 1)) / 864e5,
      g = 2 * Math.PI * n / 365.25,
      dec = 0.006918 - 0.399912 * Math.cos(g) + 0.070257 * Math.sin(g)
          - 0.006758 * Math.cos(2 * g) + 0.000907 * Math.sin(2 * g),
      eot = 229.18 * (0.000075 + 0.001868 * Math.cos(g) - 0.032077 * Math.sin(g)
          - 0.014615 * Math.cos(2 * g) - 0.040849 * Math.sin(2 * g)),
      hour = ((n % 1) * 1440 + eot + 4 * 5.32) / 4 - 180,
      sun = Math.asin(Math.sin(60.39 * r) * Math.sin(dec)
          + Math.cos(60.39 * r) * Math.cos(dec) * Math.cos(hour * r)) / r,
      light = sun >= 4 ? "day" : sun >= -5 ? "dusk" : sun >= -14 ? "blue" : "night",
      root = document.documentElement,
      shape = matchMedia("(max-aspect-ratio: 4/5)").matches ? "tall" : "wide",
      url = "assets/bergen/poster-" + light + "-" + shape + ".webp",
      link = document.createElement("link"), done = false;
  root.setAttribute("data-light", light);
  /* Fetched first, and faded in over its blurred copy once it can be drawn
     whole (or after four seconds whatever happened, so it is never held). */
  var show = function () { if (!done) { done = true; root.classList.add("poster-in"); } };
  link.rel = "preload"; link.as = "image"; link.href = url;
  link.setAttribute("fetchpriority", "high");
  link.onload = function () {
    var im = new Image();
    im.src = url;
    im.decode ? im.decode().then(show, show) : show();
  };
  link.onerror = show;
  setTimeout(show, 4000);
  document.head.appendChild(link);
})();
