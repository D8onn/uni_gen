import { test } from "node:test";
import assert from "node:assert/strict";
import config from "../playwright.config.js";

test("the browser tests wait for their own server's output, not for whatever answers on the port", () => {
	const { webServer } = config;
	assert.equal(webServer.url, undefined);
	assert.equal(webServer.port, undefined);
	assert.match("  ➜  Local:   http://localhost:4317/", webServer.wait.stdout);
	assert.doesNotMatch("Error: Port 4317 is already in use", webServer.wait.stdout);
});
