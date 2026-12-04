// Real mouse clicks on the globe, the cell inspector, and the Escape rule.
import { expect, test } from "@playwright/test";
import { aimAt, field, inspector, openApp, readNumber, readTick, stats } from "./helpers.js";

const button = (page, name) => page.getByRole("button", { name, exact: true });
const cells = (page, pick) => page.evaluate(`(${pick})(globalThis.__e2e.world.cells)`);

/** Faces the cell, clicks its centre with the real mouse, and returns the title the inspector shows. */
async function clickCell(page, cellId) {
	const { x, y } = await aimAt(page, cellId);
	await page.mouse.click(x, y);
	await expect(inspector(page), `click on cell ${cellId}`).toContainText(`Cell ${cellId}:`);
}

test.describe("clicking cells", () => {
	test.setTimeout(180_000);

	test("selects all 12 pentagons, both poles, and a sample of other cells", async ({ page }) => {
		const errors = await openApp(page);
		const pentagons = await cells(page, (list) => list.filter((cell) => cell.neighbors.length === 5).map((cell) => cell.id));
		expect(pentagons).toHaveLength(12);
		const poles = await cells(page, (list) => {
			const byHeight = [...list].sort((a, b) => a.center[1] - b.center[1]);
			return [byHeight[0].id, byHeight.at(-1).id];
		});
		const count = await page.evaluate(() => globalThis.__e2e.world.cells.length);
		const sample = Array.from({ length: 40 }, (_, index) => Math.floor(((index + 0.5) * count) / 40));

		for (const cellId of new Set([...pentagons, ...poles, ...sample])) await clickCell(page, cellId);
		expect(errors).toEqual([]);
	});

	test("a press that moves more than 4 pixels is a drag and selects nothing", async ({ page }) => {
		await openApp(page);
		const { x, y } = await aimAt(page, 3000);
		const dragBy = async (dx) => {
			await page.mouse.move(x, y);
			await page.mouse.down();
			await page.mouse.move(x + dx, y, { steps: 3 });
			await page.mouse.up();
		};

		await dragBy(60);
		await page.waitForTimeout(200);
		await expect(inspector(page)).toBeHidden();

		const back = await aimAt(page, 3000);
		await page.mouse.move(back.x, back.y);
		await page.mouse.down();
		await page.mouse.move(back.x + 5, back.y);
		await page.mouse.up();
		await page.waitForTimeout(200);
		await expect(inspector(page), "5 px is a drag").toBeHidden();

		const small = await aimAt(page, 3000);
		await page.mouse.move(small.x, small.y);
		await page.mouse.down();
		await page.mouse.move(small.x + 4, small.y);
		await page.mouse.up();
		await expect(inspector(page), "4 px is still a click").toContainText("Cell");
	});

	test("a drag leaves the selection as it was, and a click on empty space clears it", async ({ page }) => {
		await openApp(page);
		await clickCell(page, 3000);
		const { x, y } = await aimAt(page, 3000);
		await page.mouse.move(x, y);
		await page.mouse.down();
		await page.mouse.move(x + 40, y + 10, { steps: 4 });
		await page.mouse.up();
		await page.waitForTimeout(200);
		await expect(inspector(page)).toContainText("Cell 3000:");

		await page.mouse.click(10, 10); // the corner shows only the background
		await expect(inspector(page)).toBeHidden();
	});
});

test("the inspector follows the ticks", async ({ page }) => {
	const errors = await openApp(page, "?seed=42&founders=6000&speed=20");
	const occupied = await cells(page, (list) => list.filter((cell) => cell.biome !== "Water" && cell.biome !== "Lake").map((cell) => cell.id));
	let selected = null;
	for (const cellId of occupied.filter((_, index) => index % 7 === 0)) {
		await clickCell(page, cellId);
		if ((await readNumber(inspector(page), "Organisms:")) > 0) {
			selected = cellId;
			break;
		}
	}
	expect(selected, "a land cell that holds organisms").not.toBeNull();

	const ages = async () =>
		new Map(await page.evaluate(() => [...document.querySelectorAll("table tr")].slice(1).map((row) => [row.cells[0].textContent, Number(row.cells[1].textContent)])));
	await expect.poll(() => readNumber(inspector(page), "Tick")).toBe(0);
	const before = await ages();
	expect(before.size).toBeGreaterThan(0);

	await button(page, "Step").click();
	await expect.poll(() => readNumber(inspector(page), "Tick")).toBe(1);
	const after = await ages();
	const survivors = [...before].filter(([id]) => after.has(id));
	expect(survivors.length).toBeGreaterThan(0);
	for (const [id, age] of survivors) expect(after.get(id), `age of organism ${id}`).toBe(age + 1);

	await button(page, "Play").click();
	await expect.poll(() => readNumber(inspector(page), "Tick")).toBeGreaterThan(4);
	await button(page, "Pause").click();
	await expect(button(page, "Play")).toBeVisible();
	await expect.poll(async () => (await readNumber(inspector(page), "Tick")) === (await readTick(page))).toBe(true);

	await button(page, "Reset").click();
	await expect.poll(() => readNumber(inspector(page), "Tick")).toBe(0);
	await expect(inspector(page)).toContainText(`Cell ${selected}:`);
	expect(errors).toEqual([]);
});

test("Escape cancels an edit in a panel field and clears the selection anywhere else", async ({ page }) => {
	await openApp(page);
	await clickCell(page, 3000);

	await field(page, "Founders").focus();
	await page.keyboard.press("Escape");
	await expect(inspector(page)).toContainText("Cell 3000:");
	await field(page, "Producer preset").focus();
	await page.keyboard.press("Escape");
	await expect(inspector(page)).toContainText("Cell 3000:");

	await page.evaluate(() => document.activeElement.blur());
	await page.keyboard.press("Escape");
	await expect(inspector(page)).toBeHidden();

	await clickCell(page, 3000);
	await button(page, "Close").click();
	await expect(inspector(page)).toBeHidden();
	await clickCell(page, 3000);
	await button(page, "Step").focus();
	await page.keyboard.press("Escape");
	await expect(inspector(page)).toBeHidden();
	await expect(stats(page)).toContainText("Tick");
});
