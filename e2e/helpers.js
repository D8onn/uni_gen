// Shared helpers for the browser tests: opening the app, reading the panels, and clicking cells with the real mouse.
import { expect } from "@playwright/test";

const IGNORED_ERRORS = [/favicon/]; // the page has no favicon, so the browser's request for one is a known 404

/** Opens the app with `query` and waits until the world is built; returns the console errors seen so far (the array keeps filling). */
export async function openApp(page, query = "?seed=42&founders=300&speed=10") {
	const errors = [];
	const note = (text, url = "") => IGNORED_ERRORS.some((pattern) => pattern.test(`${text} ${url}`)) || errors.push(text);
	page.on("console", (message) => message.type() === "error" && note(message.text(), message.location().url));
	page.on("pageerror", (error) => note(`Uncaught: ${error.message}`));
	await page.goto(`/${query}`);
	await page.waitForFunction(() => globalThis.__e2e && !document.getElementById("loading"), null, { timeout: 60_000 });
	await expect(stats(page)).toContainText("Tick");
	return errors;
}

export const stats = (page) => page.locator("pre", { hasText: "Tick" });
export const inspector = (page) => page.locator("section", { has: page.getByRole("button", { name: "Close" }) });
export const field = (page, name) => page.getByRole(name === "Producer preset" ? "combobox" : "spinbutton", { name, exact: true });

/** The number after `label` in the element's text, for example the tick in `Tick        12 (9.8/s)`. */
export async function readNumber(locator, label) {
	const match = (await locator.innerText()).match(new RegExp(`${label}\\s+(-?\\d+)`));
	return match === null ? null : Number(match[1]);
}

export const readTick = (page) => readNumber(stats(page), "Tick");

/** Turns the camera to face a cell and returns where its centre is on screen, in page pixels. */
export async function aimAt(page, cellId, distance = 30) {
	return page.evaluate(
		async ({ cellId, distance }) => {
			const { camera, controls, world } = globalThis.__e2e;
			const frame = () => new Promise(requestAnimationFrame);
			const { center, surfaceElevation } = world.cells[cellId];
			controls.enableDamping = false; // a drag's leftover rotation is applied at once, so it cannot move the camera after this
			controls.update();
			controls.enableDamping = true;
			camera.position.set(...center.map((value) => value * distance));
			controls.update();
			await frame();
			await frame();
			const point = camera.position.clone().set(...center.map((value) => value * (world.radius + surfaceElevation))).project(camera);
			return { x: ((point.x + 1) / 2) * innerWidth, y: ((1 - point.y) / 2) * innerHeight };
		},
		{ cellId, distance }
	);
}
