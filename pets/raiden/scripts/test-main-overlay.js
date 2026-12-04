"use strict";

// Execute the real window and IPC handlers with a Windows-DPI-like bounds
// round trip. No native input, Electron launch, settings or network access.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { EventEmitter } = require("node:events");
const root = path.resolve(__dirname, "..");
const handlers = new Map();
const events = new Map();
const appEvents = new Map();
const timers = new Map();
let nextTimer = 0;
const instances = [];
const area = { x: 0, y: 0, width: 1920, height: 1040 };
const left = { x: -1280, y: -60, width: 1280, height: 900 };
let cursor = { x: 20, y: 20 };
const noop = () => {};

class FakeWindow extends EventEmitter {
  constructor(options) {
    super();
    instances.push(this);
    this.options = options;
    this.visible = options.show !== false;
    this.topmost = options.alwaysOnTop;
    this.calls = [];
    this.webContents = new EventEmitter();
    this.webContents.isDestroyed = () => false;
    this.webContents.send = (channel, data) => this.calls.push({ channel, data });
  }
  isDestroyed() { return false; }
  isVisible() { return this.visible; }
  setAlwaysOnTop(value, level) { this.calls.push({ topmost: value, level }); this.topmost = value; }
  setIgnoreMouseEvents(value, options) { assert.equal(options.forward, false); this.ignored = value; }
  moveTop() { this.calls.push("moveTop"); }
  showInactive() { this.calls.push("showInactive"); this.visible = true; }
  show() { this.calls.push("show"); this.visible = true; }
  focus() { this.calls.push("focus"); }
  loadFile() { this.calls.push("load"); }
  setBounds(bounds, animated) {
    assert.equal(animated, false);
    assert.equal(bounds.width, 220);
    assert.equal(bounds.height, 290);
    this.bounds = { ...bounds };
    this.calls.push("bounds");
  }
  getBounds() {
    const value = this.bounds || this.options;
    return { x: value.x - (Math.abs(value.x) % 2), y: value.y, width: value.width + 1, height: value.height + 1 };
  }
}
const electron = {
  app: {
    disableHardwareAcceleration: noop, commandLine: { appendSwitch: noop },
    whenReady: () => ({ then: noop }), on: (name, callback) => appEvents.set(name, callback)
  },
  BrowserWindow: FakeWindow,
  ipcMain: { handle: (name, callback) => handlers.set(name, callback), on: (name, callback) => events.set(name, callback) },
  screen: {
    getCursorScreenPoint: () => ({ ...cursor }),
    getPrimaryDisplay: () => ({ workArea: area }),
    getDisplayMatching: ({ x }) => ({ workArea: x < 0 ? left : area }),
    getDisplayNearestPoint: ({ x }) => ({ workArea: x < 0 ? left : area })
  }
};
function schedule(callback, delay) {
  const id = ++nextTimer;
  timers.set(id, { callback, delay });
  return id;
}
const context = {
  console, process: { argv: [], cwd: () => root }, __dirname: path.join(root, "src"),
  setTimeout: schedule, setInterval: schedule, clearTimeout: id => timers.delete(id), clearInterval: id => timers.delete(id),
  require(name) {
    if (name === "electron") return electron;
    if (name === "fs") return { readFileSync() { throw new Error("QA must not read user settings."); } };
    return name.startsWith(".") ? require(path.join(root, "src", name)) : require(name);
  }
};
vm.runInNewContext(fs.readFileSync(path.join(root, "src", "main.js"), "utf8") +
  "\nglobalThis.qa={createPetWindow,restorePetLayer,updatePetInput,showChat,state:()=>activeDrag};", context);
const qa = context.qa;
qa.createPetWindow();
const pet = instances[0];
const ownEvent = { sender: pet.webContents };
const foreign = { sender: {} };
const send = (name, payload, event = ownEvent) => events.get(name)(event, payload);
const begin = requestId => handlers.get("pet:drag-start")(ownEvent, { requestId });

assert.equal(pet.options.focusable, false);
assert.equal(pet.visible, false);
pet.emit("ready-to-show");
assert.equal(pet.visible, true);
assert(pet.calls.some(call => call.topmost === false), "Startup rebuilds native z-order");
assert(pet.calls.filter(call => call.topmost === true).every(call => call.level === "pop-up-menu"));
pet.visible = false; pet.topmost = false;
qa.restorePetLayer();
assert(pet.visible && pet.topmost);
assert(!pet.calls.some(call => call === "show" || call === "focus"), "Overlay never activates");

send("pet:move", { x: 100, y: 100 });
for (let i = 0; i < 10000; ++i) {
  cursor = i % 2 ? { x: 115, y: 185 } : { x: 102, y: 121 };
  qa.updatePetInput();
  assert.equal(pet.ignored, i % 2 === 0);
}
send("pet:hit-regions", [{ x: 6, y: 0, width: 205, height: 45 }]);
cursor = { x: 120, y: 132 };
qa.updatePetInput();
assert.equal(pet.ignored, false, "The visible bubble is interactive");
send("pet:hit-regions", [], foreign);
assert.equal(pet.ignored, false, "Other renderers cannot alter native hit regions");
send("pet:hit-regions", [{ x: NaN, y: 0, width: 205, height: 45 }]);
assert.equal(pet.ignored, true, "A fresh invalid/empty bubble report leaves the permanent hit region intact");

cursor = { x: 205, y: 250 };
assert.equal(handlers.get("pet:drag-start")(foreign, { requestId: "foreign" }), null);
assert.equal(begin("a").requestId, "a");
const x0 = pet.bounds.x;
const numberOfWrites = () => pet.calls.filter(call => call === "bounds").length;
const writes = numberOfWrites();
const dragPoll = [...timers.values()].find(({ delay }) => delay === 16).callback;
dragPoll();
assert.equal(numberOfWrites(), writes, "Stationary drag polling does not write native bounds");
for (let i = 0; i < 200; i++) {
  cursor.x += 1;
  dragPoll();
}
assert.equal(pet.bounds.x, x0 + 200, "Single DIP moves accumulate correctly despite native rounding");
send("pet:move", { x: 0, y: 0 });
assert.equal(pet.bounds.x, x0 + 200, "Queued autonomous moves cannot fight a drag");
cursor = { x: 2800, y: 1900 };
dragPoll();
assert.deepEqual([pet.bounds.x, pet.bounds.y], [1700, 750], "Clamps at the bottom right");
cursor = { x: 2799, y: 1899 };
dragPoll();
assert.deepEqual([pet.bounds.x, pet.bounds.y], [1699, 749], "Reverse immediately; no overshoot debt");
cursor = { x: -800, y: 700 };
dragPoll();
assert(pet.bounds.x >= left.x && pet.bounds.x < 0, "Use the actual cursor monitor, even when its DIP coordinates are negative");
assert.equal(qa.state().direction, "left");
assert.equal(pet.ignored, false, "Drag always receives input");
const raises = pet.calls.filter(call => call === "moveTop").length;
qa.restorePetLayer();
assert.equal(pet.calls.filter(call => call === "moveTop").length, raises, "Do not raise while capturing a pointer");
pet.emit("blur");
assert.equal(qa.state().requestId, "a", "Nonactivating window blur is not a mouse release");
begin("b");
send("pet:drag-end", { requestId: "a" });
assert.equal(qa.state().requestId, "b");
send("pet:drag-end", { requestId: "b" });
assert.equal(qa.state(), null);

pet.emit("unresponsive");
assert([...timers.values()].some(timer => timer.delay === 5000));
pet.emit("responsive");
assert(![...timers.values()].some(timer => timer.delay === 5000));
pet.webContents.emit("render-process-gone");
[...timers.values()].find(timer => timer.delay === 400).callback();
assert.equal(pet.calls.filter(call => call === "load").length, 2);
pet.webContents.emit("did-finish-load");
assert(!pet.calls.includes("show") && !pet.calls.includes("focus"));
qa.showChat();
assert(instances[1].calls.includes("show") && instances[1].calls.includes("focus"));
appEvents.get("before-quit")();
const count = pet.calls.length;
qa.restorePetLayer(true);
assert.equal(pet.calls.length, count, "Quit must not resurrect the overlay");
console.log("PASS: main overlay, nonactivating z-order, 10,000 hit-test changes, fractional-DPI drag motion, monitor edges, stale IPC and recovery.");
