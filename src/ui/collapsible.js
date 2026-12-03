// Collapsing a panel to its header, and the narrow-screen limits on how much of the page the panels may cover.

/** The screens that count as small: panels start (the simulation panel) collapsed there and are capped to part of the page. */
export const SMALL_SCREEN = "(max-width: 600px)";

export const isSmallScreen = () => globalThis.matchMedia?.(SMALL_SCREEN).matches ?? false;

// The panels' widths and heights are inline styles, so these limits need !important; with the caps, two expanded panels (a top and a bottom one) do not meet on a 400 by 800 screen.
const SMALL_SCREEN_RULES = `
@media ${SMALL_SCREEN} {
	[data-panel="simulation"] { width: min(240px, calc(100vw - 24px)) !important; max-height: 50vh !important; }
	[data-panel="inspector"] { width: min(300px, calc(100vw - 24px)) !important; max-height: 40vh !important; }
}`;

let stylesAdded = false;

/**
 * Makes `toggle` (a button, whose `glyph` child shows the state) show and hide `body`, naming the panel for assistive technology through `aria-expanded` and `aria-controls`.
 * `collapsed` is the starting state. Returns `{ collapsed(), set(collapsed) }`.
 */
export function makeCollapsible({ toggle, glyph, body, collapsed = false }) {
	if (!stylesAdded) {
		stylesAdded = true;
		document.head.append(Object.assign(document.createElement("style"), { textContent: SMALL_SCREEN_RULES }));
	}
	body.id ||= `panel-body-${document.querySelectorAll("[data-collapsible]").length}`;
	body.dataset.collapsible = "";
	toggle.setAttribute("aria-controls", body.id);
	function set(next) {
		collapsed = next;
		body.hidden = collapsed;
		toggle.setAttribute("aria-expanded", String(!collapsed));
		toggle.title = collapsed ? "Expand" : "Collapse";
		glyph.textContent = collapsed ? "▸" : "▾";
	}
	toggle.addEventListener("click", () => set(!collapsed));
	set(collapsed);
	return { collapsed: () => collapsed, set };
}
