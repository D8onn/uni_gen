import assert from "node:assert/strict";
import test from "node:test";
import { installShortcuts, shortcutFor } from "../src/ui/shortcuts.js";

const page = { tagName: "BODY" };
const key = (value, extra = {}) => ({ key: value, target: page, ...extra });
const viewCount = 9;

test("Space, '.', R and the number keys map to their actions", () => {
	assert.deepEqual(shortcutFor(key(" "), { viewCount }), { type: "toggle" });
	assert.deepEqual(shortcutFor(key("."), { viewCount }), { type: "step" });
	assert.deepEqual(shortcutFor(key("r"), { viewCount }), { type: "reset" });
	assert.deepEqual(shortcutFor(key("R"), { viewCount }), { type: "reset" }, "Caps Lock");
	assert.deepEqual(shortcutFor(key("1"), { viewCount }), { type: "view", index: 0 });
	assert.deepEqual(shortcutFor(key("9"), { viewCount }), { type: "view", index: 8 });
});

test("number keys follow the view select's length, and 0 and other keys are not shortcuts", () => {
	assert.deepEqual(shortcutFor(key("3"), { viewCount: 3 }), { type: "view", index: 2 });
	assert.equal(shortcutFor(key("4"), { viewCount: 3 }), null, "no fourth view");
	assert.equal(shortcutFor(key("1")), null, "no views given");
	assert.equal(shortcutFor(key("0"), { viewCount: 20 }), null);
	assert.equal(shortcutFor(key("1"), { viewCount: 20 }).index, 0);
	for (const other of ["a", "Enter", "Escape", "Tab", "ArrowLeft", ",", "10"]) assert.equal(shortcutFor(key(other), { viewCount }), null, other);
});

test("keys typed in a field are ignored", () => {
	for (const tagName of ["INPUT", "SELECT", "TEXTAREA"]) {
		for (const value of [" ", ".", "r", "1"]) assert.equal(shortcutFor(key(value, { target: { tagName } }), { viewCount }), null, `${value} in ${tagName}`);
	}
	assert.equal(shortcutFor(key("r", { target: { tagName: "DIV", isContentEditable: true } }), { viewCount }), null);
});

test("Ctrl, Meta and Alt combinations and IME composition are ignored", () => {
	for (const modifier of ["ctrlKey", "metaKey", "altKey"]) {
		for (const value of [" ", ".", "r", "1"]) assert.equal(shortcutFor(key(value, { [modifier]: true }), { viewCount }), null, `${modifier} ${value}`);
	}
	assert.equal(shortcutFor(key("r", { isComposing: true }), { viewCount }), null);
});

test("Space is left to a focused button, summary or role=button, which it presses; the other keys still work there", () => {
	for (const target of [{ tagName: "BUTTON" }, { tagName: "SUMMARY" }, { tagName: "DIV", getAttribute: (name) => (name === "role" ? "button" : null) }]) {
		assert.equal(shortcutFor(key(" ", { target }), { viewCount }), null, target.tagName);
		assert.deepEqual(shortcutFor(key(".", { target }), { viewCount }), { type: "step" });
		assert.deepEqual(shortcutFor(key("r", { target }), { viewCount }), { type: "reset" });
	}
	assert.deepEqual(shortcutFor(key(" ", { target: { tagName: "SECTION", getAttribute: () => null } }), { viewCount }), { type: "toggle" });
});

test("a held Shift (an erase drag) keeps Space and R from firing, but not the keys Shift changes", () => {
	assert.equal(shortcutFor(key(" ", { shiftKey: true }), { viewCount }), null);
	assert.equal(shortcutFor(key("R", { shiftKey: true }), { viewCount }), null);
	assert.deepEqual(shortcutFor(key("1", { shiftKey: true }), { viewCount }), { type: "view", index: 0 }, "a layout where digits need Shift");
});

test("a held key toggles, resets and switches views once, but keeps stepping", () => {
	for (const value of [" ", "r", "1"]) assert.equal(shortcutFor(key(value, { repeat: true }), { viewCount }), null, value);
	assert.deepEqual(shortcutFor(key(".", { repeat: true }), { viewCount }), { type: "step" });
});

test("installed shortcuts call their action, keep Space from scrolling, and skip handled and ignored keys", () => {
	const listeners = [];
	const target = { addEventListener: (type, fn) => listeners.push([type, fn]), removeEventListener: (type, fn) => listeners.splice(listeners.findIndex(([t, f]) => t === type && f === fn), 1) };
	const calls = [];
	const actions = { toggle: () => calls.push("toggle"), step: () => calls.push("step"), reset: () => calls.push("reset"), view: (index) => calls.push(`view${index}`) };
	const stop = installShortcuts({ viewCount, actions, target });
	assert.equal(listeners.length, 1);
	const press = (value, extra = {}) => {
		const event = { ...key(value, extra), prevented: false, preventDefault() { this.prevented = true; } };
		listeners[0][1](event);
		return event;
	};
	assert.equal(press(" ").prevented, true);
	assert.equal(press(".").prevented, false);
	press("r");
	press("2");
	press("x");
	press(" ", { target: { tagName: "INPUT" } });
	press("r", { defaultPrevented: true });
	assert.deepEqual(calls, ["toggle", "step", "reset", "view1"]);
	stop();
	assert.equal(listeners.length, 0);
});
