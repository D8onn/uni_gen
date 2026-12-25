// Browser tests for `npm run test:e2e` (see scripts/run-e2e.mjs, which picks the browser).
import { defineConfig } from "@playwright/test";
import { DEFAULT_E2E_PORT } from "./scripts/e2e-port.mjs";

const PORT = Number(process.env.E2E_PORT || DEFAULT_E2E_PORT);

export default defineConfig({
	testDir: "e2e",
	timeout: 90_000,
	fullyParallel: true,
	workers: 2,
	reporter: "list",
	use: {
		baseURL: `http://localhost:${PORT}`,
		viewport: { width: 1000, height: 700 },
		launchOptions: {
			executablePath: process.env.E2E_CHROMIUM || undefined,
			args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"],
		},
	},
	webServer: {
		command: `npx vite build --config vite.e2e.config.js && npx vite preview --config vite.e2e.config.js --port ${PORT} --strictPort`,
		// Ready only when our own preview prints its address. A `url` poll would accept another run's server on the same port and test its build.
		wait: { stdout: /Local:\s+http/ },
		timeout: 180_000,
	},
});
