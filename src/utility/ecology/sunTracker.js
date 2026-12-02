// The rendered sun's position from each snapshot: it turns once a day, but at high speeds it is held at midday so the globe does not flash between day and night.
import { getSunDirection, TICKS_PER_DAY } from "./seasons.js";

// Above this many ticks a second the sun would move a day in under 2 seconds (30 at 60 ticks a day), so the daily turn stops.
export const HOLD_ABOVE_TICKS_PER_SECOND = TICKS_PER_DAY / 2;
// The turn starts again only below this, so a rate near the limit does not switch it back and forth.
export const RELEASE_BELOW_TICKS_PER_SECOND = 0.8 * HOLD_ABOVE_TICKS_PER_SECOND;
const RATE_WINDOW_MS = 300; // the rate is measured over at least this much wall time
const MAX_TURN_PER_SECOND = 1.5 * Math.PI; // the sun never swings faster than three quarters of a turn a second when easing to or from midday
const HOLD_EASE_MS = 300; // time constant of the slowdown into midday
const MAX_STEP_MS = 250; // a longer gap between snapshots (a hidden tab) counts as this long

const HOLD_SNAP = 1e-3; // radians; within this of midday the sun is put there
const TWO_PI = 2 * Math.PI;

/**
 * Returns `update({ tick, running, params }, timeMs)`, which gives the sun's direction (see `getSunDirection`) for a snapshot received at `timeMs`.
 * The rate is the ticks a second the snapshots show. While it is over `HOLD_ABOVE_TICKS_PER_SECOND` the sun is held at midday over +z with the season's declination,
 * and it eases there and back (at most `MAX_TURN_PER_SECOND`) instead of jumping. A paused run, a reset, and a step show the sun exactly where the tick puts it.
 */
export function createSunTracker() {
	let angle = 0; // the hour angle shown, in radians and not wrapped, so it moves by the shortest way
	let since = null; // { tick, time } where the current rate since began
	let held = false;
	let lastTime = null;

	return {
		update({ tick, running, params }, time) {
			const season = { axialTilt: 0, yearDays: 50, ...params };
			const trueAngle = TWO_PI * (tick / TICKS_PER_DAY);
			const seconds = lastTime === null ? 0 : Math.min(time - lastTime, MAX_STEP_MS) / 1000;
			lastTime = time;
			const restart = !running || since === null || tick < since.tick; // paused, the first snapshot, or a reset
			if (restart) {
				since = { tick, time };
				if (!running) held = false;
			} else if (time - since.time >= RATE_WINDOW_MS) {
				const rate = ((tick - since.tick) * 1000) / (time - since.time);
				if (rate > HOLD_ABOVE_TICKS_PER_SECOND) held = true;
				else if (rate < RELEASE_BELOW_TICKS_PER_SECOND) held = false;
				since = { tick, time };
			}
			if (restart && !held) {
				angle = trueAngle;
			} else {
				const delta = held
					? Math.round(angle / TWO_PI) * TWO_PI - angle
					: Math.atan2(Math.sin(trueAngle - angle), Math.cos(trueAngle - angle)); // by the shortest way
				const want = held && Math.abs(delta) > HOLD_SNAP ? delta * (1 - Math.exp((-seconds * 1000) / HOLD_EASE_MS)) : delta;
				const maxStep = MAX_TURN_PER_SECOND * seconds;
				angle += Math.abs(want) <= maxStep ? want : Math.sign(want) * maxStep;
			}
			return getSunDirection(tick, season, angle);
		},
	};
}
