// The lines of the hover tooltip and where to put it, without touching the page.

const GAP = 18; // distance from the cell centre to the tooltip's nearest corner, on each axis
const MARGIN = 8;

/**
 * `cell` is the world's cell and `data` is `{ producers, consumers, temperature, moisture, light }` (`producers` and `consumers` are null before the first snapshot).
 * Returns `{ title, rows: [[label, value]] }`.
 */
export function describeHover(cell, { producers, consumers, temperature, moisture, light }) {
	return {
		title: `Cell ${cell.id}: ${cell.biome}`,
		rows: [
			["Producers", producers === null ? "-" : String(producers)],
			["Consumers", consumers === null ? "-" : String(consumers)],
			["Temperature", temperature.toFixed(2)],
			["Moisture", moisture.toFixed(2)],
			["Light", light.toFixed(2)],
		],
	};
}

/**
 * Puts a tooltip of `size` {width, height} beside a cell centre `anchor` {x, y} inside the `viewport` {width, height}: below and to the right
 * by default, flipped to the other side of the centre on an axis where it would not fit, and held inside the viewport. Returns `{ left, top, corner }`, with `corner` the
 * tooltip's corner nearest the centre, where the leader line from the centre ends.
 */
export function placeTooltip(anchor, size, viewport) {
	const place = (centre, extent, available) => {
		const after = centre + GAP;
		const before = centre - GAP - extent;
		const start = after + extent + MARGIN <= available || before < MARGIN ? after : before;
		return Math.max(MARGIN, Math.min(start, available - extent - MARGIN));
	};
	const left = place(anchor.x, size.width, viewport.width);
	const top = place(anchor.y, size.height, viewport.height);
	const nearest = (centre, start, extent) => Math.max(start, Math.min(centre, start + extent));
	return { left, top, corner: { x: nearest(anchor.x, left, size.width), y: nearest(anchor.y, top, size.height) } };
}
