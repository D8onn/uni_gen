// The saved-run file: a run's state as versioned JSON, and the checks that reject a file that is not for this world. No DOM or worker, so Node tests cover it.
import { getSeasonalConditions } from "./seasons.js";
import { HISTORY_COLUMNS, HISTORY_INTERVAL } from "./runHistory.js";
import { DEATH_CAUSES, DEFAULT_CONSUMER, DEFAULT_PRODUCER, getCellViews, TRAITS } from "./population.js";
import { DEFAULT_RESOURCE_RATES, RESOURCES } from "./habitat.js";
import { DEFAULT_SEASON } from "./seasons.js";
import { validateSimulationParams } from "./simulationParams.js";

export const RUN_FORMAT = "uni_gen-run";
export const RUN_VERSION = 4;

// The columns each kind of population keeps its organisms in (one array per field).
const ORGANISM_COLUMNS = {
	producer: ["id", "cellId", "biomass", "age", "parentId", ...TRAITS],
	consumer: ["id", "cellId", "energy", "age", "parentId"],
};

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

// The file's object for a run: `{ format, version, seed, worldFingerprint, params, effective, tick, nextId, populations, habitat, stop, history }`.
// `effective` is `{ species, rates, season }` with every value the run used, so the run does not depend on the code's presets and defaults of the day it is loaded; `species` lists every species' settings in population order (the producer's, then the consumer's); `params` is what the panel and URL show.
// Besides that only the state that changes is kept: the community's tick and one id counter, each population's `kind`, organisms (as one array per field), tallies and dispersal counts, the habitat's resource stocks, and the history; the rest is built again from `effective` and the world.
// Version 2 had no consumer movement settings, and version 1 held the one producer population as `population`, with its own `nextId`, and `effective.species` was that species' settings; `parseRunFile` converts both.
export function createRunFile({ params, effective, worldFingerprint, community, habitat, spent, extinctTick, history }) {
	return {
		format: RUN_FORMAT,
		version: RUN_VERSION,
		seed: params.seed,
		worldFingerprint,
		params: { ...params },
		effective: structuredClone(effective),
		tick: community.tick,
		nextId: community.nextId,
		populations: community.populations.map((population) => ({
			kind: population.kind,
			lastTick: structuredClone(population.lastTick),
			totals: structuredClone(population.totals),
			dispersals: { ...population.dispersals },
			organisms: Object.fromEntries(
				ORGANISM_COLUMNS[population.kind].map((column) => [column, population.organisms.map((organism) => (TRAITS.includes(column) ? organism.traits[column] : organism[column]))])
			),
		})),
		habitat: { resources: { water: [...habitat.resources.water], nutrients: [...habitat.resources.nutrients] } },
		stop: { spent, extinctTick },
		history: Object.fromEntries(HISTORY_COLUMNS.map((column) => [column, [...history[column]]])),
	};
}

/**
 * A version 1 file's object as a version 2 one, losslessly: the one population becomes the community's first (producer) population and its `nextId` the community's, `effective.species` becomes a list of the producer's settings and the default consumer settings,
 * a consumer population with no organisms is added, and the history gets a `consumers` column of zeros (a version 1 run had none). A part that is missing or not an object is left out for the checks that follow to reject.
 */
function convertVersion1(file) {
	const { population, effective, history } = file;
	const converted = { ...file, version: 2 };
	delete converted.population;
	if (isObject(effective)) converted.effective = { ...effective, species: [effective.species, { ...DEFAULT_CONSUMER }] };
	if (isObject(population)) {
		const { nextId, ...kept } = population;
		const consumers = { kind: "consumer", lastTick: emptyTally(), totals: emptyTally(), dispersals: { lastTick: 0, total: 0 }, organisms: Object.fromEntries(ORGANISM_COLUMNS.consumer.map((column) => [column, []])) };
		converted.nextId = nextId;
		converted.populations = [{ kind: "producer", ...kept }, consumers];
	}
	if (isObject(history)) converted.history = { ...history, consumers: Array.isArray(history.tick) ? history.tick.map(() => 0) : [] };
	return converted;
}

// A version 2 file's object as a version 3 one, losslessly: version 2 consumers did not move, so the consumer settings get a move chance of 0 (the move cost, which then never applies, is the default).
function convertVersion2(file) {
	const converted = { ...file, version: 3 };
	const { effective } = file;
	if (isObject(effective) && Array.isArray(effective.species) && isObject(effective.species[1])) {
		const [producer, consumer, ...others] = effective.species;
		converted.effective = { ...effective, species: [producer, { ...consumer, moveChance: 0, moveCost: DEFAULT_CONSUMER.moveCost }, ...others] };
	}
	return converted;
}

// A version 3 file's object as a version 4 one, losslessly: the consumer series version 3 did not record are null in every sample it holds, not made up.
function convertVersion3(file) {
	const converted = { ...file, version: RUN_VERSION };
	const { history } = file;
	if (isObject(history)) {
		const unrecorded = () => (Array.isArray(history.tick) ? history.tick.map(() => null) : []);
		converted.history = { ...history, consumerBirths: unrecorded(), consumerDeaths: unrecorded(), consumerEnergy: unrecorded() };
	}
	return converted;
}

function emptyTally() {
	return { births: 0, deaths: Object.fromEntries(DEATH_CAUSES.map((cause) => [cause, 0])) };
}

// A file name that says which world and tick the run is from.
export function runFileName({ seed, tick }) {
	return `uni-gen-run-seed${seed}-tick${tick}.json`;
}

/**
 * Reads the file's text (versions 1 to 3 are converted to version 4, see `createRunFile`) and checks its format, version, and world (`{ seed, worldFingerprint }` of the world it must fit), and its settings and tick;
 * returns the file's object, with `params` validated. The state inside is checked by `restoreCommunity`, `restoreHabitat`, and `validateHistory`.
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
	if (![1, 2, 3, RUN_VERSION].includes(file.version)) reject(`The file is version ${JSON.stringify(file.version)} of the ${RUN_FORMAT} format; this page reads versions 1, 2, 3 and ${RUN_VERSION}.`);
	if (file.version === 1) file = convertVersion1(file);
	if (file.version === 2) file = convertVersion2(file);
	if (file.version === 3) file = convertVersion3(file);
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
	for (const part of ["effective", "habitat", "stop", "history"]) if (!isObject(file[part])) reject(`The file has no ${part}.`);
	if (!Array.isArray(file.populations)) reject("The file has no population.");
	return file;
}

// Whether `value` is an object with exactly the keys of `template`.
const hasKeysOf = (value, template) => isObject(value) && Object.keys(value).length === Object.keys(template).length && Object.keys(template).every((key) => Object.hasOwn(value, key));

/**
 * The file's effective settings, `{ species, rates, season }` with `species` the list of the producer's and the consumer's settings, checked to have every value the model has (none left to today's defaults) and nothing else;
 * the values themselves are checked when the habitat and community are built from them. Throws a RangeError.
 */
export function validateEffective(data) {
	if (!isObject(data)) reject("The file has no effective settings.");
	const { species, rates, season } = data;
	const complete =
		Array.isArray(species) &&
		species.length === 2 &&
		hasKeysOf(species[0], DEFAULT_PRODUCER) &&
		hasKeysOf(species[0].uptake, DEFAULT_PRODUCER.uptake) &&
		hasKeysOf(species[0].founderTraits, DEFAULT_PRODUCER.founderTraits) &&
		hasKeysOf(species[1], DEFAULT_CONSUMER) &&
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

// One population's organisms from the file's columns, each checked against the globe, the shared `nextId`, and `ids` (the ids of the populations read so far, which this adds to); `perCell` counts the community's organisms in each cell.
function readOrganisms(population, columns, nextId, ids, perCell) {
	const names = ORGANISM_COLUMNS[population.kind];
	if (!isObject(columns) || names.some((column) => !Array.isArray(columns[column]))) reject("The file's organisms are malformed.");
	const count = columns.id.length;
	if (names.some((column) => columns[column].length !== count)) reject("The file's organism columns differ in length.");
	const cellCount = population.habitable.length;
	const organisms = [];
	let previousId = -1;
	for (let index = 0; index < count; index++) {
		const { id, cellId, biomass, energy, age, parentId } = Object.fromEntries(names.map((column) => [column, columns[column][index]]));
		const traits = population.kind === "producer" ? Object.fromEntries(TRAITS.map((trait) => [trait, columns[trait][index]])) : null;
		const problem =
			(!isCount(id) || id <= previousId || id >= nextId || ids.has(id)) ? "an id that is not increasing and below the next id"
			: (!isCount(cellId) || cellId >= cellCount || !population.habitable[cellId]) ? "a cell that is not land on this globe"
			: (population.kind === "producer" && !(typeof biomass === "number" && Number.isFinite(biomass) && biomass >= 0)) ? "a biomass that is not a non-negative number"
			: (population.kind === "consumer" && !(typeof energy === "number" && Number.isFinite(energy) && energy > 0)) ? "an energy that is not a positive number"
			: !isCount(age) ? "an age that is not a non-negative integer"
			: (parentId !== null && (!isCount(parentId) || parentId >= nextId)) ? "a parent id that is not null or an organism id"
			: traits !== null && TRAITS.some((trait) => !isInRange(traits[trait], 0, 1)) ? "a trait outside 0 to 1"
			: null;
		if (problem !== null) reject(`The file's organism ${index} has ${problem}.`);
		perCell.set(cellId, (perCell.get(cellId) ?? 0) + 1);
		previousId = id;
		ids.add(id);
		organisms.push(population.kind === "producer" ? { id, cellId, biomass, age, parentId, traits } : { id, cellId, energy, age, parentId });
	}
	return organisms;
}

/**
 * Sets a community just made, with no founders and from the file's effective settings (see `createCommunity`), to the file's state at `tick`: the clock, the one id counter, and every population
 * (the file's `populations` must be the community's, kind for kind), checking each organism against its cells, the ids of the whole community, and the shared caps, and every number to be a number.
 * Restoring the community as one object, not its populations one by one, is what keeps ids unique across species. `data` is `{ nextId, populations }`.
 * Throws a RangeError, leaving the community half set, so only call it on one that is thrown away on failure.
 */
export function restoreCommunity(community, data, tick) {
	const { nextId, populations: files } = data;
	if (!isCount(nextId)) reject("The file's next organism id is malformed.");
	const { populations, maxPerCell, maxOrganisms } = community;
	if (!Array.isArray(files) || files.length !== populations.length || files.some((file, index) => !isObject(file) || file.kind !== populations[index].kind)) {
		reject("The file's populations do not match the species of its effective settings.");
	}
	const ids = new Set();
	const perCell = new Map();
	const read = populations.map((population, index) => {
		const { lastTick, totals, dispersals, organisms: columns } = files[index];
		if (!isObject(dispersals) || !isCount(dispersals.lastTick) || !isCount(dispersals.total)) reject("The file's dispersal counts are malformed.");
		if (dispersals.lastTick > dispersals.total) reject("The file's last-tick dispersals are more than its total.");
		return {
			organisms: readOrganisms(population, columns, nextId, ids, perCell),
			lastTick: readTally(lastTick, "last-tick tally"),
			totals: readTally(totals, "totals"),
			dispersals: { lastTick: dispersals.lastTick, total: dispersals.total },
		};
	});
	for (const [cellId, count] of perCell) if (count > maxPerCell) reject(`The file has more than ${maxPerCell} organisms in cell ${cellId}.`);
	if (ids.size > maxOrganisms) reject(`The file has ${ids.size} organisms, over the limit of ${maxOrganisms}.`);
	community.tick = tick;
	community.nextId = nextId;
	populations.forEach((population, index) => Object.assign(population, read[index]));
	community.views = getCellViews(community);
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

// Null in the samples of a file saved before they were recorded.
const COUNT_OR_NULL_COLUMNS = new Set(["consumerBirths", "consumerDeaths"]);

// The file's history as clean columns, checked to hold the samples a run at `tick` has (one every `HISTORY_INTERVAL` ticks from tick 0); throws a RangeError otherwise.
export function validateHistory(data, tick) {
	const length = Math.floor(tick / HISTORY_INTERVAL) + 1;
	const history = {};
	for (const column of HISTORY_COLUMNS) {
		const values = data[column];
		if (!Array.isArray(values) || values.length !== length) reject(`The file's history should have ${length} samples in each column for tick ${tick}.`);
		const valid = column === "tick" ? (value, index) => value === index * HISTORY_INTERVAL : column === "consumers" ? isCount : COUNT_OR_NULL_COLUMNS.has(column) ? (value) => value === null || isCount(value) : (value) => value === null || Number.isFinite(value);
		if (!values.every(valid)) reject(`The file's history column ${column} is malformed.`);
		history[column] = [...values];
	}
	return history;
}

// The file's stop-condition state: whether the condition has fired, and the tick the producers went extinct (null while they have not, so with `count` producers alive it must be null).
export function validateStopState({ spent, extinctTick }, tick, count) {
	if (typeof spent !== "boolean" || (extinctTick !== null && !(isCount(extinctTick) && extinctTick <= tick && count === 0))) reject("The file's stop-condition state is malformed.");
	return { spent, extinctTick };
}
