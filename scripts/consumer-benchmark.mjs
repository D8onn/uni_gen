// Times the tick with consumers at about 12k producers: `node scripts/consumer-benchmark.mjs [--seed 42] [--reps 3] [--warm 1800] [--window 200]`.
// Each rep starts 1,000 evolving producers (the app's defaults) and steps `--warm` ticks. Every row then continues from that same state (copied through the run file's save and restore),
// with consumers added on producer cells where the row says so, and the rows are stepped one tick at a time in turn, so machine load that changes during the window hits every row alike.
// Rows: no consumers; 100 and 200 consumers added at the founder energy (0.5); consumer shares of 10% and 30% of all organisms at that moment, added at energy 1.0 so they breed at once
// (a forced state, not a steady one: unforced, consumers settle at a few dozen). A copy is built fresh from the file, so it runs a little faster than a run that has aged 1,800 ticks (its organisms sit together in memory): compare rows with each other, not with other timings.
import { createHabitat } from "../src/utility/ecology/habitat.js";
import { createCommunity, stepCommunity } from "../src/utility/ecology/population.js";
import { createRunFile, restoreCommunity } from "../src/utility/ecology/runFile.js";
import { createHistory } from "../src/utility/ecology/runHistory.js";
import { resolveRun } from "../src/utility/ecology/simulationParams.js";
import { createGlobeMap } from "../src/utility/planet/createGlobeMap.js";

const USAGE = "usage: node scripts/consumer-benchmark.mjs [--seed 42] [--reps 3] [--warm 1800] [--window 200]";
const options = { seed: "42", reps: "3", warm: "1800", window: "200" };
for (let index = 2; index < process.argv.length; index += 2) {
	const name = process.argv[index]?.replace(/^--/, "");
	if (!(name in options) || process.argv[index + 1] === undefined) throw new RangeError(USAGE);
	options[name] = process.argv[index + 1];
}
const [seed, reps, warm, window] = [options.seed, options.reps, options.warm, options.window].map(Number);
const world = createGlobeMap({ poleToPoleCells: 80, seed });
const run = resolveRun({ seed, founders: 1000, producerPreset: "evolving", dispersal: 0.1, speed: 10 });

function warmed() {
	const community = createCommunity(world, { seed, members: [{ initialCount: 1000, species: run.species }, { kind: "consumer", species: {} }] });
	const habitat = createHabitat(world, run.rates, run.season);
	stepCommunity(community, habitat, warm);
	return { community, habitat };
}

// A copy of a warmed state, through the run file's save and restore.
function copyOf({ community, habitat }) {
	const file = JSON.parse(JSON.stringify(createRunFile({ params: { seed }, effective: {}, worldFingerprint: "", community, habitat, spent: false, extinctTick: null, history: createHistory() })));
	const copy = createCommunity(world, { seed, members: [{ species: run.species }, { kind: "consumer", species: {} }] });
	restoreCommunity(copy, file, community.tick);
	return { community: copy, habitat: structuredClone(habitat) };
}

// Adds `count` consumers with `energy`, one per producer cell in turn, skipping full cells; returns how many were added.
function force({ community }, count, energy) {
	const [producers, consumers] = community.populations;
	const cellCounts = new Int32Array(community.habitable.length);
	for (const { cellId } of [...producers.organisms, ...consumers.organisms]) cellCounts[cellId] += 1;
	const cells = [...new Set(producers.organisms.map(({ cellId }) => cellId))];
	let added = 0;
	for (let step = 0; added < count && step < 20 * count; step++) {
		const cellId = cells[(step * 7919) % cells.length];
		if (cellCounts[cellId] >= community.maxPerCell) continue;
		cellCounts[cellId] += 1;
		consumers.organisms.push({ id: community.nextId++, cellId, energy, age: 0, parentId: null });
		added += 1;
	}
	return added;
}

const ROWS = [
	{ label: "no consumers", add: () => 0 },
	{ label: "100 added at tick " + warm, add: (state) => force(state, 100, 0.5) },
	{ label: "200 added at tick " + warm, add: (state) => force(state, 200, 0.5) },
	...[0.1, 0.3].map((share) => ({
		label: `${share * 100}% share added at tick ${warm}`,
		add: (state) => force(state, Math.round((state.community.populations[0].organisms.length * share) / (1 - share)), 1),
	})),
];

console.log(`seed ${seed}, ${warm} warm-up ticks, ${window} timed ticks stepped in turn across the rows, ${reps} reps (ms/tick)`);
const results = ROWS.map(() => []);
for (let rep = 0; rep < reps; rep++) {
	const base = warmed();
	const states = ROWS.map(() => copyOf(base));
	ROWS.forEach((row, index) => row.add?.(states[index]));
	const counts = states.map(({ community }) => community.populations.map(({ organisms }) => organisms.length));
	const spent = ROWS.map(() => 0);
	for (let tick = 0; tick < window; tick++) {
		states.forEach(({ community, habitat }, index) => {
			const start = performance.now();
			stepCommunity(community, habitat, 1);
			spent[index] += performance.now() - start;
		});
	}
	states.forEach(({ community }, index) => {
		const [producers, consumers] = community.populations;
		results[index].push({ ms: spent[index] / window, start: counts[index], consumers: consumers.organisms.length, producers: producers.organisms.length });
	});
}
const median = (values) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
console.log("row                                median  reps");
ROWS.forEach((row, index) => {
	const runs = results[index];
	const [producers, consumers] = runs[0].start;
	const share = consumers / (consumers + producers);
	console.log(
		`${row.label.padEnd(34)} ${median(runs.map(({ ms }) => ms)).toFixed(2).padStart(6)}  ${runs.map(({ ms }) => ms.toFixed(2)).join(", ")}  | start: ${producers} producers, ${consumers} consumers (${(share * 100).toFixed(1)}%); end: ${runs[0].producers} producers, ${runs[0].consumers} consumers`
	);
});
