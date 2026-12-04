"use strict";

const { PET_WINDOW_SIZE } = require("./window-geometry");
// The 192 x 208 sprite starts at (14, 82). Include the small CSS run/cuddle
// transforms without requiring renderer reports for the character itself.
const BASELINE = Object.freeze({ x: 5, y: 69, width: 210, height: 221 });

function createOverlayState() {
  function clip(rectangle) {
    if (!rectangle || typeof rectangle !== "object" ||
        ![rectangle.x, rectangle.y, rectangle.width, rectangle.height].every(Number.isFinite) ||
        rectangle.width <= 0 || rectangle.height <= 0 ||
        !Number.isFinite(rectangle.x + rectangle.width) ||
        !Number.isFinite(rectangle.y + rectangle.height)) return null;
    const x = Math.max(0, rectangle.x), y = Math.max(0, rectangle.y);
    const right = Math.min(PET_WINDOW_SIZE.width, rectangle.x + rectangle.width);
    const bottom = Math.min(PET_WINDOW_SIZE.height, rectangle.y + rectangle.height);
    return right > x && bottom > y ? { x, y, width: right - x, height: bottom - y } : null;
  }

  let regions = [BASELINE];
  function reset() { regions = [BASELINE]; }
  function updateRegions(rectangles) {
    const reported = Array.isArray(rectangles) ? rectangles.slice(0, 32).map(clip).filter(Boolean) : [];
    // A late, empty, or malformed report must never remove the sprite.
    regions = [BASELINE, ...reported];
  }
  function shouldIgnore(point, bounds, { dragging = false } = {}) {
    if (dragging || !point || !bounds || ![point.x, point.y, bounds.x, bounds.y].every(Number.isFinite)) return false;
    const x = point.x - bounds.x, y = point.y - bounds.y;
    return !regions.some(region => x >= region.x && x <= region.x + region.width &&
      y >= region.y && y <= region.y + region.height);
  }
  return { reset, updateRegions, shouldIgnore };
}

module.exports = { createOverlayState };
