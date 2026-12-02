// Copy link, Save run, and Load run: a saved run comes back at its tick with its settings, paused, and a wrong file changes nothing.
import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { field, openApp, readNumber, readTick, stats } from "./helpers.js";

const button = (page, name) => page.getByRole("button", { name, exact: true });
const fileInput = (page) => page.locator("input[type=file]");

test("Save run downloads the run, Load run restores it paused with its settings, and a wrong file changes nothing", async ({ page, context }) => {
	await context.grantPermissions(["clipboard-read", "clipboard-write"]);
	const errors = await openApp(page, "?seed=42&founders=300&species=evolving&dispersal=0.1&speed=10");
	for (let step = 0; step < 12; step++) await button(page, "Step").click();
	await expect.poll(() => readTick(page)).toBe(12);
	const organisms = await readNumber(stats(page), "Organisms");
	const link = page.url();

	await button(page, "Copy link").click();
	await expect(button(page, "Copied")).toBeVisible();
	expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(link);

	const [download] = await Promise.all([page.waitForEvent("download"), button(page, "Save run").click()]);
	expect(download.suggestedFilename()).toBe("uni-gen-run-seed42-tick12.json");
	const text = await readFile(await download.path(), "utf8");
	expect(JSON.parse(text)).toMatchObject({ format: "uni_gen-run", version: 1, seed: 42, tick: 12 });

	await field(page, "Founders").fill("40");
	await button(page, "Apply").click(); // a different run, back at tick 0
	await expect.poll(() => readTick(page)).toBe(0);
	await expect(stats(page)).toContainText("Organisms   40");

	await fileInput(page).setInputFiles({ name: "run.json", mimeType: "application/json", buffer: Buffer.from(text) });
	await expect.poll(() => readTick(page)).toBe(12);
	await expect(stats(page)).toContainText(`Organisms   ${organisms}`);
	await expect(field(page, "Founders")).toHaveValue("300");
	await expect(button(page, "Play")).toBeVisible(); // paused
	await expect.poll(() => page.url()).toBe(link);

	for (const [name, edit, message] of [
		["other.json", (file) => ({ ...file, seed: 7 }), /saved for seed 7/],
		["future.json", (file) => ({ ...file, version: 2 }), /version 2/],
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
