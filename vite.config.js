import { defineConfig } from "vite";

// three.core.js is split from three.module.js (three r171+), so every chunk stays under Vite's 500 kB warning limit.
export default defineConfig({
	base: "/", // Ensure assets load correctly in production
	build: {
		outDir: "dist", // Build output directory
		rollupOptions: {
			output: {
				manualChunks(id) {
					if (!id.includes("node_modules")) return undefined;
					if (id.includes("/three/examples/jsm/")) return "three-addons";
					if (id.includes("/three/build/three.core")) return "three-core";
					if (id.includes("/three/")) return "three-module";
					if (id.includes("/uplot/")) return "uplot";
					return undefined;
				},
			},
		},
	},
});
// https://vitejs.dev/config/
