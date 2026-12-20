# Alexander Fomin: portfolio (alexanderfomin.no)

Hand-written pages and a real-time WebGL2 renderer. No framework, no
libraries, no build step for the pages, no tracking: what is in this directory
is exactly what gets served. The only build step is the data bake, which is a
script you run when the source data should change, not on deploy. One copy
step sits beside it: index.html carries first.css and fonts/fonts.css inline,
without their comments, so its first screen fits in the first 14 KB
(`python3 tools/first_screen.py` after editing either, after a bake, and after
bumping `?v=`; `--check` says whether index.html is stale).

```
index.html        the opening scene, the languages, the work index, the figures
nettsider.html    the client websites, as chapters
programvare.html  the software, as chapters
kolofon.html      the colophon: each goal, how it was tested, the numbers
404.html          the missing page (root-absolute paths, see below)
robots.txt        allow everything, and point at the sitemap
sitemap.xml       the four real pages
first.css         the first screen: tokens, reset, the bar, the opening scene
                  (copied into index.html by tools/first_screen.py)
styles.css        everything else: layout below the fold, the other pages,
                  and the print stylesheet
fonts/            the three families, self-hosted (Latin subset, SIL OFL), the
                  Russian line's Cyrillic letters and the serif's figure one
                  (Instrument Serif's reads as an l) from Noto Serif Display, and
                  fallback faces scaled to their widths (tools/fallbacks.html
                  measures them), so nothing moves when a font arrives
sw.js             the offline copy: keeps what this browser loaded, see Offline
light.js          picks the still for the light outside; copied inline into
                  index.html's head by tools/first_screen.py
main.js           language memory, theme memory, the bar, the introductions,
                  and the console greeting (its skyline is written by
                  tools/console_art.py from skyline.svg; rerun after a bake)
home.js           starts the opening scene, writes its readout, places the
                  summit labels, the time control (dial, moments, drag), and
                  the screenshot that follows the pointer
bergen/           the renderer: astro.js (sun, moon, planets, stars), weather.js
                  (MET + NOAA, cached by Expires), calendar.js (which
                  decorations a moment gets, and the firework schedule),
                  floibanen.js (the funicular's two cars on Fløyen's
                  timetable), shaders.js, renderer.js (WebGL2 passes), scene.js (loads
                  the bake, the camera, the clock, the frame loop, adaptive
                  resolution, and a frame a minute on a device too slow for
                  it), gl.js (the one context, and whether it is drawn in
                  software, which keeps the still behind a button)
assets/           screenshots as webp, the favicon, share.jpg
assets/bergen/    the bake's output: terrain.bin, buildings.bin, stars.bin,
                  scene.json, skyline.svg, the eight poster stills (four
                  lights, wide and tall), roads.bin (the street lights),
                  floibanen.json (the funicular's line, tunnels and stops),
                  and decor.json (where the lights and flags go)
tools/            bake_bergen.py (the data bake), bake_roads.py (roads.bin,
                  from OpenStreetMap's roads), bake_floibanen.py
                  (floibanen.json, from OpenStreetMap's line and the terrain
                  bake's cached tiles), bake_decor.py (decor.json, from
                  buildings.bin and OpenStreetMap), check_astro.mjs and
                  check_astro.py (the accuracy checks the colophon quotes),
                  check_floibanen.mjs (a year of the funicular against
                  Fløyen's rules)
```

## The opening scene

The home page opens on Bergen as it is this minute: Kartverket's terrain and
surface models, OpenStreetMap buildings raised to laser-measured heights, the
sun, moon and stars computed for the instant, and MET Norway's weather and
NOAA's Kp index fetched straight from the browser (both send
`Access-Control-Allow-Origin: *`). `kolofon.html` is the public write-up, with
every number; keep it true when anything here changes.

**The page never waits on it.** The hero ships with four still frames rendered
by the same code (`assets/bergen/poster-{day,dusk,blue,night}-{wide,tall}.webp`)
and a caption for each that says it is a still and of when. `light.js`, inline
in the head, picks the one nearest the light outside by the sun's height over
Bergen (day above 4 degrees, dusk down to -5, blue hour down to -14, night),
starts fetching it before anything else, and fades it in over its 32-pixel
copy once decoded; without JavaScript the page shows dusk. The borders are
where the live scene, rendered at thirteen sun heights, stopped being nearest
(by pixel distance at 64 x 36) to one still and became nearest to the next;
`node tools/check_light.mjs` runs light.js against astro.js over two years.
`home.js` drops the captions of the stills not shown, imports the renderer
when the page is idle, checks for WebGL2 first (so a browser that cannot draw
never downloads the megabyte of terrain), and fades the canvas in
over the still after the first frame. It stays on the still with no WebGL2,
with Save-Data (a button offers the live scene and says what it costs), or on
any error. Reduced motion renders one frame and redraws it once a minute, and
whenever the visitor picks another moment.

**Moving through time.** `api.setTime(ms)` pins the scene's clock to a moment,
and it runs on from there, so a preset still moves; `setTime(null)` goes back
to now. `home.js` drives it from the dial, the moment buttons and a sideways
drag (a screen's width is a day). A pinned moment inside MET's forecast is
drawn with the forecast for that step; outside it, `scene.js` uses an ordinary
sky for the month and reports `wxSource: "assumed"`, and the readout then
shows no temperature or wind. Keep it that way: an invented number in the
caption is exactly what the colophon promises not to show.

**Street lights.** `tools/bake_roads.py` (after `bake_bergen.py`, which it
reads) lights OpenStreetMap's roads where they run through built-up land or are
tagged lit, a lamp every 25 to 40 m by road class, and keeps the lamps the
camera can see: inside its widest view, within 15 km, and in sight of it from
somewhere in its drift (a sight line marched through the heights the page
draws). It caches its Overpass answer in `tools/.cache/roads.json` (76 MB).
`scene.js` puts each lamp on the surface at a pole's height and gives it a
switch-on sun height; `STREET_VS` draws them as glow points in both passes,
like the decorations. Re-bake after moving the camera. If `roads.bin` is
missing the scene draws without it.

**Decorations.** December gets lights (Bryggen's harbour gables, the quay of
Vågen, the tree on Torgallmenningen), May gets flags, and 31 December 16:00 to
5 January gets fireworks. `bergen/calendar.js` decides, in Europe/Oslo time;
`decor.json` loads only when a month needs it. Rockets are a pure function of
the time (a hash per quarter second), so there is no state to keep. Re-bake
`decor.json` with `tools/bake_decor.py` after `bake_bergen.py`; it caches its
Overpass answer in `tools/.cache/vagen.json`.

**Re-baking.** `tools/bake_bergen.py` fetches from Kartverket's WCS, Overpass
and the Yale BSC mirror into `tools/.cache/` (gitignored) and writes
`assets/bergen/`. It needs numpy, tifffile, pyproj, pillow and imagecodecs.
The camera is fixed in the bake (`CAMERA`), because the bake decides what the
camera can see: terrain outside that wedge ships at 100 m, beyond 9 km at 50 m.
Moving the camera means re-baking. The view also tilts down at run time,
1.5° on a wide screen and up to 7° below an aspect of 0.5 (`tilt` in
`bergen/scene.js`), so the shore sits clear above the hero's text and a phone
sees the city higher and more fjord under the name; that changes the pitch
only, so it needs no re-bake, but the stills must be re-rendered after
changing it.

**Re-rendering the posters and share image.** A gitignored lab page
(`_lab.html`, not in the repo) drives `bergen/scene.js` with a fixed time and
weather, `&still&scale=1&clean`. The stills, 1920 x 1080 and 860 x 1864, saved
as webp at quality 78: dusk at 2026-12-12 14:45 UTC, blue hour at 15:50 UTC,
night at 20:30 UTC, all with `wx=0.15,0.05,0,0,-1,0.7,120,1`; day at
2026-08-20 12:00 UTC with `wx=0.15,0.05,0,0,16,0.6,200,2`. The captions in
index.html give those moments in Norwegian time. The share image is the dusk
frame at 1200 x 630 with the name set over it. Run `tools/first_screen.py`
after a re-render (it makes the 32-pixel copies).

**Fløibanen.** `bergen/floibanen.js` holds the timetable as rules, read off
floyen.no/floibanen/apningstider on 2026-12-13 (opening hours, the :00/:30
rhythm outside 10-19, the summer stops) plus the departure board's 10:00,
10:15 direct, 10:30 for the quarter hours. When Fløyen changes its timetable,
change the rules there and in `tools/check_floibanen.mjs`, which writes them
out independently, then run it (about 1.5 min a year). The line is baked by
`tools/bake_floibanen.py` from OpenStreetMap and the terrain bake's cached
tiles; its heights must come from the same terrain the page draws, or a car
floats over the hillside or sinks into it. The cars are drawn a little nearer
than they run, like the street lights, because the far terrain mesh is coarser
than the rails' heights; their lights ride at the end of the street lights'
buffer (`Renderer.setStreets`), so they cost no draw call of their own.

**The name in the fjord.** `home.js` (nameSheet) draws the h1's words into a
canvas where the h1 sets them and hands it to `api.setName`; `bergen/scene.js`
(nameAt) stands that sheet on the water each frame so it covers the type, and
the renderer draws it only into the mirror pass. It redraws the sheet whenever
the h1 moves against the canvas, so a change to the hero's type or layout needs
nothing else. To check the alignment, draw the sheet in the main pass with
depth writes on and outline the h1 in red (`-webkit-text-stroke`): the sheet's
glyphs must sit inside the outlines. Test it on calm water by rewriting MET's
`wind_speed` in the browser (Playwright `page.route`); today's wind breaks it up
too much to judge.

**Valley fog.** MET's `fog_area_fraction` (`c.fog`, 0-1) drives a layer, not a
global grey. `fogShape` (three octaves of value noise read with a smooth step
between texels, drifting with the wind) gives the top and a thickness, and is
baked with the town's blurred lamps (`Renderer.glowMap`, from the lit-area
map) into a 1024 x 1024 map over the grid (`FOG_BAKE_FS`: R top, G lamps, B
thickness), redrawn a quarter per frame when the fog has drifted 1.5 m. Its
cover thresholds are set so the share of ground under a bank equals MET's
fraction within a few per cent (measured on the noise). `fogWalk` integrates
the optical depth along a ray exactly through the layer, top up to 1.4 x
`fogMax()` (30-130 m), density falling off over most of its height, in
stretches at fixed distances (420 m, then doubling), with the map read at the
stretch ends and run straight between them. The first 420-1420 m from the
camera fade in on purpose. At night the fog glows where G says there are lamps
under it. Fog also thickens the general haze (`hazeK`) and greys it, dims the
stars, and windows and street lights go dimmer and bigger in it (halos); a
summit plaque hides while its summit is in low cloud (`clouded` in scene.js,
the shader's own rule). Every caller tests `uWx.z > 0.0`, and `fogAt` in
scene.js zeroes MET's traces under 3 % and eases changes over a few seconds,
so a day without fog pays nothing and renders as before. Cost with fog at
70 %: about 1.7 ms by day and 1.9 ms at night at 1440 x 900 (`_lab.html` with `wx=...,0.7,...`, median of
`__api.bench(250, 1)`). Traps found while tuning: a stretch boundary chosen
per ray gave buildings hard cut-out edges; the clear zone taken per stretch
drew a straight seam across the water; one map read per stretch drew lines
across the far water where stretches meet; plain bilinear noise made the top
a row of tents; a ray leaving the layer at `fogMax()` while banks rise above
it cut their tops level; computing the noise per pixel cost twice the baked
map; and a glow by distance alone lit the open fjord at night like a slab.

**Checking it.** `node tools/check_astro.mjs 2026-12-12` compares rise and set
times with MET's sunrise API; `node tools/check_astro.mjs --dump > a.json &&
python3 tools/check_astro.py a.json` compares positions with astropy (the
planets included); `node tools/check_planet_mags.mjs <dates>` compares the
planets' brightness with JPL Horizons, and `node tools/check_met_year.mjs`
the rise and set times with MET over a year (both need network). MET's day
runs from solar midnight to solar midnight (`when.interval` in its answer):
compare over that window or moonrises near midnight land on the wrong day.
`kolofon.js` runs the same comparison for today in the reader's browser. Frame
times in the colophon were measured with `bench()` on the scene API, which
renders frames back to back and waits for the GPU after each.

**Frame pacing.** The loop in scene.js moves the resolution, never the frame
rate: an average over 21 ms steps down, under 17.5 ms climbs back. An average
hides a frame that misses vsync one time in thirty, so it also keeps the last
120 frame times and counts those over 1.5 x the screen's beat, read as their
20th percentile (a 50 Hz screen's 20 ms is on time); more than three, and it
steps down 8 % and stays under that scale for five minutes. The first two
seconds after the first frame are not judged: shaders compile on first draw
and frames run 33-50 ms there, which dropped the resolution on load in 4 of 6
runs before. Test it with `_lab.html` without `scale=`, sampling
`__state.scale` every few seconds, with fog at night (`wx=...,0.7,...`).

**Pages, not templates.** The shell (head, top bar, contact field) is repeated
in each file rather than templated; a change to the bar has to be made in all
five. If you add a page, copy an existing one and change the
`aria-current="page"` in its nav.

**Bump `?v=` when you edit the CSS or the JS.** Pages serves everything with
`cache-control: max-age=600`, so a returning visitor can run an old script
against new HTML for ten minutes after a deploy, which looks exactly like the
fix not working, and was reported as such. Every page links its assets as
`styles.css?v=N`, `main.js?v=N`, `fonts/fonts.css?v=N`, and the home page
imports `bergen/scene.js?v=N` from `home.js`; raise N everywhere at once,
`sw.js` included (its VERSION drops kept files of other versions), then run
`tools/first_screen.py`.

**Offline.** `sw.js` keeps what a browser has loaded from the site and nothing
more: main.js hands it the list of files the page loaded before the worker
started, and it keeps every later same-origin file as it passes. Pages are
network first (the kept copy after four seconds, on an error, or offline),
`?v=` files are kept copy first, the rest kept copy first and refreshed behind.
Without a network `bergen/weather.js` falls back to the last forecast in
localStorage and the readout dates it. To test it for real, Playwright's
`setOffline` is not enough (a worker-controlled page still reached MET): serve
on a spare port, load, stop the server, relaunch the browser with
`--host-resolver-rules="MAP * ~NOTFOUND"` and clear its HTTP cache.

**Moving between them** uses cross-document view transitions where the browser
has them (`@view-transition { navigation: auto }` sits in each head) and a
`page-in` keyframe everywhere else. It has no fill mode: if the animation never
runs, the content is simply there.

## Run it locally

```sh
python3 -m http.server 8088     # then open http://127.0.0.1:8088
```

## Editing

**The share card is generated from the site, not drawn.** `assets/share.jpg` is
the renderer's own 1200 × 630 frame of the opening scene with the name set over
it in the site's type, so the preview cannot drift from the design and nothing
in it is stock (see "Re-rendering the posters" above). It is referenced
absolutely (`https://alexanderfomin.no/assets/share.jpg`), because a relative
`og:image` is ignored by most crawlers.

**An `aria-label` cannot ship twice, and neither can `alt`.** Visible copy is
duplicated and the CSS picks one, but an attribute has a single value, so the
control names live in `LABELS` and the image descriptions in `ALTS`, both in
`main.js`, and both follow the switch. They ship Norwegian in the markup with
everything else. A new labelled control needs `data-l10n="<key>"`; a new
screenshot needs `data-l10n-alt="<key>"` and a pair in `ALTS`. Write those
strings with real characters — `ø`, not `&oslash;`. An HTML entity is inert
inside a JavaScript string and reaches the page as literal `f&oslash;lger`,
which is what happened the first time these were written.

**Copy.** Every translatable element ships twice, marked `lang="en"` and
`lang="nb"`; CSS shows one and hides the other. Edit both, or the language
toggle will show a gap. There is no string table to keep in sync.

**Norwegian is the default, unconditionally.** Every file ships as
`<html lang="nb" data-lang="nb">`, so the page is Norwegian before a line of
script runs, and the `<title>` and meta descriptions are Norwegian to match the
declared language. `main.js` no longer sniffs `navigator.language` — it was the
only thing that could put a Norwegian client on an English page, and the
clients this site is for are Norwegian. Only a remembered choice from the EN/NO
switch moves it. If you add a page, set both attributes and press the NO button
(`aria-pressed="true"`), not EN.

**Colour.** The page has **no accent colour**, and that is the rule the whole
design hangs on: every colour a visitor sees belongs to the work being shown —
Eltervåg's red, LC Pulverlakk's gold, the screenshots. Emphasis is contrast, an
underline, or a dot. If you add a hue to the chrome, the client sites stop being
the loudest thing on the page.

Dark is the ground the page was designed on. `:root` is the dark palette; light
is re-declared under `[data-theme="light"]` and under a light OS. `--ink-3`
carries every mono label — if you change it, check it stays above 4.5:1 on
`--ground` in *both* themes; it was under before.

**Type.** Three faces with three jobs. Instrument Serif appears exactly four
times — the name, the project titles, and the two closing statements. Schibsted
Grotesk (a grotesque commissioned by the Norwegian media group) does everything
readable. IBM Plex Mono is labels and data only.

**Depth.** Exactly one thing on the page is lifted off the ground: `.frame`,
the stage a screenshot sits on. Nothing else gets a shadow, and nothing else is
a card — that is what keeps the evidence reading as the point.

**A new project.** Three pieces go together: a row in the home page's work
index (`.index`, with `data-shot` pointing at its screenshot), an
`<a class="pcard" href="#d-NAME">` in its page's `.track`, and a
`<div class="detail" id="d-NAME">` in that page's `.details`. A website also
needs a desktop shot and a phone shot, captured at 1440×900 and 390×844.

**What the intro is for.** It says what is on offer, in plain terms, because a
row of screenshots does not: a visitor who has not met you cannot tell from
three thumbnails whether you design, build, write the copy, or only assemble
something. Keep every claim in it traceable to a case below — the haulage
firm's phone number and the coating shop's corrosion class are both quoted from
the panels, and Leadbot's 405 tests and Time Heist's 41 700 lines are the same
numbers the cases carry.

**Chapters, since v12.** The work pages used to put their projects in a
sideways row of cards that opened one write-up at a time. It hid most of the
work behind a scroll few people made, and opening one project closed another.
The row is now a table of contents made of plain links, and every write-up is
open beneath it as a numbered chapter (`.details` / `.detail`, numbered by a CSS
counter). The old row and panel rules are still in `styles.css`, overridden in
the "chapters" section, with their history in git.

**The opening field** was `hero.js`'s seven drawn ridges until v12; it is now
the live scene described at the top of this file.

**The ridges interfere; they do not scroll.** Each layer is the sum of two
profiles at different spatial frequencies drifting in opposite directions
(`DRIFT`, `COUNTER`, `BLEND` at the top of the file). A single profile pushed
sideways is rigid — the skyline at the right edge is the one that reaches the
left edge a minute later, and it reads as a photograph being dragged past. Two
counter-drifting profiles never repeat, so crests rise, lean and sink into one
another while the mountain stays where it is. `REGAIN` scales the deviation back
up, because averaging two profiles narrows the swing and the ridges would
otherwise sit lower than `band()` asks for. `DRIFT` is slower than the old
scroll on purpose: the interference carries the motion now.

**The ridges are sized by the narrower dimension, not by the height.** Amplitude
and the vertical spread of the layers used to be fractions of `H` alone, and the
cycle count was fixed. A phone is a third of a laptop's width and just as tall,
so it drew the same number of ridges at the same height into a third of the
horizontal room: the peaks came out as stretched spikes running the length of
the screen. `unit()` is `min(H, W * 0.9)` and `cycles()` scales with width down
to a floor of 0.55, so a narrow screen gets fewer, broader, shorter ridges — a
horizon band rather than a comb. Both collapse to exactly the old values when
`W * 0.9 >= H`, which is every desktop shape, so the wide case is untouched.
`band(depth)` is the one description of the silhouette; the haze gradients and
the filled path both read from it, so they cannot drift apart.

Projects are not numbered: five of them are not a sequence, so the order
carries no meaning the reader needs.

**The studio's own site is one of the three cases.** `nettsider.html` shows two
client sites and soulscaler.no itself, and it comes first: the first `.pcard`
is both the leftmost one in a row that scrolls sideways and the one that opens
on arrival, so anything placed third is off the right edge until the reader
scrolls for it. Its numbers are counted off the live page (six services, two projects,
one repeated action), so re-count them if that page is rebuilt.

**Client credit, and the one personal role line.** The website cases still
credit `Studio: SoulScaler` per project and claim no individual role there,
because a studio credit is verifiable from soulscaler.no and a per-project one
is not. The role is stated once, about the person rather than about any single
case: `Software engineer at SoulScaler` / `Programvareingeniør i SoulScaler`, in
the hero (`.affil`), in the three introductions, and in the closing field on
every page. Every `SoulScaler` in a spec list links to soulscaler.no, so the
claim is one click from its check. Keep it that way — a role line is only worth
having if a client could read it back to you.

**A new section.** Give it an `id`, add an `<a href="#id" data-spy="id">` to
`.secnav`, and the bar picks it up. A section left out of the nav simply stays
under whichever marked section precedes it.

**Screenshots.** Real, running software only — nothing mocked up. Regenerate
with headless Chromium (note: it only paints what is visible at load, so to
photograph a section further down, serve a temporary `_*.html` copy with the
earlier sections set to `display:none`):

```sh
CHROME=~/.cache/ms-playwright/chromium-1234/chrome-linux64/chrome
"$CHROME" --headless --disable-gpu --hide-scrollbars \
  --window-size=1440,2000 --force-device-scale-factor=2 \
  --screenshot=out.png "http://127.0.0.1:PORT/"
```

Then crop and convert with Pillow (`quality=86, method=6`). The Leadbot image
must come from that tool's `rapport --demo` output, which uses invented
businesses — never from `oversikt.html`, which holds real leads, and never
including the page footer, which carries the client's registered address. The
current one (2026-12-13) is the demo's table at 1060 px with the actions and
website columns hidden, three of its rows, and the chips' glow switched off,
so its type is legible at the panel's width. Its priority stripe (a 36 px bar
of saturated blue on each row) and the table box's own rounded border are off
too: the site's panel frames and rounds the picture, and a second rounded box
inside it read as a box in a box.

**Numbers instead of paragraphs.** Each project leads with its `.count`: the
numerals set large in the serif, the words under each at reading size. This
is the page's own argument applied to itself: it claims a result should be a
number rather than an adjective. The four about the scene on the front page
(`.figures`) are the same component. One rule above, no rules between cells,
and a fixed track of four columns on a wide screen (two on a phone), so every
strip on the site keeps the same rhythm and a short one leaves columns empty
rather than stretching.

It went through a stat row of tiles first, big numeral over a small uppercase
label, and that was a mistake worth recording: it read as a template, and
worst where it mattered, Study Hub showing "0 DEPENDENCIES" beside "0
ACCOUNTS". The words stay ordinary text, so "0 accounts needed" is a claim.

Every figure must be checkable against the project's own output. Do not round
one up to look better, and do not invent one to balance the line. The
explanatory prose lives in the `<details>` under it.

**No "read more" on the cards.** The whole card is the link; an arrow and a
label inside it are furniture, and that pattern — screenshot, title, mono
subtitle, "Read more →" — is the stock generated card. The open state is
carried by the border.

**Motion must never be able to hide content.** Two rules, both learned by
shipping the bug: the panel's height is not interpolated (the
`grid-template-rows: 0fr → 1fr` trick resolves to zero here, opening the panel
to exactly its own padding), and the reveal animates `transform` only, never
`opacity`. An animation that stalls at its first frame would otherwise leave a
panel present, at full height, and invisible — with no error anywhere.

`page-in` — the arrival animation on `main`, `.hero-in` and `.hero-foot` — broke
that rule until 2026-09-09: it faded from `opacity: 0`, on the largest elements
on the site. It was caught by measuring the rendered colour of the name in a
screenshot (62 where `--ink` is 10) rather than by looking at it, which is worth
remembering: a fade mid-flight and a contrast bug are indistinguishable by eye.

**The home page is five beats.** The opening scene, the three languages, the
work index, the figures (four measured numbers about the scene, each explained
in the colophon), and the closing field with the address. The introduction
comes before the work: a visitor who has just read who this is should find the
work under that sentence, and the last line of each introduction, "Du kan se
det jeg har bygget nedenfor", points at it.

**The page ends where it began.** The closing field's skyline is the ridge
line seen from the opening scene's camera, traced through the same terrain by
the bake (`assets/bergen/skyline.svg`) and used as a CSS mask, so it takes the
theme's colours.

**Testing caveat, learned four times over.** Headless Chromium with
`--virtual-time-budget` freezes CSS transitions, CSS animations and
`performance.now()` at their first frame. Measuring a colour behind a
`transition`, or an element mid-`animation`, reports the *start* value and
looks exactly like a cascade bug. Twice in this project that cost a wrong
diagnosis. When measuring anything animated, disable the transition on the
element first (or pass `--force-prefers-reduced-motion`) and measure again
before believing the number.

**The bar carries a mark, not just a name.** The glyph is an A drawn as a
single peak with its crossbar, the same mountain the ridges draw, so the
initial and the opening field are one idea. It replaced the open C of the old
name on 2026-12-11. It is inlined in each page rather than linked as an `<img>`
so it takes `currentColor` and follows the theme; as an image it would have
stayed the favicon's fixed near-black on a light bar. The bar's peak is drawn
larger than the favicon's, because inside the rounded square the glyph is
inset by the square, and at the favicon's proportions on its own it read as a
stray letter rather than a mark. A hairline separates it from the name, which is what makes the two
read as one lockup.

**The three languages are shown, not claimed.** `#tongues` holds the same
sentence and the same introduction in Norwegian, English and Russian. Flags were considered and
rejected: a flag claims a country, not a language, and "fluent" written next to
your own name is exactly the unverifiable adjective the rest of this site
argues against. The old table that said "Norsk — FLUENT" three times is gone.

**One sentence at a time, under a switch (2026-12-13).** It used to show all
three sentences at once, the open one large and the other two smaller and grey,
with a mono hint under them. Two fresh-eyes reviewers in a row called it the
busiest spot on the site: four typographic voices in one block. Now `main.js`
shows one sentence, in the language the site is read in, with its introduction
beside it (under it on a phone), and adds a switch of three codes, `NO EN RU`,
set exactly as the bar's `EN NO`. Each code is named in its own language for a
screen reader (Norsk, English, Русский). Switching the site's language switches
the sentence. The markup holds the three as plain paragraphs, open, so with the
script blocked all three introductions are simply readable. The sentence and its
lines arrive by position only, never opacity: a stalled animation must not be
able to hide the text. Coming out of `display: none` restarts that by itself,
so the script has nothing to restart.

**The About blocks.** `.blocks` is a grid whose `gap: 1px` over a `--line`
background *is* the hairline grid — there are no borders on the blocks
themselves. That means an empty cell shows up as a grey rectangle, so the block
count has to fill its rows: with two columns, `.block-wide` spans both, and the
current set (languages wide, two half blocks, availability wide) leaves no hole.
Add a fifth block and you have to re-check that.

## Print

**One caveat from the split:** `Ctrl+P` no longer prints a complete CV from one
page. Each page prints its own part — the home page gives the summary, the
about blocks, the method and the contact details; the two work pages print
their projects. Printing all three gives the same document as before, in three
passes. If a single-press CV matters more than the split, that is the thing to
undo.

`⌘P` / `Ctrl+P` produces a CV: each project's summary line, its
specification strip and its one hard fact, without the images, the expanders or
the long-form prose. That layout is a self-contained block at the bottom of
`styles.css`. It prints the *About* block as two columns and forces `.specs` to
a fixed four, because A4 is narrower than every layout breakpoint on the page
and the responsive grids would otherwise collapse to one column each.

## The missing page

`404.html` is what GitHub Pages serves for any address that does not exist, and
it is served *at that address* — `/gamle/side/` included. Every path in it is
therefore root-absolute (`/styles.css`, `/main.js`, `/assets/…`): a relative one
would resolve against the missed address and the page would arrive unstyled at
exactly the moment it needs to look deliberate. It uses no CSS of its own — the
opening field with the number where the name goes — so it cannot drift from the
rest of the site.

## Deploying

Static hosting, nothing to configure. This repository is
`CemenBakinDev/CemenBakinDev.github.io`: push to **`master`** (not `main`) and
Pages serves the repository root at **https://alexanderfomin.no**.

**The old address redirects.** The site moved from cemenbakin.no to
alexanderfomin.no on 2026-12-12. A Pages custom domain belongs to exactly one
repository, so cemenbakin.no is served by a separate one,
`CemenBakinDev/cemenbakin.no`, holding nothing but redirect pages: a copy of
each page name and a `404.html`, all of which send the visitor to the same
path, query and `#fragment` on alexanderfomin.no. A new page here needs no
change there, since the `404.html` catches it.

**Contact:** kontakt@alexanderfomin.no, a forwarding address set up at the
registrar (domene.no) that delivers to the inbox the old address used. The
domain's MX and SPF records belong to that forwarding; leave them alone when
editing DNS.

**Still under the old name:** the LinkedIn and GitHub links in the four pages'
contact fields, because those accounts have not been renamed yet. A GitHub
rename also changes the `www` CNAME of both domains (they point at
`cemenbakindev.github.io`).

Both domains are registered outside Cloudflare (`ns1..3.dnsdomene.net`), with
apex A records to GitHub's four Pages addresses and `www` as a CNAME.

**If HTTPS is broken on the custom domain,** read `https_certificate` from
`gh api repos/CemenBakinDev/CemenBakinDev.github.io/pages` before waiting. An
absent object means provisioning was never requested and no amount of waiting
fixes it — remove the custom domain and re-add it (`cname: null`, then set it
again), which walks the state through `new` → `authorization_pending` →
`approved` in about a minute. A real state value means it is genuinely in
progress. Note that those API calls rewrite the repository's `CNAME` file, so
pull afterwards.
