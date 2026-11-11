"use strict";

const assert = require("node:assert/strict");
const { createOverlayState } = require("../src/overlay-state");

const state = createOverlayState();
const bounds = { x: 400, y: 200, width: 304, height: 360 };
const point = (x, y, at = bounds) => ({ x: at.x + x, y: at.y + y });
const hit = (x, y, at = bounds) => !state.shouldIgnore(point(x, y, at), at);

// Baseline must include the whole pet DOM, including its edges and the 4-DIP
// upward gliding offset; the old hand-written hit box excluded visible edges.
for (const [x, y] of [[8, 100], [296, 100], [8, 360], [296, 360], [152, 104], [152, 356]]) {
  assert(hit(x, y), `pet boundary ${x},${y} must receive input`);
}
for (const [x, y] of [[0, 0], [7, 150], [297, 150], [152, 99], [-1, 200], [305, 200], [152, 361]]) {
  assert(!hit(x, y), `transparent point ${x},${y} must pass through`);
}

state.updateRegions([{ x: 6, y: 3, width: 292, height: 90 }]);
assert(hit(100, 40), "visible bubble must be hittable");
assert(hit(8, 200), "renderer report cannot replace the safe pet baseline");
state.updateRegions([{ x: 9, y: 90, width: 286, height: 240 }]);
assert(!hit(100, 40), "fresh reports replace stale bubble regions");
assert(hit(100, 95), "new visible menu extends the hit region");
state.reset();
assert(!hit(100, 95), "reset removes stale menu regions");
assert(hit(8, 100), "reset keeps a working pet hit area");

const invalidReports = [
  undefined, null, false, "all", {}, [],
  [null, false, 5, "pet"],
  [{ x: NaN, y: 0, width: 304, height: 360 }],
  [{ x: 0, y: Infinity, width: 304, height: 360 }],
  [{ x: 0, y: 0, width: "304", height: 360 }],
  [{ x: 0, y: 0, width: 0, height: 360 }],
  [{ x: 0, y: 0, width: 304, height: -360 }],
  [{ x: Number.MAX_VALUE, y: 0, width: Number.MAX_VALUE, height: 360 }],
  [{ x: -500, y: -500, width: 20, height: 20 }]
];
for (const report of invalidReports) {
  state.updateRegions(report);
  assert(hit(8, 100) && hit(296, 360), "bad reports must never disable the pet");
  assert(!hit(0, 0), "bad reports must not make all transparent pixels interactive");
}

state.updateRegions([{ x: -20, y: -30, width: 45, height: 60 }]);
assert(hit(0, 0) && hit(25, 30));
assert(!hit(-1, 0) && !hit(26, 30), "reported rectangles are clipped to design bounds");
state.updateRegions([{ x: 280, y: 350, width: 500, height: 500 }]);
assert(hit(304, 360));
assert(!hit(305, 360) && !hit(304, 361), "overflow cannot capture points outside the window");

// Detached data: a renderer cannot mutate an already accepted report by
// retaining and editing its original JavaScript object.
const mutable = { x: 20, y: 20, width: 30, height: 30 };
state.updateRegions([mutable]);
mutable.x = 200;
assert(hit(25, 25));
assert(!hit(205, 25));

// Native coordinates are already DIP; do not divide by the display scale or
// use a native width/height round-trip to rescale the hit box.
for (const scaleFactor of [1, 1.25, 1.5, 2]) {
  const at = { x: -1536.8 / scaleFactor, y: -240.4 / scaleFactor, width: 9000, height: 9000 };
  state.reset();
  assert(hit(152, 200, at), `DIP hit on negative monitor at ${scaleFactor}`);
  assert(!hit(152, 99, at), `DIP transparent margin at ${scaleFactor}`);
}

// Ten simulated hours of 32ms native polls: regardless of absent or corrupt
// renderer updates, moving into the pet is re-evaluated on the next poll.
state.reset();
for (let tick = 0; tick < 1125000; tick++) {
  if (tick % 211 === 0) state.updateRegions(invalidReports[tick % invalidReports.length]);
  const overPet = tick % 2 === 1;
  const cursor = point(overPet ? 152 : 2, overPet ? 210 : 2);
  assert.equal(state.shouldIgnore(cursor, bounds), !overPet);
}

// Holding a drag always disables click-through, even outside every reported
// region, during a malformed update, or while coordinates are unavailable.
for (const report of invalidReports) {
  state.updateRegions(report);
  assert.equal(state.shouldIgnore({ x: -999999, y: 999999 }, bounds, { dragging: true }), false);
}
assert.equal(state.shouldIgnore(null, null, { dragging: true }), false);
for (const [cursor, at] of [[null, bounds], [point(0, 0), null], [{ x: Infinity, y: 0 }, bounds], [point(0, 0), { x: 0 }]]) {
  assert.equal(state.shouldIgnore(cursor, at), false, "unavailable native coordinates fail open");
}

const small = createOverlayState({ windowSize: { width: 20, height: 50 } });
assert.equal(small.shouldIgnore({ x: 19, y: 49 }, { x: 0, y: 0 }), false);
assert.equal(small.shouldIgnore({ x: 21, y: 49 }, { x: 0, y: 0 }), true);
const invalidSize = createOverlayState({ windowSize: { width: 0, height: Infinity } });
assert.equal(invalidSize.shouldIgnore({ x: 296, y: 360 }, { x: 0, y: 0 }), false);

console.log("Overlay state checks passed: complete pet boundaries, clipped dynamic regions, invalid/stale reports, 10 hours of native polling, negative-monitor DIP coordinates and unconditional drag capture.");
