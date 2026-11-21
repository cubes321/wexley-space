# Delta-v map of the Halden system

Computed from `src/data/system.ts` (Wave 3, S8). Regenerate the numbers if the bodies change.
Brindle and Pip are exactly as in Milestone 1.

## Method and assumptions

- **Patched conics, coplanar circular orbits.** Every transfer is a Hohmann ellipse between the
  two semi-major axes; eccentricity (Cinder 0.09, Ochre 0.06, Bombast 0.045, Hush 0.22) is
  ignored. Hush near periapsis (74 Gm) is cheaper than the table says; near apoapsis (116 Gm)
  it is dearer.
- **Leaving or arriving at a body** from or into a circular orbit at radius `r`:
  `dv = sqrt(v_inf^2 + 2 mu / r) - sqrt(mu / r)`, with `v_inf` the hyperbolic excess speed the
  Hohmann transfer needs at that end (the Oberth burn).
- **Low orbit** is a low, safe circular orbit: 80 km on Brindle; elsewhere the rails floor (the
  atmosphere top, or the highest terrain + 500 m) plus 10% plus 2 km, rounded up to a kilometre. The `<body>-orbit`
  fixtures sit higher than this, for the view.
- **Landing / take-off on airless bodies:** the burn down from low orbit on a transfer ellipse to
  the surface, then killing the speed at the ground, less the surface rotation, plus 10% for
  gravity losses. The figure is the same either way. These are estimates, not flown numbers.
- **Moons of other planets** (Grist, Tassel, Gavel, Bluster) use a direct intercept: no capture
  burn at the planet. The figure is the moon-relative arrival speed at the moon's distance,
  turned into a low moon orbit. Capturing at Bombast first and then transferring costs more.
- Times are Hohmann half-periods. "Window every" is the synodic period between the departure
  orbit and the target.

## The bodies

| Body | Parent | Kind | Radius (km) | Surface g (m/s²) | mu (m³/s²) | Orbit a (km) | e | Period | SOI (km) | Rotation | Atmosphere | Terrain max (m) |
|---|---|---|---:|---:|---:|---:|---:|---:|---:|---|---|---:|
| Halden | - | star | 250,000 | - | 1.200e+18 | - | - | - | ∞ | - | none | - |
| Cinder | Halden | rocky | 240 | 2.60 | 1.498e+11 | 5,500,000 | 0.09 | 27.1 d | 9,525 | 4.7 d | none | 4500 |
| Veil | Halden | rocky | 680 | 14.00 | 6.474e+12 | 9,800,000 | 0.012 | 64.4 d | 76,562 | retrograde 6.3 d | 90 km, 4.8 atm | 5000 |
| **Brindle** | Halden | rocky | 640 | 9.81 | 4.018e+12 | 14,000,000 | 0 | 110.0 d | 90,379 | 6.0 h | 64 km, 1 atm | 4000 |
| Pip | Brindle | rocky | 190 | 1.50 | 5.415e+10 | 11,000 | 0 | 31.8 h | 1,964 | locked | none | 3000 |
| Morrow | Brindle | rocky | 70 | 0.50 | 2.450e+9 | 42,000 | 0.025 | 9.9 d | 2,174 | locked | none | 1500 |
| Ochre | Halden | rocky | 330 | 3.10 | 3.376e+11 | 21,000,000 | 0.06 | 202.0 d | 50,339 | 9.0 h | 45 km, 0.08 atm | 4500 |
| Grist | Ochre | rocky | 45 | 0.20 | 4.050e+8 | 5,200 | 0.04 | 35.6 h | 353 | locked | none | 1500 |
| Bombast | Halden | gas | 5,800 | 8.50 | 2.859e+14 | 62,000,000 | 0.045 | 1024.9 d | 2,204,089 | 4.0 h | 300 km, 12 atm | - |
| Tassel | Bombast | rocky | 90 | 0.35 | 2.835e+9 | 28,000 | 0 | 15.3 h | 279 | locked | none | 1800 |
| Gavel | Bombast | rocky | 260 | 1.10 | 7.436e+10 | 70,000 | 0.012 | 2.5 d | 2,577 | locked | none | 4500 |
| Bluster | Bombast | rocky | 520 | 1.90 | 5.138e+11 | 210,000 | 0.02 | 13.1 d | 16,750 | locked | none | 3500 |
| Hush | Halden | rocky | 200 | 1.60 | 6.400e+10 | 95,000,000 | 0.22 | 1943.8 d | 117,091 | 17.0 h | none | 4000 |

Bombast's rings run from 7,830 to 13,050 km from its centre, well above its 300 km atmosphere
and well inside Tassel's orbit.

## Low orbit, landing and take-off

| Body | Low orbit (km) | Orbital speed (km/s) | Surface escape (km/s) | Low orbit → surface (km/s) | Surface → low orbit (km/s) |
|---|---:|---:|---:|---:|---:|
| Cinder | 8 | 0.78 | 1.12 | 0.88 | 0.88 |
| Veil | 102 | 2.88 | 4.36 | aerobrake + chutes | ~4.95 (estimate; heavy drag) |
| **Brindle** | 80 | 2.36 | 3.54 | aerobrake + chutes | 3.2-3.6 (flown) |
| Pip | 6 | 0.53 | 0.75 | 0.58 | 0.58 |
| Morrow | 5 | 0.18 | 0.26 | 0.21 | 0.21 |
| Ochre | 52 | 0.94 | 1.43 | 0.66 (thin air helps a little) | ~1.17 (estimate) |
| Grist | 5 | 0.09 | 0.13 | 0.11 | 0.11 |
| Bombast | 332 | 6.83 | 9.93 | no surface | - |
| Tassel | 5 | 0.17 | 0.25 | 0.19 | 0.19 |
| Gavel | 8 | 0.53 | 0.76 | 0.59 | 0.59 |
| Bluster | 7 | 0.99 | 1.41 | 1.10 | 1.10 |
| Hush | 7 | 0.56 | 0.80 | 0.61 | 0.61 |

Ochre's air is thin: sea-level density is 0.09 kg/m³ against Brindle's 1.225. With a third of
Brindle's gravity, a parachute's terminal speed there is about twice Brindle's
(sqrt((3.1 / 0.09) / (9.81 / 1.225)), about 2.1). That is untested against the parts' crash tolerances, so budget for a short
powered touchdown. Veil's air is thick enough to land on chutes, but taking off again needs
close to 5 km/s. Engines also lose a lot there: Isp falls linearly with pressure past 1 atm (the
small liquid engine drops from 320 s to about 80 s at 4.8 atm). It never goes below zero.

## From low Brindle orbit (80 km)

| Destination | Transfer burn (km/s) | Capture into low orbit (km/s) | Total to low orbit (km/s) | Total incl. landing (km/s) | Travel time | Window every |
|---|---:|---:|---:|---:|---:|---:|
| Pip | 0.87 | 0.31 | 1.19 | 1.79 | 6.2 h | 0.5 h |
| Morrow | 0.95 | 0.18 | 1.13 | 1.34 | 43.0 h | 0.5 h |
| Veil | 1.09 | 1.30 | 2.38 | chutes | 43.1 d | 155.4 d |
| Ochre | 1.09 | 0.61 | 1.70 | chutes + a short powered touchdown | 76.8 d | 241.3 d |
| Grist (direct, via Ochre) | 1.09 | 0.54 | 1.64 | 1.75 | 76.8 d | 241.3 d |
| Cinder | 1.70 | 2.35 | 4.05 | 4.93 | 32.0 d | 35.9 d |
| Bombast | 1.85 | 2.98 | 4.83 | no surface | 245.9 d | 123.2 d |
| Bluster (direct, via Bombast) | 1.85 | 0.87 | 2.72 | 3.82 | 245.9 d | 123.2 d |
| Gavel (direct, via Bombast) | 1.85 | 0.99 | 2.84 | 3.44 | 245.9 d | 123.2 d |
| Tassel (direct, via Bombast) | 1.85 | 1.49 | 3.34 | 3.54 | 245.9 d | 123.2 d |
| Hush | 2.10 | 1.37 | 3.47 | 4.10 | 422.3 d | 116.6 d |

Coming home costs about the same as getting there, less whatever Brindle's atmosphere absorbs:
a return that dips into the air at 30-40 km needs no capture burn at Brindle.

Reading the table:

- **Pip and Morrow** are the cheap first targets, both under 1.2 km/s to orbit. Morrow is
  cheaper to orbit and land on than Pip but takes two days to reach.
- **Veil and Ochre** are the cheapest planets. Veil is a one-way trip unless the lander is huge.
- **Cinder**, deep in Halden's well, is the hardest place to stop: the capture burn alone is
  2.35 km/s.
- **Bombast's moons** are cheaper to reach than Bombast's own low orbit. The giant's well is
  deep, so arriving at a moon's distance costs far less than dropping to the cloud tops.
- At 100,000x warp a Bombast transfer (246 days) takes about 3.5 minutes of real time, and
  Hush about 6 minutes.

## What the current parts can reach

Stage delta-v is `Isp * g0 * ln(wet / dry)` with `g0 = 9.80665`.

- **Intern One** (the reference rocket, 4.79 km/s vacuum in total) arrives in low Brindle orbit
  with an estimated 1.2-1.5 km/s left in its upper stage (4.79 less the 3.2-3.6 km/s ascent). That is enough for a Pip or Morrow flyby
  or orbit, or a capture burn with nothing left to come home on. It cannot land on either.
- **A crewed transfer stage** (`pod-s`, `chute-s`, `engine-s-vac`, two `tank-s-2000`) carries
  about 4.2 km/s once in orbit: 5.65 t wet, 1.65 t dry, Isp 345 s. That covers a Pip landing
  and return (about 3.0 km/s), the Morrow equivalent, an Ochre orbit-and-return (3.4 km/s), and
  a Veil orbit-and-return if it aerocaptures at Veil (about 2.4 km/s).
- **An uncrewed probe stage** (`probe-s`, `engine-s-vac`, two `tank-s-2000`) carries about
  5.8 km/s: 4.87 t wet, 0.87 t dry. That reaches every low orbit in the table, Bombast's
  (4.83 km/s) included, and can land one-way on any airless body, Cinder (4.93 km/s) included.
- Both of those stages weigh twice or more what Intern One's upper stage does, so they need a
  bigger launcher: the `tank-m-6000` / `engine-m-liquid` core with `booster-s-solid`s.
- **Out of reach for now:** a return from the surface of Veil, and crewed round trips to
  Bombast low orbit or Cinder's surface. Those round trips need about 9-10 km/s of staged
  delta-v beyond low Brindle orbit.
