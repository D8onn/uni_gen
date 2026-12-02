// Applies the selected cell view to the globe and keeps the live views and the organism markers current as snapshots arrive.
import { createHabitat } from "../utility/ecology/habitat.js";
import { createSunTracker } from "../utility/ecology/sunTracker.js";
import { CELL_VIEWS, computeCellColors, getViewLegend, isLiveView } from "../utility/planet/cellViews.js";
import { getMarkerUnit, placeMarkers, SMALL_UNIT } from "../utility/planet/populationMarkers.js";

/**
 * `planet` is what `createPlanet` returns, `client` the simulation client, and `now` the clock in milliseconds. `select(viewId)` switches
 * the view and returns its legend; trees show only in the biome view. `setShowEmptyLand(on)` dims empty land in its region's colour in the region view.
 * The sun moves with the tick of every snapshot (see `createSunTracker`), and Temperature and Light follow the snapshots only when there is an axial tilt.
 * Markers (one per group of organisms, see `placeMarkers`) follow every snapshot; `setMarkersVisible` shows or hides them,
 * and `onMarkers(listener)` reports `{ unit, shown, organisms, groups }` (`groups` being the markers' `{ cellId, organisms, cells }`) after each update (and at once if there is one).
 * `hoverData(cellId)` gives the tooltip's `{ organisms, temperature, moisture, light }` for a cell from the latest snapshot (`organisms` is null before the first one).
 */
export function createViewController({ planet, client, now = () => performance.now() }) {
	const fixedConditions = createHabitat(planet.world).conditions;
	let viewId = "biome";
	let showEmptyLand = false;
	let snapshot = null;
	let pending = false; // a live view was chosen before the first snapshot
	let appliedLive = false; // the colours on the globe came from a live view
	const sun = createSunTracker();
	let unit = SMALL_UNIT;
	let markerInfo = null;
	const markerListeners = new Set();

	const seasonal = () => (snapshot?.params?.axialTilt ?? 0) > 0;
	const isLive = () => isLiveView(viewId, seasonal());

	function apply() {
		pending = isLiveView(viewId) && snapshot === null;
		if (pending) return; // keep the current colours until the first snapshot
		appliedLive = isLive();
		const conditions = seasonal() ? { ...fixedConditions, ...snapshot.conditions } : fixedConditions;
		planet.setCellColors(
			computeCellColors(viewId, { world: planet.world, conditions, cells: snapshot?.cells, maxPerCell: snapshot?.maxPerCell, showEmptyLand })
		);
		planet.setTreesVisible(viewId === "biome");
	}

	function updateMarkers() {
		const organisms = snapshot.summary.count;
		// A run has no history at tick 0, so a restart does not inherit the previous run's marker size.
		unit = getMarkerUnit(organisms, snapshot.summary.tick === 0 ? SMALL_UNIT : unit);
		const markers = placeMarkers(planet.world, snapshot.cells.count, unit);
		planet.setMarkers(markers, unit);
		markerInfo = { unit, shown: markers.length, organisms, groups: markers };
		for (const listener of markerListeners) listener(markerInfo);
	}

	client.subscribe((message) => {
		if (message.type !== "snapshot") return;
		snapshot = message;
		planet.setSunDirection(sun.update({ tick: message.summary.tick, running: message.running, params: message.params }, now()));
		updateMarkers();
		if (isLive() || appliedLive || pending) apply(); // appliedLive: the tilt went to 0, so the colours must go back
	});

	return {
		list: CELL_VIEWS,
		select(id) {
			const legend = getViewLegend(id);
			viewId = id;
			apply();
			return legend;
		},
		setShowEmptyLand(on) {
			showEmptyLand = on;
			apply();
		},
		hoverData(cellId) {
			const now = snapshot?.conditions ?? fixedConditions; // the snapshot's temperature and light are the season's, the moisture never changes
			return {
				organisms: snapshot === null ? null : snapshot.cells.count[cellId],
				temperature: now.temperature[cellId],
				moisture: fixedConditions.moisture[cellId],
				light: now.light[cellId],
			};
		},
		setMarkersVisible: (visible) => planet.setMarkersVisible(visible),
		onMarkers(listener) {
			markerListeners.add(listener);
			if (markerInfo !== null) listener(markerInfo);
		},
	};
}
