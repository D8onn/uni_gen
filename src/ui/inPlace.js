// Keeps a piece of the page current without replacing its nodes, so a text selection inside it survives an update.

/** Sets the node's text, changing the existing text node (and only when the text differs) instead of replacing it, which would collapse a selection in it. */
export function setText(node, text) {
	if (node.textContent === text) return;
	if (node.firstChild !== null && node.childNodes.length === 1 && node.firstChild.nodeType === Node.TEXT_NODE) node.firstChild.data = text;
	else node.textContent = text;
}

/**
 * Makes the children of `parent` match `items`, in order. `key(item, index)` names an item; a child already showing that key is kept (and moved only when
 * it is out of place), `create(item)` makes a child for a new key, and `update(child, item)` brings every child up to date. Children of keys that are gone are removed.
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
