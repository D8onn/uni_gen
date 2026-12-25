import assert from "node:assert/strict";
import test from "node:test";
import { createViewController } from "../src/ui/viewController.js";
import { getSunDirection } from "../src/utility/ecology/seasons.js";
import { createGlobeMap } from "../src/utility/planet/createGlobeMap.js";

const world = createGlobeMap({ poleToPoleCells: 20, seed: 3, radius: 10 });
const land = world.cells.filter((cell) => cell.biome !== "Water");

// A planet and client that record what the controller does.
function createHarness() {
	const calls = { markers: [], colors: 0, lastColors: null, trees: [], sun: [] };
	let listener = null;
	const planet = {
		world,
		setCellColors: (colors) => {
			calls.colors += 1;
			calls.lastColors = colors;
		},
		setTreesVisible: (visible) => calls.trees.push(visible),
		setMarkers: (markers, unit) => calls.markers.push({ markers, unit }),
		setMarkersVisible: () => {},
		setSunDirection: (direction) => calls.sun.push(direction),
	};
	const clock = { time: 0 };
	const controller = createViewController({ planet, client: { subscribe: (callback) => (listener = callback) }, now: () => clock.time });
	const infos = [];
	controller.onMarkers((info) => infos.push(info));
	return {
		calls,
		clock,
		infos,
		controller,
		snapshot(tick, organisms, params, running = false, consumers = 0) {
			const count = new Uint32Array(world.cells.length);
			for (let index = 0; index < organisms; index++) count[land[index % land.length].id] += 1;
			const consumerCount = new Int32Array(world.cells.length);
			for (let index = 0; index < consumers; index++) consumerCount[land.at(-1 - (index % land.length)).id] += 1;
			listener({
				type: "snapshot",
				params,
				running,
				summary: { tick, count: organisms },
				species: [{ count: organisms }, { count: consumers }],
				consumerCells: { count: consumerCount },
				maxPerCell: 50,
				conditions: { temperature: new Float32Array(world.cells.length).fill(0.5), light: new Float32Array(world.cells.length).fill(0.5) },
				cells: {
					count,
					waterFill: new Float32Array(world.cells.length).fill(1),
					nutrientFill: new Float32Array(world.cells.length).fill(1),
					region: Int32Array.from(world.cells, (cell) => (cell.biome === "Water" ? -1 : 0)),
				},
			});
			return infos.at(-1);
		},
	};
}

const omitGroups = ({ groups, ...info }) => info;

test("the controller marks each snapshot with one marker per 100 organisms, or per 1000 from 10,000", () => {
	const { snapshot, calls } = createHarness();
	assert.deepEqual(omitGroups(snapshot(0, 300)), { species: "producer", unit: 100, shown: 3, organisms: 300 });
	assert.deepEqual(omitGroups(snapshot(1, 12000)), { species: "producer", unit: 1000, shown: 12, organisms: 12000 });
	assert.equal(calls.markers.at(-1).unit, 1000);
	assert.equal(calls.markers.at(-1).markers.length, 12);
});

test("the large marker stays until the population drops below 8,000 (the hysteresis)", () => {
	const { snapshot } = createHarness();
	snapshot(1, 12000);
	assert.equal(snapshot(2, 9000).unit, 1000);
	assert.equal(snapshot(3, 8000).unit, 1000);
	assert.equal(snapshot(4, 7999).unit, 100);
	assert.equal(snapshot(5, 9000).unit, 100, "and it does not come back until 10,000");
});

test("a run that restarts at tick 0 does not inherit the previous run's marker size", () => {
	const { snapshot } = createHarness();
	assert.equal(snapshot(40, 12000).unit, 1000);
	assert.equal(snapshot(41, 9500).unit, 1000);
	// Reset or Apply: back to tick 0 with 9,500 organisms, which a fresh page would show as small markers.
	assert.deepEqual(omitGroups(snapshot(0, 9500)), { species: "producer", unit: 100, shown: 95, organisms: 9500 });
	assert.equal(snapshot(0, 9500).unit, 100, "repeated snapshots at tick 0 agree");
	assert.equal(snapshot(1, 9500).unit, 100);
});

test("an empty population has no markers", () => {
	const { snapshot, calls } = createHarness();
	assert.deepEqual(omitGroups(snapshot(0, 0)), { species: "producer", unit: 100, shown: 0, organisms: 0 });
	assert.deepEqual(calls.markers.at(-1).markers, []);
});

test("live views recolour on snapshots and trees show only in the biome view", () => {
	const { snapshot, calls, controller } = createHarness();
	snapshot(0, 100);
	const colorsAfterBiome = calls.colors;
	controller.select("density");
	assert.equal(calls.colors, colorsAfterBiome + 1);
	assert.equal(calls.trees.at(-1), false);
	snapshot(1, 100);
	assert.equal(calls.colors, colorsAfterBiome + 2, "a live view is recoloured by each snapshot");
	controller.select("moisture");
	const colorsAfterMoisture = calls.colors;
	snapshot(2, 100);
	assert.equal(calls.colors, colorsAfterMoisture, "a fixed view is not recoloured by snapshots");
	controller.select("biome");
	assert.equal(calls.trees.at(-1), true);
});

test("Temperature and Light follow the snapshots only when there is an axial tilt, and go back to the fixed colours when it ends", () => {
	const { snapshot, calls, controller } = createHarness();
	const tilted = { axialTilt: 23.4, yearDays: 20 };
	for (const view of ["temperature", "light"]) {
		controller.select(view);
		snapshot(0, 100, { axialTilt: 0, yearDays: 20 });
		const fixed = calls.lastColors;
		const before = calls.colors;
		snapshot(3, 100, { axialTilt: 0, yearDays: 20 });
		assert.equal(calls.colors, before, `the ${view} view does not change without a tilt, so snapshots leave it alone`);
		snapshot(4, 100, tilted);
		assert.equal(calls.colors, before + 1, `the ${view} view follows the seasons with a tilt`);
		assert.notDeepEqual(calls.lastColors, fixed, "and it shows the snapshot's conditions");
		snapshot(5, 100, tilted);
		assert.equal(calls.colors, before + 2);
		snapshot(0, 100, { axialTilt: 0, yearDays: 20 });
		assert.equal(calls.colors, before + 3, "an Apply to no tilt recolours once");
		assert.deepEqual(calls.lastColors, fixed);
		snapshot(1, 100, { axialTilt: 0, yearDays: 20 });
		assert.equal(calls.colors, before + 3);
	}
});

test("a Temperature view chosen before the first snapshot is drawn when it arrives, with or without a tilt", () => {
	for (const params of [undefined, { axialTilt: 30, yearDays: 20 }]) {
		const { snapshot, calls, controller } = createHarness();
		controller.select("temperature");
		assert.equal(calls.colors, 0, "there is no snapshot to say whether it follows the seasons yet");
		snapshot(0, 10, params);
		assert.equal(calls.colors, 1);
	}
});

test("Show empty land recolours the empty land of the region view and leaves the biome view alone", () => {
	const { snapshot, calls, controller } = createHarness();
	snapshot(0, 1);
	controller.select("biome");
	const biome = calls.lastColors;
	controller.setShowEmptyLand(true);
	assert.deepEqual(calls.lastColors, biome, "the biome view ignores the option");
	controller.setShowEmptyLand(false);
	controller.select("region");
	const off = calls.lastColors;
	const emptyLand = land.at(-1).id;
	controller.setShowEmptyLand(true);
	const on = calls.lastColors;
	assert.notDeepEqual(Array.from(on.slice(emptyLand * 3, emptyLand * 3 + 3)), Array.from(off.slice(emptyLand * 3, emptyLand * 3 + 3)));
	controller.setShowEmptyLand(false);
	assert.deepEqual(calls.lastColors, off);
});

test("the sun follows each snapshot's tick and the run's tilt and year length", () => {
	const { snapshot, calls } = createHarness();
	const near = (actual, expected) => actual.forEach((value, index) => assert.ok(Math.abs(value - expected[index]) < 1e-9, `${actual} vs ${expected}`));
	snapshot(0, 10);
	near(calls.sun.at(-1), getSunDirection(0, { axialTilt: 0, yearDays: 50 })); // a run without season settings uses the defaults
	const params = { axialTilt: 23.4, yearDays: 20 };
	snapshot(15, 10, params);
	near(calls.sun.at(-1), getSunDirection(15, params));
	snapshot(300, 10, params);
	near(calls.sun.at(-1), getSunDirection(300, params));
	assert.equal(calls.sun.length, 3);
});

test("at a high speed the sun stops turning and holds midday at the season's declination", () => {
	const { snapshot, calls, clock } = createHarness();
	const params = { axialTilt: 23.4, yearDays: 50 };
	// 100 ticks a second, a snapshot every 100 ms, for 5 seconds.
	for (let tick = 0; tick <= 500; tick += 10) {
		clock.time = tick * 10;
		snapshot(tick, 10, params, true);
	}
	const [x, y, z] = calls.sun.at(-1);
	assert.ok(Math.abs(x) < 1e-6 && z > 0.9 && y > 0, `held over +z at the declination of tick 500, not ${[x, y, z]}`);
});

test("the hover data is the latest snapshot's counts and seasonal conditions with the world's moisture, and the groups reach the marker listeners", () => {
	const { snapshot, controller, infos } = createHarness();
	const cell = land[0].id;
	assert.equal(controller.hoverData(cell).producers, null, "no snapshot yet");
	assert.equal(typeof controller.hoverData(cell).temperature, "number");
	snapshot(0, land.length);
	assert.deepEqual(controller.hoverData(cell), { producers: 1, consumers: 0, temperature: 0.5, moisture: world.cells[cell].moisture, light: 0.5 });
	assert.equal(controller.hoverData(world.cells.find((other) => other.biome === "Water").id).producers, 0);
	assert.equal(infos.at(-1).groups.length, infos.at(-1).shown);
});

test("picking consumers moves the density view and the markers to the consumers, and back", () => {
	const { snapshot, calls, controller, infos } = createHarness();
	controller.select("density");
	snapshot(0, 12000, undefined, false, 40);
	const producerColors = calls.lastColors;
	const producerMarkers = calls.markers.at(-1).markers;

	const legend = controller.setSpecies("consumer");
	assert.equal(legend.title, "Organism density");
	assert.deepEqual(omitGroups(infos.at(-1)), { species: "consumer", unit: 100, shown: 1, organisms: 40 }, "the consumers' own marker size");
	assert.notDeepEqual(calls.lastColors, producerColors);
	const consumerCells = new Set(infos.at(-1).groups.flatMap(({ cells }) => cells));
	assert.ok(consumerCells.has(land.at(-1).id) && !consumerCells.has(land[100].id), "the markers stand on the consumers' cells");

	assert.equal(snapshot(1, 12000, undefined, false, 30).organisms, 30, "later snapshots keep the chosen species");
	controller.setSpecies("producer");
	assert.equal(infos.at(-1).organisms, 12000);
	assert.deepEqual(calls.lastColors, producerColors);
	assert.deepEqual(calls.markers.at(-1).markers, producerMarkers);
});

test("a trait view is blank for consumers, which have no traits, and says so", () => {
	const { snapshot, calls, controller } = createHarness();
	snapshot(0, 100, undefined, false, 40);
	controller.setSpecies("consumer");
	for (const view of ["temperatureOptimum", "moistureOptimum"]) {
		assert.match(controller.select(view).note, /no inherited traits/);
		assert.equal(new Set(Array.from({ length: world.cells.length }, (_, id) => calls.lastColors.slice(id * 3, id * 3 + 3).join())).size, 1);
	}
	controller.select("density");
	assert.equal(controller.setSpecies("producer").note, undefined);
});
