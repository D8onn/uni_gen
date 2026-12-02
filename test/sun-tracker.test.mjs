import assert from "node:assert/strict";
import test from "node:test";
import { getSunDirection, TICKS_PER_DAY } from "../src/utility/ecology/seasons.js";
import { createSunTracker, HOLD_ABOVE_TICKS_PER_SECOND, RELEASE_BELOW_TICKS_PER_SECOND } from "../src/utility/ecology/sunTracker.js";

const SEASON = { axialTilt: 23.4, yearDays: 50 };
const SNAPSHOT_MS = 100;

// Feeds a tracker snapshots every 100 ms for `seconds` of a run at `rate` ticks a second, from `tick`, and returns the sun directions and the ending tick.
function run(tracker, { tick = 0, time = 0, rate, seconds, running = true, params = SEASON }) {
	const directions = [];
	for (let step = 0; step < (seconds * 1000) / SNAPSHOT_MS; step++) {
		time += SNAPSHOT_MS;
		tick += Math.round((rate * SNAPSHOT_MS) / 1000);
		directions.push({ tick, time, direction: tracker.update({ tick, running, params }, time) });
	}
	return { directions, tick, time };
}

// Day and night as the globe shows them: the sun's height above the horizon over the +z side (the view the camera starts at).
const brightness = ([, , z]) => Math.max(0, z);
const count = (values, test) => values.filter(test).length;
// How many times a second the +z side swings between bright and dark.
function flashesPerSecond(directions, seconds) {
	let flashes = 0;
	let state = null;
	for (const { direction } of directions) {
		const next = brightness(direction) > 0.5 ? "day" : brightness(direction) < 0.05 ? "night" : state;
		if (state !== null && next !== state) flashes += 1;
		state = next;
	}
	return flashes / seconds;
}

test("the limit is one day of sun motion per 2 seconds, 30 ticks a second at 60 ticks a day", () => {
	assert.equal(TICKS_PER_DAY, 60);
	assert.equal(HOLD_ABOVE_TICKS_PER_SECOND, 30);
	assert.ok(RELEASE_BELOW_TICKS_PER_SECOND < HOLD_ABOVE_TICKS_PER_SECOND);
});

test("at or below the limit the sun turns once a day, exactly where the tick puts it", () => {
	for (const rate of [10, 20, 30]) {
		const tracker = createSunTracker();
		const { directions } = run(tracker, { rate, seconds: 4, tick: 600 });
		for (const { tick, direction } of directions) {
			const expected = getSunDirection(tick, SEASON);
			direction.forEach((value, index) => assert.ok(Math.abs(value - expected[index]) < 1e-9, `${rate} ticks a second, tick ${tick}`));
		}
	}
});

test("above the limit the sun stops turning, holds midday over +z, and follows only the declination", () => {
	const tracker = createSunTracker();
	const { directions } = run(tracker, { rate: 100, seconds: 10 });
	const held = directions.filter(({ time }) => time > 3000);
	for (const { tick, direction } of held) {
		const [x, y, z] = direction;
		const declination = Math.asin(getSunDirection(tick, SEASON)[1]);
		assert.ok(Math.abs(x) < 1e-9, "no east-west motion");
		assert.ok(Math.abs(y - Math.sin(declination)) < 1e-9 && Math.abs(z - Math.cos(declination)) < 1e-9);
	}
	assert.ok(held.at(-1).direction[1] > held[0].direction[1], "the season still moves the sun north");
});

test("a paused run, a step, and a reset show the sun exactly where the tick puts it, even after a fast run", () => {
	const tracker = createSunTracker();
	const { tick, time } = run(tracker, { rate: 200, seconds: 3 });
	for (const [offset, at] of [[0, tick], [1, tick + 1], [2, 0], [3, 17]]) {
		const direction = tracker.update({ tick: at, running: false, params: SEASON }, time + 100 * (offset + 1));
		const expected = getSunDirection(at, SEASON);
		direction.forEach((value, index) => assert.ok(Math.abs(value - expected[index]) < 1e-9, `tick ${at}`));
	}
});

test("a run that stays under the limit is never held, however long it runs", () => {
	const tracker = createSunTracker();
	const { directions } = run(tracker, { rate: 25, seconds: 30 });
	assert.ok(count(directions, ({ direction }) => Math.abs(direction[0]) > 0.9) > 0, "the sun passes east and west of the viewer");
});

test("a rate near the limit does not switch the daily turn on and off", () => {
	const tracker = createSunTracker();
	let state = { tick: 0, time: 0 };
	const switches = [];
	let before = null;
	// Between the release and hold rates, alternating each second: once held it stays held.
	run(tracker, { rate: 100, seconds: 2 });
	state = { tick: 200, time: 2000 };
	for (let second = 0; second < 8; second++) {
		const rate = second % 2 === 0 ? 28 : 26;
		const { directions, tick, time } = run(tracker, { ...state, rate, seconds: 1 });
		state = { tick, time };
		const moving = directions.some(({ direction }) => Math.abs(direction[0]) > 0.05);
		if (before !== null && moving !== before) switches.push(second);
		before = moving;
	}
	assert.deepEqual(switches, [], "a run between the release and hold rates keeps the state it was in");
	assert.ok(before === false, "and that state was held");
});

test("the transitions are smooth: the sun never swings faster than about three quarters of a turn a second and does not flash", () => {
	for (const [fromRate, toRate] of [[10, 200], [200, 10], [20, 60], [100, 25]]) {
		const tracker = createSunTracker();
		const first = run(tracker, { rate: fromRate, seconds: 4 });
		const second = run(tracker, { ...first, rate: toRate, seconds: 6 });
		const all = [...first.directions, ...second.directions];
		let worst = 0;
		for (let index = 1; index < all.length; index++) {
			const a = all[index - 1].direction;
			const b = all[index].direction;
			const turned = Math.acos(Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2])));
			worst = Math.max(worst, turned / ((all[index].time - all[index - 1].time) / 1000));
		}
		// The 0.25 allows for the declination, which also moves with the tick (about 0.17 radians a second at 200 ticks a second).
		assert.ok(worst <= 1.5 * Math.PI + 0.25, `${fromRate} to ${toRate} ticks a second turned ${worst} radians a second`);
	}
});

test("the rendered day and night never flash more than once a second at any speed", () => {
	for (const rate of [1, 10, 20, 30, 40, 60, 100, 200]) {
		const tracker = createSunTracker();
		const { directions } = run(tracker, { rate, seconds: 20 });
		// Skip the first second, in which the rate is still being measured.
		const rest = directions.filter(({ time }) => time > 1000);
		assert.ok(flashesPerSecond(rest, 19) <= 1, `${rate} ticks a second: ${flashesPerSecond(rest, 19)} switches a second`);
	}
});
