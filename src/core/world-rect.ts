// Some WebKit builds report getBoundingClientRect in pre-zoom units. Detect
// the convention from a known layout width, once per window with CSS zoom.
const unscaled = new WeakMap<Document, boolean>();

export function worldRect(el: HTMLElement): DOMRect {
    const rect = el.getBoundingClientRect();
    const world = el.closest<HTMLElement>('.large-mobile-world');
    const scale = Number(world?.style.zoom);
    if (!world || !scale || scale === 1) return rect;
    const doc = el.ownerDocument;
    if (!unscaled.has(doc) && world.offsetWidth) {
        const unzoomedWidth = world.offsetWidth * new DOMMatrix(world.style.transform).a;
        unscaled.set(doc, world.getBoundingClientRect().width > 0.75 * unzoomedWidth);
    }
    return unscaled.get(doc)
        ? new DOMRect(rect.x * scale, rect.y * scale, rect.width * scale, rect.height * scale)
        : rect;
}
