// Runs the simulation from the whole globe or from chosen dispersal regions and prints how it develops:
// `node scripts/start-area-run.mjs [--seed 42] [--founders 1000] [--dispersal 0.1] [--ticks 3000] [--every 500] [--regions all|4|4,1]`.
// `--regions` lists dispersal region numbers (see `getDispersalRegions`) whose land cells become the `start` area; `all` is the default random start.
import { createHabitat } from "../src/utility/ecology/habitat.js";
import { createPopulation, getDispersalRegions } from "../src/utility/ecology/population.js";
import { createSimulation } from "../src/utility/ecology/simulation.js";
import { extractSimulationInput } from "../src/utility/ecology/simulationInput.js";
import { formatStart } from "../src/utility/ecology/startArea.js";
import { createGlobeMap } from "../src/utility/planet/createGlobeMap.js";

const options = { seed: "42", founders: "1000", dispersal: "0.1", ticks: "3000", every: "500", regions: "all" };
for (let index = 2; index < process.argv.length; index += 2) {
	const name = process.argv[index]?.replace(/^--/, "");
	if (!(name in options) || process.argv[index + 1] === undefined) throw new RangeError("usage: node scripts/start-area-run.mjs [--seed 42] [--founders 1000] [--dispersal 0.1] [--ticks 3000] [--every 500] [--regions all|4|4,1]");
	options[name] = process.argv[index + 1];
}
const [seed, founders, ticks, every] = [options.seed, options.founders, options.ticks, options.every].map(Number);

const world = createGlobeMap({ poleToPoleCells: 80, seed });
const { regionOfCell } = getDispersalRegions(createPopulation(world, { seed }), createHabitat(world));
const wanted = options.regions === "all" ? null : options.regions.split(",").map(Number);
const area = wanted && world.cells.filter((cell) => wanted.includes(regionOfCell[cell.id])).map((cell) => cell.id);
const params = { seed, founders, species: "evolving", dispersal: Number(options.dispersal), speed: 10, ...(area && { start: formatStart(area) }) };

const simulation = createSimulation();
simulation.setWorld(extractSimulationInput(world));
simulation.configure(params);
console.log(`seed ${seed}, ${founders} founders, EVOLVING_PRODUCER, dispersal ${params.dispersal}, start ${area ? `${area.length} cells of regions ${wanted.join(", ")}` : "random"}`);
console.log("tick  organisms  cells  regions  divergence T / M between regions");
const show = (value) => (value == null ? "-" : value.toFixed(3));
for (let tick = 0; tick <= ticks; tick += every) {
	if (tick > 0) simulation.step(every);
	const { summary, groups, cells } = simulation.snapshot();
	const occupiedCells = cells.count.reduce((total, count) => total + (count > 0 ? 1 : 0), 0);
	console.log(
		[
			String(summary.tick).padStart(4),
			String(summary.count).padStart(9),
			String(occupiedCells).padStart(5),
			`${groups.occupied}/${groups.regions}`.padStart(7),
			`${show(groups.divergence?.temperatureOptimum?.betweenShare)} / ${show(groups.divergence?.moistureOptimum?.betweenShare)}`.padStart(26),
		].join("  ")
	);
	if (summary.count === 0) break;
}
