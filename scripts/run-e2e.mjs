// Runs the browser tests with Playwright's Chromium, else the system one, and skips with a message when there is none.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { chromium } from "@playwright/test";

const SYSTEM_CHROMIUM = "/usr/bin/chromium";
const env = { ...process.env };

if (env.E2E_CHROMIUM) {
	if (!existsSync(env.E2E_CHROMIUM)) {
		console.error(`E2E_CHROMIUM is set to ${env.E2E_CHROMIUM}, which does not exist.`);
		process.exit(1);
	}
} else if (!existsSync(chromium.executablePath())) {
	if (!existsSync(SYSTEM_CHROMIUM)) {
		console.log(`Skipping the browser tests: no Chromium found. Run "npx playwright install chromium" or set E2E_CHROMIUM to a Chromium executable.`);
		process.exit(0);
	}
	env.E2E_CHROMIUM = SYSTEM_CHROMIUM;
	console.log(`Playwright's Chromium is not installed; using ${SYSTEM_CHROMIUM}.`);
}

const { status } = spawnSync("npx", ["playwright", "test", ...process.argv.slice(2)], { env, stdio: "inherit" });
process.exit(status ?? 1);
