import assert from "node:assert/strict";
import test from "node:test";
import { createSimulation } from "../src/utility/ecology/simulation.js";
import { parseSimulationParams, readableQuery, resolveRun, toSearchParams, validateSimulationParams } from "../src/utility/ecology/simulationParams.js";

const BASIC = { seed: 12345, founders: 250, dispersal: 0.5, speed: 40 };

test("the producer preset is the producerPreset setting, and the URL writes it under that name", () => {
	const parsed = parseSimulationParams("?seed=12345&founders=250&producerPreset=neutral&dispersal=0.5&speed=40");
	assert.deepEqual(parsed, { ...BASIC, producerPreset: "neutral" });
	assert.equal(toSearchParams(parsed).toString(), "seed=12345&founders=250&producerPreset=neutral&dispersal=0.5&speed=40");
	assert.equal(parseSimulationParams("?seed=1").producerPreset, "evolving", "evolving is the default");
	assert.equal(toSearchParams(parseSimulationParams("?seed=1")).get("producerPreset"), "evolving", "and is always written");
});

test("an old link with species= loads with the same meaning and is written back as producerPreset", () => {
	for (const preset of ["evolving", "neutral"]) {
		const old = parseSimulationParams(`?seed=12345&founders=250&species=${preset}&dispersal=0.5&speed=40&selectionStrength=1`);
		const current = parseSimulationParams(`?seed=12345&founders=250&producerPreset=${preset}&dispersal=0.5&speed=40&selectionStrength=1`);
		assert.deepEqual(old, current);
		assert.ok(!("species" in old));
		assert.equal(old.producerPreset, preset);
		assert.deepEqual(resolveRun(old), resolveRun(current));
		const written = readableQuery(toSearchParams(old));
		assert.equal(written, `seed=12345&founders=250&producerPreset=${preset}&dispersal=0.5&speed=40&selectionStrength=1`);
		assert.ok(!written.includes("species"));
	}
	assert.equal(parseSimulationParams("?seed=3&species=neutral").producerPreset, "neutral", "the old name alone beats the default");
});

test("params that still say species validate to producerPreset, and the two names may be given together only if they agree", () => {
	assert.deepEqual(validateSimulationParams({ ...BASIC, species: "neutral" }), { ...BASIC, producerPreset: "neutral" });
	assert.deepEqual(validateSimulationParams({ ...BASIC, species: "evolving", producerPreset: "evolving" }), { ...BASIC, producerPreset: "evolving" });
	assert.throws(() => validateSimulationParams({ ...BASIC, species: "neutral", producerPreset: "evolving" }), /producerPreset and species \(its old name\) differ/);
	assert.throws(() => parseSimulationParams("?seed=1&species=neutral&producerPreset=evolving"), /differ/);
	assert.deepEqual(parseSimulationParams("?seed=1&species=neutral&producerPreset=neutral"), parseSimulationParams("?seed=1&producerPreset=neutral"));
});

test("an unknown preset is rejected under the new name, whichever name it came in", () => {
	assert.throws(() => parseSimulationParams("?seed=1&producerPreset=trees"), { name: "RangeError", message: "producerPreset must be one of: evolving, neutral." });
	assert.throws(() => parseSimulationParams("?seed=1&species=trees"), /producerPreset must be one of/);
	assert.throws(() => validateSimulationParams({ ...BASIC }), /producerPreset must be one of/, "a preset is required");
});

test("a simulation configured with the old species key runs exactly like one configured with producerPreset", () => {
	const input = { seed: 5, biome: ["Grassland", "Grassland", "Water"], latitude: [0, 0.1, 0.2], temperature: [0.5, 0.6, 0.5], moisture: [0.5, 0.6, 0.9], neighbors: [[1], [0, 2], [1]] };
	const run = (params) => {
		const simulation = createSimulation();
		simulation.setWorld(structuredClone(input));
		simulation.configure(params);
		simulation.step(60);
		return simulation.snapshot();
	};
	const current = run({ seed: 5, founders: 20, producerPreset: "neutral", dispersal: 0.2, speed: 10 });
	const old = run({ seed: 5, founders: 20, species: "neutral", dispersal: 0.2, speed: 10 });
	assert.deepEqual(old, current);
	assert.equal(current.params.producerPreset, "neutral");
});
