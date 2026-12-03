// Touch: a tap selects a cell, a drag or pinch orbits or zooms without selecting, and the hover tooltip never sticks. Multi-touch goes through CDP's Input.dispatchTouchEvent.
import { expect, test } from "@playwright/test";
import { aimAt, inspector, openApp } from "./helpers.js";

test.use({ hasTouch: true });

const tooltip = (page) => page.getByRole("tooltip");
const camera = (page) => page.evaluate(() => globalThis.__e2e.camera.position.toArray());
const distance = (position) => Math.hypot(...position);
const moved = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** Sends a touch event for `points` (`{ x, y, id }`): the fingers that go down or move, or that lift for a `touchEnd` (an empty list lifts all that are left). */
async function touch(client, type, points = []) {
	await client.send("Input.dispatchTouchEvent", { type, touchPoints: points });
}

/** Puts fingers down at `from`, moves them in `steps` to `to` (both lists of `{ x, y }`), and lifts them in the order given by `lift`: `"all"` at once, `"first"` the first finger and then the rest, or `"last"` the last finger (the one that went down second) and then the rest. */
async function gesture(client, from, to, { steps = 8, lift = "all" } = {}) {
	const at = (fraction) => from.map((start, id) => ({ id, x: start.x + (to[id].x - start.x) * fraction, y: start.y + (to[id].y - start.y) * fraction }));
	await touch(client, "touchStart", at(0));
	for (let step = 1; step <= steps; step++) await touch(client, "touchMove", at(step / steps));
	if (lift === "first") await touch(client, "touchEnd", at(1).slice(0, 1)); // a touchEnd lists the fingers that lift
	if (lift === "last") await touch(client, "touchEnd", at(1).slice(-1));
	await touch(client, "touchEnd");
}

/** Lets the glide that follows an orbit end, by turning damping off and on, as `aimAt` does; returns the camera. */
async function settle(page) {
	await page.evaluate(async () => {
		const { controls } = globalThis.__e2e;
		controls.enableDamping = false;
		controls.update();
		controls.enableDamping = true;
		await new Promise(requestAnimationFrame);
	});
	return camera(page);
}

test("a tap selects the cell under the finger, and taps elsewhere and on empty space move and clear it", async ({ page }) => {
	const errors = await openApp(page);
	const { x, y } = await aimAt(page, 3000);
	await page.touchscreen.tap(x, y);
	await expect(inspector(page)).toContainText("Cell 3000:");
	await page.touchscreen.tap(x + 40, y); // a neighbour
	await expect(inspector(page)).toContainText(/Cell \d+:/);
	await expect(inspector(page)).not.toContainText("Cell 3000:");
	await page.touchscreen.tap(10, 10); // empty space
	await expect(inspector(page)).toBeHidden();
	expect(errors).toEqual([]);
});

test("a tap takes down a tooltip the mouse left showing, and a touch never shows one", async ({ page }) => {
	await openApp(page);
	const { x, y } = await aimAt(page, 3000);
	await page.mouse.move(x + 2, y + 2);
	await expect(tooltip(page)).toContainText("Cell 3000:");
	await page.touchscreen.tap(x + 50, y + 20);
	await expect(inspector(page)).toContainText(/Cell \d+:/);
	await expect(tooltip(page), "the tooltip does not stick after a tap").toBeHidden();
	await page.waitForTimeout(300);
	await expect(tooltip(page)).toBeHidden();

	const client = await page.context().newCDPSession(page);
	await gesture(client, [{ x, y }], [{ x: x + 80, y: y + 30 }]);
	await page.waitForTimeout(300);
	await expect(tooltip(page), "nor after a drag").toBeHidden();
});

test("a one-finger drag orbits without selecting, and the next tap still selects", async ({ page }) => {
	const errors = await openApp(page);
	const { x, y } = await aimAt(page, 3000);
	await page.waitForTimeout(300);
	const before = await camera(page);
	const client = await page.context().newCDPSession(page);
	await gesture(client, [{ x, y }], [{ x: x + 120, y: y + 20 }]);
	const after = await settle(page);
	expect(moved(before, after), "the camera orbited").toBeGreaterThan(1);
	expect(distance(after)).toBeCloseTo(distance(before), 3);
	await expect(inspector(page), "a drag selects nothing").toBeHidden();

	const target = await aimAt(page, 3000);
	await page.touchscreen.tap(target.x, target.y);
	await expect(inspector(page)).toContainText("Cell 3000:");
	expect(errors).toEqual([]);
});

test("a pinch zooms without selecting, even when the fingers lift where they landed, and the next tap selects", async ({ page }) => {
	const errors = await openApp(page);
	const { x, y } = await aimAt(page, 3000);
	const client = await page.context().newCDPSession(page);
	const before = await camera(page);

	// Spread: the fingers move apart and lift in turn.
	await gesture(client, [{ x: x - 40, y }, { x: x + 40, y }], [{ x: x - 160, y }, { x: x + 160, y }], { lift: "first" });
	const zoomedIn = await settle(page);
	expect(distance(zoomedIn), "pinching out zooms in").toBeLessThan(distance(before) - 1);
	await expect(inspector(page)).toBeHidden();

	// Pinch in, then lift the second finger back where it landed.
	await gesture(client, [{ x: x - 160, y }, { x: x + 160, y }], [{ x: x - 60, y }, { x: x + 60, y }]);
	const zoomedOut = await settle(page);
	expect(distance(zoomedOut), "pinching in zooms out").toBeGreaterThan(distance(zoomedIn) + 1);
	await expect(inspector(page)).toBeHidden();

	// Two fingers resting briefly, with almost no movement, are not a tap.
	const centre = await aimAt(page, 3000);
	await gesture(client, [{ x: centre.x - 20, y: centre.y }, { x: centre.x + 20, y: centre.y }], [{ x: centre.x - 20, y: centre.y + 1 }, { x: centre.x + 20, y: centre.y + 1 }], { steps: 1, lift: "last" });
	await page.waitForTimeout(200);
	await expect(inspector(page), "a two-finger touch selects nothing").toBeHidden();

	const target = await aimAt(page, 3000);
	await page.touchscreen.tap(target.x, target.y);
	await expect(inspector(page), "a tap after the pinch").toContainText("Cell 3000:");
	expect(errors).toEqual([]);
});

test("drawing the start area with a finger paints without orbiting, ignores a second finger, and Clear and tap work after", async ({ page }) => {
	const errors = await openApp(page, "?seed=42&founders=20&speed=10");
	const land = await page.evaluate(() => globalThis.__e2e.world.cells.find((cell) => cell.biome !== "Water" && cell.biome !== "Lake").id);
	const { x, y } = await aimAt(page, land);
	const status = page.getByText(/^(Random land|\d+ cells?, URL)/);
	await page.getByLabel("Draw start area").check();
	await page.waitForTimeout(300);
	const before = await camera(page);
	const client = await page.context().newCDPSession(page);

	await gesture(client, [{ x, y }], [{ x: x + 40, y: y + 10 }]);
	await expect(status).toHaveText(/^\d+ cells, URL/);
	expect(await camera(page), "the camera while drawing").toEqual(before);
	const painted = Number((await status.innerText()).match(/^(\d+) cells/)[1]);

	// A second finger neither paints nor zooms.
	await gesture(client, [{ x: x - 40, y: y + 40 }, { x: x + 40, y: y + 40 }], [{ x: x - 150, y: y + 40 }, { x: x + 150, y: y + 40 }]);
	await page.waitForTimeout(300);
	expect(await camera(page), "no zoom while drawing").toEqual(before);
	expect(Number((await status.innerText()).match(/^(\d+) cells/)[1])).toBeGreaterThanOrEqual(painted);

	await page.getByLabel("Draw start area").uncheck();
	const target = await aimAt(page, land);
	await page.touchscreen.tap(target.x, target.y);
	await expect(inspector(page)).toContainText(`Cell ${land}:`);
	expect(errors).toEqual([]);
});
