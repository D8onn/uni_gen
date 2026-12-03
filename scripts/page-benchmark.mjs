// Times the page's handling of each snapshot (every listener, on the main thread) in headless Chromium, at growing populations:
// `node scripts/page-benchmark.mjs [repoRoot] [--founders 3600,12000,36000] [--view biome] [--seconds 8] [--reps 3]`.
// It builds the app of `repoRoot` (default: this checkout) into a temporary folder and serves it; Chromium is Playwright's, else E2E_CHROMIUM, else /usr/bin/chromium.
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const USAGE = "usage: node scripts/page-benchmark.mjs [repoRoot] [--founders 3600,12000,36000] [--view biome] [--seconds 8] [--reps 3]";
const options = { root: resolve(new URL("..", import.meta.url).pathname), founders: [3600, 12000, 36000], view: "biome", seconds: 8, reps: 3 };
const args = process.argv.slice(2);
try {
	for (let index = 0; index < args.length; index++) {
		const name = args[index];
		if (!name.startsWith("--")) {
			options.root = resolve(name);
			continue;
		}
		const value = args[++index];
		if (!["--founders", "--view", "--seconds", "--reps"].includes(name)) throw new RangeError(`Unknown option: ${name}.`);
		if (value === undefined || value.startsWith("--")) throw new RangeError(`${name} needs a value.`);
		if (name === "--founders") options.founders = value.split(",").map(Number);
		else if (name === "--view") options.view = value;
		else options[name.slice(2)] = Number(value);
	}
	if (!options.founders.every((founders) => Number.isInteger(founders) && founders >= 0)) throw new RangeError("--founders must be a comma-separated list of whole numbers.");
	if (![options.seconds, options.reps].every((number) => Number.isInteger(number) && number > 0)) throw new RangeError("--seconds and --reps must be positive integers.");
} catch (error) {
	console.error(`page-benchmark: ${error.message}\n${USAGE}`);
	process.exit(2);
}

const require = (path) => import(pathToFileURL(resolve(options.root, "node_modules", path)).href);
const { build, preview } = await require("vite/dist/node/index.js");
const { chromium } = await require("@playwright/test/index.mjs");
const executablePath = process.env.E2E_CHROMIUM || (existsSync(chromium.executablePath()) ? undefined : "/usr/bin/chromium");

const outDir = mkdtempSync(join(tmpdir(), "page-benchmark-"));
await build({ root: options.root, logLevel: "error", build: { outDir, emptyOutDir: true } });
const server = await preview({ root: options.root, logLevel: "error", build: { outDir }, preview: { port: 0, strictPort: false } });
const url = server.resolvedUrls.local[0];
const browser = await chromium.launch({ executablePath, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const median = (values) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];

try {
	console.log(`root ${options.root} · view ${options.view} · ${options.seconds} s of playback at 10 ticks/s · median of ${options.reps} runs`);
	console.log("founders  organisms (last)  snapshots  handler ms (median of medians)  p90 ms");
	for (const founders of options.founders) {
		const medians = [];
		const p90s = [];
		let organisms = 0;
		let snapshots = 0;
		for (let rep = 0; rep < options.reps; rep++) {
			const page = await browser.newPage({ viewport: { width: 1000, height: 700 } });
			// The handler time of every snapshot message: what the page's listeners cost on the main thread, not counting the browser's own copy of the message.
			await page.addInitScript(() => {
				const log = (globalThis.__snapshots = []);
				const { get, set } = Object.getOwnPropertyDescriptor(Worker.prototype, "onmessage");
				Object.defineProperty(Worker.prototype, "onmessage", {
					get,
					set(handler) {
						set.call(this, handler && function (event) {
							const start = performance.now();
							handler.call(this, event);
							if (event.data.type === "snapshot") log.push([performance.now() - start, event.data.summary.count]);
						});
					},
				});
			});
			await page.goto(`${url}?seed=42&founders=${founders}&species=evolving&speed=10`);
			await page.waitForFunction(() => !document.getElementById("loading") && document.querySelector("select"), null, { timeout: 120_000 });
			await page.locator("select").first().selectOption(options.view);
			await page.getByRole("button", { name: "Play", exact: true }).click();
			await page.waitForTimeout(options.seconds * 1000);
			const log = await page.evaluate(() => globalThis.__snapshots);
			const times = log.map(([ms]) => ms).sort((a, b) => a - b);
			medians.push(median(times));
			p90s.push(times[Math.floor(times.length * 0.9)]);
			organisms = log.at(-1)[1];
			snapshots = log.length;
			await page.close();
		}
		console.log(`${String(founders).padStart(8)}  ${String(organisms).padStart(16)}  ${String(snapshots).padStart(9)}  ${median(medians).toFixed(2).padStart(31)}  ${median(p90s).toFixed(2).padStart(6)}`);
	}
} finally {
	await browser.close();
	await server.close();
	rmSync(outDir, { recursive: true, force: true });
}
