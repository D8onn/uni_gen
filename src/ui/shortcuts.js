// Keyboard shortcuts for playback and views: which key does what, and when a key is left alone; the page wiring is `installShortcuts`.
import { isEditing } from "./inspection.js";

export const MAX_VIEW_KEYS = 9;

// True for the elements a focused Space press activates itself (a button, a disclosure's summary), where the shortcut must not also fire.
function pressedBySpace(target) {
	return ["BUTTON", "SUMMARY"].includes(target?.tagName) || target?.getAttribute?.("role") === "button";
}

/**
 * The action a keydown asks for, or null when it is not a shortcut or must be left alone: `{ type: "toggle" }` (Space), `{ type: "step" }` (`.`), `{ type: "reset" }` (R),
 * or `{ type: "view", index }` (the keys 1 to 9, for the view at that position in the view select, of which there are `viewCount`). A key is ignored in a form field (see `isEditing`),
 * with Ctrl, Meta or Alt held, and during IME composition; Space is also left to a focused button or summary, which it presses, and Space and R to a held Shift (an erase drag
 * of the start area holds it). A key held down repeats, which toggles and resets only once; a held `.` keeps stepping.
 */
export function shortcutFor(event, { viewCount = 0 } = {}) {
	if (event.ctrlKey || event.metaKey || event.altKey || event.isComposing || isEditing(event.target)) return null;
	const { key } = event;
	if (key === ".") return { type: "step" };
	if (event.repeat) return null;
	if (key === " ") return event.shiftKey || pressedBySpace(event.target) ? null : { type: "toggle" };
	if (key === "r" || key === "R") return event.shiftKey ? null : { type: "reset" };
	if (/^[1-9]$/.test(key) && Number(key) <= Math.min(viewCount, MAX_VIEW_KEYS)) return { type: "view", index: Number(key) - 1 };
	return null;
}

/**
 * Listens for shortcuts on the page. `viewCount` is how many views the select holds, and `actions` has `toggle()`, `step()`, `reset()` and `view(index)`.
 * Space is kept from scrolling the page when it is a shortcut. Returns a function that stops listening.
 */
export function installShortcuts({ viewCount, actions, target = window }) {
	function onKeyDown(event) {
		if (event.defaultPrevented) return;
		const action = shortcutFor(event, { viewCount });
		if (action === null) return;
		if (action.type === "toggle") event.preventDefault();
		actions[action.type](action.index);
	}
	target.addEventListener("keydown", onKeyDown);
	return () => target.removeEventListener("keydown", onKeyDown);
}
