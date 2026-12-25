// Writes test/fixtures/run-v3.json from the code tree at `repoRoot` (a `git archive` of 4c0af23, before the consumer history series): `node test/fixtures/generate-run-v3.mjs <repoRoot> <outFile>`.
// The fixture holds the world the run was made on, the run file saved at tick 137, and what the same run holds 100 ticks later, so the test needs no world generation.
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const [root, out] = process.argv.slice(2).map((path) => resolve(path));
const load = (path) => import(pathToFileURL(resolve(root, "src/utility", path)).href);
const { createGlobeMap } = await load("planet/createGlobeMap.js");
const { extractSimulationInput } = await load("ecology/simulationInput.js");
const { createSimulation } = await load("ecology/simulation.js");

const SEED = 7;
const world = createGlobeMap({ poleToPoleCells: 16, seed: SEED });
const input = extractSimulationInput(world);
const land = world.cells.filter((cell) => cell.biome !== "Water" && cell.biome !== "Lake").map((cell) => cell.id);
const params = { seed: SEED, founders: 300, consumers: 80, producerPreset: "evolving", dispersal: 0.2, speed: 10, consumerGrazing: 0.05, consumerMove: 0.5, axialTilt: 23.4, yearDays: 5 };

// Everything the run holds except `params`, which a newer version may write differently, as one hash.
const digest = (simulation) => {
	const { params: _snapshotParams, ...snapshot } = simulation.snapshot();
	const { params: _fileParams, ...file } = simulation.exportRun();
	const text = JSON.stringify({ snapshot, cells: [0, land[5], land[20]].map((id) => simulation.inspectCell(id)), history: simulation.historySince(0), file }, (_key, value) => (ArrayBuffer.isView(value) ? Array.from(value) : value));
	return createHash("sha256").update(text).digest("hex");
};

const simulation = createSimulation();
simulation.setWorld(structuredClone(input));
simulation.configure(params);
simulation.step(137);
const run = JSON.stringify(simulation.exportRun());
const atSave = digest(simulation);
simulation.step(100);
const plain = { ...input, latitude: [...input.latitude], temperature: [...input.temperature], moisture: [...input.moisture] };
writeFileSync(out, JSON.stringify({ madeWith: "4c0af23 (run file version 3)", world: plain, run, landCells: [0, land[5], land[20]], expected: { tick: 237, atSave, afterSave: digest(simulation), consumers: simulation.snapshot().species[1].count, consumerBirths: simulation.snapshot().species[1].totals.births } }) + "\n");
