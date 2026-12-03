// Runs the browser tests with Playwright's Chromium, else the system one; with none it skips with exit 0, or fails with exit 1 when E2E_REQUIRE=1.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { connect } from "node:net";
import { chromium } from "@playwright/test";

const SYSTEM_CHROMIUM = "/usr/bin/chromium";
const env = { ...process.env };

// True when something already listens on the port, on IPv4 or IPv6 loopback.
const listening = (port) => Promise.all(["127.0.0.1", "::1"].map((host) => new Promise((resolve) => {
	const socket = connect({ port, host });
	socket.once("connect", () => { socket.destroy(); resolve(true); });
	socket.once("error", () => resolve(false));
}))).then((answers) => answers.some(Boolean));

if (env.E2E_PORT !== undefined) {
	const port = Number(env.E2E_PORT);
	if (!Number.isInteger(port) || port < 1 || port > 65535) {
		console.error(`E2E_PORT is set to "${env.E2E_PORT}", which is not a port number from 1 to 65535.`);
		process.exit(1);
	}
}
const port = Number(env.E2E_PORT || 4317);
if (await listening(port)) {
	console.error(`Port ${port} is already in use. Stop what is using it, or set E2E_PORT to a free port.`);
	process.exit(1);
}

if (env.E2E_CHROMIUM) {
	if (!existsSync(env.E2E_CHROMIUM)) {
		console.error(`E2E_CHROMIUM is set to ${env.E2E_CHROMIUM}, which does not exist.`);
		process.exit(1);
	}
} else if (!existsSync(chromium.executablePath())) {
	if (!existsSync(SYSTEM_CHROMIUM)) {
		const hint = `no Chromium found. Run "npx playwright install chromium" or set E2E_CHROMIUM to a Chromium executable.`;
		if (env.E2E_REQUIRE === "1") {
			console.error(`The browser tests cannot run (E2E_REQUIRE=1): ${hint}`);
			process.exit(1);
		}
		console.log(`Skipping the browser tests: ${hint}`);
		process.exit(0);
	}
	env.E2E_CHROMIUM = SYSTEM_CHROMIUM;
	console.log(`Playwright's Chromium is not installed; using ${SYSTEM_CHROMIUM}.`);
}

const { status } = spawnSync("npx", ["playwright", "test", ...process.argv.slice(2)], { env, stdio: "inherit" });
process.exit(status ?? 1);
