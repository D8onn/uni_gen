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
	for (const label of ["Producers", "Consumers", "Temperature", "Moisture", "Light"]) await expect(tooltip(page)).toContainText(label);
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
	await expect(inspector(page)).toContainText("Marker: 100 producers");
	await expect(inspector(page)).toContainText("Patch");

	await page.getByLabel("Organisms", { exact: false }).last().uncheck(); // hides the markers
	await page.mouse.click(x, y);
	await expect(inspector(page)).toContainText(/Cell \d+:/);
	await page.getByLabel("Organisms", { exact: false }).last().check();
	await page.mouse.click(x, y);
	await expect(inspector(page)).toContainText("Marker: 100 producers");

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
	await rowValue(page, "Tick"); // the nodes are the same ones, but the run is going, so take the text from the selection itself
	await rowValue(page, "Water");
	await selectValues(page, "Water", "Tick");
	const held = (await readSelection(page)).text;
	expect(held).toMatch(/of[\s\S]*Tick\s+\d+$/); // from the water stock through the tick's value
	const afterDrag = await playedTicks();
	await expect.poll(playedTicks).toBeGreaterThan(afterDrag + 5);
	expect(await readSelection(page), "the dragged text is intact, last value included").toEqual({ text: held, collapsed: false });

	// Clearing the selection lets the held values catch up while the run continues.
	await page.evaluate(() => getSelection().removeAllRanges());
	const dragged = Number(held.match(/(\d+)$/)[1]);
	await expect.poll(ticks).toBeGreaterThan(dragged);
	const cleared = await ticks();
	await expect.poll(ticks).toBeGreaterThan(cleared);
});

/** Opens a running game, selects cell 4000 and the tick value in its panel, and checks the tick stays held over a few ticks. Returns the page's helpers and the held text. */
async function holdTick(page) {
	await openApp(page, "?seed=42&founders=2000&speed=20");
	const at = await aimAt(page, 4000);
	await page.mouse.click(at.x, at.y);
	await expect(inspector(page)).toContainText("Water"); // the worker's answer has arrived
	const tick = await rowValue(page, "Tick");
	await selectValues(page, "Tick", "Tick");
	await page.getByRole("button", { name: "Play", exact: true }).click();
	const played = () => readNumber(stats(page), "Tick");
	const started = await played();
	await expect.poll(played).toBeGreaterThan(started + 5);
	expect(await readSelection(page), "the tick value is held").toEqual({ text: tick, collapsed: false });
	expect(await readNumber(inspector(page), "Tick"), "and shows its old text").toBe(Number(tick));
	return { at, tick: Number(tick) };
}

test("a press on the globe releases a held selection: an orbit drag, a click on the selected cell, a click on another cell", async ({ page }) => {
	const { at, tick } = await holdTick(page);
	const ticks = () => readNumber(inspector(page), "Tick");
	const released = async (label) => {
		expect(await readSelection(page), `${label}: the selection is gone`).toEqual({ text: "", collapsed: true });
		await expect.poll(ticks, `${label}: the tick updates again`).toBeGreaterThan(tick);
	};

	await page.mouse.move(at.x, at.y);
	await page.mouse.down();
	await page.mouse.move(at.x + 80, at.y + 20, { steps: 5 });
	await page.mouse.up();
	await released("orbit drag");

	// The same again for a click on the selected cell and on another one.
	for (const [label, cellId] of [["click on the selected cell", 4000], ["click on another cell", 4100]]) {
		const target = await aimAt(page, cellId);
		await rowValue(page, "Tick");
		await selectValues(page, "Tick", "Tick");
		const held = Number((await readSelection(page)).text);
		await expect.poll(() => readNumber(stats(page), "Tick")).toBeGreaterThan(held + 5);
		expect(await ticks(), `${label}: held before the click`).toBe(held);
		await page.mouse.click(target.x, target.y);
		expect(await readSelection(page), `${label}: the selection is gone`).toEqual({ text: "", collapsed: true });
		await expect.poll(ticks, `${label}: the tick updates again`).toBeGreaterThan(held);
	}
});

test("Close and Escape release a held selection", async ({ page }) => {
	const { at } = await holdTick(page);
	await page.getByRole("button", { name: "Close" }).click();
	await expect(inspector(page)).toBeHidden();
	expect(await readSelection(page), "Close: the selection is gone").toEqual({ text: "", collapsed: true });

	await page.mouse.click(at.x, at.y);
	await expect(inspector(page)).toContainText("Water");
	await rowValue(page, "Tick");
	await selectValues(page, "Tick", "Tick");
	expect((await readSelection(page)).collapsed).toBe(false);
	await page.keyboard.press("Escape");
	await expect(inspector(page)).toBeHidden();
	expect(await readSelection(page), "Escape: the selection is gone").toEqual({ text: "", collapsed: true });
});

test("collapsing the inspector releases a held selection", async ({ page }) => {
	const { tick } = await holdTick(page);
	await page.getByRole("button", { name: "Inspector details", exact: true }).click();
	await expect(page.getByRole("button", { name: "Inspector details", exact: true })).toHaveAttribute("aria-expanded", "false");
	expect(await readSelection(page), "collapsing: the selection is gone").toEqual({ text: "", collapsed: true });
	await page.getByRole("button", { name: "Inspector details", exact: true }).click();
	await expect.poll(() => readNumber(inspector(page), "Tick"), "the tick updates again").toBeGreaterThan(tick);
});

test("hiding the markers hides a selected group's patch, and showing them brings it back", async ({ page }) => {
	await openApp(page);
	const { x, y } = await aimAtMarker(page);
	await page.mouse.click(x, y);
	await expect(inspector(page)).toContainText("Marker: 100 producers");
	const patchShown = () => page.evaluate(() => globalThis.__e2e.groupPatch.visible);
	expect(await patchShown()).toBe(true);
	await page.getByLabel("Organisms", { exact: false }).last().uncheck();
	expect(await patchShown()).toBe(false);
	await page.getByLabel("Organisms", { exact: false }).last().check();
	expect(await patchShown()).toBe(true);
});

test("hover and click name the same cell on the same pixel, from the middle of the disc out to its edge", async ({ page }) => {
	const errors = await openApp(page);
	await page.getByLabel("Organisms", { exact: false }).last().uncheck(); // a marker would take the click
	const frames = () => page.evaluate(async () => { for (let count = 0; count < 2; count++) await new Promise(requestAnimationFrame); });
	const hoverCell = async () => (await page.evaluate(() => {
		const box = document.querySelector("[role=tooltip]");
		return box.style.display === "none" ? null : box.textContent;
	}))?.match(/Cell (\d+):/)[1] ?? null;
	const clickCell = async () => (await inspector(page).isVisible() ? (await inspector(page).innerText()).match(/Cell (\d+):/)[1] : null);
	let compared = 0;
	let onLand = 0;
	// A mid-latitude cell and one near a pole; the disc's radius in pixels is what the camera sees of the globe at that distance.
	for (const cellId of [4000, 150]) {
		await aimAt(page, cellId);
		const { cx, cy, edge } = await page.evaluate(() => {
			const { camera, world } = globalThis.__e2e;
			const distance = camera.position.length();
			const edge = (Math.tan(Math.asin(world.radius / distance)) / Math.tan((camera.fov * Math.PI) / 360)) * (innerHeight / 2);
			return { cx: innerWidth / 2, cy: innerHeight / 2, edge };
		});
		for (const share of [0, 0.5, 0.8, 0.9, 0.95, 0.98]) {
			for (const angle of [0.4, 2.7, 4.9]) {
				const [x, y] = [cx + Math.cos(angle) * edge * share, cy + Math.sin(angle) * edge * share];
				await page.mouse.click(10, 10); // clears the selection, so its panel cannot cover the pixel and hide the tooltip
				await page.mouse.move(x - 3, y - 3); // a move to the pixel, from beside it
				await page.mouse.move(x, y);
				await frames();
				const hovered = await hoverCell();
				await page.mouse.click(x, y);
				await frames();
				const clicked = await clickCell();
				expect(hovered, `at (${Math.round(x)}, ${Math.round(y)}), ${share} of the way to the edge around cell ${cellId}`).toBe(clicked);
				compared++;
				if (clicked !== null) onLand++;
			}
		}
	}
	expect(onLand, "the samples hit the globe").toBeGreaterThan(compared * 0.8);
	expect(errors).toEqual([]);
});
