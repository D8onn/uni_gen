// Runs the simulation with consumers and prints the producer and consumer counts over time:
// `node scripts/consumer-run.mjs [--seed 42] [--founders 1000] [--consumers 100] [--dispersal 0.1] [--ticks 3000] [--every 250] [--move 0.05]`.
import { createSimulation } from "../src/utility/ecology/simulation.js";
import { extractSimulationInput } from "../src/utility/ecology/simulationInput.js";
import { createGlobeMap } from "../src/utility/planet/createGlobeMap.js";

const USAGE = "usage: node scripts/consumer-run.mjs [--seed 42] [--founders 1000] [--consumers 100] [--dispersal 0.1] [--ticks 3000] [--every 250] [--move 0.05]";
const options = { seed: "42", founders: "1000", consumers: "100", dispersal: "0.1", ticks: "3000", every: "250", move: "0.05" };
for (let index = 2; index < process.argv.length; index += 2) {
	const name = process.argv[index]?.replace(/^--/, "");
	if (!(name in options) || process.argv[index + 1] === undefined) throw new RangeError(USAGE);
	options[name] = process.argv[index + 1];
}
const [seed, founders, consumers, ticks, every] = [options.seed, options.founders, options.consumers, options.ticks, options.every].map(Number);

const simulation = createSimulation();
simulation.setWorld(extractSimulationInput(createGlobeMap({ poleToPoleCells: 80, seed })));
simulation.configure({ seed, founders, consumers, producerPreset: "evolving", dispersal: Number(options.dispersal), speed: 10, consumerMove: Number(options.move) });
console.log(`seed ${seed}, ${founders} producers, ${consumers} consumers, dispersal ${options.dispersal}, move chance ${options.move}, default consumer settings otherwise`);
console.log("tick  producers  consumers  consumer cells  consumer births  consumer deaths (starved / old age)");
for (let tick = 0; tick <= ticks; tick += every) {
	if (tick > 0) simulation.step(every);
	const { summary, species } = simulation.snapshot();
	const [producer, consumer] = species;
	console.log(
		[
			String(summary.tick).padStart(4),
			String(producer.count).padStart(9),
			String(consumer.count).padStart(9),
			String(consumer.occupiedCells).padStart(14),
			String(consumer.totals.births).padStart(15),
			`${consumer.totals.deaths.starvation} / ${consumer.totals.deaths.oldAge}`.padStart(34),
		].join("  ")
	);
}
