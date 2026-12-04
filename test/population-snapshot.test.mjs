import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { createSimulation } from "../src/utility/ecology/simulation.js";
import { extractSimulationInput } from "../src/utility/ecology/simulationInput.js";
import { createGlobeMap } from "../src/utility/planet/createGlobeMap.js";

// Pinned from the 04d7621 simulation tree (`git archive 04d7621`) run on the current world, never from the code under test (`node scripts/pinned-run-values.mjs`); regenerate the same way if a Node upgrade moves Math.exp/log/cos.
// With the river moisture (UNI-30) it changed from sha256 207e6af2..., 72324 births (the world of the lakes, pinned the same way).
// Before the lakes (UNI-30) it was pinned from e205227: sha256 b7202341e7a3e1ee069e95122d1a8e10e1d852d280b07d7b8e41ddf34959993c, 72234 births. Re-pinned again for the pit rule and for ocean-like seas.
const PINNED = {
	sha256: "c0f8981bb166d8418ece65f5f5e6d6f9486a2761e513cbdd6f36e986e67207de",
	births: 73160,
	deaths: { starvation: 79, oldAge: 352, mortality: 59991 },
};

// Floats are rounded to 1e-9 so the pin survives last-bit differences; integer cell arrays (counts, regions) are hashed exactly.
function quantize(value) {
	if (typeof value === "number") return Number.isNaN(value) ? "NaN" : Math.round(value * 1e9);
	if (Array.isArray(value)) return value.map(quantize);
	if (value !== null && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, quantize(entry)]));
	return value;
}

function snapshotFingerprint(simulation) {
	const { summary, groups, cells } = simulation.snapshot();
	const hash = createHash("sha256");
	hash.update(JSON.stringify(quantize({ summary, groups })));
	for (const [name, array] of Object.entries(cells)) {
		hash.update(name);
		const exact = array instanceof Uint32Array || array instanceof Int32Array;
		hash.update(JSON.stringify(exact ? Array.from(array) : quantize(Array.from(array))));
	}
	hash.update(JSON.stringify(quantize(simulation.inspectCell(0))));
	return hash.digest("hex");
}

test("an 80-cell seed-42 evolving run (1000 founders, dispersal 0.5) matches its pinned snapshot at tick 500", () => {
	const simulation = createSimulation();
	simulation.setWorld(extractSimulationInput(createGlobeMap({ poleToPoleCells: 80, seed: 42 })));
	simulation.configure({ seed: 42, founders: 1000, species: "evolving", dispersal: 0.5, speed: 10 });
	simulation.step(500);
	const { totals } = simulation.snapshot().summary;
	const name = "seed 42, 80 cells, 1000 evolving founders, dispersal 0.5, tick 500";
	assert.equal(totals.births, PINNED.births, `births differ for ${name}`);
	assert.deepEqual(totals.deaths, PINNED.deaths, `deaths differ for ${name}`);
	assert.equal(snapshotFingerprint(simulation), PINNED.sha256, `snapshot fingerprint differs for ${name}`);
});
