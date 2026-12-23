import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createSimulation } from "../src/utility/ecology/simulation.js";

// A version 2 run file with consumers, saved by main before consumers moved (d42115b), with the world it was made on and what that run held at tick 237; see `test/fixtures/generate-run-v2.mjs`.
const fixture = JSON.parse(readFileSync(new URL("./fixtures/run-v2.json", import.meta.url), "utf8"));

// The same digest the generator took: everything the run holds except `params`, with what later versions added (the two movement settings, the consumer history series, the snapshot's `consumerCells`) taken out.
function digest(simulation) {
	const { params: _snapshotParams, consumerCells: _consumerCells, ...snapshot } = simulation.snapshot();
	const { start, columns } = simulation.historySince(0);
	const { consumerBirths: _births, consumerDeaths: _deaths, consumerEnergy: _energy, ...history } = columns;
	const { params: _fileParams, ...file } = simulation.exportRun();
	const { moveChance: _moveChance, moveCost: _moveCost, ...consumer } = file.effective.species[1];
	const { consumerBirths: _fileBirths, consumerDeaths: _fileDeaths, consumerEnergy: _fileEnergy, ...fileHistory } = file.history;
	const asVersion2 = { ...file, version: 2, history: fileHistory, effective: { ...file.effective, species: [file.effective.species[0], consumer] } };
	const text = JSON.stringify({ snapshot, cells: fixture.landCells.map((id) => simulation.inspectCell(id)), history: { start, columns: history }, file: asVersion2 }, (_key, value) => (ArrayBuffer.isView(value) ? Array.from(value) : value));
	return createHash("sha256").update(text).digest("hex");
}

function load(text) {
	const simulation = createSimulation();
	simulation.setWorld(structuredClone(fixture.world));
	simulation.importRun(text);
	return simulation;
}

test("a version 2 run file saved on main loads with movement off and replays identically", () => {
	const saved = JSON.parse(fixture.run);
	assert.equal(saved.version, 2);
	assert.ok(fixture.expected.consumerBirths > 0 && fixture.expected.consumers > 0, "a run whose consumers live and breed");

	const simulation = load(fixture.run);
	const file = simulation.exportRun();
	assert.equal(file.version, 4);
	assert.equal(file.effective.species[1].moveChance, 0);
	assert.equal(file.effective.species[1].moveCost, 0.02);
	assert.equal(simulation.snapshot().params.consumerMove, 0, "so the panel and URL say the run's consumers stay put");
	assert.equal(digest(simulation), fixture.expected.atSave, "the state right after loading");
	simulation.step(100);
	assert.equal(simulation.snapshot().summary.tick, fixture.expected.tick);
	assert.equal(digest(simulation), fixture.expected.afterSave, "100 ticks later");

	// Saved again in the current version it still means the same run, and Reset keeps movement off.
	const again = load(JSON.stringify(load(fixture.run).exportRun()));
	again.step(100);
	assert.equal(digest(again), fixture.expected.afterSave);
	again.reset();
	assert.equal(again.exportRun().effective.species[1].moveChance, 0);
});

test("a version 3 file without the movement settings is rejected, not filled from the defaults", () => {
	const file = load(fixture.run).exportRun();
	delete file.effective.species[1].moveChance;
	assert.throws(() => load(JSON.stringify(file)), /effective settings are incomplete/);
});
