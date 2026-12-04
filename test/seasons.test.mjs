import assert from "node:assert/strict";
import test from "node:test";
import { createHabitat, getCellHabitat, stepHabitat } from "../src/utility/ecology/habitat.js";
import { createPopulation, stepPopulation } from "../src/utility/ecology/population.js";
import { createSeasonProfile, DEFAULT_SEASON, getDailyLight, getDeclination, getSeasonalConditions, getSunDirection, SEASON_DAMPING, TICKS_PER_DAY } from "../src/utility/ecology/seasons.js";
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
	assert.ok(Math.abs(getDailyLight(90 * DEG, summer) - Math.PI * Math.sin(summer)) < 1e-12, "polar day is not capped: a summer pole gets 1.25");
	for (let degrees = -90; degrees <= 90; degrees += 5) {
		for (let tilt = 0; tilt <= 90; tilt += 15) {
			const light = getDailyLight(degrees * DEG, tilt * DEG);
			assert.ok(light >= 0 && !Number.isNaN(light), `${degrees} degrees, declination ${tilt}`);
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
	const expected = getSeasonalConditions(habitat.season, 60);
	assert.deepEqual(second, { temperature: expected.temperature[0], moisture: 0.6, light: expected.light[0] });
});

test("the year starts at an equinox, where the equator is as it was and the poles are below their mean, and repeats every year", () => {
	const world = latitudeWorld([-80, -40, 0, 40, 80]);
	const tilted = createHabitat(world, {}, SEASON);
	const untilted = createHabitat(world).conditions;
	assert.equal(tilted.conditions.light[2], untilted.light[2], "the equator");
	assert.deepEqual(tilted.conditions.moisture, untilted.moisture);
	assert.ok(tilted.conditions.light[0] < untilted.light[0] || tilted.conditions.light[0] === 0, "an equinox is darker than the annual mean at the poles");
	assert.ok(tilted.conditions.temperature[4] < untilted.temperature[4], "and colder than their annual mean");
	const start = structuredClone(tilted.conditions);
	stepHabitat(tilted, YEAR_TICKS);
	for (const field of ["temperature", "light"]) {
		tilted.conditions[field].forEach((value, id) => assert.ok(Math.abs(value - start[field][id]) < 1e-12, `${field} of cell ${id} a year later`));
	}
});

// Every latitude from the south pole to the north pole in 2.5 degree steps, each with the climate model's temperature at sea level.
const POLE_TO_POLE = Array.from({ length: 73 }, (_, index) => -90 + 2.5 * index);
const seaLevelTemperature = (degrees) => 1 - (0.85 * Math.abs(degrees)) / 90;

function conditionsEveryDay(world, season) {
	const habitat = createHabitat(world, {}, season);
	const days = [];
	for (let day = 0; day < season.yearDays; day++) {
		days.push(structuredClone(habitat.conditions));
		stepHabitat(habitat, TICKS_PER_DAY);
	}
	return days;
}

test("the annual mean of light and temperature equals today's value in every cell, whatever the tilt and year length", () => {
	const globe = createGlobeMap({ poleToPoleCells: 20, seed: 5 });
	const lines = { cells: POLE_TO_POLE.map((degrees, id) => ({ id, latitude: degrees * DEG, temperature: seaLevelTemperature(degrees), moisture: 0.5, neighbors: [] })) };
	for (const world of [globe, lines]) {
		for (const axialTilt of world === globe ? [23.4, 90] : [5, 23.4, 45, 66, 90]) {
			for (const yearDays of world === globe ? [7, 50] : [1, 2, 7, 50, 180]) {
				const days = conditionsEveryDay(world, { axialTilt, yearDays });
				world.cells.forEach((cell, id) => {
					const mean = (field) => days.reduce((sum, conditions) => sum + conditions[field][id], 0) / yearDays;
					assert.ok(Math.abs(mean("light") - Math.cos(cell.latitude)) < 1e-9, `light of cell ${id}, tilt ${axialTilt}, ${yearDays} days: ${mean("light")} vs ${Math.cos(cell.latitude)}`);
					assert.ok(Math.abs(mean("temperature") - cell.temperature) < 1e-9, `temperature of cell ${id}, tilt ${axialTilt}, ${yearDays} days`);
				});
			}
		}
	}
});

test("the annual mean still holds for a year longer than the days sampled to set it up, to a small error", () => {
	const world = latitudeWorld([-70, -30, 0, 20, 50, 85], 0.5);
	const days = conditionsEveryDay(world, { axialTilt: 23.4, yearDays: 365 });
	world.cells.forEach((cell, id) => {
		const mean = (field) => days.reduce((sum, conditions) => sum + conditions[field][id], 0) / 365;
		assert.ok(Math.abs(mean("light") - Math.cos(cell.latitude)) < 1e-3);
		assert.ok(Math.abs(mean("temperature") - 0.5) < 1e-3);
	});
});

test("the pole is the coldest place at the solstice for tilts of 23.4 and 45 degrees", () => {
	for (const axialTilt of [23.4, 45]) {
		const world = { cells: POLE_TO_POLE.map((degrees, id) => ({ id, latitude: degrees * DEG, temperature: seaLevelTemperature(degrees), moisture: 0.5, neighbors: [] })) };
		const days = conditionsEveryDay(world, { axialTilt, yearDays: 40 });
		for (const [day, winterPole, summerPole] of [[10, 0, 72], [30, 72, 0]]) {
			const { temperature } = days[day];
			temperature.forEach((value, id) => {
				if (id !== winterPole) assert.ok(value > temperature[winterPole], `tilt ${axialTilt}, day ${day}: ${POLE_TO_POLE[id]} degrees (${value}) is not warmer than the winter pole (${temperature[winterPole]})`);
			});
			assert.ok(temperature[summerPole] > temperature[winterPole] + 0.2, "the summer pole is warmer than the winter pole");
			assert.ok(temperature[summerPole] < temperature[36], "but it is still colder than the equator");
		}
	}
});

test("a pole is the coldest place on every day of the year at any tilt up to 90 degrees", () => {
	const world = { cells: POLE_TO_POLE.map((degrees, id) => ({ id, latitude: degrees * DEG, temperature: seaLevelTemperature(degrees), moisture: 0.5, neighbors: [] })) };
	for (const axialTilt of [1, 10, 23.4, 35, 45, 60, 75, 89, 90]) {
		conditionsEveryDay(world, { axialTilt, yearDays: 24 }).forEach(({ temperature }, day) => {
			const coldestPole = Math.min(temperature[0], temperature.at(-1));
			const coldestElsewhere = Math.min(...temperature.slice(1, -1));
			assert.ok(coldestPole < coldestElsewhere, `tilt ${axialTilt}, day ${day}: pole ${coldestPole}, elsewhere ${coldestElsewhere}`);
		});
	}
});

const yearSwing = (days, id, field = "temperature") => Math.max(...days.map((day) => day[field][id])) - Math.min(...days.map((day) => day[field][id]));

test("at tilts of 20 degrees and less the temperature swing grows steadily from the equator to the pole", () => {
	const world = { cells: POLE_TO_POLE.map((degrees, id) => ({ id, latitude: degrees * DEG, temperature: seaLevelTemperature(degrees), moisture: 0.5, neighbors: [] })) };
	for (const axialTilt of [5, 10, 20]) {
		const days = conditionsEveryDay(world, { axialTilt, yearDays: 40 });
		const range = POLE_TO_POLE.map((_, id) => yearSwing(days, id));
		for (let id = 36; id < 72; id++) assert.ok(range[id + 1] >= range[id], `tilt ${axialTilt}: ${POLE_TO_POLE[id]} degrees`);
		assert.equal(Math.max(...range), range[0], `tilt ${axialTilt}`);
		assert.ok(Math.abs(range[0] - range.at(-1)) < 1e-12);
		assert.ok(range[36] < 0.05 * range[0], "the equator");
	}
});

test("no cell's temperature swing is larger than the pole's at any tilt from 0 to 90 degrees, for every latitude and base temperature", () => {
	const seaLevel = { cells: POLE_TO_POLE.map((degrees, id) => ({ id, latitude: degrees * DEG, temperature: seaLevelTemperature(degrees), moisture: 0.5, neighbors: [] })) };
	const globe = createGlobeMap({ poleToPoleCells: 20, seed: 5 });
	const worlds = [seaLevel, globe, ...[0.02, 0.15, 0.3, 0.5, 0.8, 1].map((temperature) => ({ cells: POLE_TO_POLE.map((degrees, id) => ({ id, latitude: degrees * DEG, temperature, moisture: 0.5, neighbors: [] })) }))];
	for (const axialTilt of [10, 23.4, 24, 30, 45, 60, 75, 90]) {
		const poleSwing = yearSwing(conditionsEveryDay(seaLevel, { axialTilt, yearDays: 40 }), 0);
		for (const world of worlds) {
			const days = conditionsEveryDay(world, { axialTilt, yearDays: 40 });
			world.cells.forEach((cell, id) => assert.ok(yearSwing(days, id) <= poleSwing + 1e-12, `tilt ${axialTilt}, ${(cell.latitude / DEG).toFixed(1)} degrees, base ${cell.temperature.toFixed(2)}: ${yearSwing(days, id)} against the pole's ${poleSwing}`));
		}
	}
});

test("the cap changes nothing up to 23.4 degrees: the pole swings the most and the readme's sample values hold", () => {
	const world = { cells: POLE_TO_POLE.map((degrees, id) => ({ id, latitude: degrees * DEG, temperature: seaLevelTemperature(degrees), moisture: 0.5, neighbors: [] })) };
	const days = conditionsEveryDay(world, { axialTilt: 23.4, yearDays: 50 });
	const northern = (degrees) => POLE_TO_POLE.indexOf(degrees);
	assert.deepEqual([90, 75, 60, 45, 30, 0].map((degrees) => days[12].temperature[northern(degrees)].toFixed(2)), ["0.44", "0.56", "0.63", "0.73", "0.81", "1.00"], "summer (day 12 starts half a day before the solstice)");
	assert.deepEqual([90, 75, 60, 45, 30, 0].map((degrees) => days[37].temperature[northern(degrees)].toFixed(2)), ["0.02", "0.15", "0.27", "0.43", "0.60", "1.00"], "winter");
	for (const axialTilt of [5, 15, 23.4]) {
		const swings = conditionsEveryDay(world, { axialTilt, yearDays: 50 });
		const poleSwing = yearSwing(swings, 72);
		POLE_TO_POLE.forEach((_, id) => assert.ok(yearSwing(swings, id) <= poleSwing + 1e-12));
	}
});

test("above that the cap holds the swing of the cells that would exceed the pole's at the pole's and the mean stays exact", () => {
	const world = { cells: POLE_TO_POLE.map((degrees, id) => ({ id, latitude: degrees * DEG, temperature: seaLevelTemperature(degrees), moisture: 0.5, neighbors: [] })) };
	const days = conditionsEveryDay(world, { axialTilt: 60, yearDays: 40 });
	const poleSwing = yearSwing(days, 72);
	for (const degrees of [-60, -45, 45, 60]) assert.ok(Math.abs(yearSwing(days, POLE_TO_POLE.indexOf(degrees)) - poleSwing) < 1e-12, `${degrees} degrees swings as much as the pole`);
	POLE_TO_POLE.forEach((_, id) => assert.ok(Math.abs(days.reduce((sum, day) => sum + day.temperature[id], 0) / 40 - world.cells[id].temperature) < 1e-9));
});

test("light stays between 0 and 1 and the summer hemisphere keeps a latitude gradient at every tilt", () => {
	const world = { cells: POLE_TO_POLE.map((degrees, id) => ({ id, latitude: degrees * DEG, temperature: seaLevelTemperature(degrees), moisture: 0.5, neighbors: [] })) };
	for (const axialTilt of [10, 23.4, 45, 60, 90]) {
		const days = conditionsEveryDay(world, { axialTilt, yearDays: 40 });
		const summer = days[10].light.slice(36); // the northern hemisphere at its solstice, from the equator to the pole
		for (const light of days.flatMap((day) => day.light)) assert.ok(light >= 0 && light <= 1);
		const at = (degrees) => summer[degrees / 2.5];
		assert.ok(Math.max(...summer) - Math.min(...summer) > 0.7, `tilt ${axialTilt}: spread ${Math.max(...summer) - Math.min(...summer)}`);
		assert.ok(at(45) - at(85) > 0.2, `tilt ${axialTilt}: 45 degrees ${at(45)}, 85 degrees ${at(85)}`);
		for (let degrees = 70; degrees < 90; degrees += 2.5) assert.ok(at(degrees) >= at(degrees + 2.5), `tilt ${axialTilt}: light falls toward the pole above 70 degrees`);
		assert.ok(new Set(summer.map((value) => value.toFixed(3))).size > 10, "it is not flat across the hemisphere");
	}
	const days = conditionsEveryDay(world, { axialTilt: 23.4, yearDays: 40 });
	const summer = days[10].light.slice(36);
	for (let index = 12; index < 36; index++) assert.ok(summer[index] > summer[index + 1], `at 23.4 degrees light falls steadily from ${index * 2.5} degrees`);
});

test("with a damping factor and room to swing, a cell's light and temperature swing by exactly that share of the insolation's deviation", () => {
	const lat = [45 * DEG];
	const season = { axialTilt: 23.4, yearDays: 40, latitude: lat, baseTemperature: [0.5] };
	Object.assign(season, createSeasonProfile(season, season));
	assert.equal(season.lightScale[0], SEASON_DAMPING);
	assert.ok(Math.abs(season.temperatureScale[0] - 0.85 * SEASON_DAMPING) < 1e-12);
	const solstice = getSeasonalConditions(season, 10 * TICKS_PER_DAY);
	const deviation = getDailyLight(lat[0], getDeclination(23.4, 10 / 40)) - season.lightMean[0];
	assert.ok(Math.abs(solstice.light[0] - (Math.cos(lat[0]) + SEASON_DAMPING * deviation)) < 1e-12);
	assert.ok(Math.abs(solstice.temperature[0] - (0.5 + 0.85 * SEASON_DAMPING * deviation)) < 1e-12);
});

test("nutrient capacity uses the world's temperature, which is the annual mean, and does not follow the seasons", () => {
	const world = latitudeWorld([-60, 0, 45], 0.7);
	const habitat = createHabitat(world, {}, SEASON);
	assert.deepEqual(habitat.capacity.nutrients, world.cells.map((cell) => cell.temperature * cell.moisture));
	stepHabitat(habitat, YEAR_TICKS / 4);
	assert.deepEqual(habitat.capacity, createHabitat(world).capacity);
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
		simulation.configure({ seed: 5, founders: 30, producerPreset: "evolving", dispersal: 0.1, speed: 10, ...extra });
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
	const untiltedStart = untilted.snapshot().conditions;
	untilted.step(YEAR_TICKS / 4);
	assert.deepEqual(untilted.snapshot().conditions, untiltedStart, "without a tilt every snapshot has the same conditions");
	tilted.reset();
	assert.deepEqual(tilted.snapshot().conditions, start.conditions, "a reset goes back to the start of the year");
});
