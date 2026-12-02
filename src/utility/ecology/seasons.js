// Time of day and year, and the seasonal light and temperature they give each latitude; see the README.

export const TICKS_PER_DAY = 60;
export const DEFAULT_SEASON = { axialTilt: 0, yearDays: 50 };
// Temperature changes by this much per unit of light, the same slope as the climate model's cooling from equator to pole.
const TEMPERATURE_PER_LIGHT = 0.85;
// The seasons are a swing around each cell's annual mean; this is the share of the daily insolation's deviation from that mean that is kept.
export const SEASON_DAMPING = 0.4;
// A cell's temperature uses at most this share of its room below and above (to 0 and to 1), so the coldest cells never all sit at exactly 0 and the pole stays strictly the coldest.
const TEMPERATURE_ROOM_USED = 0.9;
// A year longer than this many days is sampled at this many evenly spaced days when the annual mean is found, to bound the setup cost.
const MAX_SAMPLE_DAYS = 180;

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

// The sun's latitude in radians at `yearPhase` (0 to 1 through the year): 0 at phase 0 and 1/2, +tilt at 1/4, -tilt at 3/4.
export function getDeclination(axialTilt, yearPhase) {
	return Math.asin(Math.sin((axialTilt * Math.PI) / 180) * Math.sin(2 * Math.PI * yearPhase));
}

// Unit vector from the planet toward the sun (y is the polar axis): one turn per day, from +z at tick 0, moving from east to west.
// `hourAngle` (radians) overrides the angle of the day, for a sun that is held or eased (0 is midday over +z); the declination always follows the tick.
export function getSunDirection(tick, { axialTilt, yearDays }, hourAngle = 2 * Math.PI * ((tick % TICKS_PER_DAY) / TICKS_PER_DAY)) {
	const declination = getDeclination(axialTilt, tick / (yearDays * TICKS_PER_DAY));
	return [-Math.sin(hourAngle) * Math.cos(declination), Math.sin(declination), Math.cos(hourAngle) * Math.cos(declination)];
}

// Daily mean insolation at `latitude` (radians) for a sun at `declination`, scaled so an equinox day gives cos(latitude) (the equator is 1).
// It is not capped: a summer pole at 23.4 degrees of tilt gets 1.25.
export function getDailyLight(latitude, declination) {
	const cosHalfDay = -Math.tan(latitude) * Math.tan(declination);
	const halfDay = Math.acos(clamp(cosHalfDay, -1, 1)); // 0 in polar night, pi in polar day
	return Math.max(0, halfDay * Math.sin(latitude) * Math.sin(declination) + Math.cos(latitude) * Math.cos(declination) * Math.sin(halfDay));
}

// How far a swing of size `extent` can be scaled before it uses up `room`; unlimited when there is no swing.
const fit = (room, extent) => (extent > 0 ? Math.max(0, room) / extent : Infinity);

// The mean, high and low of the daily insolation at `latitude` over the sampled `declinations`.
function lightRange(latitude, declinations) {
	let sum = 0;
	let high = -Infinity;
	let low = Infinity;
	for (const declination of declinations) {
		const light = getDailyLight(latitude, declination);
		sum += light;
		high = Math.max(high, light);
		low = Math.min(low, light);
	}
	return { mean: sum / declinations.length, high, low };
}

// The damping of a cell's temperature swing: `SEASON_DAMPING` (times the climate model's slope), cut down to the cell's room to swing.
const getTemperatureScale = (baseTemperature, rise, fall) =>
	Math.min(TEMPERATURE_PER_LIGHT * SEASON_DAMPING, fit(TEMPERATURE_ROOM_USED * (1 - baseTemperature), rise), fit(TEMPERATURE_ROOM_USED * baseTemperature, fall));

/**
 * The per-cell numbers the seasons are made from: `lightMean`, the cell's annual mean of the daily insolation, and the factors that
 * turn a day's deviation from that mean into a change of light (`lightScale`) and of temperature (`temperatureScale`).
 * Each is `SEASON_DAMPING` of the deviation (times 0.85 for temperature), cut down for a cell whose swing would leave 0 to 1, so the annual
 * means stay those of the untilted world: cos(latitude) for light and the cell's `baseTemperature`. A cell with no room for light to swing
 * (the equator, which is at 1, and the poles, which are at 0) keeps constant light.
 * The temperature swing (the year's highest minus its lowest) is also cut down to that of a sea-level pole at this tilt, so no cell swings more than the pole;
 * this changes nothing up to 23.4 degrees of tilt, where the pole already swings the most.
 * The mean is taken over the days of the year, which is what the conditions are made of.
 */
export function createSeasonProfile({ latitude, baseTemperature }, { axialTilt, yearDays }) {
	const days = Math.min(yearDays, MAX_SAMPLE_DAYS);
	const declinations = Array.from({ length: days }, (_, day) => getDeclination(axialTilt, day / days));
	const pole = lightRange(Math.PI / 2, declinations);
	const poleBase = 1 - TEMPERATURE_PER_LIGHT; // the temperature of a sea-level pole (the climate model's polar cooling)
	const poleSwing = getTemperatureScale(poleBase, pole.high - pole.mean, pole.mean - pole.low) * (pole.high - pole.low);
	const profile = { lightMean: [], lightScale: [], temperatureScale: [] };
	latitude.forEach((angle, id) => {
		const { mean, high, low } = lightRange(angle, declinations);
		const rise = high - mean;
		const fall = mean - low;
		const untilted = Math.cos(angle);
		let temperatureScale = getTemperatureScale(baseTemperature[id], rise, fall);
		if (temperatureScale * (high - low) > poleSwing) temperatureScale = poleSwing / (high - low);
		profile.lightMean.push(mean);
		profile.lightScale.push(Math.min(SEASON_DAMPING, fit(1 - untilted, rise), fit(untilted, fall)));
		profile.temperatureScale.push(temperatureScale);
	});
	return profile;
}

// The conditions are constant within a day, so they use the sun's declination at the start of that day.
// `season` is `{ axialTilt, yearDays, latitude, baseTemperature }` plus what `createSeasonProfile` returns.
export function getSeasonalConditions(season, tick) {
	const { axialTilt, yearDays, latitude, baseTemperature, lightMean, lightScale, temperatureScale } = season;
	const declination = getDeclination(axialTilt, Math.floor(tick / TICKS_PER_DAY) / yearDays);
	const deviation = latitude.map((angle, id) => getDailyLight(angle, declination) - lightMean[id]);
	return {
		light: deviation.map((change, id) => clamp(Math.cos(latitude[id]) + lightScale[id] * change, 0, 1)),
		temperature: deviation.map((change, id) => clamp(baseTemperature[id] + temperatureScale[id] * change, 0, 1)),
	};
}
