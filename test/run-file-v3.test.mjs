import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createSimulation } from "../src/utility/ecology/simulation.js";

// A version 3 run file with moving consumers, saved before the consumer history series (4c0af23), with the world it was made on and what that run held at tick 237; see `test/fixtures/generate-run-v3.mjs`.
const fixture = JSON.parse(readFileSync(new URL("./fixtures/run-v3.json", import.meta.url), "utf8"));
const ADDED = ["consumerBirths", "consumerDeaths", "consumerEnergy"];

const without = (columns) => Object.fromEntries(Object.entries(columns).filter(([name]) => !ADDED.includes(name)));

// The same digest the generator took: everything the run holds except `params`, with what version 4 added taken out.
function digest(simulation) {
	const { params: _snapshotParams, consumerCells: _consumerCells, ...snapshot } = simulation.snapshot();
	const { params: _fileParams, ...file } = simulation.exportRun();
	const { start, columns } = simulation.historySince(0);
	const asVersion3 = { ...file, version: 3, history: without(file.history) };
	const text = JSON.stringify({ snapshot, cells: fixture.landCells.map((id) => simulation.inspectCell(id)), history: { start, columns: without(columns) }, file: asVersion3 }, (_key, value) => (ArrayBuffer.isView(value) ? Array.from(value) : value));
	return createHash("sha256").update(text).digest("hex");
}

function load(text) {
	const simulation = createSimulation();
	simulation.setWorld(structuredClone(fixture.world));
	simulation.importRun(text);
	return simulation;
}

test("a version 3 run file replays identically, and the series it did not record are null rather than made up", () => {
	assert.equal(JSON.parse(fixture.run).version, 3);
	const simulation = load(fixture.run);
	assert.equal(digest(simulation), fixture.expected.atSave, "the state right after loading");
	const saved = simulation.historySince(0).columns;
	for (const column of ADDED) assert.deepEqual(saved[column], saved.tick.map(() => null), column);

	simulation.step(100);
	assert.equal(digest(simulation), fixture.expected.afterSave, "100 ticks later");
	const { columns } = simulation.historySince(saved.tick.length);
	for (const column of ADDED) assert.ok(columns[column].every((value) => value !== null), `${column} is recorded from then on`);
	assert.ok(columns.consumerBirths.at(-1) > 0, "the totals are the run's since tick 0, which the file holds");

	// Saved again as version 4, the gaps and the recorded values both survive.
	const file = simulation.exportRun();
	assert.equal(file.version, 4);
	assert.deepEqual(load(JSON.stringify(file)).historySince(0).columns, simulation.historySince(0).columns);
});
