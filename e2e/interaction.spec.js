// Hovering a cell, clicking an organism marker, and the inspector keeping a text selection while the simulation runs.
import { expect, test } from "@playwright/test";
import { aimAt, inspector, openApp, readNumber, stats } from "./helpers.js";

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

/** Stores the text node of the value in the inspector row with this label as `globalThis.__values[label]`; returns the value's text. */
const rowValue = (page, label) =>
	page.evaluate((label) => {
		const row = [...document.querySelectorAll("section div")].find((div) => div.children.length === 2 && div.firstChild.textContent === label);
		globalThis.__values ??= {};
		globalThis.__values[label] = row.lastChild.firstChild;
		return row.lastChild.textContent;
	}, label);

/** Selects from the start of `from`'s value text to the end of `to`'s with the DOM calls a mouse drag or double-click makes (boundaries inside text nodes). */
const selectValues = (page, from, to) =>
	page.evaluate(([from, to]) => {
		const [start, end] = [globalThis.__values[from], globalThis.__values[to]];
		getSelection().setBaseAndExtent(start, 0, end, end.data.length);
	}, [from, to]);

const readSelection = (page) => page.evaluate(() => ({ text: getSelection().toString(), collapsed: getSelection().isCollapsed }));

test("text selected in a value that changes every tick keeps its text, and the values go on once it is cleared", async ({ page }) => {
	await openApp(page, "?seed=42&founders=2000&speed=20");
	const { x, y } = await aimAt(page, 4000);
	await page.mouse.click(x, y);
	await expect(inspector(page)).toContainText("Cell 4000:");
	const ticks = () => readNumber(inspector(page), "Tick");
	const playedTicks = () => readNumber(stats(page), "Tick");

	await expect(inspector(page)).toContainText("Water"); // the worker's answer has arrived
	// The tick number alone, as a double-click selects it.
	const tick = await rowValue(page, "Tick");
	await rowValue(page, "Water");
	await selectValues(page, "Tick", "Tick");
	await page.getByRole("button", { name: "Play", exact: true }).click();
	const started = await playedTicks();
	await expect.poll(playedTicks).toBeGreaterThan(started + 5);
	expect(await readSelection(page), "the tick value is still selected").toEqual({ text: tick, collapsed: false });

	// A drag from the water stock through the tick, across values that change.
	await page.evaluate(() => getSelection().removeAllRanges());
	await expect.poll(async () => (await ticks()) > Number(tick)).toBe(true); // the values go on once the selection is cleared
	const dragged = await rowValue(page, "Tick");
	const water = await rowValue(page, "Water");
	await selectValues(page, "Water", "Tick");
	const held = (await readSelection(page)).text;
	expect(held).toContain(water);
	expect(held).toContain(dragged);
	const afterDrag = await playedTicks();
	await expect.poll(playedTicks).toBeGreaterThan(afterDrag + 5);
	expect(await readSelection(page), "the dragged text is intact, last value included").toEqual({ text: held, collapsed: false });

	// Clearing the selection lets the held values catch up while the run continues.
	await page.evaluate(() => getSelection().removeAllRanges());
	const cleared = await ticks();
	expect(cleared).toBeGreaterThan(Number(dragged));
	await expect.poll(ticks).toBeGreaterThan(cleared);
});

test("hiding the markers hides a selected group's patch, and showing them brings it back", async ({ page }) => {
	await openApp(page);
	const { x, y } = await aimAtMarker(page);
	await page.mouse.click(x, y);
	await expect(inspector(page)).toContainText("Marker: 100 organisms");
	const patchShown = () => page.evaluate(() => globalThis.__e2e.groupPatch.visible);
	expect(await patchShown()).toBe(true);
	await page.getByLabel("Organisms", { exact: false }).last().uncheck();
	expect(await patchShown()).toBe(false);
	await page.getByLabel("Organisms", { exact: false }).last().check();
	expect(await patchShown()).toBe(true);
});
