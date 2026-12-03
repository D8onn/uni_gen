import assert from "node:assert/strict";
import test from "node:test";
import { parseSimulationParams, readableQuery, toSearchParams, validateSimulationParams } from "../src/utility/ecology/simulationParams.js";
import { formatStart, MAX_START_LENGTH, startCellIds, validateStart } from "../src/utility/ecology/startArea.js";

const PARAMS = { seed: 7, founders: 60, producerPreset: "evolving", dispersal: 0.2, speed: 10 };

test("cell ids encode canonically: sorted, de-duplicated, consecutive ids merged into ranges", () => {
	assert.equal(formatStart([33, 12, 10, 11, 20, 13, 14, 15, 16, 17, 18, 19, 10, 20]), "cells:10-20,33");
	assert.equal(formatStart([5]), "cells:5");
	assert.equal(formatStart([4, 5]), "cells:4-5");
	assert.equal(formatStart([9, 7, 5]), "cells:5,7,9");
	assert.equal(formatStart(new Set([2, 1, 0])), "cells:0-2");
	assert.equal(formatStart([]), "random");
});

test("a start value decodes to its ascending ids and re-encodes to the same canonical form", () => {
	assert.deepEqual(startCellIds("cells:10-12,33", 100), [10, 11, 12, 33]);
	assert.equal(startCellIds("random", 100), null);
	assert.equal(startCellIds(undefined, 100), null);
	for (const ids of [[0], [3, 4, 5, 9], [0, 2, 4, 6, 8], [99, 98, 50]]) {
		const start = formatStart(ids);
		assert.deepEqual(startCellIds(start, 100), [...new Set(ids)].sort((a, b) => a - b));
		assert.deepEqual(validateStart(start), { start });
	}
});

test("validation canonicalises: unsorted, overlapping, touching, and repeated entries merge", () => {
	assert.deepEqual(validateStart("cells:33,10-15,12-20,21,10"), { start: "cells:10-21,33" });
	assert.deepEqual(validateStart("cells:5,5,5"), { start: "cells:5" });
	assert.deepEqual(validateStart("cells:007,8"), { start: "cells:7-8" });
	assert.deepEqual(validateStart("random"), {});
	assert.deepEqual(validateStart(undefined), {});
});

test("bad start syntax is rejected with a message that names the problem", () => {
	const hint = /start must be random or cells:<ids and ranges>, such as cells:10-20,33\./;
	for (const bad of ["", "cells", "cells:", "Random", "cell:5", "region:1", " cells:1", "cells:1 ", "cells:1,,2", "cells:1,", "cells:,1", "cells:a", "cells:-5", "cells:5-", "cells:1-2-3", "cells:1.5", "cells: 1", "cells:1;2"]) {
		assert.throws(() => validateStart(bad), (error) => error instanceof RangeError && hint.test(error.message), JSON.stringify(bad));
	}
	assert.throws(() => validateStart("cells:20-10"), /range 20-10 runs backwards; write it as 10-20/);
	assert.throws(() => validateStart("cells:5,x7"), /"x7" is not a cell id or a range/);
	assert.throws(() => validateStart(42), RangeError);
});

test("a start value over 4,000 characters is rejected, and the longest that fits is accepted", () => {
	const ids = (count) => Array.from({ length: count }, (_, index) => index * 2);
	let count = 1;
	while (formatStart(ids(count + 1)).length <= MAX_START_LENGTH) count++;
	const longest = formatStart(ids(count));
	assert.ok(longest.length <= MAX_START_LENGTH && longest.length > MAX_START_LENGTH - 10);
	assert.deepEqual(validateStart(longest), { start: longest });
	assert.throws(() => validateStart(formatStart(ids(count + 1))), /at most 4000 characters; draw a smaller area/);
	const padded = `cells:${"0,".repeat(MAX_START_LENGTH)}1`;
	assert.throws(() => validateStart(padded), /at most 4000 characters/);
});

test("a huge range is never expanded past the globe", () => {
	const ids = startCellIds("cells:5-4294967295", 100);
	assert.deepEqual(ids.slice(0, 3), [5, 6, 7]);
	assert.equal(ids.length, 100 - 5 + 1); // up to and including the first id off the globe
	assert.equal(ids.at(-1), 100);
	assert.deepEqual(startCellIds("cells:500-600", 100), [500]);
});

test("start is a URL setting: random is the default and left out, cells are stored canonically", () => {
	assert.equal(parseSimulationParams("?seed=7").start, undefined);
	assert.equal(parseSimulationParams("?seed=7&start=random").start, undefined);
	assert.equal(toSearchParams(parseSimulationParams("?seed=7&start=random")).has("start"), false);
	const params = parseSimulationParams("?seed=7&start=cells%3A33%2C10-12%2C11-15");
	assert.equal(params.start, "cells:10-15,33");
	const query = toSearchParams(params);
	assert.equal(query.get("start"), "cells:10-15,33");
	assert.equal(query.toString(), "seed=7&founders=1000&producerPreset=evolving&dispersal=0.1&speed=10&start=cells%3A10-15%2C33");
	assert.deepEqual(parseSimulationParams(`?${query}`), params);
	const readable = readableQuery(query);
	assert.equal(readable, "seed=7&founders=1000&producerPreset=evolving&dispersal=0.1&speed=10&start=cells:10-15,33");
	assert.deepEqual(parseSimulationParams(`?${readable}`), params); // the readable form loads the same
	assert.equal(validateSimulationParams({ ...PARAMS, start: "random" }).start, undefined);
	assert.equal(validateSimulationParams({ ...PARAMS, start: "cells:1-3" }).start, "cells:1-3");
});

test("the page rejects a bad start in the URL or the panel's entered settings", () => {
	assert.throws(() => parseSimulationParams("?seed=7&start=cells:"), /start must be random or cells:/);
	assert.throws(() => parseSimulationParams("?seed=7&start="), /start must be random or cells:/);
	assert.throws(() => validateSimulationParams({ ...PARAMS, start: "cells:9-3" }), /runs backwards/);
});
