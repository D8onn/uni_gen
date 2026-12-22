// Message handling and pacing for the simulation worker; the worker file only forwards messages here.
import { runFileName } from "./runFile.js";
import { createSimulation } from "./simulation.js";
import { MAX_SPEED } from "./simulationParams.js";

const SLICE_MS = 40; // longest run of ticks before the loop yields to incoming messages
const LOOP_DELAY_MS = 10;
const SNAPSHOT_INTERVAL_MS = 100;
const RATE_WINDOW_MS = 1000;

/**
 * Handles `world` {input}, `configure` {params, requestId}, `reset`, `play`, `pause`, `step` {ticks}, `speed` {ticksPerSecond},
 * `stopWhen` {stop, stopAt, requestId} (changes the stop condition without restarting), `save`, `load` {text, requestId}, and `inspect` {cellId} (a cell id, or null to stop) messages.
 * `save` is answered with a `run` {text, fileName} message: the run's state as the saved-run file (see `runFile.js`). `load` replaces the run with the file's, paused, with the file's settings and tick and the history it holds (the next snapshot has `start` 0);
 * a file that is malformed, of another version, or for another seed or world is answered with an `error` that carries the `requestId`, and the run goes on as it was.
 * Every outcome is posted back as `snapshot` {params, appliedRequest, running, ticksPerSecond, stopped, extinctTick, summary, species, maxPerCell, groups, history, conditions, cells, consumerCells} or `error` {message, requestId};  `groups` is `{ regions, occupied, divergence }` (see `getGroupDivergence`); `conditions` holds the seasonal `temperature` and `light` of every cell and `cells` the other per-cell typed arrays, all indexed by cell id.
 * `summary` is the producers' (see `getPopulationSummary`) and `species` lists every species' counts (see `snapshot` in simulation.js: a producer entry, then a consumer entry).
 * `stopped` is `{ reason, tick }` when the last step ended on the stop condition (playback then pauses), else null; `extinctTick` is the tick the count first reached 0, or null.
 * `appliedRequest` is the running configure's `requestId`, an error's `requestId` that of the configure, stopWhen, or load it rejects (else null); a rejected configure leaves the run as it was.
 * `history` is `{ start, columns }`, the run's history samples (see `runHistory.js`) from index `start` on that earlier snapshots did not carry; a configure the worker accepts, a reset, or a new world starts the history over, so the next snapshot has `start` 0.
 * While a cell is being inspected, each snapshot is followed by a `cell` message with that cell's habitat and producers (`inspectCell`) and its `consumers` (`inspectConsumers`).
 * `post(message, transferList)` receives the buffers to transfer. `now`, `schedule`, `cancel`, and the `simulation` it drives are injectable so tests can drive the clock and benchmarks can time the simulation they post.
 */
export function createSimulationController({
	post,
	now = () => performance.now(),
	schedule = setTimeout,
	cancel = clearTimeout,
	simulation = createSimulation(),
}) {
	let configured = false;
	let speed = 1;
	let running = false;
	let timer = null;
	let lastTime = 0;
	let due = 0; // ticks owed at the chosen speed
	let lastPost = 0;
	let rateStart = 0;
	let rateTicks = 0;
	let ticksPerSecond = 0;
	let inspected = null; // the cell whose details follow every snapshot
	let appliedRequest = null;
	let sentSamples = 0; // history samples already posted to the page

	function postSnapshot() {
		lastPost = now();
		const { params, stopped, extinctTick, summary, species, maxPerCell, groups, conditions, cells, consumerCells } = simulation.snapshot();
		const history = simulation.historySince(sentSamples);
		sentSamples += history.columns.tick.length;
		// The per-cell arrays are fresh copies, so their buffers move to the page without copying.
		post(
			{ type: "snapshot", params: { ...params, speed }, appliedRequest, running, ticksPerSecond, stopped, extinctTick, summary, species, maxPerCell, groups, history, conditions, cells, consumerCells },
			[...Object.values(conditions), ...Object.values(cells), ...Object.values(consumerCells)].map((array) => array.buffer)
		);
		if (inspected !== null) post({ type: "cell", ...simulation.inspectCell(inspected), consumers: simulation.inspectConsumers(inspected) });
	}

	function stop() {
		running = false;
		ticksPerSecond = 0;
		if (timer !== null) cancel(timer);
		timer = null;
	}

	function countTicks(ticks, time) {
		rateTicks += ticks;
		if (time - rateStart >= RATE_WINDOW_MS) {
			ticksPerSecond = (rateTicks * 1000) / (time - rateStart);
			rateStart = time;
			rateTicks = 0;
		}
	}

	function loop() {
		timer = null;
		if (!running) return;
		try {
			const start = now();
			due = Math.min(due + ((start - lastTime) * speed) / 1000, speed);
			lastTime = start;
			let ticks = 0;
			let halted = null; // the stop record once the stop condition fires
			while (due >= 1 && now() - start < SLICE_MS) {
				halted = simulation.step(1);
				due -= 1;
				ticks += 1;
				if (halted !== null) break;
			}
			countTicks(ticks, now());
			if (halted !== null) {
				stop();
				postSnapshot();
				return;
			}
			if (now() - lastPost >= SNAPSHOT_INTERVAL_MS) postSnapshot();
			timer = schedule(loop, LOOP_DELAY_MS);
		} catch (error) {
			stop();
			post({ type: "error", message: error.message });
		}
	}

	function requireConfigured() {
		if (!configured) throw new Error("The simulation has not been configured.");
	}

	const handlers = {
		// Replaces the world; the simulation must then be configured again.
		world({ input }) {
			stop();
			simulation.setWorld(input);
			configured = false;
			sentSamples = 0;
			inspected = null; // a new world may have a different set of cells
		},
		configure({ params, requestId = null }) {
			simulation.configure(params); // a rejected configure throws here, before the history is touched
			sentSamples = 0;
			stop();
			configured = true;
			speed = params.speed;
			appliedRequest = requestId;
		},
		reset() {
			requireConfigured();
			stop();
			simulation.reset();
			sentSamples = 0;
		},
		play() {
			requireConfigured();
			if (running) return;
			running = true;
			lastTime = now();
			rateStart = lastTime;
			rateTicks = 0;
			due = 0;
			timer = schedule(loop, 0);
		},
		pause() {
			stop();
		},
		step({ ticks = 1 }) {
			requireConfigured();
			stop();
			simulation.step(ticks);
		},
		inspect({ cellId }) {
			if (cellId === null) {
				inspected = null;
				return;
			}
			requireConfigured();
			simulation.inspectCell(cellId); // throws a RangeError for an unknown cell before it is remembered
			inspected = cellId;
		},
		speed({ ticksPerSecond: value }) {
			if (!Number.isInteger(value) || value < 1 || value > MAX_SPEED) {
				throw new RangeError(`speed must be an integer from 1 to ${MAX_SPEED} ticks per second.`);
			}
			speed = value;
		},
		stopWhen({ stop: kind, stopAt }) {
			requireConfigured();
			simulation.setStop(kind, stopAt);
		},
		save() {
			requireConfigured();
			const file = simulation.exportRun();
			file.params = { ...file.params, speed }; // the speed can change without a configure
			post({ type: "run", text: JSON.stringify(file), fileName: runFileName(file) });
		},
		load({ text, requestId = null }) {
			const params = simulation.importRun(text); // a rejected file throws here, before anything else changes
			sentSamples = 0;
			stop();
			configured = true;
			speed = params.speed;
			appliedRequest = requestId;
		},
	};

	return {
		handle(message) {
			try {
				const handler = Object.hasOwn(handlers, message?.type) ? handlers[message.type] : null;
				if (handler === null) throw new RangeError(`Unknown message type: ${message?.type}.`);
				handler(message);
			} catch (error) {
				post({ type: "error", message: error.message, requestId: ["configure", "stopWhen", "load"].includes(message?.type) ? (message.requestId ?? null) : null });
			}
			if (configured) postSnapshot();
		},
	};
}
