/* The front page's still, fetched before anything else and faded in over its
   blurred copy once it can be drawn whole (or after four seconds whatever
   happened, so it is never held). tools/first_screen.py copies this into the
   head of index.html. */
(function () {
  var root = document.documentElement,
      url = "assets/bergen/poster-aurora-" + (matchMedia("(max-aspect-ratio: 4/5)").matches ? "tall" : "wide") + ".webp",
      link = document.createElement("link"),
      show = function () { root.classList.remove("poster-wait"); };
  root.classList.add("poster-wait");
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
