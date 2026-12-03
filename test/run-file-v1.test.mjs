import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { RUN_VERSION } from "../src/utility/ecology/runFile.js";
import { createSimulation } from "../src/utility/ecology/simulation.js";

// A version 1 run file saved by main before UNI-36 (the community model and the producerPreset rename), with the world it was made on and what that run held at tick 237;
// see `test/fixtures/generate-run-v1.mjs`. The file's params still call the preset `species`.
const fixture = JSON.parse(readFileSync(new URL("./fixtures/run-v1.json", import.meta.url), "utf8"));

// The same digest the generator took: everything the run holds except `params`, which names the preset differently now.
function digest(simulation) {
	const { params: _snapshotParams, ...snapshot } = simulation.snapshot();
	const { params: _fileParams, ...file } = simulation.exportRun();
	const text = JSON.stringify({ snapshot, cells: fixture.landCells.map((id) => simulation.inspectCell(id)), history: simulation.historySince(0), file }, (_key, value) => (ArrayBuffer.isView(value) ? Array.from(value) : value));
	return createHash("sha256").update(text).digest("hex");
}

function resume() {
	const simulation = createSimulation();
	simulation.setWorld(structuredClone(fixture.world));
	simulation.importRun(fixture.run);
	return simulation;
}

test("a version 1 run file saved on main before UNI-36 loads and continues identically to the run that saved it", () => {
	const saved = JSON.parse(fixture.run);
	assert.equal(saved.version, 1);
	assert.equal(RUN_VERSION, 1);
	assert.equal(saved.params.species, "evolving");
	assert.equal(saved.tick, 137);
	assert.ok(saved.population.organisms.id.length > 50, "a run with organisms to compare");

	const simulation = resume();
	assert.equal(digest(simulation), fixture.expected.atSave, "the state right after loading");
	simulation.step(100);
	assert.equal(simulation.snapshot().summary.tick, fixture.expected.tick);
	assert.equal(digest(simulation), fixture.expected.afterSave, "100 ticks later");
});

test("the loaded run's settings use the new name, and a file saved afterwards is still version 1 and loads the same", () => {
	const simulation = resume();
	const { params } = simulation.snapshot();
	assert.equal(params.producerPreset, "evolving");
	assert.ok(!("species" in params));
	const file = simulation.exportRun();
	assert.equal(file.version, 1);
	assert.equal(file.params.producerPreset, "evolving");
	assert.ok(!("species" in file.params));
	assert.deepEqual(Object.keys(file.effective), ["species", "rates", "season"], "effective settings keep their shape");

	const again = createSimulation();
	again.setWorld(structuredClone(fixture.world));
	again.importRun(JSON.stringify(file));
	again.step(100);
	simulation.step(100);
	assert.equal(digest(again), digest(simulation));
	assert.equal(digest(again), fixture.expected.afterSave);
});
