import * as THREE from "three";

const SUN_INTENSITY = 2.2;
const AMBIENT_INTENSITY = 1.1;
const SUN_DISTANCE = 100; // only the direction matters for a directional light

// The sun is a directional light fixed in the world, moved by `setSunDirection` as the day and year advance, so the
// side facing away from it is in night. The ambient fill stays at WG-13's strength (half the sun's, about a third of the
// light on a noon surface), so the night side keeps its colours and stays readable, only flat and without relief.
export function addLighting(scene) {
	const sun = new THREE.DirectionalLight(0xffffff, SUN_INTENSITY);
	sun.castShadow = false;
	sun.target.position.set(0, 0, 0);
	scene.add(sun, sun.target);
	setSunDirection(sun, [0, 0, 1]);

	const fill = new THREE.AmbientLight(0xdbeaff, AMBIENT_INTENSITY);
	scene.add(fill);
	return { sun, fill };
}

// Points the sun's rays from the unit vector `direction` (planet toward sun, world space) at the planet's centre.
export function setSunDirection(sun, [x, y, z]) {
	sun.position.set(x, y, z).multiplyScalar(SUN_DISTANCE);
}
