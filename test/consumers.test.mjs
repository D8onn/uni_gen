import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { createHabitat } from "../src/utility/ecology/habitat.js";
import { createRunFile, restoreCommunity } from "../src/utility/ecology/runFile.js";
import { createHistory } from "../src/utility/ecology/runHistory.js";
import { createCommunity, createPopulation, getCellViews, getConsumerSummary, stepCommunity } from "../src/utility/ecology/population.js";
import { createSimulation } from "../src/utility/ecology/simulation.js";
import { createSimulationController } from "../src/utility/ecology/simulationController.js";
import { extractSimulationInput } from "../src/utility/ecology/simulationInput.js";
import { parseSimulationParams, readableQuery, toSearchParams, validateSimulationParams } from "../src/utility/ecology/simulationParams.js";
import { formatStart } from "../src/utility/ecology/startArea.js";
import { createGlobeMap } from "../src/utility/planet/createGlobeMap.js";

// A line of land cells, each linked to the next.
function lineWorld(count) {
	return {
		cells: Array.from({ length: count }, (_, id) => ({
			id,
			latitude: 0,
			temperature: 1,
			moisture: 1,
			biome: "Grassland",
			neighbors: [id - 1, id + 1].filter((neighborId) => neighborId >= 0 && neighborId < count),
		})),
	};
}

// Producers that neither grow nor shrink nor die nor breed, so only grazing changes their biomass.
const STILL = { growthRate: 0, maintenance: 0, mortalityChance: 0, reproductionChance: 0 };
const NO_REGENERATION = { water: { regeneration: 0, spread: 0 }, nutrients: { regeneration: 0, spread: 0 } };
const close = (actual, expected, message) => assert.ok(Math.abs(actual - expected) < 1e-12, `${message}: ${actual} is not ${expected}`);

// A community of an empty producer species and an empty consumer species, filled by hand: `producers` and `consumers` are `[cellId, biomass or energy, age]`.
function build({ cells = 2, producers = [], consumers = [], producer = STILL, consumer = {}, ...options }) {
	const world = lineWorld(cells);
	const community = createCommunity(world, { seed: 1, members: [{ species: producer }, { kind: "consumer", species: consumer }], ...options });
	const [producerPopulation, consumerPopulation] = community.populations;
	for (const [cellId, biomass] of producers) {
		producerPopulation.organisms.push({ id: community.nextId++, cellId, biomass, age: 0, parentId: null, traits: { ...producerPopulation.species.founderTraits } });
	}
	for (const [cellId, energy, age = 0] of consumers) {
		consumerPopulation.organisms.push({ id: community.nextId++, cellId, energy, age, parentId: null });
	}
	return { world, community, producerPopulation, consumerPopulation, habitat: createHabitat(world, NO_REGENERATION) };
}

test("a cell's consumers share 2% of its tick-start producer biomass equally, and every producer gives up 2% of its own", () => {
	const { community, producerPopulation, consumerPopulation, habitat } = build({
		producers: [[0, 0.4], [0, 0.6], [1, 0.8]],
		consumers: [[0, 0.5], [0, 0.5], [0, 0.5], [1, 0.5]],
	});
	stepCommunity(community, habitat);
	assert.deepEqual(producerPopulation.organisms.map(({ biomass }) => biomass), [0.4 * 0.98, 0.6 * 0.98, 0.8 * 0.98]);
	const [first, second, third, alone] = consumerPopulation.organisms;
	// Cell 0 held 1.0 at the start of the tick: 0.02 of it, a third each. Cell 1 held 0.8, all for one consumer.
	for (const consumer of [first, second, third]) close(consumer.energy, 0.5 + 0.5 * (0.02 / 3) - 0.005, "three consumers share");
	close(alone.energy, 0.5 + 0.5 * (0.02 * 0.8) - 0.005, "a lone consumer takes the cell's whole 2%");
	assert.equal(first.energy, second.energy);
	close(0.4 + 0.6 - (producerPopulation.organisms[0].biomass + producerPopulation.organisms[1].biomass), 0.02, "what the producers lost is what the consumers ate");
});

test("a cell with no consumers is not grazed, and consumers on a cell with no producers eat nothing", () => {
	const { community, producerPopulation, consumerPopulation, habitat } = build({ cells: 3, producers: [[0, 0.5]], consumers: [[1, 0.5], [1, 0.5]] });
	stepCommunity(community, habitat);
	assert.equal(producerPopulation.organisms[0].biomass, 0.5);
	for (const { energy, cellId } of consumerPopulation.organisms) {
		close(energy, 0.5 - 0.005, "upkeep only");
		assert.equal(cellId, 1);
	}
});

test("grazing reads the tick-start biomass, not what the producers grew to, and the producers then feed on what was left", () => {
	const { community, producerPopulation, consumerPopulation, habitat } = build({ cells: 1, producers: [[0, 0.5]], consumers: [[0, 0.5]], producer: { mortalityChance: 0, reproductionChance: 0, reproductionBiomass: 1 } });
	const water = habitat.resources.water[0];
	stepCommunity(community, habitat);
	const [consumer] = consumerPopulation.organisms;
	close(consumer.energy, 0.5 + 0.5 * (0.02 * 0.5) - 0.005, "the bite is 2% of the 0.5 the cell held at the start");
	// Feeding demanded uptake x the grazed biomass, 0.49, not the 0.5 of the tick start.
	close(water - habitat.resources.water[0], 0.05 * 0.49, "water taken by the producer");
	assert.ok(producerPopulation.organisms[0].biomass > 0.49, "and it grew from the grazed biomass");
	assert.deepEqual(community.views[0].biomass[0], 0.5, "the tick-start view is untouched by grazing");
	assert.deepEqual(community.views[1].energy[0], 0.5, "a consumer view is energy, per species");
	assert.deepEqual(community.views[1].count[0], 1);
});

test("a consumer gains 0.5 energy per unit eaten, pays 0.005 a tick, and starves at energy 0 or less", () => {
	const { community, consumerPopulation, habitat } = build({ consumers: [[0, 0.012], [1, 0.5]], producers: [] });
	stepCommunity(community, habitat, 2);
	close(consumerPopulation.organisms[0].energy, 0.002, "two ticks of upkeep");
	assert.equal(consumerPopulation.organisms.length, 2);
	stepCommunity(community, habitat);
	assert.deepEqual(consumerPopulation.organisms.map(({ cellId }) => cellId), [1], "the starved consumer is gone");
	assert.deepEqual(consumerPopulation.lastTick.deaths, { starvation: 1, oldAge: 0, mortality: 0 });
	assert.deepEqual(consumerPopulation.totals.deaths, { starvation: 1, oldAge: 0, mortality: 0 });
	// Energy exactly 0 is death too.
	const exact = build({ consumers: [[0, 0.25]], consumer: { upkeep: 0.25 } });
	stepCommunity(exact.community, exact.habitat);
	assert.equal(exact.consumerPopulation.organisms.length, 0);
});

test("a consumer dies of old age at 300 ticks, and never of a random cause", () => {
	const { community, consumerPopulation, habitat } = build({ consumers: [[0, 0.9, 298], [1, 0.9, 297]] });
	stepCommunity(community, habitat);
	assert.equal(consumerPopulation.organisms.length, 2, "ages 299 and 298");
	stepCommunity(community, habitat);
	assert.deepEqual(consumerPopulation.organisms.map(({ age }) => age), [299]);
	assert.deepEqual(consumerPopulation.lastTick.deaths, { starvation: 0, oldAge: 1, mortality: 0 });
	stepCommunity(community, habitat);
	assert.equal(consumerPopulation.organisms.length, 0);
	assert.deepEqual(consumerPopulation.totals.deaths, { starvation: 0, oldAge: 2, mortality: 0 });

	// Well fed consumers over many ticks: nothing but old age ever kills them (starvation 0), however many there are.
	const fed = build({ cells: 1, consumers: Array.from(20, () => [0, 0.9]), consumer: { upkeep: 0 } });
	stepCommunity(fed.community, fed.habitat, 299);
	assert.equal(fed.consumerPopulation.totals.deaths.starvation + fed.consumerPopulation.totals.deaths.mortality, 0);
});

test("a consumer at 1.0 energy or more gives a child 0.5 in its own cell and pays 0.5; one below does not", () => {
	const { community, consumerPopulation, habitat } = build({ consumers: [[0, 1.2], [1, 1.004]], producers: [] });
	stepCommunity(community, habitat);
	const [parent, other, child] = consumerPopulation.organisms;
	close(parent.energy, 1.2 - 0.005 - 0.5, "the parent paid the child's 0.5 after upkeep");
	close(other.energy, 1.004 - 0.005, "1.004 less upkeep is below the threshold, so no child");
	assert.deepEqual({ cellId: child.cellId, energy: child.energy, age: child.age, parentId: child.parentId, id: child.id }, { cellId: 0, energy: 0.5, age: 0, parentId: parent.id, id: 2 });
	assert.equal(consumerPopulation.organisms.length, 3);
	assert.equal(consumerPopulation.lastTick.births, 1);
	assert.equal(consumerPopulation.totals.births, 1);
	assert.equal(community.nextId, 3);
	// Exactly 1.0 after upkeep breeds (>= 1.0); an upkeep of 0.25 keeps the sums exact.
	const exact = build({ consumers: [[0, 1.25]], consumer: { upkeep: 0.25 } });
	stepCommunity(exact.community, exact.habitat);
	assert.deepEqual(exact.consumerPopulation.organisms.map(({ energy }) => energy), [0.5, 0.5]);
});

test("a child needs room under the shared cell cap and community cap, and a parent turned away keeps its energy", () => {
	const crowded = build({ cells: 1, maxPerCell: 3, producers: [[0, 0.5]], consumers: [[0, 1.2], [0, 1.2]] });
	stepCommunity(crowded.community, crowded.habitat);
	// The producer and two consumers fill the cell: neither parent can have a child, and neither pays.
	assert.equal(crowded.consumerPopulation.organisms.length, 2);
	for (const { energy } of crowded.consumerPopulation.organisms) assert.ok(energy > 1.19, "kept its energy");
	assert.equal(crowded.consumerPopulation.lastTick.births, 0);

	const oneSpot = build({ cells: 1, maxPerCell: 4, producers: [[0, 0.5]], consumers: [[0, 1.2], [0, 1.2]] });
	stepCommunity(oneSpot.community, oneSpot.habitat);
	assert.deepEqual(oneSpot.consumerPopulation.organisms.map(({ parentId }) => parentId), [null, null, 1], "of the two consumer parents, the first in id order gets the only free slot");

	const global = build({ cells: 3, maxOrganisms: 3, producers: [[0, 0.5]], consumers: [[0, 1.2], [1, 1.2]] });
	stepCommunity(global.community, global.habitat);
	assert.equal(global.consumerPopulation.organisms.length, 2, "the community cap of 3 is full");
});

test("producers' offspring are admitted before consumers', and they compete for the same cell slots", () => {
	const { community, producerPopulation, consumerPopulation, habitat } = build({
		cells: 1,
		maxPerCell: 3,
		producers: [[0, 0.9]],
		consumers: [[0, 1.2]],
		producer: { mortalityChance: 0, reproductionChance: 1, growthRate: 0, maintenance: 0 },
	});
	stepCommunity(community, habitat);
	assert.equal(producerPopulation.organisms.length, 2, "the producer's child took the cell's last slot");
	assert.equal(consumerPopulation.organisms.length, 1, "so the consumer's did not fit");
	assert.ok(consumerPopulation.organisms[0].energy > 1.19, "and its parent did not pay");

	const room = build({ cells: 1, maxPerCell: 4, producers: [[0, 0.9]], consumers: [[0, 1.2]], producer: { mortalityChance: 0, reproductionChance: 1, growthRate: 0, maintenance: 0 } });
	stepCommunity(room.community, room.habitat);
	assert.deepEqual([room.producerPopulation.organisms.length, room.consumerPopulation.organisms.length], [2, 2]);
});

test("consumers do not move: they and their children stay in the cells they started in", () => {
	const world = lineWorld(5);
	const community = createCommunity(world, { seed: 3, members: [{ initialCount: 40, species: { dispersalChance: 0.5 } }, { kind: "consumer", initialCount: 6, placement: [2] }] });
	assert.throws(() => createCommunity(world, { members: [{ initialCount: 1 }, { kind: "consumer", initialCount: 1, placement: [9] }] }), /Start cell 9 is not on the globe/);
	const habitat = createHabitat(world);
	stepCommunity(community, habitat, 80);
	const [, consumers] = community.populations;
	assert.ok(consumers.totals.births > 0 || consumers.organisms.length > 0);
	assert.ok(consumers.organisms.every(({ cellId }) => cellId === 2));
	assert.deepEqual(consumers.dispersals, { lastTick: 0, total: 0 });
});

test("founder consumers start on cells that hold a producer, or inside the start area, and count against the cell cap", () => {
	const world = createGlobeMap({ poleToPoleCells: 30, seed: 5 });
	const land = world.cells.filter((cell) => cell.biome !== "Water").map((cell) => cell.id);
	const community = createCommunity(world, { seed: 4, members: [{ initialCount: 30 }, { kind: "consumer", initialCount: 50 }] });
	const producerCells = new Set(community.populations[0].organisms.map(({ cellId }) => cellId));
	assert.equal(community.populations[1].organisms.length, 50);
	assert.ok(community.populations[1].organisms.every(({ cellId }) => producerCells.has(cellId)));
	assert.ok(community.populations[1].organisms.every(({ energy, age, parentId }) => energy === 0.5 && age === 0 && parentId === null));
	assert.deepEqual(community.populations[1].organisms.map(({ id }) => id), Array.from({ length: 50 }, (_, index) => 30 + index));
	// The producers place exactly what they place alone.
	assert.deepEqual(community.populations[0].organisms, createPopulation(world, { seed: 4, initialCount: 30 }).organisms);

	const area = land.slice(10, 16);
	const inArea = createCommunity(world, { seed: 4, members: [{ initialCount: 3, placement: area }, { kind: "consumer", initialCount: 40, placement: area }] });
	assert.ok(inArea.populations[1].organisms.every(({ cellId }) => area.includes(cellId)));

	const full = createCommunity(lineWorld(1), { maxPerCell: 4, members: [{ initialCount: 3 }, { kind: "consumer", initialCount: 1 }] });
	assert.equal(full.populations[1].organisms.length, 1);
	assert.throws(() => createCommunity(lineWorld(1), { maxPerCell: 4, members: [{ initialCount: 3 }, { kind: "consumer", initialCount: 2 }] }), { message: /^Consumers must be an integer from 0 to 1 / });
	assert.throws(() => createCommunity(world, { members: [{ initialCount: 0 }, { kind: "consumer", initialCount: 1 }] }), { message: /^Consumers must be an integer from 0 to 0 \(consumers start on cells that hold a producer at tick 0: 0 cells/ });
});

test("a community's species are checked: the first is a producer, there is one consumer species after the producers, and its settings are valid", () => {
	const world = lineWorld(2);
	const bad = (members, message) => assert.throws(() => createCommunity(world, { members }), message);
	bad([{ kind: "consumer" }], /first species must be a producer/);
	bad([{}, { kind: "consumer" }, { kind: "consumer" }], /at most one consumer species/);
	bad([{}, { kind: "consumer" }, {}], /consumer species must come after every producer species/);
	bad([{}, { kind: "predator" }], /kind must be one of/);
	bad([{}, { kind: "consumer", species: { maxPerCell: 3 } }], /Unknown consumer parameter: maxPerCell/);
	bad([{}, { kind: "consumer", species: { grazing: 2 } }], /Consumer grazing must be a number from 0 to 1/);
	bad([{}, { kind: "consumer", species: { offspringEnergy: 1, reproductionEnergy: 1 } }], /offspring energy must be above 0 and below/);
	bad([{}, { kind: "consumer", species: { maxAge: 0 } }], /Consumer maxAge must be a positive integer/);
});

test("a consumer summary counts the consumers, their energy and cells", () => {
	const { consumerPopulation } = build({ consumers: [[0, 0.5], [0, 0.25], [1, 1]] });
	assert.deepEqual(getConsumerSummary(consumerPopulation), {
		count: 3,
		totalEnergy: 1.75,
		occupiedCells: 2,
		lastTick: { births: 0, deaths: { starvation: 0, oldAge: 0, mortality: 0 } },
		totals: { births: 0, deaths: { starvation: 0, oldAge: 0, mortality: 0 } },
	});
});

test("a community with consumers is deterministic under a seed, and each tick's views are per species", () => {
	const world = createGlobeMap({ poleToPoleCells: 20, seed: 8 });
	const run = (seed) => {
		const community = createCommunity(world, { seed, members: [{ initialCount: 300, species: { mutationRate: 0.1, selectionStrength: 2, dispersalChance: 0.1 } }, { kind: "consumer", initialCount: 60 }] });
		const habitat = createHabitat(world);
		stepCommunity(community, habitat, 150);
		return JSON.stringify({ populations: community.populations.map(({ organisms, totals, lastTick }) => ({ organisms, totals, lastTick })), habitat: habitat.resources, nextId: community.nextId });
	};
	assert.equal(run(5), run(5));
	assert.notEqual(run(5), run(6));
	const community = createCommunity(world, { seed: 5, members: [{ initialCount: 300 }, { kind: "consumer", initialCount: 60 }] });
	const views = getCellViews(community);
	assert.equal(views.length, 2);
	assert.equal(views[0].count.reduce((a, b) => a + b, 0), 300);
	assert.equal(views[1].count.reduce((a, b) => a + b, 0), 60);
	assert.ok("biomass" in views[0] && "energy" in views[1] && !("energy" in views[0]));
});

test("with zero consumers a community steps its producers exactly as a community without a consumer species", () => {
	const world = createGlobeMap({ poleToPoleCells: 20, seed: 8 });
	const species = { mutationRate: 0.1, selectionStrength: 2, dispersalChance: 0.1 };
	const alone = createCommunity(world, { seed: 5, members: [{ initialCount: 300, species }] });
	const withEmpty = createCommunity(world, { seed: 5, members: [{ initialCount: 300, species }, { kind: "consumer", initialCount: 0 }] });
	const habitats = [createHabitat(world), createHabitat(world)];
	for (let tick = 0; tick < 200; tick++) {
		stepCommunity(alone, habitats[0]);
		stepCommunity(withEmpty, habitats[1]);
		assert.deepEqual(withEmpty.populations[0].organisms, alone.populations[0].organisms, `tick ${tick + 1}`);
	}
	assert.deepEqual(habitats[1].resources, habitats[0].resources);
	assert.equal(withEmpty.nextId, alone.nextId);
	assert.deepEqual(withEmpty.populations[1].organisms, []);
});

// The producers' side of a run on main (aca4432, before consumers, with lakes) hashed through the simulation API: what a run with no consumers must still give, bit for bit.
// Generated by running this same procedure on `git archive aca4432 src`, never on this branch. Before the lakes (UNI-30) it was 21ac2ba3f7f868c38ec6ece221d06d59993c81b128c5b3a675076ce7d137ecf1 from 0be099e, and on the world of the lakes c2849760c1f008f0b7ddc2c5b3f744525efb0c3a2c7c35137d08e1d1abb9d6e3 from aca4432 (its own world); the world changed, so the base did.
// On a new world the digest cannot come from main's own code and world, so `node scripts/pinned-run-values.mjs` feeds this checkout's world to the aca4432 simulation tree (the same procedure; on main's own world it reproduces c2849760...).
const MAIN_DIGEST = "4e83d9f90beecaef30ec47f0ddc60f7fe2f5f418ed8a387d26b0020114d52e87";

test("a run with no consumers is bit-identical to the same run on main before consumers", () => {
	const world = createGlobeMap({ poleToPoleCells: 20, seed: 42 });
	const land = world.cells.filter((cell) => cell.biome !== "Water").map((cell) => cell.id);
	const simulation = createSimulation();
	simulation.setWorld(extractSimulationInput(world));
	simulation.configure({ seed: 42, founders: 400, producerPreset: "evolving", dispersal: 0.1, speed: 10, axialTilt: 23.4, yearDays: 5 });
	const hash = createHash("sha256");
	const text = (value) => JSON.stringify(value, (_key, v) => (ArrayBuffer.isView(v) ? Array.from(v) : v));
	let tick = 0;
	for (const target of [0, 1, 50, 200, 400]) {
		simulation.step(target - tick);
		tick = target;
		const { summary, groups, conditions, cells } = simulation.snapshot();
		hash.update(text({ summary, groups, conditions, cells }));
		for (const id of land) hash.update(text(simulation.inspectCell(id)));
	}
	assert.equal(hash.digest("hex"), MAIN_DIGEST);
});

const SEED = 7;
const world = createGlobeMap({ poleToPoleCells: 30, seed: SEED });
const input = extractSimulationInput(world);
const land = world.cells.filter((cell) => cell.biome !== "Water").map((cell) => cell.id);
const PARAMS = { seed: SEED, founders: 400, consumers: 80, producerPreset: "evolving", dispersal: 0.1, speed: 10, consumerGrazing: 0.05, axialTilt: 23.4, yearDays: 5 };

function simulate(params = PARAMS) {
	const simulation = createSimulation();
	simulation.setWorld(structuredClone(input));
	if (params !== null) simulation.configure(params);
	return simulation;
}

const observe = (simulation) => ({ snapshot: simulation.snapshot(), cells: [land[3], land[40], land[80]].map((id) => simulation.inspectCell(id)), history: simulation.historySince(0), file: simulation.exportRun() });

test("a simulation with consumers reports each species' count and is reproducible from its params", () => {
	const simulation = simulate();
	const start = simulation.snapshot();
	assert.deepEqual(start.species.map(({ kind, count }) => [kind, count]), [["producer", 400], ["consumer", 80]]);
	assert.equal(start.summary.count, 400, "the summary stays the producers'");
	simulation.step(120);
	const { species, summary } = simulation.snapshot();
	assert.equal(species[0].count, summary.count);
	assert.equal(species[0].totalBiomass, summary.totalBiomass);
	assert.ok(species[1].totals.births > 0 && species[1].count > 0);
	assert.ok(species[1].totalEnergy > 0 && species[1].occupiedCells > 0);
	assert.deepEqual(simulation.historySince(0).columns.consumers.slice(0, 2).map((count, index) => (index === 0 ? count === 80 : count > 0)), [true, true]);

	const again = simulate();
	again.step(120);
	assert.deepEqual(observe(again), observe(simulation));
	simulation.reset();
	assert.deepEqual(simulation.snapshot().species.map(({ count }) => count), [400, 80]);
	simulation.step(120);
	assert.deepEqual(observe(simulation), observe(again), "reset starts the same run again");
});

test("a saved run with consumers loads and continues identically, with ids unique across both species", () => {
	const uninterrupted = simulate();
	uninterrupted.step(137 + 100);
	const original = simulate();
	original.step(137);
	const file = original.exportRun();
	assert.equal(file.version, 2);
	assert.deepEqual(file.populations.map(({ kind }) => kind), ["producer", "consumer"]);
	assert.equal(file.populations[1].organisms.id.length, original.snapshot().species[1].count);
	assert.deepEqual(Object.keys(file.populations[1].organisms), ["id", "cellId", "energy", "age", "parentId"]);
	assert.equal(file.effective.species[1].grazing, 0.05);
	assert.equal(file.params.consumers, 80);

	const resumed = simulate(null);
	const params = resumed.importRun(JSON.stringify(file));
	assert.equal(params.consumers, 80);
	assert.equal(params.consumerGrazing, 0.05);
	assert.deepEqual(observe(resumed), observe(original), "the state right after loading");
	resumed.step(100);
	original.step(100);
	assert.deepEqual(observe(resumed), observe(uninterrupted));
	assert.deepEqual(observe(original), observe(uninterrupted));
	const ids = resumed.exportRun().populations.flatMap(({ organisms }) => organisms.id);
	assert.equal(new Set(ids).size, ids.length, "no id is held by two organisms");
	assert.ok(resumed.snapshot().species[1].totals.births > file.populations[1].totals.births, "the loaded consumers went on breeding");
});

test("a multi-species file keeps one id counter: loading it and stepping never mints an id twice, and the counter is the community's", () => {
	const source = simulate({ ...PARAMS, founders: 300, consumers: 50, consumerReproduction: 0.6, consumerOffspring: 0.3 });
	source.step(60);
	const file = source.exportRun();
	const all = file.populations.flatMap(({ organisms }) => organisms.id);
	assert.equal(new Set(all).size, all.length);
	assert.ok(all.every((id) => id < file.nextId));
	const loaded = simulate(null);
	loaded.importRun(JSON.stringify(file));
	loaded.step(60);
	const after = loaded.exportRun().populations.flatMap(({ organisms }) => organisms.id);
	assert.equal(new Set(after).size, after.length);
	const later = loaded.exportRun();
	assert.ok(later.nextId > file.nextId + 20, "both species went on minting ids from the one counter");
	assert.ok(later.populations.every(({ totals }, index) => totals.births > file.populations[index].totals.births));
});

test("a community of several species restored as one object keeps unique ids and steps on identically (the 300 + 50 case that minted 307 shared ids when restored one by one)", () => {
	const gen = createGlobeMap({ poleToPoleCells: 20, seed: 8 });
	const members = [{ initialCount: 300, species: { dispersalChance: 0.1 } }, { initialCount: 50, species: { growthRate: 0.3, mutationRate: 0.1 } }, { kind: "consumer", initialCount: 40 }];
	const original = createCommunity(gen, { seed: 3, members });
	const habitat = createHabitat(gen);
	stepCommunity(original, habitat, 60);
	const file = JSON.parse(JSON.stringify(createRunFile({ params: { seed: 3 }, effective: {}, worldFingerprint: "x", community: original, habitat, spent: false, extinctTick: null, history: createHistory() })));
	assert.deepEqual(file.populations.map(({ kind }) => kind), ["producer", "producer", "consumer"]);

	const restored = createCommunity(gen, { seed: 3, members: members.map((member) => ({ ...member, initialCount: 0 })) });
	restoreCommunity(restored, file, 60);
	assert.equal(restored.tick, 60);
	assert.equal(restored.nextId, original.nextId);
	assert.deepEqual(restored.views, getCellViews(restored));
	assert.ok(restored.views[0].count.some((count) => count > 0), "the views are not stale (empty, as when the community was made) after a restore");
	const restoredHabitat = createHabitat(gen);
	restoredHabitat.resources = structuredClone(habitat.resources);
	stepCommunity(original, habitat, 60);
	stepCommunity(restored, restoredHabitat, 60);
	assert.deepEqual(restored.populations.map(({ organisms }) => organisms), original.populations.map(({ organisms }) => organisms));
	const ids = restored.populations.flatMap(({ organisms }) => organisms.map(({ id }) => id));
	assert.equal(new Set(ids).size, ids.length, "no id is shared between species");
});

function tampered(change) {
	const simulation = simulate();
	simulation.step(40);
	const file = simulation.exportRun();
	change(file);
	return JSON.stringify(file);
}

test("a file with a bad consumer population is rejected and the run is unchanged", () => {
	const REJECTED = [
		["an id both species hold", tampered((file) => (file.populations[1].organisms.id[0] = file.populations[0].organisms.id[0])), /organism 0 has an id/],
		["a consumer id at or above the next id", tampered((file) => (file.populations[1].organisms.id[0] = file.nextId)), /organism 0 has an id/],
		["a non-positive energy", tampered((file) => (file.populations[1].organisms.energy[2] = 0)), /organism 2 has an energy/],
		["a string energy", tampered((file) => (file.populations[1].organisms.energy[1] = "0.5")), /organism 1 has an energy/],
		["a consumer on water or off the globe", tampered((file) => (file.populations[1].organisms.cellId[0] = world.cells.length)), /organism 0 has a cell that is not land/],
		["consumer columns of different lengths", tampered((file) => file.populations[1].organisms.age.pop()), /columns differ in length/],
		["a consumer column left out", tampered((file) => delete file.populations[1].organisms.energy), /organisms are malformed/],
		["populations in the wrong order", tampered((file) => file.populations.reverse()), /populations do not match the species/],
		["a missing consumer population", tampered((file) => file.populations.pop()), /populations do not match the species/],
		["a consumer tally that is broken", tampered((file) => (file.populations[1].totals.births = -1)), /totals is malformed/],
		["more organisms in a cell than the cap, both species counted", tampered((file) => file.populations[1].organisms.cellId.fill(file.populations[0].organisms.cellId[0])), /more than 50 organisms in cell/],
		["no consumer settings", tampered((file) => (file.effective.species = [file.effective.species[0]])), /effective settings are incomplete/],
		["a consumer setting left out", tampered((file) => delete file.effective.species[1].upkeep), /effective settings are incomplete/],
		["a consumer setting out of range", tampered((file) => (file.effective.species[1].grazing = 2)), /effective settings are invalid: Consumer grazing must/],
		["a consumer history that is not counts", tampered((file) => (file.history.consumers[1] = -1)), /column consumers is malformed/],
		["a missing consumer history", tampered((file) => delete file.history.consumers), /history should have 5 samples/],
	];
	const simulation = simulate();
	simulation.step(60);
	const untouched = simulate();
	untouched.step(60);
	for (const [name, text, message] of REJECTED) {
		assert.throws(() => simulation.importRun(text), (error) => error instanceof RangeError && message.test(error.message), `${name}: ${message}`);
		assert.deepEqual(observe(simulation), observe(untouched), name);
	}
	simulation.step(40);
	untouched.step(40);
	assert.deepEqual(observe(simulation), observe(untouched));
});

test("the controller posts the per-species snapshot and the consumer history", () => {
	const posted = [];
	const controller = createSimulationController({ post: (message) => posted.push(message), schedule: () => null, cancel: () => {} });
	controller.handle({ type: "world", input: structuredClone(input) });
	controller.handle({ type: "configure", params: PARAMS });
	controller.handle({ type: "step", ticks: 30 });
	const snapshot = posted.findLast((message) => message.type === "snapshot");
	assert.deepEqual(snapshot.species.map(({ kind }) => kind), ["producer", "consumer"]);
	assert.equal(snapshot.species[0].count, snapshot.summary.count);
	assert.equal(snapshot.history.columns.consumers.length, snapshot.history.columns.tick.length);
	assert.equal(snapshot.params.consumers, 80);
	controller.handle({ type: "configure", params: { ...PARAMS, consumers: 100000, founders: 5 } });
	assert.match(posted.findLast((message) => message.type === "error").message, /^Consumers must be an integer from 0 to \d+ \(/);
	assert.equal(posted.findLast((message) => message.type === "snapshot").summary.tick, 30, "the rejected configure left the run alone");
});

test("in a start area consumers start on the area's cells that hold a producer, and are rejected where there is none", () => {
	const area = land.slice(10, 40);
	const params = { seed: SEED, founders: 20, consumers: 15, producerPreset: "evolving", dispersal: 0.1, speed: 10, start: formatStart(area) };
	const [producers, consumers] = simulate(params).exportRun().populations;
	const producerCells = new Set(producers.organisms.cellId);
	assert.ok(producerCells.size < area.length, "the 20 producers leave some of the area's 30 cells empty");
	assert.equal(consumers.organisms.id.length, 15);
	assert.ok(consumers.organisms.cellId.every((cellId) => producerCells.has(cellId)), "every consumer has a producer to eat");
	// More consumers than the producer cells can hold is rejected, not spilled onto the empty cells of the area.
	const room = producerCells.size * 50 - 20;
	assert.throws(() => simulate({ ...params, consumers: room + 1 }), { message: new RegExp(`^Consumers must be an integer from 0 to ${room} \\(consumers start on cells of the start area that hold a producer at tick 0: ${producerCells.size} cells, with room for ${room};`) });
	assert.throws(() => simulate({ ...params, founders: 0, consumers: 5 }), { message: /^Consumers must be an integer from 0 to 0 \(consumers start on cells of the start area that hold a producer at tick 0: 0 cells, with room for 0; draw a larger area, or raise the founders\)\.$/ });
	assert.throws(() => simulate({ seed: SEED, founders: 0, consumers: 5, producerPreset: "evolving", dispersal: 0.1, speed: 10 }), { message: /^Consumers must be an integer from 0 to 0 \(consumers start on cells that hold a producer at tick 0: 0 cells, with room for 0; raise the founders\)\.$/ });
	const none = simulate({ seed: SEED, founders: 0, producerPreset: "evolving", dispersal: 0.1, speed: 10 });
	none.step(20);
	assert.equal(none.snapshot().extinctTick, null);
});

test("consumers are a URL setting left out when 0, and the rates are advanced settings that round-trip", () => {
	const base = { seed: 7, founders: 60, producerPreset: "evolving", dispersal: 0.2, speed: 10 };
	const query = "seed=7&founders=60&producerPreset=evolving&dispersal=0.2&speed=10";
	assert.equal(toSearchParams(base).toString(), query);
	assert.equal(toSearchParams({ ...base, consumers: 0 }).toString(), query, "0 is the default and is left out");
	assert.deepEqual(parseSimulationParams(`?${query}&consumers=0`), base);
	assert.deepEqual(parseSimulationParams(`?${query}`), base);
	const withConsumers = parseSimulationParams(`?${query}&consumers=25&consumerGrazing=0.05&consumerEfficiency=0.4&consumerUpkeep=0.01&consumerReproduction=1.5&consumerOffspring=0.4&consumerMaxAge=200`);
	assert.deepEqual(withConsumers, { ...base, consumers: 25, consumerGrazing: 0.05, consumerEfficiency: 0.4, consumerUpkeep: 0.01, consumerReproduction: 1.5, consumerOffspring: 0.4, consumerMaxAge: 200 });
	assert.equal(readableQuery(toSearchParams(withConsumers)), `${query}&consumers=25&consumerGrazing=0.05&consumerEfficiency=0.4&consumerUpkeep=0.01&consumerReproduction=1.5&consumerOffspring=0.4&consumerMaxAge=200`);
	assert.deepEqual(parseSimulationParams(toSearchParams(withConsumers)), withConsumers);
	assert.deepEqual(validateSimulationParams({ ...base, consumerGrazing: 0.02, consumerMaxAge: 300, consumerReproduction: 1 }), base, "the defaults are left out");
	assert.throws(() => validateSimulationParams({ ...base, consumers: 100001 }), /consumers must be an integer from 0 to 100000/);
	assert.throws(() => validateSimulationParams({ ...base, consumers: "5" }), /consumers must be an integer/);
});
