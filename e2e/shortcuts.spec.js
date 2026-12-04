// Keyboard shortcuts: Space, '.', R and the number keys, where they are ignored, and how they sit with the start area's Shift-drag and the inspector's selection.
import { expect, test } from "@playwright/test";
import { CELL_VIEWS } from "../src/utility/planet/cellViews.js";
import { aimAt, inspector, openApp, readTick, stats } from "./helpers.js";

const button = (page, name) => page.getByRole("button", { name, exact: true });
const viewSelect = (page) => page.locator("select", { has: page.locator("option[value=biome]") });
const cameraPosition = (page) => page.evaluate(() => globalThis.__e2e.camera.position.toArray());

test("Space plays and pauses without scrolling, '.' steps and R resets", async ({ page }) => {
	const errors = await openApp(page, "?seed=42&founders=300&speed=50");
	await page.evaluate(() => {
		globalThis.__spaces = [];
		window.addEventListener("keydown", (event) => event.key === " " && globalThis.__spaces.push(event.defaultPrevented));
	});

	await page.keyboard.press(" ");
	await expect(button(page, "Pause")).toBeVisible();
	await expect.poll(() => readTick(page)).toBeGreaterThan(3);
	await page.keyboard.press(" ");
	await expect(button(page, "Play")).toBeVisible();
	await page.waitForTimeout(300);
	const paused = await readTick(page);
	await page.waitForTimeout(500);
	expect(await readTick(page)).toBe(paused);
	expect(await page.evaluate(() => globalThis.__spaces), "Space does not scroll the page").toEqual([true, true]);

	await page.keyboard.press(".");
	await expect.poll(() => readTick(page)).toBe(paused + 1);
	await page.keyboard.press(".");
	await expect.poll(() => readTick(page)).toBe(paused + 2);

	await page.keyboard.press("r");
	await expect.poll(() => readTick(page)).toBe(0);
	await expect(button(page, "Play")).toBeVisible();
	expect(errors).toEqual([]);
});

test("the number keys switch the view in the select's order, and the legend follows", async ({ page }) => {
	const errors = await openApp(page);
	for (const [index, { id }] of CELL_VIEWS.slice(0, 9).entries()) {
		await page.keyboard.press(String(index + 1));
		await expect(viewSelect(page), `key ${index + 1}`).toHaveValue(id);
	}
	await page.keyboard.press("1");
	await expect(viewSelect(page)).toHaveValue("biome");
	await page.keyboard.press("0"); // no view
	await expect(viewSelect(page)).toHaveValue("biome");
	expect(errors).toEqual([]);
});

test("the keys are ignored while a field has focus and with Ctrl, Alt or Meta held", async ({ page }) => {
	await openApp(page);
	await page.keyboard.press(".");
	await expect.poll(() => readTick(page)).toBe(1);

	await page.getByRole("spinbutton", { name: "Dispersal", exact: true }).focus();
	await page.keyboard.type(" r.2");
	await page.getByRole("combobox", { name: "Producer preset", exact: true }).focus();
	await page.keyboard.type("r. 3");
	await page.waitForTimeout(300);
	expect(await readTick(page), "no step or reset from a field").toBe(1);
	await expect(button(page, "Play")).toBeVisible();
	await expect(viewSelect(page)).toHaveValue("biome");

	await page.evaluate(() => document.activeElement.blur());
	for (const modifier of ["Control", "Alt", "Meta"]) {
		await page.keyboard.press(`${modifier}+.`);
		await page.keyboard.press(`${modifier}+r`);
		await page.keyboard.press(`${modifier}+2`);
		await page.keyboard.press(`${modifier}+Space`);
	}
	await page.waitForTimeout(300);
	expect(await readTick(page), "no step or reset with a modifier").toBe(1);
	await expect(button(page, "Play")).toBeVisible();
	await expect(viewSelect(page)).toHaveValue("biome");
});

test("Space on a focused button presses that button, once, and does not also toggle the run", async ({ page }) => {
	await openApp(page);
	await button(page, "Step").focus();
	await page.keyboard.press(" ");
	await expect.poll(() => readTick(page)).toBe(1);
	await page.waitForTimeout(500);
	expect(await readTick(page), "Step was pressed, Play was not").toBe(1);
	await expect(button(page, "Play")).toBeVisible();

	await button(page, "Play").click(); // the mouse leaves focus on the button
	await expect(button(page, "Pause")).toBeVisible();
	await page.keyboard.press(" ");
	await expect(button(page, "Play"), "one toggle, not two").toBeVisible();
	await page.waitForTimeout(300);
	const paused = await readTick(page);
	await page.keyboard.press("."); // the other keys still work from a button
	await expect.poll(() => readTick(page)).toBe(paused + 1);
});

test("a held Shift (an erase drag) keeps Space and R from firing, and the Shift-drag still erases", async ({ page }) => {
	await openApp(page, "?seed=42&founders=20&speed=10");
	await page.keyboard.press(".");
	await expect.poll(() => readTick(page)).toBe(1);
	const land = await page.evaluate(() => globalThis.__e2e.world.cells.find((cell) => cell.biome !== "Water" && cell.biome !== "Lake").id);
	const { x, y } = await aimAt(page, land);
	const status = page.getByText(/^(Random land|\d+ cells?, URL)/);
	await page.getByLabel("Draw start area").check();
	await page.mouse.move(x, y);
	await page.mouse.down();
	await page.mouse.move(x + 20, y + 5, { steps: 4 });
	await page.mouse.up();
	await expect(status).toHaveText(/^\d+ cells?, URL/);

	await page.waitForTimeout(300); // damping would keep turning the globe after a real orbit
	const before = await cameraPosition(page);
	await page.keyboard.down("Shift");
	await page.mouse.move(x, y);
	await page.mouse.down();
	await page.keyboard.press("R");
	await page.keyboard.press(" ");
	await page.mouse.move(x + 20, y + 5, { steps: 4 });
	await page.mouse.up();
	await page.keyboard.up("Shift");
	await expect(status, "the Shift-drag erased the area").toHaveText("Random land");
	await page.waitForTimeout(300);
	expect(await readTick(page), "no reset").toBe(1);
	await expect(button(page, "Play"), "no toggle").toBeVisible();
	expect(await cameraPosition(page), "the Shift-drag did not orbit").toEqual(before);
});

test("Space with text held in the inspector toggles the run and leaves the selection alone", async ({ page }) => {
	await openApp(page, "?seed=42&founders=300&speed=20");
	const { x, y } = await aimAt(page, 3000);
	await page.mouse.click(x, y);
	await expect(inspector(page)).toContainText("Cell 3000:");
	const held = await page.evaluate(() => {
		const row = [...document.querySelectorAll("section div")].find((div) => div.children.length === 2 && div.firstChild.textContent === "Biome");
		getSelection().selectAllChildren(row.lastChild);
		return getSelection().toString();
	});
	expect(held).not.toBe("");
	await page.keyboard.press(" ");
	await expect(button(page, "Pause")).toBeVisible();
	await expect.poll(() => readTick(page)).toBeGreaterThan(2);
	expect(await page.evaluate(() => getSelection().toString()), "the selection is held").toBe(held);
	await page.keyboard.press(" ");
	await expect(button(page, "Play")).toBeVisible();
	await expect(inspector(page)).toContainText("Cell 3000:");
	await expect(stats(page)).toContainText("Tick");
});
