"use strict";

// Run the actual renderer with a minimal DOM/API surface. No Electron, real
// pointer injection, live model request, or user settings access.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ipc = [];
const callbacks = {};
const pending = [];
const raf = [];
const nodes = {};
let capture = null;
let captureFails = false;
let releaseFails = false;
const noop = () => {};
function createNode() {
  const classes = new Set();
  const listeners = new Map();
  return {
    textContent: "", style: { setProperty: noop }, dataset: {},
    classList: {
      add: (...names) => names.forEach(name => classes.add(name)),
      remove: (...names) => names.forEach(name => classes.delete(name)),
      contains: name => classes.has(name)
    },
    addEventListener: (name, callback) => listeners.set(name, callback),
    emit: (name, { button = 0, pointerId = 1 } = {}) =>
      listeners.get(name)?.({ button, pointerId, preventDefault: noop }),
    getBoundingClientRect: () => ({ x: 5, y: 2, width: 101, height: 38 }),
    setPointerCapture: id => {
      if (captureFails) throw new Error("Cannot capture pointer");
      capture = id;
    },
    hasPointerCapture: id => capture === id,
    releasePointerCapture: id => {
      assert.equal(capture, id);
      capture = null;
      if (releaseFails) throw new Error("Native host already released");
    },
    appendChild: noop, remove: noop
  };
}
const window = createNode();
window.raidenAPI = {
  beginPetDrag: requestId => new Promise((resolve, reject) => {
    assert.notEqual(capture, null, "Native capture precedes beginning IPC");
    pending.push({ requestId, resolve, reject });
  }),
  dragPet: requestId => ipc.push(["move", requestId]),
  endPetDrag: requestId => ipc.push(["end", requestId]),
  setHitRegions: regions => ipc.push(["regions", JSON.parse(JSON.stringify(regions))]),
  showChat: () => ipc.push(["chat"]),
  onDragMotion: callback => callbacks.motion = callback,
  onDragReleased: callback => callbacks.release = callback,
  onCursor: noop, onPetMessage: noop, onSettingsChanged: noop,
  getSettings: () => new Promise(() => {})
};
let notifyBubble;
const context = {
  document: {
    getElementById: id => nodes[id] ||= createNode(),
    createElement: createNode
  },
  window,
  ResizeObserver: class { observe() {} },
  MutationObserver: class {
    constructor(callback) { notifyBubble = callback; }
    observe() {}
  },
  performance: { now: () => 500 },
  setTimeout: noop,
  clearTimeout: noop,
  requestAnimationFrame: fn => raf.push(fn)
};
vm.runInNewContext(fs.readFileSync(path.resolve(__dirname, "../src/pet.js"), "utf8"), context);
const { pet, bubble } = nodes;
const latest = () => pending.at(-1);
const dragging = () => pet.classList.contains("dragging");
async function run() {
  bubble.classList.add("hidden");
  raf.shift()();
  assert.deepEqual(ipc.at(-1), ["regions", []], "Hidden bubble does not block clicks");
  // The pending animation frame is the sprite animation, not hit testing.
  raf.shift();
  bubble.classList.remove("hidden");
  notifyBubble();
  raf.shift()();
  assert.deepEqual(ipc.at(-1), ["regions", [{ x: 5, y: 2, width: 101, height: 38 }]]);

  pet.emit("pointerdown", { button: 2 });
  assert.equal(pending.length, 0);
  captureFails = true;
  await pet.emit("pointerdown");
  assert.equal(pending.length, 0);
  assert.equal(dragging(), false, "Capture exceptions cannot wedge dragging");
  captureFails = false;

  const oldPromise = pet.emit("pointerdown");
  const old = latest();
  pet.emit("pointerup");
  assert.equal(dragging(), false);
  const newPromise = pet.emit("pointerdown");
  const active = latest();
  callbacks.motion({ requestId: old.requestId, direction: "left", moved: true });
  assert.notEqual(pet.dataset.state, "runLeft");
  old.resolve({ requestId: old.requestId });
  await oldPromise;
  callbacks.release({ requestId: old.requestId });
  assert.equal(dragging(), true, "Late old resolve or main release cannot cancel a new drag");
  active.resolve({ requestId: active.requestId });
  await newPromise;
  pet.emit("pointermove", { pointerId: 2 });
  assert.notEqual(ipc.at(-1)?.[0], "move");
  pet.emit("pointermove");
  assert.deepEqual(ipc.at(-1), ["move", active.requestId]);
  callbacks.motion({ requestId: active.requestId, direction: "left", moved: true });
  assert.equal(pet.dataset.state, "runLeft");
  window.emit("blur");
  pet.emit("lostpointercapture", { pointerId: 2 });
  pet.emit("lostpointercapture");
  assert.equal(dragging(), true, "Focus loss and stale lost-capture events do not end active capture");
  releaseFails = true;
  pet.emit("pointerup");
  assert.equal(dragging(), false);
  assert.equal(pet.dataset.state, "jump", "Original Raiden landing action remains intact");
  assert.deepEqual(ipc.at(-1), ["end", active.requestId]);
  releaseFails = false;

  const invalid = pet.emit("pointerdown");
  latest().resolve(null);
  await invalid;
  assert.equal(dragging(), false);
  const rejected = pet.emit("pointerdown");
  latest().reject(new Error("IPC unavailable"));
  await rejected;
  assert.equal(dragging(), false);
  const cancelled = pet.emit("pointerdown");
  const current = latest();
  pet.emit("pointercancel");
  current.resolve({ requestId: current.requestId });
  await cancelled;
  assert.equal(dragging(), false);
  assert.equal(capture, null);
  pet.emit("dblclick");
  assert.deepEqual(ipc.at(-1), ["chat"]);
  console.log("PASS: pointer capture, main/renderer request isolation, stale and failed IPC, cancel/blur, bubble hit regions and explicit chat.");
}
run().catch(error => { console.error(error); process.exitCode = 1; });
