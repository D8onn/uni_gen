import assert from "node:assert/strict";
import test from "node:test";
import * as THREE from "three";
import { getSunDirection } from "../src/utility/ecology/seasons.js";
import { addLighting, setSunDirection } from "../src/utility/planet/lighting.js";

// Camera positions around a planet of radius 10: above, below, each side, and the diagonals.
const viewpoints = [
	[0, 16, 32],
	[0, -35, 4],
	[35, 3, 0],
	[-35, 3, 0],
	[0, 3, -35],
	[20, 26, 13],
	[-20, -26, -13],
];

function createRig() {
	const scene = new THREE.Scene();
	const camera = new THREE.PerspectiveCamera(50, 1.3, 0.1, 200);
	scene.add(camera);
	const lights = addLighting(scene);
	scene.updateMatrixWorld(true);
	return { scene, camera, ...lights };
}

// Unit vector from the planet toward the sun, in world space.
function towardSun(sun) {
	sun.updateWorldMatrix(true, false);
	sun.target.updateWorldMatrix(true, false);
	return sun.getWorldPosition(new THREE.Vector3()).sub(sun.target.getWorldPosition(new THREE.Vector3())).normalize();
}

// The light a unit-sphere surface with this outward normal receives: the sun's share (zero on the night side) plus the ambient fill.
function lightOn(normal, { sun, fill }) {
	return sun.intensity * Math.max(0, normal.dot(towardSun(sun))) + fill.intensity;
}

test("the sun is fixed in the world and moves only when it is told to, whatever the camera does", () => {
	const rig = createRig();
	const season = { axialTilt: 23.4, yearDays: 50 };
	setSunDirection(rig.sun, getSunDirection(10, season));
	const expected = towardSun(rig.sun);
	for (const position of viewpoints) {
		rig.camera.position.set(...position);
		rig.camera.lookAt(0, 0, 0);
		rig.scene.updateMatrixWorld(true);
		assert.ok(towardSun(rig.sun).distanceTo(expected) < 1e-9, `sun moved with the camera at ${position}`);
	}
	let ancestor = rig.sun.parent;
	while (ancestor && ancestor !== rig.camera) ancestor = ancestor.parent;
	assert.equal(ancestor, null, "the sun does not travel with the camera");
	assert.ok(expected.distanceTo(new THREE.Vector3(...getSunDirection(10, season))) < 1e-9, "it points where the model says");
});

test("the sun lights one side of the planet and goes round it once a day (60 ticks)", () => {
	const rig = createRig();
	const season = { axialTilt: 0, yearDays: 50 };
	const facing = (tick) => {
		setSunDirection(rig.sun, getSunDirection(tick, season));
		return towardSun(rig.sun);
	};
	const start = facing(0);
	assert.ok(facing(30).distanceTo(start.clone().negate()) < 1e-9, "half a day later the sun is on the far side");
	assert.ok(facing(60).distanceTo(start) < 1e-9, "a whole day later it is back");
	for (const tick of [0, 15, 30, 45]) {
		const noon = facing(tick);
		assert.ok(lightOn(noon, rig) > lightOn(noon.clone().negate(), rig) * 2.5, `the side facing the sun is much brighter at tick ${tick}`);
	}
});

test("the night side keeps an even fill light, so every side of the planet stays readable", () => {
	const rig = createRig();
	const lights = [];
	rig.scene.traverse((object) => {
		if (object.isLight) lights.push(object);
	});
	assert.ok(rig.fill.isAmbientLight && lights.includes(rig.fill));
	assert.equal(lights.filter((light) => light.isDirectionalLight).length, 1, "the sun is the only directional light");
	// A noon surface gets at most three times the light of a night one, and the fill is a fixed share of the sun's strength.
	assert.ok(rig.fill.intensity >= rig.sun.intensity / 3, `fill ${rig.fill.intensity} against sun ${rig.sun.intensity}`);
	for (const tick of [0, 20, 40]) {
		setSunDirection(rig.sun, getSunDirection(tick, { axialTilt: 23.4, yearDays: 50 }));
		const night = towardSun(rig.sun).negate();
		assert.ok(lightOn(night, rig) >= rig.fill.intensity - 1e-12);
		assert.ok(lightOn(night, rig) / lightOn(night.clone().negate(), rig) >= 0.25, "night is no darker than a quarter of noon");
	}
});

test("the sun's height follows the season", () => {
	const rig = createRig();
	const height = (tick) => {
		setSunDirection(rig.sun, getSunDirection(tick, { axialTilt: 30, yearDays: 10 }));
		return towardSun(rig.sun).y;
	};
	assert.ok(Math.abs(height(0)) < 1e-9, "at the equinox the sun is over the equator");
	assert.ok(Math.abs(height(150) - 0.5) < 1e-9, "a quarter year on, it is 30 degrees north of it");
	assert.ok(Math.abs(height(450) + 0.5) < 1e-9, "and three quarters on, 30 degrees south");
});
