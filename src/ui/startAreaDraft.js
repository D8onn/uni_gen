// The start area being drawn, as a set of land cell ids, and the brush that paints it; no DOM or Three.js, so it is testable in Node.
import { isWaterBiome } from "../utility/planet/biomes.js";

export const MAX_RINGS = 3;

// The cell and every cell within `rings` neighbour steps of it.
export function ringCells(world, cellId, rings) {
	const seen = new Set([cellId]);
	let edge = [cellId];
	for (let ring = 0; ring < rings; ring++) {
		const next = [];
		for (const id of edge) {
			for (const neighbor of world.cells[id].neighbors) {
				if (!seen.has(neighbor)) {
					seen.add(neighbor);
					next.push(neighbor);
				}
			}
		}
		edge = next;
	}
	return seen;
}

function closeness(world, a, b) {
	const [ax, ay, az] = world.cells[a].center;
	const [bx, by, bz] = world.cells[b].center;
	return ax * bx + ay * by + az * bz;
}

/** The cells a drag passes between two cells, both included: from each cell, a step to its neighbour nearest the target, so a fast drag leaves no gaps. */
export function pathBetween(world, from, to) {
	const path = [from];
	let current = from;
	while (current !== to) {
		let best = null;
		let bestCloseness = closeness(world, current, to);
		for (const neighbor of world.cells[current].neighbors) {
			const value = closeness(world, neighbor, to);
			if (value > bestCloseness) [best, bestCloseness] = [neighbor, value];
		}
		if (best === null) break; // no neighbour is nearer: the target is the closest cell already (it is then joined below)
		path.push(best);
		current = best;
	}
	if (current !== to) path.push(to);
	return path;
}

/**
 * Holds the area as `cells` (a live Set of ids). A drag is `begin(cellId, { erase, rings })` (erase is fixed for the whole drag), `extend(cellId)`
 * for each cell the pointer reaches (null when it leaves the globe), then `end()`. Only land cells are painted; erasing removes any cell. Each call returns
 * whether the area changed.
 */
export function createStartDraft(world) {
	const cells = new Set();
	let stroke = null; // { erase, rings, last } while a drag is in progress

	function brush(from, to) {
		let changed = false;
		for (const id of pathBetween(world, from, to)) {
			for (const covered of ringCells(world, id, stroke.rings)) {
				if (stroke.erase) {
					changed = cells.delete(covered) || changed;
				} else if (!isWaterBiome(world.cells[covered].biome) && !cells.has(covered)) {
					cells.add(covered);
					changed = true;
				}
			}
		}
		stroke.last = to;
		return changed;
	}

	return {
		cells,
		get drawing() {
			return stroke !== null;
		},
		// Replaces the area; used to show the applied one.
		set(ids) {
			cells.clear();
			for (const id of ids) cells.add(id);
			stroke = null;
		},
		begin(cellId, { erase = false, rings = 1 } = {}) {
			stroke = { erase, rings: Math.min(MAX_RINGS, Math.max(0, rings)), last: null };
			return cellId === null ? false : brush(cellId, cellId);
		},
		extend(cellId) {
			if (stroke === null) return false;
			if (cellId === null) {
				stroke.last = null;
				return false;
			}
			return brush(stroke.last ?? cellId, cellId);
		},
		end() {
			stroke = null;
		},
	};
}
