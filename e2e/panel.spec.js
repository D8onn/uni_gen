// The simulation panel: loading, playback buttons, Apply and Reset, the URL round trips, and the views with their legends.
import { expect, test } from "@playwright/test";
import { CELL_VIEWS, getViewLegend } from "../src/utility/planet/cellViews.js";
import { aimAt, field, inspector, openApp, readNumber, readTick, stats } from "./helpers.js";

const button = (page, name) => page.getByRole("button", { name, exact: true });
const panel = (page) => page.locator("section", { has: page.getByText("Simulation", { exact: true }) });

test("the app loads without console errors", async ({ page }) => {
	const errors = await openApp(page);
	await expect(stats(page)).toContainText("Producers   300");
	await expect(page.locator("canvas[data-engine]")).toBeVisible(); // the globe; the history charts are canvases too
	await page.waitForTimeout(500);
	expect(errors).toEqual([]);
});

test("Play and Pause start and stop the ticks, and Step advances one", async ({ page }) => {
	const errors = await openApp(page, "?seed=42&founders=300&speed=50");
	expect(await readTick(page)).toBe(0);

	await button(page, "Play").click();
	await expect(button(page, "Pause")).toBeVisible();
	await expect.poll(() => readTick(page)).toBeGreaterThan(3);
	await button(page, "Pause").click();
	await expect(button(page, "Play")).toBeVisible();
	await page.waitForTimeout(300); // let the worker's last snapshot arrive
	const paused = await readTick(page);
	await page.waitForTimeout(600);
	expect(await readTick(page)).toBe(paused);

	await button(page, "Step").click();
	await expect.poll(() => readTick(page)).toBe(paused + 1);
	await button(page, "Step").click();
	await expect.poll(() => readTick(page)).toBe(paused + 2);
	expect(errors).toEqual([]);
});

test("Reset returns to tick 0 and discards unapplied edits", async ({ page }) => {
	await openApp(page);
	await button(page, "Step").click();
	await button(page, "Step").click();
	await expect.poll(() => readTick(page)).toBe(2);
	await field(page, "Founders").fill("5");
	await button(page, "Reset").click();
	await expect.poll(() => readTick(page)).toBe(0);
	await expect(field(page, "Founders")).toHaveValue("300");
	await expect(stats(page)).toContainText("Producers   300");
});

test("Apply restarts with the entered settings and writes them to the URL", async ({ page }) => {
	const errors = await openApp(page, "?seed=42&founders=300&producerPreset=evolving&dispersal=0.1&speed=10");
	await button(page, "Step").click();
	await expect.poll(() => readTick(page)).toBe(1);

	await field(page, "Founders").fill("40");
	await field(page, "Producer preset").selectOption("neutral");
	await field(page, "Dispersal").fill("0.25");
	await field(page, "Ticks/sec").fill("20");
	await button(page, "Apply").click();
	await expect.poll(() => readTick(page)).toBe(0);
	await expect(stats(page)).toContainText("Producers   40");
	await expect.poll(() => new URL(page.url()).searchParams.toString()).toBe("seed=42&founders=40&producerPreset=neutral&dispersal=0.25&speed=20");
	expect(errors).toEqual([]);
});

test("consumers: the panel shows the count, Apply writes consumers to the URL only when above 0", async ({ page }) => {
	const errors = await openApp(page, "?seed=42&founders=300&consumers=30&consumerGrazing=0.05&speed=10");
	await expect(field(page, "Consumers")).toHaveValue("30");
	await expect(stats(page)).toContainText("Consumers   30");
	await page.getByText("Advanced", { exact: true }).click();
	await expect(field(page, "Grazing")).toHaveValue("0.05");
	await expect(field(page, "Upkeep")).toHaveValue("0.005");
	await button(page, "Step").click();
	await expect.poll(() => readTick(page)).toBe(1);

	await field(page, "Consumers").fill("0");
	await button(page, "Apply").click();
	await expect.poll(() => new URL(page.url()).searchParams.get("consumers")).toBe(null);
	expect(new URL(page.url()).searchParams.get("consumerGrazing")).toBe("0.05");
	await expect(stats(page)).toContainText("Producers   300");
	await expect(stats(page)).not.toContainText("Consumers");

	await field(page, "Consumers").fill("25");
	await button(page, "Apply").click();
	await expect.poll(() => new URL(page.url()).searchParams.get("consumers")).toBe("25");
	await expect(stats(page)).toContainText("Consumers   25");
	await expect(field(page, "Consumers")).toHaveValue("25");

	await field(page, "Consumers").fill("-1");
	await button(page, "Apply").click();
	await expect(page.getByRole("alert")).toContainText("consumers must be an integer");
	expect(errors).toEqual([]);
});

test("an old link with species= loads as the producer preset, and the page writes producerPreset in its place at the first snapshot", async ({ page }) => {
	const errors = await openApp(page, "?seed=42&founders=40&species=neutral&dispersal=0.25&speed=20");
	await expect(field(page, "Producer preset")).toHaveValue("neutral");
	await expect(field(page, "Founders")).toHaveValue("40");
	await expect.poll(() => new URL(page.url()).searchParams.toString()).toBe("seed=42&founders=40&producerPreset=neutral&dispersal=0.25&speed=20");
	expect(errors).toEqual([]);
});

test("Apply shows an error for an invalid value and changes nothing", async ({ page }) => {
	await openApp(page);
	const before = page.url();
	await field(page, "Founders").fill("-3");
	await button(page, "Apply").click();
	await expect(page.getByRole("alert")).not.toBeEmpty();
	await expect(stats(page)).toContainText("Producers   300");
	expect(page.url()).toBe(before);
});

test("settings in the URL appear in the panel, and a new seed reloads the page", async ({ page }) => {
	const errors = await openApp(page, "?seed=7&founders=123&producerPreset=neutral&dispersal=0.2&speed=25&stop=tick&stopAt=50");
	await expect(field(page, "Seed")).toHaveValue("7");
	await expect(field(page, "Founders")).toHaveValue("123");
	await expect(field(page, "Producer preset")).toHaveValue("neutral");
	await expect(field(page, "Dispersal")).toHaveValue("0.2");
	await expect(field(page, "Ticks/sec")).toHaveValue("25");
	await expect(page.getByRole("combobox", { name: "Stop when" })).toHaveValue("tick");
	await expect(stats(page)).toContainText("Producers   123");

	await field(page, "Seed").fill("8");
	await Promise.all([page.waitForURL(/seed=8/), button(page, "Apply").click()]);
	await page.waitForFunction(() => globalThis.__e2e && !document.getElementById("loading"), null, { timeout: 60_000 });
	expect(new URL(page.url()).searchParams.get("founders")).toBe("123");
	await expect(field(page, "Seed")).toHaveValue("8");
	await expect(field(page, "Founders")).toHaveValue("123");
	expect(errors).toEqual([]);
});

test("every view shows its legend and repaints the globe", async ({ page }) => {
	const errors = await openApp(page, "?seed=42&founders=2000");
	const view = page.getByRole("combobox", { name: "View", exact: true });
	await expect(view.locator("option")).toHaveText(CELL_VIEWS.map(({ label }) => label));
	await button(page, "Step").click();
	await expect.poll(() => readTick(page)).toBe(1);
	await page.waitForTimeout(300);

	const globe = { x: 250, y: 150, width: 500, height: 400 }; // clear of the panels
	const shots = new Map();
	for (const { id, label } of CELL_VIEWS) {
		await view.selectOption(id);
		const legend = getViewLegend(id);
		// The legend is a plain div, so look in the panel's divs that hold no select (the view's own option is in the select's).
		const inLegend = (text) => panel(page).locator("div:not(:has(select))").getByText(text, { exact: true }).first();
		await expect(inLegend(legend.stops ? `${legend.title} (unitless)` : legend.title), `${label}: title`).toBeVisible();
		for (const text of [legend.note, legend.low, legend.high, ...(legend.swatches ?? []).map((swatch) => swatch.label)].filter(Boolean)) {
			await expect(inLegend(text), `${label}: ${text}`).toBeVisible();
		}
		await page.waitForTimeout(300); // markers glide for a moment after a snapshot
		shots.set(id, (await page.screenshot({ clip: globe })).toString("base64"));
	}
	expect(new Set(shots.values()).size, "every view paints the globe differently").toBe(CELL_VIEWS.length);
	expect(errors).toEqual([]);
});

test("the species list switches the views and markers, and the inspector lists both species", async ({ page }) => {
	const errors = await openApp(page, "?seed=42&founders=3000&consumers=250&consumerGrazing=0.05&speed=10");
	const species = page.getByRole("combobox", { name: "Species" });
	await expect(species.locator("option")).toHaveText(["Producers", "Consumers"]);
	await page.getByRole("combobox", { name: "View", exact: true }).selectOption("density");
	await expect(panel(page)).toContainText("30 × 100");
	const globe = { x: 250, y: 150, width: 500, height: 400 }; // clear of the panels
	const shot = async () => {
		await page.waitForTimeout(600); // markers glide for a moment
		return (await page.screenshot({ clip: globe })).toString("base64");
	};
	const producers = await shot();

	await species.selectOption("consumer");
	await expect(panel(page)).toContainText("3 × 100");
	expect(await shot()).not.toBe(producers);
	await page.getByRole("combobox", { name: "View", exact: true }).selectOption("temperatureOptimum");
	await expect(panel(page)).toContainText("Consumers have no inherited traits");

	// A cell that holds consumers, read from a marker, which stands on an occupied cell.
	const cellId = await page.evaluate(async () => {
		const { markers, world } = globalThis.__e2e;
		const matrix = markers.matrixWorld.clone();
		markers.getMatrixAt(0, matrix);
		const [x, y, z] = matrix.elements.slice(12, 15);
		const length = Math.hypot(x, y, z);
		const toward = ({ center }) => (center[0] * x + center[1] * y + center[2] * z) / length;
		return world.cells.reduce((best, cell) => (toward(cell) > toward(best) ? cell : best)).id;
	});
	await page.getByLabel("Organisms", { exact: false }).last().uncheck(); // a marker would take the click
	const { x, y } = await aimAt(page, cellId);
	await page.mouse.click(x, y);
	await expect(inspector(page)).toContainText(`Cell ${cellId}:`);
	await expect.poll(() => readNumber(inspector(page), "Consumers:")).toBeGreaterThan(0);
	expect(await readNumber(inspector(page), "Producers:")).not.toBeNull();
	await expect(inspector(page).getByRole("columnheader", { name: "energy" })).toBeVisible();

	await species.selectOption("producer");
	await expect(panel(page)).toContainText("30 × 100");
	expect(errors).toEqual([]);
});
