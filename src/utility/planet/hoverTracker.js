// Decides when a hover readout is due and which cell it is for, without the page: the pointer, the orbit controls and the draw mode feed it, once per frame asks it.

/**
 * `pick(x, y)` names the cell under a pointer position (null when there is none). The pointer moves, presses, releases and leaves are reported
 * as they happen, and the camera moving and the draw mode too (`setBlocked`); `flush()` is called once per frame and answers
 * `undefined` when nothing the readout shows has changed, `null` to hide it, or `{ cellId }` to show it. A pick costs nothing until the frame's flush,
 * however many pointer moves came in, and only the last position is picked.
 * The readout hides while a button is down (an orbit drag), while the camera moves (which includes the glide after a drag) and in draw mode, and
 * comes back with the next pointer move once those have ended.
 */
export function createHoverTracker({ pick }) {
	let pointer = null;
	let armed = false; // the pointer has moved since the last press or camera move
	let pressed = false;
	let blocked = false;
	let dirty = false;
	let shown = null;

	return {
		move(x, y) {
			pointer = { x, y };
			armed = true;
			dirty = true;
		},
		press() {
			pressed = true;
			armed = false;
			dirty = true;
		},
		release() {
			pressed = false;
			armed = false;
			dirty = true;
		},
		leave() {
			armed = false;
			dirty = true;
		},
		cameraMoved() {
			armed = false;
			dirty = true;
		},
		setBlocked(on) {
			blocked = on;
			dirty = true;
		},
		flush() {
			if (!dirty) return undefined;
			dirty = false;
			const cellId = armed && !pressed && !blocked ? pick(pointer.x, pointer.y) : null;
			if (cellId === (shown?.cellId ?? null)) return undefined;
			shown = cellId === null ? null : { cellId };
			return shown;
		},
	};
}
