"use strict";

// All coordinates are Electron device-independent pixels. The main process
// owns hit testing so a delayed/suspended renderer cannot leave the pet stuck
// in click-through mode. Renderer rectangles only extend this safe baseline.
const DEFAULT_WINDOW_SIZE = Object.freeze({ width: 220, height: 290 });
const DEFAULT_PET_REGION = Object.freeze({ x: 10, y: 76, width: 202, height: 214 });
const MAX_REPORTED_REGIONS = 32;

function createOverlayState({ windowSize } = {}) {
  const size = windowSize && Number.isFinite(windowSize.width) && windowSize.width > 0 &&
    Number.isFinite(windowSize.height) && windowSize.height > 0
    ? { width: windowSize.width, height: windowSize.height }
    : DEFAULT_WINDOW_SIZE;

  function clip(rectangle) {
    if (!rectangle || typeof rectangle !== "object" ||
        ![rectangle.x, rectangle.y, rectangle.width, rectangle.height].every(Number.isFinite) ||
        rectangle.width <= 0 || rectangle.height <= 0 ||
        !Number.isFinite(rectangle.x + rectangle.width) ||
        !Number.isFinite(rectangle.y + rectangle.height)) return null;
    const x = Math.max(0, rectangle.x);
    const y = Math.max(0, rectangle.y);
    const right = Math.min(size.width, rectangle.x + rectangle.width);
    const bottom = Math.min(size.height, rectangle.y + rectangle.height);
    return right > x && bottom > y ? { x, y, width: right - x, height: bottom - y } : null;
  }

  // Tiny custom windows must remain hittable too; for the normal 220x290
  // overlay this includes x=14..206, y=82..290 and the small cursor-play transform.
  const baseline = clip(DEFAULT_PET_REGION) || { x: 0, y: 0, ...size };
  let regions = [baseline];

  function reset() {
    regions = [baseline];
  }

  function updateRegions(rectangles) {
    const reported = Array.isArray(rectangles)
      ? rectangles.slice(0, MAX_REPORTED_REGIONS).map(clip).filter(Boolean)
      : [];
    // Empty, malformed or stale reports must never remove the pet's own hit
    // region. Fresh reports replace (rather than accumulate) bubble/menu hits.
    regions = [baseline, ...reported];
  }

  function shouldIgnore(point, bounds, { dragging = false } = {}) {
    if (dragging) return false;
    // Fail open when native coordinates are temporarily unavailable: passing
    // clicks through an uncertain window is worse than retaining interaction.
    if (!point || !bounds || ![point.x, point.y, bounds.x, bounds.y].every(Number.isFinite)) return false;
    const x = point.x - bounds.x;
    const y = point.y - bounds.y;
    return !regions.some(region => x >= region.x && x <= region.x + region.width &&
      y >= region.y && y <= region.y + region.height);
  }

  return { updateRegions, shouldIgnore, reset };
}

module.exports = { createOverlayState };
