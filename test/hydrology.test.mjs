import assert from "node:assert/strict";
import test from "node:test";
import { calculateHydrology, MIN_LAKE_CELLS, MIN_SEA_CELLS } from "../src/utility/planet/hydrology.js";
import { createMinHeap } from "../src/utility/planet/minHeap.js";
import { createSeededRandom } from "../src/utility/planet/seededRandom.js";

// A row of cells where each cell neighbors the ones beside it.
function createRow(elevations, waterIds = []) {
	return elevations.map((elevation, id) => ({
		id,
		elevation,
		biome: waterIds.includes(id) ? "Water" : "Grasslands",
		neighbors: [id - 1, id + 1].filter((neighborId) => neighborId >= 0 && neighborId < elevations.length),
	}));
}

test("a depression fills up to its spill point and becomes a lake that drains over its lowest rim", () => {
	// Cells 3 and 5 are pits: 3 spills over cell 2 (0.3, lower than cell 4 at 0.4), and 5 over cell 4.
	const row = createRow([-0.2, 0.1, 0.3, 0.05, 0.4, 0.2, 0.5], [0]);
	const hydrology = calculateHydrology(row, { minLakeCells: 1 });

	assert.deepEqual(hydrology.flowTo, [null, 0, 1, 2, 3, 4, 5]);
	assert.deepEqual(hydrology.lakeOfCell, [null, null, null, 0, null, 1, null]);
	assert.deepEqual(hydrology.lakes, [
		{ id: 0, level: 0.3, cells: [3], outlet: 2 },
		{ id: 1, level: 0.4, cells: [5], outlet: 4 },
	]);
	assert.deepEqual(hydrology.flowAccumulation, [0, 4, 3, 2, 2, 1, 1]);
	assert.deepEqual(hydrology.drainageBasin, [null, 1, 1, 1, 1, 1, 1]);
	assert.equal(hydrology.riverThreshold, 3);
	assert.deepEqual(hydrology.hasRiver, [false, true, true, false, false, false, false]);
});

test("a river runs into a lake and out of it, and no land cell drains uphill", () => {
	// The pit at cell 3 takes the river from cells 7 to 4 and spills over cell 2 toward the ocean.
	const row = createRow([-0.2, 0.1, 0.3, 0.05, 0.4, 0.5, 0.6, 0.7], [0]);
	const hydrology = calculateHydrology(row, { minLakeCells: 1 });

	assert.deepEqual(hydrology.flowTo, [null, 0, 1, 2, 3, 4, 5, 6]);
	assert.deepEqual(hydrology.lakes, [{ id: 0, level: 0.3, cells: [3], outlet: 2 }]);
	assert.deepEqual(hydrology.flowAccumulation, [0, 6, 5, 4, 4, 3, 2, 1]);
	assert.deepEqual(hydrology.hasRiver, [false, true, true, false, true, true, false, false]);
	for (const cell of row) {
		if (hydrology.lakeOfCell[cell.id] !== null || hydrology.ocean[cell.id]) continue;
		assert.ok(row[hydrology.flowTo[cell.id]].elevation <= cell.elevation, `cell ${cell.id}`);
	}
	// The lake's level is where it spills: the river enters at or above it and leaves from it.
	assert.ok(row[4].elevation >= hydrology.lakes[0].level);
	assert.equal(row[hydrology.lakes[0].outlet].elevation, hydrology.lakes[0].level);
});

test("a lake floods the lower land around it up to its level", () => {
	// The pit at cell 4 (level 0.5) also covers cells 3 and 5, which are lower than 0.5; cell 2 is its outlet.
	const row = createRow([-0.2, 0.3, 0.5, 0.2, 0.1, 0.4, 0.6], [0]);
	const hydrology = calculateHydrology(row);

	assert.deepEqual(hydrology.lakes, [{ id: 0, level: 0.5, cells: [3, 4, 5], outlet: 2 }]);
	assert.deepEqual(hydrology.flowTo, [null, 0, 1, 2, 3, 4, 5]);
	assert.deepEqual(hydrology.lakeOfCell, [null, null, null, 0, 0, 0, null]);
	// Cell 6 stands higher than the water it drains into.
	assert.ok(row[6].elevation >= hydrology.lakes[0].level);
});

test("the largest connected body of below-sea water is the ocean and every other body is a lake", () => {
	// Three connected ocean cells and two landlocked ones, behind a pass at 0.2 and low land at 0.1.
	const elevations = [-0.2, -0.2, -0.2, 0.1, 0.2, 0.1, -0.2, -0.2, 0.3];
	const water = [0, 1, 2, 6, 7];
	const hydrology = calculateHydrology(createRow(elevations, water));

	assert.deepEqual([...hydrology.ocean], [1, 1, 1, 0, 0, 0, 0, 0, 0]);
	assert.deepEqual(hydrology.lakes, [{ id: 0, level: 0.2, cells: [5, 6, 7], outlet: 4 }]);
	assert.deepEqual(hydrology.flowTo, [null, null, null, 2, 3, 4, 5, 6, 7]);
	assert.deepEqual(hydrology.flowAccumulation, [0, 0, 0, 3, 2, 1, 1, 1, 1]);

	// The same map the other way round: the ocean is still the bigger body, now at the higher ids.
	const last = elevations.length - 1;
	const mirrored = calculateHydrology(createRow([...elevations].reverse(), water.map((id) => last - id)));
	assert.deepEqual([...mirrored.ocean], [0, 0, 0, 0, 0, 0, 1, 1, 1]);
	assert.deepEqual(mirrored.lakes, [{ id: 0, level: 0.2, cells: [1, 2, 3], outlet: 4 }]);
});

test("a landlocked sea of at least the sea size is ocean-like: it floods nothing and rivers end there; a smaller one is a lake", () => {
	// Cells 0-3 are the ocean (4 cells); 7-9 are a landlocked below-sea body of 3 behind a pass at cell 5 (0.4) and low land at 6 (0.2).
	const row = createRow([-0.2, -0.2, -0.2, -0.2, 0.1, 0.4, 0.2, -0.1, -0.1, -0.1, 0.5], [0, 1, 2, 3, 7, 8, 9]);

	const sea = calculateHydrology(row, { minSeaCells: 3 });
	assert.deepEqual([...sea.ocean], [1, 1, 1, 1, 0, 0, 0, 1, 1, 1, 0]);
	assert.deepEqual(sea.lakes, []);
	assert.deepEqual(sea.flowTo, [null, null, null, null, 3, 4, 7, null, null, null, 9]);
	// The land beside the sea drains downhill into it, and its flow ends there.
	assert.deepEqual(sea.flowAccumulation, [0, 0, 0, 0, 2, 1, 1, 0, 0, 0, 1]);
	assert.deepEqual(sea.drainageBasin, [null, null, null, null, 4, 4, 6, null, null, null, 10]);

	const lake = calculateHydrology(row, { minSeaCells: 4 });
	assert.deepEqual([...lake.ocean], [1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0]);
	assert.deepEqual(lake.lakes, [{ id: 0, level: 0.4, cells: [6, 7, 8, 9], outlet: 5 }]);
	assert.deepEqual(lake.flowTo, [null, null, null, null, 3, 4, 5, 6, 7, 8, 9]);

	// The default is the exported sea size.
	assert.deepEqual(calculateHydrology(row), calculateHydrology(row, { minSeaCells: MIN_SEA_CELLS }));
});

test("the largest body is the ocean even when it is smaller than the sea size", () => {
	const hydrology = calculateHydrology(createRow([-0.2, 0.1, 0.4, 0.2], [0]), { minSeaCells: 10 });

	assert.deepEqual([...hydrology.ocean], [1, 0, 0, 0]);
});

test("equal bodies of water: the one with the lowest cell id is the ocean", () => {
	// Water at 0 and 6, each one cell, either side of a ridge.
	const hydrology = calculateHydrology(createRow([-0.2, 0.1, 0.2, 0.4, 0.2, 0.1, -0.2], [0, 6]));

	assert.deepEqual([...hydrology.ocean], [1, 0, 0, 0, 0, 0, 0]);
	assert.deepEqual(hydrology.lakes, [{ id: 0, level: 0.4, cells: [4, 5, 6], outlet: 3 }]);
	assert.deepEqual(hydrology.flowTo, [null, 0, 1, 2, 3, 4, 5]);
});

test("a connected body is one ocean however it winds, and a pool behind land is a separate lake", () => {
	// Cells 0 to 3 and 5 form one winding body (5 touches 0); cell 4 is land and cell 7 a pool behind cell 6.
	const edges = [[0, 1], [1, 2], [2, 3], [3, 4], [4, 5], [5, 0], [4, 6], [6, 7]];
	const elevations = [-0.2, -0.2, -0.2, -0.2, 0.3, -0.2, 0.4, -0.3];
	const cells = elevations.map((elevation, id) => ({
		id,
		elevation,
		biome: elevation < 0 ? "Water" : "Grasslands",
		neighbors: edges.filter(([a, b]) => a === id || b === id).map(([a, b]) => (a === id ? b : a)).sort((a, b) => a - b),
	}));
	const hydrology = calculateHydrology(cells);

	assert.deepEqual([...hydrology.ocean], [1, 1, 1, 1, 0, 1, 0, 0]);
	assert.deepEqual(hydrology.lakes, [{ id: 0, level: 0.4, cells: [7], outlet: 6 }]);
	assert.deepEqual(hydrology.flowTo, [null, null, null, null, 3, null, 4, 6]);
});

test("a ridge drains toward the lower-numbered side when both sides are equal", () => {
	// Cell 7 joins the two water cells, so they are one ocean either side of the ridge.
	const edges = [[0, 1], [1, 2], [2, 3], [3, 4], [4, 5], [5, 6], [6, 7], [7, 0]];
	const elevations = [-0.2, 0.1, 0.2, 0.4, 0.2, 0.1, -0.2, -0.2];
	const cells = elevations.map((elevation, id) => ({
		id,
		elevation,
		biome: elevation < 0 ? "Water" : "Grasslands",
		neighbors: edges.filter(([a, b]) => a === id || b === id).map(([a, b]) => (a === id ? b : a)).sort((a, b) => a - b),
	}));
	const hydrology = calculateHydrology(cells);

	assert.deepEqual(hydrology.flowTo, [null, 0, 1, 2, 5, 6, null, null]);
	assert.deepEqual(hydrology.flowAccumulation, [0, 3, 2, 1, 1, 2, 0, 0]);
	assert.deepEqual(hydrology.drainageBasin, [null, 1, 1, 1, 5, 5, null, null]);
	assert.deepEqual(hydrology.lakes, []);
});

test("a depression smaller than the minimum is filled in, not made a lake, and still drains downhill", () => {
	// The one-cell pit at cell 3 (level 0.3) is below the default minimum of three cells.
	const row = createRow([-0.2, 0.1, 0.3, 0.05, 0.4, 0.5, 0.6, 0.7], [0]);
	const hydrology = calculateHydrology(row);

	assert.equal(MIN_LAKE_CELLS, 3);
	assert.deepEqual(hydrology.lakes, []);
	assert.deepEqual(hydrology.lakeOfCell, new Array(8).fill(null));
	assert.deepEqual(hydrology.filledCells, [3]);
	assert.deepEqual([...hydrology.elevation], [-0.2, 0.1, 0.3, 0.3, 0.4, 0.5, 0.6, 0.7]);
	assert.equal(row[3].elevation, 0.05, "the cells are left as they were");
	assert.deepEqual(hydrology.flowTo, [null, 0, 1, 2, 3, 4, 5, 6]);
	assert.deepEqual(hydrology.flowAccumulation, [0, 7, 6, 5, 4, 3, 2, 1]);
	assert.deepEqual(hydrology.hasRiver, [false, true, true, true, true, true, false, false]);
	for (const cell of row) {
		if (hydrology.flowTo[cell.id] !== null) assert.ok(hydrology.elevation[hydrology.flowTo[cell.id]] <= hydrology.elevation[cell.id], `cell ${cell.id}`);
	}
});

test("a depression becomes a lake from the minimum number of cells up", () => {
	// Cells 2 and 3 (0.1 and 0.05) fill to 0.3 and spill over cell 1.
	const row = createRow([-0.2, 0.3, 0.1, 0.05, 0.5, 0.6], [0]);

	assert.deepEqual(calculateHydrology(row, { minLakeCells: 2 }).lakes, [{ id: 0, level: 0.3, cells: [2, 3], outlet: 1 }]);
	const filled = calculateHydrology(row, { minLakeCells: 3 });
	assert.deepEqual(filled.lakes, []);
	assert.deepEqual(filled.filledCells, [2, 3]);
	assert.deepEqual([...filled.elevation], [-0.2, 0.3, 0.3, 0.3, 0.5, 0.6]);
	// Three cells: exactly the minimum, so a lake.
	const three = createRow([-0.2, 0.3, 0.1, 0.05, 0.2, 0.6, 0.7], [0]);
	assert.deepEqual(calculateHydrology(three).lakes, [{ id: 0, level: 0.3, cells: [2, 3, 4], outlet: 1 }]);
	assert.deepEqual(calculateHydrology(three).filledCells, []);
});

test("filling a small depression does not change the other lakes or the flow around them", () => {
	// A two-cell pit (2, 3) beside a three-cell pit (7, 8, 9): only the first is filled.
	const row = createRow([-0.2, 0.3, 0.1, 0.05, 0.5, 0.6, 0.7, 0.2, 0.1, 0.15, 0.9], [0]);
	const hydrology = calculateHydrology(row);

	assert.deepEqual(hydrology.filledCells, [2, 3]);
	assert.deepEqual(hydrology.lakes, [{ id: 0, level: 0.7, cells: [7, 8, 9], outlet: 6 }]);
	assert.deepEqual(hydrology.lakeOfCell, [null, null, null, null, null, null, null, 0, 0, 0, null]);
	assert.deepEqual(hydrology.flowTo, [null, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
});

test("a below-sea body that is not the ocean is a lake however small", () => {
	// Cell 3 is a one-cell sea (below sea level) behind the pass at cell 2.
	const hydrology = calculateHydrology(createRow([-0.2, 0.1, 0.4, -0.1, 0.5], [0, 3]));

	assert.deepEqual(hydrology.lakes, [{ id: 0, level: 0.4, cells: [3], outlet: 2 }]);
	assert.deepEqual(hydrology.filledCells, []);
});

test("flat ground drains along the shortest route to water, not by cell id", () => {
	// Cell 6 touches cell 5 (two steps from water through cell 4) and cell 1 (three steps, through
	// cells 3 and 2). Without a strictly rising fill surface, the low id of cell 1 would win.
	const edges = [
		[0, 4],
		[4, 5],
		[5, 6],
		[0, 2],
		[2, 3],
		[3, 1],
		[1, 6],
	];
	const cells = Array.from({ length: 7 }, (_, id) => ({
		id,
		elevation: id === 0 ? -0.2 : 0.2,
		biome: id === 0 ? "Water" : "Grasslands",
		neighbors: edges
			.filter(([a, b]) => a === id || b === id)
			.map(([a, b]) => (a === id ? b : a))
			.sort((a, b) => a - b),
	}));
	const hydrology = calculateHydrology(cells);

	assert.deepEqual(hydrology.flowTo, [null, 3, 0, 2, 0, 4, 5]);
	assert.deepEqual(hydrology.flowAccumulation, [0, 1, 3, 2, 3, 2, 1]);
});

test("a world without water drains to its lowest cell, which is no ocean", () => {
	const row = createRow([0.3, 0.1, 0.5, 0.6]);
	const hydrology = calculateHydrology(row);

	assert.deepEqual(hydrology.flowTo, [1, null, 1, 2]);
	assert.deepEqual(hydrology.flowAccumulation, [1, 4, 2, 1]);
	assert.deepEqual(hydrology.drainageBasin, [1, 1, 1, 1]);
	assert.deepEqual([...hydrology.ocean], [0, 0, 0, 0]);
	assert.deepEqual(hydrology.lakes, []);
});

test("the same cells always give the same hydrology", () => {
	const row = createRow([-0.2, 0.1, 0.3, 0.05, 0.4, 0.2, 0.5, 0.2, 0.2, 0.2], [0]);

	assert.deepEqual(calculateHydrology(row), calculateHydrology(structuredClone(row)));
});

test("rivers need a minimum upstream area even in tiny worlds", () => {
	const hydrology = calculateHydrology(createRow([-0.2, 0.1, 0.2], [0]));

	assert.deepEqual(hydrology.flowAccumulation, [0, 2, 1]);
	assert.deepEqual(hydrology.hasRiver, [false, false, false]);
});

test("the min-heap pops by priority and breaks ties by id", () => {
	const heap = createMinHeap();
	const random = createSeededRandom(7);
	const entries = [];
	for (let id = 0; id < 200; id++) {
		const priority = Math.floor(random() * 10);
		entries.push({ id, priority });
		heap.push(id, priority);
	}

	assert.equal(heap.size, entries.length);
	const expected = [...entries].sort((a, b) => a.priority - b.priority || a.id - b.id);
	const popped = [];
	while (heap.size > 0) popped.push(heap.pop());
	assert.deepEqual(popped, expected);
});
