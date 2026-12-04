const assert = require("assert");
const { updateDragDirection } = require("../src/drag-direction");

function freshState() {
  return { direction: null, pendingDirection: null, pendingDistance: 0 };
}

const drag = freshState();
for (let i = 0; i < 5; i += 1) updateDragDirection(drag, 1);
assert.strictEqual(drag.direction, null, "Initial micro movement must not start a run");
updateDragDirection(drag, 1);
assert.strictEqual(drag.direction, "right", "Six pixels should establish direction");

for (const dx of [-1, 1, -1, 1, -2, 2]) updateDragDirection(drag, dx);
assert.strictEqual(drag.direction, "right", "Small cursor jitter must not flip direction");

for (let i = 0; i < 11; i += 1) updateDragDirection(drag, -1);
assert.strictEqual(drag.direction, "right", "Reverse direction needs a stable 12px travel");
updateDragDirection(drag, -1);
assert.strictEqual(drag.direction, "left", "Stable reverse travel should flip direction");

console.log("Motion hysteresis tests passed.");
