// Main-thread handle on the simulation worker.

/**
 * Starts the worker. `subscribe(listener)` replays the latest snapshot (or the latest error while
 * there is none), then calls `listener(message)` with every `snapshot`, `cell`, `run`, or `error` message the worker posts.
 * `inspect(cellId)` asks for a cell's details with every snapshot from now on; `inspect(null)` stops.
 */
export function createSimulationClient() {
	const worker = new Worker(new URL("./simulation.worker.js", import.meta.url), { type: "module" });
	const listeners = new Set();
	let latestSnapshot = null;
	let latestError = null;

	function dispatch(message) {
		if (message.type === "snapshot") latestSnapshot = message;
		else if (message.type === "error") latestError = message;
		for (const listener of listeners) listener(message);
	}

	worker.onmessage = (event) => dispatch(event.data);
	worker.onerror = (event) => dispatch({ type: "error", message: event.message || "The simulation worker failed." });

	return {
		subscribe(listener) {
			listeners.add(listener);
			const replay = latestSnapshot ?? latestError;
			if (replay !== null) listener(replay);
			return () => listeners.delete(listener);
		},
		setWorld: (input) => worker.postMessage({ type: "world", input }),
		configure: (params, requestId) => worker.postMessage({ type: "configure", params, requestId }),
		reset: () => worker.postMessage({ type: "reset" }),
		play: () => worker.postMessage({ type: "play" }),
		pause: () => worker.postMessage({ type: "pause" }),
		step: (ticks = 1) => worker.postMessage({ type: "step", ticks }),
		inspect: (cellId) => worker.postMessage({ type: "inspect", cellId }),
		setSpeed: (ticksPerSecond) => worker.postMessage({ type: "speed", ticksPerSecond }),
		stopWhen: (stop, stopAt, requestId) => worker.postMessage({ type: "stopWhen", stop, stopAt, requestId }),
		saveRun: () => worker.postMessage({ type: "save" }),
		loadRun: (text, requestId) => worker.postMessage({ type: "load", text, requestId }),
		terminate: () => worker.terminate(),
	};
}
