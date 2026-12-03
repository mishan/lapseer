# LapSeer

Simulates a lap of an Assetto Corsa car from the car's own physics data and a
track's AI line, and finds the gearing, brake balance, wing angles and anti-roll
bars that lap fastest and the fuel a race needs, with what each is worth.

```sh
lapseer --car content/cars/pm3dm_volvo_s40_btcc --track content/tracks/rt_daytona/tri-oval \
  --calibration volvo.json --race-minutes 20
```

prints the choice for each setting it searched, by its `setup.ini` section: for
a ratio, the index into its ratio file; for the brake balance and fuel, the
value. With them come the lap times, the race's fuel, what it assumed, and for
each searched setting but fuel the seconds its choice gains over the car's own
value (`worth`): that one setting put back, every other as found, not the
car's whole own setup. `unoffered` names the settings whose own value isn't
one their setup offers, so their worth is against a value no choice gets back:

```json
{
  "car": "pm3dm_volvo_s40_btcc",
  "track": "tri-oval",
  "values": {
    "GEAR_6": 13, "FINAL_GEAR_RATIO": 11, "ARB_FRONT": 33405, "ARB_REAR": 37700, "FRONT_BIAS": 78,
    "FUEL": 37
  },
  "ratios": { "gears": [2.933, 2.286, 1.867, 1.588, 1.4, 1.118], "final": 3.308, "frontShare": 0.78 },
  "lapTime": 53.16,
  "towLapTime": 51.6,
  "baselineLapTime": 59.17,
  "worth": { "GEAR_6": 4.16, "FINAL_GEAR_RATIO": 1.23, "FRONT_BIAS": 0, "ARB_FRONT": 0, "ARB_REAR": 0 },
  "unoffered": [],
  "fuel": { "perLap": 1.35, "laps": 24, "liters": 37.0 },
  "assumptions": [
    "anti-roll bars for how they share the load on each axle in a steady turn, not for turn-in, stability or kerbs, which the sim can't judge",
    "grip as the car's files state it",
    "fuel for 24 laps and one in reserve, 10% over the sim's burn of 1.35 l a lap",
    "brake balance for the hardest braking in a straight line; turning in may want it further back"
  ]
}
```

A gear the lap never uses isn't searched or named. `--calibration` takes the
JSON `calibrate` returns; with a tow in it, the search also weighs a lap
`--tow-gap` meters behind another car (15 by default), by `--tow-weight` (a
half). `--race-laps` or `--race-minutes` sets the race to fuel for, at the
server's `--fuel-rate` (100 percent by default). `--understeer` keeps that
many percent more cornering grip at the rear than it uses, so the front reaches
its limit first: a margin against oversteer the sim can't feel. The bars and
the rest are chosen with it. The differential is the car's own, or the
setup's, never searched, as the sim can't feel a locked one pushing wide; the
assumptions say what locking it would gain. It exits 2 on a usage mistake
and 1 when the car or track can't be read.

From code:

```ts
import { loadCar, optimize, simulate, trackFromLine } from "lapseer"

const car = await loadCar(carDir)
const track = trackFromLine(fastLaneAi)
const calibration = { power: 0.9, drag: 0.88 }
const found = optimize(car, track, calibration)
found.lap.time // the same as simulate(car, found.setup, track, calibration).time
```

- `loadCar` reads `data.acd`, or `data/` when the car has no archive, and
  parses only the files the car's own `.ini` files name. Where the game's
  reading of odd data isn't known (a curve a wing names that isn't there, a
  key set twice), it reads one way and lists it in `warnings`; it throws
  `CarDataError` for data it can't simulate, such as tires older than version 10.
- `plan(car, track, trackName, options)` is what the command line prints:
  the search, fuel for a race, and every assumption. `fileValues(plan)`
  names its values as setup files do (setup.ini's `GEAR_1` is a file's
  `INTERNAL_GEAR_2`), and `mergeSetup(base, values)` writes them over one of
  the driver's own setups. The game keeps whatever was loaded for a setting a
  file leaves out, so a file only means the same car every time when it lists
  them all.
- `lapseer/core` is everything but `loadCar` and `loadTrack`, with no Node
  APIs, for a browser: `carFromFiles(folder, files)` and
  `trackFromLine(bytes)` take bytes you already hold.
- `simulate` is a quasi-steady-state lap: the car as a point mass on the line,
  as fast as each corner allows, accelerating and braking as hard as engine,
  brakes and tires allow. The readings of AC's data it relies on are listed at
  the top of `sim.ts`.
- `splitLaps`, `matchGearing` and `gapsAhead` read real laps from positions
  over time; `calibrate` fits power, drag and the tow to them, and cornering
  grip by corner speed from the apexes drivers slow for.
