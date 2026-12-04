import assert from "node:assert/strict";
import test from "node:test";
import { createSimulation } from "../src/utility/ecology/simulation.js";
import { createSimulationController } from "../src/utility/ecology/simulationController.js";
import { extractSimulationInput } from "../src/utility/ecology/simulationInput.js";
import { parseSimulationParams } from "../src/utility/ecology/simulationParams.js";
import { formatStart } from "../src/utility/ecology/startArea.js";
import { createGlobeMap } from "../src/utility/planet/createGlobeMap.js";
import { isWaterBiome } from "../src/utility/planet/biomes.js";

const SEED = 7;
const world = createGlobeMap({ poleToPoleCells: 30, seed: SEED });
const input = extractSimulationInput(world);
const land = world.cells.filter((cell) => !isWaterBiome(cell.biome)).map((cell) => cell.id);
const water = world.cells.find((cell) => isWaterBiome(cell.biome)).id;
const PARAMS = { seed: SEED, founders: 100, producerPreset: "evolving", dispersal: 0.2, speed: 10 };
const AREA = land.slice(20, 30);
const withStart = (ids, params = PARAMS) => ({ ...params, start: formatStart(ids) });

function simulate(params) {
	const simulation = createSimulation();
	simulation.setWorld(structuredClone(input));
	simulation.configure(params);
	return simulation;
}

const cellsWithOrganisms = (simulation) => Array.from(simulation.snapshot().cells.count).flatMap((count, id) => (count > 0 ? [id] : []));

test("founders start only in the start area, and the same URL reproduces the run tick for tick", () => {
	const params = parseSimulationParams(`?seed=${SEED}&founders=100&dispersal=0.2&start=${formatStart(AREA)}`);
	const [a, b] = [simulate(params), simulate(params)];
	assert.ok(cellsWithOrganisms(a).every((id) => AREA.includes(id)));
	assert.equal(a.snapshot().summary.count, 100);
	for (let tick = 0; tick < 60; tick++) {
		a.step(1);
		b.step(1);
		assert.deepEqual(a.snapshot(), b.snapshot(), `tick ${tick + 1}`);
	}
	assert.notDeepEqual(cellsWithOrganisms(simulate(PARAMS)), cellsWithOrganisms(simulate(params)));
});

test("a start of all land cells runs exactly like the default start", () => {
	const [placed, standard] = [simulate(withStart(land)), simulate(PARAMS)];
	for (let tick = 0; tick < 80; tick++) {
		placed.step(1);
		standard.step(1);
	}
	const strip = ({ params, ...snapshot }) => snapshot;
	assert.deepEqual(strip(placed.snapshot()), strip(standard.snapshot()));
});

test("the simulation rejects a water cell, an id off the globe, and an area too small, and the run stays as it was", () => {
	const simulation = simulate(withStart(AREA));
	simulation.step(25);
	const before = simulation.snapshot();
	const cases = [
		[withStart([land[0], water]), new RegExp(`^Start cell ${water} is water; founders can only start on land\\.$`)],
		[{ ...PARAMS, start: `cells:${land[0]},${world.cells.length}` }, new RegExp(`^Start cell ${world.cells.length} is not on the globe \\(cells 0 to ${world.cells.length - 1}\\)\\.$`)],
		[{ ...PARAMS, start: `cells:${world.cells.length}-4294967295` }, new RegExp(`Start cell ${world.cells.length} is not on the globe`)],
		[{ ...PARAMS, start: "cells:99999999" }, /Start cell 99999999 is not on the globe/],
		[withStart(land.slice(0, 1)), /^initialCount must be an integer from 0 to 50 \(the start area has 1 cells of at most 50/],
	];
	for (const [params, pattern] of cases) {
		assert.throws(() => simulation.configure(params), (error) => error instanceof RangeError && pattern.test(error.message), params.start);
		assert.deepEqual(simulation.snapshot(), before, `${params.start} left the run as it was`);
	}
	simulation.step(1);
	assert.equal(simulation.snapshot().summary.tick, 26);
});

test("Reset restarts from the same start area", () => {
	const simulation = simulate(withStart(AREA));
	const first = simulation.snapshot();
	simulation.step(30);
	simulation.reset();
	assert.deepEqual(simulation.snapshot(), first);
});

test("the worker answers a rejected start with an error carrying the Apply's request id, keeps running the old area, and accepts a good one", () => {
	const messages = [];
	const controller = createSimulationController({ post: (message) => messages.push(message), now: () => 0, schedule: () => null, cancel: () => {} });
	const last = (type) => messages.findLast((message) => message.type === type);
	controller.handle({ type: "world", input: structuredClone(input) });
	controller.handle({ type: "configure", params: withStart(AREA), requestId: 1 });
	assert.equal(last("snapshot").appliedRequest, 1);
	controller.handle({ type: "step", ticks: 5 });
	controller.handle({ type: "configure", params: withStart([land[0], water]), requestId: 2 });
	assert.equal(last("error").requestId, 2);
	assert.match(last("error").message, /is water/);
	assert.equal(last("snapshot").appliedRequest, 1);
	assert.equal(last("snapshot").params.start, formatStart(AREA));
	assert.equal(last("snapshot").summary.tick, 5);
	controller.handle({ type: "configure", params: withStart(land.slice(0, 1)), requestId: 3 });
	assert.match(last("error").message, /start area has 1 cells/);
	controller.handle({ type: "configure", params: withStart(land.slice(0, 5)), requestId: 4 });
	assert.equal(last("snapshot").appliedRequest, 4);
	assert.equal(last("snapshot").params.start, formatStart(land.slice(0, 5)));
	assert.equal(last("snapshot").summary.tick, 0);
});
