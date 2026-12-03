// Turns a click on the globe into a cell, without Three.js.

/**
 * The cell that owns a triangle of the cell mesh (see `buildCellMeshData`): a binary search of `cellVertexStart`,
 * which holds each cell's first vertex followed by the total vertex count. Triangle `n` uses vertices 3n to 3n + 2.
 */
export function getCellOfTriangle(cellVertexStart, triangle) {
	const vertex = triangle * 3;
	const cellCount = cellVertexStart.length - 1;
	if (!Number.isInteger(triangle) || triangle < 0 || vertex >= cellVertexStart[cellCount]) {
		throw new RangeError(`Triangle ${triangle} is not in the mesh.`);
	}
	let low = 0;
	let high = cellCount - 1;
	while (low < high) {
		const middle = (low + high + 1) >> 1;
		if (cellVertexStart[middle] <= vertex) low = middle;
		else high = middle - 1;
	}
	return low;
}

/**
 * Tells a click (or a tap) from the start of a drag (such as orbiting) or a pinch. `down` records where a press began; `up` returns true when
 * the same pointer's primary button is released within `maxMove` pixels of that spot (`touchMaxMove` for a finger, which shakes more), and false for a drag or an unmatched release.
 * A press and release are matched by `pointerId`. Once a second pointer goes down, as in a pinch, nothing counts as a click until every pointer is up again.
 */
export function createClickDetector({ maxMove = 4, touchMaxMove = 10 } = {}) {
	let start = null;
	const down = new Set(); // the pointers now pressed
	let several = false; // a second pointer joined: a pinch, whose release is never a click
	return {
		down({ x, y, button = 0, pointerId = 0, pointerType = "mouse" }) {
			down.add(pointerId);
			several ||= down.size > 1;
			start = { x, y, button, pointerId, pointerType };
		},
		up({ x, y, button = 0, pointerId = 0 }) {
			const press = start;
			down.delete(pointerId);
			const pinched = several;
			if (down.size === 0) {
				start = null;
				several = false;
			}
			if (pinched || press === null || press.pointerId !== pointerId || press.button !== button || button !== 0) return false;
			return Math.hypot(x - press.x, y - press.y) <= (press.pointerType === "touch" ? touchMaxMove : maxMove);
		},
		/** Forgets a pointer whose release was never seen, so a lost `pointerup` cannot leave every later tap counted as a pinch. */
		forget(pointerId) {
			down.delete(pointerId);
			if (down.size > 0) return;
			start = null;
			several = false;
		},
		cancel() {
			start = null;
			down.clear();
			several = false;
		},
	};
}

/**
 * Where the ray (`origin` and a unit `direction`, as [x, y, z]) first meets the sphere of `radius` around the origin of the
 * world, as `{ point, distance }`, or null when it misses, or the sphere is behind it. From inside the sphere the far side counts.
 */
export function intersectSphere(origin, direction, radius) {
	const b = origin[0] * direction[0] + origin[1] * direction[1] + origin[2] * direction[2];
	const c = origin[0] ** 2 + origin[1] ** 2 + origin[2] ** 2 - radius * radius;
	const discriminant = b * b - c;
	if (discriminant < 0) return null;
	const root = Math.sqrt(discriminant);
	const distance = -b - root >= 0 ? -b - root : -b + root;
	if (distance < 0) return null;
	return { point: [0, 1, 2].map((axis) => origin[axis] + direction[axis] * distance), distance };
}

/**
 * The group a ray points at, or null. `markers` are the drawn markers as `{ direction, height, radius, group }` (a marker without a `group`, such as one
 * shrinking away, is skipped; `direction` need not be a unit vector). The nearest marker the ray meets in front of `blockedAt` counts, the distance at which
 * the terrain hides everything behind it (the default is no terrain).
 */
export function pickMarkerGroup(markers, origin, direction, blockedAt = Infinity) {
	let best = null;
	let bestDistance = blockedAt;
	for (const { direction: toward, height, radius, group } of markers) {
		if (!group) continue;
		const length = Math.hypot(...toward) || 1;
		const centre = toward.map((value) => (value / length) * height);
		const hit = intersectSphere([0, 1, 2].map((axis) => origin[axis] - centre[axis]), direction, radius);
		if (hit !== null && hit.distance < bestDistance) [best, bestDistance] = [group, hit.distance];
	}
	return best;
}
