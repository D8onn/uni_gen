// The panels' layout: their sizes on a 400 by 800 screen, the toggles that collapse them, and the desktop layout staying as it was.
import { expect, test } from "@playwright/test";
import { aimAt, inspector, openApp } from "./helpers.js";

const simulation = (page) => page.locator("[data-panel=simulation]");
const inspectorPanel = (page) => page.locator("[data-panel=inspector]");
const simulationToggle = (page) => page.getByRole("button", { name: "Simulation", exact: true });
const inspectorToggle = (page) => page.getByRole("button", { name: "Inspector details", exact: true });
const overlap = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

test.describe("a 400 by 800 screen", () => {
	test.use({ viewport: { width: 400, height: 800 } });

	test("neither panel covers more than half the screen, even fully open, and they do not meet", async ({ page }) => {
		const errors = await openApp(page);
		const half = (400 * 800) / 2;
		await expect(simulationToggle(page), "the simulation panel starts collapsed").toHaveAttribute("aria-expanded", "false");
		const collapsed = await simulation(page).boundingBox();
		expect(collapsed.height).toBeLessThan(60);

		await simulationToggle(page).click();
		await expect(simulationToggle(page)).toHaveAttribute("aria-expanded", "true");
		for (const summary of ["Advanced", "Keyboard shortcuts", "Divergence T/M", "Help"]) await page.locator("summary", { hasText: summary }).first().click(); // the tallest it can be
		const draw = page.getByLabel("Draw start area");
		await draw.check(); // the panel's longest content
		const open = await simulation(page).boundingBox();
		expect(open.width * open.height, "the simulation panel's area").toBeLessThanOrEqual(half);
		expect(open.x).toBeGreaterThanOrEqual(0);
		expect(open.x + open.width).toBeLessThanOrEqual(400);
		expect(open.y).toBeGreaterThanOrEqual(0);
		expect(open.y + open.height).toBeLessThanOrEqual(800);
		await expect(page.getByRole("button", { name: "Apply", exact: true }), "Apply stays reachable").toBeInViewport();

		await draw.uncheck(); // drawing would take the click
		await simulationToggle(page).click();
		const { x, y } = await aimAt(page, 3000);
		await page.mouse.click(x, y);
		await expect(inspector(page)).toContainText("Water"); // the worker's answer has arrived and filled the panel
		await expect(inspectorToggle(page)).toHaveAttribute("aria-expanded", "true");
		const details = await inspectorPanel(page).boundingBox();
		expect(details.width * details.height, "the inspector's area").toBeLessThanOrEqual(half);
		expect(details.x).toBeGreaterThanOrEqual(0);
		expect(details.y + details.height).toBeLessThanOrEqual(800);

		await simulationToggle(page).click();
		expect(overlap(await simulation(page).boundingBox(), await inspectorPanel(page).boundingBox()), "both open").toBe(false);
		expect(errors).toEqual([]);
	});

	test("both panels collapse and expand from the keyboard", async ({ page }) => {
		await openApp(page);
		const { x, y } = await aimAt(page, 3000);
		await page.mouse.click(x, y);
		await expect(inspector(page)).toContainText("Water"); // the worker's answer has arrived and filled the panel
		const open = (await inspectorPanel(page).boundingBox()).height;

		await inspectorToggle(page).focus();
		await page.keyboard.press("Enter");
		await expect(inspectorToggle(page)).toHaveAttribute("aria-expanded", "false");
		expect((await inspectorPanel(page).boundingBox()).height).toBeLessThan(open / 2);
		await expect(inspector(page), "the title and Close stay").toContainText("Cell 3000:");
		await expect(page.getByRole("button", { name: "Close", exact: true })).toBeVisible();
		await page.keyboard.press("Space"); // a focused toggle is a button: Space presses it, and does not toggle the run
		await expect(inspectorToggle(page)).toHaveAttribute("aria-expanded", "true");
		await expect(page.getByRole("button", { name: "Play", exact: true, includeHidden: true })).toHaveCount(1); // still Play: the run did not start
		expect((await inspectorPanel(page).boundingBox()).height).toBe(open);

		await simulationToggle(page).focus();
		await page.keyboard.press("Enter");
		await expect(simulationToggle(page)).toHaveAttribute("aria-expanded", "true");
		await expect(page.getByRole("button", { name: "Apply", exact: true })).toBeVisible();
		await page.keyboard.press("Enter");
		await expect(simulationToggle(page)).toHaveAttribute("aria-expanded", "false");
		await expect(page.getByRole("button", { name: "Apply", exact: true })).toBeHidden();
	});
});

test("on a desktop screen both panels start open where they always were", async ({ page }) => {
	await openApp(page); // 1000 by 700
	await expect(simulationToggle(page)).toHaveAttribute("aria-expanded", "true");
	const { x, y } = await aimAt(page, 3000);
	await page.mouse.click(x, y);
	await expect(inspector(page)).toContainText("Cell 3000:");
	await expect(inspectorToggle(page)).toHaveAttribute("aria-expanded", "true");
	const sim = await simulation(page).boundingBox();
	expect(sim).toMatchObject({ x: 1000 - 12 - 240, y: 12, width: 240 });
	expect(sim.height).toBeLessThanOrEqual(700 - 24);
	const details = await inspectorPanel(page).boundingBox();
	expect(details).toMatchObject({ x: 12, width: 300 });
	expect(details.y + details.height).toBeCloseTo(700 - 12, 0);
	expect(details.height).toBeLessThanOrEqual(0.6 * 700);

	await simulationToggle(page).click();
	expect((await simulation(page).boundingBox()).height, "the desktop panel collapses too").toBeLessThan(60);
});
