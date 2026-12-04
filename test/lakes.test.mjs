import assert from "node:assert/strict";
import test from "node:test";
import { createStartDraft } from "../src/ui/startAreaDraft.js";
import { createCommunity, createPopulation } from "../src/utility/ecology/population.js";
import { isWaterBiome, SEA_LEVEL } from "../src/utility/planet/biomes.js";
import { MIN_LAKE_CELLS, MIN_SEA_CELLS } from "../src/utility/planet/hydrology.js";
import { createGlobeMap } from "../src/utility/planet/createGlobeMap.js";
import { getSurfaceType, SURFACE_COLORS } from "../src/utility/planet/planetMeshData.js";
import { summarizeWorld } from "../src/utility/planet/worldDiagnostics.js";

const MAX_ELEVATION = 0.45;
const SEEDS = [42, 1, 12345, 99999];
const worlds = new Map();
function world(poleToPoleCells, seed) {
	const key = `${poleToPoleCells}:${seed}`;
	if (!worlds.has(key)) worlds.set(key, createGlobeMap({ poleToPoleCells, seed }));
	return worlds.get(key);
}
const belowSea = (cell) => cell.elevation < SEA_LEVEL * MAX_ELEVATION;

// Connected groups of cells that satisfy `include`, each as a sorted id list.
function components(globe, include) {
	const seen = new Set();
	const groups = [];
	for (const start of globe.cells) {
		if (!include(start) || seen.has(start.id)) continue;
		const group = [start.id];
		seen.add(start.id);
		for (let index = 0; index < group.length; index++) {
			for (const id of globe.cells[group[index]].neighbors) {
				if (include(globe.cells[id]) && !seen.has(id)) {
					seen.add(id);
					group.push(id);
				}
			}
		}
		groups.push(group.sort((a, b) => a - b));
	}
	return groups;
}

test("no river or land cell flows to a higher neighbor, on every fixed seed", () => {
	for (const seed of SEEDS) {
		const globe = world(80, seed);
		let rivers = 0;
		for (const cell of globe.cells) {
			if (isWaterBiome(cell.biome)) continue;
			assert.ok(globe.cells[cell.flowTo].elevation <= cell.elevation, `seed ${seed}, cell ${cell.id}`);
			if (cell.hasRiver) rivers++;
		}
		assert.ok(rivers > 0, `seed ${seed}`);
		const { drainage } = summarizeWorld(globe);
		assert.equal(drainage.uphillRiverCells, 0, `seed ${seed}`);
	}
});

test("the ocean is the largest connected body of below-sea water, other bodies from the sea size up are seas, and smaller ones are lakes", () => {
	for (const seed of SEEDS) {
		const globe = world(80, seed);
		const bodies = components(globe, belowSea);
		const largest = bodies.reduce((best, body) => (body.length > best.length ? body : best));
		const water = new Set(globe.cells.filter((cell) => cell.biome === "Water").map((cell) => cell.id));
		let seas = 0;
		for (const body of bodies) {
			const isSea = body === largest || body.length >= MIN_SEA_CELLS;
			if (isSea) seas++;
			for (const id of body) assert.equal(globe.cells[id].biome, isSea ? "Water" : "Lake", `seed ${seed}, cell ${id} of a body of ${body.length}`);
		}
		assert.equal(water.size, bodies.filter((body) => body === largest || body.length >= MIN_SEA_CELLS).reduce((sum, body) => sum + body.length, 0));
		assert.ok(seas > 1, `seed ${seed} has landlocked seas besides the ocean`);
		assert.ok(bodies.some((body) => body.length < MIN_SEA_CELLS), `seed ${seed} has landlocked lakes below the sea size`);
	}
});

test("land lost to lakes stays under about 5% of the land that would exist without them", () => {
	for (const seed of SEEDS) {
		const globe = world(80, seed);
		const land = globe.cells.filter((cell) => !belowSea(cell));
		const lost = land.filter((cell) => cell.biome === "Lake").length;
		assert.ok(lost / land.length < 0.05, `seed ${seed}: ${((100 * lost) / land.length).toFixed(1)}%`);
	}
});

test("every lake sits at its spill level, drains through its outlet, and never touches the ocean", () => {
	for (const seed of SEEDS) {
		const globe = world(80, seed);
		assert.ok(globe.lakes.length > 0, `seed ${seed}`);
		const listed = new Set();
		for (const lake of globe.lakes) {
			const label = `seed ${seed}, lake ${lake.id}`;
			assert.deepEqual(lake.cellIds, [...lake.cellIds].sort((a, b) => a - b), label);
			const members = new Set(lake.cellIds);
			for (const id of lake.cellIds) {
				const cell = globe.cells[id];
				listed.add(id);
				assert.equal(cell.biome, "Lake", label);
				assert.equal(cell.lakeId, lake.id, label);
				assert.equal(cell.lakeLevel, lake.level, label);
				assert.ok(cell.elevation < lake.level, label);
				assert.equal(cell.moisture, 1, label);
				assert.equal(cell.hasRiver, false, label);
				for (const neighborId of cell.neighbors) {
					assert.notEqual(globe.cells[neighborId].biome, "Water", `${label} touches the ocean`);
					const neighbor = globe.cells[neighborId];
					if (neighbor.biome === "Lake") assert.equal(neighbor.lakeLevel, lake.level, `${label}: touching lake cells share a level`);
				}
				// Every lake cell drains to the outlet without leaving the lake.
				let current = cell;
				while (members.has(current.id)) current = globe.cells[current.flowTo];
				assert.equal(current.id, lake.outlet, label);
			}
			const outlet = globe.cells[lake.outlet];
			assert.ok(!isWaterBiome(outlet.biome), `${label}: the outlet is land`);
			assert.equal(outlet.elevation, lake.level, label);
			assert.ok(outlet.neighbors.some((id) => members.has(id)), label);
			// The drawn surface is the lake's level (never below the lowest land).
			for (const id of lake.cellIds) assert.equal(globe.cells[id].surfaceElevation, Math.max(lake.level, 0.025), label);
		}
		assert.equal(globe.cells.filter((cell) => cell.biome === "Lake").length, listed.size, `seed ${seed}`);
	}
});

test("rivers enter lakes and leave them, and every river ends at the ocean", () => {
	for (const seed of SEEDS) {
		const globe = world(80, seed);
		const rivers = globe.cells.filter((cell) => cell.hasRiver);
		assert.ok(rivers.some((cell) => globe.cells[cell.flowTo].biome === "Lake"), `seed ${seed}: a river enters a lake`);
		assert.ok(rivers.some((cell) => globe.lakes.some((lake) => lake.outlet === cell.id)), `seed ${seed}: a river leaves a lake`);
		for (const river of rivers) {
			let current = river;
			for (let steps = 0; current.biome !== "Water"; steps++) {
				assert.ok(steps < globe.cells.length, `seed ${seed}, river ${river.id}`);
				current = globe.cells[current.flowTo];
			}
		}
	}
});

test("land, lake and ocean cells partition the globe, and lakes count as water in the summary", () => {
	const globe = world(80, 42);
	const summary = summarizeWorld(globe);
	const count = (biome) => globe.cells.filter((cell) => cell.biome === biome).length;
	assert.equal(summary.lakes.cells, count("Lake"));
	assert.equal(summary.lakes.count, globe.lakes.length);
	assert.equal(summary.lakes.sizes.reduce((sum, size) => sum + size, 0), count("Lake"));
	assert.equal(summary.biomes.Lake.cells, count("Lake"));
	assert.ok(Math.abs(summary.landShare - (globe.cells.length - count("Water") - count("Lake")) / globe.cells.length) < 1e-12);
});

test("a lake is drawn and listed as its own water class", () => {
	const globe = world(80, 42);
	const lake = globe.cells.find((cell) => cell.biome === "Lake");
	assert.equal(getSurfaceType(lake), "Lake");
	assert.ok(SURFACE_COLORS.has("Lake"));
	assert.notEqual(SURFACE_COLORS.get("Lake"), SURFACE_COLORS.get("Water"));
	assert.notEqual(SURFACE_COLORS.get("Lake"), SURFACE_COLORS.get("River"));
});

test("lake worlds are reproducible and carry plain data", () => {
	const first = createGlobeMap({ poleToPoleCells: 40, seed: 12345 });
	const second = createGlobeMap({ poleToPoleCells: 40, seed: 12345 });
	assert.deepEqual(first.lakes, second.lakes);
	assert.deepEqual(first.cells.map((cell) => [cell.biome, cell.lakeId, cell.lakeLevel]), second.cells.map((cell) => [cell.biome, cell.lakeId, cell.lakeLevel]));
	assert.deepEqual(JSON.parse(JSON.stringify(first.lakes)), first.lakes);
	assert.notDeepEqual(createGlobeMap({ poleToPoleCells: 40, seed: 12346 }).lakes, first.lakes);
});

test("a lake does not change the climate of the land: only below-sea cells count as water for it", () => {
	const globe = world(80, 42);
	const flooded = globe.cells.find((cell) => cell.biome === "Lake" && !belowSea(cell));
	assert.ok(flooded, "some filled depression above sea level is a lake");
	assert.ok(flooded.distanceToWater > 0, "its distance to water is still measured from below-sea water");
});

test("lakes are water for the simulation and the start area: no founder, start cell or brush stroke lands on one", () => {
	const globe = world(40, 12345);
	const lake = globe.cells.find((cell) => cell.biome === "Lake");
	assert.throws(() => createPopulation(globe, { initialCount: 1, placement: [lake.id] }), /Start cell \d+ is water/);
	const population = createPopulation(globe, { seed: 3, initialCount: 500 });
	for (const { cellId } of population.organisms) assert.notEqual(globe.cells[cellId].biome, "Lake");
	assert.equal(population.habitable[lake.id], false);

	const draft = createStartDraft(globe);
	draft.begin(lake.id, { erase: false, rings: 3 });
	draft.end();
	for (const id of draft.cells) assert.ok(!isWaterBiome(globe.cells[id].biome), `cell ${id}`);
});

test("a depression of land alone is a lake only from the minimum size up; smaller ones are filled in and drain downhill", () => {
	for (const seed of SEEDS) {
		const globe = world(80, seed);
		for (const lake of globe.lakes) {
			const landlocked = lake.cellIds.some((id) => belowSea(globe.cells[id]));
			assert.ok(landlocked || lake.cellIds.length >= MIN_LAKE_CELLS, `seed ${seed}, lake ${lake.id}`);
		}
		assert.ok(globe.filledCellIds.length > 0, `seed ${seed}`);
		assert.deepEqual(globe.filledCellIds, [...globe.filledCellIds].sort((a, b) => a - b));
		for (const id of globe.filledCellIds) {
			const cell = globe.cells[id];
			assert.ok(!isWaterBiome(cell.biome), `seed ${seed}, cell ${id} is land`);
			assert.ok(globe.cells[cell.flowTo].elevation <= cell.elevation, `seed ${seed}, cell ${id}`);
		}
		const { lakes } = summarizeWorld(globe);
		assert.equal(lakes.filledCells, globe.filledCellIds.length);
	}
});

test("consumers treat lakes as water too: not founded on one and not placed on one, and the habitable array is shared", () => {
	const globe = world(40, 12345);
	const lake = globe.cells.find((cell) => cell.biome === "Lake");
	assert.throws(() => createCommunity(globe, { members: [{ initialCount: 50 }, { kind: "consumer", initialCount: 1, placement: [lake.id] }] }), /Start cell \d+ is water/);
	const community = createCommunity(globe, { seed: 3, members: [{ initialCount: 300 }, { kind: "consumer", initialCount: 100 }] });
	const [, consumers] = community.populations;
	assert.equal(consumers.organisms.length, 100);
	for (const { cellId } of consumers.organisms) assert.notEqual(globe.cells[cellId].biome, "Lake");
	assert.equal(consumers.habitable, community.habitable, "the habitable array is shared");
});
