# A Procedural World Generator

## What this currently is

A web application that procedurally generates a spherical, biome-varied world from a geodesic grid of hexagonal cells, with 12 pentagonal cells closing the sphere. The initial target is 80 cells from pole to pole. The long-term goal is to encompass AI agents capable of simulating evolution.

## How to Execute

To run the generator, use the command `npx vite` to run locally.

## Checks

Run `npm test` for the spherical grid and determinism checks and `npx vite build` for a production build.

`npm run world-summary` prints a compact quality summary of generated worlds for the fixed seeds 1, 42, 12345, and 99999 at 80 cells pole-to-pole, without a browser: each biome's share and mean elevation, temperature, and moisture; land-cell ranges of elevation, slope, temperature, moisture, and distance to water; biome boundary and implausible-transition counts; river, basin, and tree counts; and whether the moisture solve converged. Pass seeds and options after `--`, for example `npm run world-summary -- 7 2024 --cells 40 --json`. The summary comes from `summarizeWorld` in `src/utility/planet/worldDiagnostics.js`, which returns plain data and is also checked by `test/world-diagnostics.test.mjs`.

## Reproducing a World

Each launch generates a random 32-bit seed and logs it to the browser console. Add `?seed=12345` to the URL to reproduce a world with a specific seed.

## Running the Simulation

The app runs the ecology simulation (habitat, population, traits, dispersal) in a Web Worker, so stepping never blocks rendering or orbit controls. The page builds the world once and posts the worker only what the simulation reads (the seed and each cell's biome, latitude, temperature, moisture, and neighbors; `extractSimulationInput`), so the worker always runs on the world you see. It starts paused at tick 0. A **tick** is the simulation's unit of time: **60 ticks make one day** and a year is `yearDays` days (50 by default, so 3,000 ticks). Every tick runs the same rules; the day and the year matter only for the seasons and the sun (see Seasons and the sun below). The panel at the top right shows tick, organism count, total biomass, occupied cells, and births and deaths (last tick and total).

Settings come from the URL; a missing one takes its default, and an invalid one shows an error instead of loading the world:

| Parameter | Meaning | Default | Range |
| --- | --- | --- | --- |
| `seed` | World seed, also the population's seed | random | 0 to 4294967295 |
| `founders` | Organisms placed on random land cells at tick 0 | 1000 | 0 to 100000 |
| `species` | `evolving` (`EVOLVING_PRODUCER`) or `neutral` (`DEFAULT_PRODUCER`, traits never change) | `evolving` | |
| `dispersal` | `dispersalChance`, the chance an offspring moves to a neighboring land cell | 0.1 | 0 to 1 |
| `speed` | Ticks per second while playing | 10 | 1 to 200 |
| `stop` | When the run pauses itself: `none`, `tick` (at tick `stopAt`), `extinct` (when the count reaches 0), `count-above` or `count-below` (when the count passes `stopAt`) | `none` | |
| `stopAt` | The tick or organism count for `stop`; required for `tick`, `count-above`, and `count-below`, left out otherwise | | 1 or more for `tick` and `count-below`, 0 or more for `count-above` |

The stop condition is checked in the worker after every tick, so the run pauses exactly on the tick it fires, however fast it plays or however many ticks a Step takes. It fires once, on the tick it becomes true; Play then continues past it, and Reset, Apply, or a new condition re-arms it. A condition set in the **Stop when** row during a run is rejected if it already holds or names a tick already reached. A run started with a condition that already holds at tick 0 (from the URL, Apply, or Reset, for example `count-below 3300` with 1,000 founders) is accepted and waits until the condition next becomes true, so any URL the panel writes always loads. `extinct` needs at least one founder. `stop` and `stopAt` are written to the URL only when a condition is set. Whatever the condition, the panel shows **Extinct at tick N** once the count reaches 0, and **Stopped at tick N** with the reason while a stop condition has paused the run. The **Stop when** row in the panel sets the condition; a change takes effect immediately without a restart, like Ticks/sec.

Advanced settings override one species parameter or habitat rate each (see the Organism Model, Heritable Traits, and Habitat sections). A species parameter's default comes from the chosen `species`:

| Parameter | Meaning | Default (`evolving` / `neutral`) | Range |
| --- | --- | --- | --- |
| `selectionStrength` | How strongly a poor trait match slows growth | 2 / 0 | 0 or more |
| `mutationRate` | Chance each trait of an offspring mutates | 0.1 / 0 | 0 to 1 |
| `mutationSize` | Standard deviation of a mutation step | 0.05 | 0 or more |
| `mortalityChance` | Chance per tick an organism dies of other causes | 0.01 | 0 to 1 |
| `reproductionChance` | Chance per tick an organism at `reproductionBiomass` reproduces | 0.5 | 0 to 1 |
| `growthRate` | Share of biomass gained per tick at full light, food, and trait match | 0.2 | 0 to 1 |
| `maintenance` | Share of biomass lost per tick | 0.05 | 0 to 1 |
| `maxPerCell` | Most organisms one cell holds | 50 | positive integer |
| `waterRegeneration` | Water `regeneration` rate | 0.1 | 0 to 1 |
| `waterSpread` | Water `spread` rate | 0.3 | 0 to 1 |
| `nutrientRegeneration` | Nutrients `regeneration` rate | 0.02 | 0 to 1 |
| `nutrientSpread` | Nutrients `spread` rate | 0.05 | 0 to 1 |
| `axialTilt` | Tilt of the planet's axis in degrees; the light and temperature of each latitude follow the seasons it causes (see Seasons and the sun). 0 means no seasons, exactly as before the setting existed | 0 | 0 to 90 |
| `yearDays` | Length of the year in days of 60 ticks each; with no tilt it changes nothing | 50 | positive integer |

For example, `?seed=12345&founders=500&species=neutral&dispersal=0&speed=50`, or `?seed=12345&founders=500&species=evolving&dispersal=0.1&speed=10&selectionStrength=1` for weaker selection. The five basic settings are always written to the URL, and an advanced setting only when it differs from its default, so `species=evolving&selectionStrength=2` becomes `species=evolving`. The same URL reproduces the same simulation tick for tick, however fast or in whatever steps it is run.

The panel mirrors these settings, with the advanced ones under **Advanced** (grouped as Species, Habitat, and Season; hover a field for its URL name). Choosing a species fills the advanced fields whose default depends on the species (Selection and Mutation rate) with that species' defaults; the others keep what they show. Nothing is applied until Apply. **Play/Pause** and **Step** (one tick) control time. **Apply** restarts the simulation at tick 0 with the entered settings and writes them to the URL once the simulation has accepted them; changing the seed reloads the page because the globe is built for one seed. An invalid value shows its error and changes nothing; settings the simulation rejects (for example more founders than `maxPerCell` leaves room for) show its error, leave the run as it was, and put the last applied settings back in the fields and the URL. **Reset** restarts with the last applied settings (or the Apply still in flight, which the simulation has already been sent) and discards unapplied edits. Changing **Ticks/sec** takes effect immediately without a restart. Speed is a target: the simulation alone takes about 2 ms a tick at 10,000 organisms and 3 ms at 15,000 in Node (`node scripts/tick-benchmark.mjs`), so very high speeds fall behind, and the panel shows the achieved rate.

### Views

The **View** selector colours every cell of the globe by one habitat field, with a legend (all fields are unitless 0 to 1 indices or fill fractions): **Biome** (the default, with trees), **Temperature**, **Moisture**, **Light** (Temperature and Light follow the seasons when `axialTilt` is above 0, and Moisture never changes), **Water stock** and **Nutrient stock** (a cell's stock divided by its capacity; 1 is full), and **Organism density** (organisms in the cell divided by the per-cell limit, shown on a square-root scale so a lone organism stands out; 1 is a full cell). The stock and density views update as the simulation runs (Temperature and Light only with a tilt), so a depleted cell turns pale where organisms have been feeding. Ocean and river cells are coloured by their value like any other cell, and trees show only in the Biome view. The Biome legend shows the colour of every surface type, rivers included; the **Dispersal region** view has a **Show empty land** option that colours empty land cells in their region's colour at half brightness (water stays dark); and each view has a **Help** disclosure that explains it, as does the Divergence line. The worker sends the page an array with an entry for each cell id for each stock, for the organism count, and for the current temperature and light in every snapshot (about 38 KB each, transferred rather than copied).

### Organism markers

Pink spheres on the globe stand for groups of organisms, in every view (the **Organisms** checkbox hides them; its label reads, for example, `27 × 100`: 27 markers of 100 organisms each). There is one marker per 100 organisms, and once the population reaches 10,000, one larger marker (twice the size) per 1,000; it goes back to 100 only below 8,000, so a population hovering near 10,000 does not flip. A cell holds at most 50 organisms, so the groups are spatial: the occupied cells are cut in two, in proportion to the markers on each side, along the x, y, then z axis in turn until each marker has its own patch of about the same size, and the marker sits on the occupied cell nearest its patch's centre. Any population gets at least one marker and the total never exceeds 128. Markers glide to their new cells rather than jumping when the groups shift. When the number of markers changes, each new marker continues the nearest earlier one, an extra marker grows out of its nearest neighbour, and a marker that is no longer needed shrinks into its nearest neighbour, so markers do not sweep across the globe.

### Traits and regions

Three more views show evolution and dispersal; they colour only cells that hold organisms, and every other cell is a dark neutral. **Temperature optimum** and **Moisture optimum** colour each cell by the mean of that trait among its organisms, on the same ramps as the Temperature and Moisture views (founders start at 0.5, the middle of each ramp), so adaptation to local climate shows up as colour drifting toward the climate's own colour: with `EVOLVING_PRODUCER`, hot-adapted reds spread along the equator and cool tones toward the poles. **Dispersal region** gives each connected group of land cells, which dispersal cannot cross water to leave, its own colour (the same colour for the same region at every tick); a world with one large landmass shows mostly one colour.

The panel's stats also show `Regions n/N occupied` and `Divergence T x  M y`: the share of the variance of the temperature (T) and moisture (M) optimum that lies between the occupied regions rather than within them (`getGroupDivergence`, which gives the same numbers as `summarizeGroups` in one pass over the organisms). It is 0 when every region looks alike and rises toward 1 as regions diverge; it shows `-` when there is nothing to compare, for example when every organism has the same traits. It stays small when regions are large and climate varies within them: on seed 42 with the default settings it was about 0.004 after 3,000 ticks, even though the cells themselves had drifted toward their local climates (the correlation between a cell's mean temperature optimum and its temperature rose from 0.13 at tick 500 to 0.57 at tick 3000).

### Inspecting a cell

Click a cell to select it. It is outlined and tinted, and a panel at the bottom left shows its biome, elevation, river, and neighbor count (5 marks one of the 12 pentagons) from the world, and from the simulation its current temperature, moisture, and light, its water and nutrient stocks (current of capacity), the tick, and its organisms: how many, the mean and spread of each trait, and a table of each organism's id, age, biomass, and trait values. The panel updates with every snapshot while the simulation runs, follows a Reset or Apply back to tick 0, and shows an emptied cell as having no organisms. A click on empty space, **Escape** (unless a field in the Simulation panel has focus, where it cancels the edit), or **Close** clears the selection, and clicking the selected cell again changes nothing. Only the terrain is clicked: a click on an organism marker selects the cell under the pointer, which near the edge of the globe can be a neighbour of the marker's own cell. A press that moves more than 4 pixels is an orbit drag, not a click. The click is a raycast against the terrain; the triangle it hits is mapped to its cell through the cell mesh's vertex ranges (`getCellOfTriangle`), and the page asks the worker for that one cell (an `inspect` message) instead of receiving every organism.

## Climate Model

Each cell stores `temperature` and `moisture` (`src/utility/planet/climate.js`), derived from geography after elevation and distance to water and used to classify land biomes. Both are unitless indices from 0 (coldest, driest) to 1 (hottest, wettest), not physical units, and are reproducible from the seed.

- **Temperature** falls linearly with latitude (by 0.85 from equator to pole) and with height above sea level (by 0.35 at the highest possible elevation). The climate model gives each cell's annual mean temperature; the habitat then swings it around that mean through the seasons (see Seasons and the sun). There is no ocean moderation of coastal temperatures, and no ocean currents.
- **Moisture** is mostly the humidity of the air over a cell. Prevailing winds blow along lines of latitude in three bands per hemisphere, as on Earth: easterly trade winds below 30°, westerlies from 30° to 60°, and polar easterlies above. Air over water is saturated; each land cell takes its air from its upwind neighbors, and the air rains out with distance travelled over land (63% per 0.6 radians on the unit sphere) and when forced uphill. So land far downwind of water dries out, and the lee side of high ground lies in a rain shadow. A boost near any water (fading over about 2 cells at the default resolution) and a small seeded noise term (±0.25) are added. Water cells have moisture 1.
- Simplifications: winds are purely zonal with sharp band edges, and moisture and the biomes do not change with the season (the world is generated once, from the annual mean temperature), there is no evaporation from land, rivers add no moisture (inland water cells count as water), and there is no pressure, cloud, or ocean simulation.

## Ecology Model

`src/utility/ecology/habitat.js` keeps per-cell habitat conditions and resources for organisms, separate from the generated world: `createHabitat(world, rates?)` reads the world without changing it and returns plain, serializable arrays indexed by cell id. It does not use Three.js, and nothing in rendering reads it. There is no randomness, so the same world, rates, and calls give the same values.

- **Conditions** (unitless 0–1): `temperature` and `moisture` from the climate model, and `light`, an insolation index equal to the cosine of latitude (1 at the equator, 0 at the poles). `moisture` is fixed per world. Those `temperature` and `light` are each cell's annual mean: with no axial tilt they never change, and with one they swing around that mean through the year (see Seasons and the sun). `getCellHabitat` and the habitat's `conditions` always hold the current values.
- **Resources** (stocks that change, unitless): `water` and `nutrients`, each between 0 and the cell's capacity. 1 is a completely full, saturated cell. Water capacity is the cell's moisture (1 on water cells); nutrient capacity is temperature × moisture, a productivity proxy, from the world's temperature (the annual mean), so capacity does not follow the seasons. Stocks start full.
- **Time** advances in abstract ticks with `stepHabitat(habitat, ticks = 1)`; a tick is 1/60 of a day (see Seasons and the sun). Each tick first transfers, then regenerates, each resource.
- **Spatial transfer:** stock moves between neighboring cells toward equal fill (stock ÷ capacity). Across each edge, per tick, `spread / 6 × min(capacity of both cells) × (fill difference)` flows to the less-full cell, where 6 is the largest neighbor count. The total is conserved, stocks stay between 0 and capacity, and the result does not depend on cell order. Water is planned to also flow downhill along the drainage (`flowTo`) later; that is not modeled yet.
- **Regeneration:** after transfer, each stock gains `regeneration × (capacity − stock)`, so a depleted cell recovers geometrically and never exceeds its capacity.
- **Rates** (each 0–1, configurable per resource): water `regeneration` 0.1 and `spread` 0.3; nutrients `regeneration` 0.02 and `spread` 0.05.
- **Queries and updates:** `getCellHabitat(habitat, cellId)` returns `{ conditions, capacity, resources }` for one cell; `consumeResource(habitat, cellId, resource, amount)` takes up to `amount` and returns what was actually taken. Invalid cell ids, resource names, amounts, rates, or tick counts throw a `RangeError`.

## Seasons and the sun

`src/utility/ecology/seasons.js` holds the calendar and the seasonal model as pure functions. **60 ticks are one day** (`TICKS_PER_DAY`) and a year is `yearDays` days (default 50, 3,000 ticks). Year 0 starts at tick 0, at an equinox.

- **Tilt:** `axialTilt` (degrees, default 0, 0 to 90) sets how far the sun's latitude, its declination, swings over the year: δ = asin(sin(tilt) × sin(2π × year fraction)). It is 0 at the equinoxes (tick 0 and half a year), +tilt a quarter year in, and −tilt three quarters in.
- **Mean and swing:** the annual mean of each cell's `light` and `temperature`, taken over the days of the year, is today's value: cos(latitude) for light and the climate model's temperature, so biomes, species fit, and the tilt-0 world keep their meaning. The seasons only add a swing around that mean. A day's swing starts from the **daily mean insolation** at the cell's latitude for the sun's declination for that day (the textbook value, scaled so an equinox day gives cos(latitude); a summer pole at 23.4 degrees gets 1.25) and takes its **deviation from that latitude's own annual mean** of the insolation (`createSeasonProfile`). The poles are dark at an equinox and sunlit all day at a solstice, so that deviation is largest there.
- **Light:** `light` = cos(latitude) + `lightScale` × deviation. `lightScale` is 0.4 (`SEASON_DAMPING`), cut down where the swing would leave 0 to 1, so that light never needs clipping and the annual mean stays exact. The equator (already at 1) and the poles (already at 0) have no room to swing, so their light is constant, and the room grows between them (with 23.4 degrees, 45 degrees runs from about 0.53 in winter to 0.88 in summer, and the equator stays at 1). Summer light reaches 1 over a wide band at large tilts (from about 20 to 60 degrees at 45 degrees of tilt), but the hemisphere keeps its gradient: light still falls to 0 over the polar cap.
- **Temperature:** the cell's world temperature (latitude and elevation, from the climate model) changes by `temperatureScale` × the same deviation. `temperatureScale` is 0.85 × 0.4, the climate model's 0.85 per unit of light times the damping, cut down so a cell uses at most 90% of its room above and below (to 1 and to 0). The annual mean is therefore exact for every cell, a cell already at 1 (a sea-level equator) does not change, and the pole swings the most at moderate tilts (at 23.4 degrees: 0.02 in winter to 0.44 in summer). At larger tilts its cold mean leaves it little room to fall, so its swing is capped and peaks at 70 to 75 degrees instead. The **pole stays the coldest place all year at any tilt up to 90 degrees** (the winter pole; checked in the tests on a sea-level world every day of the year), and the summer pole stays colder than the equator. With real worlds, high ground is colder than the pole, as it already was. There is no thermal lag, no ocean moderation, and no shift of winds or moisture.
- **Sample:** temperature and light of sea-level cells at 23.4 degrees with the default 3,000-tick year, at the northern solstice (tick 750) and the southern one (tick 2,250); a latitude in the south has the same values as its northern mirror with the two solstices swapped, and tick 0 is an equinox, where the poles sit below their mean (0.02) and the rest is near it.

  | Latitude | Annual mean | Northern summer | Northern winter | Light: mean / summer / winter |
  | --- | --- | --- | --- | --- |
  | 90°N | 0.15 | 0.44 | 0.02 | 0.00 / 0.00 / 0.00 |
  | 75°N | 0.29 | 0.56 | 0.15 | 0.26 / 0.57 / 0.09 |
  | 60°N | 0.43 | 0.63 | 0.27 | 0.50 / 0.74 / 0.30 |
  | 45°N | 0.57 | 0.73 | 0.43 | 0.71 / 0.88 / 0.53 |
  | 30°N | 0.72 | 0.81 | 0.60 | 0.87 / 0.98 / 0.73 |
  | 15°N | 0.86 | 0.90 | 0.79 | 0.97 / 1.00 / 0.91 |
  | 0° | 1.00 | 1.00 | 1.00 | 1.00 / 1.00 / 1.00 |

- **Properties:** the two hemispheres are half a year out of phase; the equator barely changes (a sea-level equator not at all; any other equatorial cell varies by a few hundredths at most); and the conditions are constant within a day, because they use the sun's declination at the start of the day and change only when a new day starts (ticks 60, 120, ...). The year starts at an equinox, not at the mean. A tilt of 0 never changes the conditions, so it reproduces the earlier behaviour tick for tick, whatever `yearDays` is, and the habitat is the same plain data as before (`habitat.season` is `null`). To bound the setup cost, a year longer than 180 days finds the annual mean from 180 evenly spaced days, so the mean is then exact only to about 10⁻⁵.
- **State and determinism:** with a tilt, the habitat keeps a `season` object (tilt, year length, its own tick, and the latitudes and base temperatures it recomputes from, and each cell's annual mean light and the two swing factors). It is plain data, advances by `stepHabitat`, and the conditions depend only on the tick, so a run and a habitat restored from JSON are reproducible however the ticks are chunked. `stepPopulation` therefore sees the conditions of the current day when it grows and selects organisms.
- **Rendering:** the globe is lit by the sun, a directional light fixed in the world, which goes once round the planet every day (60 ticks, from east to west, starting over the +z side at tick 0) and sits at the season's declination (`getSunDirection`; the page moves it with every snapshot's tick, so it moves only while the simulation does). The side facing away from it is in night. WG-13 had attached the light to the camera so that every side of the globe stayed readable; the ambient fill from that rig is kept at the same strength (half the sun's), so a night-side surface still gets a third of the light of a noon one, keeps its colours, and stays readable, only flat, without relief shading. The sun's position is not part of the habitat's data; it is computed from the tick. **At high speeds the sun stops turning** so the globe does not flash between day and night (the sun would otherwise cross the sky more than once every 2 seconds, close to the photosensitivity guideline of 3 flashes a second): when the ticks a second shown by the snapshots go over 30 (a day per 2 seconds), the sun is held at midday over +z and follows only the season's declination, and it returns to turning below 24 ticks a second (so a rate near the limit does not switch it back and forth). It eases to or from midday at under three quarters of a turn a second instead of jumping, and a paused run, a step, or a reset shows the sun exactly where the tick puts it (`createSunTracker`). The 30 ticks a second, the hold position, and the 24 ticks a second are implementer defaults the owner may redirect.

## Organism Model

`src/utility/ecology/population.js` simulates individual organisms of one abstract producer species (a "plant") on top of a habitat. Like the habitat, it is plain, serializable data with no Three.js, and nothing in rendering reads it. Organisms carry heritable traits (see Heritable Traits below), and offspring can disperse to neighboring cells (see Dispersal and Diversity below).

- **State:** `createPopulation(world, { seed, initialCount, species? })` places `initialCount` organisms on seeded random land cells (any biome except `Water`), at most `maxPerCell` per cell. Each organism is `{ id, cellId, biomass, age, parentId, traits }`. The population also stores `seed`, `tick`, `nextId`, the resolved `species` parameters, and birth and death counts. Organisms stay sorted by id.
- **Units:** biomass is unitless (newborns have 0.2, the maximum is 1); demand and consumption use the habitat's resource units; age counts ticks.
- **Time:** `stepPopulation(population, habitat, ticks = 1)` runs whole ticks. Each tick feeds, grows, kills, and reproduces organisms, then steps the habitat once, so a population tick is one habitat tick. Do not also call `stepHabitat` on a habitat that a population is using.
- **Feeding:** each organism demands `uptake × biomass` of each resource. Per cell, the share of the total demand that the stocks can meet is set by the scarcest resource, and every organism there gets that same share (so food is split in proportion to biomass); only that share is taken from each resource.
- **Growth:** `biomass × (1 + growthRate × light × share − maintenance)`, capped at `maxBiomass`. With the defaults, an organism grows only when it gets more than a quarter of its demand in full light; at the poles, where light is near 0, it shrinks.
- **Death**, checked after growth, by first matching cause: `starvation` when biomass falls below `minBiomass`, `oldAge` when age reaches `maxAge`, otherwise `mortality` with probability `mortalityChance`.
- **Reproduction:** a survivor at or above `reproductionBiomass` reproduces with probability `reproductionChance`, moving `offspringBiomass` from itself into one new organism in the same cell (or, with dispersal, a neighboring cell). Offspring are admitted in parent-id order while the cell has fewer than `maxPerCell` and the population fewer than `maxOrganisms` organisms; a parent whose offspring is not admitted keeps its biomass.
- **Determinism:** each organism's random draws for a tick come from a generator seeded by (seed, tick, organism id), and all feeding happens before any growth, death, or birth is applied, so results do not depend on processing order or on unrelated organisms. A population and habitat restored from JSON continue identically.
- **Default parameters** (`DEFAULT_PRODUCER`): uptake water 0.05 and nutrients 0.02 per unit of biomass per tick, `growthRate` 0.2, `maintenance` 0.05, `maxBiomass` 1, `reproductionBiomass` 0.6, `offspringBiomass` 0.2, `reproductionChance` 0.5, `minBiomass` 0.05, `maxAge` 400, `mortalityChance` 0.01, `maxPerCell` 50, `maxOrganisms` 100000, plus the trait parameters below. Any can be overridden through `species`. On a fully productive cell (temperature and moisture 1), nutrients run out and the population settles after about 100 ticks to between 3 and 14 organisms (usually 7–10), well below the per-cell cap.
- **Inspection:** `getPopulationSummary(population)` returns `{ tick, count, totalBiomass, occupiedCells, lastTick, totals, traits }`, where `lastTick` and `totals` hold `births` and `deaths` by cause; `getCellOrganisms(population, cellId)` returns copies of one cell's organisms. Invalid seeds, counts, species parameters, tick counts, or cell ids throw a `RangeError`.

## Heritable Traits

Each organism carries a `traits` object of continuous, heritable values from 0 to 1. Selection is not assigned by biome: it comes only from organisms growing, surviving, and reproducing at different rates.

- **Traits** (`TRAITS`): `temperatureOptimum` and `moistureOptimum`, the temperature and moisture conditions an organism suits best. Founders all start at `founderTraits` (0.5 and 0.5); they are never matched to their cell.
- **Selection:** growth becomes `biomass × (1 + growthRate × light × share × match − maintenance)`, where `match = exp(−selectionStrength × ((temperature − temperatureOptimum)² + (moisture − moistureOptimum)²))` uses the cell's habitat conditions. A poorly matched organism grows more slowly, so it reaches `reproductionBiomass` later, loses out to better-matched organisms in the same cell (food is shared in proportion to biomass), and starves sooner. No genotype suits every climate.
- **Inheritance:** reproduction is asexual. An offspring copies its parent's traits, and each trait mutates with probability `mutationRate` by a Gaussian step with standard deviation `mutationSize`, clamped to 0–1. The parent draws these random values from its (seed, tick, id) generator after its mortality and reproduction rolls, so mutation never changes those rolls. When `mutationRate` is 0, no values are drawn.
- **Defaults are neutral:** `selectionStrength` 0 and `mutationRate` 0 (`mutationSize` 0.05), so without overrides every match is 1, traits never change, and the population behaves exactly as described in the Organism Model. Evolution is opt-in: pass `species: EVOLVING_PRODUCER` (`selectionStrength` 2, `mutationRate` 0.1, `mutationSize` 0.05, founders 0.5/0.5) or set the parameters yourself.
- **Behavior under `EVOLVING_PRODUCER`:** across 10 cells over 3000 ticks, with identical resources and temperature conditions of 0.8 versus 0.2, the mean `temperatureOptimum` moves from 0.5 to about 0.58–0.63 and 0.36–0.43. With `selectionStrength` 0, the temperature has no effect at all. Selection is strong. In the most mismatched habitat (temperature and moisture 1, match about 0.37), groups of linked cells survive, at about 2.5 organisms per cell, but an isolated cell started with only a few founders can die out (10 of 20 seeds with 2 founders over 500 ticks).
- **Inspection:** `getPopulationSummary` also returns `traits`, the mean and standard deviation (`{ mean, sd }`) of each trait, or `null` when the population is empty. `summarizeTraits(organisms)` computes the same for any list, such as one cell's `getCellOrganisms`. Invalid trait names or values, a negative or non-finite `selectionStrength` or `mutationSize`, or a `mutationRate` outside 0–1 throw a `RangeError`.

## Biome Classification

Each cell's biome (`src/utility/planet/biomes.js`) comes from its own terrain and climate, checked in this order. Elevation levels are fractions of the maximum elevation (0.45 render units); temperature and moisture are the indices above.

| Biome | Environmental range |
| --- | --- |
| Water | elevation below -0.175 |
| Mountains | elevation above 0.72 |
| Beaches | land touching water, elevation below 0.15, temperature at least 0.3 |
| Taiga | temperature below 0.3 (any moisture) |
| Forest | moisture at least 0.62 |
| Desert | temperature at least 0.55, moisture below 0.27 |
| Chaparral | temperature at least 0.55, moisture 0.27 to 0.45 |
| Grasslands | everything else: temperature 0.3 to 0.55 with moisture below 0.62, or temperature at least 0.55 with moisture 0.45 to 0.62 |

Transitions: Water, Mountains, and Beaches come from terrain and may border any biome. Two climate biomes may border each other only if their ranges touch: Taiga–Grasslands, Taiga–Forest, Grasslands–Forest, Grasslands–Desert, Grasslands–Chaparral, and Desert–Chaparral. Where a sharp climate change puts any other pair side by side (most often Chaparral next to Forest across a rain shadow or coast), both cells become Grasslands, which borders every biome, as an ecotone. This one refinement pass reads only the unrefined biomes, so it does not depend on cell order; it changes about 2% of cells at 80 cells pole-to-pole. River cells keep their biome and are drawn in their own color; every biome has a color in `planetMeshData.js`.

Simplifications: Taiga stands in for all cold land (there is no tundra or ice), and Grasslands covers both cool steppe and warm savanna.

## Dispersal and Diversity

Offspring can move to a neighboring cell, so populations spread across connected land and stay apart where water separates them. This models how populations diverge and specialize in different habitats; it is not a speciation model (there is no mating or reproductive isolation).

- **Dispersal:** with probability `dispersalChance`, an offspring targets one of its parent cell's land neighbors in the cell graph, chosen uniformly from those neighbors sorted by cell id. Water cells are barriers and never a target; a cell with no land neighbor keeps its offspring. Each birth moves at most one cell, so a population spreads only over generations. If the target cell is at `maxPerCell`, the offspring stays in the parent's cell instead, and if that is full too the birth is blocked as before. The parent draws these values from its (seed, tick, id) generator after its mortality, reproduction, and mutation draws.
- **Neutral default:** `dispersalChance` is 0, so no values are drawn and the model behaves exactly as described above. `EVOLVING_PRODUCER` leaves it at 0; set it in `species` (for example `{ ...EVOLVING_PRODUCER, dispersalChance: 0.1 }`).
- **State:** `createPopulation` stores `habitable` (whether each cell is land) and `dispersals` (`{ lastTick, total }`, offspring placed outside their parent's cell). `getPopulationSummary` also returns `dispersals`.
- **Isolated populations:** `getDispersalRegions(population, habitat)` returns `{ regionOfCell, regionCount }`, the connected groups of land cells (water cells get -1), numbered in order of their lowest cell id. Dispersal never crosses between regions, so the organisms in each region form an isolated population.
- **Diversity and dynamics:** `summarizeGroups(population, groupOfCell)` groups organisms by a cell-to-group array (such as `regionOfCell`) and returns `groups` (for each occupied group: `group`, `count`, `totalBiomass`, `occupiedCells`, and trait `{ mean, sd }`) and `divergence`. For each trait, `divergence` gives the pooled `within`-group variance, the `between`-group variance of the group means (weighted by count), and `betweenShare` = between ÷ (within + between), the share of trait variation that separates the groups (`null` when there is no variation; `divergence` is `null` for an empty population). Calling it every tick, together with the birth and death counts, tracks how each population grows, shrinks, or dies out.
- **Behavior:** two 10-cell land strips split by one water cell, with identical resources and temperature conditions of 0.8 and 0.2, `EVOLVING_PRODUCER` plus `dispersalChance` 0.1 and 20 founders: after 3000 ticks both strips are fully occupied, the mean `temperatureOptimum` is about 0.60–0.67 in the warm strip and 0.27–0.41 in the cold one, and `betweenShare` is 0.74–0.85 (5 seeds). With `selectionStrength` 0 it is 0–0.12. A land bridge in place of the water cell still gave 0.72–0.88, so at this dispersal rate selection, not isolation, drives the difference. A founder group at one end of a 10-cell strip with `dispersalChance` 0.2 occupies the whole strip within 2000 ticks and never crosses the water.
- A `dispersalChance` outside 0–1, a habitat with different cells from the population, or an organism whose cell has no integer group throws a `RangeError`.

## Assets

Tree Assets from: https://michaelsgamelab.itch.io/rpg-cabin-models
