import assert from "node:assert/strict";
import test from "node:test";
import { intersectSphere, pickMarkerGroup } from "../src/utility/planet/cellPicking.js";
import { createMarkerAnimator } from "../src/utility/planet/markerAnimation.js";

const RADIUS = 10;

test("a ray meets the sphere on its near side, from outside, and misses when it passes by", () => {
	const hit = intersectSphere([0, 0, 30], [0, 0, -1], RADIUS);
	assert.deepEqual(hit, { point: [0, 0, 10], distance: 20 });
	assert.equal(intersectSphere([0, 10.5, 30], [0, 0, -1], RADIUS), null);
	assert.equal(intersectSphere([0, 0, 30], [0, 0, 1], RADIUS), null, "the sphere is behind the ray");
	const grazing = intersectSphere([9.999, 0, 30], [0, 0, -1], RADIUS);
	assert.ok(grazing !== null && grazing.point[2] > 0 && Math.abs(Math.hypot(...grazing.point) - RADIUS) < 1e-9);
	assert.equal(intersectSphere([0, 0, 0], [0, 0, 1], RADIUS).distance, RADIUS, "from inside, the far side");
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
