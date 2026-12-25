// Prints the simulation values pinned in tests that depend on the generated world, measured on the CURRENT world
// by the simulation code at git refs (never by the code under test), so a change to world generation can re-pin them.
// Lake cells are given as "Water", the only water biome those older trees know.
// The zero-consumer digest (test/consumers.test.mjs) is the exception: its tree, aca4432, is the last before consumers and already has lakes, so it gets the world as it is.
// Usage: node scripts/pinned-run-values.mjs [simulation-ref] [wg11-ref] [zero-consumer-ref]  (defaults: 04d7621, 3469ee0^, aca4432)
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createGlobeMap } from "../src/utility/planet/createGlobeMap.js";

const simulationRef = process.argv[2] ?? "04d7621";
const wg11Ref = process.argv[3] ?? "3469ee0^";
const zeroConsumerRef = process.argv[4] ?? "aca4432";
const repoRoot = resolve(new URL("..", import.meta.url).pathname);
const workDirs = [];

async function importTree(ref, path) {
	const workDir = mkdtempSync(join(tmpdir(), "uni-gen-pins-"));
	workDirs.push(workDir);
	execFileSync("tar", ["-x", "-C", workDir], { input: execFileSync("git", ["archive", ref, "src"], { cwd: repoRoot }) });
	symlinkSync(join(repoRoot, "node_modules"), join(workDir, "node_modules"), "dir");
	return import(pathToFileURL(join(workDir, "src/utility", path)));
}

function world(poleToPoleCells, seed) {
	const globe = createGlobeMap({ poleToPoleCells, seed });
	for (const cell of globe.cells) if (cell.biome === "Lake") cell.biome = "Water";
	return globe;
}

// Same quantizing and hashing as test/population-snapshot.test.mjs.
function quantize(value) {
	if (typeof value === "number") return Number.isNaN(value) ? "NaN" : Math.round(value * 1e9);
	if (Array.isArray(value)) return value.map(quantize);
	if (value !== null && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, quantize(entry)]));
	return value;
}

try {
	const { createSimulation } = await importTree(simulationRef, "ecology/simulation.js");
	const { extractSimulationInput } = await import(pathToFileURL(join(workDirs[0], "src/utility/ecology/simulationInput.js")));
	const configured = (cells, params) => {
		const simulation = createSimulation();
		simulation.setWorld(structuredClone(extractSimulationInput(world(cells, params.seed))));
		simulation.configure(params);
		return simulation;
	};

	console.log(`Snapshot pin (test/population-snapshot.test.mjs), simulation at ${simulationRef}:`);
	const run = configured(80, { seed: 42, founders: 1000, species: "evolving", dispersal: 0.5, speed: 10 });
	run.step(500);
	const { summary, groups, cells } = run.snapshot();
	const hash = createHash("sha256");
	hash.update(JSON.stringify(quantize({ summary, groups })));
	for (const [name, array] of Object.entries(cells)) {
		hash.update(name);
		const exact = array instanceof Uint32Array || array instanceof Int32Array;
		hash.update(JSON.stringify(exact ? Array.from(array) : quantize(Array.from(array))));
	}
	hash.update(JSON.stringify(quantize(run.inspectCell(0))));
	console.log(JSON.stringify({ sha256: hash.digest("hex"), births: summary.totals.births, deaths: summary.totals.deaths }));

	console.log(`Stop-condition values (test/stop-condition.test.mjs), 20-cell worlds:`);
	const PARAMS = { seed: 7, founders: 60, species: "evolving", dispersal: 0.2, speed: 10 };
	const counts = (params, ticks) => {
		const simulation = configured(20, params);
		return Array.from({ length: ticks }, () => (simulation.step(1), simulation.snapshot().summary.count));
	};
	const reference = counts(PARAMS, 40);
	console.log(JSON.stringify({ firstBelow57: reference.findIndex((count) => count < 57) + 1, firstAbove100: reference.findIndex((count) => count > 100) + 1, countAtTick19: reference[18], firstAbove55AfterTheDip: reference.findIndex((count, index) => count > 55 && reference.slice(0, index).some((earlier) => earlier < 56)) + 1 }));
	const long = counts(PARAMS, 200);
	console.log(`  upward crossings of 199 in 200 ticks (the spent-condition test needs at least two): ${JSON.stringify(long.map((count, index) => ({ tick: index + 1, count, before: index === 0 ? PARAMS.founders : long[index - 1] })).filter(({ count, before }) => count > 199 && before <= 199).map(({ tick }) => tick))}`);
	for (let seed = 1; seed <= 60; seed++) {
		const tick = counts({ ...PARAMS, seed, founders: 2 }, 200).findIndex((count) => count === 0) + 1;
		if (tick > 100 && tick <= 149) console.log(`  extinct run candidate: seed ${seed}, founders 2, extinct at tick ${tick}`);
	}

	console.log(`Zero-consumer digest (test/consumers.test.mjs), simulation at ${zeroConsumerRef}:`);
	const before = await importTree(zeroConsumerRef, "ecology/simulation.js");
	const beforeInput = await import(pathToFileURL(join(workDirs.at(-1), "src/utility/ecology/simulationInput.js")));
	const globe = createGlobeMap({ poleToPoleCells: 20, seed: 42 });
	const land = globe.cells.filter((cell) => cell.biome !== "Water").map((cell) => cell.id);
	const zero = before.createSimulation();
	zero.setWorld(beforeInput.extractSimulationInput(globe));
	zero.configure({ seed: 42, founders: 400, producerPreset: "evolving", dispersal: 0.1, speed: 10, axialTilt: 23.4, yearDays: 5 });
	const zeroHash = createHash("sha256");
	const text = (value) => JSON.stringify(value, (_key, v) => (ArrayBuffer.isView(v) ? Array.from(v) : v));
	let at = 0;
	for (const target of [0, 1, 50, 200, 400]) {
		zero.step(target - at);
		at = target;
		const { summary, groups, conditions, cells } = zero.snapshot();
		zeroHash.update(text({ summary, groups, conditions, cells }));
		for (const id of land) zeroHash.update(text(zero.inspectCell(id)));
	}
	console.log(`  ${zeroHash.digest("hex")}`);

	console.log(`WG-11 hashes (test/population-dispersal.test.mjs, 12 cells, seed 3), module at ${wg11Ref}:`);
	const { createHabitat } = await importTree(wg11Ref, "ecology/habitat.js");
	const population = await import(pathToFileURL(join(workDirs.at(-1), "src/utility/ecology/population.js"))); // the tree just extracted for wg11Ref
	for (const [name, species] of [["default", {}], ["evolving", population.EVOLVING_PRODUCER]]) {
		const globe = world(12, 3);
		const habitat = createHabitat(globe);
		const state = population.createPopulation(globe, { seed: 9, initialCount: 40, species });
		population.stepPopulation(state, habitat, 200);
		const { organisms, totals, nextId } = state;
		console.log(`  ${name}: ${createHash("sha256").update(JSON.stringify({ organisms, totals, nextId, resources: habitat.resources })).digest("hex")}`);
	}
} finally {
	for (const workDir of workDirs) rmSync(workDir, { recursive: true, force: true });
}
