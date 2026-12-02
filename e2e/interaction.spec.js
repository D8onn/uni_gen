// Hovering a cell, clicking an organism marker, and the inspector keeping a text selection while the simulation runs.
import { expect, test } from "@playwright/test";
import { aimAt, inspector, openApp, readNumber } from "./helpers.js";

const tooltip = (page) => page.getByRole("tooltip");
const anchor = (page) => page.locator("[data-hover-anchor]");
const near = (actual, expected) => Math.abs(actual - expected) <= 1.5;

/** Faces the first marker and returns where it is on screen. */
async function aimAtMarker(page) {
	const cellId = await page.evaluate(() => {
		const { markers, world } = globalThis.__e2e;
		const [x, y, z] = markers.instanceMatrix.array.slice(12, 15);
		const dot = (cell) => cell.center[0] * x + cell.center[1] * y + cell.center[2] * z;
		return world.cells.reduce((best, cell) => (dot(cell) > dot(best) ? cell : best)).id;
	});
	await aimAt(page, cellId);
	return page.evaluate(() => {
		const { camera, markers } = globalThis.__e2e;
		const point = camera.position.clone().fromArray(markers.instanceMatrix.array, 12).project(camera);
		return { x: ((point.x + 1) / 2) * innerWidth, y: ((1 - point.y) / 2) * innerHeight };
	});
}

test("hovering shows a tooltip joined to the cell's centre, and it hides while orbiting or drawing", async ({ page }) => {
	const errors = await openApp(page);
	const cellId = 4000;
	const { x, y } = await aimAt(page, cellId);
	await page.mouse.move(x + 2, y + 2);
	await expect(tooltip(page)).toContainText(`Cell ${cellId}:`);
	for (const label of ["Organisms", "Temperature", "Moisture", "Light"]) await expect(tooltip(page)).toContainText(label);
	await expect.poll(async () => near(Number(await anchor(page).getAttribute("cx")), x) && near(Number(await anchor(page).getAttribute("cy")), y)).toBe(true);

	await page.mouse.down();
	await page.mouse.move(x + 60, y + 10, { steps: 4 });
	await expect(tooltip(page), "while orbiting").toBeHidden();
	await page.mouse.up();
	const settled = await aimAt(page, cellId); // ends the glide that follows a drag; the camera moved, so the tooltip stays hidden
	await expect(tooltip(page), "released, but the pointer has not moved").toBeHidden();
	await page.mouse.move(settled.x + 2, settled.y + 2);
	await expect(tooltip(page)).toContainText(`Cell ${cellId}:`);

	await page.getByLabel("Draw start area").check();
	await page.mouse.move(settled.x + 4, settled.y + 3);
	await expect(tooltip(page), "while drawing").toBeHidden();
	expect(errors).toEqual([]);
});

test("a marker click shows its group, a hidden marker is not clickable, and terrain clicks still select cells", async ({ page }) => {
	const errors = await openApp(page); // 300 founders: 3 markers of 100
	const { x, y } = await aimAtMarker(page);
	await page.mouse.click(x, y);
	await expect(inspector(page)).toContainText("Marker: 100 organisms");
	await expect(inspector(page)).toContainText("Patch");

	await page.getByLabel("Organisms", { exact: false }).last().uncheck(); // hides the markers
	await page.mouse.click(x, y);
	await expect(inspector(page)).toContainText(/Cell \d+:/);
	await page.getByLabel("Organisms", { exact: false }).last().check();
	await page.mouse.click(x, y);
	await expect(inspector(page)).toContainText("Marker: 100 organisms");

	await page.mouse.click(10, 10); // empty space clears it
	await expect(inspector(page)).toBeHidden();
	expect(errors).toEqual([]);
});

test("a text selection in the inspector survives the ticks while the values update", async ({ page }) => {
	await openApp(page, "?seed=42&founders=2000&speed=20");
	const { x, y } = await aimAt(page, 4000);
	await page.mouse.click(x, y);
	await expect(inspector(page)).toContainText("Cell 4000:");
	const tickRow = inspector(page).locator("div", { has: page.getByText("Tick", { exact: true }) }).last();
	await tickRow.evaluate((row) => {
		globalThis.__row = row;
		getSelection().selectAllChildren(row);
	});
	const before = await readNumber(inspector(page), "Tick");

	await page.getByRole("button", { name: "Play", exact: true }).click();
	await expect.poll(() => readNumber(inspector(page), "Tick")).toBeGreaterThan(before + 5);
	const selection = await page.evaluate(() => ({ text: getSelection().toString(), collapsed: getSelection().isCollapsed, kept: globalThis.__row.isConnected && getSelection().anchorNode === globalThis.__row }));
	expect(selection.kept && !selection.collapsed, "the selection is still on the row").toBe(true);
	expect(selection.text).toMatch(/^Tick\s*\d+$/);
});
