"""Put the front page's first screen in the first 14 KB the server sends.

A TCP connection starts by sending about ten packets, 14 KB, before it waits
for the other end to answer. If the HTML carries everything the first screen
needs to be drawn, the first screen needs one trip across the network
instead of three (the page, then its stylesheets, then the still image).

This copies, into index.html between the first-screen markers:
  light.js, which picks the still for the light outside and starts fetching
    it before anything else,
  fonts/fonts.css and first.css, without their comments (the files keep
    them; nothing else is changed),
  a 32-pixel copy of each of the four stills as a data URL, shown until the
    real still arrives,
and has the page load styles.css (everything below the first screen) without
waiting for it.

    python3 tools/first_screen.py           rewrite index.html
    python3 tools/first_screen.py --check   exit 1 if index.html is stale

Run it after editing light.js, first.css or fonts.css, after a bake (new
posters), and
after bumping the asset version. Needs Pillow.
"""
import base64, gzip, io, os, re, sys

from PIL import Image

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
START, END = "<!-- first-screen:start -->", "<!-- first-screen:end -->"


def bare(css):
    css = re.sub(r"/\*.*?\*/", "", css, flags=re.S)
    return "\n".join(l.rstrip() for l in css.splitlines() if l.strip()) + "\n"


def tiny(name, size):
    im = Image.open(os.path.join(ROOT, "assets/bergen", f"poster-{name}.webp")).convert("RGB")
    im = im.resize(size, Image.LANCZOS)
    b = io.BytesIO()
    im.save(b, "WEBP", quality=50, method=6)
    return "data:image/webp;base64," + base64.b64encode(b.getvalue()).decode()


LIGHTS = ("day", "blue", "night")


def script():
    js = open(os.path.join(ROOT, "light.js")).read()
    js = re.sub(r"/\*.*?\*/", "", js, flags=re.S)
    return "\n".join(l.rstrip() for l in js.splitlines() if l.strip()) + "\n"


def block(version):
    fonts = bare(open(os.path.join(ROOT, "fonts/fonts.css")).read())
    first = bare(open(os.path.join(ROOT, "first.css")).read())
    return (
        f"{START}\n"
        f"<script>\n/* light.js, copied by tools/first_screen.py */\n{script()}</script>\n"
        "<style>\n"
        "/* fonts/fonts.css and first.css, copied without their comments by\n"
        "   tools/first_screen.py: edit those files, then run it. */\n"
        f"{fonts}{first}"
        "/* A 32-pixel copy of each still, until the still itself arrives. */\n"
        f'.scene {{ background: url("{tiny("dusk-wide", (32, 18))}") center / cover no-repeat; }}\n'
        + "".join(f'[data-light="{k}"] .scene {{ background-image: url("{tiny(k + "-wide", (32, 18))}"); }}\n' for k in LIGHTS)
        + "@media (max-aspect-ratio: 4/5) {\n"
        f'.scene {{ background-image: url("{tiny("dusk-tall", (16, 34))}"); }}\n'
        + "".join(f'[data-light="{k}"] .scene {{ background-image: url("{tiny(k + "-tall", (16, 34))}"); }}\n' for k in LIGHTS)
        + "}\n"
        "</style>\n"
        f'<link rel="stylesheet" href="styles.css?v={version}" media="print" onload="this.media=\'all\'">\n'
        f'<noscript><link rel="stylesheet" href="styles.css?v={version}"></noscript>\n'
        f"{END}"
    )


def main():
    path = os.path.join(ROOT, "index.html")
    html = open(path).read()
    version = re.search(r'main\.js\?v=(\d+)', html).group(1)
    i, j = html.index(START), html.index(END) + len(END)
    new = html[:i] + block(version) + html[j:]
    size = len(gzip.compress(new.encode(), 9))
    if "--check" in sys.argv:
        if new != html:
            print("index.html is stale: run python3 tools/first_screen.py")
            sys.exit(1)
        print(f"index.html is current, {size} bytes gzipped")
        return
    open(path, "w").write(new)
    print(f"index.html: {size} bytes gzipped" + ("" if size <= 14000 else "  OVER 14 000"))


main()
