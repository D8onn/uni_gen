import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { createControls, createRenderer } from "../sceneHelpers.js";
import { createClickDetector, getCellOfTriangle, pickMarkerGroup } from "./cellPicking.js";
import { computeCellColors } from "./cellViews.js";
import { createGlobeMap } from "./createGlobeMap.js";
import { createHoverTracker } from "./hoverTracker.js";
import { addLighting, setSunDirection } from "./lighting.js";
import { createMarkerAnimator } from "./markerAnimation.js";
import { buildCellMeshData, buildCellOutline, buildPlanetMeshData, paintCellColors } from "./planetMeshData.js";
import { getMarkerSize, MAX_MARKERS } from "./populationMarkers.js";
import { createRandomSeed } from "./seededRandom.js";

const up = new THREE.Vector3(0, 1, 0);

export async function createPlanet({
	poleToPoleCells = 80,
	radius = 10,
	seed = createRandomSeed(),
} = {}) {
	const globe = createGlobeMap({ poleToPoleCells, seed, radius });
	const scene = new THREE.Scene();
	const camera = new THREE.PerspectiveCamera(
		50,
		window.innerWidth / window.innerHeight,
		radius * 0.01,
		radius * 20
	);
	const renderer = createRenderer();

	scene.background = new THREE.Color(0x07111a);
	let hover = null;
	window.addEventListener("resize", () => {
		camera.aspect = window.innerWidth / window.innerHeight;
		camera.updateProjectionMatrix();
		renderer.setSize(window.innerWidth, window.innerHeight);
		hover?.cameraMoved(); // the cell has moved on the screen
	});

	const controls = createControls(camera, renderer);
	controls.enablePan = false;
	controls.minDistance = radius * 1.15;
	controls.maxDistance = radius * 8;
	camera.position.set(0, radius * 1.6, radius * 3.2);

	const gltf = await new GLTFLoader().loadAsync("/models/tree.glb");
	gltf.scene.traverse((object) => {
		if (!object.isMesh) return;
		const toLambert = (material) =>
			new THREE.MeshLambertMaterial({
				color: material.color,
				map: material.map,
				alphaMap: material.alphaMap,
				transparent: material.transparent,
				alphaTest: material.alphaTest,
				side: material.side,
			});
		object.material = Array.isArray(object.material)
			? object.material.map(toLambert)
			: toLambert(object.material);
	});
	gltf.scene.scale.set(0.1, 0.16, 0.1);
	const meshData = buildPlanetMeshData(globe);
	const cellMesh = buildCellMeshData(globe);
	const surface = addGlobeSurface(scene, cellMesh, meshData.edgePositions);
	const trees = addTrees(scene, meshData, gltf.scene);
	const markers = addMarkers(scene, globe);
	const selection = addSelection(scene, globe, cellMesh);
	const startArea = addCellOverlay(scene, cellMesh, { color: 0xb45cff, opacity: 0.5, lift: START_AREA_LIFT, shown: false });
	const groupCells = addCellOverlay(scene, cellMesh, { color: 0xffe066, opacity: 0.6, lift: GROUP_LIFT, shown: true });
	const terrainPicker = createTerrainPicker({ renderer, camera, terrain: surface.mesh, cellVertexStart: cellMesh.cellVertexStart });
	const clicks = addCellClicks({ renderer, controls, picker: terrainPicker, markers });
	hover = addHover({ renderer, camera, controls, globe, picker: terrainPicker });
	surface.setCellColors(computeCellColors("biome", { world: globe }));

	const { sun } = addLighting(scene);

	let lastFrame = null;
	renderer.setAnimationLoop((time) => {
		controls.update();
		markers.animate(lastFrame === null ? 0 : (time - lastFrame) / 1000);
		lastFrame = time;
		renderer.render(scene, camera);
		hover.flush();
	});

	console.info(
		`World seed: ${globe.seed}. Generated ${globe.cells.length} spherical cells (${globe.estimatedPoleToPoleCells.toFixed(1)} cells pole-to-pole; 12 pentagons).`
	);
	return {
		world: globe,
		seed: globe.seed,
		cellCount: globe.cells.length,
		estimatedPoleToPoleCells: globe.estimatedPoleToPoleCells,
		// Colours each cell from three sRGB floats per cell id (see `computeCellColors`).
		setCellColors: surface.setCellColors,
		setTreesVisible: (visible) => (trees.visible = visible),
		// Shows one marker per group (`{ cellId, organisms, cells }`, see `placeMarkers`) sized for `unit` organisms; markers glide to their new cells and each one stands for its group.
		setMarkers: markers.set,
		setMarkersVisible(visible) {
			markers.mesh.visible = visible;
			groupCells.setEnabled(visible); // a selected group's patch goes with its marker
		},
		// Calls `listener(cellId)` when the terrain is clicked, with null for a click that misses it; a drag is not a click. A click on a visible marker is not a terrain click. Returns a function that stops listening.
		onCellClick: clicks.onClick,
		// Calls `listener(group)` with the group (see `placeMarkers`) of the visible marker that is clicked, unless the terrain hides it. Returns a function that stops listening.
		onMarkerClick: clicks.onMarkerClick,
		// Calls `listener()` on every pointer press on the globe (any button, touch included, also while drawing a start area), before any click is judged. Returns a function that stops listening.
		onPress: clicks.onPress,
		// Tints the cells in `cellIds` (the patch of a selected group); an empty list clears it.
		setGroupCells: groupCells.set,
		// Calls `listener(null)`, or `listener({ cellId, x, y })` for the cell a click at the mouse pointer would select (the same terrain raycast), with the cell
		// centre's page position as `x` and `y`. It is checked once per frame at most, and is null while orbiting or drawing a start area, and after the camera moves
		// until the pointer moves again. Returns a function that stops listening.
		onHover: hover.onChange,
		// Outlines and tints one cell as selected; null clears it.
		setSelectedCell: selection.set,
		// Points the sun at the planet from a world-space unit vector (see `getSunDirection`).
		setSunDirection: (direction) => setSunDirection(sun, direction),
		// Sets the cells in `cellIds` (ids off the globe are ignored) of the translucent overlay, which is drawn without recolouring the views but only while `setStartAreaVisible(true)`.
		setStartArea: startArea.set,
		setStartAreaVisible: startArea.setEnabled,
		// While `handler` is set, orbiting and zooming are off, clicks select nothing, and a left-button drag calls `handler({ type: "down" | "move" | "up", cellId, shift })`
		// (`cellId` is null off the globe; `shift` is the key as the drag began); null restores normal controls.
		setPaintHandler(handler) {
			clicks.setPaintHandler(handler);
			hover.setBlocked(handler !== null);
		},
	};
}

function addGlobeSurface(scene, { positions, cellVertexStart }, edgePositions) {
	const geometry = new THREE.BufferGeometry();
	geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
	const colors = new THREE.BufferAttribute(new Float32Array(positions.length), 3);
	colors.setUsage(THREE.DynamicDrawUsage);
	geometry.setAttribute("color", colors);
	geometry.computeVertexNormals();
	const mesh = new THREE.Mesh(geometry, new THREE.MeshLambertMaterial({ vertexColors: true }));
	scene.add(mesh);

	const edgeGeometry = new THREE.BufferGeometry();
	edgeGeometry.setAttribute(
		"position",
		new THREE.Float32BufferAttribute(edgePositions, 3)
	);
	const edges = new THREE.LineSegments(
		edgeGeometry,
		new THREE.LineBasicMaterial({ color: 0x142019, transparent: true, opacity: 0.55 })
	);
	edges.renderOrder = 1;
	scene.add(edges);

	return {
		mesh,
		setCellColors(cellColors) {
			paintCellColors(colors.array, cellVertexStart, cellColors);
			colors.needsUpdate = true;
		},
	};
}

function addTrees(scene, meshData, treeModel) {
	const trees = new THREE.Group();
	for (const { position, normal } of meshData.trees) {
		const tree = treeModel.clone(true);
		tree.position.fromArray(position);
		tree.quaternion.setFromUnitVectors(up, new THREE.Vector3().fromArray(normal));
		trees.add(tree);
	}
	scene.add(trees);
	return trees;
}

const SELECTION_LIFT = 1.003; // the selection's tint floats just above the surface, and its outline a little higher

// A translucent tint and an outline on the selected cell.
function addSelection(scene, globe, { positions, cellVertexStart }) {
	const group = new THREE.Group();
	group.visible = false;
	const tint = new THREE.Mesh(
		new THREE.BufferGeometry(),
		new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.3, depthWrite: false })
	);
	const outline = new THREE.LineLoop(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: 0xffffff }));
	tint.renderOrder = outline.renderOrder = 2;
	group.add(tint, outline);
	scene.add(group);

	const setPositions = (object, values) => {
		object.geometry.dispose();
		object.geometry = new THREE.BufferGeometry();
		object.geometry.setAttribute("position", new THREE.BufferAttribute(values, 3));
	};
	return {
		set(cellId) {
			group.visible = cellId !== null;
			if (cellId === null) return;
			const raised = positions.slice(cellVertexStart[cellId] * 3, cellVertexStart[cellId + 1] * 3).map((value) => value * SELECTION_LIFT);
			setPositions(tint, raised);
			setPositions(outline, buildCellOutline(globe, cellId));
		},
	};
}

const START_AREA_LIFT = 1.002; // the start-area overlay floats between the surface and the selection's tint
const GROUP_LIFT = 1.0025; // and the selected group's patch just above it

// A translucent overlay on chosen cells; the cell mesh is lifted once and an index buffer picks the cells shown. With `shown` false it is drawn only while `setEnabled(true)`.
function addCellOverlay(scene, { positions, cellVertexStart }, { color, opacity, lift, shown }) {
	const geometry = new THREE.BufferGeometry();
	geometry.setAttribute("position", new THREE.BufferAttribute(positions.map((value) => value * lift), 3));
	geometry.setIndex(new THREE.BufferAttribute(new Uint32Array(0), 1));
	const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false }));
	mesh.renderOrder = 2;
	mesh.frustumCulled = false;
	mesh.visible = false;
	scene.add(mesh);
	const cellCount = cellVertexStart.length - 1;
	let enabled = shown; // the start-area overlay shows only while drawing, so the views stay readable over the area
	function refresh() {
		mesh.visible = enabled && geometry.index.count > 0;
	}
	return {
		mesh,
		setEnabled(on) {
			enabled = on;
			refresh();
		},
		set(cellIds) {
			const ids = [...cellIds].filter((id) => Number.isInteger(id) && id >= 0 && id < cellCount);
			const index = new Uint32Array(ids.reduce((total, id) => total + cellVertexStart[id + 1] - cellVertexStart[id], 0));
			let next = 0;
			for (const id of ids) {
				for (let vertex = cellVertexStart[id]; vertex < cellVertexStart[id + 1]; vertex++) index[next++] = vertex;
			}
			geometry.setIndex(new THREE.BufferAttribute(index, 1));
			refresh();
		},
	};
}

// The one way the page finds the terrain under a pointer position, so a click and a hover name the same cell for the same pixel: a raycast against the terrain mesh,
// the triangle it hits mapped to its cell through the mesh's vertex ranges. `hit` leaves the ray it cast on `raycaster`, which the marker test reuses.
function createTerrainPicker({ renderer, camera, terrain, cellVertexStart }) {
	const canvas = renderer.domElement;
	const raycaster = new THREE.Raycaster();
	const pointer = new THREE.Vector2();
	function hit(clientX, clientY) {
		const bounds = canvas.getBoundingClientRect();
		pointer.set(((clientX - bounds.left) / bounds.width) * 2 - 1, -((clientY - bounds.top) / bounds.height) * 2 + 1);
		raycaster.setFromCamera(pointer, camera);
		return raycaster.intersectObject(terrain, false)[0];
	}
	const cellOf = (found) => getCellOfTriangle(cellVertexStart, found.faceIndex);
	return {
		raycaster,
		hit,
		cellOf,
		cellAt(clientX, clientY) {
			const found = hit(clientX, clientY);
			return found ? cellOf(found) : null;
		},
	};
}

// Reports which cell a click on the terrain lands on, or the group of a visible marker the click lands on first; in paint mode, reports each drag instead.
function addCellClicks({ renderer, controls, picker, markers }) {
	const canvas = renderer.domElement;
	const detector = createClickDetector();
	const listeners = new Set();
	const markerListeners = new Set();
	const pressListeners = new Set();
	let paint = null; // the handler while drawing
	let dragging = false;
	let draggingPointer = null; // the pointer that is painting; a second finger is ignored
	let shift = false; // Shift as the drag began
	const cellAt = (event) => picker.cellAt(event.clientX, event.clientY);
	function finishDrag(event) {
		if (!dragging || event.pointerId !== draggingPointer) return;
		dragging = false;
		paint?.({ type: "up", cellId: cellAt(event), shift });
	}
	canvas.addEventListener("pointerdown", () => pressListeners.forEach((listener) => listener()));
	canvas.addEventListener("pointerdown", (event) => {
		if (paint !== null) {
			if (event.button !== 0 || dragging) return;
			dragging = true;
			draggingPointer = event.pointerId;
			shift = event.shiftKey;
			canvas.setPointerCapture(event.pointerId);
			paint({ type: "down", cellId: cellAt(event), shift });
			return;
		}
		detector.down({ x: event.clientX, y: event.clientY, button: event.button, pointerId: event.pointerId, pointerType: event.pointerType });
	});
	canvas.addEventListener("pointermove", (event) => {
		if (dragging && event.pointerId === draggingPointer) paint?.({ type: "move", cellId: cellAt(event), shift });
	});
	canvas.addEventListener("pointercancel", (event) => {
		detector.cancel(); // a cancelled gesture, such as a pinch the browser took over, selects nothing
		finishDrag(event);
	});
	canvas.addEventListener("lostpointercapture", (event) => detector.forget(event.pointerId)); // after the pointerup or pointercancel, or instead of a lost one
	canvas.addEventListener("pointerup", (event) => {
		if (dragging) return finishDrag(event);
		if (paint !== null || !detector.up({ x: event.clientX, y: event.clientY, button: event.button, pointerId: event.pointerId })) return;
		const hit = picker.hit(event.clientX, event.clientY);
		const { origin, direction } = picker.raycaster.ray;
		const group = markers.pick(origin.toArray(), direction.toArray(), hit ? hit.distance : Infinity);
		if (group !== null) {
			for (const listener of markerListeners) listener(group);
			return;
		}
		const cellId = hit ? picker.cellOf(hit) : null;
		for (const listener of listeners) listener(cellId);
	});
	return {
		setPaintHandler(handler) {
			paint = handler;
			dragging = false;
			controls.enabled = handler === null;
			detector.cancel();
		},
		onClick(listener) {
			listeners.add(listener);
			return () => listeners.delete(listener);
		},
		onMarkerClick(listener) {
			markerListeners.add(listener);
			return () => markerListeners.delete(listener);
		},
		onPress(listener) {
			pressListeners.add(listener);
			return () => pressListeners.delete(listener);
		},
	};
}

// Reports the cell under the mouse pointer for a tooltip: the cell a click at the same pixel would select (the terrain raycast of `createTerrainPicker`), judged once per frame by `flush`.
function addHover({ renderer, camera, controls, globe, picker }) {
	const canvas = renderer.domElement;
	const listeners = new Set();
	const tracker = createHoverTracker({ pick: picker.cellAt });
	// A finger never hovers, so a touch only presses and releases (which hides a tooltip the mouse left showing) and never moves the readout.
	canvas.addEventListener("pointermove", (event) => event.pointerType !== "touch" && tracker.move(event.clientX, event.clientY));
	canvas.addEventListener("pointerdown", () => tracker.press());
	canvas.addEventListener("pointerup", () => tracker.release());
	canvas.addEventListener("pointercancel", () => tracker.release());
	canvas.addEventListener("pointerleave", () => tracker.leave());
	controls.addEventListener("change", () => tracker.cameraMoved());
	const centre = new THREE.Vector3();
	return {
		setBlocked: tracker.setBlocked,
		cameraMoved: tracker.cameraMoved,
		onChange(listener) {
			listeners.add(listener);
			return () => listeners.delete(listener);
		},
		flush() {
			const change = tracker.flush();
			if (change === undefined) return;
			let shown = null;
			if (change !== null) {
				const { center, surfaceElevation } = globe.cells[change.cellId];
				const bounds = canvas.getBoundingClientRect();
				centre.fromArray(center).multiplyScalar(globe.radius + surfaceElevation).project(camera);
				shown = { cellId: change.cellId, x: bounds.left + ((centre.x + 1) / 2) * bounds.width, y: bounds.top + ((1 - centre.y) / 2) * bounds.height };
			}
			for (const listener of listeners) listener(shown);
		},
	};
}

const MARKER_LIFT = 0.5; // a marker sits half a radius above the surface

// Instanced spheres marking groups of organisms; `createMarkerAnimator` decides where each one is drawn.
function addMarkers(scene, globe) {
	const capacity = MAX_MARKERS * 2; // markers still shrinking into their neighbours count too
	const mesh = new THREE.InstancedMesh(
		new THREE.IcosahedronGeometry(1, 1),
		new THREE.MeshLambertMaterial({ color: 0xff5fa2, emissive: 0x4a1030 }),
		capacity
	);
	mesh.count = 0;
	mesh.frustumCulled = false; // the instances move, so the base geometry's bounds do not apply
	scene.add(mesh);

	const animator = createMarkerAnimator({ maxMarkers: capacity });
	const matrix = new THREE.Matrix4();
	const direction = new THREE.Vector3();

	function write() {
		animator.markers.forEach(({ direction: [x, y, z], height, radius }, index) => {
			direction.set(x, y, z).normalize();
			matrix.makeScale(radius, radius, radius).setPosition(direction.multiplyScalar(height));
			mesh.setMatrixAt(index, matrix);
		});
		mesh.count = animator.markers.length;
		mesh.instanceMatrix.needsUpdate = true;
	}

	return {
		mesh,
		set(markerCells, unit) {
			const radius = getMarkerSize(unit) * globe.radius;
			animator.set(
				markerCells.map((group) => {
					const cell = globe.cells[group.cellId];
					return { direction: [...cell.center], height: globe.radius + cell.surfaceElevation + radius * MARKER_LIFT, radius, group };
				})
			);
			write();
		},
		animate(seconds) {
			if (animator.step(seconds)) write();
		},
		// The group of the drawn marker a ray (arrays) meets before `blockedAt`, or null; none while the markers are hidden. A marker shrinking away stands for no group.
		pick(origin, direction, blockedAt) {
			if (!mesh.visible) return null;
			return pickMarkerGroup(
				animator.markers.map(({ direction: toward, height, radius, target, dying }) => ({ direction: toward, height, radius, group: dying ? null : target.group })),
				origin,
				direction,
				blockedAt
			);
		},
	};
}
