// Times simulation ticks per window of ticks, and the snapshot the worker posts at the start of each window: `node scripts/tick-benchmark.mjs [repoRoot] [--founders 3600,15000,36000] [--seed 42] [--ticks 500] [--window 100] [--reps 5]`.
// repoRoot defaults to this checkout; pass another tree (for example a `git archive` of main) to time it with the same script.
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const USAGE = "usage: node scripts/tick-benchmark.mjs [repoRoot] [--founders 3600,15000,36000] [--seed 42] [--ticks 500] [--window 100] [--reps 5]";
const POSITIVE_OPTIONS = ["--ticks", "--window", "--reps"];
const isWholeNumber = (text) => /^\d+$/.test(text);

function parseArguments(args) {
	const options = { root: resolve(new URL("..", import.meta.url).pathname), founders: [3600, 15000, 36000], seed: 42, ticks: 500, window: 100, reps: 5 };
	for (let index = 0; index < args.length; index++) {
		const name = args[index];
		if (!name.startsWith("--")) {
			options.root = resolve(name);
			continue;
		}
		if (name !== "--founders" && name !== "--seed" && !POSITIVE_OPTIONS.includes(name)) throw new RangeError(`Unknown option: ${name}.`);
		const value = args[++index];
		if (value === undefined || value.startsWith("--")) throw new RangeError(`${name} needs a value.`);
		if (name === "--founders") {
			const entries = value.split(",");
			if (!entries.every(isWholeNumber)) throw new RangeError("--founders must be a comma-separated list of whole numbers, 0 or more.");
			options.founders = entries.map(Number);
		} else if (name === "--seed") {
			if (!isWholeNumber(value) || Number(value) > 0xffffffff) throw new RangeError("--seed must be an unsigned 32-bit integer.");
			options.seed = Number(value);
		} else {
			if (!isWholeNumber(value) || Number(value) < 1 || !Number.isSafeInteger(Number(value))) throw new RangeError(`${name} must be a positive integer.`);
			options[name.slice(2)] = Number(value);
		}
	}
	return options;
}

let options;
try {
	options = parseArguments(process.argv.slice(2));
} catch (error) {
	console.error(`tick-benchmark: ${error.message}\n${USAGE}`);
	process.exit(2);
}
const load = (path) => import(pathToFileURL(resolve(options.root, "src/utility", path)).href);
const { createGlobeMap } = await load("planet/createGlobeMap.js");
const { extractSimulationInput } = await load("ecology/simulationInput.js");
const { createSimulation } = await load("ecology/simulation.js");
const { createSimulationController } = await load("ecology/simulationController.js");

const median = (values) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
const windowCount = Math.ceil(options.ticks / options.window);
const SNAPSHOT_CALLS = 9;

// The median ms of `SNAPSHOT_CALLS` calls of `fn`, after one untimed call.
function timeCalls(fn) {
	fn();
	const times = [];
	for (let call = 0; call < SNAPSHOT_CALLS; call++) {
		const start = performance.now();
		fn();
		times.push(performance.now() - start);
	}
	return median(times);
}

// A controller driving `simulation` whose posts are cloned with their buffers transferred as `postMessage` does; `step 0` posts one snapshot without changing the run.
function createPostingController(simulation, params) {
	const controller = createSimulationController({ post: (message, transfer) => structuredClone(message, { transfer }), simulation });
	controller.handle({ type: "world", input });
	controller.handle({ type: "configure", params });
	return controller;
}

const input = extractSimulationInput(createGlobeMap({ poleToPoleCells: 80, seed: options.seed }));
console.log(`root ${options.root} · seed ${options.seed} · ${options.ticks} ticks in windows of ${options.window} · median of ${options.reps} runs`);
console.log("founders  ticks      count at start  ms/tick  ticks/s  snapshot ms  post ms  snapshot/tick  post/tick");
for (const founders of options.founders) {
	// msPerTick[w][rep], snapshotMs[w][rep], postMs[w][rep], and counts[w] (from the first run; runs are deterministic, so every run has the same counts).
	const msPerTick = Array.from({ length: windowCount }, () => []);
	const snapshotMs = Array.from({ length: windowCount }, () => []);
	const postMs = Array.from({ length: windowCount }, () => []);
	const counts = [];
	for (let rep = 0; rep < options.reps; rep++) {
		const simulation = createSimulation();
		const controller = createPostingController(simulation, { seed: options.seed, founders, species: "evolving", dispersal: 0.1, speed: 10 });
		for (let windowIndex = 0; windowIndex < windowCount; windowIndex++) {
			const ticks = Math.min(options.window, options.ticks - windowIndex * options.window);
			if (rep === 0) counts.push(simulation.snapshot().summary.count);
			snapshotMs[windowIndex].push(timeCalls(() => simulation.snapshot()));
			postMs[windowIndex].push(timeCalls(() => controller.handle({ type: "step", ticks: 0 })));
			const start = performance.now();
			simulation.step(ticks);
			msPerTick[windowIndex].push((performance.now() - start) / ticks);
		}
	}
	msPerTick.forEach((times, windowIndex) => {
		const first = windowIndex * options.window;
		const range = `${first}-${Math.min(options.ticks, first + options.window)}`;
		const ms = median(times);
		const snapshot = median(snapshotMs[windowIndex]);
		const post = median(postMs[windowIndex]);
		const cells = [String(founders).padStart(8), range.padEnd(9), String(counts[windowIndex]).padStart(14), ms.toFixed(2).padStart(7), (1000 / ms).toFixed(1).padStart(7), snapshot.toFixed(2).padStart(11), post.toFixed(2).padStart(7), (snapshot / ms).toFixed(2).padStart(13), (post / ms).toFixed(2).padStart(9)];
		console.log(cells.join("  "));
	});
}
