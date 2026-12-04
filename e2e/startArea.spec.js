// Drawing the start area on the globe with the real mouse, then applying it.
import { expect, test } from "@playwright/test";
import { aimAt, openApp, stats } from "./helpers.js";

const button = (page, name) => page.getByRole("button", { name, exact: true });
const cameraPosition = (page) => page.evaluate(() => globalThis.__e2e.camera.position.toArray());

test("a drag paints the start area without orbiting, and Apply writes it to the URL", async ({ page }) => {
	const errors = await openApp(page, "?seed=42&founders=20&speed=10"); // a cell holds at most 50 founders
	const land = await page.evaluate(() => globalThis.__e2e.world.cells.find((cell) => cell.biome !== "Water" && cell.biome !== "Lake").id);
	const status = page.getByText(/^(Random land|\d+ cells?, URL)/);
	await expect(status).toHaveText("Random land");

	const { x, y } = await aimAt(page, land);
	await page.getByLabel("Draw start area").check();
	await page.waitForTimeout(300);
	const before = await cameraPosition(page);
	await page.mouse.move(x, y);
	await page.mouse.down();
	await page.mouse.move(x + 30, y + 10, { steps: 6 });
	await page.mouse.up();
	await page.waitForTimeout(400); // damping would keep turning the globe after a real orbit
	expect(await cameraPosition(page), "the camera while drawing").toEqual(before);
	await expect(status).toHaveText(/^\d+ cells, URL \d+ chars/);
	const cells = Number((await status.innerText()).match(/^(\d+) cells/)[1]);
	expect(cells).toBeGreaterThan(1);

	await button(page, "Apply").click();
	await expect(stats(page)).toContainText("Producers   20");
	await expect.poll(() => decodeURIComponent(page.url())).toContain("start=cells:");
	await expect(status).toHaveText(new RegExp(`^${cells} cells`));

	await page.getByLabel("Draw start area").uncheck(); // with drawing off, the same drag orbits again
	const { x: x2, y: y2 } = await aimAt(page, land);
	await page.mouse.move(x2, y2);
	await page.mouse.down();
	await page.mouse.move(x2 + 60, y2, { steps: 6 });
	await page.mouse.up();
	expect(await cameraPosition(page)).not.toEqual(before);
	expect(errors).toEqual([]);
});
