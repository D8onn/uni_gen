import assert from "node:assert/strict";
import test from "node:test";
import { createCellFinder, intersectSphere, pickMarkerGroup } from "../src/utility/planet/cellPicking.js";
import { createGlobeMap } from "../src/utility/planet/createGlobeMap.js";
import { createMarkerAnimator } from "../src/utility/planet/markerAnimation.js";
import { createSeededRandom } from "../src/utility/planet/seededRandom.js";

const RADIUS = 10;
const world = createGlobeMap({ poleToPoleCells: 40, seed: 7, radius: RADIUS });
const finder = createCellFinder(world.cells);
const unit = (vector) => vector.map((value) => value / Math.hypot(...vector));
const scale = (vector, factor) => vector.map((value) => value * factor);

// A camera `distance` out along `direction` looking at the planet's centre.
const lookAt = (direction, distance) => ({ origin: scale(unit(direction), distance), direction: scale(unit(direction), -1) });

test("a ray meets the sphere on its near side, from outside, and misses when it passes by", () => {
	const hit = intersectSphere([0, 0, 30], [0, 0, -1], RADIUS);
	assert.deepEqual(hit, { point: [0, 0, 10], distance: 20 });
	assert.equal(intersectSphere([0, 10.5, 30], [0, 0, -1], RADIUS), null);
	assert.equal(intersectSphere([0, 0, 30], [0, 0, 1], RADIUS), null, "the sphere is behind the ray");
	const grazing = intersectSphere([9.999, 0, 30], [0, 0, -1], RADIUS);
	assert.ok(grazing !== null && grazing.point[2] > 0 && Math.abs(Math.hypot(...grazing.point) - RADIUS) < 1e-9);
	assert.equal(intersectSphere([0, 0, 0], [0, 0, 1], RADIUS).distance, RADIUS, "from inside, the far side");
});

test("a ray through any cell's centre picks that cell: the 12 pentagons, both poles and every other cell", () => {
	assert.equal(world.cells.filter((cell) => cell.neighbors.length === 5).length, 12);
	for (const cell of world.cells) {
		const { origin, direction } = lookAt(cell.center, 30);
		assert.equal(finder.pick(origin, direction, RADIUS), cell.id, `cell ${cell.id}`);
	}
	// No cell is centred on a pole: two share the highest latitude, and straight above the pole the lower id wins the tie.
	for (const sign of [1, -1]) {
		const highest = Math.max(...world.cells.map((cell) => cell.center[1] * sign));
		const top = world.cells.filter((cell) => Math.abs(cell.center[1] * sign - highest) < 1e-9).map((cell) => cell.id);
		assert.ok(top.length >= 2);
		const { origin, direction } = lookAt([0, sign, 0], 25);
		assert.equal(finder.pick(origin, direction, RADIUS), top[0]);
		const beside = lookAt([0.001, sign, 0], 25);
		assert.ok(top.includes(finder.pick(beside.origin, beside.direction, RADIUS)));
	}
});

test("between a cell and its neighbour the pick switches halfway, for pentagons too", () => {
	const pentagons = world.cells.filter((cell) => cell.neighbors.length === 5);
	for (const cell of [...pentagons, ...world.cells.slice(0, 40)]) {
		for (const neighbor of cell.neighbors.map((id) => world.cells[id])) {
			const toward = (share) => unit(cell.center.map((value, axis) => value * (1 - share) + neighbor.center[axis] * share));
			assert.equal(finder.nearest(toward(0.4)), cell.id, `cell ${cell.id} towards ${neighbor.id}`);
			assert.equal(finder.nearest(toward(0.6)), neighbor.id, `cell ${cell.id} towards ${neighbor.id}`);
		}
	}
});

test("random rays agree with a plain search for the nearest centre, and rays that miss the planet pick nothing", () => {
	const random = createSeededRandom(5);
	for (let index = 0; index < 300; index++) {
		const { origin, direction } = lookAt([random() - 0.5, random() - 0.5, random() - 0.5], 20 + random() * 60);
		const hit = intersectSphere(origin, direction, RADIUS);
		const expected = world.cells.reduce((best, cell) => {
			const distance = Math.hypot(...cell.center.map((value, axis) => value * RADIUS - hit.point[axis]));
			return distance < best.distance ? { id: cell.id, distance } : best;
		}, { id: -1, distance: Infinity }).id;
		assert.equal(finder.pick(origin, direction, RADIUS), expected);
	}
	assert.equal(finder.pick([0, 30, 30], [0, 0, -1], RADIUS), null);
});

// Markers as the planet hands them to the picker: a marker on a unit direction at a height, with its group.
const marker = (direction, group, radius = 0.5, height = 11) => ({ direction, height, radius, group });

test("a ray at a marker gets that marker's group, and the nearer marker when two line up", () => {
	const near = { cellId: 1, organisms: 100, cells: [1, 2] };
	const far = { cellId: 5, organisms: 100, cells: [5] };
	const markers = [marker([0, 0, -1], far, 0.5, 11), marker([0, 0, 1], near, 0.5, 11), marker([1, 0, 0], { cellId: 9, organisms: 7, cells: [9] })];
	assert.equal(pickMarkerGroup(markers, [0, 0, 40], [0, 0, -1]), near);
	assert.equal(pickMarkerGroup(markers, [0.4, 0, 40], [0, 0, -1]), near, "inside the marker's radius");
	assert.equal(pickMarkerGroup(markers, [0.6, 0, 40], [0, 0, -1]), null, "just outside it");
	assert.equal(pickMarkerGroup(markers, [0, 0, -40], [0, 0, 1]), far);
});

test("the terrain hides a marker behind it, but not one in front of it, at the edge of the globe too", () => {
	const group = { cellId: 1, organisms: 100, cells: [1] };
	const behind = [marker([0, 0, -1], group)]; // on the far side
	assert.equal(pickMarkerGroup(behind, [0, 0, 40], [0, 0, -1], 30), null, "the terrain is hit 30 units out");
	assert.equal(pickMarkerGroup(behind, [0, 0, 40], [0, 0, -1]), group, "without terrain in the way it can be picked");
	// A marker standing over the limb: the ray from the camera grazes the planet past it (no terrain hit) or hits it only beyond the marker.
	const limb = [marker([1, 0, 0], group, 0.5, 11)];
	const camera = [11, 0, 40];
	assert.equal(pickMarkerGroup(limb, camera, [0, 0, -1], Infinity), group);
	assert.equal(pickMarkerGroup(limb, [10.5, 0, 40], [0, 0, -1], 40 - Math.sqrt(100 - 10.5 ** 2)), null, "this ray reaches the terrain first");
});

test("the markers the animator draws stand for their groups: a shrinking marker stands for none", () => {
	const animator = createMarkerAnimator({ vanishRadius: 0.001 });
	const left = { cellId: 1, organisms: 100, cells: [1] };
	const right = { cellId: 2, organisms: 100, cells: [2] };
	const target = (direction, group) => ({ direction, height: 11, radius: 0.5, group });
	animator.set([target([-1, 0, 0], left), target([1, 0, 0], right)]);
	animator.step(10);
	const drawn = () => animator.markers.map(({ direction, height, radius, target: { group } }) => ({ direction, height, radius, group }));
	assert.equal(pickMarkerGroup(drawn(), [-40, 0, 0], [1, 0, 0]), left);
	assert.equal(pickMarkerGroup(drawn(), [40, 0, 0], [-1, 0, 0]), right);
	animator.set([target([1, 0, 0], right)]); // the left marker is no longer needed and shrinks into the right one
	const live = animator.markers.filter(({ dying }) => !dying);
	assert.equal(live.length, 1);
	assert.equal(live[0].target.group, right);
	assert.ok(animator.markers.find(({ dying }) => dying).target.group === undefined);
});

test("picking a cell costs microseconds, not the milliseconds of a terrain raycast", () => {
	const random = createSeededRandom(11);
	const rays = Array.from({ length: 2000 }, () => lookAt([random() - 0.5, random() - 0.5, random() - 0.5], 30));
	const costs = rays.map(({ origin, direction }) => {
		const start = performance.now();
		finder.pick(origin, direction, RADIUS);
		return performance.now() - start;
	}).sort((a, b) => a - b);
	assert.ok(costs[Math.floor(costs.length / 2)] < 1, `median ${costs[Math.floor(costs.length / 2)]} ms`);
});
