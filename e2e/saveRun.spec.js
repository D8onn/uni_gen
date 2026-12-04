// Copy link, Save run, and Load run: a saved run comes back at its tick with its settings, paused, and a wrong file changes nothing.
import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { aimAt, field, inspector, openApp, readNumber, readTick, stats } from "./helpers.js";

const button = (page, name) => page.getByRole("button", { name, exact: true });
const fileInput = (page) => page.locator("input[type=file]");

test("Save run downloads the run, Load run restores it paused with its settings, and a wrong file changes nothing", async ({ page, context }) => {
	await context.grantPermissions(["clipboard-read", "clipboard-write"]);
	const errors = await openApp(page, "?seed=42&founders=300&producerPreset=evolving&dispersal=0.1&speed=10");
	for (let step = 0; step < 12; step++) await button(page, "Step").click();
	await expect.poll(() => readTick(page)).toBe(12);
	const organisms = await readNumber(stats(page), "Producers");
	const link = page.url();

	await button(page, "Copy link").click();
	await expect(button(page, "Copied")).toBeVisible();
	expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(link);

	const [download] = await Promise.all([page.waitForEvent("download"), button(page, "Save run").click()]);
	expect(download.suggestedFilename()).toBe("uni-gen-run-seed42-tick12.json");
	const text = await readFile(await download.path(), "utf8");
	expect(JSON.parse(text)).toMatchObject({ format: "uni_gen-run", version: 2, seed: 42, tick: 12 });

	await field(page, "Founders").fill("40");
	await button(page, "Apply").click(); // a different run, back at tick 0
	await expect.poll(() => readTick(page)).toBe(0);
	await expect(stats(page)).toContainText("Producers   40");

	await fileInput(page).setInputFiles({ name: "run.json", mimeType: "application/json", buffer: Buffer.from(text) });
	await expect.poll(() => readTick(page)).toBe(12);
	await expect(stats(page)).toContainText(`Producers   ${organisms}`);
	await expect(field(page, "Founders")).toHaveValue("300");
	await expect(button(page, "Play")).toBeVisible(); // paused
	await expect.poll(() => page.url()).toBe(link);

	for (const [name, edit, message] of [
		["other.json", (file) => ({ ...file, seed: 7 }), /saved for seed 7/],
		["future.json", (file) => ({ ...file, version: 3 }), /version 3/],
		["broken.json", () => "{ not json", /not valid JSON/],
	]) {
		const contents = typeof edit(JSON.parse(text)) === "string" ? edit() : JSON.stringify(edit(JSON.parse(text)));
		await fileInput(page).setInputFiles({ name, mimeType: "application/json", buffer: Buffer.from(contents) });
		await expect(page.getByRole("alert")).toContainText(message);
		expect(await readTick(page)).toBe(12);
		await expect(field(page, "Founders")).toHaveValue("300");
	}
	expect(errors).toEqual([]);
});

test("Load run keeps the inspector, a selected marker group and the hover tooltip working", async ({ page }) => {
	const errors = await openApp(page, "?seed=42&founders=300&producerPreset=evolving&dispersal=0.1&speed=10");
	const cellId = 4000;
	const tooltip = page.getByRole("tooltip");
	for (let step = 0; step < 12; step++) await button(page, "Step").click();
	await expect.poll(() => readTick(page)).toBe(12);
	const [download] = await Promise.all([page.waitForEvent("download"), button(page, "Save run").click()]);
	const text = await readFile(await download.path(), "utf8");
	const load = async () => {
		await fileInput(page).setInputFiles({ name: "run.json", mimeType: "application/json", buffer: Buffer.from(text) });
	};
	for (let step = 0; step < 5; step++) await button(page, "Step").click();
	await expect.poll(() => readTick(page)).toBe(17);

	// A selected cell shows the loaded run's tick.
	const { x, y } = await aimAt(page, cellId);
	await page.mouse.click(x, y);
	await expect(inspector(page)).toContainText(`Cell ${cellId}:`);
	await expect.poll(() => readNumber(inspector(page), "Tick")).toBe(17);
	await load();
	await expect.poll(() => readTick(page)).toBe(12);
	await expect.poll(() => readNumber(inspector(page), "Tick")).toBe(12);
	await expect(inspector(page)).toContainText(`Cell ${cellId}:`);

	// The tooltip describes the loaded run.
	await page.mouse.move(x + 2, y + 2);
	await expect(tooltip).toContainText(`Cell ${cellId}:`);
	await expect(tooltip).toContainText("Organisms");

	// A selected marker group follows the loaded run's markers or clears; either way the panel works and a marker can be clicked again.
	await page.mouse.click(10, 10);
	await expect(inspector(page)).toBeHidden();
	const marker = await page.evaluate(() => {
		const { markers, world } = globalThis.__e2e;
		const [mx, my, mz] = markers.instanceMatrix.array.slice(12, 15);
		const dot = (cell) => cell.center[0] * mx + cell.center[1] * my + cell.center[2] * mz;
		return world.cells.reduce((best, cell) => (dot(cell) > dot(best) ? cell : best)).id;
	});
	await aimAt(page, marker);
	const point = await page.evaluate(() => {
		const { camera, markers } = globalThis.__e2e;
		const projected = camera.position.clone().fromArray(markers.instanceMatrix.array, 12).project(camera);
		return { x: ((projected.x + 1) / 2) * innerWidth, y: ((1 - projected.y) / 2) * innerHeight };
	});
	await page.mouse.click(point.x, point.y);
	await expect(inspector(page)).toContainText("Marker:");
	await load();
	await expect.poll(() => readTick(page)).toBe(12);
	await expect.poll(() => inspector(page).innerText().catch(() => "")).toMatch(/Marker:|Cell \d+:|^$/);
	await page.mouse.click(point.x, point.y);
	await expect(inspector(page)).toContainText(/Marker:|Cell \d+:/);
	expect(errors).toEqual([]);
});
