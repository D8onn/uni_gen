// The run's history: one sample every `HISTORY_INTERVAL` ticks, kept as columns for the whole run. The worker records it and sends the page increments; the page accumulates them and exports CSV. No DOM or worker, so Node tests cover it.
import { getGroupDivergence, TRAITS } from "./population.js";

export const HISTORY_INTERVAL = 10;

// The columns of a sample, in CSV order. `count` is the producers and `consumers` the consumers alive; `births` and `deaths` are cumulative since tick 0 (the producer population's `totals`, deaths summed over causes), as `consumerBirths` and `consumerDeaths` are for consumers; `consumerEnergy` is the mean energy of the living consumers. The means, mean energy, and divergences are null when there is nothing to report (an empty population, or no variation between regions).
export const HISTORY_COLUMNS = ["tick", "count", "temperatureOptimum", "moistureOptimum", "births", "deaths", "temperatureDivergence", "moistureDivergence", "consumers", "consumerBirths", "consumerDeaths", "consumerEnergy"];

export function createHistory() {
	return Object.fromEntries(HISTORY_COLUMNS.map((column) => [column, []]));
}

export function historyLength(history) {
	return history.tick.length;
}

// The mean of each trait in one pass, summed in organism order as `summarizeTraits` does so the means are identical to its; null for an empty population. It skips the standard deviation, which would cost about as much again.
function meanTraits(organisms) {
	if (organisms.length === 0) return null;
	const sums = TRAITS.map(() => 0);
	for (const { traits } of organisms) {
		for (let index = 0; index < TRAITS.length; index++) sums[index] += traits[TRAITS[index]];
	}
	return sums.map((sum) => sum / organisms.length);
}

// A population's cumulative deaths, over all causes.
const totalDeaths = ({ totals }) => Object.values(totals.deaths).reduce((total, deaths) => total + deaths, 0);

// Appends the current state of the producer population and of the consumer population (a run always has one, empty without consumers) as one sample; `regionOfCell` maps each cell id to its dispersal region (see `getGroupDivergence`).
export function recordSample(history, population, regionOfCell, consumerPopulation) {
	const { organisms, totals } = population;
	const means = meanTraits(organisms);
	const { divergence } = getGroupDivergence(population, regionOfCell);
	const [temperature, moisture] = TRAITS;
	const consumers = consumerPopulation.organisms;
	const sample = {
		tick: population.tick,
		count: organisms.length,
		temperatureOptimum: means?.[0] ?? null,
		moistureOptimum: means?.[1] ?? null,
		births: totals.births,
		deaths: totalDeaths(population),
		temperatureDivergence: divergence?.[temperature].betweenShare ?? null,
		moistureDivergence: divergence?.[moisture].betweenShare ?? null,
		consumers: consumers.length,
		consumerBirths: consumerPopulation.totals.births,
		consumerDeaths: totalDeaths(consumerPopulation),
		consumerEnergy: consumers.length === 0 ? null : consumers.reduce((total, { energy }) => total + energy, 0) / consumers.length,
	};
	for (const column of HISTORY_COLUMNS) history[column].push(sample[column]);
}

// The samples from index `start` on, as `{ start, columns }`: what the page has not received when it holds `start` samples.
export function historyIncrement(history, start) {
	return { start, columns: Object.fromEntries(HISTORY_COLUMNS.map((column) => [column, history[column].slice(start)])) };
}

// Adds an increment to the page's history in place: the samples before `start` are kept and the rest replaced, so a restart (start 0) clears it and a repeated increment changes nothing. A `start` beyond the held samples would leave a gap and throws a RangeError.
export function applyIncrement(history, { start, columns }) {
	if (!Number.isInteger(start) || start < 0 || start > historyLength(history)) {
		throw new RangeError(`The history increment starts at sample ${start}, but ${historyLength(history)} samples are held.`);
	}
	for (const column of HISTORY_COLUMNS) {
		history[column].length = start;
		for (const value of columns[column]) history[column].push(value);
	}
	return history;
}

// The history as CSV text with a header row and one row per sample; an empty value is a null.
export function historyToCsv(history) {
	const rows = history.tick.map((_, index) => HISTORY_COLUMNS.map((column) => history[column][index] ?? "").join(","));
	return [HISTORY_COLUMNS.join(","), ...rows].map((row) => `${row}\n`).join("");
}
