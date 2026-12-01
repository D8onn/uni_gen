import assert from "node:assert/strict";
import test from "node:test";
import { createHabitat, getCellHabitat, stepHabitat } from "../src/utility/ecology/habitat.js";
import { createPopulation, stepPopulation } from "../src/utility/ecology/population.js";
import { DEFAULT_SEASON, getDailyLight, getDeclination, getSeasonalConditions, getSunDirection, TICKS_PER_DAY } from "../src/utility/ecology/seasons.js";
import { createSimulation } from "../src/utility/ecology/simulation.js";
import { extractSimulationInput } from "../src/utility/ecology/simulationInput.js";
import { createGlobeMap } from "../src/utility/planet/createGlobeMap.js";

const DEG = Math.PI / 180;
const YEAR_DAYS = 10;
const YEAR_TICKS = YEAR_DAYS * TICKS_PER_DAY;
const SEASON = { axialTilt: 23.4, yearDays: YEAR_DAYS };

// One land cell per latitude (a line, so the cells need no real neighbours beyond the list).
function latitudeWorld(latitudes, temperature = 0.7) {
	return {
		cells: latitudes.map((degrees, id) => ({
			id,
			latitude: degrees * DEG,
			temperature,
			moisture: 0.6,
			neighbors: [id - 1, id + 1].filter((other) => other >= 0 && other < latitudes.length),
		})),
	};
}

// Light and temperature of one cell at the start of each of `ticks`.
function trace(world, season, ticks) {
	const habitat = createHabitat(world, {}, season);
	const series = { light: [], temperature: [] };
	for (let tick = 0; tick <= ticks; tick++) {
		series.light.push(habitat.conditions.light.map((value) => value));
		series.temperature.push(habitat.conditions.temperature.map((value) => value));
		stepHabitat(habitat, 1);
	}
	return series;
}

test("a day is 60 ticks, the year defaults to 50 days, and the default tilt is none", () => {
	assert.equal(TICKS_PER_DAY, 60);
	assert.deepEqual(DEFAULT_SEASON, { axialTilt: 0, yearDays: 50 });
});

test("the sun's declination is 0 at the equinoxes and plus or minus the tilt at the solstices", () => {
	assert.equal(getDeclination(23.4, 0), 0);
	assert.ok(Math.abs(getDeclination(23.4, 0.25) - 23.4 * DEG) < 1e-12);
	assert.ok(Math.abs(getDeclination(23.4, 0.5)) < 1e-12);
	assert.ok(Math.abs(getDeclination(23.4, 0.75) + 23.4 * DEG) < 1e-12);
	assert.equal(getDeclination(0, 0.3), 0);
});

test("daily light is cos(latitude) at an equinox and tilts toward the summer hemisphere", () => {
	for (const degrees of [-90, -60, -30, 0, 30, 60, 90]) {
		assert.equal(getDailyLight(degrees * DEG, 0), Math.cos(degrees * DEG), `${degrees} degrees`);
	}
	const summer = 23.4 * DEG;
	assert.ok(getDailyLight(60 * DEG, summer) > Math.cos(60 * DEG));
	assert.ok(getDailyLight(-60 * DEG, summer) < Math.cos(60 * DEG));
	assert.equal(getDailyLight(-90 * DEG, summer), 0, "polar night");
	assert.equal(getDailyLight(90 * DEG, summer), 1, "polar day is capped at full light");
	for (let degrees = -90; degrees <= 90; degrees += 5) {
		for (let tilt = 0; tilt <= 90; tilt += 15) {
			const light = getDailyLight(degrees * DEG, tilt * DEG);
			assert.ok(light >= 0 && light <= 1 && !Number.isNaN(light), `${degrees} degrees, declination ${tilt}`);
		}
	}
});

test("the hemispheres are half a year out of phase", () => {
	const latitudes = [10, 30, 50, 70];
	const world = latitudeWorld([...latitudes, ...latitudes.map((degrees) => -degrees)]);
	const series = trace(world, SEASON, YEAR_TICKS);
	for (let tick = 0; tick <= YEAR_TICKS / 2; tick++) {
		const later = series.light[(tick + YEAR_TICKS / 2) % (YEAR_TICKS + 1)];
		const laterTemperature = series.temperature[(tick + YEAR_TICKS / 2) % (YEAR_TICKS + 1)];
		latitudes.forEach((_, index) => {
			const south = latitudes.length + index;
			assert.ok(Math.abs(series.light[tick][index] - later[south]) < 1e-12, `light at tick ${tick}, cell ${index}`);
			assert.ok(Math.abs(series.light[tick][south] - later[index]) < 1e-12);
			assert.ok(Math.abs(series.temperature[tick][index] - laterTemperature[south]) < 1e-12, `temperature at tick ${tick}, cell ${index}`);
		});
	}
	// The northern mid-latitude is brightest a quarter year in and darkest three quarters in; the southern one is the reverse.
	const at = (tick, cell) => series.light[tick][cell];
	assert.ok(at(YEAR_TICKS / 4, 2) > at(0, 2) && at(0, 2) > at((3 * YEAR_TICKS) / 4, 2));
	assert.ok(at(YEAR_TICKS / 4, 6) < at(0, 6) && at(0, 6) < at((3 * YEAR_TICKS) / 4, 6));
});

test("the equator barely changes through the year while the mid-latitudes swing", () => {
	const world = latitudeWorld([0, 45, -45]);
	const { light, temperature } = trace(world, { axialTilt: 23.4, yearDays: YEAR_DAYS }, YEAR_TICKS);
	const range = (series, cell) => Math.max(...series.map((row) => row[cell])) - Math.min(...series.map((row) => row[cell]));
	assert.ok(range(light, 0) < 0.1 && range(temperature, 0) < 0.1, `equator light ${range(light, 0)}, temperature ${range(temperature, 0)}`);
	for (const cell of [1, 2]) {
		assert.ok(range(light, cell) > 0.25, `45 degrees light range ${range(light, cell)}`);
		assert.ok(range(temperature, cell) > 0.2, `45 degrees temperature range ${range(temperature, cell)}`);
		assert.ok(range(light, cell) > 4 * range(light, 0));
	}
});

test("a larger tilt gives bigger seasons", () => {
	const world = latitudeWorld([50]);
	const swing = (axialTilt) => {
		const { temperature } = trace(world, { axialTilt, yearDays: YEAR_DAYS }, YEAR_TICKS);
		return Math.max(...temperature.map((row) => row[0])) - Math.min(...temperature.map((row) => row[0]));
	};
	assert.equal(swing(0), 0);
	assert.ok(swing(10) < swing(23.4) && swing(23.4) < swing(45));
});

test("conditions stay between 0 and 1, and moisture does not change", () => {
	const world = latitudeWorld([-90, -75, -45, -10, 0, 10, 45, 75, 90], 0.05);
	for (const axialTilt of [23.4, 60, 90]) {
		const habitat = createHabitat(world, {}, { axialTilt, yearDays: 3 });
		const moisture = [...habitat.conditions.moisture];
		for (let tick = 0; tick < 3 * 2 * TICKS_PER_DAY; tick += 7) {
			for (const field of ["temperature", "light"]) {
				assert.ok(habitat.conditions[field].every((value) => value >= 0 && value <= 1), `${field} at tick ${tick}, tilt ${axialTilt}`);
			}
			assert.deepEqual(habitat.conditions.moisture, moisture);
			stepHabitat(habitat, 7);
		}
	}
});

test("conditions are constant within a day and change when the next one starts", () => {
	const habitat = createHabitat(latitudeWorld([50]), {}, SEASON);
	const first = getCellHabitat(habitat, 0).conditions;
	stepHabitat(habitat, TICKS_PER_DAY - 1);
	assert.deepEqual(getCellHabitat(habitat, 0).conditions, first, "tick 59 is still day 0");
	stepHabitat(habitat, 1);
	const second = getCellHabitat(habitat, 0).conditions;
	assert.notEqual(second.light, first.light, "tick 60 starts day 1");
	assert.notEqual(second.temperature, first.temperature);
	stepHabitat(habitat, TICKS_PER_DAY - 1);
	assert.deepEqual(getCellHabitat(habitat, 0).conditions, second);
	const expected = getSeasonalConditions({ latitude: [50 * DEG], baseTemperature: [0.7] }, SEASON, 60);
	assert.deepEqual(second, { temperature: expected.temperature[0], moisture: 0.6, light: expected.light[0] });
});

test("the year starts at the equinox, so tick 0 has the untilted conditions, and repeats every year", () => {
	const world = latitudeWorld([-80, -40, 0, 40, 80]);
	const tilted = createHabitat(world, {}, SEASON);
	assert.deepEqual(tilted.conditions, createHabitat(world).conditions);
	stepHabitat(tilted, YEAR_TICKS);
	const start = createHabitat(world).conditions;
	for (const field of ["temperature", "light"]) {
		tilted.conditions[field].forEach((value, id) => assert.ok(Math.abs(value - start[field][id]) < 1e-12, `${field} of cell ${id} a year later`));
	}
});

test("a tilt of 0 reproduces the untilted habitat and population exactly, whatever the year length", () => {
	const world = createGlobeMap({ poleToPoleCells: 20, seed: 5 });
	const plain = createHabitat(world);
	const flat = createHabitat(world, {}, { axialTilt: 0, yearDays: 7 });
	assert.deepEqual(flat, plain);
	assert.equal(flat.season, null);
	const populations = [plain, flat].map((habitat) => {
		const population = createPopulation(world, { seed: 5, initialCount: 120, species: { selectionStrength: 2, mutationRate: 0.1, dispersalChance: 0.2 } });
		stepPopulation(population, habitat, 130);
		return { population, habitat };
	});
	assert.deepEqual(populations[1], populations[0]);
	assert.deepEqual(populations[0].habitat.conditions, createHabitat(world).conditions, "conditions never moved");
});

test("seasons are deterministic, chunk-independent, and survive a JSON round trip", () => {
	const world = createGlobeMap({ poleToPoleCells: 20, seed: 5 });
	const run = (steps) => {
		const habitat = createHabitat(world, {}, SEASON);
		for (const ticks of steps) stepHabitat(habitat, ticks);
		return habitat;
	};
	const whole = run([400]);
	assert.deepEqual(run([400]), whole);
	assert.deepEqual(run([1, 59, 60, 100, 180]), whole);
	assert.notDeepEqual(whole.conditions, createHabitat(world).conditions, "the season has moved the conditions");

	const resumed = JSON.parse(JSON.stringify(run([200])));
	stepHabitat(resumed, 200);
	assert.deepEqual(resumed, whole);
});

test("seasons change what a population experiences, deterministically", () => {
	const world = createGlobeMap({ poleToPoleCells: 20, seed: 5 });
	const finish = (season) => {
		const habitat = createHabitat(world, {}, season);
		const population = createPopulation(world, { seed: 5, initialCount: 120, species: { selectionStrength: 2, mutationRate: 0.1 } });
		stepPopulation(population, habitat, 300);
		return population;
	};
	assert.deepEqual(finish(SEASON), finish(SEASON));
	assert.notDeepEqual(finish(SEASON), finish({}));
});

test("an invalid season throws a RangeError", () => {
	const world = latitudeWorld([0]);
	for (const season of [{ axialTilt: -1 }, { axialTilt: 91 }, { axialTilt: Number.NaN }, { axialTilt: "20" }, { yearDays: 0 }, { yearDays: 2.5 }, { yearDays: Infinity }, { tilt: 5 }]) {
		assert.throws(() => createHabitat(world, {}, season), RangeError, JSON.stringify(season));
	}
	assert.doesNotThrow(() => createHabitat(world, {}, { axialTilt: 90, yearDays: 1 }));
});

test("the sun goes once round the planet a day, from east to west, and rises and falls with the season", () => {
	const season = { axialTilt: 23.4, yearDays: 50 };
	for (const tick of [0, 7, 59, 60, 1234, 2999]) {
		const [x, y, z] = getSunDirection(tick, season);
		assert.ok(Math.abs(Math.hypot(x, y, z) - 1) < 1e-12);
	}
	assert.deepEqual(getSunDirection(0, season).map((value) => value + 0), [0, 0, 1], "at tick 0 the sun is over +z on the equator");
	const [dayX, , dayZ] = getSunDirection(15, { axialTilt: 0, yearDays: 50 });
	assert.ok(Math.abs(dayX + 1) < 1e-12 && Math.abs(dayZ) < 1e-12, "a quarter day on, the sun has moved toward -x, the west of a planet that turns toward +x");
	const flat = { axialTilt: 0, yearDays: 50 };
	for (const tick of [0, 13, 45]) {
		const a = getSunDirection(tick, flat);
		const b = getSunDirection(tick + TICKS_PER_DAY, flat);
		a.forEach((value, index) => assert.ok(Math.abs(value - b[index]) < 1e-12));
		assert.equal(a[1], 0, "without a tilt the sun stays over the equator");
	}
	assert.ok(getSunDirection(750, season)[1] > 0.39, "a quarter of a 3,000-tick year on, the sun is 23.4 degrees north");
	assert.ok(getSunDirection(2250, season)[1] < -0.39);
});

test("the simulation reports the current seasonal conditions in its snapshots and for an inspected cell", () => {
	const world = createGlobeMap({ poleToPoleCells: 20, seed: 5 });
	const create = (extra) => {
		const simulation = createSimulation();
		simulation.setWorld(structuredClone(extractSimulationInput(world)));
		simulation.configure({ seed: 5, founders: 30, species: "evolving", dispersal: 0.1, speed: 10, ...extra });
		return simulation;
	};
	const tilted = create({ axialTilt: 23.4, yearDays: YEAR_DAYS });
	const start = tilted.snapshot();
	tilted.step(YEAR_TICKS / 4);
	const summer = tilted.snapshot();
	assert.deepEqual(Object.keys(summer.conditions), ["temperature", "light"]);
	assert.ok(summer.conditions.light instanceof Float32Array && summer.conditions.light.length === world.cells.length);
	assert.notDeepEqual(summer.conditions.light, start.conditions.light);
	for (const id of [0, 10, world.cells.length - 1]) {
		const { conditions } = tilted.inspectCell(id);
		assert.equal(Math.fround(conditions.light), summer.conditions.light[id]);
		assert.equal(Math.fround(conditions.temperature), summer.conditions.temperature[id]);
	}
	const north = world.cells.findIndex((cell) => cell.latitude > 60 * DEG);
	const south = world.cells.findIndex((cell) => cell.latitude < -60 * DEG);
	assert.ok(summer.conditions.light[north] > start.conditions.light[north]);
	assert.ok(summer.conditions.light[south] < start.conditions.light[south]);

	const untilted = create({});
	untilted.step(YEAR_TICKS / 4);
	assert.deepEqual(untilted.snapshot().conditions, start.conditions, "without a tilt every snapshot has the same conditions");
	tilted.reset();
	assert.deepEqual(tilted.snapshot().conditions, start.conditions, "a reset goes back to the start of the year");
});
