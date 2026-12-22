// Settings for the browser simulation, shared by the URL, the control panel, and the worker.
import { createRandomSeed } from "../planet/seededRandom.js";
import { DEFAULT_RESOURCE_RATES, describeLimit, isWithinLimit } from "./habitat.js";
import { CONSUMER_KINDS, consumerThresholdProblem, DEFAULT_CONSUMER, DEFAULT_PRODUCER, EVOLVING_PRODUCER, SPECIES_KINDS } from "./population.js";
import { DEFAULT_SEASON } from "./seasons.js";
import { validateStart } from "./startArea.js";
import { validateStopCondition } from "./stopCondition.js";

export const PRODUCER_PRESET_NAMES = ["evolving", "neutral"];
export const PRODUCER_PRESETS = { evolving: EVOLVING_PRODUCER, neutral: {} };
export const MAX_FOUNDERS = 100000;
export const MAX_SPEED = 200;
export const DEFAULT_SIMULATION_PARAMS = { founders: 1000, producerPreset: "evolving", dispersal: 0.1, speed: 10 };

// Optional settings, one URL parameter each; `path` locates the value in the producer species, the consumer species, or the habitat rates (the season settings have none), and `kind` is a `LIMIT_KINDS` name.
export const ADVANCED_SETTINGS = [
	...[
		["selectionStrength", "Selection"],
		["mutationRate", "Mutation rate"],
		["mutationSize", "Mutation size"],
		["mortalityChance", "Mortality"],
		["reproductionChance", "Reproduction"],
		["growthRate", "Growth rate"],
		["maintenance", "Maintenance"],
		["maxPerCell", "Max per cell"],
	].map(([name, label]) => ({ name, label, group: "species", kind: SPECIES_KINDS[name], path: [name] })),
	...[
		["consumerGrazing", "Grazing", "grazing"],
		["consumerEfficiency", "Efficiency", "efficiency"],
		["consumerUpkeep", "Upkeep", "upkeep"],
		["consumerReproduction", "Repro energy", "reproductionEnergy"],
		["consumerOffspring", "Offspring energy", "offspringEnergy"],
		["consumerMaxAge", "Max age", "maxAge"],
		["consumerMove", "Move chance", "moveChance"],
		["consumerMoveCost", "Move cost", "moveCost"],
	].map(([name, label, rate]) => ({ name, label, group: "consumer", kind: CONSUMER_KINDS[rate], path: [rate] })),
	...[
		["waterRegeneration", "Water regen", "water", "regeneration"],
		["waterSpread", "Water spread", "water", "spread"],
		["nutrientRegeneration", "Nutrient regen", "nutrients", "regeneration"],
		["nutrientSpread", "Nutrient spread", "nutrients", "spread"],
	].map(([name, label, resource, rate]) => ({ name, label, group: "habitat", kind: "fraction", path: [resource, rate] })),
	{ name: "axialTilt", label: "Axial tilt (deg)", group: "season", kind: "degrees" },
	{ name: "yearDays", label: "Year (days)", group: "season", kind: "count" },
];

const NUMBER_FIELDS = ["seed", "founders", "consumers", "dispersal", "speed", ...ADVANCED_SETTINGS.map(({ name }) => name), "stopAt"];

// The value an advanced setting takes when the params leave it out: the producer preset's, the consumer's, the season's, or the habitat's default rate.
export function defaultFor(setting, producerPreset) {
	if (setting.group === "season") return DEFAULT_SEASON[setting.name];
	if (setting.group === "consumer") return DEFAULT_CONSUMER[setting.path[0]];
	if (setting.group === "species") return { ...DEFAULT_PRODUCER, ...PRODUCER_PRESETS[producerPreset] }[setting.name];
	const [resource, rate] = setting.path;
	return DEFAULT_RESOURCE_RATES[resource][rate];
}

// The producer preset name of `params`, which may still call it `species` (the setting's name before UNI-36, in old links and run files); giving both with different values is an error.
function presetOf({ producerPreset, species }) {
	if (producerPreset !== undefined && species !== undefined && producerPreset !== species) {
		throw new RangeError("producerPreset and species (its old name) differ; give only producerPreset.");
	}
	return producerPreset ?? species;
}

// Returns a clean copy of `params` (with `producerPreset`, never `species`), or throws a RangeError naming the first invalid setting; `consumers` and the advanced settings equal to their default (0 consumers, say) are left out.
export function validateSimulationParams(params) {
	const { seed, founders, dispersal, speed, consumers = 0 } = params;
	const producerPreset = presetOf(params);
	if (!Number.isSafeInteger(seed) || seed < 0 || seed > 0xffffffff) {
		throw new RangeError("seed must be an unsigned 32-bit integer.");
	}
	if (!Number.isInteger(founders) || founders < 0 || founders > MAX_FOUNDERS) {
		throw new RangeError(`founders must be an integer from 0 to ${MAX_FOUNDERS}.`);
	}
	if (!Number.isInteger(consumers) || consumers < 0 || consumers > MAX_FOUNDERS) {
		throw new RangeError(`consumers must be an integer from 0 to ${MAX_FOUNDERS}.`);
	}
	if (!PRODUCER_PRESET_NAMES.includes(producerPreset)) {
		throw new RangeError(`producerPreset must be one of: ${PRODUCER_PRESET_NAMES.join(", ")}.`);
	}
	if (!(dispersal >= 0 && dispersal <= 1)) throw new RangeError("dispersal must be a number from 0 to 1.");
	if (!Number.isInteger(speed) || speed < 1 || speed > MAX_SPEED) {
		throw new RangeError(`speed must be an integer from 1 to ${MAX_SPEED} ticks per second.`);
	}
	const clean = { seed, founders, producerPreset, dispersal, speed, ...(consumers > 0 && { consumers }) };
	for (const setting of ADVANCED_SETTINGS) {
		const value = params[setting.name];
		if (value === undefined) continue;
		if (!isWithinLimit(setting.kind, value)) throw new RangeError(`${setting.name} must ${describeLimit(setting.kind)}.`);
		if (value !== defaultFor(setting, producerPreset)) clean[setting.name] = value;
	}
	const reproductionEnergy = clean.consumerReproduction ?? DEFAULT_CONSUMER.reproductionEnergy;
	const offspringEnergy = clean.consumerOffspring ?? DEFAULT_CONSUMER.offspringEnergy;
	if (consumerThresholdProblem({ reproductionEnergy, offspringEnergy }) !== null) {
		throw new RangeError(`consumerOffspring (${offspringEnergy}) must be above 0 and below consumerReproduction (${reproductionEnergy}).`);
	}
	Object.assign(clean, validateStopCondition(params.stop, params.stopAt, { founders })); // `none`, the default, adds no keys
	Object.assign(clean, validateStart(params.start)); // `random`, the default, adds no key
	return clean;
}

// Reads settings from a query string; missing ones take their defaults, and a missing seed is random.
export function parseSimulationParams(search, { randomSeed = createRandomSeed } = {}) {
	const query = new URLSearchParams(search);
	const params = { ...DEFAULT_SIMULATION_PARAMS };
	for (const name of NUMBER_FIELDS) {
		const raw = query.get(name);
		if (raw === null) continue;
		if (raw.trim() === "") throw new RangeError(`${name} must not be empty.`);
		params[name] = Number(raw);
	}
	if (query.has("producerPreset") || query.has("species")) delete params.producerPreset;
	if (query.has("producerPreset")) params.producerPreset = query.get("producerPreset");
	if (query.has("species")) params.species = query.get("species"); // the old name; `validateSimulationParams` turns it into producerPreset
	if (query.has("stop")) params.stop = query.get("stop");
	if (query.has("start")) params.start = query.get("start");
	params.seed ??= randomSeed();
	return validateSimulationParams(params);
}

// The query string that reproduces `params`: the five basic settings, then each advanced setting that differs from its default.
export function toSearchParams(params) {
	return new URLSearchParams(validateSimulationParams(params));
}

// `query` as a string with `:` and `,` left readable (as in `start=cells:10-20,33`); both load the same.
export function readableQuery(query) {
	return query.toString().replaceAll("%3A", ":").replaceAll("%2C", ",");
}

// The producer species overrides (`species`), consumer species overrides (`consumer`), habitat rates, and season that `createCommunity` and `createHabitat` take for validated `params`.
export function resolveRun(params) {
	const species = { ...PRODUCER_PRESETS[presetOf(params)], dispersalChance: params.dispersal };
	const consumer = {};
	const rates = {};
	const season = {};
	for (const setting of ADVANCED_SETTINGS) {
		const value = params[setting.name];
		if (value === undefined) continue;
		if (setting.group === "species") {
			species[setting.name] = value;
		} else if (setting.group === "consumer") {
			consumer[setting.path[0]] = value;
		} else if (setting.group === "season") {
			season[setting.name] = value;
		} else {
			const [resource, rate] = setting.path;
			rates[resource] = { ...rates[resource], [rate]: value };
		}
	}
	return { species, consumer, rates, season };
}

// Every advanced setting's value for `params`, whether given or defaulted.
export function effectiveSettings(params) {
	return Object.fromEntries(ADVANCED_SETTINGS.map((setting) => [setting.name, params[setting.name] ?? defaultFor(setting, presetOf(params))]));
}

// `params` with the dispersal and every advanced setting set to the effective settings' values (the ones a saved run used; `species` is the list of the producer's and the consumer's settings), keeping only those that differ from today's defaults; the settings with no URL parameter (the producer's `maxAge`, `uptake`, the biomass thresholds, `founderTraits`, `maxOrganisms`) are not in the result.
export function withEffectiveSettings(params, { species: [producer, consumer], rates, season }) {
	const merged = { ...params, dispersal: producer.dispersalChance };
	for (const { name, group, path } of ADVANCED_SETTINGS) {
		merged[name] = group === "species" ? producer[name] : group === "consumer" ? consumer[path[0]] : group === "season" ? season[name] : rates[path[0]][path[1]];
	}
	return validateSimulationParams(merged);
}

// The advanced values to show after the producer preset changes: a setting whose default differs between the two presets takes the new preset's default; the rest keep the values shown.
export function refillForPreset(values, fromPreset, toPreset) {
	return Object.fromEntries(
		ADVANCED_SETTINGS.map((setting) => {
			const from = defaultFor(setting, fromPreset);
			const to = defaultFor(setting, toPreset);
			return [setting.name, from === to ? values[setting.name] : to];
		})
	);
}
