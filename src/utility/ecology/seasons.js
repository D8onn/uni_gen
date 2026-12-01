// Time of day and year, and the seasonal light and temperature they give each latitude; see the README.

export const TICKS_PER_DAY = 60;
export const DEFAULT_SEASON = { axialTilt: 0, yearDays: 50 };
// Temperature falls by this much as light falls from 1 to 0, the same slope as the climate model's cooling from equator to pole.
const TEMPERATURE_PER_LIGHT = 0.85;

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

// The sun's latitude in radians at `yearPhase` (0 to 1 through the year): 0 at phase 0 and 1/2, +tilt at 1/4, -tilt at 3/4.
export function getDeclination(axialTilt, yearPhase) {
	return Math.asin(Math.sin((axialTilt * Math.PI) / 180) * Math.sin(2 * Math.PI * yearPhase));
}

// Unit vector from the planet toward the sun (y is the polar axis): one turn per day, from +z at tick 0, moving from east to west.
export function getSunDirection(tick, { axialTilt, yearDays }) {
	const declination = getDeclination(axialTilt, tick / (yearDays * TICKS_PER_DAY));
	const hourAngle = 2 * Math.PI * ((tick % TICKS_PER_DAY) / TICKS_PER_DAY);
	return [-Math.sin(hourAngle) * Math.cos(declination), Math.sin(declination), Math.cos(hourAngle) * Math.cos(declination)];
}

// Daily mean insolation at `latitude` (radians) for a sun at `declination`, scaled so an equinox day gives cos(latitude) (the equator is 1) and capped at 1.
export function getDailyLight(latitude, declination) {
	const cosHalfDay = -Math.tan(latitude) * Math.tan(declination);
	const halfDay = Math.acos(clamp(cosHalfDay, -1, 1)); // 0 in polar night, pi in polar day
	const light = halfDay * Math.sin(latitude) * Math.sin(declination) + Math.cos(latitude) * Math.cos(declination) * Math.sin(halfDay);
	return clamp(light, 0, 1);
}

// The conditions are constant within a day, so they use the sun's declination at the start of that day.
export function getSeasonalConditions({ latitude, baseTemperature }, { axialTilt, yearDays }, tick) {
	const declination = getDeclination(axialTilt, Math.floor(tick / TICKS_PER_DAY) / yearDays);
	const light = latitude.map((angle) => getDailyLight(angle, declination));
	const temperature = baseTemperature.map((base, id) => clamp(base + TEMPERATURE_PER_LIGHT * (light[id] - Math.cos(latitude[id])), 0, 1));
	return { light, temperature };
}
