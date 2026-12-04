import assert from "node:assert/strict";
import test from "node:test";
import { createHabitat } from "../src/utility/ecology/habitat.js";
import { createPopulation, EVOLVING_PRODUCER, getCellCounts, stepPopulation } from "../src/utility/ecology/population.js";
import { createGlobeMap } from "../src/utility/planet/createGlobeMap.js";
import { isWaterBiome } from "../src/utility/planet/biomes.js";

const world = createGlobeMap({ poleToPoleCells: 30, seed: 5 });
const land = world.cells.filter((cell) => !isWaterBiome(cell.biome)).map((cell) => cell.id);
const water = world.cells.find((cell) => isWaterBiome(cell.biome)).id;
const SPECIES = { ...EVOLVING_PRODUCER, dispersalChance: 0.1 };

function cellsOf(population) {
	return population.organisms.map((organism) => organism.cellId);
}

test("a placement of all land cells draws exactly what no placement draws", () => {
	for (const seed of [1, 42, 12345]) {
		for (const species of [{}, SPECIES, { maxPerCell: 3 }]) {
			const options = { seed, initialCount: 150, species };
			assert.deepEqual(createPopulation(world, { ...options, placement: land }), createPopulation(world, options), `seed ${seed}`);
		}
	}
	const reversedWithRepeats = [...land].reverse().concat(land.slice(0, 10));
	assert.deepEqual(createPopulation(world, { seed: 3, initialCount: 90, placement: reversedWithRepeats }), createPopulation(world, { seed: 3, initialCount: 90 }));
});

test("a run placed on all land cells matches the default run tick for tick", () => {
	const habitats = [createHabitat(world), createHabitat(world)];
	const populations = [
		createPopulation(world, { seed: 9, initialCount: 200, species: SPECIES }),
		createPopulation(world, { seed: 9, initialCount: 200, species: SPECIES, placement: land }),
	];
	for (let tick = 0; tick < 60; tick++) {
		populations.forEach((population, index) => stepPopulation(population, habitats[index], 1));
		assert.deepEqual(populations[1].organisms, populations[0].organisms, `tick ${tick + 1}`);
	}
});

test("every founder starts inside the placement, and a cell never holds more than maxPerCell", () => {
	const area = land.slice(10, 16);
	for (const maxPerCell of [50, 7]) {
		const population = createPopulation(world, { seed: 4, initialCount: 6 * maxPerCell - 5, species: { maxPerCell }, placement: area });
		assert.equal(population.organisms.length, 6 * maxPerCell - 5);
		assert.ok(cellsOf(population).every((cellId) => area.includes(cellId)));
		const counts = getCellCounts(population);
		assert.ok(area.every((cellId) => counts[cellId] <= maxPerCell));
		assert.ok(counts.every((count, cellId) => area.includes(cellId) || count === 0));
	}
	const full = createPopulation(world, { seed: 4, initialCount: 6 * 7, species: { maxPerCell: 7 }, placement: area });
	assert.ok(area.every((cellId) => getCellCounts(full)[cellId] === 7), "an area filled exactly to its room fills every cell");
});

test("placed founders keep the default's seeded loop: one cell holds them all, and the area decides the cell", () => {
	for (const cellId of land.slice(0, 5)) {
		const population = createPopulation(world, { seed: 8, initialCount: 30, placement: [cellId] });
		assert.deepEqual(new Set(cellsOf(population)), new Set([cellId]));
	}
	const a = createPopulation(world, { seed: 8, initialCount: 40, placement: land.slice(0, 20) });
	const b = createPopulation(world, { seed: 8, initialCount: 40, placement: land.slice(0, 20) });
	const c = createPopulation(world, { seed: 9, initialCount: 40, placement: land.slice(0, 20) });
	assert.deepEqual(a, b);
	assert.notDeepEqual(cellsOf(a), cellsOf(c));
	assert.deepEqual(createPopulation(world, { seed: 8, initialCount: 40, placement: [...land.slice(0, 20)].reverse() }), a); // the order the ids are given in does not matter
});

test("a placed run is reproducible tick for tick", () => {
	const area = land.slice(0, 12);
	const run = () => {
		const habitat = createHabitat(world);
		const population = createPopulation(world, { seed: 6, initialCount: 120, species: SPECIES, placement: area });
		const history = [];
		for (let tick = 0; tick < 40; tick++) {
			stepPopulation(population, habitat, 1);
			history.push(JSON.stringify(population.organisms));
		}
		return history;
	};
	assert.deepEqual(run(), run());
});

test("a placement the world cannot hold is rejected with a clear error", () => {
	const options = { seed: 1, initialCount: 10 };
	assert.throws(() => createPopulation(world, { ...options, placement: [land[0], water] }), (error) => error instanceof RangeError && error.message === `Start cell ${water} is water; founders can only start on land.`);
	const count = world.cells.length;
	assert.throws(() => createPopulation(world, { ...options, placement: [land[0], count] }), (error) => error instanceof RangeError && error.message === `Start cell ${count} is not on the globe (cells 0 to ${count - 1}).`);
	assert.throws(() => createPopulation(world, { ...options, placement: [-1] }), /Start cell -1 is not on the globe/);
	assert.throws(() => createPopulation(world, { ...options, placement: [1.5] }), /Start cell 1.5 is not on the globe/);
	assert.throws(() => createPopulation(world, { ...options, initialCount: 101, placement: land.slice(0, 2) }), /initialCount must be an integer from 0 to 100 \(the start area has 2 cells of at most 50; draw a larger area or lower the founders\)/);
	assert.throws(() => createPopulation(world, { ...options, placement: [] }), /initialCount must be an integer from 0 to 0 \(the start area has 0 cells/);
	assert.equal(createPopulation(world, { seed: 1, initialCount: 0, placement: [] }).organisms.length, 0);
	assert.equal(createPopulation(world, { ...options, initialCount: 100, placement: land.slice(0, 2) }).organisms.length, 100);
});
