// A small tooltip for the cell under the mouse pointer, joined to the cell's centre by a leader line and a dot.
import { describeHover, placeTooltip } from "./hoverDescription.js";

const BOX_STYLE = `
	position: fixed; left: 0; top: 0; padding: 6px 8px; box-sizing: border-box; display: none; pointer-events: none; z-index: 5;
	font: 12px/1.4 monospace; color: #dfeaf2; background: rgba(7, 17, 26, 0.92); border: 1px solid #2c4258; border-radius: 4px;
`;
const SVG_STYLE = "position: fixed; left: 0; top: 0; width: 100vw; height: 100vh; pointer-events: none; z-index: 4; display: none;";
const SVG = "http://www.w3.org/2000/svg";

function svgElement(tag, attributes) {
	const node = document.createElementNS(SVG, tag);
	for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
	return node;
}

/**
 * Shows a tooltip beside the cell the pointer is over (`planet.onHover`): its biome, how many organisms it holds, and its temperature, moisture and light
 * from the latest snapshot (`views.hoverData`), kept current as snapshots arrive. A line from the tooltip to a dot on the cell's centre says which cell it describes.
 * It never takes the pointer, and `planet` hides it while orbiting or drawing a start area.
 */
export function createHoverTooltip({ planet, client, views }) {
	const box = document.createElement("div");
	box.setAttribute("role", "tooltip");
	box.style.cssText = BOX_STYLE;
	const line = svgElement("line", { stroke: "#dfeaf2", "stroke-width": 1.5, "stroke-opacity": 0.9 });
	const dot = svgElement("circle", { r: 3.5, fill: "#ffe066", stroke: "#07111a", "stroke-width": 1, "data-hover-anchor": "" });
	const leader = svgElement("svg", {});
	leader.style.cssText = SVG_STYLE;
	leader.append(line, dot);
	document.body.append(leader, box);
	let hovered = null; // { cellId, x, y }

	function hide() {
		hovered = null;
		box.style.display = leader.style.display = "none";
	}

	function show() {
		const { cellId, x, y } = hovered;
		const { title, rows } = describeHover(planet.world.cells[cellId], views.hoverData(cellId));
		const text = [title, ...rows.map(([label, value]) => `${label.padEnd(12)}${value}`)].join("\n");
		if (box.textContent !== text) {
			box.textContent = text;
			box.style.whiteSpace = "pre";
		}
		box.style.display = leader.style.display = "block";
		const { left, top, corner } = placeTooltip({ x, y }, { width: box.offsetWidth, height: box.offsetHeight }, { width: innerWidth, height: innerHeight });
		box.style.transform = `translate(${left}px, ${top}px)`;
		line.setAttribute("x1", x);
		line.setAttribute("y1", y);
		line.setAttribute("x2", corner.x);
		line.setAttribute("y2", corner.y);
		dot.setAttribute("cx", x);
		dot.setAttribute("cy", y);
	}

	planet.onHover((next) => {
		hovered = next;
		if (next === null) hide();
		else show();
	});
	client.subscribe((message) => {
		if (message.type === "snapshot" && hovered !== null) show();
	});
}
