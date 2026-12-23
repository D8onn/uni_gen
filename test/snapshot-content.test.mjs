import assert from "node:assert/strict";
import test from "node:test";
import { createHabitat } from "../src/utility/ecology/habitat.js";
import {
	createPopulation,
	getCellCounts,
	getCellTraitMeans,
	getDispersalRegions,
	getGroupDivergence,
	getPopulationSummary,
	scanPopulation,
	stepPopulation,
	TRAITS,
} from "../src/utility/ecology/population.js";
import { createSimulation } from "../src/utility/ecology/simulation.js";
import { createSimulationController } from "../src/utility/ecology/simulationController.js";
import { extractSimulationInput } from "../src/utility/ecology/simulationInput.js";
import { resolveRun, validateSimulationParams } from "../src/utility/ecology/simulationParams.js";
import { createGlobeMap } from "../src/utility/planet/createGlobeMap.js";

const world = createGlobeMap({ poleToPoleCells: 30, seed: 11, radius: 10 });
const input = extractSimulationInput(world);

// What `snapshot()` posted before it was made cheaper: one pass over the organisms for each field, with the slow reference functions and `Float32Array.from`.
function fill(habitat, resource) {
	const { capacity, resources } = habitat;
	return Float32Array.from(resources[resource], (stock, id) => (capacity[resource][id] > 0 ? stock / capacity[resource][id] : 0));
}

function referenceSnapshot({ params, habitat, population, regions }) {
	return {
		params: { ...params },
		stopped: null,
		extinctTick: null,
		summary: getPopulationSummary(population),
		maxPerCell: population.species.maxPerCell,
		groups: { regions: regions.regionCount, ...getGroupDivergence(population, regions.regionOfCell) },
		conditions: { temperature: Float32Array.from(habitat.conditions.temperature), light: Float32Array.from(habitat.conditions.light) },
		cells: {
			waterFill: fill(habitat, "water"),
			nutrientFill: fill(habitat, "nutrients"),
			count: getCellCounts(population),
			...getCellTraitMeans(population),
			region: Int32Array.from(regions.regionOfCell),
		},
	};
}

// A second run of the same params, stepped by hand, to take reference snapshots from.
function createReference(params) {
	const run = resolveRun(validateSimulationParams(params));
	const habitat = createHabitat(world, run.rates, run.season);
	const population = createPopulation(world, { seed: params.seed, initialCount: params.founders, species: run.species });
	return { params, habitat, population, regions: getDispersalRegions(population, habitat) };
}

const RUNS = [
	{ seed: 11, founders: 300, producerPreset: "evolving", dispersal: 0.3, speed: 10 },
	{ seed: 11, founders: 200, producerPreset: "neutral", dispersal: 0, speed: 10 },
	{ seed: 11, founders: 250, producerPreset: "evolving", dispersal: 0.1, speed: 10, axialTilt: 23, yearDays: 40 },
	{ seed: 11, founders: 0, producerPreset: "evolving", dispersal: 0.1, speed: 10 },
];

test("a snapshot has exactly the content it had before it was made cheaper, over a run, down to the last bit", () => {
	for (const params of RUNS) {
		const simulation = createSimulation();
		simulation.setWorld(input);
		simulation.configure(params);
		const reference = createReference(params);
		for (const ticks of [0, 1, 9, 40, 150, 300]) {
			stepPopulation(reference.population, reference.habitat, ticks);
			simulation.step(ticks);
			const label = `${JSON.stringify(params)} at tick ${reference.population.tick}`;
			// The reference is a one-species producer community, so this also pins that a community with an empty consumer species steps the producers exactly as without one.
			const { species, consumerCells, ...snapshot } = simulation.snapshot();
			const expected = referenceSnapshot(reference);
			assert.deepEqual(species.map(({ kind, count }) => [kind, count]), [["producer", expected.summary.count], ["consumer", 0]], label);
			assert.ok(consumerCells.count.every((count) => count === 0), label);
			assert.deepStrictEqual(snapshot, expected, label);
			for (const section of ["summary", "groups", "conditions", "cells"]) assert.deepEqual(Object.keys(snapshot[section]), Object.keys(expected[section]), `${section} keys, ${label}`);
			assert.deepEqual(Object.keys(snapshot), Object.keys(expected), `keys, ${label}`);
			assert.equal(JSON.stringify(snapshot.summary), JSON.stringify(expected.summary), `summary bits, ${label}`);
			assert.equal(JSON.stringify(snapshot.groups), JSON.stringify(expected.groups), `groups bits, ${label}`);
		}
	}
});

test("the controller posts the same snapshot as the simulation makes, each array in a buffer of its own", () => {
	const posted = [];
	const controller = createSimulationController({ post: (message, transfer) => posted.push({ message, transfer }) });
	controller.handle({ type: "world", input });
	controller.handle({ type: "configure", params: RUNS[0] });
	controller.handle({ type: "step", ticks: 25 });
	const { message, transfer } = posted.at(-1);
	const simulation = createSimulation();
	simulation.setWorld(input);
	simulation.configure(RUNS[0]);
	simulation.step(25);
	const expected = simulation.snapshot();
	for (const section of ["summary", "species", "groups", "conditions", "cells", "consumerCells"]) assert.deepStrictEqual(message[section], expected[section], section);
	const arrays = [...Object.values(message.conditions), ...Object.values(message.cells), ...Object.values(message.consumerCells)];
	assert.equal(new Set(transfer).size, arrays.length);
	assert.deepEqual(transfer, arrays.map((array) => array.buffer));
	for (const array of arrays) assert.equal(array.byteOffset, 0), assert.equal(array.buffer.byteLength, array.byteLength);
});

test("scanPopulation equals the four functions it replaces for any grouping, as a population evolves", () => {
	const layouts = [
		(population, habitat) => getDispersalRegions(population, habitat).regionOfCell,
		() => world.cells.map(() => 0),
		() => world.cells.map((cell) => (cell.id * 7919) % 5),
		() => world.cells.map((cell) => -cell.id), // distinct groups, negative ids
	];
	const habitat = createHabitat(world);
	for (const species of [{ selectionStrength: 2, mutationRate: 0.1, dispersalChance: 0.2 }, {}]) {
		const population = createPopulation(world, { seed: 5, initialCount: 400, species });
		for (let round = 0; round < 6; round++) {
			stepPopulation(population, habitat, round === 0 ? 0 : 25);
			for (const layout of layouts) {
				const groupOfCell = layout(population, habitat);
				const scan = scanPopulation(population, groupOfCell);
				const { occupied, divergence } = getGroupDivergence(population, groupOfCell);
				assert.deepStrictEqual(scan, { summary: getPopulationSummary(population), occupied, divergence, counts: getCellCounts(population), traitMeans: getCellTraitMeans(population) });
				assert.deepEqual(Object.keys(scan.traitMeans), TRAITS);
			}
		}
	}
});

test("scanPopulation of no organisms, and of an organism whose cell has no group", () => {
	const empty = createPopulation(world, { seed: 1 });
	const groups = world.cells.map(() => 0);
	assert.deepStrictEqual(scanPopulation(empty, groups), { summary: getPopulationSummary(empty), occupied: 0, divergence: null, counts: getCellCounts(empty), traitMeans: getCellTraitMeans(empty) });
	const population = createPopulation(world, { seed: 1, initialCount: 5 });
	assert.throws(() => scanPopulation(population, world.cells.map(() => undefined)), { name: "RangeError", message: /has no group/ });
	assert.throws(() => scanPopulation(population, world.cells.map(() => -1.5)), RangeError);
});
