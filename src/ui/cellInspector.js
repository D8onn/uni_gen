// Panel for the clicked cell (its world data and, from the worker, its habitat and organisms) or the clicked marker's group, kept current as ticks advance.
import { describeCell } from "./cellDescription.js";
import { makeCollapsible } from "./collapsible.js";
import { dropSelectionIn, setText, syncChildren } from "./inPlace.js";
import { createInspection, shouldClearOnKey } from "./inspection.js";
import { describeGroup, followGroup } from "./markerGroups.js";

const PANEL_STYLE = `
	position: fixed; left: 12px; bottom: 12px; width: 300px; max-height: 60vh; overflow-y: auto; padding: 12px; box-sizing: border-box;
	font: 12px/1.4 monospace; color: #dfeaf2; background: rgba(7, 17, 26, 0.85);
	border: 1px solid #2c4258; border-radius: 6px; display: none;
`;
const ROW_STYLE = "display: flex; justify-content: space-between;";
const COLUMN_LABELS = { biomass: "mass", energy: "energy", temperatureOptimum: "temp", moistureOptimum: "moist" };

const TABLE_STYLE = "width: 100%; margin-top: 4px; border-collapse: collapse; table-layout: fixed;";
const HEADER_STYLE = "text-align: right; font-weight: normal; opacity: 0.7;";

function element(tag, { style, text, ...properties } = {}, children = []) {
	const node = Object.assign(document.createElement(tag), properties);
	if (style) node.style.cssText = style;
	if (text !== undefined) node.textContent = text;
	node.append(...children);
	return node;
}

/**
 * Clicking a cell selects it (a click on empty space, Escape outside a field, or Close clears it): the planet outlines it,
 * the worker is asked to inspect it (`client.inspect`), and the panel updates with each `cell` message that follows every snapshot.
 * Clicking a marker selects its group instead (`planet.onMarkerClick`): the panel shows its organism count and patch, the planet tints the patch's cells,
 * and `views.onMarkers` moves the selection to the group that continues it after each snapshot (see `followGroup`), clearing it when none does.
 * The panel can be collapsed to its title (the toggle beside Close), and is capped to part of a small screen (see `makeCollapsible`).
 * The panel is built once and its text is changed in place (see `setText` and `syncChildren`), so text the user has selected stays selected, and copyable, while the simulation runs: a selected value keeps its text (the rest of the panel goes on updating) until the selection is cleared, a press on the globe (an orbit drag or any click), Close, Escape or collapsing the panel.
 */
export function createCellInspector({ planet, client, views }) {
	const inspection = createInspection({ planet, client });
	let group = null; // the selected marker's group, instead of a cell
	let markerSpecies = "producer"; // whose markers are on the globe
	const title = element("strong");
	const close = element("button", { type: "button", text: "Close", style: "font: inherit; cursor: pointer;" });
	const glyph = element("span");
	glyph.setAttribute("aria-hidden", "true");
	const toggle = element("button", { type: "button", style: "font: inherit; cursor: pointer;" }, [glyph]);
	toggle.setAttribute("aria-label", "Inspector details");
	const details = element("div");
	// One block per species: its count, trait means, and organisms.
	function createSpeciesSection() {
		const count = element("div", { style: "margin-top: 8px;" });
		const traitRows = element("div");
		const header = element("tr");
		const list = element("tbody");
		const table = element("table", { style: TABLE_STYLE }, [element("thead", {}, [header]), list]);
		return { node: element("div", {}, [count, traitRows, table]), count, traitRows, header, list, table };
	}
	const sections = [createSpeciesSection(), createSpeciesSection()]; // producers, then consumers, as `describeCell` lists them
	const body = element("div", { style: "margin-top: 8px;" }, [details, ...sections.map(({ node }) => node)]);
	const panel = element("section", { style: PANEL_STYLE }, [
		element("div", { style: ROW_STYLE }, [title, element("div", { style: "display: flex; gap: 6px;" }, [toggle, close])]),
		body,
	]);
	panel.dataset.panel = "inspector";
	toggle.addEventListener("click", () => toggle.getAttribute("aria-expanded") === "true" && dropSelectionIn(panel)); // collapsing hides held values, so they are let go like Close does; runs before the collapse hides the body
	makeCollapsible({ toggle, glyph, body });
	document.body.appendChild(panel);

	const showRow = (row, [label, value]) => {
		setText(row.firstChild, label);
		setText(row.lastChild, value);
	};
	const newRow = () => element("div", { style: ROW_STYLE }, [element("span"), element("span")]);

	function selectCell(cellId) {
		if (!inspection.select(cellId)) return; // the same cell again: keep showing its details
		dropSelectionIn(panel); // before hiding the panel, while the selection is still in view
		panel.style.display = cellId === null ? "none" : "block";
		if (cellId !== null) render(null);
	}

	function clearGroup() {
		if (group === null) return;
		group = null;
		planet.setGroupCells([]);
		if (inspection.selected !== null) return;
		dropSelectionIn(panel);
		panel.style.display = "none";
	}

	function selectGroup(next) {
		inspection.select(null);
		group = next;
		planet.setGroupCells(next.cells);
		panel.style.display = "block";
		dropSelectionIn(panel);
		showDescription(describeGroup(next, planet.world, markerSpecies));
	}

	function clearAll() {
		clearGroup();
		selectCell(null);
	}

	function render(data) {
		showDescription(describeCell(planet.world.cells[inspection.selected], data));
	}

	function showDescription(description) {
		setText(title, description.title);
		syncChildren(details, description.rows, { key: ([label]) => label, create: newRow, update: showRow });
		sections.forEach((section, index) => showSpecies(section, description.species?.[index] ?? null));
	}

	function showSpecies({ node, count, traitRows, header, list, table }, species) {
		node.style.display = species === null ? "none" : "";
		if (species === null) return;
		const { traits } = species;
		traitRows.style.display = traits === null ? "none" : "";
		table.style.display = species.list.length === 0 ? "none" : "";
		setText(count, `${species.label}: ${species.count}`);
		const names = traits === null ? [] : Object.keys(traits);
		syncChildren(traitRows, names, {
			key: (name) => name,
			create: newRow,
			update: (row, name) => showRow(row, [name, `${traits[name].mean.toFixed(2)} \u00b1 ${traits[name].sd.toFixed(2)}`]),
		});
		const columns = species.id === "consumer" ? ["id", "age", "energy"] : ["id", "age", "biomass", ...names];
		syncChildren(header, columns, {
			key: (name) => name,
			create: () => element("th", { style: HEADER_STYLE }),
			update: (cell, name) => setText(cell, COLUMN_LABELS[name] ?? name),
		});
		syncChildren(list, species.list, {
			key: ({ id }) => id,
			create: () => element("tr"),
			update(row, organism) {
				const values = columns.map((name) => (name === "id" || name === "age" ? organism[name] : organism[name].toFixed(2)));
				syncChildren(row, values, {
					key: (_, index) => index,
					create: () => element("td", { style: "text-align: right;" }),
					update: (cell, value) => setText(cell, String(value)),
				});
			},
		});
	}

	planet.onCellClick((cellId) => {
		clearGroup();
		selectCell(cellId);
	});
	planet.onMarkerClick(selectGroup);
	planet.onPress(() => dropSelectionIn(panel)); // any press on the globe lets go of held values, so they resume updating
	close.addEventListener("click", clearAll);
	window.addEventListener("keydown", (event) => shouldClearOnKey(event) && clearAll());
	client.subscribe((message) => {
		if (inspection.accepts(message)) render(message);
	});
	views.onMarkers(({ species, groups }) => {
		const switched = species !== markerSpecies;
		markerSpecies = species;
		if (group === null) return;
		if (switched) return clearGroup(); // the other species's markers do not continue this one
		const next = followGroup(group, groups);
		if (next === null) return clearGroup();
		group = next;
		planet.setGroupCells(next.cells);
		showDescription(describeGroup(next, planet.world, markerSpecies));
	});
	return panel;
}
