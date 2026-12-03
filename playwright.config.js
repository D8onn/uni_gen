// Browser tests for `npm run test:e2e` (see scripts/run-e2e.mjs, which picks the browser).
import { defineConfig } from "@playwright/test";

const PORT = Number(process.env.E2E_PORT || 4317);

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
		url: `http://localhost:${PORT}`,
		timeout: 180_000,
	},
});
