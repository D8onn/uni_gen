// Control panel for the browser simulation: settings that mirror the URL, playback buttons, and live statistics.
import { DIVERGENCE_HELP, groupLines } from "./groupLines.js";
import { createApplyTracker } from "./applyTracker.js";
import { isSmallScreen, makeCollapsible } from "./collapsible.js";
import { download } from "./download.js";
import { createHistoryCharts } from "./historyCharts.js";
import { createDisclosure, createHelpDisclosure } from "./helpDisclosure.js";
import { installShortcuts, MAX_VIEW_KEYS } from "./shortcuts.js";
import { createStartAreaControl } from "./startAreaControl.js";
import { LIMIT_KINDS } from "../utility/ecology/habitat.js";
import { getViewLegend, SPECIES } from "../utility/planet/cellViews.js";
import { needsStopAt, validateStopCondition } from "../utility/ecology/stopCondition.js";
import {
	ADVANCED_SETTINGS,
	effectiveSettings,
	MAX_FOUNDERS,
	MAX_SPEED,
	PRODUCER_PRESET_NAMES,
	readableQuery,
	refillForPreset,
	toSearchParams,
	validateSimulationParams,
} from "../utility/ecology/simulationParams.js";

const PANEL_STYLE = `
	position: fixed; top: 12px; right: 12px; width: 240px; max-height: calc(100vh - 24px); overflow-y: auto; padding: 12px; box-sizing: border-box;
	font: 12px/1.4 monospace; color: #dfeaf2; background: rgba(7, 17, 26, 0.85);
	border: 1px solid #2c4258; border-radius: 6px;
`;
const TOGGLE_STYLE = "display: flex; align-items: center; gap: 6px; width: 100%; margin: 0 0 8px; padding: 4px 0; font: inherit; font-weight: bold; color: inherit; background: none; border: 0; cursor: pointer; text-align: left;";
const FIELD_STYLE = "display: flex; justify-content: space-between; align-items: center; margin-bottom: 6px;";
const INPUT_STYLE = "width: 110px; box-sizing: border-box; font: inherit;";
const BUTTON_STYLE = "flex: 1; font: inherit; cursor: pointer;";
const STOP_LABELS = { none: "none", tick: "at tick", extinct: "extinct", "count-above": "count above", "count-below": "count below" };
const SHORTCUTS_HELP = (views) =>
	[
		"Space: Play or Pause",
		".: Step one tick",
		"R: Reset",
		...views.slice(0, MAX_VIEW_KEYS).map(({ label }, index) => `${index + 1}: ${label} view`),
		"Escape: clear the selected cell",
	].join("; ") + ". The keys do nothing while a field has focus or Ctrl, Alt or Meta is held, and Space on a focused button presses that button.";
const STOPPED_TEXT = { tick: "target tick reached", extinct: "population extinct", count: "count passed its limit" };

function element(tag, { style, text, ...properties } = {}, children = []) {
	const node = Object.assign(document.createElement(tag), properties);
	if (style) node.style.cssText = style;
	if (text !== undefined) node.textContent = text;
	node.append(...children);
	return node;
}

function sum(values) {
	return Object.values(values).reduce((total, value) => total + value, 0);
}

/**
 * Adds the panel to the page. `params` are the settings the simulation was started with, and `views`
 * is a view controller (`list` of views; `select(id)` applies one and returns its legend; `setSpecies` picks whose organisms they and the markers show and returns the legend; `setShowEmptyLand` sets the region view's option; the organism markers
 * can be shown or hidden, and their size is reported through `onMarkers`).
 * `planet` is the globe, where the start area is drawn (see `createStartAreaControl`); the drawn area is a draft until Apply, which writes it to the URL as `start`, and Reset or a rejected Apply put the applied area back.
 * Space, `.`, R and the number keys 1 to 9 play or pause, step, reset and switch views (see `shortcutFor`), and the panel collapses to its header (it starts collapsed on a small screen, see `makeCollapsible`).
 * **Copy link** copies the page's address, which Apply writes. **Save run** downloads the run's state as a file (see `runFile.js`), and **Load run** restores one: the run continues from the file's tick, paused,
 * and the panel and URL take the file's settings as an Apply does. A file the worker rejects (another version, seed, or world, or malformed) shows its error and changes nothing.
 * Apply restarts the simulation with the entered settings, which count as applied once the worker reports running them; changing the seed reloads the page
 * because the globe is built for one seed. Reset restarts with the last applied settings, or with an Apply still in flight, which the worker runs first.
 */
export function createSimulationPanel({ client, params, planet, views }) {
	const tracker = createApplyTracker(params);
	// The page loads with this URL, so it is not rewritten until it changes; an old link that says `species` is written again at the first snapshot, under the new name.
	let lastUrlQuery = new URLSearchParams(window.location.search).has("species") ? null : readableQuery(toSearchParams(params));
	let shownPreset = params.producerPreset; // the producer preset whose defaults the advanced fields were last filled from
	let running = false;
	let loadRequestId = null; // the Load whose file the worker has not yet reported running
	let stopRequestId = null; // the latest stop-condition request, whose rejection puts the applied condition back in the row

	const inputs = {
		seed: element("input", { type: "number", min: 0, max: 0xffffffff, step: 1, style: INPUT_STYLE }),
		founders: element("input", { type: "number", min: 0, max: MAX_FOUNDERS, step: 1, style: INPUT_STYLE }),
		consumers: element("input", { type: "number", min: 0, max: MAX_FOUNDERS, step: 1, style: INPUT_STYLE }),
		producerPreset: element("select", { style: INPUT_STYLE }, PRODUCER_PRESET_NAMES.map((name) => element("option", { value: name, text: name }))),
		dispersal: element("input", { type: "number", min: 0, max: 1, step: "any", style: INPUT_STYLE }),
		speed: element("input", { type: "number", min: 1, max: MAX_SPEED, step: 1, style: INPUT_STYLE }),
	};
	const labels = { seed: "Seed", founders: "Founders", consumers: "Consumers", producerPreset: "Producer preset", dispersal: "Dispersal", speed: "Ticks/sec" };
	const fields = Object.entries(inputs).map(([name, input]) =>
		element("label", { style: FIELD_STYLE }, [element("span", { text: labels[name] }), input])
	);
	const advancedInputs = Object.fromEntries(
		ADVANCED_SETTINGS.map(({ name, kind }) => {
			const { min, max } = LIMIT_KINDS[kind];
			const range = Number.isFinite(max) ? { min, max } : { min };
			return [name, element("input", { type: "number", ...range, step: kind === "count" ? 1 : "any", title: name, style: INPUT_STYLE })];
		})
	);
	const advancedGroup = (group, heading) => [
		element("div", { text: heading, style: "margin: 6px 0 4px; opacity: 0.8;" }),
		...ADVANCED_SETTINGS.filter((setting) => setting.group === group).map(({ name, label }) =>
			element("label", { style: FIELD_STYLE }, [element("span", { text: label }), advancedInputs[name]])
		),
	];
	const advanced = createDisclosure({ summary: "Advanced", children: [...advancedGroup("species", "Producers"), ...advancedGroup("consumer", "Consumers"), ...advancedGroup("habitat", "Habitat"), ...advancedGroup("season", "Season")] });

	const stopSelect = element(
		"select",
		{ title: "stop", style: "flex: 1; min-width: 0; box-sizing: border-box; font: inherit;" },
		Object.entries(STOP_LABELS).map(([value, text]) => element("option", { value, text }))
	);
	const stopAtInput = element("input", { type: "number", min: 0, step: 1, title: "stopAt", style: "width: 72px; box-sizing: border-box; font: inherit;" });
	// The label sits on its own line so the select can take the panel's width beside the limit.
	const stopRow = element("label", { style: "display: block; margin-bottom: 6px;" }, [
		element("div", { text: "Stop when", style: "margin-bottom: 2px;" }),
		element("div", { style: "display: flex; gap: 6px;" }, [stopSelect, stopAtInput]),
	]);

	const startArea = createStartAreaControl({
		planet,
		urlLength(start) {
			const query = toSearchParams(tracker.applied());
			query.set("start", start);
			return `${window.location.pathname}?${readableQuery(query)}`.length;
		},
	});

	const playButton = element("button", { type: "button", text: "Play", title: "Space", style: BUTTON_STYLE });
	const stepButton = element("button", { type: "button", text: "Step", title: ".", style: BUTTON_STYLE });
	const resetButton = element("button", { type: "button", text: "Reset", title: "R", style: BUTTON_STYLE });
	const applyButton = element("button", { type: "submit", text: "Apply", style: BUTTON_STYLE });
	const fileButton = (text) => element("button", { type: "button", text, style: "flex: 1 1 auto; font: inherit; cursor: pointer; white-space: nowrap;" }); // the row wraps to a second line instead of breaking a label
	const copyButton = fileButton("Copy link");
	const saveButton = fileButton("Save run");
	const loadButton = fileButton("Load run");
	const loadInput = element("input", { type: "file", accept: ".json,application/json", title: "Run file", style: "display: none;" });
	const rows = (...buttons) => element("div", { style: "display: flex; gap: 6px; margin-bottom: 6px;" }, buttons);
	const message = element("div", { role: "alert", style: "color: #ff9c8f; min-height: 1.4em; margin-bottom: 4px;" });
	const stats = element("pre", { style: "margin: 0; font: inherit; white-space: pre-wrap;" });
	const historyCharts = createHistoryCharts();

	const viewSelect = element("select", { style: INPUT_STYLE }, views.list.map(({ id, label }) => element("option", { value: id, text: label })));
	const speciesSelect = element("select", { style: INPUT_STYLE }, SPECIES.map(({ id, label }) => element("option", { value: id, text: label })));
	const legend = element("div", { style: "min-height: 36px; margin-bottom: 8px;" });

	function showLegend(viewLegend) {
		legend.replaceChildren();
		if (viewLegend.swatches) {
			const swatches = viewLegend.swatches.map(({ label, color }) =>
				element("div", { style: "display: flex; align-items: center; gap: 4px;" }, [
					element("span", { style: `flex: none; width: 10px; height: 10px; background: ${color};` }),
					element("span", { text: label }),
				])
			);
			legend.append(element("div", { text: viewLegend.title }), element("div", { style: "display: grid; grid-template-columns: 1fr 1fr; gap: 2px 8px;" }, swatches));
			return;
		}
		if (viewLegend.note) {
			legend.append(element("div", { text: viewLegend.title }), element("div", { text: viewLegend.note, style: "opacity: 0.8;" }));
			return;
		}
		const bar = element("div", { style: `height: 10px; border-radius: 2px; background: linear-gradient(to right, ${viewLegend.stops.join(", ")});` });
		const ends = element("div", { style: "display: flex; justify-content: space-between;" }, [
			element("span", { text: viewLegend.low }),
			element("span", { text: viewLegend.high }),
		]);
		legend.append(element("div", { text: `${viewLegend.title} (unitless)` }), bar, ends);
	}
	const viewHelp = createHelpDisclosure({ summary: "Help", text: "" });
	const emptyLandToggle = element("input", { type: "checkbox" });
	const emptyLandRow = element("label", { style: FIELD_STYLE }, [element("span", { text: "Show empty land" }), emptyLandToggle]);
	emptyLandToggle.addEventListener("change", () => views.setShowEmptyLand(emptyLandToggle.checked));
	function showViewHelp(viewId) {
		const view = views.list.find(({ id }) => id === viewId);
		viewHelp.setText(view.help);
		emptyLandRow.style.display = view.emptyLandOption ? "flex" : "none";
	}
	function showView() {
		showLegend(views.select(viewSelect.value));
		showViewHelp(viewSelect.value);
	}
	viewSelect.addEventListener("change", showView);
	speciesSelect.addEventListener("change", () => showLegend(views.setSpecies(speciesSelect.value)));

	const markerToggle = element("input", { type: "checkbox", checked: true });
	const markerNote = element("span", { style: "opacity: 0.8;" });
	markerToggle.addEventListener("change", () => views.setMarkersVisible(markerToggle.checked));
	views.onMarkers(({ unit, shown, organisms }) => {
		markerNote.textContent = organisms === 0 ? "none" : `${shown} \u00d7 ${unit}`;
	});

	// Apply and its error stay at the bottom of the panel while the fields above scroll, so Apply is reachable with Advanced open.
	const applyBar = element("div", { style: "position: sticky; bottom: -12px; background: #07111a; margin: 0 -12px; padding: 6px 12px 12px;" }, [
		rows(resetButton, applyButton),
		message,
	]);
	const form = element("form", { noValidate: true }, [
		...fields,
		advanced,
		stopRow,
		startArea.node,
		rows(playButton, stepButton),
		element("div", { style: "display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 6px;" }, [copyButton, saveButton, loadButton, loadInput]),
		applyBar,
		stats,
		historyCharts.node,
		createHelpDisclosure({ summary: "Divergence T/M", text: DIVERGENCE_HELP }).node,
		createHelpDisclosure({ summary: "Keyboard shortcuts", text: SHORTCUTS_HELP(views.list) }).node,
	]);
	const glyph = element("span");
	glyph.setAttribute("aria-hidden", "true");
	const toggle = element("button", { type: "button", style: TOGGLE_STYLE }, [glyph, element("strong", { text: "Simulation" })]);
	const body = element("div", {}, [
		element("label", { style: FIELD_STYLE }, [element("span", { text: "View" }), viewSelect]),
		element("label", { style: FIELD_STYLE }, [element("span", { text: "Species" }), speciesSelect]),
		legend,
		viewHelp.node,
		emptyLandRow,
		element("label", { style: FIELD_STYLE }, [element("span", { text: "Organisms" }), element("span", {}, [markerNote, " ", markerToggle])]),
		form,
	]);
	const panel = element("section", { style: PANEL_STYLE }, [toggle, body]);
	panel.dataset.panel = "simulation";
	makeCollapsible({ toggle, glyph, body, collapsed: isSmallScreen() });
	document.body.appendChild(panel);

	function showAdvanced(values) {
		for (const [name, input] of Object.entries(advancedInputs)) input.value = values[name];
	}

	function syncStopInput() {
		stopAtInput.disabled = !needsStopAt(stopSelect.value);
	}

	function showStop(values) {
		stopSelect.value = values.stop ?? "none";
		stopAtInput.value = values.stopAt ?? "";
		syncStopInput();
	}

	function showParams(values, { drawStart = true } = {}) {
		for (const [name, input] of Object.entries(inputs)) input.value = values[name] ?? (name === "consumers" ? 0 : undefined); // `consumers` is left out of params when 0
		showAdvanced(effectiveSettings(values));
		showStop(values);
		if (drawStart) startArea.show(values.start);
		shownPreset = values.producerPreset;
	}

	// The row's condition; a blank stopAt is left undefined so validation names it.
	function readStop() {
		const stop = stopSelect.value;
		const raw = stopAtInput.value.trim();
		return { stop, stopAt: needsStopAt(stop) && raw !== "" ? Number(raw) : undefined };
	}

	function readParams() {
		const entered = {};
		for (const [name, input] of Object.entries(inputs)) {
			if (input.value.trim() === "") throw new RangeError(`${labels[name]} must not be empty.`);
			entered[name] = name === "producerPreset" ? input.value : Number(input.value);
		}
		for (const { name, label } of ADVANCED_SETTINGS) {
			const { value } = advancedInputs[name];
			if (value.trim() === "") throw new RangeError(`${label} must not be empty.`);
			entered[name] = Number(value);
		}
		Object.assign(entered, readStop());
		entered.start = startArea.read();
		return validateSimulationParams(entered);
	}

	function updateUrl(values) {
		const query = readableQuery(toSearchParams(values));
		if (query === lastUrlQuery) return;
		lastUrlQuery = query;
		window.history.replaceState(null, "", `${window.location.pathname}?${query}`);
	}

	function attempt(action) {
		try {
			message.textContent = "";
			action();
		} catch (error) {
			message.textContent = error.message;
		}
	}

	form.addEventListener("submit", (event) => {
		event.preventDefault();
		attempt(() => {
			const next = readParams();
			if (next.seed !== tracker.applied().seed) {
				const { start: _start, ...forNewWorld } = next; // an area names cells of the old globe
				window.location.assign(`${window.location.pathname}?${readableQuery(toSearchParams(forNewWorld))}`);
				return;
			}
			client.configure(next, tracker.apply(next));
		});
	});
	inputs.seed.addEventListener("change", () => startArea.clear()); // the area belongs to one seed's globe
	// Choosing a producer preset fills the advanced settings whose default depends on the preset with its defaults, without applying them.
	inputs.producerPreset.addEventListener("change", () => {
		const shown = Object.fromEntries(Object.entries(advancedInputs).map(([name, input]) => [name, input.value]));
		showAdvanced(refillForPreset(shown, shownPreset, inputs.producerPreset.value));
		shownPreset = inputs.producerPreset.value;
	});
	resetButton.addEventListener("click", () => {
		showParams(tracker.resetTarget());
		message.textContent = "";
		client.reset();
	});
	playButton.addEventListener("click", () => (running ? client.pause() : client.play()));
	stepButton.addEventListener("click", () => client.step(1));
	copyButton.addEventListener("click", async () => {
		message.textContent = "";
		try {
			if (!navigator.clipboard) throw new Error("the clipboard is not available on this page");
			await navigator.clipboard.writeText(window.location.href);
			copyButton.textContent = "Copied";
			setTimeout(() => (copyButton.textContent = "Copy link"), 1500);
		} catch (error) {
			message.textContent = `Could not copy the link: ${error.message}.`;
		}
	});
	saveButton.addEventListener("click", () => {
		message.textContent = "";
		client.saveRun();
	});
	loadButton.addEventListener("click", () => loadInput.click());
	loadInput.addEventListener("change", async () => {
		const [file] = loadInput.files;
		loadInput.value = ""; // so the same file can be loaded again
		if (file === undefined) return;
		message.textContent = "";
		try {
			const text = await file.text();
			loadRequestId = tracker.nextRequestId();
			client.loadRun(text, loadRequestId);
		} catch (error) {
			message.textContent = `Could not read the file: ${error.message}.`;
		}
	});
	// A stop-condition change applies at once without a restart; the row keeps what was typed unless the worker rejects it.
	function sendStop() {
		const { stop, stopAt } = readStop();
		attempt(() => {
			// A blank limit shows its message and is not sent, so the row keeps the chosen kind while a value is typed.
			if (needsStopAt(stop) && stopAt === undefined) validateStopCondition(stop, stopAt, tracker.applied());
			stopRequestId = tracker.nextRequestId();
			client.stopWhen(stop, stopAt, stopRequestId);
		});
	}
	stopSelect.addEventListener("change", () => {
		syncStopInput();
		sendStop();
	});
	stopAtInput.addEventListener("change", sendStop);
	inputs.speed.addEventListener("change", () =>
		attempt(() => {
			const { speed } = validateSimulationParams({ ...tracker.applied(), speed: Number(inputs.speed.value) });
			tracker.setSpeed(speed);
			updateUrl(tracker.applied());
			client.setSpeed(speed);
		})
	);

	function render({ running: isRunning, ticksPerSecond, stopped, extinctTick, summary, species, params: shown, groups }) {
		running = isRunning;
		playButton.textContent = running ? "Pause" : "Play";
		const { lastTick, totals } = summary;
		stats.textContent = [
			...(extinctTick !== null ? [`Extinct at tick ${extinctTick}`] : []),
			`Tick        ${summary.tick}${running ? ` (${ticksPerSecond.toFixed(1)}/s)` : ""}`,
			...(stopped !== null && !running ? [`Stopped at tick ${stopped.tick} (${STOPPED_TEXT[stopped.reason]})`] : []),
			`Producers   ${summary.count}`,
			...(shown.consumers > 0 || species[1].count > 0 ? [`Consumers   ${species[1].count}`] : []),
			`Biomass     ${summary.totalBiomass.toFixed(1)}`,
			`Cells       ${summary.occupiedCells}`,
			`Births      ${lastTick.births} (total ${totals.births})`,
			`Deaths      ${sum(lastTick.deaths)} (total ${sum(totals.deaths)})`,
			...groupLines(groups),
		].join("\n");
	}

	showLegend(getViewLegend(viewSelect.value));
	showViewHelp(viewSelect.value);
	installShortcuts({
		viewCount: views.list.length,
		actions: {
			toggle: () => playButton.click(),
			step: () => stepButton.click(),
			reset: () => resetButton.click(),
			view(index) {
				viewSelect.value = views.list[index].id;
				showView();
			},
		},
	});
	showParams(tracker.applied(), { drawStart: false }); // the URL's area is drawn once the worker has accepted it (it may name water)
	let startDrawn = false;
	client.subscribe((event) => {
		if (event.type === "run") {
			download(event.text, event.fileName, "application/json");
			return;
		}
		if (event.type === "snapshot") {
			if (tracker.snapshot(event)) message.textContent = "";
			if (loadRequestId !== null && event.appliedRequest === loadRequestId) {
				loadRequestId = null;
				showParams(tracker.applied()); // the loaded file's settings replace whatever was entered
				message.textContent = "";
			}
			if (!startDrawn) {
				startDrawn = true;
				startArea.show(tracker.applied().start);
			}
			updateUrl(tracker.applied());
			render(event);
			historyCharts.update(event.history); // after render, so a history gap (it throws) cannot freeze the stats
		} else {
			// The worker rejected the pending Apply, so it keeps the applied settings and so do the inputs.
			if (event.type === "error" && event.requestId === loadRequestId) loadRequestId = null; // the run goes on as it was, with the fields as they were
			if (event.type === "error" && tracker.failed(event.requestId)) showParams(tracker.applied());
			// The worker rejected the latest stop condition, so the row shows the one still running.
			if (event.type === "error" && stopRequestId !== null && event.requestId === stopRequestId) {
				showStop(tracker.applied());
				stopRequestId = null;
			}
			message.textContent = event.message;
		}
	});
	return panel;
}
