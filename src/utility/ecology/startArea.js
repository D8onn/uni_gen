// The `start` setting: where the founders are placed. `random` (the default) draws from all land; `cells:<ids and ranges>` draws from those cells only.

export const MAX_START_LENGTH = 4000;
const START_HINT = "start must be random or cells:<ids and ranges>, such as cells:10-20,33.";
const TOKEN = /^(\d{1,15})(?:-(\d{1,15}))?$/;

// The `[first, last]` runs of consecutive ids in `ids`, sorted and de-duplicated.
function runsOf(ids) {
	const sorted = [...new Set(ids)].sort((a, b) => a - b);
	const runs = [];
	for (const id of sorted) {
		const last = runs[runs.length - 1];
		if (last !== undefined && id === last[1] + 1) last[1] = id;
		else runs.push([id, id]);
	}
	return runs;
}

function formatRuns(runs) {
	return `cells:${runs.map(([first, last]) => (first === last ? `${first}` : `${first}-${last}`)).join(",")}`;
}

/** The canonical `cells:` setting for cell ids: sorted, de-duplicated, consecutive ids merged into ranges (`cells:10-20,33`). No ids give `random`. */
export function formatStart(ids) {
	const runs = runsOf(ids);
	return runs.length === 0 ? "random" : formatRuns(runs);
}

// The `[first, last]` runs a `cells:` setting names, merged where they overlap or touch; throws a RangeError for bad syntax or a value over the cap.
function parseRuns(start) {
	if (start.length > MAX_START_LENGTH) throw new RangeError(`start must be at most ${MAX_START_LENGTH} characters; draw a smaller area.`);
	if (!start.startsWith("cells:")) throw new RangeError(START_HINT);
	const runs = start
		.slice("cells:".length)
		.split(",")
		.map((token) => {
			const match = TOKEN.exec(token);
			if (match === null) throw new RangeError(`${START_HINT} "${token}" is not a cell id or a range such as 10-20.`);
			const first = Number(match[1]);
			const last = match[2] === undefined ? first : Number(match[2]);
			if (last < first) throw new RangeError(`start range ${token} runs backwards; write it as ${last}-${first}.`);
			return [first, last];
		})
		.sort((a, b) => a[0] - b[0]);
	const merged = [];
	for (const [first, last] of runs) {
		const previous = merged[merged.length - 1];
		if (previous !== undefined && first <= previous[1] + 1) previous[1] = Math.max(previous[1], last);
		else merged.push([first, last]);
	}
	return merged;
}

/** Checks a `start` value and returns its clean fields: `{}` for `random` or a missing value, else `{ start }` in canonical form. Throws a RangeError for bad syntax or a value over 4,000 characters. */
export function validateStart(start = "random") {
	if (typeof start !== "string") throw new RangeError(START_HINT);
	if (start === "random") return {};
	return { start: formatRuns(parseRuns(start)) };
}

/**
 * The ascending cell ids of a valid `start` value, or null for `random`. Ids from `cellCount` up are not expanded (a huge range stays cheap): the first
 * one is kept so that `createPopulation` can name it as not on the globe.
 */
export function startCellIds(start, cellCount) {
	if (start === undefined || start === "random") return null;
	const ids = [];
	for (const [first, last] of parseRuns(start)) {
		for (let id = first; id <= Math.min(last, Math.max(first, cellCount)); id++) ids.push(id);
	}
	return ids;
}
