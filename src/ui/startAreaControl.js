// The panel's start-area rows: the Draw start area toggle, the brush size, Clear, and the cell count and URL length.
import { formatStart, MAX_START_LENGTH, startCellIds } from "../utility/ecology/startArea.js";
import { createStartDraft } from "./startAreaDraft.js";

const FIELD_STYLE = "display: flex; justify-content: space-between; align-items: center; margin-bottom: 6px;";
const BRUSHES = [
	[0, "1 cell"],
	[1, "1 ring"],
	[2, "2 rings"],
	[3, "3 rings"],
];

function element(tag, { style, text, ...properties } = {}, children = []) {
	const node = Object.assign(document.createElement(tag), properties);
	if (style) node.style.cssText = style;
	if (text !== undefined) node.textContent = text;
	node.append(...children);
	return node;
}

/**
 * `planet` is what `createPlanet` returns, and `urlLength(start)` the length of the URL Apply would write for that start value. `node` holds the rows;
 * `show(start)` puts a (validated) start value in the area, `read()` returns the drawn area as a canonical start value or undefined for random land,
 * and `clear()` empties it. The area is only a draft until the panel applies it, and the overlay shows only while the toggle is on. While the toggle is on, a drag paints land cells with a brush of 1 cell
 * to 3 rings of neighbours (1 ring by default), and a drag begun with Shift held erases.
 */
export function createStartAreaControl({ planet, urlLength }) {
	const draft = createStartDraft(planet.world);
	const toggle = element("input", { type: "checkbox", title: "Drag on the globe to paint land cells where the founders start; hold Shift as you begin a drag to erase." });
	const brush = element("select", { style: "width: 110px; box-sizing: border-box; font: inherit;", title: "Brush size: the cell under the pointer and this many rings of neighbours." }, BRUSHES.map(([rings, text]) => element("option", { value: rings, text })));
	brush.value = "1";
	const clearButton = element("button", { type: "button", text: "Clear", style: "font: inherit; cursor: pointer;", title: "Go back to random land (applies on Apply)." });
	const status = element("span", { style: "opacity: 0.8;" });
	const node = element("div", {}, [
		element("label", { style: FIELD_STYLE }, [element("span", { text: "Draw start area" }), toggle]),
		element("label", { style: FIELD_STYLE }, [element("span", { text: "Brush" }), brush]),
		element("div", { style: FIELD_STYLE }, [status, clearButton]),
	]);

	function refresh() {
		planet.setStartArea(draft.cells);
		const start = draft.cells.size === 0 ? undefined : formatStart(draft.cells);
		if (start === undefined) {
			status.textContent = "Random land";
			status.style.color = "";
			return;
		}
		const cells = draft.cells.size;
		status.textContent = `${cells} ${cells === 1 ? "cell" : "cells"}, URL ${urlLength(start)} chars`;
		const tooLong = start.length > MAX_START_LENGTH;
		if (tooLong) status.textContent += ` (start over ${MAX_START_LENGTH})`;
		status.style.color = tooLong ? "#ff9c8f" : "";
	}

	function paint({ type, cellId, shift }) {
		if (type === "down") draft.begin(cellId, { erase: shift, rings: Number(brush.value) });
		else draft.extend(cellId);
		if (type === "up") draft.end();
		refresh();
	}

	toggle.addEventListener("change", () => {
		planet.setPaintHandler(toggle.checked ? paint : null);
		planet.setStartAreaVisible(toggle.checked);
	});
	function clear() {
		draft.set([]);
		refresh();
	}
	clearButton.addEventListener("click", clear);
	refresh();

	return {
		node,
		show(start) {
			draft.set(startCellIds(start, planet.cellCount) ?? []);
			refresh();
		},
		read: () => (draft.cells.size === 0 ? undefined : formatStart(draft.cells)),
		clear,
	};
}
