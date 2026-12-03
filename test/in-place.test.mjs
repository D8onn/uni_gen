// setText leaves the text a user is selecting alone and shows it once the selection lets go, checked against a minimal fake DOM.
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";

const listeners = {};
const selection = { isCollapsed: true, touching: new Set(), containsNode: (node) => selection.touching.has(node), removeAllRanges() { selection.isCollapsed = true; selection.touching.clear(); } };
globalThis.Node = { TEXT_NODE: 3 };
globalThis.document = { addEventListener: (type, listener) => (listeners[type] = listener) };
globalThis.getSelection = () => selection;
const { dropSelectionIn, setText } = await import("../src/ui/inPlace.js");

function span(text) {
	const textNode = { nodeType: 3, data: text, isConnected: true };
	const node = { childNodes: [textNode], firstChild: textNode, get textContent() { return this.childNodes.map((child) => child.data).join(""); }, set textContent(value) { this.childNodes = value === "" ? [] : [{ nodeType: 3, data: value, isConnected: true }]; this.firstChild = this.childNodes[0] ?? null; } };
	return { node, textNode };
}
const hold = (...nodes) => ((selection.isCollapsed = false), (selection.touching = new Set(nodes)));
const release = () => selection.removeAllRanges();

beforeEach(release);

test("an unselected value changes in place and reports whether it changed", () => {
	const { node, textNode } = span("8");
	assert.equal(setText(node, "8"), false);
	assert.equal(setText(node, "9"), true);
	assert.equal(node.firstChild, textNode, "the text node is kept");
	assert.equal(textNode.data, "9");
});

test("a value inside a range selection keeps its text while the selection is held, then catches up when it is released", () => {
	const { node, textNode } = span("8");
	hold(textNode);
	assert.equal(setText(node, "9"), false);
	assert.equal(setText(node, "10"), false);
	assert.equal(textNode.data, "8");
	release();
	listeners.selectionchange();
	assert.equal(textNode.data, "10");
});

test("values outside the selection keep updating, and a caret selection holds nothing", () => {
	const held = span("8");
	const other = span("5");
	hold(held.textNode);
	setText(other.node, "6");
	assert.equal(other.textNode.data, "6");
	release();
	selection.touching.add(held.textNode); // collapsed: a caret
	setText(held.node, "9");
	assert.equal(held.textNode.data, "9");
});

test("a deferred text is dropped when the value returns to what is shown, and not applied to a node that left the page", () => {
	const { node, textNode } = span("8");
	hold(textNode);
	setText(node, "9");
	setText(node, "8");
	release();
	listeners.selectionchange();
	assert.equal(textNode.data, "8");
	const gone = span("1");
	hold(gone.textNode);
	setText(gone.node, "2");
	gone.textNode.isConnected = false;
	release();
	listeners.selectionchange();
	assert.equal(gone.textNode.data, "1");
});

test("dropSelectionIn clears a range that touches the root and leaves other selections", () => {
	const root = {};
	hold({});
	dropSelectionIn(root);
	assert.equal(selection.isCollapsed, false);
	hold(root);
	dropSelectionIn(root);
	assert.equal(selection.isCollapsed, true);
});
