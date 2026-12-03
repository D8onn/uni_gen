// Per-cell habitat conditions and resource stocks, kept apart from the generated world; see the README.
import { createSeasonProfile, DEFAULT_SEASON, getSeasonalConditions, TICKS_PER_DAY } from "./seasons.js";

export const RESOURCES = ["water", "nutrients"];
export const DEFAULT_RESOURCE_RATES = {
	water: { regeneration: 0.1, spread: 0.3 },
	nutrients: { regeneration: 0.02, spread: 0.05 },
};

// The kinds of numeric limit the ecology parameters use, shared with the settings table in simulationParams.js.
export const LIMIT_KINDS = {
	fraction: { min: 0, max: 1 },
	nonNegative: { min: 0, max: Infinity },
	count: { min: 1, max: Infinity, integer: true },
	degrees: { min: 0, max: 90 },
};
const LIMIT_DESCRIPTIONS = {
	fraction: "be a number from 0 to 1",
	nonNegative: "be a non-negative number",
	count: "be a positive integer",
	degrees: "be a number from 0 to 90 degrees",
};

export function isWithinLimit(kind, value) {
	const { min, max, integer } = LIMIT_KINDS[kind];
	return (integer ? Number.isInteger(value) : Number.isFinite(value)) && value >= min && value <= max;
}

// The end of a "<name> must ..." message for `kind`.
export function describeLimit(kind) {
	return LIMIT_DESCRIPTIONS[kind];
}

function resolveRates(rates) {
	for (const resource of Object.keys(rates)) {
		if (!RESOURCES.includes(resource)) throw new RangeError(`Unknown resource: ${resource}.`);
	}
	return Object.fromEntries(
		RESOURCES.map((resource) => {
			const resolved = { ...DEFAULT_RESOURCE_RATES[resource], ...rates[resource] };
			for (const [name, value] of Object.entries(resolved)) {
				if (!isWithinLimit("fraction", value)) {
					throw new RangeError(`${resource} ${name} must ${describeLimit("fraction")}.`);
				}
			}
			return [resource, resolved];
		})
	);
}

function resolveSeason(season) {
	for (const name of Object.keys(season)) {
		if (!(name in DEFAULT_SEASON)) throw new RangeError(`Unknown season setting: ${name}.`);
	}
	const resolved = { ...DEFAULT_SEASON, ...season };
	if (!isWithinLimit("degrees", resolved.axialTilt)) throw new RangeError(`axialTilt must ${describeLimit("degrees")}.`);
	if (!isWithinLimit("count", resolved.yearDays)) throw new RangeError(`yearDays must ${describeLimit("count")}.`);
	return resolved;
}

function checkCellId(habitat, cellId) {
	if (!Number.isInteger(cellId) || cellId < 0 || cellId >= habitat.neighbors.length) {
		throw new RangeError(`Unknown cell id: ${cellId}.`);
	}
}

function checkResource(resource) {
	if (!RESOURCES.includes(resource)) throw new RangeError(`Unknown resource: ${resource}.`);
}

// Cells need latitude, temperature, moisture, and neighbors; the world itself is not modified.
// `season` is `{ axialTilt, yearDays }` (see DEFAULT_SEASON); with no tilt the conditions never change.
export function createHabitat(world, rates = {}, season = {}) {
	const { axialTilt, yearDays } = resolveSeason(season);
	const { cells } = world;
	const temperature = cells.map((cell) => cell.temperature);
	const moisture = cells.map((cell) => cell.moisture);
	const capacity = {
		water: [...moisture],
		nutrients: cells.map((cell) => cell.temperature * cell.moisture),
	};
	const habitat = {
		conditions: { temperature, moisture, light: cells.map((cell) => Math.cos(cell.latitude)) },
		capacity,
		resources: { water: [...capacity.water], nutrients: [...capacity.nutrients] },
		rates: resolveRates(rates),
		neighbors: cells.map((cell) => [...cell.neighbors]),
		season: null, // with a tilt, the state the conditions are recomputed from each day
	};
	if (axialTilt > 0) {
		// The world's temperature and cos(latitude) become the annual means; the year starts at an equinox, not at the mean.
		const latitude = cells.map((cell) => cell.latitude);
		const baseTemperature = [...temperature];
		const profile = createSeasonProfile({ latitude, baseTemperature }, { axialTilt, yearDays });
		habitat.season = { axialTilt, yearDays, tick: 0, latitude, baseTemperature, ...profile };
		Object.assign(habitat.conditions, getSeasonalConditions(habitat.season, 0));
	}
	return habitat;
}

export function getCellHabitat(habitat, cellId) {
	checkCellId(habitat, cellId);
	const pick = (fields) =>
		Object.fromEntries(Object.entries(fields).map(([name, values]) => [name, values[cellId]]));
	return {
		conditions: pick(habitat.conditions),
		capacity: pick(habitat.capacity),
		resources: pick(habitat.resources),
	};
}

// Removes up to `amount` of a resource from a cell and returns how much was actually taken.
export function consumeResource(habitat, cellId, resource, amount) {
	checkCellId(habitat, cellId);
	checkResource(resource);
	if (!Number.isFinite(amount) || amount < 0) {
		throw new RangeError("amount must be a non-negative number.");
	}
	const stocks = habitat.resources[resource];
	const taken = Math.min(amount, stocks[cellId]);
	stocks[cellId] -= taken;
	return taken;
}

// Each tick moves stock between neighbors toward equal fill (stock / capacity), then regenerates it.
function stepResource(habitat, resource) {
	const { neighbors } = habitat;
	const capacity = habitat.capacity[resource];
	const stocks = habitat.resources[resource];
	const { regeneration, spread } = habitat.rates[resource];
	let maxNeighbors = 1;
	for (const cellNeighbors of neighbors) maxNeighbors = Math.max(maxNeighbors, cellNeighbors.length);
	const edgeRate = spread / maxNeighbors;
	const fill = stocks.map((stock, id) => (capacity[id] > 0 ? stock / capacity[id] : 0));
	habitat.resources[resource] = stocks.map((stock, id) => {
		let inflow = 0;
		for (const neighborId of neighbors[id]) {
			inflow += Math.min(capacity[id], capacity[neighborId]) * (fill[neighborId] - fill[id]);
		}
		const transferred = stock + edgeRate * inflow;
		const regenerated = transferred + regeneration * (capacity[id] - transferred);
		// Guards against rounding just outside the bounds the rules already guarantee.
		return Math.min(capacity[id], Math.max(0, regenerated));
	});
}

// Each cell's stock as a fraction of its capacity (0 where the capacity is 0), indexed by cell id.
export function getResourceFill(habitat, resource) {
	checkResource(resource);
	const { capacity, resources } = habitat;
	const stocks = resources[resource];
	const limits = capacity[resource];
	const fill = new Float32Array(stocks.length);
	for (let id = 0; id < stocks.length; id++) fill[id] = limits[id] > 0 ? stocks[id] / limits[id] : 0;
	return fill;
}

// Moves the clock on one tick; light and temperature change only when a new day starts.
function advanceSeason(habitat) {
	const { season } = habitat;
	if (!season) return;
	season.tick += 1;
	if (season.tick % TICKS_PER_DAY === 0) Object.assign(habitat.conditions, getSeasonalConditions(season, season.tick));
}

export function stepHabitat(habitat, ticks = 1) {
	if (!Number.isInteger(ticks) || ticks < 0) {
		throw new RangeError("ticks must be a non-negative integer.");
	}
	for (let tick = 0; tick < ticks; tick++) {
		for (const resource of RESOURCES) stepResource(habitat, resource);
		advanceSeason(habitat);
	}
	return habitat;
}
