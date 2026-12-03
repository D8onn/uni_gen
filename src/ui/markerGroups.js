// What a marker's group looks like in the inspector, and how a selected group follows its marker, without touching the page.

/**
 * `group` is a marker's `{ cellId, organisms, cells }` (see `placeMarkers`) and `world` the world.
 * Returns what the inspector shows as `{ title, rows: [[label, value]], organisms: null }`.
 */
export function describeGroup(group, world) {
	const anchor = world.cells[group.cellId];
	return {
		title: `Marker: ${group.organisms} ${group.organisms === 1 ? "organism" : "organisms"}`,
		rows: [
			["Organisms", String(group.organisms)],
			["Patch", `${group.cells.length} ${group.cells.length === 1 ? "cell" : "cells"}`],
			["Marker on", `Cell ${anchor.id}: ${anchor.biome}`],
		],
		organisms: null,
	};
}

/**
 * Markers have no identity from one snapshot to the next, so a selected group follows the new group whose patch shares the most cells with it
 * (the first of equals). Returns that group, or null when none shares a cell or there are no groups.
 */
export function followGroup(previous, groups) {
	const before = new Set(previous.cells);
	let best = null;
	let bestShared = 0;
	for (const group of groups) {
		const shared = group.cells.reduce((total, id) => total + (before.has(id) ? 1 : 0), 0);
		if (shared > bestShared) [best, bestShared] = [group, shared];
	}
	return best;
}
