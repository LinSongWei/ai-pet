"use strict";

// Execute the shipped renderer against lightweight DOM and IPC doubles.
// No real desktop input, user settings or network requests.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const source = fs.readFileSync(path.join(__dirname, "../src/pet.js"), "utf8");

function node(rectangle) {
  const classes = new Set();
  return {
    children: [], dataset: {}, listeners: new Map(),
    classList: {
      add: value => classes.add(value),
      remove: value => classes.delete(value),
      contains: value => classes.has(value)
    },
    getBoundingClientRect: () => rectangle,
    addEventListener(name, fn) { this.listeners.set(name, fn); },
    emit(name, event = {}) {
      return this.listeners.get(name)?.({ preventDefault() {}, ...event });
    },
    style: { setProperty() {} }, remove() {},
    appendChild(item) { this.children.push(item); },
    getContext: () => ({})
  };
}

async function test() {
  const pet = node({ x: 14, y: 82, width: 192, height: 208 });
  const bubble = node({ x: 5, y: 2, width: 182, height: 55 });
  bubble.classList.add("hidden");
  const nodes = { pet, bubble, petCanvas: node(), mood: node(), effects: node() };
  const window = node();
  const frames = [];
  const reports = [];
  const begins = [];
  const moves = [];
  const ends = [];
  const observers = [];
  let throwingCapture = false;
  let throwingRelease = false;
  let captured = null;
  let chatCalls = 0;
  let motion, released;
  pet.setPointerCapture = id => {
    if (throwingCapture) throw Error("Native capture unavailable");
    captured = id;
  };
  pet.hasPointerCapture = id => captured === id;
  pet.releasePointerCapture = () => {
    captured = null;
    if (throwingRelease) throw Error("Native capture was already released");
  };
  window.chioriAPI = {
    setHitRegions: regions => reports.push(JSON.parse(JSON.stringify(regions))),
    beginPetDrag(requestId) {
      assert.notEqual(captured, null, "capture must happen before IPC starts");
      return new Promise((resolve, reject) => begins.push({ requestId, resolve, reject }));
    },
    dragPet: value => moves.push(value),
    endPetDrag: value => ends.push(value),
    onDragMotion: callback => { motion = callback; },
    onDragReleased: callback => { released = callback; },
    onCursor() {}, onPetMessage() {}, onSettingsChanged() {},
    showChat: () => { chatCalls++; },
    getSettings: async () => ({ autoTalk: false })
  };
  vm.runInNewContext(source, {
    window,
    document: { getElementById: id => nodes[id], createElement: () => node() },
    Image: class {},
    ResizeObserver: class { constructor(callback) { observers.push(callback); } observe() {} },
    MutationObserver: class { constructor(callback) { observers.push(callback); } observe() {} },
    requestAnimationFrame: callback => frames.push(callback),
    setTimeout() {}, clearTimeout() {}, performance: { now: () => 3000 }
  });
  frames.shift()();
  assert.deepEqual(reports.at(-1), [{ x: 14, y: 82, width: 192, height: 208 }]);
  bubble.classList.remove("hidden");
  observers.forEach(callback => callback());
  frames.pop()();
  assert.equal(reports.at(-1).length, 2, "visible speech bubble gets a native hit region");

  const input = (name, pointerId = 1, button = 0) => pet.emit(name, { pointerId, button });
  throwingCapture = true;
  await input("pointerdown");
  assert.equal(begins.length, 0);
  assert.equal(pet.classList.contains("dragging"), false, "a capture exception clears dragging");
  throwingCapture = false;
  await input("pointerdown", 1, 2);
  assert.equal(begins.length, 0, "right click never starts a drag");
  for (const outcome of ["none", "wrong", "reject"]) {
    const result = input("pointerdown");
    const begin = begins.at(-1);
    if (outcome === "reject") begin.reject(Error("IPC lost"));
    else begin.resolve(outcome === "none" ? null : { requestId: "stale" });
    await result;
    assert.equal(ends.at(-1), begin.requestId);
    assert.equal(captured, null);
    assert.equal(pet.classList.contains("dragging"), false);
  }

  const pending = input("pointerdown", 1);
  const old = begins.at(-1);
  input("pointercancel", 1);
  const freshPromise = input("pointerdown", 2);
  const fresh = begins.at(-1);
  old.resolve({ requestId: old.requestId });
  await pending;
  released({ requestId: old.requestId, moved: true });
  input("pointerup", 1);
  input("lostpointercapture", 2);
  window.emit("blur");
  assert.equal(captured, 2, "old/reordered events and window blur must not drop fresh capture");
  fresh.resolve({ requestId: fresh.requestId });
  await freshPromise;
  input("pointermove", 1);
  input("pointermove", 2);
  assert.deepEqual(moves, [fresh.requestId]);
  motion({ requestId: old.requestId, direction: "right", moved: true });
  assert.notEqual(pet.dataset.state, "runRight");
  motion({ requestId: fresh.requestId, direction: "left", moved: true });
  assert.equal(pet.dataset.state, "runLeft");
  throwingRelease = true;
  input("pointerup", 2);
  assert.equal(ends.at(-1), fresh.requestId);
  assert.equal(pet.dataset.state, "proud", "keep the character's own finish animation");
  assert.equal(pet.classList.contains("dragging"), false);
  pet.emit("dblclick");
  assert.equal(chatCalls, 1, "double-click opens character chat even after a drag");

  console.log("Pointer checks passed: region reports, capture before IPC, failures, stale outcomes, direction, cancel and double-click.");
}
test().catch(error => { console.error(error); process.exitCode = 1; });
