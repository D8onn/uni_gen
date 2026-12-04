import assert from "node:assert/strict";
import test from "node:test";
import { createHabitat } from "../src/utility/ecology/habitat.js";
import {
	createCommunity,
	createPopulation,
	EVOLVING_PRODUCER,
	getCellViews,
	getCommunity,
	stepCommunity,
	stepPopulation,
} from "../src/utility/ecology/population.js";
import { createGlobeMap } from "../src/utility/planet/createGlobeMap.js";

const world = createGlobeMap({ poleToPoleCells: 12, seed: 3 });
const FERTILE = { mortalityChance: 0, reproductionChance: 1 };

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

// What each cell holds of each species, counted from the organisms: `{ biomass, count }` per producer species and `{ energy, count }` per consumer species.
function cellTotals(community) {
	return community.populations.map(({ kind, organisms }) => {
		const amount = new Float64Array(community.habitable.length);
		const count = new Int32Array(amount.length);
		for (const organism of organisms) {
			amount[organism.cellId] += kind === "consumer" ? organism.energy : organism.biomass;
			count[organism.cellId] += 1;
		}
		return kind === "consumer" ? { energy: amount, count } : { biomass: amount, count };
	});
}

test("a one-species community is what createPopulation returns: its population is the community's only one, and tick, nextId and the caps are shared state", () => {
	const population = createPopulation(world, { seed: 5, initialCount: 30, species: { maxPerCell: 7, maxOrganisms: 90 } });
	const community = getCommunity(population);
	assert.deepEqual(community.populations, [population]);
	assert.equal(community.seed, 5);
	assert.equal(community.nextId, 30);
	assert.equal(population.nextId, 30);
	assert.equal(community.maxPerCell, 7);
	assert.equal(community.maxOrganisms, 90);
	assert.equal(community.habitable, population.habitable);
	// One counter and one clock: whichever side moves them, both read it.
	population.nextId = 40;
	assert.equal(community.nextId, 40);
	community.tick = 3;
	assert.equal(population.tick, 3);
	// The caps are the community's own: set when it is made, and not read from the first species afterwards.
	community.maxPerCell = 9;
	assert.equal(community.maxPerCell, 9);
	assert.equal(population.species.maxPerCell, 7);
	assert.deepEqual(Object.keys(population), ["kind", "seed", "tick", "nextId", "species", "organisms", "lastTick", "totals", "habitable", "dispersals"]);
	assert.equal(population.kind, "producer");
	assert.ok(!("species" in population.organisms[0]), "organisms carry no species field");
});

test("a population that is not in a community (read back from JSON) is a one-species community of its own and steps the same", () => {
	const habitat = createHabitat(world);
	const population = createPopulation(world, { seed: 9, initialCount: 60, species: EVOLVING_PRODUCER });
	stepPopulation(population, habitat, 20);
	const copy = JSON.parse(JSON.stringify({ population, habitat }));
	assert.notEqual(getCommunity(copy.population), getCommunity(population));
	assert.equal(getCommunity(copy.population), getCommunity(copy.population));
	stepPopulation(population, habitat, 30);
	stepPopulation(copy.population, copy.habitat, 30);
	assert.deepEqual(JSON.parse(JSON.stringify(copy.population)), JSON.parse(JSON.stringify(population)));
});

test("species place their founders from one stream, in order, with one id counter; the first species places exactly what createPopulation would", () => {
	const community = createCommunity(world, {
		seed: 4,
		members: [{ initialCount: 25, species: EVOLVING_PRODUCER }, { initialCount: 15, species: { growthRate: 0.3 } }],
	});
	const [first, second] = community.populations;
	const alone = createPopulation(world, { seed: 4, initialCount: 25, species: EVOLVING_PRODUCER });
	assert.deepEqual(first.organisms, alone.organisms);
	assert.deepEqual(second.organisms.map(({ id }) => id), Array.from({ length: 15 }, (_, index) => 25 + index));
	assert.equal(community.nextId, 40);
	assert.equal(second.species.growthRate, 0.3);
	assert.equal(second.organisms[0].biomass, second.species.offspringBiomass);
	assert.equal(first.species.maxPerCell, second.species.maxPerCell);
});

test("ids stay unique across species as they reproduce, and each species keeps its own tallies and parameters", () => {
	const habitat = createHabitat(world);
	const community = createCommunity(world, {
		seed: 6,
		members: [{ initialCount: 80, species: { dispersalChance: 0.2 } }, { initialCount: 80, species: { ...EVOLVING_PRODUCER, reproductionChance: 0.9 } }],
	});
	stepCommunity(community, habitat, 60);
	const [first, second] = community.populations;
	const ids = [...first.organisms, ...second.organisms].map(({ id }) => id);
	assert.equal(new Set(ids).size, ids.length);
	assert.ok(ids.every((id) => id < community.nextId));
	assert.equal(first.tick, 60);
	assert.equal(second.tick, 60);
	assert.equal(community.tick, 60);
	assert.ok(first.totals.births > 0 && second.totals.births > 0);
	assert.notDeepEqual(first.totals, second.totals);
	assert.ok(first.dispersals.total > 0);
	assert.equal(second.dispersals.total, 0, "dispersal is the species' own parameter");
	stepPopulation(second, habitat, 5);
	assert.equal(community.tick, 65, "stepping a population steps its community");
});

test("a species' founders count against the shared cell cap and community cap, and a differing cap is refused", () => {
	const one = lineWorld(1);
	const room = (members, options) => () => createCommunity(one, { members, ...options });
	assert.throws(room([{ initialCount: 2 }, { initialCount: 2 }], { maxPerCell: 3 }), { name: "RangeError", message: "Species 1: initialCount must be an integer from 0 to 1." });
	assert.equal(room([{ initialCount: 2 }, { initialCount: 1 }], { maxPerCell: 3 })().populations[1].organisms.length, 1);
	assert.throws(room([{ initialCount: 1 }, { initialCount: 2 }], { maxOrganisms: 2 }), /Species 1: initialCount must be an integer from 0 to 1\./);
	assert.throws(room([{ initialCount: 51 }]), { message: "initialCount must be an integer from 0 to 50." }, "a single species reports as createPopulation always has");
	assert.throws(room([{}, { species: { maxPerCell: 4 } }], { maxPerCell: 3 }), /Species 1 has maxPerCell 4, but the community's is 3/);
	assert.throws(room([{ species: { maxOrganisms: 9 } }, { species: { maxOrganisms: 8 } }]), /Species 1 has maxOrganisms 8, but the community's is 9/);
	assert.throws(room([]), /at least one species/);
	assert.throws(room([{ species: { luck: 1 } }]), /Unknown species parameter: luck/);
	assert.throws(() => createCommunity(one, { seed: -1 }), /seed must be/);
});

test("offspring of every species are admitted against one cell cap, species by species and then in parent-id order, and only admitted parents pay", () => {
	const habitat = createHabitat(lineWorld(1));
	const community = createCommunity(lineWorld(1), {
		maxPerCell: 4,
		members: [{ initialCount: 2, species: FERTILE }, { initialCount: 1, species: { ...FERTILE, offspringBiomass: 0.3, reproductionBiomass: 0.7 } }],
	});
	const [first, second] = community.populations;
	for (const organism of [...first.organisms, ...second.organisms]) organism.biomass = 0.9;
	stepCommunity(community, habitat);
	// Three survive in a cell that holds four, so one offspring fits: the first species' first parent's.
	assert.deepEqual(first.organisms.map(({ id, parentId }) => [id, parentId]), [[0, null], [1, null], [3, 0]]);
	assert.deepEqual(second.organisms.map(({ id, parentId }) => [id, parentId]), [[2, null]]);
	assert.equal(first.lastTick.births, 1);
	assert.equal(second.lastTick.births, 0);
	assert.equal(community.nextId, 4);
	assert.ok(first.organisms[0].biomass < first.organisms[1].biomass, "the admitted parent paid, the one that was turned away did not");
	assert.ok(second.organisms[0].biomass > 0.9, "a turned-away parent of the second species kept its biomass");

	// The cap of the whole community is shared in the same way.
	const crowded = createCommunity(lineWorld(3), {
		maxOrganisms: 5,
		members: [{ initialCount: 2, species: FERTILE }, { initialCount: 2, species: FERTILE }],
	});
	for (const { organisms } of crowded.populations) for (const organism of organisms) organism.biomass = 0.9;
	stepCommunity(crowded, createHabitat(lineWorld(3)));
	assert.deepEqual(crowded.populations.map(({ organisms }) => organisms.length), [3, 2]);
	assert.equal(crowded.nextId, 5);
});

test("each species has its own view of the cells at the start of the tick, before any species has fed, grown or died", () => {
	const habitat = createHabitat(world);
	const community = createCommunity(world, {
		seed: 8,
		members: [{ initialCount: 200, species: EVOLVING_PRODUCER }, { initialCount: 200, species: { growthRate: 0.4, mortalityChance: 0.05 } }],
	});
	assert.deepEqual(community.views, cellTotals(community), "before the first tick they are the founders");
	assert.equal(community.views.length, 2);
	for (let tick = 0; tick < 6; tick++) {
		const expected = cellTotals(community);
		assert.deepEqual(getCellViews(community), expected);
		stepCommunity(community, habitat);
		for (const [index, view] of community.views.entries()) {
			assert.ok(view.biomass instanceof Float64Array && view.count instanceof Int32Array);
			assert.equal(view.biomass.length, world.cells.length);
			assert.deepEqual(view, expected[index], `species ${index}, tick ${tick}`);
		}
		assert.notDeepEqual(cellTotals(community)[0].biomass, expected[0].biomass, "the organisms have changed since");
		assert.notDeepEqual(community.views[0].biomass, community.views[1].biomass, "the species are not summed");
	}
});

test("a view of a one-species community is that species' cells, and a view is never changed by later ticks", () => {
	const habitat = createHabitat(world);
	const population = createPopulation(world, { seed: 2, initialCount: 150, species: EVOLVING_PRODUCER });
	const community = getCommunity(population);
	stepPopulation(population, habitat, 2);
	const expected = cellTotals(community);
	stepPopulation(population, habitat, 1);
	const { views } = community;
	assert.deepEqual(views, expected);
	const snapshot = { biomass: Float64Array.from(views[0].biomass), count: Int32Array.from(views[0].count) };
	stepPopulation(population, habitat, 1);
	assert.notEqual(community.views, views);
	assert.deepEqual(views[0], snapshot);
});

test("a run of two species is reproducible under a seed", () => {
	const run = (seed) => {
		const community = createCommunity(world, { seed, members: [{ initialCount: 60, species: EVOLVING_PRODUCER }, { initialCount: 60, species: { maintenance: 0.04 } }] });
		stepCommunity(community, createHabitat(world), 40);
		return community.populations.map(({ organisms, totals }) => ({ organisms, totals }));
	};
	assert.deepEqual(run(3), run(3));
	assert.notDeepEqual(run(3), run(4));
});
