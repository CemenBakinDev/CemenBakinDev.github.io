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
index.html        the opening scene, the introduction, the work, the city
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
fonts/            Inter (400 to 700 with optical sizes, Latin, and Cyrillic for
                  the Russian introduction), IBM Plex Mono for code, both SIL
                  OFL, and Arial scaled to Inter's widths as the fallback
                  (tools/fallbacks.html measures it), so nothing moves when a
                  font arrives
sw.js             the offline copy: keeps what this browser loaded, see Offline
poster.js         fetches the still first and fades it in; copied inline into
                  index.html's head by tools/first_screen.py
main.js           language memory, theme memory, the bar, the introductions,
                  and the console greeting (its skyline is written by
                  tools/console_art.py from skyline.svg; rerun after a bake)
home.js           starts the opening scene, writes its readout, and the time
                  control (dial, moments, drag, Bergen now or the aurora)
bergen/           the renderer: astro.js (sun, moon, planets, stars), weather.js
                  (MET + NOAA, cached by Expires), calendar.js (which
                  decorations a moment gets, and the firework schedule),
                  floibanen.js (the funicular's two cars on Fløyen's
                  timetable), ocean.js (the waves), rain.js (where it rains,
                  by the radar), shaders.js, renderer.js (WebGL2 passes), scene.js (loads
                  the bake, the camera, the clock, the frame loop, adaptive
                  resolution, and a frame a minute on a device too slow for
                  it), gl.js (the one context, and whether it is drawn in
                  software, which keeps the still behind a button)
parts/            what the lower sections run, each only when it is near:
                  survey.js and survey-worker.js (the city as points), wall.js
                  and colour.js (Daedalus's colour script, to try), hole.js
                  (the missing page)
assets/           screenshots as webp, the favicon, share.jpg
assets/bergen/    the bake's output: terrain.bin, buildings.bin, stars.bin,
                  scene.json, skyline.svg, ridges.svg, the eight poster stills (four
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
                  Fløyen's rules), bake_ridges.py (ridges.svg, from the
                  shipped terrain), check_colour.mjs (colour.js against the
                  desktop's own vibe.py)
```

## The opening scene

The home page opens on Bergen as it is this minute: Kartverket's terrain and
surface models, OpenStreetMap buildings raised to laser-measured heights, the
sun, moon and stars computed for the instant, and MET Norway's weather and
NOAA's Kp index fetched straight from the browser (both send
`Access-Control-Allow-Origin: *`). `kolofon.html` is the public write-up, with
every number; keep it true when anything here changes.

**It opens on an aurora (v47, 2026-12-22).** The owner's ask: a sky that makes
people stop, and a button for Bergen as it is now. `opts.storm` in scene.js
draws one fixed night (`STORM_AT`, no moon, no Christmas lights) with its own
clear weather; the caption calls it imagined and gives the real weather beside
it, from the forecast already fetched. The curtains are geometry, not a
pattern: five ribbons (CURTAIN_VS) on lines in the plan that fold over
themselves, each point as bright as the length of sheet the eye looks along
(`vSeen`), with rays along the sheet's own length so they bunch in the folds
(CURTAIN_FS). Drawing them as noise per direction first gave vertical stripes,
then flat hills: neither can pass behind itself. Their glow is in `skyLUT`, so
the town and the fjord are lit by it (`uStorm`). NOAA's own aurora (SKY_FS) is
for *now* only. Going between skies is a dissolve (`dissolve` in home.js): the
canvas is copied as it is drawn (`api.grab`) and fades over the new one, so
night to noon never flashes; a jump in time also cuts the eased sea, fog and
rain (`setTime`). Winding the clock leaves the aurora for the same hour today.

The names over Ulriken, Fløibanen and the planets were taken away the same day
on the owner's word: they looked bad. Do not bring them back.

**The page never waits on it.** The hero ships with a still of that aurora
rendered by the same code (`assets/bergen/poster-aurora-{wide,tall}.webp`, the
lab page with `storm&still&clean&scale=1`) and a caption that says it is a
still. `poster.js`, inline in the head, starts fetching it before anything else
and fades it in over its 32-pixel copy once decoded; without JavaScript it
shows at once. The four other stills are further down the front page.
`home.js` imports the renderer when the page is idle, checks for WebGL2 first
(so a browser that cannot draw never downloads the megabyte of terrain), and
fades the canvas in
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
`decor.json` loads only when a month needs it. The lights are brighter than
life so a string reads from two kilometres, but they add up where they crowd:
Bryggen's gables at half a window a bulb, and the tree at 268 windows, bloomed
into a white blob mid-city (2026-12-21); a quarter of that keeps the threads.
Rockets are a pure function of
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

**How bright a day is.** The eye's target (`key` in scene.js) is mid-grey for a
low sun and rises with `high`, 0 below ten degrees of sun and 1 from about
thirty. Without it every noon was exposed like an evening, which two fresh-eyes
reviewers read as "dusk" at 11 on 17 May. The last pass gives a high sun the
contrast and colour the extra light costs (`uHigh`). December, dusk and night
never reach it. The day still and the colophon's terrain picture do.

**Re-rendering the posters and share image.** A gitignored lab page
(`_lab.html`, not in the repo) drives `bergen/scene.js` with a fixed time and
weather, `&still&scale=1&clean`. The stills, 1920 x 1080 and 860 x 1864, saved
as webp at quality 78, method 6 (Pillow's slowest, about 8 % smaller): dusk at 2026-12-12 14:45 UTC, blue hour at 15:50 UTC,
night at 20:30 UTC, all with `wx=0.15,0.05,0,0,-1,0.7,120,1`; day at
2026-08-20 12:00 UTC with `wx=0.15,0.05,0,0,16,0.6,200,2`. The captions in
index.html give those moments in Norwegian time. The share image is the
aurora still at 1200 x 630 with the name set over it. `poster-blue-1080.webp` is the
wide blue hour at 1080 x 608, quality 76, for the colophon's top on a phone: at
1920 it cost that page a Lighthouse point. Run `tools/first_screen.py`
after a re-render (it makes the 32-pixel copies). The gusts drift with the
page's own clock, not the scene's, so two renders of one moment differ in where
the water is rougher: render the day still a few times and keep the one whose
reflection reads best (the December ones, at 1 m/s, are mirrors either way).

A tall screen's camera turns 4.5 degrees left of a wide one's (`tall` in
scene.js), so Ulriken stands whole on a phone and Fløyen closes the picture; the
tall stills must be rendered with the same turn or they jump when the scene
takes over.

**The colophon's pictures** (`assets/bergen/colo-*.webp`, 1680 x 760) come from
the same lab page with `&cam=-1705,-1861,60,HEADING,PITCH,FOV`: sun 146,1.6,54
at 2026-12-22 09:20 UTC, terrain 125,2.6,44 at 2026-08-20 16:30, aurora 20,11,74
at 2026-12-10 22:00 with `kp=9`, midsummer 137,1.4,58 at 2026-06-21 21:30, New
Year 131,3.4,44 at 2026-12-31 23:02:27 (the second matters: most others catch a
burst at its first flash, a white blob), Fløibanen 113,3.2,26 at 2026-12-12 15:40,
fog 131,1.6,54 at 2026-12-12 14:30 with fog 0.8, waves 137,-5.5,50 at 2026-08-20
12:00 with `wx=0.35,0.1,0,0,14,0.6,300,15`, rain from the page's own camera (no
`cam`) at 2027-05-02 17:10 with `wx=0.4,0.1,0,0,10,0.75,250,4` and
`rates=0,0,1,0.5,3,2,2,1,3,3,3`, quality 80. The name is a crop of the live
page on calm water. Those that show windows go stale when the lamps' colour or
brightness changes in `shaders.js`; re-render them with the posters.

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
too much to judge. With the waves (below) it is a mirror at 1 m/s,
columns at 3, and gone by about 7. Its strength (`NAME_GAIN`, 15 %) and the
soft edge of its glyphs (a blur of 2.5 % of the type size, home.js) were set
on 2026-12-21, when the shade under the name lightened and the water began to
show: at the old 32 % with hard edges a reviewer read its columns as broken
type, a barcode. Three reviews running then called the whole name upside down
a trick, so only the lower half of the letters comes back, fading upward
(NAME_FS), at 15 %: a glint under the type, not a second name.

**Roofs.** OpenStreetMap gives outlines and the laser a height, but the scan's
6.25 m grid cannot show a roof's shape. `roofOf` in scene.js chooses one from
the outline: a nearly rectangular one (82 % of its smallest rectangle) under
900 m2 and over 4 m tall gets a gable, or one in four a hip, 30 to 42 degrees
over the short side, the ridge at the measured height and the eaves below it.
One small house in eight and half the larger ones stay flat. Before
2026-12-21 every roof was flat and reviewers saw a city of boxes. The same
grid is why an outline under one cell (40 m2), or a sliver, is held to three
storeys or three times its width: it took the height of a tree or a neighbour
in its cell, and a 25 m2 bath house at Nordnes stood 14 m tall in the water.
Pitched roofs are slate, red tile or grey (BUILD_FS); a wall's foot darkens
and on a quay it is stone. The air is twice as thick as it was
(`hazeK`), well over 100 km of sight on a dry day: before, a town two kilometres
off stood as hard as one close by. The colophon counts the roofs, the held
heights and the windows; recount them (the scene's own code, run on
buildings.bin) after a change here.

**Building shadows.** The height field's shadow (SHADOW_FS) is 25 m a cell and
has no buildings in it, so until v38 every street between the blocks stood in
full sun at noon and the town read as boxes on a lit table. `drawBShadow` in
renderer.js draws the buildings once more, depth only, from the key light (sun,
or moon at night) into a 4096 by 2048 map (2048 by 1024 on a phone), fitted to
the town as the light sees it, and redraws it on the same trigger as the
terrain's shadow: the light moving 0.002. Land and buildings look it up
(`bShade`, with the hardware's four-texel compare for a soft edge); the mirror
pass does not. A redraw is about 2.4 ms on the test laptop, the lookup about
0.4 ms a frame. A wall out of the sun also gets what the sunlit ground throws
up at it (`shade` in LIGHT), or a town lit from behind reads blue-grey.

**The eye's white balance.** `whiteBalance` in scene.js gives the final pass
(`uWB`) gains that take part of the sun's colour for white, as exposure takes
its brightness: 45 % of the way once the sun is 5 degrees up, none below 1.5
(sunrise and sunset keep their gold), none under a deck. Until v39 a December
noon, the sun six degrees up and orange through the haze, was one sepia murk,
the sky grey and the water brown, and two reviews running called it the worst
hour. A grey's luminance is left as it was, so the shade under the type does
not move with it.

**Far off.** Anything drawn per 9 m on the ground (the town's lots, the
grass's noise) is its own average where 9 m is under a pixel or two, and a
building far off goes toward the town's grey and is lit more as the ground
is. Unfiltered, the far suburbs were a speckle of light and dark dots. At
night the light map's own glow on the ground is a third of what it was: since
the windows and street lights are drawn as points, it had become pale slabs on
the hillsides. In the water the stars and planets are a quarter as bright, or
a planet high up made a lone column of sparks right under the name.

**The night sky over the town.** A town of three hundred thousand lights its
sky to many times the airglow, most of it low and over the town. Until v38 the
sky's own term for it was a few per cent of the airglow, the ridges stood black
on black. SKY_FS now adds a warm dome
that falls off over about five degrees, stronger under cloud, and the low
cloud's underside is lit by the town at twice what it was. Look at a partly
cloudy night: the ridges must stand as silhouettes against the glow.

**City lights, hills and clouds (v45, 2026-12-22).** The owner called the night
lights and the grey June houses "blurry and unpolished". What it was, and where
it lives in shaders.js now:

- A lit window or lamp is a round glow (WIN_FS, GLOW), at least 3.4 pixels wide,
  pulled a little toward the eye so its own wall does not cut it. The final pass
  neither sharpens nor smooths a bright point after dark: that turned each lamp
  into a small box. In the mirror they are 2 pixels, as it has half the rows.
- `roomLight` gives each window its bulb: amber, warm white, some cool offices,
  a few screens. The night's tone curve keeps a lamp's colour as it gets bright,
  and the darkest tones lean to navy, as the eye's do.
- Lamps lead in the blue hour (`winGain` in scene.js, up to 3.4 times).
- House colours stand at 72 % of their full strength (they were at 42), and the
  ground throws light up on walls that face away from the sun.
- `relief()` draws what the 25 m height grid leaves out, tree crowns and gullies.
  From 34 m down to 2.5 (coarser is `gullies()`, v51); an octave goes when it is under a pixel or so. It lies on
  an upright sheet across the view, not flat on the ground: flat, slopes seen from
  the side squeezed it into strokes like brushed fur, which two reviewers named
  first. Too much of the coarse octaves looks like camouflage paint.
- The shade under the name is navy, not near-black: over a cloud in the water
  near-black came out brown.

It costs about a tenth more GPU time than v44 (17.2 against 15.7 ms at 1440 x 900
and 1.5x by day, `gpu.mjs`); the frame rate on the real page was the same.

**The weather (v49, 2026-12-22).** The owner asked for clouds and rain that make
"Se Bergen nå" as striking as the aurora. In shaders.js:

- `CLOUD_FS` walks through a volume 950 to 2450 m up (noise cube: `PUFF_FS`, 64
  to a side, made at load) and toward the sun from each step. `drawClouds` in
  renderer.js draws it into a map of the sky ahead, a strip a frame,
  and `SKY_FS` fades from map to map. The map holds shares of sun and sky, no
  colour, so light still follows every frame. A new map after a leap in time takes
  39 frames and comes up while the page dissolves.
- Under half cover: heaps. Toward full: a sheet, bright where it is thin.
  Coarse steps longer than 1/96 of the path drew dashes along the cloud tops.
- `cloudOver` says where they are, for the sky and for `cloudSun`, their shadows
  on land. Its edge is the noise's quantile, so cover stays the forecast's.
- Rain: the veil hides a fifth of what Atlas measured (`rain.u[2]`), less still
  in the sky; scraps of cloud hang on the slopes (`fogged`); a wet day is exposed
  darker and has its windows lit (`wetDay` in scene.js).
- Drops on the lens may only brighten: dark ones read as smudges or birds, sharp
  ones as insects.
- Lamps on ruffled water are given back as columns (`WATER_FS`), in one amber:
  subtracting the sky colour by colour turned them red.
- A jump in time takes 18 % off the resolution when the GPU is above 9 ms, or
  the dissolve stutters. Look at all of it with `_lab.html?wx=`.

**Mountains, clouds and trees by day (v51, 2026-12-22).** What two fresh reviewers in a
row had named, after the quay:

- `gullies()` in TERRAIN_FS: ribs and gullies down the fall line, four sizes from 210 m,
  each bent by the one above, on slopes only. `relief()` alone was round blotches: a slope
  has a direction. Trees stand in the gullies, bare rock on the ribs. It is made up; the
  25 m heights under it are the laser's. Strong rock made Ulriken an alp, so it is half.
- Clouds: a heap's height goes with the root of the way in from its rim (a dome; in
  proportion it was a cone, and small ones were white triangles), with smaller billows on
  the big ones and fine detail in the first two steps toward the sun. The map is
  2048 x 704, 1/117 a frame, 39 frames after a leap. Cover measured with `cov.mjs`: 0.25,
  0.46, 0.61 above 20 degrees for 0.3, 0.5, 0.7 forecast.
- The water near by lends its blue to what it mirrors (`inTo` in WATER_FS): a white cloud
  under the navy shade was a grey patch behind the name.
- Trees: widths, leans, four leaf tones, spruces in groups, and light through the leaves
  when the sun is behind them.
- The far blocks each have a tone of their own; pale ones were the brightest thing there.

**The last weak points (v52, 2026-12-22).**

- Woods: `treePoints()` adds up to two trees round each scanned one where the canopy is
  over 5.5 m (8 174), so each can be as slim as a tree. Before, 9 894 had to be twice as wide
  to close the wood: a model railway. Sorted nearest first; the mirror draws only the
  scanned ones, half as wide again. Costs 0.1 ms over v51.
- `backlit()`: a high sun behind the town (May forenoon) leaves only shaded sides in view,
  so the open sky and fjord in front light them more, and cloud shadows are thinner.
- A closed sheet over a hole in the heaps goes over evenly (`own` in SKY_FS), and lets
  through 0.4 of the moon, without its low orange: the holes were brown patches with a knot.
- Within 170 m the waves are flatter (`foot` in WATER_FS): crumpled foil at a phone's foot.
- The foot is one line from 64rem, the link down the page
  has no pill, and the sun's height shows only with the time panel open. The open panel
  lifts and shrinks the name (first.css), which it otherwise covers.
- Aurora: it opens 60 s in. The clouds' threads lie by viewing direction.
- Firefox: `_evidence/last/scripts/ff.py` serves the page with a probe that reports errors,
  frame rate and pictures back, for a headless Firefox with a profile of its own.

**Hillsides, lamps, time panel (v53, 2026-12-22).**

- TERRAIN_FS puts scrub (thins out upward, thick in gullies) and crags (more where steep and
  high, dark at the foot) on open slopes, on the upright sheet `relief()` uses, faded out
  under a pixel. Nothing between a gully and a pixel had left smears by a crisp town.
- `streetLamps()`: each lamp its own brightness (0.2 to 2.2), dimmed under trees, colour by
  stretches of 260 m; LAMP_FS adds a faint glow round the point. Equal points were beads.
- The panel is 46 % glass, its clock one line, only the pressed moment a pill (desktop).
- Aurora (CURTAIN_VS): each vertex walks the sheet both ways to where it turns back, and
  fades in from there by how deep the fold is; slivers between two turns fade whole.
- `amber` in WATER_FS keeps the lamps' gain off dusk clouds, whose reflection was gold.
- The resolution steps down after one second of many missed frames, not two: on a busy
  machine the opening went from 15-22 late frames in three seconds to 1-2.
- No measurable GPU cost for any of it (`gpu.mjs`, clear and night, two rounds each).

**Steady reflections (v54, 2026-12-22).** The owner saw the light on the water glitch. Causes and cures:

- The scene is moved within its pixel each frame and gathered; the water keeps next to nothing, so a
  lamp thinner than a mirror pixel came and went. The mirror now has its own gathering (MIRROR_FS,
  `gatherMirror`, 16 frames, fewer while scrolling, winding the hour, rockets or lightning), and the
  water takes the scene's own movement off when it reads it (`uJit`).
- WATER_FS picked out what stood over the sky in the blurred mirror and multiplied it by up to 27:
  whole columns switched on and off. The gain now sits on the lamps drawn into the mirror
  (`uColumn`, `columnGain`), and follows the wind.
- Under the opening's aurora the waves cut its bright edge into a comb; there they throw it about
  less and smear it more (`melt`).
- Frame-to-frame flicker, 99.9th percentile of 255: aurora 44 to 8, an overcast night 92 to 8, dusk
  60 to 9, day 33 to 10. GPU cost at night 16.9 ms against 16.8.

**The weak points after that (v55, 2026-12-22).**

- The mirror's blurred copies were halved two pixels at a time, so a lamp's light jumped from one
  texel to the next as the camera moved. STREAK_FS and HALF_FS weigh four (1 3 3 1). Each mipmap is drawn
  beside the texture and copied in; drawing into a level in place fails in Chrome.
- Aurora: the lower edge glows out instead of ending in a line, and uneven (`hem`). The name's
  reflection is half as strong again under it.
- Wet nights: less veil over the land, more town light in the rain, Ulriken's summit no longer gone in
  the cloud, and holes in a closed deck no longer pale at night (`own`).
- Far mountains keep half the gullies and a third of the crags; the clouds' shade is lighter.
- Cost 0.3 to 0.6 ms of 17 (`gpu.mjs`). Checked in Zen 1.24.3b headless with a clean profile; not Safari.

**Quay and ripples (v56, 2026-12-22).**

- WATER_FS: the wave patch is bent by a slow noise and its height varies (`sets`), so crests turn and come
  in stretches. Over 1.2 times the height, or bent by 34 m, they looked like a fingerprint.
- BUILD_FS (`over`): from 700 m the pale walls come down toward the others, tiles less red, panes less black.
  Dark roofs stay; lifting them too was milk. In full only in the sun.
- No street trees were added to soften the quay: near the town trees stand where the laser found them.
- Cost, flicker and the contrast behind the name are as in v55.

**The seasons.** The terrain's colours follow the calendar (`seasonAt` in
scene.js, `uSeason` in TERRAIN_FS): December's dead grass and bare birch from
November to April, green from mid-May to the end of September, a month's turn
at each end. Until 2026-12-21 December stood all year, and an August noon was a
dry, sand-coloured city. The town's ground is lots of 9 m, grey paving or
gardens that follow the season. The summer greens are muted on purpose: the
first try was golf-course lime. After a change here, re-render the day still
and the colophon's summer pictures (terrain, waves, midsummer).

**The front page's bar** carries the mark alone while it lies over the big
name, so the name is not said twice; the name joins the mark when the bar
turns solid. The line over the name is regular weight and reaches 24 px on a
laptop, which keeps it WCAG's large text and the shade under it light.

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
stars, and windows and street lights go dimmer and bigger in it (halos). Every caller tests `uWx.z > 0.0`, and `fogAt` in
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

**The waves.** `bergen/ocean.js` sizes the sea and the GPU builds it
(Tessendorf's FFT ocean): a JONSWAP spectrum for MET's wind and the fetch,
the open water upwind of the camera's fjord measured on the terrain grid
(`fetchFrom`), with Donelan and Banner's spreading; MET's oceanforecast
(`weather.js: sea`) holds the height within 5 cm where it has one. Two 128 x
128 patches share one 256 x 128 atlas, 61 m for the long waves and 7.9 m for
the rest, and one radix-8 and one radix-16 pass each way do the inverse FFT
(FFT_FS, a Stockham gather). The long patch is read twice, turned 12° either
way and blended by slow noise, so its 61 m repeat never shows; slopes read
from a turned copy are turned back (`A.xy * R`). Each surface carries its
mipmapped slopes and their squares, so a pixel's mean slope and spread come
filtered (Bruneton's approach), and what no patch resolves is the rest of Cox
and Munk's mean square slope (`tail`).

Foam: a crest makes it where the surface folds (the Jacobian under a
threshold), it spreads and fades over a second or two (`FOAM_TAU`, `FOAM_SPREAD`),
and a 1-pixel pass (FOAM_CTL_FS) reads the share of the patch under visible
foam from its top mipmap and moves the threshold until that share is Monahan
and O'Muircheartaigh's whitecap cover for the wind; drawing it in the shader
is a step held in the surface's alpha. Gusts (`uGust`, noise drifting
downwind at 0.8 U; evened out from 150 m and wholly by 700 m, since further
off a patch is a smear a dozen pixels high that reads as a seam) set where the short waves' shapes show (from 0.7 m/s), where
their blur and the tail come in (2.5 to 5 m/s: a harbour's slicks keep light
air glassy) and how much foam there is ((u/U)^3.41). What is drawn is less than
that, on purpose: a texel of the patch is half a metre, so foam comes as round
flakes, and Monahan's full share of them looks like confetti. WATER_FS keeps
only what is foam both a little up and a little down the wind too (thin lines
along the crests), lets a finer noise eat into it (`bite`), draws it only in
groups (`herd`), and only from 8 m/s. On a wide screen a pixel spans several
texels everywhere, so it is the far branch of that mix you see there; the near
one is a phone's.

The reflection is the mirror pass plus eight copies of it, each half as tall
as the last (STREAK_FS, `drawStreaks`): blurring up and down by the slopes'
spread picks a copy, and across, a mipmap, never less than a fifth of it (blurred
up and down alone, every wall leaves a ruled line down the water). Single glints
on top of the lamps' columns were tried and taken out: at this range each is one
pixel, and hundreds of them are noise. The sun and the moon are left out of the mirror and drawn as glints (`glint`), or
their blurred discs make a second sun on the water. `seaState` runs as a
generator, a third of a millisecond a frame, so a change of wind never stalls
a frame; the sea eases to it over about 6 s.

**Where the look overrules the physics.** The slopes are right; what the mirror
does with them is not (`tilt` and `soft` in WATER_FS). At their true reach the
town and the name were gone from the water at 3 m/s, and in a gale the whole
fjord took the low sun's brown, since the mirror only holds what is near the
horizon. So the reflection moves a quarter to a third as far and blurs a
twentieth to a tenth as much (more in light air, where it is a mirror anyway),
the Fresnel term is the average over the slopes (Bruneton's fit), and from 3 m/s
a share of the open sky higher up is mixed in. `COHERE` reads the slopes over
two pixels: at this angle a pixel is metres long, so neighbours catch unrelated
waves and an edge turns to salt and pepper. The sun's
path is held to about the horizon's brightness (`SUN_PATH`): at its real one it
is a white hole that swallows the white name over it. A high sun's path fills
half the water, so it is a tenth as strong (`SUN_HIGH`) and mostly the average
over the waves (`own`): drawn facet by facet it changed 18 levels of 255 a
frame, which is static, and now it changes 4. To judge a change, lay the page
at 1, 3, 6, 10 and 15 m/s beside the live one, at day, dusk and night, and at
11:00 on 17 May and 09:20 UTC on 22 December for the sun; then measure the
contrast behind the name with the type hidden (it was 7.3:1 before the waves,
8.3:1 with them, at 5 m/s in May).

`node tools/check_ocean.mjs` reads the GPU's own output back at eleven winds
and two fetches: height against the spectrum (3 %), mean square slope
against Cox and Munk (0.004), foam against Monahan (25 %). Traps: a Gaussian
amplitude per wave missed the height by 4 % on one draw, so each wave gets its
exact share and a random phase; the foam controller with a log error
undershot, a proportional one does not; reading the R16F foam as bytes gave
0 %; an offset copy of a patch repeats exactly as often as the patch; the short
patch's 7.9 m repeat was a grid of dots far off until a slow noise pushed its
coordinates about.

**Rain where it is.** `weather.js: nowcast` asks MET's nowcast (radar carried
forward, five minutes a step, 23 steps) at the eleven `PLACES` of
`bergen/rain.js`, 0.5 KB each, three at a time (MET asks an application to stay
under twenty a second), after the first frame and every ten minutes while the
scene is drawn. All eleven or none: a hole would be a dry spot nobody measured.
Between the places the rain is a normalised bell each (`weights`; 0.45 of the
way to the nearest other place keeps at least 80 % of a place's rain at that
place), laid out as the camera sees it: direction across, square root of the
distance up. RAIN_BAKE_FS sums it once along every line of sight into a 512 x
96 table, a quarter a frame when the rain has changed or drifted 5 m, and every
shader reads the answer with one lookup (`rainAlong`: rain passed through, rain
at the end, the same before the noise). From that: the veil (`rained`), wet
ground, the sun gone under the shower (`rainShade`), lamps dimmed, stars and
planets hidden, and the cloud
deck closing over the shower (SKY_FS). uWx.w is the rain at the camera alone:
the drops on the glass, the streaks and the rings. With no radar, or a moment
outside its two hours, every place gets the forecast's millimetres and the rest
is the same. Dry weather pays nothing (`uRain.x`).

The rainbow is geometry: 42 degrees round the point opposite the sun, the
second at 51 with its colours turned, where there is rain in front and the sun
is out (cover under about 0.9, lower than 42 degrees). The camera looks
south-east, so that is spring and summer evenings. Its strength is by eye.

Where the look overrules the physics: a kilometre of 1 mm/h hides about a third
of what Atlas (1953) measured, or 2 mm/h took Ulriken and 5 the town. Traps: rain
noise used for the cloud's edge too made fingers; a hard blend of the shower's
cloud over MET's made an airbrushed lens (now the deck thickens toward it); its
edge worn by noise laid on the deck was one long smear near the horizon, so the
noise lies in the directions one sees, and pushes the edge about instead of
only thinning it, or it was a ruled line wherever the rain ends at once; folded
noise (abs) drew spikes and marble; noise in the middle of a shower tore lone
blue holes in it; strands across the near water drew curtains on the fjord,
so they fade in from 3 km; the veil lit by the day's deck alone turned a rainy
night brown. `node tools/check_rain.mjs` (`--live` prints MET's rain for the
places now); `_lab.html` takes `rates=` with eleven numbers in the order of
PLACES.

**Drawing order.** In each pass the water (main pass only) and the land go
first, then the sky at the far plane (FAR_VS), then everything added on top
(stars, windows, lamps, the name, rockets). The terrain mesh runs under the
sea, and the sky covers the whole screen: drawn first, both were worked out in
full and then painted over. Drawn in this order the depth test skips them, and
that paid for the waves several times over (`tools/bench_frames.mjs`). Lamps
in front of farther water used to be painted over by it; now they are not.

**Checking it.** `node tools/check_astro.mjs 2026-12-12` compares rise and set
times with MET's sunrise API; `node tools/check_astro.mjs --dump > a.json &&
python3 tools/check_astro.py a.json` compares positions with astropy (the
planets included); `node tools/check_planet_mags.mjs <dates>` compares the
planets' brightness with JPL Horizons, and `node tools/check_met_year.mjs`
the rise and set times with MET over a year (both need network). MET's day
runs from solar midnight to solar midnight (`when.interval` in its answer):
compare over that window or moonrises near midnight land on the wrong day.
`kolofon.js` runs the same comparison for today in the reader's browser. Frame
times in the colophon are `node tools/bench_frames.mjs` (and `1920x1080`):
`bench()` on the scene API, which renders frames back to back and waits for
the GPU after each, at fixed moments and weather; give it a second copy of the
site (a `git worktree` of the last release) to compare round for round, and a
third argument, `"day,day rain"`, to run only those moments.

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

**Pixels.** Since v46 (2026-12-22) every frame is drawn a fraction of a pixel
to the side of the last (`JITTER` in renderer.js, 16 spots) and gathered with
those before it (`RESOLVE_FS`), on two targets the size of the canvas. It took
the place of FXAA and of drawing above the screen's density. The scene can be
drawn with fewer rows than the canvas (up to 1.4 to 1): the samples fill it
in. It starts at 1.1 and climbs only when the GPU's timer shows room (under
60 % of the beat); climbing until it stuttered was a stutter every time. Land
and houses keep up to 20 frames, water 1.6, a day's sky none. What moves must
not be gathered: `uTurn` lets go while the hour is wound, the camera travels
(scrolling) or rockets fly. Without that, the town dripped downward in a
scroll and the fireworks ran together. After any change here, look at a frame
in the middle of a scroll and at New Year's midnight, not at stills. A still
scene (`still`, reduced motion) draws 16 frames and stops. Read the scale
from `window.__bergen.scale`, not from `canvas.width`.

**The town (v46).** `buildingMesh` in scene.js gives each house a kind from
its size and roof: timber, plastered block, offices, flats with balconies,
sheds. Whole bays and storeys are fitted to every wall and handed to BUILD_FS
in `aDim`, which draws frames, sills, bands, cornices, shops and balconies in
metres, each weighed by how much of a pixel it fills (`span`); the window
points of the night use the same bays. Pitched roofs have eaves, a board
along them, chimneys and dormers; flat ones a parapet and lift houses. The
small things stop at 1 900 to 2 300 m. What the map does not say is made up,
and the colophon says so. The trees near the town are the laser's own
(`tools/bake_trees.py`, 9 894 within 3.6 km), one sheet each (TREE_VS); the
ground is no longer raised by the canopy there (`woodsUp`).

**The quay (v50).** The long blocks at the water were single flat slabs with
black feet, and paint alone did not help: a fresh reviewer still saw boxes.
Within 2 km and under 6 m above the sea, an outline longer than 32 m is now
cut into a row (`rowOf`): every 14 m or so, 23 m where it is tall, across the
depth too where that is over 40 m. Each house in the row has its own roof,
paint and height, the measured one less up to 30 %, and an id a multiple of
16 384 past the outline's (`bake_seen.mjs` takes it off again). Narrow ones
turn their gable to the fjord. Big flat blocks near by may have a drawn-in top
floor (`loftOf`), taken out of the height. Where a house stands at the water's
edge a stone wall and a paved strip run in front of it, with boats alongside
(part SHORE, `quays` and `moor`). The map has none of this: it is made up,
and the colophon says so. Look with `_evidence/quay/scripts/quay.mjs`.

**Hidden houses.** From the fjord 4 720 of 11 491 houses can never be seen.
`tools/bake_seen.mjs` finds out which, from 30 places the camera can reach,
and writes assets/bergen/seen.bin; they are only drawn into the shadow map.
Run it again after a change to buildings.bin, the terrain, the roofs, the
trees' ground or the camera. It is not used when a camera is given (`cam=`).

**Draw order.** Buildings, water, land, then the rest. The buildings hide the
most; the land goes on under the fjord as its bed, so water drawn after it
paints that bed for nothing (2.5 ms). Only faces that can turn to the camera
are drawn, near blocks first (`buildMesh.near`); the shadow map still takes
all of them. To find what a frame costs, put a timer query round each draw
call (`_evidence/light/scripts/gpu.mjs`): leaving a part out and timing the
rest misleads, since what it hid is then shaded.

**Winding the time.** Midnight's exposure is about 5 000 times noon's, and it
used to lag 0.7 s behind the light: a white flash. Now the time drawn glides
to the one chosen (`glide`, 0.13 s), and for a second and a half after a leap
ADAPT_FS eases the brightness seen and not the exposure (`uCut`). Check with
`_evidence/light/scripts/flash.mjs`: no white area, and no frame more than
0.05 brighter than the last (it was 0.80).

**A low window.** Where the line over the name would lie on the town the
camera looks further down (`setLift`, up to 2.4 degrees), and first.css shows
the still's lower part to match. Look at 1280 x 640 and 1280 x 560 too.

**Pages, not templates.** The shell (head, top bar, contact field) is repeated
in each file rather than templated; a change to the bar has to be made in all
six. If you add a page, copy an existing one and change the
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

**The look, since 2026-12-21.** Twelve rules, from a study of the interfaces that do
this best, and where they live:

1. One typeface. Rank is size and weight (600 or 400), nothing else. Inter,
   served from here. Mono is for code.
2. The work is the hero: big pictures, readable at the size they are shown.
3. One idea to a section, and air around it (`.band`, up to 144 px).
4. Few words. A tile has a name, one line and a link; a write-up has one
   statement, its explanation, and the rest behind a pill.
5. Sentence case, no numbering, no rules drawn between things that a gap
   separates already.
6. One accent, `--link` / `--fill`, and it means "press this". Every other
   colour belongs to the work or the scene.
7. Neutral grounds that take turns: `--ground`, `--alt`, and `--card` under a
   picture. On the front page one tile in each row stands on its own product's
   colour instead (`.own`, and `.sea` for Time Heist), so the wall has a
   rhythm; its link is then in the tile's ink. Nowhere else.
8. Cards with one soft radius (`--round`, 28 px). No shadows on them.
9. Pills for buttons, 44 px high; a chevron for a link that leads on.
10. Glass only for what floats over something: the bar, the hero's controls.
11. Motion short and calm (`--ease`, `--out`), tied to what the reader did.
12. Two-tone text: the statement in `--ink`, what goes on from it in `--ink-2`.

Dark and light are the same page: `:root` is the dark palette, light is
re-declared under `[data-theme="light"]` and under a light OS, and `.alt`
changes what a card is on it. `--ink-3` carries the smallest type: keep it
above 4.5:1 on every ground.

**The shade under the name.** Two scrims, one shape. `.scene::after` is the
stills' one, as dark as the brightest moment of the year needs, since a still
cannot know what lies behind the type. The live scene lays its own
(`renderer.js: drawShade`), measured from each frame: large type at 3:1 and
small type at 4.5:1 against the type's own colour (the line at the foot is
white at 82 %, and the picture shows through it), for 95 % of the points behind each line,
with a little margin; the CSS one fades out as the live frame fades in. Until
2026-12-21 there was only the CSS one, and the lower half of the fjord was
near black on every day but the brightest. Its shape (0 to 55 % from the
bottom, two strengths) is written in both `first.css` and `SCRIM` in
`shaders.js`: change both. It is the larger of two smooth ramps, the foot's
and the name's, so it only deepens toward the foot. Until v39 the two were
added as straight pieces and the name's gave way to a lighter foot under the
name: the darkest band sat behind the line over the name, at the same height
whatever the light, and a reviewer read it as a dark strip laid on the water. It is decided on the GPU and never read back: a
readback (`getBufferSubData`, even behind a fence) took 4 ms a time and up to
50 in Chromium, enough to drop frames. On a phone on its side the type sits
higher than the shape reaches, so the shape is stretched there (`uReach`).
After a change to it, to the hero's type or to the scene's light, measure the
contrast behind the name, the line over it and the bar at several hours of a
December and a June day (`_evidence/shade/scripts/shade.mjs` and `shade.py`),
and look at the shade over a few seconds of glints (`breathe.mjs`): it should
rise at once and fall slowly, and not breathe. The strength over the name stops at 0.6: a line no shade can
serve used to push it to 0.85, and the whole fjord went black.

**The screens.** Every screenshot stands in a laptop, a tablet or a phone drawn
by `tools/devices.html`: metal edge, shadow, transparent ground. What is on the
screen is always the real, running thing; only the device is drawn, and it is
nobody's product. On the front page no two neighbours are staged alike, and
each shows what its tile's line says (the haulage firm's phone, because the line
is about the number being a button). Open the page with
`?kind=laptop&w=900&src=...`, `?kind=tablet&w=640&ratio=.888&src=...` or
`?kind=phone&w=330&bar=COLOUR&src=...` (`bar` is the page's own top colour, for
the status bar) in Playwright at 2x, wait for the title `ready`, and capture
`#d` with `omitBackground: true`. Save as `assets/on-NAME.webp` (laptop, 2082
px), `on-NAME-s.webp` (the same, 1160 px) and `on-NAME-m.webp` (phone), from
the site at 1120 x 700 and 390 x 790.

**One readable thing per tile.** The front page's tablets are photographed at
the width that makes their text readable on the tile, not at a tablet's:
`on-NAME-t.webp` from a page 600 to 707 px wide, and `on-NAME-ts.webp` from one
345 to 420 px wide for a phone (a `<picture>` picks it under 30rem). They run out
under the tile's foot, and since every length in `.tile-media` is a share of the
tile, the foot cuts at the same line at every width: .986 of the page's width
down the page on a wide tile, 1.431 on a phone's. `tools/fit_tiles.mjs` (needs
Playwright) lists the widths at which that line falls between two lines of text.
Used: LC Pulverlakk 600 x 740 and 420 x 800, Leadbot 640 and 345 (there
without its background glow, which stops at a hard edge on so narrow a page),
Daedalus 620 px of the right of the screen for a phone. Its wide tile shows the
whole desktop on a laptop, because the line is about the wallpaper. Staged with
`kind=tablet&w=520` and `w=500`, then cut just under the line.
After any re-render, compare each `width`/`height` in the pages with the file:
Lighthouse marks a page down for one per cent of difference.

Blurt's phones are its web
build on its built-in sample data (`npx expo start --web`, no `.env`).

**One of the sites asks for the device's own font.** soulscaler.no uses
`-apple-system`, so an iPhone or a Mac shows it in SF Pro
and this machine in Arial, which no reader should take for a choice. When
photographing it, declare `SF Pro Display`, `SF Pro Text` and `Segoe UI` as
`@font-face` over `fonts/inter-latin.woff2` (its nearest relative that may be
used here). It is a stand-in: Windows really does get Arial on soulscaler.no,
and the day that site ships a font of its own this note can go.

**The islands** are not screenshots: `tools/light_islands.py` takes the heights
and colours the game's headless lens reads out of the code and lights them, on a
transparent ground so the tile's `.sea` is the water.

**A new project.** Four pieces go together: a tile on the home page (`.tile`),
a small device in its page's `.chapters` (`assets/thumb-NAME.webp`, 228 x 150,
transparent), a `<div class="detail" id="d-NAME">` in that page's `.details`,
and its alt texts in `ALTS`.

**What the intro is for.** It says what is on offer, in plain terms, because a
row of screenshots does not: a visitor who has not met you cannot tell from
three thumbnails whether you design, build, write the copy, or only assemble
something. Keep every claim in it traceable to a case below — the haulage
firm's phone number and the coating shop's corrosion class are both quoted from
the panels, and Leadbot's 405 tests and Time Heist's 41 700 lines are the same
numbers the cases carry.

**Chapters.** Every write-up is open, one under the other (`.details` /
`.detail`), on grounds that take turns counted from the end, so the last one
always stands on the page's own ground and the ridge under it has a sky. The
row of thumbnails at the top is a table of contents made of plain links.

**The studio's own site is one of the three cases.** `nettsider.html` shows two
client sites and soulscaler.no itself, first. Its numbers are counted off the
live page (six services, two projects, one repeated action; last on
2026-12-21), so re-count them if that page is rebuilt. Its chat was the case's
main claim until that day, when the provider answered that the account behind
it is deleted: look at the live page before writing about it again.

**Client credit, and the one personal role line.** The website cases still
credit `Studio: SoulScaler` per project and claim no individual role there,
because a studio credit is verifiable from soulscaler.no and a per-project one
is not. The role is stated once, about the person rather than about any single
case: `Software engineer at SoulScaler` / `Programvareingeniør i SoulScaler`, in
the hero (`.affil`) and in the three introductions. Every `SoulScaler` in a spec list links to soulscaler.no, so the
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
current one (2026-12-21) is the top of that page at 1120 x 700, and at
880 x 990 for the tablet, with only the block of outreach counters
(`.utsendelse`, all zeros in the demo) left out.

**Numbers instead of paragraphs.** Each project leads with its `.count`: the
numerals large, the words under each at reading size, on the same four columns
as the text and the facts below. The four about the scene on the front page
(`.figures`) are the same idea, centred.

Every figure must be checkable against the project's own output. Do not round
one up to look better, and do not invent one to balance the line. The
explanatory prose lives in the `<details>` under it.

**The whole tile is the link.** "Les mer" on it is a span, there to say so.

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

**The home page is five beats.** The opening scene, the introduction, the work
(websites, then software), the city (the four lights and four measured numbers,
each explained in the colophon), and the closing field with the address. The
introduction comes before the work: a visitor who has just read who this is
should find the work under that sentence. It is shown in the site's language,
with one link to the Russian one.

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
stray letter rather than a mark.

**The three languages are shown, not claimed.** `#tongues` holds the same
sentence and the same introduction in Norwegian, English and Russian. Flags were considered and
rejected: a flag claims a country, not a language, and "fluent" written next to
your own name is exactly the unverifiable adjective the rest of this site
argues against. The old table that said "Norsk — FLUENT" three times is gone.

**One introduction at a time, with one link to the third (2026-12-21).** It has
been three sentences at once, then one under a switch of three codes. A
fresh-eyes reviewer read that switch as a second `NO EN` contradicting the
bar's. Now `main.js` shows the introduction in the language the site is read
in, and adds one link beside its two actions, "По-русски", in the script of the people it is
for; while Russian is open it leads back. The markup holds all three as plain
paragraphs, so with the script blocked they are simply readable. They arrive by
position only, never opacity: a stalled animation must not hide the text.

## Print

**One caveat from the split:** `Ctrl+P` no longer prints a complete CV from one
page. Each page prints its own part: the home page gives the summary, a line
per project and the contact details; the two work pages print
their projects. Printing all three gives the same document as before, in three
passes. If a single-press CV matters more than the split, that is the thing to
undo.

`⌘P` / `Ctrl+P` produces a CV: each project's summary line, its
specification strip and its one hard fact, without the images, the expanders or
the long-form prose. That layout is a self-contained block at the bottom of
`styles.css`.

## The parts further down

Since 2026-12-22, each kept to the place where it means something. They came out of
twelve front-page experiments; the rest stayed experiments.

- **The city as points** (`parts/survey.js`, on the front page). It says "Not a
  video. Not a photograph.", so it shows what it is instead. A worker decodes the
  opening's own `terrain.bin` and `buildings.bin` again, so nothing new is
  downloaded, and scatters 320 000 points (130 000 on a phone). They land as the
  card scrolls in and stay landed; a drag turns the city. A frame is drawn only when
  something changed. The stills under it (`survey-wide.webp`, `survey-tall.webp`) are
  screenshots of the same code with reduced motion on: retake them if it changes.
- **The colour script** (`parts/colour.js`, used by `parts/wall.js`, in the Daedalus
  write-up). A port of the desktop's `vibe.py`, step for step; only the clustering's
  random start differs. `node tools/check_colour.mjs <vibe.py> pictures...` compares
  the two: 12 of 12 pictures within 7 degrees of accent hue. A visitor's own picture
  is read in the page and sent nowhere.
- **The tile that opens** (inline in the head of index, nettsider, programvare). A
  cross-document view transition: the pressed tile and the card in its write-up share
  a name, only if both are in sight. At `pagereveal` a new page has not scrolled to
  its address and a page gone back to has not got its scroll back, so the script
  handles both. Browsers without it just change page.
- **The slopes as lines** (`ridges.svg`, over `skyline.svg` at the foot of every
  page). Each line is the land's height along a ring round the camera, drawn where
  nothing nearer hides it.

- **The islands without end** (`parts/dive.js`, in the Time Heist write-up). All 28
  islands, block by block from the game's own generator (`tools/bake_islands.py`, with
  `tools/lens_parts.luau` to get them out of the game), each holding a small sea with
  the next. Three worlds are drawn at once and the zoom is a similarity about one fixed
  point, so island 28 leads to island 1. The baker picks each sea's place: flat, open,
  and with a bearing the camera sees it from past the trees. The still stays as the
  fallback; reduced motion starts it paused; the wheel zooms only in full screen or
  with Ctrl, so the page always scrolls.
- **A small Hyprland** (`parts/wall.js`, `parts/eq.js`, in the Daedalus write-up). A
  binary tree per workspace, split along the longer side as dwindle does it, with the
  real desktop's border, corners, gaps and pop-in. Plain keys, since the visitor's own
  system keeps Super, and only while the desktop has focus. The equaliser is ten real
  peaking filters on music made on the spot; it is silent until somebody presses play
  and stops when it leaves the screen. Its handles sit on the combined curve.
- **The net that learns** (`nett.html`, `parts/net.js`, `parts/net-worker.js`). 32
  random waves, two layers of 64, three colours out: 8 515 numbers, trained with Adam in
  a worker, no library. The graphics card runs the whole net for every pixel, so the
  neurons and what lies outside the frame are asked for, not stored. The first 160
  steps are slowed so that they can be seen. The pictures in `assets/net/` are from one
  real run; retake them if the net changes. It needs a uniform block of 34 KB.

## The missing page

`404.html` is what GitHub Pages serves for any address that does not exist, and
it is served *at that address* — `/gamle/side/` included. Every path in it is
therefore root-absolute (`/styles.css`, `/main.js`, `/assets/…`): a relative one
would resolve against the missed address and the page would arrive unstyled at
exactly the moment it needs to look deliberate. Apart from `.hole` it uses no CSS of its own — the
opening field with the number where the name goes — so it cannot drift from the
rest of the site.

Since 2026-12-22 a black hole drifts over it (`parts/hole.js`) and bends the still
and the sentence by the light deflection of the Schwarzschild metric, integrated once
into a table of 512 distances. The page is copied to a texture; the links stay outside
it, straight and pressable. Reduced motion gets one that stands still. Without WebGL2 or
JavaScript the page is what it was.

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
