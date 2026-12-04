import assert from "node:assert/strict";
import test from "node:test";
import { createStartDraft, MAX_RINGS, pathBetween, ringCells } from "../src/ui/startAreaDraft.js";
import { createGlobeMap } from "../src/utility/planet/createGlobeMap.js";
import { isWaterBiome } from "../src/utility/planet/biomes.js";

const world = createGlobeMap({ poleToPoleCells: 40, seed: 3 });
const isLand = (id) => !isWaterBiome(world.cells[id].biome);
// A hexagon with no pentagon within 3 rings, where the rings have their full 6, 12, and 18 cells.
const hexagon = world.cells.find((cell) => ringCells(world, cell.id, 3).size === 37).id;
const pentagon = world.cells.find((cell) => cell.neighbors.length === 5).id;
const landCell = world.cells.find((cell) => isLand(cell.id) && cell.neighbors.length === 6 && cell.neighbors.every(isLand)).id;

// Great-circle distance between two cell centres, in cell-widths (the mean neighbour spacing).
function distance(a, b) {
	const [ax, ay, az] = world.cells[a].center;
	const [bx, by, bz] = world.cells[b].center;
	return Math.acos(Math.min(1, ax * bx + ay * by + az * bz));
}
const spacing = distance(hexagon, world.cells[hexagon].neighbors[0]);

test("a brush covers the cell and 1, 2, or 3 rings of neighbours", () => {
	assert.deepEqual([...ringCells(world, hexagon, 0)], [hexagon]);
	assert.deepEqual([...ringCells(world, hexagon, 1)].sort((a, b) => a - b), [hexagon, ...world.cells[hexagon].neighbors].sort((a, b) => a - b));
	assert.equal(ringCells(world, hexagon, 1).size, 7);
	assert.equal(ringCells(world, pentagon, 1).size, 6);
	assert.equal(ringCells(world, hexagon, 2).size, 19);
	assert.equal(ringCells(world, hexagon, 3).size, 37);
	for (const id of ringCells(world, hexagon, 3)) assert.ok(distance(hexagon, id) < 3.6 * spacing);
});

test("the path between two cells is connected, starts and ends on them, and leaves no gap on a long fast drag", () => {
	for (const [from, to] of [[landCell, landCell], [0, world.cells.length - 1], [hexagon, world.cells[hexagon].neighbors[0]], [5, Math.floor(world.cells.length / 2)], [100, world.cells.length - 100]]) {
		const path = pathBetween(world, from, to);
		assert.equal(path[0], from);
		assert.equal(path.at(-1), to);
		path.slice(1).forEach((id, index) => assert.ok(world.cells[path[index]].neighbors.includes(id), `${path[index]} -> ${id} are neighbours`));
		assert.ok(path.length <= distance(from, to) / spacing * 1.5 + 2, `path of ${path.length} cells from ${from} to ${to} is near the shortest`);
	}
});

test("painting adds only land cells, erasing removes cells, and a stroke with a brush of 1 cell paints exactly the cells it passes", () => {
	const draft = createStartDraft(world);
	assert.equal(draft.begin(landCell, { rings: 1 }), true);
	assert.deepEqual([...draft.cells].sort((a, b) => a - b), [landCell, ...world.cells[landCell].neighbors].sort((a, b) => a - b));
	assert.equal(draft.begin(landCell, { rings: 1 }), false, "painting the same cells again changes nothing");
	draft.end();
	draft.begin(landCell, { erase: true, rings: 0 });
	assert.equal(draft.cells.has(landCell), false);
	assert.equal(draft.cells.size, 6);
	draft.end();
	const coast = world.cells.find((cell) => !isLand(cell.id) && cell.neighbors.some(isLand)).id;
	draft.set([]);
	draft.begin(coast, { rings: 3 });
	draft.end();
	assert.ok(draft.cells.size > 0 && [...draft.cells].every(isLand), "a brush over water paints only the land it covers");
	const one = createStartDraft(world);
	const target = world.cells[landCell].neighbors[0];
	one.begin(landCell, { rings: 0 });
	one.extend(target);
	assert.deepEqual([...one.cells].sort((a, b) => a - b), [landCell, target].sort((a, b) => a - b));
});

test("a drag fills the gap between two distant pointer positions", () => {
	const land = world.cells.filter((cell) => isLand(cell.id));
	const [from, to] = [land[0].id, land[Math.floor(land.length / 2)].id];
	const draft = createStartDraft(world);
	draft.begin(from, { rings: 0 });
	draft.extend(to); // the pointer jumped
	draft.end();
	const painted = pathBetween(world, from, to).filter(isLand);
	assert.ok(painted.length > 5);
	for (const id of painted) assert.ok(draft.cells.has(id));
	assert.ok(draft.cells.size === painted.length, "a brush of 1 cell paints only the path's land cells");
});

test("whether a drag erases is decided where it begins, and leaving the globe breaks the chain without erasing or painting", () => {
	const draft = createStartDraft(world);
	const [a, b] = world.cells[landCell].neighbors.filter(isLand);
	draft.set([landCell, a, b]);
	draft.begin(landCell, { erase: true, rings: 0 });
	assert.equal(draft.extend(a), true);
	assert.equal(draft.extend(null), false);
	assert.equal(draft.extend(b), true, "after a miss the drag carries on erasing from the new cell");
	draft.end();
	assert.equal(draft.cells.size, 0);
	assert.equal(draft.extend(a), false, "a move with no drag in progress does nothing");
	assert.equal(draft.begin(null), false);
	draft.end();
	assert.equal(draft.drawing, false);
});

test("the brush radius is limited to 3 rings, and set replaces the area", () => {
	const draft = createStartDraft(world);
	draft.begin(hexagon, { rings: 9 });
	draft.end();
	assert.equal(MAX_RINGS, 3);
	assert.ok(draft.cells.size <= 37);
	draft.set([1, 2, 3]);
	assert.deepEqual([...draft.cells], [1, 2, 3]);
});
