// Keeps a piece of the page current without replacing its nodes, and leaves text the user has selected alone until they let go, so a selection survives an update.

const deferred = new Map(); // text node -> the text it should show once the selection lets go of it
let watching = false;

/** True when the user's selection is a range (not just a caret) that touches `node`; changing the text of such a node would collapse the range's end in it. */
function isHeld(node) {
	const selection = globalThis.getSelection?.();
	return selection != null && !selection.isCollapsed && selection.containsNode(node, true);
}

/** Shows the deferred texts whose nodes the selection no longer touches. */
function releaseDeferred() {
	for (const [node, text] of deferred) {
		if (!node.isConnected) deferred.delete(node);
		else if (!isHeld(node)) {
			node.data = text;
			deferred.delete(node);
		}
	}
}

/**
 * Sets the node's text, changing the existing text node (and only when the text differs) instead of replacing it. Replacing the data of a text node moves every selection
 * boundary in it to its start, so while the user holds a selection (a range) that touches the node its new text waits, and is shown when the selection moves off it. Returns whether the page text changed now.
 */
export function setText(node, text) {
	const target = node.childNodes.length === 1 && node.firstChild.nodeType === Node.TEXT_NODE ? node.firstChild : null;
	if (node.textContent === text) {
		if (target !== null) deferred.delete(target);
		return false;
	}
	if (target === null) {
		node.textContent = text;
		return true;
	}
	if (isHeld(target)) {
		deferred.set(target, text);
		if (!watching) {
			watching = true;
			document.addEventListener("selectionchange", releaseDeferred);
		}
		return false;
	}
	deferred.delete(target);
	target.data = text;
	return true;
}

/** Drops a selection that touches `root`, for when what `root` shows is replaced by something else rather than updated. */
export function dropSelectionIn(root) {
	const selection = globalThis.getSelection?.();
	if (selection != null && !selection.isCollapsed && selection.containsNode(root, true)) selection.removeAllRanges();
}

/**
 * Makes the children of `parent` match `items`, in order. `key(item, index)` names an item; a child already showing that key is kept (and moved only when
 * it is out of place), `create(item)` makes a child for a new key, and `update(child, item)` brings every child up to date. Children of keys that are gone are removed
 * (a selection inside a removed child, or inside one that has to move, is lost).
 */
export function syncChildren(parent, items, { key, create, update }) {
	const wanted = new Set(items.map((item, index) => String(key(item, index))));
	const kept = new Map();
	for (const child of [...parent.children]) {
		if (wanted.has(child.dataset.key)) kept.set(child.dataset.key, child);
		else child.remove();
	}
	items.forEach((item, index) => {
		const id = String(key(item, index));
		let child = kept.get(id);
		if (child === undefined) {
			child = create(item);
			child.dataset.key = id;
		}
		update(child, item);
		if (parent.children[index] !== child) parent.insertBefore(child, parent.children[index] ?? null);
	});
}
