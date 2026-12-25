// Small uPlot line charts of the run's history, with a CSV export; the page accumulates the worker's history increments here.
import uPlot from "uplot";
import "uplot/dist/uPlot.min.css";
import { download } from "./download.js";
import { applyIncrement, createHistory, historyLength, historyToCsv } from "../utility/ecology/runHistory.js";

const CHART_WIDTH = 196; // the 240 px panel less its padding, border, and scrollbar
const CHART_HEIGHT = 90;
const TEXT_COLOR = "#dfeaf2";
const GRID_COLOR = "rgba(223, 234, 242, 0.15)";
const TEMPERATURE_COLOR = "#ff8a6b";
const MOISTURE_COLOR = "#6bb6ff";
const CONSUMER_COLOR = "#ffd166";
export const CSV_FILENAME = "uni-gen-run-history.csv";

// Each chart plots history columns against the tick; divergence is a share, so its axis starts at 0. A `hideUntilUsed` chart is shown once one of its values is above 0 (a run without consumers has no use for the consumer chart).
const CHARTS = [
	{ title: "Producers", series: [{ column: "count", label: "count", color: TEXT_COLOR }] },
	{ title: "Consumers", hideUntilUsed: true, series: [{ column: "consumers", label: "count", color: CONSUMER_COLOR }] },
	{ title: "Consumer mean energy", hideUntilUsed: true, series: [{ column: "consumerEnergy", label: "energy", color: CONSUMER_COLOR }] },
	{
		title: "Producer traits",
		series: [
			{ column: "temperatureOptimum", label: "temp", color: TEMPERATURE_COLOR },
			{ column: "moistureOptimum", label: "moist", color: MOISTURE_COLOR },
		],
	},
	{
		title: "Producer divergence",
		floor: true,
		series: [
			{ column: "temperatureDivergence", label: "T", color: TEMPERATURE_COLOR },
			{ column: "moistureDivergence", label: "M", color: MOISTURE_COLOR },
		],
	},
];

function element(tag, { style, text, ...properties } = {}, children = []) {
	const node = Object.assign(document.createElement(tag), properties);
	if (style) node.style.cssText = style;
	if (text !== undefined) node.textContent = text;
	node.append(...children);
	return node;
}

function createChart({ title, series, floor = false, hideUntilUsed = false }) {
	const axis = { stroke: TEXT_COLOR, grid: { stroke: GRID_COLOR, width: 1 }, ticks: { stroke: GRID_COLOR, width: 1 }, font: "10px monospace" };
	const holder = element("div");
	const plot = new uPlot(
		{
			width: CHART_WIDTH,
			height: CHART_HEIGHT,
			legend: { show: false },
			cursor: { show: false },
			select: { show: false },
			scales: { x: { time: false }, ...(floor ? { y: { range: (_plot, _min, max) => [0, Math.max(max ?? 0, 0.01)] } } : {}) },
			axes: [{ ...axis, size: 22, gap: 2 }, { ...axis, size: 44, gap: 2 }],
			series: [{}, ...series.map(({ label, color }) => ({ label, stroke: color, width: 1.5, spanGaps: false, points: { show: false } }))],
		},
		[[], ...series.map(() => [])],
		holder
	);
	const key = element("div", { style: "display: flex; gap: 8px;" }, [
		element("span", { text: title }),
		...(series.length > 1 ? series.map(({ label, color }) => element("span", { text: label, style: `color: ${color};` })) : []),
	]);
	return { node: element("div", { style: `margin-bottom: 4px;${hideUntilUsed ? " display: none;" : ""}` }, [key, holder]), plot, series, hideUntilUsed };
}

/**
 * Returns `{ node, update(increment), history }`. `update` takes a snapshot's `history` increment (`{ start, columns }`, see `runHistory.js`),
 * adds it to the accumulated history, and redraws; `node` holds the charts and the Export CSV button. `history` is the accumulated columns.
 */
export function createHistoryCharts() {
	const history = createHistory();
	const charts = CHARTS.map(createChart);
	const exportButton = element("button", { type: "button", text: "Export CSV", style: "font: inherit; cursor: pointer; width: 100%;" });
	exportButton.addEventListener("click", () => download(historyToCsv(history), CSV_FILENAME, "text/csv"));
	const node = element("div", { style: "margin: 8px 0;" }, [...charts.map((chart) => chart.node), exportButton]);

	return {
		node,
		history,
		update(increment) {
			const before = historyLength(history);
			applyIncrement(history, increment);
			if (increment.start === before && increment.columns.tick.length === 0) return;
			for (const { node, plot, series, hideUntilUsed } of charts) {
				plot.setData([history.tick, ...series.map(({ column }) => history[column])]);
				if (hideUntilUsed) node.style.display = series.some(({ column }) => history[column].some((value) => value > 0)) ? "" : "none";
			}
		},
	};
}
