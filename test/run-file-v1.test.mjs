import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { RUN_VERSION } from "../src/utility/ecology/runFile.js";
import { createSimulation } from "../src/utility/ecology/simulation.js";

// A version 1 run file saved by main before UNI-36 (the community model and the producerPreset rename), with the world it was made on and what that run held at tick 237;
// see `test/fixtures/generate-run-v1.mjs`. The file's params still call the preset `species`.
const fixture = JSON.parse(readFileSync(new URL("./fixtures/run-v1.json", import.meta.url), "utf8"));

// The history columns version 1 had.
const producerColumns = ({ consumers: _consumers, consumerBirths: _births, consumerDeaths: _deaths, consumerEnergy: _energy, ...columns }) => columns;

// The run file as version 1 held it, from a current file of a run with no consumers: the producers' population alone with the community's id counter, `effective.species` as the producer's settings, and no consumer history column.
// Keys are in version 1's order, so the digest below is the one the generator took.
function asVersion1(file) {
	const { format, version: _version, seed, worldFingerprint, params, effective, tick, nextId, populations, habitat, stop, history } = file;
	const [producers, ...others] = populations;
	assert.deepEqual(others.map(({ kind, organisms }) => [kind, organisms.id.length]), [["consumer", 0]], "no consumers");
	assert.ok(history.consumers.every((count) => count === 0));
	const columns = producerColumns(history);
	const { kind: _kind, ...population } = producers;
	return {
		format,
		version: 1,
		seed,
		worldFingerprint,
		params,
		effective: { ...effective, species: effective.species[0] },
		tick,
		population: { nextId, ...population },
		habitat,
		stop,
		history: columns,
	};
}

// The same digest the generator took: everything the run holds except `params`, which names the preset differently now. What later versions added (the snapshot's `species` and `consumerCells`, the consumer history columns, the file's layout) is taken out or turned back into version 1's.
function digest(simulation) {
	const { params: _snapshotParams, species: _species, consumerCells: _consumerCells, ...snapshot } = simulation.snapshot();
	const { params: _fileParams, ...file } = asVersion1(simulation.exportRun());
	const { start, columns } = simulation.historySince(0);
	const history = producerColumns(columns);
	const text = JSON.stringify({ snapshot, cells: fixture.landCells.map((id) => simulation.inspectCell(id)), history: { start, columns: history }, file }, (_key, value) => (ArrayBuffer.isView(value) ? Array.from(value) : value));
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
	assert.equal(RUN_VERSION, 4);
	assert.equal(saved.params.species, "evolving");
	assert.equal(saved.tick, 137);
	assert.ok(saved.population.organisms.id.length > 50, "a run with organisms to compare");

	const simulation = resume();
	assert.equal(digest(simulation), fixture.expected.atSave, "the state right after loading");
	simulation.step(100);
	assert.equal(simulation.snapshot().summary.tick, fixture.expected.tick);
	assert.equal(digest(simulation), fixture.expected.afterSave, "100 ticks later");
});

test("converting a version 1 file to the current version loses nothing: saving the loaded run as version 1 again gives the same file", () => {
	const { params: _savedParams, ...saved } = JSON.parse(fixture.run);
	const { params: _params, ...again } = asVersion1(resume().exportRun());
	assert.deepEqual(again, saved);
	const converted = resume().exportRun();
	assert.equal(converted.version, 4);
	assert.equal(converted.nextId, saved.population.nextId);
	assert.deepEqual(converted.populations.map(({ kind }) => kind), ["producer", "consumer"]);
	assert.equal(converted.params.consumers, undefined, "a version 1 run has no consumers");
});

test("the loaded run's settings use the new name, and a file saved afterwards is version 4 and loads the same", () => {
	const simulation = resume();
	const { params } = simulation.snapshot();
	assert.equal(params.producerPreset, "evolving");
	assert.ok(!("species" in params));
	const file = simulation.exportRun();
	assert.equal(file.version, 4);
	assert.equal(file.params.producerPreset, "evolving");
	assert.ok(!("species" in file.params));
	assert.deepEqual(Object.keys(file.effective), ["species", "rates", "season"], "effective settings keep their shape");
	assert.equal(file.effective.species.length, 2, "the producer's settings, then the consumer's");

	const again = createSimulation();
	again.setWorld(structuredClone(fixture.world));
	again.importRun(JSON.stringify(file));
	again.step(100);
	simulation.step(100);
	assert.equal(digest(again), digest(simulation));
	assert.equal(digest(again), fixture.expected.afterSave);
});
