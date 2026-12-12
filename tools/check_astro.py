"""Compare bergen/astro.js with astropy at 400 random instants in 2026-2027.

    node tools/check_astro.mjs --dump > /tmp/astro.json
    python3 tools/check_astro.py /tmp/astro.json       (needs astropy)

Geometric (unrefracted) positions on both sides; the moon topocentric."""
import json, sys
import numpy as np
from astropy.time import Time
from astropy.coordinates import EarthLocation, AltAz, get_body, SkyCoord, FK5
import astropy.units as u
from astropy.utils import iers
iers.conf.auto_download = False

rows = json.load(open(sys.argv[1]))
loc = EarthLocation(lat=60.39 * u.deg, lon=5.32 * u.deg, height=0 * u.m)
t = Time([r["ms"] / 1000 for r in rows], format="unix")
frame = AltAz(obstime=t, location=loc, pressure=0)

def sep(a1, z1, a2, z2):
    a1, z1, a2, z2 = map(np.radians, (a1, z1, a2, z2))
    c = np.sin(a1) * np.sin(a2) + np.cos(a1) * np.cos(a2) * np.cos(z1 - z2)
    return np.degrees(np.arccos(np.clip(c, -1, 1)))

def report(name, mine, ref):
    d = sep(mine[:, 0], mine[:, 1], ref.alt.deg, ref.az.deg) * 60
    print(f"{name:12s} median {np.median(d):6.2f}'   max {d.max():6.2f}'   (arcminutes)")

report("sun", np.array([r["sun"] for r in rows]), get_body("sun", t, loc).transform_to(frame))
report("moon", np.array([r["moon"] for r in rows]), get_body("moon", t, loc).transform_to(frame))
STARS = {"Polaris": (37.95456, 89.26411), "Vega": (279.23473, 38.78369),
         "Sirius": (101.28716, -16.71612), "Betelgeuse": (88.79294, 7.40706),
         "Capella": (79.17233, 45.99799), "Deneb": (310.35798, 45.28034)}
for n, (ra, de) in STARS.items():
    c = SkyCoord(ra=ra * u.deg, dec=de * u.deg, frame="icrs").transform_to(frame)
    report(n, np.array([r["stars"][n] for r in rows]), c)

for n in ["Mercury", "Venus", "Mars", "Jupiter", "Saturn"]:
    ref = get_body(n.lower(), t, loc).transform_to(frame)
    report(n, np.array([r["planets"][n][:2] for r in rows]), ref)
