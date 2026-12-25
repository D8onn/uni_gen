import assert from "node:assert/strict";
import test from "node:test";
import { createHoverTracker } from "../src/utility/planet/hoverTracker.js";
import { describeHover, placeTooltip } from "../src/ui/hoverDescription.js";
import { describeGroup, followGroup } from "../src/ui/markerGroups.js";
import { createGlobeMap } from "../src/utility/planet/createGlobeMap.js";

// A tracker whose cell under the pointer is the x position divided by 10, and that counts its picks.
function harness() {
	const picks = [];
	const tracker = createHoverTracker({
		pick(x, y) {
			picks.push([x, y]);
			return x < 0 ? null : Math.floor(x / 10);
		},
	});
	return { tracker, picks };
}

test("nothing is shown before the pointer moves, and a move shows the cell under it", () => {
	const { tracker, picks } = harness();
	assert.equal(tracker.flush(), undefined);
	tracker.move(25, 3);
	assert.deepEqual(tracker.flush(), { cellId: 2 });
	assert.deepEqual(picks, [[25, 3]]);
});

test("many moves in a frame cost one pick, of the last position, and a move inside the same cell changes nothing", () => {
	const { tracker, picks } = harness();
	for (let x = 0; x < 100; x++) tracker.move(x, 0);
	assert.deepEqual(tracker.flush(), { cellId: 9 });
	assert.equal(picks.length, 1);
	assert.deepEqual(picks[0], [99, 0]);
	tracker.move(95, 0);
	assert.equal(tracker.flush(), undefined);
	assert.equal(picks.length, 2);
	tracker.move(105, 0);
	assert.deepEqual(tracker.flush(), { cellId: 10 });
	assert.equal(tracker.flush(), undefined);
	assert.equal(picks.length, 3, "a frame without moves picks nothing");
});

test("a pointer off the planet hides the readout", () => {
	const { tracker } = harness();
	tracker.move(5, 0);
	assert.deepEqual(tracker.flush(), { cellId: 0 });
	tracker.move(-1, 0);
	assert.equal(tracker.flush(), null);
	tracker.move(-2, 0);
	assert.equal(tracker.flush(), undefined);
});

test("it hides while a button is down and comes back with the first move after the release", () => {
	const { tracker, picks } = harness();
	tracker.move(15, 0);
	tracker.flush();
	tracker.press();
	assert.equal(tracker.flush(), null);
	tracker.move(55, 0);
	assert.equal(tracker.flush(), undefined, "orbiting");
	tracker.release();
	assert.equal(tracker.flush(), undefined, "released, but the pointer has not moved since");
	tracker.move(56, 0);
	assert.deepEqual(tracker.flush(), { cellId: 5 });
	assert.equal(picks.length, 2, "nothing was picked while hidden");
});

test("it hides while the camera moves, and a camera that keeps gliding keeps it hidden", () => {
	const { tracker } = harness();
	tracker.move(15, 0);
	tracker.flush();
	tracker.cameraMoved();
	assert.equal(tracker.flush(), null);
	for (let frame = 0; frame < 5; frame++) {
		tracker.cameraMoved();
		assert.equal(tracker.flush(), undefined);
	}
	tracker.move(15, 0);
	assert.deepEqual(tracker.flush(), { cellId: 1 }, "the same cell shows again after a hide");
});

test("it stays hidden in draw mode, even when the pointer moves, and returns when drawing ends", () => {
	const { tracker, picks } = harness();
	tracker.move(15, 0);
	tracker.flush();
	tracker.setBlocked(true);
	assert.equal(tracker.flush(), null);
	tracker.move(45, 0);
	assert.equal(tracker.flush(), undefined);
	assert.equal(picks.length, 1);
	tracker.setBlocked(false);
	assert.deepEqual(tracker.flush(), { cellId: 4 });
	tracker.leave();
	assert.equal(tracker.flush(), null, "the pointer left the globe");
});

test("the tooltip sits below and right of the cell centre, flips where it does not fit, and stays on screen", () => {
	const viewport = { width: 1000, height: 700 };
	const size = { width: 160, height: 80 };
	const open = placeTooltip({ x: 300, y: 200 }, size, viewport);
	assert.deepEqual(open, { left: 318, top: 218, corner: { x: 318, y: 218 } });
	const flipped = placeTooltip({ x: 900, y: 650 }, size, viewport);
	assert.deepEqual([flipped.left, flipped.top], [900 - 18 - 160, 650 - 18 - 80]);
	assert.deepEqual(flipped.corner, { x: 882, y: 632 }, "the corner is the one nearest the centre");
	const corner = placeTooltip({ x: 5, y: 5 }, size, viewport);
	assert.deepEqual([corner.left, corner.top], [23, 23]);
	const tiny = placeTooltip({ x: 50, y: 50 }, { width: 400, height: 400 }, { width: 300, height: 300 });
	assert.ok(tiny.left >= 8 && tiny.top >= 8, "never off the top left");
});

const world = createGlobeMap({ poleToPoleCells: 20, seed: 3, radius: 10 });

test("the tooltip names the cell and its biome, its organisms and its conditions", () => {
	const cell = world.cells[5];
	const { title, rows } = describeHover(cell, { producers: 12, consumers: 3, temperature: 0.456, moisture: 0.5, light: 1 });
	assert.equal(title, `Cell 5: ${cell.biome}`);
	assert.deepEqual(rows, [["Producers", "12"], ["Consumers", "3"], ["Temperature", "0.46"], ["Moisture", "0.50"], ["Light", "1.00"]]);
	assert.deepEqual(describeHover(cell, { producers: null, consumers: null, temperature: 0, moisture: 0, light: 0 }).rows[1], ["Consumers", "-"]);
	assert.deepEqual(describeHover(cell, { producers: 0, consumers: 0, temperature: 0, moisture: 0, light: 0 }).rows[0], ["Producers", "0"]);
});

test("a marker's group is described by its organisms, its patch and the cell it stands on", () => {
	const group = { cellId: 4, organisms: 100, cells: [3, 4, 9] };
	const description = describeGroup(group, world);
	assert.equal(description.title, "Marker: 100 producers");
	assert.deepEqual(description.rows, [["Producers", "100"], ["Patch", "3 cells"], ["Marker on", `Cell 4: ${world.cells[4].biome}`]]);
	assert.equal(description.species, null);
	assert.equal(describeGroup({ cellId: 4, organisms: 1, cells: [4] }, world, "consumer").title, "Marker: 1 consumer");
	assert.equal(describeGroup({ cellId: 4, organisms: 1, cells: [4] }, world).rows[1][1], "1 cell");
});

test("a selected group follows the new group that shares the most cells with it, and ends when none does", () => {
	const previous = { cellId: 1, organisms: 100, cells: [1, 2, 3, 4] };
	const a = { cellId: 9, organisms: 100, cells: [8, 9, 4] };
	const b = { cellId: 2, organisms: 100, cells: [2, 3, 20] };
	assert.equal(followGroup(previous, [a, b]), b);
	assert.equal(followGroup(previous, [{ cellId: 7, organisms: 100, cells: [7] }]), null);
	assert.equal(followGroup(previous, []), null);
	const twin = { ...b };
	assert.equal(followGroup(previous, [b, twin]), b, "the first of equals");
});
