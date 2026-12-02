// Test-only build for `npm run test:e2e`: the shipped config plus a hook that exposes the camera, controls, world, marker mesh and selected-group patch as `window.__e2e`.
import { mergeConfig } from "vite";
import config from "./vite.config.js";

const ANCHOR = "renderer.setAnimationLoop(";

function exposeSceneForTests() {
	return {
		name: "expose-scene-for-tests",
		transform(code, id) {
			if (!id.endsWith("/planet/createPlanet.js")) return null;
			if (!code.includes(ANCHOR)) throw new Error(`createPlanet.js no longer contains "${ANCHOR}"; update vite.e2e.config.js.`);
			return { code: code.replace(ANCHOR, `globalThis.__e2e = { camera, controls, world: globe, markers: markers.mesh, groupPatch: groupCells.mesh };\n\t${ANCHOR}`), map: null };
		},
	};
}

export default mergeConfig(config, {
	build: { outDir: "dist-e2e", emptyOutDir: true },
	plugins: [exposeSceneForTests()],
});
