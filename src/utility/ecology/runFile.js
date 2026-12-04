// The saved-run file: a run's state as versioned JSON, and the checks that reject a file that is not for this world. No DOM or worker, so Node tests cover it.
import { getSeasonalConditions } from "./seasons.js";
import { HISTORY_COLUMNS, HISTORY_INTERVAL } from "./runHistory.js";
import { DEATH_CAUSES, DEFAULT_PRODUCER, TRAITS } from "./population.js";
import { DEFAULT_RESOURCE_RATES, RESOURCES } from "./habitat.js";
import { DEFAULT_SEASON } from "./seasons.js";
import { validateSimulationParams } from "./simulationParams.js";

export const RUN_FORMAT = "uni_gen-run";
export const RUN_VERSION = 1;

const ORGANISM_COLUMNS = ["id", "cellId", "biomass", "age", "parentId", ...TRAITS];

function reject(message) {
	throw new RangeError(message);
}

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const isCount = (value) => Number.isSafeInteger(value) && value >= 0;
// A number in `min` to `max`; unlike a bare comparison, a string, null, true, or NaN is not one.
const isInRange = (value, min, max) => typeof value === "number" && Number.isFinite(value) && value >= min && value <= max;

// A 53-bit hash, as 14 hex digits, of everything the simulation reads from `world` (its seed, and each cell's biome, latitude, temperature, moisture, and neighbours), so a run saved on another world is rejected.
export function fingerprintWorld(world) {
	let high = 0xdeadbeef;
	let low = 0x41c6ce57;
	const bits = new DataView(new ArrayBuffer(8));
	const add = (word) => {
		high = Math.imul(high ^ word, 2654435761);
		low = Math.imul(low ^ word, 1597334677);
	};
	const addNumber = (value) => {
		bits.setFloat64(0, value);
		add(bits.getInt32(0));
		add(bits.getInt32(4));
	};
	addNumber(world.seed);
	add(world.cells.length);
	for (const { biome, latitude, temperature, moisture, neighbors } of world.cells) {
		for (let index = 0; index < biome.length; index++) add(biome.charCodeAt(index));
		add(-1);
		addNumber(latitude);
		addNumber(temperature);
		addNumber(moisture);
		add(neighbors.length);
		for (const id of neighbors) add(id);
	}
	high = Math.imul(high ^ (high >>> 16), 2246822507) ^ Math.imul(low ^ (low >>> 13), 3266489909);
	low = Math.imul(low ^ (low >>> 16), 2246822507) ^ Math.imul(high ^ (high >>> 13), 3266489909);
	return (4294967296 * (2097151 & low) + (high >>> 0)).toString(16).padStart(14, "0");
}

// The file's object for a run: `{ format, version, seed, worldFingerprint, params, effective, tick, population, habitat, stop, history }`.
// `effective` is `{ species, rates, season }` with every value the run used, so the run does not depend on the code's presets and defaults of the day it is loaded; `params` is what the panel and URL show.
// Besides that only the state that changes is kept: the population's organisms (as one array per field) and tallies, the habitat's resource stocks, and the history; the rest is built again from `effective` and the world.
export function createRunFile({ params, effective, worldFingerprint, population, habitat, spent, extinctTick, history }) {
	return {
		format: RUN_FORMAT,
		version: RUN_VERSION,
		seed: params.seed,
		worldFingerprint,
		params: { ...params },
		effective: structuredClone(effective),
		tick: population.tick,
		population: {
			nextId: population.nextId,
			lastTick: structuredClone(population.lastTick),
			totals: structuredClone(population.totals),
			dispersals: { ...population.dispersals },
			organisms: Object.fromEntries(
				ORGANISM_COLUMNS.map((column) => [column, population.organisms.map((organism) => (TRAITS.includes(column) ? organism.traits[column] : organism[column]))])
			),
		},
		habitat: { resources: { water: [...habitat.resources.water], nutrients: [...habitat.resources.nutrients] } },
		stop: { spent, extinctTick },
		history: Object.fromEntries(HISTORY_COLUMNS.map((column) => [column, [...history[column]]])),
	};
}

// A file name that says which world and tick the run is from.
export function runFileName({ seed, tick }) {
	return `uni-gen-run-seed${seed}-tick${tick}.json`;
}

/**
 * Reads the file's text and checks its format, version, and world (`{ seed, worldFingerprint }` of the world it must fit), and its settings and tick;
 * returns the file's object, with `params` validated. The state inside is checked by `restorePopulation`, `restoreHabitat`, and `validateHistory`.
 * Throws a RangeError with a message fit to show to the user.
 */
export function parseRunFile(text, { seed, worldFingerprint }) {
	let file;
	try {
		file = JSON.parse(text);
	} catch {
		reject("The file is not valid JSON, so it is not a saved run.");
	}
	if (!isObject(file) || file.format !== RUN_FORMAT) reject(`The file is not a ${RUN_FORMAT} file.`);
	if (file.version !== RUN_VERSION) reject(`The file is version ${JSON.stringify(file.version)} of the ${RUN_FORMAT} format; this page reads version ${RUN_VERSION}.`);
	if (file.seed !== seed) reject(`The run was saved for seed ${JSON.stringify(file.seed)}, but this page has the world of seed ${seed}.`);
	if (file.worldFingerprint !== worldFingerprint) reject(`The run was saved on a different world than this page's (seed ${seed} either way, but the world has changed since, for example when world generation was updated).`);
	if (!isObject(file.params)) reject("The file has no settings.");
	try {
		file.params = validateSimulationParams(file.params);
	} catch (error) {
		reject(`The file's settings are invalid: ${error.message}`);
	}
	if (file.params.seed !== seed) reject(`The file's settings are for seed ${file.params.seed}, but this page has the world of seed ${seed}.`);
	if (!isCount(file.tick)) reject("The file's tick must be a non-negative integer.");
	for (const part of ["effective", "population", "habitat", "stop", "history"]) if (!isObject(file[part])) reject(`The file has no ${part}.`);
	return file;
}

// Whether `value` is an object with exactly the keys of `template`.
const hasKeysOf = (value, template) => isObject(value) && Object.keys(value).length === Object.keys(template).length && Object.keys(template).every((key) => Object.hasOwn(value, key));

/**
 * The file's effective settings, `{ species, rates, season }`, checked to have every value the model has (none left to today's defaults) and nothing else;
 * the values themselves are checked when the habitat and population are built from them. Throws a RangeError.
 */
export function validateEffective(data) {
	if (!isObject(data)) reject("The file has no effective settings.");
	const { species, rates, season } = data;
	const complete =
		hasKeysOf(species, DEFAULT_PRODUCER) &&
		hasKeysOf(species.uptake, DEFAULT_PRODUCER.uptake) &&
		hasKeysOf(species.founderTraits, DEFAULT_PRODUCER.founderTraits) &&
		hasKeysOf(rates, DEFAULT_RESOURCE_RATES) &&
		RESOURCES.every((resource) => hasKeysOf(rates[resource], DEFAULT_RESOURCE_RATES[resource])) &&
		hasKeysOf(season, DEFAULT_SEASON);
	if (!complete) reject("The file's effective settings are incomplete or have unknown settings.");
	return { species, rates, season };
}

function readTally(tally, name) {
	if (!isObject(tally) || !isCount(tally.births) || !isObject(tally.deaths) || DEATH_CAUSES.some((cause) => !isCount(tally.deaths[cause]))) {
		reject(`The file's ${name} is malformed.`);
	}
	return { births: tally.births, deaths: Object.fromEntries(DEATH_CAUSES.map((cause) => [cause, tally.deaths[cause]])) };
}

/**
 * Sets a population just made, with no founders and from the file's effective settings (see `createPopulation`), to the file's state at `tick`, checking each organism against its cells and every number to be a number; throws a RangeError, leaving the population half set, so only call it on one that is thrown away on failure.
 */
export function restorePopulation(population, data, tick) {
	const { nextId, lastTick, totals, dispersals, organisms: columns } = data;
	if (!isCount(nextId)) reject("The file's next organism id is malformed.");
	if (!isObject(dispersals) || !isCount(dispersals.lastTick) || !isCount(dispersals.total)) reject("The file's dispersal counts are malformed.");
	if (dispersals.lastTick > dispersals.total) reject("The file's last-tick dispersals are more than its total.");
	if (!isObject(columns) || ORGANISM_COLUMNS.some((column) => !Array.isArray(columns[column]))) reject("The file's organisms are malformed.");
	const count = columns.id.length;
	if (ORGANISM_COLUMNS.some((column) => columns[column].length !== count)) reject("The file's organism columns differ in length.");
	const cellCount = population.habitable.length;
	const organisms = [];
	const perCell = new Map();
	let previousId = -1;
	for (let index = 0; index < count; index++) {
		const { id, cellId, biomass, age, parentId } = Object.fromEntries(ORGANISM_COLUMNS.map((column) => [column, columns[column][index]]));
		const traits = Object.fromEntries(TRAITS.map((trait) => [trait, columns[trait][index]]));
		const problem =
			(!isCount(id) || id <= previousId || id >= nextId) ? "an id that is not increasing and below the next id"
			: (!isCount(cellId) || cellId >= cellCount || !population.habitable[cellId]) ? "a cell that is not land on this globe"
			: (!(typeof biomass === "number" && Number.isFinite(biomass) && biomass >= 0)) ? "a biomass that is not a non-negative number"
			: !isCount(age) ? "an age that is not a non-negative integer"
			: (parentId !== null && (!isCount(parentId) || parentId >= nextId)) ? "a parent id that is not null or an organism id"
			: TRAITS.some((trait) => !isInRange(traits[trait], 0, 1)) ? "a trait outside 0 to 1"
			: null;
		if (problem !== null) reject(`The file's organism ${index} has ${problem}.`);
		perCell.set(cellId, (perCell.get(cellId) ?? 0) + 1);
		if (perCell.get(cellId) > population.species.maxPerCell) reject(`The file has more than ${population.species.maxPerCell} organisms in cell ${cellId}.`);
		previousId = id;
		organisms.push({ id, cellId, biomass, age, parentId, traits });
	}
	if (count > population.species.maxOrganisms) reject(`The file has ${count} organisms, over the limit of ${population.species.maxOrganisms}.`);
	Object.assign(population, {
		tick,
		nextId,
		organisms,
		lastTick: readTally(lastTick, "last-tick tally"),
		totals: readTally(totals, "totals"),
		dispersals: { lastTick: dispersals.lastTick, total: dispersals.total },
	});
}

/**
 * Sets a habitat just made for the same world and settings to the file's resource stocks at `tick`; with seasons, also the clock and the day's conditions, which depend only on the tick.
 * Throws a RangeError if a stock is missing or outside 0 to its capacity.
 */
export function restoreHabitat(habitat, data, tick) {
	const resources = {};
	for (const resource of RESOURCES) {
		const stocks = data.resources?.[resource];
		const capacity = habitat.capacity[resource];
		if (!Array.isArray(stocks) || stocks.length !== capacity.length) reject(`The file's ${resource} stocks do not match this world's cells.`);
		if (stocks.some((stock, id) => !isInRange(stock, 0, capacity[id]))) reject(`The file has a ${resource} stock outside 0 to its cell's capacity.`);
		resources[resource] = [...stocks];
	}
	habitat.resources = resources;
	if (habitat.season !== null) {
		habitat.season.tick = tick;
		Object.assign(habitat.conditions, getSeasonalConditions(habitat.season, tick));
	}
}

// The file's history as clean columns, checked to hold the samples a run at `tick` has (one every `HISTORY_INTERVAL` ticks from tick 0); throws a RangeError otherwise.
export function validateHistory(data, tick) {
	const length = Math.floor(tick / HISTORY_INTERVAL) + 1;
	const history = {};
	for (const column of HISTORY_COLUMNS) {
		const values = data[column];
		if (!Array.isArray(values) || values.length !== length) reject(`The file's history should have ${length} samples in each column for tick ${tick}.`);
		const valid = column === "tick" ? (value, index) => value === index * HISTORY_INTERVAL : (value) => value === null || Number.isFinite(value);
		if (!values.every(valid)) reject(`The file's history column ${column} is malformed.`);
		history[column] = [...values];
	}
	return history;
}

// The file's stop-condition state: whether the condition has fired, and the tick the population went extinct (null while it has not, so with `count` organisms alive it must be null).
export function validateStopState({ spent, extinctTick }, tick, count) {
	if (typeof spent !== "boolean" || (extinctTick !== null && !(isCount(extinctTick) && extinctTick <= tick && count === 0))) reject("The file's stop-condition state is malformed.");
	return { spent, extinctTick };
}
