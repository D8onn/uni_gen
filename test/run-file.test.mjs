import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createSimulation } from "../src/utility/ecology/simulation.js";
import { createSimulationController } from "../src/utility/ecology/simulationController.js";
import { extractSimulationInput } from "../src/utility/ecology/simulationInput.js";
import { createHabitat } from "../src/utility/ecology/habitat.js";
import { createCommunity } from "../src/utility/ecology/population.js";
import { fingerprintWorld, restoreCommunity, restoreHabitat, RUN_FORMAT, RUN_VERSION, runFileName } from "../src/utility/ecology/runFile.js";
import { formatStart } from "../src/utility/ecology/startArea.js";
import { createGlobeMap } from "../src/utility/planet/createGlobeMap.js";
import { isWaterBiome } from "../src/utility/planet/biomes.js";

const SEED = 7;
const world = createGlobeMap({ poleToPoleCells: 30, seed: SEED });
const input = extractSimulationInput(world);
const land = world.cells.filter((cell) => !isWaterBiome(cell.biome)).map((cell) => cell.id);
const water = world.cells.find((cell) => isWaterBiome(cell.biome)).id;
// Seasons (a 5-day year, so the sun's declination changes within the test), a drawn start area, and a stop condition.
const PARAMS = {
	seed: SEED,
	founders: 300,
	producerPreset: "evolving",
	dispersal: 0.2,
	speed: 10,
	axialTilt: 23.4,
	yearDays: 5,
	start: formatStart(land.slice(10, 90)),
	stop: "tick",
	stopAt: 200,
};

function simulate(params = PARAMS, worldInput = input) {
	const simulation = createSimulation();
	simulation.setWorld(structuredClone(worldInput));
	if (params !== null) simulation.configure(params);
	return simulation;
}

// Everything a page or the inspector can read from a run.
function observe(simulation, cells = [0, land[10], land[40], land[80]]) {
	return { snapshot: simulation.snapshot(), cells: cells.map((id) => simulation.inspectCell(id)), history: simulation.historySince(0), file: simulation.exportRun() };
}

const saved = (simulation) => JSON.stringify(simulation.exportRun());

test("a saved run loaded into a fresh simulation continues identically to an uninterrupted one", () => {
	for (const params of [PARAMS, { ...PARAMS, axialTilt: undefined, yearDays: undefined, producerPreset: "neutral", start: undefined }]) {
		const clean = Object.fromEntries(Object.entries(params).filter(([, value]) => value !== undefined));
		const uninterrupted = simulate(clean);
		uninterrupted.step(137 + 100);

		const original = simulate(clean);
		original.step(137); // mid-day and between history samples
		const text = saved(original);
		const resumed = simulate(null);
		resumed.importRun(text);
		assert.deepEqual(observe(resumed), observe(original), "the state right after loading");
		resumed.step(100);
		original.step(100);
		assert.deepEqual(observe(resumed), observe(uninterrupted), JSON.stringify(clean));
		assert.deepEqual(observe(original), observe(uninterrupted));
	}
});

test("the stop condition resumes: a pending one fires at its tick, and a spent one does not fire again", () => {
	const uninterrupted = simulate();
	const firedAt = uninterrupted.step(300);
	assert.deepEqual(firedAt, { reason: "tick", tick: 200 });

	const early = simulate();
	early.step(150);
	const resumed = simulate(null);
	resumed.importRun(saved(early));
	assert.deepEqual(resumed.step(300), firedAt);
	assert.deepEqual(observe(resumed), observe(uninterrupted));

	const afterwards = simulate(null);
	afterwards.importRun(saved(resumed));
	assert.equal(afterwards.step(50), null);
	resumed.step(50);
	assert.deepEqual(observe(afterwards), observe(resumed));
});

test("an extinct run's extinction tick is kept", () => {
	const extinct = simulate({ seed: SEED, founders: 3, producerPreset: "evolving", dispersal: 0, speed: 10, mortalityChance: 0.9 });
	extinct.step(20);
	const { extinctTick } = extinct.snapshot();
	assert.ok(extinctTick !== null);
	const resumed = simulate(null);
	resumed.importRun(saved(extinct));
	assert.equal(resumed.snapshot().extinctTick, extinctTick);
});

test("the file is versioned and says which world it belongs to", () => {
	const simulation = simulate();
	simulation.step(25);
	const file = simulation.exportRun();
	assert.equal(file.format, RUN_FORMAT);
	assert.equal(file.version, RUN_VERSION);
	assert.equal(file.seed, SEED);
	assert.equal(file.worldFingerprint, fingerprintWorld(world));
	assert.equal(file.tick, 25);
	assert.equal(runFileName(file), "uni-gen-run-seed7-tick25.json");
	assert.deepEqual(file.params, simulation.snapshot().params);
	assert.deepEqual(JSON.parse(JSON.stringify(file)), file);
});

test("the fingerprint changes with the seed and with any cell value the simulation reads", () => {
	const base = fingerprintWorld(world);
	assert.match(base, /^[0-9a-f]{14}$/);
	assert.equal(fingerprintWorld(structuredClone(world)), base);
	const changes = {
		seed: (copy) => (copy.seed += 1),
		biome: (copy) => (copy.cells[5].biome = "Desert"),
		latitude: (copy) => (copy.cells[5].latitude += 1e-9),
		temperature: (copy) => (copy.cells[5].temperature += 1e-9),
		moisture: (copy) => (copy.cells[5].moisture += 1e-9),
		neighbors: (copy) => (copy.cells[5].neighbors = copy.cells[5].neighbors.slice(1)),
		cells: (copy) => copy.cells.pop(),
	};
	for (const [name, change] of Object.entries(changes)) {
		const copy = structuredClone(world);
		change(copy);
		assert.notEqual(fingerprintWorld(copy), base, name);
	}
});

// Rejections: each leaves the loaded run exactly as it was, and it carries on as an untouched copy does.
function tampered(change) {
	const simulation = simulate();
	simulation.step(40);
	const file = simulation.exportRun();
	change(file);
	return JSON.stringify(file);
}
const REJECTED = [
	["malformed JSON", "{ not json", /^The file is not valid JSON/],
	["an empty file", "", /^The file is not valid JSON/],
	["JSON that is not an object", "[1, 2]", /is not a uni_gen-run file/],
	["null", "null", /is not a uni_gen-run file/],
	["another format", tampered((file) => (file.format = "something-else")), /is not a uni_gen-run file/],
	["a newer version", tampered((file) => (file.version = 5)), /is version 5 of the uni_gen-run format; this page reads versions 1, 2, 3 and 4/],
	["a missing version", tampered((file) => delete file.version), /is version undefined/],
	["another seed", tampered((file) => (file.seed = 8)), /saved for seed 8, but this page has the world of seed 7/],
	["another world of the same seed", tampered((file) => (file.worldFingerprint = "00000000000000")), /different world than this page's/],
	["settings for another seed", tampered((file) => (file.params.seed = 8)), /settings are for seed 8/],
	["invalid settings", tampered((file) => (file.params.founders = -1)), /settings are invalid: founders must be/],
	["no settings", tampered((file) => delete file.params), /no settings/],
	["a start area on water", tampered((file) => (file.params.start = `cells:${water}`)), /is water/],
	["a tick that is not an integer", tampered((file) => (file.tick = 1.5)), /tick must be a non-negative integer/],
	["a missing population", tampered((file) => delete file.populations), /no population/],
	["organism columns of different lengths", tampered((file) => file.populations[0].organisms.age.pop()), /columns differ in length/],
	["an organism on water", tampered((file) => (file.populations[0].organisms.cellId[2] = water)), /organism 2 has a cell that is not land/],
	["an organism off the globe", tampered((file) => (file.populations[0].organisms.cellId[0] = world.cells.length)), /organism 0 has a cell that is not land/],
	["a negative biomass", tampered((file) => (file.populations[0].organisms.biomass[1] = -1)), /organism 1 has a biomass/],
	["a trait outside 0 to 1", tampered((file) => (file.populations[0].organisms.temperatureOptimum[3] = 1.5)), /organism 3 has a trait outside 0 to 1/],
	["ids out of order", tampered((file) => (file.populations[0].organisms.id[4] = 0)), /organism 4 has an id/],
	["an id at or above the next id", tampered((file) => (file.nextId = 3)), /has an id/],
	["a broken tally", tampered((file) => (file.populations[0].totals.deaths.oldAge = "many")), /totals is malformed/],
	["too few water stocks", tampered((file) => file.habitat.resources.water.pop()), /water stocks do not match/],
	["a string water stock", tampered((file) => (file.habitat.resources.water[land[0]] = "0")), /water stock outside/],
	["a null nutrient stock", tampered((file) => (file.habitat.resources.nutrients[land[1]] = null)), /nutrients stock outside/],
	["a true stock", tampered((file) => (file.habitat.resources.water[land[2]] = true)), /water stock outside/],
	["a negative stock", tampered((file) => (file.habitat.resources.water[land[3]] = -0.5)), /water stock outside/],
	["a null trait", tampered((file) => (file.populations[0].organisms.moistureOptimum[0] = null)), /organism 0 has a trait outside 0 to 1/],
	["a string trait", tampered((file) => (file.populations[0].organisms.temperatureOptimum[1] = "0.5")), /organism 1 has a trait outside 0 to 1/],
	["a true trait", tampered((file) => (file.populations[0].organisms.temperatureOptimum[2] = true)), /organism 2 has a trait outside 0 to 1/],
	["a negative trait", tampered((file) => (file.populations[0].organisms.moistureOptimum[3] = -0.01)), /organism 3 has a trait outside 0 to 1/],
	["a string biomass", tampered((file) => (file.populations[0].organisms.biomass[0] = "0.5")), /organism 0 has a biomass/],
	["a null biomass", tampered((file) => (file.populations[0].organisms.biomass[1] = null)), /organism 1 has a biomass/],
	["more organisms in a cell than the species allows", tampered((file) => file.populations[0].organisms.cellId.fill(land[0])), /more than 50 organisms in cell/],
	["more last-tick dispersals than total", tampered((file) => (file.populations[0].dispersals.lastTick = file.populations[0].dispersals.total + 1)), /last-tick dispersals are more than/],
	["an extinction tick while organisms live", tampered((file) => (file.stop.extinctTick = 10)), /stop-condition state is malformed/],
	["no effective settings", tampered((file) => delete file.effective), /no effective/],
	["effective settings that are not an object", tampered((file) => (file.effective = [])), /no effective/],
	["a species setting left out", tampered((file) => delete file.effective.species[0].maxAge), /effective settings are incomplete/],
	["an unknown species setting", tampered((file) => (file.effective.species[0].luck = 1)), /effective settings are incomplete/],
	["no uptake", tampered((file) => (file.effective.species[0].uptake = null)), /effective settings are incomplete/],
	["a missing habitat rate", tampered((file) => delete file.effective.rates.water.spread), /effective settings are incomplete/],
	["a missing season", tampered((file) => delete file.effective.season), /effective settings are incomplete/],
	["a string species setting", tampered((file) => (file.effective.species[0].growthRate = "0.2")), /effective settings are invalid: growthRate must/],
	["a null maximum age", tampered((file) => (file.effective.species[0].maxAge = null)), /effective settings are invalid: maxAge must/],
	["a species setting out of range", tampered((file) => (file.effective.species[0].mortalityChance = 2)), /effective settings are invalid: mortalityChance must/],
	["a string uptake", tampered((file) => (file.effective.species[0].uptake.water = "0.05")), /effective settings are invalid: water uptake must/],
	["a habitat rate out of range", tampered((file) => (file.effective.rates.nutrients.spread = -1)), /effective settings are invalid: nutrients spread must/],
	["a string season setting", tampered((file) => (file.effective.season.yearDays = "5")), /effective settings are invalid: yearDays must/],
	["a stock over capacity", tampered((file) => (file.habitat.resources.nutrients[land[0]] = 5)), /nutrients stock outside/],
	["a history of the wrong length", tampered((file) => Object.values(file.history).forEach((column) => column.pop())), /history should have 5 samples/],
	["a history with the wrong ticks", tampered((file) => (file.history.tick[1] = 11)), /column tick is malformed/],
	["a consumer birth total that is not a count", tampered((file) => (file.history.consumerBirths[1] = -1)), /column consumerBirths is malformed/],
	["a missing consumer energy history", tampered((file) => delete file.history.consumerEnergy), /history should have 5 samples/],
	["a history value that is not a number", tampered((file) => (file.history.count[1] = "x")), /column count is malformed/],
	["a broken stop state", tampered((file) => (file.stop.spent = "yes")), /stop-condition state is malformed/],
];

test("a file that is malformed, of another version, or for another seed or world is rejected and the run is unchanged", () => {
	const simulation = simulate();
	simulation.step(60);
	const untouched = simulate();
	untouched.step(60);
	for (const [name, text, message] of REJECTED) {
		assert.throws(() => simulation.importRun(text), (error) => error instanceof RangeError && message.test(error.message), `${name}: ${message}`);
		assert.deepEqual(observe(simulation), observe(untouched), name);
	}
	simulation.step(150); // the stop condition at tick 200 is still armed
	assert.deepEqual(untouched.step(150), { reason: "tick", tick: 200 });
	assert.deepEqual(observe(simulation), observe(untouched));
});

test("a run saved for another seed or another world is rejected by a simulation on a different world", () => {
	const text = saved(simulate());
	const otherSeed = createGlobeMap({ poleToPoleCells: 30, seed: 8 });
	const other = simulate({ ...PARAMS, seed: 8, start: undefined }, extractSimulationInput(otherSeed));
	assert.throws(() => other.importRun(text), /saved for seed 7, but this page has the world of seed 8/);

	const changed = structuredClone(input);
	changed.moisture[land[0]] += 0.01;
	const sameSeed = simulate(PARAMS, changed);
	assert.throws(() => sameSeed.importRun(text), /different world than this page's/);

	const bare = simulate(null);
	bare.setWorld(structuredClone(input));
	assert.throws(() => createSimulation().importRun(text), /No world has been loaded/);
	assert.throws(() => bare.exportRun(), /has not been configured/);
});

// A controller with a manual clock, like the one in run-history.test.mjs.
function createHarness() {
	let time = 0;
	let pending = null;
	const messages = [];
	const controller = createSimulationController({
		post: (message) => messages.push(message),
		now: () => time,
		schedule: (callback) => (pending = callback),
		cancel: () => (pending = null),
	});
	controller.handle({ type: "world", input: structuredClone(input) });
	return {
		controller,
		messages,
		last: (type) => messages.findLast((message) => message.type === type),
		advance(ms) {
			time += ms;
			const callback = pending;
			pending = null;
			callback?.();
		},
	};
}

test("the worker saves a run and loads it paused, with the file's settings, tick, and history", () => {
	const source = createHarness();
	source.controller.handle({ type: "configure", params: PARAMS });
	source.controller.handle({ type: "step", ticks: 95 });
	source.controller.handle({ type: "speed", ticksPerSecond: 40 }); // changed without a configure
	source.controller.handle({ type: "save" });
	const { text, fileName } = source.last("run");
	assert.equal(fileName, "uni-gen-run-seed7-tick95.json");
	assert.equal(JSON.parse(text).params.speed, 40);

	const target = createHarness();
	target.controller.handle({ type: "configure", params: { ...PARAMS, founders: 20, start: undefined, stop: undefined, stopAt: undefined, speed: 200 } });
	target.controller.handle({ type: "play" });
	target.advance(100);
	target.controller.handle({ type: "load", text, requestId: 9 });
	const snapshot = target.last("snapshot");
	assert.equal(snapshot.appliedRequest, 9);
	assert.equal(snapshot.running, false);
	assert.equal(snapshot.summary.tick, 95);
	assert.deepEqual(snapshot.params, { ...JSON.parse(text).params });
	assert.equal(snapshot.history.start, 0);
	assert.equal(snapshot.history.columns.tick.length, 10);
	const before = target.messages.length;
	target.advance(500); // the paused run does not tick
	assert.equal(target.messages.length, before);
	target.controller.handle({ type: "step", ticks: 5 });
	source.controller.handle({ type: "step", ticks: 5 });
	const [a, b] = [target.last("snapshot"), source.last("snapshot")];
	const compared = ({ appliedRequest, history, ...rest }) => rest; // the history increments differ: the loaded run's page starts over at sample 0
	assert.deepEqual(compared(a), compared(b));
	assert.deepEqual(a.history, { start: 10, columns: { ...a.history.columns, tick: [100] } });
});

test("the worker answers a rejected load with an error that names the request, and the run goes on", () => {
	const harness = createHarness();
	harness.controller.handle({ type: "configure", params: PARAMS });
	harness.controller.handle({ type: "step", ticks: 30 });
	const before = harness.last("snapshot");
	harness.controller.handle({ type: "load", text: "{ nope", requestId: 4 });
	const error = harness.last("error");
	assert.match(error.message, /not valid JSON/);
	assert.equal(error.requestId, 4);
	const after = harness.last("snapshot");
	assert.equal(after.summary.tick, 30);
	const compared = ({ history, ...rest }) => rest; // each snapshot carries only the samples not yet sent
	assert.deepEqual(compared(after), compared(before));
	harness.controller.handle({ type: "step", ticks: 1 });
	assert.equal(harness.last("snapshot").summary.tick, 31);
});

test("the restore checks take only numbers: NaN, strings, null, booleans, and out-of-range values are all rejected", () => {
	const community = () => createCommunity(world, { seed: SEED, members: [{}, { kind: "consumer" }] });
	const source = simulate();
	source.step(10);
	const { nextId, populations, habitat: habitatData } = source.exportRun();
	const data = { nextId, populations };
	const restore = (copy) => restoreCommunity(community(), copy, 10);
	assert.doesNotThrow(() => restore(structuredClone(data)));
	for (const bad of [NaN, Infinity, -Infinity, "0.5", null, true, [0.5], -0.001, 1.001]) {
		for (const trait of ["temperatureOptimum", "moistureOptimum"]) {
			const copy = structuredClone(data);
			copy.populations[0].organisms[trait][0] = bad;
			assert.throws(() => restore(copy), /organism 0 has a trait outside 0 to 1/, `${trait} ${String(bad)}`);
		}
	}
	for (const bad of [NaN, Infinity, "1", null, false, -1]) {
		const copy = structuredClone(data);
		copy.populations[0].organisms.biomass[0] = bad;
		assert.throws(() => restore(copy), /organism 0 has a biomass/, String(bad));
	}
	const habitat = () => createHabitat(world, {}, { axialTilt: 23.4, yearDays: 5 });
	assert.doesNotThrow(() => restoreHabitat(habitat(), structuredClone(habitatData), 10));
	for (const bad of [NaN, Infinity, "0", null, true, [0], -0.001, 1.001]) {
		for (const resource of ["water", "nutrients"]) {
			const copy = structuredClone(habitatData);
			copy.resources[resource][land[0]] = bad;
			assert.throws(() => restoreHabitat(habitat(), copy, 10), new RegExp(`${resource} stock outside`), `${resource} ${String(bad)}`);
		}
	}
});

test("a file carries the effective settings and loads with them, whatever the defaults and presets are when it is loaded", () => {
	const source = simulate();
	source.step(40);
	const file = source.exportRun();
	assert.equal(file.effective.species[0].growthRate, 0.2);
	assert.equal(file.effective.species[0].selectionStrength, 2); // from the evolving preset, not in params
	assert.equal(file.params.selectionStrength, undefined);
	assert.deepEqual(file.effective.season, { axialTilt: 23.4, yearDays: 5 });
	assert.deepEqual(file.effective.rates, { water: { regeneration: 0.1, spread: 0.3 }, nutrients: { regeneration: 0.02, spread: 0.05 } });
	assert.deepEqual(file.effective.species[0].uptake, { water: 0.05, nutrients: 0.02 });
	assert.equal(file.effective.species[0].dispersalChance, 0.2);

	// A file written when the code's defaults were different: its effective settings differ from today's defaults, and params say nothing of them.
	const old = structuredClone(file);
	Object.assign(old.effective.species[0], { growthRate: 0.3, selectionStrength: 5, maxAge: 7 });
	Object.assign(old.effective.species[1], { grazing: 0.05, maxAge: 120 });
	old.effective.rates.water.regeneration = 0.4;
	old.effective.season.yearDays = 9;
	const text = JSON.stringify(old);
	const resumed = simulate(null);
	const params = resumed.importRun(text);
	assert.equal(params.growthRate, 0.3, "the panel and URL show the run's value");
	assert.equal(params.selectionStrength, 5);
	assert.equal(params.waterRegeneration, 0.4);
	assert.equal(params.yearDays, 9);
	assert.equal(params.consumerGrazing, 0.05);
	assert.equal(params.consumerMaxAge, 120);
	assert.equal(params.maxAge, undefined, "no setting for it");
	assert.deepEqual(resumed.exportRun().effective, old.effective);
	assert.deepEqual(resumed.snapshot().params, params);

	const asSaved = simulate(null);
	asSaved.importRun(JSON.stringify(file));
	asSaved.step(60);
	resumed.step(60);
	assert.notDeepEqual(resumed.snapshot().summary, asSaved.snapshot().summary, "the old file's own settings drive the run");
	assert.equal(resumed.snapshot().summary.count, 0, "organisms of 7 ticks' maximum age have all died by tick 100");

	// Reset keeps the effective settings; saving again keeps them too.
	resumed.reset();
	assert.deepEqual(resumed.exportRun().effective, old.effective);
	assert.equal(resumed.snapshot().summary.tick, 0);
	const again = simulate(null);
	again.importRun(saved(resumed));
	assert.deepEqual(again.exportRun().effective, old.effective);
});

test("the dispersal in a file's settings is the effective one", () => {
	const source = simulate();
	source.step(5);
	const file = source.exportRun();
	file.params.dispersal = 0.9;
	const resumed = simulate(null);
	assert.equal(resumed.importRun(JSON.stringify(file)).dispersal, 0.2);
});

test("a run saved before lakes existed is rejected as another world, with a clear message and the run left as it was", () => {
	// Saved by the tree at 04d7621 (seed 7, 20 cells, 30 ticks); lakes changed that world's biomes and moisture.
	const text = readFileSync(new URL("./fixtures/run-before-lakes.json", import.meta.url), "utf8");
	const file = JSON.parse(text);
	const lakeWorld = createGlobeMap({ poleToPoleCells: 20, seed: 7 });
	const simulation = createSimulation();
	simulation.setWorld(structuredClone(extractSimulationInput(lakeWorld)));
	simulation.configure({ seed: 7, founders: 60, species: "evolving", dispersal: 0.2, speed: 10 });
	simulation.step(5);
	const before = JSON.stringify(simulation.exportRun());

	assert.notEqual(file.worldFingerprint, fingerprintWorld(lakeWorld));
	assert.throws(
		() => simulation.importRun(text),
		(error) => error instanceof RangeError && error.message === "The run was saved on a different world than this page's (seed 7 either way, but the world has changed since, for example when world generation was updated)."
	);
	assert.equal(JSON.stringify(simulation.exportRun()), before);
});
