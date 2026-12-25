// Headless driver that owns one habitat and community (a producer species and a consumer species, which may have no organisms) on a world it is given; the worker runs it and the tests call it directly.
import { createHabitat, getCellHabitat, getResourceFill } from "./habitat.js";
import {
	createCommunity,
	getCellOrganisms,
	getConsumerSummary,
	getDispersalRegions,
	scanPopulation,
	stepCommunity,
} from "./population.js";
import { createHistory, HISTORY_INTERVAL, historyIncrement, recordSample } from "./runHistory.js";
import { createRunFile, fingerprintWorld, parseRunFile, restoreHabitat, restoreCommunity, validateEffective, validateHistory, validateStopState } from "./runFile.js";
import { DEFAULT_SEASON } from "./seasons.js";
import { worldFromSimulationInput } from "./simulationInput.js";
import { resolveRun, validateSimulationParams, withEffectiveSettings } from "./simulationParams.js";
import { startCellIds } from "./startArea.js";
import { assertStopSettable, STOP_REASON, stopHolds, validateStopCondition } from "./stopCondition.js";

export { PRODUCER_PRESETS } from "./simulationParams.js";

// `speed` in the params only paces the worker; it never affects the simulation itself.
export function createSimulation() {
	let world = null;
	let worldFingerprint = null;
	let state = null;

	// The producer and consumer settings, habitat rates and season that `create` takes, from the effective settings a run file holds (`species` there is the producer's and the consumer's settings).
	const runOf = ({ species: [producer, consumer], rates, season }) => ({ species: producer, consumer, rates, season });

	// A habitat and a community of a producer population of `founders` and a consumer population of `consumers` at tick 0 for validated `params`, and the effective settings they were made from (every species, habitat-rate and season value, complete); `run` replaces the settings `params` resolve to.
	function create(params, founders, consumers, run = resolveRun(params)) {
		if (world === null) throw new Error("No world has been loaded.");
		if (params.seed !== world.seed) throw new RangeError(`The loaded world has seed ${world.seed}, not ${params.seed}.`);
		const habitat = createHabitat(world, run.rates, run.season);
		const placement = startCellIds(params.start, world.cells.length) ?? undefined;
		const community = createCommunity(world, {
			seed: params.seed,
			members: [
				{ initialCount: founders, species: run.species, placement },
				{ kind: "consumer", initialCount: consumers, species: run.consumer, placement },
			],
		});
		const [population, consumerPopulation] = community.populations;
		return {
			habitat,
			community,
			population,
			consumerPopulation,
			effective: { species: [population.species, consumerPopulation.species], rates: habitat.rates, season: { ...DEFAULT_SEASON, ...run.season } },
		};
	}

	// Returns a new state for the caller to install, so invalid params leave the simulation unchanged.
	function build(params, run) {
		const { habitat, community, population, consumerPopulation, effective } = create(params, params.founders, params.consumers ?? 0, run);
		// `spent` marks a stop condition that has fired; `stopped` is why the last step stopped, or null.
		const regions = getDispersalRegions(population, habitat); // regions never change once the world is fixed
		const history = createHistory();
		recordSample(history, population, regions.regionOfCell, consumerPopulation);
		return { params, effective, habitat, community, population, consumerPopulation, regions, history, extinctTick: null, spent: false, stopped: null };
	}

	function progress({ population }) {
		return { tick: population.tick, count: population.organisms.length };
	}

	function requireState() {
		if (state === null) throw new Error("The simulation has not been configured.");
		return state;
	}

	return {
		// Loads the world (see `extractSimulationInput`) and discards any running simulation.
		setWorld(input) {
			world = worldFromSimulationInput(input);
			worldFingerprint = fingerprintWorld(world);
			state = null;
		},
		// Starts a new simulation at tick 0 on the loaded world; the params' seed must be the world's seed.
		configure(params) {
			state = build(validateSimulationParams(params)); // a stop condition that already holds at tick 0 waits for its next crossing, so accepted params always load
		},
		// Restarts at tick 0 with the same params and effective settings and re-arms the stop condition.
		reset() {
			const { params, effective } = requireState();
			state = build(params, runOf(effective));
		},
		// Steps one tick at a time and returns `{ reason, tick }` as soon as the stop condition fires, else null; a fired condition stays spent until reset, configure, or setStop.
		step(ticks = 1) {
			const current = requireState();
			if (!Number.isInteger(ticks) || ticks < 0) throw new RangeError("ticks must be a non-negative integer.");
			const { params, habitat, community, population, consumerPopulation, regions, history } = current;
			const stop = params.stop ?? "none";
			current.stopped = null;
			for (let tick = 0; tick < ticks; tick++) {
				const armed = !current.spent && stop !== "none";
				const before = armed && stopHolds(stop, params.stopAt, progress(current));
				stepCommunity(community, habitat, 1);
				if (population.tick % HISTORY_INTERVAL === 0) recordSample(history, population, regions.regionOfCell, consumerPopulation);
				if (current.extinctTick === null && params.founders > 0 && population.organisms.length === 0) current.extinctTick = population.tick;
				if (armed && !before && stopHolds(stop, params.stopAt, progress(current))) {
					current.spent = true;
					current.stopped = { reason: STOP_REASON[stop], tick: population.tick };
					return { ...current.stopped };
				}
			}
			return null;
		},
		// The run's state as the saved-run file's object (see `createRunFile`), without touching the run.
		exportRun() {
			const { params, effective, habitat, community, history, spent, extinctTick } = requireState();
			return createRunFile({ params, effective, worldFingerprint, community, habitat, spent, extinctTick, history });
		},
		// Replaces the run with the one in a saved-run file's text and returns its settings; a file that is malformed, of another version, or for another seed or world throws a RangeError and leaves the run as it was.
		importRun(text) {
			if (world === null) throw new Error("No world has been loaded.");
			const file = parseRunFile(text, { seed: world.seed, worldFingerprint });
			const run = validateEffective(file.effective);
			let created;
			try {
				created = create(file.params, 0, 0, runOf(run)); // the founders are replaced by the file's organisms
			} catch (error) {
				if (error instanceof RangeError) throw new RangeError(`The file's effective settings are invalid: ${error.message}`);
				throw error;
			}
			const { habitat, community, population, consumerPopulation, effective } = created;
			restoreHabitat(habitat, file.habitat, file.tick);
			restoreCommunity(community, file, file.tick);
			const history = validateHistory(file.history, file.tick);
			const { spent, extinctTick } = validateStopState(file.stop, file.tick, population.organisms.length);
			const params = withEffectiveSettings(file.params, effective); // the panel and URL show the run's settings, whatever today's defaults are
			state = { params, effective, habitat, community, population, consumerPopulation, regions: getDispersalRegions(population, habitat), history, extinctTick, spent, stopped: null };
			return { ...params };
		},
		// Replaces the stop condition without restarting; throws a RangeError if it is invalid, already holds, or names a tick already reached.
		setStop(stop, stopAt) {
			const current = requireState();
			const condition = validateStopCondition(stop, stopAt, current.params);
			assertStopSettable(condition.stop, condition.stopAt, progress(current));
			const { stop: _stop, stopAt: _stopAt, ...rest } = current.params;
			current.params = { ...rest, ...condition };
			current.spent = false;
			current.stopped = null;
		},
		// One cell's habitat and organisms right now as `{ cellId, tick, conditions, capacity, resources, organisms }`; an unknown cell id throws a RangeError.
		inspectCell(cellId) {
			const { habitat, population } = requireState();
			return { cellId, tick: population.tick, ...getCellHabitat(habitat, cellId), organisms: getCellOrganisms(population, cellId) };
		},
		// The history samples from index `start` on, as `{ start, columns }` (see `historyIncrement`); a run records tick 0 and then every `HISTORY_INTERVAL` ticks, so it starts with one sample.
		historySince(start = 0) {
			return historyIncrement(requireState().history, start);
		},
		// The consumers in a cell, as copies `{ id, cellId, energy, age, parentId }`; `inspectCell` lists the producers.
		inspectConsumers(cellId) {
			const { consumerPopulation } = requireState();
			return consumerPopulation.organisms.filter((organism) => organism.cellId === cellId).map((organism) => ({ ...organism }));
		},
		// Plain data safe to post to the main thread; `cells` holds one entry per cell id and is a fresh copy each call.
		// `summary`, `groups` and `cells` describe the producers only; `consumerCells.count` is the consumers in each cell; `species` has one entry per species in population order, `{ kind, count, occupiedCells, lastTick, totals }` plus `totalBiomass` (producer) or `totalEnergy` (consumer).
		snapshot() {
			const { params, habitat, community, population, consumerPopulation, regions, stopped, extinctTick } = requireState();
			const { summary, occupied, divergence, counts, traitMeans } = scanPopulation(population, regions.regionOfCell);
			const consumerCounts = new Int32Array(regions.regionOfCell.length);
			for (const { cellId } of consumerPopulation.organisms) consumerCounts[cellId] += 1;
			return {
				params: { ...params },
				stopped: stopped && { ...stopped },
				extinctTick,
				summary,
				species: [
					{ kind: "producer", count: summary.count, totalBiomass: summary.totalBiomass, occupiedCells: summary.occupiedCells, lastTick: summary.lastTick, totals: summary.totals },
					{ kind: "consumer", ...getConsumerSummary(consumerPopulation) },
				],
				maxPerCell: community.maxPerCell,
				groups: { regions: regions.regionCount, occupied, divergence },
				// The habitat conditions that change with the season.
				conditions: { temperature: Float32Array.from(habitat.conditions.temperature), light: Float32Array.from(habitat.conditions.light) },
				cells: {
					waterFill: getResourceFill(habitat, "water"),
					nutrientFill: getResourceFill(habitat, "nutrients"),
					count: counts,
					...traitMeans,
					region: Int32Array.from(regions.regionOfCell),
				},
				// Kept apart from `cells`, whose arrays are all the producers'.
				consumerCells: { count: consumerCounts },
			};
		},
	};
}
