// Measures the saved-run file: `node scripts/run-file-size.mjs [--founders 1000,15000,100000] [--seed 42] [--ticks 0,300]`; prints bytes (and gzipped bytes, for information) and the save and load times.
import { gzipSync } from "node:zlib";
import { createSimulation } from "../src/utility/ecology/simulation.js";
import { extractSimulationInput } from "../src/utility/ecology/simulationInput.js";
import { createGlobeMap } from "../src/utility/planet/createGlobeMap.js";

const args = process.argv.slice(2);
const option = (name, fallback) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback);
const founders = option("--founders", "1000,15000,100000").split(",").map(Number);
const ticks = option("--ticks", "0,300").split(",").map(Number);
const seed = Number(option("--seed", "42"));
const input = extractSimulationInput(createGlobeMap({ poleToPoleCells: 80, seed }));
const time = (action) => {
	const start = performance.now();
	const result = action();
	return [result, Math.round(performance.now() - start)];
};

console.log(`seed ${seed}, 80 cells pole to pole, evolving founders, dispersal 0.1`);
console.log("founders  tick  organisms  file MB  gzip MB  save ms  load ms");
for (const count of founders) {
	const simulation = createSimulation();
	simulation.setWorld(structuredClone(input));
	simulation.configure({ seed, founders: count, species: "evolving", dispersal: 0.1, speed: 10 });
	let tick = 0;
	for (const target of ticks) {
		simulation.step(target - tick);
		tick = target;
		const [text, saveMs] = time(() => JSON.stringify(simulation.exportRun()));
		const fresh = createSimulation();
		fresh.setWorld(structuredClone(input));
		const [, loadTime] = time(() => fresh.importRun(text));
		const mb = (bytes) => (bytes / 1e6).toFixed(2);
		console.log(`${String(count).padStart(8)}  ${String(tick).padStart(4)}  ${String(simulation.snapshot().summary.count).padStart(9)}  ${mb(text.length).padStart(7)}  ${mb(gzipSync(text).length).padStart(7)}  ${String(saveMs).padStart(7)}  ${String(loadTime).padStart(7)}`);
	}
}
