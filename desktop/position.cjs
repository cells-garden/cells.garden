// All coordinates are in device-independent pixels, including negative origins.
function popupBounds(anchor, area, requestedHeight) {
    const width = Math.min(320, area.width);
    const height = Math.min(requestedHeight, area.height);
    const clamp = (value, start, extent, size) =>
        Math.round(Math.max(start, Math.min(value, start + extent - size)));
    const above = anchor.y + anchor.height / 2 > area.y + area.height / 2;
    return {
        x: clamp(anchor.x + (anchor.width - width) / 2, area.x, area.width, width),
        y: clamp(above ? anchor.y - height - 6 : anchor.y + anchor.height + 6, area.y, area.height, height),
        width, height,
    };
}
module.exports = { popupBounds };
