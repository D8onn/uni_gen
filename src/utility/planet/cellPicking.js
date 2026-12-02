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
 * Tells a click from the start of a drag (such as orbiting). `down` records where a press began; `up` returns true when
 * the same button is released within `maxMove` pixels of that spot, and false for a drag or an unmatched release.
 */
export function createClickDetector({ maxMove = 4 } = {}) {
	let start = null;
	return {
		down({ x, y, button = 0 }) {
			start = { x, y, button };
		},
		up({ x, y, button = 0 }) {
			const press = start;
			start = null;
			return press !== null && press.button === button && button === 0 && Math.hypot(x - press.x, y - press.y) <= maxMove;
		},
		cancel() {
			start = null;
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
 * Finds cells from their centres (`cells` with a unit-vector `center`) without touching the mesh. `nearest(point)` is the id of
 * the cell whose centre is closest to the direction of `point` from the planet's centre (the first on a tie), and `pick(origin, direction, radius)` applies it
 * to where a ray meets the sphere, returning null when the ray misses. One dot product per cell, so about 10,000 cells cost well under a millisecond.
 */
export function createCellFinder(cells) {
	const centers = new Float64Array(cells.length * 3);
	cells.forEach(({ center }, index) => centers.set(center, index * 3));
	function nearest([x, y, z]) {
		let best = -1;
		let bestScore = -Infinity;
		for (let index = 0, offset = 0; index < cells.length; index++, offset += 3) {
			const score = centers[offset] * x + centers[offset + 1] * y + centers[offset + 2] * z;
			if (score > bestScore) [best, bestScore] = [index, score];
		}
		return cells[best].id;
	}
	return {
		nearest,
		pick(origin, direction, radius) {
			const hit = intersectSphere(origin, direction, radius);
			return hit === null ? null : nearest(hit.point);
		},
	};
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
