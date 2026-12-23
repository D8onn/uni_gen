import assert from "node:assert/strict";
import test from "node:test";
import { createSimulation } from "../src/utility/ecology/simulation.js";
import { createSimulationController } from "../src/utility/ecology/simulationController.js";
import { extractSimulationInput } from "../src/utility/ecology/simulationInput.js";
import { applyIncrement, createHistory, HISTORY_COLUMNS, HISTORY_INTERVAL, historyLength, historyToCsv } from "../src/utility/ecology/runHistory.js";
import { createGlobeMap } from "../src/utility/planet/createGlobeMap.js";

const PARAMS = { seed: 7, founders: 60, producerPreset: "evolving", dispersal: 0.2, speed: 10 };
const input = structuredClone(extractSimulationInput(createGlobeMap({ poleToPoleCells: 20, seed: PARAMS.seed })));

function createLoadedSimulation(params = PARAMS) {
	const simulation = createSimulation();
	simulation.setWorld(input);
	simulation.configure(params);
	return simulation;
}

// What the panel's stats report for the current tick: `getPopulationSummary` and `getGroupDivergence` through a snapshot.
function reported({ summary, species, groups }) {
	const sum = (values) => Object.values(values).reduce((total, value) => total + value, 0);
	return {
		tick: summary.tick,
		count: summary.count,
		temperatureOptimum: summary.traits?.temperatureOptimum.mean ?? null,
		moistureOptimum: summary.traits?.moistureOptimum.mean ?? null,
		births: summary.totals.births,
		deaths: sum(summary.totals.deaths),
		temperatureDivergence: groups.divergence?.temperatureOptimum.betweenShare ?? null,
		moistureDivergence: groups.divergence?.moistureOptimum.betweenShare ?? null,
		consumers: species[1].count,
		consumerBirths: species[1].totals.births,
		consumerDeaths: sum(species[1].totals.deaths),
		consumerEnergy: species[1].count === 0 ? null : species[1].totalEnergy / species[1].count,
	};
}
function rowOf(columns, index) {
	return Object.fromEntries(HISTORY_COLUMNS.map((column) => [column, columns[column][index]]));
}

test("the history holds tick 0 and then a sample every 10 ticks that equals the reported summary and divergence at that tick", () => {
	const simulation = createLoadedSimulation();
	const expected = [reported(simulation.snapshot())];
	for (let tick = 1; tick <= 200; tick++) {
		simulation.step(1);
		if (tick % HISTORY_INTERVAL === 0) expected.push(reported(simulation.snapshot()));
	}
	const { start, columns } = simulation.historySince(0);
	assert.equal(start, 0);
	assert.equal(columns.tick.length, 21);
	assert.deepEqual(columns.tick, Array.from({ length: 21 }, (_, index) => index * HISTORY_INTERVAL));
	expected.forEach((row, index) => assert.deepEqual(rowOf(columns, index), row, `sample ${index}`));
	assert.ok(columns.births.at(-1) > 0 && columns.deaths.at(-1) > 0);
	assert.ok(columns.temperatureOptimum.some((mean) => mean !== 0.5), "the evolving traits drift");
});

test("the sampled ticks do not depend on how the run is stepped", () => {
	const whole = createLoadedSimulation();
	whole.step(95);
	const pieces = createLoadedSimulation();
	for (const ticks of [3, 17, 1, 40, 34]) pieces.step(ticks);
	assert.equal(historyLength(whole.historySince(0).columns), 10);
	assert.deepEqual(pieces.historySince(0), whole.historySince(0));
});

test("an empty population is sampled with a count of 0 and no means or divergence", () => {
	const simulation = createLoadedSimulation({ ...PARAMS, founders: 0 });
	simulation.step(20);
	const { columns } = simulation.historySince(0);
	assert.deepEqual(columns.count, [0, 0, 0]);
	for (const column of ["temperatureOptimum", "moistureOptimum", "temperatureDivergence", "moistureDivergence"]) assert.deepEqual(columns[column], [null, null, null]);
});

test("a sample is recorded on a tick where a stop condition fires, and a stop change keeps the history", () => {
	const simulation = createLoadedSimulation({ ...PARAMS, stop: "tick", stopAt: 30 });
	assert.deepEqual(simulation.step(50), { reason: "tick", tick: 30 });
	assert.deepEqual(simulation.historySince(0).columns.tick, [0, 10, 20, 30]);
	simulation.setStop("tick", 100);
	assert.equal(simulation.step(10), null);
	assert.deepEqual(simulation.historySince(0).columns.tick, [0, 10, 20, 30, 40]);
});

test("historySince returns only the samples from an index on", () => {
	const simulation = createLoadedSimulation();
	simulation.step(40);
	const all = simulation.historySince(0);
	const rest = simulation.historySince(3);
	assert.equal(rest.start, 3);
	for (const column of HISTORY_COLUMNS) assert.deepEqual(rest.columns[column], all.columns[column].slice(3));
	assert.deepEqual(simulation.historySince(5).columns.tick, []);
});

test("Reset and configure start the history over at tick 0", () => {
	const simulation = createLoadedSimulation();
	simulation.step(50);
	simulation.reset();
	assert.deepEqual(simulation.historySince(0).columns.tick, [0]);
	simulation.step(25);
	simulation.configure({ ...PARAMS, founders: 80 });
	assert.deepEqual(simulation.historySince(0).columns.tick, [0]);
	assert.equal(simulation.historySince(0).columns.count[0], 80);
});

test("a configure the simulation rejects keeps the history", () => {
	const simulation = createLoadedSimulation();
	simulation.step(30);
	const before = simulation.historySince(0);
	assert.throws(() => simulation.configure({ ...PARAMS, founders: 100000 }), RangeError); // valid settings that do not fit the world
	assert.throws(() => simulation.configure({ ...PARAMS, founders: -1 }), RangeError);
	assert.deepEqual(simulation.historySince(0), before);
});

// A controller with a manual clock; `advance` runs the scheduled loop iteration after moving time forward.
function createHarness() {
	let time = 0;
	let pending = null;
	const messages = [];
	const controller = createSimulationController({
		post: (message) => messages.push(message),
		now: () => time,
		schedule: (callback) => (pending = callback),
		cancel: () => (pending = null),
	});
	controller.handle({ type: "world", input });
	return {
		controller,
		messages,
		snapshots: () => messages.filter((message) => message.type === "snapshot"),
		advance(ms) {
			time += ms;
			const callback = pending;
			pending = null;
			callback?.();
		},
	};
}

test("each snapshot carries only the samples the page has not received, and the page loses none", () => {
	const harness = createHarness();
	const page = createHistory();
	harness.controller.handle({ type: "configure", params: { ...PARAMS, speed: 200 } });
	harness.controller.handle({ type: "play" });
	for (let step = 0; step < 40; step++) harness.advance(120);
	harness.controller.handle({ type: "pause" });
	harness.controller.handle({ type: "step", ticks: 13 });
	const snapshots = harness.snapshots();
	assert.ok(snapshots.length > 10);
	let received = 0;
	for (const { history } of snapshots) {
		assert.equal(history.start, received, "an increment starts where the previous one ended");
		received += history.columns.tick.length;
		applyIncrement(page, history);
	}
	const simulation = createLoadedSimulation({ ...PARAMS, speed: 200 });
	simulation.step(snapshots.at(-1).summary.tick);
	assert.deepEqual(page, simulation.historySince(0).columns);
	assert.equal(page.tick.length, Math.floor(snapshots.at(-1).summary.tick / HISTORY_INTERVAL) + 1);
	assert.ok(snapshots.some(({ history }) => history.columns.tick.length === 0), "a snapshot with nothing new carries no samples");
});

test("Reset, Apply, and a new world clear the history, but a rejected configure and a stop change do not", () => {
	const harness = createHarness();
	const { controller } = harness;
	const latest = () => harness.snapshots().at(-1).history;
	controller.handle({ type: "configure", params: PARAMS });
	assert.deepEqual([latest().start, latest().columns.tick], [0, [0]]);
	controller.handle({ type: "step", ticks: 30 });
	assert.deepEqual([latest().start, latest().columns.tick], [1, [10, 20, 30]]);

	controller.handle({ type: "configure", params: { ...PARAMS, founders: 100000 }, requestId: 4 });
	assert.match(harness.messages.findLast((message) => message.type === "error").message, /./);
	assert.deepEqual([latest().start, latest().columns.tick], [4, []], "a rejected configure keeps the history and sends nothing again");

	controller.handle({ type: "stopWhen", stop: "tick", stopAt: 500, requestId: 5 });
	assert.deepEqual([latest().start, latest().columns.tick], [4, []]);

	controller.handle({ type: "reset" });
	assert.deepEqual([latest().start, latest().columns.tick], [0, [0]]);
	controller.handle({ type: "step", ticks: 10 });
	controller.handle({ type: "configure", params: { ...PARAMS, founders: 70 } });
	assert.deepEqual([latest().start, latest().columns.tick], [0, [0]]);
	assert.equal(latest().columns.count[0], 70);

	controller.handle({ type: "step", ticks: 10 });
	controller.handle({ type: "world", input });
	controller.handle({ type: "configure", params: PARAMS });
	assert.deepEqual([latest().start, latest().columns.tick], [0, [0]]);
});

test("a page replaying or restarting an increment keeps exactly the worker's history", () => {
	const page = createHistory();
	const simulation = createLoadedSimulation();
	simulation.step(30);
	const first = simulation.historySince(0);
	applyIncrement(page, first);
	applyIncrement(page, first);
	assert.deepEqual(page, first.columns);
	simulation.step(20);
	applyIncrement(page, simulation.historySince(historyLength(page)));
	assert.deepEqual(page, simulation.historySince(0).columns);
	simulation.reset();
	applyIncrement(page, simulation.historySince(0));
	assert.deepEqual(page.tick, [0]);
	assert.throws(() => applyIncrement(page, { start: 3, columns: simulation.historySince(0).columns }), /starts at sample 3, but 1 samples are held/);
	assert.throws(() => applyIncrement(page, { start: -1, columns: simulation.historySince(0).columns }), RangeError);
});

test("CSV has a header, one row per sample, and an empty value for a null", () => {
	assert.equal(historyToCsv(createHistory()), "tick,count,temperatureOptimum,moistureOptimum,births,deaths,temperatureDivergence,moistureDivergence,consumers,consumerBirths,consumerDeaths,consumerEnergy\n");
	const history = createHistory();
	applyIncrement(history, {
		start: 0,
		columns: {
			tick: [0, 10],
			count: [60, 0],
			temperatureOptimum: [0.5, null],
			moistureOptimum: [0.5, null],
			births: [0, 12],
			deaths: [0, 72],
			temperatureDivergence: [null, null],
			moistureDivergence: [null, 0.125],
			consumers: [20, 4],
			consumerBirths: [0, 3],
			consumerDeaths: [0, null],
			consumerEnergy: [0.5, null],
		},
	});
	assert.equal(
		historyToCsv(history),
		"tick,count,temperatureOptimum,moistureOptimum,births,deaths,temperatureDivergence,moistureDivergence,consumers,consumerBirths,consumerDeaths,consumerEnergy\n0,60,0.5,0.5,0,0,,,20,0,0,0.5\n10,0,,,12,72,,0.125,4,3,,\n"
	);
});

test("the consumer series is the consumers alive at each sample, and zero in a run without consumers", () => {
	const none = createLoadedSimulation();
	none.step(60);
	assert.deepEqual(none.historySince(0).columns.consumers, [0, 0, 0, 0, 0, 0, 0]);
	const simulation = createLoadedSimulation({ ...PARAMS, founders: 300, consumers: 40 });
	const expected = [simulation.snapshot().species[1].count];
	for (let tick = 1; tick <= 60; tick++) {
		simulation.step(1);
		if (tick % HISTORY_INTERVAL === 0) expected.push(simulation.snapshot().species[1].count);
	}
	assert.equal(expected[0], 40);
	assert.deepEqual(simulation.historySince(0).columns.consumers, expected);
});

test("the consumer births, deaths and mean energy series follow the consumers", () => {
	const simulation = createLoadedSimulation({ ...PARAMS, founders: 300, consumers: 40, consumerGrazing: 0.05 });
	const expected = [reported(simulation.snapshot())];
	for (let tick = 1; tick <= 100; tick++) {
		simulation.step(1);
		if (tick % HISTORY_INTERVAL === 0) expected.push(reported(simulation.snapshot()));
	}
	const { columns } = simulation.historySince(0);
	expected.forEach((row, index) => assert.deepEqual(rowOf(columns, index), row, `sample ${index}`));
	assert.ok(columns.consumerDeaths.at(-1) > 0 && columns.consumerEnergy[0] > 0);
});

test("the CSV of a real run parses back to the same series", () => {
	const simulation = createLoadedSimulation();
	simulation.step(60);
	const { columns } = simulation.historySince(0);
	const [header, ...rows] = historyToCsv(columns).trimEnd().split("\n");
	assert.deepEqual(header.split(","), HISTORY_COLUMNS);
	assert.equal(rows.length, 7);
	const parsed = rows.map((row) => row.split(",").map((value) => (value === "" ? null : Number(value))));
	parsed.forEach((values, index) => assert.deepEqual(values, HISTORY_COLUMNS.map((column) => columns[column][index])));
});
