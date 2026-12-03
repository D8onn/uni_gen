import { createMinHeap } from "./minHeap.js";

// Keeps the filled surface strictly rising away from an outlet, so flat areas and filled
// depressions drain straight toward their outlet instead of wandering by cell id.
const FILL_EPSILON = 1e-9;
// Share of land cells that must drain through a cell for it to carry a river. At 0.2% an 80-cell
// world has about 13 upstream cells at a river's source and 4-5% of its land cells in rivers.
const RIVER_LAND_SHARE = 0.002;
const MIN_RIVER_ACCUMULATION = 3;
// A depression of land (no below-sea cell) stays a lake only with at least this many cells; a smaller one is filled in.
export const MIN_LAKE_CELLS = 3;
// A landlocked body of below-sea water with at least this many cells is an ocean-like sea, not a lake (a default the owner may change).
export const MIN_SEA_CELLS = 3;

// The ocean is the largest connected body of "Water" cells (ties go to the body with the lowest cell id), and any
// other body of at least `minSeaCells` is an ocean-like sea. Smaller landlocked bodies are lakes. Returns a
// Uint8Array flag per cell id for the ocean and the seas, the outlets.
function findOcean(cells, minSeaCells) {
	const ocean = new Uint8Array(cells.length);
	const seen = new Uint8Array(cells.length);
	const bodies = [];
	let largest = [];
	for (const start of cells) {
		if (start.biome !== "Water" || seen[start.id]) continue;
		const body = [start.id];
		seen[start.id] = 1;
		for (let index = 0; index < body.length; index++) {
			for (const neighborId of cells[body[index]].neighbors) {
				if (cells[neighborId].biome !== "Water" || seen[neighborId]) continue;
				seen[neighborId] = 1;
				body.push(neighborId);
			}
		}
		bodies.push(body);
		if (body.length > largest.length) largest = body;
	}
	for (const body of bodies) {
		if (body === largest || body.length >= minSeaCells) for (const id of body) ocean[id] = 1;
	}
	return ocean;
}

// Routes surface water over the cell graph and derives lake, drainage and river fields.
//
// Cells whose biome is "Water" are below sea level. The largest connected body of them is the
// ocean, and every other body of at least `minSeaCells` cells is an ocean-like sea: all of them stay
// "Water", flood nothing, and are the outlets rivers end at. Every smaller landlocked body is a lake,
// as is every filled depression.
// A priority flood grows from the ocean and the seas, always taking the lowest unvisited cell next; each cell
// drains into the neighbor that discovered it, so every cell has a path to the ocean and no cell
// drains into a cycle. A cell's `level` is the highest ground on its path to the ocean (at least
// its own elevation): water standing in a depression rises to its spill level. A cell whose level
// is above its own elevation lies under such water, so it is a lake cell; cells of equal level that
// touch form one lake. A lake drains through its outlet, the cell it spills over (a land cell at
// the lake's level), so rivers run into a lake and out of it, and no land cell drains to a neighbor
// with higher ground. Ties break by cell id, so the result depends only on the cells. If a world
// has no water, its single lowest cell is the outlet.
//
// A smaller landlocked body of water that has a below-sea cell is always a lake. A depression of land alone becomes a
// lake only with at least `minLakeCells` cells; a smaller one is filled in instead: its cells are
// raised to its level (the returned `elevation`; the cells' own elevation is not changed here), so
// they are land that drains over the rim and no land cell drains uphill.
//
// Returns `flowTo`, `flowAccumulation` (upstream land cells including the cell itself; lake cells
// carry what flows through them and have none of their own), `drainageBasin` (named by the land cell
// that drains into the ocean), `hasRiver` (land cells only), `riverThreshold`, `ocean` (flags for the ocean and the seas),
// `elevation` (the cells' elevation with the small depressions filled in) and `filledCells` (their ids, ascending),
// `lakeOfCell` (lake id or null), and `lakes`: `{ id, level, cells, outlet }` with ascending cell ids,
// numbered by lowest cell id.
export function calculateHydrology(cells, { minLakeCells = MIN_LAKE_CELLS, minSeaCells = MIN_SEA_CELLS } = {}) {
	const ocean = findOcean(cells, minSeaCells);
	const flowTo = new Array(cells.length).fill(null);
	const filled = new Float64Array(cells.length);
	const level = new Float64Array(cells.length);
	const visited = new Uint8Array(cells.length);
	const isOutlet = new Uint8Array(cells.length);
	const order = [];
	const heap = createMinHeap();

	let outlets = cells.filter((cell) => ocean[cell.id]);
	if (outlets.length === 0) {
		outlets = [
			cells.reduce((lowest, cell) => (cell.elevation < lowest.elevation ? cell : lowest)),
		];
	}
	for (const cell of outlets) {
		isOutlet[cell.id] = 1;
		visited[cell.id] = 1;
		filled[cell.id] = cell.elevation;
		level[cell.id] = cell.elevation;
		heap.push(cell.id, cell.elevation);
	}

	while (heap.size > 0) {
		const { id } = heap.pop();
		order.push(id);
		for (const neighborId of cells[id].neighbors) {
			if (visited[neighborId]) continue;
			visited[neighborId] = 1;
			flowTo[neighborId] = id;
			filled[neighborId] = Math.max(cells[neighborId].elevation, filled[id] + FILL_EPSILON);
			level[neighborId] = Math.max(cells[neighborId].elevation, level[id]);
			heap.push(neighborId, filled[neighborId]);
		}
	}

	// A lake cell lies below the level its water spills at; touching lake cells of one level are one lake.
	const isLake = (id) => !isOutlet[id] && level[id] > cells[id].elevation;
	const lakeOfCell = new Array(cells.length).fill(null);
	const elevation = Float64Array.from(cells, (cell) => cell.elevation);
	const lakes = [];
	const filledCells = [];
	const seen = new Uint8Array(cells.length);
	for (const start of cells) {
		if (!isLake(start.id) || seen[start.id]) continue;
		const body = [start.id];
		seen[start.id] = 1;
		for (let index = 0; index < body.length; index++) {
			for (const neighborId of cells[body[index]].neighbors) {
				if (seen[neighborId] || !isLake(neighborId) || level[neighborId] !== level[start.id]) continue;
				seen[neighborId] = 1;
				body.push(neighborId);
			}
		}
		body.sort((a, b) => a - b);
		if (body.length < minLakeCells && body.every((id) => cells[id].biome !== "Water")) {
			for (const id of body) elevation[id] = level[id];
			filledCells.push(...body);
			continue;
		}
		const lake = { id: lakes.length, level: level[start.id], cells: body, outlet: null };
		for (const id of body) lakeOfCell[id] = lake.id;
		for (const id of lake.cells) {
			const target = flowTo[id];
			if (lakeOfCell[target] === lake.id) continue;
			if (lake.outlet === null || target < lake.outlet) lake.outlet = target;
		}
		lakes.push(lake);
	}

	// Cells pop after the cell they drain into, so walking the order backward visits every
	// cell after all of its upstream cells.
	const flowAccumulation = new Array(cells.length).fill(0);
	let landCellCount = 0;
	for (const cell of cells) {
		if (ocean[cell.id] || lakeOfCell[cell.id] !== null) continue;
		flowAccumulation[cell.id] = 1;
		landCellCount++;
	}
	for (let index = order.length - 1; index >= 0; index--) {
		const id = order[index];
		if (flowTo[id] !== null && !ocean[id]) flowAccumulation[flowTo[id]] += flowAccumulation[id];
	}
	for (const cell of cells) {
		if (ocean[cell.id]) flowAccumulation[cell.id] = 0;
	}

	// A basin is named by its outlet: the land cell that drains into the ocean (or the lowest cell
	// of a world without water). Lake cells belong to the basin they drain through.
	const drainageBasin = new Array(cells.length).fill(null);
	for (const id of order) {
		if (ocean[id]) continue;
		drainageBasin[id] =
			flowTo[id] === null || ocean[flowTo[id]] ? id : drainageBasin[flowTo[id]];
	}

	const riverThreshold = Math.max(
		MIN_RIVER_ACCUMULATION,
		Math.ceil(landCellCount * RIVER_LAND_SHARE)
	);
	const hasRiver = flowAccumulation.map(
		(accumulation, id) =>
			!ocean[id] && lakeOfCell[id] === null && accumulation >= riverThreshold
	);

	return {
		flowTo,
		flowAccumulation,
		drainageBasin,
		hasRiver,
		riverThreshold,
		elevation,
		filledCells: filledCells.sort((a, b) => a - b),
		ocean,
		lakeOfCell,
		lakes,
	};
}
